/**
 * Pure Telegram alert message formatting for newly ingested Solana activity.
 *
 * SCOPE: this module is deliberately PURE, I/O-free, and DB-free.
 * It does not read environment variables, perform network requests,
 * access the database, or handle authentication/authorization.
 *
 * HONESTY RULES:
 *  - Never label a transaction buy/sell/whale/smart-money unless the data establishes it.
 *  - Never invent token prices, USD values, or profit.
 *  - Only include a Solscan explorer link when the signature is valid base58.
 *  - Bound all strings and total message length.
 *  - Safely format or escape content.
 */

import { explorerTxUrl, shortAddress } from "./solana";

export type FormattableActivity = {
  signature: string;
  status: string;
  classification: string;
  wallet_address?: string | null;
  wallet_label?: string | null;
  short_address?: string | null;
  slot?: number | null;
  block_time?: string | null;
  involvement?: string | null;
  is_signer?: boolean | null;
  is_fee_payer?: boolean | null;
  wallet_fee_lamports?: number | null;
  network_fee_lamports?: number | null;
  transaction_fee_lamports?: number | null;
  token_mint?: string | null;
  token_symbol?: string | null;
  swap_direction?: "buy" | "sell" | null;
  mev_tip?: {
    provider?: string | null;
    recipient?: string | null;
    amount_lamports?: number | null;
    status: string;
  } | null;
};

export type FormatterOptions = {
  maxMessageLength?: number;
  shortAddress?: boolean;
};

const BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{64,128}$/;
const MAX_SAFE_LENGTH = 1000;
const MAX_RAW_FIELD_LEN = 80;
const LAMPORTS_PER_SOL = 1_000_000_000;
const TOKEN_MINT_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const TELEGRAM_CALLBACK_DATA_MAX_BYTES = 64;

export function getTelegramCallbackDataBytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function isSafeTelegramCallbackData(value: string): boolean {
  return getTelegramCallbackDataBytes(value) <= TELEGRAM_CALLBACK_DATA_MAX_BYTES;
}

/**
 * Converts integer lamports to SOL string, bounded and without float artifacts.
 */
function formatLamportsToSol(lamports: number | null | undefined): string | null {
  if (lamports === null || lamports === undefined || !Number.isFinite(lamports)) return null;
  if (lamports === 0) return "0 SOL";
  const sol = lamports / LAMPORTS_PER_SOL;
  const formatted = sol.toFixed(9).replace(/\.?0+$/, "");
  return `${formatted} SOL`;
}

/**
 * Truncates and sanitizes single-line fields to prevent unbounded strings or formatting breaking.
 */
function sanitizeField(value: unknown, maxLen = MAX_RAW_FIELD_LEN): string {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(/[\r\n\t]+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen) + "…";
}

/**
 * Validates whether a signature string is a valid Solana transaction signature.
 * Solana transaction signatures are base58 encoded, typically 87 or 88 chars (64-128 range).
 */
export function isValidTransactionSignature(signature: string): boolean {
  if (!signature || typeof signature !== "string") return false;
  const trimmed = signature.trim();
  return BASE58_REGEX.test(trimmed);
}

/**
 * Formats a single activity item into an honest, bounded, plain-text Telegram alert message.
 *
 * Using plain text avoids Markdown/HTML injection vulnerabilities from arbitrary on-chain or external strings.
 */
export function formatTelegramAlert(
  activity: FormattableActivity,
  options: FormatterOptions = {},
): string | null {
  if (!activity || typeof activity !== "object") {
    return null;
  }

  const rawSig = typeof activity.signature === "string" ? activity.signature.trim() : "";
  if (!rawSig) {
    return null;
  }

  const validSig = isValidTransactionSignature(rawSig);

  // Status mapping
  const rawStatus = typeof activity.status === "string" ? activity.status.toLowerCase().trim() : "";
  const statusLabel =
    rawStatus === "success" ? "Success" : rawStatus === "failed" ? "Failed" : "Unknown";

  // Classification mapping
  const rawClass =
    typeof activity.classification === "string" ? activity.classification.toLowerCase().trim() : "";
  const classificationLabel =
    rawClass === "transfer"
      ? "Transfer"
      : rawClass === "swap"
        ? "Swap"
        : rawClass === "other"
          ? "Other"
          : "Unclassified";

  const lines: string[] = ["🔔 CADELYT Alert: New Activity Detected"];

  // Wallet info: label and (short) address
  const address = sanitizeField(activity.wallet_address);
  const label = sanitizeField(activity.wallet_label);
  const shortAddr = activity.short_address
    ? sanitizeField(activity.short_address)
    : options.shortAddress && address
      ? shortAddress(address, 4)
      : "";
  const displayAddress = shortAddr || address;

  if (label && displayAddress) {
    lines.push(`Wallet: ${label} (${displayAddress})`);
  } else if (displayAddress) {
    lines.push(`Wallet: ${displayAddress}`);
  } else if (label) {
    lines.push(`Wallet: ${label}`);
  }

  lines.push(`Classification: ${classificationLabel}`);
  lines.push(`Status: ${statusLabel}`);

  if (activity.swap_direction) {
    lines.push(`Action: ${activity.swap_direction === "buy" ? "🟢 BUY" : "🔴 SELL"}`);
  }
  if (activity.token_mint) {
    const mintStr = sanitizeField(activity.token_mint);
    const symStr = activity.token_symbol ? ` (${sanitizeField(activity.token_symbol)})` : "";
    lines.push(`Token: ${mintStr}${symStr}`);
  }

  // Involvement (Observed Only vs Participating / Signer)
  if (
    (activity.involvement !== undefined && activity.involvement !== null) ||
    (activity.is_signer !== undefined && activity.is_signer !== null)
  ) {
    let involvementLabel = "";
    const rawInv = (activity.involvement || "").toUpperCase().trim();
    if (rawInv === "OBSERVED_ONLY") {
      involvementLabel = "Observed Only";
    } else if (rawInv === "SIGNER_FEE_PAYER") {
      involvementLabel = "Participating (Signer / Fee Payer)";
    } else if (rawInv === "SIGNER_NON_PAYER") {
      involvementLabel = "Participating (Signer)";
    } else if (rawInv === "WRITABLE_TARGET") {
      involvementLabel = "Participating (Writable Account)";
    } else if (rawInv === "THIRD_PARTY") {
      involvementLabel = "Participating (Third Party)";
    } else if (rawInv === "PARTICIPATING") {
      involvementLabel = "Participating";
    } else if (activity.is_signer === true) {
      involvementLabel = "Participating (Signer)";
    } else if (activity.is_signer === false && activity.is_fee_payer === false) {
      involvementLabel = "Observed Only";
    } else if (rawInv) {
      involvementLabel = rawInv;
    }
    if (involvementLabel) {
      lines.push(`Involvement: ${involvementLabel}`);
    }
  }

  // Fees: Wallet Fee vs Network Fee
  const walletFee = activity.wallet_fee_lamports;
  const networkFee = activity.network_fee_lamports ?? activity.transaction_fee_lamports;

  if (walletFee !== undefined && walletFee !== null) {
    const formattedWalletFee = formatLamportsToSol(walletFee);
    if (formattedWalletFee) {
      lines.push(`Wallet Fee: ${formattedWalletFee}`);
    }
  }

  if (networkFee !== undefined && networkFee !== null) {
    const formattedNetworkFee = formatLamportsToSol(networkFee);
    if (formattedNetworkFee) {
      lines.push(`Network Fee: ${formattedNetworkFee}`);
    }
  }

  // MEV Tip Status
  if (activity.mev_tip && typeof activity.mev_tip === "object") {
    const tip = activity.mev_tip;
    const rawStatus = (tip.status || "").toUpperCase().trim();
    const provider = tip.provider ? ` via ${sanitizeField(tip.provider)}` : "";
    const amountStr =
      tip.amount_lamports !== undefined && tip.amount_lamports !== null && tip.amount_lamports > 0
        ? ` (${formatLamportsToSol(tip.amount_lamports)}${provider})`
        : provider
          ? ` (${provider.trim()})`
          : "";

    if (rawStatus === "ATTEMPTED_REVERTED") {
      lines.push(`MEV Tip: Attempted Reverted${amountStr}`);
    } else if (rawStatus === "COMMITTED") {
      lines.push(`MEV Tip: Committed${amountStr}`);
    } else if (rawStatus === "NONE") {
      lines.push("MEV Tip: None");
    } else if (rawStatus) {
      lines.push(`MEV Tip: ${rawStatus}${amountStr}`);
    }
  }

  if (activity.slot !== null && activity.slot !== undefined && Number.isFinite(activity.slot)) {
    lines.push(`Slot: ${activity.slot}`);
  }

  if (activity.block_time && typeof activity.block_time === "string") {
    const sanitizedTime = sanitizeField(activity.block_time);
    if (sanitizedTime) {
      lines.push(`Time: ${sanitizedTime}`);
    }
  }

  if (validSig) {
    lines.push(`Signature: ${rawSig}`);
    lines.push(`Explorer: ${explorerTxUrl(rawSig)}`);
  } else {
    lines.push(`Signature: [Invalid or unverified signature]`);
  }

  const message = lines.join("\n");
  const maxLen = options.maxMessageLength ?? MAX_SAFE_LENGTH;

  if (message.length > maxLen) {
    return message.slice(0, maxLen - 1) + "…";
  }

  return message;
}

export type SnipeKeyboardOptions = {
  tokenMint?: string | null | undefined;
  signature?: string | null | undefined;
  walletAddress?: string | null | undefined;
};

export const TELEGRAM_SNIPE_SMALL_TEXT = "\u26A1 Snipe 0.5 SOL";
export const TELEGRAM_SNIPE_LARGE_TEXT = "\u26A1 Snipe 2 SOL";
export const TELEGRAM_WALLET_INSPECT_TEXT = "\u{1F50D} Soi v\u00ed tr\u00ean Cadelyt.com";

/**
 * Builds an interactive inline execution keyboard for Telegram alerts.
 * If a traded token is detected, provides the three public conversion buttons:
 * 0.5 SOL snipe, 2 SOL snipe, and wallet inspection on Cadelyt.com.
 */
export function buildTelegramSnipeKeyboard(
  options: SnipeKeyboardOptions,
):
  | { inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>> }
  | undefined {
  const mint = options.tokenMint?.trim();
  const sig = options.signature?.trim();
  const walletAddress = options.walletAddress?.trim();

  if (
    mint &&
    mint !== "So11111111111111111111111111111111111111112" &&
    TOKEN_MINT_REGEX.test(mint)
  ) {
    const inspectUrl =
      walletAddress && TOKEN_MINT_REGEX.test(walletAddress)
        ? `https://cadelyt.com/wallet-intelligence?wallet=${encodeURIComponent(walletAddress)}`
        : "https://cadelyt.com/wallet-intelligence";
    const executionRow = [
      { text: TELEGRAM_SNIPE_SMALL_TEXT, callback_data: `snipe:${mint}:0.5` },
      { text: TELEGRAM_SNIPE_LARGE_TEXT, callback_data: `snipe:${mint}:2.0` },
      { text: TELEGRAM_WALLET_INSPECT_TEXT, url: inspectUrl },
    ].filter((button) => !button.callback_data || isSafeTelegramCallbackData(button.callback_data));
    const inlineKeyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>> = [
      executionRow,
    ];
    const resourceRow: Array<{ text: string; callback_data?: string; url?: string }> = [
      { text: "\u{1F4CA} DexScreener", url: `https://dexscreener.com/solana/${mint}` },
    ];
    if (sig && isValidTransactionSignature(sig)) {
      resourceRow.push({ text: "\u{1F50D} Solscan", url: `https://solscan.io/tx/${sig}` });
    }
    inlineKeyboard.push(resourceRow);
    return { inline_keyboard: inlineKeyboard };
  }

  const buttons: Array<Array<{ text: string; callback_data?: string; url?: string }>> = [];

  if (sig && isValidTransactionSignature(sig)) {
    buttons.push([{ text: "\u{1F50D} View on Solscan", url: `https://solscan.io/tx/${sig}` }]);
  }

  for (const row of buttons) {
    const safeButtons = row.filter(
      (button) => !button.callback_data || isSafeTelegramCallbackData(button.callback_data),
    );
    row.splice(0, row.length, ...safeButtons);
  }

  const safeKeyboard = buttons.filter((row) => row.length > 0);
  return safeKeyboard.length > 0 ? { inline_keyboard: safeKeyboard } : undefined;
}
