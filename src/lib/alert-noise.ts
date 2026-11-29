/**
 * CADELYT — alert noise control (pure).
 *
 * SCOPE: no I/O, no database, no Telegram calls. Every delivery path (the
 * per-user outbox, the real-time QuickNode stream and the Telegram settings
 * surface) feeds its facts through `decideAlertDelivery` so the same user
 * preference can never mean two different things in two places.
 *
 * PRODUCT RULES
 *  - A trade is a verified DEX swap. A plain SOL/SPL transfer is not a trade
 *    and is suppressed unless the user enables fresh-wallet funding alerts.
 *  - A swap between quote assets only (SOL <-> USDC/USDT) is a treasury move,
 *    not a position, and is suppressed.
 *  - Value filters are only applied when the value is actually known. USD wins
 *    when available; the SOL floor is a fallback, never a fabricated conversion.
 *  - Security (AML/sanctions) alerts bypass every preference-based filter.
 *  - Free is fixed at a $100 minimum and buy-only. Starter/Pro may customise.
 *    Pro additionally unlocks market-cap bands and confluence-only mode.
 */

import type { PlanFeatures } from "./plans";
import type { TrackingAlertPreferences } from "./scam-detector";
import { QUOTE_MINTS } from "./telegram-alert";

export { WHALE_TRADE_USD, formatAlertActionLabel as alertActionLabel } from "./wallet-alert-intel";

/** Hard system floor shared by every tier. */
export const SYSTEM_MIN_TRADE_USD = 50;
/** Free-tier fixed minimum trade size. */
export const FREE_MIN_TRADE_USD = 100;
/** Default for paid tiers before the user customises it. */
export const DEFAULT_MIN_TRADE_USD = 100;
export const MIN_CONFIGURABLE_TRADE_USD = 50;
export const MAX_CONFIGURABLE_TRADE_USD = 5_000;
/** Fallback threshold used only when a USD value cannot be established. */
export const DEFAULT_MIN_TRADE_SOL = 0.25;
/** Market-cap band edges: "under $5M" and "over $10M". */
export const SMALL_CAP_MAX_USD = 5_000_000;
export const LARGE_CAP_MIN_USD = 10_000_000;
/** Confluence-only mode looks back one hour, per the product spec. */
export const CONFLUENCE_ONLY_WINDOW_SECONDS = 3_600;
/** DCA / split-order grouping window. */
export const DEFAULT_DCA_COOLDOWN_SECONDS = 180;
export const MIN_DCA_COOLDOWN_SECONDS = 60;
export const MAX_DCA_COOLDOWN_SECONDS = 900;

export const ALERT_ACTION_TYPES = ["buy", "sell", "both"] as const;
export type AlertActionType = (typeof ALERT_ACTION_TYPES)[number];

export const ALERT_MARKET_CAP_FILTERS = ["any", "under_5m", "over_10m"] as const;
export type AlertMarketCapFilter = (typeof ALERT_MARKET_CAP_FILTERS)[number];

export type EffectiveAlertFilters = {
  minTradeUsd: number;
  /** Fallback used only when USD is unknown. */
  minTradeSol: number;
  actionTypes: AlertActionType;
  marketCapFilter: AlertMarketCapFilter;
  confluenceOnly: boolean;
  alertOnTransfers: boolean;
  dcaCooldownSeconds: number;
};

export type AlertPreferenceSource = Pick<
  TrackingAlertPreferences,
  | "minTradeUsd"
  | "minTradeSol"
  | "alertActionTypes"
  | "marketCapFilter"
  | "confluenceOnly"
  | "alertOnTransfers"
  | "dcaCooldownSeconds"
>;

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function parseAlertActionType(value: unknown): AlertActionType {
  return value === "buy" || value === "sell" || value === "both" ? value : "both";
}

export function parseAlertMarketCapFilter(value: unknown): AlertMarketCapFilter {
  return value === "under_5m" || value === "over_10m" ? value : "any";
}

/** Bounded USD threshold stored from settings or the inline "$500+" button. */
export function normalizeMinTradeUsd(value: unknown, fallback = DEFAULT_MIN_TRADE_USD): number {
  const parsed = finiteOrNull(value);
  if (parsed === null || parsed < 0) return fallback;
  return clamp(Math.round(parsed * 100) / 100, 0, MAX_CONFIGURABLE_TRADE_USD);
}

export function normalizeMinTradeSol(value: unknown, fallback = DEFAULT_MIN_TRADE_SOL): number {
  const parsed = finiteOrNull(value);
  if (parsed === null || parsed < 0) return fallback;
  return clamp(parsed, 0, 1_000_000);
}

export function normalizeDcaCooldownSeconds(value: unknown): number {
  const parsed = finiteOrNull(value);
  if (parsed === null) return DEFAULT_DCA_COOLDOWN_SECONDS;
  if (parsed <= 0) return 0;
  return clamp(Math.floor(parsed), MIN_DCA_COOLDOWN_SECONDS, MAX_DCA_COOLDOWN_SECONDS);
}

/**
 * Applies the tier contract on top of stored preferences.
 *
 * A Free account cannot buy its way below $100 by writing a smaller number to
 * the database, and a Starter account cannot enable a Pro-only filter: the
 * effective values are derived here, not trusted from the row.
 */
export function resolveEffectiveAlertFilters(
  preferences: AlertPreferenceSource,
  features: Pick<PlanFeatures, "customAlertFilters" | "marketCapFilter" | "confluenceOnly">,
): EffectiveAlertFilters {
  const custom = features.customAlertFilters === true;
  const minTradeUsd = custom
    ? clamp(
        normalizeMinTradeUsd(preferences.minTradeUsd),
        MIN_CONFIGURABLE_TRADE_USD,
        MAX_CONFIGURABLE_TRADE_USD,
      )
    : FREE_MIN_TRADE_USD;
  const minTradeSol = custom
    ? normalizeMinTradeSol(preferences.minTradeSol)
    : DEFAULT_MIN_TRADE_SOL;
  const actionTypes = custom ? parseAlertActionType(preferences.alertActionTypes) : "buy";
  const marketCapFilter =
    features.marketCapFilter === true
      ? parseAlertMarketCapFilter(preferences.marketCapFilter)
      : "any";
  const confluenceOnly = features.confluenceOnly === true && preferences.confluenceOnly === true;

  return {
    minTradeUsd,
    minTradeSol,
    actionTypes,
    marketCapFilter,
    confluenceOnly,
    alertOnTransfers: preferences.alertOnTransfers === true,
    dcaCooldownSeconds: normalizeDcaCooldownSeconds(preferences.dcaCooldownSeconds),
  };
}

export type AlertDeliveryFacts = {
  classification?: string | null;
  swapDirection?: "buy" | "sell" | "swap" | null;
  tokenMint?: string | null;
  /** USD value derived from a live price feed; null when unknown. */
  valueUsd?: number | null;
  /** Absolute SOL leg; only used when `valueUsd` is unknown. */
  solValue?: number | null;
  tokenMarketCapUsd?: number | null;
  /** Sanctions / mixer / bridge / dusting evidence. */
  hasSecurityRisk?: boolean;
  /** Outbound transfer to a never-seen wallet (burner rotation hint). */
  isFreshWalletFunding?: boolean;
  tokenMuted?: boolean;
  /** Distinct tracked wallets that bought the mint in the look-back window. */
  confluenceWalletCount?: number | null;
};

export type AlertSuppressionReason =
  | "muted_token"
  | "not_a_swap"
  | "quote_round_trip"
  | "action_filtered"
  | "below_min_trade"
  | "market_cap_filtered"
  | "confluence_only";

export type AlertDeliveryDecision =
  { deliver: true } | { deliver: false; reason: AlertSuppressionReason };

export function isQuoteMint(mint: string | null | undefined): boolean {
  return typeof mint === "string" && QUOTE_MINTS.has(mint.trim());
}

function directionOf(facts: AlertDeliveryFacts): "buy" | "sell" | "swap" | null {
  const direction = facts.swapDirection;
  return direction === "buy" || direction === "sell" || direction === "swap" ? direction : null;
}

/**
 * True when the row is a verified DEX trade. A transfer can carry token deltas
 * (and therefore a synthetic direction) but it is still a transfer.
 */
function isSwap(facts: AlertDeliveryFacts): boolean {
  const classification = (facts.classification ?? "").toLowerCase().trim();
  if (classification === "swap") return true;
  if (classification) return false;
  return directionOf(facts) !== null;
}

/**
 * Single delivery decision used by every alert path.
 *
 * `walletMinTradeUsdOverride` comes from the one-tap "Min $500+" button. It can
 * only RAISE the threshold: a per-wallet shortcut must never undercut the plan
 * minimum the user is paying for.
 */
export function decideAlertDelivery(
  facts: AlertDeliveryFacts,
  filters: EffectiveAlertFilters,
  walletMinTradeUsdOverride: number | null = null,
): AlertDeliveryDecision {
  // Safety first: an AML/sanctions signal is never silenced by a filter or a
  // token mute. The product exists to surface these events.
  if (facts.hasSecurityRisk === true) return { deliver: true };

  const mint = typeof facts.tokenMint === "string" ? facts.tokenMint.trim() : "";
  if (facts.tokenMuted === true && mint) {
    return { deliver: false, reason: "muted_token" };
  }

  if (!isSwap(facts)) {
    // Fresh-wallet funding is the one non-swap class the user can opt into.
    // The toggle covers plain transfers and burner funding; unrelated events
    // (staking, program interactions, "other") stay suppressed.
    const classification = (facts.classification ?? "").toLowerCase().trim();
    if (
      !filters.alertOnTransfers ||
      (classification !== "transfer" && facts.isFreshWalletFunding !== true)
    ) {
      return { deliver: false, reason: "not_a_swap" };
    }
    return { deliver: true };
  }

  if (isQuoteMint(mint)) {
    return { deliver: false, reason: "quote_round_trip" };
  }

  const direction = directionOf(facts);
  if (filters.actionTypes === "buy" && direction === "sell") {
    return { deliver: false, reason: "action_filtered" };
  }
  if (filters.actionTypes === "sell" && direction === "buy") {
    return { deliver: false, reason: "action_filtered" };
  }

  const override = finiteOrNull(walletMinTradeUsdOverride);
  const minTradeUsd = Math.max(
    filters.minTradeUsd,
    override !== null && override > 0 ? override : 0,
  );

  const valueUsd = finiteOrNull(facts.valueUsd);
  if (valueUsd !== null && valueUsd > 0 && minTradeUsd > 0 && valueUsd < minTradeUsd) {
    return { deliver: false, reason: "below_min_trade" };
  }
  if (valueUsd === null || valueUsd <= 0) {
    const solValue = finiteOrNull(facts.solValue);
    if (
      solValue !== null &&
      solValue > 0 &&
      filters.minTradeSol > 0 &&
      solValue < filters.minTradeSol
    ) {
      return { deliver: false, reason: "below_min_trade" };
    }
  }

  const marketCap = finiteOrNull(facts.tokenMarketCapUsd);
  if (marketCap !== null && marketCap > 0) {
    if (filters.marketCapFilter === "under_5m" && marketCap >= SMALL_CAP_MAX_USD) {
      return { deliver: false, reason: "market_cap_filtered" };
    }
    if (filters.marketCapFilter === "over_10m" && marketCap <= LARGE_CAP_MIN_USD) {
      return { deliver: false, reason: "market_cap_filtered" };
    }
  }

  if (filters.confluenceOnly) {
    // "Only high-quality setups": a lone SELL is noise, and a BUY needs at
    // least two independent tracked wallets inside the hour. An unavailable
    // count fails open rather than silently dropping a signal.
    if (direction === "sell") {
      return { deliver: false, reason: "confluence_only" };
    }
    const walletCount = finiteOrNull(facts.confluenceWalletCount);
    if (walletCount !== null && walletCount < 2) {
      return { deliver: false, reason: "confluence_only" };
    }
  }

  return { deliver: true };
}

/** Key used to fold split/DCA orders into one Telegram message. */
export function alertCoalesceKey(input: {
  userId: string;
  walletAddress: string;
  tokenMint: string;
  side: string;
}): {
  userId: string;
  walletAddress: string;
  tokenMint: string;
  side: "buy" | "sell" | "swap";
} | null {
  const userId = input.userId.trim();
  const walletAddress = input.walletAddress.trim();
  const tokenMint = input.tokenMint.trim();
  if (!userId || !walletAddress || !tokenMint) return null;
  const side = input.side.toLowerCase();
  return {
    userId,
    walletAddress,
    tokenMint,
    side: side === "buy" || side === "sell" ? side : "swap",
  };
}

/**
 * Appends a new DCA leg to the previous alert without exceeding Telegram's
 * edit limit. Returns null when there is no room left (caller sends a new
 * message instead of truncating an existing alert).
 */
export function appendCoalescedAlertLine(
  previousText: string,
  addendum: string,
  maxLength = 3_900,
): string | null {
  const base = typeof previousText === "string" ? previousText.trimEnd() : "";
  const line = typeof addendum === "string" ? addendum.trim() : "";
  if (!line) return base || null;
  if (!base) return line.length <= maxLength ? line : null;
  const next = `${base}\n${line}`;
  return next.length <= maxLength ? next : null;
}
