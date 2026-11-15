import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { CRON_SYNC_ADVISORY_LOCK_KEY } from "./cron-endpoint.server";

/**
 * Single-flight lease safety tests.
 *
 * The mission's safety contract for the cron worker:
 *   acquired    -> execute, then release reliably
 *   contended   -> no RPC calls, no writes
 *   unavailable -> no RPC calls, no writes, and observable
 *
 * An advisory lock that silently degrades to "no lock" is worse than no lock,
 * because the operator believes overlap is prevented. These tests pin that the
 * handler fails CLOSED in every non-acquired case.
 */

const SECRET = "test-cron-secret-abcdef123456";

function makeAdmin(rpcImpl: (fn: string, args: unknown) => Promise<unknown>) {
  return {
    from: () => {
      throw new Error("from() must not be called when the run does not proceed");
    },
    rpc: vi.fn(async (fn: string, args: unknown) => rpcImpl(fn, args)),
  };
}

/**
 * Installs fakes for the Supabase admin client, the worker, and the outbox, then
 * re-imports the handler so it picks them up.
 */
async function loadHandler(rpcImpl: (fn: string, args: unknown) => Promise<unknown>) {
  const admin = makeAdmin(rpcImpl);
  vi.doMock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: admin }));
  vi.doMock("../integrations/supabase/client.server", () => ({ supabaseAdmin: admin }));
  vi.doMock("./telegram-outbox.server", () => ({ createSupabaseOutboxDb: () => ({}) }));

  const mod = await import("./cron-endpoint.server");
  return { handler: mod.handleCronSyncRequest, admin };
}

function authedRequest(): Request {
  return new Request("http://localhost:3000/api/cron/sync-wallets", {
    method: "POST",
    headers: { authorization: `Bearer ${SECRET}` },
  });
}

describe("Cron single-flight lease safety", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env["LOVABLE_CRON_SECRET"] = SECRET;
    delete process.env["CRON_SECRET"];
    delete process.env["LOVABLE_CRON_SECRET_PREVIOUS"];
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.resetModules();
    vi.doUnmock("@/integrations/supabase/client.server");
    vi.doUnmock("../integrations/supabase/client.server");
    vi.doUnmock("./telegram-outbox.server");
    vi.doUnmock("./cron-worker.server");
  });

  it("returns 409 and runs nothing when another worker holds the lock", async () => {
    const { handler, admin } = await loadHandler(async () => ({
      data: false,
      error: null,
    }));

    const res = await handler(authedRequest());

    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("run_in_progress");
    // Exactly one RPC call (the acquire). No release, because we never held it.
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    expect(admin.rpc).toHaveBeenCalledWith("try_cron_sync_lock", {
      p_lock_key: CRON_SYNC_ADVISORY_LOCK_KEY,
    });
  });

  it("returns 503 and runs nothing when the lock helper is missing", async () => {
    // Simulates migration 0014 not yet applied.
    const { handler, admin } = await loadHandler(async () => ({
      data: null,
      error: { code: "PGRST202" },
    }));

    const res = await handler(authedRequest());

    expect(res.status).toBe(503);
    const body = (await res.json()) as { code: string; reason: string };
    expect(body.code).toBe("lease_unavailable");
    expect(body.reason).toBe("PGRST202");
    expect(admin.rpc).toHaveBeenCalledTimes(1);
  });

  it("returns 503 and runs nothing when the lock RPC throws", async () => {
    const { handler } = await loadHandler(async () => {
      throw new Error("network down");
    });

    const res = await handler(authedRequest());

    expect(res.status).toBe(503);
    const body = (await res.json()) as { code: string; reason: string };
    expect(body.code).toBe("lease_unavailable");
    expect(body.reason).toBe("lease_error");
  });

  it("releases the lock after the worker fails", async () => {
    vi.doMock("./cron-worker.server", () => ({
      DEFAULT_CRON_WALLET_BATCH_LIMIT: 10,
      MAX_CRON_WALLET_BATCH_LIMIT: 50,
      createCronWorkerDb: () => ({
        getActiveTrackedWallets: async () => ({ wallets: [], error: null }),
        createScopedWalletClient: () => ({}),
      }),
      executeScheduledMonitoringRun: async () => {
        throw new Error("worker exploded");
      },
    }));

    const calls: string[] = [];
    const { handler } = await loadHandler(async (fn) => {
      calls.push(fn);
      return { data: true, error: null };
    });

    const res = await handler(authedRequest());

    expect(res.status).toBe(500);
    expect(calls).toContain("try_cron_sync_lock");
    // Release MUST still be attempted.
    expect(calls).toContain("release_cron_sync_lock");
  });

  it("acquires, runs, and releases on success", async () => {
    vi.doMock("./cron-worker.server", () => ({
      DEFAULT_CRON_WALLET_BATCH_LIMIT: 10,
      MAX_CRON_WALLET_BATCH_LIMIT: 50,
      createCronWorkerDb: () => ({
        getActiveTrackedWallets: async () => ({ wallets: [], error: null }),
        createScopedWalletClient: () => ({}),
      }),
      executeScheduledMonitoringRun: async () => ({
        walletsAttempted: 0,
        walletsSucceeded: 0,
        walletsFailed: 0,
        totalInserted: 0,
        totalDuplicates: 0,
        alertsEnqueued: 0,
        alertsSent: 0,
        errors: [],
      }),
    }));

    const calls: string[] = [];
    const { handler } = await loadHandler(async (fn) => {
      calls.push(fn);
      return { data: true, error: null };
    });

    const res = await handler(authedRequest());

    expect(res.status).toBe(200);
    expect(calls).toEqual(["try_cron_sync_lock", "release_cron_sync_lock"]);

    const body = (await res.json()) as { ok: boolean; degraded: boolean };
    expect(body.ok).toBe(true);
    expect(body.degraded).toBe(false);
  });

  it("rejects unauthenticated callers before touching the lock", async () => {
    const { handler, admin } = await loadHandler(async () => ({ data: true, error: null }));

    const res = await handler(
      new Request("http://localhost:3000/api/cron/sync-wallets", {
        method: "POST",
        headers: { authorization: "Bearer wrong-secret" },
      }),
    );

    expect(res.status).toBe(401);
    expect(admin.rpc).not.toHaveBeenCalled();
  });
});
