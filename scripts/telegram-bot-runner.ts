/**
 * Cadelyt Telegram Bot Daemon & Outbox Dispatcher
 * Optimized for 24/7 autonomous operation on Fly.io / VPS / Docker
 *
 * Capabilities:
 * 1. Long-polling engine (zero-config, no domain/SSL needed, instant response)
 * 2. Optional Webhook receiver (serves POST /api/telegram-webhook on PORT 8080)
 * 3. Durable Account Linking (/start <token> and /link <wallet>)
 * 4. User Commands (/status, /wallets, /points, /referral, /help)
 * 5. Outbox Alert Dispatcher (claims & delivers queued wallet alerts with inline buttons)
 * 6. Internal Health Server (GET /healthz for Fly.io machine monitoring)
 * 7. Graceful shutdown handler (SIGTERM / SIGINT)
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createSupabaseTelegramDb } from "../src/lib/telegram-link.server";
import {
  formatTelegramAlert,
  buildTelegramAlertKeyboard,
  deriveAlertTokenContext,
} from "../src/lib/telegram-alert";
import { unpackTokenDeltasAndIntelligence } from "../src/lib/activity.functions";
import { getBuyerConsensusForActivity } from "../src/lib/token-buyer-consensus.server";
import { createClient } from "@supabase/supabase-js";

// --- 1. Environment & Config Loading ---
function loadEnvFile(filename: string): void {
  const filePath = path.resolve(process.cwd(), filename);
  if (!fs.existsSync(filePath)) return;
  try {
    const content = fs.readFileSync(filePath, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const [key, ...rest] = trimmed.split("=");
      const val = rest
        .join("=")
        .replace(/^["']|["']$/g, "")
        .trim();
      if (key && !process.env[key.trim()]) {
        process.env[key.trim()] = val;
      }
    }
  } catch (err) {
    console.warn(`[Bot Runner] Could not read ${filename}:`, err);
  }
}

// Load local env files if running outside container
loadEnvFile(".env.production.local");
loadEnvFile(".env.local");
loadEnvFile(".env");

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
let BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME?.trim() || "CADELYTbot";
const PORT = parseInt(process.env.PORT || "8080", 10);
const SUPABASE_URL = process.env.SUPABASE_URL?.trim() || "";
const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim() || "";
const POLLING_ENABLED = process.env.TELEGRAM_POLLING_MODE !== "false";
// Alerts themselves are activity-driven: nothing is sent unless a tracked
// wallet produced an activity row that the outbox queued. This interval only
// controls how often we LOOK for queued rows; 3s hammered Postgres for nothing,
// so it is 15s (still far below the ingest cadence, and a no-op query when idle).
const OUTBOX_POLL_INTERVAL_MS = 15000;
// Native checkout watcher cadence. One treasury signature page is cheap; this
// keeps the "unlock within seconds" promise without hammering the RPC.
const CHECKOUT_POLL_INTERVAL_MS = 15000;

// Stats tracking for /healthz endpoint
const stats = {
  startedAt: new Date().toISOString(),
  updatesProcessed: 0,
  alertsDelivered: 0,
  alertsFailed: 0,
  lastPollAt: null as string | null,
  lastError: null as string | null,
};

// Initialize Supabase Admin Client
let supabaseAdmin: any = null;
if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
  try {
    supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    console.log(`[Bot Runner] Supabase client initialized for ${SUPABASE_URL}`);
  } catch (err) {
    console.error("[Bot Runner] Failed to initialize Supabase client:", err);
  }
} else {
  console.warn(
    "[Bot Runner] SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing. Database features will be limited.",
  );
}

// --- 2. Telegram Bot API Wrapper ---
async function callTelegram(method: string, payload: Record<string, unknown> = {}): Promise<any> {
  if (!TELEGRAM_BOT_TOKEN) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  }
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = (await response.json()) as any;
  if (!response.ok || !data.ok) {
    const errorMsg = data?.description || `HTTP ${response.status} ${response.statusText}`;
    throw new Error(`Telegram API [${method}] failed: ${errorMsg}`);
  }
  return data.result;
}

async function sendTelegramMessage(
  chatId: string | number,
  text: string,
  extra: {
    /** `null` sends the text verbatim (plain text), skipping Telegram HTML parsing. */
    parse_mode?: "HTML" | "Markdown" | "MarkdownV2" | null;
    reply_markup?: unknown;
    disable_web_page_preview?: boolean;
  } = {},
): Promise<boolean> {
  try {
    await callTelegram("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: extra.parse_mode === null ? undefined : (extra.parse_mode ?? "HTML"),
      reply_markup: extra.reply_markup,
      disable_web_page_preview: extra.disable_web_page_preview ?? true,
    });
    return true;
  } catch (err: any) {
    console.error(`[Bot Runner] Error sending message to ${chatId}:`, err.message);
    return false;
  }
}

// --- 3. Update Processor ---
async function handleUpdate(update: any): Promise<void> {
  stats.updatesProcessed += 1;

  // Callback spinners are answered by the shared handler itself, so each query
  // receives exactly one answer (Telegram rejects a second one).
  // Handle user deleting chat, stopping bot, or blocking bot (my_chat_member status: "kicked" or "left")
  if (update.my_chat_member) {
    const status = update.my_chat_member.new_chat_member?.status;
    const targetChatId = String(update.my_chat_member.chat?.id || "");
    // Private chats: drop the stale link. Group chats fall through to the
    // shared handler, which deactivates the group instead of a user row.
    if (
      (status === "kicked" || status === "left") &&
      targetChatId &&
      !targetChatId.startsWith("-")
    ) {
      if (supabaseAdmin) {
        try {
          await supabaseAdmin.from("telegram_links").delete().eq("chat_id", targetChatId);
          console.log(`[Bot Runner] User stopped or deleted chat ${targetChatId}. Cleaned link.`);
        } catch {
          // ignore
        }
      }
      return;
    }
  }

  // Every remaining update (commands, menus, filters, zero-friction onboarding,
  // group mode, Telegram checkout) is handled by the shared server handler, so
  // the polling daemon and the HTTP webhook can never drift apart.
  const { handleTrustedTelegramUpdate } = await import("../src/lib/telegram-webhook.server");
  await handleTrustedTelegramUpdate(
    update,
    supabaseAdmin ? createSupabaseTelegramDb(supabaseAdmin) : undefined,
  );
}

// --- 5. Outbox Alert Dispatcher Loop ---
let outboxRunning = false;
async function processOutboxBatch(): Promise<void> {
  if (outboxRunning || !supabaseAdmin || !TELEGRAM_BOT_TOKEN) return;
  outboxRunning = true;

  try {
    // 1. Fetch up to 10 pending alerts
    const { data: pendingRows, error: fetchErr } = await supabaseAdmin
      .from("telegram_alert_deliveries")
      .select("id, user_id, wallet_id, activity_id, chat_id, attempts")
      .eq("status", "pending")
      .limit(10);

    if (fetchErr) {
      if (!fetchErr.message?.includes("does not exist")) {
        stats.lastError = `Outbox fetch error: ${fetchErr.message}`;
      }
      outboxRunning = false;
      return;
    }

    if (!pendingRows || pendingRows.length === 0) {
      outboxRunning = false;
      return;
    }

    for (const record of pendingRows) {
      const activityId = record.activity_id;
      const chatId = record.chat_id;

      if (!chatId) {
        // A delivery row without a chat target can never be sent.
        await supabaseAdmin
          .from("telegram_alert_deliveries")
          .update({
            status: "failed",
            last_error: "Missing chat target",
            updated_at: new Date().toISOString(),
          })
          .eq("id", record.id);
        stats.alertsFailed += 1;
        continue;
      }

      // Claim row to prevent duplicate dispatch
      await supabaseAdmin
        .from("telegram_alert_deliveries")
        .update({ status: "processing", updated_at: new Date().toISOString() })
        .eq("id", record.id);

      // Fetch activity details
      const { data: actRow } = await supabaseAdmin
        .from("wallet_activity")
        .select(
          "id, wallet_id, signature, status, classification, address, slot, block_time, token_deltas, fee_lamports",
        )
        .eq("id", activityId)
        .maybeSingle();

      if (!actRow) {
        // Drop orphan
        await supabaseAdmin
          .from("telegram_alert_deliveries")
          .update({ status: "failed", last_error: "Activity record missing" })
          .eq("id", record.id);
        stats.alertsFailed += 1;
        continue;
      }

      // Fetch wallet label/address
      const { data: walletRow } = await supabaseAdmin
        .from("tracked_wallets")
        .select("address, label")
        .eq("id", record.wallet_id)
        .maybeSingle();

      const { intelligence, token_deltas } = unpackTokenDeltasAndIntelligence(actRow.token_deltas);
      const { tokenMint, tokenAmountUi, swapDirection } = deriveAlertTokenContext(token_deltas);

      // Resolve symbol, price and market cap so this daemon sends the same alert
      // body as the web/cron senders (contract address + MC are actionable).
      let market: {
        symbol: string | null;
        priceUsd: number | null;
        marketCapUsd: number | null;
      } | null = null;
      if (tokenMint) {
        try {
          const { resolveTokenMarketSnapshots } =
            await import("../src/lib/token-intelligence.server");
          const snapshots = await resolveTokenMarketSnapshots([tokenMint]);
          market = snapshots[tokenMint] ?? null;
        } catch {
          market = null;
        }
      }
      const valueUsd =
        tokenAmountUi !== null && typeof market?.priceUsd === "number"
          ? tokenAmountUi * market.priceUsd
          : null;

      // Verified mint safety for the 🛡 card line. Cached 10 minutes upstream.
      let tokenSafety: import("../src/lib/telegram-alert").FormattableTokenSafety | null = null;
      if (tokenMint) {
        try {
          const { resolveTokenSafetySnapshots } =
            await import("../src/lib/token-intelligence.server");
          const snapshots = await resolveTokenSafetySnapshots([tokenMint]);
          tokenSafety = snapshots[tokenMint] ?? null;
        } catch {
          tokenSafety = null;
        }
      }

      const solDeltaLamports =
        intelligence?.sol_delta_lamports ?? intelligence?.wallet?.sol_delta_lamports ?? null;

      const formattable = {
        signature: actRow.signature,
        status: actRow.status,
        classification: actRow.classification,
        wallet_address: walletRow?.address || actRow.address,
        wallet_label: walletRow?.label || "Tracked Wallet",
        slot: actRow.slot,
        block_time: actRow.block_time,
        token_mint: tokenMint,
        token_symbol: market?.symbol ?? null,
        token_amount: tokenAmountUi !== null ? String(tokenAmountUi) : null,
        token_amount_ui: tokenAmountUi,
        value_usd: valueUsd,
        token_market_cap_usd: market?.marketCapUsd ?? null,
        token_safety: tokenSafety,
        token_deltas,
        swap_direction: swapDirection,
        sol_delta_lamports: solDeltaLamports,
        involvement: intelligence?.involvement || null,
        is_signer: intelligence?.is_signer ?? null,
        is_fee_payer: intelligence?.is_fee_payer ?? null,
        wallet_fee_lamports: intelligence?.wallet_fee_lamports ?? null,
        network_fee_lamports: intelligence?.transaction_fee_lamports ?? actRow.fee_lamports,
        intelligence: intelligence || null,
      };

      // KOL / smart-money consensus for BUY/SWAP alerts. A missing migration or
      // SELL context returns null and simply omits the line.
      const buyerConsensus = await getBuyerConsensusForActivity(formattable);

      const alertText = formatTelegramAlert(
        buyerConsensus
          ? {
              ...formattable,
              kol_buyer_count: buyerConsensus.kolBuyers,
              wallet_buyer_count: buyerConsensus.walletBuyers,
              buyer_window_hours: buyerConsensus.windowHours,
            }
          : formattable,
        // The watermark must carry the bot's real @handle from getMe.
        { botUsername: BOT_USERNAME },
      );
      if (!alertText) {
        await supabaseAdmin
          .from("telegram_alert_deliveries")
          .update({
            status: "failed",
            last_error: "Alert formatting failed",
            updated_at: new Date().toISOString(),
          })
          .eq("id", record.id);
        stats.alertsFailed += 1;
        continue;
      }

      const keyboard = buildTelegramAlertKeyboard({
        signature: actRow.signature,
        tokenMint,
        walletAddress: walletRow?.address || actRow.address,
      });

      const sent = await sendTelegramMessage(chatId, alertText, {
        // formatTelegramAlert emits plain text (labels may contain "<" or "&"),
        // so never ask Telegram to parse it as HTML.
        parse_mode: null,
        reply_markup: keyboard,
      });

      if (sent) {
        await supabaseAdmin
          .from("telegram_alert_deliveries")
          .update({
            status: "delivered",
            delivered_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", record.id);
        stats.alertsDelivered += 1;
        // Group mode: mirror the delivered card to the account's active groups.
        try {
          const { mirrorTelegramAlertToGroups } = await import("../src/lib/telegram-groups.server");
          await mirrorTelegramAlertToGroups({
            userId: record.user_id,
            text: alertText,
            valueUsd,
            replyMarkup: keyboard,
            botToken: TELEGRAM_BOT_TOKEN,
          });
        } catch {
          // A group outage must never fail the private delivery.
        }
      } else {
        const nextAttempts = (record.attempts || 0) + 1;
        await supabaseAdmin
          .from("telegram_alert_deliveries")
          .update({
            status: nextAttempts >= 3 ? "failed" : "pending",
            attempts: nextAttempts,
            last_error: "Send failed",
            updated_at: new Date().toISOString(),
          })
          .eq("id", record.id);
        stats.alertsFailed += 1;
      }
    }
  } catch (err: any) {
    stats.lastError = `Outbox exception: ${err.message}`;
  } finally {
    outboxRunning = false;
  }
}

// --- 5b. Native Telegram Checkout Watcher ---
let checkoutRunning = false;
async function processCheckoutBatch(): Promise<void> {
  if (checkoutRunning || !supabaseAdmin || !TELEGRAM_BOT_TOKEN) return;
  checkoutRunning = true;
  try {
    const { processPendingTelegramCheckouts } = await import("../src/lib/telegram-checkout.server");
    const summary = await processPendingTelegramCheckouts({
      client: supabaseAdmin,
      botToken: TELEGRAM_BOT_TOKEN,
    });
    if (summary.settled > 0 || summary.expired > 0 || summary.errors > 0) {
      console.log(
        `[Bot Runner] Checkout poll: checked=${summary.checked} settled=${summary.settled} expired=${summary.expired} errors=${summary.errors}`,
      );
    }
  } catch (err: any) {
    stats.lastError = `Checkout poll: ${err.message}`;
  } finally {
    checkoutRunning = false;
  }
}

// --- 6. Long Polling Engine ---
let isShuttingDown = false;
async function startLongPolling(): Promise<void> {
  console.log("[Bot Runner] Initializing Telegram Long-Polling Engine...");

  // 1. Verify bot credentials with auto-retry
  let verified = false;
  while (!verified && !isShuttingDown) {
    try {
      const me = await callTelegram("getMe");
      BOT_USERNAME = me.username || BOT_USERNAME;
      console.log(`[Bot Runner] Verified Bot: @${BOT_USERNAME} (${me.first_name}) [ID: ${me.id}]`);
      verified = true;

      // Automatically synchronize genuine bot profile on Telegram
      try {
        await callTelegram("setMyDescription", {
          description: [
            "⚡ CADELYT — Real-Time Solana Wallet Intelligence & Security.",
            "",
            "• Sub-340ms on-chain transaction monitoring",
            "• Zero-Noise filter (blocks spam tokens & dust transfers)",
            "• Automated AML compliance & scam risk screening",
            "• Forensics & ledger inspection (Solscan, DexScreener)",
            "• Group mode: an admin can share one account's zero-noise feed with the whole group (/group)",
            "",
            "Dashboard: https://cadelyt.com",
          ].join("\n"),
        });
        await callTelegram("setMyShortDescription", {
          short_description:
            "Real-time Solana wallet tracking, Zero-Noise filter & AML security screening (<340ms).",
        });
        await callTelegram("setMyCommands", {
          commands: [
            { command: "start", description: "Open the bot and see your plan" },
            { command: "menu", description: "Main menu: wallets, filters, settings" },
            { command: "wallets", description: "List your monitored wallets" },
            { command: "link", description: "Link a wallet by address" },
            { command: "watch", description: "Follow a wallet (/watch <address>)" },
            { command: "remove", description: "Stop tracking a wallet (/remove <address>)" },
            { command: "settings", description: "Layout, quiet hours, quick links" },
            { command: "status", description: "Tracking and AML shield status" },
            { command: "stats", description: "Your monitored activity statistics" },
            { command: "points", description: "Season one points" },
            { command: "referral", description: "Your referral link" },
            { command: "help", description: "All commands and instructions" },
          ],
        });
        console.log("[Bot Runner] Telegram bot profile, description and commands synchronized.");
      } catch (profErr: any) {
        console.warn("[Bot Runner] Could not sync bot profile description:", profErr.message);
      }
    } catch (err: any) {
      stats.lastError = `Bot verification failed: ${err.message}`;
      console.warn(`[Bot Runner] Bot verification attempt failed: ${err.message}`);
      console.warn(
        "[Bot Runner] Will retry in 10 seconds. Check TELEGRAM_BOT_TOKEN if persistent.",
      );
      await new Promise((r) => setTimeout(r, 10000));
    }
  }

  if (isShuttingDown) return;

  // 2. Remove any active webhook so long polling receives updates cleanly
  try {
    await callTelegram("deleteWebhook", { drop_pending_updates: false });
    console.log("[Bot Runner] Webhook cleared. Active long-polling enabled.");
  } catch (err: any) {
    console.warn("[Bot Runner] deleteWebhook warning:", err.message);
  }

  // 3. Polling loop
  let offset = 0;
  while (!isShuttingDown) {
    stats.lastPollAt = new Date().toISOString();
    try {
      const updates = await callTelegram("getUpdates", {
        offset,
        timeout: 25,
        // my_chat_member is how the bot learns it was added to / removed from
        // a group; without it, group mode never registers.
        allowed_updates: ["message", "callback_query", "my_chat_member"],
      });

      if (Array.isArray(updates) && updates.length > 0) {
        for (const update of updates) {
          offset = Math.max(offset, update.update_id + 1);
          await handleUpdate(update).catch((err) => {
            console.error(`[Bot Runner] Error processing update ${update.update_id}:`, err);
          });
        }
      }
    } catch (err: any) {
      if (isShuttingDown) break;
      stats.lastError = err.message;
      console.error("[Bot Runner] Polling network error:", err.message);
      // Wait 3 seconds before reconnecting on network glitch
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  console.log("[Bot Runner] Long-polling engine stopped.");
}

// --- 7. HTTP Health Server (Fly.io Requirement) ---
function startHealthServer(): http.Server {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    // GET / or /healthz or /health
    if (
      req.method === "GET" &&
      (url.pathname === "/" || url.pathname === "/healthz" || url.pathname === "/health")
    ) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(
          {
            status: "healthy",
            service: "cadelyt-telegram-bot",
            bot: `@${BOT_USERNAME}`,
            uptime_seconds: Math.floor(process.uptime()),
            polling_enabled: POLLING_ENABLED,
            stats,
          },
          null,
          2,
        ),
      );
      return;
    }

    // Optional POST /api/telegram-webhook (Dual Mode support)
    if (req.method === "POST" && url.pathname === "/api/telegram-webhook") {
      let bodyStr = "";
      req.on("data", (chunk) => {
        bodyStr += chunk;
      });
      req.on("end", async () => {
        try {
          const body = JSON.parse(bodyStr);
          await handleUpdate(body);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        } catch (err: any) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // QuickNode Streams Webhook receiver on Fly.io
    if (
      req.method === "POST" &&
      (url.pathname === "/api/webhooks/quicknode-stream" || url.pathname === "/quicknode")
    ) {
      const { handleQuickNodeStreamRequest } = await import("../src/lib/quicknode-stream.server");
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (v) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      }
      const bodyBuf: Buffer[] = [];
      req.on("data", (chunk) => bodyBuf.push(Buffer.from(chunk)));
      req.on("end", async () => {
        try {
          const webReq = new Request("http://localhost:" + PORT + url.pathname, {
            method: "POST",
            headers,
            body: Buffer.concat(bodyBuf),
          });
          const webRes = await handleQuickNodeStreamRequest(webReq);
          res.writeHead(webRes.status, {
            "Content-Type": webRes.headers.get("content-type") || "application/json",
          });
          const resBody = await webRes.text();
          res.end(resBody);
        } catch (err: any) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[Bot Runner] Health HTTP server listening on http://0.0.0.0:${PORT}`);
  });

  return server;
}

// --- 8. Application Bootstrap & Teardown ---
async function main(): Promise<void> {
  console.log("=================================================");
  console.log("  CADELYT TELEGRAM BOT RUNNER (FLY.IO READY)     ");
  console.log("=================================================");
  console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
  console.log(`Port: ${PORT}`);
  console.log(`Polling Mode: ${POLLING_ENABLED ? "ENABLED" : "DISABLED"}`);

  // Start HTTP health server for Fly.io monitoring
  const server = startHealthServer();

  // Always-on sweep: the QuickNode WSS listener only exists while a web tab is
  // open, so without this the outbox starves whenever nobody watches the
  // dashboard. Two minutes keeps RPC cost bounded; the sweep itself dedupes.
  const { startBotIngestLoop } = await import("../src/lib/bot-ingest.server");
  const stopIngest = startBotIngestLoop(120_000);
  console.log("[Bot Runner] Always-on wallet sweep enabled (every 120s).");

  // Start Outbox Worker Loop
  const outboxTimer = setInterval(() => {
    processOutboxBatch().catch((err) => {
      console.error("[Bot Runner] Outbox loop error:", err);
    });
  }, OUTBOX_POLL_INTERVAL_MS);

  // Native in-chat checkout watcher.
  const checkoutTimer = setInterval(() => {
    processCheckoutBatch().catch((err) => {
      console.error("[Bot Runner] Checkout loop error:", err);
    });
  }, CHECKOUT_POLL_INTERVAL_MS);

  // Graceful shutdown handling
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    console.log(`\n[Bot Runner] Received ${signal}. Gracefully stopping...`);
    isShuttingDown = true;
    clearInterval(outboxTimer);
    clearInterval(checkoutTimer);

    server.close(() => {
      console.log("[Bot Runner] HTTP server closed.");
      process.exit(0);
    });

    // Force exit after 5 seconds if still hanging
    setTimeout(() => {
      console.error("[Bot Runner] Force exiting after timeout.");
      process.exit(1);
    }, 5000);
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  // Start Long-polling if enabled and token present
  if (POLLING_ENABLED && TELEGRAM_BOT_TOKEN) {
    await startLongPolling();
  } else if (!TELEGRAM_BOT_TOKEN) {
    console.warn("⚠️ TELEGRAM_BOT_TOKEN not provided! Bot polling is waiting for secrets.");
    console.warn("   Run 'fly secrets set TELEGRAM_BOT_TOKEN=\"...\"' to configure.");
  }
}

main().catch((err) => {
  console.error("[Bot Runner] Fatal startup crash:", err);
  process.exit(1);
});
