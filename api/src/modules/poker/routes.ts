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

/**
 * Processo do realtime (compose: serviço `realtime`, porta 3001 interna). É lá
 * que a mesa vive em memória; a API não tem a mão para servir sozinha.
 */
const POKER_REALTIME_URL = (process.env.POKER_REALTIME_URL ?? "http://realtime:3001").replace(/\/+$/, "");
const ESTADO_TIMEOUT_MS = 2_000;

const MESA_NAO_ENCONTRADA = {
  ok: false,
  erro: "mesa_nao_encontrada",
  error: "mesa_nao_encontrada",
};
const ESTADO_INDISPONIVEL = {
  ok: false,
  erro: "estado_indisponivel",
  error: "estado_indisponivel",
};

interface RespostaEstadoMesa {
  status: number;
  body: unknown;
}

/**
 * Pede o estado redigido ao realtime. `null` = transporte falhou
 * (rede/timeout), caso em que o chamador tenta o registro local.
 */
async function consultarEstadoNoRealtime(
  tableId: string,
  cookie?: string,
): Promise<RespostaEstadoMesa | null> {
  let resposta: Response;
  try {
    resposta = await fetch(
      `${POKER_REALTIME_URL}/internal/poker/state?table=${encodeURIComponent(tableId)}`,
      {
        headers: { cookie: cookie ?? "" },
        signal: AbortSignal.timeout(ESTADO_TIMEOUT_MS),
      },
    );
  } catch {
    return null;
  }

  if (resposta.status === 200) {
    const corpo: any = await resposta.json().catch(() => null);
    if (corpo && typeof corpo === "object" && corpo.state) {
      return { status: 200, body: { state: corpo.state } };
    }
    return { status: 503, body: ESTADO_INDISPONIVEL };
  }
  if (resposta.status === 404) return { status: 404, body: MESA_NAO_ENCONTRADA };
  if (resposta.status === 400) {
    return { status: 400, body: { ok: false, erro: "mesa_invalida", error: "mesa_invalida" } };
  }
  return { status: 503, body: ESTADO_INDISPONIVEL };
}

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
// O estado autoritativo vive na memória do processo REALTIME; esta rota faz
// proxy para o endpoint interno dele (`/internal/poker/state`) e repassa a
// redação pronta (`snapshot` + `redigirEstado`), sem cache. Sem sessão =
// espectador (nenhuma carta fechada). Público, com teto por IP.
pokerRouter.get("/tables/:id/state", async (req, res) => {
  const limite = consumir(`poker:estado:${chavePorIp(req)}`, LIMITE_ESTADO);
  if (!limite.permitido) {
    res.setHeader("Retry-After", String(limite.esperarSegundos));
    return res.status(429).json({ ok: false, erro: "rate_limited", error: "rate_limited" });
  }
  try {
    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!id || id.length > 40) throw new ErroPoker("mesa_nao_encontrada", 404);

    // Caminho normal em produção: quem tem a mão responde.
    const remoto = await consultarEstadoNoRealtime(id, req.headers.cookie);
    if (remoto) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(remoto.status).json(remoto.body);
    }

    // Fallback local: só fora de produção (dev/teste sem realtime). Em produção
    // o registro do app é a mesa vazia do POST /tables; servi-la sobrescreveria
    // o estado da tela. Realtime fora = 503 e o cliente mantém o que já tem.
    if (process.env.NODE_ENV === "production") {
      return res.status(503).json(ESTADO_INDISPONIVEL);
    }
    const user = await getAuthUser(req);
    const state = snapshot(id, user?.id ?? ESPECTADOR);
    if (!state) return res.status(503).json(ESTADO_INDISPONIVEL);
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
    return res.json({ ok: true, sessionId: resultado.sessionId, saldo: resultado.saldo });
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
    return res.json({ ok: true, saldo: resultado.saldo, payout: resultado.payout });
  } catch (error: any) {
    return responderErro(res, error);
  }
});
