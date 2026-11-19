import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import type { AimHud as AimHudData } from '../hooks/useAimGame';
import { AimHud } from './AimHud';

/** Chrome do conteúdo: mesma anatomia voltar/título/som das salas. */
export function AimRoomHeader({ hud, muted, onToggleMuted }: { hud: AimHudData; muted: boolean; onToggleMuted: () => void }) {
  const control = 'grid h-10 w-10 shrink-0 place-items-center rounded-[4px] border border-white/15 bg-[#0a0a0a] text-white/70 shadow-lg transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB700] motion-reduce:transition-none';
  return (
    <header className="flex w-full flex-col items-stretch gap-3 bg-black/60 p-2.5 backdrop-blur-sm sm:p-3 md:flex-row md:items-center md:justify-between md:gap-4">
      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
        <Link to="/jogar" title="Voltar" aria-label="Voltar" className={`${control} group hover:border-red-400/50 hover:bg-red-950/30 hover:text-red-400`}>
          <ArrowLeft className="h-4 w-4 transition-transform duration-200 group-hover:-translate-x-0.5 motion-reduce:transform-none" />
        </Link>
        {/* Título em texto, no padrão das páginas internas. */}
        <p className="min-w-0 text-xs font-black uppercase leading-tight tracking-[0.14em] text-white sm:text-base">
          Treino de Mira
        </p>
      </div>
      <AimHud hud={hud} muted={muted} onToggleMuted={onToggleMuted} />
    </header>
  );
}
