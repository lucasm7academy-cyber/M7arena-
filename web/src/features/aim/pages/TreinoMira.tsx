import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Crosshair } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import type { ApiAimSubmitResult } from '../../../lib/api';
import { useAimGame } from '../hooks/useAimGame';
import { rememberAimScore } from '../hooks/useAimPersonalScore';
import { AimCanvas } from '../components/AimCanvas';
import { AimResult } from '../components/AimResult';
import { AimRoomHeader } from '../components/AimRoomHeader';
import { AimStart } from '../components/AimStart';
import { AIM_CUT_ARENA, AIM_CUT_ARENA_IN, AIM_CUT_BUTTON, AIM_CUT_BUTTON_IN, AIM_CUT_TAG } from '../components/frames';

/**
 * A arena é de mouse + clique: no toque o alvo é acertado com o dedo e a
 * disputa do ranking deixa de ser justa. O critério é a **capacidade de
 * ponteiro**, não a largura da tela:
 *
 * - `pointer: coarse` pega celular e tablet em QUALQUER orientação (um celular
 *   deitado tem 812px de largura e passava pelo antigo `max-width: 767px`);
 * - `pointer: none` é aparelho sem ponteiro (TV/console): também não há como
 *   mirar.
 *
 * `any-pointer: coarse` fica de fora de propósito: notebook com tela de toque
 * responde `any-pointer: coarse` **e** `pointer: fine`, e joga de mouse — não
 * pode ser bloqueado. Largura também não entra: desktop com a janela estreita
 * redimensiona e continua jogando.
 */
const CONSULTA_SEM_MOUSE = '(pointer: coarse), (pointer: none)';

/**
 * Leitura síncrona do critério — o estado inicial já nasce certo para a
 * PRIMEIRA pintura sair bloqueada (sem arena e sem autostart). Sem
 * `matchMedia` (jsdom/SSR) não bloqueia: não há como saber o ponteiro.
 */
function semMouse(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(CONSULTA_SEM_MOUSE).matches;
}

export default function TreinoMira() {
  const { user, isLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const autoStartRequested = searchParams.get('iniciar') === '1';
  const autoStarted = useRef(false);
  const [bloqueado, setBloqueado] = useState(semMouse);
  // Arte local do próprio treino: se falhar, o card mostra o ícone da mira no
  // mesmo lugar em vez de deixar um buraco.
  const [caitlynOk, setCaitlynOk] = useState(true);

  // Reativo: plugar/tirar mouse (ou girar o aparelho) reavalia na hora.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(CONSULTA_SEM_MOUSE);
    const sync = () => setBloqueado(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Sem conta o jogador pode treinar livremente; a nota só entra no ranking
  // quando há sessão (o gate de login fica para quando o fluxo estiver fechado).
  const handleSaved = useCallback((saved: ApiAimSubmitResult) => {
    if (user?.id) rememberAimScore(user.id, saved);
  }, [user?.id]);
  const game = useAimGame({ mode: 'flick', canSubmit: Boolean(user) && !isLoading, onSaved: handleSaved });
  const playing = game.phase === 'playing';

  useEffect(() => {
    if (!autoStartRequested || autoStarted.current || bloqueado) return;
    const frame = requestAnimationFrame(() => {
      if (autoStarted.current) return;
      autoStarted.current = true;
      game.start();
      const next = new URLSearchParams(searchParams);
      next.delete('iniciar');
      setSearchParams(next, { replace: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [autoStartRequested, game.start, searchParams, setSearchParams, bloqueado]);

  // Arena só no desktop com mouse. Bloqueio de PÁGINA (não é anti-cheat): o
  // motor e o envio não mudam para quem joga.
  if (bloqueado) {
    return (
      <main
        className="flex min-h-[calc(100dvh-var(--topbar,120px))] items-center justify-center px-4 py-6 landscape:py-3 text-white"
        aria-label="Treino de mira disponível apenas no desktop"
      >
        <div
          className="relative w-full max-w-[520px] p-[1px]"
          style={{ clipPath: AIM_CUT_ARENA, background: '#FFB700' }}
        >
          <div className="bg-[#08080a]" style={{ clipPath: AIM_CUT_ARENA_IN }}>
            <div className="flex flex-col items-center gap-3 px-5 py-6 text-center sm:flex-row sm:items-center sm:gap-6 sm:px-7 sm:py-7 sm:text-left landscape:flex-row landscape:items-center landscape:gap-6 landscape:text-left">
              <div className="aspect-[900/956] h-40 shrink-0 sm:h-44">
                {caitlynOk ? (
                  <img
                    src="/images/treino-mira/caitlyn.webp"
                    alt="Caitlyn, a Xerife de Piltover, apontando o rifle de precisão"
                    width={900}
                    height={956}
                    loading="eager"
                    draggable={false}
                    onError={() => setCaitlynOk(false)}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  /* Arte fora do ar: o ícone da mira ocupa o MESMO quadro (nada
                     de espaço vazio no card). Borda e recorte em camadas
                     separadas para a linha não sumir no canto cortado. */
                  <div
                    aria-hidden="true"
                    className="grid h-full w-full place-items-center bg-[#FFB700]/25"
                    style={{ clipPath: AIM_CUT_TAG, padding: 1 }}
                  >
                    <div
                      className="grid h-full w-full place-items-center bg-[#0b0b0d]"
                      style={{ clipPath: AIM_CUT_TAG }}
                    >
                      <Crosshair className="h-8 w-8 text-[#FFB700]/70" />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex min-w-0 flex-col items-center gap-2 sm:items-start landscape:items-start">
                <span className="text-[10px] font-black uppercase tracking-[0.35em] text-[#FFB700]">
                  Treino de Mira
                </span>
                <h1 className="text-xl font-black uppercase leading-tight tracking-tight sm:text-2xl">
                  Disponível apenas no desktop
                </h1>
                <p className="max-w-[42ch] text-[13px] leading-relaxed text-white/55 sm:text-sm">
                  A mira é treinada com o mouse: no toque o alvo vira dedo e a disputa do ranking fica
                  injusta. Abra a M7 no computador para jogar e pontuar.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/jogar')}
                  className="mt-1 flex min-h-11 w-full items-center justify-center gap-2 bg-gradient-to-r from-[#FFB700] to-[#f39832] px-5 py-2.5 text-[11px] font-black uppercase tracking-[0.2em] text-black transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:transform-none sm:w-auto"
                  style={{ clipPath: AIM_CUT_BUTTON }}
                >
                  Voltar para Jogar
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (isLoading) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center text-white/50" aria-busy="true">
        <span className="text-xs font-black uppercase tracking-[0.2em]">Carregando…</span>
      </main>
    );
  }

  return (
    <main className="fixed inset-x-0 bottom-0 top-[68px] z-[30] flex flex-col bg-transparent text-white md:top-16" aria-label="Sala de treino de mira">
      <div className="shrink-0 bg-black/20">
        <AimRoomHeader hud={game.hud} muted={game.muted} onToggleMuted={game.toggleMuted} />
      </div>
      <AimCanvas canvasRef={game.canvasRef} playing={playing} onPointerDown={game.handlePointerDown} onPointerMove={game.handlePointerMove} onPointerLeave={game.handlePointerLeave} onPointerUp={game.handlePointerUp} label="Arena de mira · Flick">
        {game.phase === 'idle' && !autoStartRequested && (
          <div className="pointer-events-auto w-full max-w-[1100px]">
            <AimStart onStart={game.start} showTitle />
          </div>
        )}
        {game.phase === 'finished' && game.result && (
          <AimResult
            result={game.result}
            submit={game.submit}
            onReplay={game.start}
            onRetrySubmit={game.retrySubmit}
            onViewRanking={() => navigate('/jogar#aim-ranking')}
          />
        )}
      </AimCanvas>
    </main>
  );
}
