/**
 * Telegram Account Linking Token Manager.
 *
 * Provides cryptographically secure, single-use, time-expiring tokens
 * for linking a user's CADELYT account to their Telegram chat ID.
 *
 * Security Requirements:
 * 1. Tokens are high-entropy (32 random bytes from `node:crypto`).
 * 2. Tokens expire within a short lifetime (15 minutes).
 * 3. Tokens are single-use: once consumed, they cannot be reused.
 * 4. Tokens are bound to a specific user_id.
 * 5. Consumption is synchronous and atomic per token: concurrent consumers in
 *    the same process cannot both win.
 *
 * !! DEPLOYMENT LIMITATION — read before shipping !!
 * The token store below is *process memory*. That is acceptable only for a
 * single, long-lived server instance. It is NOT sufficient when:
 *   - the process restarts (an issued token is lost; the user must retry), or
 *   - more than one instance serves traffic (a token issued by instance A is
 *     invisible to instance B, so a webhook hitting B reports `not_found`), or
 *   - the runtime may evict idle instances (serverless / edge).
 * Durable storage requires a small table (see `docs/telegram-linking.md`):
 * a `telegram_link_tokens` row with `token_hash`, `user_id`, `expires_at`,
 * `consumed_at`, plus a single-statement conditional UPDATE so consumption is
 * atomic across instances. That change is deliberately NOT made here (no remote
 * DB mutation in this task).
 *
 * Tokens are never logged and never included in error messages by this module.
 * Callers must keep them out of logs too.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";

export interface TelegramLinkToken {
  token: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  used: boolean;
}

export const DEFAULT_LINK_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes
/** Upper bound on any TTL, so a caller bug cannot mint a long-lived token. */
export const MAX_LINK_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
export const LINK_TOKEN_BYTES = 32;
/** 32 bytes hex-encoded = 64 chars. Anything else is not a token we issued. */
const LINK_TOKEN_RE = /^[a-f0-9]{64}$/;

/**
 * Cap on stored tokens so pathological issuance cannot grow memory without
 * bound. Oldest entries are evicted first.
 */
export const MAX_STORED_LINK_TOKENS = 10_000;

/** Telegram chat ids are numeric; negative for groups/channels. */
const CHAT_ID_RE = /^-?\d{1,20}$/;

export type TelegramLinkError =
  | "not_found"
  | "expired"
  | "already_used"
  | "invalid_token"
  | "invalid_user_id"
  | "invalid_chat_id";

/** In-memory store for link tokens (see the deployment limitation above). */
const tokenStore = new Map<string, TelegramLinkToken>();

/**
 * Generates a single-use linking token for a specific user.
 */
export function createTelegramLinkToken(
  userId: string,
  ttlMs = DEFAULT_LINK_TOKEN_TTL_MS,
  now = Date.now(),
): TelegramLinkToken {
  if (!userId || userId.trim() === "") {
    throw new Error("userId is required to generate a Telegram linking token.");
  }
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error("ttlMs must be a positive number of milliseconds.");
  }
  const effectiveTtl = Math.min(ttlMs, MAX_LINK_TOKEN_TTL_MS);

  // 32 cryptographically random bytes = 64 hex characters
  const token = randomBytes(LINK_TOKEN_BYTES).toString("hex");

  if (tokenStore.size >= MAX_STORED_LINK_TOKENS) {
    const oldest = tokenStore.keys().next();
    if (!oldest.done) tokenStore.delete(oldest.value);
  }

  const entry: TelegramLinkToken = {
    token,
    userId: userId.trim(),
    createdAt: now,
    expiresAt: now + effectiveTtl,
    used: false,
  };

  tokenStore.set(token, entry);
  // Return a copy so a caller mutating the result cannot mutate the store.
  return { ...entry };
}

/**
 * Validates and consumes a Telegram linking token.
 * Single-use: if valid, marks token as used immediately.
 */
export function consumeTelegramLinkToken(
  token: string,
  now = Date.now(),
): { valid: boolean; userId?: string; error?: TelegramLinkError } {
  const clean = typeof token === "string" ? token.trim() : "";
  if (!clean) {
    return { valid: false, error: "invalid_token" };
  }
  // Shape check before any lookup: rejects malformed input cheaply and keeps the
  // store from being probed with arbitrary strings.
  if (!LINK_TOKEN_RE.test(clean)) {
    return { valid: false, error: "invalid_token" };
  }

  const record = tokenStore.get(clean);
  if (!record) {
    return { valid: false, error: "not_found" };
  }

  if (record.used) {
    return { valid: false, error: "already_used" };
  }

  if (!Number.isFinite(now) || now > record.expiresAt) {
    // Expired tokens can never become valid; drop them.
    tokenStore.delete(clean);
    return { valid: false, error: "expired" };
  }

  // Mark as consumed. Atomic within this process: there is no `await` between
  // the checks above and this write.
  record.used = true;
  tokenStore.set(clean, record);

  return {
    valid: true,
    userId: record.userId,
  };
}

/**
 * Consumes a token *for a specific Telegram chat*, binding the association to
 * that chat.
 *
 * The chat id is validated before the token critical section, so a malformed
 * update cannot burn a valid token.
 */
export function consumeTelegramLinkTokenForChat(
  token: string,
  chatId: string | number,
  now = Date.now(),
): { valid: true; userId: string; chatId: string } | { valid: false; error: TelegramLinkError } {
  const rawChat =
    typeof chatId === "number" ? String(chatId) : typeof chatId === "string" ? chatId.trim() : "";
  if (!CHAT_ID_RE.test(rawChat)) {
    return { valid: false, error: "invalid_chat_id" };
  }

  const consumed = consumeTelegramLinkToken(token, now);
  if (!consumed.valid || !consumed.userId) {
    return { valid: false, error: consumed.error ?? "invalid_token" };
  }
  return { valid: true, userId: consumed.userId, chatId: rawChat };
}

/** Constant-time comparison helper for callers that compare tokens directly. */
export function tokensEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Revokes every outstanding token for a user. Returns how many were removed. */
export function revokeTelegramLinkTokensForUser(userId: string): number {
  let removed = 0;
  for (const [key, record] of tokenStore.entries()) {
    if (record.userId === userId.trim()) {
      tokenStore.delete(key);
      removed++;
    }
  }
  return removed;
}

/** Looks up any active, unconsumed, unexpired token for a user. */
export function getActiveTelegramLinkTokenForUser(
  userId: string,
  now = Date.now(),
): TelegramLinkToken | null {
  const cleanId = userId?.trim();
  if (!cleanId) return null;

  for (const record of tokenStore.values()) {
    if (record.userId === cleanId && !record.used && record.expiresAt > now) {
      return { ...record };
    }
  }
  return null;
}

/**
 * Purges expired tokens to prevent memory growth.
 */
export function pruneExpiredTokens(now = Date.now()): number {
  let count = 0;
  for (const [key, record] of tokenStore.entries()) {
    if (now > record.expiresAt || record.used) {
      tokenStore.delete(key);
      count++;
    }
  }
  return count;
}

/** Clears the store (for testing purposes) */
export function _clearTokenStore(): void {
  tokenStore.clear();
}
