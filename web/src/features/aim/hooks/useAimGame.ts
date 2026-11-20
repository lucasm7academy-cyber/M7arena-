import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  AIM_ALTURA_LOGICA,
  AIM_LARGURA_LOGICA,
  accuracy,
  aimsPerMinute,
  averageReaction,
  createAimState,
  elapsed,
  gradeOf,
  hitTest,
  levelOf,
  startAim,
  tick,
} from '../domain/engine';
import type { AimMode, AimState, RankGrade } from '../domain/engine';
import { createAimPointer, drawAimScene, sampleAimPointer } from '../components/drawAim';
import type { AimPointer } from '../components/drawAim';
import { api } from '../../../lib/api';
import type { ApiAimSubmitResult } from '../../../lib/api';
import { useAimSound } from './useAimSound';

export type AimPhase = 'idle' | 'playing' | 'finished';

/** Números que o HUD mostra: publicados a ~4 Hz, nunca a cada frame. */
export interface AimHud {
  score: number;
  accuracy: number;
  apm: number;
  elapsedMs: number;
  lives: number;
  maxLives: number;
  level: number;
  difficulty: number;
  hits: number;
  misses: number;
  expired: number;
}

export interface AimRoundResult {
  mode: AimMode;
  level: number;
  score: number;
  accuracy: number;
  apm: number;
  hits: number;
  misses: number;
  expired: number;
  reaction: number;
  durationMs: number;
  grade: RankGrade;
  /** `true` quando a rodada morreu por a aba ir para segundo plano. */
  interrompida: boolean;
}

/** Tamanho do canvas em CSS px no início da rodada + DPR efetivo do backbuffer. */
export interface AimViewport {
  w: number;
  h: number;
  dpr: number;
}

/** Amostras cruas enviadas junto da nota; o servidor decide o uso. */
export interface AimRoundTelemetry {
  hits: number;
  misses: number;
  expired: number;
  viewport: AimViewport;
  telemetria: {
    intervalos: number[];
    distancias: number[];
    diagonal: number;
  };
}

export type AimSubmitStatus = 'idle' | 'skipped' | 'sending' | 'saved' | 'error';

export interface AimSubmit {
  status: AimSubmitStatus;
  position: number | null;
  message: string | null;
}

interface UseAimGameOptions {
  mode: AimMode;
  /** Só quem tem sessão envia nota; visitante joga e vê o ranking público. */
  canSubmit: boolean;
  /** Chamado depois que o servidor aceita a nota (para o ranking recarregar). */
  onSaved?: (saved: ApiAimSubmitResult) => void;
}

const HUD_INTERVAL_MS = 240;
const MAX_DPR = 2.5;

function hudFrom(state: AimState): AimHud {
  return {
    score: state.score,
    accuracy: Math.round(accuracy(state) * 10) / 10,
    apm: aimsPerMinute(state),
    elapsedMs: elapsed(state),
    lives: state.lives,
    maxLives: state.maxLives,
    level: levelOf(state),
    difficulty: state.difficulty,
    hits: state.hits,
    misses: state.misses,
    expired: state.expired,
  };
}

function currentDpr(): number {
  return Math.min(MAX_DPR, window.devicePixelRatio || 1);
}

/**
 * Dono do ciclo de vida da rodada: estado do motor em `ref`, loop de
 * `requestAnimationFrame`, canvas full-bleed (campo real + DPR), HUD a ~4 Hz e
 * envio da nota ao servidor. O React só re-renderiza em eventos.
 */
export function useAimGame({ mode, canSubmit, onSaved }: UseAimGameOptions) {
  const { muted, toggleMuted, unlock, processEvents } = useAimSound();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<AimState>(
    createAimState({ mode }),
  );
  const [pointer] = useState(createAimPointer);
  const pointerRef = useRef<AimPointer>(pointer);
  const lastHudRef = useRef(0);
  const viewportRef = useRef<AimViewport | null>(null);
  const telemetryRef = useRef<AimRoundTelemetry | null>(null);
  const resultRef = useRef<AimRoundResult | null>(null);
  const canSubmitRef = useRef(canSubmit);
  const onSavedRef = useRef(onSaved);
  const mountedRef = useRef(true);

  const [phase, setPhase] = useState<AimPhase>('idle');
  const [hud, setHud] = useState<AimHud>(() => hudFrom(stateRef.current));
  const [result, setResult] = useState<AimRoundResult | null>(null);
  const [submit, setSubmit] = useState<AimSubmit>({ status: 'idle', position: null, message: null });

  useEffect(() => {
    canSubmitRef.current = canSubmit;
  }, [canSubmit]);

  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  useEffect(
    () => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        stateRef.current.running = false;
      };
    },
    [],
  );

  /**
   * Mede o canvas: o estado usa o tamanho real (px CSS) e o backbuffer aplica
   * DPR. Alvo é reposicionado só para não ficar fora da área clicável.
   */
  const syncSize = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;

    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const dpr = currentDpr();
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);

    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }

    const state = stateRef.current;
    state.width = width;
    state.height = height;
    for (const target of state.targets) {
      const pad = target.r + 4;
      target.x = Math.min(Math.max(target.x, pad), Math.max(pad, width - pad));
      target.y = Math.min(Math.max(target.y, pad), Math.max(pad, height - pad));
    }
  }, []);

  const paint = useCallback((now: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const state = stateRef.current;
    const scale = canvas.width / Math.max(1, state.width);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawAimScene(ctx, state, now, pointerRef.current);
    processEvents(state.lastEvents, now);
  }, [processEvents]);

  const publishHud = useCallback((force = false) => {
    const now = performance.now();
    if (!force && now - lastHudRef.current < HUD_INTERVAL_MS) return;
    lastHudRef.current = now;
    setHud(hudFrom(stateRef.current));
  }, []);

  const submitRound = useCallback(async (round: AimRoundResult) => {
    const savedCallback = onSavedRef.current;
    if (!canSubmitRef.current) {
      if (mountedRef.current) setSubmit({ status: 'skipped', position: null, message: null });
      return;
    }

    if (mountedRef.current) setSubmit({ status: 'sending', position: null, message: null });
    try {
      // O SDK declara os campos extras da rodada; a interseção local mantém o
      // formato do cliente mesmo se o tipo do método ficar para trás.
      const telemetry = telemetryRef.current;
      const body: Parameters<typeof api.aim.submitScore>[0] & Partial<AimRoundTelemetry> = {
        mode: round.mode,
        score: round.score,
        accuracy: Math.round(round.accuracy * 10) / 10,
        apm: round.apm,
        combo: 0, // Campo legado do contrato HTTP; combo não existe no jogo.
        durationMs: round.durationMs,
        ...(telemetry ?? {}),
      };
      const response = await api.aim.submitScore(body);
      if (!mountedRef.current) {
        // O envio já iniciado pode confirmar depois de voltar à vitrine.
        if (response?.ok) savedCallback?.(response);
        return;
      }
      if (response && response.ok === false) {
        setSubmit({
          status: 'error',
          position: null,
          message: response.erro ?? 'O servidor não aceitou a nota.',
        });
        return;
      }
      // Fora do top 20 o servidor não grava nada: não é erro, é corte de ranking.
      if (response?.saved === false) {
        setSubmit({ status: 'skipped', position: response?.position ?? null, message: 'fora_do_top' });
        return;
      }
      setSubmit({ status: 'saved', position: response?.position ?? null, message: null });
      savedCallback?.(response);
    } catch (error) {
      if (!mountedRef.current) return;
      const raw = error instanceof Error ? error.message : '';
      if (raw === 'nao_autenticado') {
        // Sessão caiu entre a rodada e o envio: vale o mesmo convite do visitante.
        setSubmit({ status: 'skipped', position: null, message: null });
        return;
      }
      setSubmit({
        status: 'error',
        position: null,
        message:
          raw === 'dados_invalidos'
            ? 'A rodada não passou na validação do servidor.'
            : raw || 'Não foi possível enviar a nota.',
      });
    }
  }, []);

  const finish = useCallback((interrompida = false) => {
    // Um único encerramento por rodada: morte natural e aba oculta não disputam o POST.
    if (resultRef.current) return;
    const state = stateRef.current;
    const acc = accuracy(state);
    const viewport = viewportRef.current ?? { w: AIM_LARGURA_LOGICA, h: AIM_ALTURA_LOGICA, dpr: currentDpr() };
    const round: AimRoundResult = {
      mode: state.mode,
      level: levelOf(state),
      score: state.score,
      accuracy: Math.round(acc * 10) / 10,
      apm: aimsPerMinute(state),
      hits: state.hits,
      misses: state.misses,
      expired: state.expired,
      reaction: averageReaction(state),
      durationMs: Math.round(elapsed(state)),
      grade: gradeOf(acc, state.score),
      interrompida,
    };
    telemetryRef.current = {
      hits: state.hits,
      misses: state.misses,
      expired: state.expired,
      viewport,
      telemetria: {
        intervalos: [...state.telemetry.intervalos],
        distancias: [...state.telemetry.distancias],
        diagonal: Math.round(Math.hypot(viewport.w, viewport.h)),
      },
    };
    resultRef.current = round;
    pointerRef.current.active = false;
    setResult(round);
    setPhase('finished');
    publishHud(true);
    void submitRound(round);
  }, [publishHud, submitRound]);

  /** Loop único da rodada. Encerra sozinho quando o motor para ou a fase muda. */
  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = performance.now();
    lastHudRef.current = 0;

    const frame = (now: number) => {
      const state = stateRef.current;
      if (document.hidden) {
        // Aba oculta encerra a rodada no listener; até o cleanup, nada avança.
        last = now;
        raf = requestAnimationFrame(frame);
        return;
      }
      const previousLevel = levelOf(state);
      tick(state, now, now - last);
      last = now;
      sampleAimPointer(pointerRef.current, now);
      paint(now);
      if (!state.running) {
        finish();
        return;
      }
      publishHud(levelOf(state) !== previousLevel);
      raf = requestAnimationFrame(frame);
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [phase, finish, paint, publishHud]);

  /**
   * Aba oculta **encerra** a rodada (como morrer): minimizar para estudar o mapa
   * de alvos não é jogo. O resultado fica marcado com `interrompida`.
   */
  useEffect(() => {
    if (phase !== 'playing') return;
    const onVisibility = () => {
      if (!document.hidden) return;
      const state = stateRef.current;
      const pointer = pointerRef.current;
      pointer.pressed = false;
      pointer.trailCount = 0;
      if (!state.running) return;
      state.running = false;
      finish(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [phase, finish]);

  /** Letterbox e backbuffer: mede o canvas no mount, em cada resize real e a cada rodada. */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    syncSize();
    paint(performance.now());

    const observer = new ResizeObserver(() => {
      syncSize();
      paint(performance.now());
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [phase, paint, syncSize]);

  /** Trocar de modo só é possível fora da rodada; reinicia a apresentação. */
  useEffect(() => {
    const state = stateRef.current;
    if (state.running) return;
    stateRef.current = createAimState({ mode });
    setPhase('idle');
    setResult(null);
    resultRef.current = null;
    setSubmit({ status: 'idle', position: null, message: null });
    publishHud(true);
    paint(performance.now());
  }, [mode, paint, publishHud]);

  const start = useCallback(() => {
    unlock();
    const state = stateRef.current;
    state.mode = mode;
    startAim(state, performance.now());
    // Tamanho do canvas em CSS no início: base para normalizar a rodada.
    const rect = canvasRef.current?.getBoundingClientRect();
    viewportRef.current = {
      w: Math.max(1, Math.round(rect?.width ?? AIM_LARGURA_LOGICA)),
      h: Math.max(1, Math.round(rect?.height ?? AIM_ALTURA_LOGICA)),
      dpr: currentDpr(),
    };
    telemetryRef.current = null;
    pointerRef.current.active = false;
    pointerRef.current.pressed = false;
    pointerRef.current.trailCount = 0;
    pointerRef.current.trailHead = 0;
    resultRef.current = null;
    setResult(null);
    setSubmit({ status: 'idle', position: null, message: null });
    setPhase('playing');
    publishHud(true);
  }, [mode, publishHud, unlock]);

  const dismissResult = useCallback(() => {
    const state = stateRef.current;
    if (state.running) return;
    stateRef.current = createAimState({ mode: state.mode });
    telemetryRef.current = null;
    setPhase('idle');
    setResult(null);
    setSubmit({ status: 'idle', position: null, message: null });
    publishHud(true);
    paint(performance.now());
  }, [paint, publishHud]);

  const retrySubmit = useCallback(() => {
    const round = resultRef.current;
    if (round) void submitRound(round);
  }, [submitRound]);

  const toArenaPoint = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const state = stateRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    return {
      x: ((event.clientX - rect.left) / rect.width) * state.width,
      y: ((event.clientY - rect.top) / rect.height) * state.height,
    };
  }, []);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      // Evento sintético (`dispatchEvent`) não é clique de gente: não pontua.
      if (!event.isTrusted) return;
      const state = stateRef.current;
      const point = toArenaPoint(event);
      if (!point || !state.running || event.button !== 0 || !event.isPrimary) return;
      unlock();
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const pointer = pointerRef.current;
      pointer.x = point.x;
      pointer.y = point.y;
      pointer.active = true;
      pointer.pressed = true;
      hitTest(state, point.x, point.y, performance.now());
      publishHud(true);
      paint(performance.now());
    },
    [paint, publishHud, toArenaPoint, unlock],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      const point = toArenaPoint(event);
      if (!point) return;
      const state = stateRef.current;
      const pointer = pointerRef.current;
      // Movimento só atualiza o cursor: nenhuma pontuação ao segurar/arrastar.
      pointer.x = point.x;
      pointer.y = point.y;
      pointer.active = true;
      pointer.pressed = pointer.pressed && Boolean(event.buttons & 1);
      if (!state.running) paint(performance.now());
    },
    [paint, toArenaPoint],
  );

  const handlePointerLeave = useCallback(() => {
    pointerRef.current.active = false;
    pointerRef.current.pressed = false;
    pointerRef.current.trailCount = 0;
    if (!stateRef.current.running) paint(performance.now());
  }, [paint]);

  return {
    muted,
    toggleMuted,
    canvasRef,
    phase,
    hud,
    result,
    submit,
    start,
    retrySubmit,
    dismissResult,
    handlePointerDown,
    handlePointerMove,
    handlePointerLeave,
    handlePointerUp: () => { pointerRef.current.pressed = false; },
  };
}
