import { describe, expect, it } from "vitest";
import {
  executeScheduledMonitoringRun,
  type CronWorkerDb,
  type CronWalletItem,
} from "./cron-worker.server";
import type { SyncResult } from "./activity.functions";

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
