import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Plus, RefreshCw, X } from 'lucide-react';
import { api } from '../../../../lib/api';
import { useAuth } from '../../../../contexts/AuthContext';
import { SHOP_ITEMS } from '../domain/lobby-data';
import { formatChips } from '../domain/engine';
import { RoomCard, toOnlineLobbyRoom, type LobbyRoom } from '../components/RoomCard';
import { EssenceShop } from '../components/EssenceShop';
import { EssenceIcon } from '../components/EssenceIcon';

const CUT_BUTTON = 'polygon(9px 0,100% 0,100% calc(100% - 9px),calc(100% - 9px) 100%,0 100%,0 9px)';
const CUT_FRAME = 'polygon(14px 0,100% 0,100% calc(100% - 14px),calc(100% - 14px) 100%,0 100%,0 14px)';
const FIELD = 'w-full rounded-[4px] border border-white/10 bg-white/5 p-3 text-sm text-white outline-none focus:border-emerald-400/60';
const LABEL = 'mb-1.5 block text-[10px] font-black uppercase tracking-[0.2em] text-white/50';
const BLINDS = ['5/10', '10/20', '25/50', '50/100'];

/** Modal enxuto da mesa online: o servidor calcula entrada (100 BB) e nome. */
function CriarMesaModal({
  onClose,
  onCreated,
  onLoginRequired,
}: {
  onClose: () => void;
  onCreated: (tableId: string) => void;
  onLoginRequired: () => void;
}) {
  const [blind, setBlind] = useState('10/20');
  const [seats, setSeats] = useState(6);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDivElement>(null);
  const [sb, bb] = blind.split('/').map(Number);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.querySelector<HTMLElement>('select')?.focus();
    return () => { document.body.style.overflow = overflow; previous?.focus(); };
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const resposta = await api.poker.createTable({ sb, bb, seats });
      if (!resposta.ok || !resposta.tableId) throw new Error('indisponivel');
      onCreated(resposta.tableId);
    } catch (err) {
      // Sem sessão o servidor responde 401 `nao_autenticado`: manda ao login.
      if ((err as Error)?.message === 'nao_autenticado') { onLoginRequired(); return; }
      setError('Não foi possível criar a mesa agora. Tente novamente.');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/85 p-4 text-white backdrop-blur-sm"
      onClick={() => { if (!busy) onClose(); }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="poker-online-create-title"
        className="relative max-h-[90dvh] w-full max-w-sm overflow-y-auto border border-emerald-400/50 bg-[#09090c] p-5 shadow-2xl sm:p-6"
        style={{ clipPath: CUT_FRAME }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onClose(); }}
      >
        <button
          type="button"
          disabled={busy}
          aria-label="Fechar"
          onClick={onClose}
          className="absolute right-4 top-4 grid h-8 w-8 place-items-center border border-white/10 bg-white/5 text-white/60 hover:text-white disabled:opacity-40"
          style={{ clipPath: CUT_BUTTON }}
        >
          <X className="h-4 w-4" />
        </button>
        <div className="mb-6 flex items-center gap-3">
          <Plus className="h-6 w-6 text-emerald-400" />
          <div>
            <p className="text-[9px] font-black uppercase tracking-[0.2em] text-emerald-400">Poker Texas Hold'em</p>
            <h2 id="poker-online-create-title" className="mt-1 font-anton text-2xl uppercase tracking-tight">Criar mesa</h2>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label>
              <span className={LABEL}>Blinds SB / BB</span>
              <select value={blind} onChange={(e) => setBlind(e.target.value)} className={FIELD}>
                {BLINDS.map((v) => <option className="bg-[#111116]" key={v}>{v}</option>)}
              </select>
            </label>
            <label>
              <span className={LABEL}>Lugares</span>
              <select value={seats} onChange={(e) => setSeats(Number(e.target.value))} className={FIELD}>
                {[2, 3, 4, 5, 6].map((v) => <option className="bg-[#111116]" key={v}>{v}</option>)}
              </select>
            </label>
          </div>
          <p className="text-[11px] leading-relaxed text-white/45">
            Entrada de {formatChips(100 * bb)} EA (100 BB), debitada pelo servidor ao sentar. A mesa nasce pública.
          </p>
          {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full bg-emerald-400 px-4 py-3 text-xs font-black uppercase tracking-[0.2em] text-black transition hover:brightness-110 disabled:opacity-50"
            style={{ clipPath: CUT_BUTTON }}
          >
            {busy ? 'Criando…' : 'Criar mesa'}
          </button>
        </form>
      </div>
    </div>,
    document.body,
  );
}

export default function PokerLobby() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [ea, setEa] = useState<number | null>(null);
  const [mesas, setMesas] = useState<LobbyRoom[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let alive = true;
    setEa(null);
    if (user) api.wallet.balance().then((wallet) => { if (alive) setEa(typeof wallet.ea === 'number' ? wallet.ea : null); }).catch(() => {});
    return () => { alive = false; };
  }, [user]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.poker.tables().then(({ tables }) => {
      if (!alive) return;
      setMesas(tables.map((table) => toOnlineLobbyRoom(table)));
      setError('');
    }).catch(() => {
      if (!alive) return;
      setMesas([]);
      setError('Não foi possível carregar as mesas agora. Tente atualizar.');
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [reload]);

  return (
    <main className="relative min-h-screen bg-[#050506] px-4 py-6 text-white sm:p-6 md:p-10">
      <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at 95% 10%,rgba(63,191,154,.08),transparent 50%),radial-gradient(ellipse at 5% 65%,rgba(56,232,255,.06),transparent 50%),radial-gradient(ellipse at 50% 0%,rgba(255,183,0,.06),transparent 45%)', boxShadow: 'inset 0 0 140px #000' }} />
      <div className="relative mx-auto max-w-[1240px] space-y-8">
        <Link to="/jogar" className="inline-flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-white/50 hover:text-white"><ArrowLeft className="h-4 w-4" />Voltar para as salas</Link>
        <header className="flex flex-wrap items-end justify-between gap-5 border-b border-white/10 pb-6">
          <div><p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-400">Poker · Texas Hold'em</p><h1 className="mt-2 font-anton text-5xl uppercase italic leading-none tracking-tight sm:text-6xl">Sala M7</h1><p className="mt-3 max-w-lg text-sm leading-relaxed text-white/50">Mesas online abertas pela casa e pelos jogadores.<br className="hidden sm:block" /> O pote e as apostas se decidem a cada rodada.</p></div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 rounded-full border border-cyan-400/25 bg-cyan-400/5 px-4 py-2"><EssenceIcon size={18} /><div><p className="text-[8px] font-black uppercase tracking-[0.2em] text-white/40">Seu saldo</p><p className="text-sm font-black tabular-nums text-cyan-200">{ea === null ? '—' : formatChips(ea)} EA</p></div></div>
            {(user?.roles?.includes('admin') || user?.roles?.includes('proprietario')) && (
              <button type="button" onClick={() => setCreating(true)} className="flex items-center gap-2 bg-emerald-400 px-4 py-3 text-[11px] font-black uppercase tracking-wider text-black transition hover:brightness-110" style={{ clipPath: CUT_BUTTON }}><Plus className="h-4 w-4" />Criar mesa</button>
            )}          </div>
        </header>
        <section aria-labelledby="poker-rooms-title">
          <div className="mb-4 flex items-center justify-between gap-3"><h2 id="poker-rooms-title" className="font-anton text-2xl uppercase tracking-tight">Mesas disponíveis</h2><button type="button" onClick={() => setReload((v) => v + 1)} disabled={loading} className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-white/50 hover:text-white disabled:opacity-40"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />Atualizar</button></div>
          {error && <p role="status" className="mb-4 border-l-2 border-cyan-400/40 bg-white/[.02] px-3 py-2 text-xs text-white/50">{error}</p>}
          {loading && <p role="status" className="mb-3 text-xs text-white/40">Buscando mesas…</p>}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{mesas.map((mesa, i) => <RoomCard key={mesa.id} room={mesa} indice={i} onEnter={() => navigate(`/sala-m7/${mesa.id}`)} />)}</div>
          {!loading && !mesas.length && <p className="border border-dashed border-white/10 p-6 text-center text-sm text-white/50">Nenhuma mesa aberta — crie a primeira</p>}
          <p className="mt-4 text-[11px] text-white/35">Mesas públicas criadas pelos jogadores. A entrada em essência e a ocupação são conferidas pelo servidor.</p>
        </section>
        <details className="rounded-[8px] border border-white/10 bg-[rgba(13,13,13,0.8)] p-4 backdrop-blur">
          <summary className="cursor-pointer text-xs font-black uppercase tracking-[0.2em] text-white/50">Loja de essência · em breve</summary>
          <div className="mt-5"><EssenceShop items={SHOP_ITEMS} ea={ea} /></div>
        </details>
        <footer className="border-t border-white/10 pt-4 text-[11px] leading-relaxed text-white/35">Mesas online com jogadores reais, no navegador. Essência Azul (EA) é fictícia, não é sacável e não se converte em dinheiro. O servidor controla a entrada e o resgate do caixa.</footer>
      </div>
      {creating && (
        <CriarMesaModal
          onClose={() => setCreating(false)}
          onCreated={(tableId) => { setCreating(false); navigate(`/sala-m7/${tableId}`); }}
          onLoginRequired={() => { setCreating(false); navigate('/login'); }}
        />
      )}
    </main>
  );
}
