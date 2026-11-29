import { describe, expect, it } from "vitest";
import {
  FREE_PLAN_FEATURES,
  LIFETIME_HISTORY_DAYS,
  PLAN_NAMES,
  PLAN_PERIOD_DAYS,
  PLAN_PRICE_CENTS,
  PLAN_WALLET_LIMITS,
  alertHistoryDaysForPlan,
  alertHistoryLabel,
  featuresForPlan,
  isPurchasablePlan,
  planFeatureLines,
  planPeriodDays,
  pricingTiers,
  resolvePlanAccess,
  usdLabel,
  walletLimitForPlan,
} from "./plans";

const FUTURE = new Date(Date.now() + 10 * 86_400_000).toISOString();
const PAST = new Date(Date.now() - 60_000).toISOString();

describe("plan catalogue", () => {
  it("matches the published tier table", () => {
    expect(PLAN_WALLET_LIMITS).toEqual({ free: 5, starter: 25, pro: 100 });
    expect(PLAN_PRICE_CENTS).toEqual({
      free: 0,
      trial: 500,
      starter: 1900,
      pro: 4900,
      lifetime: 4900,
    });
    expect(PLAN_PERIOD_DAYS).toEqual({ trial: 7, starter: 30, pro: 30, lifetime: 30 });
  });

  it("gates alert enrichments per tier", () => {
    expect(featuresForPlan("free")).toEqual(FREE_PLAN_FEATURES);
    expect(featuresForPlan("starter")).toEqual({
      walletIntel: true,
      confluence: false,
      conviction: false,
      customAlertFilters: true,
      marketCapFilter: false,
      confluenceOnly: false,
    });
    expect(featuresForPlan("pro")).toEqual({
      walletIntel: true,
      confluence: true,
      conviction: true,
      customAlertFilters: true,
      marketCapFilter: true,
      confluenceOnly: true,
    });
    // The trial is a 7-day Pro pass.
    expect(featuresForPlan("trial")).toEqual(featuresForPlan("pro"));
    // Unknown ids degrade to Free rather than granting Pro.
    expect(featuresForPlan("bogus")).toEqual(FREE_PLAN_FEATURES);
    expect(featuresForPlan(null)).toEqual(FREE_PLAN_FEATURES);
  });

  it("resolves wallet limits and periods for every id", () => {
    expect(walletLimitForPlan("free")).toBe(5);
    expect(walletLimitForPlan("starter")).toBe(25);
    expect(walletLimitForPlan("pro")).toBe(100);
    expect(walletLimitForPlan("trial")).toBe(100);
    expect(walletLimitForPlan("lifetime")).toBe(100);
    expect(walletLimitForPlan(null)).toBe(5);

    expect(planPeriodDays("trial")).toBe(7);
    expect(planPeriodDays("starter")).toBe(30);
    expect(planPeriodDays("pro")).toBe(30);
    expect(planPeriodDays("lifetime")).toBe(30);
  });

  it("accepts the four purchasable plan ids", () => {
    expect(isPurchasablePlan("trial")).toBe(true);
    expect(isPurchasablePlan("starter")).toBe(true);
    expect(isPurchasablePlan("pro")).toBe(true);
    expect(isPurchasablePlan("lifetime")).toBe(true);
    expect(isPurchasablePlan("free")).toBe(false);
    expect(isPurchasablePlan("enterprise")).toBe(false);
  });
});

describe("resolvePlanAccess", () => {
  it("returns the Free tier without a subscription", () => {
    const access = resolvePlanAccess(null);
    expect(access).toMatchObject({
      planId: "free",
      walletLimit: 5,
      isPaid: false,
      isTrial: false,
      isActivePro: false,
    });
    expect(access.features).toEqual(FREE_PLAN_FEATURES);
  });

  it("grants Starter features only (no confluence)", () => {
    const access = resolvePlanAccess(
      { plan_id: "starter", status: "active", current_period_end: FUTURE },
      new Date(),
    );
    expect(access.planId).toBe("starter");
    expect(access.walletLimit).toBe(25);
    expect(access.features.walletIntel).toBe(true);
    expect(access.features.confluence).toBe(false);
    expect(access.isActivePro).toBe(false);
  });

  it("grants Pro features for Pro and for an unexpired trial", () => {
    const pro = resolvePlanAccess({
      plan_id: "pro",
      status: "active",
      current_period_end: FUTURE,
    });
    expect(pro.planId).toBe("pro");
    expect(pro.isTrial).toBe(false);
    expect(pro.features.confluence).toBe(true);

    const trial = resolvePlanAccess({
      plan_id: "trial",
      status: "active",
      current_period_end: FUTURE,
    });
    expect(trial.planId).toBe("pro"); // the tier a trial behaves like
    expect(trial.isTrial).toBe(true);
    expect(trial.walletLimit).toBe(100);
    expect(trial.features.confluence).toBe(true);
  });

  it("grants lifetime Pro access that never expires", () => {
    const lifetime = resolvePlanAccess({
      plan_id: "lifetime",
      status: "active",
      current_period_end: PAST,
    });
    expect(lifetime.planId).toBe("pro");
    expect(lifetime.walletLimit).toBe(100);
    expect(lifetime.features.confluence).toBe(true);
    expect(lifetime.isLifetime).toBe(true);
    expect(lifetime.isActivePro).toBe(true);
    expect(lifetime.isPaid).toBe(true);

    const noPeriod = resolvePlanAccess({
      plan_id: "lifetime",
      status: "active",
      current_period_end: null,
    });
    expect(noPeriod.isLifetime).toBe(true);
    expect(noPeriod.isActivePro).toBe(true);
  });

  it("accepts a trialing status only while the period is unexpired", () => {
    expect(
      resolvePlanAccess({ plan_id: "pro", status: "trialing", current_period_end: FUTURE }).planId,
    ).toBe("pro");
    expect(
      resolvePlanAccess({ plan_id: "pro", status: "trialing", current_period_end: PAST }).planId,
    ).toBe("free");
  });

  it("fails closed to Free for expired, unprovable, cancelled or unknown plans", () => {
    const cases = [
      { plan_id: "pro", status: "active", current_period_end: PAST },
      { plan_id: "pro", status: "active", current_period_end: null },
      { plan_id: "pro", status: "active", current_period_end: "not-a-date" },
      { plan_id: "pro", status: "canceled", current_period_end: FUTURE },
      { plan_id: "free", status: "active", current_period_end: FUTURE },
      { plan_id: "enterprise", status: "active", current_period_end: FUTURE },
      { plan_id: "trial", status: "active", current_period_end: PAST },
    ];

    for (const subscription of cases) {
      const access = resolvePlanAccess(subscription);
      expect(access.planId).toBe("free");
      expect(access.walletLimit).toBe(5);
      expect(access.isPaid).toBe(false);
      expect(access.features).toEqual(FREE_PLAN_FEATURES);
    }
  });
});
describe("pricing catalogue rendering", () => {
  it("formats USD labels from exact cents", () => {
    expect(usdLabel(0)).toBe("$0");
    expect(usdLabel(500)).toBe("$5");
    expect(usdLabel(1900)).toBe("$19");
    expect(usdLabel(4900)).toBe("$49");
    expect(usdLabel(4950)).toBe("$49.50");
    expect(usdLabel(Number.NaN)).toBe("$0");
    expect(usdLabel(-100)).toBe("$0");
  });

  it("labels the alert-history window from `plans.alert_history_days`", () => {
    expect(alertHistoryDaysForPlan("free")).toBe(7);
    expect(alertHistoryDaysForPlan("starter")).toBe(30);
    expect(alertHistoryDaysForPlan("pro")).toBe(90);
    expect(alertHistoryDaysForPlan("lifetime")).toBe(LIFETIME_HISTORY_DAYS);
    expect(alertHistoryDaysForPlan("bogus")).toBe(7);
    expect(alertHistoryLabel(7)).toBe("7-day alert history");
    expect(alertHistoryLabel(LIFETIME_HISTORY_DAYS)).toBe("Lifetime alert history");
  });

  it("derives every advertised tier from the catalogue", () => {
    const tiers = pricingTiers();
    expect(tiers.map((t) => t.id)).toEqual(["free", "trial", "starter", "pro"]);

    for (const entry of tiers) {
      expect(entry.name).toBe(PLAN_NAMES[entry.id]);
      expect(entry.priceCents).toBe(PLAN_PRICE_CENTS[entry.id]);
      expect(entry.priceLabel).toBe(usdLabel(PLAN_PRICE_CENTS[entry.id]));
      expect(entry.walletLimit).toBe(walletLimitForPlan(entry.id));
      expect(entry.features).toEqual(featuresForPlan(entry.id));
      expect(entry.featureLines).toEqual(planFeatureLines(entry.id));
      expect(entry.featureLines).toContain(`Up to ${entry.walletLimit} tracked wallets`);
      expect(entry.featureLines).toContain(alertHistoryLabel(entry.alertHistoryDays));
    }

    expect(tiers.find((t) => t.id === "trial")?.periodLabel).toBe(
      `one-time / ${PLAN_PERIOD_DAYS.trial} days`,
    );
  });

  it("only advertises confluence / conviction where the flags grant them", () => {
    for (const entry of pricingTiers()) {
      const text = entry.featureLines.join(" ");
      expect(/confluence/i.test(text)).toBe(entry.features.confluence);
      expect(/conviction/i.test(text)).toBe(entry.features.conviction);
      expect(/wallet intel: 7d pnl/i.test(text)).toBe(entry.features.walletIntel);
    }
  });
});
