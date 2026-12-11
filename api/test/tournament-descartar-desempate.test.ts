import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { users } from "../../db/schema/identidade.js";
import { games } from "../../db/schema/games.js";
import { teams } from "../../db/schema/teams.js";
import {
  tournaments,
  tournamentGroups,
  tournamentTeams,
  tournamentMatches,
} from "../../db/schema/tournaments.js";
import { setupDb } from "./helpers.js";
import { toLegacyTournament } from "../src/modules/tournaments/tournament-shape.js";
import { chaveDesempateAuto } from "../src/modules/tournaments/tournament-tiebreakers.js";
import { aplicarCronogramaComDescartes } from "../src/modules/tournaments/tournament-auto-tiebreakers.js";

const U = "aaaaaaa9-0000-0000-0000-000000000001";
const T = (n: number) => `bbbbbbb9-0000-0000-0000-00000000000${n}`;

/**
 * Copa de teste: times de 3 em 3 por grupo, todos com 1 vitória e 1 derrota
 * (empate na fronteira), e todos os jogos regulares finalizados.
 */
function jogosDoGrupo(grupo: string, tags: string[]) {
  const [a, b, c] = tags;
  return [
    { id: `match-${a}-${b}`, fase: grupo, timeA: a, timeB: b, status: "finalizado", placar: "1 - 0" },
    { id: `match-${a}-${c}`, fase: grupo, timeA: a, timeB: c, status: "finalizado", placar: "0 - 1" },
    { id: `match-${b}-${c}`, fase: grupo, timeA: b, timeB: c, status: "finalizado", placar: "1 - 0" },
  ];
}

async function seed(ctx: any, grupos: Array<{ nome: string; tags: string[] }>) {
  const db = ctx.db;
  const ids: Record<string, string> = {};
  let n = 0;
  for (const grupo of grupos) {
    for (const tag of grupo.tags) ids[tag] = T(++n);
  }

  await db.insert(games).values({ id: "lol", name: "League of Legends" }).onConflictDoNothing();
  await db.insert(users).values({ id: U, email: "org@x.com", displayName: "Organização" });
  await db.insert(teams).values(
    Object.entries(ids).map(([tag, id]) => ({ id, gameId: "lol", name: `Time ${tag}`, tag, ownerId: U })),
  );

  const [torneio] = await db
    .insert(tournaments)
    .values({
      gameId: "lol",
      slug: "copa-teste-desempate",
      name: "Copa Teste",
      format: "groups",
      status: "in_progress",
      organizerId: U,
    })
    .returning();

  const groupRows: any[] = [];
  for (const grupo of grupos) {
    const [row] = await db
      .insert(tournamentGroups)
      .values({ tournamentId: torneio.id, name: grupo.nome })
      .returning();
    groupRows.push(row);
  }

  const inscricoes: any[] = [];
  grupos.forEach((grupo, i) => {
    for (const tag of grupo.tags) {
      inscricoes.push({
        tournamentId: torneio.id,
        teamId: ids[tag],
        status: "approved",
        groupId: groupRows[i].id,
      });
    }
  });
  await db.insert(tournamentTeams).values(inscricoes);

  return { torneio, ids };
}

async function linhasDoCronograma(db: any, tournamentId: string) {
  return db.select().from(tournamentMatches).where(eq(tournamentMatches.tournamentId, tournamentId));
}

/** Cronograma legado como o cliente envia no PUT. */
async function cronogramaLegado(db: any, tournamentId: string) {
  const legado: any = await toLegacyTournament(tournamentId, db);
  return (legado?.cronograma || []) as any[];
}

function desempateDe(linhas: any[], grupo: string) {
  return linhas.filter((r) => r.phaseLabel === `DESEMPATE - ${grupo}`);
}

describe("desempate automático descartado pelo admin", () => {
  let ctx: any;
  const aplicar = (id: string, cronograma: any[]) =>
    aplicarCronogramaComDescartes(id, cronograma, ctx.db);
  beforeEach(async () => {
    ctx = await setupDb();
  });
  afterEach(async () => {
    await ctx.client.close();
  });

  test("excluir desempate não o recria e persiste a chave descartada", async () => {
    const { torneio } = await seed(ctx, [
      { nome: "Grupo A", tags: ["TA", "TB", "TC"] },
      { nome: "Grupo B", tags: ["TD", "TE", "TF"] },
    ]);

    // Coluna nova começa vazia e o fluxo normal cria os dois desempates.
    const [inicial] = await ctx.db.select().from(tournaments).where(eq(tournaments.id, torneio.id));
    assert.deepEqual(inicial.dismissedAutoMatches, []);

    await aplicar(torneio.id, [
      ...jogosDoGrupo("Grupo A", ["TA", "TB", "TC"]),
      ...jogosDoGrupo("Grupo B", ["TD", "TE", "TF"]),
    ]);

    let linhas = await linhasDoCronograma(ctx.db, torneio.id);
    const desempateA = desempateDe(linhas, "Grupo A")[0];
    const desempateB = desempateDe(linhas, "Grupo B")[0];
    assert.ok(desempateA && desempateB, "os dois grupos ganham desempate");
    const chaveA = desempateA.matchKey as string;
    assert.equal(
      chaveA,
      chaveDesempateAuto(torneio.id, {
        fase: desempateA.phaseLabel,
        timeA: desempateA.teamATag,
        timeB: desempateA.teamBTag,
      }),
      "chave determinística <id>-desempate-*",
    );

    // Admin excluiu o desempate do Grupo A: PUT com o cronograma restante.
    const restante = (await cronogramaLegado(ctx.db, torneio.id)).filter((j) => j.id !== chaveA);
    await aplicar(torneio.id, restante);

    linhas = await linhasDoCronograma(ctx.db, torneio.id);
    assert.equal(linhas.some((r) => r.matchKey === chaveA), false, "desempate excluído não volta");
    assert.ok(desempateDe(linhas, "Grupo B")[0], "o outro grupo permanece");
    assert.equal(desempateDe(linhas, "Grupo A").length, 0);

    const [depois] = await ctx.db.select().from(tournaments).where(eq(tournaments.id, torneio.id));
    assert.deepEqual(depois.dismissedAutoMatches, [chaveA]);
  });

  test("repetir o PUT mantém a lista idempotente (sem duplicar e sem recriar)", async () => {
    const { torneio } = await seed(ctx, [{ nome: "Grupo A", tags: ["TA", "TB", "TC"] }]);
    await aplicar(torneio.id, jogosDoGrupo("Grupo A", ["TA", "TB", "TC"]));

    const chaveA = desempateDe(await linhasDoCronograma(ctx.db, torneio.id), "Grupo A")[0].matchKey as string;
    const restante = (await cronogramaLegado(ctx.db, torneio.id)).filter((j) => j.id !== chaveA);

    await aplicar(torneio.id, restante);
    await aplicar(torneio.id, restante);
    await aplicar(torneio.id, restante);

    const [linha] = await ctx.db.select().from(tournaments).where(eq(tournaments.id, torneio.id));
    assert.deepEqual(linha.dismissedAutoMatches, [chaveA], "uma chave, sem duplicata");
    assert.equal(desempateDe(await linhasDoCronograma(ctx.db, torneio.id), "Grupo A").length, 0);
  });

  test("jogo manual excluído não entra na lista e não é recriado", async () => {
    const { torneio } = await seed(ctx, [{ nome: "Grupo A", tags: ["TA", "TB", "TC"] }]);
    const manual = {
      id: "manual-playoffs-1",
      fase: "Fase Final",
      timeA: "TA",
      timeB: "TB",
      status: "combinando",
      placar: "",
    };

    await aplicar(torneio.id, [
      ...jogosDoGrupo("Grupo A", ["TA", "TB", "TC"]),
      manual,
    ]);
    assert.ok((await linhasDoCronograma(ctx.db, torneio.id)).some((r) => r.matchKey === manual.id));

    const restante = (await cronogramaLegado(ctx.db, torneio.id)).filter((j) => j.id !== manual.id);
    await aplicar(torneio.id, restante);

    const [linha] = await ctx.db.select().from(tournaments).where(eq(tournaments.id, torneio.id));
    assert.deepEqual(linha.dismissedAutoMatches, [], "chave manual nunca é registrada como descarte");
    const linhas = await linhasDoCronograma(ctx.db, torneio.id);
    assert.equal(linhas.some((r) => r.matchKey === manual.id), false, "manual excluído fica excluído");
    assert.ok(desempateDe(linhas, "Grupo A")[0], "o desempate automático continua válido");
  });

  test("desempate de outro grupo é criado normalmente após o descarte", async () => {
    const { torneio } = await seed(ctx, [
      { nome: "Grupo A", tags: ["TA", "TB", "TC"] },
      { nome: "Grupo B", tags: ["TD", "TE", "TF"] },
      { nome: "Grupo C", tags: ["TG", "TH", "TI"] },
    ]);

    // Primeiro PUT: só A e B terminaram.
    await aplicar(torneio.id, [
      ...jogosDoGrupo("Grupo A", ["TA", "TB", "TC"]),
      ...jogosDoGrupo("Grupo B", ["TD", "TE", "TF"]),
    ]);
    const chaveA = desempateDe(await linhasDoCronograma(ctx.db, torneio.id), "Grupo A")[0].matchKey as string;

    // Segundo PUT: A excluído; C acabou de finalizar e deve gerar seu desempate.
    const restante = (await cronogramaLegado(ctx.db, torneio.id)).filter((j) => j.id !== chaveA);
    await aplicar(torneio.id, [
      ...restante,
      ...jogosDoGrupo("Grupo C", ["TG", "TH", "TI"]),
    ]);

    const linhas = await linhasDoCronograma(ctx.db, torneio.id);
    assert.equal(desempateDe(linhas, "Grupo A").length, 0, "A permanece descartado");
    assert.ok(desempateDe(linhas, "Grupo B")[0], "B continua");
    assert.ok(desempateDe(linhas, "Grupo C")[0], "C é criado no mesmo PUT");
  });
});
