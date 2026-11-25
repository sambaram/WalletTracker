import { describe, it, expect } from "vitest";
import {
  detectSmartMoneyConfluence,
  type WalletActivityDeltaSource,
} from "./confluence-algo";

const TOKEN_WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const TOKEN_BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const TOKEN_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("confluence-algo (Deterministic Multi-Wallet Consensus Engine)", () => {
  it("detects confluence when >= 2 distinct wallets accumulate the same token", () => {
    const wallets: WalletActivityDeltaSource[] = [
      {
        walletId: "w1",
        address: "Whale11111111111111111111111111111111111111",
        label: "Alpha Whale",
        activities: [
          {
            signature: "sig1",
            block_time: "2026-11-25T12:00:00.000Z",
            classification: "swap",
            status: "success",
            token_deltas: [
              { mint: TOKEN_WIF, uiAmountDelta: 5000 },
            ],
          },
        ],
      },
      {
        walletId: "w2",
        address: "Insider222222222222222222222222222222222222",
        label: "Smart Trader",
        activities: [
          {
            signature: "sig2",
            block_time: "2026-11-25T12:30:00.000Z",
            classification: "swap",
            status: "success",
            token_deltas: [
              { mint: TOKEN_WIF, uiAmountDelta: 3200 },
            ],
          },
        ],
      },
      {
        walletId: "w3",
        address: "Solo333333333333333333333333333333333333333",
        label: "Independent Wallet",
        activities: [
          {
            signature: "sig3",
            block_time: "2026-11-25T12:45:00.000Z",
            classification: "swap",
            status: "success",
            token_deltas: [
              { mint: TOKEN_BONK, uiAmountDelta: 100000 }, // Solo buy, only 1 wallet
            ],
          },
        ],
      },
    ];

    const signals = detectSmartMoneyConfluence(wallets);

    expect(signals).toHaveLength(1);
    const wifSignal = signals[0];
    expect(wifSignal?.mint).toBe(TOKEN_WIF);
    expect(wifSignal?.walletCount).toBe(2);
    expect(wifSignal?.consensusTier).toBe("DUAL_ACCUMULATION");
    expect(wifSignal?.totalUiInflow).toBe(8200);
    expect(wifSignal?.timeSpreadMinutes).toBe(30);
    expect(wifSignal?.participants).toHaveLength(2);
    expect(wifSignal?.participants[0]?.label).toBe("Alpha Whale");
    expect(wifSignal?.participants[0]?.accumulatedUiAmount).toBe(5000);
    expect(wifSignal?.participants[1]?.label).toBe("Smart Trader");
    expect(wifSignal?.participants[1]?.accumulatedUiAmount).toBe(3200);
  });

  it("upgrades to STRONG_CONSENSUS when >= 3 wallets accumulate", () => {
    const wallets: WalletActivityDeltaSource[] = [
      {
        walletId: "w1",
        address: "Whale11111111111111111111111111111111111111",
        activities: [
          {
            signature: "sig1",
            block_time: "2026-11-25T10:00:00.000Z",
            status: "success",
            token_deltas: [{ mint: TOKEN_WIF, uiAmountDelta: 1000 }],
          },
        ],
      },
      {
        walletId: "w2",
        address: "Whale22222222222222222222222222222222222222",
        activities: [
          {
            signature: "sig2",
            block_time: "2026-11-25T10:15:00.000Z",
            status: "success",
            token_deltas: [{ mint: TOKEN_WIF, uiAmountDelta: 2000 }],
          },
        ],
      },
      {
        walletId: "w3",
        address: "Whale33333333333333333333333333333333333333",
        activities: [
          {
            signature: "sig3",
            block_time: "2026-11-25T10:45:00.000Z",
            status: "success",
            token_deltas: [{ mint: TOKEN_WIF, uiAmountDelta: 4000 }],
          },
        ],
      },
    ];

    const signals = detectSmartMoneyConfluence(wallets);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.consensusTier).toBe("STRONG_CONSENSUS");
    expect(signals[0]?.walletCount).toBe(3);
    expect(signals[0]?.confluenceScore).toBeGreaterThanOrEqual(95);
  });

  it("filters out stablecoins, failed txs, and observed-only noise", () => {
    const wallets: WalletActivityDeltaSource[] = [
      {
        walletId: "w1",
        address: "Whale11111111111111111111111111111111111111",
        activities: [
          {
            signature: "sig1",
            status: "failed", // failed tx
            token_deltas: [{ mint: TOKEN_WIF, uiAmountDelta: 1000 }],
          },
          {
            signature: "sig2",
            status: "success",
            token_deltas: [{ mint: TOKEN_USDC, uiAmountDelta: 5000 }], // USDC stablecoin ignored
          },
        ],
      },
      {
        walletId: "w2",
        address: "Whale22222222222222222222222222222222222222",
        activities: [
          {
            signature: "sig3",
            status: "success",
            involvement: "OBSERVED_ONLY", // external noise ignored
            token_deltas: [{ mint: TOKEN_WIF, uiAmountDelta: 1000 }],
          },
          {
            signature: "sig4",
            status: "success",
            token_deltas: [{ mint: TOKEN_USDC, uiAmountDelta: 5000 }], // USDC stablecoin ignored
          },
        ],
      },
    ];

    const signals = detectSmartMoneyConfluence(wallets);
    expect(signals).toHaveLength(0);
  });
});
