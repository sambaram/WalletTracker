/**
 * CADELYT — commercial plan catalogue and feature gating.
 *
 * PURE module: no I/O, no env, no database. Every other layer (billing server
 * functions, the Telegram alert outbox, the pricing UI) reads its limits,
 * prices and feature flags from here so a tier can never be advertised in one
 * place and enforced differently in another.
 *
 * THE TIERS (2026-11 pricing decision):
 *   Free     $0     5 wallets   BASIC alerts only (no Wallet Intel, no confluence)
 *   7-day    $5     100 wallets everything Pro has, expires after 7 days
 *   Starter  $19    25 wallets  Wallet Intel + Fresh Wallet, no confluence
 *   Pro      $49    100 wallets Wallet Intel + Fresh Wallet + confluence + conviction
 *
 * The trial is sold as its own invoice/plan id ("trial") so the database can
 * bound it to 7 days, but it grants the Pro feature set for as long as
 * `current_period_end` is in the future. Once it lapses the subscription drops
 * to Free automatically (both in SQL and here) — there is no silent renewal.
 */

/** Plans a subscription can resolve to. `trial` and `lifetime` are never stored as resolved tiers. */
export type PlanId = "free" | "starter" | "pro";

/** Plan ids that can be invoiced (the trial is a 7-day Pro pass). */
export type PurchasablePlanId = "trial" | "starter" | "pro" | "lifetime";

/**
 * The paid early-user deal: one-time $49, Pro feature set forever, capped at
 * the first 20 paid users. Seats are reserved/consumed atomically in Postgres
 * (migration 0030), never by counting rows in application memory.
 */
export const LIFETIME_PLAN_ID = "lifetime" as const;
export const MAX_LIFETIME_SEATS = 20;

/** Solana mainnet USDC mint (SPL Token program) and its decimals. */
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDC_DECIMALS = 6;

/** 1 cent = 0.01 USDC = 10,000 micro-USDC (6 decimals). */
const USDC_BASE_UNITS_PER_CENT = 10_000n;

/** USD cents → exact USDC base units. Never floating point. */
export function usdcBaseUnitsForCents(cents: number): bigint {
  if (!Number.isFinite(cents) || cents < 0) return 0n;
  return BigInt(Math.round(cents)) * USDC_BASE_UNITS_PER_CENT;
}

/** True only for the one-time Founding Lifetime plan. */
export function isLifetimePlan(value: unknown): value is typeof LIFETIME_PLAN_ID {
  return value === LIFETIME_PLAN_ID;
}

export const PLAN_WALLET_LIMITS: Record<PlanId, number> = {
  free: 5,
  starter: 25,
  pro: 100,
};

export const PLAN_PRICE_CENTS: Record<"free" | PurchasablePlanId, number> = {
  free: 0,
  trial: 500,
  starter: 1900,
  pro: 4900,
  lifetime: 4900,
};

export const PLAN_NAMES: Record<"free" | PurchasablePlanId, string> = {
  free: "Free",
  trial: "7-day Trial",
  starter: "Starter",
  pro: "Pro",
  lifetime: "Founding Lifetime",
};

/** Billing period per purchasable plan, in days. */
export const PLAN_PERIOD_DAYS: Record<PurchasablePlanId, number> = {
  trial: 7,
  starter: 30,
  pro: 30,
  // Not used by settlement: migration 0030 grants lifetime access with a
  // far-future current_period_end. Kept for the generic period helper.
  lifetime: 30,
};

/**
 * Optional alert enrichments. Each flag maps to one block of the Telegram
 * message, so gating is exactly "does this tier pay for this line?".
 */
export type PlanFeatures = {
  /** `📊 7D · PnL … WR …` plus the `🆕 Fresh wallet · funded …` flag. */
  walletIntel: boolean;
  /** `🔥 N tracked wallets bought in 45s` multi-wallet confluence banner. */
  confluence: boolean;
  /** Buy-vs-own-30D-average and "first buy in 30D" conviction tag. */
  conviction: boolean;
  /** Adjustable minimum trade size and buy/sell direction (Starter+). */
  customAlertFilters: boolean;
  /** Market-cap band filter: under $5M / over $10M (Pro). */
  marketCapFilter: boolean;
  /** Deliver only 2+ wallet confluence BUYs inside one hour (Pro). */
  confluenceOnly: boolean;
};

const FREE_FEATURES: PlanFeatures = {
  walletIntel: false,
  confluence: false,
  conviction: false,
  customAlertFilters: false,
  marketCapFilter: false,
  confluenceOnly: false,
};

const STARTER_FEATURES: PlanFeatures = {
  walletIntel: true,
  confluence: false,
  conviction: false,
  customAlertFilters: true,
  marketCapFilter: false,
  confluenceOnly: false,
};

const PRO_FEATURES: PlanFeatures = {
  walletIntel: true,
  confluence: true,
  conviction: true,
  customAlertFilters: true,
  marketCapFilter: true,
  confluenceOnly: true,
};

export const PLAN_FEATURES: Record<PlanId, PlanFeatures> = {
  free: FREE_FEATURES,
  starter: STARTER_FEATURES,
  pro: PRO_FEATURES,
};

/** What an unauthenticated / expired subscriber gets. */
export const FREE_PLAN_FEATURES: PlanFeatures = FREE_FEATURES;

export function isPurchasablePlan(value: unknown): value is PurchasablePlanId {
  return value === "trial" || value === "starter" || value === "pro" || isLifetimePlan(value);
}

/** Plan ids a subscription row may legally hold (trial included). */
export function isSubscriptionPlanId(value: unknown): boolean {
  return value === "free" || isPurchasablePlan(value);
}

/**
 * Feature flags for a subscription plan id. `trial` grants Pro, which is the
 * whole point of the offer.
 */
export function featuresForPlan(planId: string | null | undefined): PlanFeatures {
  if (planId === "trial" || planId === "pro" || isLifetimePlan(planId)) return PRO_FEATURES;
  if (planId === "starter") return STARTER_FEATURES;
  return FREE_FEATURES;
}

export function walletLimitForPlan(planId: string | null | undefined): number {
  if (planId === "trial" || planId === "pro" || isLifetimePlan(planId)) {
    return PLAN_WALLET_LIMITS.pro;
  }
  if (planId === "starter") return PLAN_WALLET_LIMITS.starter;
  return PLAN_WALLET_LIMITS.free;
}

export function planPeriodDays(planId: string | null | undefined): number {
  return isPurchasablePlan(planId) ? PLAN_PERIOD_DAYS[planId] : PLAN_PERIOD_DAYS.pro;
}

export type PlanSubscriptionRow = {
  plan_id?: string | null;
  status?: string | null;
  current_period_end?: string | null;
};

export type PlanAccess = {
  planId: PlanId;
  walletLimit: number;
  features: PlanFeatures;
  /** The entitlement came from a 7-day trial invoice. */
  isTrial: boolean;
  /** The entitlement came from the one-time Founding Lifetime plan. */
  isLifetime: boolean;
  /** Starter, Pro, an unexpired trial, or a lifetime pass. */
  isPaid: boolean;
  /** Pro, an unexpired trial, or a lifetime pass (kept for the existing UI flag). */
  isActivePro: boolean;
  currentPeriodEnd: string | null;
};

/**
 * Pure entitlement evaluation. Fails closed to Free whenever the database
 * cannot prove an unexpired paid period — a missing or unparseable
 * `current_period_end` is "no paid time", never "lifetime Pro".
 */
export function resolvePlanAccess(
  subscription: PlanSubscriptionRow | null | undefined,
  now: Date = new Date(),
): PlanAccess {
  const free: PlanAccess = {
    planId: "free",
    walletLimit: PLAN_WALLET_LIMITS.free,
    features: FREE_FEATURES,
    isTrial: false,
    isLifetime: false,
    isPaid: false,
    isActivePro: false,
    currentPeriodEnd: subscription?.current_period_end ?? null,
  };

  if (!subscription) return free;

  const status = typeof subscription.status === "string" ? subscription.status : "";
  if (status !== "active" && status !== "trialing") return free;

  const planId = typeof subscription.plan_id === "string" ? subscription.plan_id : "";
  if (!isPurchasablePlan(planId)) return free;

  // Lifetime never expires. Migration 0030 stores a far-future period end for
  // compatibility, but entitlement deliberately does not depend on it.
  if (isLifetimePlan(planId)) {
    return {
      planId: "pro",
      walletLimit: PLAN_WALLET_LIMITS.pro,
      features: PRO_FEATURES,
      isTrial: false,
      isLifetime: true,
      isPaid: true,
      isActivePro: true,
      currentPeriodEnd: subscription.current_period_end ?? null,
    };
  }

  const rawPeriodEnd = subscription.current_period_end;
  if (!rawPeriodEnd) return free;
  const end = new Date(rawPeriodEnd);
  if (Number.isNaN(end.getTime()) || end.getTime() <= now.getTime()) return free;

  const isTrial = planId === "trial";
  return {
    planId: isTrial ? "pro" : (planId as PlanId),
    walletLimit: walletLimitForPlan(planId),
    features: featuresForPlan(planId),
    isTrial,
    isLifetime: false,
    isPaid: true,
    isActivePro: isTrial || planId === "pro",
    currentPeriodEnd: rawPeriodEnd,
  };
}

/**
 * Alert-history window per plan, in days. Mirrors `plans.alert_history_days`
 * seeded by migrations 0025 (free/trial/starter/pro) and 0030 (lifetime).
 */
export const LIFETIME_HISTORY_DAYS = 3650;

export const PLAN_ALERT_HISTORY_DAYS: Record<"free" | PurchasablePlanId, number> = {
  free: 7,
  trial: 90,
  starter: 30,
  pro: 90,
  lifetime: LIFETIME_HISTORY_DAYS,
};

/** Plans that appear as cards in the pricing table (lifetime is a banner, not a card). */
export type PricingTierId = "free" | "trial" | "starter" | "pro";

export function alertHistoryDaysForPlan(planId: string | null | undefined): number {
  if (typeof planId === "string" && isPurchasablePlan(planId)) {
    return PLAN_ALERT_HISTORY_DAYS[planId];
  }
  return PLAN_ALERT_HISTORY_DAYS.free;
}

/** `$5`, `$19`, `$49` from exact cents — never a float multiplication. */
export function usdLabel(cents: number): string {
  const safe = Number.isFinite(cents) && cents > 0 ? Math.round(cents) : 0;
  const whole = Math.trunc(safe / 100);
  const remainder = safe % 100;
  return remainder === 0 ? `$${whole}` : `$${whole}.${String(remainder).padStart(2, "0")}`;
}

export function alertHistoryLabel(days: number): string {
  return days >= LIFETIME_HISTORY_DAYS ? "Lifetime alert history" : `${days}-day alert history`;
}

export type PricingTier = {
  id: PricingTierId;
  name: string;
  priceCents: number;
  priceLabel: string;
  periodLabel: string;
  walletLimit: number;
  alertHistoryDays: number;
  features: PlanFeatures;
  /** Bullet points generated from the fields above — never hand-typed in the UI. */
  featureLines: string[];
};

function includesEveryFeature(planId: string, otherPlanId: string): boolean {
  const plan = featuresForPlan(planId);
  const other = featuresForPlan(otherPlanId);
  return (
    (!other.walletIntel || plan.walletIntel) &&
    (!other.confluence || plan.confluence) &&
    (!other.conviction || plan.conviction) &&
    (!other.customAlertFilters || plan.customAlertFilters) &&
    (!other.marketCapFilter || plan.marketCapFilter) &&
    (!other.confluenceOnly || plan.confluenceOnly)
  );
}

/**
 * Builds the pricing bullets for a tier from the catalogue itself: wallet limit,
 * feature flags, period and alert-history window. A claim that is not backed by
 * one of those fields cannot appear on the pricing page.
 */
export function planFeatureLines(planId: "free" | PurchasablePlanId): string[] {
  const features = featuresForPlan(planId);
  const lines: string[] = [];

  if (planId === "trial") {
    lines.push(`${planPeriodDays(planId)} days of full Pro access`);
  }
  if (isLifetimePlan(planId)) {
    lines.push(`One-time ${usdLabel(PLAN_PRICE_CENTS[planId])} — no renewal`);
  }

  lines.push(`Up to ${walletLimitForPlan(planId)} tracked wallets`);
  lines.push(
    features.walletIntel
      ? "Wallet Intel: 7D PnL & win rate, plus fresh-wallet funding"
      : "Basic Telegram alerts (no Wallet Intel)",
  );
  lines.push(
    features.customAlertFilters
      ? "Custom filters: $50–$5,000 minimum · buy / sell / both"
      : "Buy alerts with a $100 minimum trade size",
  );
  if (features.marketCapFilter) lines.push("Market-cap filter: under $5M or over $10M");
  if (features.confluence) lines.push("Multi-wallet confluence: 2+ whales on one token");
  if (features.confluenceOnly) lines.push("Confluence-only mode: 2+ wallets buying in 1h");
  if (features.conviction) lines.push("First buy in 30D & avg-size conviction tag");
  lines.push("Zero-noise, failed-tx & dust filtering");

  if (planId === "pro" && includesEveryFeature("pro", "starter")) {
    lines.push("Everything in Starter");
  }

  lines.push(alertHistoryLabel(alertHistoryDaysForPlan(planId)));
  return lines;
}

/** The four advertised tiers, derived entirely from this module. */
export function pricingTiers(): PricingTier[] {
  return (["free", "trial", "starter", "pro"] as const).map((id) => {
    const priceCents = PLAN_PRICE_CENTS[id];
    return {
      id,
      name: PLAN_NAMES[id],
      priceCents,
      priceLabel: usdLabel(priceCents),
      periodLabel: id === "trial" ? `one-time / ${planPeriodDays("trial")} days` : "/ month",
      walletLimit: walletLimitForPlan(id),
      alertHistoryDays: alertHistoryDaysForPlan(id),
      features: featuresForPlan(id),
      featureLines: planFeatureLines(id),
    };
  });
}
