import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { RotateCcw, ArrowUpRight } from 'lucide-react';
import type { AimRoundResult, AimSubmit } from '../hooks/useAimGame';
import type { ApiAimSubmitResult } from '../../../lib/api';
import { MODE_LABEL } from '../domain/engine';
import { AIM_CUT_ARENA, AIM_CUT_ARENA_IN, AIM_CUT_BUTTON, AIM_CUT_BUTTON_IN, AIM_GRADE_COLORS, aimLevelColor } from './frames';

interface AimResultProps {
  result: AimRoundResult;
  submit: AimSubmit;
  onReplay: () => void;
  onRetrySubmit: () => void;
  onViewRanking: () => void;
}

/**
 * Resultado da rodada: nota, números e o estado do envio ao servidor. Visitante
 * vê o convite para entrar em vez do envio; o ranking é sempre do servidor.
 *
 * Layout: bloco de nota + pontuação à esquerda, Caitlyn da faixa à direita
 * (sangrando no card), métricas em faixa própria e o ranking abaixo. No mobile
 * a arte desce para o rodapé do card.
 */
export function AimResult({ result, submit, onReplay, onRetrySubmit, onViewRanking }: AimResultProps) {
  const replayRef = useRef<HTMLButtonElement | null>(null);
  const reduceMotion = useReducedMotion();
  const gradeColor = AIM_GRADE_COLORS[result.grade.grade] ?? result.grade.tint;
  const scoreColor = aimLevelColor(result.level);
  const artBand = ['SS', 'S'].includes(result.grade.grade) ? 'bom' : ['A', 'B'].includes(result.grade.grade) ? 'medio' : 'ruim';
  const resultArt = `/images/treino-mira/caitlyn-${artBand}.webp`;
  const celebrando = ['SS', 'S'].includes(result.grade.grade);

  useEffect(() => {
    replayRef.current?.focus();
  }, []);

  const numbers = [
    { label: 'Nível', value: String(result.level), color: scoreColor },
    {
      label: 'Reação',
      value: result.reaction > 0 ? `${result.reaction} ms` : '—',
      // Média mundial ~250 ms: até isso é bom (verde forte), acima é ruim (vermelho).
      color: result.reaction > 0 ? (result.reaction <= 250 ? '#39ff14' : '#e5484d') : undefined,
    },
    { label: 'Acerto', value: `${result.accuracy.toFixed(1)}%`, color: undefined },
    { label: 'Acertos / erros', value: `${result.hits} / ${result.misses + result.expired}`, color: undefined },
  ];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reduceMotion ? 0 : 0.2 }}
      className="pointer-events-auto absolute inset-0 z-30 flex items-start justify-center overflow-y-auto bg-[#040406]/85 px-3 py-4 backdrop-blur-[2px] sm:items-center sm:px-4 sm:py-6"
      role="region"
      aria-labelledby="aim-result-title"
    >
      <motion.div
        initial={{ opacity: 0, y: reduceMotion ? 0 : 16, scale: reduceMotion ? 1 : 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 240, damping: 26 }}
        className="relative my-auto w-full max-w-3xl p-[1px]"
        style={{ clipPath: AIM_CUT_ARENA, background: gradeColor }}
      >
        <div className="relative overflow-hidden bg-[#08080a]" style={{ clipPath: AIM_CUT_ARENA_IN }}>
          {!reduceMotion && celebrando && (
            <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
              {Array.from({ length: 18 }, (_, i) => (
                <motion.span key={i} className="absolute top-0 h-1.5 w-1"
                  style={{ left: `${(i * 57) % 100}%`, background: ['#38e8ff', '#39ff14', '#FFB700'][i % 3] }}
                  initial={{ y: -20, opacity: 0, rotate: 0 }}
                  animate={{ y: 420, opacity: [0, .6, 0], rotate: i % 2 ? 180 : -180 }}
                  transition={{ delay: i * .04, duration: 1.9 }} />
              ))}
            </div>
          )}

          <div className="relative grid sm:grid-cols-[minmax(0,1fr)_232px] lg:grid-cols-[minmax(0,1fr)_260px]">
            {/* Coluna de informação */}
            <div className="min-w-0 px-5 pt-5 sm:px-7 sm:pt-6 sm:pb-6">
              <h2
                id="aim-result-title"
                className="font-anton text-2xl uppercase leading-none tracking-tight text-white sm:text-[32px]"
              >
                Você resistiu{' '}
                <span style={{ color: scoreColor, textShadow: `0 0 16px ${scoreColor}30` }}>
                  {Math.floor(result.durationMs / 1000)}
                </span>{' '}
                segundos
              </h2>
              {result.interrompida && (
                <p className="mt-2 text-[10px] font-bold uppercase tracking-[0.16em] text-white/40">
                  Rodada encerrada: aba em segundo plano
                </p>
              )}

              {/* Nota + pontuação: rótulos na mesma linha, números alinhados embaixo */}
              <div className="mt-6 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-4 sm:gap-6">
                <div className="border-r border-white/10 pr-4 text-center sm:pr-6">
                  <p className="text-[9px] font-black uppercase tracking-[0.2em] text-white/35">
                    {result.grade.label}
                  </p>
                  <p
                    className="mt-3 font-anton text-[52px] font-black not-italic leading-[.8] sm:text-[66px]"
                    style={{ color: gradeColor, textShadow: `0 0 18px ${gradeColor}35` }}
                    aria-hidden="true"
                  >
                    {result.grade.grade}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-[9px] font-black uppercase tracking-[0.22em] text-white/35">Pontuação</p>
                  <p
                    className="mt-3 break-all font-black leading-[.85] tracking-tight tabular-nums text-[54px] sm:text-[74px]"
                    style={{ color: scoreColor, textShadow: `0 0 20px ${scoreColor}35` }}
                  >
                    {result.score.toLocaleString('pt-BR')}
                  </p>
                </div>
              </div>

              {/* Métricas */}
              <dl className="mt-6 grid grid-cols-2 gap-3 sm:gap-4">
                {numbers.map((item) => (
                  <div key={item.label} className="min-w-0 rounded-[4px] border border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
                    <dt className="text-[8px] font-black uppercase tracking-[0.16em] text-white/30">{item.label}</dt>
                    <dd
                      className="mt-0.5 truncate font-black text-base tabular-nums"
                      style={item.color ? { color: item.color, textShadow: `0 0 12px ${item.color}30` } : { color: '#ffffff' }}
                    >
                      {item.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            {/* Caitlyn da faixa de nota */}
            <figure className="relative order-first flex h-40 items-end justify-center sm:order-none sm:h-auto">
              <img key={resultArt} src={resultArt} alt={`Caitlyn · nota ${result.grade.grade}`} loading="lazy"
                width={900} height={1000}
                className="h-full w-full object-contain object-bottom sm:h-[320px] sm:max-h-full"
                onError={(event) => {
                  if (event.currentTarget.dataset.fallback) return;
                  event.currentTarget.dataset.fallback = 'true';
                  event.currentTarget.src = '/images/treino-mira/caitlyn.webp';
                }} />
            </figure>
          </div>

          <div className="border-t border-white/5 px-5 py-4 sm:px-7 sm:py-5">
            <div aria-live="polite" className="min-h-[20px] text-center text-[11px] leading-relaxed">
              {submit.status === 'sending' && (
                <span className="inline-flex items-center gap-2 text-white/45">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#FFB700]" />
                  Enviando sua nota ao servidor…
                </span>
              )}
              {submit.status === 'saved' && (
                <span className="text-[#3fbf9a]">
                  Nota enviada ao ranking
                  {submit.position ? ` · você está em #${submit.position}` : ''}.
                </span>
              )}
              {submit.status === 'error' && (
                <span className="text-[#ff8f8f]">
                  {submit.message ?? 'Não foi possível enviar sua nota.'}{' '}
                  <button
                    type="button"
                    onClick={onRetrySubmit}
                    className="font-black uppercase tracking-[0.12em] underline decoration-dotted underline-offset-2 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB700]"
                  >
                    Tentar de novo
                  </button>
                </span>
              )}
              {submit.status === 'skipped' && (
                <span className="text-white/55">
                  {submit.message === 'fora_do_top' ? (
                    <>Fora do top 20 — a nota não entrou no ranking. Tente de novo.</>
                  ) : (
                    <>
                      Fora do ranking por enquanto.{' '}
                      <Link
                        to="/login"
                        className="font-black uppercase tracking-[0.12em] text-[#FFB700] underline decoration-dotted underline-offset-2 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB700]"
                      >
                        Entre para salvar sua nota
                      </Link>
                      .
                    </>
                  )}
                </span>
              )}
              {submit.status === 'idle' && (
                <span className="text-white/30">Rodada livre: sem envio ao ranking.</span>
              )}
            </div>

            <div className="mt-4 flex flex-col items-center justify-center gap-2.5 sm:flex-row">
              <button
                ref={replayRef}
                type="button"
                onClick={onReplay}
                aria-label={`Jogar de novo no modo ${MODE_LABEL[result.mode]}`}
                className="group relative p-[1px] text-xs font-black uppercase tracking-[0.22em] text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB700]"
              >
                <span
                  className="absolute inset-0 transition group-hover:brightness-110"
                  style={{ background: gradeColor, clipPath: AIM_CUT_BUTTON }}
                  aria-hidden="true"
                />
                <span
                  className="relative z-10 flex min-h-12 items-center justify-center gap-2 px-9 py-3.5 text-xs font-black tracking-[0.22em]"
                  style={{ background: gradeColor, clipPath: AIM_CUT_BUTTON_IN }}
                >
                  <RotateCcw className="h-4 w-4" />
                  Jogar de novo
                </span>
              </button>

              {/* Leva para a lista completa, já ancorada no ranking do /jogar.
                  Borda em camada própria (p-[1px]) porque clip-path em elemento
                  com border apaga a linha justamente no canto cortado. */}
              <button
                type="button"
                onClick={onViewRanking}
                className="group relative p-[1px] text-[11px] font-black uppercase tracking-[0.18em] text-white/70 transition-colors duration-200 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                style={{ clipPath: AIM_CUT_BUTTON, background: 'rgba(255,255,255,0.22)' }}
              >
                <span
                  className="relative z-10 flex min-h-12 items-center justify-center gap-2 bg-[#0b0b0d] px-6 py-3.5 transition-colors duration-200 group-hover:bg-[#14141a]"
                  style={{ clipPath: AIM_CUT_BUTTON_IN }}
                >
                  Ver ranking
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </button>
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
