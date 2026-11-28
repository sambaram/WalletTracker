import { buildTelegramSnipeKeyboard } from "./telegram-alert";
import { shortAddress } from "./solana";
import {
  sendTelegramMessage,
  type TelegramConfig,
  type TelegramSendOptions,
  type TelegramSendResult,
} from "./telegram.server";
import type { TokenDelta } from "./solana-activity";
import { getTokenBuyerConsensus, type TokenBuyerConsensus } from "./token-buyer-consensus.server";

export const PUBLIC_ALERT_MIN_SOL = 5;
const LAMPORTS_PER_SOL = 1_000_000_000n;
const WSOL_MINT = "So11111111111111111111111111111111111111112";
const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export type PublicAlertActivity = {
  id: string;
  wallet_address: string;
  wallet_label?: string | null;
  signature: string;
  status: string;
  classification: string;
  token_deltas?: TokenDelta[] | null;
  sol_delta_lamports?: string | null;
};

export type PublicAlertSignal = {
  kind: "whale" | "accumulation";
  tokenMint: string;
  tokenDelta: string;
  solMoved: number | null;
};

function formatSolAmount(lamports: bigint): string {
  const whole = lamports / LAMPORTS_PER_SOL;
  const fraction = (lamports % LAMPORTS_PER_SOL).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

function positiveTokenDeltas(activity: PublicAlertActivity): TokenDelta[] {
  if (!Array.isArray(activity.token_deltas)) return [];
  return activity.token_deltas.filter((delta) => {
    if (!delta || !BASE58_MINT_RE.test(delta.mint) || delta.mint === WSOL_MINT) return false;
    try {
      return BigInt(delta.amountDelta) > 0n;
    } catch {
      return false;
    }
  });
}

/**
 * Selects only evidence-backed public signals. A row qualifies when the wallet
 * gained a non-WSOL token or moved more than 5 SOL in the transaction.
 */
export function classifyPublicAlert(activity: PublicAlertActivity): PublicAlertSignal | null {
  if (activity.status.toLowerCase() !== "success") return null;

  const tokenDelta = positiveTokenDeltas(activity)[0];
  if (!tokenDelta) return null;

  let solMovedLamports = 0n;
  if (activity.sol_delta_lamports) {
    try {
      const delta = BigInt(activity.sol_delta_lamports);
      solMovedLamports = delta < 0n ? -delta : delta;
    } catch {
      solMovedLamports = 0n;
    }
  }

  const whaleThreshold = BigInt(PUBLIC_ALERT_MIN_SOL) * LAMPORTS_PER_SOL;
  const kind = solMovedLamports > whaleThreshold ? "whale" : "accumulation";
  return {
    kind,
    tokenMint: tokenDelta.mint,
    tokenDelta: tokenDelta.amountDelta,
    solMoved: solMovedLamports > 0n ? Number(formatSolAmount(solMovedLamports)) : null,
  };
}

export function formatPublicChannelAlert(activity: PublicAlertActivity): string | null {
  const signal = classifyPublicAlert(activity);
  if (!signal) return null;

  const wallet =
    activity.wallet_label?.trim() ||
    (BASE58_MINT_RE.test(activity.wallet_address)
      ? shortAddress(activity.wallet_address, 6)
      : "Unknown wallet");
  const signalLabel =
    signal.kind === "whale" ? "Whale-sized token accumulation" : "New token accumulation";

  return [
    "\u{1F40B} <b>CADELYT PUBLIC SIGNAL</b>",
    "",
    `\u{1F4CD} <b>Wallet:</b> ${escapeHtml(wallet)}`,
    `\u{1F3AF} <b>Token Mint:</b> <code>${signal.tokenMint}</code>`,
    `\u{1F4C8} <b>Observed:</b> ${signalLabel}`,
    signal.solMoved !== null
      ? `\u26A1 <b>SOL Flow:</b> ${signal.solMoved.toFixed(9).replace(/\.?0+$/, "")} SOL`
      : null,
    "",
    "<i>On-chain balance change only. Not financial advice.</i>",
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

/**
 * Optional KOL consensus line for the public channel. Returns null when no
 * tracked wallet bought the mint in the window.
 */
export function formatPublicBuyerConsensusLine(
  consensus: TokenBuyerConsensus | null | undefined,
): string | null {
  if (!consensus) return null;
  if (consensus.kolBuyers > 0) {
    const walletPart =
      consensus.walletBuyers > 0 ? ` · ${consensus.walletBuyers} tracked wallets` : "";
    return `\u{1F465} <b>KOL buyers:</b> ${consensus.kolBuyers}${walletPart} (${consensus.windowHours}h)`;
  }
  if (consensus.walletBuyers > 0) {
    return `\u{1F465} <b>${consensus.walletBuyers} tracked wallets bought</b> (${consensus.windowHours}h)`;
  }
  return null;
}

export type PublicChannelDispatchServices = {
  readChannelId?: () => string | null;
  readBotToken?: () => string | null;
  sendTelegramMessage?: (
    text: string,
    config: TelegramConfig,
    fetchFn?: typeof fetch,
    options?: TelegramSendOptions,
  ) => Promise<TelegramSendResult>;
};

function readPublicChannelIdFromEnv(): string | null {
  const value = process.env["TELEGRAM_PUBLIC_CHANNEL_ID"]?.trim();
  return value && /^-?\d{1,20}$/.test(value) ? value : null;
}

function readBotTokenFromEnv(): string | null {
  const token = process.env["TELEGRAM_BOT_TOKEN"]?.trim();
  return token && /^\d+:[A-Za-z0-9_-]+$/.test(token) ? token : null;
}

export async function dispatchPublicChannelAlerts(
  activities: PublicAlertActivity[],
  services: PublicChannelDispatchServices = {},
): Promise<{ eligible: number; sent: number; skipped: boolean; reason?: string }> {
  const candidates = activities
    .map((activity) => ({
      activity,
      signal: classifyPublicAlert(activity),
      message: formatPublicChannelAlert(activity),
    }))
    .filter(
      (
        item,
      ): item is {
        activity: PublicAlertActivity;
        signal: PublicAlertSignal;
        message: string;
      } => item.message !== null && item.signal !== null,
    );
  if (candidates.length === 0) {
    return { eligible: 0, sent: 0, skipped: true, reason: "no_eligible_signals" };
  }

  const channelId = (services.readChannelId ?? readPublicChannelIdFromEnv)();
  if (!channelId) {
    return {
      eligible: candidates.length,
      sent: 0,
      skipped: true,
      reason: "public_channel_not_configured",
    };
  }

  const botToken = (services.readBotToken ?? readBotTokenFromEnv)();
  if (!botToken) {
    return {
      eligible: candidates.length,
      sent: 0,
      skipped: true,
      reason: "bot_not_configured",
    };
  }

  const send = services.sendTelegramMessage ?? sendTelegramMessage;
  let sent = 0;
  for (const candidate of candidates) {
    const buyerConsensus = await getTokenBuyerConsensus(candidate.signal.tokenMint);
    const consensusLine = formatPublicBuyerConsensusLine(buyerConsensus);
    const message = consensusLine ? `${candidate.message}\n\n${consensusLine}` : candidate.message;

    const replyMarkup = buildTelegramSnipeKeyboard({
      tokenMint: candidate.signal.tokenMint,
      signature: candidate.activity.signature,
      walletAddress: candidate.activity.wallet_address,
    });
    const result = await send(message, { botToken, chatId: channelId, timeoutMs: 8000 }, fetch, {
      parse_mode: "HTML",
      // Keep channel posts compact: the inline keyboard carries the links.
      disable_web_page_preview: true,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
    if (result.ok) {
      sent++;
      continue;
    }
    if (result.kind === "rate_limited" || result.status === 429) {
      return {
        eligible: candidates.length,
        sent,
        skipped: true,
        reason: "telegram_rate_limited",
      };
    }
    return {
      eligible: candidates.length,
      sent,
      skipped: true,
      reason: "telegram_delivery_failed",
    };
  }

  return { eligible: candidates.length, sent, skipped: false };
}
