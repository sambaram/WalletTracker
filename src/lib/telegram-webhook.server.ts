/**
 * Telegram Webhook HTTP Request Handler.
 *
 * Implements:
 * 1. Webhook Secret verification (fail closed if secret missing or header mismatch).
 * 2. Parses incoming updates using `parseTelegramLinkUpdate`.
 * 3. Consumes token and binds verified user via `consumeAndLinkTelegramChat`.
 * 4. Idempotent response: returns 200 OK to Telegram for ignored, processed, or replayed events
 *    to prevent infinite retry storms from Telegram webhook dispatcher.
 * 5. Returns 401 Unauthorized only on authentication failures (invalid secret).
 */

import { verifyWebhookSecret, parseTelegramActionUpdate } from "./telegram-link-webhook";
import {
  consumeAndLinkTelegramChat,
  createSupabaseTelegramDb,
  type TelegramLinkingDb,
} from "./telegram-link.server";
import {
  answerTelegramCallbackQuery,
  sendTelegramMessage,
  type TelegramConfig,
} from "./telegram.server";
import { formatTelegramAirdropPoints, type TelegramAirdropActivity } from "./telegram-points";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type TelegramCallbackDb = {
  from(table: "telegram_links"): {
    select(columns: "user_id"): {
      eq(
        column: "chat_id",
        value: string,
      ): {
        maybeSingle(): Promise<{ data: { user_id?: string } | null }>;
      };
    };
  };
};

type TelegramPointsDb = {
  from(table: "telegram_links"): {
    select(columns: "user_id"): {
      eq(
        column: "chat_id",
        value: string,
      ): {
        maybeSingle(): Promise<{ data: { user_id?: string } | null; error: unknown }>;
      };
    };
  };
  from(table: "tracked_wallets" | "wallet_activity"): {
    select(
      columns: "id",
      options: { count: "exact"; head: true },
    ): {
      eq(column: "user_id", value: string): PromiseLike<{ count: number | null; error: unknown }>;
    };
  };
};

export async function resolveTelegramAirdropActivity(
  chatId: string,
  db: TelegramPointsDb,
): Promise<
  | { ok: true; linked: boolean; activity: TelegramAirdropActivity }
  | { ok: false; error: "points_unavailable" }
> {
  try {
    const linkResult = await db
      .from("telegram_links")
      .select("user_id")
      .eq("chat_id", chatId)
      .maybeSingle();
    if (linkResult.error) return { ok: false, error: "points_unavailable" };
    if (!linkResult.data?.user_id) {
      return {
        ok: true,
        linked: false,
        activity: { trackedWallets: 0, activityEvents: 0 },
      };
    }

    const userId = linkResult.data.user_id;
    const [wallets, activity] = await Promise.all([
      db.from("tracked_wallets").select("id", { count: "exact", head: true }).eq("user_id", userId),
      db.from("wallet_activity").select("id", { count: "exact", head: true }).eq("user_id", userId),
    ]);
    if (wallets.error || activity.error) {
      return { ok: false, error: "points_unavailable" };
    }

    return {
      ok: true,
      linked: true,
      activity: {
        trackedWallets: wallets.count ?? 0,
        activityEvents: activity.count ?? 0,
      },
    };
  } catch {
    return { ok: false, error: "points_unavailable" };
  }
}

export type TelegramAlertCallbackAction =
  { kind: "mute"; tokenMint: string } | { kind: "min"; minTradeUsd: number; walletAddress: string };

type AlertCallbackWriteClient = {
  from: (table: "telegram_token_mutes" | "telegram_wallet_alert_overrides") => {
    upsert: (
      row: Record<string, unknown>,
      options: { onConflict: string },
    ) => PromiseLike<{ error: unknown }>;
  };
};

const TOKEN_MUTE_DURATION_MS = 24 * 60 * 60 * 1000;

/**
 * Persists one inline-button action for the linked chat owner.
 *
 * The two shortcuts are deliberately narrow: a 24h token mute and a per-wallet
 * minimum of $500. Amounts and mints are already validated by the update
 * parser; this function only bounds and stores them.
 */
export async function executeTelegramAlertCallback(input: {
  userId: string;
  action: TelegramAlertCallbackAction;
  client: unknown;
  now?: Date;
}): Promise<{ ok: boolean; message: string }> {
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  if (!userId) {
    return { ok: false, message: "Link your CADELYT account first." };
  }

  const now = input.now ?? new Date();
  try {
    const db = input.client as AlertCallbackWriteClient;

    if (input.action.kind === "mute") {
      const tokenMint = input.action.tokenMint.trim();
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(tokenMint)) {
        return { ok: false, message: "That token address is not valid." };
      }
      const mutedUntil = new Date(now.getTime() + TOKEN_MUTE_DURATION_MS).toISOString();
      const { error } = await db.from("telegram_token_mutes").upsert(
        {
          user_id: userId,
          token_mint: tokenMint,
          muted_until: mutedUntil,
        },
        { onConflict: "user_id,token_mint" },
      );
      if (error) {
        return { ok: false, message: "Could not save that mute. Please try again." };
      }
      return {
        ok: true,
        message: `🔕 Muted ${tokenMint.slice(0, 4)}…${tokenMint.slice(-4)} for 24h.`,
      };
    }

    const minTradeUsd = Number(input.action.minTradeUsd);
    const walletAddress = input.action.walletAddress.trim();
    if (!Number.isFinite(minTradeUsd) || minTradeUsd < 50 || minTradeUsd > 5_000) {
      return { ok: false, message: "That minimum is outside the allowed range." };
    }
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(walletAddress)) {
      return { ok: false, message: "That wallet address is not valid." };
    }

    const { error } = await db.from("telegram_wallet_alert_overrides").upsert(
      {
        user_id: userId,
        wallet_address: walletAddress,
        min_trade_usd: minTradeUsd,
        updated_at: now.toISOString(),
      },
      { onConflict: "user_id,wallet_address" },
    );
    if (error) {
      return { ok: false, message: "Could not save that filter. Please try again." };
    }
    return {
      ok: true,
      message: `💵 ${walletAddress.slice(0, 4)}…${walletAddress.slice(-4)} now alerts at ≥ $${Math.round(minTradeUsd)}.`,
    };
  } catch {
    return { ok: false, message: "Could not save that filter. Please try again." };
  }
}

export function formatTelegramHelpMessage(): string {
  return [
    "<b>CADELYT Wallet Intelligence &amp; Security</b>",
    "",
    "Track wallet activity, isolate noise, and review AML/scam signals.",
    "",
    "<b>Available commands:</b>",
    "/start - Open the bot guide",
    "/wallets - List monitored wallets and sync state",
    "/watch &lt;wallet_address&gt; - Follow a wallet (e.g. a burner from an alert)",
    "/link &lt;wallet_address&gt; - Activate alerts for your Telegram chat",
    "/status - Check tracking, noise-filter, and security status",
    "/stats - View monitored activity statistics",
    "/referral - View your referral link",
    "/help - Show this guide",
    "",
    "Alert buttons: Solscan / DexScreener · Mute Token 24h · Min $500+.",
  ].join("\n");
}

export function formatTelegramStatusMessage(input: {
  linked: boolean;
  activeWallets?: number | undefined;
  pausedWallets?: number | undefined;
}): string {
  const lines = [
    "<b>CADELYT Wallet Intelligence &amp; Security</b>",
    "",
    "<b>System status:</b> Operational",
    `<b>Telegram tracking:</b> ${input.linked ? "Linked and receiving alerts" : "Not linked"}`,
  ];
  if (input.linked && typeof input.activeWallets === "number") {
    const paused = input.pausedWallets ?? 0;
    lines.push(`<b>Monitored wallets:</b> ${input.activeWallets} active · ${paused} paused`);
  }
  lines.push(
    "<b>Zero-Noise filter:</b> Enabled",
    "<b>AML / Scam screening:</b> Enabled",
    "<b>Forensics controls:</b> Read-only",
    "",
    input.linked
      ? "Your alerts are active. Use /wallets to list targets or /help to review commands."
      : "Connect in Settings at https://cadelyt.com/dashboard or use /link &lt;wallet_address&gt;.",
  );
  return lines.join("\n");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function resolveTelegramLinkedStatus(
  chatId: string,
  db: TelegramCallbackDb,
): Promise<boolean> {
  try {
    const { data } = await db
      .from("telegram_links")
      .select("user_id")
      .eq("chat_id", chatId)
      .maybeSingle();
    return Boolean(data?.user_id);
  } catch {
    return false;
  }
}

export async function handleTelegramWebhookRequest(
  request: Request,
  customDb?: TelegramLinkingDb,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), {
      status: 405,
      headers: { "content-type": "application/json" },
    });
  }

  const configuredSecret = process.env["TELEGRAM_WEBHOOK_SECRET"]?.trim();
  if (!configuredSecret) {
    return new Response(JSON.stringify({ ok: false, error: "Server configuration error" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }

  const secretHeader = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  const isValidSecret = verifyWebhookSecret(secretHeader, configuredSecret);

  if (!isValidSecret) {
    return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }

  const parsed = parseTelegramActionUpdate(body);
  const botToken = process.env["TELEGRAM_BOT_TOKEN"]?.trim() || null;
  const botUsername = process.env["TELEGRAM_BOT_USERNAME"]?.trim() || "CADELYTbot";

  // 1. Inline alert-filter buttons: mute a token for 24h or raise one wallet's
  //    minimum to $500. The callback is acknowledged even on failure so the
  //    user's spinner never hangs.
  if (parsed.kind === "callback_mute" || parsed.kind === "callback_min") {
    if (botToken) {
      const answer = (text: string, showAlert = false) =>
        answerTelegramCallbackQuery(parsed.callbackQueryId, botToken, { text, showAlert });
      try {
        const { data: linkRow } = await supabaseAdmin
          .from("telegram_links")
          .select("user_id")
          .eq("chat_id", parsed.chatId)
          .maybeSingle();
        if (!linkRow?.user_id) {
          await answer("⚠️ Link your CADELYT account first, then tap again.", true);
        } else {
          const action: TelegramAlertCallbackAction =
            parsed.kind === "callback_mute"
              ? { kind: "mute", tokenMint: parsed.tokenMint }
              : {
                  kind: "min",
                  minTradeUsd: parsed.minTradeUsd,
                  walletAddress: parsed.walletAddress,
                };
          const result = await executeTelegramAlertCallback({
            userId: linkRow.user_id,
            action,
            client: supabaseAdmin,
          });
          await answer(result.message, !result.ok);
        }
      } catch {
        await answer("Could not save that filter. Please try again.", true);
      }
    }

    return new Response(JSON.stringify({ ok: true, action: parsed.kind }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // Only tracking/security commands remain active below.
  // 2. Handle Referral Onboarding via /start ref_<code_or_wallet>
  if (parsed.kind === "referral") {
    if (botToken) {
      const text = [
        "🔥 <b>Welcome to CADELYT Wallet Intelligence &amp; Security</b>",
        "",
        `You joined via Referral Code: <code>${parsed.referrerCode}</code>`,
        "",
        "💰 <b>Earn 35% Lifetime Commission:</b>",
        "Invite traders and receive 35% of all 1% platform fees they generate in pure SOL.",
        "",
        `🔗 <b>Your Referral Link:</b>`,
        `<code>https://t.me/${botUsername}?start=ref_${parsed.chatId}</code>`,
        "",
        "Type /help for command list or link your dashboard at https://cadelyt.com",
      ].join("\n");

      await sendTelegramMessage(text, { botToken, chatId: parsed.chatId, timeoutMs: 8000 }, fetch, {
        parse_mode: "HTML",
      });
    }

    return new Response(JSON.stringify({ ok: true, action: "referral_welcome" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 3. Handle Direct Wallet Linking (/link <wallet_address>)
  if (parsed.kind === "direct_link") {
    if (botToken) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const [{ formatWalletUuid }, { validateTrackableWallet }] = await Promise.all([
          import("./wallet-id.server"),
          import("./wallets.functions"),
        ]);
        const check = validateTrackableWallet(parsed.walletAddress);
        if (!check.ok) {
          await sendTelegramMessage(
            "⚠️ <b>Cannot link address:</b> " + check.error,
            { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
            fetch,
            { parse_mode: "HTML" },
          );
          return new Response(JSON.stringify({ ok: true, action: "blocked_link" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        const userId = formatWalletUuid(parsed.walletAddress);

        if (supabaseAdmin.auth?.admin) {
          try {
            await supabaseAdmin.auth.admin.createUser({
              id: userId,
              email: `${parsed.walletAddress.toLowerCase()}@wallet.cadelyt.com`,
              email_confirm: true,
              user_metadata: {
                wallet_address: parsed.walletAddress,
                auth_provider: "solana",
              },
            });
          } catch {
            // Ignored if user already exists
          }
        }

        // Delete any existing link for this chatId to prevent unique constraint conflict on chat_id
        await supabaseAdmin.from("telegram_links").delete().eq("chat_id", parsed.chatId);

        await supabaseAdmin.from("telegram_links").upsert(
          {
            user_id: userId,
            chat_id: parsed.chatId,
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

        await sendTelegramMessage(
          text,
          { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
          fetch,
          { parse_mode: "HTML" },
        );
      } catch (err: unknown) {
        await sendTelegramMessage(
          `❌ Failed to link wallet: ${err instanceof Error ? err.message : "Database error"}`,
          { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
          fetch,
        );
      }
    }

    return new Response(JSON.stringify({ ok: true, action: "direct_link" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 3b. Handle /watch <address> — follow a burner wallet from an alert banner.
  if (parsed.kind === "watch_command") {
    if (botToken) {
      const reply = (text: string) =>
        sendTelegramMessage(text, { botToken, chatId: parsed.chatId, timeoutMs: 8000 }, fetch, {
          parse_mode: "HTML",
          disable_web_page_preview: true,
        });
      try {
        const { data: link, error: linkError } = await supabaseAdmin
          .from("telegram_links")
          .select("user_id")
          .eq("chat_id", parsed.chatId)
          .maybeSingle();
        if (linkError || !link?.user_id) {
          await reply(
            "⚠️ <b>Link your CADELYT account first.</b>\n\nOpen https://cadelyt.com/dashboard and connect Telegram, then send /watch again.",
          );
          return new Response(JSON.stringify({ ok: true, action: "watch_unlinked" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const { validateTrackableWallet } = await import("./wallets.functions");
        const check = validateTrackableWallet(parsed.walletAddress);
        if (!check.ok) {
          await reply(
            `⚠️ <b>Cannot track address:</b> ${escapeHtml(check.error ?? "invalid address")}`,
          );
          return new Response(JSON.stringify({ ok: true, action: "watch_invalid" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        // A token mint passes the static Base58 check; reject it on-chain so it
        // never becomes a tracked wallet from the Telegram side either.
        const { assertTrackableWalletAddress } = await import("./token-address-guard.server");
        const addressCheck = await assertTrackableWalletAddress(parsed.walletAddress);
        if (!addressCheck.ok) {
          await reply(`⚠️ <b>Cannot track address:</b> ${escapeHtml(addressCheck.error)}`);
          return new Response(JSON.stringify({ ok: true, action: "watch_token_mint" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const { data: existing } = await supabaseAdmin
          .from("tracked_wallets")
          .select("id")
          .eq("user_id", link.user_id)
          .eq("address", parsed.walletAddress)
          .maybeSingle();
        if (existing?.id) {
          await reply(
            `👀 <b>Already tracking</b> <code>${parsed.walletAddress}</code>.\n\nUse /wallets to review your watchlist.`,
          );
          return new Response(JSON.stringify({ ok: true, action: "watch_exists" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const { error: insertError } = await supabaseAdmin.from("tracked_wallets").insert({
          user_id: link.user_id,
          address: parsed.walletAddress,
          label: "Burner rotation",
          tags: ["burner"],
        });
        if (insertError) {
          const limitReached = /WALLET_LIMIT_REACHED/i.test(insertError.message ?? "");
          await reply(
            limitReached
              ? "📦 <b>Watchlist limit reached.</b>\n\nPause or remove a wallet in https://cadelyt.com/dashboard before following another."
              : "❌ <b>Could not follow that wallet.</b> Please try again from the dashboard.",
          );
          return new Response(JSON.stringify({ ok: true, action: "watch_failed" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        await reply(
          [
            `✅ <b>Now tracking</b> <code>${parsed.walletAddress}</code>`,
            "",
            "This wallet was moved here from a burner rotation. Alerts start on its next transaction.",
            "Manage the list: https://cadelyt.com/dashboard",
          ].join("\n"),
        );
      } catch {
        await reply("❌ <b>Could not follow that wallet.</b> Please try again in a moment.");
      }
    }

    return new Response(JSON.stringify({ ok: true, action: "watch_command" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 4. Handle Tracking Activity Stats (/stats or /points)
  if (parsed.kind === "points_command") {
    if (botToken) {
      const pointsDb = supabaseAdmin as unknown as TelegramPointsDb;
      const points = await resolveTelegramAirdropActivity(parsed.chatId, pointsDb);
      const text = points.ok
        ? formatTelegramAirdropPoints(points.activity, { isLinked: points.linked })
        : [
            "\u26A0\uFE0F <b>Airdrop points are temporarily unavailable.</b>",
            "",
            "Please try /points again in a moment.",
          ].join("\n");

      await sendTelegramMessage(text, { botToken, chatId: parsed.chatId, timeoutMs: 8000 }, fetch, {
        parse_mode: "HTML",
      });
    }

    return new Response(JSON.stringify({ ok: true, action: "points_checked" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 5. Handle Bot Commands (/referral, /status, /help, /start)
  if (parsed.kind === "command") {
    if (botToken) {
      let text = "";
      if (parsed.command === "/referral" || parsed.command === "/ref") {
        text = [
          "🎁 <b>CADELYT Viral Referral Program</b>",
          "",
          "Earn <b>35% of all platform fees</b> generated by traders you refer.",
          "Commissions are settled directly to your wallet in native SOL.",
          "",
          "🔗 <b>Your Personal Invite Link:</b>",
          `<code>https://t.me/CADELYTbot?start=ref_${parsed.chatId}</code>`,
          "",
          "🌐 <b>Web App:</b> https://cadelyt.com",
        ].join("\n");
      } else if (parsed.command === "/wallets") {
        try {
          const { data: linkRow } = await supabaseAdmin
            .from("telegram_links")
            .select("user_id")
            .eq("chat_id", parsed.chatId)
            .maybeSingle();
          if (!linkRow?.user_id) {
            text = [
              "<b>Monitored Wallets</b>",
              "",
              "Your Telegram chat is not linked yet.",
              "Open https://cadelyt.com/dashboard → Settings to link your account, or use /link &lt;wallet_address&gt;.",
            ].join("\n");
          } else {
            const { data: walletRows } = await supabaseAdmin
              .from("tracked_wallets")
              .select("address, label, is_paused")
              .eq("user_id", linkRow.user_id)
              .order("created_at", { ascending: false })
              .limit(25);
            const list = (walletRows ?? []) as Array<{
              address: string;
              label: string | null;
              is_paused: boolean;
            }>;
            if (list.length === 0) {
              text = [
                "<b>Monitored Wallets</b>",
                "",
                "No wallets in your watchlist yet.",
                "Add a Solana address at https://cadelyt.com/dashboard.",
              ].join("\n");
            } else {
              const formatted = list.map((w, idx) => {
                const name = w.label ? escapeHtml(w.label) : "Target Wallet";
                const shortAddr = `${w.address.slice(0, 4)}…${w.address.slice(-4)}`;
                const badge = w.is_paused ? "⏸ Paused" : "🟢 Active";
                return `${idx + 1}. <b>${name}</b> (<code>${shortAddr}</code>) — ${badge}`;
              });
              text = [
                `<b>Monitored Wallets (${list.length})</b>`,
                "",
                ...formatted,
                "",
                "Manage targets: https://cadelyt.com/dashboard",
              ].join("\n");
            }
          }
        } catch {
          text = "Unable to load wallets right now. Please check https://cadelyt.com/dashboard.";
        }
      } else if (parsed.command === "/status") {
        const statusDb = supabaseAdmin as unknown as TelegramCallbackDb;
        const linked = await resolveTelegramLinkedStatus(parsed.chatId, statusDb);
        let activeWallets: number | undefined;
        let pausedWallets: number | undefined;
        if (linked) {
          try {
            const { data: linkRow } = await supabaseAdmin
              .from("telegram_links")
              .select("user_id")
              .eq("chat_id", parsed.chatId)
              .maybeSingle();
            if (linkRow?.user_id) {
              const { data: walletRows } = await supabaseAdmin
                .from("tracked_wallets")
                .select("is_paused")
                .eq("user_id", linkRow.user_id);
              if (Array.isArray(walletRows)) {
                activeWallets = walletRows.filter(
                  (w: { is_paused?: boolean }) => !w.is_paused,
                ).length;
                pausedWallets = walletRows.filter((w: { is_paused?: boolean }) =>
                  Boolean(w.is_paused),
                ).length;
              }
            }
          } catch {
            // graceful fallback to status without counts
          }
        }
        text = formatTelegramStatusMessage({ linked, activeWallets, pausedWallets });
      } else if (parsed.command === "/start") {
        const statusDb = supabaseAdmin as unknown as TelegramCallbackDb;
        const linked = await resolveTelegramLinkedStatus(parsed.chatId, statusDb);
        if (linked) {
          text = [
            "✅ <b>CADELYT Telegram Alerts are Active & Connected!</b>",
            "",
            "Your Telegram account is permanently linked to your CADELYT dashboard. You do <b>NOT</b> need to reconnect or run /start again.",
            "",
            "⚡ <b>Real-time push alerts are streaming</b> for your monitored wallets.",
            "🛡 Zero-Noise MEV filtering & AML risk screening are active.",
            "",
            "Commands: /wallets · /status · /help",
            "Dashboard: https://cadelyt.com/dashboard",
          ].join("\n");
        } else {
          text = formatTelegramHelpMessage();
        }
      } else {
        text = formatTelegramHelpMessage();
      }

      await sendTelegramMessage(text, { botToken, chatId: parsed.chatId, timeoutMs: 8000 }, fetch, {
        parse_mode: "HTML",
      });
    }

    return new Response(JSON.stringify({ ok: true, action: "command_handled" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 6. Handle Account Linking (/start <token>)
  if (parsed.kind !== "link") {
    // Return 200 to Telegram so it doesn't continually retry non-linking or ignored chatter.
    // `points_command` carries no reason; ignored/invalid do.
    const reason = "reason" in parsed ? parsed.reason : undefined;
    return new Response(JSON.stringify({ ok: true, status: parsed.kind, reason }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  const db = customDb ?? createSupabaseTelegramDb(supabaseAdmin);
  const result = await consumeAndLinkTelegramChat(parsed.token, parsed.chatId, db);

  if (!result.ok) {
    if (result.code === "db_error") {
      // Genuine internal/database error: return HTTP 500 without leaking details
      // so Telegram will retry the webhook delivery.
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Internal server error",
        }),
        {
          status: 500,
          headers: { "content-type": "application/json" },
        },
      );
    }

    if (botToken) {
      let isAlreadyLinked = false;
      if (result.code !== "chat_already_claimed") {
        try {
          const statusDb = (customDb ?? supabaseAdmin) as unknown as TelegramCallbackDb;
          isAlreadyLinked = await resolveTelegramLinkedStatus(parsed.chatId, statusDb);
        } catch {
          isAlreadyLinked = false;
        }
      }

      if (isAlreadyLinked) {
        const alreadyLinkedText = [
          "✅ <b>CADELYT Telegram Alerts are already Connected & Active!</b>",
          "",
          "Your chat is permanently linked to your CADELYT account. You do <b>NOT</b> need to connect again.",
          "",
          "⚡ Real-time alerts for your monitored wallets are active.",
          "Commands: /wallets · /status · /help",
          "Dashboard: https://cadelyt.com/dashboard",
        ].join("\n");
        await sendTelegramMessage(
          alreadyLinkedText,
          { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
          fetch,
          {
            parse_mode: "HTML",
          },
        ).catch(() => {});
      } else {
        const errorText =
          result.code === "chat_already_claimed"
            ? "⚠️ This Telegram account is already linked to another CADELYT account. Disconnect it from your old account first."
            : [
                "⚠️ This connection link has expired or was already used.",
                "",
                "👉 <b>Quick Link:</b> Send <code>/link &lt;your_wallet_address&gt;</code> in this chat to activate alerts immediately.",
                "Or click <b>Connect Telegram</b> at https://cadelyt.com/dashboard",
              ].join("\n");
        await sendTelegramMessage(
          errorText,
          { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
          fetch,
          {
            parse_mode: "HTML",
          },
        ).catch(() => {});
      }
    }

    // Definitive business outcomes (e.g. invalid chat ID, expired or already-consumed token):
    // Return HTTP 200 so Telegram acknowledges and does NOT retry unrecoverable updates.
    return new Response(
      JSON.stringify({
        ok: true,
        linked: false,
        code: result.code,
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  }

  if (botToken) {
    const confirmText = [
      "✅ <b>CADELYT Telegram Alerts Connected!</b>",
      "",
      "🛡 <b>Zero-Spam &amp; AML Shield:</b> Active (signed transactions &amp; high-signal swaps only).",
      "⚡ <b>Live Notifications:</b> You will receive instant alerts here whenever your monitored wallets execute moves.",
      "",
      "Commands: /wallets · /status · /help",
      "Dashboard: https://cadelyt.com/dashboard",
    ].join("\n");
    await sendTelegramMessage(
      confirmText,
      { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
      fetch,
      {
        parse_mode: "HTML",
      },
    ).catch(() => {});
  }

  return new Response(
    JSON.stringify({
      ok: true,
      linked: true,
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    },
  );
}
