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
import { sendTelegramMessage, type TelegramConfig } from "./telegram.server";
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

export function formatTelegramHelpMessage(): string {
  return [
    "<b>CADELYT Wallet Intelligence &amp; Security</b>",
    "",
    "Track wallet activity, isolate noise, and review AML/scam signals.",
    "",
    "<b>Available commands:</b>",
    "/start - Open the bot guide",
    "/link &lt;wallet_address&gt; - Activate alerts for your Telegram chat",
    "/status - Check tracking, noise-filter, and security status",
    "/points - View tracking activity and Season 1 points",
    "/referral - View your referral link",
    "/help - Show this guide",
    "",
    "Alert buttons are read-only: Inspect Forensics, Solscan Tx, and DexScreener.",
  ].join("\n");
}

export function formatTelegramStatusMessage(input: { linked: boolean }): string {
  return [
    "<b>CADELYT Wallet Intelligence &amp; Security</b>",
    "",
    "<b>System status:</b> Operational",
    `<b>Telegram tracking:</b> ${input.linked ? "Linked and receiving alerts" : "Not linked"}`,
    "<b>Zero-Noise filter:</b> Enabled",
    "<b>AML / Scam screening:</b> Enabled",
    "<b>Forensics controls:</b> Read-only",
    "",
    input.linked
      ? "Your alerts are active. Use /help to review commands."
      : "Use /link &lt;wallet_address&gt; to activate tracking alerts.",
  ].join("\n");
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
        `<code>https://t.me/cadelyt_bot?start=ref_${parsed.chatId}</code>`,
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
        const { formatWalletUuid } = await import("./wallets.functions");
        const userId = formatWalletUuid(parsed.walletAddress);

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

  // 4. Handle Airdrop Season 1 Points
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
      } else if (parsed.command === "/status") {
        const statusDb = supabaseAdmin as unknown as TelegramCallbackDb;
        const linked = await resolveTelegramLinkedStatus(parsed.chatId, statusDb);
        text = formatTelegramStatusMessage({ linked });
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
