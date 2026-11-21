import { motion, useReducedMotion } from 'motion/react';
import { UserPlus } from 'lucide-react';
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
/** Rótulo de cada vaga do board: três do flop, uma do turn, uma do river. */
const BOARD_LABEL = ['Flop', 'Flop', 'Flop', 'Turn', 'River'];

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
          <path d={RAIL} fill="url(#m7-rail)" stroke="#b58530" strokeWidth="2" />
          <path d={FELT} stroke="#050b08" strokeWidth="15" fill="url(#m7-felt)" />
          <path d={FELT} fill="url(#m7-felt-grain)" stroke="#FFB700" strokeOpacity=".35" strokeWidth="2" />
        </svg>
        <img src="/images/cropped-cropped-LOGO-M7-PNG-1 (4).png" alt="" aria-hidden className="poker-watermark pointer-events-none absolute z-10 object-contain opacity-[0.10] brightness-0 invert" />

        {/* Monte de cartas ao lado do crupiê: o baralho que ainda vai ser distribuído.
            ♠ nas pontas dá o acabamento da casa. */}
        <div className="poker-deck" aria-hidden>
          <span className="poker-deck-spade">♠</span>
          <div className="poker-deck-pile">
            {[0, 1, 2].map((i) => (
              <span key={i} className={`poker-deck-card poker-deck-card-${i}`}>
                <img src="/images/cropped-cropped-LOGO-M7-PNG-1 (4).png" alt="" className="h-[70%] w-[70%] object-contain brightness-0 invert opacity-70" />
              </span>
            ))}
          </div>
          <span className="poker-deck-spade">♠</span>
        </div>
        <div className="poker-seats">
          {Array.from({ length: 6 }, (_, index) => {
            const seat = state.seats[index];
            return <div key={seat?.id ?? `empty-${index}`} className={`poker-seat-slot poker-seat-${index}`}>
              {seat ? <PokerSeat seat={seat} active={state.actor === index} dealer={state.dealer === index} showdown={state.showdown} iconId={seat.isHero ? heroIconId : undefined} /> :
                <button type="button" onClick={onEmptySeat} aria-label={`Assento ${index + 1} livre — entrar`}
                  className="poker-empty grid h-14 w-14 place-items-center rounded-full border-2 border-dashed border-white/25 bg-black/40 text-white/50 transition-all hover:scale-105 hover:border-[#FFB700] hover:text-[#FFB700] sm:h-16 sm:w-16">
                  <UserPlus className="h-6 w-6" aria-hidden="true" />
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
                <PlayingCard card={state.board[i]} size="lg" />
              </motion.div> : <EmptyCardSlot key={i} size="lg" label={BOARD_LABEL[i]} />)}
          </div>
          <span className="text-[9px] font-bold uppercase tracking-[.22em] text-white/45">{STREET[state.street]}</span>
        </div>
      </div>
    </div>
  );
}
