// Mesa da Sala M7 (/sala-m7/:roomId): feltro, assentos, board, HUD de ação,
// histórico e o caixa da essência. O servidor só decide buy-in e cashout; as
// mãos rodam no motor local contra os bots da casa.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, DoorOpen, History, Play, RefreshCw, ShieldAlert, Volume2, VolumeX, WifiOff } from 'lucide-react';
import toast from 'react-hot-toast';
import { formatChips } from '../domain/engine';
import { POKER_ROOMS, type PokerRoom } from '../domain/lobby-data';
import { usePokerRoom } from '../hooks/usePokerRoom';
import { usePokerSound } from '../hooks/usePokerSound';
import { ActionBar } from '../components/ActionBar';
import { HandLog } from '../components/HandLog';
import { EssenceIcon } from '../components/EssenceIcon';
import { PokerSurface } from '../components/PokerSurface';
import '../components/poker-table.css';
import { usePerfil } from '../../../../contexts/PerfilContext';
import { api } from '../../../../lib/api';
import { ModalSenhaSala } from '../../../../components/partidas/ModaisElegibilidade';
import { toLobbyRoom, type LobbyRoom } from '../components/RoomCard';

const CUT_BUTTON = 'polygon(9px 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%, 0 9px)';

/* ---------------------------------------------------------------- */
/* Estados de entrada (login, carregando, sem saldo, erro)           */
/* ---------------------------------------------------------------- */

function Casca({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-transparent p-4 text-white sm:p-6">
      <div className="mx-auto flex max-w-[560px] flex-col items-center gap-4 pt-10">
        <Link
          to="/sala-m7"
          className="inline-flex items-center gap-1.5 self-start text-[10px] font-black uppercase tracking-[0.16em] text-white/40 transition-colors hover:text-white"
        >
          <ArrowLeft className="h-3 w-3" />
          Voltar para as mesas
        </Link>
        {children}
      </div>
    </div>
  );
}

function Aviso({
  icone,
  titulo,
  texto,
  acoes,
}: {
  icone: React.ReactNode;
  titulo: string;
  texto: string;
  acoes: React.ReactNode;
}) {
  return (
    <div className="w-full rounded-[10px] border border-white/12 bg-[rgba(13,13,13,0.8)] p-6">
      <div className="mb-3 grid h-10 w-10 place-items-center rounded-[4px] border border-[#FFB700]/35 bg-[#FFB700]/10">
        {icone}
      </div>
      <h1 className="text-lg font-black uppercase tracking-[0.12em] text-white">{titulo}</h1>
      <p className="mt-1.5 text-[13px] leading-relaxed text-white/55">{texto}</p>
      <div className="mt-4 flex flex-wrap gap-2">{acoes}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Mesa                                                              */
/* ---------------------------------------------------------------- */

function Mesa({ room, password, assentoInicial = 0 }: { room: PokerRoom; password?: string; assentoInicial?: number }) {
  const navigate = useNavigate();
  const { perfil } = usePerfil();
  const {
    fase,
    mensagem,
    falta,
    ea,
    estado,
    heroi,
    versao,
    pote,
    legal,
    ehVezDoHeroi,
    maoEncerrada,
    emJogo,
    turnoRestanteMs,
    turnoTotalMs,
    sacando,
    erroSaque,
    sessaoId,
    novaMao,
    agir,
    sacar,
    tentarDeNovo,
  } = usePokerRoom(room, password, assentoInicial);

  const som = usePokerSound();

  // Efeito sonoro por ação: ficha ao apostar, vitória ao fechar a mão.
  const agirComSom = useCallback((acao: Parameters<typeof agir>[0]) => {
    som.tocar(acao.type === 'fold' ? 'erro' : 'ficha');
    return agir(acao);
  }, [agir, som]);

  const [saidaAberta, setSaidaAberta] = useState(false);
  const [ausenteDaVaga, setAusenteDaVaga] = useState(false);

  // Aviso da mão vencida: "Fulano levou 120 EA · Full house". O texto é
  // derivado do resultado do motor (`awards` + `seat.shown`) e some sozinho.
  const textoVencedor = useMemo(() => {
    if (!estado || estado.street !== 'complete' || estado.awards.length === 0) return null;
    const ganhadores = estado.awards.map((premio) => {
      const assento = estado.seats.find((s) => s.id === premio.seatId);
      return {
        nome: assento?.name ?? 'Jogador',
        valor: premio.amount,
        mao: assento?.shown ?? null,
      };
    });
    const nomes = Array.from(new Set(ganhadores.map((g) => g.nome)));
    const total = ganhadores.reduce((soma, g) => soma + g.valor, 0);
    const tipos = Array.from(
      new Set(ganhadores.map((g) => g.mao).filter((mao): mao is string => !!mao)),
    );
    const detalhe = tipos.length ? tipos.join(' / ') : 'todos foldaram';
    return `${nomes.join(' e ')} ${nomes.length > 1 ? 'levaram' : 'levou'} ${formatChips(total)} EA · ${detalhe}`;
  }, [estado, versao]);

  const [avisoVencedor, setAvisoVencedor] = useState(false);

  useEffect(() => {
    if (!textoVencedor) {
      setAvisoVencedor(false);
      return;
    }
    setAvisoVencedor(true);
    const timer = window.setTimeout(() => setAvisoVencedor(false), 4000);
    return () => window.clearTimeout(timer);
  }, [textoVencedor]);

  // Sair pelo navegador/fechar a aba não pode passar silencioso: a sessão da
  // mesa fica aberta no servidor até o cashout.
  useEffect(() => {
    if (!sessaoId) return;
    const avisar = (evento: BeforeUnloadEvent) => {
      evento.preventDefault();
      evento.returnValue = '';
    };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [sessaoId]);

  useEffect(() => {
    if (!saidaAberta) return;
    const fecharComEsc = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') setSaidaAberta(false);
    };
    window.addEventListener('keydown', fecharComEsc);
    return () => window.removeEventListener('keydown', fecharComEsc);
  }, [saidaAberta]);

  const confirmarSaque = useCallback(async () => {
    const resultado = await sacar();
    if (!resultado.ok) return;
    if (resultado.jaEncerrada) {
      toast('Sua sessão de mesa já estava encerrada. Confira o saldo de essência.', {
        icon: 'ℹ️',
      });
    } else {
      toast.success(`Você saiu com ${formatChips(resultado.payout)} EA`);
    }
    navigate('/sala-m7');
  }, [sacar, navigate]);

  const abrirSaida = () => {
    if (!sessaoId) {
      navigate('/sala-m7');
      return;
    }
    setSaidaAberta(true);
  };

  if (fase === 'login') {
    return (
      <Casca>
        <Aviso
          icone={<DoorOpen className="h-5 w-5 text-[#FFB700]" />}
          titulo="Entre para sentar"
          texto="A vitrine é pública, mas o buy-in da mesa usa a essência da sua conta."
          acoes={
            <Link
              to="/login"
              className="rounded-[4px] bg-[#FFB700] px-4 py-2 text-[11px] font-black uppercase tracking-wider text-black"
            >
              Entrar na conta
            </Link>
          }
        />
      </Casca>
    );
  }

  if (fase === 'carregando') {
    return (
      <Casca>
        <div className="w-full rounded-[10px] border border-white/12 bg-[rgba(13,13,13,0.8)] p-10 text-center">
          <div className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-2 border-[#FFB700] border-t-transparent" />
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-white/45">
            Preparando sua mesa…
          </p>
        </div>
      </Casca>
    );
  }

  if (fase === 'sem-saldo') {
    return (
      <Casca>
        <Aviso
          icone={<ShieldAlert className="h-5 w-5 text-[#FFB700]" />}
          titulo="Falta essência para sentar"
          texto={
            falta > 0
              ? `Esta mesa pede ${formatChips(room.buyIn)} EA de buy-in. Faltam ${formatChips(falta)} EA no seu saldo${ea !== null ? ` de ${formatChips(ea)} EA` : ''}.`
              : mensagem ?? 'Saldo de essência insuficiente para este buy-in.'
          }
          acoes={
            <>
              <button
                type="button"
                onClick={tentarDeNovo}
                className="rounded-[4px] border border-white/15 px-4 py-2 text-[11px] font-black uppercase tracking-wider text-white/70 transition-colors hover:border-white/35 hover:text-white"
              >
                Conferir saldo
              </button>
              <Link
                to="/sala-m7"
                className="rounded-[4px] bg-[#FFB700] px-4 py-2 text-[11px] font-black uppercase tracking-wider text-black"
              >
                Ver outra mesa
              </Link>
            </>
          }
        />
      </Casca>
    );
  }

  if (fase === 'erro' || !estado || !heroi) {
    return (
      <Casca>
        <Aviso
          icone={<WifiOff className="h-5 w-5 text-[#FFB700]" />}
          titulo="Não foi possível abrir a mesa"
          texto={mensagem ?? 'A mesa não respondeu. Tente de novo em instantes.'}
          acoes={
            <>
              <button
                type="button"
                onClick={() => password ? navigate(`/sala-m7/${room.id}`, { replace: true, state: null }) : tentarDeNovo()}
                className="flex items-center gap-1.5 rounded-[4px] bg-[#FFB700] px-4 py-2 text-[11px] font-black uppercase tracking-wider text-black"
              >
                <RefreshCw className="h-3 w-3" />
                {password ? 'Informar senha novamente' : 'Tentar de novo'}
              </button>
              <Link
                to="/sala-m7"
                className="rounded-[4px] border border-white/15 px-4 py-2 text-[11px] font-black uppercase tracking-wider text-white/70 transition-colors hover:border-white/35 hover:text-white"
              >
                Voltar para as mesas
              </Link>
            </>
          }
        />
      </Casca>
    );
  }

  const assentoDaVez = estado.actor >= 0 ? estado.seats[estado.actor] : null;
  const segundosTurno = estado.actor >= 0 ? Math.ceil(turnoRestanteMs / 1000) : null;
  const lucroDaMao = (heroi.won ?? 0) - heroi.total;
  const semFichas = heroi.stack <= 0;


  return (
    <div className="poker-room text-white">
      <header className="relative z-40 flex h-[68px] shrink-0 items-center justify-between gap-3 px-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={abrirSaida} aria-label="Voltar e sair da mesa" className="grid h-10 w-10 shrink-0 place-items-center rounded-[4px] border border-white/15 bg-[#0a0a0a]/70 text-white/70 hover:border-red-400/50 hover:text-red-400"><ArrowLeft className="h-4 w-4" /></button>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-black uppercase tracking-[.14em]">
              Sala PokerMaster <span className="text-[#FFB700]">#{room.id === 'm7' ? '0001' : room.id.slice(-4).toUpperCase()}</span>
            </h1>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden items-center gap-1.5 text-xs font-bold text-white/70 sm:flex"><EssenceIcon size={14} />{ea === null ? '—' : formatChips(ea)} EA</span>
          <details className="relative">
            <summary
              aria-label="Histórico de mãos"
              title="Histórico"
              className="grid h-9 w-9 cursor-pointer list-none place-items-center rounded-[4px] border border-white/12 bg-white/[0.04] text-white/65 transition-colors hover:border-[#FFB700]/50 hover:text-[#FFB700] [&::-webkit-details-marker]:hidden"
            >
              <History className="h-4 w-4" />
            </summary>
            <div className="absolute right-0 top-11 z-50 w-[280px] shadow-2xl"><HandLog log={estado.log} handNo={estado.handNo} /></div>
          </details>
          <button
            type="button"
            onClick={som.alternar}
            aria-pressed={som.mudo}
            aria-label={som.mudo ? 'Ativar som da mesa' : 'Silenciar som da mesa'}
            title={som.mudo ? 'Ativar som' : 'Silenciar som'}
            className="grid h-9 w-9 place-items-center rounded-[4px] border border-white/12 bg-white/[0.04] text-white/65 transition-colors hover:border-[#FFB700]/50 hover:text-[#FFB700]"
          >
            {som.mudo ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      </header>
      <AnimatePresence>
        {avisoVencedor && textoVencedor && (
          <motion.div
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22 }}
            className="pointer-events-none fixed left-1/2 top-[76px] z-50 -translate-x-1/2 rounded-[4px] border border-[#FFB700]/55 bg-[rgba(10,10,10,0.92)] px-4 py-2 text-center text-[12px] font-bold text-white shadow-[0_10px_30px_#0009] backdrop-blur-sm"
          >
            <span className="mr-1.5 text-[#FFB700]">♠</span>
            {textoVencedor}
          </motion.div>
        )}
      </AnimatePresence>
      <main className="poker-main">
        <PokerSurface
          state={estado}
          pot={pote}
          heroIconId={perfil?.iconId}
          onEmptySeat={(indice) => {
            if (sessaoId) {
              toast('Você já está sentado. Para trocar de vaga, saia da mesa e entre de novo escolhendo outra.');
              return;
            }
            navigate(`/sala-m7/${room.id}?assento=${indice}`, { replace: true });
          }}
          heroAusente={ausenteDaVaga}
          onHeroSit={() => setAusenteDaVaga(false)}
          turnoRestanteMs={estado.actor >= 0 ? turnoRestanteMs : undefined}
          turnoTotalMs={turnoTotalMs}
          onHeroLeaveSeat={() => {
            // Sair da vaga: desiste da mão em curso, mas segue na sala.
            if (emJogo && !maoEncerrada) agirComSom({ type: 'fold' });
            setAusenteDaVaga(true);
            toast('Você saiu da vaga e continua na sala.');
          }}
        />
            {/* HUD: ação ou espera */}
            <div className="poker-console">
              <AnimatePresence mode="wait" initial={false}>
                {maoEncerrada ? (
                  <motion.div
                    key="resultado"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ duration: 0.22 }}
                    role="status"
                    className="rounded-[10px] border border-[#FFB700]/35 bg-[rgba(13,13,13,0.92)] p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[9px] font-black uppercase tracking-[0.2em] text-[#FFB700]/80">
                          {lucroDaMao >= 0 ? 'Boa mão' : 'Mão encerrada'}
                        </p>
                        <p className="mt-1 text-[13px] font-bold leading-snug text-white/85">
                          {estado.message}
                        </p>
                        {heroi.shown && (
                          <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-white/35">
                            Sua mão: {heroi.shown}
                          </p>
                        )}
                      </div>
                      <span
                        className={`shrink-0 rounded-[3px] px-2 py-1 text-[12px] font-black tabular-nums ${
                          lucroDaMao > 0
                            ? 'bg-[#3FCBB8]/15 text-[#6fe3d0]'
                            : lucroDaMao === 0
                              ? 'bg-white/8 text-white/60'
                              : 'bg-[#e0679b]/15 text-[#f0a3c0]'
                        }`}
                      >
                        {lucroDaMao > 0 ? '+' : lucroDaMao === 0 ? '' : '-'}
                        {formatChips(Math.abs(lucroDaMao))} EA
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {semFichas ? (
                        <>
                          <p className="flex-1 text-[11px] leading-snug text-white/45">
                            Você ficou sem essência nesta mesa. Saia para devolver o caixa à
                            carteira.
                          </p>
                          <button
                            type="button"
                            onClick={abrirSaida}
                            className="flex items-center gap-1.5 rounded-[3px] bg-[#FFB700] px-3 py-2 text-[10px] font-black uppercase tracking-wider text-black"
                          >
                            <DoorOpen className="h-3 w-3" />
                            Sair da mesa
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={novaMao}
                            aria-label="Começar uma nova mão"
                            className="flex items-center gap-1.5 px-0.5 py-0.5"
                            style={{
                              clipPath: CUT_BUTTON,
                              background: 'linear-gradient(135deg, #FFB700, #FFE082)',
                            }}
                          >
                            <span
                              className="flex items-center gap-1.5 bg-[#FFB700] px-3 py-2 text-[10px] font-black uppercase tracking-wider text-black"
                              style={{ clipPath: CUT_BUTTON }}
                            >
                              <Play className="h-3 w-3" />
                              Nova mão
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={abrirSaida}
                            className="rounded-[3px] border border-white/15 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-white/60 transition-colors hover:border-white/35 hover:text-white"
                          >
                            Sair com {formatChips(heroi.stack)} EA
                          </button>
                        </>
                      )}
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="acao"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ duration: 0.18 }}
                  >
                    <ActionBar
                      legal={legal}
                      disabled={!ehVezDoHeroi}
                      waitingFor={assentoDaVez?.name}
                      restanteS={segundosTurno}
                      pot={pote}
                      bb={room.bb}
                      heroBet={heroi.bet}
                      onAction={agirComSom}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
      </main>

      {/* Caixa da mesa */}
      <AnimatePresence>
        {saidaAberta && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4 backdrop-blur-sm"
            onClick={() => setSaidaAberta(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="titulo-saida"
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.99 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-[10px] border border-[#c8aa6e]/30 bg-[#0A0B0C] p-5"
            >
              <h2
                id="titulo-saida"
                className="text-xl uppercase tracking-tight text-white"
                style={{ fontFamily: '"Anton", Impact, sans-serif' }}
              >
                Sair da mesa
              </h2>
              {room.buyIn === 0 ? <p className="mt-2 text-[12px] leading-relaxed text-white/55">Encerrar a mesa de treino? As fichas de treino não são devolvidas ao saldo de EA.</p> : <p className="mt-2 text-[12px] leading-relaxed text-white/55">
                Você devolve{' '}
                <strong className="font-black text-[#6fe3d0]">
                  {formatChips(heroi.stack)} EA
                </strong>{' '}
                do seu caixa para a essência da conta. Esta sessão de mesa é encerrada.
              </p>}
              {emJogo && !heroi.folded && (
                <p className="mt-2 rounded-[3px] border border-[#e0679b]/35 bg-[#e0679b]/10 px-2 py-1.5 text-[10px] font-bold text-[#f0a3c0]">
                  Você está no meio de uma mão — ela será abandonada.
                </p>
              )}
              {erroSaque && (
                <p role="alert" className="mt-2 text-[11px] font-bold text-[#f58b8b]">
                  {erroSaque}
                </p>
              )}

              <div className="mt-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSaidaAberta(false)}
                  className="rounded-[3px] border border-white/15 px-3 py-2.5 text-[10px] font-black uppercase tracking-wider text-white/60 transition-colors hover:border-white/35 hover:text-white"
                >
                  Continuar jogando
                </button>
                <button
                  type="button"
                  onClick={() => void confirmarSaque()}
                  disabled={sacando}
                  aria-label={room.buyIn === 0 ? 'Encerrar mesa de treino' : `Sacar ${formatChips(heroi.stack)} de essência e sair da mesa`}
                  className="rounded-[3px] bg-[#FFB700] px-3 py-2.5 text-[10px] font-black uppercase tracking-wider text-black transition-colors hover:bg-[#FFC533] disabled:opacity-60"
                >
                  {sacando ? 'Fechando…' : room.buyIn === 0 ? 'Encerrar treino' : 'Sacar e sair'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ---------------------------------------------------------------- */

export default function PokerTable() {
  const navigate = useNavigate();
  const { roomId } = useParams<{ roomId: string }>();
  const location = useLocation();
  // Vaga escolhida vem da URL (`?assento=N`); inválida volta para a 0.
  const assentoDaUrl = (() => {
    const bruto = Number(new URLSearchParams(location.search).get('assento') ?? '0');
    return Number.isFinite(bruto) ? Math.min(5, Math.max(0, Math.trunc(bruto))) : 0;
  })();
  const [rooms, setRooms] = useState<LobbyRoom[]>(POKER_ROOMS);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const mesa = rooms.find((sala) => sala.id === roomId);
  const password = typeof location.state?.pokerPassword === 'string' ? location.state.pokerPassword : undefined;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.poker.rooms().then(({ rooms: list }) => {
      if (alive) { setRooms(list.map(toLobbyRoom)); setUnavailable(false); }
    }).catch(() => { if (alive) setUnavailable(true); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [roomId]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  if (loading) {
    return (
      <main className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col items-center justify-center px-4 py-10 text-white">
        <Casca><p role="status" className="text-sm text-white/50">Buscando sua mesa…</p></Casca>
      </main>
    );
  }

  if (!mesa) {
    return (
      <main className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col items-center justify-center px-4 py-10 text-white">
        <Casca>
          <Aviso
            icone={<ShieldAlert className="h-5 w-5 text-[#FFB700]" />}
            titulo={unavailable ? 'Mesas indisponíveis' : 'Mesa não encontrada'}
            texto={unavailable ? 'O serviço de mesas ainda não está disponível. Volte à lista e tente novamente.' : 'Essa mesa não está disponível para sua conta ou o endereço está errado.'}
            acoes={
              <Link
                to="/sala-m7"
                className="rounded-[4px] bg-[#FFB700] px-4 py-2 text-[11px] font-black uppercase tracking-wider text-black"
              >
                Ver mesas
              </Link>
            }
          />
        </Casca>
      </main>
    );
  }

  if (mesa.isPrivate && !password) {
    return (
      <main className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col items-center justify-center px-4 py-10 text-white">
        <ModalSenhaSala nome={mesa.name} onClose={() => navigate('/sala-m7')} onConfirm={(senha) => navigate(`/sala-m7/${mesa.id}`, { replace: true, state: { pokerPassword: senha } })} />
      </main>
    );
  }
  return (
    <main
      className="fixed inset-x-0 bottom-0 top-[68px] z-30 flex flex-col bg-transparent text-white md:top-16"
      aria-label={`Mesa ${mesa.name}`}
    >
      <Mesa
        key={`${mesa.id}-${assentoDaUrl}`}
        room={mesa}
        password={password}
        assentoInicial={assentoDaUrl}
      />
    </main>
  );
}
