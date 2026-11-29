/**
 * Telegram webhook payload parsing for the account-linking flow.
 *
 * WHAT THIS IS: the pure, offline-testable half of Telegram update handling —
 * constant-time webhook-secret verification, update-shape validation, and the
 * extraction of linking, command, group, callback and checkout actions.
 *
 * It feeds two production entry points that share one handler:
 *   1. the HTTP route `src/routes/api/telegram-webhook.ts`; and
 *   2. the Fly.io long-polling daemon (`scripts/telegram-bot-runner.ts`), which
 *      deletes any webhook and calls `handleTrustedTelegramUpdate` directly.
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
    chat?: { id?: unknown; type?: unknown; title?: unknown };
    from?: { id?: unknown; is_bot?: unknown };
  };
  my_chat_member?: {
    chat?: { id?: unknown; type?: unknown; title?: unknown };
    from?: { id?: unknown; is_bot?: unknown };
    new_chat_member?: { status?: unknown };
  };
  callback_query?: {
    from?: { id?: unknown; is_bot?: unknown };
    message?: { chat?: { id?: unknown; type?: unknown; title?: unknown } };
  };
};

export type TelegramUpdateContext = {
  chatId: string | null;
  chatType: string | null;
  chatTitle: string | null;
  /** Telegram user id of the sender (or the actor in a membership update). */
  fromId: string | null;
  isBotSender: boolean;
  /** Present only for `my_chat_member` updates; the bot's new membership state. */
  botMembershipStatus: string | null;
};

function numericId(value: unknown): string | null {
  const text =
    typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  return /^-?[0-9]{1,20}$/.test(text) ? text : null;
}

/**
 * Reads the routing facts the group flow needs without widening every parser
 * variant: chat id/type/title, sender id, and the bot's own membership status.
 * Pure and update-shaped; never trusts or logs message content.
 */
export function extractTelegramUpdateContext(update: unknown): TelegramUpdateContext {
  const u = (update && typeof update === "object" ? update : {}) as MinimalUpdate;
  const membership = u.my_chat_member;
  const message = u.message;
  const callback = u.callback_query;
  const chat = membership?.chat ?? message?.chat ?? callback?.message?.chat;
  const from = membership?.from ?? message?.from ?? callback?.from;
  const status = membership?.new_chat_member?.status;
  return {
    chatId: numericId(chat?.id),
    chatType: typeof chat?.type === "string" ? chat.type : null,
    chatTitle: typeof chat?.title === "string" ? chat.title : null,
    fromId: numericId(from?.id),
    isBotSender: from?.is_bot === true,
    botMembershipStatus: typeof status === "string" ? status : null,
  };
}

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
  | { kind: "watch_command"; chatId: string; walletAddress: string }
  | { kind: "remove_command"; chatId: string; walletAddress: string }
  | { kind: "referral"; chatId: string; referrerCode: string }
  | { kind: "points_command"; chatId: string }
  | { kind: "command"; chatId: string; command: string }
  | {
      kind: "group_command";
      chatId: string;
      action: "status" | "min" | "on" | "off";
      minTradeUsd?: number;
    }
  | {
      kind: "callback_mute";
      chatId: string;
      callbackQueryId: string;
      tokenMint: string;
    }
  | {
      kind: "callback_unmute";
      chatId: string;
      callbackQueryId: string;
      tokenMint: string;
    }
  | {
      kind: "callback_reset_min";
      chatId: string;
      callbackQueryId: string;
      walletAddress: string;
    }
  | {
      kind: "callback_min";
      chatId: string;
      callbackQueryId: string;
      minTradeUsd: number;
      walletAddress: string;
    }
  | {
      kind: "callback_menu";
      chatId: string;
      callbackQueryId: string;
      action: TelegramMenuAction;
    }
  | {
      kind: "callback_filter";
      chatId: string;
      callbackQueryId: string;
      field: "min" | "action" | "transfers";
      value: string;
    }
  | {
      kind: "callback_pay";
      chatId: string;
      callbackQueryId: string;
      planId: "trial" | "starter" | "pro";
      asset: "usdc";
    }
  | {
      kind: "callback_paycheck";
      chatId: string;
      callbackQueryId: string;
      invoiceId: string;
    }
  | {
      kind: "paste_wallet";
      chatId: string;
      walletAddress: string;
      label: string | null;
    }
  | { kind: "ignored"; reason: string }
  | { kind: "invalid"; reason: string };

export type TelegramMenuAction =
  "add" | "wallets" | "filters" | "settings" | "home" | "upgrade" | "web";

const CALLBACK_MUTE_RE = /^mute:([1-9A-HJ-NP-Za-km-z]{32,44})$/;
const CALLBACK_UNMUTE_RE = /^unmute:([1-9A-HJ-NP-Za-km-z]{32,44})$/;
const CALLBACK_RESET_MIN_RE = /^reset:([1-9A-HJ-NP-Za-km-z]{32,44})$/;
const CALLBACK_MIN_RE = /^min:(\d{1,5}):([1-9A-HJ-NP-Za-km-z]{32,44})$/;
const CALLBACK_MENU_RE = /^menu:(add|samples|wallets|filters|settings|home|upgrade|web)$/;
const CALLBACK_FILTER_RE = /^fset:(min|action|transfers):([a-z0-9_]+)$/;
const CALLBACK_PAY_RE = /^pay:usdc:(trial|starter|pro)$/;
const CALLBACK_PAYCHECK_RE =
  /^paycheck:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const PASTE_WALLET_RE = /^([1-9A-HJ-NP-Za-km-z]{32,44})(?:\s+([^\r\n]{1,64}))?$/;

type CallbackQueryUpdate = {
  callback_query?: {
    id?: unknown;
    data?: unknown;
    message?: {
      chat?: { id?: unknown };
    };
  };
};

/**
 * Parses any incoming Telegram update, handling:
 * 1. The alert quick actions (mute a token 24h, raise one wallet's minimum) and
 *    their undo counterparts from the settings hub (`unmute:`, `reset:`).
 * 2. `/start <token>` account linking tokens.
 * 3. `/start ref_<code_or_wallet>` referral onboarding.
 * 4. Bot commands (`/start`, `/menu`, `/settings`, `/status`, `/referral`).
 */
export function parseTelegramActionUpdate(update: unknown): TelegramActionUpdate {
  if (!update || typeof update !== "object") {
    return { kind: "invalid", reason: "not an object" };
  }

  // 1. Callback queries: ONLY the two alert-filter shortcuts are actionable.
  //    Anything else (legacy execution data, unknown namespaces) is ignored.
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

    const muteMatch = CALLBACK_MUTE_RE.exec(rawData);
    if (muteMatch?.[1]) {
      return {
        kind: "callback_mute",
        chatId,
        callbackQueryId: queryId,
        tokenMint: muteMatch[1],
      };
    }

    // Undo actions from the settings hub. Same address validation as the
    // create actions, so a malformed callback can never reach a delete.
    const unmuteMatch = CALLBACK_UNMUTE_RE.exec(rawData);
    if (unmuteMatch?.[1]) {
      return {
        kind: "callback_unmute",
        chatId,
        callbackQueryId: queryId,
        tokenMint: unmuteMatch[1],
      };
    }

    const resetMinMatch = CALLBACK_RESET_MIN_RE.exec(rawData);
    if (resetMinMatch?.[1]) {
      return {
        kind: "callback_reset_min",
        chatId,
        callbackQueryId: queryId,
        walletAddress: resetMinMatch[1],
      };
    }

    const minMatch = CALLBACK_MIN_RE.exec(rawData);
    if (minMatch?.[1] && minMatch[2]) {
      const minTradeUsd = Number(minMatch[1]);
      if (Number.isFinite(minTradeUsd) && minTradeUsd >= 50 && minTradeUsd <= 5_000) {
        return {
          kind: "callback_min",
          chatId,
          callbackQueryId: queryId,
          minTradeUsd,
          walletAddress: minMatch[2],
        };
      }
    }

    const menuMatch = CALLBACK_MENU_RE.exec(rawData);
    if (menuMatch?.[1]) {
      return {
        kind: "callback_menu",
        chatId,
        callbackQueryId: queryId,
        action: menuMatch[1] as TelegramMenuAction,
      };
    }

    const filterMatch = CALLBACK_FILTER_RE.exec(rawData);
    if (filterMatch?.[1] && filterMatch[2]) {
      const field = filterMatch[1] as "min" | "action" | "transfers";
      const value = filterMatch[2];
      const valid =
        (field === "min" && ["100", "500", "1000"].includes(value)) ||
        (field === "action" && ["buy", "both"].includes(value)) ||
        (field === "transfers" && ["on", "off"].includes(value));
      if (valid) {
        return { kind: "callback_filter", chatId, callbackQueryId: queryId, field, value };
      }
    }

    const payMatch = CALLBACK_PAY_RE.exec(rawData);
    if (payMatch?.[1]) {
      return {
        kind: "callback_pay",
        chatId,
        callbackQueryId: queryId,
        planId: payMatch[1] as "trial" | "starter" | "pro",
        asset: "usdc",
      };
    }

    const paycheckMatch = CALLBACK_PAYCHECK_RE.exec(rawData);
    if (paycheckMatch?.[1]) {
      return {
        kind: "callback_paycheck",
        chatId,
        callbackQueryId: queryId,
        invoiceId: paycheckMatch[1].toLowerCase(),
      };
    }

    return {
      kind: "ignored",
      reason: rawData ? "unsupported callback action" : "missing callback data",
    };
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
      // Check for /link <wallet_address> or /start <wallet_address>
      const linkMatch = /^\/(?:start|link)(?:@\w+)?(?:\s+([1-9A-HJ-NP-Za-km-z]{32,44}))\s*$/.exec(
        text,
      );
      if (linkMatch && linkMatch[1]) {
        return {
          kind: "direct_link",
          chatId,
          walletAddress: linkMatch[1],
        };
      }

      // /watch <wallet_address> — follow a burner wallet from the alert banner.
      const watchMatch = /^\/watch(?:@\w+)?\s+([1-9A-HJ-NP-Za-km-z]{32,44})\s*$/.exec(text);
      if (watchMatch && watchMatch[1]) {
        return {
          kind: "watch_command",
          chatId,
          walletAddress: watchMatch[1],
        };
      }

      // /remove <wallet_address> (alias /unwatch) — stop tracking a wallet.
      const removeMatch = /^\/(?:remove|unwatch)(?:@\w+)?\s+([1-9A-HJ-NP-Za-km-z]{32,44})\s*$/.exec(text);
      if (removeMatch && removeMatch[1]) {
        return {
          kind: "remove_command",
          chatId,
          walletAddress: removeMatch[1],
        };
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

      if (/^\/(?:points|stats)(?:@\w+)?\s*$/.test(text)) {
        return { kind: "points_command", chatId };
      }

      // Group-mode configuration. Only valid in a group; the handler enforces
      // that and verifies the sender is an admin before writing anything.
      const groupMatch = /^\/group(?:@\w+)?(?:\s+(min|on|off)(?:\s+([0-9]{1,4}))?)?\s*$/i.exec(
        text,
      );
      if (groupMatch) {
        const action = (groupMatch[1]?.toLowerCase() ?? "status") as
          "status" | "min" | "on" | "off";
        if (action === "min") {
          const minTradeUsd = Number(groupMatch[2]);
          // 0 clears the floor, so an admin can mirror every alert again.
          if (Number.isFinite(minTradeUsd) && minTradeUsd >= 0 && minTradeUsd <= 5_000) {
            return { kind: "group_command", chatId, action, minTradeUsd };
          }
          return { kind: "group_command", chatId, action: "status" };
        }
        return { kind: "group_command", chatId, action };
      }

      if (
        text.startsWith("/help") ||
        text.startsWith("/status") ||
        text.startsWith("/start") ||
        text.startsWith("/wallets") ||
        text.startsWith("/settings") ||
        text.startsWith("/filters") ||
        text.startsWith("/menu")
      ) {
        return { kind: "command", chatId, command: text.split(" ")[0]?.split("@")[0] ?? "/help" };
      }

      // Zero-friction onboarding: a bare Solana address, optionally followed by
      // a name, is a wallet-add request. Commands and signatures never match
      // this shape.
      const pasteMatch = PASTE_WALLET_RE.exec(text);
      if (pasteMatch?.[1]) {
        const label = pasteMatch[2]?.trim();
        return {
          kind: "paste_wallet",
          chatId,
          walletAddress: pasteMatch[1],
          label: label ? label : null,
        };
      }
    }
  }

  return linkResult;
}
