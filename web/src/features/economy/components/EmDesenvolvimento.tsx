// Aviso de funcionalidade desativada. O depósito e o saque por PIX existem no
// código, mas estão cortados enquanto o projeto está em desenvolvimento: as
// abas do checkout mostram este aviso e as rotas do servidor recusam o pedido
// (`funcionalidade_em_desenvolvimento`). Reativar = remover o early return nas
// duas abas e o bloqueio nas rotas.
import { Zap } from 'lucide-react';
import { CUT_BADGE, CUT_BADGE_INNER } from '../../../components/partidas/ModaisElegibilidade';

export default function EmDesenvolvimento({ titulo }: { titulo: string }) {
  return (
    <div className="mx-auto max-w-md py-10 text-center">
      <div
        className="mb-5 inline-flex p-[1px]"
        style={{ clipPath: CUT_BADGE, background: 'rgba(255,183,0,0.45)' }}
      >
        <span
          className="inline-flex items-center gap-2 bg-[#141208] px-4 py-2"
          style={{ clipPath: CUT_BADGE_INNER }}
        >
          <Zap size={13} className="text-[#FFB700]" fill="currentColor" />
          <span className="text-[10px] font-black uppercase tracking-[0.2em] text-[#FFB700]">
            Projeto em desenvolvimento
          </span>
        </span>
      </div>
      <h3
        className="text-xl uppercase text-[#EDEDEE]"
        style={{ fontFamily: '"Anton", "Arial Narrow", Impact, sans-serif' }}
      >
        {titulo} indisponível por enquanto
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-zinc-400">
        Logo traremos essa funcionalidade. Sua Essência (E) continua valendo nas salas e na Sala M7.
      </p>
    </div>
  );
}
