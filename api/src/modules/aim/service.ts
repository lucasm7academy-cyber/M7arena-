import { and, asc, desc, eq, sql } from "drizzle-orm";
import { aimScores } from "../../../../db/schema/aim.js";
import { users } from "../../../../db/schema/identidade.js";
import { gameAccounts } from "../../../../db/schema/games.js";

/**
 * Ranking geral do treino de mira — autoridade do servidor.
 *
 * A partida roda no cliente (motor em `web/src/features/aim/domain/engine.ts`),
 * mas a nota é recalculada aqui com a mesma curva e o leaderboard é lido desta
 * tabela: nada de ranking só em localStorage. As funções recebem `tx` (a
 * transação da rota em produção, o próprio `db` nos testes com PGlite), no
 * mesmo padrão de `api/src/lib/withdrawals.ts`.
 */

export const AIM_MODES = ["flick", "track", "precision"] as const;
export type AimMode = (typeof AIM_MODES)[number];
export type AimEscopo = AimMode | "all";

export const LIMITE_PADRAO = 25;
export const LIMITE_MAX = 100;
/** Corte do ranking público: só entra no banco quem alcança este top. */
export const LIMITE_TOP = 20;

/**
 * Coerência da partida — limites usados por `validarCoerencia`.
 *
 * A rodada roda no cliente e o resumo chega pronto; estas constantes descrevem
 * o que uma partida real do motor (`web/src/features/aim/domain/engine.ts`)
 * consegue produzir. Elas recusam o resumo que não fecha, não reexecutam o jogo.
 */
/** Máximo de acertos numa rodada (teto de sanidade do payload). */
export const AIM_HITS_MAX = 20000;
/** Janelas de 300, 100 e 50 pontos: a nota de cada acerto fica nesta faixa. */
export const AIM_SCORE_MIN_POR_ACERTO = 50;
export const AIM_SCORE_MAX_POR_ACERTO = 300;
/** Tolerância do percentual de acerto enviado (arredondamento do cliente). */
export const AIM_ACCURACY_TOLERANCIA = 2;
/** Tolerância do APM: 8% do informado, com piso absoluto. */
export const AIM_APM_TOLERANCIA_REL = 0.08;
export const AIM_APM_TOLERANCIA_MIN = 5;
/** Vidas: 5 iniciais + 1 a cada 20 níveis, +1 de tolerância. */
export const AIM_VIDAS_INICIAIS = 5;
export const AIM_VIDAS_POR_FAIXA = 20;
export const AIM_VIDAS_TOLERANCIA = 1;
/** Piso humano-máquina: ~1 acerto por segundo (script fica muito abaixo). */
export const AIM_DURACAO_MIN_POR_ACERTO_MS = 60;
/** Telemetria: até 400 amostras por série. */
export const AIM_AMOSTRAS_MAX = 400;
/** Intervalo médio mínimo entre acertos: abaixo disso é clique automatizado. */
export const AIM_INTERVALO_MEDIO_MIN_MS = 55;
/** Distância média mínima entre alvos, em fração da diagonal do campo. */
export const AIM_DISTANCIA_MEDIA_MIN_DIAGONAL = 0.08;
/** Diagonal plausível do campo de jogo (px). */
export const AIM_DIAGONAL_MIN = 800;
export const AIM_DIAGONAL_MAX = 4000;
/** Viewport mínimo legítimo do campo (o cliente bloqueia abaixo disso). */
export const AIM_VIEWPORT_MIN_W = 640;
export const AIM_VIEWPORT_MIN_H = 360;

/** Motivo específico que acompanha `partida_incoerente`. */
export type MotivoPartidaIncoerente =
  | "hits_acima_do_limite"
  | "contagem_vazia"
  | "score_fora_da_faixa"
  | "accuracy_inconsistente"
  | "vidas_excedidas"
  | "duracao_curta"
  | "apm_inconsistente"
  | "telemetria_intervalos"
  | "telemetria_distancias"
  | "telemetria_diagonal"
  | "viewport_pequeno";

export class ErroAim extends Error {
  code: string;
  /** Só em `partida_incoerente`: qual regra recusou o resumo. */
  motivo: MotivoPartidaIncoerente | null;
  constructor(code: string, motivo?: MotivoPartidaIncoerente) {
    super(motivo ? `${code}:${motivo}` : code);
    this.code = code;
    this.motivo = motivo ?? null;
  }
}

/**
 * Curva de nota do servidor. É a única fonte da `grade` gravada: o cliente pode
 * enviar a dele, mas é ignorada. `accuracyPct` é o percentual inteiro (0..100)
 * efetivamente persistido, então nota e número exibido nunca divergem.
 */
export function notaDoScore(accuracyPct: number, score: number): string {
  if (accuracyPct >= 97 && score >= 9000) return "SS";
  if (accuracyPct >= 93) return "S";
  if (accuracyPct >= 86) return "A";
  if (accuracyPct >= 76) return "B";
  if (accuracyPct >= 62) return "C";
  return "D";
}

export interface AimEntrada {
  mode: AimMode;
  score: number;
  accuracyPct: number;
  apm: number;
  combo: number;
  durationMs: number;
  grade: string;
  /** Contagem da rodada: não é persistida; sustenta a checagem de coerência. */
  hits: number;
  misses: number;
  expired: number;
}

/** Telemetria opcional do cliente (séries de amostras por clique). */
export interface AimTelemetria {
  intervalos: number[] | null;
  distancias: number[] | null;
  diagonal: number;
}

export interface AimViewport {
  w: number;
  h: number;
  dpr: number | null;
}

function numeroFinito(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : null;
}

function inteiroNoIntervalo(valor: unknown, min: number, max: number): number | null {
  const n = numeroFinito(valor);
  if (n === null || !Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function recusar(motivo: MotivoPartidaIncoerente): never {
  throw new ErroAim("partida_incoerente", motivo);
}

/** Série de amostras numéricas (≤ 400, finitas e não negativas). */
function lerAmostras(valor: unknown): number[] | null {
  if (valor === undefined || valor === null) return null;
  if (!Array.isArray(valor) || valor.length > AIM_AMOSTRAS_MAX) throw new ErroAim("dados_invalidos");
  const amostras: number[] = [];
  for (const item of valor) {
    const n = numeroFinito(item);
    if (n === null || n < 0 || n > 1_000_000) throw new ErroAim("dados_invalidos");
    amostras.push(n);
  }
  return amostras;
}

function lerTelemetria(valor: unknown): AimTelemetria | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== "object" || Array.isArray(valor)) throw new ErroAim("dados_invalidos");
  const bruto = valor as any;
  const diagonal = numeroFinito(bruto.diagonal);
  if (diagonal === null) throw new ErroAim("dados_invalidos");
  return { intervalos: lerAmostras(bruto.intervalos), distancias: lerAmostras(bruto.distancias), diagonal };
}

function lerViewport(valor: unknown): AimViewport | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== "object" || Array.isArray(valor)) throw new ErroAim("dados_invalidos");
  const bruto = valor as any;
  const w = numeroFinito(bruto.w);
  const h = numeroFinito(bruto.h);
  if (w === null || h === null) throw new ErroAim("dados_invalidos");
  const dpr = numeroFinito(bruto.dpr);
  return { w, h, dpr: dpr !== null && dpr > 0 ? dpr : null };
}

function media(amostras: number[]): number {
  let soma = 0;
  for (const valor of amostras) soma += valor;
  return soma / amostras.length;
}

/**
 * Coerência da partida: recusa com `partida_incoerente` o resumo que o motor do
 * cliente não conseguiria produzir. É checagem de consistência interna (score ×
 * acertos, acerto × tentativas, APM × duração, vidas, telemetria e viewport), não
 * reexecução da rodada — ver a limitação no README do módulo.
 *
 * A ordem das regras importa para o `motivo` ser o mais informativo possível:
 * duração é checada antes do APM porque com `apm ≤ 600` uma rodada curta demais
 * também estoura a tolerância do APM, e "duracao_curta" diz o que aconteceu.
 */
export function validarCoerencia(
  partida: AimEntrada,
  telemetria: AimTelemetria | null,
  viewport: AimViewport | null
): void {
  const { hits, misses, expired, score, accuracyPct, apm, durationMs } = partida;

  // 1. Contagem da rodada.
  if (hits > AIM_HITS_MAX) recusar("hits_acima_do_limite");
  const tentativas = hits + misses + expired;
  if (tentativas <= 0) recusar("contagem_vazia");

  // 2. Score × acertos: só existem janelas de 300, 100 e 50 pontos.
  if (score < AIM_SCORE_MIN_POR_ACERTO * hits || score > AIM_SCORE_MAX_POR_ACERTO * hits) {
    recusar("score_fora_da_faixa");
  }

  // 3. Acerto informado × acertos/tentativas (com folga de arredondamento).
  const accuracyReal = (100 * hits) / tentativas;
  if (Math.abs(accuracyPct - accuracyReal) > AIM_ACCURACY_TOLERANCIA) recusar("accuracy_inconsistente");

  // 4. Vidas: 5 iniciais + 1 por faixa de 20 níveis, mais a tolerância.
  const vidasDisponiveis = AIM_VIDAS_INICIAIS + Math.floor(hits / AIM_VIDAS_POR_FAIXA) + AIM_VIDAS_TOLERANCIA;
  if (misses + expired > vidasDisponiveis) recusar("vidas_excedidas");

  // 5. Duração vs acertos: ~1 acerto/segundo é o limite humano-máquina.
  if (durationMs < hits * AIM_DURACAO_MIN_POR_ACERTO_MS) recusar("duracao_curta");

  // 6. APM informado × acertos por minuto efetivo.
  const apmReal = (60 * hits) / (durationMs / 1000);
  const toleranciaApm = Math.max(AIM_APM_TOLERANCIA_MIN, AIM_APM_TOLERANCIA_REL * apm);
  if (Math.abs(apm - apmReal) > toleranciaApm) recusar("apm_inconsistente");

  // 7. Telemetria, quando enviada: séries compatíveis com a contagem e com o campo.
  if (telemetria) {
    const { intervalos, distancias, diagonal } = telemetria;
    if (diagonal < AIM_DIAGONAL_MIN || diagonal > AIM_DIAGONAL_MAX) recusar("telemetria_diagonal");
    if (intervalos !== null) {
      if (intervalos.length < hits - 5) recusar("telemetria_intervalos");
      if (intervalos.length > 0 && media(intervalos) < AIM_INTERVALO_MEDIO_MIN_MS) recusar("telemetria_intervalos");
    }
    if (distancias !== null) {
      if (distancias.length < hits - 6) recusar("telemetria_distancias");
      if (distancias.length > 0 && media(distancias) < AIM_DISTANCIA_MEDIA_MIN_DIAGONAL * diagonal) {
        recusar("telemetria_distancias");
      }
    }
  }

  // 8. Viewport: abaixo disso o campo é ilegítimo (o cliente bloqueia a sala).
  if (viewport && (viewport.w < AIM_VIEWPORT_MIN_W || viewport.h < AIM_VIEWPORT_MIN_H)) {
    recusar("viewport_pequeno");
  }
}

/** Valida o payload do POST /api/aim/scores e recalcula a nota no servidor. */
export function validarEntrada(body: any): AimEntrada {
  const modo = body?.mode;
  if (typeof modo !== "string" || !AIM_MODES.includes(modo as AimMode)) {
    throw new ErroAim("dados_invalidos");
  }

  const score = inteiroNoIntervalo(body?.score, 0, 200000);
  if (score === null) throw new ErroAim("dados_invalidos");

  const accuracy = numeroFinito(body?.accuracy);
  if (accuracy === null || accuracy < 0 || accuracy > 100) throw new ErroAim("dados_invalidos");
  const accuracyPct = Math.round(accuracy);

  const apm = inteiroNoIntervalo(body?.apm, 0, 600);
  if (apm === null) throw new ErroAim("dados_invalidos");

  const combo = inteiroNoIntervalo(body?.combo, 0, 10000);
  if (combo === null) throw new ErroAim("dados_invalidos");

  // Modo sobrevivência: a partida acaba quando o jogador morre, não por tempo.
  // O piso continua barrando payload absurdamente curto; o teto cobre uma run
  // longa (1h) sem rejeitar um jogador que aguentou muito.
  const durationMs = inteiroNoIntervalo(body?.durationMs, 1000, 3600000);
  if (durationMs === null) throw new ErroAim("dados_invalidos");

  // Contagem da rodada: obrigatória desde o contrato de coerência. O teto aqui é
  // só estrutural (inteiro ≥ 0); `AIM_HITS_MAX` tem motivo próprio em
  // `validarCoerencia`.
  const hits = inteiroNoIntervalo(body?.hits, 0, 1_000_000);
  if (hits === null) throw new ErroAim("dados_invalidos");
  const misses = inteiroNoIntervalo(body?.misses, 0, 1_000_000);
  if (misses === null) throw new ErroAim("dados_invalidos");
  const expired = inteiroNoIntervalo(body?.expired, 0, 1_000_000);
  if (expired === null) throw new ErroAim("dados_invalidos");

  const entrada: AimEntrada = {
    mode: modo as AimMode,
    score,
    accuracyPct,
    apm,
    combo,
    durationMs,
    grade: notaDoScore(accuracyPct, score),
    hits,
    misses,
    expired,
  };

  validarCoerencia(entrada, lerTelemetria(body?.telemetria), lerViewport(body?.viewport));

  return entrada;
}

export function nomeExibicao(nome: string | null | undefined, email: string | null | undefined): string {
  const exibicao = (nome ?? "").trim();
  if (exibicao) return exibicao;
  const local = (email ?? "").split("@")[0]?.trim();
  return local || "Jogador";
}

function formaLinha(linha: any) {
  const riotId = typeof linha.riotId === "string" ? linha.riotId.trim() : "";
  const [nickRiot, tagRiot] = riotId.split("#");
  const icone = linha.iconId === null || linha.iconId === undefined ? null : Number(linha.iconId);
  return {
    id: linha.id,
    name: nomeExibicao(linha.name, linha.email),
    // Riot ID do jogador (Nick#TAG): a lista mostra a tag antes do nick.
    riotNick: riotId ? (nickRiot || null) : null,
    riotTag: riotId && tagRiot ? tagRiot : null,
    // Ícone de invocador do LoL (metadata.profile_icon_id); a UI monta a URL no
    // DDragon. Sem conta Riot vinculada, fica null e a linha usa a inicial.
    iconId: icone !== null && Number.isFinite(icone) ? icone : null,
    mode: linha.mode,
    score: linha.score,
    // O banco guarda percentual inteiro; o contrato do SDK usa número com uma
    // casa (97 vira 97 no JSON — não existe 97.0 distinto em JSON numérico).
    accuracy: Number(Number(linha.accuracyPct).toFixed(1)),
    apm: linha.apm,
    grade: linha.grade,
    at: linha.createdAt instanceof Date ? linha.createdAt.toISOString() : new Date(linha.createdAt).toISOString(),
  };
}

/**
 * Uma linha por jogador: o melhor score dele no escopo. DISTINCT ON resolve o
 * melhor por `user_id`; a ordenação externa aplica o ranking (score desc,
 * createdAt asc) com `user_id` só como desempate estável.
 */
async function melhoresPorJogador(tx: any, escopo: AimEscopo, limite?: number) {
  const melhores = tx
    .selectDistinctOn([aimScores.userId], {
      id: aimScores.id,
      userId: aimScores.userId,
      mode: aimScores.mode,
      score: aimScores.score,
      accuracyPct: aimScores.accuracyPct,
      apm: aimScores.apm,
      grade: aimScores.grade,
      createdAt: aimScores.createdAt,
    })
    .from(aimScores)
    .where(escopo === "all" ? undefined : eq(aimScores.mode, escopo))
    .orderBy(asc(aimScores.userId), desc(aimScores.score), asc(aimScores.createdAt))
    .as("melhores_do_jogador");

  const consulta = tx
    .select({
      id: melhores.id,
      userId: melhores.userId,
      mode: melhores.mode,
      score: melhores.score,
      accuracyPct: melhores.accuracyPct,
      apm: melhores.apm,
      grade: melhores.grade,
      createdAt: melhores.createdAt,
      name: users.displayName,
      email: users.email,
      riotId: users.riotId,
      // Ícone do LoL vive no metadata da conta do jogo (mesmo campo do Perfil).
      iconId: sql<number | null>`(${gameAccounts.metadata}->>'profile_icon_id')::int`,
    })
    .from(melhores)
    .innerJoin(users, eq(users.id, melhores.userId))
    .leftJoin(gameAccounts, and(eq(gameAccounts.userId, melhores.userId), eq(gameAccounts.gameId, "lol")))
    .orderBy(desc(melhores.score), asc(melhores.createdAt), asc(melhores.userId));

  return limite ? consulta.limit(limite) : consulta;
}

/** GET /api/aim/leaderboard — público, um registro por jogador. */
export async function rankingAim(tx: any, escopo: AimEscopo, limite: number = LIMITE_PADRAO) {
  const linhas = await melhoresPorJogador(tx, escopo, limite);
  return linhas.map(formaLinha);
}

/**
 * POST /api/aim/scores — grava a partida **somente se ela entra no top 20**.
 *
 * A rodada acontece inteira no PC do jogador; o servidor só recebe o resumo no
 * fim. Para não pesar o banco, a escrita é condicional:
 *  - se o jogador já tem nota melhor naquele modo, nada é gravado;
 *  - se ele ainda não tem nota, a rodada precisa alcançar o 20º lugar;
 *  - caso contrário devolve `saved: false` e o cliente avisa sem erro.
 *
 * `position` é a posição 1-based do melhor score do jogador após a gravação.
 *
 * Antes do corte, `validarEntrada` recusa resumo incoerente com 400
 * `partida_incoerente` (ver `validarCoerencia`); nada é gravado nesse caso.
 */
export async function registrarScore(tx: any, userId: string, body: any) {
  const entrada = validarEntrada(body);

  // Top 20 atual do modo (uma linha por jogador) — base da decisão de gravar.
  const rankingAtual = await melhoresPorJogador(tx, entrada.mode, LIMITE_TOP);
  const doJogador = rankingAtual.find((linha: any) => linha.userId === userId);
  const corte = rankingAtual.length >= LIMITE_TOP ? Number(rankingAtual[rankingAtual.length - 1].score) : 0;

  const melhora = doJogador ? entrada.score > Number(doJogador.score) : entrada.score >= corte;

  if (!melhora) {
    return {
      saved: false,
      row: null,
      position: doJogador ? rankingAtual.findIndex((linha: any) => linha.userId === userId) + 1 : null,
    };
  }

  const [gravada] = await tx
    .insert(aimScores)
    .values({
      userId,
      mode: entrada.mode,
      score: entrada.score,
      accuracyPct: entrada.accuracyPct,
      apm: entrada.apm,
      combo: entrada.combo,
      grade: entrada.grade,
      durationMs: entrada.durationMs,
    })
    .returning();

  const [usuario] = await tx
    .select({ displayName: users.displayName, email: users.email, riotId: users.riotId, avatarUrl: users.avatarUrl })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const ranking = await melhoresPorJogador(tx, entrada.mode);
  const indice = ranking.findIndex((linha: any) => linha.userId === userId);

  return {
    saved: true,
    row: formaLinha({ ...gravada, name: usuario?.displayName, email: usuario?.email, riotId: usuario?.riotId, avatarUrl: usuario?.avatarUrl }),
    position: indice >= 0 ? indice + 1 : null,
  };
}
