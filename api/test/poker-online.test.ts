import { test, describe, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";
import { users, userRoles, userWallets, userSessions } from "../../db/schema/identidade.js";
import { pokerRooms, pokerSessions } from "../../db/schema/poker.js";
import { setupDb } from "./helpers.js";
import {
  acao,
  configurarMesa,
  criarMesa,
  entrarMesa,
  limparMesas,
  processarTimers,
  sairMesa,
  snapshot,
} from "../src/modules/poker/table.js";
import { act, createTable, potTotal, startHand } from "../src/lib/poker/engine.js";
import { comprarEntrada } from "../src/modules/poker/service.js";
import { resetarLimites } from "../src/lib/rate-limit.js";

/**
 * Fase 1 da mesa online: o servidor é a autoridade da mão. A unidade usa o
 * gerenciador em memória com relógio injetado e sessão stub; a parte de banco
 * usa PGlite (baseline+migrations) e HTTP real do router de poker.
 */

const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-cccc-cccc-cccccccccccc";

describe("mesa online — unidade (relógio injetado)", () => {
  let relogio = 1_000_000;
  const sessoes = new Map<string, { id: string; buyIn: number }>();

  const deputar = async (mesaId: string, jogadores: [string, number][]) => {
    criarMesa({ id: mesaId, sb: 10, bb: 20, seats: 6 });
    for (const [userId, buyIn] of jogadores) {
      sessoes.set(`${mesaId}:${userId}`, { id: `s-${userId.slice(0, 4)}`, buyIn });
      await entrarMesa(mesaId, userId, { nome: `Nome ${userId.slice(0, 1)}` });
    }
  };

  /** Quem está no assento do ator, olhando o estado como cada jogador. */
  const daVez = (mesaId: string, usuarios: string[]): string => {
    const comoA = snapshot(mesaId, usuarios[0]);
    assert(comoA);
    const dono = usuarios.find((userId) => {
      const proprio = snapshot(mesaId, userId);
      return Boolean(proprio && proprio.seats[comoA.actor]?.voce);
    });
    assert(dono, "ator sem jogador correspondente");
    return dono;
  };

  const assentoDeJogador = (mesaId: string, userId: string): number => {
    const proprio = snapshot(mesaId, userId);
    assert(proprio);
    return proprio.seats.findIndex((seat) => seat.voce);
  };

  beforeEach(() => {
    limparMesas();
    relogio = 1_000_000;
    sessoes.clear();
    configurarMesa({
      relogio: () => relogio,
      timersAutomaticos: false,
      buscarSessao: (mesaId, userId) => sessoes.get(`${mesaId}:${userId}`) ?? null,
    });
  });

  after(() => limparMesas());

  test("sentar exige sessão aberta; sozinho não há mão; sair libera a vaga", async () => {
    criarMesa({ id: "t1", sb: 10, bb: 20, seats: 3 });

    await assert.rejects(() => entrarMesa("t1", A), /sessao_nao_encontrada/);

    sessoes.set(`t1:${A}`, { id: "sa", buyIn: 2000 });
    const entrada = await entrarMesa("t1", A, { nome: "Ana" });
    assert.equal(entrada.seat, 0);
    assert.equal(entrada.stack, 2000);

    const sozinho = snapshot("t1", A);
    assert(sozinho);
    assert.equal(sozinho.street, "complete");
    assert.equal(sozinho.turnEndsAt, null);
    assert.equal(sozinho.seats[0].voce, true);
    assert.equal(sozinho.seats[0].name, "Ana");

    // Sem mão rolando, sair libera a vaga na hora.
    assert.equal(sairMesa("t1", A), true);
    assert.equal(snapshot("t1", A)!.seats[0].vazio, true);

    await entrarMesa("t1", A, { nome: "Ana" });
    sessoes.set(`t1:${B}`, { id: "sb", buyIn: 2000 });
    await entrarMesa("t1", B, { nome: "Bia" });

    const comDois = snapshot("t1", A);
    assert(comDois);
    assert.equal(comDois.street, "preflop");
    assert.equal(comDois.handNo, 1);
    assert.equal(comDois.turnEndsAt, relogio + 30_000);

    // C senta no meio da mão 1 e pede para sair: folda agora, vaga só no fim.
    sessoes.set(`t1:${C}`, { id: "sc", buyIn: 2000 });
    await entrarMesa("t1", C, { nome: "Caio" });
    const antesDeSair = snapshot("t1", A);
    assert(antesDeSair);
    assert.equal(sairMesa("t1", C), true);
    const comFold = snapshot("t1", A);
    assert(comFold);
    assert.equal(comFold.seats[2].folded, true, "sair no meio da mão folda");
    assert.equal(comFold.seats[2].vazio, false);
    assert.equal(comFold.street, "preflop");
    assert.equal(comFold.actor, antesDeSair.actor, "quem sai fora da vez não pula o ator da vez");

    // Fim da mão: a vaga de quem saiu é limpa.
    acao("t1", daVez("t1", [A, B, C]), { type: "fold" });
    const fim = snapshot("t1", A);
    assert(fim);
    assert.equal(fim.street, "complete");
    assert.equal(fim.seats[2].vazio, true);
  });

  test("poker_sit com seat: senta na vaga pedida, recusa ocupada/fora e troca fora da mão", async () => {
    criarMesa({ id: "tv", sb: 10, bb: 20, seats: 4 });
    sessoes.set(`tv:${A}`, { id: "sa", buyIn: 2000 });
    sessoes.set(`tv:${B}`, { id: "sb", buyIn: 2000 });

    // A escolhe a vaga 2 (não a primeira livre).
    const entradaA = await entrarMesa("tv", A, { nome: "Ana" }, 2);
    assert.equal(entradaA.seat, 2);
    const comoA = snapshot("tv", A);
    assert(comoA);
    assert.equal(comoA.seats[2].voce, true);
    assert.equal(comoA.seats[2].name, "Ana");
    assert.equal(comoA.seats[0].vazio, true, "a primeira vaga continua livre");
    assert.equal(comoA.street, "complete", "sozinho não abre mão");

    // Vaga de outro jogador e vaga inexistente/inteira são recusadas.
    await assert.rejects(() => entrarMesa("tv", B, { nome: "Bia" }, 2), /assento_ocupado/);
    await assert.rejects(() => entrarMesa("tv", B, { nome: "Bia" }, 4), /assento_invalido/);
    await assert.rejects(() => entrarMesa("tv", B, { nome: "Bia" }, -1), /assento_invalido/);
    await assert.rejects(() => entrarMesa("tv", B, { nome: "Bia" }, 1.5), /assento_invalido/);

    // B senta na vaga 1: com dois jogadores a mão começa.
    const entradaB = await entrarMesa("tv", B, { nome: "Bia" }, 1);
    assert.equal(entradaB.seat, 1);
    const emMao = snapshot("tv", A);
    assert(emMao);
    assert.equal(emMao.street, "preflop", "dois jogadores abrem a mão");
    assert.equal(emMao.seats[2].voce, true);

    // Trocar de vaga no meio da mão é recusado e não muda nada.
    await assert.rejects(() => entrarMesa("tv", A, undefined, 0), /mao_em_andamento/);
    const parada = snapshot("tv", A);
    assert(parada);
    assert.equal(parada.seats[2].voce, true, "assento não muda durante a mão");
    assert.equal(parada.seats[0].vazio, true);

    // Fim da mão: A troca para a vaga 0 levando o mesmo stack; a antiga esvazia.
    acao("tv", daVez("tv", [A, B]), { type: "fold" });
    const fim = snapshot("tv", A);
    assert(fim);
    assert.equal(fim.street, "complete");
    const stackAntes = fim.seats[2].stack;

    const movido = await entrarMesa("tv", A, undefined, 0);
    assert.equal(movido.seat, 0);
    assert.equal(movido.stack, stackAntes, "o stack vai junto na troca");
    const depois = snapshot("tv", A);
    assert(depois);
    assert.equal(depois.seats[0].voce, true);
    assert.equal(depois.seats[0].stack, stackAntes);
    assert.equal(depois.seats[0].name, "Ana", "identidade preservada na troca");
    assert.equal(depois.seats[2].vazio, true, "vaga antiga liberada");
    assert.equal(depois.handNo, fim.handNo, "troca não inicia mão nova");
  });

  test("poker_sit sem seat continua sentando na primeira vaga livre", async () => {
    await deputar("ts", [[A, 2000], [B, 2000]]);
    const comoA = snapshot("ts", A);
    assert(comoA);
    assert.equal(comoA.seats[0].voce, true, "cliente antigo segue na vaga 0");
    const comoB = snapshot("ts", B);
    assert(comoB);
    assert.equal(comoB.seats[1].voce, true, "próxima vaga livre");
  });

  test("ação fora da vez é recusada; ação válida muda o turno e renova turnEndsAt", async () => {
    await deputar("t2", [[A, 2000], [B, 2000]]);
    const inicio = snapshot("t2", A);
    assert(inicio);
    assert.equal(inicio.street, "preflop");
    const vezDe = inicio.seats[inicio.actor].voce ? A : B;
    const outro = vezDe === A ? B : A;

    assert.throws(() => acao("t2", outro, { type: "fold" }), /fora_da_vez/);
    assert.throws(() => acao("t2", outro, { type: "check" }), /fora_da_vez/);
    // Jogador que não está sentado não age.
    assert.throws(() => acao("t2", C, { type: "fold" }), /nao_sentado/);

    relogio += 1_000;
    const antes = inicio.turnEndsAt!;
    acao("t2", vezDe, inicio.toCall > 0 ? { type: "call" } : { type: "check" });

    const depois = snapshot("t2", A);
    assert(depois);
    assert.equal(depois.seats[inicio.actor].hasActed, true);
    assert.notEqual(depois.actor, inicio.actor);
    assert.equal(depois.turnEndsAt, antes + 1_000, "o servidor renova o prazo no novo turno");

    // Raise abaixo do mínimo é recusado sem derrubar nada.
    const vez2 = depois.seats[depois.actor].voce ? A : B;
    assert.throws(() => acao("t2", vez2, { type: "raise", amount: 5 }), /valor_invalido/);
    // Check não é de graça para quem está devendo o call.
    if (depois.toCall > 0) {
      assert.throws(() => acao("t2", vez2, { type: "check" }), /acao_invalida/);
    }
  });

  test("prazo vencido: servidor faz check de graça e folda quando há aposta", async () => {
    await deputar("t3", [[A, 2000], [B, 2000]]);
    const preflop = snapshot("t3", A);
    assert(preflop);
    assert(preflop.turnEndsAt !== null);

    // Primeiro turno do heads-up não deve nada: prazo vencido → check.
    relogio = preflop.turnEndsAt;
    processarTimers("t3");

    const aposCheck = snapshot("t3", A);
    assert(aposCheck);
    assert.equal(aposCheck.seats[preflop.actor].folded, false, "de graça o prazo aplica check");
    assert.equal(aposCheck.seats[preflop.actor].hasActed, true);
    assert.equal(aposCheck.toCall, 10, "agora o outro lado deve o call");
    assert.equal(aposCheck.turnEndsAt, relogio + 30_000);

    // Segundo turno devendo o call: prazo vencido → fold e mão encerrada.
    relogio = aposCheck.turnEndsAt!;
    processarTimers("t3");

    const aposFold = snapshot("t3", A);
    assert(aposFold);
    assert.equal(aposFold.seats[aposCheck.actor].folded, true, "devendo o call, o prazo folda");
    assert.equal(aposFold.street, "complete", "heads-up com fold encerra a mão");
    assert.equal(aposFold.turnEndsAt, null);
    assert.equal(aposFold.awards.length, 1);
    assert.equal(aposFold.awards[0].seatId, aposFold.seats[preflop.actor].id);
  });

  test("redação: ninguém recebe as cartas do outro, o deck não sai e o showdown revela só ativos", async () => {
    // A mão 1 abre com dois; C senta nela e entra na mão 2.
    await deputar("t5", [[A, 2000], [B, 2000]]);
    sessoes.set(`t5:${C}`, { id: "sc", buyIn: 2000 });
    await entrarMesa("t5", C, { nome: "Caio" });
    const usuarios = [A, B, C];
    acao("t5", daVez("t5", usuarios), { type: "fold" });
    relogio += 4_000;
    processarTimers("t5");

    const mao = snapshot("t5", A);
    assert(mao);
    assert.equal(mao.handNo, 2);
    assert.equal(mao.seats.filter((seat) => !seat.vazio).length, 3);
    assert.equal(mao.street, "preflop");

    const cartas = new Map<string, string[]>();
    for (const userId of usuarios) {
      const proprio = snapshot("t5", userId);
      assert(proprio);
      const assento = proprio.seats.findIndex((seat) => seat.voce);
      cartas.set(userId, proprio.seats[assento].cards.map((card) => card.id));
      assert.equal(cartas.get(userId)!.length, 2);
    }

    // Preflop: cada snapshot traz só as próprias cartas e o marcador do outro.
    const comoA = snapshot("t5", A);
    assert(comoA);
    for (const outro of [B, C]) {
      assert.deepEqual(comoA.seats[assentoDeJogador("t5", outro)].cards, []);
      assert.equal(comoA.seats[assentoDeJogador("t5", outro)].temCartas, true);
    }
    const textoPreflop = JSON.stringify(comoA);
    for (const outro of [B, C]) {
      for (const id of cartas.get(outro)!) {
        assert.equal(textoPreflop.includes(`"${id}"`), false, `carta ${id} de outro jogador vazou`);
      }
    }
    assert.equal("deck" in (comoA as any), false, "o baralho nunca sai do servidor");
    assert.equal(textoPreflop.includes('"deck"'), false);

    // Um folda; os outros dois vão até o showdown (call quando há aposta).
    const foldado = daVez("t5", usuarios);
    acao("t5", foldado, { type: "fold" });
    let guarda = 0;
    while (guarda++ < 20) {
      const atual = snapshot("t5", A);
      assert(atual);
      if (atual.street === "complete" || atual.showdown) break;
      acao("t5", daVez("t5", usuarios), { type: atual.toCall > 0 ? "call" : "check" });
    }

    const showdown = snapshot("t5", A);
    assert(showdown);
    assert.equal(showdown.showdown, true);
    assert.equal(showdown.board.length, 5);

    const assentoFoldado = assentoDeJogador("t5", foldado);
    assert.deepEqual(showdown.seats[assentoFoldado].cards, [], "quem foldou nunca revela");
    assert.equal(showdown.seats[assentoFoldado].temCartas, true);
    for (const ativo of usuarios.filter((userId) => userId !== foldado)) {
      const assento = assentoDeJogador("t5", ativo);
      assert.deepEqual(
        showdown.seats[assento].cards.map((card) => card.id).sort(),
        cartas.get(ativo)!.slice().sort(),
        "ativo no fim revela a mão",
      );
    }

    const textoShowdown = JSON.stringify(showdown);
    for (const id of cartas.get(foldado)!) {
      assert.equal(textoShowdown.includes(`"${id}"`), false, `carta foldada ${id} vazou`);
    }
    assert.equal(textoShowdown.includes('"deck"'), false);
  });

  test("side pot do motor copiado continua correto", () => {
    const base = createTable({
      heroName: "Ana",
      stack: 100,
      sb: 5,
      bb: 10,
      bots: [
        { name: "Bia", avatar: "B", tint: "#000", style: "balanced" },
        { name: "Caio", avatar: "C", tint: "#111", style: "balanced" },
      ],
    });
    base.seats[0].stack = 100;
    base.seats[1].stack = 50;
    base.seats[2].stack = 200;

    let estado = startHand(base);
    let guarda = 0;
    while (estado.street !== "complete" && estado.actor >= 0 && guarda++ < 10) {
      estado = act(estado, { type: "allin" });
    }

    assert.equal(estado.street, "complete");
    assert.equal(potTotal(estado), 350, "100 + 50 + 200 apostados");
    const premiado = estado.awards.reduce((soma, award) => soma + award.amount, 0);
    assert.equal(premiado, 350, "todo o pote é distribuído");
    // Side pots: ninguém leva fichas que não cobriu. Quem apostou 50 disputa no
    // máximo 50 × 3 = 150; quem apostou 100, no máximo 150 + 50 × 2 = 250.
    const porAssento = new Map(estado.awards.map((award) => [award.seatId, award.amount]));
    assert((porAssento.get("bot-0") ?? 0) <= 150);
    assert((porAssento.get("hero") ?? 0) <= 250);
    for (const award of estado.awards) {
      assert(estado.seats.some((seat) => seat.id === award.seatId));
      assert(award.amount > 0);
    }
  });
});

describe("mesas online — HTTP (/tables) e sessão no banco", () => {
  let ctx: Awaited<ReturnType<typeof setupDb>>;
  let server: Server;
  let base = "";
  let pool: any;

  async function request(method: string, route: string, body?: any, userId?: string) {
    const res = await fetch(base + route, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(userId ? { Authorization: `Bearer ${userId}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as any };
  }

  /** Fetch real: o stub só intercepta o endpoint interno do realtime. */
  const fetchOriginal = globalThis.fetch;

  function respostaJson(corpo: unknown, status = 200): Response {
    return new Response(JSON.stringify(corpo), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  /**
   * Substitui o fetch global apenas para `/internal/poker/state`; as chamadas
   * do próprio teste (HTTP local) seguem no fetch real. Restaurar no finally.
   */
  function stubEstadoRealtime(
    responder: () => Response | Promise<Response>,
    consultadas?: string[],
  ): void {
    globalThis.fetch = (async (entrada: any, init?: any) => {
      const url = String(entrada);
      if (url.includes("/internal/poker/state")) {
        consultadas?.push(url);
        return responder();
      }
      return fetchOriginal(entrada, init);
    }) as typeof fetch;
  }

  before(async () => {
    ctx = await setupDb();
    for (const id of [A, B]) {
      await ctx.db.insert(users).values({
        id,
        email: `${id}@test.invalid`,
        displayName: id === A ? "Ana" : "Bia",
      });
      await ctx.db.insert(userWallets).values({ userId: id, mc: 5000 });
      await ctx.db.insert(userSessions).values({
        userId: id,
        sessionToken: id,
        expires: new Date(Date.now() + 60_000),
      });
    }
    // Criar mesa é restrito a admin/proprietário nesta fase (A é o dono).
    await ctx.db.insert(userRoles).values({ userId: A, role: "proprietario" });

    const runtime = await import("../src/db.js");
    pool = runtime.pool;
    mock.method(runtime.db, "select", (...args: any[]) => (ctx.db.select as any)(...args));
    mock.method(runtime.db, "transaction", (fn: any) => ctx.db.transaction(fn));
    for (const name of ["connect", "query"] as const) {
      mock.method(pool, name, () => {
        throw new Error("Banco externo proibido");
      });
    }

    // A sessão enviada ao assento vem do PGlite real, não de stub.
    limparMesas();
    configurarMesa({
      timersAutomaticos: false,
      buscarSessao: async (mesaId, userId) => {
        const [sessao] = await ctx.db
          .select({ id: pokerSessions.id, buyIn: pokerSessions.buyIn })
          .from(pokerSessions)
          .where(and(
            eq(pokerSessions.userId, userId),
            eq(pokerSessions.roomId, mesaId),
            eq(pokerSessions.status, "open"),
          ))
          .limit(1);
        return sessao ?? null;
      },
    });

    // A URL do realtime é lida no carregamento do router; fixa antes do import.
    process.env.POKER_REALTIME_URL = "http://realtime.internal:3001";
    const { pokerRouter } = await import("../src/modules/poker/routes.js");
    const app = express();
    app.use(express.json());
    app.use("/api/poker", pokerRouter);
    server = await new Promise<Server>((resolve) => {
      const running = app.listen(0, "127.0.0.1", () => resolve(running));
    });
    const address = server.address();
    assert(address && typeof address !== "string");
    base = `http://127.0.0.1:${address.port}/api/poker`;
  });

  after(async () => {
    limparMesas();
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    }
    mock.restoreAll();
    await pool?.end();
    await ctx?.client.close();
  });

  test("POST /tables exige sessão e valida blinds/lugares", async () => {
    assert.equal((await request("POST", "/tables", { sb: 10, bb: 20, seats: 6 })).status, 401);
    // Bia não é admin/proprietária: criar mesa é restrito nesta fase.
    assert.equal((await request("POST", "/tables", { sb: 10, bb: 20, seats: 6 }, B)).status, 403);

    for (const corpo of [
      { sb: 7, bb: 13, seats: 6 },
      { sb: "10", bb: 20, seats: 6 },
      { sb: 10, bb: 20, seats: 7 },
      { sb: 10, bb: 20, seats: 2.5 },
    ]) {
      const resposta = await request("POST", "/tables", corpo, A);
      assert.equal(resposta.status, 400, JSON.stringify(corpo));
      assert.equal(resposta.body.ok, false);
    }
    assert.equal((await ctx.db.select().from(pokerRooms)).length, 0);
  });

  test("POST /tables cria sala pública jogável e GET /tables mostra ocupação real", async () => {
    const criada = await request("POST", "/tables", { sb: 10, bb: 20, seats: 6 }, A);
    assert.equal(criada.status, 200);
    assert.equal(criada.body.ok, true);
    const tableId = criada.body.tableId;
    assert.match(tableId, /^[0-9a-f-]{36}$/);

    const [sala] = await ctx.db.select().from(pokerRooms).where(eq(pokerRooms.id, tableId));
    assert.equal(sala.ownerId, A);
    assert.equal(sala.sb, 10);
    assert.equal(sala.bb, 20);
    assert.equal(sala.seats, 6);
    assert.equal(sala.buyIn, 2000, "buy-in calculado pelo servidor");
    assert.equal(sala.isPrivate, false);
    assert.equal(sala.status, "open");

    const lobby = await request("GET", "/tables", undefined, B);
    assert.equal(lobby.status, 200);
    const tabela = lobby.body.tables.find((t: any) => t.id === tableId);
    assert(tabela);
    assert.deepEqual(
      Object.keys(tabela).sort(),
      ["id", "name", "sb", "bb", "buyIn", "seats", "ocupados", "status"].sort(),
    );
    assert.equal(tabela.ocupados, 0);
    assert.equal(tabela.status, "open");

    // Sem sessão aberta não senta, mesmo com a mesa já em memória.
    await assert.rejects(() => entrarMesa(tableId, B), /sessao_nao_encontrada/);

    // O buy-in existente abre a sessão; aí a ocupação e o assento aparecem.
    const entrada = await comprarEntrada(ctx.db, B, { roomId: tableId, buyIn: 2000 });
    const comSessao = (await request("GET", "/tables", undefined, B)).body.tables
      .find((t: any) => t.id === tableId);
    assert.equal(comSessao.ocupados, 1);

    const assento = await entrarMesa(tableId, B, { nome: "Bia" });
    assert.equal(assento.stack, 2000);
    const [sessao] = await ctx.db.select().from(pokerSessions)
      .where(eq(pokerSessions.id, entrada.sessionId));
    assert.equal(sessao.status, "open");
    assert.equal(sessao.roomId, tableId);

    const estado = snapshot(tableId, B);
    assert(estado);
    assert.equal(estado.seats[0].voce, true);
    assert.equal(estado.seats[0].stack, 2000);
    assert.equal("deck" in (estado as any), false);
    assert.equal(estado.street, "complete", "um jogador só não abre mão");
  });

  test("GET /tables/:id/state faz proxy do realtime e redige como o WS", async () => {
    const criada = await request("POST", "/tables", { sb: 10, bb: 20, seats: 6 }, A);
    assert.equal(criada.status, 200);
    const tableId = criada.body.tableId;

    // Dois jogadores com sessão aberta: a mão começa e as cartas fechadas existem.
    for (const [userId, nome] of [[A, "Ana"], [B, "Bia"]] as const) {
      await comprarEntrada(ctx.db, userId, { roomId: tableId, buyIn: 2000 });
      await entrarMesa(tableId, userId, { nome });
    }
    const mao = snapshot(tableId, A);
    assert(mao);
    assert.equal(mao.handNo, 1, "a mesa abriu a mão");
    assert.equal(mao.seats.filter((seat) => seat.temCartas).length, 2);

    const consultadas: string[] = [];
    try {
      // O processo realtime devolve o snapshot redigido; a rota só repassa.
      stubEstadoRealtime(() => {
        return respostaJson({ state: snapshot(tableId, A) });
      }, consultadas);

      // O payload REST é o MESMO snapshot redigido do `/ws/poker`
      // (JSON: chaves `undefined` somem no transporte).
      const comoA = await request("GET", `/tables/${tableId}/state`, undefined, A);
      assert.equal(comoA.status, 200);
      assert.deepEqual(comoA.body.state, JSON.parse(JSON.stringify(snapshot(tableId, A))));
      assert.equal(comoA.body.state.tableId, tableId);
      assert(consultadas.some((url) => url.includes(`/internal/poker/state?table=${tableId}`)));

      // Carta fechada do outro assento não sai para quem não é o dono.
      const assentoB = comoA.body.state.seats.find((seat: any) => seat.name === "Bia");
      assert(assentoB);
      assert.deepEqual(assentoB.cards, []);
      assert.equal(assentoB.temCartas, true);
      assert.equal(JSON.stringify(comoA.body.state).includes('"deck"'), false);

      // Sem sessão = espectador: mesma redação anônima do WS, ninguém é `voce`.
      stubEstadoRealtime(() => respostaJson({ state: snapshot(tableId, "espectador") }));
      const espectador = await request("GET", `/tables/${tableId}/state`);
      assert.equal(espectador.status, 200);
      assert.deepEqual(
        espectador.body.state,
        JSON.parse(JSON.stringify(snapshot(tableId, "espectador"))),
      );
      assert.equal(espectador.body.state.seats.some((seat: any) => seat.voce), false);
      assert(espectador.body.state.seats.every((seat: any) => seat.cards.length === 0));

      // 404 do realtime (mesa não existe/fechou) é repassado como 404.
      stubEstadoRealtime(() => respostaJson({ ok: false, erro: "mesa_nao_encontrada" }, 404));
      const inexistente = await request(
        "GET",
        "/tables/00000000-0000-4000-8000-000000000000/state",
      );
      assert.equal(inexistente.status, 404);
      assert.equal(inexistente.body.erro, "mesa_nao_encontrada");
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  test("GET /tables/:id/state cai no snapshot local se o realtime não responde", async () => {
    const localId = "t-local-fallback";
    criarMesa({ id: localId, sb: 10, bb: 20, seats: 3 });

    try {
      // Rede/timeout: o proxy não recebe resposta e usa o registro do app.
      stubEstadoRealtime(() => {
        throw new TypeError("fetch failed");
      });
      const resposta = await request("GET", `/tables/${localId}/state`);
      assert.equal(resposta.status, 200);
      assert.equal(resposta.body.state.tableId, localId);

      // Sem mesa local e sem realtime: 503 estado_indisponivel (não 404).
      const semMesa = await request("GET", "/tables/t-sem-mesa/state");
      assert.equal(semMesa.status, 503);
      assert.equal(semMesa.body.erro, "estado_indisponivel");
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  test("GET /tables/:id/state em produção não serve a mesa local vazia (503)", async () => {
    const anterior = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      stubEstadoRealtime(() => {
        throw new TypeError("fetch failed");
      });
      const resposta = await request("GET", "/tables/t-local-fallback/state");
      assert.equal(resposta.status, 503);
      assert.equal(resposta.body.erro, "estado_indisponivel");
    } finally {
      if (anterior === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = anterior;
      globalThis.fetch = fetchOriginal;
    }
  });

  test("GET /tables/:id/state responde 429 acima de 30 leituras por minuto", async () => {
    resetarLimites();
    try {
      stubEstadoRealtime(() =>
        respostaJson({ state: { tableId: "t-local-fallback", seats: [], handNo: 1 } }),
      );

      let ultima = 0;
      let corpo: any = null;
      for (let i = 0; i < 31; i += 1) {
        const resposta = await request("GET", "/tables/t-local-fallback/state");
        ultima = resposta.status;
        corpo = resposta.body;
      }
      assert.equal(ultima, 429);
      assert.equal(corpo.erro, "rate_limited");
    } finally {
      globalThis.fetch = fetchOriginal;
      resetarLimites();
    }
  });
});
