import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { Crosshair } from 'lucide-react';
import { AIM_CUT_BUTTON, AIM_CUT_BUTTON_IN } from './frames';

type AimStartProps = { compact?: boolean; showTitle?: boolean } & (
  { onStart: () => void; href?: never } | { href: string; onStart?: never }
);

/** Hero de Jogar e variante compacta da Home; arte sempre solta e em fluxo medido. */
export function AimStart({ compact = false, showTitle = true, onStart, href }: AimStartProps) {
  const reduced = useReducedMotion();
  const cta = (
    <span className={`relative flex items-center justify-center overflow-hidden bg-gradient-to-r from-[#FFB700] to-[#f39832] ${compact ? 'min-h-11 gap-2.5 px-4 py-2.5' : 'min-h-14 gap-3 px-6 py-4'}`} style={{ clipPath: AIM_CUT_BUTTON_IN }}>
      {!reduced && <motion.span aria-hidden className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/30 to-transparent"
        animate={{ x: ['0%', '550%'] }} transition={{ duration: 1.1, repeat: Infinity, repeatDelay: 3.5, ease: 'easeInOut' }} />}
      <Crosshair className={`relative shrink-0 ${compact ? 'h-4 w-4' : 'h-5 w-5'}`} /><span className={`relative font-black uppercase tracking-[0.2em] ${compact ? 'text-[10px]' : 'text-sm'}`}>Começar</span>
    </span>
  );
  const control = 'group relative block w-full overflow-hidden bg-gradient-to-br from-[#ffe7a6] to-[#c88700] p-[1px] text-black focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#FFB700]';
  return (
    <motion.div initial={{ opacity: 0, y: reduced ? 0 : 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2 }}
      className={compact ? 'relative isolate mx-auto w-full max-w-[1100px] py-4 sm:min-h-[320px] sm:py-0' : 'relative isolate mx-auto w-full max-w-[1100px] py-6 lg:min-h-[min(78vh,760px)] lg:py-0'}>
      <div className={compact
        ? 'relative z-10 flex flex-col items-center justify-center text-center sm:min-h-[320px] sm:w-[50%] sm:py-6'
        : 'relative z-10 flex flex-col items-center justify-center text-center pt-5 lg:ml-[8%] lg:min-h-[min(78vh,760px)] lg:w-[42%] lg:max-w-[520px] lg:py-16 xl:ml-[10%]'}>
        {showTitle && <h2 aria-label="Treino de Mira" className="max-w-full not-italic">
          {/* Logo metálica fornecida pelo proprietário: substitui o título em texto.
              Nome versionado (-v2) para furar o cache de 7 dias de /images/. */}
          <img
            src="/images/treino-mira/titulo-v2.webp"
            alt="Treino de Mira"
            width={1100}
            height={825}
            loading="eager"
            draggable={false}
            className={compact
              ? 'mx-auto block h-auto w-[clamp(200px,62vw,320px)] object-contain'
              : 'mx-auto block h-auto w-[clamp(220px,34vw,420px)] object-contain'}
          />
        </h2>}
        <p className={`${showTitle ? 'mt-1' : ''} mx-auto max-w-md text-center text-xs leading-relaxed text-white/45 sm:text-sm`}>
          Acerte os alvos no tempo certo. 5 vidas, dificuldade crescente.
        </p>
        <motion.div className={compact ? 'mx-auto mt-5 w-full max-w-[220px]' : 'mx-auto mt-6 w-full max-w-[250px]'} whileHover={reduced ? undefined : { y: -2 }}
          whileTap={reduced ? undefined : { scale: .99 }} transition={{ duration: .18 }}>
          {href
            ? <Link to={href} className={control} style={{ clipPath: AIM_CUT_BUTTON }}>{cta}</Link>
            : <button type="button" onClick={onStart} className={control} style={{ clipPath: AIM_CUT_BUTTON }}>{cta}</button>}
        </motion.div>
      </div>
      <img src="/images/treino-mira/caitlyn.webp" alt="Caitlyn, a Xerife de Piltover, com sua arma de precisão"
        loading="lazy" draggable={false} width={900} height={956}
        className={compact
          ? 'mx-auto mt-4 block h-[200px] w-[78%] object-contain object-bottom sm:absolute sm:bottom-0 sm:right-0 sm:mt-0 sm:h-[300px] sm:w-auto sm:max-w-[48%]'
          : 'mx-auto mt-8 block h-auto w-[78%] max-w-[560px] object-contain lg:absolute lg:bottom-0 lg:right-0 lg:mt-0 lg:h-[min(78vh,760px)] lg:w-auto lg:max-w-[57%] lg:object-bottom'} />
    </motion.div>
  );
}
