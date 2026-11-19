/**
 * Recortes de canto usados pela feature de mira — o mesmo desenho do resto do
 * site (moldura de 1 px + fill opaco, ambos clipados).
 */

export const AIM_CUT_CARD = 'polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px)';
export const AIM_CUT_CARD_IN = 'polygon(13.8px 0, 100% 0, 100% calc(100% - 13.8px), calc(100% - 13.8px) 100%, 0 100%, 0 13.8px)';

export const AIM_CUT_ARENA = AIM_CUT_CARD;
export const AIM_CUT_ARENA_IN = AIM_CUT_CARD_IN;

export const AIM_CUT_TAG = 'polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px)';
export const AIM_CUT_TAG_IN = 'polygon(5.8px 0, 100% 0, 100% calc(100% - 5.8px), calc(100% - 5.8px) 100%, 0 100%, 0 5.8px)';

/** Botão principal: canto inferior direito cortado, como a CTA do hero. */
export const AIM_CUT_BUTTON = 'polygon(9px 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%, 0 9px)';
export const AIM_CUT_BUTTON_IN = 'polygon(8.8px 0, 100% 0, 100% calc(100% - 8.8px), calc(100% - 8.8px) 100%, 0 100%, 0 8.8px)';

export const AIM_LEVEL_COLORS = ['#ff66aa', '#66ccff', '#39ff14', '#a25fff', '#ff9f43'];
/** 1–19 rosa; 20–39 azul; ...; 100 reinicia em rosa. */
export function aimLevelColor(level: number): string {
  return AIM_LEVEL_COLORS[Math.floor(Math.max(0, level) / 20) % AIM_LEVEL_COLORS.length];
}

/** Transição de 300ms no canvas; HUD usa transition-colors na mesma duração. */
export function mixAimColors(from: string, to: string, progress: number): string {
  const t = Math.min(1, Math.max(0, progress));
  return `#${[1, 3, 5].map((offset) => {
    const a = Number.parseInt(from.slice(offset, offset + 2), 16);
    const b = Number.parseInt(to.slice(offset, offset + 2), 16);
    return Math.round(a + (b - a) * t).toString(16).padStart(2, '0');
  }).join('')}`;
}
export const AIM_GRADE_COLORS: Record<string, string> = {
  SS: '#38e8ff', S: '#b14dff', A: '#39ff14', B: '#66ccff', C: '#ff9f43', D: '#c14b4b',
};
