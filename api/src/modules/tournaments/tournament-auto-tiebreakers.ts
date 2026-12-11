/**
 * tournament-auto-tiebreakers.ts — aplicação do desempate automático (ADR-046)
 * sobre o cronograma persistido.
 *
 * Separado do router para o fluxo "excluir desempate → salvar cronograma" ser
 * testável com PGlite e para a chave determinística ter um único dono. A regra
 * de negócio continua em [tournament-tiebreakers.ts](tournament-tiebreakers.ts);
 * a escrita continua em [tournament-store.ts](tournament-store.ts).
 *
 * `tournaments.dismissed_auto_matches` guarda as chaves auto-geradas que o
 * admin excluiu. Elas não são recriadas; jogos manuais (`manual-*`, `match-*`,
 * `chave-*`) nunca entram nessa lista e continuam livres.
 */
import { eq } from "drizzle-orm";
import { db } from "../../db.js";
import { tournaments } from "../../../../db/schema/tournaments.js";
import { toLegacyTournament } from "./tournament-shape.js";
import {
  appendTiebreakers,
  chaveDesempateAuto,
  type LegacyCronogramaJogo,
} from "./tournament-tiebreakers.js";
import { storeCronograma } from "./tournament-store.js";

/** Chaves auto-geradas que o admin descartou nesta sala (nunca nulas). */
async function descartesDoCampeonato(tournamentId: string, d: any = db): Promise<Set<string>> {
  const [linha] = await d
    .select({ dismissed: tournaments.dismissedAutoMatches })
    .from(tournaments)
    .where(eq(tournaments.id, tournamentId))
    .limit(1);
  return new Set(Array.isArray(linha?.dismissed) ? linha.dismissed : []);
}

/**
 * Substitui o cronograma e reavalia os desempates automáticos — é o que o
 * `PUT /:id/cronograma` faz. Desempates descartados pelo admin não voltam.
 */
export async function aplicarCronogramaComDescartes(
  tournamentId: string,
  cronograma: any[],
  d: any = db,
): Promise<void> {
  await storeCronograma(tournamentId, cronograma, false, d);
  await aplicarDesempatesAutomaticos(tournamentId, cronograma, d);
}

/**
 * Anexa desempates automáticos das fases já finalizadas do payload, pulando as
 * chaves registradas em `dismissed_auto_matches` antes do merge.
 */
export async function aplicarDesempatesAutomaticos(
  tournamentId: string,
  incoming: any[],
  d: any = db,
): Promise<void> {
  const finalizedFases = new Set<string>();
  for (const j of incoming || []) {
    if (j.status === "finalizado" && j.fase) finalizedFases.add(j.fase);
  }
  if (!finalizedFases.size) return;

  const legacy: any = await toLegacyTournament(tournamentId, d);
  if (!legacy) return;

  let next = legacy;
  for (const fase of finalizedFases) {
    next = appendTiebreakers(next, fase);
  }

  const descartadas = await descartesDoCampeonato(tournamentId, d);
  const novos = (next.cronograma || [])
    .filter((j: any) => !j.id)
    .map((j: LegacyCronogramaJogo) => ({ ...j, id: chaveDesempateAuto(tournamentId, j) }))
    .filter((j: any) => !descartadas.has(j.id));

  if (!novos.length) return;
  await storeCronograma(tournamentId, novos, true, d);
}
