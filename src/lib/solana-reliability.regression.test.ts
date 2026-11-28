import { describe, expect, it, vi } from "vitest";
import { runSync, type SyncServices } from "./activity.server";
import {
  SolanaRpcError,
  type RawTransaction,
  type RpcConfig,
  type SignatureInfo,
} from "./solana-rpc.server";
import { computeTokenDeltas, rawToUiAmount } from "./solana-activity";

const WALLET_ID = "11111111-1111-1111-1111-111111111111";
const USER_ID = "22222222-2222-2222-2222-222222222222";
const ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const config: RpcConfig = {
  url: "https://rpc.example.com",
  host: "rpc.example.com",
  timeoutMs: 1000,
};

function makeFakeTx(sig: string): RawTransaction {
  return {
    slot: 12345,
    blockTime: 1700000000,
    meta: {
      err: null,
      fee: 5000,
      preTokenBalances: [],
      postTokenBalances: [],
    },
  };
}

describe("Solana Reliability & Ingestion Regressions", () => {
  it("catches up when more than 25 unprocessed transactions arrive between refreshes", async () => {
    // Generate 40 signatures (sig-0 to sig-39)
    // Page 1: sig-0 .. sig-24 (25 items)
    // Page 2: sig-25 .. sig-39 (15 items) -> reaches checkpoint "checkpoint-old"
    const page1: SignatureInfo[] = Array.from({ length: 25 }, (_, i) => ({
      signature: `sig-${i}`,
    }));
    const page2: SignatureInfo[] = Array.from({ length: 15 }, (_, i) => ({
      signature: `sig-${25 + i}`,
    }));
    page2.push({ signature: "checkpoint-old" });

    const getSignaturesForAddress = vi.fn(async (cfg, addr, limit, fetchImpl, options) => {
      if (!options?.before) {
        return page1;
      }
      if (options.before === "sig-24") {
        return page2;
      }
      return [];
    });

    const getTransaction = vi.fn(async (cfg, sig) => makeFakeTx(sig));

    const services: SyncServices = {
      readRpcConfig: () => config,
      getSignaturesForAddress,
      getTransaction,
      readTelegramConfig: () => null,
      sendTelegramMessage: (async () => ({ ok: false, error: "disabled" })) as any,
    };

    let upsertedRows: any[] = [];
    const mockClient: any = {
      from: (table: string) => {
        if (table === "tracked_wallets") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: WALLET_ID,
                    address: ADDRESS,
                    label: "Main",
                    is_paused: false,
                    checkpoint_signature: "checkpoint-old",
                  },
                  error: null,
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                eq: () => ({
                  select: async () => ({ data: [{ id: WALLET_ID }], error: null }),
                }),
              }),
            }),
          };
        }
        if (table === "wallet_activity") {
          return {
            upsert: (rows: any[]) => {
              upsertedRows = rows;
              return {
                select: async () => ({
                  data: rows.map((r, i) => ({ id: `row-${i}` })),
                  error: null,
                }),
              };
            },
          };
        }
        return {};
      },
    };

    const result = await runSync(
      { walletId: WALLET_ID, userId: USER_ID, limit: 25, supabase: mockClient },
      services,
    );

    expect(result.ok).toBe(true);
    // Verified: Both page 1 (25) and page 2 (15) were fetched and processed = 40 transactions!
    expect(upsertedRows).toHaveLength(40);
    expect(getSignaturesForAddress).toHaveBeenCalledTimes(2);
    expect(getTransaction).toHaveBeenCalledTimes(40);
  });

  it("enforces in-memory duplicate prevention before database insertion", async () => {
    // If RPC returns duplicates within pagination or overlapping boundaries
    const pageWithDups: SignatureInfo[] = [
      { signature: "sig-alpha" },
      { signature: "sig-beta" },
      { signature: "sig-alpha" }, // Duplicate
    ];

    const services: SyncServices = {
      readRpcConfig: () => config,
      getSignaturesForAddress: async () => pageWithDups,
      getTransaction: async (cfg, sig) => makeFakeTx(sig),
      readTelegramConfig: () => null,
      sendTelegramMessage: (async () => ({ ok: false, error: "disabled" })) as any,
    };

    let insertedRowsCount = 0;
    const mockClient: any = {
      from: (table: string) => {
        if (table === "tracked_wallets") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: WALLET_ID,
                    address: ADDRESS,
                    is_paused: false,
                    checkpoint_signature: null,
                  },
                  error: null,
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                eq: () => ({
                  select: async () => ({ data: [{ id: WALLET_ID }], error: null }),
                }),
              }),
            }),
          };
        }
        if (table === "wallet_activity") {
          return {
            upsert: (rows: any[]) => {
              insertedRowsCount = rows.length;
              return {
                select: async () => ({
                  data: rows.map((_, i) => ({ id: `id-${i}` })),
                  error: null,
                }),
              };
            },
          };
        }
        return {};
      },
    };

    const result = await runSync(
      { walletId: WALLET_ID, userId: USER_ID, limit: 25, supabase: mockClient },
      services,
    );

    expect(result.ok).toBe(true);
    // Duplicate "sig-alpha" was filtered out in memory!
    expect(insertedRowsCount).toBe(2);
  });

  it("handles partial RPC failures gracefully without aborting healthy transactions", async () => {
    const page: SignatureInfo[] = [
      { signature: "sig-good-1" },
      { signature: "sig-bad-500" },
      { signature: "sig-good-2" },
    ];

    const services: SyncServices = {
      readRpcConfig: () => config,
      getSignaturesForAddress: async () => page,
      getTransaction: async (cfg, sig) => {
        if (sig === "sig-bad-500") {
          throw new SolanaRpcError("rpc_error", "Internal Solana node error", 500);
        }
        return makeFakeTx(sig);
      },
      readTelegramConfig: () => null,
      sendTelegramMessage: (async () => ({ ok: false, error: "disabled" })) as any,
    };

    let inserted: any[] = [];
    const mockClient: any = {
      from: (table: string) => {
        if (table === "tracked_wallets") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: WALLET_ID,
                    address: ADDRESS,
                    is_paused: false,
                    checkpoint_signature: null,
                  },
                  error: null,
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                eq: () => ({
                  select: async () => ({ data: [{ id: WALLET_ID }], error: null }),
                }),
              }),
            }),
          };
        }
        if (table === "wallet_activity") {
          return {
            upsert: (rows: any[]) => {
              inserted = rows;
              return {
                select: async () => ({
                  data: rows.map((_, i) => ({ id: `id-${i}` })),
                  error: null,
                }),
              };
            },
          };
        }
        return {};
      },
    };

    const result = await runSync(
      { walletId: WALLET_ID, userId: USER_ID, limit: 25, supabase: mockClient },
      services,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.partial).toBe(true);
    }
    expect(inserted).toHaveLength(3); // All 3 rows stored (sig-bad-500 stored with status=unknown)
  });

  it("preserves BigInt decimal precision and prevents float subtraction rounding errors", () => {
    const preAmount = "1000000000"; // 1.000000000 SOL (9 decimals)
    const postAmount = "999999999"; // 0.999999999 SOL (-1 lamport delta)

    const rawDelta = BigInt(postAmount) - BigInt(preAmount); // -1n
    expect(rawDelta).toBe(-1n);

    const ui = rawToUiAmount(rawDelta, 9);
    expect(ui).toBe(-0.000000001);
  });

  it("keeps the stored checkpoint and writes nothing when a later signature page fails", async () => {
    const getSignaturesForAddress = vi.fn(
      async (cfg, addr, limit, fetchImpl, options?: { before?: string; until?: string }) => {
        if (!options?.before) {
          return [{ signature: "sig-2" }, { signature: "sig-1" }];
        }
        // Backward pagination must resume strictly before the oldest signature
        // of the previous page.
        expect(options.before).toBe("sig-1");
        throw new SolanaRpcError(
          "rate_limited",
          "RPC getSignaturesForAddress was rate limited.",
          429,
        );
      },
    );
    const getTransaction = vi.fn(async (_cfg, sig: string) => makeFakeTx(sig));

    const services: SyncServices = {
      readRpcConfig: () => config,
      getSignaturesForAddress,
      getTransaction,
      readTelegramConfig: () => null,
      sendTelegramMessage: (async () => ({ ok: false, error: "disabled" })) as any,
    };

    let walletUpdates = 0;
    let activityUpserts = 0;
    const mockClient: any = {
      from: (table: string) => {
        if (table === "tracked_wallets") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: WALLET_ID,
                    address: ADDRESS,
                    is_paused: false,
                    checkpoint_signature: "checkpoint-old",
                  },
                  error: null,
                }),
              }),
            }),
            update: () => {
              walletUpdates++;
              return {
                eq: () => ({
                  eq: () => ({
                    select: async () => ({ data: [{ id: WALLET_ID }], error: null }),
                  }),
                }),
              };
            },
          };
        }
        if (table === "wallet_activity") {
          return {
            upsert: () => {
              activityUpserts++;
              return { select: async () => ({ data: [], error: null }) };
            },
          };
        }
        return {};
      },
    };

    const result = await runSync(
      { walletId: WALLET_ID, userId: USER_ID, limit: 2, supabase: mockClient },
      services,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("rate_limited");
    expect(getSignaturesForAddress).toHaveBeenCalledTimes(2);
    expect(getTransaction).not.toHaveBeenCalled();
    // A mid-pagination failure must not persist a partial page or move the
    // checkpoint: the wallet is retried from the same stored boundary.
    expect(walletUpdates).toBe(0);
    expect(activityUpserts).toBe(0);
  });
});
