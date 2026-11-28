import { describe, expect, it } from "vitest";
import { ENTERPRISE_CONTACT, PRICING_PLANS } from "../components/site/PricingTable";
import { PLAN_PRICE_CENTS, PLAN_WALLET_LIMITS } from "../lib/plans";

const plan = (id: string) => PRICING_PLANS.find((p) => p.id === id);
const text = (id: string) => plan(id)?.features.join(" ") ?? "";

describe("Pricing table consistency & business rules", () => {
  it("publishes exactly the four tiers the server enforces", () => {
    expect(PRICING_PLANS.map((p) => p.id)).toEqual(["free", "trial", "starter", "pro"]);
  });

  it("Free is $0 with 5 wallets and no paid analytics promise", () => {
    const free = plan("free");
    expect(free?.price).toBe("$0");
    expect(free?.features).toContain(`Up to ${PLAN_WALLET_LIMITS.free} tracked wallets`);
    expect(text("free")).toMatch(/basic signals/i);
    expect(text("free")).toMatch(/dust filtering/i);
    expect(text("free")).toMatch(/7-day alert history/i);
    // A free tier must never advertise the paid Wallet Intel / confluence lines.
    expect(text("free")).not.toMatch(/pnl|win rate|confluence/i);
    expect(free?.ctaLink).toBe("/auth?mode=signup");
  });

  it("sells a $5 one-time 7-day trial with the full Pro feature set", () => {
    const trial = plan("trial");
    expect(trial?.price).toBe("$5");
    expect(trial?.period).toBe("one-time / 7 days");
    expect(text("trial")).toMatch(/full pro access for 7 days/i);
    expect(text("trial")).toContain(`Up to ${PLAN_WALLET_LIMITS.pro} tracked wallets`);
    expect(text("trial")).toMatch(/7D PnL & win rate/);
    expect(text("trial")).toMatch(/confluence alerts/i);
    expect(text("trial")).toMatch(/auto-expires/i);
    expect(trial?.ctaLink).toBe("/dashboard");
  });

  it("Starter is $19 with 25 wallets and wallet analytics but no confluence", () => {
    const starter = plan("starter");
    expect(starter?.price).toBe("$19");
    expect(starter?.features).toContain(`Up to ${PLAN_WALLET_LIMITS.starter} tracked wallets`);
    expect(text("starter")).toMatch(/wallet analytics: pnl \+ win rate/i);
    expect(text("starter")).toMatch(/fresh-wallet funding alerts/i);
    expect(text("starter")).toMatch(/30-day alert history/i);
    expect(text("starter")).not.toMatch(/confluence/i);
  });

  it("Pro is the $49 anchor tier with 100 wallets, confluence and the 30D buy card", () => {
    const pro = plan("pro");
    expect(pro?.price).toBe("$49");
    expect(pro?.badge).toBe("Best value");
    expect(pro?.features).toContain(`Up to ${PLAN_WALLET_LIMITS.pro} tracked wallets`);
    expect(text("pro")).toMatch(/multi-wallet confluence: 2\+ whales/i);
    expect(text("pro")).toMatch(/first-buy-in-30d/i);
    expect(text("pro")).toMatch(/personal notes/i);
    expect(text("pro")).toMatch(/90-day alert history/i);
    expect(pro?.ctaLink).toBe("/dashboard");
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

  it("keeps the pricing copy free of emoji", () => {
    const emojiPattern = /\p{Extended_Pictographic}/u;
    for (const entry of PRICING_PLANS) {
      expect(entry.features.join(" ")).not.toMatch(emojiPattern);
      expect(entry.name).not.toMatch(emojiPattern);
      expect(entry.cta).not.toMatch(emojiPattern);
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
