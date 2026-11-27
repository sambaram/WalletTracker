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
  token_amount?: string | number | null;
  swap_direction?: "buy" | "sell" | "swap" | null;
  sol_delta_lamports?: string | number | bigint | null;
  intelligence?: {
    aml?: FormattableAmlRisk | null;
  } | null;
  mev_tip?: {
    provider?: string | null;
    recipient?: string | null;
    amount_lamports?: number | null;
    status: string;
  } | null;
};

export type FormattableAmlRisk = {
  score?: number | null;
  level?: string | null;
  sanctioned_counterparties?: ReadonlyArray<{
    address?: string | null;
    entityName?: string | null;
    program?: string | null;
  }>;
  flagged_programs?: ReadonlyArray<{
    name?: string | null;
    category?: string | null;
  }>;
  signals?: ReadonlyArray<{
    code?: string | null;
    severity?: string | null;
    label?: string | null;
    detail?: string | null;
  }>;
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

function formatSignedLamports(value: string | number | bigint | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  let bi: bigint;
  try {
    bi = typeof value === "bigint" ? value : BigInt(String(value).trim());
  } catch {
    return null;
  }
  if (bi === 0n) return "0 SOL";
  const sign = bi > 0n ? "+" : "-";
  const abs = bi < 0n ? -bi : bi;
  const whole = abs / 1_000_000_000n;
  const frac = (abs % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return frac ? `${sign}${whole.toString()}.${frac} SOL` : `${sign}${whole.toString()} SOL`;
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

function getAmlSignalCodes(aml: FormattableAmlRisk | null | undefined): Set<string> {
  const codes = new Set<string>();
  for (const signal of aml?.signals ?? []) {
    const code = sanitizeField(signal.code, 64).toUpperCase();
    if (code) codes.add(code);
  }
  return codes;
}

function hasSecurityAmlRisk(aml: FormattableAmlRisk | null | undefined): boolean {
  if (!aml) return false;
  if ((aml.sanctioned_counterparties?.length ?? 0) > 0) return true;
  if ((aml.flagged_programs?.length ?? 0) > 0) return true;
  const codes = getAmlSignalCodes(aml);
  return (
    codes.has("OFAC_COUNTERPARTY") ||
    codes.has("PRIVACY_MIXER_PROGRAM") ||
    codes.has("CROSS_CHAIN_BRIDGE")
  );
}

export type TelegramNoiseDecision =
  | {
      skip: true;
      reason: "observed_only" | "dusting_inbound_no_signer" | "failed_transaction";
    }
  | {
      skip: false;
    };

/**
 * Zero-noise gate for per-user push alerts.
 *
 * Failed/reverted transactions, passive observations, non-signer counterparty
 * touches (THIRD_PARTY / WRITABLE_TARGET), and unsigned micro-SOL dust probes
 * are suppressed.
 * AML-sanction, mixer, and bridge signals remain deliverable on non-failed
 * events even when the wallet was merely observed, because hiding them would
 * suppress a security event that the tracking product exists to surface.
 */
export function shouldSkipTelegramAlert(activity: FormattableActivity): TelegramNoiseDecision {
  const aml = activity.intelligence?.aml;
  const signalCodes = getAmlSignalCodes(aml);

  if (activity.status === "failed") {
    return { skip: true, reason: "failed_transaction" };
  }

  if (signalCodes.has("DUSTING_INBOUND_MICRO_SOL") && activity.is_signer !== true) {
    return { skip: true, reason: "dusting_inbound_no_signer" };
  }

  // Verified DEX swaps and buy/sell actions involving the tracked wallet are the
  // core alpha signals users monitor: ALWAYS alert for swaps regardless of router routing.
  if (
    activity.classification === "swap" ||
    activity.swap_direction === "buy" ||
    activity.swap_direction === "sell" ||
    activity.swap_direction === "swap"
  ) {
    return { skip: false };
  }

  const involvement = sanitizeField(activity.involvement, 64).toUpperCase();
  const notSignedByTrackedWallet =
    activity.is_signer === false ||
    involvement === "OBSERVED_ONLY" ||
    involvement === "THIRD_PARTY" ||
    involvement === "WRITABLE_TARGET" ||
    (activity.wallet_fee_lamports === 0 &&
      activity.is_signer !== true &&
      activity.is_fee_payer !== true);

  if (notSignedByTrackedWallet && !hasSecurityAmlRisk(aml)) {
    return { skip: true, reason: "observed_only" };
  }

  return { skip: false };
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

  const aml = activity.intelligence?.aml;
  const amlSignals = aml?.signals ?? [];
  const sanctionedCounterparties = aml?.sanctioned_counterparties ?? [];
  const flaggedPrograms = aml?.flagged_programs ?? [];
  if (amlSignals.length > 0 || sanctionedCounterparties.length > 0 || flaggedPrograms.length > 0) {
    lines.push("[SCAM / AML WARNING]");

    const riskLevel = sanitizeField(aml?.level, 16).toUpperCase();
    const riskScore =
      typeof aml?.score === "number" && Number.isFinite(aml.score)
        ? Math.max(0, Math.min(100, Math.round(aml.score)))
        : null;
    if (riskLevel) {
      lines.push(
        riskScore === null ? `AML Risk: ${riskLevel}` : `AML Risk: ${riskLevel} (${riskScore}/100)`,
      );
    }

    for (const signal of amlSignals.slice(0, 4)) {
      const code = sanitizeField(signal.code, 64).toUpperCase();
      const label = sanitizeField(signal.label);
      if (code || label) {
        lines.push(`AML Signal: ${[code, label].filter(Boolean).join(" - ")}`);
      }
    }

    for (const counterparty of sanctionedCounterparties.slice(0, 2)) {
      const entityName = sanitizeField(counterparty.entityName, 60);
      const address = sanitizeField(counterparty.address, 44);
      if (entityName || address) {
        lines.push(
          `Sanctioned Counterparty: ${[entityName, address ? `(${address})` : ""]
            .filter(Boolean)
            .join(" ")}`,
        );
      }
    }

    for (const program of flaggedPrograms.slice(0, 2)) {
      const name = sanitizeField(program.name, 60);
      const category = sanitizeField(program.category, 40);
      if (name || category) {
        lines.push(`Flagged Program: ${[name, category].filter(Boolean).join(" / ")}`);
      }
    }

    lines.push("Verify this counterparty independently before interacting.");
  }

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
    const actionLabel =
      activity.swap_direction === "buy"
        ? "🟢 BUY"
        : activity.swap_direction === "sell"
          ? "🔴 SELL"
          : "🔄 SWAP";
    lines.push(`Action: ${actionLabel}`);
  }
  const formattedSolDelta = formatSignedLamports(activity.sol_delta_lamports);
  if (formattedSolDelta && formattedSolDelta !== "0 SOL") {
    lines.push(`SOL Delta: ${formattedSolDelta}`);
  }
  if (activity.token_mint) {
    const mintStr = sanitizeField(activity.token_mint);
    const symStr = activity.token_symbol
      ? ` (${sanitizeField(activity.token_symbol)})`
      : mintStr.endsWith("pump")
        ? " (Pump.fun)"
        : "";
    lines.push(`Token: ${mintStr}${symStr}`);
  }
  if (activity.token_amount) {
    lines.push(`Token Amount: ${sanitizeField(String(activity.token_amount))}`);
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

export type TelegramAlertKeyboardOptions = {
  tokenMint?: string | null | undefined;
  signature?: string | null | undefined;
  walletAddress?: string | null | undefined;
};

type TelegramInlineKeyboard = {
  inline_keyboard: Array<
    Array<{
      text: string;
      url: string;
    }>
  >;
};

/**
 * Builds a read-only tracking and forensics keyboard for Telegram alerts.
 * It never carries callback data, wallet signing, or swap execution URLs.
 */
export function buildTelegramAlertKeyboard(
  options: TelegramAlertKeyboardOptions,
): TelegramInlineKeyboard | undefined {
  const mint = options.tokenMint?.trim();
  const sig = options.signature?.trim();
  const rows: TelegramInlineKeyboard["inline_keyboard"] = [];

  const buttons: TelegramInlineKeyboard["inline_keyboard"][number] = [];

  if (sig && isValidTransactionSignature(sig)) {
    buttons.push({
      text: "Solscan Tx",
      url: `https://solscan.io/tx/${sig}`,
    });
  }

  if (
    mint &&
    mint !== "So11111111111111111111111111111111111111112" &&
    TOKEN_MINT_REGEX.test(mint)
  ) {
    buttons.push({
      text: "DexScreener",
      url: `https://dexscreener.com/solana/${mint}`,
    });
  }

  if (buttons.length > 0) {
    rows.push(buttons);
  }

  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

/**
 * Compatibility alias for callers that have not yet renamed the import.
 * The behavior is read-only tracking and forensics; it has no execution path.
 */
export const buildTelegramSnipeKeyboard = buildTelegramAlertKeyboard;
