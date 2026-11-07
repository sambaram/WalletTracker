import { describe, expect, it } from "vitest";
import { PRICING_PLANS } from "../components/site/PricingTable";

describe("Pricing Table Consistency & Business Rules", () => {
  it("aligns public pricing with existing product decision (Free: 3, Pro Pilot: 0.05 SOL, Advanced: Roadmap)", () => {
    const freePlan = PRICING_PLANS.find((p) => p.id === "free");
    const proPlan = PRICING_PLANS.find((p) => p.id === "pro");
    const advancedPlan = PRICING_PLANS.find((p) => p.id === "advanced");

    expect(freePlan).toBeDefined();
    expect(freePlan?.price).toBe("$0");
    expect(freePlan?.features).toContain("3 tracked wallets");

    expect(proPlan).toBeDefined();
    expect(proPlan?.name).toBe("Pro Pilot");
    expect(proPlan?.price).toBe("0.05 SOL");
    expect(proPlan?.period).toBe("/ 30 days");
    expect(proPlan?.popular).toBe(true);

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
});
