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
import {
  createSupabaseTelegramDb,
  consumeAndLinkTelegramChat,
} from "../src/lib/telegram-link.server";
import { parseTelegramActionUpdate } from "../src/lib/telegram-link-webhook";
import { formatTelegramAirdropPoints } from "../src/lib/telegram-points";
import {
  formatTelegramAlert,
  buildTelegramAlertKeyboard,
  deriveAlertTokenContext,
} from "../src/lib/telegram-alert";
import { unpackTokenDeltasAndIntelligence } from "../src/lib/activity.functions";
import { getBuyerConsensusForActivity } from "../src/lib/token-buyer-consensus.server";
import { formatWalletUuid, validateTrackableWallet } from "../src/lib/wallets.functions";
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
const OUTBOX_POLL_INTERVAL_MS = 3000;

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

// --- 3. Message Formatters ---
function formatHelpMessage(): string {
  return [
    "<b>CADELYT Wallet Intelligence &amp; Security</b>",
    "",
    "Track Solana wallet activity with ultra-low latency (&lt;340ms), noise isolation, and AML risk screening.",
    "",
    "<b>Available Commands:</b>",
    "/start - Launch guide &amp; check connection status",
    "/wallets - View monitored addresses &amp; sync state",
    "/link &lt;wallet_address&gt; - Directly link your wallet for alerts",
    "/status - Live tracking, noise-filter &amp; AML shield status",
    "/stats - Check your monitored activity statistics",
    "/referral - Get your 35% commission referral link",
    "/help - Show this guide",
    "",
    "🌐 <b>Web App:</b> https://cadelyt.com",
    "🛡 <b>Monochrome Security Platform:</b> Active",
  ].join("\n");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// --- 4. Update Processor ---
async function handleUpdate(update: any): Promise<void> {
  stats.updatesProcessed += 1;

  // Handle callback queries (dismiss spinner immediately)
  if (update.callback_query?.id) {
    try {
      await callTelegram("answerCallbackQuery", {
        callback_query_id: update.callback_query.id,
      });
    } catch {
      // ignore
    }
  }

  // Handle user deleting chat, stopping bot, or blocking bot (my_chat_member status: "kicked" or "left")
  if (update.my_chat_member) {
    const status = update.my_chat_member.new_chat_member?.status;
    const targetChatId = String(update.my_chat_member.chat?.id || "");
    if ((status === "kicked" || status === "left") && targetChatId) {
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

  const parsed = parseTelegramActionUpdate(update);

  if (parsed.kind === "ignored" || parsed.kind === "invalid") {
    return;
  }

  const chatId = parsed.chatId;

  // 1. Referral Onboarding via /start ref_...
  if (parsed.kind === "referral") {
    const text = [
      "🔥 <b>Welcome to CADELYT Wallet Intelligence &amp; Security</b>",
      "",
      `You joined via Referral Code: <code>${parsed.referrerCode}</code>`,
      "",
      "💰 <b>Earn 35% Lifetime Commission:</b>",
      "Invite traders and receive 35% of all 1% platform swap fees in native SOL.",
      "",
      "🔗 <b>Your Referral Link:</b>",
      `<code>https://t.me/${BOT_USERNAME}?start=ref_${chatId}</code>`,
      "",
      "Type /help for command list or visit https://cadelyt.com/dashboard",
    ].join("\n");

    await sendTelegramMessage(chatId, text);
    return;
  }

  // 2. Direct Wallet Linking (/link <wallet_address>)
  if (parsed.kind === "direct_link") {
    if (!supabaseAdmin) {
      await sendTelegramMessage(
        chatId,
        "⚠️ Database connection is not available. Please try again shortly.",
      );
      return;
    }
    try {
      const check = validateTrackableWallet(parsed.walletAddress);
      if (!check.ok) {
        await sendTelegramMessage(chatId, "⚠️ <b>Cannot link address:</b> " + check.error);
        return;
      }
      const userId = formatWalletUuid(parsed.walletAddress);
      await supabaseAdmin.from("telegram_links").upsert(
        {
          user_id: userId,
          chat_id: chatId,
          linked_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );

      const text = [
        "✅ <b>Telegram Alerts Successfully Activated!</b>",
        "",
        `🎯 <b>Linked Account:</b> <code>${parsed.walletAddress}</code>`,
        "⚡ <b>Real-Time Dispatch:</b> Wallet intelligence and security alerts enabled",
        "🛡 <b>Zero-Noise &amp; AML screening:</b> Active",
        "",
        "You will receive instant alerts for all transactions on your monitored wallets.",
        "Manage watchlist: https://cadelyt.com/dashboard",
      ].join("\n");

      await sendTelegramMessage(chatId, text);
    } catch (err: any) {
      await sendTelegramMessage(chatId, `❌ Failed to link wallet: ${err.message}`);
    }
    return;
  }

  // 3. Airdrop Season 1 Points (/points)
  if (parsed.kind === "points_command") {
    if (!supabaseAdmin) {
      await sendTelegramMessage(chatId, "⚠️ Airdrop database is currently unavailable.");
      return;
    }
    try {
      const { data: linkRow } = await supabaseAdmin
        .from("telegram_links")
        .select("user_id")
        .eq("chat_id", chatId)
        .maybeSingle();

      if (!linkRow?.user_id) {
        const text = formatTelegramAirdropPoints(
          { trackedWallets: 0, activityEvents: 0 },
          { isLinked: false },
        );
        await sendTelegramMessage(chatId, text);
        return;
      }

      const [wallets, activity] = await Promise.all([
        supabaseAdmin
          .from("tracked_wallets")
          .select("id", { count: "exact", head: true })
          .eq("user_id", linkRow.user_id),
        supabaseAdmin
          .from("wallet_activity")
          .select("id", { count: "exact", head: true })
          .eq("user_id", linkRow.user_id),
      ]);

      const text = formatTelegramAirdropPoints(
        {
          trackedWallets: wallets.count ?? 0,
          activityEvents: activity.count ?? 0,
        },
        { isLinked: true },
      );
      await sendTelegramMessage(chatId, text);
    } catch {
      await sendTelegramMessage(chatId, "⚠️ Unable to load points right now. Please try again.");
    }
    return;
  }

  // 4. Commands (/wallets, /status, /referral, /help, /start)
  if (parsed.kind === "command") {
    if (parsed.command === "/referral" || parsed.command === "/ref") {
      const text = [
        "🎁 <b>CADELYT Viral Referral Program</b>",
        "",
        "Earn <b>35% of all platform fees</b> generated by traders you refer.",
        "Commissions are settled directly to your wallet in native SOL.",
        "",
        "🔗 <b>Your Personal Invite Link:</b>",
        `<code>https://t.me/${BOT_USERNAME}?start=ref_${chatId}</code>`,
        "",
        "🌐 <b>Web App:</b> https://cadelyt.com",
      ].join("\n");
      await sendTelegramMessage(chatId, text);
      return;
    }

    if (parsed.command === "/wallets") {
      if (!supabaseAdmin) {
        await sendTelegramMessage(chatId, "⚠️ Database service unavailable.");
        return;
      }
      try {
        const { data: linkRow } = await supabaseAdmin
          .from("telegram_links")
          .select("user_id")
          .eq("chat_id", chatId)
          .maybeSingle();

        if (!linkRow?.user_id) {
          const text = [
            "<b>Monitored Wallets</b>",
            "",
            "Your Telegram chat is not linked yet.",
            "Open https://cadelyt.com/dashboard → Settings to link your account, or use /link &lt;wallet_address&gt;.",
          ].join("\n");
          await sendTelegramMessage(chatId, text);
          return;
        }

        const { data: walletRows } = await supabaseAdmin
          .from("tracked_wallets")
          .select("address, label, is_paused")
          .eq("user_id", linkRow.user_id)
          .order("created_at", { ascending: false })
          .limit(25);

        const list = walletRows || [];
        if (list.length === 0) {
          const text = [
            "<b>Monitored Wallets</b>",
            "",
            "No wallets in your watchlist yet.",
            "Add a Solana address at https://cadelyt.com/dashboard.",
          ].join("\n");
          await sendTelegramMessage(chatId, text);
          return;
        }

        const formatted = list.map((w: any, idx: number) => {
          const name = w.label ? escapeHtml(w.label) : "Target Wallet";
          const shortAddr = `${w.address.slice(0, 4)}…${w.address.slice(-4)}`;
          const badge = w.is_paused ? "⏸ Paused" : "🟢 Active";
          return `${idx + 1}. <b>${name}</b> (<code>${shortAddr}</code>) — ${badge}`;
        });

        const text = [
          `<b>Monitored Wallets (${list.length})</b>`,
          "",
          ...formatted,
          "",
          "Manage targets: https://cadelyt.com/dashboard",
        ].join("\n");
        await sendTelegramMessage(chatId, text);
      } catch (err: any) {
        await sendTelegramMessage(chatId, `⚠️ Could not fetch wallets: ${err.message}`);
      }
      return;
    }

    if (parsed.command === "/status") {
      let isLinked = false;
      let activeCount = 0;
      let pausedCount = 0;

      if (supabaseAdmin) {
        try {
          const { data: linkRow } = await supabaseAdmin
            .from("telegram_links")
            .select("user_id")
            .eq("chat_id", chatId)
            .maybeSingle();

          if (linkRow?.user_id) {
            isLinked = true;
            const { data: wallets } = await supabaseAdmin
              .from("tracked_wallets")
              .select("is_paused")
              .eq("user_id", linkRow.user_id);

            if (wallets) {
              activeCount = wallets.filter((w: any) => !w.is_paused).length;
              pausedCount = wallets.filter((w: any) => w.is_paused).length;
            }
          }
        } catch {
          // ignore
        }
      }

      const text = [
        "<b>CADELYT Wallet Intelligence &amp; Security</b>",
        "",
        "<b>System status:</b> 🟢 Operational (Fly.io 24/7 Daemon)",
        `<b>Telegram tracking:</b> ${isLinked ? "Linked and receiving alerts" : "Not linked"}`,
        isLinked ? `<b>Monitored wallets:</b> ${activeCount} active · ${pausedCount} paused` : "",
        "<b>Zero-Noise filter:</b> Enabled",
        "<b>AML / Scam screening:</b> Enabled",
        "<b>Forensics controls:</b> Read-only",
        "",
        isLinked
          ? "Your alerts are active. Use /wallets to list targets or /help to review commands."
          : "Connect in Settings at https://cadelyt.com/dashboard or use /link &lt;wallet_address&gt;.",
      ]
        .filter(Boolean)
        .join("\n");

      await sendTelegramMessage(chatId, text);
      return;
    }

    // Handle /start specifically when user is already linked
    if (parsed.command === "/start") {
      if (supabaseAdmin) {
        try {
          const { data: linkRow } = await supabaseAdmin
            .from("telegram_links")
            .select("user_id")
            .eq("chat_id", chatId)
            .maybeSingle();

          if (linkRow?.user_id) {
            const { data: walletRows } = await supabaseAdmin
              .from("tracked_wallets")
              .select("id, is_paused")
              .eq("user_id", linkRow.user_id);

            const activeCount = Array.isArray(walletRows)
              ? walletRows.filter((w) => !w.is_paused).length
              : 0;

            const text = [
              "✅ <b>CADELYT Telegram Alerts are Active & Connected!</b>",
              "",
              "Your Telegram account is permanently linked to your CADELYT dashboard. You do <b>NOT</b> need to reconnect or run /start again.",
              "",
              `⚡ <b>Monitored Wallets:</b> ${activeCount} active targets`,
              "🛡 <b>Zero-Noise & AML Shield:</b> Active",
              "",
              "Instant push notifications stream here whenever your tracked wallets execute swaps or moves.",
              "",
              "<b>Commands:</b>",
              "/wallets — View tracked wallets",
              "/status — Live stream status & health",
              "/stats — Monitored activity & statistics",
              "/referral — Your 35% commission link",
              "/help — Review all commands",
              "",
              "🌐 <b>Dashboard:</b> https://cadelyt.com/dashboard",
            ].join("\n");
            await sendTelegramMessage(chatId, text);
            return;
          }
        } catch {
          // Fall through to default help message
        }
      }
    }

    // Default /help or unlinked /start
    await sendTelegramMessage(chatId, formatHelpMessage());
    return;
  }

  // 5. Account Linking (/start <token>)
  if (parsed.kind === "link") {
    if (!supabaseAdmin) {
      await sendTelegramMessage(chatId, "⚠️ Linking service is temporarily unavailable.");
      return;
    }
    const db = createSupabaseTelegramDb(supabaseAdmin);
    const result = await consumeAndLinkTelegramChat(parsed.token, chatId, db);

    if (!result.ok) {
      // Check if this Telegram chat is ALREADY linked permanently
      try {
        const { data: existingLink } = await supabaseAdmin
          .from("telegram_links")
          .select("user_id")
          .eq("chat_id", chatId)
          .maybeSingle();

        if (existingLink?.user_id) {
          const alreadyLinkedText = [
            "✅ <b>CADELYT Telegram Alerts are already Connected & Active!</b>",
            "",
            "Your chat is permanently linked to your CADELYT account. You do <b>NOT</b> need to connect again.",
            "",
            "⚡ <b>Real-time push alerts are streaming</b> for all your monitored wallets.",
            "🛡 Zero-Noise MEV filtering & AML risk screening are active.",
            "",
            "Commands: /wallets · /status · /help",
            "Dashboard: https://cadelyt.com/dashboard",
          ].join("\n");
          await sendTelegramMessage(chatId, alreadyLinkedText);
          return;
        }
      } catch {
        // Fall back to standard error message
      }

      const errorText =
        result.code === "chat_already_claimed"
          ? "⚠️ This Telegram account is already linked to another CADELYT account. Disconnect it from your old account first."
          : "⚠️ This connection link has expired or was already used. Open Settings at https://cadelyt.com/dashboard to generate a fresh link.";
      await sendTelegramMessage(chatId, errorText);
      return;
    }

    const confirmText = [
      "✅ <b>CADELYT Telegram Alerts Connected!</b>",
      "",
      "🛡 <b>Zero-Spam &amp; AML Shield:</b> Active (signed transactions &amp; high-signal swaps only).",
      "⚡ <b>Live Notifications:</b> You will receive instant alerts here whenever your monitored wallets execute moves.",
      "",
      "Commands: /wallets · /status · /help",
      "Dashboard: https://cadelyt.com/dashboard",
    ].join("\n");
    await sendTelegramMessage(chatId, confirmText);
    return;
  }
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
            { command: "start", description: "Open bot guide and check connection" },
            { command: "wallets", description: "List your monitored wallets" },
            { command: "link", description: "Directly link wallet (<wallet_address>)" },
            { command: "status", description: "Check tracking & AML shield status" },
            { command: "stats", description: "View your monitored activity statistics" },
            { command: "referral", description: "Get your referral link" },
            { command: "help", description: "Show commands and instructions" },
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
        allowed_updates: ["message", "callback_query"],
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

  // Start Outbox Worker Loop
  const outboxTimer = setInterval(() => {
    processOutboxBatch().catch((err) => {
      console.error("[Bot Runner] Outbox loop error:", err);
    });
  }, OUTBOX_POLL_INTERVAL_MS);

  // Graceful shutdown handling
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    console.log(`\n[Bot Runner] Received ${signal}. Gracefully stopping...`);
    isShuttingDown = true;
    clearInterval(outboxTimer);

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
