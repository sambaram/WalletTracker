import { beforeEach, describe, expect, it } from "vitest";
import { recordRpcCall, recordRpcCreditsSaved, resetRpcEconomy } from "./rpc-economy";
import {
  flushRpcEconomyLedger,
  readRpcEconomyLedger,
  readTodayRpcSpend,
  resetRpcEconomyLedgerClock,
} from "./rpc-economy-ledger.server";

type LedgerRow = Record<string, unknown>;

function makeClient(
  options: {
    rows?: LedgerRow[];
    rpcError?: { code?: string; message?: string } | null;
    readError?: { code?: string; message?: string } | null;
  } = {},
) {
  const state = {
    rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
    reads: 0,
  };

  const client = {
    async rpc(fn: string, args: Record<string, unknown>) {
      state.rpcCalls.push({ fn, args });
      return { error: options.rpcError ?? null };
    },
    from(_table: string) {
      return {
        select(_columns: string) {
          return {
            async gte(_column: string, _value: string) {
              state.reads += 1;
              if (options.readError) return { data: null, error: options.readError };
              return { data: options.rows ?? [], error: null };
            },
          };
        },
      };
    },
  };

  return { client: client as never, state };
}

describe("rpc-economy-ledger: flush", () => {
  beforeEach(() => {
    resetRpcEconomy();
    resetRpcEconomyLedgerClock();
  });

  it("sends one atomic batch and drains exactly once", async () => {
    recordRpcCall("getTransaction", "shared");
    recordRpcCreditsSaved("getTransaction", 2, "cache");
    const { client, state } = makeClient();

    await expect(flushRpcEconomyLedger({ client, day: "2026-11-27" })).resolves.toBe(true);

    expect(state.rpcCalls).toHaveLength(1);
    expect(state.rpcCalls[0]?.fn).toBe("rpc_economy_record_batch");
    const entries = state.rpcCalls[0]?.args["p_entries"] as Array<Record<string, unknown>>;
    expect(entries).toHaveLength(2);
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          day: "2026-11-27",
          kind: "spent",
          provider: "shared",
          method: "getTransaction",
          events: 1,
          credits: 1,
        }),
        expect.objectContaining({ kind: "saved", events: 2, credits: 2 }),
      ]),
    );

    // Nothing pending: a second flush is a no-op, not a duplicate.
    await expect(flushRpcEconomyLedger({ client, day: "2026-11-27" })).resolves.toBe(true);
    expect(state.rpcCalls).toHaveLength(1);
  });

  it("returns false when the SQL function is missing without throwing", async () => {
    recordRpcCall("getTransaction");
    const { client } = makeClient({
      rpcError: { code: "PGRST202", message: "Could not find the function" },
    });
    await expect(flushRpcEconomyLedger({ client })).resolves.toBe(false);
  });

  it("never sends a request when nothing is pending", async () => {
    const { client, state } = makeClient();
    await expect(flushRpcEconomyLedger({ client })).resolves.toBe(true);
    expect(state.rpcCalls).toHaveLength(0);
  });
});

describe("rpc-economy-ledger: read", () => {
  const rows = [
    { day: "2026-11-26", kind: "spent", provider: "shared", events: 10, credits: 10 },
    { day: "2026-11-26", kind: "saved", provider: "shared", events: 16, credits: 20 },
    { day: "2026-11-26", kind: "reuse", provider: "shared", events: 5, credits: 5 },
    { day: "2026-11-27", kind: "spent", provider: "dedicated", events: 3, credits: 3 },
  ];

  it("aggregates saved/spent/reuse totals and sorts days ascending", async () => {
    const { client } = makeClient({ rows });
    const report = await readRpcEconomyLedger({ client, days: 7 });

    expect(report.available).toBe(true);
    expect(report.totals).toEqual({
      spentCredits: 13,
      savedCredits: 25,
      savedRatio: 25 / 38,
      reusedObservations: 5,
    });
    expect(report.daily.map((day) => day.day)).toEqual(["2026-11-26", "2026-11-27"]);
    expect(report.daily[0]).toMatchObject({
      spentCredits: 10,
      savedCredits: 25,
      reusedObservations: 5,
      events: 31,
    });
  });

  it("reports unavailable rather than throwing when the table is missing", async () => {
    const { client } = makeClient({
      readError: { code: "PGRST205", message: "Could not find the table" },
    });
    const report = await readRpcEconomyLedger({ client, days: 7 });
    expect(report.available).toBe(false);
    expect(report.totals.savedCredits).toBe(0);
  });

  it("sums only today's spent credits for the treasury guard", async () => {
    const { client } = makeClient({ rows });
    await expect(readTodayRpcSpend({ client, day: "2026-11-27" })).resolves.toBe(3);
    await expect(readTodayRpcSpend({ client, day: "2026-11-25" })).resolves.toBe(0);
  });

  it("returns null (fail-open) when the ledger cannot be read", async () => {
    const { client } = makeClient({
      readError: { code: "42P01", message: "relation does not exist" },
    });
    await expect(readTodayRpcSpend({ client })).resolves.toBeNull();
  });
});
