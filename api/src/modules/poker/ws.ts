/**
 * Protocolo WebSocket da mesa online (`/ws/poker`).
 *
 * O upgrade é roteado pelo [realtime](../../realtime/index.ts), que já validou
 * `Origin` e a sessão (`user_sessions`) antes de chamar `tratarUpgradePoker`.
 * Este módulo só cuida do jogo: assinatura da mesa, sentar, agir e sair.
 *
 * O socket é autenticado — não existe espectador anônimo aqui, porque o estado
 * de uma mesa carrega cartas fechadas e a autoridade é do servidor. Cada
 * mudança de mesa publica um `poker_state` REDIGIDO por jogador: o cliente
 * nunca recebe `deck` nem as cartas de outro assento.
 *
 * Limite de 10 mensagens por segundo por socket; ação ilegal devolve
 * `poker_error` sem derrubar a conexão.
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import { and, eq } from "drizzle-orm";
import { db } from "../../db.js";
import { pokerRooms } from "../../../../db/schema/poker.js";
import { users } from "../../../../db/schema/identidade.js";
import { ErroPoker } from "./service.js";
import {
  acao,
  criarMesa,
  definirPublicador,
  entrarMesa,
  sairMesa,
  snapshot,
} from "./table.js";

const MAX_MENSAGENS_POR_SEGUNDO = 10;
const MAX_PAYLOAD_BYTES = 8 * 1024;

const pokerWss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });

const socketUsuario = new Map<WebSocket, string | null>();
const socketMesa = new Map<WebSocket, string>();
const assinantes = new Map<string, Set<WebSocket>>();
const janelas = new Map<WebSocket, { inicio: number; contagem: number; avisado: boolean }>();

function enviar(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function erro(ws: WebSocket, code: string): void {
  enviar(ws, { t: "poker_error", erro: code });
}

// ── Publicação: uma redação por jogador, nunca o estado cru ───────────────
function enviarEstado(ws: WebSocket, mesaId: string, userId: string | null): void {
  // Espectador (sem sessão) recebe a mesma redação de um jogador anônimo:
  // nenhuma carta fechada, `voce: false` em todos os assentos.
  const state = snapshot(mesaId, userId ?? "espectador");
  if (state) enviar(ws, { t: "poker_state", state });
}

function publicarMesa(mesaId: string): void {
  const set = assinantes.get(mesaId);
  if (!set) return;
  for (const ws of set) {
    enviarEstado(ws, mesaId, socketUsuario.get(ws) ?? null);
  }
}

definirPublicador(publicarMesa);

// ── Handshake ─────────────────────────────────────────────────────────────
/** Chamado pelo realtime DEPOIS de validar Origin; `userId` nulo = espectador. */
export function tratarUpgradePoker(req: IncomingMessage, socket: Duplex, userId: string | null): void {
  pokerWss.handleUpgrade(req, socket, Buffer.alloc(0), (ws) => {
    socketUsuario.set(ws, userId);
    pokerWss.emit("connection", ws, req);
  });
}

pokerWss.on("connection", (ws: WebSocket) => {
  ws.on("message", (raw: RawData) => {
    void tratarMensagem(ws, raw);
  });
  ws.on("close", () => {
    desinscrever(ws);
    socketUsuario.delete(ws);
    janelas.delete(ws);
  });
  ws.on("error", () => ws.close());
});

/** Janela deslizante de 1 s: até 10 mensagens; o aviso sai uma vez por janela. */
function dentroDoLimite(ws: WebSocket): boolean {
  const agora = Date.now();
  let janela = janelas.get(ws);
  if (!janela || agora - janela.inicio >= 1_000) {
    janela = { inicio: agora, contagem: 0, avisado: false };
    janelas.set(ws, janela);
  }
  janela.contagem += 1;
  if (janela.contagem <= MAX_MENSAGENS_POR_SEGUNDO) return true;
  if (!janela.avisado) {
    janela.avisado = true;
    erro(ws, "rate_limited");
  }
  return false;
}

async function tratarMensagem(ws: WebSocket, raw: RawData): Promise<void> {
  if (!dentroDoLimite(ws)) return;
  const userId = socketUsuario.get(ws) ?? null;

  let msg: any;
  try {
    msg = JSON.parse(raw.toString());
  } catch {
    erro(ws, "mensagem_invalida");
    return;
  }

  try {
    // Espectador pode assinar (ver a mesa), nunca sentar ou agir.
    if (msg?.t === "poker_subscribe") await assinar(ws, userId, msg);
    else if (msg?.t === "poker_sit" || msg?.t === "poker_action" || msg?.t === "poker_leave") {
      if (!userId) erro(ws, "nao_autenticado");
      else if (msg.t === "poker_sit") await sentar(ws, userId, msg);
      else if (msg.t === "poker_action") agir(ws, userId, msg);
      else sair(ws, userId);
    } else erro(ws, "mensagem_invalida");
  } catch (error: any) {
    if (error instanceof ErroPoker) {
      erro(ws, error.code);
      return;
    }
    // Sem dado de jogador no log: só a mesa e a falha.
    console.error(`[poker-ws] falha ao tratar ${String(msg?.t)} em mesa ${socketMesa.get(ws)}: ${error?.message}`);
    erro(ws, "erro_interno");
  }
}

function desinscrever(ws: WebSocket): void {
  const mesaId = socketMesa.get(ws);
  socketMesa.delete(ws);
  if (!mesaId) return;
  const set = assinantes.get(mesaId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) assinantes.delete(mesaId);
}

/**
 * Materializa a mesa em memória a partir da sala aberta em `poker_rooms`
 * (idempotente). Usada pelo `poker_subscribe` e pelo endpoint HTTP interno do
 * realtime — a mesa só existe neste processo.
 */
export async function garantirMesaOnline(tableId: string): Promise<boolean> {
  const [sala] = await db
    .select({ id: pokerRooms.id, sb: pokerRooms.sb, bb: pokerRooms.bb, seats: pokerRooms.seats })
    .from(pokerRooms)
    .where(and(eq(pokerRooms.id, tableId), eq(pokerRooms.status, "open")))
    .limit(1);
  if (!sala) return false;
  criarMesa({ id: sala.id, sb: sala.sb, bb: sala.bb, seats: sala.seats });
  return true;
}

async function assinar(ws: WebSocket, userId: string | null, msg: any): Promise<void> {
  const tableId = typeof msg?.tableId === "string" ? msg.tableId.trim() : "";
  if (!tableId || tableId.length > 40) {
    erro(ws, "mesa_invalida");
    return;
  }
  if (!(await garantirMesaOnline(tableId))) {
    erro(ws, "mesa_nao_encontrada");
    return;
  }

  desinscrever(ws);
  socketMesa.set(ws, tableId);
  let set = assinantes.get(tableId);
  if (!set) {
    set = new Set();
    assinantes.set(tableId, set);
  }
  set.add(ws);
  enviarEstado(ws, tableId, userId);
}

async function sentar(ws: WebSocket, userId: string, msg?: any): Promise<void> {
  const tableId = socketMesa.get(ws);
  if (!tableId) {
    erro(ws, "nao_inscrito");
    return;
  }
  // `seat` é opcional: ausente mantém o cliente antigo (primeira vaga livre).
  // Tipo é validado aqui; o intervalo/lugar ocupado é decidido em `entrarMesa`.
  let seat: number | undefined;
  if (msg?.seat !== undefined) {
    if (typeof msg.seat !== "number" || !Number.isInteger(msg.seat)) {
      erro(ws, "assento_invalido");
      return;
    }
    seat = msg.seat;
  }
  const [perfil] = await db
    .select({ nome: users.displayName, avatar: users.avatarUrl })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  await entrarMesa(tableId, userId, { nome: perfil?.nome, avatar: perfil?.avatar ?? undefined }, seat);
}

function agir(ws: WebSocket, userId: string, msg: any): void {
  const tableId = socketMesa.get(ws);
  if (!tableId) {
    erro(ws, "nao_inscrito");
    return;
  }
  acao(tableId, userId, msg?.action ?? {});
}

function sair(ws: WebSocket, userId: string): void {
  const tableId = socketMesa.get(ws);
  if (!tableId) {
    erro(ws, "nao_inscrito");
    return;
  }
  sairMesa(tableId, userId);
  enviarEstado(ws, tableId, userId);
}
