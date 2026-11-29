import { describe, expect, it } from "vitest";
import { formatTelegramAlert, type FormattableActivity } from "./telegram-alert";
import { formatPureSwapTelegramAlert, type GroupedSwapAlert } from "./quicknode-stream.server";

const VALID_SIG =
  "5VERv8NMvzbJMEdV8xnrLkEaWR42zErnGpnLzQqBQEdF7n1gW4wY4gCkaXq6BfWjW1x6qJtC8w1y4XvVz1W2a3b";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // BONK

function activity(overrides: Partial<FormattableActivity> = {}): FormattableActivity {
  return {
    signature: VALID_SIG,
    status: "success",
    classification: "swap",
    token_mint: MINT,
    token_symbol: "BONK",
    swap_direction: "buy",
    ...overrides,
  };
}

function groupedSwap(overrides: Partial<GroupedSwapAlert> = {}): GroupedSwapAlert {
  return {
    walletId: "wallet-1",
    userId: "user-1",
    walletAddress: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    walletLabel: "Alpha",
    side: "BUY",
    quoteAsset: "SOL",
    totalQuoteDelta: -0.5,
    tokenMint: MINT,
    totalTokenDelta: 1000,
    tokenDecimals: 6,
    dexName: "Jupiter v6",
    txCount: 1,
    signatures: [VALID_SIG],
    latestSignature: VALID_SIG,
    ...overrides,
  };
}

describe("formatTelegramAlert - KOL buyer consensus", () => {
  it("prints KOL and tracked-wallet buyers for a BUY", () => {
    const out = formatTelegramAlert(
      activity({ kol_buyer_count: 4, wallet_buyer_count: 9, buyer_window_hours: 24 }),
    );
    expect(out).toContain("👥 KOL buyers: 4 · 9 tracked wallets (24h)");
  });

  it("prints wallet-only consensus when no KOL is identified", () => {
    const out = formatTelegramAlert(
      activity({ kol_buyer_count: 0, wallet_buyer_count: 3, buyer_window_hours: 6 }),
    );
    expect(out).toContain("👥 3 tracked wallets bought (6h)");
    expect(out).not.toContain("KOL buyers");
  });

  it("never prints the consensus line for SELL or non-swap activity", () => {
    const sell = formatTelegramAlert(
      activity({ swap_direction: "sell", kol_buyer_count: 4, wallet_buyer_count: 9 }),
    );
    expect(sell).not.toContain("KOL buyers");

    const transfer = formatTelegramAlert(
      activity({
        classification: "transfer",
        swap_direction: null,
        kol_buyer_count: 4,
        wallet_buyer_count: 9,
      }),
    );
    expect(transfer).not.toContain("KOL buyers");
  });

  it("omits the line when both counts are zero or absent", () => {
    expect(
      formatTelegramAlert(activity({ kol_buyer_count: 0, wallet_buyer_count: 0 })),
    ).not.toContain("tracked wallets");
    expect(formatTelegramAlert(activity())).not.toContain("KOL buyers");
  });

  it("bounds counts and window to sane values", () => {
    const out = formatTelegramAlert(
      activity({ kol_buyer_count: 99_999_999, wallet_buyer_count: -2, buyer_window_hours: 999 }),
    );
    expect(out).toContain("👥 KOL buyers: 1000000");
    expect(out).toContain("(168h)");
  });
});

describe("formatPureSwapTelegramAlert - market cap and links", () => {
  it("prints the market cap on the card", () => {
    const out = formatPureSwapTelegramAlert(groupedSwap(), null, { tokenMarketCapUsd: 1_240_000 });

    expect(out).toContain("<b>MC:</b>");
    expect(out).toContain("$1.24M");
  });

  it("prints n/a instead of silently dropping the line for a fresh token", () => {
    const out = formatPureSwapTelegramAlert(groupedSwap(), null, { tokenMarketCapUsd: null });

    expect(out).toContain("<b>MC:</b> <code>n/a</code>");
  });

  it("keeps explorer URLs out of the body because the keyboard carries them", () => {
    const out = formatPureSwapTelegramAlert(groupedSwap(), null, { tokenMarketCapUsd: 5_000_000 });

    expect(out).not.toContain("solscan.io");
    expect(out).not.toContain("dexscreener.com");
    // The viral watermark still closes the message.
    expect(out).toContain("Powered by @");
  });
});

describe("formatTelegramAlert - contract line with market cap", () => {
  it("prints MC n/a when the mint is known but no market pair exists", () => {
    const out = formatTelegramAlert(activity({ token_market_cap_usd: null }));

    expect(out).toContain(`CA: ${MINT} · MC n/a`);
  });

  it("never embeds a raw explorer URL in the body", () => {
    const out = formatTelegramAlert(activity({ token_market_cap_usd: 2_500_000 }));

    expect(out).not.toContain("https://solscan.io");
    expect(out).not.toContain("https://dexscreener.com");
  });
});

describe("formatPureSwapTelegramAlert - KOL buyer consensus", () => {
  const consensus = { kolBuyers: 5, walletBuyers: 11, windowHours: 24 };

  it("adds the line to a BUY alert", () => {
    const out = formatPureSwapTelegramAlert(groupedSwap(), consensus);
    expect(out).toContain("👥 KOL buyers:");
    expect(out).toContain("5");
    expect(out).toContain("11 tracked wallets (24h)");
  });

  it("never adds the line to a SELL alert", () => {
    const out = formatPureSwapTelegramAlert(groupedSwap({ side: "SELL" }), consensus);
    expect(out).not.toContain("KOL buyers");
  });

  it("omits the line when consensus is absent or zero", () => {
    expect(formatPureSwapTelegramAlert(groupedSwap())).not.toContain("KOL buyers");
    expect(
      formatPureSwapTelegramAlert(groupedSwap(), {
        kolBuyers: 0,
        walletBuyers: 0,
        windowHours: 24,
      }),
    ).not.toContain("KOL buyers");
  });

  it("shows wallet-only consensus when KOL count is zero", () => {
    const out = formatPureSwapTelegramAlert(groupedSwap(), {
      kolBuyers: 0,
      walletBuyers: 6,
      windowHours: 24,
    });
    expect(out).toContain("6 tracked wallets bought");
  });
});
