import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ENTERPRISE_CONTACT, PRICING_PLANS } from "../components/site/PricingTable";
import {
  MAX_LIFETIME_SEATS,
  PLAN_ALERT_HISTORY_DAYS,
  PLAN_PERIOD_DAYS,
  PLAN_PRICE_CENTS,
  PLAN_WALLET_LIMITS,
  alertHistoryLabel,
  featuresForPlan,
  pricingTiers,
  usdLabel,
  walletLimitForPlan,
} from "../lib/plans";

type SeededPlan = { priceCents: number; walletLimit: number; historyDays: number };

/**
 * Reads the `plans` rows out of the migrations — the rows the billing server
 * actually reads — so the pricing page is compared with the database instead of
 * with a second hand-written copy.
 */
function seededPlans(file: string): Record<string, SeededPlan> {
  const sql = readFileSync(resolve(process.cwd(), "drizzle", "migrations", file), "utf8");
  const rows: Record<string, SeededPlan> = {};
  const rowPattern = /\(\s*'([a-z]+)',\s*'[^']*',\s*(\d+),\s*(\d+),\s*(\d+),/g;
  for (const match of sql.matchAll(rowPattern)) {
    const id = match[1];
    if (!id) continue;
    rows[id] = {
      priceCents: Number(match[2]),
      walletLimit: Number(match[3]),
      historyDays: Number(match[4]),
    };
  }
  return rows;
}

const SEEDED: Record<string, SeededPlan> = {
  ...seededPlans("0025_plan_tiers.sql"),
  ...seededPlans("0030_lifetime_seats_and_usdc.sql"),
};

const plan = (id: string) => PRICING_PLANS.find((p) => p.id === id);
const bullets = (id: string) => plan(id)?.features.join(" | ") ?? "";
const tier = (id: string) => pricingTiers().find((t) => t.id === id);

describe("pricing table is generated from the plan catalogue", () => {
  it("publishes exactly the four tiers the catalogue defines", () => {
    expect(PRICING_PLANS.map((p) => p.id)).toEqual(["free", "trial", "starter", "pro"]);
    expect(PRICING_PLANS.map((p) => p.features)).toEqual([
      tier("free")?.featureLines,
      tier("trial")?.featureLines,
      tier("starter")?.featureLines,
      tier("pro")?.featureLines,
    ]);
  });

  it("matches the plans rows seeded by migrations 0025 and 0030", () => {
    for (const entry of PRICING_PLANS) {
      const seeded = SEEDED[entry.id];
      expect(seeded, `migration seed for ${entry.id}`).toBeDefined();
      expect(entry.priceCents).toBe(seeded?.priceCents);
      expect(entry.walletLimit).toBe(seeded?.walletLimit);
      expect(entry.alertHistoryDays).toBe(seeded?.historyDays);
    }

    // The lifetime pass is a banner rather than a card, but its numbers come
    // from the same catalogue and the same migration.
    expect(SEEDED["lifetime"]).toMatchObject({
      priceCents: PLAN_PRICE_CENTS.lifetime,
      walletLimit: PLAN_WALLET_LIMITS.pro,
      historyDays: PLAN_ALERT_HISTORY_DAYS.lifetime,
    });
    expect(MAX_LIFETIME_SEATS).toBe(20);
  });

  it("quotes every price straight from PLAN_PRICE_CENTS", () => {
    for (const entry of PRICING_PLANS) {
      expect(entry.price).toBe(usdLabel(PLAN_PRICE_CENTS[entry.id]));
    }
    expect(plan("free")?.price).toBe("$0");
    expect(plan("trial")?.price).toBe("$5");
    expect(plan("starter")?.price).toBe("$19");
    expect(plan("pro")?.price).toBe("$49");
  });

  it("advertises the wallet limit the database trigger enforces", () => {
    for (const entry of PRICING_PLANS) {
      expect(entry.walletLimit).toBe(walletLimitForPlan(entry.id));
      const walletLine = entry.features.find((line) => line.startsWith("Up to "));
      expect(walletLine).toBe(`Up to ${entry.walletLimit} tracked wallets`);
    }
  });

  it("Free sells no Wallet Intel, confluence or conviction", () => {
    const free = plan("free");
    expect(featuresForPlan("free")).toEqual({
      walletIntel: false,
      confluence: false,
      conviction: false,
      customAlertFilters: false,
      marketCapFilter: false,
      confluenceOnly: false,
    });
    expect(bullets("free")).toMatch(/basic telegram alerts/i);
    expect(bullets("free")).not.toMatch(/pnl|win rate|confluence|conviction/i);
    expect(bullets("free")).toContain(alertHistoryLabel(PLAN_ALERT_HISTORY_DAYS.free));
    expect(free?.ctaLink).toBe("/auth?mode=signup");
  });

  it("Starter buys Wallet Intel but not confluence or conviction", () => {
    expect(featuresForPlan("starter")).toEqual({
      walletIntel: true,
      confluence: false,
      conviction: false,
      customAlertFilters: true,
      marketCapFilter: false,
      confluenceOnly: false,
    });
    expect(bullets("starter")).toMatch(/wallet intel: 7d pnl & win rate/i);
    expect(bullets("starter")).not.toMatch(/confluence|conviction|everything in/i);
    expect(bullets("starter")).toContain(alertHistoryLabel(PLAN_ALERT_HISTORY_DAYS.starter));
  });

  it("Pro buys every flag, and only claims what those flags justify", () => {
    expect(featuresForPlan("pro")).toEqual({
      walletIntel: true,
      confluence: true,
      conviction: true,
      customAlertFilters: true,
      marketCapFilter: true,
      confluenceOnly: true,
    });
    expect(bullets("pro")).toMatch(/multi-wallet confluence/i);
    expect(bullets("pro")).toMatch(/first buy in 30d & avg-size conviction/i);
    // "Everything in Starter" is emitted only because the flags are a superset.
    expect(bullets("pro")).toMatch(/everything in starter/i);
    expect(bullets("pro")).toContain(alertHistoryLabel(PLAN_ALERT_HISTORY_DAYS.pro));
  });

  it("the trial is the Pro feature set for the catalogue's trial period", () => {
    expect(featuresForPlan("trial")).toEqual(featuresForPlan("pro"));
    expect(plan("trial")?.walletLimit).toBe(PLAN_WALLET_LIMITS.pro);
    expect(plan("trial")?.features[0]).toBe(`${PLAN_PERIOD_DAYS.trial} days of full Pro access`);
    expect(plan("trial")?.period).toBe("one-time / 7 days");
  });

  it("keeps the pricing component free of hand-typed prices and limits", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src", "components", "site", "PricingTable.tsx"),
      "utf8",
    );
    expect(source).toContain("pricingTiers()");
    // No dollar amounts, no "Up to N" promises and no history windows may be
    // authored in the UI: they must come from the catalogue.
    expect(source).not.toMatch(/\$\d/);
    expect(source).not.toMatch(/Up to \d/);
    expect(source).not.toMatch(/alert history/i);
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
});
