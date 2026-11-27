import { describe, it, expect } from "vitest";
import {
  calculateWallet7DayMetrics,
  rankLeaderboardWallets,
  type WalletLeaderboardMetrics,
} from "./wallet-leaderboard-algo";
import type { ActivityRow } from "./activity.functions";

describe("wallet-leaderboard-algo", () => {
  const BASE_TIME = 1_700_000_000_000; // ms
  const ADDR_A = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";
  const ADDR_B = "2MxsByU3X5gMaqwaNZYUZnHFTpB6yCMfUxxCoeWvWQ8J";
  const MINT_BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

  it("calculates 100% win rate when a wallet buys and sells for profit", () => {
    const buyTime = new Date(BASE_TIME - 100_000).toISOString();
    const sellTime = new Date(BASE_TIME - 50_000).toISOString();

    const activities: ActivityRow[] = [
      {
        id: "tx-1",
        signature: "sig1",
        slot: 100,
        block_time: buyTime,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: buyTime,
        sol_delta_lamports: "-2000000000", // Spent 2.0 SOL
        token_deltas: [
          {
            mint: MINT_BONK,
            amountDelta: "1000000", // Bought 1,000,000 BONK
            decimals: 5,
            uiAmountDelta: 10,
          },
        ],
      },
      {
        id: "tx-2",
        signature: "sig2",
        slot: 101,
        block_time: sellTime,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: sellTime,
        sol_delta_lamports: "3500000000", // Received 3.5 SOL
        token_deltas: [
          {
            mint: MINT_BONK,
            amountDelta: "-1000000", // Sold 1,000,000 BONK
            decimals: 5,
            uiAmountDelta: -10,
          },
        ],
      },
    ];

    const metrics = calculateWallet7DayMetrics(activities, ADDR_A, "Alpha Trader", BASE_TIME);

    expect(metrics.totalTrades).toBe(1);
    expect(metrics.winsCount).toBe(1);
    expect(metrics.lossesCount).toBe(0);
    expect(metrics.winRate).toBe(100);
    expect(metrics.totalProfitSol).toBe(1.5); // 3.5 - 2.0 = 1.5 SOL
    expect(metrics.bestTrade).toBeDefined();
    expect(metrics.bestTrade?.profitSol).toBe(1.5);
    expect(metrics.bestTrade?.pnlPercent).toBe(75); // (1.5 / 2.0) * 100
  });

  it("calculates 50% win rate with 1 win and 1 loss", () => {
    const t1 = new Date(BASE_TIME - 300_000).toISOString();
    const t2 = new Date(BASE_TIME - 250_000).toISOString();
    const t3 = new Date(BASE_TIME - 200_000).toISOString();
    const t4 = new Date(BASE_TIME - 150_000).toISOString();

    const MINT_WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

    const activities: ActivityRow[] = [
      // Trade 1: Buy BONK with 2 SOL, sell for 3 SOL (+1 SOL profit)
      {
        id: "tx-1",
        signature: "sig1",
        slot: 100,
        block_time: t1,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: t1,
        sol_delta_lamports: "-2000000000",
        token_deltas: [{ mint: MINT_BONK, amountDelta: "1000", decimals: 5, uiAmountDelta: 1 }],
      },
      {
        id: "tx-2",
        signature: "sig2",
        slot: 101,
        block_time: t2,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: t2,
        sol_delta_lamports: "3000000000",
        token_deltas: [{ mint: MINT_BONK, amountDelta: "-1000", decimals: 5, uiAmountDelta: -1 }],
      },
      // Trade 2: Buy WIF with 5 SOL, sell for 4 SOL (-1 SOL loss)
      {
        id: "tx-3",
        signature: "sig3",
        slot: 102,
        block_time: t3,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: t3,
        sol_delta_lamports: "-5000000000",
        token_deltas: [{ mint: MINT_WIF, amountDelta: "500", decimals: 6, uiAmountDelta: 0.5 }],
      },
      {
        id: "tx-4",
        signature: "sig4",
        slot: 103,
        block_time: t4,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: t4,
        sol_delta_lamports: "4000000000",
        token_deltas: [{ mint: MINT_WIF, amountDelta: "-500", decimals: 6, uiAmountDelta: -0.5 }],
      },
    ];

    const metrics = calculateWallet7DayMetrics(activities, ADDR_A, "Mixed Trader", BASE_TIME);

    expect(metrics.totalTrades).toBe(2);
    expect(metrics.winsCount).toBe(1);
    expect(metrics.lossesCount).toBe(1);
    expect(metrics.winRate).toBe(50);
    expect(metrics.totalProfitSol).toBe(0); // +1 - 1 = 0 SOL
    expect(metrics.bestTrade?.profitSol).toBe(1.0);
  });

  it("filters out activities older than 7 days", () => {
    const eightDaysAgo = new Date(BASE_TIME - 8 * 24 * 3600 * 1000).toISOString();
    const activities: ActivityRow[] = [
      {
        id: "tx-old",
        signature: "sigOld",
        slot: 10,
        block_time: eightDaysAgo,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: eightDaysAgo,
        sol_delta_lamports: "10000000000",
        token_deltas: [],
      },
    ];

    const metrics = calculateWallet7DayMetrics(activities, ADDR_A, "Old", BASE_TIME);
    expect(metrics.activityCount).toBe(0);
    expect(metrics.totalTrades).toBe(0);
    expect(metrics.winRate).toBe(0);
    expect(metrics.totalProfitSol).toBe(0);
  });

  it("tracks 7-day volume, buy/sell actions and open positions", () => {
    const t1 = new Date(BASE_TIME - 300_000).toISOString();
    const t2 = new Date(BASE_TIME - 200_000).toISOString();

    const activities: ActivityRow[] = [
      {
        id: "tx-buy",
        signature: "sig-buy",
        slot: 100,
        block_time: t1,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: t1,
        sol_delta_lamports: "-2500000000", // 2.5 SOL spent
        token_deltas: [{ mint: MINT_BONK, amountDelta: "1000000", decimals: 5, uiAmountDelta: 10 }],
      },
      {
        id: "tx-buy-2",
        signature: "sig-buy-2",
        slot: 101,
        block_time: t2,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: t2,
        sol_delta_lamports: "-500000000", // 0.5 SOL spent, never sold
        token_deltas: [
          {
            mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
            amountDelta: "500",
            decimals: 6,
            uiAmountDelta: 0.5,
          },
        ],
      },
    ];

    const metrics = calculateWallet7DayMetrics(activities, ADDR_A, "Accumulator", BASE_TIME);

    expect(metrics.buyCount).toBe(2);
    expect(metrics.sellCount).toBe(0);
    expect(metrics.openPositions).toBe(2);
    expect(metrics.volumeSol).toBe(3); // 2.5 + 0.5
    expect(metrics.totalTrades).toBe(0); // nothing closed yet
    expect(metrics.winRate).toBe(0);
  });

  it("ranks Most Active by buy + sell actions, not only closed round-trips", () => {
    const buyerOnly: WalletLeaderboardMetrics = {
      address: ADDR_A,
      label: "Accumulator",
      winRate: 0,
      totalProfitSol: 0,
      totalTrades: 0,
      winsCount: 0,
      lossesCount: 0,
      buyCount: 6,
      sellCount: 0,
      openPositions: 3,
      volumeSol: 12,
      bestTrade: null,
      activityCount: 6,
      lastActiveAt: new Date(BASE_TIME).toISOString(),
      recentTrades: [],
    };

    const roundTrip: WalletLeaderboardMetrics = {
      address: ADDR_B,
      label: "Scalper",
      winRate: 100,
      totalProfitSol: 2,
      totalTrades: 2,
      winsCount: 2,
      lossesCount: 0,
      buyCount: 2,
      sellCount: 2,
      openPositions: 0,
      volumeSol: 8,
      bestTrade: { symbol: "BONK", profitSol: 1, pnlPercent: 50 },
      activityCount: 4,
      lastActiveAt: new Date(BASE_TIME).toISOString(),
      recentTrades: [],
    };

    const ranked = rankLeaderboardWallets([roundTrip, buyerOnly], "trades");
    expect(ranked[0]?.address).toBe(ADDR_A); // 6 actions vs 4
    expect(ranked[1]?.address).toBe(ADDR_B);
  });

  it("ranks wallets correctly by win rate and profit", () => {
    const wallet1: WalletLeaderboardMetrics = {
      address: ADDR_A,
      label: "Sniper A",
      winRate: 80,
      totalProfitSol: 15.5,
      totalTrades: 10,
      winsCount: 8,
      lossesCount: 2,
      bestTrade: { symbol: "BONK", profitSol: 5.0, pnlPercent: 120 },
      activityCount: 20,
      lastActiveAt: new Date(BASE_TIME).toISOString(),
      recentTrades: [],
    };

    const wallet2: WalletLeaderboardMetrics = {
      address: ADDR_B,
      label: "Whale B",
      winRate: 90,
      totalProfitSol: 50.0,
      totalTrades: 20,
      winsCount: 18,
      lossesCount: 2,
      bestTrade: { symbol: "WIF", profitSol: 20.0, pnlPercent: 200 },
      activityCount: 40,
      lastActiveAt: new Date(BASE_TIME).toISOString(),
      recentTrades: [],
    };

    const wallet3: WalletLeaderboardMetrics = {
      address: "11111111111111111111111111111111",
      label: "New Wallet",
      winRate: 0,
      totalProfitSol: 0,
      totalTrades: 0,
      winsCount: 0,
      lossesCount: 0,
      bestTrade: null,
      activityCount: 1,
      lastActiveAt: new Date(BASE_TIME).toISOString(),
      recentTrades: [],
    };

    const rankedWinrate = rankLeaderboardWallets([wallet1, wallet2, wallet3], "winrate");
    expect(rankedWinrate[0]?.address).toBe(ADDR_B); // 90%
    expect(rankedWinrate[0]?.rank).toBe(1);
    expect(rankedWinrate[0]?.isTop10).toBe(true);

    expect(rankedWinrate[1]?.address).toBe(ADDR_A); // 80%
    expect(rankedWinrate[1]?.rank).toBe(2);

    expect(rankedWinrate[2]?.address).toBe("11111111111111111111111111111111"); // 0 trades last
    expect(rankedWinrate[2]?.rank).toBe(3);

    // Rank by profit
    const rankedProfit = rankLeaderboardWallets([wallet1, wallet2, wallet3], "profit");
    expect(rankedProfit[0]?.address).toBe(ADDR_B); // 50 SOL
    expect(rankedProfit[1]?.address).toBe(ADDR_A); // 15.5 SOL
  });

  it("excludes SOL <-> USDC currency swaps from win rate and trade count", () => {
    const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const t1 = new Date(BASE_TIME - 300_000).toISOString();
    const t2 = new Date(BASE_TIME - 250_000).toISOString();

    const activities: ActivityRow[] = [
      // 1. Swap SOL -> 100 USDC (spent 0.5 SOL, received 100 USDC)
      {
        id: "tx-usdc-1",
        signature: "sig-usdc-1",
        slot: 100,
        block_time: t1,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: t1,
        sol_delta_lamports: "-500000000",
        token_deltas: [
          {
            mint: USDC_MINT,
            amountDelta: "100000000",
            decimals: 6,
            uiAmountDelta: 100,
          },
        ],
      },
      // 2. Swap 100 USDC -> SOL (spent 100 USDC, received 0.51 SOL)
      {
        id: "tx-usdc-2",
        signature: "sig-usdc-2",
        slot: 101,
        block_time: t2,
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        created_at: t2,
        sol_delta_lamports: "510000000",
        token_deltas: [
          {
            mint: USDC_MINT,
            amountDelta: "-100000000",
            decimals: 6,
            uiAmountDelta: -100,
          },
        ],
      },
    ];

    const metrics = calculateWallet7DayMetrics(activities, ADDR_A, "Cash Hedger", BASE_TIME);
    // Currency swaps must not count towards speculative trades or skew win rate
    expect(metrics.totalTrades).toBe(0);
    expect(metrics.winsCount).toBe(0);
    expect(metrics.lossesCount).toBe(0);
    expect(metrics.winRate).toBe(0);
    expect(metrics.totalProfitSol).toBe(0);
  });
});
