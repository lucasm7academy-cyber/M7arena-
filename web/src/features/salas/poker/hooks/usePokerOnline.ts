// Mesa ONLINE da Sala M7: a tela desenha o estado do servidor.
//
// O motor local (`domain/engine.ts`) continua existindo só para a demo de
// layout (`?demo=1`, DEV). Numa partida real, quem manda é `/ws/poker`:
//   1. `api.poker.buyIn` debita o buy-in e abre a sessão (REST, autoridade);
//   2. o socket abre com o cookie `m7_session` e assina a mesa;
//   3. `poker_sit` senta o jogador (as fichas vêm da sessão já debitada);
//   4. cada `poker_state` substitui o estado da tela — nunca há motor local;
//   5. `poker_action` só transporta a intenção; o servidor valida e publica;
//   6. ao sair, `poker_leave` libera a vaga e `api.poker.cashOut` devolve o
//      stack ao saldo em E.
//
// O servidor só envia as cartas do próprio jogador e, no showdown, de quem não
// foldou. Assento com cartas fechadas chega como `cards: []` + `temCartas:
// true`; o mapeamento marca `ocultas` para o assento desenhar o verso.
//
// Reconexão: backoff de 1s, 2s, 4s… até 10s. Ao abrir de novo o socket, o
// cliente reenvia `poker_subscribe` e, no primeiro estado, `poker_sit` — as
// duas operações são idempotentes no servidor, então a vaga e o stack voltam.
//
// Espectador (sem sessão): o servidor aceita o socket e o `poker_subscribe`;
// a redação chega com `voce: false` e nenhuma carta fechada. Nesse modo não há
// buy-in, `poker_sit` nem cashout — o clique na vaga leva ao login.
//
// Polling de segurança: além do socket, um `GET /poker/tables/:id/state` de 5 s
// mantém a tela viva se o socket morrer ou o proxy engolir `poker_state`. Ele
// fica quieto com socket saudável (estado há menos de 10 s), pausa em aba oculta
// e só aplica resposta mais nova que a tela.
//
// Se o `poker_sit` falhar (ou a mesa não confirmar o assento em 10 s), o
// buy-in é devolvido com `cashOut(sessionId, buyIn)`: o saldo em E não fica preso
// numa sessão aberta que nunca virou assento.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../../../contexts/AuthContext';
import { api } from '../../../../lib/api';
import { agoraServidor, registrarServerTime } from '../../../../lib/clockSync';
import type {
  Action,
  Card,
  LegalActions,
  LogEntry,
  PokerState,
  Seat,
  Street,
} from '../domain/engine';
import type { PokerRoom } from '../domain/lobby-data';

export type PokerPhase = 'login' | 'carregando' | 'sem-saldo' | 'erro' | 'mesa';

/** Duração de referência do turno (o servidor manda o fim exato em `turnEndsAt`). */
export const TURNO_MS_ONLINE = 30_000;
const RECONEXAO_BASE_MS = 1_000;
const RECONEXAO_MAX_MS = 10_000;
const AVISO_MS = 4_500;
/** Tempo máximo entre `poker_sit` e o assento do herói aparecer no estado. */
const SEM_ASSENTO_MS = 10_000;
/** Polling de segurança: só cobre socket mudo/caído (`GET /tables/:id/state`). */
const POLLING_MS = 5_000;
/** Socket saudável = recebeu `poker_state` há menos que isto. Acima, é mudo. */
const SOCKET_MUDO_MS = 10_000;

export interface ResultadoSaque {
  ok: boolean;
  payout: number;
  /** Sessão já estava fechada no servidor (resposta perdida, cashout repetido). */
  jaEncerrada?: boolean;
}

/** Assento como o servidor redige: sem `deck` e sem as cartas dos outros. */
export interface AssentoOnline {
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

/** `poker_state` do servidor (uma redação por jogador). */
export interface EstadoOnline {
  tableId: string;
  lugares: number;
  pote: number;
  turnEndsAt: number | null;
  seats: AssentoOnline[];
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

/** Estado que a tela desenha: vocabulário do motor + marcações da mesa online. */
export type EstadoMesa = Omit<PokerState, 'seats'> & {
  seats: (Seat & { ocultas?: boolean; vazio?: boolean })[];
};

export interface UsePokerOnline {
  fase: PokerPhase;
  mensagem: string | null;
  /** Aviso passageiro do servidor (`poker_error`) para o console da mesa. */
  aviso: string | null;
  falta: number;
  /** Saldo do site em E (moeda única), lido de `wallet.mc`. */
  saldo: number | null;
  sessaoId: string | null;
  estado: EstadoMesa | null;
  heroi: Seat | null;
  versao: number;
  pote: number;
  legal: LegalActions | null;
  ehVezDoHeroi: boolean;
  maoEncerrada: boolean;
  emJogo: boolean;
  /** Socket da mesa aberto e assinado. */
  conectado: boolean;
  /** Sem sessão: assina a mesa só para assistir (sem buy-in, sem assento). */
  expectador: boolean;
  /** Logado, mas o buy-in não coube no saldo: a mesa abre em modo leitura. */
  semSaldo: boolean;
  /** Tempo restante do turno atual em ms (0 quando não há turno ativo). */
  turnoRestanteMs: number;
  turnoTotalMs: number;
  sacando: boolean;
  erroSaque: string | null;
  agir: (acao: Action) => void;
  /** Pede a vaga escolhida (`seat`); sem sessão aberta, compra a entrada antes. */
  sentar: (seat?: number) => void;
  /** Sai da vaga devolvendo o caixa e permanece na mesa escolhendo outra. */
  sairDaVaga: () => Promise<ResultadoSaque>;
  sair: () => Promise<ResultadoSaque>;
  tentarDeNovo: () => void;
}

const MENSAGENS: Record<string, string> = {
  saldo_insuficiente: 'Saldo insuficiente em E para o buy-in desta mesa.',
  insuficiente: 'Saldo insuficiente em E para o buy-in desta mesa.',
  nao_autenticado: 'Sua sessão expirou. Entre novamente para sentar na mesa.',
  nao_autorizado: 'Sua sessão expirou. Entre novamente para sentar na mesa.',
  mesa_cheia: 'Esta mesa lotou. Volte à lista e escolha outra sala.',
  mesa_lotada: 'Esta mesa lotou. Volte à lista e escolha outra sala.',
  mesa_invalida: 'Esta mesa não está mais disponível.',
  mesa_nao_encontrada: 'Esta mesa não está mais disponível.',
  sessao_ativa: 'Você já tem uma mesa aberta. Saia dela antes de entrar em outra.',
  sessao_nao_encontrada: 'Sua sessão de mesa não existe mais. Entre de novo.',
  sessao_invalida: 'Sua sessão de mesa não existe mais. Entre de novo.',
  sessao_encerrada: 'Esta sessão de mesa já foi encerrada.',
  sala_invalida: 'Esta mesa não está mais disponível.',
  valor_invalido: 'O valor informado para esta mesa é inválido.',
  dados_invalidos: 'O servidor recusou os dados da mesa. Tente de novo.',
  falha_rede: 'Falha de conexão. Confira sua internet e tente de novo.',
  senha_incorreta: 'Senha incorreta. Volte às mesas e tente novamente.',
  senha_invalida: 'Senha incorreta. Volte às mesas e tente novamente.',
};

/** Erros do protocolo que aparecem no console da mesa sem derrubar a partida. */
const MENSAGENS_SOCKET: Record<string, string> = {
  fora_da_vez: 'Não é a sua vez nesta mesa.',
  acao_invalida: 'Essa ação não vale agora. A mesa seguiu sem ela.',
  valor_invalido: 'Valor de aposta fora do permitido. Ajuste o slider e tente de novo.',
  assento_ocupado: 'Essa vaga acabou de ser ocupada.',
  assento_invalido: 'Vaga inválida nesta mesa. Escolha outra cadeira.',
  mao_em_andamento: 'Aguarde a mão terminar para trocar de vaga.',
  sem_sessao: 'Sua sessão de mesa não existe mais. Saia e entre de novo.',
  nao_sentado: 'Você não está sentado nesta mesa.',
  nao_inscrito: 'Reconectando à mesa… tente de novo em instantes.',
  rate_limited: 'Calma nas ações: aguarde um instante antes de agir de novo.',
  mensagem_invalida: 'A mesa não entendeu a mensagem. Sua ação não foi aplicada.',
  erro_interno: 'A mesa encontrou um problema. Tente a ação de novo.',
  sem_fichas: 'Sem fichas nesta mesa. Saia para devolver o saldo em E.',
};

/** Falhas de assinatura/assento: não há mesa para desenhar, então vai à tela de erro. */
const ERROS_FATAIS = new Set([
  'mesa_cheia',
  'mesa_lotada',
  'mesa_invalida',
  'mesa_nao_encontrada',
  'sessao_nao_encontrada',
  'sessao_invalida',
  'sem_fichas',
  'nao_autenticado',
  'nao_autorizado',
]);

function codigoConhecido(codigo?: string): string | null {
  if (!codigo) return null;
  const chave = String(codigo).toLowerCase().trim();
  if (MENSAGENS[chave]) return chave;
  if (chave.includes('saldo') || chave.includes('funds')) return 'saldo_insuficiente';
  return null;
}

function mensagemErro(codigo?: string): string {
  const chave = codigoConhecido(codigo);
  if (chave) return MENSAGENS[chave];
  return 'Não foi possível completar a operação da mesa. Tente de novo.';
}

/**
 * URL do socket da mesa. Em produção o nginx encaminha `/ws` no mesmo host; no
 * `npm run dev` o realtime escuta em `:3001` (o Vite não faz proxy de `/ws`).
 * `VITE_REALTIME_URL` permite apontar para outro host explicitamente.
 */
function urlDoSocket(tableId: string): string {
  const env = (import.meta as any).env ?? {};
  const override = typeof env.VITE_REALTIME_URL === 'string' ? env.VITE_REALTIME_URL.trim() : '';
  const base =
    override ||
    (env.DEV === true && location.port !== '3001'
      ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:3001`
      : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  return `${base.replace(/\/+$/, '')}/ws/poker?table=${encodeURIComponent(tableId)}`;
}

/** Converte a redação do servidor no vocabulário que PokerSurface/PokerSeat já usam. */
export function paraEstadoMesa(bruto: EstadoOnline): EstadoMesa {
  return {
    seats: bruto.seats.map((assento) => {
      const cartas = Array.isArray(assento.cards) ? assento.cards : [];
      return {
        id: assento.id,
        name: assento.name,
        avatar: assento.avatar,
        tint: assento.tint,
        isHero: assento.voce === true,
        bot: false,
        style: 'balanced',
        stack: assento.stack,
        bet: assento.bet,
        total: assento.total,
        cards: cartas,
        // Cartas fechadas: o servidor manda o contador, não as cartas.
        ocultas: assento.voce !== true && cartas.length === 0 && assento.temCartas === true,
        vazio: assento.vazio === true,
        folded: assento.folded,
        allIn: assento.allIn,
        hasActed: assento.hasActed,
        lastAction: assento.lastAction,
        won: assento.won,
        shown: assento.shown,
      };
    }),
    board: Array.isArray(bruto.board) ? bruto.board : [],
    deck: [],
    street: bruto.street,
    dealer: bruto.dealer,
    actor: bruto.actor,
    toCall: bruto.toCall,
    minRaiseTo: bruto.minRaiseTo,
    maxRaiseTo: bruto.maxRaiseTo,
    sb: bruto.sb,
    bb: bruto.bb,
    handNo: bruto.handNo,
    log: Array.isArray(bruto.log) ? bruto.log : [],
    awards: Array.isArray(bruto.awards) ? bruto.awards : [],
    showdown: bruto.showdown === true,
    message: bruto.message ?? '',
  };
}

/**
 * Ações legais do assento da vez, derivadas do estado do servidor com as mesmas
 * fórmulas do motor (`legalActions`). O servidor continua validando tudo: isto
 * só desabilita botões e limita o slider.
 */
function legalDoAssento(estado: EstadoMesa | null, ehVezDoHeroi: boolean): LegalActions | null {
  if (!estado || !ehVezDoHeroi) return null;
  const assento = estado.seats[estado.actor];
  if (!assento) return null;
  const toCall = Math.max(0, estado.toCall);
  const callAmount = Math.min(toCall, assento.stack);
  const maxRaiseTo = assento.bet + assento.stack;
  // `estado.minRaiseTo` já vem do servidor; o piso `maxBet + bb` cobre rodadas
  // em que a mesa ainda não recalculou o mínimo.
  const minRaiseTo = Math.min(maxRaiseTo, Math.max(estado.minRaiseTo, assento.bet + toCall + estado.bb));
  return {
    canFold: true,
    canCheck: toCall === 0,
    callAmount,
    minRaiseTo,
    maxRaiseTo,
    canRaise: assento.stack > callAmount,
    allIn: assento.stack > 0,
  };
}

function demoAtivo(): boolean {
  return (
    (import.meta as any).env?.DEV === true &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('demo') === '1'
  );
}

export function usePokerOnline(room: PokerRoom, tableId: string, password?: string): UsePokerOnline {
  const { user, isLoading: autenticacaoCarregando } = useAuth();
  const { id: roomId, buyIn } = room;
  const alvo = (tableId || roomId).trim();

  const [fase, setFase] = useState<PokerPhase>('carregando');
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [falta, setFalta] = useState(0);
  const [saldo, setSaldo] = useState<number | null>(null);
  const [sessaoId, setSessaoId] = useState<string | null>(null);
  const [estado, setEstado] = useState<EstadoMesa | null>(null);
  const [versao, setVersao] = useState(0);
  const [pote, setPote] = useState(0);
  const [conectado, setConectado] = useState(false);
  const [sacando, setSacando] = useState(false);
  const [erroSaque, setErroSaque] = useState<string | null>(null);
  const [turnoFim, setTurnoFim] = useState<number | null>(null);
  const [turnoRestanteMs, setTurnoRestanteMs] = useState(0);
  const [tentativa, setTentativa] = useState(0);
  const [semSaldo, setSemSaldo] = useState(false);

  const estadoRef = useRef<EstadoMesa | null>(null);
  const sessaoRef = useRef<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconexaoRef = useRef<number | null>(null);
  const avisoTimerRef = useRef<number | null>(null);
  const backoffRef = useRef(RECONEXAO_BASE_MS);
  const bootKeyRef = useRef<string | null>(null);
  const vivoRef = useRef(true);
  const fechandoRef = useRef(false);
  const sacandoRef = useRef(false);
  const maoRef = useRef(-1);
  /** O socket atual é de espectador (sem sessão): nunca manda `poker_sit`. */
  const expectadorRef = useRef(false);
  /** Logado sem saldo: assina a mesa em modo leitura, sem comprar entrada. */
  const semSaldoRef = useRef(false);
  /** `poker_sit` enviado e assento do herói ainda não apareceu no estado. */
  const aguardandoAssentoRef = useRef(false);
  /** Vaga pedida com o socket fora; o próximo `poker_state` reenvia `poker_sit`. */
  const assentoPendenteRef = useRef<number | null>(null);
  const assentoTimerRef = useRef<number | null>(null);
  const reembolsoRef = useRef(false);
  /** O herói já ocupou alguma cadeira nesta sessão (distingue buy-in parado). */
  const teveAssentoRef = useRef(false);
  /** Identifica a execução do efeito; callbacks de socket antigos se descartam. */
  const geracaoRef = useRef(0);
  /** Espelho de `conectado`: o polling lê sem depender do render. */
  const conectadoRef = useRef(false);
  /** Epoch ms do último `poker_state` vindo do socket (0 = nenhum ainda). */
  const ultimoEstadoEmRef = useRef(0);
  /** Fim do turno vigente na tela, para comparar respostas atrasadas do REST. */
  const turnoFimRef = useRef<number | null>(null);
  /** Requisição de polling em voo: nunca duas ao mesmo tempo. */
  const pollingEmVooRef = useRef(false);

  const demo = useMemo(() => demoAtivo(), []);

  const mostrarAviso = useCallback((texto: string) => {
    setAviso(texto);
    if (avisoTimerRef.current !== null) window.clearTimeout(avisoTimerRef.current);
    avisoTimerRef.current = window.setTimeout(() => {
      avisoTimerRef.current = null;
      setAviso(null);
    }, AVISO_MS);
  }, []);

  const enviarMensagem = useCallback((payload: unknown): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  }, []);

  // Relógio único: `/api/health` devolve o `timestamp` do servidor (ISO). Sem
  // ele, `agoraServidor()` cai no `Date.now()` local, sem quebrar a mesa.
  const sincronizarRelogio = useCallback(async () => {
    try {
      const resposta = await api.get<{ timestamp?: string }>('/health');
      const timestamp = resposta?.timestamp ? new Date(resposta.timestamp).getTime() : NaN;
      if (Number.isFinite(timestamp)) registrarServerTime(timestamp);
    } catch {
      /* mantém o offset atual */
    }
  }, []);

  /** Marca conexão no estado da tela e no espelho lido pelo polling. */
  const marcarConectado = useCallback((valor: boolean) => {
    conectadoRef.current = valor;
    setConectado(valor);
  }, []);

  /**
   * Aplica um `poker_state` (socket ou REST): mesma redação, mesmo desenho.
   * Devolve o estado mapeado para quem precisa Checar assento/turno.
   */
  const aplicarEstadoRemoto = useCallback(
    (bruto: EstadoOnline): EstadoMesa => {
      const mapeado = paraEstadoMesa(bruto);
      if (mapeado.seats.some((assento) => assento.isHero)) teveAssentoRef.current = true;
      estadoRef.current = mapeado;
      setEstado(mapeado);
      setPote(
        typeof bruto.pote === 'number'
          ? bruto.pote
          : mapeado.seats.reduce((soma, assento) => soma + assento.total, 0),
      );
      const fim = typeof bruto.turnEndsAt === 'number' ? bruto.turnEndsAt : null;
      turnoFimRef.current = fim;
      setTurnoFim(fim);
      setVersao((v) => v + 1);
      setFase('mesa');

      // Relógio: nova mão é o momento natural de remedir o offset.
      if (bruto.handNo !== maoRef.current) {
        maoRef.current = bruto.handNo;
        void sincronizarRelogio();
      }
      return mapeado;
    },
    [sincronizarRelogio],
  );

  /* ---------------- vaga: pedido, prazo e reembolso ---------------- */

  const limparTimerAssento = useCallback(() => {
    if (assentoTimerRef.current !== null) {
      window.clearTimeout(assentoTimerRef.current);
      assentoTimerRef.current = null;
    }
  }, []);

  /**
   * Falha de assento: devolve o buy-in e encerra a mesa. Só vale para quem ainda
   * está SEM vaga — uma troca de cadeira recusada não reembolsa nada.
   */
  const reembolsarAssento = useCallback(
    (motivo: string) => {
      const sessao = sessaoRef.current;
      if (!sessao || reembolsoRef.current) return;
      reembolsoRef.current = true;
      aguardandoAssentoRef.current = false;
      assentoPendenteRef.current = null;
      limparTimerAssento();
      sessaoRef.current = null;
      setSessaoId(null);
      teveAssentoRef.current = false;
      setMensagem(motivo);
      setFase('erro');
      marcarConectado(false);
      fechandoRef.current = true;
      if (reconexaoRef.current !== null) {
        window.clearTimeout(reconexaoRef.current);
        reconexaoRef.current = null;
      }
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          ws.close();
        } catch {
          /* já fechado */
        }
      }
      void api.poker
        .cashOut(sessao, buyIn)
        .then((resposta) => {
          if (typeof resposta?.saldo === 'number') setSaldo(resposta.saldo);
        })
        .catch(() => {
          // Reembolso não confirmou: devolve a sessão para o botão manual da
          // tela de erro ("Devolver caixa e sair").
          sessaoRef.current = sessao;
          setSessaoId(sessao);
          setMensagem(
            `${motivo} Não foi possível devolver o buy-in agora — use "Devolver caixa e sair".`,
          );
        });
    },
    [buyIn, limparTimerAssento, marcarConectado],
  );

  /** 10 s sem o assento do herói confirmado devolve o buy-in. */
  const armarTimerAssento = useCallback(() => {
    limparTimerAssento();
    assentoTimerRef.current = window.setTimeout(() => {
      assentoTimerRef.current = null;
      if (!aguardandoAssentoRef.current) return;
      reembolsarAssento(
        'A mesa não confirmou seu assento em 10 segundos. Seu buy-in foi devolvido.',
      );
    }, SEM_ASSENTO_MS);
  }, [limparTimerAssento, reembolsarAssento]);

  /* ---------------- conexão + buy-in ---------------- */

  useEffect(() => {
    // A demo de layout não abre socket nem gasta buy-in: a tela usa o motor
    // local por um caminho separado (usePokerRoom) e nem monta este hook.
    if (demo) return;
    // Enquanto `/auth/me` não responde não dá para dizer se é jogador ou
    // espectador; conectar antes abriria um socket anônimo para quem tem sessão.
    if (autenticacaoCarregando) return;

    const visitante = !user;
    const geracao = ++geracaoRef.current;

    vivoRef.current = true;
    fechandoRef.current = false;
    expectadorRef.current = visitante;
    semSaldoRef.current = false;
    setSemSaldo(false);
    reembolsoRef.current = false;
    teveAssentoRef.current = false;
    aguardandoAssentoRef.current = false;
    assentoPendenteRef.current = null;
    limparTimerAssento();

    /** Este efeito/este socket ainda é o atual? */
    const atual = () => geracaoRef.current === geracao && vivoRef.current;

    const agendarReconexao = () => {
      if (!atual() || reconexaoRef.current !== null) return;
      const atraso = backoffRef.current;
      backoffRef.current = Math.min(atraso * 2, RECONEXAO_MAX_MS);
      reconexaoRef.current = window.setTimeout(() => {
        reconexaoRef.current = null;
        if (atual()) abrir();
      }, atraso);
    };

    /**
     * Falha de assento: `reembolsarAssento` (fora do efeito) devolve o buy-in e
     * encerra a mesa. A vaga nunca existiu para o jogador, então o valor certo
     * é o próprio buy-in — não um stack que ele nunca viu.
     */
    const tratarErro = (codigo: string) => {
      const texto = MENSAGENS_SOCKET[codigo] ?? 'A mesa recusou a última mensagem. Tente de novo.';

      // Recusa da vaga pedida: não é falha de buy-in. O jogador continua na
      // mesa e pode clicar em outra cadeira (troca no meio da mão é a única que
      // exige esperar a mão terminar).
      if (codigo === 'assento_ocupado' || codigo === 'assento_invalido' || codigo === 'mao_em_andamento') {
        if (codigo !== 'mao_em_andamento') {
          aguardandoAssentoRef.current = false;
          limparTimerAssento();
        }
        mostrarAviso(texto);
        return;
      }

      // Erro enquanto o assento está sendo pedido = falha real de `poker_sit`.
      if (aguardandoAssentoRef.current && sessaoRef.current) {
        reembolsarAssento(`${MENSAGENS_SOCKET[codigo] ?? texto} Seu buy-in foi devolvido.`);
        return;
      }
      if (ERROS_FATAIS.has(codigo)) {
        setMensagem(MENSAGENS[codigo] ?? texto);
        setFase('erro');
        marcarConectado(false);
        fechandoRef.current = true;
        if (reconexaoRef.current !== null) {
          window.clearTimeout(reconexaoRef.current);
          reconexaoRef.current = null;
        }
        try {
          wsRef.current?.close();
        } catch {
          /* socket já fechado */
        }
        wsRef.current = null;
        return;
      }
      mostrarAviso(texto);
    };

    const receber = (evento: MessageEvent) => {
      if (!atual()) return;
      let msg: any;
      try {
        msg = JSON.parse(String(evento.data));
      } catch {
        return; // mensagem não-JSON é ignorada
      }

      if (msg?.t === 'poker_state' && msg.state) {
        const bruto = msg.state as EstadoOnline;
        const mapeado = aplicarEstadoRemoto(bruto);
        ultimoEstadoEmRef.current = Date.now();
        const temHeroi = mapeado.seats.some((assento) => assento.isHero);
        if (temHeroi) {
          // Assento confirmado: o prazo de 10 s não vale mais.
          aguardandoAssentoRef.current = false;
          limparTimerAssento();
        }
        marcarConectado(true);

        // NADA de sentar automático: a cadeira é escolha do jogador. Só
        // reenviamos uma vaga que ficou pendente porque o socket estava fora
        // no momento do clique (e apenas se o herói ainda não está sentado).
        if (!temHeroi && assentoPendenteRef.current !== null) {
          const indice = assentoPendenteRef.current;
          assentoPendenteRef.current = null;
          if (enviarMensagem({ t: 'poker_sit', seat: indice })) {
            aguardandoAssentoRef.current = true;
            armarTimerAssento();
          }
        }
        return;
      }

      if (msg?.t === 'poker_error') tratarErro(String(msg.erro ?? ''));
    };

    function abrir() {
      if (!atual()) return;
      fechandoRef.current = false;

      let ws: WebSocket;
      try {
        ws = new WebSocket(urlDoSocket(alvo));
      } catch {
        agendarReconexao();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (!atual()) {
          try {
            ws.close();
          } catch {
            /* já fechado */
          }
          return;
        }
        if (reconexaoRef.current !== null) {
          window.clearTimeout(reconexaoRef.current);
          reconexaoRef.current = null;
        }
        backoffRef.current = RECONEXAO_BASE_MS;
        marcarConectado(true);
        // Espectador assina igual: o servidor aceita sem sessão e redige sem
        // cartas fechadas. Sentar/agir são recusados com `nao_autenticado`.
        ws.send(JSON.stringify({ t: 'poker_subscribe', tableId: alvo }));
      };

      ws.onmessage = receber;

      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (!atual()) return;
        marcarConectado(false);
        // Queda de rede não é falha de assento: o prazo de 10 s é reiniciado
        // quando o próximo `poker_sit` sair, depois da reconexão.
        aguardandoAssentoRef.current = false;
        limparTimerAssento();
        if (fechandoRef.current) return;
        // Queda no meio da mão: o estado da mesa continua na tela (congelado) e
        // o backoff reconecta; ao reabrir, subscribe + sit restauram a vaga.
        agendarReconexao();
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          /* já fechado */
        }
      };
    }

    async function entrar() {
      setFase('carregando');
      setMensagem(null);
      setFalta(0);
      void sincronizarRelogio();

      /**
       * Logado sem saldo em E não vira tela de bloqueio: o socket assina a mesa
       * em modo leitura (sem `poker_sit`) e o console oferece o depósito.
       */
      const abrirComoLeitor = (saldoAtual: number | null) => {
        setFalta(saldoAtual === null ? buyIn : Math.max(0, buyIn - saldoAtual));
        setMensagem(null);
        semSaldoRef.current = true;
        setSemSaldo(true);
        abrir();
      };

      // Lê o saldo para o cabeçalho/aviso. Mesmo abaixo do buy-in seguimos
      // para o POST: o servidor reaproveita uma sessão já aberta nesta mesa
      // (reload no meio da mão), que não cobra nem exige saldo livre.
      let saldoAtual: number | null = null;
      try {
        const carteira = await api.wallet.balance();
        saldoAtual = typeof carteira?.mc === 'number' ? carteira.mc : null;
        setSaldo(saldoAtual);
      } catch {
        // Sem leitura do saldo seguimos para o buy-in: o servidor é a autoridade.
      }

      try {
        const resposta = await api.poker.buyIn(roomId, buyIn, password);

        // A tela saiu enquanto o POST corria: devolve o buy-in em vez de deixar
        // a sessão aberta sem ninguém para fazer o cashout.
        if (!atual()) {
          if (resposta?.ok && resposta.sessionId) void api.poker.cashOut(resposta.sessionId, buyIn);
          return;
        }

        if (!resposta?.ok || !resposta.sessionId) {
          const atualSaldo = typeof resposta?.saldo === 'number' ? resposta.saldo : saldoAtual;
          if (atualSaldo !== null) setSaldo(atualSaldo);
          const chave = codigoConhecido(resposta?.erro);
          if (chave === 'saldo_insuficiente') {
            abrirComoLeitor(atualSaldo);
            return;
          }
          setMensagem(mensagemErro(resposta?.erro));
          setFase('erro');
          return;
        }

        sessaoRef.current = resposta.sessionId;
        teveAssentoRef.current = false;
        setSessaoId(resposta.sessionId);
        if (typeof resposta.saldo === 'number') setSaldo(resposta.saldo);
        abrir();
      } catch (erro) {
        const chave = codigoConhecido(erro instanceof Error ? erro.message : undefined);

        if (chave === 'saldo_insuficiente') {
          try {
            const carteira = await api.wallet.balance();
            const atual = typeof carteira?.mc === 'number' ? carteira.mc : null;
            setSaldo(atual);
            abrirComoLeitor(atual);
          } catch {
            abrirComoLeitor(saldoAtual);
          }
          return;
        }

        setMensagem(erro instanceof TypeError ? MENSAGENS.falha_rede : mensagemErro(chave ?? undefined));
        setFase('erro');
      }
    }

    // A chave trava o buy-in repetido (StrictMode roda o efeito duas vezes).
    // `tentativa` libera o botão "tentar de novo"; com sessão já aberta, o
    // retry apenas reconecta o socket em vez de debitar outro buy-in.
    // Espectador (sem `user`) não tem buy-in: só assina e assiste.
    const chave = visitante
      ? `visitante:${alvo}`
      : `${user.id}:${alvo}:${password ?? ''}`;
    if (visitante) {
      setMensagem(null);
      setFalta(0);
      abrir();
    } else if (bootKeyRef.current !== chave) {
      bootKeyRef.current = chave;
      sessaoRef.current = null;
      setSessaoId(null);
      void entrar();
    } else if (sessaoRef.current) {
      abrir();
    }

    return () => {
      vivoRef.current = false;
      fechandoRef.current = true;
      aguardandoAssentoRef.current = false;
      limparTimerAssento();
      if (reconexaoRef.current !== null) {
        window.clearTimeout(reconexaoRef.current);
        reconexaoRef.current = null;
      }
      if (avisoTimerRef.current !== null) {
        window.clearTimeout(avisoTimerRef.current);
        avisoTimerRef.current = null;
      }
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          ws.close();
        } catch {
          /* já fechado */
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, autenticacaoCarregando, alvo, roomId, buyIn, password, tentativa, demo]);

  /* ---------------- polling de segurança da mesa (socket mudo) ---------------- */

  // O `/ws/poker` continua sendo o caminho principal. Este polling de 5 s é a
  // rede de segurança para socket morto/proxy que não entrega `poker_state`:
  // fica quieto enquanto o socket está saudável, pausa em aba oculta e aplica
  // só estado mais novo que o da tela (resposta atrasada não sobrescreve).
  useEffect(() => {
    if (demo || autenticacaoCarregando) return;
    // Espectador assina sem sessão e também precisa do fallback; o jogador só
    // entra no poll depois do buy-in (senão o estado da mesa não é dele). O
    // modo leitura (logado sem saldo) assina sem sessão e também é coberto.
    const assistindo = !user;
    const ativo =
      fase === 'mesa' ||
      assistindo ||
      semSaldo ||
      (fase === 'carregando' && Boolean(sessaoId));
    if (!ativo) return;

    let vivo = true;

    /** O REST só entra se for mais novo que o estado atual (ou se o socket caiu). */
    const maisNovoQueATela = (bruto: EstadoOnline): boolean => {
      const atual = estadoRef.current;
      const socketFora = !conectadoRef.current || wsRef.current?.readyState !== WebSocket.OPEN;
      if (!atual || socketFora) return true;
      if (bruto.handNo !== atual.handNo) return bruto.handNo > atual.handNo;
      const fimNovo = typeof bruto.turnEndsAt === 'number' ? bruto.turnEndsAt : null;
      const fimAtual = turnoFimRef.current;
      if (fimNovo === null) return false;
      return fimAtual === null || fimNovo > fimAtual;
    };

    const consultar = async () => {
      if (!vivo || pollingEmVooRef.current) return;
      if (document.visibilityState === 'hidden') return;
      // Socket saudável = aberto e com estado recente. Mudo por 10 s ou fechado
      // (reconectando) libera o fetch.
      const saudavel =
        conectadoRef.current &&
        wsRef.current?.readyState === WebSocket.OPEN &&
        Date.now() - ultimoEstadoEmRef.current < SOCKET_MUDO_MS;
      if (saudavel) return;

      pollingEmVooRef.current = true;
      try {
        const resposta = await api.get<{ state?: EstadoOnline }>(
          `/poker/tables/${encodeURIComponent(alvo)}/state`,
        );
        const bruto = resposta?.state;
        if (!vivo || !bruto) return;
        if (maisNovoQueATela(bruto)) aplicarEstadoRemoto(bruto);
      } catch {
        // Silencioso: o socket segue sendo a fonte principal e o backoff já
        // reconecta. 429/erro de rede não viram aviso na mesa.
      } finally {
        pollingEmVooRef.current = false;
      }
    };

    const id = window.setInterval(() => {
      void consultar();
    }, POLLING_MS);

    // Volta da aba oculta/janela sem esperar o próximo tique.
    const aoVoltar = () => {
      if (document.visibilityState === 'visible') void consultar();
    };
    document.addEventListener('visibilitychange', aoVoltar);
    window.addEventListener('focus', aoVoltar);

    return () => {
      vivo = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', aoVoltar);
      window.removeEventListener('focus', aoVoltar);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo, autenticacaoCarregando, user, fase, sessaoId, semSaldo, alvo, aplicarEstadoRemoto]);

  /* ---------------- relógio do turno (hora do servidor) ---------------- */

  useEffect(() => {
    if (turnoFim === null) {
      setTurnoRestanteMs(0);
      return;
    }
    const tick = () => setTurnoRestanteMs(Math.max(0, turnoFim - agoraServidor()));
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [turnoFim]);

  /* ---------------- ações ---------------- */

  const agir = useCallback(
    (acao: Action) => {
      const atual = estadoRef.current;
      if (!atual || atual.actor < 0 || !atual.seats[atual.actor]?.isHero) {
        mostrarAviso('Não é a sua vez nesta mesa.');
        return;
      }
      const enviado = enviarMensagem({
        t: 'poker_action',
        action:
          typeof acao.amount === 'number'
            ? { type: acao.type, amount: Math.round(acao.amount) }
            : { type: acao.type },
      });
      if (!enviado) mostrarAviso('Conexão com a mesa caiu. Tentando reconectar…');
    },
    [enviarMensagem, mostrarAviso],
  );

  const sentar = useCallback(
    async (seat?: number) => {
      if (expectadorRef.current) {
        mostrarAviso('Entre na sua conta para sentar nesta mesa.');
        return;
      }
      if (semSaldoRef.current) {
        mostrarAviso('Sem fichas para sentar. Recarregue o saldo em E para comprar a entrada.');
        return;
      }
      // Saída da vaga no meio da mão: o assento ainda aparece no estado até a
      // mão terminar. Não compra entrada nova em cima da vaga em saída.
      if (!sessaoRef.current && estadoRef.current?.seats.some((assento) => assento.isHero)) {
        mostrarAviso('Aguarde a mão terminar para trocar de vaga.');
        return;
      }

      /** Pede a cadeira no socket; sem conexão, guarda para o próximo estado. */
      const pedirVaga = (indice?: number) => {
        const semAssento = !estadoRef.current?.seats.some((assento) => assento.isHero);
        if (!enviarMensagem({ t: 'poker_sit', seat: indice })) {
          if (typeof indice === 'number') assentoPendenteRef.current = indice;
          mostrarAviso('Sem conexão com a mesa. Tentando reconectar…');
          return;
        }
        assentoPendenteRef.current = null;
        if (semAssento) {
          // Ainda sem vaga: se o servidor não confirmar, o buy-in é devolvido.
          aguardandoAssentoRef.current = true;
          armarTimerAssento();
        }
      };

      if (sessaoRef.current) {
        // Sentado (troca de cadeira) ou sem vaga com sessão aberta: só pede.
        pedirVaga(seat);
        return;
      }

      // Sem sessão (saiu da vaga com cashout): compra a entrada de novo e
      // ocupa a cadeira escolhida. O `poker_sit` só sai depois da sessão.
      try {
        const resposta = await api.poker.buyIn(roomId, buyIn, password);
        if (!resposta?.ok || !resposta.sessionId) {
          const chave = codigoConhecido(resposta?.erro);
          if (chave === 'saldo_insuficiente') {
            setSemSaldo(true);
            semSaldoRef.current = true;
            const atual = typeof resposta?.saldo === 'number' ? resposta.saldo : saldo;
            if (atual !== null) {
              setSaldo(atual);
              setFalta(Math.max(0, buyIn - atual));
            }
            mostrarAviso('Saldo insuficiente em E para o buy-in desta mesa.');
            return;
          }
          setMensagem(mensagemErro(resposta?.erro));
          setFase('erro');
          return;
        }
        sessaoRef.current = resposta.sessionId;
        teveAssentoRef.current = false;
        setSessaoId(resposta.sessionId);
        if (typeof resposta.saldo === 'number') setSaldo(resposta.saldo);
        pedirVaga(seat);
      } catch (erro) {
        const chave = codigoConhecido(erro instanceof Error ? erro.message : undefined);
        setMensagem(
          erro instanceof TypeError ? MENSAGENS.falha_rede : mensagemErro(chave ?? undefined),
        );
        setFase('erro');
      }
    },
    [armarTimerAssento, buyIn, enviarMensagem, mostrarAviso, password, roomId, saldo],
  );

  const sair = useCallback(async (): Promise<ResultadoSaque> => {
    if (!sessaoRef.current || sacandoRef.current) return { ok: false, payout: 0 };
    const sessao = sessaoRef.current;

    const atual = estadoRef.current;
    const heroi = atual?.seats.find((assento) => assento.isHero);
    // Sem assento nesta sessão, o caixa é o buy-in intacto; com assento, vale o
    // stack — 0 se ele não existe mais.
    const stack = Math.max(0, Math.round(heroi?.stack ?? (teveAssentoRef.current ? 0 : buyIn)));

    sacandoRef.current = true;
    setSacando(true);
    setErroSaque(null);

    // 1) libera a vaga (o servidor folda se estiver no meio da mão);
    // 2) devolve o stack da sessão para o saldo em E;
    // 3) fecha o socket. O `poker_leave` sai antes do cashout; com o socket já
    //    caído, o servidor libera a vaga quando a mão termina.
    enviarMensagem({ t: 'poker_leave' });
    fechandoRef.current = true;

    try {
      const resposta = await api.poker.cashOut(sessao, stack);
      if (!resposta?.ok) {
        setErroSaque(mensagemErro(resposta?.erro));
        return { ok: false, payout: 0 };
      }
      if (typeof resposta.saldo === 'number') setSaldo(resposta.saldo);
      sessaoRef.current = null;
      setSessaoId(null);
      teveAssentoRef.current = false;
      return { ok: true, payout: resposta.payout ?? stack };
    } catch (erro) {
      const chave = codigoConhecido(erro instanceof Error ? erro.message : undefined);

      // Sessão já fechada no servidor (resposta perdida ou cashout repetido):
      // nada foi creditado de novo, mas a mesa não pode continuar aberta aqui.
      if (chave === 'sessao_encerrada' || chave === 'sessao_nao_encontrada') {
        sessaoRef.current = null;
        setSessaoId(null);
        return { ok: true, payout: 0, jaEncerrada: true };
      }

      setErroSaque(erro instanceof TypeError ? MENSAGENS.falha_rede : mensagemErro(chave ?? undefined));
      return { ok: false, payout: 0 };
    } finally {
      sacandoRef.current = false;
      setSacando(false);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          ws.close();
        } catch {
          /* já fechado */
        }
      }
    }
  }, [enviarMensagem, buyIn]);

  /**
   * Sai da vaga devolvendo o caixa, mas CONTINUA na mesa: o socket segue
   * assinado, a sessão fecha e o jogador escolhe outra cadeira (que compra uma
   * nova entrada). Para sair da sala de vez, use `sair`.
   */
  const sairDaVaga = useCallback(async (): Promise<ResultadoSaque> => {
    if (!sessaoRef.current || sacandoRef.current) return { ok: false, payout: 0 };
    const sessao = sessaoRef.current;

    const atual = estadoRef.current;
    const heroi = atual?.seats.find((assento) => assento.isHero);
    const stack = Math.max(0, Math.round(heroi?.stack ?? (teveAssentoRef.current ? 0 : buyIn)));

    sacandoRef.current = true;
    setSacando(true);
    setErroSaque(null);

    // Libera a vaga (folda se estiver na mão) e devolve o stack ao saldo em E.
    enviarMensagem({ t: 'poker_leave' });
    try {
      const resposta = await api.poker.cashOut(sessao, stack);
      if (!resposta?.ok) {
        setErroSaque(mensagemErro(resposta?.erro));
        return { ok: false, payout: 0 };
      }
      if (typeof resposta.saldo === 'number') setSaldo(resposta.saldo);
      sessaoRef.current = null;
      setSessaoId(null);
      teveAssentoRef.current = false;
      // Saiu da vaga de propósito: nada mais pendente de assento/reembolso.
      assentoPendenteRef.current = null;
      aguardandoAssentoRef.current = false;
      limparTimerAssento();
      return { ok: true, payout: resposta.payout ?? stack };
    } catch (erro) {
      const chave = codigoConhecido(erro instanceof Error ? erro.message : undefined);
      if (chave === 'sessao_encerrada' || chave === 'sessao_nao_encontrada') {
        sessaoRef.current = null;
        setSessaoId(null);
        return { ok: true, payout: 0, jaEncerrada: true };
      }
      setErroSaque(
        erro instanceof TypeError ? MENSAGENS.falha_rede : mensagemErro(chave ?? undefined),
      );
      return { ok: false, payout: 0 };
    } finally {
      sacandoRef.current = false;
      setSacando(false);
    }
  }, [buyIn, enviarMensagem, limparTimerAssento]);

  const tentarDeNovo = useCallback(() => {
    if (!sessaoRef.current) bootKeyRef.current = null;
    setMensagem(null);
    setTentativa((t) => t + 1);
  }, []);

  /* ---------------- derivados ---------------- */

  const heroi = estado?.seats.find((assento) => assento.isHero) ?? null;
  const ehVezDoHeroi = !!estado && estado.actor >= 0 && !!estado.seats[estado.actor]?.isHero;
  const expectador = !user && !autenticacaoCarregando;
  const maoEncerrada = estado?.street === 'complete';
  const emJogo =
    !!estado &&
    (estado.street === 'preflop' ||
      estado.street === 'flop' ||
      estado.street === 'turn' ||
      estado.street === 'river');
  const legal = useMemo(() => legalDoAssento(estado, ehVezDoHeroi), [estado, ehVezDoHeroi]);

  return {
    fase,
    mensagem,
    aviso,
    falta,
    saldo,
    sessaoId,
    estado,
    heroi,
    versao,
    pote,
    legal,
    ehVezDoHeroi,
    maoEncerrada,
    emJogo,
    conectado,
    expectador,
    semSaldo,
    turnoRestanteMs: (estado?.actor ?? -1) >= 0 ? turnoRestanteMs : 0,
    turnoTotalMs: TURNO_MS_ONLINE,
    sacando,
    erroSaque,
    agir,
    sentar,
    sairDaVaga,
    sair,
    tentarDeNovo,
  };
}
