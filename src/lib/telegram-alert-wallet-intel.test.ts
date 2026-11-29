import { describe, expect, it } from "vitest";
import { formatTelegramAlert, type FormattableActivity } from "./telegram-alert";
import { formatPureSwapTelegramAlert, type GroupedSwapAlert } from "./quicknode-stream.server";
import {
  processOutboxAlerts,
  type AlertActivityItem,
  type TelegramOutboxDb,
} from "./telegram-outbox.server";
import type { AlertWalletIntel } from "./wallet-alert-intel";
import { PLAN_FEATURES, type PlanFeatures } from "./plans";

const VALID_SIG =
  "5VERv8NMvzbJMEdV8xnrLkEaWR42zErnGpnLzQqBQEdF7n1gW4wY4gCkaXq6BfWjW1x6qJtC8w1y4XvVz1W2a3b";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // BONK
const BURNER = "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw";
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const walletIntel: AlertWalletIntel = {
  address: WALLET,
  windowDays: 7,
  fresh: null,
  stats: {
    windowDays: 7,
    swaps: 40,
    closedTrades: 18,
    wins: 13,
    losses: 5,
    unbasisSells: 2,
    realizedSol: 85.24,
    volumeSol: 640,
    buys: 30,
    buyVolumeSol: 600,
    avgBuySol: 20,
  },
};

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

describe("formatTelegramAlert - wallet intelligence & confluence", () => {
  it("prints the confluence banner directly under the headline", () => {
    const out = formatTelegramAlert(
      activity({
        confluence: { walletCount: 4, windowSeconds: 300, spreadSeconds: 45 },
      }),
    );

    const lines = (out as string).split("\n");
    expect(lines[1]).toBe("🟢 BUY · $BONK");
    expect(lines[2]).toBe("🔥 4 tracked wallets bought in 45s");
  });

  it("prints realized PnL and win rate for the alerting wallet", () => {
    const out = formatTelegramAlert(activity({ wallet_intel: walletIntel }));
    expect(out).toContain("📊 7D · PnL +85.2 SOL · WR 72% (13/18)");
  });

  it("flags a buy that is an outlier against the wallet's own 30D average", () => {
    const out = formatTelegramAlert(
      activity({
        sol_delta_lamports: "-5000000000",
        wallet_intel: {
          ...walletIntel,
          baseline: { windowDays: 30, buys: 10, avgBuySol: 0.5, mintBuys: 2 },
        },
      }),
    );

    expect(out).toContain("🔥 10x avg buy size · 5 SOL vs 0.5 SOL");
  });

  it("flags the first buy of this mint in the baseline window", () => {
    const out = formatTelegramAlert(
      activity({
        sol_delta_lamports: "-500000000",
        wallet_intel: {
          ...walletIntel,
          baseline: { windowDays: 30, buys: 10, avgBuySol: 0.5, mintBuys: 1 },
        },
      }),
    );

    expect(out).toContain("🆕 first buy in 30D");
  });

  it("never prints a conviction tag on a sell", () => {
    const out = formatTelegramAlert(
      activity({
        swap_direction: "sell",
        sol_delta_lamports: "5000000000",
        wallet_intel: {
          ...walletIntel,
          baseline: { windowDays: 30, buys: 10, avgBuySol: 0.5, mintBuys: 1 },
        },
      }),
    );

    expect(out).not.toContain("10x avg buy size");
    expect(out).not.toContain("first buy");
  });

  it("prints the burner rotation banner with the /watch command", () => {
    const out = formatTelegramAlert(
      activity({
        classification: "transfer",
        swap_direction: null,
        burner_wallet: {
          destination: BURNER,
          lamports: "15000000000",
          sourceAddress: WALLET,
          sol: 15,
          destinationIsFresh: true,
          destinationLabel: null,
        },
      }),
    );

    expect(out).toContain(`🔗 Burner rotation · 15 SOL → <code>${BURNER}</code>`);
    expect(out).toContain(`/watch ${BURNER}`);
  });

  it("prints the fresh-wallet funding flag", () => {
    const out = formatTelegramAlert(
      activity({
        wallet_intel: {
          ...walletIntel,
          fresh: {
            firstSeenAt: new Date().toISOString(),
            ageMinutes: 2,
            funderLabel: "Binance",
            funderCategory: "cex",
          },
        },
      }),
    );

    expect(out).toContain("🆕 Fresh wallet · funded 2m ago via Binance");
  });

  it("keeps the message byte-identical when no intelligence is available", () => {
    expect(formatTelegramAlert(activity())).toBe(formatTelegramAlert(activity()));
    expect(formatTelegramAlert(activity())).not.toContain("🔥");
    expect(formatTelegramAlert(activity())).not.toContain("📊");
  });
});

describe("formatPureSwapTelegramAlert - wallet intelligence & confluence", () => {
  const grouped: GroupedSwapAlert = {
    walletId: "wallet-1",
    userId: "user-1",
    walletAddress: WALLET,
    walletLabel: "Alpha",
    side: "BUY",
    quoteAsset: "SOL",
    totalQuoteDelta: -0.5,
    tokenMint: MINT,
    totalTokenDelta: 1_000,
    tokenDecimals: 6,
    dexName: "Jupiter v6",
    txCount: 1,
    signatures: [VALID_SIG],
    latestSignature: VALID_SIG,
  };

  it("adds the confluence and intelligence lines to a BUY alert", () => {
    const out = formatPureSwapTelegramAlert(grouped, null, {
      confluence: { walletCount: 3, windowSeconds: 300, spreadSeconds: 30 },
      walletIntel,
    });

    expect(out).toContain("🔥 3 tracked wallets bought in 30s");
    expect(out).toContain("📊 7D · PnL +85.2 SOL · WR 72% (13/18)");
  });

  it("adds the conviction tag to a SOL-quoted BUY alert", () => {
    const out = formatPureSwapTelegramAlert(grouped, null, {
      walletIntel: {
        ...walletIntel,
        baseline: { windowDays: 30, buys: 10, avgBuySol: 0.05, mintBuys: 2 },
      },
    });

    expect(out).toContain("🔥 10x avg buy size · 0.5 SOL vs 0.05 SOL");
  });

  it("never adds a confluence banner to a SELL alert", () => {
    const out = formatPureSwapTelegramAlert({ ...grouped, side: "SELL" }, null, {
      confluence: { walletCount: 3, windowSeconds: 300, spreadSeconds: 30 },
    });

    expect(out).not.toContain("🔥");
  });
});

describe("processOutboxAlerts - paid-tier enrichment wiring", () => {
  function makeDb(activityItem: AlertActivityItem): TelegramOutboxDb {
    return {
      getUserLinkedChat: async () => ({ chatId: "998877", error: null }),
      enqueuePendingAlerts: async (records) => ({ count: records.length, error: null }),
      claimPendingAlerts: async () => ({
        records: [
          {
            activity_id: activityItem.id,
            user_id: "u-1",
            wallet_id: "w-1",
            chat_id: "998877",
            status: "processing",
            attempts: 0,
            claim_version: 1,
          },
        ],
        error: null,
      }),
      releaseClaimedAlert: async () => ({ success: true, error: null }),
      markAlertDelivered: async () => ({ success: true, error: null }),
      markAlertFailed: async () => ({ success: true, error: null }),
    };
  }

  function alertItem(id: string): AlertActivityItem {
    return {
      id,
      wallet_id: "w-1",
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      wallet_address: WALLET,
      token_mint: MINT,
      token_symbol: "BONK",
      swap_direction: "buy",
      block_time: "2026-11-28T05:00:00.000Z",
    };
  }

  it("suppresses the link preview and renders both paid-tier lines", async () => {
    const item = alertItem("act-intel-1");
    let capturedText = "";
    let capturedOptions: Record<string, unknown> | undefined;

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: WALLET,
        walletLabel: "Alpha",
        newActivities: [item],
      },
      {
        db: makeDb(item),
        readBotToken: () => "123:TOKEN",
        resolvePlanFeatures: async () => PLAN_FEATURES.pro,
        resolveWalletIntel: async () => walletIntel,
        resolveConfluence: async () => ({
          walletCount: 4,
          windowSeconds: 300,
          spreadSeconds: 45,
        }),
        sendTelegramMessage: async (text, _cfg, _fetch, options) => {
          capturedText = text;
          capturedOptions = options as unknown as Record<string, unknown>;
          return { ok: true };
        },
      },
    );

    expect(res.sent).toBe(1);
    expect(capturedOptions?.["disable_web_page_preview"]).toBe(true);
    expect(capturedText).toContain("🔥 4 tracked wallets bought in 45s");
    expect(capturedText).toContain("📊 7D · PnL +85.2 SOL · WR 72% (13/18)");
  });

  it("scopes confluence to the alerting user's own watchlist", async () => {
    const item = alertItem("act-private-confluence");
    let capturedUserId: string | undefined;

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: WALLET,
        newActivities: [item],
      },
      {
        db: makeDb(item),
        readBotToken: () => "123:TOKEN",
        resolvePlanFeatures: async () => PLAN_FEATURES.pro,
        resolveConfluence: async (_mint, userId) => {
          capturedUserId = userId;
          return { walletCount: 3, windowSeconds: 300, spreadSeconds: 90, listSize: 200 };
        },
        sendTelegramMessage: async () => ({ ok: true }),
      },
    );

    expect(res.sent).toBe(1);
    expect(capturedUserId).toBe("u-1");
  });

  it("suppresses a below-gate BUY and marks it delivered when conviction filtering is on", async () => {
    const item = {
      ...alertItem("act-low-conviction"),
      sol_delta_lamports: "-500000000", // 0.5 SOL vs a 1 SOL 30D average
    };
    const base = makeDb(item);
    let sent = 0;
    let delivered = 0;

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: WALLET,
        newActivities: [item],
      },
      {
        db: {
          ...base,
          getUserAlertPreferences: async () => ({
            hideObservedOnly: true,
            hideMicroDust: true,
            alertOnAmlThreat: true,
            minSolThreshold: 0,
            minConvictionMultiple: 1.5,
            alertOnFirstTokenBuy: true,
            minTradeUsd: 0,
            minTradeSol: 0,
            alertActionTypes: "both",
            marketCapFilter: "any",
            confluenceOnly: false,
            alertOnTransfers: true,
            dcaCooldownSeconds: 0,
          }),
          markAlertDelivered: async () => {
            delivered += 1;
            return { success: true, error: null };
          },
        },
        readBotToken: () => "123:TOKEN",
        resolvePlanFeatures: async () => PLAN_FEATURES.pro,
        resolveWalletIntel: async () => ({
          ...walletIntel,
          baseline: { windowDays: 30, buys: 10, avgBuySol: 1, mintBuys: 3 },
        }),
        sendTelegramMessage: async () => {
          sent += 1;
          return { ok: true };
        },
      },
    );

    expect(res.sent).toBe(0);
    expect(sent).toBe(0);
    expect(delivered).toBe(1);
  });

  it("delivers a BUY that clears the conviction gate", async () => {
    const item = {
      ...alertItem("act-high-conviction"),
      sol_delta_lamports: "-2000000000", // 2 SOL vs a 1 SOL 30D average
    };
    const base = makeDb(item);
    let sent = 0;

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: WALLET,
        newActivities: [item],
      },
      {
        db: {
          ...base,
          getUserAlertPreferences: async () => ({
            hideObservedOnly: true,
            hideMicroDust: true,
            alertOnAmlThreat: true,
            minSolThreshold: 0,
            minConvictionMultiple: 1.5,
            alertOnFirstTokenBuy: true,
            minTradeUsd: 0,
            minTradeSol: 0,
            alertActionTypes: "both",
            marketCapFilter: "any",
            confluenceOnly: false,
            alertOnTransfers: true,
            dcaCooldownSeconds: 0,
          }),
        },
        readBotToken: () => "123:TOKEN",
        resolvePlanFeatures: async () => PLAN_FEATURES.pro,
        resolveWalletIntel: async () => ({
          ...walletIntel,
          baseline: { windowDays: 30, buys: 10, avgBuySol: 1, mintBuys: 3 },
        }),
        sendTelegramMessage: async () => {
          sent += 1;
          return { ok: true };
        },
      },
    );

    expect(res.sent).toBe(1);
    expect(sent).toBe(1);
  });

  it("still delivers when enrichment resolvers throw", async () => {
    const item = alertItem("act-intel-2");
    let capturedText = "";

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: WALLET,
        newActivities: [item],
      },
      {
        db: makeDb(item),
        readBotToken: () => "123:TOKEN",
        resolveWalletIntel: async () => {
          throw new Error("db_down");
        },
        resolveConfluence: async () => {
          throw new Error("rpc_down");
        },
        sendTelegramMessage: async (text) => {
          capturedText = text;
          return { ok: true };
        },
      },
    );

    expect(res.sent).toBe(1);
    expect(capturedText).not.toContain("🔥");
    expect(capturedText).not.toContain("📊");
  });

  it("probes and prints a burner rotation for a transfer alert", async () => {
    const item: AlertActivityItem = {
      ...alertItem("act-burner-1"),
      classification: "transfer",
      swap_direction: null,
      token_mint: null,
      token_symbol: null,
      sol_delta_lamports: "-15000000000",
      intelligence: { burner_transfer: { destination: BURNER, lamports: "15000000000" } },
    };
    let capturedText = "";
    let probedDestination = "";

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: WALLET,
        newActivities: [item],
      },
      {
        db: makeDb(item),
        readBotToken: () => "123:TOKEN",
        resolvePlanFeatures: async () => PLAN_FEATURES.pro,
        resolveBurnerRotation: async (source, hint) => {
          probedDestination = hint.destination;
          return {
            destination: hint.destination,
            lamports: hint.lamports,
            sourceAddress: source,
            sol: 15,
            destinationIsFresh: true,
            destinationLabel: null,
          };
        },
        sendTelegramMessage: async (text) => {
          capturedText = text;
          return { ok: true };
        },
      },
    );

    expect(res.sent).toBe(1);
    expect(probedDestination).toBe(BURNER);
    expect(capturedText).toContain("🔗 Burner rotation · 15 SOL");
    expect(capturedText).toContain(`/watch ${BURNER}`);
  });
  describe("tier gating", () => {
    async function runWith(features: PlanFeatures, id: string): Promise<string> {
      const item: AlertActivityItem = {
        ...alertItem(id),
        // A provable SOL leg so the conviction tag has a buy size to compare.
        sol_delta_lamports: "-2000000000",
      };
      let text = "";

      await processOutboxAlerts(
        {
          userId: "u-1",
          walletId: "w-1",
          walletAddress: WALLET,
          newActivities: [item],
        },
        {
          db: makeDb(item),
          readBotToken: () => "123:TOKEN",
          resolvePlanFeatures: async () => features,
          resolveWalletIntel: async () => ({
            ...walletIntel,
            baseline: { windowDays: 30, buys: 30, avgBuySol: 20, mintBuys: 1 },
          }),
          resolveConfluence: async () => ({
            walletCount: 4,
            windowSeconds: 300,
            spreadSeconds: 45,
          }),
          sendTelegramMessage: async (message) => {
            text = message;
            return { ok: true };
          },
        },
      );

      return text;
    }

    it("strips every paid line on the Free tier", async () => {
      const text = await runWith(PLAN_FEATURES.free, "act-free-tier");

      expect(text).toContain("🔔 CADELYT Alert");
      expect(text).not.toContain("📊");
      expect(text).not.toContain("🔥");
      expect(text).not.toContain("first buy in 30D");
    });

    it("gives Starter Wallet Intel but no confluence or conviction", async () => {
      const text = await runWith(PLAN_FEATURES.starter, "act-starter-tier");

      expect(text).toContain("📊 7D · PnL +85.2 SOL · WR 72% (13/18)");
      expect(text).not.toContain("🔥");
      expect(text).not.toContain("first buy in 30D");
    });

    it("gives Pro the complete paid block", async () => {
      const text = await runWith(PLAN_FEATURES.pro, "act-pro-tier");

      expect(text).toContain("📊 7D · PnL +85.2 SOL · WR 72% (13/18)");
      expect(text).toContain("🔥 4 tracked wallets bought in 45s");
      expect(text).toContain("first buy in 30D");
    });
  });
});
