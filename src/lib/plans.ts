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

/** Plans a subscription can resolve to. `trial` is never a settled plan id. */
export type PlanId = "free" | "starter" | "pro";

/** Plan ids that can be invoiced (the trial is a 7-day Pro pass). */
export type PurchasablePlanId = "trial" | "starter" | "pro";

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
};

export const PLAN_NAMES: Record<"free" | PurchasablePlanId, string> = {
  free: "Free",
  trial: "7-day Trial",
  starter: "Starter",
  pro: "Pro",
};

/** Billing period per purchasable plan, in days. */
export const PLAN_PERIOD_DAYS: Record<PurchasablePlanId, number> = {
  trial: 7,
  starter: 30,
  pro: 30,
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
};

const FREE_FEATURES: PlanFeatures = {
  walletIntel: false,
  confluence: false,
  conviction: false,
};

const STARTER_FEATURES: PlanFeatures = {
  walletIntel: true,
  confluence: false,
  conviction: false,
};

const PRO_FEATURES: PlanFeatures = {
  walletIntel: true,
  confluence: true,
  conviction: true,
};

export const PLAN_FEATURES: Record<PlanId, PlanFeatures> = {
  free: FREE_FEATURES,
  starter: STARTER_FEATURES,
  pro: PRO_FEATURES,
};

/** What an unauthenticated / expired subscriber gets. */
export const FREE_PLAN_FEATURES: PlanFeatures = FREE_FEATURES;

export function isPurchasablePlan(value: unknown): value is PurchasablePlanId {
  return value === "trial" || value === "starter" || value === "pro";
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
  if (planId === "trial" || planId === "pro") return PRO_FEATURES;
  if (planId === "starter") return STARTER_FEATURES;
  return FREE_FEATURES;
}

export function walletLimitForPlan(planId: string | null | undefined): number {
  if (planId === "trial" || planId === "pro") return PLAN_WALLET_LIMITS.pro;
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
  /** Starter, Pro, or an unexpired trial. */
  isPaid: boolean;
  /** Pro or an unexpired trial (kept for the existing UI flag). */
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
    isPaid: false,
    isActivePro: false,
    currentPeriodEnd: subscription?.current_period_end ?? null,
  };

  if (!subscription) return free;

  const status = typeof subscription.status === "string" ? subscription.status : "";
  if (status !== "active" && status !== "trialing") return free;

  const planId = typeof subscription.plan_id === "string" ? subscription.plan_id : "";
  if (!isPurchasablePlan(planId)) return free;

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
    isPaid: true,
    isActivePro: isTrial || planId === "pro",
    currentPeriodEnd: rawPeriodEnd,
  };
}
