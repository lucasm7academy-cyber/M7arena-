import { Router } from "express";
import { eq } from "drizzle-orm";
import { db } from "../../db.js";
import { getAuthUser } from "../../lib/content.js";
import { chavePorIp, consumir } from "../../lib/rate-limit.js";
import { userRoles } from "../../../../db/schema/identidade.js";
import { ErroPoker, comprarEntrada, fecharMesa, listarMesas, criarMesa, criarMesaOnline, listarMesasOnline } from "./service.js";
import { criarMesa as registrarMesaEmMemoria, snapshot } from "./table.js";

export const pokerRouter = Router();

/** Polling de segurança da mesa: 30 leituras por minuto por IP. */
const LIMITE_ESTADO = { janelaMs: 60 * 1000, max: 30 };
/** Destinatário sem sessão: a mesma redação anônima do `/ws/poker`. */
const ESPECTADOR = "espectador";

pokerRouter.get("/rooms", async (req, res) => {
  try {
    const user = await getAuthUser(req);
    return res.json({ rooms: await listarMesas(db, user?.id) });
  } catch (error: any) {
    return responderErro(res, error);
  }
});

pokerRouter.post("/rooms", async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) {
      return res.status(401).json({ ok: false, erro: "nao_autenticado", error: "nao_autenticado" });
    }
    const room = await db.transaction((tx) => criarMesa(tx, user.id, req.body ?? {}));
    return res.json({ ok: true, room });
  } catch (error: any) {
    return responderErro(res, error);
  }
});

function responderErro(res: any, error: any) {
  if (error instanceof ErroPoker) {
    return res.status(error.status).json({ ok: false, erro: error.code, error: error.code });
  }
  return res.status(500).json({ ok: false, erro: "erro_interno", error: error?.message || "erro_interno" });
}

// GET /api/poker/tables — mesas online abertas (lobby). Público, como /rooms.
pokerRouter.get("/tables", async (_req, res) => {
  try {
    return res.json({ tables: await listarMesasOnline(db) });
  } catch (error: any) {
    return responderErro(res, error);
  }
});

// GET /api/poker/tables/:id/state — polling de segurança da mesa online.
// Devolve a MESMA redação do `poker_state` (`snapshot` + `redigirEstado`), sem
// cache: o cliente usa quando o socket está mudo/caído. Sem sessão = espectador
// (nenhuma carta fechada). Público, com teto por IP para não virar enxurrada.
pokerRouter.get("/tables/:id/state", async (req, res) => {
  const limite = consumir(`poker:estado:${chavePorIp(req)}`, LIMITE_ESTADO);
  if (!limite.permitido) {
    res.setHeader("Retry-After", String(limite.esperarSegundos));
    return res.status(429).json({ ok: false, erro: "rate_limited", error: "rate_limited" });
  }
  try {
    const user = await getAuthUser(req);
    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!id || id.length > 40) throw new ErroPoker("mesa_nao_encontrada", 404);
    const state = snapshot(id, user?.id ?? ESPECTADOR);
    if (!state) throw new ErroPoker("mesa_nao_encontrada", 404);
    res.setHeader("Cache-Control", "no-store");
    return res.json({ state });
  } catch (error: any) {
    return responderErro(res, error);
  }
});

// POST /api/poker/tables — autenticado e RESTRITO a admin/proprietário nesta
// fase: a mesa online ainda não está liberada para a comunidade. Cria a sala
// persistida (o processo do realtime materializa o estado em memória ao
// primeiro `poker_subscribe`). Buy-in continua sendo o POST /buyin.
pokerRouter.post("/tables", async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) {
      return res.status(401).json({ ok: false, erro: "nao_autenticado", error: "nao_autenticado" });
    }
    const roles = await db.select().from(userRoles).where(eq(userRoles.userId, user.id));
    const podeCriar = roles.some((r) => r.role === "admin" || r.role === "proprietario");
    if (!podeCriar) {
      return res.status(403).json({ ok: false, erro: "somente_admin", error: "somente_admin" });
    }
    const mesa = await db.transaction((tx) => criarMesaOnline(tx, user.id, req.body ?? {}));
    registrarMesaEmMemoria({ id: mesa.id, sb: mesa.sb, bb: mesa.bb, seats: mesa.seats });
    return res.json({ ok: true, tableId: mesa.id });
  } catch (error: any) {
    return responderErro(res, error);
  }
});

// POST /api/poker/buyin — autenticado. Debita EA (nunca MC) e abre a sessão.
pokerRouter.post("/buyin", async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) {
      return res.status(401).json({ ok: false, erro: "nao_autenticado", error: "nao_autenticado" });
    }
    const resultado = await db.transaction((tx) => comprarEntrada(tx, user.id, req.body ?? {}));
    return res.json({ ok: true, sessionId: resultado.sessionId, ea: resultado.ea });
  } catch (error: any) {
    return responderErro(res, error);
  }
});

// POST /api/poker/cashout — autenticado. Credita o stack e fecha a sessão; a
// segunda chamada na mesma sessão recebe 400 sessao_encerrada sem creditar.
pokerRouter.post("/cashout", async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) {
      return res.status(401).json({ ok: false, erro: "nao_autenticado", error: "nao_autenticado" });
    }
    const resultado = await db.transaction((tx) => fecharMesa(tx, user.id, req.body ?? {}));
    return res.json({ ok: true, ea: resultado.ea, payout: resultado.payout });
  } catch (error: any) {
    return responderErro(res, error);
  }
});
