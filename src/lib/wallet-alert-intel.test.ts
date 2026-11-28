import { describe, expect, it } from "vitest";
import {
  computeBuyConviction,
  computeWalletTradingStats,
  countWalletBuysByMint,
  countWalletBuysForMint,
  formatConfluenceLine,
  formatConvictionLine,
  formatFreshWalletLine,
  formatWalletIntelLine,
  shouldSuppressLowConvictionBuy,
  type AlertWalletIntel,
  type AlertBuyBaseline,
  type WalletIntelRow,
} from "./wallet-alert-intel";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // BONK
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // quote asset
const WSOL = "So11111111111111111111111111111111111111112";
const NOW = Date.parse("2026-11-28T12:00:00.000Z");

function swap(options: {
  minutesAgo: number;
  tokenDelta: number;
  sol: number;
  mint?: string;
  status?: string;
  classification?: string;
}): WalletIntelRow {
  const mint = options.mint ?? MINT;
  return {
    signature: `sig-${options.minutesAgo}-${options.tokenDelta}`,
    status: options.status ?? "success",
    classification: options.classification ?? "swap",
    block_time: new Date(NOW - options.minutesAgo * 60_000).toISOString(),
    token_deltas: [
      { mint, amountDelta: String(options.tokenDelta), uiAmountDelta: options.tokenDelta },
      {
        mint: WSOL,
        amountDelta: String(Math.round(options.sol * 1e9)),
        uiAmountDelta: options.sol,
      },
    ],
  };
}

function intel(overrides: Partial<AlertWalletIntel["stats"]> = {}): AlertWalletIntel {
  return {
    address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    windowDays: 7,
    fresh: null,
    stats: {
      windowDays: 7,
      swaps: 0,
      closedTrades: 0,
      wins: 0,
      losses: 0,
      unbasisSells: 0,
      realizedSol: 0,
      volumeSol: 0,
      buys: 0,
      buyVolumeSol: 0,
      avgBuySol: 0,
      ...overrides,
    },
  };
}

describe("computeWalletTradingStats", () => {
  it("realizes profit on a closed round trip", () => {
    const stats = computeWalletTradingStats(
      [
        swap({ minutesAgo: 100, tokenDelta: 1_000, sol: -10 }),
        swap({ minutesAgo: 50, tokenDelta: -1_000, sol: 12 }),
      ],
      { nowMs: NOW },
    );

    expect(stats.swaps).toBe(2);
    expect(stats.closedTrades).toBe(1);
    expect(stats.wins).toBe(1);
    expect(stats.losses).toBe(0);
    expect(stats.realizedSol).toBe(2);
    expect(stats.volumeSol).toBe(22);
    expect(stats.buys).toBe(1);
    expect(stats.buyVolumeSol).toBe(10);
    expect(stats.avgBuySol).toBe(10);
  });

  it("books a loss when the exit is worth less than the entry", () => {
    const stats = computeWalletTradingStats(
      [
        swap({ minutesAgo: 100, tokenDelta: 1_000, sol: -10 }),
        swap({ minutesAgo: 40, tokenDelta: -1_000, sol: 8 }),
      ],
      { nowMs: NOW },
    );

    expect(stats.closedTrades).toBe(1);
    expect(stats.wins).toBe(0);
    expect(stats.losses).toBe(1);
    expect(stats.realizedSol).toBe(-2);
  });

  it("excludes sells whose cost basis was never observed", () => {
    const stats = computeWalletTradingStats([swap({ minutesAgo: 30, tokenDelta: -500, sol: 5 })], {
      nowMs: NOW,
    });

    expect(stats.swaps).toBe(1);
    expect(stats.unbasisSells).toBe(1);
    expect(stats.closedTrades).toBe(0);
    expect(stats.realizedSol).toBe(0);
  });

  it("counts a position as closed only after the full quantity is sold", () => {
    const stats = computeWalletTradingStats(
      [
        swap({ minutesAgo: 300, tokenDelta: 1_000, sol: -10 }),
        swap({ minutesAgo: 200, tokenDelta: -400, sol: 5 }),
      ],
      { nowMs: NOW },
    );

    expect(stats.closedTrades).toBe(0);
    expect(stats.realizedSol).toBe(1); // 5 SOL proceeds - 4 SOL cost basis
  });

  it("ignores failed, non-swap, windowed-out, ambiguous and SOL-less rows", () => {
    const noSolLeg: WalletIntelRow = {
      status: "success",
      classification: "swap",
      block_time: new Date(NOW - 10 * 60_000).toISOString(),
      token_deltas: [{ mint: MINT, amountDelta: "1000", uiAmountDelta: 1_000 }],
    };
    const ambiguous: WalletIntelRow = {
      status: "success",
      classification: "swap",
      block_time: new Date(NOW - 10 * 60_000).toISOString(),
      token_deltas: [
        { mint: MINT, amountDelta: "1000", uiAmountDelta: 1_000 },
        { mint: WSOL, amountDelta: "-1000", uiAmountDelta: -0.000001 },
        {
          mint: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
          amountDelta: "5",
          uiAmountDelta: 5,
        },
      ],
    };

    const stats = computeWalletTradingStats(
      [
        swap({ minutesAgo: 30, tokenDelta: 1_000, sol: -10, status: "failed" }),
        swap({ minutesAgo: 30, tokenDelta: 1_000, sol: -10, classification: "transfer" }),
        swap({ minutesAgo: 60 * 24 * 9, tokenDelta: 1_000, sol: -10 }),
        noSolLeg,
        ambiguous,
      ],
      { nowMs: NOW },
    );

    expect(stats.swaps).toBe(0);
    expect(stats.volumeSol).toBe(0);
  });

  it("uses the net SOL delta when no WSOL balance movement is stored", () => {
    const stats = computeWalletTradingStats(
      [
        {
          status: "success",
          classification: "swap",
          block_time: new Date(NOW - 60 * 60_000).toISOString(),
          token_deltas: [{ mint: MINT, amountDelta: "-1000", uiAmountDelta: -1_000 }],
          sol_delta_lamports: String(3 * 1_000_000_000),
        },
      ],
      { nowMs: NOW },
    );

    expect(stats.swaps).toBe(1);
    expect(stats.unbasisSells).toBe(1);
    expect(stats.volumeSol).toBe(3);
  });

  it("never treats a quote asset as a traded mint", () => {
    const stats = computeWalletTradingStats(
      [swap({ minutesAgo: 10, tokenDelta: 50, sol: -1, mint: USDC_MINT })],
      { nowMs: NOW },
    );
    expect(stats.swaps).toBe(0);
  });
});

describe("buy-size conviction", () => {
  const baseline = (overrides: Partial<AlertBuyBaseline> = {}): AlertBuyBaseline => ({
    windowDays: 30,
    buys: 10,
    avgBuySol: 0.5,
    mintBuys: 2,
    mintBuysByMint: { [MINT]: 2 },
    ...overrides,
  });

  it("flags a buy at least 1.5x the wallet's own average", () => {
    const conviction = computeBuyConviction({
      buySol: 5,
      mint: MINT,
      baseline: baseline(),
    });
    expect(conviction?.sizeOutlier).toBe(true);
    expect(conviction?.multiple).toBe(10);
    expect(formatConvictionLine(conviction)).toBe("🔥 10x avg buy size · 5 SOL vs 0.5 SOL");
  });

  it("does not flag an ordinary buy", () => {
    expect(computeBuyConviction({ buySol: 0.6, mint: MINT, baseline: baseline() })).toBeNull();
  });

  it("refuses to call a multiple an outlier without a sufficient baseline", () => {
    expect(
      computeBuyConviction({ buySol: 50, mint: MINT, baseline: baseline({ buys: 2 }) }),
    ).toBeNull();
    expect(
      computeBuyConviction({ buySol: 50, mint: MINT, baseline: baseline({ buys: 0 }) }),
    ).toBeNull();
  });

  it("flags the first buy of a mint in 30D even when the size is ordinary", () => {
    const conviction = computeBuyConviction({
      buySol: 0.5,
      mint: MINT,
      baseline: baseline({ mintBuys: 1, mintBuysByMint: { [MINT]: 1 } }),
    });
    expect(conviction?.firstMintBuy).toBe(true);
    expect(conviction?.sizeOutlier).toBe(false);
    expect(formatConvictionLine(conviction)).toBe("🆕 first buy in 30D");
  });

  it("uses the per-mint map when the explicit count is absent", () => {
    const conviction = computeBuyConviction({
      buySol: 0.5,
      mint: MINT,
      baseline: baseline({ mintBuys: null, mintBuysByMint: { [MINT]: 1 } }),
    });
    expect(conviction?.firstMintBuy).toBe(true);
  });

  it("needs a baseline; a first buy is flagged even without a provable size", () => {
    expect(computeBuyConviction({ buySol: null, mint: MINT, baseline: baseline() })).toBeNull();
    expect(computeBuyConviction({ buySol: 5, mint: MINT, baseline: null })).toBeNull();
    expect(
      computeBuyConviction({
        buySol: null,
        mint: MINT,
        baseline: baseline({ mintBuys: 1, mintBuysByMint: { [MINT]: 1 } }),
      }),
    ).toMatchObject({ firstMintBuy: true, buySol: null, sizeOutlier: false });
  });

  it("suppresses only confident below-gate buys and protects first buys", () => {
    const base = baseline();
    const gate = { minConvictionMultiple: 1.5, alertOnFirstTokenBuy: true };

    expect(
      shouldSuppressLowConvictionBuy({ buySol: 0.5, mint: MINT, baseline: base, ...gate }),
    ).toBe(true);
    expect(shouldSuppressLowConvictionBuy({ buySol: 2, mint: MINT, baseline: base, ...gate })).toBe(
      false,
    );
    expect(
      shouldSuppressLowConvictionBuy({
        buySol: 0.5,
        mint: MINT,
        baseline: base,
        minConvictionMultiple: 0,
      }),
    ).toBe(false);
    expect(
      shouldSuppressLowConvictionBuy({
        buySol: 0.5,
        mint: MINT,
        baseline: base,
        minConvictionMultiple: 1.5,
        alertOnFirstTokenBuy: true,
      }),
    ).toBe(true); // mintBuys = 2 in the default baseline, so not a first buy
    expect(
      shouldSuppressLowConvictionBuy({
        buySol: 0.5,
        mint: MINT,
        baseline: baseline({ mintBuys: 1, mintBuysByMint: { [MINT]: 1 } }),
        ...gate,
      }),
    ).toBe(false);
    expect(
      shouldSuppressLowConvictionBuy({
        buySol: 0.5,
        mint: MINT,
        baseline: baseline({ mintBuys: 1, mintBuysByMint: { [MINT]: 1 } }),
        minConvictionMultiple: 1.5,
        alertOnFirstTokenBuy: false,
      }),
    ).toBe(true);
    expect(
      shouldSuppressLowConvictionBuy({
        buySol: 0.5,
        mint: MINT,
        baseline: baseline({ buys: 2 }),
        ...gate,
      }),
    ).toBe(false);
    expect(
      shouldSuppressLowConvictionBuy({ buySol: null, mint: MINT, baseline: base, ...gate }),
    ).toBe(false);
  });

  it("counts only buys of the requested mint", () => {
    const rows = [
      swap({ minutesAgo: 100, tokenDelta: 1_000, sol: -1 }),
      swap({ minutesAgo: 90, tokenDelta: -1_000, sol: 2 }),
      swap({ minutesAgo: 80, tokenDelta: 1_000, sol: -1 }),
    ];
    expect(countWalletBuysForMint(rows, MINT, { nowMs: NOW })).toBe(2);
    expect(countWalletBuysByMint(rows, { nowMs: NOW })).toEqual({ [MINT]: 2 });
    expect(countWalletBuysForMint(rows, USDC_MINT, { nowMs: NOW })).toBe(0);
  });
});

describe("wallet intelligence formatting", () => {
  it("prints realized PnL and win rate", () => {
    expect(
      formatWalletIntelLine(
        intel({ closedTrades: 18, wins: 13, losses: 5, realizedSol: 85.24, swaps: 40 }),
      ),
    ).toBe("📊 7D · PnL +85.2 SOL · WR 72% (13/18)");
  });

  it("prints a negative PnL with its sign", () => {
    expect(
      formatWalletIntelLine(intel({ closedTrades: 4, wins: 1, losses: 3, realizedSol: -12.5 })),
    ).toBe("📊 7D · PnL -12.5 SOL · WR 25% (1/4)");
  });

  it("falls back to swap count and volume while no position is closed", () => {
    expect(formatWalletIntelLine(intel({ swaps: 18, volumeSol: 42.05 }))).toBe(
      "📊 7D · 18 swaps · 42 SOL volume",
    );
  });

  it("omits the line without evidence", () => {
    expect(formatWalletIntelLine(null)).toBeNull();
    expect(formatWalletIntelLine(intel())).toBeNull();
  });

  it("prints a fresh wallet with its funding venue", () => {
    expect(
      formatFreshWalletLine({
        firstSeenAt: new Date(NOW - 2 * 60_000).toISOString(),
        ageMinutes: 2,
        funderLabel: "Binance",
        funderCategory: "cex",
      }),
    ).toBe("🆕 Fresh wallet · funded 2m ago via Binance");

    expect(
      formatFreshWalletLine({
        firstSeenAt: new Date(NOW - 300 * 60_000).toISOString(),
        ageMinutes: 300,
        funderLabel: null,
        funderCategory: null,
      }),
    ).toBe("🆕 Fresh wallet · funded 5h ago");
    expect(formatFreshWalletLine(null)).toBeNull();
  });

  it("prints the confluence burst only from two wallets up", () => {
    expect(formatConfluenceLine({ walletCount: 4, windowSeconds: 300, spreadSeconds: 45 })).toBe(
      "🔥 4 tracked wallets bought in 45s",
    );
    expect(formatConfluenceLine({ walletCount: 3, windowSeconds: 300, spreadSeconds: 180 })).toBe(
      "🔥 3 tracked wallets bought in 3m",
    );
    expect(
      formatConfluenceLine({ walletCount: 1, windowSeconds: 300, spreadSeconds: 10 }),
    ).toBeNull();
    expect(formatConfluenceLine(null)).toBeNull();
  });

  it("prints the private-list denominator when the burst is user-scoped", () => {
    expect(
      formatConfluenceLine({
        walletCount: 3,
        windowSeconds: 300,
        spreadSeconds: 90,
        listSize: 200,
      }),
    ).toBe("⚡ LIST CONFLUENCE · 3/200 of your wallets bought in 90s");
  });
});
