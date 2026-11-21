import { motion, useReducedMotion } from 'motion/react';
import type { PokerState } from '../domain/engine';
import { formatChips } from '../domain/engine';
import { PokerDealer } from './PokerDealer';
import { PokerSeat } from './PokerSeat';
import { PlayingCard, EmptyCardSlot } from './PlayingCard';
import { EssenceIcon } from './EssenceIcon';

// Geometria 6-max da referência do proprietário, sem tipos/utilitários externos.
const RAIL = 'M 270 24 L 364 24 C 392 24, 398 92, 428 92 L 572 92 C 602 92, 608 24, 636 24 L 730 24 A 246 246 0 0 1 730 516 L 270 516 A 246 246 0 0 1 270 24 Z';
const FELT = 'M 270 58 L 360 58 C 382 58, 388 124, 422 124 L 578 124 C 612 124, 618 58, 640 58 L 730 58 A 212 212 0 0 1 730 482 L 270 482 A 212 212 0 0 1 270 58 Z';
const STREET = { preflop: 'Pré-flop', flop: 'Flop', turn: 'Turn', river: 'River', showdown: 'Showdown', complete: 'Mão encerrada' };

export function PokerSurface({ state, pot, heroIconId, onEmptySeat }: {
  state: PokerState; pot: number; heroIconId?: number; onEmptySeat: () => void;
}) {
  const reduced = useReducedMotion();
  return (
    <div className="poker-stage">
      <div className="poker-surface">
        <PokerDealer />
        <svg viewBox="0 0 1000 540" className="poker-table-art relative z-10 h-full w-full drop-shadow-[0_22px_28px_#000]" aria-hidden>
          <defs>
            <linearGradient id="m7-rail" x2="0" y2="1">
              <stop stopColor="#34332d" /><stop offset=".45" stopColor="#171719" /><stop offset="1" stopColor="#09090a" />
            </linearGradient>
            <radialGradient id="m7-felt" cx=".5" cy=".44" r=".65">
              <stop stopColor="#125234" /><stop offset=".65" stopColor="#09351f" /><stop offset="1" stopColor="#03180e" />
            </radialGradient>
            <pattern id="m7-felt-grain" width="4" height="4" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r=".45" fill="#fff" opacity=".05" />
            </pattern>
          </defs>
          <path d={RAIL} transform="translate(0 13)" fill="#080809" stroke="#76551d" strokeWidth="2" />
          <path d={RAIL} fill="url(#m7-rail)" stroke="#b58530" strokeWidth="2" />
          <path d={FELT} stroke="#050b08" strokeWidth="15" fill="url(#m7-felt)" />
          <path d={FELT} fill="url(#m7-felt-grain)" stroke="#FFB700" strokeOpacity=".35" strokeWidth="2" />
        </svg>
        <img src="/images/cropped-cropped-LOGO-M7-PNG-1 (4).png" alt="" aria-hidden className="poker-watermark pointer-events-none absolute z-10 object-contain opacity-[0.10] brightness-0 invert" />
        <div className="poker-seats">
          {Array.from({ length: 6 }, (_, index) => {
            const seat = state.seats[index];
            return <div key={seat?.id ?? `empty-${index}`} className={`poker-seat-slot poker-seat-${index}`}>
              {seat ? <PokerSeat seat={seat} active={state.actor === index} dealer={state.dealer === index} showdown={state.showdown} iconId={seat.isHero ? heroIconId : undefined} /> :
                <button type="button" onClick={onEmptySeat} aria-label={`Assento ${index + 1} livre — entrar`} className="poker-empty flex flex-col items-center gap-1 text-white/60 transition-colors hover:text-[#FFB700]">
                  <span className="grid h-10 w-10 place-items-center rounded-full border border-dashed border-current text-xl">+</span>
                  <span className="text-[10px]">Assento livre</span><span className="text-[9px] text-[#FFB700]">Entrar</span>
                </button>}
            </div>;
          })}
        </div>
        <div className="poker-board absolute z-20 flex flex-col items-center gap-2">
          <div className="flex items-center gap-2 rounded-md border border-[#FFB700]/35 bg-black/80 px-3 py-1 shadow-lg" aria-label={`Pote: ${formatChips(pot)} EA`}>
            <span className="text-[9px] font-black uppercase tracking-[.16em] text-white/60">Pote</span>
            <EssenceIcon size={15} /><span className="text-sm font-black tabular-nums text-[#FFB700]">{formatChips(pot)}</span>
          </div>
          <div className="flex gap-1.5">
            {Array.from({ length: 5 }, (_, i) => state.board[i] ?
              <motion.div key={state.board[i].id} initial={reduced ? false : { opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .25, delay: i * .04 }}>
                <PlayingCard card={state.board[i]} size="md" />
              </motion.div> : <EmptyCardSlot key={i} />)}
          </div>
          <span className="text-[9px] font-bold uppercase tracking-[.22em] text-white/45">{STREET[state.street]}</span>
        </div>
      </div>
    </div>
  );
}
