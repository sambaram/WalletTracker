/**
 * Telegram webhook command and execution handler.
 *
 * Security invariants:
 * - Every request validates X-Telegram-Bot-Api-Secret-Token in constant time.
 * - User identity is resolved from the verified Telegram chat association.
 * - Wallet mutations are scoped to that user in the database.
 * - Wallet quota is enforced by the tracked_wallets database trigger.
 * - Processed, replayed, malformed, and ignored updates return HTTP 200 so
 *   Telegram does not retry them indefinitely.
 */

import {
  answerTelegramCallbackQuery,
  sendTelegramMessage,
  type TelegramConfig,
  type TelegramSendOptions,
  type TelegramSendResult,
} from "./telegram.server";
import { parseTelegramActionUpdate, verifyWebhookSecret } from "./telegram-link-webhook";
import {
  consumeAndLinkTelegramChat,
  createSupabaseTelegramDb,
  type TelegramLinkingDb,
} from "./telegram-link.server";
import {
  buildTraderExecutionLinks,
  CADELYT_TREASURY_WALLET,
  WSOL_MINT,
} from "./jupiter-swap.server";
import { isValidSolanaAddress } from "./solana";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const TELEGRAM_SEND_TIMEOUT_MS = 8_000;
const TELEGRAM_BOT_USERNAME = "CADELYTbot";
const TELEGRAM_BOT_TOKEN_RE = /^\d+:[A-Za-z0-9_-]+$/;
const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SOLANA_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SNIPE_AMOUNT_RE = /^(?:0\.[0-9]{1,9}|[1-9][0-9]?(?:\.[0-9]{1,9})?)$/;

export const FREE_PLAN_WALLET_LIMIT = 3;
export const PRO_PLAN_WALLET_LIMIT = 25;
export const PRO_PLAN_PRICE_LABEL = "$49 USD";

export type TelegramTrackedWallet = {
  id: string;
  address: string;
  label: string | null;
  isPaused: boolean;
};

export type TelegramAccountEntitlement = {
  userId: string;
  isPro: boolean;
  walletLimit: number;
};

export type TelegramProInvoice = {
  id: string;
  amountLamports: string;
  recipientAddress: string;
  network: string;
  expiresAt: string;
};

export type AddTelegramWalletResult =
  | { ok: true; id: string }
  | {
      ok: false;
      code: "wallet_limit" | "duplicate" | "tracking_unavailable";
      error: string;
    };

export interface TelegramTradingService {
  resolveUserIdByChat(chatId: string): Promise<string | null>;
  getEntitlement(userId: string): Promise<TelegramAccountEntitlement>;
  addWallet(userId: string, address: string, label?: string): Promise<AddTelegramWalletResult>;
  listWallets(userId: string): Promise<TelegramTrackedWallet[]>;
  setWalletPaused(userId: string, walletId: string, paused: boolean): Promise<boolean>;
  removeWallet(userId: string, walletId: string): Promise<boolean>;
  createProInvoice(userId: string): Promise<TelegramProInvoice>;
}

type DatabaseError = { code?: string; message?: string } | null;
type MaybeSingleResult<T> = { data: T | null; error: DatabaseError };
type ListResult<T> = { data: T[] | null; error: DatabaseError };
type MutationResult = { error: DatabaseError };

type TelegramAdminDb = {
  from(table: "telegram_links"): {
    select(columns: "user_id"): {
      eq(
        column: "chat_id",
        value: string,
      ): {
        maybeSingle(): Promise<MaybeSingleResult<{ user_id: string }>>;
      };
    };
  };
  from(table: "subscriptions"): {
    select(columns: "plan_id, status, current_period_end"): {
      eq(
        column: "user_id",
        value: string,
      ): {
        maybeSingle(): Promise<
          MaybeSingleResult<{
            plan_id: string;
            status: string;
            current_period_end: string | null;
          }>
        >;
      };
    };
  };
  from(table: "tracked_wallets"): {
    select(columns: "id, address, label, is_paused"): {
      eq(
        column: "user_id",
        value: string,
      ): {
        order(
          column: "created_at",
          options: { ascending: false },
        ): Promise<
          ListResult<{
            id: string;
            address: string;
            label: string | null;
            is_paused: boolean;
          }>
        >;
      };
    };
    insert(values: {
      user_id: string;
      address: string;
      label: string | null;
      tags: string[];
      checkpoint_at: string;
    }): {
      select(columns: "id"): {
        single(): Promise<MaybeSingleResult<{ id: string }>>;
      };
    };
    update(values: { is_paused: boolean }): {
      eq(
        column: "id",
        value: string,
      ): {
        eq(column: "user_id", value: string): Promise<MutationResult>;
      };
    };
    delete(): {
      eq(
        column: "id",
        value: string,
      ): {
        eq(column: "user_id", value: string): Promise<MutationResult>;
      };
    };
  };
};

export function createTelegramTradingService(client: unknown): TelegramTradingService {
  const db = client as TelegramAdminDb;

  return {
    async resolveUserIdByChat(chatId) {
      const { data, error } = await db
        .from("telegram_links")
        .select("user_id")
        .eq("chat_id", chatId)
        .maybeSingle();
      if (error) throw new Error("Telegram account lookup failed.");
      return data?.user_id ?? null;
    },

    async getEntitlement(userId) {
      const { data, error } = await db
        .from("subscriptions")
        .select("plan_id, status, current_period_end")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw new Error("Subscription lookup failed.");

      const periodEnd = data?.current_period_end ? new Date(data.current_period_end) : null;
      const isPro = Boolean(
        data &&
        data.plan_id === "pro" &&
        (data.status === "active" || data.status === "trialing") &&
        periodEnd &&
        !Number.isNaN(periodEnd.getTime()) &&
        periodEnd.getTime() > Date.now(),
      );

      return {
        userId,
        isPro,
        walletLimit: isPro ? PRO_PLAN_WALLET_LIMIT : FREE_PLAN_WALLET_LIMIT,
      };
    },

    async addWallet(userId, address, label) {
      const { data, error } = await db
        .from("tracked_wallets")
        .insert({
          user_id: userId,
          address,
          label: label || null,
          tags: [],
          checkpoint_at: new Date().toISOString(),
        })
        .select("id")
        .single();

      if (error) {
        if (error.message?.includes("WALLET_LIMIT_REACHED")) {
          return {
            ok: false,
            code: "wallet_limit",
            error: "Your plan's wallet limit has been reached.",
          };
        }
        if (error.code === "23505") {
          return {
            ok: false,
            code: "duplicate",
            error: "This wallet is already on your watchlist.",
          };
        }
        return {
          ok: false,
          code: "tracking_unavailable",
          error: "The wallet could not be added right now.",
        };
      }

      if (!data?.id) {
        return {
          ok: false,
          code: "tracking_unavailable",
          error: "The wallet could not be added right now.",
        };
      }
      return { ok: true, id: data.id };
    },

    async listWallets(userId) {
      const { data, error } = await db
        .from("tracked_wallets")
        .select("id, address, label, is_paused")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      if (error) throw new Error("Watchlist lookup failed.");
      return (data ?? []).map((wallet) => ({
        id: wallet.id,
        address: wallet.address,
        label: wallet.label,
        isPaused: wallet.is_paused,
      }));
    },

    async setWalletPaused(userId, walletId, paused) {
      const { error } = await db
        .from("tracked_wallets")
        .update({ is_paused: paused })
        .eq("id", walletId)
        .eq("user_id", userId);
      return !error;
    },

    async removeWallet(userId, walletId) {
      const { error } = await db
        .from("tracked_wallets")
        .delete()
        .eq("id", walletId)
        .eq("user_id", userId);
      return !error;
    },

    async createProInvoice(userId) {
      const { createSupabaseBillingDb, executeCreateInvoice } = await import("./billing.functions");
      const result = await executeCreateInvoice(createSupabaseBillingDb(client), userId, "pro");
      if (!result.ok) throw new Error(result.error);
      return {
        id: result.invoice.id,
        amountLamports: result.invoice.amount_lamports,
        recipientAddress: result.invoice.recipient_address,
        network: result.invoice.network,
        expiresAt: result.invoice.expires_at,
      };
    },
  };
}

export type TelegramSnipeAction = {
  kind: "callback_snipe";
  callbackQueryId: string;
  chatId: string;
  amountSol: string;
  tokenMint: string;
};

export type InteractiveTelegramAction =
  | TelegramSnipeAction
  | { kind: "callback_track"; callbackQueryId: string; chatId: string; address: string }
  | {
      kind: "callback_mute";
      callbackQueryId: string;
      chatId: string;
      walletId: string;
      paused: boolean;
    }
  | { kind: "callback_remove"; callbackQueryId: string; chatId: string; walletId: string }
  | { kind: "callback_watchlist"; callbackQueryId: string; chatId: string }
  | { kind: "callback_pro"; callbackQueryId: string; chatId: string }
  | { kind: "command_track"; chatId: string; address: string; label?: string }
  | { kind: "command_watchlist"; chatId: string }
  | { kind: "command_pro"; chatId: string }
  | { kind: "command_start"; chatId: string }
  | { kind: "command_help"; chatId: string }
  | {
      kind: "invalid";
      chatId: string | null;
      reason: string;
      callbackQueryId?: string;
    }
  | { kind: "ignored"; reason: string };

type RawTelegramUpdate = {
  callback_query?: {
    id?: unknown;
    data?: unknown;
    message?: { chat?: { id?: unknown; type?: unknown } };
  };
  message?: {
    text?: unknown;
    chat?: { id?: unknown; type?: unknown };
    from?: { is_bot?: unknown };
  };
};

function rawChatId(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string") return value.trim();
  return "";
}

function formatInvalidUsage(command: string): string {
  if (command === "/track") {
    return "Send /track <solana_address> [optional label] to add a wallet.";
  }
  return "That action could not be understood. Send /help for the command guide.";
}

export function parseInteractiveTelegramAction(update: unknown): InteractiveTelegramAction {
  if (!update || typeof update !== "object") {
    return { kind: "invalid", chatId: null, reason: "Malformed webhook payload." };
  }

  const raw = update as RawTelegramUpdate;
  const callback = raw.callback_query;
  if (callback && typeof callback === "object") {
    const callbackQueryId = typeof callback.id === "string" ? callback.id.trim() : "";
    const chatId = rawChatId(callback.message?.chat?.id);
    const data = typeof callback.data === "string" ? callback.data.trim() : "";

    if (!callbackQueryId || !chatId) {
      return {
        kind: "invalid",
        chatId: chatId || null,
        reason: "The Telegram action was incomplete.",
        ...(callbackQueryId ? { callbackQueryId } : {}),
      };
    }

    if (data.startsWith("snipe:")) {
      const [, first = "", second = ""] = data.split(":");
      const firstIsAmount = SNIPE_AMOUNT_RE.test(first);
      const secondIsAmount = SNIPE_AMOUNT_RE.test(second);
      const amountSol = firstIsAmount ? first : secondIsAmount ? second : "";
      const tokenMint = firstIsAmount && BASE58_MINT_RE.test(second) ? second : first;
      const amount = Number(amountSol);

      if (
        amountSol &&
        BASE58_MINT_RE.test(tokenMint) &&
        Number.isFinite(amount) &&
        amount > 0 &&
        amount <= 100
      ) {
        return {
          kind: "callback_snipe",
          callbackQueryId,
          chatId,
          amountSol,
          tokenMint,
        };
      }
    }

    if (data.startsWith("track:")) {
      const address = data.slice("track:".length).trim();
      if (isValidSolanaAddress(address)) {
        return { kind: "callback_track", callbackQueryId, chatId, address };
      }
    }

    const walletAction = /^(mute|unmute|remove):(.+)$/.exec(data);
    if (walletAction) {
      const [, action, walletId = ""] = walletAction;
      if (SOLANA_UUID_RE.test(walletId)) {
        if (action === "remove") {
          return { kind: "callback_remove", callbackQueryId, chatId, walletId };
        }
        return {
          kind: "callback_mute",
          callbackQueryId,
          chatId,
          walletId,
          paused: action === "mute",
        };
      }
    }

    if (data === "watchlist") {
      return { kind: "callback_watchlist", callbackQueryId, chatId };
    }
    if (data === "pro") {
      return { kind: "callback_pro", callbackQueryId, chatId };
    }

    return {
      kind: "invalid",
      chatId,
      callbackQueryId,
      reason: "That CADELYT action is no longer valid.",
    };
  }

  const message = raw.message;
  if (!message || typeof message !== "object") {
    return { kind: "ignored", reason: "not a message update" };
  }
  const chatId = rawChatId(message.chat?.id);
  if (!chatId) {
    return { kind: "invalid", chatId: null, reason: "Missing Telegram chat ID." };
  }
  if (message.chat?.type !== "private") {
    return { kind: "ignored", reason: "private chat required" };
  }
  if (message.from?.is_bot === true) {
    return { kind: "ignored", reason: "sender is a bot" };
  }
  if (typeof message.text !== "string") {
    return { kind: "ignored", reason: "not a text message" };
  }

  const text = message.text.trim();
  const commandMatch = /^\/([a-zA-Z]+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(text);
  if (!commandMatch) {
    return { kind: "ignored", reason: "not a command" };
  }

  const command = `/${commandMatch[1]?.toLowerCase() ?? ""}`;
  const args = commandMatch[2]?.trim() ?? "";

  if (command === "/track") {
    if (!args) {
      return { kind: "invalid", chatId, reason: formatInvalidUsage("/track") };
    }
    const [address = "", ...labelParts] = args.split(/\s+/);
    const label = labelParts.join(" ").trim();
    if (!isValidSolanaAddress(address)) {
      return {
        kind: "invalid",
        chatId,
        reason:
          "That is not a valid Solana wallet address. Send /track followed by the wallet address.",
      };
    }
    if (label.length > 60) {
      return {
        kind: "invalid",
        chatId,
        reason: "Wallet labels must be 60 characters or fewer.",
      };
    }
    return {
      kind: "command_track",
      chatId,
      address,
      ...(label ? { label } : {}),
    };
  }

  if (command === "/watchlist") return { kind: "command_watchlist", chatId };
  if (command === "/pro") return { kind: "command_pro", chatId };
  if (command === "/help") return { kind: "command_help", chatId };
  if (command === "/start" && !args) return { kind: "command_start", chatId };

  // /start <linking-token> and /start ref_<code> are handled by the linking parser.
  return { kind: "ignored", reason: "unhandled command" };
}

export type TelegramWebhookDependencies = {
  botToken?: string;
  trading?: TelegramTradingService;
  sendMessage?: (
    text: string,
    config: TelegramConfig,
    fetchFn?: typeof fetch,
    options?: TelegramSendOptions,
  ) => Promise<TelegramSendResult>;
  answerCallbackQuery?: (
    callbackQueryId: string,
    botToken: string,
    options?: { text?: string; showAlert?: boolean; url?: string },
    fetchFn?: typeof fetch,
  ) => Promise<{ ok: boolean }>;
};

type InteractiveContext = {
  chatId: string;
  botToken: string | null;
  deps: TelegramWebhookDependencies;
  getTrading: () => Promise<TelegramTradingService>;
};

function escapeTelegramHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function shortWallet(address: string): string {
  return address.length > 10 ? `${address.slice(0, 6)}...${address.slice(-4)}` : address;
}

export function formatLamportsAsSol(value: string | bigint | number): string {
  const lamports = BigInt(value);
  if (lamports < 0n) throw new Error("Lamports cannot be negative.");
  const whole = lamports / 1_000_000_000n;
  const fraction = (lamports % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export function buildSnipeExecutionUrl(
  tokenMint: string,
  amountSol: string,
  isPro: boolean,
): string {
  if (!BASE58_MINT_RE.test(tokenMint)) {
    throw new Error("Invalid token mint.");
  }
  if (!SNIPE_AMOUNT_RE.test(amountSol) || Number(amountSol) <= 0 || Number(amountSol) > 100) {
    throw new Error("Invalid snipe amount.");
  }

  const url = new URL(buildTraderExecutionLinks(tokenMint, isPro).jupiterUrl);
  url.searchParams.set("amount", amountSol);
  url.searchParams.set("inputMint", WSOL_MINT);
  url.searchParams.set("outputMint", tokenMint);
  return url.toString();
}

export function buildSolanaPayUrl(invoice: TelegramProInvoice): string {
  if (!isValidSolanaAddress(invoice.recipientAddress)) {
    throw new Error("Invoice recipient is invalid.");
  }
  const amount = formatLamportsAsSol(invoice.amountLamports);
  const params = new URLSearchParams({
    amount,
    label: "CADELYT Pro Pilot",
    message: `${PRO_PLAN_PRICE_LABEL} - 30 days`,
    memo: invoice.id,
  });
  return `solana:${invoice.recipientAddress}?${params.toString()}`;
}

function jsonResponse(payload: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function readBotToken(deps: TelegramWebhookDependencies): string | null {
  const token = deps.botToken?.trim() || process.env["TELEGRAM_BOT_TOKEN"]?.trim() || "";
  return TELEGRAM_BOT_TOKEN_RE.test(token) ? token : null;
}

async function reply(
  context: InteractiveContext,
  text: string,
  options?: TelegramSendOptions,
): Promise<void> {
  if (!context.botToken) return;
  const send = context.deps.sendMessage ?? sendTelegramMessage;
  try {
    await send(
      text,
      { botToken: context.botToken, chatId: context.chatId, timeoutMs: TELEGRAM_SEND_TIMEOUT_MS },
      fetch,
      options,
    );
  } catch {
    // Telegram reply failures must not turn an acknowledged update into a retry storm.
  }
}

async function answerCallback(
  context: InteractiveContext,
  callbackQueryId: string,
  text: string,
  showAlert = false,
): Promise<void> {
  if (!context.botToken) return;
  const answer = context.deps.answerCallbackQuery ?? answerTelegramCallbackQuery;
  try {
    await answer(callbackQueryId, context.botToken, { text, showAlert });
  } catch {
    // Acknowledge failures are non-fatal; the follow-up message still carries the result.
  }
}

async function linkedUserId(context: InteractiveContext): Promise<string | null> {
  const trading = await context.getTrading();
  return trading.resolveUserIdByChat(context.chatId);
}

function linkPrompt(): string {
  return [
    "<b>CADELYT account required</b>",
    "",
    "Link this Telegram chat to your CADELYT dashboard first:",
    "https://cadelyt.com/dashboard?tab=settings",
  ].join("\n");
}

async function trackWallet(
  context: InteractiveContext,
  address: string,
  label?: string,
): Promise<void> {
  const userId = await linkedUserId(context);
  if (!userId) {
    await reply(context, linkPrompt(), { parse_mode: "HTML" });
    return;
  }

  const trading = await context.getTrading();
  const result = await trading.addWallet(userId, address, label);
  if (!result.ok) {
    if (result.code === "wallet_limit") {
      const entitlement = await trading.getEntitlement(userId);
      await reply(
        context,
        [
          "<b>Wallet limit reached</b>",
          "",
          `Your ${entitlement.isPro ? "Pro" : "Free"} plan allows ${entitlement.walletLimit} tracked wallets.`,
          "Upgrade to Pro for 25 wallets and 0% platform fees.",
        ].join("\n"),
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [{ text: `Upgrade to Pro - ${PRO_PLAN_PRICE_LABEL}`, callback_data: "pro" }],
              [
                {
                  text: "Open Dashboard",
                  url: "https://cadelyt.com/dashboard?tab=settings",
                },
              ],
            ],
          },
        },
      );
      return;
    }

    await reply(
      context,
      `<b>${result.code === "duplicate" ? "Already tracked" : "Unable to track wallet"}</b>\n\n${escapeTelegramHtml(result.error)}`,
      { parse_mode: "HTML" },
    );
    return;
  }

  await reply(
    context,
    [
      "<b>Wallet added to live tracking</b>",
      "",
      label ? `Label: <b>${escapeTelegramHtml(label)}</b>` : "Label: not set",
      `Wallet: <code>${escapeTelegramHtml(address)}</code>`,
      "",
      "CADELYT will now monitor this wallet and dispatch qualifying alerts to this chat.",
    ].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "View Watchlist", callback_data: "watchlist" }],
          [{ text: "Open Dashboard", url: "https://cadelyt.com/dashboard" }],
        ],
      },
    },
  );
}

async function sendWatchlist(context: InteractiveContext): Promise<void> {
  const userId = await linkedUserId(context);
  if (!userId) {
    await reply(context, linkPrompt(), { parse_mode: "HTML" });
    return;
  }

  const trading = await context.getTrading();
  const [wallets, entitlement] = await Promise.all([
    trading.listWallets(userId),
    trading.getEntitlement(userId),
  ]);

  if (wallets.length === 0) {
    await reply(
      context,
      [
        "<b>Your watchlist is empty</b>",
        "",
        "Add a Solana wallet with:",
        "<code>/track &lt;address&gt; [label]</code>",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
    return;
  }

  const lines = [
    "<b>CADELYT Watchlist</b>",
    `${wallets.length}/${entitlement.walletLimit} wallet slots in use`,
    "",
    ...wallets.map((wallet, index) => {
      const name = wallet.label ? escapeTelegramHtml(wallet.label) : shortWallet(wallet.address);
      return `${index + 1}. <b>${name}</b> - <code>${shortWallet(wallet.address)}</code> - ${
        wallet.isPaused ? "Muted" : "Live"
      }`;
    }),
  ];

  const inline_keyboard = wallets.map((wallet) => [
    {
      text: wallet.isPaused ? "Unmute" : "Mute",
      callback_data: `${wallet.isPaused ? "unmute" : "mute"}:${wallet.id}`,
    },
    { text: "Remove", callback_data: `remove:${wallet.id}` },
  ]);

  await reply(context, lines.join("\n"), {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard },
  });
}

async function sendProCheckout(context: InteractiveContext): Promise<void> {
  const userId = await linkedUserId(context);
  if (!userId) {
    await reply(context, linkPrompt(), { parse_mode: "HTML" });
    return;
  }

  const trading = await context.getTrading();
  const entitlement = await trading.getEntitlement(userId);
  if (entitlement.isPro) {
    await reply(
      context,
      [
        "<b>CADELYT Pro is active</b>",
        "",
        "You already receive 25 wallet slots and 0% CADELYT platform fees.",
        "Open the dashboard to review your billing period.",
      ].join("\n"),
      {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "Open Billing Dashboard",
                url: "https://cadelyt.com/dashboard#billing-checkout",
              },
            ],
          ],
        },
      },
    );
    return;
  }

  const invoice = await trading.createProInvoice(userId);
  const amountSol = formatLamportsAsSol(invoice.amountLamports);
  const solanaPayUrl = buildSolanaPayUrl(invoice);
  const dashboardUrl = `https://cadelyt.com/dashboard?invoice=${encodeURIComponent(invoice.id)}#billing-checkout`;

  await reply(
    context,
    [
      "<b>CADELYT Pro Pilot</b>",
      "",
      `${PRO_PLAN_PRICE_LABEL} / ${amountSol} SOL for 30 days`,
      "25 tracked wallets",
      "0% CADELYT platform fee on 1-click trades",
      "",
      `Invoice: <code>${escapeTelegramHtml(invoice.id)}</code>`,
      `Expires: ${escapeTelegramHtml(new Date(invoice.expiresAt).toUTCString())}`,
      "",
      "Tap the Solana Pay button to prefill the exact invoice in your wallet.",
    ].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: `Pay ${amountSol} SOL with Solana Pay`, url: solanaPayUrl }],
          [{ text: "Open Dashboard Checkout", url: dashboardUrl }],
        ],
      },
    },
  );
}

async function sendSnipe(
  context: InteractiveContext,
  action: TelegramSnipeAction,
  callbackQueryId?: string,
): Promise<void> {
  if (callbackQueryId) {
    await answerCallback(context, callbackQueryId, `Preparing ${action.amountSol} SOL snipe...`);
  }

  let isPro = false;
  try {
    const userId = await linkedUserId(context);
    if (userId) {
      const trading = await context.getTrading();
      isPro = (await trading.getEntitlement(userId)).isPro;
    }
  } catch {
    // An unverifiable plan fails closed to the Free fee tier.
    isPro = false;
  }

  const executionUrl = buildSnipeExecutionUrl(action.tokenMint, action.amountSol, isPro);
  await reply(
    context,
    [
      "<b>CADELYT 1-Click Snipe</b>",
      "",
      `<b>Amount:</b> ${action.amountSol} SOL`,
      `<b>Token:</b> <code>${escapeTelegramHtml(action.tokenMint)}</code>`,
      `<b>Fee tier:</b> ${isPro ? "Pro - 0% CADELYT fee" : "Free - 1% CADELYT fee"}`,
      "<b>Execution:</b> Jupiter pre-filled swap",
    ].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: `Trade ${action.amountSol} SOL on Jupiter`, url: executionUrl }],
        ],
      },
    },
  );
}

function startMessage(): string {
  return [
    "<b>Welcome to CADELYT</b>",
    "",
    "Your Telegram terminal for Solana smart-money alerts and fast execution.",
    "",
    "<b>Quick start</b>",
    "/track &lt;wallet&gt; [label] - monitor a wallet",
    "/watchlist - manage tracked wallets",
    "/pro - upgrade for 0% platform fees",
    "/help - full command guide",
    "",
    `Connect your dashboard: https://cadelyt.com/dashboard?tab=settings`,
  ].join("\n");
}

function helpMessage(): string {
  return [
    "<b>CADELYT Command Guide</b>",
    "",
    "<b>/start</b> - welcome and setup guide",
    "<b>/track &lt;address&gt; [label]</b> - add a Solana wallet to live tracking",
    "<b>/watchlist</b> - view, mute, unmute, or remove tracked wallets",
    "<b>/pro</b> - create a Solana Pay invoice for CADELYT Pro",
    "<b>/help</b> - show this guide",
    "",
    "Alerts include 1-click Jupiter snipe buttons for 0.5, 1.0, and 2.0 SOL.",
    "Free trades route a 1% CADELYT fee. Pro trades route 0%.",
  ].join("\n");
}

async function handleInteractiveAction(
  action: InteractiveTelegramAction,
  context: InteractiveContext,
): Promise<Response> {
  if (action.kind === "ignored") {
    return jsonResponse({ ok: true, status: "ignored", reason: action.reason });
  }

  if (action.kind === "invalid") {
    if (action.callbackQueryId) {
      await answerCallback(
        context,
        action.callbackQueryId,
        "CADELYT could not process that action.",
        true,
      );
    }
    if (action.chatId) {
      await reply(
        context,
        [
          "<b>CADELYT could not complete that action</b>",
          "",
          escapeTelegramHtml(action.reason),
        ].join("\n"),
        { parse_mode: "HTML" },
      );
    }
    return jsonResponse({ ok: true, status: "ignored", reason: action.reason });
  }

  const callbackQueryId = "callbackQueryId" in action ? action.callbackQueryId : undefined;

  try {
    switch (action.kind) {
      case "callback_snipe":
        await sendSnipe(context, action, callbackQueryId);
        return jsonResponse({ ok: true, action: "snipe_execution_ready" });

      case "callback_track":
        await answerCallback(context, action.callbackQueryId, "Adding wallet...");
        await trackWallet(context, action.address);
        return jsonResponse({ ok: true, action: "wallet_tracked" });

      case "command_track":
        await trackWallet(context, action.address, action.label);
        return jsonResponse({ ok: true, action: "wallet_tracked" });

      case "callback_watchlist":
        await answerCallback(context, action.callbackQueryId, "Loading watchlist...");
        await sendWatchlist(context);
        return jsonResponse({ ok: true, action: "watchlist" });

      case "command_watchlist":
        await sendWatchlist(context);
        return jsonResponse({ ok: true, action: "watchlist" });

      case "callback_mute": {
        await answerCallback(
          context,
          action.callbackQueryId,
          action.paused ? "Muting wallet..." : "Resuming wallet...",
        );
        const userId = await linkedUserId(context);
        if (!userId) {
          await reply(context, linkPrompt(), { parse_mode: "HTML" });
          break;
        }
        const trading = await context.getTrading();
        const updated = await trading.setWalletPaused(userId, action.walletId, action.paused);
        await reply(
          context,
          updated
            ? `<b>${action.paused ? "Wallet muted" : "Wallet resumed"}</b>\n\nUse /watchlist to review your tracked wallets.`
            : "<b>Wallet update failed</b>\n\nPlease try again from /watchlist.",
          { parse_mode: "HTML" },
        );
        break;
      }

      case "callback_remove": {
        await answerCallback(context, action.callbackQueryId, "Removing wallet...", true);
        const userId = await linkedUserId(context);
        if (!userId) {
          await reply(context, linkPrompt(), { parse_mode: "HTML" });
          break;
        }
        const trading = await context.getTrading();
        const removed = await trading.removeWallet(userId, action.walletId);
        await reply(
          context,
          removed
            ? "<b>Wallet removed</b>\n\nThe wallet is no longer monitored by CADELYT."
            : "<b>Wallet removal failed</b>\n\nPlease try again from /watchlist.",
          { parse_mode: "HTML" },
        );
        break;
      }

      case "callback_pro":
        await answerCallback(context, action.callbackQueryId, "Preparing Pro checkout...");
        await sendProCheckout(context);
        return jsonResponse({ ok: true, action: "pro_checkout" });

      case "command_pro":
        await sendProCheckout(context);
        return jsonResponse({ ok: true, action: "pro_checkout" });

      case "command_start":
        await reply(context, startMessage(), {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "Connect Dashboard",
                  url: "https://cadelyt.com/dashboard?tab=settings",
                },
              ],
            ],
          },
        });
        return jsonResponse({ ok: true, action: "start" });

      case "command_help":
        await reply(context, helpMessage(), { parse_mode: "HTML" });
        return jsonResponse({ ok: true, action: "help" });
    }

    return jsonResponse({ ok: true, action: action.kind });
  } catch (error) {
    console.error(
      "telegramInteractiveAction",
      error instanceof Error ? error.message : "unknown_error",
    );
    await reply(
      context,
      "<b>CADELYT is temporarily unavailable</b>\n\nPlease try again in a moment.",
      { parse_mode: "HTML" },
    );
    return jsonResponse({ ok: true, status: "ignored", reason: "temporary_error" });
  }
}

async function handleLegacyReferral(
  chatId: string,
  referrerCode: string,
  botToken: string | null,
  deps: TelegramWebhookDependencies,
): Promise<Response> {
  const botUsername = process.env["TELEGRAM_BOT_USERNAME"]?.trim() || TELEGRAM_BOT_USERNAME;
  const context: InteractiveContext = {
    chatId,
    botToken,
    deps,
    getTrading: async () => {
      throw new Error("Trading service is not needed for referrals.");
    },
  };
  await reply(
    context,
    [
      "<b>Welcome to CADELYT Telemetry &amp; Execution</b>",
      "",
      `Referral code: <code>${escapeTelegramHtml(referrerCode)}</code>`,
      "Earn 35% lifetime commission on platform fees generated by invited traders.",
      "",
      `Your invite link: <code>https://t.me/${botUsername}?start=ref_${chatId}</code>`,
      "",
      "Send /help for the command guide.",
    ].join("\n"),
    { parse_mode: "HTML" },
  );
  return jsonResponse({ ok: true, action: "referral_welcome" });
}

async function handleDirectWalletLink(
  chatId: string,
  walletAddress: string,
  botToken: string | null,
  deps: TelegramWebhookDependencies,
): Promise<Response> {
  const context: InteractiveContext = {
    chatId,
    botToken,
    deps,
    getTrading: async () => {
      throw new Error("Trading service is not needed for legacy linkage.");
    },
  };
  try {
    const { formatWalletUuid } = await import("./wallets.functions");
    const userId = formatWalletUuid(walletAddress);
    const { error } = await supabaseAdmin.from("telegram_links").upsert(
      {
        user_id: userId,
        chat_id: chatId,
        linked_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    if (error) throw new Error("Database error");

    await reply(
      context,
      [
        "<b>CADELYT wallet account linked</b>",
        "",
        `Wallet: <code>${escapeTelegramHtml(walletAddress)}</code>`,
        "Send /help to set up alerts and 1-click execution.",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  } catch {
    await reply(
      context,
      "<b>Wallet linking failed</b>\n\nOpen the CADELYT dashboard to connect securely: https://cadelyt.com/dashboard?tab=settings",
      { parse_mode: "HTML" },
    );
  }
  return jsonResponse({ ok: true, action: "direct_link" });
}

export async function handleTelegramWebhookRequest(
  request: Request,
  customDb?: TelegramLinkingDb,
  deps: TelegramWebhookDependencies = {},
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
  }

  const configuredSecret = process.env["TELEGRAM_WEBHOOK_SECRET"]?.trim();
  if (!configuredSecret) {
    return jsonResponse({ ok: false, error: "Server configuration error" }, 500);
  }

  const secretHeader = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!verifyWebhookSecret(secretHeader, configuredSecret)) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({
      ok: true,
      status: "ignored",
      reason: "Malformed JSON payload.",
    });
  }

  const botToken = readBotToken(deps);
  let tradingPromise: Promise<TelegramTradingService> | null = null;
  const getTrading = () => {
    if (deps.trading) return Promise.resolve(deps.trading);
    tradingPromise ??= Promise.resolve(createTelegramTradingService(supabaseAdmin));
    return tradingPromise;
  };

  const legacy = parseTelegramActionUpdate(body);

  if (legacy.kind === "referral") {
    return handleLegacyReferral(legacy.chatId, legacy.referrerCode, botToken, deps);
  }
  if (legacy.kind === "direct_link") {
    return handleDirectWalletLink(legacy.chatId, legacy.walletAddress, botToken, deps);
  }

  const interactive = parseInteractiveTelegramAction(body);
  if (interactive.kind !== "ignored") {
    const chatId = "chatId" in interactive && interactive.chatId ? interactive.chatId : "";
    if (!chatId) {
      return jsonResponse({
        ok: true,
        status: "ignored",
        reason:
          interactive.kind === "invalid" ? interactive.reason : "Missing Telegram chat context.",
      });
    }
    return handleInteractiveAction(interactive, {
      chatId,
      botToken,
      deps,
      getTrading,
    });
  }

  if (legacy.kind === "callback_snipe") {
    return handleInteractiveAction(
      {
        kind: "callback_snipe",
        callbackQueryId: legacy.id,
        chatId: legacy.chatId,
        amountSol: String(legacy.amountSol),
        tokenMint: legacy.tokenMint,
      },
      {
        chatId: legacy.chatId,
        botToken,
        deps,
        getTrading,
      },
    );
  }

  if (legacy.kind !== "link") {
    return jsonResponse({
      ok: true,
      status: legacy.kind,
      reason: legacy.kind === "command" ? "unhandled command" : legacy.reason,
    });
  }

  const db = customDb ?? createSupabaseTelegramDb(supabaseAdmin);
  const result = await consumeAndLinkTelegramChat(legacy.token, legacy.chatId, db);

  if (!result.ok) {
    if (result.code === "db_error") {
      return jsonResponse({ ok: false, error: "Internal server error" }, 500);
    }
    return jsonResponse({
      ok: true,
      linked: false,
      code: result.code,
    });
  }

  const context: InteractiveContext = {
    chatId: legacy.chatId,
    botToken,
    deps,
    getTrading,
  };
  await reply(
    context,
    [
      "<b>Telegram alerts connected</b>",
      "",
      "Your CADELYT account is now linked to this chat.",
      "Use /track to add a wallet or /help for all commands.",
    ].join("\n"),
    { parse_mode: "HTML" },
  );

  return jsonResponse({ ok: true, linked: true });
}
