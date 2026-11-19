import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../../../lib/api';
import type { ApiAimScore, ApiAimSubmitResult } from '../../../lib/api';
import { buildProfileIconUrl } from '../../../api/riot';
import { SEED_LEADERBOARD } from '../domain/engine';
import { AIM_GRADE_COLORS, AIM_CUT_CARD, AIM_CUT_CARD_IN } from './frames';

interface AimLeaderboardProps {
  /** Muda quando o servidor aceita uma nota nova; força recarregar. */
  refreshKey?: number;
  signedIn?: boolean;
  personal?: ApiAimSubmitResult | null;
}

type Status = 'loading' | 'ready' | 'error';

const LIMITE = 20;

const POSICAO_COR = ['#FFB700', '#cfd6e0', '#c8874a'];

/**
 * Ranking geral do treino de mira (top 20). A lista vem do servidor
 * (`/api/aim/leaderboard`); a semente do motor só aparece como exemplo quando a
 * API não responde.
 *
 * Visual: duas colunas (1–10 | 11–20) no desktop, sem linha divisória entre
 * jogadores — o que separa é o respiro e a cor da nota.
 */
export function AimLeaderboard({ refreshKey = 0, signedIn = false, personal = null }: AimLeaderboardProps) {
  const [rows, setRows] = useState<ApiAimScore[]>([]);
  const [status, setStatus] = useState<Status>('loading');
  const [reloadToken, setReloadToken] = useState(0);
  const confirmedBests = useRef(new Map<string, number>());
  const [newRecordId, setNewRecordId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');

    api.aim
      .leaderboard('flick', LIMITE)
      .then((response) => {
        if (cancelled) return;
        // Sem API (dev) o Vite devolve o HTML do SPA com 200: isso não é ranking.
        if (!Array.isArray(response?.rows)) {
          setRows([]);
          setStatus('error');
          return;
        }
        setRows(response.rows.slice(0, LIMITE));
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setRows([]);
        setStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [refreshKey, reloadToken, personal?.row?.id]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const example = status === 'error';
  const visible: ApiAimScore[] = example
    ? SEED_LEADERBOARD.filter((row) => row.mode === 'flick').slice(0, LIMITE)
    : rows;

  const ownTopRow = !example && personal?.row ? visible.find((row) => row.id === personal.row?.id) : null;
  useEffect(() => {
    if (status !== 'ready' || !ownTopRow) return;
    const previous = confirmedBests.current.get(ownTopRow.mode);
    if (previous !== undefined && ownTopRow.score > previous) setNewRecordId(ownTopRow.id);
    confirmedBests.current.set(ownTopRow.mode, Math.max(previous ?? 0, ownTopRow.score));
  }, [ownTopRow, status]);

  const metade = Math.ceil(visible.length / 2);
  const colunas = [visible.slice(0, metade), visible.slice(metade)];

  const linha = (row: ApiAimScore, indiceGlobal: number) => {
    // Só a linha que é realmente a nota confirmada do jogador ganha destaque.
    // Comparar ids indefinidos marcaria todas as linhas (bug do "tudo amarelo").
    const mine = !example && Boolean(personal?.row?.id && row.id && personal.row.id === row.id);
    const tint = AIM_GRADE_COLORS[row.grade] ?? '#8a8a92';
    const posicao = indiceGlobal + 1;
    const corPosicao = POSICAO_COR[indiceGlobal] ?? '#ffffff40';
    const tag = row.riotTag ?? (example ? 'M7' : null);
    const apelido = row.riotNick || row.name;
    const inicial = apelido.trim().charAt(0).toUpperCase() || '?';
    return (
      <li
        key={row.id ?? `${row.name}-${indiceGlobal}`}
        aria-label={`${posicao}º lugar, ${apelido}${tag ? `#${tag}` : ''}, ${row.score} pontos, nota ${row.grade}`}
        className={`flex items-center gap-2.5 rounded-[3px] px-1.5 py-2 transition-colors ${
          mine ? 'bg-[#FFB700]/[0.10] ring-1 ring-inset ring-[#FFB700]/30' : 'hover:bg-white/[0.03]'
        }`}
      >
        {/* Avatar redondo + selo de posição acima do canto */}
        <span className="relative shrink-0">
          <span className="grid h-8 w-8 place-items-center overflow-hidden rounded-full border border-white/10 bg-[#0d0d0f] text-[11px] font-black text-white/50">
            {row.iconId ? (
              <img src={buildProfileIconUrl(row.iconId)} alt="" loading="lazy" className="h-full w-full object-cover" />
            ) : (
              inicial
            )}
          </span>
          <span
            className="absolute -right-1.5 -top-1.5 grid h-[15px] min-w-[15px] place-items-center rounded-full px-1 text-[8px] font-black leading-none tabular-nums"
            style={{
              color: indiceGlobal < 3 ? '#08080a' : '#ffffffcc',
              background: indiceGlobal < 3 ? corPosicao : '#1c1c22',
              boxShadow: indiceGlobal < 3 ? `0 0 10px ${corPosicao}70` : '0 0 0 1px #ffffff1f',
            }}
          >
            {posicao}
          </span>
        </span>

        {/* Nick + #tag inline, no padrão da página de times */}
        <span className="min-w-0 flex-1 truncate text-[13px] font-bold leading-tight">
          <span className={mine ? 'text-[#FFB700]' : 'text-white'}>{apelido}</span>
          {tag && <span className="text-white/30">#{tag}</span>}
          {mine && (
            <span className="ml-1.5 border border-[#FFB700]/40 px-1 py-px align-middle text-[8px] font-black uppercase leading-none tracking-[0.16em] text-[#FFB700]">
              Você
            </span>
          )}
          {newRecordId && row.id && newRecordId === row.id && (
            <span className="ml-1.5 align-middle text-[8px] font-black uppercase leading-none tracking-[0.16em] text-[#39ff14]">
              recorde
            </span>
          )}
        </span>

        {/* Pontuação branca + nota colorida, mesma fonte */}
        <span className="flex shrink-0 items-baseline gap-1.5 text-[13px] font-bold leading-none">
          <span className="tabular-nums text-white">{row.score.toLocaleString('pt-BR')}</span>
          <span className="text-[13px] font-black" style={{ color: tint }}>{row.grade}</span>
        </span>
      </li>
    );
  };

  return (
    <section aria-labelledby="aim-ranking-title" className="w-full">
      <div className="flex flex-col gap-3 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <h2
          id="aim-ranking-title"
          className="text-2xl font-black uppercase tracking-tighter text-white sm:text-3xl"
        >
          Top 20 mais <span className="text-[#FFB700]">“afiados”</span> do site
        </h2>

        <button
          type="button"
          onClick={reload}
          aria-label="Recarregar ranking"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-[4px] border border-white/10 text-white/40 transition-colors duration-200 hover:border-[#FFB700]/40 hover:text-[#FFB700] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB700] sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${status === 'loading' ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {status === 'loading' && visible.length === 0 && (
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-2" aria-hidden="true">
          {Array.from({ length: 12 }).map((_, index) => (
            <div key={index} className="h-9 animate-pulse rounded-[3px] bg-white/[0.03]" />
          ))}
        </div>
      )}

      {visible.length > 0 && (
        <div
          className="relative overflow-hidden"
          style={{ clipPath: AIM_CUT_CARD, backgroundColor: '#15151a', padding: 1, isolation: 'isolate' }}
        >
          <div style={{ clipPath: AIM_CUT_CARD_IN, backgroundColor: '#08080a' }} className="p-2 sm:p-3">
            <div className="grid grid-cols-1 gap-x-6 gap-y-3 lg:grid-cols-2">
              {colunas.map((grupo, indiceColuna) => (
                <ol
                  key={indiceColuna}
                  start={indiceColuna * metade + 1}
                  className="flex flex-col gap-0.5"
                  aria-label={indiceColuna === 0 ? 'Posições 1 a 10' : 'Posições 11 a 20'}
                >
                  {grupo.map((row, i) => linha(row, indiceColuna * metade + i))}
                </ol>
              ))}
            </div>
          </div>
        </div>
      )}

      {visible.length === 0 && status !== 'loading' && (
        <div className="rounded-[4px] border border-white/[0.07] bg-white/[0.02] px-4 py-8 text-center">
          <p className="text-sm font-black uppercase tracking-tight text-white">Ninguém pontuou ainda</p>
          <p className="mt-1 text-[12px] text-white/45">
            {signedIn ? 'Jogue uma rodada para abrir o ranking.' : 'Entre na sua conta e jogue para entrar no ranking.'}
          </p>
        </div>
      )}
    </section>
  );
}
