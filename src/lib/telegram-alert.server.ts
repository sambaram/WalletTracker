/**
 * Server-side structured Telegram alert formatting for established BUY activity.
 *
 * SCOPE: pure formatting. No I/O, no database, no network, no environment reads.
 * The caller must establish `swap_direction === "buy"` from on-chain token
 * deltas before using this module.
 *
 * HONESTY RULES:
 *  - Volume comes from the wallet's exact signed lamport delta only. Negative
 *    delta means SOL was spent; positive/zero yields no volume claim.
 *  - USD value and venue are rendered ONLY when a verified caller supplies
 *    them. There is no price oracle here, so no USD figure is ever invented.
 *  - "WHALE" is a threshold label, gated by WHALE_BUY_MIN_LAMPORTS, never an
 *    unconditional adjective.
 *  - All dynamic strings are sanitized, length-bounded and HTML-escaped before
 *    interpolation into Telegram HTML.
 */

import { PRODUCTION_ORIGIN } from "./auth-origin";
import { formatDecimalBigInt, parseIntegerBigInt } from "./solana-format";
import { isValidTransactionSignature } from "./telegram-alert";
import { explorerTxUrl } from "./solana";
import type { TelegramInlineKeyboardMarkup } from "./telegram.server";

/** Buys at or above this exact lamport volume receive the WHALE header. */
export const WHALE_BUY_MIN_LAMPORTS = 5_000_000_000n; // 5 SOL

/** Snipe sizes required by the Sprint 2 alert spec. */
export const STRUCTURED_BUY_SNIPE_AMOUNTS_SOL = ["0.5", "1.0", "2.0"] as const;

const LAMPORTS_PER_SOL_DECIMALS = 9;
const BASE58_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_FIELD_LEN = 80;
const SOLSCAN_TX_BASE = "https://solscan.io/tx/";
const DEXSCREENER_TOKEN_BASE = "https://dexscreener.com/solana/";
const NATIVE_MINT = "So11111111111111111111111111111111111111112";

export type StructuredBuyAlert = {
  signature: string;
  walletAddress?: string | null;
  walletLabel?: string | null;
  tokenMint?: string | null;
  tokenSymbol?: string | null;
  /** Signed wallet SOL movement in lamports (fee excluded for the fee payer). */
  solDeltaLamports?: bigint | string | null;
  /** Trusted USD value supplied by a verified price source; never derived here. */
  usdValue?: number | string | null;
  /** Verified venue/route name (e.g. "Raydium"); omitted when not established. */
  venue?: string | null;
  slot?: number | null;
  blockTime?: string | null;
};

export type StructuredBuyKeyboardParams = {
  tokenMint?: string | null | undefined;
  signature?: string | null | undefined;
  walletAddress?: string | null | undefined;
};

function sanitizeField(value: unknown, maxLen = MAX_FIELD_LEN): string {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(/[\r\n\t]+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen)}…`;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function safeHtml(value: unknown, maxLen = MAX_FIELD_LEN): string {
  return escapeHtml(sanitizeField(value, maxLen));
}

/**
 * Derives the SOL volume a buyer spent from the wallet's signed lamport delta.
 * Returns null unless the delta is strictly negative (an actual outflow).
 */
export function deriveBuyVolumeLamports(raw: bigint | string | null | undefined): bigint | null {
  const parsed = parseIntegerBigInt(raw);
  if (parsed === null || parsed >= 0n) return null;
  return -parsed;
}

function formatExactSol(lamports: bigint): string {
  const formatted = formatDecimalBigInt(lamports, LAMPORTS_PER_SOL_DECIMALS, {
    trimTrailingZeros: true,
  });
  return formatted ?? lamports.toString();
}

function formatUsd(value: number | string | null | undefined): string | null {
  let amount: number | null = null;
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    amount = value;
  } else if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) amount = parsed;
  }
  if (amount === null) return null;
  return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(amount)}`;
}

function buildForensicsUrl(
  walletAddress: string | null | undefined,
  signature: string | null | undefined,
): string {
  const url = new URL("/dashboard", PRODUCTION_ORIGIN);
  url.searchParams.set("tab", "activity");
  const wallet = typeof walletAddress === "string" ? walletAddress.trim() : "";
  if (BASE58_ADDRESS_RE.test(wallet)) {
    url.searchParams.set("wallet", wallet);
  }
  const sig = typeof signature === "string" ? signature.trim() : "";
  if (isValidTransactionSignature(sig)) {
    url.searchParams.set("signature", sig);
  }
  return url.toString();
}

/**
 * Formats a structured BUY alert as Telegram HTML.
 *
 * Returns null when the signature or traded mint cannot be established; the
 * caller must then fall back to the generic plain-text formatter rather than
 * dropping the alert.
 */
export function formatStructuredBuyAlert(
  activity: StructuredBuyAlert | null | undefined,
): string | null {
  if (!activity || typeof activity !== "object") return null;

  const rawSig = typeof activity.signature === "string" ? activity.signature.trim() : "";
  if (!isValidTransactionSignature(rawSig)) return null;

  const mint = sanitizeField(activity.tokenMint, 44);
  if (!BASE58_ADDRESS_RE.test(mint)) return null;

  const label = safeHtml(activity.walletLabel, 40);
  const address = sanitizeField(activity.walletAddress, 44);
  const shortAddress = BASE58_ADDRESS_RE.test(address)
    ? escapeHtml(`${address.slice(0, 4)}…${address.slice(-4)}`)
    : "";
  const tokenSymbol = safeHtml(activity.tokenSymbol, 32);
  const venue = safeHtml(activity.venue, 40);
  const usd = formatUsd(activity.usdValue);
  const volume = deriveBuyVolumeLamports(activity.solDeltaLamports);

  const isWhale = volume !== null && volume >= WHALE_BUY_MIN_LAMPORTS;
  const lines: string[] = [isWhale ? "⚡️ <b>WHALE BUY DETECTED</b>" : "⚡️ <b>BUY DETECTED</b>"];

  if (label && shortAddress) {
    lines.push(`<b>Wallet:</b> ${label} (${shortAddress})`);
  } else if (shortAddress) {
    lines.push(`<b>Wallet:</b> ${shortAddress}`);
  } else if (label) {
    lines.push(`<b>Wallet:</b> ${label}`);
  }

  lines.push(`<b>Token:</b> ${escapeHtml(mint)}${tokenSymbol ? ` (${tokenSymbol})` : ""}`);

  if (volume !== null) {
    const usdSuffix = usd ? ` (${escapeHtml(usd)})` : "";
    const venueSuffix = venue ? ` on ${venue}` : "";
    lines.push(`<b>Bought:</b> ${formatExactSol(volume)} SOL${usdSuffix}${venueSuffix}`);
  }

  if (typeof activity.slot === "number" && Number.isInteger(activity.slot) && activity.slot >= 0) {
    lines.push(`<b>Slot:</b> ${activity.slot}`);
  }
  const blockTime = sanitizeField(activity.blockTime);
  if (blockTime) {
    lines.push(`<b>Time:</b> ${escapeHtml(blockTime)}`);
  }

  lines.push(`<b>Signature:</b> ${rawSig}`);
  lines.push(`<a href="${SOLSCAN_TX_BASE}${rawSig}">Explorer</a>`);

  return lines.join("\n");
}

/**
 * Builds the Sprint 2 inline keyboard: three snipe sizes, a Forensics Drawer
 * deep link, and discovery links. Returns undefined when the traded mint is
 * not a valid base58 mint (native WSOL included), so callers can fall back to
 * the generic explorer keyboard.
 */
export function buildStructuredBuyKeyboard(
  params: StructuredBuyKeyboardParams,
): TelegramInlineKeyboardMarkup | undefined {
  const mint = typeof params.tokenMint === "string" ? params.tokenMint.trim() : "";
  if (!BASE58_ADDRESS_RE.test(mint) || mint === NATIVE_MINT) return undefined;

  const sig = typeof params.signature === "string" ? params.signature.trim() : "";
  const hasValidSig = isValidTransactionSignature(sig);

  const keyboard: TelegramInlineKeyboardMarkup["inline_keyboard"] = [
    STRUCTURED_BUY_SNIPE_AMOUNTS_SOL.map((amount) => ({
      text: `⚡ Snipe ${amount} SOL`,
      callback_data: `snipe:${mint}:${amount}`,
    })),
    [
      {
        text: "🔍 Forensics Drawer",
        url: buildForensicsUrl(params.walletAddress, sig),
      },
    ],
  ];

  const discovery: TelegramInlineKeyboardMarkup["inline_keyboard"][number] = [
    { text: "📊 DexScreener", url: `${DEXSCREENER_TOKEN_BASE}${mint}` },
  ];
  if (hasValidSig) {
    discovery.push({ text: "🔍 Solscan", url: explorerTxUrl(sig) });
  }
  keyboard.push(discovery);

  return { inline_keyboard: keyboard };
}
