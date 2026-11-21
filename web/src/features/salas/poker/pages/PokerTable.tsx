// Mesa da Sala M7 (/sala-m7/:roomId): feltro, assentos, board, HUD de ação,
// histórico e o caixa em E. Em partida real a tela desenha o estado que
// o servidor publica em `/ws/poker` (`usePokerOnline`): buy-in REST, ações por
// socket e cashout no fechamento. O motor local só roda na demo de layout
// (`?demo=1`, DEV), que é um caminho separado do jogo valendo E.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, DoorOpen, History, Play, RefreshCw, ShieldAlert, UserPlus, Volume2, VolumeX, WifiOff } from 'lucide-react';
import toast from 'react-hot-toast';
import { formatChips, type Action, type LegalActions, type Seat } from '../domain/engine';
import { POKER_ROOMS, type PokerRoom } from '../domain/lobby-data';
import { usePokerRoom } from '../hooks/usePokerRoom';
import {
  usePokerOnline,
  type EstadoMesa,
  type PokerPhase,
  type ResultadoSaque,
} from '../hooks/usePokerOnline';
import { usePokerSound } from '../hooks/usePokerSound';
import { ActionBar } from '../components/ActionBar';
import { HandLog } from '../components/HandLog';
import { EssenceIcon } from '../components/EssenceIcon';
import { PokerSurface } from '../components/PokerSurface';
import '../components/poker-table.css';
import { usePerfil } from '../../../../contexts/PerfilContext';
import { api } from '../../../../lib/api';
import { ModalSenhaSala } from '../../../../components/partidas/ModaisElegibilidade';
import { toOnlineLobbyRoom, type LobbyRoom } from '../components/RoomCard';

const CUT_BUTTON = 'polygon(9px 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%, 0 9px)';

/* ---------------------------------------------------------------- */
/* Fonte de dados da tela                                            */
/* ---------------------------------------------------------------- */

/** O que a tela consome do servidor (`usePokerOnline`) ou da demo (`usePokerRoom`). */
interface FonteMesa {
  fase: PokerPhase;
  mensagem: string | null;
  falta: number;
  saldo: number | null;
  sessaoId: string | null;
  estado: EstadoMesa | null;
  heroi: Seat | null;
  versao: number;
  pote: number;
  legal: LegalActions | null;
  ehVezDoHeroi: boolean;
  maoEncerrada: boolean;
  emJogo: boolean;
  turnoRestanteMs: number;
  turnoTotalMs: number;
  sacando: boolean;
  erroSaque: string | null;
  /** Aviso passageiro do servidor (`poker_error`), só na mesa online. */
  aviso?: string | null;
  /** Socket da mesa aberto, só na mesa online. */
  conectado?: boolean;
  /** Sem sessão: a mesa é só leitura (assistir), sem buy-in nem assento. */
  expectador?: boolean;
  /** Logado sem saldo: mesa em modo leitura com aviso e atalho de depósito. */
  semSaldo?: boolean;
  /** Nova mão manual — só existe na demo (online o servidor distribui sozinho). */
  novaMao?: () => void;
  /** Pede a vaga escolhida (online); compra a entrada se não houver sessão. */
  sentar?: (seat?: number) => void;
  /** Sai da vaga devolvendo o caixa e permanece na mesa escolhendo outra. */
  sairDaVaga?: () => Promise<ResultadoSaque>;
  agir: (acao: Action) => void;
  sacar: () => Promise<ResultadoSaque>;
  tentarDeNovo: () => void;
}

const modoDemoAtivo = () =>
  (import.meta as any).env?.DEV === true &&
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('demo') === '1';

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

function Preparando() {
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

/* ---------------------------------------------------------------- */
/* Mesa (visual)                                                     */
/* ---------------------------------------------------------------- */

function MesaTela({ room, fonte, modo, password, assentoInicial }: { room: PokerRoom; fonte: FonteMesa; modo: 'demo' | 'online'; password?: string; assentoInicial?: number }) {
  const navigate = useNavigate();
  const { perfil } = usePerfil();
  const {
    fase,
    mensagem,
    falta,
    saldo,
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
  } = fonte;

  // Espectador: o hook assinou a mesa sem sessão. A tela desenha o mesmo
  // feltro, mas sem console de ação e com CTA para entrar na conta.
  const expectador = fonte.expectador === true;
  // Logado sem saldo para o buy-in: a mesa abre em leitura em vez de bloquear;
  // o aviso no console e a vaga levam ao depósito.
  const semSaldo = fonte.semSaldo === true;
  const abrirLogin = useCallback(
    () => navigate(`/login?next=${encodeURIComponent(`/sala-m7/${room.id}`)}`),
    [navigate, room.id],
  );
  const abrirDeposito = useCallback(() => {
    // O modal de recarga vive no LayoutWrapper e escuta este evento global.
    window.dispatchEvent(new Event('m7:open-deposit'));
  }, []);

  const som = usePokerSound();

  // Efeito sonoro por ação: ficha ao apostar, vitória ao fechar a mão.
  const agirComSom = useCallback((acao: Action) => {
    som.tocar(acao.type === 'fold' ? 'erro' : 'ficha');
    return agir(acao);
  }, [agir, som]);

  const [saidaAberta, setSaidaAberta] = useState(false);
  const [ausenteDaVaga, setAusenteDaVaga] = useState(false);

  // Aviso da mão vencida: "Fulano levou 120 E · Full house". O texto é
  // derivado do resultado do servidor (`awards` + `seat.shown`) e some sozinho.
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
    return `${nomes.join(' e ')} ${nomes.length > 1 ? 'levaram' : 'levou'} ${formatChips(total)} E · ${detalhe}`;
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
      toast('Sua sessão de mesa já estava encerrada. Confira o saldo em E.', {
        icon: 'ℹ️',
      });
    } else {
      toast.success(`Você saiu com ${formatChips(resultado.payout)} E`);
    }
    navigate('/sala-m7');
  }, [sacar, navigate]);

  // Tela de erro com sessão já debitada (mesa sumiu/sem fichas): devolve o
  // caixa antes de mandar o jogador de volta à lista.
  const devolverCaixa = useCallback(async () => {
    const resultado = await sacar();
    if (!resultado.ok) {
      toast.error('Não foi possível devolver o caixa agora. Tente de novo em instantes.');
      return;
    }
    toast.success(
      resultado.jaEncerrada
        ? 'Sua sessão já estava encerrada. Confira o saldo em E.'
        : `Você saiu com ${formatChips(resultado.payout)} E`,
    );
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
          texto="A vitrine é pública, mas o buy-in da mesa usa o saldo em E da sua conta."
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
    return <Preparando />;
  }

  if (fase === 'erro') {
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
              {sessaoId && (
                <button
                  type="button"
                  onClick={() => void devolverCaixa()}
                  className="rounded-[4px] border border-[#6fe3d0]/40 px-4 py-2 text-[11px] font-black uppercase tracking-wider text-[#6fe3d0] transition-colors hover:border-[#6fe3d0]"
                >
                  Devolver caixa e sair
                </button>
              )}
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

  // Online: a mesa só aparece quando o primeiro `poker_state` chega. Sem vaga
  // o jogador já vê a mesa para escolher a cadeira; espectador/leitor também.
  if (!estado) {
    return <Preparando />;
  }

  const assentoDaVez = estado.actor >= 0 ? estado.seats[estado.actor] : null;
  const segundosTurno = estado.actor >= 0 ? Math.ceil(turnoRestanteMs / 1000) : null;
  const semVaga = !heroi;
  const fichasHeroi = heroi?.stack ?? 0;
  const lucroDaMao = (heroi?.won ?? 0) - (heroi?.total ?? 0);
  const semFichas = !!heroi && heroi.stack <= 0;
  // Mesa recém-aberta: o servidor publica `complete` com handNo 0 até o segundo
  // jogador sentar — não é resultado de mão.
  const aguardandoJogadores = estado.handNo === 0;

  // Status da conexão (só online): aviso do servidor ou queda do socket.
  const statusConexao =
    modo === 'online'
      ? fonte.conectado === false
        ? 'Conexão com a mesa caiu. Tentando reconectar…'
        : fonte.aviso
      : null;

  return (
    <div className="poker-room text-white">
      <header className="relative z-40 flex h-[68px] shrink-0 items-center justify-between gap-3 px-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={abrirSaida} aria-label={expectador ? 'Voltar para as mesas' : 'Voltar e sair da mesa'} className="grid h-10 w-10 shrink-0 place-items-center rounded-[4px] border border-white/15 bg-[#0a0a0a]/70 text-white/70 hover:border-red-400/50 hover:text-red-400"><ArrowLeft className="h-4 w-4" /></button>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-black uppercase tracking-[.14em]">
              Sala PokerMaster <span className="text-[#FFB700]">#{room.id === 'm7' ? '0001' : room.id.slice(-4).toUpperCase()}</span>
            </h1>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {expectador ? <span className="hidden items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-[#FFB700] sm:flex">Assistindo</span> : <span className="hidden items-center gap-1.5 text-xs font-bold text-white/70 sm:flex"><EssenceIcon size={14} />{saldo === null ? '—' : formatChips(saldo)} E</span>}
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
            if (expectador) {
              // Espectador não compra entrada: a vaga leva ao login, que volta
              // para esta mesa depois de autenticar.
              abrirLogin();
              return;
            }
            if (semSaldo) {
              // Logado sem saldo: a vaga abre o fluxo de depósito.
              abrirDeposito();
              return;
            }
            if (modo === 'demo') {
              navigate(`/sala-m7/${room.id}?assento=${indice}`, { replace: true });
              return;
            }
            // Online: escolhe a cadeira (ou troca, se já sentado). Sem sessão
            // aberta, o hook compra a entrada antes de pedir a vaga.
            fonte.sentar?.(indice);
          }}
          heroAusente={modo === 'demo' ? ausenteDaVaga : undefined}
          onHeroSit={modo === 'demo' ? () => setAusenteDaVaga(false) : undefined}
          turnoRestanteMs={estado.actor >= 0 ? turnoRestanteMs : undefined}
          turnoTotalMs={turnoTotalMs}
          rotuloVaga={expectador ? 'Entre para sentar' : semSaldo ? 'Sem saldo' : undefined}
          assentoDestacado={
            modo === 'online' && semVaga && typeof assentoInicial === 'number'
              ? assentoInicial
              : undefined
          }
          onAllIn={expectador || semSaldo ? undefined : () => agirComSom({ type: 'allin' })}
          podeAllIn={ehVezDoHeroi && !!legal?.allIn}
          allInTotal={legal?.maxRaiseTo}
          onHeroLeaveSeat={() => {
            if (modo === 'online') {
              // Sair da vaga devolve o caixa e mantém o jogador na mesa, livre
              // para escolher outra cadeira.
              if (!fonte.sairDaVaga) {
                abrirSaida();
                return;
              }
              void fonte.sairDaVaga().then((resultado) => {
                if (resultado.ok) {
                  toast.success(
                    `Você saiu da vaga com ${formatChips(resultado.payout)} E. Escolha outra cadeira.`,
                  );
                } else {
                  toast.error('Não foi possível sair da vaga agora. Tente de novo.');
                }
              });
              return;
            }
            // Demo: sai da vaga desistindo da mão em curso, mas segue na sala.
            if (emJogo && !maoEncerrada) agirComSom({ type: 'fold' });
            setAusenteDaVaga(true);
            toast('Você saiu da vaga e continua na sala.');
          }}
        />
            {/* HUD: ação ou espera */}
            <div className="poker-console">
              {statusConexao && (
                <p
                  role="alert"
                  className="mb-2 rounded-[4px] border border-[#FFB700]/40 bg-[#FFB700]/10 px-2.5 py-1.5 text-[10px] font-bold leading-snug text-[#ffe4a3]"
                >
                  {statusConexao}
                </p>
              )}
              <AnimatePresence mode="wait" initial={false}>
                {expectador || semSaldo ? (
                  <motion.div
                    key="leitura"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ duration: 0.22 }}
                    className="rounded-[10px] border border-[#FFB700]/35 bg-[rgba(13,13,13,0.92)] p-3"
                  >
                    <p className="text-[9px] font-black uppercase tracking-[0.2em] text-[#FFB700]/80">
                      {expectador ? 'Assistindo à mesa' : 'Sem fichas para sentar'}
                    </p>
                    <p className="mt-1 text-[12px] leading-snug text-white/60">
                      {expectador
                        ? 'Acompanhe as mãos à vontade. Para ocupar uma vaga e jogar com o saldo em E, entre na sua conta.'
                        : `Sem fichas para sentar${falta > 0 ? ` (faltam ${formatChips(falta)} E)` : ''}. Recarregue o saldo em E para comprar o buy-in desta mesa.`}
                    </p>
                    <button
                      type="button"
                      onClick={expectador ? abrirLogin : abrirDeposito}
                      className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-[3px] bg-[#FFB700] px-3 py-2.5 text-[10px] font-black uppercase tracking-wider text-black transition-colors hover:bg-[#FFC533]"
                    >
                      {expectador && <UserPlus className="h-3.5 w-3.5" />}
                      {expectador ? 'Entre para sentar' : 'Depositar E'}
                    </button>
                    {!expectador && (
                      <button
                        type="button"
                        onClick={tentarDeNovo}
                        className="mt-1.5 w-full rounded-[3px] border border-white/15 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-white/60 transition-colors hover:border-white/35 hover:text-white"
                      >
                        Já recarreguei
                      </button>
                    )}
                  </motion.div>
                ) : semVaga ? (
                  <motion.div
                    key="sem-vaga"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ duration: 0.22 }}
                    role="status"
                    className="rounded-[10px] border border-[#FFB700]/35 bg-[rgba(13,13,13,0.92)] p-3"
                  >
                    <p className="text-[9px] font-black uppercase tracking-[0.2em] text-[#FFB700]/80">
                      Escolha uma vaga para sentar
                    </p>
                    <p className="mt-1 text-[12px] leading-snug text-white/60">
                      {sessaoId
                        ? 'Clique numa cadeira livre no feltro. Sua entrada já está paga e a vaga fica reservada quando o servidor confirmar.'
                        : 'Clique numa cadeira livre no feltro para comprar a entrada e ocupar o lugar.'}
                    </p>
                    {sessaoId ? (
                      <button
                        type="button"
                        onClick={() => void devolverCaixa()}
                        className="mt-3 w-full rounded-[3px] border border-white/15 px-3 py-2.5 text-[10px] font-black uppercase tracking-wider text-white/60 transition-colors hover:border-white/35 hover:text-white"
                      >
                        Sair da mesa e devolver o buy-in
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => navigate('/sala-m7')}
                        className="mt-3 w-full rounded-[3px] border border-white/15 px-3 py-2.5 text-[10px] font-black uppercase tracking-wider text-white/60 transition-colors hover:border-white/35 hover:text-white"
                      >
                        Voltar para as mesas
                      </button>
                    )}
                  </motion.div>
                ) : maoEncerrada ? (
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
                          {aguardandoJogadores ? 'Aguardando jogadores' : lucroDaMao >= 0 ? 'Boa mão' : 'Mão encerrada'}
                        </p>
                        <p className="mt-1 text-[13px] font-bold leading-snug text-white/85">
                          {estado.message || (aguardandoJogadores ? 'Aguardando outro jogador sentar para começar.' : '')}
                        </p>
                        {heroi?.shown && (
                          <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-white/35">
                            Sua mão: {heroi.shown}
                          </p>
                        )}
                      </div>
                      {!aguardandoJogadores && (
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
                          {formatChips(Math.abs(lucroDaMao))} E
                        </span>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {semFichas ? (
                        <>
                          <p className="flex-1 text-[11px] leading-snug text-white/45">
                            Você ficou sem fichas nesta mesa. Saia para devolver o saldo em E à
                            conta.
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
                          {novaMao ? (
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
                          ) : (
                            <p className="flex-1 text-[11px] leading-snug text-white/45">
                              {aguardandoJogadores
                                ? 'A mesa começa quando outro jogador sentar.'
                                : 'A próxima mão começa sozinha em instantes.'}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={abrirSaida}
                            className="rounded-[3px] border border-white/15 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-white/60 transition-colors hover:border-white/35 hover:text-white"
                          >
                            Sair com {formatChips(fichasHeroi)} E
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
                      heroBet={heroi?.bet ?? 0}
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
              {room.buyIn === 0 ? <p className="mt-2 text-[12px] leading-relaxed text-white/55">Encerrar a mesa de treino? As fichas de treino não são devolvidas ao saldo em E.</p> : <p className="mt-2 text-[12px] leading-relaxed text-white/55">
                Você devolve{' '}
                <strong className="font-black text-[#6fe3d0]">
                  {formatChips(fichasHeroi)} E
                </strong>{' '}
                do seu caixa para o saldo em E da conta. Esta sessão de mesa é encerrada.
              </p>}
              {emJogo && !heroi?.folded && (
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
                  aria-label={room.buyIn === 0 ? 'Encerrar mesa de treino' : `Sacar ${formatChips(fichasHeroi)} de saldo em E e sair da mesa`}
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
/* Fontes concretas: demo (motor local) e online (servidor)           */
/* ---------------------------------------------------------------- */

/** Demo de layout em DEV (`?demo=1`): motor local, sem buy-in nem socket. */
function MesaDemo({ room, password, assentoInicial = 0 }: { room: PokerRoom; password?: string; assentoInicial?: number }) {
  const fonte = usePokerRoom(room, password, assentoInicial);
  return <MesaTela room={room} fonte={fonte} modo="demo" password={password} assentoInicial={assentoInicial} />;
}

/** Partida real: buy-in REST, estado e ações pelo `/ws/poker`, cashout ao sair. */
function MesaOnline({ room, password, assentoInicial }: { room: PokerRoom; password?: string; assentoInicial?: number }) {
  const online = usePokerOnline(room, room.id, password);
  // `sair` é o nome do hook; a tela fala em "sacar" (leave + cashout).
  const fonte: FonteMesa = { ...online, sacar: online.sair };
  return <MesaTela room={room} fonte={fonte} modo="online" password={password} assentoInicial={assentoInicial} />;
}

function Mesa({ room, password, assentoInicial }: { room: PokerRoom; password?: string; assentoInicial?: number }) {
  if (modoDemoAtivo()) {
    return <MesaDemo room={room} password={password} assentoInicial={assentoInicial} />;
  }
  return <MesaOnline room={room} password={password} assentoInicial={assentoInicial} />;
}

/* ---------------------------------------------------------------- */

export default function PokerTable() {
  const navigate = useNavigate();
  const { roomId } = useParams<{ roomId: string }>();
  const location = useLocation();
  // `?assento=N` só pré-seleciona/destaca a vaga (não senta). Sem o parâmetro,
  // nenhuma vaga fica destacada.
  const params = new URLSearchParams(location.search);
  const temAssentoNaUrl = params.has('assento');
  const assentoDaUrl = (() => {
    const bruto = Number(params.get('assento') ?? '0');
    return Number.isFinite(bruto) ? Math.min(5, Math.max(0, Math.trunc(bruto))) : 0;
  })();
  // Mesa da casa (demo) resolve sem rede; mesa online vem de `/poker/tables`.
  const casa = POKER_ROOMS.find((sala) => sala.id === roomId);
  const [mesa, setMesa] = useState<LobbyRoom | null>(casa ?? null);
  const [loading, setLoading] = useState(!casa);
  const [unavailable, setUnavailable] = useState(false);
  const password = typeof location.state?.pokerPassword === 'string' ? location.state.pokerPassword : undefined;

  useEffect(() => {
    const daCasa = POKER_ROOMS.find((sala) => sala.id === roomId);
    if (daCasa) {
      setMesa(daCasa);
      setUnavailable(false);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    api.poker.tables().then(({ tables }) => {
      if (!alive) return;
      const encontrada = tables.find((table) => table.id === roomId);
      setMesa(encontrada
        ? toOnlineLobbyRoom(encontrada, { name: `Mesa #${encontrada.id.slice(-4).toUpperCase()}` })
        : null);
      setUnavailable(false);
    }).catch(() => {
      if (!alive) return;
      setMesa(null);
      setUnavailable(true);
    }).finally(() => { if (alive) setLoading(false); });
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
        assentoInicial={temAssentoNaUrl ? assentoDaUrl : undefined}
      />
    </main>
  );
}
