import { describe, expect, it } from "vitest";
import {
  FREE_PLAN_FEATURES,
  PLAN_PERIOD_DAYS,
  PLAN_PRICE_CENTS,
  PLAN_WALLET_LIMITS,
  featuresForPlan,
  isPurchasablePlan,
  planPeriodDays,
  resolvePlanAccess,
  walletLimitForPlan,
} from "./plans";

const FUTURE = new Date(Date.now() + 10 * 86_400_000).toISOString();
const PAST = new Date(Date.now() - 60_000).toISOString();

describe("plan catalogue", () => {
  it("matches the published tier table", () => {
    expect(PLAN_WALLET_LIMITS).toEqual({ free: 5, starter: 25, pro: 100 });
    expect(PLAN_PRICE_CENTS).toEqual({ free: 0, trial: 500, starter: 1900, pro: 4900 });
    expect(PLAN_PERIOD_DAYS).toEqual({ trial: 7, starter: 30, pro: 30 });
  });

  it("gates alert enrichments per tier", () => {
    expect(featuresForPlan("free")).toEqual(FREE_PLAN_FEATURES);
    expect(featuresForPlan("starter")).toEqual({
      walletIntel: true,
      confluence: false,
      conviction: false,
    });
    expect(featuresForPlan("pro")).toEqual({
      walletIntel: true,
      confluence: true,
      conviction: true,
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
    expect(walletLimitForPlan(null)).toBe(5);

    expect(planPeriodDays("trial")).toBe(7);
    expect(planPeriodDays("starter")).toBe(30);
    expect(planPeriodDays("pro")).toBe(30);
  });

  it("only accepts the three purchasable plan ids", () => {
    expect(isPurchasablePlan("trial")).toBe(true);
    expect(isPurchasablePlan("starter")).toBe(true);
    expect(isPurchasablePlan("pro")).toBe(true);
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
