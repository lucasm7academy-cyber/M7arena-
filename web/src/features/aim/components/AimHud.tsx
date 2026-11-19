import { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Heart, Volume2, VolumeX } from 'lucide-react';
import type { AimHud as AimHudData } from '../hooks/useAimGame';
import { aimLevelColor } from './frames';

/**
 * Lado direito da barra da sala: vidas, nível, pontos, tempo e som.
 *
 * Sem "sopa de cards": os números ficam em colunas separadas por uma linha fina
 * e só o botão de som tem caixa própria (mesma altura dos demais).
 */
export function AimHud({ hud, muted, onToggleMuted }: {
  hud: AimHudData; muted: boolean; onToggleMuted: () => void;
}) {
  const reduced = useReducedMotion();
  const previousLives = useRef(hud.lives);
  useEffect(() => { previousLives.current = hud.lives; }, [hud.lives]);

  const tint = aimLevelColor(hud.level);
  const metrics = [
    { label: 'Nível', value: String(hud.level), tint },
    { label: 'Pontos', value: hud.score.toLocaleString('pt-BR'), tint },
    { label: 'Tempo', value: `${Math.floor(hud.elapsedMs / 1000)}s`, tint: '#ffffff' },
  ];

  return (
    <div role="group" aria-label="Placar de sobrevivência" className="flex w-full items-center justify-between gap-3 md:w-auto md:justify-end md:gap-5">
      {/* Vidas */}
      <div role="status" aria-label={`${hud.lives} de ${hud.maxLives} vidas restantes`} className="flex shrink-0 items-center gap-1">
        <span aria-hidden className="flex items-center gap-0.5">
          {Array.from({ length: hud.maxLives }, (_, i) => {
            const filled = i < hud.lives;
            const lost = !filled && i < previousLives.current;
            return (
              <motion.span key={i} initial={false}
                animate={!reduced && lost ? { scale: [1, 1.25, .8, 1] } : { scale: 1 }}
                transition={{ duration: reduced ? 0 : .14 }} className="block">
                <Heart className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={1.6}
                  fill={filled ? '#e5484d' : 'none'} stroke={filled ? '#e5484d' : '#ffffff26'}
                  style={{ filter: filled ? 'drop-shadow(0 0 4px #e5484d45)' : undefined }} />
              </motion.span>
            );
          })}
        </span>
      </div>

      {/* Números: colunas separadas por linha fina, sem caixa individual */}
      <div className="flex min-w-0 items-stretch divide-x divide-white/10">
        {metrics.map(({ label, value, tint: cor }) => (
          <div key={label} className="min-w-0 px-2 first:pl-0 last:pr-0 sm:px-3">
            <span className="block text-[7px] font-black uppercase leading-none tracking-[0.18em] text-white/35 sm:text-[8px]">{label}</span>
            <span title={value} className="mt-1 block truncate text-xs font-black leading-none tabular-nums transition-colors duration-300 sm:text-sm" style={{ color: cor }}>
              {value}
            </span>
          </div>
        ))}
      </div>

      <button type="button" onClick={onToggleMuted} aria-pressed={muted} aria-label="Silenciar efeitos sonoros"
        title={muted ? 'Ativar som' : 'Silenciar som'}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-[4px] border border-white/12 bg-white/[0.04] text-white/65 transition-colors duration-200 hover:border-[#FFB700]/50 hover:text-[#FFB700] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB700] motion-reduce:transition-none">
        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
      </button>
    </div>
  );
}
