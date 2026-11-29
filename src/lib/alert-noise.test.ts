import { describe, expect, it } from "vitest";
import {
  alertCoalesceKey,
  appendCoalescedAlertLine,
  CONFLUENCE_ONLY_WINDOW_SECONDS,
  decideAlertDelivery,
  DEFAULT_DCA_COOLDOWN_SECONDS,
  DEFAULT_MIN_TRADE_SOL,
  DEFAULT_MIN_TRADE_USD,
  FREE_MIN_TRADE_USD,
  parseAlertActionType,
  parseAlertMarketCapFilter,
  resolveEffectiveAlertFilters,
  type AlertDeliveryFacts,
  type EffectiveAlertFilters,
} from "./alert-noise";
import { DEFAULT_TRACKING_ALERT_PREFERENCES } from "./scam-detector";
import { PLAN_FEATURES } from "./plans";

const TOKEN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const PREFS = {
  ...DEFAULT_TRACKING_ALERT_PREFERENCES,
  minTradeUsd: 100,
  minTradeSol: 0.25,
  alertActionTypes: "both" as const,
  marketCapFilter: "any" as const,
  confluenceOnly: false,
  alertOnTransfers: false,
  dcaCooldownSeconds: 180,
};

function filters(overrides: Partial<EffectiveAlertFilters> = {}): EffectiveAlertFilters {
  return {
    minTradeUsd: 100,
    minTradeSol: 0.25,
    actionTypes: "both",
    marketCapFilter: "any",
    confluenceOnly: false,
    alertOnTransfers: false,
    dcaCooldownSeconds: 180,
    ...overrides,
  };
}

function swapFacts(overrides: Partial<AlertDeliveryFacts> = {}): AlertDeliveryFacts {
  return {
    classification: "swap",
    swapDirection: "buy",
    tokenMint: TOKEN,
    valueUsd: 500,
    solValue: 2.5,
    tokenMarketCapUsd: 2_000_000,
    ...overrides,
  };
}

describe("resolveEffectiveAlertFilters", () => {
  it("pins Free to $100, buy-only and no Pro-only modes", () => {
    const effective = resolveEffectiveAlertFilters(
      {
        ...PREFS,
        minTradeUsd: 50,
        alertActionTypes: "both",
        marketCapFilter: "under_5m",
        confluenceOnly: true,
      },
      PLAN_FEATURES.free,
    );

    expect(effective.minTradeUsd).toBe(FREE_MIN_TRADE_USD);
    expect(effective.minTradeSol).toBe(DEFAULT_MIN_TRADE_SOL);
    expect(effective.actionTypes).toBe("buy");
    expect(effective.marketCapFilter).toBe("any");
    expect(effective.confluenceOnly).toBe(false);
  });

  it("allows Starter $50-$5000 and buy/sell choice, without Pro-only filters", () => {
    const effective = resolveEffectiveAlertFilters(
      {
        ...PREFS,
        minTradeUsd: 37,
        alertActionTypes: "sell",
        marketCapFilter: "over_10m",
        confluenceOnly: true,
      },
      PLAN_FEATURES.starter,
    );

    expect(effective.minTradeUsd).toBe(50);
    expect(effective.actionTypes).toBe("sell");
    expect(effective.marketCapFilter).toBe("any");
    expect(effective.confluenceOnly).toBe(false);
  });

  it("honours Pro market-cap and confluence-only modes", () => {
    const effective = resolveEffectiveAlertFilters(
      { ...PREFS, marketCapFilter: "under_5m", confluenceOnly: true },
      PLAN_FEATURES.pro,
    );

    expect(effective.marketCapFilter).toBe("under_5m");
    expect(effective.confluenceOnly).toBe(true);
    expect(effective.dcaCooldownSeconds).toBe(DEFAULT_DCA_COOLDOWN_SECONDS);
  });

  it("normalises malformed stored values instead of throwing", () => {
    expect(parseAlertActionType("sideways")).toBe("both");
    expect(parseAlertMarketCapFilter("mega")).toBe("any");
    expect(resolveEffectiveAlertFilters(PREFS, PLAN_FEATURES.pro).minTradeUsd).toBe(
      DEFAULT_MIN_TRADE_USD,
    );
    expect(CONFLUENCE_ONLY_WINDOW_SECONDS).toBe(3_600);
  });
});

describe("decideAlertDelivery", () => {
  it("suppresses plain transfers unless fresh-wallet funding is enabled", () => {
    const transfer: AlertDeliveryFacts = {
      classification: "transfer",
      tokenMint: TOKEN,
      valueUsd: 5_000,
    };

    expect(decideAlertDelivery(transfer, filters())).toEqual({
      deliver: false,
      reason: "not_a_swap",
    });
    expect(decideAlertDelivery(transfer, filters({ alertOnTransfers: true }))).toEqual({
      deliver: true,
    });
    // The toggle is for transfers/funding, not arbitrary program activity.
    expect(
      decideAlertDelivery(
        { classification: "other", tokenMint: TOKEN },
        filters({ alertOnTransfers: true }),
      ),
    ).toEqual({ deliver: false, reason: "not_a_swap" });
    // A burner/fresh-wallet hint is enough even if classification is missing.
    expect(
      decideAlertDelivery(
        { isFreshWalletFunding: true, tokenMint: TOKEN },
        filters({ alertOnTransfers: true }),
      ),
    ).toEqual({ deliver: true });
  });

  it("never silences an AML/sanctions event", () => {
    expect(
      decideAlertDelivery(
        {
          classification: "transfer",
          tokenMint: TOKEN,
          tokenMuted: true,
          hasSecurityRisk: true,
          valueUsd: 1,
        },
        filters(),
      ),
    ).toEqual({ deliver: true });
  });

  it("suppresses quote-asset round trips", () => {
    expect(decideAlertDelivery(swapFacts({ tokenMint: WSOL }), filters())).toEqual({
      deliver: false,
      reason: "quote_round_trip",
    });
    expect(decideAlertDelivery(swapFacts({ tokenMint: USDC }), filters())).toEqual({
      deliver: false,
      reason: "quote_round_trip",
    });
  });

  it("suppresses a muted token", () => {
    expect(decideAlertDelivery(swapFacts({ tokenMuted: true }), filters())).toEqual({
      deliver: false,
      reason: "muted_token",
    });
  });

  it("applies the buy/sell action filter", () => {
    expect(
      decideAlertDelivery(swapFacts({ swapDirection: "sell" }), filters({ actionTypes: "buy" })),
    ).toEqual({ deliver: false, reason: "action_filtered" });
    expect(
      decideAlertDelivery(swapFacts({ swapDirection: "buy" }), filters({ actionTypes: "sell" })),
    ).toEqual({ deliver: false, reason: "action_filtered" });
    expect(
      decideAlertDelivery(swapFacts({ swapDirection: "sell" }), filters({ actionTypes: "both" })),
    ).toEqual({ deliver: true });
  });

  it("filters by known USD value and fails open when the value is unknown", () => {
    expect(decideAlertDelivery(swapFacts({ valueUsd: 99.99 }), filters())).toEqual({
      deliver: false,
      reason: "below_min_trade",
    });
    expect(decideAlertDelivery(swapFacts({ valueUsd: 100 }), filters())).toEqual({
      deliver: true,
    });
    // No USD value: the SOL floor still catches dust...
    expect(decideAlertDelivery(swapFacts({ valueUsd: null, solValue: 0.1 }), filters())).toEqual({
      deliver: false,
      reason: "below_min_trade",
    });
    // ...but a wholly unknown value is never treated as "too small".
    expect(decideAlertDelivery(swapFacts({ valueUsd: null, solValue: null }), filters())).toEqual({
      deliver: true,
    });
  });

  it("lets the per-wallet button raise but never lower the plan minimum", () => {
    expect(decideAlertDelivery(swapFacts({ valueUsd: 400 }), filters(), 500)).toEqual({
      deliver: false,
      reason: "below_min_trade",
    });
    expect(decideAlertDelivery(swapFacts({ valueUsd: 400 }), filters(), 50)).toEqual({
      deliver: true,
    });
  });

  it("applies the market-cap band only when the market cap is known", () => {
    const small = filters({ marketCapFilter: "under_5m" });
    expect(decideAlertDelivery(swapFacts({ tokenMarketCapUsd: 4_999_999 }), small)).toEqual({
      deliver: true,
    });
    expect(decideAlertDelivery(swapFacts({ tokenMarketCapUsd: 5_000_000 }), small)).toEqual({
      deliver: false,
      reason: "market_cap_filtered",
    });

    const large = filters({ marketCapFilter: "over_10m" });
    expect(decideAlertDelivery(swapFacts({ tokenMarketCapUsd: 10_000_001 }), large)).toEqual({
      deliver: true,
    });
    expect(decideAlertDelivery(swapFacts({ tokenMarketCapUsd: 10_000_000 }), large)).toEqual({
      deliver: false,
      reason: "market_cap_filtered",
    });

    expect(decideAlertDelivery(swapFacts({ tokenMarketCapUsd: null }), small)).toEqual({
      deliver: true,
    });
  });

  it("confluence-only needs 2+ buyers on BUYs and suppresses lone SELLs", () => {
    const confluence = filters({ confluenceOnly: true });
    expect(decideAlertDelivery(swapFacts({ confluenceWalletCount: 1 }), confluence)).toEqual({
      deliver: false,
      reason: "confluence_only",
    });
    expect(decideAlertDelivery(swapFacts({ confluenceWalletCount: 2 }), confluence)).toEqual({
      deliver: true,
    });
    expect(
      decideAlertDelivery(
        swapFacts({ swapDirection: "sell", confluenceWalletCount: 9 }),
        confluence,
      ),
    ).toEqual({ deliver: false, reason: "confluence_only" });
    // Unavailable count fails open.
    expect(decideAlertDelivery(swapFacts({ confluenceWalletCount: null }), confluence)).toEqual({
      deliver: true,
    });
  });
});

describe("DCA coalescing helpers", () => {
  it("builds a stable key and folds sides to buy/sell/swap", () => {
    expect(
      alertCoalesceKey({
        userId: "user-1",
        walletAddress: "wallet-1",
        tokenMint: TOKEN,
        side: "BUY",
      }),
    ).toEqual({ userId: "user-1", walletAddress: "wallet-1", tokenMint: TOKEN, side: "buy" });
    expect(
      alertCoalesceKey({
        userId: "user-1",
        walletAddress: "wallet-1",
        tokenMint: TOKEN,
        side: "transfer",
      })?.side,
    ).toBe("swap");
    expect(
      alertCoalesceKey({ userId: " ", walletAddress: "w", tokenMint: TOKEN, side: "buy" }),
    ).toBeNull();
  });

  it("appends an addendum and refuses to exceed the edit limit", () => {
    expect(appendCoalescedAlertLine("first alert", "➕ more")).toBe("first alert\n➕ more");
    expect(appendCoalescedAlertLine("first alert", "")).toBe("first alert");
    expect(appendCoalescedAlertLine("x".repeat(3_899), "more")).toBeNull();
  });
});
