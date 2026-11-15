import { describe, expect, it } from "vitest";
import { createCronWorkerDb } from "./cron-worker.server";

/**
 * Regression tests for cron wallet-selection FAIRNESS.
 *
 * HISTORICAL BUG: the worker ordered by `checkpoint_at`, a column written only
 * when a wallet is inserted and never advanced by a sync. The same
 * earliest-created wallets were therefore selected on every run, and once the
 * active wallet count exceeded the batch limit every other wallet was silently
 * never monitored. Pro tier allows 25 wallets; the default batch is 10, so a
 * single paying customer could exceed it alone.
 *
 * These tests assert the fix: ordering follows the column a sync actually
 * updates (`last_synced_at`), so the queue rotates.
 */

type FakeRow = {
  id: string;
  user_id: string;
  address: string;
  label: string | null;
  is_paused: boolean;
  checkpoint_signature: string | null;
  last_synced_at: string | null;
};

/**
 * Minimal in-memory stand-in for the Supabase builder chain used by
 * getActiveTrackedWallets: .from().select().eq().order().limit()
 */
type FakeBuilder = {
  from: () => FakeBuilder;
  select: () => FakeBuilder;
  eq: (col: string, val: unknown) => FakeBuilder;
  order: (col: keyof FakeRow, opts?: { ascending?: boolean; nullsFirst?: boolean }) => FakeBuilder;
  limit: (n: number) => Promise<{ data: FakeRow[]; error: null }>;
};

function makeFakeSupabase(rows: FakeRow[]): FakeBuilder {
  let pausedFilter: unknown = undefined;
  let orderColumn: keyof FakeRow | null = null;
  let ascending = true;
  let nullsFirst = false;

  const builder: FakeBuilder = {
    from: () => builder,
    select: () => builder,
    eq: (col: string, val: unknown) => {
      if (col === "is_paused") pausedFilter = val;
      return builder;
    },
    order: (col: keyof FakeRow, opts?: { ascending?: boolean; nullsFirst?: boolean }) => {
      orderColumn = col;
      ascending = opts?.ascending ?? true;
      nullsFirst = opts?.nullsFirst ?? false;
      return builder;
    },
    limit: (n: number) => {
      let working = rows.slice();
      if (pausedFilter !== undefined) {
        working = working.filter((r) => r.is_paused === pausedFilter);
      }

      const col = orderColumn;
      if (col) {
        working.sort((a, b) => {
          const av = a[col];
          const bv = b[col];
          if (av === null && bv === null) return 0;
          if (av === null) return nullsFirst ? -1 : 1;
          if (bv === null) return nullsFirst ? 1 : -1;
          const cmp = String(av) < String(bv) ? -1 : String(av) > String(bv) ? 1 : 0;
          return ascending ? cmp : -cmp;
        });
      }

      return Promise.resolve({ data: working.slice(0, n), error: null });
    },
  };

  return builder;
}

function wallet(i: number, overrides: Partial<FakeRow> = {}): FakeRow {
  const suffix = String(i).padStart(3, "0");
  return {
    id: `wallet-${suffix}`,
    user_id: `user-${suffix}`,
    address: `Wa11et${suffix}${"x".repeat(38)}`.slice(0, 44),
    label: null,
    is_paused: false,
    checkpoint_signature: null,
    last_synced_at: null,
    ...overrides,
  };
}

describe("Cron wallet selection fairness", () => {
  it("orders by last_synced_at, not the never-advanced checkpoint_at", async () => {
    let captured: string | null = null;

    const probe = {
      from: () => probe,
      select: () => probe,
      eq: () => probe,
      order: (column: string) => {
        captured = column;
        return probe;
      },
      limit: () => Promise.resolve({ data: [], error: null }),
    };

    const db = createCronWorkerDb(probe);
    await db.getActiveTrackedWallets(10);

    expect(captured).toBe("last_synced_at");
    // The specific historical defect:
    expect(captured).not.toBe("checkpoint_at");
  });

  it("rotates through all wallets when the count exceeds the batch limit", async () => {
    const TOTAL = 25;
    const BATCH = 10;

    const rows: FakeRow[] = Array.from({ length: TOTAL }, (_, i) => wallet(i));
    const db = createCronWorkerDb(makeFakeSupabase(rows));

    const seen = new Set<string>();
    let tick = 0;

    // Simulate ceil(25 / 10) = 3 scheduled runs. After each run the processed
    // wallets are marked synced "now" so they fall to the back of the queue,
    // which is exactly what runSync does via its last_synced_at patch.
    const runsNeeded = Math.ceil(TOTAL / BATCH);
    for (let run = 0; run < runsNeeded; run++) {
      const { wallets } = await db.getActiveTrackedWallets(BATCH);
      expect(wallets.length).toBeGreaterThan(0);

      for (const w of wallets) {
        seen.add(w.id);
        const row = rows.find((r) => r.id === w.id)!;
        tick += 1;
        row.last_synced_at = new Date(Date.UTC(2026, 0, 1, 0, tick)).toISOString();
      }
    }

    // Every wallet must have been monitored at least once.
    expect(seen.size).toBe(TOTAL);
  });

  it("prioritises a never-synced wallet over one attempted long ago", async () => {
    const rows: FakeRow[] = [
      wallet(1, { last_synced_at: "2026-01-01T00:00:00.000Z" }),
      wallet(2, { last_synced_at: null }),
    ];

    const db = createCronWorkerDb(makeFakeSupabase(rows));
    const { wallets } = await db.getActiveTrackedWallets(1);

    expect(wallets).toHaveLength(1);
    expect(wallets[0]?.id).toBe("wallet-002");
  });

  it("advances the queue even when a wallet's sync FAILS", async () => {
    // A wallet that keeps erroring must not monopolise the front of the queue.
    // runSync writes last_synced_at unconditionally, so this models that.
    const rows: FakeRow[] = [
      wallet(1, { last_synced_at: null }),
      wallet(2, { last_synced_at: null }),
    ];

    const db = createCronWorkerDb(makeFakeSupabase(rows));

    const first = await db.getActiveTrackedWallets(1);
    expect(first.wallets[0]?.id).toBe("wallet-001");

    // The run failed, but the attempt timestamp still moved forward.
    rows[0]!.last_synced_at = "2026-02-01T00:00:00.000Z";

    const second = await db.getActiveTrackedWallets(1);
    expect(second.wallets[0]?.id).toBe("wallet-002");
  });

  it("still excludes paused wallets", async () => {
    const rows: FakeRow[] = [wallet(1, { is_paused: true }), wallet(2, { is_paused: false })];

    const db = createCronWorkerDb(makeFakeSupabase(rows));
    const { wallets } = await db.getActiveTrackedWallets(10);

    expect(wallets.map((w) => w.id)).toEqual(["wallet-002"]);
  });
});
