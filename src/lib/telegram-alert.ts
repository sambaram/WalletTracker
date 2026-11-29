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

import { shortAddress } from "./solana";
import { formatCompactUsd } from "./solana-format";
import {
  computeBuyConviction,
  formatAlertActionLabel,
  formatConfluenceHeadline,
  formatConfluenceLine,
  formatConvictionLine,
  formatFreshWalletLine,
  formatWalletIntelLine,
  type AlertConfluenceBurst,
  type AlertWalletIntel,
} from "./wallet-alert-intel";
import {
  formatBurnerRotationLine,
  type BurnerRotationIntel,
  type BurnerTransferHint,
} from "./burner-wallet";

export type AlertTokenDelta = {
  mint?: string | null;
  amountDelta?: string | null;
  decimals?: number | null;
  uiAmountDelta?: number | null;
};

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
  /** Raw token ui amount (not pre-formatted) used for the compact flow line. */
  token_amount_ui?: number | null;
  /** USD estimate derived from a live price feed; omitted when unknown. */
  value_usd?: number | null;
  /** Reported market cap / FDV of the traded token, in USD. */
  token_market_cap_usd?: number | null;
  /** Verified on-chain mint safety. Absent when the mint could not be read. */
  token_safety?: FormattableTokenSafety | null;
  /** Distinct KOL wallets that bought this token in the recent window. */
  kol_buyer_count?: number | null;
  /** Distinct tracked wallets that bought this token in the window. */
  wallet_buyer_count?: number | null;
  /** Window used for the buyer counts; defaults to 24 hours. */
  buyer_window_hours?: number | null;
  /** Realized 7D PnL / win rate and freshness for the alerting wallet. */
  wallet_intel?: AlertWalletIntel | null;
  /** Multi-wallet confluence burst (several tracked wallets, one token). */
  confluence?: AlertConfluenceBurst | null;
  /** On-chain token balance deltas, used to mirror the dashboard FLOW column. */
  token_deltas?: ReadonlyArray<AlertTokenDelta> | null;
  swap_direction?: "buy" | "sell" | "swap" | null;
  sol_delta_lamports?: string | number | bigint | null;
  intelligence?: {
    aml?: FormattableAmlRisk | null;
    burner_transfer?: BurnerTransferHint | null;
  } | null;
  /** Freshness-verified burner rotation for this transfer, if one was found. */
  burner_wallet?: BurnerRotationIntel | null;
  mev_tip?: {
    provider?: string | null;
    recipient?: string | null;
    amount_lamports?: number | null;
    status: string;
  } | null;
};

export type FormattableTokenSafety = {
  /** true = mint authority revoked (supply is fixed). */
  mintAuthorityDisabled?: boolean | null;
  /** true = freeze authority revoked (accounts cannot be frozen). */
  freezeAuthorityDisabled?: boolean | null;
  permanentDelegate?: boolean | null;
  transferFee?: boolean | null;
  transferHook?: boolean | null;
  defaultFrozen?: boolean | null;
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
  /** Bot @username for the watermark; defaults to CADELYT's production bot. */
  botUsername?: string | null;
};

/** The public bot handle used by the viral watermark when env is unavailable. */
export const TELEGRAM_BOT_PUBLIC_USERNAME = "CADELYTbot";

/**
 * The viral watermark that closes every alert. Anyone who sees a screenshot
 * can type the @handle and start the bot, so this line is the growth loop.
 */
export function formatTelegramWatermark(botUsername?: string | null): string {
  const raw = typeof botUsername === "string" ? botUsername.trim().replace(/^@/, "") : "";
  const handle = /^[A-Za-z0-9_]{3,32}$/.test(raw) ? raw : TELEGRAM_BOT_PUBLIC_USERNAME;
  return `🛰 Powered by @${handle} | cadelyt.com`;
}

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

/**
 * Bounded non-negative integer for compact counters. Absent, malformed, or
 * non-positive input becomes 0 so an alert can omit the line cleanly.
 */
function boundedCount(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(1_000_000, Math.floor(parsed));
}

const WSOL_MINT = "So11111111111111111111111111111111111111112";

/** SOL/USDC/USDT are quote assets: a swap between them is never a BUY/SELL. */
export const QUOTE_MINTS: ReadonlySet<string> = new Set([
  WSOL_MINT,
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export type AlertTokenContext = {
  tokenMint: string | null;
  tokenAmountUi: number | null;
  swapDirection: "buy" | "sell" | "swap" | null;
  delta: AlertTokenDelta | null;
};

/**
 * Single source of truth for "which token did this wallet trade, and in which
 * direction". Dashboard, outbox, live stream and the bot daemon all use it, so an
 * alert can never say SWAP for a trade the dashboard shows as BUY.
 *
 * NOTE: `classification` is the transaction CLASS (every DEX trade is
 * "swap"); the direction is derived here from the token balance deltas.
 */
export function deriveAlertTokenContext(
  tokenDeltas: ReadonlyArray<AlertTokenDelta> | null | undefined,
): AlertTokenContext {
  const deltas = tokenDeltas ?? [];
  const isQuote = (mint: string | null | undefined): boolean =>
    Boolean(mint && QUOTE_MINTS.has(mint));
  const amountOf = (delta: AlertTokenDelta | undefined): string =>
    (delta?.amountDelta ?? "").trim();

  const delta =
    deltas.find((item) => !isQuote(item.mint) && !amountOf(item).startsWith("-")) ??
    deltas.find((item) => !isQuote(item.mint)) ??
    deltas[0] ??
    null;

  if (!delta) {
    return { tokenMint: null, tokenAmountUi: null, swapDirection: null, delta: null };
  }

  const tokenMint = delta.mint ?? null;
  const tokenAmountUi =
    typeof delta.uiAmountDelta === "number" && Number.isFinite(delta.uiAmountDelta)
      ? Math.abs(delta.uiAmountDelta)
      : null;
  const swapDirection: AlertTokenContext["swapDirection"] = isQuote(tokenMint)
    ? "swap"
    : amountOf(delta).startsWith("-")
      ? "sell"
      : "buy";

  return { tokenMint, tokenAmountUi, swapDirection, delta };
}

function trimTrailingZeros(value: string): string {
  return value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/**
 * Dashboard-style compact amount: 213944 -> "213.9K", 1500000 -> "1.5M".
 * Hand-rolled (no Intl) so alert text stays byte-identical across runtimes.
 */
function formatCompactAmount(value: number): string {
  if (!Number.isFinite(value)) return "";
  const abs = Math.abs(value);
  if (abs === 0) return "0";
  if (abs >= 1_000_000_000) return `${trimTrailingZeros((abs / 1_000_000_000).toFixed(1))}B`;
  if (abs >= 1_000_000) return `${trimTrailingZeros((abs / 1_000_000).toFixed(1))}M`;
  if (abs >= 10_000) return `${trimTrailingZeros((abs / 1_000).toFixed(1))}K`;
  if (abs >= 100) return Math.round(abs).toString();
  if (abs >= 1) return trimTrailingZeros(abs.toFixed(1));
  if (abs < 0.0001) return "<0.0001";
  return trimTrailingZeros(abs.toPrecision(3));
}

/** Formats a SOL magnitude (no sign) for the compact flow line. */
function formatSolMagnitude(value: number): string | null {
  if (!Number.isFinite(value) || value === 0) return null;
  const abs = Math.abs(value);
  if (abs >= 1_000) return `${formatCompactAmount(abs)} SOL`;
  if (abs < 0.000001) return "<0.000001 SOL";
  return `${trimTrailingZeros(abs.toFixed(abs >= 1 ? 3 : 6))} SOL`;
}

function formatSolMagnitudeFromLamports(
  value: string | number | bigint | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  let bi: bigint;
  try {
    bi = typeof value === "bigint" ? value : BigInt(String(value).trim());
  } catch {
    return null;
  }
  if (bi === 0n) return null;
  const abs = bi < 0n ? -bi : bi;
  return formatSolMagnitude(Number(abs) / LAMPORTS_PER_SOL);
}

/** Numeric SOL magnitude for comparisons (conviction ratio), not for display. */
function solMagnitudeFromLamports(
  value: string | number | bigint | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  let bi: bigint;
  try {
    bi = typeof value === "bigint" ? value : BigInt(String(value).trim());
  } catch {
    return null;
  }
  if (bi === 0n) return null;
  const abs = bi < 0n ? -bi : bi;
  const sol = Number(abs) / LAMPORTS_PER_SOL;
  return Number.isFinite(sol) && sol > 0 ? sol : null;
}

function formatUsdValue(value: number): string | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  if (value >= 1_000) {
    return `$${Math.round(value)
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
  }
  if (value >= 1) return `$${value.toFixed(2)}`;
  return `$${value.toPrecision(2)}`;
}

/**
 * Evidence-gated token safety card line.
 *
 * Only facts decoded from the mint account are printed: a `null`/absent field
 * means "not verified", never "safe". The line is omitted entirely when nothing
 * is proven, so an alert can never claim a clean contract it did not inspect.
 */
export function formatTokenSafetyLine(
  safety: FormattableTokenSafety | null | undefined,
): string | null {
  if (!safety || typeof safety !== "object") return null;
  const flags: string[] = [];
  if (safety.mintAuthorityDisabled === true) flags.push("✅ No Mint");
  else if (safety.mintAuthorityDisabled === false) flags.push("⚠️ Mintable");
  if (safety.freezeAuthorityDisabled === true) flags.push("✅ No Freeze");
  else if (safety.freezeAuthorityDisabled === false) flags.push("⚠️ Freezable");
  if (safety.defaultFrozen === true) flags.push("⚠️ Default frozen");
  if (safety.permanentDelegate === true) flags.push("⚠️ Permanent delegate");
  if (safety.transferFee === true) flags.push("⚠️ Transfer fee");
  if (safety.transferHook === true) flags.push("⚠️ Transfer hook");
  if (flags.length === 0) return null;
  return `🛡 Safety: ${flags.slice(0, 4).join(" | ")}`;
}

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** 2026-11-27T13:38:44.000Z -> "27 Nov 13:38 UTC" (deterministic, UTC only). */
function formatAlertTimestamp(value: string): string | null {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return sanitizeField(value, 40) || null;
  }
  const day = String(parsed.getUTCDate()).padStart(2, "0");
  const hours = String(parsed.getUTCHours()).padStart(2, "0");
  const minutes = String(parsed.getUTCMinutes()).padStart(2, "0");
  return `${day} ${MONTH_LABELS[parsed.getUTCMonth()]} ${hours}:${minutes} UTC`;
}

function shortMint(mint: string): string {
  return mint.length > 10 ? `${mint.slice(0, 4)}…${mint.slice(-4)}` : mint;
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

  // A multi-wallet burst leads with the shareable card headline; every other
  // alert keeps the compact product header. Only BUY contexts can claim
  // confluence — a SELL must never imply that other wallets are accumulating.
  const isBuyContext = rawClass === "swap" && activity.swap_direction !== "sell";
  const confluenceHeadline = isBuyContext ? formatConfluenceHeadline(activity.confluence) : null;
  const lines: string[] = [confluenceHeadline ?? "🔔 CADELYT Alert"];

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

  // Token identity: prefer the resolved symbol (matches the dashboard), fall back
  // to a truncated mint so the alert never prints an 88-character token address.
  // "Pump.fun" is an ingestion placeholder, not a real ticker.
  const mint = activity.token_mint ? sanitizeField(activity.token_mint) : "";
  const rawSymbol = activity.token_symbol ? sanitizeField(activity.token_symbol, 24) : "";
  const symbol = /^pump\.fun$/i.test(rawSymbol) ? "" : rawSymbol;
  const tokenId = symbol ? `$${symbol}` : mint ? shortMint(mint) : "";

  const numericUsdValue =
    typeof activity.value_usd === "number" &&
    Number.isFinite(activity.value_usd) &&
    activity.value_usd > 0
      ? activity.value_usd
      : null;
  const direction =
    activity.swap_direction === "buy" || activity.swap_direction === "sell"
      ? activity.swap_direction
      : null;
  const actionLabel =
    activity.swap_direction === "swap"
      ? "🔄 SWAP"
      : formatAlertActionLabel(direction, numericUsdValue);

  const statusFlags: string[] = [];
  if (rawStatus === "failed") statusFlags.push("❌ Failed");
  else if (rawStatus && rawStatus !== "success") statusFlags.push("Status unknown");

  const rawInvolvement = (activity.involvement || "").toUpperCase().trim();
  const isObservedOnly =
    rawInvolvement === "OBSERVED_ONLY" ||
    (rawInvolvement === "" && activity.is_signer === false && activity.is_fee_payer === false);
  if (isObservedOnly) statusFlags.push("👁 Observed");

  const headlineParts: string[] = [actionLabel || classificationLabel];
  if (actionLabel && classificationLabel !== "Swap") headlineParts.push(classificationLabel);
  if (tokenId) headlineParts.push(tokenId);
  headlineParts.push(...statusFlags);
  lines.push(headlineParts.join(" · "));

  // Multi-wallet confluence sits directly under the headline: several
  // independent tracked wallets buying one token inside a short window is the
  // single highest-value signal the product sells, so it must be unmissable.
  const confluenceLine = formatConfluenceLine(activity.confluence);
  if (confluenceLine) {
    lines.push(confluenceLine);
  }

  // Flow line mirrors the dashboard table: "0.5 SOL → 213.9K WINSTON · ≈$36.72".
  // The SOL leg prefers the WSOL balance delta (what the dashboard shows) and
  // falls back to the tracked wallet's net SOL delta.
  const wsolDelta = (activity.token_deltas ?? []).find(
    (delta) =>
      delta?.mint === WSOL_MINT &&
      typeof delta?.uiAmountDelta === "number" &&
      delta.uiAmountDelta !== 0,
  );
  const solLeg = wsolDelta
    ? formatSolMagnitude(wsolDelta.uiAmountDelta as number)
    : formatSolMagnitudeFromLamports(activity.sol_delta_lamports);

  // Numeric SOL spent on this buy, used only for the conviction ratio.
  const wsolMagnitude =
    wsolDelta && typeof wsolDelta.uiAmountDelta === "number"
      ? Math.abs(wsolDelta.uiAmountDelta)
      : null;
  const buySol =
    activity.swap_direction === "buy"
      ? (wsolMagnitude ?? solMagnitudeFromLamports(activity.sol_delta_lamports))
      : null;

  const tokenAmountUi =
    typeof activity.token_amount_ui === "number" && Number.isFinite(activity.token_amount_ui)
      ? Math.abs(activity.token_amount_ui)
      : typeof activity.token_amount === "number" && Number.isFinite(activity.token_amount)
        ? Math.abs(activity.token_amount)
        : null;
  const tokenAmountText =
    tokenAmountUi !== null
      ? formatCompactAmount(tokenAmountUi)
      : typeof activity.token_amount === "string" && activity.token_amount.trim()
        ? sanitizeField(activity.token_amount, 24)
        : "";
  const tokenLeg = tokenAmountText ? [tokenAmountText, symbol].filter(Boolean).join(" ") : "";

  const usdValue = numericUsdValue !== null ? formatUsdValue(numericUsdValue) : null;

  const flowLegs = activity.swap_direction === "sell" ? [tokenLeg, solLeg] : [solLeg, tokenLeg];
  const flowText = flowLegs.filter(Boolean).join(" → ");
  if (flowText || usdValue) {
    lines.push([flowText, usdValue ? `≈${usdValue}` : ""].filter(Boolean).join(" · "));
  }

  // Contract address line (kept for BUY/SELL/SWAP alike) + market cap. The
  // one-tap copy button lives in the inline keyboard (`copy_text`), so users
  // never have to select text with their finger.
  //
  // When the token has a mint but no market pair yet (fresh launch), the cap is
  // printed as `n/a` instead of vanishing: a missing line reads like a bug, and
  // inventing a number would be worse than admitting we do not have one.
  const marketCapText = formatCompactUsd(activity.token_market_cap_usd);
  if (mint) {
    lines.push(`CA: ${mint} · MC ${marketCapText ?? "n/a"}`);
  } else if (marketCapText) {
    lines.push(`MC ${marketCapText}`);
  }

  const safetyLine = formatTokenSafetyLine(activity.token_safety ?? null);
  if (safetyLine) {
    lines.push(safetyLine);
  }

  // Wallet behaviour intelligence (realized PnL / win rate, freshness + funding
  // venue). Both lines are evidence-gated upstream: nothing prints when the
  // data does not prove it.
  const freshLine = formatFreshWalletLine(activity.wallet_intel?.fresh ?? null);
  if (freshLine) {
    lines.push(freshLine);
  }
  const intelLine = formatWalletIntelLine(activity.wallet_intel ?? null);
  if (intelLine) {
    lines.push(intelLine);
  }
  // Conviction tag: this buy vs the same wallet's own 30D average, plus a
  // first-buy flag when the alerting buy is the only one of this mint inside
  // the baseline window. Evidence-gated: no baseline line without evidence.
  const convictionLine =
    activity.swap_direction === "buy"
      ? formatConvictionLine(
          computeBuyConviction({
            buySol,
            mint: activity.token_mint ?? null,
            baseline: activity.wallet_intel?.baseline ?? null,
          }),
        )
      : null;
  if (convictionLine) {
    lines.push(convictionLine);
  }
  // Burner rotation: a tracked wallet moving SOL to a never-seen address. The
  // line carries the `/watch` command because that is the one-tap follow path.
  const burnerLine = formatBurnerRotationLine(activity.burner_wallet);
  if (burnerLine) {
    lines.push(burnerLine);
  }

  // KOL / smart-money consensus: how many other monitored KOL wallets bought
  // this token recently. Only BUY/SWAP contexts qualify; a SELL must never
  // imply that KOLs are buying the position being exited.
  const buyerWindowHours =
    typeof activity.buyer_window_hours === "number" && Number.isFinite(activity.buyer_window_hours)
      ? Math.max(1, Math.min(168, Math.round(activity.buyer_window_hours)))
      : 24;
  const kolBuyers = boundedCount(activity.kol_buyer_count);
  const walletBuyers = boundedCount(activity.wallet_buyer_count);
  if (isBuyContext && kolBuyers > 0) {
    const walletPart =
      walletBuyers > 0 ? ` · ${walletBuyers} tracked wallet${walletBuyers === 1 ? "" : "s"}` : "";
    lines.push(`👥 KOL buyers: ${kolBuyers}${walletPart} (${buyerWindowHours}h)`);
  } else if (isBuyContext && walletBuyers > 0) {
    lines.push(
      `👥 ${walletBuyers} tracked wallet${walletBuyers === 1 ? "" : "s"} bought (${buyerWindowHours}h)`,
    );
  }

  const walletPart =
    label && displayAddress ? `${label} (${displayAddress})` : displayAddress || label;
  const timePart =
    activity.block_time && typeof activity.block_time === "string"
      ? formatAlertTimestamp(activity.block_time)
      : null;
  const slotPart =
    activity.slot !== null && activity.slot !== undefined && Number.isFinite(activity.slot)
      ? `Slot ${activity.slot}`
      : null;
  const metaText = [walletPart, timePart, slotPart].filter(Boolean).join(" · ");
  if (metaText) {
    lines.push(metaText);
  }

  // One compact telemetry line instead of separate Wallet Fee / Network Fee / MEV
  // Tip lines. Zero fees stay silent so observed-only rows do not pad the alert.
  const walletFee = activity.wallet_fee_lamports;
  const networkFee = activity.network_fee_lamports ?? activity.transaction_fee_lamports;
  const telemetryParts: string[] = [];

  if (typeof networkFee === "number" && networkFee > 0) {
    const formattedNetworkFee = formatLamportsToSol(networkFee);
    if (formattedNetworkFee) telemetryParts.push(`Fee ${formattedNetworkFee}`);
  }
  if (typeof walletFee === "number" && walletFee > 0 && walletFee !== networkFee) {
    const formattedWalletFee = formatLamportsToSol(walletFee);
    if (formattedWalletFee) telemetryParts.push(`Wallet fee ${formattedWalletFee}`);
  }

  if (activity.mev_tip && typeof activity.mev_tip === "object") {
    const tip = activity.mev_tip;
    const mevStatus = (tip.status || "").toUpperCase().trim();
    const mevLabel =
      mevStatus === "COMMITTED"
        ? "Committed"
        : mevStatus === "ATTEMPTED_REVERTED"
          ? "Attempted Reverted"
          : mevStatus === "NONE"
            ? ""
            : sanitizeField(mevStatus, 32);
    const mevAmount =
      typeof tip.amount_lamports === "number" && tip.amount_lamports > 0
        ? formatLamportsToSol(tip.amount_lamports)
        : null;
    const mevProvider = tip.provider ? `via ${sanitizeField(tip.provider, 24)}` : null;
    if (mevLabel) {
      const mevDetail = [mevAmount, mevProvider].filter(Boolean).join(" ");
      telemetryParts.push(`MEV ${mevLabel}${mevDetail ? ` ${mevDetail}` : ""}`);
    }
  }

  if (telemetryParts.length > 0) {
    lines.push(`⛽ ${telemetryParts.join(" · ")}`);
  }

  // The inline keyboard already carries "Solscan Tx" (and DexScreener), so the
  // body must not repeat a raw explorer URL: it wraps over 2-3 lines on a phone
  // and pushes the next alert out of view. An unverifiable signature still gets
  // an explicit notice, because in that case no button can be built either.
  if (!validSig) {
    lines.push("Signature: [Invalid or unverified signature]");
  }

  const watermark = formatTelegramWatermark(options.botUsername);
  const maxLen = Math.max(1, options.maxMessageLength ?? MAX_SAFE_LENGTH);
  const message = lines.join("\n");

  // The watermark closes every alert. Reserve its space before truncating so a
  // very long message can never cut off the growth loop.
  if (message.length + 1 + watermark.length <= maxLen) {
    return `${message}\n${watermark}`;
  }
  const bodyBudget = Math.max(0, maxLen - watermark.length - 2);
  const truncated = message.slice(0, bodyBudget).trimEnd();
  if (!truncated) return watermark.slice(0, maxLen);
  return `${truncated}…\n${watermark}`;
}

/**
 * Compact plain-text line appended when a split/DCA order is folded into the
 * previous alert. Kept next to the main formatter so both use the same token
 * identity, value and timestamp rules.
 */
export function formatTelegramAlertAddendum(activity: FormattableActivity): string | null {
  if (!activity || typeof activity !== "object") return null;

  const numericUsd =
    typeof activity.value_usd === "number" &&
    Number.isFinite(activity.value_usd) &&
    activity.value_usd > 0
      ? activity.value_usd
      : null;
  const direction =
    activity.swap_direction === "buy" || activity.swap_direction === "sell"
      ? activity.swap_direction
      : null;
  const action =
    activity.swap_direction === "swap" ? "🔄 SWAP" : formatAlertActionLabel(direction, numericUsd);

  const wsolDelta = (activity.token_deltas ?? []).find(
    (delta) =>
      delta?.mint === WSOL_MINT &&
      typeof delta?.uiAmountDelta === "number" &&
      delta.uiAmountDelta !== 0,
  );
  const solLeg = wsolDelta
    ? formatSolMagnitude(wsolDelta.uiAmountDelta as number)
    : formatSolMagnitudeFromLamports(activity.sol_delta_lamports);

  const tokenAmountUi =
    typeof activity.token_amount_ui === "number" && Number.isFinite(activity.token_amount_ui)
      ? Math.abs(activity.token_amount_ui)
      : typeof activity.token_amount === "number" && Number.isFinite(activity.token_amount)
        ? Math.abs(activity.token_amount)
        : null;
  const tokenAmountText = tokenAmountUi !== null ? formatCompactAmount(tokenAmountUi) : null;

  const mint = activity.token_mint ? sanitizeField(activity.token_mint) : "";
  const rawSymbol = activity.token_symbol ? sanitizeField(activity.token_symbol, 24) : "";
  const symbol = /^pump\.fun$/i.test(rawSymbol) ? "" : rawSymbol;
  const tokenId = symbol ? `$${symbol}` : mint ? shortMint(mint) : "";
  const tokenLeg = [tokenAmountText, symbol].filter(Boolean).join(" ");
  const flow = [solLeg, tokenLeg].filter(Boolean).join(" → ");
  const usdValue = numericUsd !== null ? formatUsdValue(numericUsd) : null;
  const timePart =
    activity.block_time && typeof activity.block_time === "string"
      ? formatAlertTimestamp(activity.block_time)
      : null;

  const parts = [
    action ? `➕ ${action}` : "➕ Update",
    flow,
    usdValue ? `≈${usdValue}` : "",
    // The flow line already names the token when an amount is known.
    tokenLeg ? "" : tokenId,
    timePart,
  ].filter(Boolean);

  return parts.length > 1 ? parts.join(" · ") : null;
}

export type TelegramAlertKeyboardOptions = {
  tokenMint?: string | null | undefined;
  signature?: string | null | undefined;
  walletAddress?: string | null | undefined;
};

type TelegramInlineKeyboardButton = {
  text: string;
  url?: string;
  /** Quick-filter actions handled by the Telegram webhook. */
  callback_data?: string;
  /** Telegram Bot API 7.11+: tapping copies `text` to the user's clipboard. */
  copy_text?: { text: string };
};

type TelegramInlineKeyboard = {
  inline_keyboard: Array<Array<TelegramInlineKeyboardButton>>;
};

/**
 * Builds the alert keyboard: read-only forensics links, a one-tap contract
 * copy, and two quick-filter callbacks (mute this token for 24h, raise this
 * wallet's minimum to $500). It never carries wallet signing or swap execution.
 */
export function buildTelegramAlertKeyboard(
  options: TelegramAlertKeyboardOptions,
): TelegramInlineKeyboard | undefined {
  const mint = options.tokenMint?.trim();
  const sig = options.signature?.trim();
  const wallet = options.walletAddress?.trim();
  const rows: TelegramInlineKeyboard["inline_keyboard"] = [];

  const buttons: TelegramInlineKeyboard["inline_keyboard"][number] = [];

  if (sig && isValidTransactionSignature(sig)) {
    buttons.push({
      text: "Solscan Tx",
      url: `https://solscan.io/tx/${sig}`,
    });
  }

  if (mint && mint !== WSOL_MINT && TOKEN_MINT_REGEX.test(mint)) {
    buttons.push({
      text: "DexScreener",
      url: `https://dexscreener.com/solana/${mint}`,
    });
    // One tap from the alert into a live swap route. The bot never signs or
    // executes anything; Jupiter's own UI owns the transaction.
    buttons.push({
      text: "⚡ Fast Buy",
      url: `https://jup.ag/swap/SOL-${mint}`,
    });
  }

  if (buttons.length > 0) {
    rows.push(buttons);
  }

  // One tap copies the contract address — BUY, SELL and SWAP alerts alike — so
  // users never have to select text by hand.
  if (mint && TOKEN_MINT_REGEX.test(mint)) {
    rows.push([{ text: "📋 Copy CA", copy_text: { text: mint } }]);
  }

  const quickActions: TelegramInlineKeyboard["inline_keyboard"][number] = [];
  if (mint && TOKEN_MINT_REGEX.test(mint) && !QUOTE_MINTS.has(mint)) {
    // 5 + 44 bytes, comfortably inside Telegram's 64-byte callback limit.
    quickActions.push({ text: "🔕 Mute Token 24h", callback_data: `mute:${mint}` });
  }
  if (wallet && TOKEN_MINT_REGEX.test(wallet)) {
    // Per-wallet shortcut; the webhook stores it as a one-wallet override.
    quickActions.push({ text: "💵 Min $500+", callback_data: `min:500:${wallet}` });
  }
  if (quickActions.length > 0) {
    rows.push(quickActions);
  }

  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

/**
 * Compatibility alias for callers that have not yet renamed the import.
 * The behavior is read-only tracking and forensics; it has no execution path.
 */
export const buildTelegramSnipeKeyboard = buildTelegramAlertKeyboard;
