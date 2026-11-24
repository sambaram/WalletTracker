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

export type TelegramActionUpdate =
  | { kind: "link"; chatId: string; token: string }
  | { kind: "direct_link"; chatId: string; walletAddress: string }
  | { kind: "callback_snipe"; id: string; chatId: string; tokenMint: string; amountSol: number }
  | { kind: "callback_snipe_custom"; id: string; chatId: string; tokenMint: string }
  | { kind: "snipe_command"; chatId: string; tokenMint: string; amountSol: number }
  | { kind: "referral"; chatId: string; referrerCode: string }
  | { kind: "points_command"; chatId: string }
  | { kind: "command"; chatId: string; command: string }
  | { kind: "ignored"; reason: string }
  | { kind: "invalid"; reason: string };

type CallbackQueryUpdate = {
  callback_query?: {
    id?: unknown;
    data?: unknown;
    message?: {
      chat?: { id?: unknown };
    };
  };
};

const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_SNIPE_SOL = 1000;
const LAMPORTS_PER_SOL = 1_000_000_000n;

/**
 * Parses a decimal SOL amount into exact lamports, or null when it must be
 * refused.
 *
 * Fail-closed by construction:
 * - only unsigned decimal notation is accepted (`1`, `0.5`, `1.500`) — no
 *   exponent, sign, hex, comma, or unicode digits;
 * - sub-lamport values (`0.0000000001`, or non-zero precision beyond 9
 *   decimals) are refused because no Solana transaction can move them;
 * - zero and amounts above MAX_SNIPE_SOL are refused;
 * - arithmetic is BigInt, so float rounding can never make a dust value
 *   payable.
 *
 * Mints are validated by base58 *shape* only: token existence cannot be proven
 * without an RPC lookup, and the bot emits preview links, never a signed
 * transaction.
 */
function parseSnipeSolToLamports(value: string): bigint | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return null;

  const whole = match[1] ?? "";
  const fraction = match[2] ?? "";
  // Precision beyond lamport scale is only acceptable when it is all zeros.
  if (fraction.length > 9 && !/^0+$/.test(fraction.slice(9))) return null;

  const paddedFraction = `${fraction}000000000`.slice(0, 9);
  const lamports = BigInt(whole) * LAMPORTS_PER_SOL + BigInt(paddedFraction);
  if (lamports <= 0n) return null;
  if (lamports > BigInt(MAX_SNIPE_SOL) * LAMPORTS_PER_SOL) return null;
  return lamports;
}

function lamportsToSolAmount(lamports: bigint): number {
  return Number(lamports) / Number(LAMPORTS_PER_SOL);
}

/**
 * Parses any incoming Telegram update, handling:
 * 1. Callback queries from inline keyboard Snipe buttons.
 * 2. `/start <token>` account linking tokens.
 * 3. `/start ref_<code_or_wallet>` referral onboarding.
 * 4. Bot commands (`/start`, `/help`, `/referral`).
 */
export function parseTelegramActionUpdate(update: unknown): TelegramActionUpdate {
  if (!update || typeof update !== "object") {
    return { kind: "invalid", reason: "not an object" };
  }

  // 1. Check for callback query (e.g. Snipe button click)
  const cbUpdate = update as CallbackQueryUpdate;
  if (cbUpdate.callback_query && typeof cbUpdate.callback_query === "object") {
    const cb = cbUpdate.callback_query;
    const queryId = typeof cb.id === "string" ? cb.id : "";
    const rawData = typeof cb.data === "string" ? cb.data.trim() : "";
    const chatIdRaw = cb.message?.chat?.id;
    const chatId =
      typeof chatIdRaw === "number"
        ? String(chatIdRaw)
        : typeof chatIdRaw === "string"
          ? chatIdRaw.trim()
          : "";

    if (!queryId || !chatId) {
      return { kind: "invalid", reason: "missing callback query id or chat id" };
    }

    if (rawData.startsWith("snipe:")) {
      const parts = rawData.split(":");
      const mint = parts[1]?.trim() ?? "";
      const amountStr = parts[2]?.trim() ?? "";

      if (BASE58_MINT_RE.test(mint)) {
        if (amountStr === "custom") {
          return {
            kind: "callback_snipe_custom",
            id: queryId,
            chatId,
            tokenMint: mint,
          };
        }

        const amountLamports = parseSnipeSolToLamports(amountStr);
        if (amountLamports !== null) {
          return {
            kind: "callback_snipe",
            id: queryId,
            chatId,
            tokenMint: mint,
            amountSol: lamportsToSolAmount(amountLamports),
          };
        }
      }
    }

    return { kind: "ignored", reason: "unrecognized callback data" };
  }

  // 2. Fall back to standard message handling
  const linkResult = parseTelegramLinkUpdate(update);
  if (linkResult.kind === "link") {
    return linkResult;
  }

  // 3. Check for referral or commands if it was ignored by parseTelegramLinkUpdate
  const u = update as MinimalUpdate;
  if (u.message && typeof u.message === "object") {
    const chat = u.message.chat;
    const chatIdRaw = chat?.id;
    const chatId =
      typeof chatIdRaw === "number"
        ? String(chatIdRaw)
        : typeof chatIdRaw === "string"
          ? chatIdRaw.trim()
          : "";

    const text = typeof u.message.text === "string" ? u.message.text.trim() : "";
    if (chatId && text) {
      // Check for /link <wallet_address>
      const linkMatch = /^\/link(?:@\w+)?(?:\s+([1-9A-HJ-NP-Za-km-z]{32,44}))\s*$/.exec(text);
      if (linkMatch && linkMatch[1]) {
        return {
          kind: "direct_link",
          chatId,
          walletAddress: linkMatch[1],
        };
      }

      // Check for /snipe <mint> <amount>
      const snipeMatch =
        /^\/snipe(?:@\w+)?(?:\s+([1-9A-HJ-NP-Za-km-z]{32,44}))(?:\s+([0-9]+(?:\.[0-9]+)?))\s*$/.exec(
          text,
        );
      if (snipeMatch && snipeMatch[1] && snipeMatch[2]) {
        const amountLamports = parseSnipeSolToLamports(snipeMatch[2]);
        if (amountLamports !== null) {
          return {
            kind: "snipe_command",
            chatId,
            tokenMint: snipeMatch[1],
            amountSol: lamportsToSolAmount(amountLamports),
          };
        }
      }

      // Check for /start ref_<code_or_wallet>
      const refMatch = /^\/start(?:@\w+)?\s+ref_([A-Za-z0-9_-]+)$/.exec(text);
      if (refMatch && refMatch[1]) {
        return {
          kind: "referral",
          chatId,
          referrerCode: refMatch[1],
        };
      }

      if (text.startsWith("/referral") || text.startsWith("/ref")) {
        return { kind: "command", chatId, command: "/referral" };
      }

      if (/^\/points(?:@\w+)?\s*$/.test(text)) {
        return { kind: "points_command", chatId };
      }

      if (text.startsWith("/help") || text.startsWith("/start")) {
        return { kind: "command", chatId, command: text.split(" ")[0]?.split("@")[0] ?? "/help" };
      }
    }
  }

  return linkResult;
}
