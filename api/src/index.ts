import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import { db, pool } from "./db.js";
import { runCron, verificarSeriesPendentes, verificarSalasLivrePendentes } from "./cron.js";
import { runReconciliacaoHandles } from "./lib/reconciliar-handles.js";
import { criarSalasCampeonatoPendentes } from "./lib/sala-campeonato.js";
import { runRefreshElos } from "./lib/atualizar-elos.js";
import { authRouter, termsRouter } from "./modules/identity/routes.js";
import { passwordResetRouter } from "./modules/identity/password-reset-routes.js";
import { googleAuthRouter } from "./modules/identity/google-routes.js";
import { riotRouter } from "./routes/riot.js";
import { uploadRouter } from "./routes/upload.js";
import { profilesRouter } from "./modules/profiles/routes.js";
import { playersRouter } from "./modules/players/routes.js";
import { teamsRouter } from "./modules/teams/routes.js";
import { walletRouter } from "./modules/economy/wallet-routes.js";
import { paymentsRouter } from "./modules/economy/payments-routes.js";
import { withdrawalsRouter } from "./modules/economy/withdrawals-routes.js";
import { matchesRouter } from "./modules/matches/routes.js";
import { tournamentsRouter } from "./modules/tournaments/routes.js";
import { contentRouter } from "./modules/content/routes.js";
import { streamsRouter } from "./modules/streams/routes.js";
import { adminRouter } from "./modules/admin/routes.js";
import { adminPasswordResetRouter } from "./modules/admin/password-reset-routes.js";
import { betsRouter } from "./modules/bets/routes.js";
import { notificationsRouter } from "./modules/notifications/routes.js";
import { aimRouter } from "./modules/aim/routes.js";
import { pokerRouter } from "./modules/poker/routes.js";
import { ogRouter } from "./routes/og.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Confiar nos proxies (nginx container + nginx host) para ler o protocolo REAL
// via X-Forwarded-Proto. Sem isso req.protocol seria "http" (a conexão interna
// app<-nginx é HTTP), gerando redirect_uri http://m7arena.pro/... que o Google
// rejeita com redirect_uri_mismatch. Loopback sempre é confiável.
app.set("trust proxy", 2);

// Segurança (MORPH-003): CORS com allowlist fixa, nunca ecoar `Origin`
// arbitrária com credenciais. O front roda no mesmo domínio servido pelo
// nginx, mas o Google OAuth usa redirect no app — manter APP_URL + localhost
// para o compose local (ADR-017) cobrir o desenvolvimento.
const CORS_ALLOWLIST = [
  process.env.APP_URL || "",
  ...(process.env.APP_URL || "").split(",").map((s) => s.trim()).filter(Boolean),
  "https://m7arena.pro",
  "https://www.m7arena.pro",
  "https://dev.m7arena.pro",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
].filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    // Requisições sem Origin (curl, ferramentas, same-origin) são permitidas.
    if (!origin || CORS_ALLOWLIST.includes(origin)) return callback(null, true);
    return callback(new Error("Origin não permitida pelo CORS"));
  },
  credentials: true,
}));
// `inflate: false` fecha a porta do DoS por corpo comprimido (bomb); corpo
// gzipado não é usado por nenhum cliente deste app.
app.use(express.json({ limit: "10mb", inflate: false }));
app.use(express.raw({ type: ["image/*", "application/octet-stream"], limit: "10mb" }));
app.use(cookieParser());

// Rotas da API Node (ADR-010 / ADR-011 / ADR-007 / ADR-009)
app.use("/api/auth", authRouter);
app.use("/api/auth", passwordResetRouter);
app.use("/api/terms", termsRouter);
app.use("/api/auth", googleAuthRouter); // /google e /google/callback (ADR-011)
app.use("/api/riot", riotRouter);
app.use("/api/upload", uploadRouter);
app.use("/api/profiles", profilesRouter);
app.use("/api/players", playersRouter);
app.use("/api/teams", teamsRouter);
app.use("/api/wallet", walletRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/withdrawals", withdrawalsRouter);
app.use("/api/matches", matchesRouter);
app.use("/api/tournaments", tournamentsRouter);
app.use("/api/content", contentRouter);
app.use("/api/streams", streamsRouter);
app.use("/api/admin", adminPasswordResetRouter);
app.use("/api/admin", adminRouter);
app.use("/api/bets", betsRouter);
app.use("/api/notifications", notificationsRouter);
// Sala M7 (essência EA) e ranking de mira: só buy-in/cashout e o ranking têm
// autoridade do servidor; a mesa e o alvo rodam no cliente.
app.use("/api/aim", aimRouter);
app.use("/api/poker", pokerRouter);

// Página de preview social (OG) de uma sala — servida só para crawlers
// (o Nginx desvia bots de /:modo/:id para cá). Ver routes/og.ts.
app.use("/api/og", ogRouter);

// Rota de Health Check da API Node
app.get("/api/health", async (_req, res) => {
  try {
    const client = await pool.connect();
    await client.query("SELECT 1");
    client.release();
    res.json({ status: "ok", service: "m7arena-api", timestamp: new Date().toISOString() });
  } catch (err: any) {
    res.status(500).json({ status: "error", message: err?.message || "Database connection error" });
  }
});

// Inicialização do Servidor
app.listen(PORT, () => {
  console.log(`[m7arena-api] Servidor de API rodando na porta ${PORT}`);
});

// Cron de varredura (design v3 §8): kick de ociosidade (30min) + partida
// fantasma (3h) a cada 10 min. Roda 1x ao subir e depois em intervalo.
setInterval(() => {
  runCron().catch((e) => console.error("[cron] erro:", e?.message));
}, 10 * 60 * 1000);
runCron().catch((e) => console.error("[cron] erro inicial:", e?.message));

// Sala Campeonato (ADR-084): a sala da série nasce sozinha 10 min antes do
// horário. Varredura de 1 min (barata: uma query indexada em tournament_matches
// confirmados) — 10 min de cron deixariam a criação chegar tarde. Boot junto.
setInterval(() => {
  criarSalasCampeonatoPendentes(db)
    .then((r) => {
      if (r.criadas) console.log(`[sala-campeonato] ${r.criadas} sala(s) criada(s)`);
      if (r.erros.length) console.error("[sala-campeonato] erros:", r.erros.join(" | "));
    })
    .catch((e) => console.error("[sala-campeonato] erro:", e?.message));
}, 60 * 1000);
criarSalasCampeonatoPendentes(db).catch((e) => console.error("[sala-campeonato] erro inicial:", e?.message));

// Sala Campeonato: RESULTADO da série conferido na Riot a cada 60 s (pedido do
// usuário). O loop é single-flight: se uma verificação demorar mais que o
// intervalo, a próxima é ignorada em vez de empilhar chamadas na Riot. O
// runCron de 10 min continua como rede de segurança.
let fastResultCheckRunning = false;
setInterval(() => {
  if (fastResultCheckRunning) return;
  fastResultCheckRunning = true;
  Promise.all([
    verificarSeriesPendentes(),
    verificarSalasLivrePendentes(),
  ])
    .then(([series, livres]) => {
      if (series > 0) console.log(`[cron-series] ${series} série(s) finalizada(s)`);
      if (livres > 0) console.log(`[cron-series] ${livres} sala(s) livre(s) verificada(s)`);
    })
    .catch((e) => console.error("[cron-series] erro:", e?.message))
    .finally(() => {
      fastResultCheckRunning = false;
    });
}, 60 * 1000);

// Reconciliação do Riot ID (spec 2026-08-17): atualiza game_accounts.handle +
// users.riot_id com o nome atual do LoL a cada 3 dias. Timer próprio — o
// intervalo de 3 dias não cabe no runCron de 10min. 1 execução no boot para já
// resolver os handles stale assim que houver chave Riot válida (BLK-006).
const DIAS_MS = 3 * 24 * 60 * 60 * 1000;
setInterval(() => {
  runReconciliacaoHandles().catch((e) => console.error("[cron-handles] erro:", e?.message));
}, DIAS_MS);
runReconciliacaoHandles().catch((e) => console.error("[cron-handles] erro inicial:", e?.message));

// Refresh do elo dos jogadores: 1x por semana, no "horário morto" (início do
// dia UA no servidor). Leve por design (lote 2000 + 3 requisições Riot em
// paralelo COM PACING — ADR-069; grava só elo_cache no metadata). NÃO depende
// de visitante: a leitura de /players e /times/:id usa sempre o elo_cache já
// gravado. ttlMs semanal = atualiza quem não é re-idatado há 7 dias (na prática,
// quase todo mundo a cada rodada). O botão admin "Atualizar elos agora" usa o
// mesmo runRefreshElos com force=true — em background, com status consultável.
const SEMANA_MS = 7 * 24 * 60 * 60 * 1000;
setInterval(() => {
  runRefreshElos(db, { force: false, ttlMs: SEMANA_MS, limit: 2000 })
    .then((r) => {
      if (r.verificadas > 0) {
        console.log(`[cron-elo] ${r.verificadas} conta(s) verificada(s), ${r.atualizadas} atualizada(s), ${r.erros} erro(s)`);
      }
    })
    .catch((e) => console.error("[cron-elo] erro:", e?.message));
}, SEMANA_MS);
runRefreshElos(db, { force: false, ttlMs: SEMANA_MS, limit: 2000 }).catch((e) =>
  console.error("[cron-elo] erro inicial:", e?.message)
);
