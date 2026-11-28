import { describe, expect, it } from "vitest";
import { ENTERPRISE_CONTACT, PRICING_PLANS } from "../components/site/PricingTable";
import { PLAN_PRICE_CENTS, PLAN_WALLET_LIMITS } from "../lib/plans";

const plan = (id: string) => PRICING_PLANS.find((p) => p.id === id);

describe("Pricing table consistency & business rules", () => {
  it("publishes exactly the four tiers the server enforces", () => {
    expect(PRICING_PLANS.map((p) => p.id)).toEqual(["free", "trial", "starter", "pro"]);
  });

  it("Free is $0 with 5 wallets and no paid enrichments", () => {
    const free = plan("free");
    expect(free).toBeDefined();
    expect(free?.price).toBe("$0");
    expect(free?.features).toContain(`Up to ${PLAN_WALLET_LIMITS.free} tracked wallets`);
    expect(free?.features.join(" ")).toMatch(/Wallet Intel.*locked/i);
    expect(free?.features.join(" ")).toMatch(/confluence.*locked/i);
    expect(free?.ctaLink).toBe("/auth?mode=signup");
  });

  it("sells a $5 one-time 7-day trial with the full Pro feature set", () => {
    const trial = plan("trial");
    expect(trial?.price).toBe("$5");
    expect(trial?.period).toBe("one-time / 7 days");
    expect(trial?.features).toContain("Full Pro access for 7 days");
    expect(trial?.features).toContain("Multi-wallet confluence alerts");
    expect(trial?.features).toContain(`Up to ${PLAN_WALLET_LIMITS.pro} tracked wallets`);
    expect(trial?.ctaLink).toBe("/dashboard");
  });

  it("Starter is $19 with 25 wallets, Wallet Intel but no confluence", () => {
    const starter = plan("starter");
    expect(starter?.price).toBe("$19");
    expect(starter?.features).toContain(`Up to ${PLAN_WALLET_LIMITS.starter} tracked wallets`);
    expect(starter?.features.join(" ")).toMatch(/Wallet Intel/);
    expect(starter?.features.join(" ")).toMatch(/confluence: Pro only/i);
    expect(starter?.features.join(" ")).not.toMatch(/confluence alerts/i);
  });

  it("Pro is the $49 anchor tier with 100 wallets and every paid line", () => {
    const pro = plan("pro");
    expect(pro?.price).toBe("$49");
    expect(pro?.badge).toBe("Best value");
    expect(pro?.features).toContain(`Up to ${PLAN_WALLET_LIMITS.pro} tracked wallets`);
    expect(pro?.features).toContain("Multi-Wallet Confluence alerts");
    expect(pro?.features.join(" ")).toMatch(/First buy in 30D/);
    expect(pro?.ctaLink).toBe("/dashboard");
  });

  it("keeps the pricing copy free of emoji", () => {
    const emojiPattern = /\p{Extended_Pictographic}/u;
    for (const entry of PRICING_PLANS) {
      expect(entry.features.join(" ")).not.toMatch(emojiPattern);
      expect(entry.name).not.toMatch(emojiPattern);
      expect(entry.cta).not.toMatch(emojiPattern);
    }
  });

  it("keeps displayed prices in lockstep with the billing catalogue", () => {
    const priceCents: Record<string, string> = {
      free: "$0",
      trial: "$5",
      starter: "$19",
      pro: "$49",
    };
    for (const entry of PRICING_PLANS) {
      const cents = PLAN_PRICE_CENTS[entry.id as keyof typeof PLAN_PRICE_CENTS];
      expect(priceCents[entry.id]).toBe(`$${cents / 100}`);
    }
  });

  it("routes every live CTA to a real destination", () => {
    for (const entry of PRICING_PLANS) {
      expect(["/auth?mode=signup", "/dashboard"]).toContain(entry.ctaLink);
      expect(entry.disabled).toBeUndefined();
    }
    expect(ENTERPRISE_CONTACT.ctaLink.startsWith("mailto:")).toBe(true);
  });

  it("does not advertise unbacked fiat tiers", () => {
    for (const entry of PRICING_PLANS) {
      expect(entry.price).not.toBe("$29");
      expect(entry.price).not.toBe("$99");
      expect(entry.price).not.toBe("Roadmap");
    }
  });
});
