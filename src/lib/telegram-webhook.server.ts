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

import { verifyWebhookSecret, parseTelegramLinkUpdate } from "./telegram-link-webhook";
import {
  consumeAndLinkTelegramChat,
  createSupabaseTelegramDb,
  type TelegramLinkingDb,
} from "./telegram-link.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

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

  const expectedSecret = process.env["TELEGRAM_WEBHOOK_SECRET"]?.trim();
  if (!expectedSecret) {
    // Fail closed: if webhook secret is not configured on the server, reject everything
    return new Response(JSON.stringify({ ok: false, error: "Server configuration error" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }

  const secretHeader = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!verifyWebhookSecret(secretHeader, expectedSecret)) {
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

  const parsed = parseTelegramLinkUpdate(body);
  if (parsed.kind !== "link") {
    // Return 200 to Telegram so it doesn't continually retry non-linking or ignored chatter
    return new Response(JSON.stringify({ ok: true, status: parsed.kind, reason: parsed.reason }), {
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
