import { beforeEach, describe, expect, it } from "vitest";
import {
  getTrackedWalletBurst,
  getWalletAlertIntel,
  resetWalletAlertIntelCache,
  WALLET_INTEL_MAX_ROWS,
} from "./wallet-alert-intel.server";

const ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // BONK
const WSOL = "So11111111111111111111111111111111111111112";
const NOW = Date.parse("2026-11-28T12:00:00.000Z");

type Call = { fn: string; args: Record<string, unknown> };

function makeClient(
  options: {
    rows?: Record<string, unknown>[];
    firstSeen?: string | null;
    burst?: unknown;
    burstError?: { code?: string; message?: string } | null;
    noRpc?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  let rowQueries = 0;
  let firstSeenQueries = 0;

  const client = {
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                gte() {
                  return {
                    order() {
                      return {
                        async limit() {
                          rowQueries += 1;
                          return { data: options.rows ?? [], error: null };
                        },
                      };
                    },
                  };
                },
                order() {
                  return {
                    async limit() {
                      firstSeenQueries += 1;
                      const firstSeen = options.firstSeen ?? null;
                      return {
                        data: firstSeen ? [{ block_time: firstSeen }] : [],
                        error: null,
                      };
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
    ...(options.noRpc
      ? {}
      : {
          async rpc(fn: string, args: Record<string, unknown>) {
            calls.push({ fn, args });
            return { data: options.burst ?? [], error: options.burstError ?? null };
          },
        }),
  };

  return {
    client: client as never,
    calls,
    get counts() {
      return { rowQueries, firstSeenQueries };
    },
  };
}

function swapRow(options: { minutesAgo: number; tokenDelta: number; sol: number }) {
  return {
    signature: `sig-${options.minutesAgo}-${options.tokenDelta}`,
    status: "success",
    classification: "swap",
    block_time: new Date(NOW - options.minutesAgo * 60_000).toISOString(),
    token_deltas: [
      {
        mint: MINT,
        amountDelta: String(options.tokenDelta),
        decimals: 6,
        uiAmountDelta: options.tokenDelta,
      },
      {
        mint: WSOL,
        amountDelta: String(options.sol * 1e9),
        decimals: 9,
        uiAmountDelta: options.sol,
      },
    ],
  };
}

describe("getWalletAlertIntel", () => {
  beforeEach(() => resetWalletAlertIntelCache());

  it("computes realized PnL from the wallet's own swaps", async () => {
    const { client } = makeClient({
      rows: [
        swapRow({ minutesAgo: 100, tokenDelta: 1_000, sol: -10 }),
        swapRow({ minutesAgo: 50, tokenDelta: -1_000, sol: 12 }),
      ],
      firstSeen: new Date(NOW - 60 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const intel = await getWalletAlertIntel(ADDRESS, { client, nowMs: NOW });

    expect(intel?.stats.closedTrades).toBe(1);
    expect(intel?.stats.wins).toBe(1);
    expect(intel?.stats.realizedSol).toBe(2);
    expect(intel?.fresh).toBeNull();
  });

  it("computes a 30D buy-size baseline and per-mint buy counts", async () => {
    const { client } = makeClient({
      rows: [
        swapRow({ minutesAgo: 100, tokenDelta: 1_000, sol: -10 }),
        swapRow({ minutesAgo: 90, tokenDelta: -1_000, sol: 12 }),
        swapRow({ minutesAgo: 80, tokenDelta: 500, sol: -2 }),
        swapRow({ minutesAgo: 70, tokenDelta: 500, sol: -3 }),
      ],
      firstSeen: new Date(NOW - 60 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const intel = await getWalletAlertIntel(ADDRESS, { client, nowMs: NOW, mint: MINT });

    expect(intel?.stats.buys).toBe(3);
    expect(intel?.baseline?.windowDays).toBe(30);
    expect(intel?.baseline?.buys).toBe(3);
    expect(intel?.baseline?.avgBuySol).toBe(5); // (10 + 2 + 3) / 3
    expect(intel?.baseline?.mintBuys).toBe(3);
    expect(intel?.baseline?.mintBuysByMint?.[MINT]).toBe(3);
  });

  it("caches the answer so an alert burst costs one pair of queries", async () => {
    const harness = makeClient({
      rows: [swapRow({ minutesAgo: 100, tokenDelta: 1_000, sol: -10 })],
      firstSeen: new Date(NOW - 60 * 24 * 60 * 60 * 1000).toISOString(),
    });

    await getWalletAlertIntel(ADDRESS, { client: harness.client, nowMs: NOW });
    await getWalletAlertIntel(ADDRESS, { client: harness.client, nowMs: NOW });

    expect(harness.counts).toEqual({ rowQueries: 1, firstSeenQueries: 1 });
  });

  it("flags a fresh wallet with its funding venue when the chain confirms it", async () => {
    const { client } = makeClient({
      rows: [],
      firstSeen: new Date(NOW - 2 * 60_000).toISOString(),
    });

    const intel = await getWalletAlertIntel(ADDRESS, {
      client,
      nowMs: NOW,
      resolveFunder: async () => ({ label: "Binance", category: "cex" }),
    });

    expect(intel?.fresh).toMatchObject({ ageMinutes: 2, funderLabel: "Binance" });
    expect(intel?.stats.swaps).toBe(0);
  });

  it("returns null when no evidence exists inside the window", async () => {
    const { client } = makeClient({
      rows: [],
      firstSeen: new Date(NOW - 400 * 24 * 60 * 60 * 1000).toISOString(),
    });

    await expect(getWalletAlertIntel(ADDRESS, { client, nowMs: NOW })).resolves.toBeNull();
  });

  it("never queries for an invalid address or without a client", async () => {
    const harness = makeClient({});
    await expect(
      getWalletAlertIntel("not-an-address", { client: harness.client, nowMs: NOW }),
    ).resolves.toBeNull();
    expect(harness.counts).toEqual({ rowQueries: 0, firstSeenQueries: 0 });

    await expect(getWalletAlertIntel(ADDRESS, { client: null, nowMs: NOW })).resolves.toBeNull();
  });

  it("bounds the scan window", () => {
    expect(WALLET_INTEL_MAX_ROWS).toBe(500);
  });
});

describe("getTrackedWalletBurst", () => {
  beforeEach(() => resetWalletAlertIntelCache());

  it("reports the wallet count and buy spread for a confluence burst", async () => {
    const harness = makeClient({
      burst: [
        {
          wallet_count: "4",
          buy_count: 6,
          first_buy_at: new Date(NOW - 45_000).toISOString(),
          last_buy_at: new Date(NOW).toISOString(),
        },
      ],
    });

    const burst = await getTrackedWalletBurst(MINT, {
      client: harness.client,
      nowMs: NOW,
    });

    expect(burst).toEqual({ walletCount: 4, windowSeconds: 300, spreadSeconds: 45 });
    expect(harness.calls[0]?.fn).toBe("tracked_wallet_burst");
    expect(harness.calls[0]?.args["p_mint"]).toBe(MINT);
    expect(Date.parse(String(harness.calls[0]?.args["p_since"]))).toBe(NOW - 300_000);
  });

  it("scopes the burst to a user's private list and returns its size", async () => {
    const USER = "11111111-1111-4111-8111-111111111111";
    const harness = makeClient({
      burst: [
        {
          wallet_count: "3",
          buy_count: 3,
          first_buy_at: new Date(NOW - 90_000).toISOString(),
          last_buy_at: new Date(NOW).toISOString(),
          list_size: "200",
        },
      ],
    });

    const burst = await getTrackedWalletBurst(MINT, {
      client: harness.client,
      nowMs: NOW,
      userId: USER,
    });

    expect(burst).toEqual({
      walletCount: 3,
      windowSeconds: 300,
      spreadSeconds: 90,
      listSize: 200,
    });
    expect(harness.calls[0]?.args["p_user"]).toBe(USER);
  });

  it("ignores a single wallet, quote assets and invalid mints", async () => {
    const harness = makeClient({ burst: [{ wallet_count: 1 }] });

    await expect(
      getTrackedWalletBurst(MINT, { client: harness.client, nowMs: NOW }),
    ).resolves.toBeNull();
    await expect(
      getTrackedWalletBurst(WSOL, { client: harness.client, nowMs: NOW }),
    ).resolves.toBeNull();
    await expect(
      getTrackedWalletBurst("not-a-mint", { client: harness.client, nowMs: NOW }),
    ).resolves.toBeNull();
  });

  it("fails open when the migration or RPC is unavailable", async () => {
    const missing = makeClient({
      burstError: { code: "PGRST202", message: "Could not find the function" },
    });
    await expect(
      getTrackedWalletBurst(MINT, { client: missing.client, nowMs: NOW }),
    ).resolves.toBeNull();

    const noRpc = makeClient({ noRpc: true });
    await expect(
      getTrackedWalletBurst(MINT, { client: noRpc.client, nowMs: NOW }),
    ).resolves.toBeNull();
  });
});
