import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useReducedMotion } from 'motion/react';
import { useAuth } from '../../../contexts/AuthContext';
import { AimStart } from '../../aim/components/AimStart';
import { AimLeaderboard } from '../../aim/components/AimLeaderboard';
import { useAimPersonalScore } from '../../aim/hooks/useAimPersonalScore';

/**
 * Apresentação permanente abaixo das finalizadas; não participa do polling.
 * O card da Sala M7 (poker) fica fora até a mesa liberar para a VPS.
 */
export function ExtraGamesSection() {
  const location = useLocation();
  const { user } = useAuth();
  const personal = useAimPersonalScore(user?.id);
  const rankingRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (location.hash !== '#aim-ranking' && new URLSearchParams(location.search).get('treino') !== '1') return;
    const frame = requestAnimationFrame(() => {
      rankingRef.current?.focus({ preventScroll: true });
      rankingRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [location.key, location.search, location.hash, reduced]);

  return (
    <section aria-label="Mais formas de jogar" className="space-y-8 sm:space-y-12">
      <section aria-label="Treino de Mira" className="text-white">
        <AimStart href="/treino-mira?iniciar=1" />
        <div id="aim-ranking" ref={rankingRef} tabIndex={-1} className="scroll-mt-20 border-t border-white/5 pt-8 focus:outline-none">
          <AimLeaderboard key={user?.id ?? 'guest'} signedIn={Boolean(user)} personal={personal} />
        </div>
      </section>
    </section>
  );
}
