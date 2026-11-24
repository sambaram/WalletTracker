import { describe, expect, it } from "vitest";
import {
  CURATED_WALLET_REFRESH_LIMIT,
  createCronWorkerDb,
  executeScheduledMonitoringRun,
  type CronWalletItem,
  type CronWorkerDb,
} from "./cron-worker.server";
import { CURATED_WALLET_OWNER_ID, CURATED_WALLET_TAG } from "./curated-wallets";

/**
 * Regression tests for the curated-catalog priority phase.
 *
 * WHY THIS EXISTS: the public whale feed is a launch surface. Before the
 * priority phase, the five catalog wallets competed with every user wallet in
 * the round-robin fairness queue, so at launch scale they could go hours
 * without a sync and the demo would look dead. These tests pin the properties
 * that keep the feed fresh WITHOUT weakening the fair batch:
 *
 *   1. The catalog query is scoped to the reserved system owner AND the
 *      `curated` tag, so a user cannot buy priority by tagging their own wallet.
 *   2. Catalog wallets are synced before the fair batch.
 *   3. A catalog wallet that also appears in the fair batch is synced ONCE.
 *   4. A catalog-query failure does not stop the paid user batch.
 *   5. A fair-batch failure does not stop the catalog refresh.
 */

type FakeRow = {
  id: string;
  user_id: string;
  address: string;
  label: string | null;
  is_paused: boolean;
  checkpoint_signature: string | null;
  tags: string[];
};

type QueryRecorder = {
  eqs: [string, unknown][];
  contains: [string, unknown[]][];
  limits: number[];
};

/**
 * Minimal in-memory stand-in for the Supabase builder chain used by
 * getCuratedTrackedWallets: .from().select().eq().eq().contains().order().limit()
 */
function makeCuratedProbe(rows: FakeRow[], recorder: QueryRecorder) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const builder: any = {
    from: () => builder,
    select: () => builder,
    eq: (col: string, val: unknown) => {
      recorder.eqs.push([col, val]);
      return builder;
    },
    contains: (col: string, val: unknown[]) => {
      recorder.contains.push([col, val]);
      return builder;
    },
    order: () => builder,
    limit: async (n: number) => {
      recorder.limits.push(n);
      const eqFilters = new Map(recorder.eqs);
      const containsFilters = recorder.contains;
      const working = rows.filter((row) => {
        if (eqFilters.has("user_id") && row.user_id !== eqFilters.get("user_id")) return false;
        if (eqFilters.has("is_paused") && row.is_paused !== eqFilters.get("is_paused"))
          return false;
        return containsFilters.every(([col, values]) => {
          const actual = (row as unknown as Record<string, unknown>)[col];
          return Array.isArray(actual) && values.every((v) => actual.includes(v));
        });
      });
      return { data: working.slice(0, n), error: null };
    },
  };
  return builder;
}

function wallet(
  id: string,
  userId: string,
  overrides: Partial<CronWalletItem> = {},
): CronWalletItem {
  return {
    id,
    user_id: userId,
    address: id.padEnd(32, "1").slice(0, 32),
    label: null,
    is_paused: false,
    checkpoint_signature: null,
    ...overrides,
  };
}

const noSignaturesServices = {
  readRpcConfig: () => ({ url: "https://mock.solana.rpc", host: "mock.solana.rpc" }),
  getSignaturesForAddress: async () => [],
  getTransaction: async () => null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

/** Scoped admin client that satisfies runSync's read + marker-write calls. */
function makeScopedClient(
  walletForUser: (userId: string) => CronWalletItem | undefined,
  calls: string[],
) {
  return (userId: string) => {
    calls.push(userId);
    const target = walletForUser(userId);
    return {
      from: (table: string) => {
        if (table === "tracked_wallets") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: target ?? null, error: null }),
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                eq: () => ({
                  select: async () => ({ data: target ? [{ id: target.id }] : [], error: null }),
                }),
              }),
            }),
          };
        }
        return {
          upsert: () => ({ select: async () => ({ data: [], error: null }) }),
        };
      },
    };
  };
}

describe("getCuratedTrackedWallets query contract", () => {
  it("scopes to the reserved owner AND the curated tag, with a bounded limit", async () => {
    const recorder: QueryRecorder = { eqs: [], contains: [], limits: [] };
    const rows: FakeRow[] = [
      {
        id: "c1",
        user_id: CURATED_WALLET_OWNER_ID,
        address: "2MxsByU3X5gMaqwaNZYUZnHFTpB6yCMfUxxCoeWvWQ8J",
        label: "Smart Money 01",
        is_paused: false,
        checkpoint_signature: null,
        tags: ["curated", "whale"],
      },
      {
        id: "u1",
        user_id: "11111111-1111-4111-8111-111111111111",
        address: "FZU5bqYanpBuBzGDHshQL9rZb8PYS45tyP9q44eQpGsK",
        label: "User wallet",
        is_paused: false,
        checkpoint_signature: null,
        tags: ["curated"], // must NOT be selected: wrong owner
      },
    ];

    const db = createCronWorkerDb(makeCuratedProbe(rows, recorder));
    const { wallets } = await db.getCuratedTrackedWallets!();

    expect(recorder.eqs).toContainEqual(["user_id", CURATED_WALLET_OWNER_ID]);
    expect(recorder.eqs).toContainEqual(["is_paused", false]);
    expect(recorder.contains).toContainEqual(["tags", [CURATED_WALLET_TAG]]);
    expect(recorder.limits).toEqual([CURATED_WALLET_REFRESH_LIMIT]);

    // Only the system-owned row survives the filter.
    expect(wallets.map((w) => w.id)).toEqual(["c1"]);
    expect(wallets[0]?.label).toBe("Smart Money 01");
  });
});

describe("executeScheduledMonitoringRun curated priority phase", () => {
  it("syncs curated wallets before the fair batch and never twice", async () => {
    const curated = wallet("curated-1", CURATED_WALLET_OWNER_ID);
    const user = wallet("user-1", "11111111-1111-4111-8111-111111111111");
    const byId = new Map([curated, user].map((w) => [w.user_id, w]));
    const calls: string[] = [];

    const db: CronWorkerDb = {
      getActiveTrackedWallets: async () => ({
        // The catalog wallet also shows up in the fair batch (e.g. it needed a
        // sync when the fairness query ran). It must not be synced twice.
        wallets: [curated, user],
        error: null,
      }),
      getCuratedTrackedWallets: async () => ({ wallets: [curated], error: null }),
      createScopedWalletClient: makeScopedClient((userId) => byId.get(userId), calls),
    };

    const summary = await executeScheduledMonitoringRun(
      { limit: 10 },
      { cronDb: db, syncServices: noSignaturesServices },
    );

    // Curated owner first, then the user wallet; the duplicate curated row was
    // deduplicated so exactly one scoped client was created per wallet.
    expect(calls).toEqual([CURATED_WALLET_OWNER_ID, user.user_id]);

    expect(summary.walletsAttempted).toBe(2);
    expect(summary.walletsSucceeded).toBe(2);
    expect(summary.walletsFailed).toBe(0);
    expect(summary.curatedWalletsAttempted).toBe(1);
    expect(summary.curatedWalletsSucceeded).toBe(1);
  });

  it("keeps the paid batch running when the catalog query fails", async () => {
    const user = wallet("user-1", "11111111-1111-4111-8111-111111111111");
    const calls: string[] = [];

    const db: CronWorkerDb = {
      getActiveTrackedWallets: async () => ({ wallets: [user], error: null }),
      getCuratedTrackedWallets: async () => ({
        wallets: [],
        error: { code: "PGRST205" },
      }),
      createScopedWalletClient: makeScopedClient(() => user, calls),
    };

    const summary = await executeScheduledMonitoringRun(
      { limit: 10 },
      { cronDb: db, syncServices: noSignaturesServices },
    );

    expect(calls).toEqual([user.user_id]);
    expect(summary.walletsSucceeded).toBe(1);
    expect(summary.curatedWalletsAttempted).toBe(0);
    expect(summary.errors).toEqual([
      expect.objectContaining({ walletId: "curated", address: "all" }),
    ]);
  });

  it("keeps the catalog refresh running when the fair-batch query fails", async () => {
    const curated = wallet("curated-1", CURATED_WALLET_OWNER_ID);
    const calls: string[] = [];

    const db: CronWorkerDb = {
      getActiveTrackedWallets: async () => ({ wallets: [], error: { code: "57014" } }),
      getCuratedTrackedWallets: async () => ({ wallets: [curated], error: null }),
      createScopedWalletClient: makeScopedClient(() => curated, calls),
    };

    const summary = await executeScheduledMonitoringRun(
      { limit: 10 },
      { cronDb: db, syncServices: noSignaturesServices },
    );

    expect(calls).toEqual([CURATED_WALLET_OWNER_ID]);
    expect(summary.walletsSucceeded).toBe(1);
    expect(summary.curatedWalletsSucceeded).toBe(1);
    expect(summary.errors).toEqual([expect.objectContaining({ walletId: "all", address: "all" })]);
  });

  it("stays backward compatible when the db has no curated source", async () => {
    const user = wallet("user-1", "11111111-1111-4111-8111-111111111111");
    const calls: string[] = [];

    const db: CronWorkerDb = {
      getActiveTrackedWallets: async () => ({ wallets: [user], error: null }),
      createScopedWalletClient: makeScopedClient(() => user, calls),
    };

    const summary = await executeScheduledMonitoringRun(
      { limit: 10 },
      { cronDb: db, syncServices: noSignaturesServices },
    );

    expect(calls).toEqual([user.user_id]);
    expect(summary.walletsAttempted).toBe(1);
    expect(summary.curatedWalletsAttempted).toBe(0);
    expect(summary.curatedWalletsSucceeded).toBe(0);
  });
});
