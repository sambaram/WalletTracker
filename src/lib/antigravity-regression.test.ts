import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  acquireRunLease,
  CRON_SYNC_LEASE_KEY,
  CRON_SYNC_LEASE_TTL_SECONDS,
  CRON_SYNC_ADVISORY_LOCK_KEY,
  CRON_SYNC_HEARTBEAT_INTERVAL_MS,
  CRON_SYNC_LEASE_ACQUIRE_TIMEOUT_MS,
} from "./cron-endpoint.server";
import {
  executeScheduledMonitoringRun,
  createTenantScopedAdminClient,
  type CronWorkerDb,
  type CronWalletItem,
} from "./cron-worker.server";
import { runSync } from "./activity.functions";
import * as fs from "fs";
import * as path from "path";

describe("Antigravity Regression Suite — Cron Lease, Activity Ingestion & Sync Isolation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("A. Cron Lease Reliability & Fail-Closed Guardrails", () => {
    it("fails closed on lease acquisition timeout without falling back to 0014 advisory lock", async () => {
      const calls: string[] = [];
      const client = {
        rpc: vi.fn((fn: string) => {
          calls.push(fn);
          if (fn === "acquire_cron_lease") {
            // Hanging promise simulates server/network hang
            return new Promise(() => {});
          }
          if (fn === "try_cron_sync_lock") {
            return Promise.resolve({ data: true, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        }),
      };

      const leasePromise = acquireRunLease(client);

      // Advance timers past the acquisition timeout
      await vi.advanceTimersByTimeAsync(CRON_SYNC_LEASE_ACQUIRE_TIMEOUT_MS + 100);

      const result = await leasePromise;

      expect(result.kind).toBe("unavailable");
      if (result.kind === "unavailable") {
        expect(result.reason).toBe("lease_acquisition_timeout");
      }

      // Proves 0014 advisory lock was NEVER called when acquisition timed out
      expect(calls).toEqual(["acquire_cron_lease"]);
      expect(calls).not.toContain("try_cron_sync_lock");
    });

    it("fails closed on non-fallback database error (e.g. 57014 query_canceled) without falling back", async () => {
      const calls: string[] = [];
      const client = {
        rpc: vi.fn(async (fn: string) => {
          calls.push(fn);
          if (fn === "acquire_cron_lease") {
            return { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } };
          }
          if (fn === "try_cron_sync_lock") {
            return { data: true, error: null };
          }
          return { data: null, error: null };
        }),
      };

      const result = await acquireRunLease(client);

      expect(result.kind).toBe("unavailable");
      if (result.kind === "unavailable") {
        expect(result.reason).toBe("57014");
      }

      expect(calls).toEqual(["acquire_cron_lease"]);
      expect(calls).not.toContain("try_cron_sync_lock");
    });

    it("falls back to 0014 advisory lock ONLY when migration 0015 is proven absent (PGRST202, 42883, 42P01)", async () => {
      for (const missingCode of ["PGRST202", "42883", "42P01"]) {
        const calls: string[] = [];
        const client = {
          rpc: vi.fn(async (fn: string) => {
            calls.push(fn);
            if (fn === "acquire_cron_lease") {
              return { data: null, error: { code: missingCode } };
            }
            if (fn === "try_cron_sync_lock") {
              return { data: true, error: null };
            }
            if (fn === "release_cron_sync_lock") {
              return { data: true, error: null };
            }
            return { data: null, error: null };
          }),
        };

        const result = await acquireRunLease(client);

        expect(result.kind).toBe("acquired");
        expect(calls).toEqual(["acquire_cron_lease", "try_cron_sync_lock"]);

        if (result.kind === "acquired") {
          await result.release();
          expect(calls).toContain("release_cron_sync_lock");
        }
      }
    });

    it("maintains lease via periodic heartbeat and fences stale owner if renewal is rejected", async () => {
      let renewCount = 0;
      let renewShouldFail = false;
      const calls: string[] = [];

      const client = {
        rpc: vi.fn(async (fn: string, args: unknown) => {
          calls.push(fn);
          if (fn === "acquire_cron_lease") {
            return { data: true, error: null };
          }
          if (fn === "renew_cron_lease") {
            renewCount++;
            if (renewShouldFail) {
              return { data: false, error: null }; // Stolen by another owner
            }
            return { data: true, error: null };
          }
          if (fn === "release_cron_lease") {
            return { data: true, error: null };
          }
          return { data: null, error: null };
        }),
      };

      const result = await acquireRunLease(client);
      expect(result.kind).toBe("acquired");
      if (result.kind !== "acquired") return;

      expect(result.isLeaseStale?.()).toBe(false);
      expect(result.abortSignal?.aborted).toBe(false);

      // Advance through 2 successful heartbeats
      await vi.advanceTimersByTimeAsync(CRON_SYNC_HEARTBEAT_INTERVAL_MS);
      expect(renewCount).toBe(1);
      expect(result.isLeaseStale?.()).toBe(false);

      await vi.advanceTimersByTimeAsync(CRON_SYNC_HEARTBEAT_INTERVAL_MS);
      expect(renewCount).toBe(2);
      expect(result.isLeaseStale?.()).toBe(false);

      // Next heartbeat will fail (e.g. another node forced or stole lease)
      renewShouldFail = true;
      await vi.advanceTimersByTimeAsync(CRON_SYNC_HEARTBEAT_INTERVAL_MS);
      expect(renewCount).toBe(3);

      // Worker is now fenced
      expect(result.isLeaseStale?.()).toBe(true);
      expect(result.abortSignal?.aborted).toBe(true);

      // Releasing cleans up heartbeat
      await result.release();
      expect(calls).toContain("release_cron_lease");
    });
  });

  describe("B. Ownership & Sync Isolation in Scheduled Run", () => {
    it("immediately halts batch when lease becomes stale mid-run (stale owner fencing)", async () => {
      const wallets: CronWalletItem[] = [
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
          checkpoint_signature: null,
        },
      ];

      let stale = false;
      const processedWallets: string[] = [];

      const mockCronDb: CronWorkerDb = {
        getActiveTrackedWallets: vi.fn().mockResolvedValue({ wallets, error: null }),
        createScopedWalletClient: vi.fn((userId: string) => ({
          from: (table: string) => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => {
                  processedWallets.push(userId);
                  if (userId === "user-1") {
                    stale = true; // Lease lost during wallet-1 processing
                  }
                  return {
                    data: {
                      id: userId === "user-1" ? "wallet-1" : "wallet-2",
                      user_id: userId,
                      address: userId === "user-1" ? wallets[0]!.address : wallets[1]!.address,
                      label: null,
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
                  select: async () => ({ data: [{ id: "wallet-1" }], error: null }),
                }),
              }),
            }),
            upsert: () => ({
              select: async () => ({ data: [], error: null }),
            }),
          }),
        })),
      };

      const mockSyncServices: any = {
        readRpcConfig: () => ({ url: "https://mock.solana.rpc" }),
        getSignaturesForAddress: vi.fn().mockResolvedValue([]),
        getTransactionDetail: vi.fn().mockResolvedValue(null),
      };

      const summary = await executeScheduledMonitoringRun(
        { limit: 10 },
        {
          cronDb: mockCronDb,
          syncServices: mockSyncServices,
          isLeaseStale: () => stale,
        },
      );

      // Wallet 1 ran, but wallet 2 was fenced
      expect(processedWallets).toEqual(["user-1"]);
      expect(summary.walletsAttempted).toBe(2);
      expect(summary.walletsSucceeded).toBe(1);
      expect(summary.walletsFailed).toBe(1);
      expect(summary.errors.some((e) => e.error.includes("stale owner fenced"))).toBe(true);
    });

    it("createTenantScopedAdminClient scopes tracked_wallets and injects user_id on wallet_activity", async () => {
      const targetUserId = "user-alice-123";

      const capturedQueries: { table: string; method: string; args: unknown[] }[] = [];

      const fakeBuilder: any = {
        select: vi.fn((...args: any[]) => {
          capturedQueries.push({ table: "tracked_wallets", method: "select", args });
          return fakeBuilder;
        }),
        update: vi.fn((...args: any[]) => {
          capturedQueries.push({ table: "tracked_wallets", method: "update", args });
          return fakeBuilder;
        }),
        upsert: vi.fn((...args: any[]) => {
          capturedQueries.push({ table: "wallet_activity", method: "upsert", args });
          return fakeBuilder;
        }),
        insert: vi.fn((...args: any[]) => {
          capturedQueries.push({ table: "wallet_activity", method: "insert", args });
          return fakeBuilder;
        }),
        eq: vi.fn((col: string, val: string) => {
          capturedQueries.push({ table: "any", method: "eq", args: [col, val] });
          return fakeBuilder;
        }),
      };

      const fakeAdmin = {
        from: vi.fn((table: string) => fakeBuilder),
      };

      const scopedClient = createTenantScopedAdminClient(fakeAdmin, targetUserId);

      // 1. Check tracked_wallets select is scoped with eq("user_id", targetUserId)
      scopedClient.from("tracked_wallets").select("*");
      expect(capturedQueries).toContainEqual({
        table: "any",
        method: "eq",
        args: ["user_id", targetUserId],
      });

      // 2. Check wallet_activity upsert injects targetUserId into rows
      scopedClient.from("wallet_activity").upsert([
        { wallet_id: "w-1", signature: "sig-1" },
      ]);
      const upsertCall = capturedQueries.find(
        (q) => q.table === "wallet_activity" && q.method === "upsert",
      );
      expect(upsertCall).toBeDefined();
      expect((upsertCall?.args[0] as any[])[0]).toMatchObject({
        wallet_id: "w-1",
        signature: "sig-1",
        user_id: targetUserId,
      });
    });

    it("runSync strictly enforces tenant isolation and rejects wallet if owned by another user", async () => {
      const foreignUserId = "user-mallory-666";
      const callingUserId = "user-alice-123";
      const walletId = "wallet-target-999";

      const fakeClient = {
        from: vi.fn((table: string) => ({
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: walletId,
                  user_id: foreignUserId, // Belongs to mallory!
                  address: "target-address",
                  is_paused: false,
                  checkpoint_signature: null,
                },
                error: null,
              }),
            })),
          })),
        })),
      };

      const result = await runSync({
        walletId,
        userId: callingUserId, // Alice attempts to sync Mallory's wallet
        supabase: fakeClient as any,
        limit: 10,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("not_found");
        expect(result.error).toBe("Wallet not found.");
      }
    });
  });

  describe("C. Migration 0016 SQL Contract Verification", () => {
    it("0016 migration implements trusted PostgREST service_role session check and owner derivation", () => {
      const migrationPath = path.resolve(
        __dirname,
        "../../drizzle/migrations/0016_service_role_activity_ingestion.sql",
      );
      expect(fs.existsSync(migrationPath)).toBe(true);

      const sql = fs.readFileSync(migrationPath, "utf8");

      // Verify function and search path security
      expect(sql).toContain("create or replace function public.is_trusted_writer_session()");
      expect(sql).toContain("set search_path = pg_catalog");

      // Verify PostgREST authenticator check
      expect(sql).toContain("session_user::text = 'authenticator'");
      expect(sql).toContain("current_user::text = 'service_role'");
      expect(sql).toContain("request.jwt.claim.role");
      expect(sql).toContain("auth.uid() is null");

      // Verify trigger derivation
      expect(sql).toContain("create or replace function public.wallet_activity_set_owner()");
      expect(sql).toContain("new.user_id := owner;");
      expect(sql).toContain("raise exception 'WALLET_NOT_OWNED'");
    });
  });
});
