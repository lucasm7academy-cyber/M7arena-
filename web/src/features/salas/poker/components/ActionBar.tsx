import { useEffect, useMemo, useState } from 'react';
import { formatChips, type Action, type LegalActions } from '../domain/engine';
import { EssenceIcon } from './EssenceIcon';

export interface ActionBarProps {
  legal: LegalActions | null;
  pot: number;
  bb: number;
  heroBet: number;
  onAction: (action: Action) => void;
  disabled?: boolean;
  waitingFor?: string;
  /** Segundos restantes do turno (relógio do servidor). */
  restanteS?: number | null;
}
const CUT = 'polygon(9px 0,100% 0,100% calc(100% - 9px),calc(100% - 9px) 100%,0 100%,0 9px)';
function roundToStep(value: number, step: number) {
  const s = Math.max(1, Math.round(step));
  return Math.max(s, Math.round(value / s) * s);
}
export function ActionBar({ legal, pot, bb, heroBet, onAction, disabled = false, waitingFor, restanteS }: ActionBarProps) {
  const min = legal?.minRaiseTo ?? 0;
  const max = legal?.maxRaiseTo ?? 0;
  const step = Math.max(1, Math.round(bb));
  const [raiseTo, setRaiseTo] = useState(min);
  useEffect(() => { setRaiseTo(value => Math.min(max, Math.max(min, value))); }, [min, max]);
  const safe = Math.min(max, Math.max(min, raiseTo));
  const canRaise = !!legal?.canRaise;
  const locked = disabled || !legal;
  const call = legal?.callAmount ?? 0;
  const presets = useMemo(() => [
    { label: 'Mín', value: min },
    { label: '½ pote', value: Math.min(max, Math.max(min, roundToStep(heroBet + call + pot / 2, step))) },
    { label: 'Pote', value: Math.min(max, Math.max(min, roundToStep(heroBet + call + pot, step))) },
  ], [min, max, heroBet, call, pot, step]);
  const button = 'flex min-h-11 min-w-0 flex-wrap items-center justify-center gap-1 px-1 py-2 text-[10px] font-black uppercase tracking-wide transition-colors hover:brightness-125 active:brightness-90 disabled:cursor-not-allowed disabled:opacity-35 focus-visible:brightness-150 sm:text-xs';
  return (
    <section aria-label="Console de ações" className="border border-white/12 bg-[rgba(13,13,13,.96)] p-2.5 shadow-[0_10px_40px_#0009] sm:p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
        <span role="status" className={locked ? 'text-white/55' : 'font-bold text-[#FFB700]'}>
          {locked ? `Aguardando ${waitingFor ?? 'a mesa'}` : 'Sua vez'}
          {typeof restanteS === 'number' && <span aria-hidden> · {restanteS}s</span>}
        </span>
        <span className="flex items-center gap-1.5 text-white/60">Pote <EssenceIcon size={11} />{formatChips(pot)}<span className="mx-1 text-white/20">/</span>A pagar <EssenceIcon size={11} />{locked ? '—' : formatChips(call)}</span>
      </div>
      <div className="mb-2 flex items-center gap-2 border-t border-white/8 pt-2">
        <div className="flex shrink-0 gap-1">
          {presets.map(preset => <button key={preset.label} type="button" disabled={locked || !canRaise} onClick={() => setRaiseTo(preset.value)} aria-label={`Selecionar ${preset.label}: ${formatChips(preset.value)} EA`} className="rounded-sm border border-white/15 px-2 py-1 text-[9px] font-bold text-white/65 hover:border-[#FFB700] disabled:opacity-35">{preset.label}</button>)}
        </div>
        <input type="range" min={min} max={max} step={step} value={safe} disabled={locked || !canRaise} onChange={e => setRaiseTo(Number(e.target.value))} aria-label={`Aumentar para: ${formatChips(safe)} EA`} className="h-5 min-w-0 flex-1 cursor-pointer accent-[#FFB700] disabled:opacity-30" />
        <span className="flex shrink-0 items-center gap-1 text-[11px] font-black tabular-nums text-[#FFB700]"><EssenceIcon size={11} />{formatChips(safe)}</span>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        <button type="button" disabled={locked} onClick={() => onAction({ type: 'fold' })} aria-label="Fold — desistir da mão" style={{ clipPath: CUT }} className={`${button} bg-[#8c2323] text-[#ffe4e4] hover:bg-[#a32a2a]`}>Fold</button>
        <button type="button" disabled={locked} onClick={() => onAction({ type: legal?.canCheck ? 'check' : 'call' })} aria-label={legal?.canCheck ? 'Check — passar sem apostar' : `Call — pagar ${formatChips(call)} EA`} style={{ clipPath: CUT }} className={`${button} bg-[#2d822d] text-white hover:bg-[#339433]`}>
          {legal?.canCheck ? 'Check' : 'Call'}{!legal?.canCheck && <span className="flex items-center gap-1"><EssenceIcon size={11} />{formatChips(call)}</span>}
        </button>
        <button type="button" disabled={locked || !canRaise} onClick={() => onAction({ type: call === 0 ? 'bet' : 'raise', amount: safe })} aria-label={`${call === 0 ? 'Bet — apostar' : 'Raise — aumentar para'} ${formatChips(safe)} EA`} style={{ clipPath: CUT }} className={`${button} bg-[#f0a63a] text-[#231200] hover:bg-[#ffbb55]`}>
          Raise<span className="flex items-center gap-1"><EssenceIcon size={11} />{formatChips(safe)}</span>
        </button>
        <button type="button" disabled={locked || !legal?.allIn} onClick={() => onAction({ type: 'allin' })} aria-label={`All-in — apostar todas as fichas, total ${formatChips(max)} EA`} style={{ clipPath: CUT }} className={`${button} bg-[#8c37a0] text-white hover:bg-[#a243b8]`}>All-in</button>
      </div>
    </section>
  );
}
