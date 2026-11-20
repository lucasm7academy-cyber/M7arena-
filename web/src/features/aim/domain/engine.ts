/**
 * Motor do treino de mira (estilo osu!) — Canvas 2D, sem dependências.
 *
 * O estado é **mutável de propósito**: a UI roda isto dentro de
 * `requestAnimationFrame` para não re-renderizar o React a cada frame.
 * Chame `tick()` uma vez por frame e `hit()` a cada clique.
 */

export type AimMode = 'flick' | 'track' | 'precision';

/**
 * Campo de **referência** 1280×720: fixa a dificuldade relativa. O estado usa o
 * tamanho real do canvas e `escalaDoCampo` corrige raio, velocidade e margens —
 * sem letterbox, janela maior não deixa o jogo mais fácil.
 */
export const AIM_LARGURA_LOGICA = 1280;
export const AIM_ALTURA_LOGICA = 720;
/** Diagonal de referência do campo (≈ `hypot(1280, 720)`). */
export const AIM_DIAGONAL_LOGICA = 1468;
/** Teto de amostras de telemetria por rodada; a mais antiga cai primeiro. */
export const AIM_TELEMETRIA_MAX = 400;

export interface AimTelemetry {
  /** ms entre acertos consecutivos (o primeiro acerto não entra). */
  intervalos: number[];
  /** Distância em px lógicos entre o alvo anterior e o acertado. */
  distancias: number[];
  lastHitAt: number | null;
  lastHitPoint: { x: number; y: number } | null;
}

export interface Target {
  id: number;
  x: number;
  y: number;
  r: number; // raio atual (encolhe até o approach time)
  r0: number; // raio inicial no spawn
  rMin: number;
  born: number;
  life: number; // ms até expirar
  vx: number;
  vy: number;
  hitAt?: number; // momento do acerto (para a animação de estouro)
  hitWindow?: 300 | 100 | 50;
  hitLevel?: number;
}

export interface AimConfig {
  mode: AimMode;
  maxLives?: number;
}

export interface AimState {
  mode: AimMode;
  /** Largura real do canvas em px CSS; muda com a janela. */
  width: number;
  /** Altura real do canvas em px CSS; muda com a janela. */
  height: number;
  lives: number;
  maxLives: number;
  lastSpawn: { x: number; y: number } | null;
  spawnDistancePhase: number;
  running: boolean;
  startedAt: number;
  now: number;
  targets: Target[];
  spawnCooldown: number;
  nextId: number;
  score: number;
  hits: number;
  misses: number;
  expired: number;
  reactionTotal: number; // soma dos tempos de reação dos alvos acertados
  lastEvents: AimEvent[];
  difficulty: number; // 0..1
  telemetry: AimTelemetry;
}

export interface AimEvent {
  id: number;
  kind: 'hit' | 'miss' | 'expire' | 'level';
  x?: number;
  y?: number;
  value?: number;
  window?: 300 | 100 | 50;
  level?: number;
  at: number;
}

export const MODE_LABEL: Record<AimMode, string> = {
  flick: 'Flick',
  track: 'Movimento',
  precision: 'Precisão',
};

export const MODE_HINT: Record<AimMode, string> = {
  flick: 'Alvos aparecem em pontos aleatórios e encolhem. Clique antes de sumir.',
  track: 'Acompanhe os alvos em movimento e clique. Segurar ou arrastar não pontua.',
  precision: 'Alvos menores, mais tempo, sem desculpa: acerte o centro.',
};

const MODE_TUNING: Record<AimMode, {
  startRadius: number;
  endRadius: number;
  startLife: number;
  endLife: number;
  moving: boolean;
  spawnGap: number;
}> = {
  flick: { startRadius: 46, endRadius: 24, startLife: 2800, endLife: 1100, moving: false, spawnGap: 720 },
  track: { startRadius: 42, endRadius: 26, startLife: 3400, endLife: 1700, moving: true, spawnGap: 950 },
  precision: { startRadius: 30, endRadius: 16, startLife: 3200, endLife: 1500, moving: false, spawnGap: 850 },
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Curva de dificuldade: começa leve e sobe de forma contínua (não em degraus). */
export function difficultyAt(state: AimState): number {
  const ramp = Math.min(1, Math.max(0, state.score / 4000 + elapsed(state) / 60000 * .15));
  return ramp * ramp * (3 - 2 * ramp);
}

export function createAimState(config: AimConfig): AimState {
  return {
    mode: config.mode,
    width: AIM_LARGURA_LOGICA,
    height: AIM_ALTURA_LOGICA,
    maxLives: config.maxLives ?? 5,
    lives: config.maxLives ?? 5,
    lastSpawn: null,
    spawnDistancePhase: 0,
    running: false,
    startedAt: 0,
    now: 0,
    targets: [],
    spawnCooldown: 0,
    nextId: 1,
    score: 0,
    hits: 0,
    misses: 0,
    expired: 0,
    reactionTotal: 0,
    lastEvents: [],
    difficulty: 0,
    telemetry: emptyTelemetry(),
  };
}

function emptyTelemetry(): AimTelemetry {
  return { intervalos: [], distancias: [], lastHitAt: null, lastHitPoint: null };
}

export function startAim(state: AimState, now: number, seed = 0): AimState {
  state.running = true;
  state.startedAt = now;
  state.now = now;
  state.lives = state.maxLives;
  state.lastSpawn = null;
  state.spawnDistancePhase = 0;
  state.targets = [];
  state.score = 0;
  state.hits = 0;
  state.misses = 0;
  state.expired = 0;
  state.reactionTotal = 0;
  state.lastEvents = [];
  state.difficulty = 0;
  state.spawnCooldown = 0;
  state.nextId = 1;
  state.telemetry = emptyTelemetry();
  // Alvo inicial já visível: a primeira ação acontece em <1s.
  spawnTarget(state, now);
  state.spawnCooldown = MODE_TUNING[state.mode].spawnGap;
  if (seed) state.difficulty = 0;
  return state;
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export function maxTargets(state: AimState): number {
  const base = state.mode === 'precision' ? 1 : state.mode === 'track' ? 2 : 1;
  return base + Math.floor(state.difficulty * 2);
}

/** Total de alvos que realmente apareceram; o id visível e o HUD usam a mesma sequência. */
export function levelOf(state: AimState): number {
  return state.nextId - 1;
}

/**
 * Escala do campo real em relação ao 1280×720 de referência.
 * Raio, velocidade e margens acompanham: a dificuldade **relativa** é a mesma
 * em qualquer janela, sem letterbox nem faixas mortas. As distâncias de spawn
 * já são frações da diagonal, então não precisam de escala.
 */
export function escalaDoCampo(state: AimState): number {
  const diagonal = Math.hypot(state.width, state.height);
  return Math.min(2.2, Math.max(0.45, diagonal / AIM_DIAGONAL_LOGICA));
}

export function spawnTarget(state: AimState, now: number): Target | null {
  if (state.targets.filter((t) => t.hitAt === undefined).length >= maxTargets(state)) return null;
  const tuning = MODE_TUNING[state.mode];
  const d = state.difficulty;
  const scale = escalaDoCampo(state);
  const level = state.nextId;
  const shrink = Math.min(1, Math.max(0, (level - 100) / 80));
  const r = Math.max(4, Math.min(Math.round(lerp(tuning.startRadius, tuning.endRadius, shrink) * scale), state.width / 2 - 4, state.height / 2 - 4));
  const life = Math.round(lerp(tuning.startLife, tuning.endLife, d));
  const pad = Math.round(12 * scale);
  const padX = Math.min(r + pad, state.width / 2);
  const padY = Math.min(r + pad, state.height / 2);
  const previous = state.lastSpawn;
  // Primeiro perto/perto/longe; entre 20 e 60 a sequência converge para perto/longe.
  // Só spawns aceitos avançam a sequência, nunca tentativas bloqueadas.
  const transition = Math.min(1, Math.max(0, (level - 20) / 40));
  const stride = lerp(1 / 3, 1 / 2, transition);
  const distancePhase = state.spawnDistancePhase + stride;
  const far = distancePhase >= 1 - 1e-6;
  const diagonal = Math.hypot(state.width, state.height);
  const minimum = (far ? .42 : .10) * diagonal;
  const maximum = (far ? .55 : .22) * diagonal;
  const alive = state.targets.filter((target) => target.hitAt === undefined);
  const free = (x: number, y: number) => alive.every((target) =>
    Math.hypot(x - target.x, y - target.y) >= Math.max(2.2 * r, r + target.r + 4));
  let position: { x: number; y: number } | null = null;
  let fallback: { x: number; y: number } | null = null;
  let closestToBand = Infinity;
  // Rejection sampling mantém distribuição uniforme entre os pontos aceitos.
  // Limite finito: em viewport estreita a distância desejada pode ser impossível.
  for (let attempt = 0; attempt < 240; attempt++) {
    const x = randomBetween(padX, state.width - padX);
    const y = randomBetween(padY, state.height - padY);
    if (!free(x, y)) continue;
    const distance = previous ? Math.hypot(x - previous.x, y - previous.y) : Infinity;
    if (previous && distance < Math.max(2.2 * r, 1)) continue;
    const outsideBand = Math.max(minimum - distance, distance - maximum, 0);
    if (outsideBand < closestToBand) {
      fallback = { x, y };
      closestToBand = outsideBand;
    }
    if (!previous || (distance >= minimum && distance <= maximum)) { position = { x, y }; break; }
  }
  position ??= fallback;
  // Nunca força sobreposição só para preencher a fila: tenta de novo no tick.
  if (!position) return null;
  const { x, y } = position;
  const target: Target = {
    id: state.nextId++,
    x,
    y,
    r,
    r0: r,
    rMin: Math.round(tuning.endRadius * scale),
    born: now,
    life,
    vx: 0,
    vy: 0,
  };
  if (tuning.moving) {
    const speed = lerp(24, 105, d) * scale; // px/s
    const angle = Math.random() * Math.PI * 2;
    target.vx = Math.cos(angle) * speed;
    target.vy = Math.sin(angle) * speed;
  }
  state.targets.push(target);
  if (previous) state.spawnDistancePhase = far ? Math.max(0, distancePhase - 1) : distancePhase;
  state.lastSpawn = { x, y };
  if (level % 20 === 0) {
    pushEvent(state, { kind: 'level', level, at: now });
    // Virada de faixa devolve 1 coração (teto = maxLives).
    state.lives = Math.min(state.maxLives, state.lives + 1);
  }
  return target;
}

/** Avança o tempo: move alvos, expira os que passaram do tempo e repõe a fila. */
export function tick(state: AimState, now: number, dtMs: number): AimState {
  if (!state.running) return state;
  state.now = now;
  // Filtro de 18s: score alto não muda o ritmo dos alvos abruptamente.
  state.difficulty += (difficultyAt(state) - state.difficulty) * (1 - Math.exp(-Math.max(0, dtMs) / 18000));

  if (state.lives <= 0) {
    state.running = false;
    return state;
  }

  const tuning = MODE_TUNING[state.mode];
  const dt = Math.min(48, dtMs) / 1000;

  for (const target of state.targets) {
    if (target.hitAt !== undefined) continue;
    if (target.vx || target.vy) {
      target.x += target.vx * dt;
      target.y += target.vy * dt;
      if (target.x < target.r || target.x > state.width - target.r) {
        target.vx *= -1;
        target.x = Math.min(Math.max(target.x, target.r), state.width - target.r);
      }
      if (target.y < target.r || target.y > state.height - target.r) {
        target.vy *= -1;
        target.y = Math.min(Math.max(target.y, target.r), state.height - target.r);
      }
    }
    if (now - target.born >= target.life) {
      target.hitAt = -1; // marca expirado
      state.expired += 1;
      pushEvent(state, { kind: 'expire', x: target.x, y: target.y, at: now });
      loseLife(state);
      if (!state.running) break;
    }
  }

  // Remove alvos resolvidos (acertados ou expirados) depois da animação.
  state.targets = state.targets.filter((t) => t.hitAt === undefined || (t.hitAt > 0 && now - t.hitAt < 260));

  if (!state.running) return state;
  state.spawnCooldown -= dtMs;
  if (state.spawnCooldown <= 0) {
    const pending = state.targets.filter((t) => t.hitAt === undefined).length;
    if (pending < maxTargets(state)) {
      spawnTarget(state, now);
      state.spawnCooldown = lerp(tuning.spawnGap, tuning.spawnGap * .45, state.difficulty);
    }
  }
  return state;
}

function pushEvent(state: AimState, event: Omit<AimEvent, 'id'>): void {
  state.lastEvents.push({ id: state.lastEvents.length + 1, ...event });
  if (state.lastEvents.length > 24) state.lastEvents.shift();
}

function loseLife(state: AimState): void {
  state.lives = Math.max(0, state.lives - 1);
  if (state.lives === 0) state.running = false;
}

export interface HitResult {
  hit: boolean;
  points: number;
  target?: Target;
}

/** Pontos pela janela de timing: início 300, intermediário 100, último instante 50. */
export function timingWindow(target: Target, now: number): 300 | 100 | 50 {
  const elapsed = Math.max(0, now - target.born) / target.life;
  return elapsed < 0.4 ? 300 : elapsed < 0.75 ? 100 : 50;
}

// Arrasto não é uma via de pontuação. Somente hitTest em pointerdown.

/** Amostra com teto: descarta a mais antiga em vez de crescer sem limite. */
function pushSample(samples: number[], value: number): void {
  samples.push(value);
  if (samples.length > AIM_TELEMETRIA_MAX) samples.shift();
}

/** Intervalo desde o acerto anterior e distância entre os alvos acertados. */
function recordHitTelemetry(state: AimState, target: Target, now: number): void {
  const telemetry = state.telemetry;
  if (telemetry.lastHitAt !== null) pushSample(telemetry.intervalos, Math.round(now - telemetry.lastHitAt));
  if (telemetry.lastHitPoint) {
    pushSample(
      telemetry.distancias,
      Math.round(Math.hypot(target.x - telemetry.lastHitPoint.x, target.y - telemetry.lastHitPoint.y)),
    );
  }
  telemetry.lastHitAt = now;
  telemetry.lastHitPoint = { x: target.x, y: target.y };
}

/** Registra um clique nas coordenadas do canvas. */
export function hitTest(state: AimState, x: number, y: number, now: number): HitResult {
  if (!state.running) return { hit: false, points: 0 };
  state.now = now;
  // Prioriza o alvo mais recente (o que está por cima).
  for (let i = state.targets.length - 1; i >= 0; i--) {
    const target = state.targets[i];
    if (target.hitAt !== undefined) continue;
    const dx = x - target.x;
    const dy = y - target.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance <= target.r) {
      state.hits += 1;
      state.reactionTotal += now - target.born;
      const points = timingWindow(target, now);
      state.score += points;
      target.hitAt = now;
      target.hitWindow = timingWindow(target, now);
      target.hitLevel = levelOf(state);
      recordHitTelemetry(state, target, now);
      pushEvent(state, { kind: 'hit', x, y, value: points, window: target.hitWindow, level: target.hitLevel, at: now });
      return { hit: true, points, target };
    }
  }
  state.misses += 1;
  pushEvent(state, { kind: 'miss', x, y, at: now });
  loseLife(state);
  return { hit: false, points: 0 };
}

export function accuracy(state: AimState): number {
  const attempts = state.hits + state.misses + state.expired;
  if (attempts === 0) return 0;
  return (state.hits / attempts) * 100;
}

export function averageReaction(state: AimState): number {
  if (state.hits === 0) return 0;
  return Math.round(state.reactionTotal / state.hits);
}

export function aimsPerMinute(state: AimState): number {
  const elapsed = Math.max(1, state.now - state.startedAt);
  return Math.round((state.hits / elapsed) * 60000);
}

/** Tempo efetivamente jogado em ms, do `startAim` até o último `tick`/clique. */
export function elapsed(state: AimState): number {
  return Math.max(0, state.now - state.startedAt);
}

/* ------------------------------------------------------------------ */
/* Rank e ranking                                                      */
/* ------------------------------------------------------------------ */

export interface RankGrade {
  grade: string;
  label: string;
  tint: string;
}

export function gradeOf(acc: number, score: number): RankGrade {
  if (acc >= 97 && score >= 9000) return { grade: 'SS', label: 'Impecável', tint: '#c8aa6e' };
  if (acc >= 93) return { grade: 'S', label: 'Cirúrgico', tint: '#f0d9a8' };
  if (acc >= 86) return { grade: 'A', label: 'Consistente', tint: '#3fbf9a' };
  if (acc >= 76) return { grade: 'B', label: 'Aquecendo', tint: '#5b8def' };
  if (acc >= 62) return { grade: 'C', label: 'Precisa treinar', tint: '#b07be0' };
  return { grade: 'D', label: 'Começando', tint: '#c14b4b' };
}

export interface LeaderboardRow {
  id: string;
  name: string;
  mode: AimMode;
  score: number;
  accuracy: number;
  apm: number;
  grade: string;
  hero?: boolean;
  at: string;
}

/** Ranking inicial da casa: dá alvo para bater, não é telemetria real. */
export const SEED_LEADERBOARD: LeaderboardRow[] = [
  { id: 'seed-1', name: 'Vitor', mode: 'flick', score: 14820, accuracy: 97.4, apm: 96, grade: 'SS', at: 'hoje' },
  { id: 'seed-2', name: 'Kaiô', mode: 'flick', score: 13260, accuracy: 95.8, apm: 91, grade: 'SS', at: 'hoje' },
  { id: 'seed-3', name: 'Duda', mode: 'flick', score: 11240, accuracy: 94.1, apm: 84, grade: 'S', at: 'ontem' },
  { id: 'seed-4', name: 'Nina', mode: 'flick', score: 9860, accuracy: 92.6, apm: 78, grade: 'S', at: 'ontem' },
  { id: 'seed-5', name: 'Rafa', mode: 'flick', score: 8410, accuracy: 89.3, apm: 72, grade: 'A', at: '2 dias' },
  { id: 'seed-6', name: 'Beto', mode: 'flick', score: 7180, accuracy: 84.8, apm: 66, grade: 'B', at: '3 dias' },
  { id: 'seed-7', name: 'Lu', mode: 'flick', score: 6240, accuracy: 82.1, apm: 61, grade: 'B', at: '3 dias' },
  { id: 'seed-8', name: 'Kira', mode: 'flick', score: 5320, accuracy: 79.2, apm: 57, grade: 'B', at: '4 dias' },
  { id: 'seed-9', name: 'Vini', mode: 'flick', score: 4180, accuracy: 74.6, apm: 49, grade: 'C', at: '5 dias' },
  { id: 'seed-10', name: 'Ana', mode: 'flick', score: 3260, accuracy: 68.9, apm: 43, grade: 'C', at: '6 dias' },
  { id: 'seed-11', name: 'Téo', mode: 'flick', score: 12480, accuracy: 96.1, apm: 88, grade: 'SS', at: 'hoje' },
  { id: 'seed-12', name: 'Mari', mode: 'flick', score: 10420, accuracy: 93.4, apm: 81, grade: 'S', at: 'ontem' },
  { id: 'seed-13', name: 'Gu', mode: 'flick', score: 9120, accuracy: 90.8, apm: 76, grade: 'A', at: 'ontem' },
  { id: 'seed-14', name: 'Léo', mode: 'flick', score: 7840, accuracy: 87.2, apm: 69, grade: 'A', at: '2 dias' },
  { id: 'seed-15', name: 'Iza', mode: 'flick', score: 6720, accuracy: 83.5, apm: 64, grade: 'B', at: '2 dias' },
  { id: 'seed-16', name: 'Caio', mode: 'flick', score: 5460, accuracy: 80.1, apm: 58, grade: 'B', at: '3 dias' },
  { id: 'seed-17', name: 'Nanda', mode: 'flick', score: 3980, accuracy: 73.8, apm: 47, grade: 'C', at: '4 dias' },
  { id: 'seed-18', name: 'Dudu', mode: 'flick', score: 2840, accuracy: 66.4, apm: 41, grade: 'C', at: '5 dias' },
  { id: 'seed-19', name: 'Pris', mode: 'flick', score: 1920, accuracy: 58.7, apm: 34, grade: 'D', at: '6 dias' },
  { id: 'seed-20', name: 'Rui', mode: 'flick', score: 1240, accuracy: 51.2, apm: 28, grade: 'D', at: '1 semana' },
];

export function insertScore(rows: LeaderboardRow[], row: LeaderboardRow): { rows: LeaderboardRow[]; position: number } {
  const next = [...rows, row].sort((a, b) => b.score - a.score);
  return { rows: next.slice(0, 25), position: next.findIndex((r) => r.id === row.id) + 1 };
}

export function bestOf(rows: LeaderboardRow[], name: string): LeaderboardRow | null {
  const mine = rows.filter((r) => r.name.toLowerCase() === name.toLowerCase()).sort((a, b) => b.score - a.score);
  return mine[0] ?? null;
}

export function toLeaderboardRow(
  state: AimState,
  name: string,
  id: string,
): LeaderboardRow {
  const acc = accuracy(state);
  return {
    id,
    name: name || 'Você',
    mode: state.mode,
    score: state.score,
    accuracy: Math.round(acc * 10) / 10,
    apm: aimsPerMinute(state),
    grade: gradeOf(acc, state.score).grade,
    hero: true,
    at: 'agora',
  };
}
