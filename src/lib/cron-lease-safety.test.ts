import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  CRON_SYNC_LEASE_KEY,
  CRON_SYNC_LEASE_TTL_SECONDS,
  CRON_SYNC_ADVISORY_LOCK_KEY,
} from "./cron-endpoint.server";

/**
 * Single-flight lease safety tests.
 *
 * The mission's safety contract for the cron worker:
 *   acquired    -> execute, then release reliably
 *   contended   -> no RPC calls, no writes
 *   unavailable -> no RPC calls, no writes, and observable
 *
 * Migration 0015 provides a distributed table lease with owner fencing.
 * Migration 0014 provides fallback connection-scoped advisory locking.
 * An unhandled lock failure must fail CLOSED in every case.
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

  describe("Primary distributed table lease (Migration 0015)", () => {
    it("returns 409 and runs nothing when another worker holds the table lease", async () => {
      const { handler, admin } = await loadHandler(async (fn) => {
        if (fn === "acquire_cron_lease") {
          return { data: false, error: null };
        }
        throw new Error(`Unexpected function call: ${fn}`);
      });

      const res = await handler(authedRequest());

      expect(res.status).toBe(409);
      expect(((await res.json()) as { code: string }).code).toBe("run_in_progress");
      // Exactly one RPC call (the acquire). No release, because we never held it.
      expect(admin.rpc).toHaveBeenCalledTimes(1);
      const call = admin.rpc.mock.calls[0] as [string, { p_lease_key: string; p_owner_token: string; p_ttl_seconds: number }];
      expect(call[0]).toBe("acquire_cron_lease");
      expect(call[1].p_lease_key).toBe(CRON_SYNC_LEASE_KEY);
      expect(call[1].p_ttl_seconds).toBe(CRON_SYNC_LEASE_TTL_SECONDS);
      expect(typeof call[1].p_owner_token).toBe("string");
      expect(call[1].p_owner_token.length).toBeGreaterThan(0);
    });

    it("acquires, runs, and releases with owner token on success", async () => {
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

      const calls: Array<{ fn: string; args: any }> = [];
      const { handler } = await loadHandler(async (fn, args) => {
        calls.push({ fn, args });
        return { data: true, error: null };
      });

      const res = await handler(authedRequest());

      expect(res.status).toBe(200);
      expect(calls.map((c) => c.fn)).toEqual(["acquire_cron_lease", "release_cron_lease"]);

      // Verify owner fencing: release MUST use the exact same owner token as acquire
      const acquireToken = calls[0]?.args?.p_owner_token;
      const releaseToken = calls[1]?.args?.p_owner_token;
      expect(acquireToken).toBeDefined();
      expect(acquireToken).toBe(releaseToken);
      expect(calls[1]?.args?.p_lease_key).toBe(CRON_SYNC_LEASE_KEY);

      const body = (await res.json()) as { ok: boolean; degraded: boolean };
      expect(body.ok).toBe(true);
      expect(body.degraded).toBe(false);
    });

    it("releases the table lease after the worker fails", async () => {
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
      expect(calls).toEqual(["acquire_cron_lease", "release_cron_lease"]);
    });

    it("returns 503 and runs nothing when acquire_cron_lease returns non-fallback database error", async () => {
      const { handler, admin } = await loadHandler(async (fn) => {
        if (fn === "acquire_cron_lease") {
          return { data: null, error: { code: "42501" } }; // permission denied
        }
        throw new Error(`Unexpected function call: ${fn}`);
      });

      const res = await handler(authedRequest());

      expect(res.status).toBe(503);
      const body = (await res.json()) as { code: string; reason: string };
      expect(body.code).toBe("lease_unavailable");
      expect(body.reason).toBe("42501");
      expect(admin.rpc).toHaveBeenCalledTimes(1);
    });
  });

  describe("Fallback advisory lock safety (Migration 0014)", () => {
    it("falls back to try_cron_sync_lock when acquire_cron_lease helper is missing (PGRST202)", async () => {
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
        if (fn === "acquire_cron_lease") {
          return { data: null, error: { code: "PGRST202" } };
        }
        if (fn === "try_cron_sync_lock") {
          return { data: true, error: null };
        }
        if (fn === "release_cron_sync_lock") {
          return { data: true, error: null };
        }
        throw new Error(`Unexpected function: ${fn}`);
      });

      const res = await handler(authedRequest());

      expect(res.status).toBe(200);
      expect(calls).toEqual([
        "acquire_cron_lease",
        "try_cron_sync_lock",
        "release_cron_sync_lock",
      ]);
    });

    it("returns 409 when fallback advisory lock is contended", async () => {
      const { handler, admin } = await loadHandler(async (fn) => {
        if (fn === "acquire_cron_lease") {
          return { data: null, error: { code: "PGRST202" } };
        }
        if (fn === "try_cron_sync_lock") {
          return { data: false, error: null };
        }
        throw new Error(`Unexpected function: ${fn}`);
      });

      const res = await handler(authedRequest());

      expect(res.status).toBe(409);
      expect(((await res.json()) as { code: string }).code).toBe("run_in_progress");
      expect(admin.rpc).toHaveBeenCalledTimes(2);
      expect(admin.rpc).toHaveBeenNthCalledWith(2, "try_cron_sync_lock", {
        p_lock_key: CRON_SYNC_ADVISORY_LOCK_KEY,
      });
    });

    it("returns 503 when both migration 0015 and 0014 helpers are missing", async () => {
      const { handler, admin } = await loadHandler(async () => ({
        data: null,
        error: { code: "PGRST202" },
      }));

      const res = await handler(authedRequest());

      expect(res.status).toBe(503);
      const body = (await res.json()) as { code: string; reason: string };
      expect(body.code).toBe("lease_unavailable");
      expect(body.reason).toBe("PGRST202");
      expect(admin.rpc).toHaveBeenCalledTimes(2);
    });
  });

  describe("Fail-closed boundary and authentication", () => {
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
});
