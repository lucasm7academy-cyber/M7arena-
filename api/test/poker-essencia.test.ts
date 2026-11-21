import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { users, userWallets } from "../../db/schema/identidade.js";
import { walletTransactions } from "../../db/schema/economia.js";
import { pokerSessions } from "../../db/schema/poker.js";
import { setupDb } from "./helpers.js";
import { ErroPoker, comprarEntrada, fecharMesa } from "../src/modules/poker/service.js";

const folder = fileURLToPath(new URL("../../db/migrations/", import.meta.url));

/** SQL de uma migration incremental pelo prefixo (`0003_`, …). */
function sqlDaMigration(prefixo: string): string {
  const nome = fs.readdirSync(folder).find((n) => n.startsWith(prefixo) && n.endsWith(".sql"));
  if (!nome) throw new Error(`Migration ${prefixo} não encontrada`);
  return fs.readFileSync(path.join(folder, nome), "utf8");
}

const U1 = "11111111-1111-1111-1111-111111111111";
const U2 = "22222222-2222-2222-2222-222222222222";
const U3 = "33333333-3333-3333-3333-333333333333";
const U4 = "44444444-4444-4444-4444-444444444444";
const U5 = "55555555-5555-5555-5555-555555555555";
const U6 = "66666666-6666-6666-6666-666666666666";

async function criarJogador(db: any, id: string, mc: number) {
  await db.insert(users).values({ id, email: id + "@x.com", displayName: "Jogador " + id.slice(0, 2) });
  await db.insert(userWallets).values({ userId: id, mc });
}

describe("moeda única e mesa de poker", () => {
  let ctx: any;
  before(async () => {
    ctx = await setupDb();
  });
  after(async () => {
    await ctx.client.close();
  });

  test("0003 funde a EA histórica em mc, remove a coluna e preserva o ledger", async () => {
    const client = new PGlite();
    try {
      // Estado anterior ao incremento (banco existente com EA).
      for (const prefixo of ["0000_", "0001_", "0002_"]) await client.exec(sqlDaMigration(prefixo));
      await client.exec(
        `INSERT INTO users (id, email, display_name) VALUES ('${U1}', 'legado@x.com', 'Legado')`,
      );
      await client.exec(
        `INSERT INTO user_wallets (user_id, mc, ea) VALUES ('${U1}', 700, 300)`,
      );
      await client.exec(
        `INSERT INTO wallet_transactions (user_id, currency, amount, kind, ref_type, ref_id, balance_after)
         VALUES ('${U1}', 'ea', 2000, 'poker_grant', 'poker_grant', 'grant_inicial_2000_ea', 2000)`,
      );

      await client.exec(sqlDaMigration("0003_"));

      const [carteira] = (
        await client.query(`SELECT mc FROM user_wallets WHERE user_id = '${U1}'`)
      ).rows as any[];
      assert.equal(carteira.mc, 1000, "EA entrou uma única vez no saldo do site");

      const colunas = (
        await client.query(
          `SELECT column_name FROM information_schema.columns
            WHERE table_name = 'user_wallets' AND column_name = 'ea'`,
        )
      ).rows;
      assert.equal(colunas.length, 0, "coluna ea removida");

      const [lancamento] = (
        await client.query(
          `SELECT currency, amount, balance_after FROM wallet_transactions WHERE user_id = '${U1}'`,
        )
      ).rows as any[];
      assert.deepEqual(
        { currency: lancamento.currency, amount: lancamento.amount, balanceAfter: lancamento.balance_after },
        { currency: "ea", amount: 2000, balanceAfter: 2000 },
        "histórico do ledger não é reescrito",
      );

      // O índice do grant não depende mais da moeda: segundo `poker_grant`
      // (agora em mc) para o mesmo jogador é recusado.
      await assert.rejects(() =>
        client.exec(
          `INSERT INTO wallet_transactions (user_id, currency, amount, kind, ref_type, ref_id, balance_after)
           VALUES ('${U1}', 'mc', 1, 'poker_grant', 'poker_grant', 'outro_grant', 1001)`,
        ),
      );
    } finally {
      await client.close();
    }
  });

  test("buy-in debita o saldo do site (mc), grava ledger em mc e abre sessão", async () => {
    const db = ctx.db;
    await criarJogador(db, U3, 9000);

    const resultado = await comprarEntrada(db, U3, { roomId: "m7", buyIn: 2000 });
    assert.equal(resultado.saldo, 7000);

    const [sessao] = await db.select().from(pokerSessions).where(eq(pokerSessions.id, resultado.sessionId));
    assert.equal(sessao.userId, U3);
    assert.equal(sessao.roomId, "m7");
    assert.equal(sessao.buyIn, 2000);
    assert.equal(sessao.status, "open");
    assert.equal(sessao.payout, 0);

    const [lancamento] = await db
      .select()
      .from(walletTransactions)
      .where(and(eq(walletTransactions.userId, U3), eq(walletTransactions.kind, "poker_buyin")));
    assert.equal(lancamento.currency, "mc");
    assert.equal(lancamento.amount, -2000);
    assert.equal(lancamento.balanceAfter, 7000);
    assert.equal(lancamento.refId, resultado.sessionId);

    const [carteira] = await db.select().from(userWallets).where(eq(userWallets.userId, U3));
    assert.equal(carteira.mc, 7000);
    assert.equal(carteira.mcReservado, 0);
  });

  test("buy-in repetido reaproveita a sessão aberta e não debita duas vezes", async () => {
    const db = ctx.db;
    await criarJogador(db, U2, 5000);

    const primeiro = await comprarEntrada(db, U2, { roomId: "m7", buyIn: 2000 });
    assert.equal(primeiro.saldo, 3000);

    const segundo = await comprarEntrada(db, U2, { roomId: "m7", buyIn: 2000 });
    assert.equal(segundo.sessionId, primeiro.sessionId, "mesma sessão aberta");
    assert.equal(segundo.saldo, 3000, "não debita de novo");

    const sessoes = await db.select().from(pokerSessions).where(eq(pokerSessions.userId, U2));
    assert.equal(sessoes.length, 1);
    const ledger = await db
      .select()
      .from(walletTransactions)
      .where(and(eq(walletTransactions.userId, U2), eq(walletTransactions.kind, "poker_buyin")));
    assert.equal(ledger.length, 1, "um único lançamento de buy-in");
    const [carteira] = await db.select().from(userWallets).where(eq(userWallets.userId, U2));
    assert.equal(carteira.mc, 3000);
  });

  test("buy-in recusa saldo insuficiente, mesa fora da allowlist e valor divergente", async () => {
    const db = ctx.db;
    await criarJogador(db, U4, 100);

    await assert.rejects(
      () => comprarEntrada(db, U4, { roomId: "m7", buyIn: 2000 }),
      (erro: any) => erro instanceof ErroPoker && erro.code === "saldo_insuficiente",
    );
    await assert.rejects(
      () => comprarEntrada(db, U4, { roomId: "vip", buyIn: 2000 }),
      (erro: any) => erro instanceof ErroPoker && erro.code === "mesa_invalida",
    );
    await assert.rejects(
      () => comprarEntrada(db, U4, { roomId: "m7", buyIn: 500 }),
      (erro: any) => erro instanceof ErroPoker && erro.code === "valor_invalido",
    );

    const [carteira] = await db.select().from(userWallets).where(eq(userWallets.userId, U4));
    assert.equal(carteira.mc, 100);
    const sessoes = await db.select().from(pokerSessions).where(eq(pokerSessions.userId, U4));
    assert.equal(sessoes.length, 0);
  });

  test("cashout credita o stack uma vez, fecha a sessão e recusa a repetição", async () => {
    const db = ctx.db;
    await criarJogador(db, U5, 3000);

    const { sessionId } = await comprarEntrada(db, U5, { roomId: "m7", buyIn: 2000 });
    const caixa = await fecharMesa(db, U5, { sessionId, stack: 1750 });
    assert.equal(caixa.payout, 1750);
    assert.equal(caixa.saldo, 1000 + 1750);

    const [sessao] = await db.select().from(pokerSessions).where(eq(pokerSessions.id, sessionId));
    assert.equal(sessao.status, "closed");
    assert.equal(sessao.payout, 1750);
    assert.ok(sessao.closedAt instanceof Date);

    const [lancamento] = await db
      .select()
      .from(walletTransactions)
      .where(and(eq(walletTransactions.userId, U5), eq(walletTransactions.kind, "poker_cashout")));
    assert.equal(lancamento.currency, "mc");
    assert.equal(lancamento.amount, 1750);
    assert.equal(lancamento.balanceAfter, 2750);

    await assert.rejects(
      () => fecharMesa(db, U5, { sessionId, stack: 1750 }),
      (erro: any) => erro instanceof ErroPoker && erro.code === "sessao_encerrada",
    );

    const [carteiraFinal] = await db.select().from(userWallets).where(eq(userWallets.userId, U5));
    assert.equal(carteiraFinal.mc, 2750, "segunda chamada não credita de novo");
    const cashouts = await db
      .select()
      .from(walletTransactions)
      .where(and(eq(walletTransactions.userId, U5), eq(walletTransactions.kind, "poker_cashout")));
    assert.equal(cashouts.length, 1);
  });

  test("sessão órfã reembolsada devolve o buy-in ao saldo (mc) e fecha uma vez", async () => {
    const db = ctx.db;
    await criarJogador(db, U6, 5000);

    const aberta = await comprarEntrada(db, U6, { roomId: "m7", buyIn: 2000 });
    assert.equal(aberta.saldo, 3000);

    // Reembolso do assento que nunca virou mesa: o stack devolvido é o buy-in.
    const reembolso = await fecharMesa(db, U6, { sessionId: aberta.sessionId, stack: 2000 });
    assert.equal(reembolso.payout, 2000);
    assert.equal(reembolso.saldo, 5000);

    const [sessao] = await db.select().from(pokerSessions).where(eq(pokerSessions.id, aberta.sessionId));
    assert.equal(sessao.status, "closed");
    const [carteira] = await db.select().from(userWallets).where(eq(userWallets.userId, U6));
    assert.equal(carteira.mc, 5000, "saldo volta ao valor anterior ao buy-in");
  });

  test("cashout recusa sessão inexistente/de outro jogador e stack fora da faixa", async () => {
    const db = ctx.db;
    await criarJogador(db, U1, 2000);
    const { sessionId } = await comprarEntrada(db, U5, { roomId: "m7", buyIn: 2000 });

    await assert.rejects(
      () => fecharMesa(db, U1, { sessionId, stack: 500 }),
      (erro: any) => erro instanceof ErroPoker && erro.code === "sessao_nao_encontrada" && erro.status === 404,
    );
    await assert.rejects(
      () => fecharMesa(db, U5, { sessionId, stack: -1 }),
      (erro: any) => erro instanceof ErroPoker && erro.code === "dados_invalidos",
    );
    await assert.rejects(
      () => fecharMesa(db, U5, { sessionId: "nao-e-uuid", stack: 500 }),
      (erro: any) => erro instanceof ErroPoker && erro.code === "sessao_nao_encontrada",
    );

    const [sessao] = await db.select().from(pokerSessions).where(eq(pokerSessions.id, sessionId));
    assert.equal(sessao.status, "open", "nenhuma recusa fecha a sessão");
  });
});
