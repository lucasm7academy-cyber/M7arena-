import { motion, useReducedMotion } from 'motion/react';
import { UserPlus } from 'lucide-react';
import type { PokerState, Seat } from '../domain/engine';
import { formatChips } from '../domain/engine';
import { PokerDealer } from './PokerDealer';
import { PokerSeat } from './PokerSeat';
import { PlayingCard, EmptyCardSlot } from './PlayingCard';
import { EssenceIcon } from './EssenceIcon';

/** Assento/estado como a tela desenha: o motor local não usa `ocultas`/`vazio`,
 *  mas a mesa online (servidor) informa cartas fechadas e vagas livres. */
export type SeatMesa = Seat & { ocultas?: boolean; vazio?: boolean };
export type EstadoMesaVisivel = Omit<PokerState, 'seats'> & { seats: SeatMesa[] };

// Geometria 6-max da referência do proprietário, sem tipos/utilitários externos.
const RAIL = 'M 270 24 L 364 24 C 392 24, 398 92, 428 92 L 572 92 C 602 92, 608 24, 636 24 L 730 24 A 246 246 0 0 1 730 516 L 270 516 A 246 246 0 0 1 270 24 Z';
const FELT = 'M 270 58 L 360 58 C 382 58, 388 124, 422 124 L 578 124 C 612 124, 618 58, 640 58 L 730 58 A 212 212 0 0 1 730 482 L 270 482 A 212 212 0 0 1 270 58 Z';
const STREET = { preflop: 'Pré-flop', flop: 'Flop', turn: 'Turn', river: 'River', showdown: 'Showdown', complete: 'Mão encerrada' };
/** Rótulo de cada vaga do board: três do flop, uma do turn, uma do river. */
const BOARD_LABEL = ['Flop', 'Flop', 'Flop', 'Turn', 'River'];

/** Botão de vaga: vazio e “saí da vaga” compartilham ícone, texto e tamanho. */
function BotaoVaga({ onClick, ariaLabel, rotulo = 'Entrar', destacada = false }: { onClick: () => void; ariaLabel: string; rotulo?: string; destacada?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className={`poker-empty group flex flex-col items-center gap-1 transition-colors hover:text-[#FFB700] ${destacada ? 'text-[#FFB700]' : 'text-white/45'}`}
    >
      <span className={`grid h-14 w-14 place-items-center rounded-full border-2 border-dashed bg-black/40 transition-all group-hover:scale-105 group-hover:border-[#FFB700] group-hover:text-[#FFB700] sm:h-16 sm:w-16 ${destacada ? 'border-[#FFB700] text-[#FFB700] ring-2 ring-[#FFB700]/45' : 'border-white/25 text-white/50'}`}>
        <UserPlus className="h-6 w-6" aria-hidden="true" />
      </span>
      <span className="max-w-[96px] text-center text-[9px] font-black uppercase leading-tight tracking-[0.14em]">{rotulo}</span>
    </button>
  );
}

export function PokerSurface({ state, pot, heroIconId, onEmptySeat, heroAusente, onHeroLeaveSeat, onHeroSit, turnoRestanteMs, turnoTotalMs, rotuloVaga, assentoDestacado, onAllIn, podeAllIn, allInTotal }: {
  state: EstadoMesaVisivel; pot: number; heroIconId?: number; onEmptySeat: (index: number) => void;
  heroAusente?: boolean; onHeroLeaveSeat?: () => void; onHeroSit?: () => void;
  /** Relógio do turno atual (ms do servidor), repassado ao assento da vez. */
  turnoRestanteMs?: number; turnoTotalMs?: number;
  /** Texto da vaga livre (espectador usa “Entre para sentar”). */
  rotuloVaga?: string;
  /** Vaga pré-selecionada por `?assento=N` — só destaca, não senta. */
  assentoDestacado?: number;
  /** All-in na barra do pote: ausente = não desenha (espectador/leitor). */
  onAllIn?: () => void;
  podeAllIn?: boolean;
  allInTotal?: number;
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
          </defs>
          <path d={RAIL} fill="url(#m7-rail)" stroke="#b58530" strokeWidth="2" />
          <path d={FELT} stroke="#050b08" strokeWidth="15" fill="url(#m7-felt)" />
          <path d={FELT} fill="none" stroke="#FFB700" strokeOpacity=".35" strokeWidth="2" />
        </svg>
        <div className="poker-watermark-row" aria-hidden>
          <span className="poker-watermark-spade">♠</span>
          <img src="/images/cropped-cropped-LOGO-M7-PNG-1 (4).png" alt="" className="poker-watermark opacity-[0.16] brightness-0 invert" />
          <span className="poker-watermark-spade">♠</span>
        </div>

        {/* Monte de cartas colado no crupiê: mesmo verso das cartas da mão. */}
        <div className="poker-deck" aria-hidden>
          <div className="poker-deck-pile">
            {[0, 1, 2].map((i) => (
              <span key={i} className={`poker-deck-card poker-deck-card-${i}`}>
                <PlayingCard faceDown size="md" />
              </span>
            ))}
          </div>
        </div>
        <div className="poker-seats">
          {Array.from({ length: 6 }, (_, index) => {
            const seat = state.seats[index];
            // No servidor a vaga livre é um assento com `vazio: true` (os
            // índices posicionam o dealer e o ator), então ela desenha o botão
            // de entrar em vez do plaque vazio.
            return <div key={seat?.id ?? `empty-${index}`} className={`poker-seat-slot poker-seat-${index}`}>
              {!seat || seat.vazio ? (
                <BotaoVaga
                  onClick={() => onEmptySeat(index)}
                  ariaLabel={`Assento ${index + 1} livre — sentar aqui`}
                  rotulo={rotuloVaga}
                  destacada={assentoDestacado === index}
                />
              ) : seat.isHero && heroAusente && onHeroSit ? (
                <BotaoVaga onClick={onHeroSit} ariaLabel="Voltar para a sua vaga" />
              ) : (
                <PokerSeat seat={seat} active={state.actor === index} dealer={state.dealer === index} showdown={state.showdown} iconId={seat.isHero ? heroIconId : undefined} avatarUrl={seat.avatar} onLeaveSeat={seat.isHero ? onHeroLeaveSeat : undefined} turnoRestanteMs={state.actor === index ? turnoRestanteMs : null} turnoTotalMs={turnoTotalMs} />
              )}
            </div>;
          })}
        </div>
        <div className="poker-board absolute z-20 flex flex-col items-center gap-2">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 rounded-md border border-[#FFB700]/45 bg-[#0b2a1c]/85 px-3 py-1 shadow-lg backdrop-blur-sm" aria-label={`Pote: ${formatChips(pot)} E`}>
              <span className="text-[9px] font-black uppercase tracking-[.16em] text-white/60">Pote</span>
              <EssenceIcon size={15} /><span className="text-sm font-black tabular-nums text-[#FFB700]">{formatChips(pot)}</span>
            </div>
            {onAllIn && (
              <button
                type="button"
                onClick={onAllIn}
                disabled={!podeAllIn}
                title="All-in — apostar todas as fichas"
                aria-label={`All-in${typeof allInTotal === 'number' && allInTotal > 0 ? ` — apostar todas as fichas, total ${formatChips(allInTotal)} E` : ''}`}
                style={{ clipPath: 'polygon(6px 0,100% 0,100% calc(100% - 6px),calc(100% - 6px) 100%,0 100%,0 6px)' }}
                className="flex items-center gap-1 border border-[#8c37a0] bg-[#8c37a0]/90 px-2.5 py-1 text-[9px] font-black uppercase tracking-wider text-white transition-colors hover:bg-[#a243b8] disabled:cursor-not-allowed disabled:opacity-35"
              >
                All-in
                {typeof allInTotal === 'number' && allInTotal > 0 && (
                  <span className="tabular-nums text-white/85">{formatChips(allInTotal)}</span>
                )}
              </button>
            )}
          </div>
          <div className="flex gap-1.5">
            {Array.from({ length: 5 }, (_, i) => state.board[i] ?
              <motion.div key={state.board[i].id} initial={reduced ? false : { opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .25, delay: i * .04 }}>
                <PlayingCard card={state.board[i]} size="lg" />
              </motion.div> : <EmptyCardSlot key={i} size="lg" label={BOARD_LABEL[i]} />)}
          </div>
          <span className="text-[9px] font-bold uppercase tracking-[.22em] text-white/45">{STREET[state.street]}</span>
        </div>
        {/* Plaquinha "DEALER" parafusada na borda inferior da mesa. */}
        <span className="poker-dealer-plate poker-dealer-plate-bottom" aria-hidden="true">
          <i className="poker-dealer-screw poker-dealer-screw-l" />
          DEALER
          <i className="poker-dealer-screw poker-dealer-screw-r" />
        </span>
      </div>
    </div>
  );
}
