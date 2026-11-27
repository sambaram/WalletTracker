import { describe, expect, it } from "vitest";
import { PRICING_PLANS } from "../components/site/PricingTable";

describe("Pricing Table Consistency & Business Rules", () => {
  it("aligns public pricing with existing product decision (Free: 10, Pro Pilot: 49 USD, Advanced: Roadmap)", () => {
    const freePlan = PRICING_PLANS.find((p) => p.id === "free");
    const proPlan = PRICING_PLANS.find((p) => p.id === "pro");
    const advancedPlan = PRICING_PLANS.find((p) => p.id === "advanced");

    expect(freePlan).toBeDefined();
    expect(freePlan?.price).toBe("$0");
    expect(freePlan?.features).toContain("Up to 10 tracked wallets");
    expect(freePlan?.features).toContain("Telegram alerts: Standard delivery (15–20s cadence)");
    expect(freePlan?.features).toContain("Daily alert limit: Up to 50 alerts / day");

    expect(proPlan).toBeDefined();
    expect(proPlan?.name).toBe("Pro Pilot");
    expect(proPlan?.price).toBe("$49 USD");
    expect(proPlan?.period).toBe("/ month (or 49 USDC / SOL via wallet)");
    expect(proPlan?.popular).toBe(true);
    expect(proPlan?.features).toContain("Up to 100 tracked wallets");
    expect(proPlan?.features).toContain("Real-time Telegram stream (<2s priority dispatch)");
    expect(proPlan?.features).toContain("Unlimited Telegram alerts / day");

    expect(advancedPlan).toBeDefined();
    expect(advancedPlan?.price).toBe("Roadmap");
    expect(advancedPlan?.disabled).toBe(true);
  });

  it("does not advertise unbacked fiat tiers ($29/month or $99/month)", () => {
    for (const plan of PRICING_PLANS) {
      expect(plan.price).not.toBe("$29");
      expect(plan.price).not.toBe("$99");
    }
  });

  it("ensures live CTAs accurately route to valid application destinations", () => {
    const freePlan = PRICING_PLANS.find((p) => p.id === "free");
    const proPlan = PRICING_PLANS.find((p) => p.id === "pro");

    expect(freePlan?.ctaLink).toBe("/auth?mode=signup");
    expect(proPlan?.ctaLink).toBe("/dashboard");
  });

  it("does not place roadmap capabilities into live plan features", () => {
    const livePlans = PRICING_PLANS.filter((plan) => !plan.disabled);

    for (const plan of livePlans) {
      expect(plan.features.join(" ")).not.toMatch(/sub-minute|500\+ tracked wallets/i);
    }

    const advancedPlan = PRICING_PLANS.find((p) => p.id === "advanced");
    expect(advancedPlan?.badge).toBe("In Development");
    expect(advancedPlan?.cta).toBe("Coming Soon");
  });
});
