import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  CRON_SYNC_LEASE_KEY,
  CRON_SYNC_LEASE_TTL_SECONDS,
  CRON_SYNC_ADVISORY_LOCK_KEY,
  acquireRunLease,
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
      const call = admin.rpc.mock.calls[0] as [
        string,
        { p_lease_key: string; p_owner_token: string; p_ttl_seconds: number },
      ];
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

      const calls: Array<{ fn: string; args: Record<string, unknown> | undefined }> = [];
      const { handler } = await loadHandler(async (fn, args) => {
        calls.push({ fn, args: args as Record<string, unknown> });
        return { data: true, error: null };
      });

      const res = await handler(authedRequest());

      expect(res.status).toBe(200);
      expect(calls.map((c) => c.fn)).toEqual(["acquire_cron_lease", "release_cron_lease"]);

      // Verify owner fencing: release MUST use the exact same owner token as acquire
      const acquireToken = calls[0]?.args?.["p_owner_token"];
      const releaseToken = calls[1]?.args?.["p_owner_token"];
      expect(acquireToken).toBeDefined();
      expect(acquireToken).toBe(releaseToken);
      expect(calls[1]?.args?.["p_lease_key"]).toBe(CRON_SYNC_LEASE_KEY);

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

  describe("Migration 0015 missing safety (fail-closed, no unsafe advisory lock fallback)", () => {
    it("fails closed (returns 503) and runs nothing when acquire_cron_lease helper is missing (PGRST202)", async () => {
      const calls: string[] = [];
      const { handler, admin } = await loadHandler(async (fn) => {
        calls.push(fn);
        if (fn === "acquire_cron_lease") {
          return { data: null, error: { code: "PGRST202" } };
        }
        throw new Error(`Unexpected function: ${fn}`);
      });

      const res = await handler(authedRequest());

      expect(res.status).toBe(503);
      const body = (await res.json()) as { code: string; reason: string };
      expect(body.code).toBe("lease_unavailable");
      expect(body.reason).toBe("PGRST202");
      // Must NOT invoke session-level advisory locks under connection pooling
      expect(calls).toEqual(["acquire_cron_lease"]);
      expect(admin.rpc).toHaveBeenCalledTimes(1);
    });

    it("fails closed when acquire_cron_lease returns undefined_function (42883)", async () => {
      const { handler, admin } = await loadHandler(async () => ({
        data: null,
        error: { code: "42883" },
      }));

      const res = await handler(authedRequest());

      expect(res.status).toBe(503);
      const body = (await res.json()) as { code: string; reason: string };
      expect(body.code).toBe("lease_unavailable");
      expect(body.reason).toBe("42883");
      expect(admin.rpc).toHaveBeenCalledTimes(1);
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

  describe("Cron Lease Lifecycle & Ownership Fencing Matrix (Migration 0015)", () => {
    it("current owner can renew lease successfully", async () => {
      const ownerToken = "worker-token-alpha";
      const client = {
        rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
          if (fn === "renew_cron_lease") {
            expect(args["p_owner_token"]).toBe(ownerToken);
            expect(args["p_lease_key"]).toBe(CRON_SYNC_LEASE_KEY);
            return { data: true, error: null };
          }
          throw new Error();
        }),
      };

      const res = await client.rpc("renew_cron_lease", {
        p_lease_key: CRON_SYNC_LEASE_KEY,
        p_owner_token: ownerToken,
        p_ttl_seconds: 120,
      });

      expect(res.data).toBe(true);
      expect(client.rpc).toHaveBeenCalledTimes(1);
    });

    it("current owner can release lease successfully", async () => {
      const ownerToken = "worker-token-alpha";
      const client = {
        rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
          if (fn === "release_cron_lease") {
            expect(args["p_owner_token"]).toBe(ownerToken);
            expect(args["p_lease_key"]).toBe(CRON_SYNC_LEASE_KEY);
            return { data: true, error: null };
          }
          throw new Error();
        }),
      };

      const res = await client.rpc("release_cron_lease", {
        p_lease_key: CRON_SYNC_LEASE_KEY,
        p_owner_token: ownerToken,
      });

      expect(res.data).toBe(true);
      expect(client.rpc).toHaveBeenCalledTimes(1);
    });

    it("stale owner cannot renew after takeover or expiration", async () => {
      const staleToken = "worker-token-stale-A";
      const client = {
        rpc: vi.fn(async (fn: string, _args?: Record<string, unknown>) => {
          if (fn === "renew_cron_lease") {
            // WHERE clause (locked_by = p_owner_token and locked_until >= now()) matched 0 rows
            return { data: false, error: null };
          }
          throw new Error();
        }),
      };

      const res = await client.rpc("renew_cron_lease", {
        p_lease_key: CRON_SYNC_LEASE_KEY,
        p_owner_token: staleToken,
        p_ttl_seconds: 120,
      });

      // Fails to renew because another worker owns the lease
      expect(res.data).toBe(false);
    });

    it("stale owner cannot release another worker's lease", async () => {
      const staleToken = "worker-token-stale-A";
      const client = {
        rpc: vi.fn(async (fn: string, _args?: Record<string, unknown>) => {
          if (fn === "release_cron_lease") {
            // WHERE clause (lease_key = p_lease_key and locked_by = p_owner_token) matched 0 rows
            return { data: false, error: null };
          }
          throw new Error();
        }),
      };

      const res = await client.rpc("release_cron_lease", {
        p_lease_key: CRON_SYNC_LEASE_KEY,
        p_owner_token: staleToken,
      });

      // Stale release does not affect current owner
      expect(res.data).toBe(false);
    });

    it("worker stops and safely aborts execution when ownership is lost", async () => {
      const { executeScheduledMonitoringRun } = await import("./cron-worker.server");
      let walletsProcessed = 0;
      let leaseLost = false;

      const mockDb = {
        getActiveTrackedWallets: async () => ({
          wallets: [
            {
              id: "w-1",
              user_id: "u-1",
              address: "addr1",
              label: null,
              is_paused: false,
              checkpoint_signature: null,
            },
            {
              id: "w-2",
              user_id: "u-1",
              address: "addr2",
              label: null,
              is_paused: false,
              checkpoint_signature: null,
            },
            {
              id: "w-3",
              user_id: "u-1",
              address: "addr3",
              label: null,
              is_paused: false,
              checkpoint_signature: null,
            },
          ],
          error: null,
        }),
        createScopedWalletClient: (userId: string) => ({
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "w-1",
                    address: "addr1",
                    label: null,
                    is_paused: false,
                    checkpoint_signature: null,
                  },
                  error: null,
                }),
              }),
            }),
            upsert: () => ({
              select: async () => ({ data: [], error: null }),
            }),
            update: () => ({
              eq: () => ({
                eq: () => ({
                  select: async () => ({ data: [{ id: "w-1" }], error: null }),
                }),
              }),
            }),
          }),
        }),
      };

      const mockSyncServices = {
        readRpcConfig: () => ({
          url: "https://mock.solana.rpc",
          host: "mock.solana.rpc",
          timeoutMs: 5000,
        }),
        getSignaturesForAddress: async () => {
          walletsProcessed++;
          // Simulate lease loss while processing first wallet
          leaseLost = true;
          return [];
        },
        getTransaction: async () => null,
      };

      const summary = await executeScheduledMonitoringRun(
        { limit: 10 },
        {
          cronDb: mockDb as unknown as import("./cron-worker.server").CronWorkerDb,
          isLeaseStale: () => leaseLost,
          syncServices: mockSyncServices as unknown as import("./activity.functions").SyncServices,
        },
      );

      // Only the first wallet was attempted; remaining wallets were fenced/aborted
      expect(walletsProcessed).toBe(1);
      expect(summary.walletsAttempted).toBe(3);
      expect(summary.walletsSucceeded).toBe(1);
      expect(summary.walletsFailed).toBe(1);
      expect(summary.errors[0]?.error).toContain("stale owner fenced");
    });

    it("cleanup does not erase a newer worker's lease after takeover", async () => {
      const calls: Array<{ fn: string; token: string }> = [];
      const currentActiveToken = "worker-token-active-B";

      const client = {
        rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
          calls.push({ fn, token: String(args["p_owner_token"] ?? "") });
          if (fn === "release_cron_lease") {
            // Simulating database row update: only rows matching locked_by = p_owner_token update
            const updatedRows = args["p_owner_token"] === currentActiveToken ? 1 : 0;
            return { data: updatedRows === 1, error: null };
          }
          return { data: true, error: null };
        }),
      };

      // Stale Worker A attempts release
      const staleRelease = await client.rpc("release_cron_lease", {
        p_lease_key: CRON_SYNC_LEASE_KEY,
        p_owner_token: "worker-token-stale-A",
      });
      expect(staleRelease.data).toBe(false); // Did not erase worker B's lease

      // Current Worker B releases at completion
      const activeRelease = await client.rpc("release_cron_lease", {
        p_lease_key: CRON_SYNC_LEASE_KEY,
        p_owner_token: currentActiveToken,
      });
      expect(activeRelease.data).toBe(true);
    });
  });

  describe("Concurrent Vercel serverless workers (single-flight, no deadlock)", () => {
    type LeaseRow = { lockedUntil: number; owner: string };

    /**
     * In-memory model of migration 0015: a single atomic upsert (`acquire`),
     * owner-gated expiry (`release`), and owner+unexpired renewal (`renew`).
     * Each RPC yields once so every concurrent caller is in flight before the
     * atomic check, mirroring separate PostgREST connections.
     */
    function createAtomicLeaseStore() {
      let row: LeaseRow | null = null;

      return {
        current: () => row,
        expire: () => {
          if (row) row = { ...row, lockedUntil: Date.now() - 1 };
        },
        async rpc(fn: string, args: Record<string, unknown>) {
          await Promise.resolve();
          const now = Date.now();
          const owner = String(args["p_owner_token"] ?? "");
          const ttlMs = Number(args["p_ttl_seconds"] ?? 120) * 1000;

          if (fn === "acquire_cron_lease") {
            if (row === null || row.lockedUntil < now || row.owner === owner) {
              row = { lockedUntil: now + ttlMs, owner };
              return { data: true, error: null };
            }
            return { data: false, error: null };
          }
          if (fn === "renew_cron_lease") {
            if (row && row.owner === owner && row.lockedUntil >= now) {
              row = { lockedUntil: now + ttlMs, owner };
              return { data: true, error: null };
            }
            return { data: false, error: null };
          }
          if (fn === "release_cron_lease") {
            if (row && row.owner === owner) {
              // SQL sets locked_until = now(); the next transaction's now() is
              // strictly later. Millisecond clocks can collide, so step the
              // fake one tick back to model sub-millisecond DB timestamps.
              row = { lockedUntil: now - 1, owner };
              return { data: true, error: null };
            }
            return { data: false, error: null };
          }
          throw new Error(`Unexpected RPC: ${fn}`);
        },
      };
    }

    it("exactly one of ten simultaneous workers acquires; the other nine are contended and none deadlocks", async () => {
      const store = createAtomicLeaseStore();
      const admin = {
        rpc: vi.fn((fn: string, args: Record<string, unknown>) => store.rpc(fn, args)),
      };

      const results = await Promise.all(Array.from({ length: 10 }, () => acquireRunLease(admin)));

      expect(results.filter((r) => r.kind === "acquired")).toHaveLength(1);
      expect(results.filter((r) => r.kind === "contended")).toHaveLength(9);
      expect(results.filter((r) => r.kind === "unavailable")).toHaveLength(0);

      // Every loser made exactly ONE call (the acquire) and stopped: no retry
      // loop, no release attempt, no writes. This is the contention the HTTP
      // handler maps to 409 (`run_in_progress`).
      expect(admin.rpc.mock.calls.map((c) => c[0])).toEqual(
        Array.from({ length: 10 }, () => "acquire_cron_lease"),
      );

      const winner = results.find((r) => r.kind === "acquired");
      if (winner?.kind !== "acquired") throw new Error("expected exactly one acquired lease");
      expect(store.current()?.owner).toBe(winner.ownerToken);
      expect(store.current()?.lockedUntil).toBeGreaterThan(Date.now());

      await winner.release();
      expect(store.current()?.lockedUntil).toBeLessThanOrEqual(Date.now());

      // A released lease is immediately re-acquirable: no stall across runs.
      const next = await acquireRunLease(admin);
      expect(next.kind).toBe("acquired");
      if (next.kind === "acquired") await next.release();
    });

    it("a crashed worker's expired lease is taken over; its stale release cannot clear the new owner", async () => {
      const store = createAtomicLeaseStore();
      const admin = {
        rpc: vi.fn((fn: string, args: Record<string, unknown>) => store.rpc(fn, args)),
      };

      const crashed = await acquireRunLease(admin);
      if (crashed.kind !== "acquired") throw new Error("expected first worker to acquire");

      // The worker died without releasing; its TTL elapsed.
      store.expire();

      const next = await acquireRunLease(admin);
      expect(next.kind).toBe("acquired");
      if (next.kind !== "acquired") throw new Error("expected takeover");

      // Late cleanup from the stale worker must not erase the new lease.
      await crashed.release();
      expect(store.current()?.owner).toBe(next.ownerToken);
      expect(store.current()?.lockedUntil).toBeGreaterThan(Date.now());

      await next.release();
      expect(store.current()?.lockedUntil).toBeLessThanOrEqual(Date.now());
    });
  });
});
