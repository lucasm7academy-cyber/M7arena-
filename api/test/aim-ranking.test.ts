import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { desc, eq } from "drizzle-orm";
import { users } from "../../db/schema/identidade.js";
import { aimScores } from "../../db/schema/aim.js";
import { setupDb } from "./helpers.js";
import { ErroAim, notaDoScore, rankingAim, registrarScore } from "../src/modules/aim/service.js";

const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-cccc-cccc-cccccccccccc";

async function criarJogador(db: any, id: string, nome: string) {
  await db.insert(users).values({ id, email: id.slice(0, 4) + "@x.com", displayName: nome });
}

/** Série sintética de amostras de telemetria. */
function amostras(quantidade: number, valor: number) {
  return Array.from({ length: quantidade }, () => valor);
}

/** Acertos coerentes com a nota: cabe na faixa de 50..300 pontos por acerto. */
function hitsDaNota(score: number): number {
  return Math.max(17, Math.min(100, Math.ceil(score / 300)));
}

/**
 * Partida padrão coerente. Os campos derivados (accuracy, apm, durationMs,
 * score) acompanham `hits`/`misses`/`expired`, então cada teste sobrescreve só
 * o que quer provar — no estado base a rodada passa por todas as regras de
 * coerência e pela gravação.
 */
function payload(overrides: Record<string, any> = {}) {
  const hits = (overrides.hits ?? 100) as number;
  const misses = (overrides.misses ?? 3) as number;
  const expired = (overrides.expired ?? 1) as number;
  const tentativas = hits + misses + expired;
  // 600 ms por acerto: acima do piso de 60 ms e com APM 100.
  const durationMs = (overrides.durationMs ?? Math.max(1000, hits * 600)) as number;
  return {
    mode: "flick",
    score: 150 * hits,
    accuracy: tentativas > 0 ? Math.round((100 * hits) / tentativas) : 0,
    apm: Math.round((60 * hits) / (durationMs / 1000)),
    combo: 10,
    durationMs,
    hits,
    misses,
    expired,
    viewport: { w: 1280, h: 720, dpr: 1 },
    ...overrides,
  };
}

describe("ranking de mira com autoridade do servidor", () => {
  let ctx: any;
  before(async () => {
    ctx = await setupDb();
    await criarJogador(ctx.db, A, "Ana");
    await criarJogador(ctx.db, B, "Beto");
    await criarJogador(ctx.db, C, "Caio");
  });
  after(async () => {
    await ctx.client.close();
  });

  test("curva de nota é a do motor e é recalculada no servidor", () => {
    assert.equal(notaDoScore(97, 9000), "SS");
    assert.equal(notaDoScore(96, 20000), "S");
    assert.equal(notaDoScore(86, 100), "A");
    assert.equal(notaDoScore(76, 100), "B");
    assert.equal(notaDoScore(62, 100), "C");
    assert.equal(notaDoScore(61, 100), "D");
  });

  test("POST ignora a grade enviada pelo cliente e persiste a nota do servidor", async () => {
    const db = ctx.db;
    // 10 acertos e 6 vidas perdidas (16 tentativas) => 62,5% arredonda 62 (C);
    // poucos acertos mantêm a nota na faixa de 300 pontos por acerto.
    const { row, position } = await registrarScore(
      db,
      A,
      payload({ grade: "SS", accuracy: 62, score: 3000, hits: 10, misses: 5, expired: 1 })
    );
    assert.equal(row.mode, "flick");
    assert.equal(row.grade, "C", "grade do cliente é descartada");
    assert.equal(row.score, 3000);
    assert.equal(row.accuracy, 62);
    assert.equal(row.name, "Ana");
    assert.equal(position, 1);

    const [gravada] = await db.select().from(aimScores).where(eq(aimScores.id, row.id));
    assert.equal(gravada.grade, "C");
    assert.equal(gravada.accuracyPct, 62);
    assert.equal(gravada.userId, A);

    const alta = await registrarScore(db, A, payload({ accuracy: 97, score: 12000 }));
    assert.equal(alta.row.grade, "SS");
    assert.equal(alta.position, 1, "o melhor score do jogador continua em 1º");
  });

  test("payload inválido recebe erro de dados e não grava", async () => {
    const db = ctx.db;
    const antes = await db.select().from(aimScores);
    const invalidos = [
      payload({ mode: "sniper" }),
      payload({ score: 200001 }),
      payload({ score: -1 }),
      payload({ accuracy: 101 }),
      payload({ apm: 601 }),
      payload({ combo: -1 }),
      payload({ durationMs: 500 }),
      payload({ accuracy: "97" }),
      // Contagem da rodada passou a ser obrigatória no contrato.
      payload({ hits: undefined }),
      payload({ misses: undefined }),
      payload({ expired: undefined }),
      payload({ hits: 10.5 }),
      payload({ misses: -1 }),
      // Telemetria malformada é payload inválido, não partida incoerente.
      payload({ telemetria: [] }),
      payload({ telemetria: { intervalos: ["180"], diagonal: 1400 } }),
      payload({ telemetria: { intervalos: amostras(401, 180), diagonal: 1400 } }),
      payload({ viewport: { w: 1280 } }),
    ];
    for (const invalido of invalidos) {
      await assert.rejects(
        () => registrarScore(db, B, invalido),
        (erro: any) => erro instanceof ErroAim && erro.code === "dados_invalidos"
      );
    }
    const depois = await db.select().from(aimScores);
    assert.equal(depois.length, antes.length);
  });

  test("leaderboard devolve um registro por jogador, o melhor score de cada um", async () => {
    const db = ctx.db;
    await registrarScore(db, B, payload({ score: 6000 }));
    await registrarScore(db, B, payload({ score: 8000, accuracy: 95 }));
    await registrarScore(db, C, payload({ mode: "track", score: 9000 }));

    const todos = await rankingAim(db, "all");
    assert.equal(todos.length, 3, "um registro por jogador");
    assert.deepEqual(todos.map((linha: any) => linha.name), ["Ana", "Caio", "Beto"]);
    const beto = todos.find((linha: any) => linha.name === "Beto");
    assert.equal(beto.score, 8000, "melhor score do jogador, não o último enviado");
    assert.equal(todos.filter((linha: any) => linha.name === "Beto").length, 1);
    assert.match(todos[0].at, /^\d{4}-\d{2}-\d{2}T/);

    const soFlick = await rankingAim(db, "flick");
    assert.deepEqual(soFlick.map((linha: any) => linha.name), ["Ana", "Beto"]);
    assert.ok(soFlick.every((linha: any) => linha.mode === "flick"));

    const soTrack = await rankingAim(db, "track");
    assert.deepEqual(soTrack.map((linha: any) => linha.name), ["Caio"]);

    const limitado = await rankingAim(db, "all", 1);
    assert.equal(limitado.length, 1);
    assert.equal(limitado[0].name, "Ana");
  });

  test("desempate por createdAt asc: quem chegou antes fica na frente", async () => {
    const db = ctx.db;
    await criarJogador(db, "dddddddd-dddd-dddd-dddd-dddddddddddd", "Davi");
    await criarJogador(db, "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", "Eva");
    await db.insert(aimScores).values({
      userId: "dddddddd-dddd-dddd-dddd-dddddddddddd",
      mode: "precision",
      score: 7000,
      accuracyPct: 90,
      apm: 40,
      combo: 0,
      grade: "A",
      createdAt: new Date("2026-11-01T10:00:00Z"),
    });
    await db.insert(aimScores).values({
      userId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      mode: "precision",
      score: 7000,
      accuracyPct: 90,
      apm: 40,
      combo: 0,
      grade: "A",
      createdAt: new Date("2026-11-02T10:00:00Z"),
    });

    const linhas = await rankingAim(db, "precision");
    assert.deepEqual(linhas.map((linha: any) => linha.name), ["Davi", "Eva"]);
    assert.equal(linhas[0].score, linhas[1].score);

    const ordem = await db.select().from(aimScores).orderBy(desc(aimScores.score)).limit(1);
    assert.equal(ordem.length, 1);
  });
});

describe("gravação condicional: só entra no banco quem alcança o top 20", () => {
  let ctx: any;
  const jogadores: string[] = [];

  before(async () => {
    ctx = await setupDb();
    // 21 jogadores: 20 preenchem o ranking, o 21º tenta ficar de fora.
    for (let i = 0; i < 21; i++) {
      const id = `${String(i + 1).padStart(8, "0")}-1111-1111-1111-111111111111`;
      jogadores.push(id);
      // e-mail único por jogador (o helper usa os 4 primeiros do id).
      await ctx.db.insert(users).values({ id, email: `top${i + 1}@x.com`, displayName: `Jogador ${i + 1}` });
    }
    // Top 20 com notas decrescentes (20000, 19000, ... 1000). Os acertos
    // acompanham a nota para a faixa de 50..300 pontos por acerto fechar.
    for (let i = 0; i < 20; i++) {
      const score = 20000 - i * 1000;
      await registrarScore(ctx.db, jogadores[i], payload({ score, hits: hitsDaNota(score) }));
    }
  });

  after(async () => {
    await ctx.client.close();
  });

  test("a nota do corte é a do 20º lugar e entra no ranking", async () => {
    const linhas = await rankingAim(ctx.db, "flick", 20);
    assert.equal(linhas.length, 20);
    assert.equal(linhas[19].score, 1000);
  });

  test("quem não alcança o 20º lugar não grava nada", async () => {
    const antes = (await ctx.db.select().from(aimScores)).length;
    const resultado = await registrarScore(ctx.db, jogadores[20], payload({ score: 900, hits: hitsDaNota(900) }));
    assert.equal(resultado.saved, false);
    assert.equal(resultado.row, null);
    const depois = (await ctx.db.select().from(aimScores)).length;
    assert.equal(depois, antes, "nada foi inserido");
  });

  test("quem alcança o top 20 grava e recebe posição", async () => {
    const resultado = await registrarScore(ctx.db, jogadores[20], payload({ score: 9500, accuracy: 95 }));
    assert.equal(resultado.saved, true);
    assert.ok(resultado.row);
    assert.ok(resultado.position && resultado.position <= 20, "posição dentro do top 20");
  });

  test("nota pior que a do próprio jogador não é gravada", async () => {
    const antes = (await ctx.db.select().from(aimScores)).length;
    const resultado = await registrarScore(ctx.db, jogadores[20], payload({ score: 1200, hits: hitsDaNota(1200) }));
    assert.equal(resultado.saved, false);
    const depois = (await ctx.db.select().from(aimScores)).length;
    assert.equal(depois, antes);
  });
});

describe("coerência da partida: o servidor recusa resumo que o motor não produz", () => {
  let ctx: any;
  const J = "99999999-9999-9999-9999-999999999999";

  before(async () => {
    ctx = await setupDb();
    await criarJogador(ctx.db, J, "Jade");
  });

  after(async () => {
    await ctx.client.close();
  });

  /** Espera 400 `partida_incoerente` com o motivo da regra e nada gravado. */
  async function recusa(corpo: any, motivo: string) {
    const antes = (await ctx.db.select().from(aimScores)).length;
    await assert.rejects(
      () => registrarScore(ctx.db, J, corpo),
      (erro: any) => erro instanceof ErroAim && erro.code === "partida_incoerente" && erro.motivo === motivo,
      `esperava partida_incoerente/${motivo}`
    );
    const depois = (await ctx.db.select().from(aimScores)).length;
    assert.equal(depois, antes, "partida incoerente não grava");
  }

  test("partida coerente (com viewport e telemetria) passa pelo fluxo normal", async () => {
    const resultado = await registrarScore(
      ctx.db,
      J,
      payload({
        score: 47000,
        accuracy: 96,
        apm: 142,
        durationMs: 87163,
        hits: 206,
        misses: 5,
        expired: 4,
        viewport: { w: 1066, h: 600, dpr: 1 },
        telemetria: { intervalos: amostras(206, 180), distancias: amostras(206, 520), diagonal: 1468 },
      })
    );
    assert.equal(resultado.saved, true);
    assert.equal(resultado.row.score, 47000);
    assert.equal(resultado.row.accuracy, 96);
    assert.equal(resultado.position, 1);
  });

  test("score fora de 50..300 por acerto recusa", async () => {
    await recusa(payload({ hits: 20, score: 6001 }), "score_fora_da_faixa");
    await recusa(payload({ hits: 20, score: 999 }), "score_fora_da_faixa");
  });

  test("accuracy que não fecha com os acertos recusa", async () => {
    // 100 acertos + 4 vidas = 96%, incompatível com os 70 informados.
    await recusa(payload({ hits: 100, accuracy: 70 }), "accuracy_inconsistente");
  });

  test("duração curta demais para os acertos recusa", async () => {
    // 100 acertos em 5s: 1200 de APM real, abaixo do piso de 60 ms por acerto.
    await recusa(payload({ hits: 100, durationMs: 5000, apm: 600 }), "duracao_curta");
  });

  test("mortes além das vidas disponíveis recusam", async () => {
    await recusa(payload({ hits: 100, misses: 20, expired: 5 }), "vidas_excedidas");
  });

  test("telemetria de janela minimizada (alvos colados) recusa", async () => {
    // 200 acertos a 40 px de distância média: nenhum alvo nasce colado assim.
    await recusa(
      payload({
        hits: 200,
        telemetria: { intervalos: amostras(200, 180), distancias: amostras(200, 40), diagonal: 1468 },
      }),
      "telemetria_distancias"
    );
  });

  test("telemetria impossível também recusa", async () => {
    // Cliques a 20 ms de intervalo médio: impossível de forma confiável.
    await recusa(
      payload({ hits: 200, telemetria: { intervalos: amostras(200, 20), diagonal: 1468 } }),
      "telemetria_intervalos"
    );
    // Série curta demais para a contagem de acertos (100 < 200 - 5).
    await recusa(
      payload({ hits: 200, telemetria: { intervalos: amostras(100, 180), diagonal: 1468 } }),
      "telemetria_intervalos"
    );
    await recusa(payload({ hits: 200, telemetria: { diagonal: 500 } }), "telemetria_diagonal");
  });

  test("viewport pequeno recusa", async () => {
    await recusa(payload({ viewport: { w: 639, h: 720, dpr: 1 } }), "viewport_pequeno");
    await recusa(payload({ viewport: { w: 1066, h: 359, dpr: 1 } }), "viewport_pequeno");
  });

  test("contagem vazia e hits acima do limite recusam", async () => {
    await recusa(payload({ hits: 0, misses: 0, expired: 0, accuracy: 0, score: 0, apm: 0 }), "contagem_vazia");
    await recusa(payload({ hits: 20001, score: 200000, durationMs: 3600000 }), "hits_acima_do_limite");
  });

  test("telemetria e viewport são opcionais; sem eles a coerência básica ainda vale", async () => {
    const corpo: any = payload({ hits: 400, score: 60000 });
    delete corpo.viewport;
    const resultado = await registrarScore(ctx.db, J, corpo);
    assert.equal(resultado.saved, true, "só a contagem e as regras numéricas são obrigatórias");
  });
});
