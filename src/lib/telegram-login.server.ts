/**
 * CADELYT — one-tap web login for Telegram-native accounts.
 *
 * The bot sends `https://cadelyt.com/api/telegram-login?t=<64 hex>`. This
 * handler consumes the single-use token, asks Supabase for a magic link for the
 * SAME auth user, and redirects the browser to `/auth/callback` with the
 * hashed token. The callback verifies it with `verifyOtp` and the dashboard
 * opens with the Telegram user's wallet list.
 *
 * SECURITY:
 *  - tokens are 256-bit random values; only their SHA-256 hashes exist in the DB;
 *  - a token can be consumed exactly once and expires after 10 minutes;
 *  - the redirect target is a fixed same-origin auth path, never request input;
 *  - raw tokens and hashed Supabase tokens are never logged.
 */

import {
  consumeTelegramLoginToken,
  createTelegramMagicLoginUrl,
  resolveTelegramWebOrigin,
} from "./telegram-identity.server";

export type TelegramLoginHandlerOptions = {
  /** Injectable Supabase admin client (tests / non-default environments). */
  client?: unknown;
  /** Injectable public origin; defaults to APP_URL/SITE_URL. */
  webOrigin?: string;
  now?: Date;
};

function redirectResponse(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      location,
      "cache-control": "no-store, max-age=0",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

/** Same-origin fallback when the token is invalid, used or expired. */
export function telegramLoginErrorUrl(webOrigin?: string): string {
  const origin = webOrigin ?? resolveTelegramWebOrigin();
  return `${origin}/auth?mode=signin&error=telegram_login`;
}

export async function handleTelegramLoginRequest(
  request: Request,
  options: TelegramLoginHandlerOptions = {},
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), {
      status: 405,
      headers: { "content-type": "application/json" },
    });
  }

  const webOrigin = options.webOrigin ?? resolveTelegramWebOrigin();
  let client = options.client;
  if (!client) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      client = supabaseAdmin;
    } catch {
      client = null;
    }
  }
  if (!client) return redirectResponse(telegramLoginErrorUrl(webOrigin));

  let rawToken = "";
  try {
    rawToken = new URL(request.url).searchParams.get("t")?.trim() ?? "";
  } catch {
    rawToken = "";
  }

  const consumed = await consumeTelegramLoginToken(rawToken, client, options.now ?? new Date());
  if (!consumed) return redirectResponse(telegramLoginErrorUrl(webOrigin));

  const magicUrl = await createTelegramMagicLoginUrl({
    userId: consumed.userId,
    nextPath: consumed.nextPath,
    client,
    webOrigin,
  });
  if (!magicUrl) return redirectResponse(telegramLoginErrorUrl(webOrigin));

  return redirectResponse(magicUrl);
}
