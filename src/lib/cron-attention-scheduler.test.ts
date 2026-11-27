import { describe, expect, it, vi } from "vitest";
import {
  createCronWorkerDb,
  executeScheduledMonitoringRun,
  type CronWalletItem,
  type CronWorkerDb,
} from "./cron-worker.server";
import { SolanaRpcError, type RpcConfig } from "./solana-rpc.server";
import type { SyncServices } from "./activity.functions";

const WALLET: CronWalletItem = {
  id: "wallet-1",
  user_id: "user-1",
  address: "So11111111111111111111111111111111111111112",
  label: null,
  is_paused: false,
  checkpoint_signature: null,
  idle_streak: 2,
};

const CONFIG: RpcConfig = {
  url: "https://rpc.invalid",
  host: "rpc.invalid",
  timeoutMs: 50,
};

/**
 * Minimal scoped client for runSync: wallet lookup, marker update, activity
 * upsert. No activity is produced unless the test says so.
 */
function makeScopedClient(
  options: { activityRows?: Array<{ id: string; signature: string }> } = {},
) {
  return {
    from(table: string) {
      return {
        select(_columns: string) {
          return {
            eq(_column: string, _value: string) {
              return {
                maybeSingle: async () => ({
                  data: {
                    id: WALLET.id,
                    user_id: WALLET.user_id,
                    address: WALLET.address,
                    label: null,
                    is_paused: false,
                    checkpoint_signature: null,
                  },
                  error: null,
                }),
              };
            },
          };
        },
        update(_patch: Record<string, unknown>) {
          const chain = {
            eq(_column: string, _value: string) {
              return chain;
            },
            async select(_columns: string) {
              return { data: [{ id: WALLET.id }], error: null };
            },
          };
          return chain;
        },
        upsert(_rows: unknown) {
          return {
            select: async () => ({
              data: table === "wallet_activity" ? (options.activityRows ?? []) : [],
              error: null,
            }),
          };
        },
      };
    },
  };
}

function makeServices(overrides: Partial<SyncServices> = {}): SyncServices {
  return {
    readRpcConfig: vi.fn(() => CONFIG),
    getSignaturesForAddress: vi.fn(async () => []),
    getTransaction: vi.fn(async () => null),
    ...overrides,
  };
}

describe("createCronWorkerDb - attention due filter", () => {
  it("selects backoff columns and applies the due filter", async () => {
    let selected = "";
    let dueFilter = "";

    const row = {
      ...WALLET,
      checkpoint_signature: null,
      idle_streak: 3,
      next_sync_at: null,
    };

    const probe = {
      from: () => probe,
      select: (columns: string) => {
        selected = columns;
        return probe;
      },
      eq: () => probe,
      or: (filter: string) => {
        dueFilter = filter;
        return probe;
      },
      order: () => probe,
      limit: async () => ({ data: [row], error: null }),
    };

    const db = createCronWorkerDb(probe);
    const result = await db.getActiveTrackedWallets(10);

    expect(selected).toContain("idle_streak");
    expect(selected).toContain("next_sync_at");
    expect(dueFilter).toContain("next_sync_at.is.null");
    expect(dueFilter).toContain("next_sync_at.lte");
    expect(result.scheduling_enabled).toBe(true);
    expect(result.wallets[0]).toMatchObject({ idle_streak: 3, next_sync_at: null });
  });

  it("falls back to the legacy query when migration 0021 is absent", async () => {
    let limitCalls = 0;
    let lastSelected = "";
    let orCalls = 0;

    const probe = {
      from: () => probe,
      select: (columns: string) => {
        lastSelected = columns;
        return probe;
      },
      eq: () => probe,
      or: () => {
        orCalls += 1;
        return probe;
      },
      order: () => probe,
      limit: async () => {
        limitCalls += 1;
        if (limitCalls === 1) {
          return {
            data: null,
            error: { code: "42703", message: "column idle_streak does not exist" },
          };
        }
        return { data: [{ ...WALLET, idle_streak: undefined }], error: null };
      },
    };

    const db = createCronWorkerDb(probe);
    const result = await db.getActiveTrackedWallets(10);

    expect(limitCalls).toBe(2);
    expect(orCalls).toBe(1); // only the first (scheduling) attempt used .or
    expect(lastSelected).not.toContain("idle_streak");
    expect(result.scheduling_enabled).toBe(false);
    expect(result.wallets).toHaveLength(1);
  });
});

describe("executeScheduledMonitoringRun - attention backoff", () => {
  it("defers idle wallets, records the saving, and persists the next check", async () => {
    const pollUpdates: Array<Record<string, unknown>> = [];
    const db: CronWorkerDb = {
      getActiveTrackedWallets: async () => ({
        wallets: [WALLET],
        error: null,
        scheduling_enabled: true,
      }),
      createScopedWalletClient: () => makeScopedClient(),
      updateWalletPollState: async (_walletId, patch) => {
        pollUpdates.push(patch as Record<string, unknown>);
        return { error: null };
      },
      countDeferredWallets: async () => 7,
    };

    const nowBefore = Date.now();
    const summary = await executeScheduledMonitoringRun(
      {},
      { cronDb: db, syncServices: makeServices() },
    );

    expect(summary.walletsDeferred).toBe(7);
    expect(summary.schedulingEnabled).toBe(true);
    expect(summary.walletsSucceeded).toBe(1);
    expect(pollUpdates).toHaveLength(1);
    expect(pollUpdates[0]?.["idle_streak"]).toBe(3); // previous 2 + one idle observation
    const nextSyncAt = Date.parse(String(pollUpdates[0]?.["next_sync_at"]));
    expect(nextSyncAt).toBeGreaterThan(nowBefore);
    expect(pollUpdates[0]).not.toHaveProperty("last_activity_at");
  });

  it("does not escalate the streak on a failed observation", async () => {
    const pollUpdates: Array<Record<string, unknown>> = [];
    const db: CronWorkerDb = {
      getActiveTrackedWallets: async () => ({
        wallets: [WALLET],
        error: null,
        scheduling_enabled: true,
      }),
      createScopedWalletClient: () => makeScopedClient(),
      updateWalletPollState: async (_walletId, patch) => {
        pollUpdates.push(patch as Record<string, unknown>);
        return { error: null };
      },
    };

    const summary = await executeScheduledMonitoringRun(
      {},
      {
        cronDb: db,
        syncServices: makeServices({
          getSignaturesForAddress: vi.fn(async () => {
            throw new SolanaRpcError("rate_limited", "slow down", 429);
          }),
        }),
      },
    );

    expect(summary.walletsFailed).toBe(1);
    expect(pollUpdates).toHaveLength(1);
    expect(pollUpdates[0]?.["idle_streak"]).toBe(2); // unchanged
  });

  it("resets the streak and stamps last_activity_at when activity is observed", async () => {
    const pollUpdates: Array<Record<string, unknown>> = [];
    const db: CronWorkerDb = {
      getActiveTrackedWallets: async () => ({
        wallets: [{ ...WALLET, idle_streak: 4 }],
        error: null,
        scheduling_enabled: true,
      }),
      createScopedWalletClient: () =>
        makeScopedClient({ activityRows: [{ id: "act-1", signature: "sig-1" }] }),
      updateWalletPollState: async (_walletId, patch) => {
        pollUpdates.push(patch as Record<string, unknown>);
        return { error: null };
      },
    };

    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => [{ signature: "sig-1" }]),
      getTransaction: vi.fn(async () => ({
        slot: 1,
        blockTime: 1_700_000_000,
        meta: { err: null, fee: 5000 },
      })),
    });

    const summary = await executeScheduledMonitoringRun({}, { cronDb: db, syncServices: services });

    expect(summary.totalInserted).toBe(1);
    expect(pollUpdates[0]?.["idle_streak"]).toBe(0);
    expect(typeof pollUpdates[0]?.["last_activity_at"]).toBe("string");
  });

  it("never applies backoff to curated catalog wallets", async () => {
    const curated = { ...WALLET, id: "curated-1" };
    const pollUpdates: Array<Record<string, unknown>> = [];
    const db: CronWorkerDb = {
      getActiveTrackedWallets: async () => ({
        wallets: [],
        error: null,
        scheduling_enabled: true,
      }),
      getCuratedTrackedWallets: async () => ({ wallets: [curated], error: null }),
      createScopedWalletClient: () => makeScopedClient(),
      updateWalletPollState: async (_walletId, patch) => {
        pollUpdates.push(patch as Record<string, unknown>);
        return { error: null };
      },
    };

    await executeScheduledMonitoringRun({}, { cronDb: db, syncServices: makeServices() });

    expect(pollUpdates).toHaveLength(0);
  });
});
