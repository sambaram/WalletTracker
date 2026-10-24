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

import { explorerTxUrl } from "./solana";

export type FormattableActivity = {
  signature: string;
  status: string;
  classification: string;
  wallet_address?: string | null;
  wallet_label?: string | null;
  slot?: number | null;
  block_time?: string | null;
};

export type FormatterOptions = {
  maxMessageLength?: number;
};

const BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{64,128}$/;
const MAX_SAFE_LENGTH = 1000;
const MAX_RAW_FIELD_LEN = 80;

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

  // Wallet info
  const address = sanitizeField(activity.wallet_address);
  const label = sanitizeField(activity.wallet_label);
  if (label && address) {
    lines.push(`Wallet: ${label} (${address})`);
  } else if (address) {
    lines.push(`Wallet: ${address}`);
  } else if (label) {
    lines.push(`Wallet: ${label}`);
  }

  lines.push(`Classification: ${classificationLabel}`);
  lines.push(`Status: ${statusLabel}`);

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
