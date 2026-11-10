/**
 * Telegram webhook payload parsing for the account-linking flow.
 *
 * WHAT THIS IS: the pure, offline-testable half of `/start <token>` handling —
 * validating the secret header, validating the update shape, and extracting a
 * `{ chatId, token }` pair from a private chat.
 *
 * WHAT THIS IS NOT: a deployed endpoint. No route or server function serves a
 * webhook today, so this module is never reached by real Telegram traffic.
 * Wiring it up requires (all out of scope for this pass):
 *   1. a route that verifies `X-Telegram-Bot-Api-Secret-Token` in constant time
 *      against `TELEGRAM_WEBHOOK_SECRET`;
 *   2. `consumeTelegramLinkTokenForChat()` (or the durable SQL equivalent);
 *   3. persisting the association in `public.telegram_links` (migration 0007);
 *   4. registering the webhook with Telegram and rotating the secret.
 *
 * SECURITY: never log an update payload — it contains the linking token.
 */

import { createHash, timingSafeEqual } from "node:crypto";

/** Only private chats may link an account. */
export type LinkUpdate =
  | { kind: "link"; chatId: string; token: string }
  | { kind: "ignored"; reason: string }
  | { kind: "invalid"; reason: string };

const COMMAND_RE = /^\/start(?:@\w+)?(?:\s+([A-Za-z0-9_-]+))?\s*$/;

/**
 * Constant-time check of Telegram's webhook secret header.
 *
 * Telegram sends `X-Telegram-Bot-Api-Secret-Token` on every request when a
 * secret is registered with `setWebhook`. An unset expected secret must NOT be
 * treated as "accept everything": callers fail closed here.
 */
export function verifyWebhookSecret(
  headerValue: string | null | undefined,
  expectedSecret: string | null | undefined,
): boolean {
  if (!expectedSecret || !headerValue) return false;
  const a = Buffer.from(headerValue, "utf8");
  const b = Buffer.from(expectedSecret, "utf8");
  const hashA = createHash("sha256").update(a).digest();
  const hashB = createHash("sha256").update(b).digest();
  return timingSafeEqual(hashA, hashB) && a.length === b.length;
}

type MinimalUpdate = {
  update_id?: unknown;
  message?: {
    text?: unknown;
    chat?: { id?: unknown; type?: unknown };
    from?: { id?: unknown; is_bot?: unknown };
  };
};

/**
 * Extracts a linking attempt from a Telegram update.
 *
 * Only a `/start <token>` message in a private chat, sent by a non-bot sender,
 * produces a `link` result. Anything else is `ignored` (normal Telegram
 * chatter) or `invalid` (malformed shape), and must never be logged verbatim.
 */
export function parseTelegramLinkUpdate(update: unknown): LinkUpdate {
  if (!update || typeof update !== "object") {
    return { kind: "invalid", reason: "not an object" };
  }
  const u = update as MinimalUpdate;
  if (!u.message || typeof u.message !== "object") {
    return { kind: "ignored", reason: "not a message update" };
  }

  const chat = u.message.chat;
  if (!chat || typeof chat !== "object") {
    return { kind: "invalid", reason: "missing chat" };
  }
  if (chat.type !== "private") {
    // Group/channel chats must never be able to bind an account silently.
    return { kind: "ignored", reason: "not a private chat" };
  }

  const chatIdRaw = chat.id;
  const chatId =
    typeof chatIdRaw === "number"
      ? String(chatIdRaw)
      : typeof chatIdRaw === "string"
        ? chatIdRaw.trim()
        : "";
  if (!/^-?\d{1,20}$/.test(chatId)) {
    return { kind: "invalid", reason: "missing chat id" };
  }

  if (u.message.from && typeof u.message.from === "object" && u.message.from.is_bot === true) {
    return { kind: "ignored", reason: "sender is a bot" };
  }

  const text = u.message.text;
  if (typeof text !== "string") {
    return { kind: "ignored", reason: "not a text message" };
  }

  const match = COMMAND_RE.exec(text.trim());
  if (!match) {
    return { kind: "ignored", reason: "not a start command" };
  }

  const token = match[1];
  if (!token) {
    return { kind: "ignored", reason: "start without token" };
  }
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return { kind: "invalid", reason: "malformed token" };
  }

  return { kind: "link", chatId, token };
}
