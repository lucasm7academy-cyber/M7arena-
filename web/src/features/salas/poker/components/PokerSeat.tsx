// Assento da mesa: avatar, nome, stack, aposta da rua, botão do dealer, cartas
// e o rótulo da última ação. Recebe estado pronto — não decide regra nenhuma.
import { motion, useReducedMotion } from 'motion/react';
import { formatChips, type Card, type Seat } from '../domain/engine';
import { EssenceIcon } from './EssenceIcon';
import { PlayingCard } from './PlayingCard';
import { useState } from 'react';
import { buildProfileIconUrl } from '../../../../api/riot';
import { LogOut } from 'lucide-react';

const STYLE_LABEL: Record<Seat['style'], string> = {
  tight: 'Apertado',
  balanced: 'Equilibrado',
  loose: 'Solto',
  maniac: 'Agressivo',
};

export interface PokerSeatProps {
  /** `ocultas` = o servidor confirmou cartas que este cliente não pode ver. */
  seat: Seat & { ocultas?: boolean };
  active: boolean;
  dealer: boolean;
  showdown: boolean;
  compact?: boolean;
  iconId?: number;
  /** Avatar do jogador vindo do servidor (`seat.avatar`, URL http(s)). */
  avatarUrl?: string;
  className?: string;
  style?: React.CSSProperties;
  /** Só no assento do herói: abre o botão de sair da vaga (permanece na sala). */
  onLeaveSeat?: () => void;
  /** Tempo restante do turno (ms) — só no assento da vez. */
  turnoRestanteMs?: number | null;
  /** Duração total do turno (ms) para calcular a barra. */
  turnoTotalMs?: number;
}

export function PokerSeat({
  seat,
  active,
  dealer,
  showdown,
  compact = false,
  iconId,
  avatarUrl,
  className = '',
  style,
  onLeaveSeat,
  turnoRestanteMs,
  turnoTotalMs,
}: PokerSeatProps) {
  const semFichas = seat.stack <= 0;
  const revelar = seat.isHero || showdown;
  const apagado = seat.folded;
  const semMovimento = useReducedMotion();
  const [failedIcon, setFailedIcon] = useState<string | null>(null);
  const iconUrl = iconId !== undefined ? buildProfileIconUrl(iconId) : null;
  // Outros jogadores: o servidor manda a URL do avatar no assento. O herói
  // continua preferindo o ícone Riot e cai no avatar se não houver ícone.
  const avatarRemoto =
    typeof avatarUrl === 'string' && /^https?:\/\//i.test(avatarUrl.trim())
      ? avatarUrl.trim()
      : null;
  const retratoUrl = iconUrl ?? avatarRemoto;
  // Cartas fechadas chegam sem valor (`cards: []` + `ocultas`): desenhamos o
  // verso em vez de esconder a mão do assento.
  const cartas: (Card | null)[] = seat.cards.length > 0 ? seat.cards : seat.ocultas ? [null, null] : [];

  // Barra de turno: âmbar enquanto há tempo, vermelha nos últimos 5 s.
  const turnoFracao =
    typeof turnoRestanteMs === 'number' && turnoTotalMs
      ? Math.max(0, Math.min(1, turnoRestanteMs / turnoTotalMs))
      : null;
  const turnoUrgente = typeof turnoRestanteMs === 'number' && turnoRestanteMs <= 5000;

  const descricao = [
    `Assento de ${seat.name}`,
    seat.isHero ? '(você)' : '',
    `${formatChips(seat.stack)} de essência`,
    seat.folded ? 'desistiu' : '',
    seat.allIn ? 'all-in' : '',
    active ? 'é a vez deste assento' : '',
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div
      role="group"
      aria-label={descricao}
      style={style}
      className={[
        'group relative flex w-full flex-col items-center gap-1 transition-opacity duration-300',
        apagado ? 'opacity-45 grayscale' : '',
        semFichas && !apagado ? 'opacity-70' : '',
        className,
      ].join(' ')}
    >
      {/* Sair da vaga: só no próprio assento, e só ao passar o mouse/focar. */}
      {onLeaveSeat && !apagado && (
        <button
          type="button"
          onClick={onLeaveSeat}
          aria-label="Sair da vaga (continua na sala)"
          title="Sair da vaga"
          className="absolute -top-1 right-0 z-40 grid h-6 w-6 place-items-center rounded-full border border-white/25 bg-black/85 text-white/60 opacity-0 transition-all duration-150 hover:border-red-400/70 hover:text-red-300 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB700] group-hover:opacity-100"
        >
          <LogOut className="h-3 w-3" aria-hidden="true" />
        </button>
      )}
      {/* Aposta da rua */}
      {seat.bet > 0 && (
        <motion.div
          key={`bet-${seat.bet}`}
          initial={{ opacity: 0, y: 5, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.22 }}
          className="absolute -top-2.5 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-[#FFB700]/45 bg-black/90 px-2 py-[1px] text-[10px] font-black tabular-nums text-[#FFB700] shadow-[0_6px_14px_-8px_rgba(0,0,0,0.9)]"
          aria-label={`Aposta de ${formatChips(seat.bet)} de essência`}
        >
          <span className="flex items-center gap-1"><EssenceIcon size={10} />{formatChips(seat.bet)}</span>
        </motion.div>
      )}

        {/* Duas cartas abertas em leque, como no pôquer clássico. */}
        {cartas.length > 0 && !apagado && (
          <div className="poker-seat-hand mb-1 flex items-end justify-center">
            {cartas.map((card, i) => (
              <div
                key={card?.id ?? `oculta-${i}`}
                className={i === 0 ? '' : '-ml-2.5 sm:-ml-3'}
                style={{
                  transform: cartas.length === 2
                    ? `rotate(${i === 0 ? -9 : 9}deg) translateY(${i === 0 ? 1 : 0}px)`
                    : undefined,
                  transformOrigin: '50% 100%',
                }}
              >
                <PlayingCard card={card ?? undefined} faceDown={!revelar || !card} size={seat.isHero ? 'lg' : 'md'} />
              </div>
            ))}
          </div>
        )}

      {/* Ícone + nick + stack no MESMO card (padrão do site) */}
      <div className="poker-seat-plaque relative flex w-full max-w-[152px] items-center gap-1.5 rounded-[3px] border border-white/10 bg-black/85 px-1.5 py-1 text-left backdrop-blur-sm">
        <div
          className="poker-seat-avatar relative grid shrink-0 place-items-center overflow-hidden rounded-full border border-white/15 bg-[#08080a]"
          style={{ width: compact ? 26 : 30, height: compact ? 26 : 30 }}
        >
          {retratoUrl && failedIcon !== retratoUrl ? (
            <img src={retratoUrl} alt="" className="h-full w-full object-cover" onError={() => setFailedIcon(retratoUrl)} />
          ) : (
            <span className="text-[11px] font-black text-white/80">{seat.name.slice(0, 1).toUpperCase()}</span>
          )}
          {active && !semMovimento && (
            <motion.span
              aria-hidden
              className="pointer-events-none absolute -inset-[3px] rounded-full border border-[#FFB700]/70"
              animate={{ opacity: [0.35, 1, 0.35] }}
              transition={{ duration: 2.1, repeat: Infinity, ease: 'easeInOut' }}
            />
          )}
        </div>

        <div className="min-w-0 flex-1 leading-none">
          <div className="flex items-center gap-1">
            <span className="truncate text-[10px] font-black uppercase tracking-wide text-white/85">{seat.name}</span>
            {seat.isHero && (
              <span className="shrink-0 rounded-[2px] bg-[#FFB700] px-1 text-[7px] font-black uppercase text-black">você</span>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-[11px] font-black tabular-nums text-[#FFB700]">
            <EssenceIcon size={9} />
            {formatChips(seat.stack)}
          </div>
        </div>

        {dealer && (
          <span
            className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-[#ffe082]/70 bg-[#FFB700] text-[9px] font-black text-black shadow-[0_0_12px_#ffb70040]"
            title="Botão do dealer"
            aria-label="Botão do dealer"
          >
            D
          </span>
        )}

        {turnoFracao !== null && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] overflow-hidden rounded-b-[3px] bg-white/10"
          >
            <span
              className={`block h-full ${turnoUrgente ? 'bg-red-500' : 'bg-[#FFB700]'}`}
              style={{
                width: `${turnoFracao * 100}%`,
                transition: 'width 250ms linear, background-color 200ms linear',
              }}
            />
          </span>
        )}
      </div>

      {/* Última ação / perfil / all-in */}
      <div className="flex h-4 items-center justify-center gap-1">
        {seat.allIn ? (
          <span className="rounded-[2px] bg-red-600/25 px-1.5 text-[8px] font-black uppercase tracking-widest text-red-300">
            all-in
          </span>
        ) : seat.lastAction ? (
          <span className="rounded-[2px] bg-white/5 px-1.5 text-[8px] font-bold uppercase tracking-wider text-white/55">
            {seat.lastAction}
          </span>
        ) : seat.bot ? (
          <span className="text-[8px] font-bold uppercase tracking-wider text-white/25">
            {STYLE_LABEL[seat.style]}
          </span>
        ) : null}
      </div>

      {/* Prêmio da mão */}
      {typeof seat.won === 'number' && seat.won > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 8, scale: 0.8 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 18 }}
          className="absolute -bottom-4 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-[#FFB700]/60 bg-[#FFB700] px-2 py-[1px] text-[9px] font-black text-black shadow-lg"
        >
          +{formatChips(seat.won)} EA
        </motion.div>
      )}
    </div>
  );
}
