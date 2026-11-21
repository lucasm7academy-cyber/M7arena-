/**
 * Mesas online da Sala M7 — autoridade do servidor (fase 1).
 *
 * O estado da mesa mora em MEMÓRIA, neste processo. Quem serve `/ws/poker` é o
 * processo do realtime: ele materializa a mesa a partir de `poker_rooms` no
 * primeiro `poker_subscribe`. Reinício do processo encerra as mesas e as mãos;
 * persistir mãos/turnos é fase 2. As fichas sentadas vêm do buy-in já debitado
 * em `poker_sessions` — aqui não existe carteira nova nem crédito de EA.
 *
 * Regras: nenhum bot, nenhum espectador. O baralho (`deck`) nunca sai daqui; o
 * único payload que vai ao cliente passa por `redigirEstado`, que mostra as
 * cartas fechadas apenas ao próprio jogador e, no showdown, apenas a quem não
 * foldou. O turno é do servidor: `turnEndsAt` (epoch ms) é recalculado a cada
 * ação e, ao vencer, o servidor aplica check se for de graça ou fold.
 */
import { and, eq } from "drizzle-orm";
import { db } from "../../db.js";
import { pokerSessions } from "../../../../db/schema/poker.js";
import {
  act,
  afterAdvance,
  createTable,
  isHandOver,
  legalActions,
  potTotal,
  startHand,
  type Card,
  type LogEntry,
  type PokerState,
  type Seat,
  type Street,
} from "../../lib/poker/engine.js";
import { ErroPoker } from "./service.js";

/** Duração do turno, aplicada pelo servidor (nunca pelo cliente). */
export const TURNO_MS_PADRAO = 30_000;
/** Intervalo entre o fim de uma mão e a próxima (deixa o resultado na tela). */
export const PAUSA_MAO_MS_PADRAO = 4_000;

export interface AcaoPedida {
  type?: unknown;
  amount?: unknown;
}

export interface PerfilJogador {
  nome?: string;
  avatar?: string;
}

export interface SessaoAberta {
  id: string;
  buyIn: number;
}

export type BuscarSessao = (
  mesaId: string,
  userId: string,
) => Promise<SessaoAberta | null> | SessaoAberta | null;

export interface MesaResumo {
  id: string;
  sb: number;
  bb: number;
  lugares: number;
  ocupados: number;
  status: "open";
}

export interface AssentoPublico {
  id: string;
  name: string;
  avatar: string;
  tint: string;
  stack: number;
  bet: number;
  total: number;
  folded: boolean;
  allIn: boolean;
  hasActed: boolean;
  lastAction?: string;
  won?: number;
  shown?: string;
  cards: Card[];
  temCartas: boolean;
  vazio: boolean;
  voce: boolean;
}

export interface EstadoRedigido {
  seats: AssentoPublico[];
  board: Card[];
  street: Street;
  dealer: number;
  actor: number;
  toCall: number;
  minRaiseTo: number;
  maxRaiseTo: number;
  sb: number;
  bb: number;
  handNo: number;
  log: LogEntry[];
  awards: { seatId: string; amount: number }[];
  showdown: boolean;
  message: string;
}

export interface SnapshotMesa extends EstadoRedigido {
  tableId: string;
  lugares: number;
  /** Total de fichas na mesa nesta mão (público). */
  pote: number;
  /** Epoch ms em que o turno do `actor` vence; `null` fora de mão. */
  turnEndsAt: number | null;
}

interface Mesa {
  id: string;
  sb: number;
  bb: number;
  lugares: number;
  estado: PokerState;
  turnEndsAt: number | null;
  maoFinalizadaEm: number | null;
  timer: NodeJS.Timeout | null;
  /** Jogadores que pediram para sair no meio da mão; a vaga é limpa no fim. */
  saindo: Set<string>;
}

const mesas = new Map<string, Mesa>();

// ── Configuração injetável (testes usam relógio falso e sem timers reais) ──
let relogio: () => number = () => Date.now();
let duracaoTurnoMs = TURNO_MS_PADRAO;
let pausaMaoMs = PAUSA_MAO_MS_PADRAO;
let timersAutomaticos = true;
let publicador: ((mesaId: string) => void) | null = null;

/** Sessão aberta do jogador nesta mesa — a única fonte de fichas ao sentar. */
const sessaoNoBanco: BuscarSessao = async (mesaId, userId) => {
  const [sessao] = await db
    .select({ id: pokerSessions.id, buyIn: pokerSessions.buyIn })
    .from(pokerSessions)
    .where(
      and(
        eq(pokerSessions.userId, userId),
        eq(pokerSessions.roomId, mesaId),
        eq(pokerSessions.status, "open"),
      ),
    )
    .limit(1);
  return sessao ?? null;
};

let buscarSessao: BuscarSessao = sessaoNoBanco;

export function configurarMesa(opcoes: {
  relogio?: () => number;
  duracaoTurnoMs?: number;
  pausaMaoMs?: number;
  timersAutomaticos?: boolean;
  buscarSessao?: BuscarSessao;
}): void {
  if (opcoes.relogio) relogio = opcoes.relogio;
  if (opcoes.duracaoTurnoMs !== undefined) duracaoTurnoMs = opcoes.duracaoTurnoMs;
  if (opcoes.pausaMaoMs !== undefined) pausaMaoMs = opcoes.pausaMaoMs;
  if (opcoes.timersAutomaticos !== undefined) timersAutomaticos = opcoes.timersAutomaticos;
  if (opcoes.buscarSessao) buscarSessao = opcoes.buscarSessao;
}

/** Volta ao padrão de produção e derruba as mesas em memória (testes/deploy). */
export function limparMesas(): void {
  for (const mesa of mesas.values()) if (mesa.timer) clearTimeout(mesa.timer);
  mesas.clear();
  relogio = () => Date.now();
  duracaoTurnoMs = TURNO_MS_PADRAO;
  pausaMaoMs = PAUSA_MAO_MS_PADRAO;
  timersAutomaticos = true;
  publicador = null;
  buscarSessao = sessaoNoBanco;
}

/** Quem entrega `poker_state` quando a mesa muda (o transporte WS registra). */
export function definirPublicador(fn: ((mesaId: string) => void) | null): void {
  publicador = fn;
}

// ── Mesa ──────────────────────────────────────────────────────────────────

function assentoVazio(indice: number): Seat {
  return {
    id: `seat-${indice}`,
    name: "",
    avatar: "",
    tint: "",
    isHero: false,
    bot: false,
    style: "balanced",
    stack: 0,
    bet: 0,
    total: 0,
    cards: [],
    folded: true,
    allIn: false,
    hasActed: false,
  };
}

function exigirMesa(mesaId: string): Mesa {
  const mesa = mesas.get(mesaId);
  if (!mesa) throw new ErroPoker("mesa_nao_encontrada", 404);
  return mesa;
}

function indiceDoJogador(mesa: Mesa, userId: string): number {
  return mesa.estado.seats.findIndex((seat) => seat.userId === userId);
}

function emMao(mesa: Mesa): boolean {
  return !isHandOver(mesa.estado);
}

function publicar(mesa: Mesa): void {
  publicador?.(mesa.id);
}

/**
 * Cria a mesa em memória (idempotente pelo id). `seats` é a capacidade fixa de
 * lugares; assento vago tem `stack` 0 e fica fora das mãos.
 */
export function criarMesa(mesa: { id: string; sb: number; bb: number; seats: number }): MesaResumo {
  const id = typeof mesa?.id === "string" ? mesa.id.trim() : "";
  if (!id || id.length > 40) throw new ErroPoker("mesa_invalida");
  const sb = mesa.sb;
  const bb = mesa.bb;
  const lugares = mesa.seats;
  if (!Number.isInteger(sb) || !Number.isInteger(bb) || sb <= 0 || bb <= sb) {
    throw new ErroPoker("blinds_invalidos");
  }
  if (!Number.isInteger(lugares) || lugares < 2 || lugares > 6) {
    throw new ErroPoker("lugares_invalidos");
  }

  const existente = mesas.get(id);
  if (existente) return resumo(existente);

  const base = createTable({ heroName: "", stack: 0, sb, bb, bots: [] });
  base.seats = Array.from({ length: lugares }, (_, i) => assentoVazio(i));
  base.dealer = lugares - 1;
  base.street = "complete";
  base.actor = -1;
  base.message = "Aguardando jogadores.";

  const nova: Mesa = {
    id,
    sb,
    bb,
    lugares,
    estado: base,
    turnEndsAt: null,
    maoFinalizadaEm: null,
    timer: null,
    saindo: new Set(),
  };
  mesas.set(id, nova);
  return resumo(nova);
}

function resumo(mesa: Mesa): MesaResumo {
  return {
    id: mesa.id,
    sb: mesa.sb,
    bb: mesa.bb,
    lugares: mesa.lugares,
    ocupados: mesa.estado.seats.filter((seat) => Boolean(seat.userId)).length,
    status: "open",
  };
}

/**
 * Senta o jogador na vaga pedida (`seatPedido`) ou na primeira livre.
 * Exige `poker_sessions` aberta daquele usuário nesta mesa: as fichas sentadas
 * são o buy-in que o serviço já debitou.
 *
 * Jogador já sentado pode trocar de lugar fora de mão: leva o MESMO stack e
 * libera a vaga antiga. No meio da mão a troca é recusada (`mao_em_andamento`),
 * porque sair da mesa no meio já é fold — não pode virar fuga da mão.
 */
export async function entrarMesa(
  mesaId: string,
  userId: string,
  perfil?: PerfilJogador,
  seatPedido?: number,
): Promise<{ seat: number; stack: number }> {
  const mesa = exigirMesa(mesaId);

  if (seatPedido !== undefined) {
    if (!Number.isInteger(seatPedido) || seatPedido < 0 || seatPedido >= mesa.lugares) {
      throw new ErroPoker("assento_invalido");
    }
    const alvo = mesa.estado.seats[seatPedido];
    if (alvo?.userId && alvo.userId !== userId) throw new ErroPoker("assento_ocupado");
  }

  const sentado = indiceDoJogador(mesa, userId);
  if (sentado >= 0) {
    mesa.saindo.delete(userId);
    // Sem `seat` (cliente antigo) ou repetindo a própria vaga: no-op idempotente.
    if (seatPedido === undefined || seatPedido === sentado) {
      return { seat: sentado, stack: mesa.estado.seats[sentado].stack };
    }
    if (!isHandOver(mesa.estado)) throw new ErroPoker("mao_em_andamento");

    // Troca de cadeira fora de mão: a ficha sentada vai junto, a identidade
    // (nome/avatar/tint) é preservada e a vaga antiga fica vazia.
    const anterior = mesa.estado.seats[sentado];
    const { name, avatar, tint, stack } = anterior;
    mesa.estado.seats[sentado] = assentoVazio(sentado);

    const novo = mesa.estado.seats[seatPedido];
    novo.userId = userId;
    novo.name = name;
    novo.avatar = avatar;
    novo.tint = tint;
    novo.stack = stack;
    novo.bet = 0;
    novo.total = 0;
    novo.cards = [];
    novo.folded = true;
    novo.allIn = false;
    novo.hasActed = false;
    novo.lastAction = undefined;

    tentarIniciarMao(mesa);
    reagendar(mesa);
    publicar(mesa);
    return { seat: seatPedido, stack };
  }

  const vaga = seatPedido ?? mesa.estado.seats.findIndex((seat) => !seat.userId);
  if (vaga < 0) throw new ErroPoker("mesa_cheia");

  const sessao = await Promise.resolve(buscarSessao(mesaId, userId));
  if (!sessao) throw new ErroPoker("sessao_nao_encontrada");
  const stack = Math.trunc(sessao.buyIn);
  // Mesa online joga com fichas de buy-in; treino (buy-in zero) continua no
  // cliente até a fase 2 e não entra aqui.
  if (!(stack > 0)) throw new ErroPoker("sem_fichas");

  const assento = mesa.estado.seats[vaga];
  assento.userId = userId;
  assento.name = (perfil?.nome ?? "").trim() || "Jogador";
  assento.avatar = (perfil?.avatar ?? "").trim() || "M7";
  assento.tint = "#c8aa6e";
  assento.stack = stack;
  assento.bet = 0;
  assento.total = 0;
  assento.cards = [];
  assento.folded = true;
  assento.allIn = false;
  assento.hasActed = false;
  assento.lastAction = undefined;

  mesa.saindo.delete(userId);
  tentarIniciarMao(mesa);
  reagendar(mesa);
  publicar(mesa);
  return { seat: vaga, stack };
}

/**
 * Sai do assento. No meio da mão o jogador folda na hora e a vaga é limpa
 * quando a mão termina (as fichas já apostadas continuam no pote). Fora de mão,
 * a vaga é liberada imediatamente. O cashout da sessão é REST, à parte.
 */
export function sairMesa(mesaId: string, userId: string): boolean {
  const mesa = mesas.get(mesaId);
  if (!mesa) return false;
  const indice = indiceDoJogador(mesa, userId);
  if (indice < 0) return false;

  if (emMao(mesa)) {
    mesa.saindo.add(userId);
    if (desistir(mesa, indice)) depoisDaAcao(mesa);
    publicar(mesa);
  } else {
    mesa.estado.seats[indice] = assentoVazio(indice);
    publicar(mesa);
  }
  return true;
}

/** Marca o assento como foldado sem depender de ser a vez dele. */
function desistir(mesa: Mesa, indice: number): boolean {
  const assento = mesa.estado.seats[indice];
  if (!assento || assento.folded) return false;
  if (mesa.estado.actor === indice) {
    mesa.estado = act(mesa.estado, { type: "fold" });
    return true;
  }
  assento.folded = true;
  assento.hasActed = true;
  assento.lastAction = "Fold";
  // Fora da vez só encerra a mão se sobrar um: o ator da vez continua devendo
  // ação, então não se avança a rua por causa de quem saiu.
  if (mesa.estado.seats.filter((seat) => !seat.folded).length <= 1) {
    mesa.estado = afterAdvance(mesa.estado);
  }
  return true;
}

/** Aplica a ação do jogador da vez, validada por `legalActions`. */
export function acao(mesaId: string, userId: string, entrada: AcaoPedida): void {
  const mesa = exigirMesa(mesaId);
  const indice = indiceDoJogador(mesa, userId);
  if (indice < 0) throw new ErroPoker("nao_sentado");
  if (mesa.estado.actor !== indice) throw new ErroPoker("fora_da_vez");

  const limpa = validarAcao(entrada, legalActions(mesa.estado));
  mesa.estado = act(mesa.estado, limpa);
  depoisDaAcao(mesa);
  publicar(mesa);
}

function validarAcao(
  entrada: AcaoPedida,
  legal: ReturnType<typeof legalActions>,
): { type: "fold" | "check" | "call" | "bet" | "raise" | "allin"; amount?: number } {
  const tipo = entrada?.type;
  if (tipo === "fold") {
    if (!legal.canFold) throw new ErroPoker("acao_invalida");
    return { type: "fold" };
  }
  if (tipo === "check") {
    if (!legal.canCheck) throw new ErroPoker("acao_invalida");
    return { type: "check" };
  }
  if (tipo === "call") {
    if (legal.callAmount <= 0) throw new ErroPoker("acao_invalida");
    return { type: "call" };
  }
  if (tipo === "allin") {
    if (!legal.allIn) throw new ErroPoker("acao_invalida");
    return { type: "allin" };
  }
  if (tipo === "bet" || tipo === "raise") {
    if (!legal.canRaise) throw new ErroPoker("acao_invalida");
    const amount = entrada?.amount;
    if (
      typeof amount !== "number" ||
      !Number.isInteger(amount) ||
      amount < legal.minRaiseTo ||
      amount > legal.maxRaiseTo
    ) {
      throw new ErroPoker("valor_invalido");
    }
    return { type: tipo, amount };
  }
  throw new ErroPoker("acao_invalida");
}

// ── Turno e andamento da mão ───────────────────────────────────────────────

function definirTurno(mesa: Mesa): void {
  const ativo = mesa.estado.actor >= 0 && emMao(mesa);
  mesa.turnEndsAt = ativo ? relogio() + duracaoTurnoMs : null;
}

function depoisDaAcao(mesa: Mesa): void {
  if (isHandOver(mesa.estado)) {
    mesa.turnEndsAt = null;
    mesa.maoFinalizadaEm = relogio();
    limparSaidas(mesa);
  } else {
    definirTurno(mesa);
  }
  reagendar(mesa);
}

/** Limpa as vagas de quem pediu para sair, agora que a mão terminou. */
function limparSaidas(mesa: Mesa): void {
  if (!isHandOver(mesa.estado)) return;
  for (const userId of mesa.saindo) {
    const indice = indiceDoJogador(mesa, userId);
    if (indice >= 0) mesa.estado.seats[indice] = assentoVazio(indice);
  }
  mesa.saindo.clear();
}

function tentarIniciarMao(mesa: Mesa): boolean {
  if (emMao(mesa)) return false;
  if (mesa.maoFinalizadaEm !== null && relogio() < mesa.maoFinalizadaEm + pausaMaoMs) return false;
  const comFichas = mesa.estado.seats.filter((seat) => seat.userId && seat.stack > 0).length;
  if (comFichas < 2) {
    mesa.estado.message = "Aguardando mais jogadores com fichas.";
    return false;
  }
  mesa.estado = startHand(mesa.estado);
  mesa.maoFinalizadaEm = null;
  definirTurno(mesa);
  return true;
}

function reagendar(mesa: Mesa): void {
  if (mesa.timer) {
    clearTimeout(mesa.timer);
    mesa.timer = null;
  }
  if (!timersAutomaticos) return;

  const eventos: number[] = [];
  if (mesa.turnEndsAt !== null && emMao(mesa)) eventos.push(mesa.turnEndsAt);
  if (isHandOver(mesa.estado) && mesa.maoFinalizadaEm !== null) {
    eventos.push(mesa.maoFinalizadaEm + pausaMaoMs);
  }
  if (!eventos.length) return;

  const atraso = Math.max(0, Math.min(...eventos) - relogio());
  mesa.timer = setTimeout(() => {
    mesa.timer = null;
    processar(mesa.id);
  }, atraso);
  mesa.timer.unref?.();
}

/**
 * Processa o relógio da mesa: aplica check/fold quando o turno venceu e inicia
 * a mão seguinte quando a pausa passou. Os timers reais chamam isto; os testes
 * injetam o relógio e chamam direto (sem dormir).
 */
export function processarTimers(mesaId?: string): void {
  const alvos = mesaId ? [mesaId] : Array.from(mesas.keys());
  for (const id of alvos) {
    const mesa = mesas.get(id);
    if (!mesa) continue;
    let mudou = false;
    const agora = relogio();

    // Mesa em mão sem relógio armado (timer perdido): rearma aqui, senão o
    // turno nunca vence e a mesa fica parada esperando uma ação que não vem.
    if (emMao(mesa) && mesa.estado.actor >= 0 && mesa.turnEndsAt === null) {
      definirTurno(mesa);
      reagendar(mesa);
    }

    if (
      mesa.turnEndsAt !== null &&
      agora >= mesa.turnEndsAt &&
      emMao(mesa) &&
      mesa.estado.actor >= 0
    ) {
      const legal = legalActions(mesa.estado);
      const acaoAutomatica = legal.canCheck ? "check" : "fold";
      console.log(
        `[poker] ${id}: turno vencido no assento ${mesa.estado.actor} -> ${acaoAutomatica}`,
      );
      mesa.estado = act(mesa.estado, acaoAutomatica === "check" ? { type: "check" } : { type: "fold" });
      depoisDaAcao(mesa);
      mudou = true;
    }

    if (isHandOver(mesa.estado) && mesa.maoFinalizadaEm !== null) {
      if (agora >= mesa.maoFinalizadaEm + pausaMaoMs && tentarIniciarMao(mesa)) {
        reagendar(mesa);
        mudou = true;
      }
    }

    if (mudou) publicar(mesa);
  }
}

// ── Leitura (o único caminho para o cliente) ──────────────────────────────

function processar(id: string): void {
  processarTimers(id);
}

/**
 * Redige o estado para um jogador: sem `deck`, `seat.cards` só do próprio
 * assento e, no showdown, só dos assentos que não foldaram. `board` é público.
 */
export function redigirEstado(estado: PokerState, userId: string): EstadoRedigido {
  const revelarMao = estado.showdown === true;
  return {
    seats: estado.seats.map((seat) => {
      const propria = Boolean(seat.userId) && seat.userId === userId;
      const revelada = revelarMao && !seat.folded && Boolean(seat.userId);
      return {
        id: seat.id,
        name: seat.name,
        avatar: seat.avatar,
        tint: seat.tint,
        stack: seat.stack,
        bet: seat.bet,
        total: seat.total,
        folded: seat.folded,
        allIn: seat.allIn,
        hasActed: seat.hasActed,
        lastAction: seat.lastAction,
        won: seat.won,
        shown: seat.shown,
        cards: propria || revelada ? seat.cards.map((card) => ({ ...card })) : [],
        temCartas: seat.cards.length > 0,
        vazio: !seat.userId,
        voce: propria,
      };
    }),
    board: estado.board.map((card) => ({ ...card })),
    street: estado.street,
    dealer: estado.dealer,
    actor: estado.actor,
    toCall: estado.toCall,
    minRaiseTo: estado.minRaiseTo,
    maxRaiseTo: estado.maxRaiseTo,
    sb: estado.sb,
    bb: estado.bb,
    handNo: estado.handNo,
    log: estado.log.map((entry) => ({ ...entry })),
    awards: estado.awards.map((award) => ({ ...award })),
    showdown: estado.showdown,
    message: estado.message,
  };
}

export function snapshot(mesaId: string, userId: string): SnapshotMesa | null {
  const mesa = mesas.get(mesaId);
  if (!mesa) return null;
  return {
    tableId: mesa.id,
    lugares: mesa.lugares,
    pote: potTotal(mesa.estado),
    turnEndsAt: mesa.turnEndsAt,
    ...redigirEstado(mesa.estado, userId),
  };
}
