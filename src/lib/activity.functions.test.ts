import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PostgrestError } from "@supabase/supabase-js";
import type { RpcConfig, SignatureInfo } from "./solana-rpc.server";

// The default (production) services are imported by module load, so they must
// be mocked at module level for the default-path case. Tests inject fake
// services directly; the mocks also guarantee no network is reachable here.
const rpcMocks = vi.hoisted(() => ({
  readRpcConfig: vi.fn(),
  getSignaturesForAddress: vi.fn(),
  getTransaction: vi.fn(),
}));

vi.mock("./solana-rpc.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./solana-rpc.server")>();
  return { ...actual, ...rpcMocks };
});

import {
  ACTIVITY_TABLE,
  CHECKPOINT_SAVE_FAILED_MESSAGE,
  planCheckpointWrite,
} from "./activity.functions";
import { runSync, type SyncClient, type SyncServices } from "./activity.server";
import { SolanaRpcError } from "./solana-rpc.server";
import { observationFromNormalized, type ObservationFact } from "./observation-facts";
import { resetRpcEconomy } from "./rpc-economy";
import type { ActivityIntelligence, NormalizedActivity } from "./solana-activity";

/**
 * Unit tests for the manual wallet-sync checkpoint contract.
 *
 * No database and no network: the RLS client and the Solana RPC calls are
 * fakes. What is asserted is the FLOW - that a failed checkpoint write is
 * surfaced instead of discarded, that inserted activity is never silently
 * lost, and that the rate-limit / dedupe rules are preserved.
 */

const WALLET_ID = "11111111-1111-1111-1111-111111111111";
const USER_ID = "22222222-2222-2222-2222-222222222222";
const ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const config: RpcConfig = { url: "https://rpc.invalid/SECRET", host: "rpc.invalid", timeoutMs: 50 };

/** Newest-first page as the RPC returns it. */
const page = (sigs: string[]): SignatureInfo[] => sigs.map((signature) => ({ signature }));

type WriteCall = {
  table: string;
  kind: "update" | "upsert";
  patch?: Record<string, unknown>;
  filters?: [string, string][];
  rows?: Record<string, unknown>[];
  options?: { onConflict?: string; ignoreDuplicates?: boolean };
};

/** Builds a real-shaped PostgrestError (it is a class with toJSON/name too). */
const pgError = (code: string, message: string) =>
  ({
    name: "PostgrestError",
    message,
    details: "",
    hint: "",
    code,
    toJSON: () => ({ message, details: "", hint: "", code }),
  }) as PostgrestError;

const DB_ERROR = pgError("XX000", "update failed");

/**
 * A fake of the RLS-scoped client. `wait` gates the wallet UPDATE so the
 * concurrent-refresh case is deterministic rather than timing-based.
 */
function makeClient(opts: {
  wallet?: { checkpoint_signature: string | null; is_paused?: boolean } | null;
  updateResult?: { error: PostgrestError | null; rows: number };
  upsert?: (rows: Record<string, unknown>[]) => Promise<{
    data: { id: string; signature?: string | null }[] | null;
    error: PostgrestError | null;
  }>;
  wait?: Promise<void>;
}) {
  const calls: WriteCall[] = [];

  const client = {
    from(table: string) {
      return {
        select(_columns: string) {
          return {
            eq(_column: string, _value: string) {
              return {
                maybeSingle: async () => {
                  if (opts.wallet === null) return { data: null, error: null };
                  return {
                    data: {
                      id: WALLET_ID,
                      address: ADDRESS,
                      is_paused: false,
                      checkpoint_signature: null,
                      ...opts.wallet,
                    },
                    error: null,
                  };
                },
              };
            },
          };
        },
        update(patch: Record<string, unknown>) {
          const call: WriteCall = { table, kind: "update", patch, filters: [] };
          calls.push(call);
          const filters = call.filters!;
          const chain = {
            eq(column: string, value: string) {
              filters.push([column, value]);
              return chain;
            },
            async select(_columns: "id") {
              if (opts.wait) await opts.wait;
              const result = opts.updateResult ?? { error: null, rows: 1 };
              return {
                data: Array.from({ length: result.rows }, () => ({ id: WALLET_ID })),
                error: result.error,
              };
            },
          };
          return chain;
        },
        upsert(
          rows: Record<string, unknown>[],
          options: { onConflict: string; ignoreDuplicates: boolean },
        ) {
          calls.push({ table, kind: "upsert", rows, options });
          const run =
            opts.upsert ??
            (async () => ({
              data: rows.map((r, i) => ({
                id: `id-${i}`,
                signature: typeof r["signature"] === "string" ? r["signature"] : null,
              })),
              error: null,
            }));
          return { select: (_columns: "id") => run(rows) };
        },
      };
    },
  };

  return { client: client as unknown as SyncClient, calls };
}

function makeServices(overrides: Partial<SyncServices> = {}): SyncServices {
  return {
    readRpcConfig: vi.fn(() => config),
    getSignaturesForAddress: vi.fn(async () => page(["sig-a", "sig-b"])),
    getTransaction: vi.fn(async () => ({
      slot: 1,
      blockTime: 1_700_000_000,
      meta: { err: null, fee: 5000 },
    })),
    ...overrides,
  };
}

const run = (client: SyncClient, services: SyncServices = makeServices()) =>
  runSync({ walletId: WALLET_ID, limit: undefined, userId: USER_ID, supabase: client }, services);

const updates = (calls: WriteCall[]) => calls.filter((c) => c.kind === "update");
const upserts = (calls: WriteCall[]) => calls.filter((c) => c.kind === "upsert");

/** The Nth write of a kind, failing the test with a clear message if absent. */
function nth(calls: WriteCall[], kind: WriteCall["kind"], index = 0): WriteCall {
  const call = calls.filter((c) => c.kind === kind)[index];
  if (!call)
    throw new Error(
      `expected ${kind} call #${index + 1}, saw: ${calls.map((c) => c.kind).join(",")}`,
    );
  return call;
}
const firstUpdate = (calls: WriteCall[]) => nth(calls, "update");
const firstUpsert = (calls: WriteCall[]) => nth(calls, "upsert");

beforeEach(() => {
  // Clears call history and implementations created by tests, while keeping
  // the module mocks installed above.
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// ---------------------------------------------------------------------------
// The pure checkpoint rule
// ---------------------------------------------------------------------------

describe("planCheckpointWrite", () => {
  it("advances only on a complete, fully resolved run", () => {
    expect(planCheckpointWrite("sig-b", { stoppedEarly: false, partial: false })).toEqual({
      checkpoint_signature: "sig-b",
    });
  });

  it("omits the key (never writes NULL) when the run stopped early on a rate limit", () => {
    // `null` => the spread writes no key, so the stored checkpoint survives.
    expect(planCheckpointWrite("sig-b", { stoppedEarly: true, partial: true })).toBeNull();
    expect({
      ...planCheckpointWrite("sig-b", { stoppedEarly: true, partial: true }),
    }).not.toHaveProperty("checkpoint_signature");
  });

  it("omits the key when some transactions were unresolved (partial)", () => {
    expect(planCheckpointWrite("sig-b", { stoppedEarly: false, partial: true })).toBeNull();
  });

  it("omits the key when nothing was processed", () => {
    expect(planCheckpointWrite(null, { stoppedEarly: false, partial: false })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Happy path: the checkpoint moves with the activity
// ---------------------------------------------------------------------------

describe("runSync - successful commit", () => {
  it("writes the activity once, scoped by wallet AND user, and advances the checkpoint", async () => {
    const { client, calls } = makeClient({});
    const res = await run(client);

    expect(res).toMatchObject({
      ok: true,
      inserted: 2,
      duplicates: 0,
      partial: false,
      checkpoint_saved: true,
      configured: true,
    });

    const insert = firstUpsert(calls);
    expect(insert.table).toBe(ACTIVITY_TABLE);
    expect(insert.rows).toHaveLength(2);
    expect(insert.rows).toEqual(
      expect.arrayContaining([expect.objectContaining({ wallet_id: WALLET_ID, address: ADDRESS })]),
    );
    // Dedupe contract unchanged: unique (wallet_id, signature) + ignoreDuplicates,
    // so a replayed insert can neither error nor double-write.
    expect(insert.options).toEqual({ onConflict: "wallet_id,signature", ignoreDuplicates: true });
    // user_id is never taken from the client.
    expect(insert.rows?.some((r) => "user_id" in r)).toBe(false);

    const update = firstUpdate(calls);
    expect(update.table).toBe("tracked_wallets");
    // The advance goes to the OLDEST processed signature of this run.
    expect(update.patch).toMatchObject({ checkpoint_signature: "sig-b", sync_status: "ok" });
    expect(update.filters).toEqual([
      ["id", WALLET_ID],
      ["user_id", USER_ID],
    ]);
    // Activity is written before the checkpoint, never after.
    expect(calls.map((c) => c.kind)).toEqual(["upsert", "update"]);
  });
});

// ---------------------------------------------------------------------------
// Requirements 2 + 3: a failed checkpoint write is surfaced, never discarded
// ---------------------------------------------------------------------------

describe("runSync - checkpoint advancement fails after activity committed", () => {
  it("keeps the inserted activity, reports checkpoint_saved=false, and logs the error code", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, calls } = makeClient({ updateResult: { error: DB_ERROR, rows: 0 } });

    const res = await run(client);

    // The activity really was committed and is NOT retracted.
    expect(upserts(calls)).toHaveLength(1);
    // The caller is told the truth: activity saved, checkpoint not.
    expect(res).toMatchObject({ ok: true, inserted: 2, checkpoint_saved: false });
    // No silent discard: the failure is logged with a stable prefix + code.
    const logged = errorSpy.mock.calls.map((c) => c.join(" "));
    expect(
      logged.some(
        (line) => line.includes("syncWalletActivity:checkpoint") && line.includes("XX000"),
      ),
    ).toBe(true);
    // PostgREST error TEXT never reaches the client payload.
    expect(JSON.stringify(res)).not.toContain("update failed");
  });

  it("treats a zero-row update (RLS-filtered) as a failed checkpoint, not a success", async () => {
    const { client, calls } = makeClient({ updateResult: { error: null, rows: 0 } });
    const res = await run(client);

    expect(upserts(calls)).toHaveLength(1);
    expect(res).toMatchObject({ ok: true, checkpoint_saved: false });
  });

  it("does not report a failed marker write as a successful no-op sync", async () => {
    const { client } = makeClient({ updateResult: { error: DB_ERROR, rows: 0 } });
    // No new signatures => the "nothing to insert" path still writes markers.
    const res = await run(
      client,
      makeServices({ getSignaturesForAddress: vi.fn(async () => page([])) }),
    );

    expect(res).toMatchObject({ ok: true, inserted: 0, checkpoint_saved: false });
  });
});

// ---------------------------------------------------------------------------
// Retry behaviour: after a failed advance, the next refresh must re-scan
// ---------------------------------------------------------------------------

describe("runSync - retry after a failed checkpoint write", () => {
  it("re-requests the same range on the next refresh and advances once the write succeeds", async () => {
    const failed = makeClient({ updateResult: { error: DB_ERROR, rows: 0 } });
    const first = await run(failed.client);
    expect(first).toMatchObject({ ok: true, checkpoint_saved: false });

    // Because the stored checkpoint did not move, the next refresh asks for the
    // same page again (the fake wallet still reports a NULL checkpoint).
    const retryServices = makeServices();
    const retry = makeClient({});
    const second = await run(retry.client, retryServices);

    expect(retryServices.getSignaturesForAddress).toHaveBeenCalledTimes(1);
    expect(second).toMatchObject({ ok: true, checkpoint_saved: true });

    expect(firstUpdate(retry.calls).patch).toMatchObject({ checkpoint_signature: "sig-b" });
  });

  it("a replay of the same range is harmless: inserted=0, duplicates counted, same checkpoint", async () => {
    // Simulates a second refresh running while the first is still in flight:
    // the unique constraint discards every row, so the outcome is idempotent.
    const { client } = makeClient({
      upsert: async () => ({ data: [], error: null }), // every row already present
    });

    const res = await run(client);

    expect(res).toMatchObject({ ok: true, inserted: 0, duplicates: 2, checkpoint_saved: true });
  });

  it("starts from the STORED checkpoint, so already-processed activity is not refetched", async () => {
    // Newest-first page: sig-c > sig-b > sig-a. Stored checkpoint is the OLDEST
    // entry, so the two newer ones are the only new activity.
    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig-c", "sig-b", "sig-a"])),
    });
    const { client, calls } = makeClient({ wallet: { checkpoint_signature: "sig-a" } });

    const res = await run(client, services);

    // Exactly two transactions fetched - and the checkpoint itself is not one.
    expect(vi.mocked(services.getTransaction).mock.calls.map((c) => c[1])).toEqual([
      "sig-c",
      "sig-b",
    ]);
    expect(firstUpsert(calls).rows).toHaveLength(2);
    expect(res).toMatchObject({ ok: true, inserted: 2, checkpoint_saved: true });
    // The advance is the oldest newly processed signature.
    expect(firstUpdate(calls).patch).toMatchObject({ checkpoint_signature: "sig-b" });
  });
});

// ---------------------------------------------------------------------------
// Alert-event foundation: which activity ids count as "new this run"
// ---------------------------------------------------------------------------

describe("runSync - inserted activity ids (alert input)", () => {
  it("reports the ids PostgREST returned for the rows this run created", async () => {
    const { client } = makeClient({
      upsert: async (rows) => ({ data: rows.map((_, i) => ({ id: `new-${i}` })), error: null }),
    });

    const res = await run(client);

    expect(res).toMatchObject({ ok: true, inserted: 2, inserted_activity_ids: ["new-0", "new-1"] });
  });

  it("reports ids in the order the database returned them, not the order sent", async () => {
    // PostgREST does not promise to echo the input order; whatever it returns
    // is authoritative, and the flow must not sort or guess.
    const { client } = makeClient({
      upsert: async () => ({ data: [{ id: "zzz" }, { id: "aaa" }], error: null }),
    });

    const res = await run(client);
    expect(res).toMatchObject({ inserted_activity_ids: ["zzz", "aaa"] });
  });

  it("pairs a returned id with its OWN normalized row when an earlier row was a duplicate", async () => {
    // ON CONFLICT DO NOTHING skips duplicates anywhere in the batch. Here the
    // FIRST row already exists, so RETURNING contains only the second row.
    // Position-based pairing would attach the new id to the duplicate's
    // signature and send the wrong alert payload; signature pairing must not.
    const captured: { id: string; signature: string }[] = [];
    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig-new", "sig-dup"])),
    });
    services.processOutboxAlerts = vi.fn(async (params) => {
      for (const item of params.newActivities ?? []) {
        captured.push({ id: item.id, signature: item.signature });
      }
      return { enqueued: 0, sent: 0, skipped: true, reason: "user_not_linked" };
    }) as unknown as NonNullable<SyncServices["processOutboxAlerts"]>;

    const { client } = makeClient({
      upsert: async (rows) => ({
        // Exactly what PostgREST's RETURNING yields when row 0 conflicts:
        // only the inserted row, carrying its own signature.
        data: [{ id: "new-1", signature: String(rows[1]?.["signature"] ?? "") }],
        error: null,
      }),
    });

    const res = await run(client, services);

    expect(res).toMatchObject({ ok: true, inserted: 1, duplicates: 1 });
    expect(captured).toEqual([{ id: "new-1", signature: "sig-dup" }]);
  });

  it("a retried sync reports NO new ids, so it cannot produce duplicate events", async () => {
    const { client } = makeClient({
      upsert: async () => ({ data: [], error: null }), // every row already present
    });

    const res = await run(client);

    expect(res).toMatchObject({ ok: true, inserted: 0, duplicates: 2, inserted_activity_ids: [] });
  });

  it("reports no ids when there is nothing to insert at all", async () => {
    const { client } = makeClient({});
    const res = await run(
      client,
      makeServices({ getSignaturesForAddress: vi.fn(async () => page([])) }),
    );
    expect(res).toMatchObject({ ok: true, inserted: 0, inserted_activity_ids: [] });
  });

  it("still reports ids when the checkpoint write fails (activity is committed)", async () => {
    // The activity rows are real and committed; only the checkpoint is behind.
    // Losing that fact here would silently drop the alerts for those rows.
    const { client } = makeClient({ updateResult: { error: DB_ERROR, rows: 0 } });
    const res = await run(client);

    expect(res).toMatchObject({
      ok: true,
      checkpoint_saved: false,
      inserted_activity_ids: ["id-0", "id-1"],
    });
  });

  it("reports no ids when the insert itself failed", async () => {
    const { client } = makeClient({ upsert: async () => ({ data: null, error: DB_ERROR }) });
    const res = await run(client);

    expect(res.ok).toBe(false);
    // The failure shape has no ids at all - nothing to alert about.
    expect(res).not.toHaveProperty("inserted_activity_ids");
  });

  it("only ever contains ids from the caller's own wallet (no cross-tenant id can appear)", async () => {
    // The ids come from `.select("id")` on an insert already scoped by RLS and
    // by the ownership trigger; the flow never reads them from a request.
    const { client, calls } = makeClient({});
    const res = await run(client);

    expect(res).toMatchObject({ inserted_activity_ids: ["id-0", "id-1"] });
    // The insert that produced them carried no user_id and only this wallet.
    const insert = firstUpsert(calls);
    expect(insert.rows?.every((r) => r["wallet_id"] === WALLET_ID)).toBe(true);
    expect(insert.rows?.some((r) => "user_id" in r)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Guard: opening the flow must not require a network or a real client
// ---------------------------------------------------------------------------

describe("runSync - offline by construction", () => {
  it("never touches the network: no global fetch is issued by the flow", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { client } = makeClient({});

    await run(client);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("passes the module-level RPC services through unchanged on the default path", async () => {
    // The default services object is built from the imported (mocked) functions,
    // so an unmocked import would show up as a real function here.
    rpcMocks.readRpcConfig.mockReturnValue(config);
    rpcMocks.getSignaturesForAddress.mockResolvedValue(page([]));
    const { client } = makeClient({});

    const res = await runSync({
      walletId: WALLET_ID,
      limit: undefined,
      userId: USER_ID,
      supabase: client,
    });

    expect(rpcMocks.readRpcConfig).toHaveBeenCalled();
    expect(rpcMocks.getSignaturesForAddress).toHaveBeenCalledWith(config, ADDRESS, 25);
    expect(rpcMocks.getTransaction).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: true, inserted: 0 });
  });
});

// ---------------------------------------------------------------------------
// Requirement 4: existing stop rules are preserved
// ---------------------------------------------------------------------------

describe("runSync - rate-limit stop is preserved", () => {
  it("stops fetching on a rate limit, keeps what it has, and does NOT move the checkpoint", async () => {
    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig-a", "sig-b", "sig-c"])),
      getTransaction: vi
        .fn()
        .mockResolvedValueOnce({ slot: 1, blockTime: 1_700_000_000, meta: { err: null, fee: 1 } })
        .mockRejectedValueOnce(new SolanaRpcError("rate_limited", "429")),
    });
    const { client, calls } = makeClient({});

    const res = await run(client, services);

    expect(res).toMatchObject({ ok: true, partial: true, checkpoint_saved: true });
    // Stopped at the first rate limit: sig-c is never requested.
    expect(services.getTransaction).toHaveBeenCalledTimes(2);
    // The one row we did resolve is still persisted.
    expect(firstUpsert(calls).rows).toHaveLength(1);

    // The checkpoint must not move over activity we never processed, and the
    // key must be absent rather than explicitly NULL.
    const update = firstUpdate(calls);
    expect(update.patch).not.toHaveProperty("checkpoint_signature");
    expect(update.patch).toMatchObject({ sync_status: "partial" });
  });

  it("does not advance the checkpoint when transactions could not be fully resolved", async () => {
    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig-a", "sig-b"])),
      getTransaction: vi
        .fn()
        .mockResolvedValueOnce({ slot: 1, blockTime: 1_700_000_000, meta: { err: null, fee: 1 } })
        .mockRejectedValueOnce(new SolanaRpcError("timeout", "slow")),
    });
    const { client, calls } = makeClient({});

    const res = await run(client, services);

    expect(res).toMatchObject({ ok: true, partial: true });
    const update = firstUpdate(calls);
    expect(update.patch).not.toHaveProperty("checkpoint_signature");
    expect(update.patch).toMatchObject({ sync_status: "partial" });
  });

  it("reports a page with no new signatures without inventing a checkpoint", async () => {
    const { client, calls } = makeClient({});
    const res = await run(
      client,
      makeServices({ getSignaturesForAddress: vi.fn(async () => page([])) }),
    );

    expect(res).toMatchObject({ ok: true, inserted: 0, duplicates: 0, checkpoint_saved: true });
    expect(upserts(calls)).toHaveLength(0);
    const update = firstUpdate(calls);
    expect(update.patch).not.toHaveProperty("checkpoint_signature");
  });
});

// ---------------------------------------------------------------------------
// Requirement 4: RLS scoping and identity are unchanged
// ---------------------------------------------------------------------------

describe("runSync - RLS scope and identity are preserved", () => {
  it("every wallet write is filtered by the verified user id as well as the wallet id", async () => {
    const { client, calls } = makeClient({});
    await run(client);

    for (const call of updates(calls)) {
      expect(call.filters).toContainEqual(["user_id", USER_ID]);
      expect(call.filters).toContainEqual(["id", WALLET_ID]);
    }
  });

  it("a wallet the caller cannot see (RLS) is reported as not found and never written", async () => {
    const { client, calls } = makeClient({ wallet: null });
    const res = await run(client);

    expect(res).toEqual({ ok: false, error: "Wallet not found.", code: "not_found" });
    expect(calls).toHaveLength(0);
  });

  it("a paused wallet is skipped before any RPC call or write", async () => {
    const services = makeServices();
    const { client, calls } = makeClient({
      wallet: { checkpoint_signature: null, is_paused: true },
    });

    const res = await run(client, services);

    expect(res).toEqual({
      ok: false,
      error: "This wallet is paused. Resume it to refresh activity.",
      code: "not_found",
    });
    expect(services.getSignaturesForAddress).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("an insert failure is still a hard error and writes no checkpoint", async () => {
    const { client, calls } = makeClient({
      upsert: async () => ({ data: null, error: DB_ERROR }),
    });

    const res = await run(client);

    expect(res).toEqual({
      ok: false,
      error: "Could not save activity. Please try again.",
      code: "unknown",
    });
    expect(updates(calls)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Client-facing message for the degraded state (used by the UI)
// ---------------------------------------------------------------------------

describe("CHECKPOINT_SAVE_FAILED_MESSAGE", () => {
  it("states that activity was saved and a retry is needed, without internal detail", () => {
    expect(CHECKPOINT_SAVE_FAILED_MESSAGE).toMatch(/saved/i);
    expect(CHECKPOINT_SAVE_FAILED_MESSAGE).toMatch(/checkpoint/i);
    // No provider detail, error codes, or URLs.
    expect(CHECKPOINT_SAVE_FAILED_MESSAGE).not.toMatch(/https?:\/\/|PostgREST|42501|XX000/i);
  });
});

// ---------------------------------------------------------------------------
// Stage A Telegram alert delivery tests
// ---------------------------------------------------------------------------

describe("runSync - Telegram alert delivery integration", () => {
  it("triggers alert delivery for newly inserted activity when configured", async () => {
    const { client } = makeClient({});
    const fakeSendTelegram = vi.fn().mockResolvedValue({ ok: true, messageId: 101 });
    const fakeReadTelegramConfig = vi.fn().mockReturnValue({
      botToken: "123:TOKEN",
      chatId: "99999",
      timeoutMs: 1000,
    });

    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig1"])),
    });
    services.readTelegramConfig = fakeReadTelegramConfig;
    services.sendTelegramMessage = fakeSendTelegram;

    const res = await run(client, services);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.inserted).toBe(1);
      expect(res.inserted_activity_ids).toHaveLength(1);
    }
    expect(fakeSendTelegram).toHaveBeenCalledTimes(1);
    const [msg, cfg] = fakeSendTelegram.mock.calls[0]!;
    expect(cfg.chatId).toBe("99999");
    expect(msg).toContain("🔔 CADELYT Alert");
  });

  it("does not send alert when no rows are newly inserted (inserted_activity_ids is empty)", async () => {
    const { client } = makeClient({
      upsert: async () => ({ data: [], error: null }), // duplicates filtered
    });
    const fakeSendTelegram = vi.fn();
    const fakeReadTelegramConfig = vi.fn().mockReturnValue({
      botToken: "123:TOKEN",
      chatId: "99999",
      timeoutMs: 1000,
    });

    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig1"])),
    });
    services.readTelegramConfig = fakeReadTelegramConfig;
    services.sendTelegramMessage = fakeSendTelegram;

    const res = await run(client, services);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.inserted).toBe(0);
      expect(res.inserted_activity_ids).toHaveLength(0);
    }
    expect(fakeSendTelegram).not.toHaveBeenCalled();
  });

  it("does not send alert when Telegram configuration is missing (returns null)", async () => {
    const { client } = makeClient({});
    const fakeSendTelegram = vi.fn();
    const fakeReadTelegramConfig = vi.fn().mockReturnValue(null);

    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig1"])),
    });
    services.readTelegramConfig = fakeReadTelegramConfig;
    services.sendTelegramMessage = fakeSendTelegram;

    const res = await run(client, services);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.inserted).toBe(1);
    }
    expect(fakeSendTelegram).not.toHaveBeenCalled();
  });

  it("Telegram delivery failure does not alter or fail the SyncResult", async () => {
    const { client } = makeClient({});
    const fakeSendTelegram = vi.fn().mockRejectedValue(new Error("Telegram network timeout"));
    const fakeReadTelegramConfig = vi.fn().mockReturnValue({
      botToken: "123:TOKEN",
      chatId: "99999",
      timeoutMs: 1000,
    });

    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig1"])),
    });
    services.readTelegramConfig = fakeReadTelegramConfig;
    services.sendTelegramMessage = fakeSendTelegram;

    const res = await run(client, services);

    // Sync must remain ok: true
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.inserted).toBe(1);
      expect(res.checkpoint_saved).toBe(true);
      expect(res.inserted_activity_ids).toHaveLength(1);
    }
    expect(fakeSendTelegram).toHaveBeenCalledTimes(1);
  });

  it("Telegram configuration throw does not break sync", async () => {
    const { client } = makeClient({});
    const fakeSendTelegram = vi.fn();
    const fakeReadTelegramConfig = vi.fn().mockImplementation(() => {
      throw new Error("Invalid configuration");
    });

    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig1"])),
    });
    services.readTelegramConfig = fakeReadTelegramConfig;
    services.sendTelegramMessage = fakeSendTelegram;

    const res = await run(client, services);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.inserted).toBe(1);
    }
    expect(fakeSendTelegram).not.toHaveBeenCalled();
  });

  it("does not attempt Telegram delivery if sync fails early (e.g. RPC error)", async () => {
    const { client } = makeClient({});
    const fakeSendTelegram = vi.fn();
    const fakeReadTelegramConfig = vi.fn().mockReturnValue({
      botToken: "123:TOKEN",
      chatId: "99999",
      timeoutMs: 1000,
    });

    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => {
        throw new SolanaRpcError("rate_limited", "Too many requests");
      }),
    });
    services.readTelegramConfig = fakeReadTelegramConfig;
    services.sendTelegramMessage = fakeSendTelegram;

    const res = await run(client, services);

    expect(res.ok).toBe(false);
    expect(fakeSendTelegram).not.toHaveBeenCalled();
    expect(fakeReadTelegramConfig).not.toHaveBeenCalled();
  });

  it("checkpoint failure does not prevent activity insert or retract alert attempt", async () => {
    const { client } = makeClient({
      updateResult: { error: DB_ERROR, rows: 0 },
    });
    const fakeSendTelegram = vi.fn().mockResolvedValue({ ok: true });
    const fakeReadTelegramConfig = vi.fn().mockReturnValue({
      botToken: "123:TOKEN",
      chatId: "99999",
      timeoutMs: 1000,
    });

    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig1"])),
    });
    services.readTelegramConfig = fakeReadTelegramConfig;
    services.sendTelegramMessage = fakeSendTelegram;

    const res = await run(client, services);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.inserted).toBe(1);
      expect(res.checkpoint_saved).toBe(false); // honest checkpoint failure
      expect(res.inserted_activity_ids).toHaveLength(1);
    }
    expect(fakeSendTelegram).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Local development mock mode tests (PGRST205 fallback)
// ---------------------------------------------------------------------------

describe("Local development mock mode (PGRST205 fallback)", () => {
  it("refuses mock mode when LOCAL_DEV_MOCK_ACTIVITY is unset or false", async () => {
    const { isLocalDevMockEnabled } = await import("./activity.functions");
    expect(isLocalDevMockEnabled({})).toBe(false);
    expect(isLocalDevMockEnabled({ LOCAL_DEV_MOCK_ACTIVITY: "false" })).toBe(false);
  });

  it("hard-refuses mock mode in production environments even if flag is set", async () => {
    const { isLocalDevMockEnabled } = await import("./activity.functions");
    expect(isLocalDevMockEnabled({ LOCAL_DEV_MOCK_ACTIVITY: "true", NODE_ENV: "production" })).toBe(
      false,
    );
    expect(
      isLocalDevMockEnabled({ LOCAL_DEV_MOCK_ACTIVITY: "true", VERCEL_ENV: "production" }),
    ).toBe(false);
    expect(isLocalDevMockEnabled({ LOCAL_DEV_MOCK_ACTIVITY: "true", CF_PAGES: "1" })).toBe(false);
  });

  it("enables mock mode only when explicitly opt-in in development", async () => {
    const { isLocalDevMockEnabled } = await import("./activity.functions");
    expect(
      isLocalDevMockEnabled({ LOCAL_DEV_MOCK_ACTIVITY: "true", NODE_ENV: "development" }),
    ).toBe(true);
    expect(isLocalDevMockEnabled({ LOCAL_DEV_MOCK_ACTIVITY: "true" })).toBe(true);
  });

  it("handles PGRST205 during executeListWalletActivity by returning labeled mock rows when opt-in", async () => {
    const { executeListWalletActivity } = await import("./activity.server");
    const pgrst205Error = pgError("PGRST205", "Could not find table in schema cache");

    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: async () => ({ data: null, error: pgrst205Error }),
            }),
          }),
        }),
      }),
    };

    const res = await executeListWalletActivity(mockSupabase, WALLET_ID, 25, {
      LOCAL_DEV_MOCK_ACTIVITY: "true",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.is_mock).toBe(true);
      expect(res.rows.length).toBeGreaterThan(0);
      expect(res.rows[0]?.id).toContain("mock-activity-demo");
      expect(res.notice).toContain("DEMO / MOCK MODE");
    }
  });

  it("surfaces normal error for PGRST205 when mock mode is disabled", async () => {
    const { executeListWalletActivity } = await import("./activity.server");
    const pgrst205Error = pgError("PGRST205", "Could not find table in schema cache");

    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: async () => ({ data: null, error: pgrst205Error }),
            }),
          }),
        }),
      }),
    };

    const res = await executeListWalletActivity(mockSupabase, WALLET_ID, 25, {
      LOCAL_DEV_MOCK_ACTIVITY: "false",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe("Could not load activity.");
    }
  });

  it("surfaces normal error for non-PGRST205 errors even when mock mode is enabled", async () => {
    const { executeListWalletActivity } = await import("./activity.server");
    const otherError = pgError("42501", "permission denied for table wallet_activity");

    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: async () => ({ data: null, error: otherError }),
            }),
          }),
        }),
      }),
    };

    const res = await executeListWalletActivity(mockSupabase, WALLET_ID, 25, {
      LOCAL_DEV_MOCK_ACTIVITY: "true",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe("Could not load activity.");
    }
  });

  it("handles PGRST205 during runSync by returning safe mock degraded sync without writing", async () => {
    const pgrst205Error = pgError("PGRST205", "table missing");
    const { client } = makeClient({
      upsert: async () => ({ data: null, error: pgrst205Error }),
    });

    const originalEnv = process.env["LOCAL_DEV_MOCK_ACTIVITY"];
    try {
      process.env["LOCAL_DEV_MOCK_ACTIVITY"] = "true";
      const res = await run(client);

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.inserted).toBe(0);
        expect(res.checkpoint_saved).toBe(false);
        expect(res.inserted_activity_ids).toHaveLength(0);
      }
    } finally {
      if (originalEnv !== undefined) {
        process.env["LOCAL_DEV_MOCK_ACTIVITY"] = originalEnv;
      } else {
        delete process.env["LOCAL_DEV_MOCK_ACTIVITY"];
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Activity intelligence serialization and unpacking contract tests
// ---------------------------------------------------------------------------

describe("Activity intelligence serialization and unpacking", () => {
  it("serializes token_deltas as an envelope with intelligence in runSync", async () => {
    const { client, calls } = makeClient({});
    const res = await run(client);

    expect(res.ok).toBe(true);
    const insert = firstUpsert(calls);
    expect(insert.rows).toBeDefined();
    expect(insert.rows!.length).toBeGreaterThan(0);

    const firstRow = insert.rows![0] as any;
    expect(firstRow.token_deltas).toHaveProperty("deltas");
    expect(firstRow.token_deltas).toHaveProperty("intelligence");
    expect(firstRow.token_deltas.intelligence).toBeDefined();
    expect(firstRow.fee_lamports).toBeDefined();
  });

  it("unpackTokenDeltasAndIntelligence unpacks legacy array format", async () => {
    const { unpackTokenDeltasAndIntelligence } = await import("./activity.functions");
    const legacyArray = [
      {
        mint: "So11111111111111111111111111111111111111112",
        amountDelta: "1000000",
        decimals: 9,
        uiAmountDelta: 0.001,
      },
    ];

    const unpacked = unpackTokenDeltasAndIntelligence(legacyArray);
    expect(unpacked.intelligence).toBeNull();
    expect(unpacked.token_deltas).toHaveLength(1);
    expect(unpacked.token_deltas[0]?.mint).toBe("So11111111111111111111111111111111111111112");
  });

  it("unpackTokenDeltasAndIntelligence unpacks modern envelope format", async () => {
    const { unpackTokenDeltasAndIntelligence } = await import("./activity.functions");
    const envelope = {
      deltas: [
        {
          mint: "So11111111111111111111111111111111111111112",
          amountDelta: "2000000",
          decimals: 9,
          uiAmountDelta: 0.002,
        },
      ],
      intelligence: {
        involvement: "OBSERVED_ONLY",
        is_signer: false,
        is_fee_payer: false,
        is_writable: false,
        has_sol_balance_change: false,
        has_token_balance_change: false,
        wallet_fee_lamports: 0,
        transaction_fee_lamports: 5000,
        wallet: {
          involvement: "OBSERVED_ONLY",
          is_signer: false,
          is_fee_payer: false,
          is_writable: false,
          has_sol_balance_change: false,
          has_token_balance_change: false,
          wallet_fee_lamports: 0,
          transaction_fee_lamports: 5000,
        },
        mev_tip: null,
        failure: null,
      },
    };

    const unpacked = unpackTokenDeltasAndIntelligence(envelope);
    expect(unpacked.token_deltas).toHaveLength(1);
    expect(unpacked.intelligence).toBeDefined();
    expect(unpacked.intelligence?.involvement).toBe("OBSERVED_ONLY");
    expect(unpacked.intelligence?.wallet_fee_lamports).toBe(0);
  });

  it("executeListWalletActivity assigns unpacked intelligence fields to ActivityRow", async () => {
    const { executeListWalletActivity } = await import("./activity.server");

    const rowFromDb = {
      id: "row-intel-1",
      signature: "sig-test-intel",
      slot: 250000,
      block_time: "2026-11-09T12:00:00Z",
      status: "failed",
      fee_lamports: 0,
      classification: "swap",
      token_deltas: {
        deltas: [],
        intelligence: {
          involvement: "OBSERVED_ONLY",
          is_signer: false,
          is_fee_payer: false,
          is_writable: false,
          has_sol_balance_change: false,
          has_token_balance_change: false,
          wallet_fee_lamports: 0,
          transaction_fee_lamports: 5000,
          wallet: {
            involvement: "OBSERVED_ONLY",
            is_signer: false,
            is_fee_payer: false,
            is_writable: false,
            has_sol_balance_change: false,
            has_token_balance_change: false,
            wallet_fee_lamports: 0,
            transaction_fee_lamports: 5000,
          },
          mev_tip: {
            provider: "jito",
            recipient: "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
            amount_lamports: 10000000,
            status: "ATTEMPTED_REVERTED",
          },
          failure: {
            raw_error: { InstructionError: [2, { Custom: 6000 }] },
            instruction_index: 2,
            program_id: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
            error_code: 6000,
            error_name: "SlippageExceeded",
            message: "Too much slippage / Slippage exceeded",
          },
        },
      },
      created_at: "2026-11-09T12:00:00Z",
    };

    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: async () => ({ data: [rowFromDb], error: null }),
            }),
          }),
        }),
      }),
    };

    const res = await executeListWalletActivity(mockSupabase, WALLET_ID, 25);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.rows).toHaveLength(1);
      const row = res.rows[0];
      expect(row).toBeDefined();
      if (!row) return;
      expect(row.involvement).toBe("OBSERVED_ONLY");
      expect(row.is_signer).toBe(false);
      expect(row.is_fee_payer).toBe(false);
      expect(row.is_writable).toBe(false);
      expect(row.wallet_fee_lamports).toBe(0);
      expect(row.transaction_fee_lamports).toBe(5000);
      expect(row.failure_message).toBe("Too much slippage / Slippage exceeded");
      expect(row.failure_program_id).toBe("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
      expect(row.failure_instruction_index).toBe(2);
      expect(row.mev_tip).toEqual({
        provider: "jito",
        recipient: "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
        amount_lamports: 10000000,
        status: "ATTEMPTED_REVERTED",
      });
      expect(row.intelligence).toBeDefined();
    }
  });

  it("executeListWalletActivity exposes persisted sol_delta_lamports and has_sol_balance_change", async () => {
    const { executeListWalletActivity } = await import("./activity.server");

    const walletInvolvement = {
      involvement: "SIGNER_FEE_PAYER",
      is_signer: true,
      is_fee_payer: true,
      is_writable: true,
      sol_delta_lamports: "606619324",
      has_sol_balance_change: true,
      has_token_balance_change: true,
      token_metadata_status: "complete",
      wallet_fee_lamports: 55777,
      transaction_fee_lamports: 55777,
    };

    const rowFromDb = {
      id: "row-l1b-sol-delta",
      signature: "sig-l1b-sol-delta",
      slot: 468070559,
      block_time: "2026-11-11T09:00:00Z",
      status: "success",
      fee_lamports: 55777,
      classification: "swap",
      token_deltas: {
        deltas: [
          {
            mint: "TiMSdJrkVwUpeEWJpuqRvHt4wVS7uH77LbNPGGVJXNw",
            amountDelta: "-81658579550",
            decimals: 6,
            uiAmountDelta: -81658.57955,
          },
        ],
        intelligence: {
          ...walletInvolvement,
          wallet: walletInvolvement,
          mev_tip: null,
          failure: null,
        },
      },
      created_at: "2026-11-11T09:00:00Z",
    };

    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: async () => ({ data: [rowFromDb], error: null }),
            }),
          }),
        }),
      }),
    };

    const res = await executeListWalletActivity(mockSupabase, WALLET_ID, 25);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const row = res.rows[0]!;
    expect(row.sol_delta_lamports).toBe("606619324");
    expect(row.has_sol_balance_change).toBe(true);
    expect(row.token_metadata_status).toBe("complete");
    expect(row.token_deltas[0]?.amountDelta).toBe("-81658579550");
  });

  it("executeListWalletActivity preserves backwards compatibility with legacy array rows", async () => {
    const { executeListWalletActivity } = await import("./activity.server");

    const legacyRowFromDb = {
      id: "row-legacy-1",
      signature: "sig-test-legacy",
      slot: 240000,
      block_time: "2026-11-08T12:00:00Z",
      status: "success",
      fee_lamports: 5000,
      classification: "transfer",
      token_deltas: [
        {
          mint: "So11111111111111111111111111111111111111112",
          amountDelta: "5000000",
          decimals: 9,
          uiAmountDelta: 0.005,
        },
      ],
      created_at: "2026-11-08T12:00:00Z",
    };

    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: async () => ({ data: [legacyRowFromDb], error: null }),
            }),
          }),
        }),
      }),
    };

    const res = await executeListWalletActivity(mockSupabase, WALLET_ID, 25);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.rows).toHaveLength(1);
      const row = res.rows[0];
      expect(row).toBeDefined();
      if (!row) return;
      expect(row.token_deltas).toHaveLength(1);
      expect(row.intelligence).toBeNull();
      expect(row.involvement).toBeUndefined();
      expect(row.is_signer).toBeUndefined();
      expect(row.is_fee_payer).toBeUndefined();
      expect(row.wallet_fee_lamports).toBeNull();
      expect(row.transaction_fee_lamports).toBeNull();
      expect(row.failure_message).toBeNull();
      expect(row.failure_program_id).toBeNull();
      expect(row.failure_instruction_index).toBeNull();
      expect(row.mev_tip).toBeNull();
      // A legacy row carries no SOL delta. It must stay unavailable, never 0.
      expect(row.sol_delta_lamports).toBeNull();
      expect(row.has_sol_balance_change).toBeUndefined();
      expect(row.token_metadata_status).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// Bounded backfill: the durable checkpoint must never skip unprocessed history.
// ---------------------------------------------------------------------------

describe("runSync - bounded backfill safety", () => {
  it("does not advance the checkpoint when the page ceiling is reached before the stored checkpoint", async () => {
    const { client, calls } = makeClient({ wallet: { checkpoint_signature: "sig-old" } });
    let pageNo = 0;
    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => {
        pageNo += 1;
        return page([`sig-new-${pageNo}`]);
      }),
    });

    const res = await runSync(
      { walletId: WALLET_ID, limit: 1, userId: USER_ID, supabase: client },
      services,
    );

    expect(res).toMatchObject({
      ok: true,
      backfill_incomplete: true,
      partial: true,
      inserted: 8,
      checkpoint_saved: true,
    });
    expect(firstUpsert(calls).rows).toHaveLength(8);

    // The stored checkpoint survives, so the unprocessed middle stays
    // recoverable by a later historical sync instead of being skipped.
    const update = firstUpdate(calls);
    expect(update.patch).not.toHaveProperty("checkpoint_signature");
    expect(update.patch).toMatchObject({ sync_status: "partial" });
  });

  it("recovers a transaction missed by live ingestion and advances the checkpoint safely", async () => {
    const { client, calls } = makeClient({ wallet: { checkpoint_signature: "sig-3" } });
    const pagesByCursor: Record<string, SignatureInfo[]> = {
      "": page(["sig-2"]),
      "sig-2": page(["sig-3"]),
    };
    const services = makeServices({
      getSignaturesForAddress: vi.fn(
        async (
          _config: RpcConfig,
          _address: string,
          _limit: number,
          _fetchImpl?: typeof fetch,
          options?: { before?: string },
        ) => pagesByCursor[options?.before ?? ""] ?? [],
      ),
    });

    const res = await runSync(
      { walletId: WALLET_ID, limit: 1, userId: USER_ID, supabase: client },
      services,
    );

    expect(res).toMatchObject({
      ok: true,
      backfill_incomplete: false,
      partial: false,
      inserted: 1,
    });
    // The historical sync is what recovers on-chain activity that live
    // ingestion either missed or deliberately did not checkpoint.
    expect(firstUpsert(calls).rows?.map((row) => row["signature"])).toEqual(["sig-2"]);
    expect(firstUpdate(calls).patch).toMatchObject({
      checkpoint_signature: "sig-2",
      sync_status: "ok",
    });
  });

  it("advances checkpoint past all-failed spam batches without calling getTransaction", async () => {
    const { client, calls } = makeClient({ wallet: { checkpoint_signature: "sig-old" } });
    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => [
        {
          signature: "sig-spam-2",
          slot: 102,
          blockTime: 1_700_000_002,
          err: { InstructionError: [0, "Custom"] },
        },
        {
          signature: "sig-spam-1",
          slot: 101,
          blockTime: 1_700_000_001,
          err: { InstructionError: [0, "Custom"] },
        },
        { signature: "sig-old", slot: 100, blockTime: 1_700_000_000, err: null },
      ]),
    });

    const res = await run(client, services);

    expect(res).toMatchObject({
      ok: true,
      inserted: 0,
      partial: false,
      checkpoint_saved: true,
    });
    expect(services.getTransaction).not.toHaveBeenCalled();
    expect(firstUpdate(calls).patch).toMatchObject({
      checkpoint_signature: "sig-spam-1",
      sync_status: "ok",
    });
  });
});

// ---------------------------------------------------------------------------
// Observation Mesh: shared facts replace redundant RPC detail fetches
// ---------------------------------------------------------------------------

const reusedIntelligence: ActivityIntelligence = {
  is_signer: true,
  is_fee_payer: true,
  is_writable: true,
  has_sol_balance_change: false,
  has_token_balance_change: true,
  wallet_fee_lamports: 5000,
  transaction_fee_lamports: 5000,
  involvement: "SIGNER_FEE_PAYER",
  token_metadata_status: "complete",
  wallet: {
    is_signer: true,
    is_fee_payer: true,
    is_writable: true,
    has_sol_balance_change: false,
    has_token_balance_change: true,
    wallet_fee_lamports: 5000,
    transaction_fee_lamports: 5000,
    involvement: "SIGNER_FEE_PAYER",
  },
  mev_tip: null,
  failure: null,
};

function reusedFact(
  signature: string,
  involvement: ActivityIntelligence["involvement"] = "SIGNER_FEE_PAYER",
) {
  const activity: NormalizedActivity = {
    signature,
    slot: 500,
    block_time: "2026-11-27T00:00:00.000Z",
    status: "success",
    fee_lamports: 5000,
    classification: "swap",
    token_deltas: [{ mint: "Mint111", amountDelta: "1000", decimals: 6, uiAmountDelta: 0.001 }],
    token_metadata_status: "complete",
    intelligence: { ...reusedIntelligence, involvement },
  };
  return observationFromNormalized(ADDRESS, "rpc.invalid", activity);
}

describe("runSync - Observation Mesh reuse", () => {
  beforeEach(() => resetRpcEconomy());

  it("skips getTransaction for a shared fact and still inserts + advances the checkpoint", async () => {
    const { client, calls } = makeClient({ wallet: { checkpoint_signature: null } });
    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig-new", "sig-reused"])),
      findObservations: vi.fn(async () => new Map([["sig-reused", reusedFact("sig-reused")]])),
      recordObservations: vi.fn(async () => {}),
    });

    const res = await run(client, services);

    // Exactly one detail fetch: the unshared signature. The reused signature is
    // answered by the mesh and never reaches the node.
    expect(services.getTransaction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(services.getTransaction).mock.calls[0]?.[1]).toBe("sig-new");
    expect(res).toMatchObject({
      ok: true,
      inserted: 2,
      reused: 1,
      partial: false,
      checkpoint_saved: true,
    });
    expect(firstUpdate(calls).patch).toMatchObject({ checkpoint_signature: "sig-reused" });
  });

  it("publishes every normalized row for future tenants", async () => {
    const { client } = makeClient({ wallet: { checkpoint_signature: null } });
    const recordObservations = vi.fn(async (_facts: readonly ObservationFact[]) => {});
    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig-new", "sig-reused"])),
      findObservations: vi.fn(async () => new Map([["sig-reused", reusedFact("sig-reused")]])),
      recordObservations,
    });

    await run(client, services);

    expect(recordObservations).toHaveBeenCalledTimes(1);
    const published = recordObservations.mock.calls[0]?.[0] ?? [];
    expect(published.map((fact) => fact.signature)).toEqual(["sig-new", "sig-reused"]);
    expect(published.every((fact) => fact.address === ADDRESS)).toBe(true);
  });

  it("falls back to the RPC path when the mesh lookup fails", async () => {
    const { client } = makeClient({ wallet: { checkpoint_signature: null } });
    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig-a", "sig-b"])),
      findObservations: vi.fn(async () => {
        throw new Error("mesh unavailable");
      }),
      recordObservations: vi.fn(async () => {}),
    });

    const res = await run(client, services);

    expect(services.getTransaction).toHaveBeenCalledTimes(2);
    expect(res).toMatchObject({ ok: true, reused: 0 });
  });

  it("never reuses observed-only dust from the mesh", async () => {
    const { client } = makeClient({ wallet: { checkpoint_signature: null } });
    const services = makeServices({
      getSignaturesForAddress: vi.fn(async () => page(["sig-observed"])),
      findObservations: vi.fn(
        async () => new Map([["sig-observed", reusedFact("sig-observed", "OBSERVED_ONLY")]]),
      ),
      recordObservations: vi.fn(async () => {}),
    });

    const res = await run(client, services);

    expect(services.getTransaction).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ ok: true, reused: 0 });
  });

  it("stops detail fetching and preserves the checkpoint when the per-run budget is exhausted", async () => {
    const original = process.env["RPC_RUN_CREDIT_BUDGET"];
    process.env["RPC_RUN_CREDIT_BUDGET"] = "1";
    try {
      const { client, calls } = makeClient({ wallet: { checkpoint_signature: "sig-old" } });
      const services = makeServices({
        getSignaturesForAddress: vi.fn(async () => page(["sig-a", "sig-b"])),
      });

      const res = await run(client, services);

      // Only the first detail fetch fits in the budget of one credit.
      expect(services.getTransaction).toHaveBeenCalledTimes(1);
      expect(res).toMatchObject({ ok: true, partial: true });
      // The checkpoint must not move over an unprocessed signature.
      expect(firstUpdate(calls).patch).not.toHaveProperty("checkpoint_signature");
    } finally {
      if (original === undefined) delete process.env["RPC_RUN_CREDIT_BUDGET"];
      else process.env["RPC_RUN_CREDIT_BUDGET"] = original;
    }
  });
});
