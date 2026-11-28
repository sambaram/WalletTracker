import { describe, expect, it } from "vitest";
import {
  executeScheduledMonitoringRun,
  type CronWorkerDb,
  type CronWalletItem,
} from "./cron-worker.server";
import type { SyncResult } from "./activity.types";
import type { SyncServices } from "./activity.server";
import { SolanaRpcError, type RpcConfig } from "./solana-rpc.server";

describe("Scheduled monitoring run execution", () => {
  it("processes active wallets, bounds limit, and collects summary stats", async () => {
    const mockWallets: CronWalletItem[] = [
      {
        id: "wallet-1",
        user_id: "user-1",
        address: "SolanaAddress11111111111111111111111111111",
        label: "Alpha",
        is_paused: false,
        checkpoint_signature: null,
      },
      {
        id: "wallet-2",
        user_id: "user-2",
        address: "SolanaAddress22222222222222222222222222222",
        label: "Beta",
        is_paused: false,
        checkpoint_signature: "sig123",
      },
    ];

    const mockDb: CronWorkerDb = {
      async getActiveTrackedWallets(limit) {
        return { wallets: mockWallets.slice(0, limit), error: null };
      },
      createScopedWalletClient() {
        return {
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "wallet-1",
                    address: "SolanaAddress11111111111111111111111111111",
                    label: "Alpha",
                    is_paused: false,
                    checkpoint_signature: null,
                  },
                  error: null,
                }),
              }),
            }),
            upsert: () => ({
              select: async () => ({
                data: [{ id: "act-1" }],
                error: null,
              }),
            }),
            update: () => ({
              eq: () => ({
                eq: () => ({
                  select: async () => ({ data: [{ id: "wallet-1" }], error: null }),
                }),
              }),
            }),
          }),
        };
      },
    };

    const mockSyncServices = {
      readRpcConfig: () => ({ url: "https://mock.solana.rpc" }),
      getSignaturesForAddress: async () => [
        { signature: "sig-new-1", slot: 100, block_time: "2026-10-25T12:00:00Z", err: null },
      ],
      getTransaction: async () => ({
        signature: "sig-new-1",
        slot: 100,
        block_time: "2026-10-25T12:00:00Z",
        err: null,
        fee_lamports: 5000,
        meta: null,
      }),
    };

    const summary = await executeScheduledMonitoringRun(
      { limit: 10 },
      {
        cronDb: mockDb,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        syncServices: mockSyncServices as any,
      },
    );

    expect(summary.walletsAttempted).toBe(2);
    expect(summary.walletsSucceeded).toBe(2);
    expect(summary.walletsFailed).toBe(0);
    expect(summary.totalInserted).toBeGreaterThanOrEqual(0);
  });

  it("ensures a failure on one wallet does not halt execution of subsequent wallets", async () => {
    let callCount = 0;
    const mockWallets: CronWalletItem[] = [
      {
        id: "wallet-fail",
        user_id: "user-1",
        address: "BadAddress",
        label: "Faulty",
        is_paused: false,
        checkpoint_signature: null,
      },
      {
        id: "wallet-success",
        user_id: "user-2",
        address: "GoodAddress",
        label: "Healthy",
        is_paused: false,
        checkpoint_signature: null,
      },
    ];

    const mockDb: CronWorkerDb = {
      async getActiveTrackedWallets() {
        return { wallets: mockWallets, error: null };
      },
      createScopedWalletClient() {
        return {
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => {
                  callCount++;
                  if (callCount === 1) {
                    return { data: null, error: { code: "PGRST116" } }; // Fail first wallet
                  }
                  return {
                    data: {
                      id: "wallet-success",
                      address: "GoodAddress",
                      label: "Healthy",
                      is_paused: false,
                      checkpoint_signature: null,
                    },
                    error: null,
                  };
                },
              }),
            }),
            update: () => ({
              eq: () => ({
                eq: () => ({
                  select: async () => ({ data: [{ id: "wallet-success" }], error: null }),
                }),
              }),
            }),
          }),
        };
      },
    };

    const mockSyncServices = {
      readRpcConfig: () => ({ url: "https://mock.solana.rpc" }),
      getSignaturesForAddress: async () => [],
      getTransaction: async () => null,
    };

    const summary = await executeScheduledMonitoringRun(
      { limit: 10 },
      {
        cronDb: mockDb,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        syncServices: mockSyncServices as any,
      },
    );

    expect(summary.walletsAttempted).toBe(2);
    expect(summary.walletsFailed).toBe(1);
    expect(summary.walletsSucceeded).toBe(1);
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0]?.walletId).toBe("wallet-fail");
  });

  it("isolates an RPC failure per wallet: A keeps its checkpoint, B proceeds and advances", async () => {
    const config: RpcConfig = {
      url: "https://rpc.example.com",
      host: "rpc.example.com",
      timeoutMs: 1000,
    };
    const wallets: CronWalletItem[] = [
      {
        id: "wallet-a",
        user_id: "user-a",
        address: "AddressA",
        label: "Failing",
        is_paused: false,
        checkpoint_signature: "checkpoint-a",
      },
      {
        id: "wallet-b",
        user_id: "user-b",
        address: "AddressB",
        label: "Healthy",
        is_paused: false,
        checkpoint_signature: null,
      },
    ];

    const updates: Record<string, Record<string, unknown>> = {};
    const upserts: Record<string, number> = {};

    const mockDb: CronWorkerDb = {
      async getActiveTrackedWallets() {
        return { wallets, error: null };
      },
      createScopedWalletClient(userId: string) {
        const wallet = wallets.find((candidate) => candidate.user_id === userId)!;
        return {
          from(table: string) {
            if (table === "tracked_wallets") {
              return {
                select: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({ data: wallet, error: null }),
                  }),
                }),
                update: (patch: Record<string, unknown>) => {
                  updates[wallet.id] = patch;
                  return {
                    eq: () => ({
                      eq: () => ({
                        select: async () => ({ data: [{ id: wallet.id }], error: null }),
                      }),
                    }),
                  };
                },
              };
            }
            if (table === "wallet_activity") {
              return {
                upsert: (rows: unknown[]) => {
                  upserts[wallet.id] = rows.length;
                  return {
                    select: async () => ({
                      data: rows.map((_, index) => ({ id: `${wallet.id}-${index}` })),
                      error: null,
                    }),
                  };
                },
              };
            }
            return {};
          },
        };
      },
    };

    const syncServices = {
      readRpcConfig: () => config,
      getSignaturesForAddress: async (_config: RpcConfig, address: string) => {
        if (address === "AddressA") {
          throw new SolanaRpcError(
            "rate_limited",
            "RPC getSignaturesForAddress was rate limited.",
            429,
          );
        }
        return [{ signature: "sig-b", slot: 1 }];
      },
      getTransaction: async () => ({
        slot: 1,
        blockTime: 1_700_000_000,
        meta: { err: null, fee: 5000 },
      }),
      readTelegramConfig: () => null,
      sendTelegramMessage: async () => ({ ok: false, error: "disabled" }),
      processOutboxAlerts: async () => ({
        enqueued: 0,
        sent: 0,
        skipped: true,
        reason: "user_not_linked",
      }),
      outboxDb: {} as never,
    } as unknown as SyncServices;

    const summary = await executeScheduledMonitoringRun(
      { limit: 10 },
      { cronDb: mockDb, syncServices },
    );

    expect(summary.walletsAttempted).toBe(2);
    expect(summary.walletsFailed).toBe(1);
    expect(summary.walletsSucceeded).toBe(1);
    expect(summary.errors).toEqual([
      expect.objectContaining({ walletId: "wallet-a", address: "AddressA" }),
    ]);

    // Wallet A: the RPC failure aborted the sync before any write, so its
    // stored checkpoint is untouched and the same range is retried later.
    expect(updates["wallet-a"]).toBeUndefined();
    expect(upserts["wallet-a"]).toBeUndefined();

    // Wallet B: unaffected, committed its activity and advanced its checkpoint.
    expect(upserts["wallet-b"]).toBe(1);
    expect(updates["wallet-b"]).toMatchObject({
      checkpoint_signature: "sig-b",
      sync_status: "ok",
    });
  });

  it("clamps and bounds requested batch limit within 1 to 50", async () => {
    let queriedLimit = 0;
    const mockDb: CronWorkerDb = {
      async getActiveTrackedWallets(limit) {
        queriedLimit = limit;
        return { wallets: [], error: null };
      },
      createScopedWalletClient() {
        return {};
      },
    };

    // Requested 100 should clamp to 50
    await executeScheduledMonitoringRun({ limit: 100 }, { cronDb: mockDb });
    expect(queriedLimit).toBe(50);

    // Requested -5 should clamp to 1
    await executeScheduledMonitoringRun({ limit: -5 }, { cronDb: mockDb });
    expect(queriedLimit).toBe(1);
  });
});
