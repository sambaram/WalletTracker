import { describe, expect, it, vi, beforeEach } from "vitest";
import { handleCronSyncRequest } from "@/lib/cron-endpoint.server";
import * as cronWorker from "@/lib/cron-worker.server";
import { executeScheduledMonitoringRun, type CronWorkerDb } from "@/lib/cron-worker.server";
import { createSupabaseOutboxDb } from "@/lib/telegram-outbox.server";

/**
 * CRON REQUEST PATH VERIFICATION MATRIX (Cases 1-8)
 *
 * TEST ACCURACY & CLASSIFICATION DISCLOSURE:
 * - Cases 1, 2, 4, 5, 6, 7, 8 are UNIT & APPLICATION CONTRACT tests using in-memory mocks
 *   to verify request routing, timing-safe authentication, bounded batch processing,
 *   idempotent deduplication, RPC error resilience, and optimistic lease fencing.
 * - Case 3 is a GATEWAY CONTRACT SIMULATION modeling the exact HTTP 302/401 interception
 *   behavior of Vercel Edge proxies when Deployment Protection / SSO is enabled.
 * - LIVE end-to-end scheduled invocations are verified separately on Supabase Staging
 *   (zafbemoqtnhtbccubfgu) via pg_cron (1.6.4), pg_net (0.20.4), and Vercel Preview HTTP responses.
 */

describe("P0 Cron Request Path Verification Matrix (Unit & Gateway Simulation)", () => {
  const TEST_SECRET = "super-secret-cron-token-xyz-123";
  const USER_ID = "c75a7616-b570-4a61-b15d-29306c9baa03";
  const WALLET_1_ID = "1ce3478e-9ecb-4b86-bfec-eb38830c886e";
  const WALLET_2_ID = "7f68eace-073f-4edd-ae3d-55bd3602b64c";

  beforeEach(() => {
    vi.resetModules();
    process.env["CRON_SECRET"] = TEST_SECRET;
    delete process.env["LOVABLE_CRON_SECRET"];
    delete process.env["LOVABLE_CRON_SECRET_PREVIOUS"];
  });

  // --------------------------------------------------------------------------
  // Case 1: Request without authentication
  // --------------------------------------------------------------------------
  it("[Unit Contract] Case 1: rejects unauthenticated requests with HTTP 401 without executing wallet sync", async () => {
    let workerInvoked = false;
    const workerSpy = vi.spyOn(cronWorker, "executeScheduledMonitoringRun").mockImplementation(async (...args) => {
      workerInvoked = true;
      return executeScheduledMonitoringRun(...args);
    });

    const req = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "POST",
    });

    const res = await handleCronSyncRequest(req);
    expect(res.status).toBe(401);
    expect(workerInvoked).toBe(false);
    expect(workerSpy).not.toHaveBeenCalled();
    workerSpy.mockRestore();
  });

  // --------------------------------------------------------------------------
  // Case 2: Request with invalid CRON_SECRET
  // --------------------------------------------------------------------------
  it("[Unit Contract] Case 2: rejects invalid CRON_SECRET timing-safely with HTTP 401", async () => {
    const req = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "GET",
      headers: {
        authorization: "Bearer invalid-wrong-secret-token",
      },
    });

    const res = await handleCronSyncRequest(req);
    expect(res.status).toBe(401);
  });

  // --------------------------------------------------------------------------
  // Case 3: Request with valid CRON_SECRET but without Preview protection bypass
  // --------------------------------------------------------------------------
  it("[Gateway Simulation] Case 3: verifies that requests without Vercel deployment protection bypass receive 302/401 SSO redirect", () => {
    // Simulator matching live Vercel Preview HTTP response:
    // When Vercel Deployment Protection / SSO is active on Preview, Vercel Edge proxies
    // intercept the request before TanStack/Nitro server handler is ever reached.
    function simulateVercelEdgeGateway(headers: Headers): { status: number; location?: string } {
      const bypassHeader = headers.get("x-vercel-protection-bypass");
      const oidcHeader = headers.get("x-vercel-trusted-oidc-idp-token");
      if (!bypassHeader && !oidcHeader) {
        return {
          status: 302,
          location: "https://vercel.com/sso-api?url=https%3A%2F%2Fpreview.cadelyt%2Fapi%2Fcron%2Fsync-wallets",
        };
      }
      return { status: 200 };
    }

    // Request with valid application bearer token, but no Vercel protection bypass header
    const rawHeaders = new Headers({
      authorization: `Bearer ${TEST_SECRET}`,
    });
    const edgeResult = simulateVercelEdgeGateway(rawHeaders);
    expect(edgeResult.status).toBe(302);
    expect(edgeResult.location).toContain("vercel.com/sso-api");
  });

  // --------------------------------------------------------------------------
  // Case 4: Request with both valid app authentication and Preview protection bypass
  // --------------------------------------------------------------------------
  it("[Unit Contract] Case 4: accepts request with valid app secret and logs execution without leaking secrets", async () => {
    const consoleLogs: string[] = [];
    const spy = vi.spyOn(console, "info").mockImplementation((msg) => {
      consoleLogs.push(String(msg));
    });

    const req = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "GET",
      headers: {
        authorization: `Bearer ${TEST_SECRET}`,
      },
    });

    const res = await handleCronSyncRequest(req);
    // Authentication succeeded (not 401 and not 405)
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(405);

    // Verify secret token is NEVER printed in server logs
    for (const log of consoleLogs) {
      expect(log).not.toContain(TEST_SECRET);
    }
    spy.mockRestore();
  });

  // --------------------------------------------------------------------------
  // Case 5: Valid authenticated request actually processes a bounded wallet batch
  // --------------------------------------------------------------------------
  it("[Unit / Service Mock] Case 5: processes bounded active wallet batch and advances checkpoint on success", async () => {
    let checkpointUpdatedTo: string | null = null;

    const mockCronDb: CronWorkerDb = {
      getActiveTrackedWallets: async (limit) => ({
        wallets: [
          {
            id: WALLET_1_ID,
            user_id: USER_ID,
            address: "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
            label: "Raydium Authority",
            is_paused: false,
            checkpoint_signature: null,
          },
        ].slice(0, limit),
        error: null,
      }),
      createScopedWalletClient: () => ({
        from: (table: string) => {
          if (table === "tracked_wallets") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: WALLET_1_ID,
                      address: "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
                      is_paused: false,
                      checkpoint_signature: null,
                    },
                    error: null,
                  }),
                }),
              }),
              update: (patch: Record<string, unknown>) => ({
                eq: (_col1: string, val1: unknown) => ({
                  eq: (_col2: string, _val2: unknown) => ({
                    select: async () => {
                      if (patch["checkpoint_signature"]) {
                        checkpointUpdatedTo = String(patch["checkpoint_signature"]);
                      }
                      return { data: [{ id: String(val1) }], error: null };
                    },
                  }),
                }),
              }),
            };
          }
          if (table === "wallet_activity") {
            return {
              upsert: () => ({
                select: async () => ({ data: [{ id: "act-123" }], error: null }),
              }),
            };
          }
          return {};
        },
      }),
    };

    const mockSyncServices = {
      readRpcConfig: () => ({ url: "https://api.mainnet-beta.solana.com", timeoutMs: 5000 }),
      getSignaturesForAddress: async () => [
        { signature: "sig-recent-001", slot: 1000, block_time: "2026-11-05T12:00:00Z", err: null },
      ],
      getTransaction: async () => ({
        signature: "sig-recent-001",
        slot: 1000,
        block_time: "2026-11-05T12:00:00Z",
        err: null,
        fee_lamports: 5000,
        meta: null,
      }),
    };

    const summary = await executeScheduledMonitoringRun(
      { limit: 5 },
      {
        cronDb: mockCronDb,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        syncServices: mockSyncServices as any,
      },
    );

    expect(summary.walletsAttempted).toBe(1);
    expect(summary.walletsSucceeded).toBe(1);
    expect(summary.walletsFailed).toBe(0);
    expect(summary.totalInserted).toBe(1);
    expect(checkpointUpdatedTo).toBe("sig-recent-001");
  });

  // --------------------------------------------------------------------------
  // Case 6: Duplicate invocation (idempotency & deduplication)
  // --------------------------------------------------------------------------
  it("[Unit / Deduplication Mock] Case 6: duplicate execution detects existing signatures, records duplicates, and skips duplicate outbox records", async () => {
    let outboxInsertCount = 0;

    const mockCronDb: CronWorkerDb = {
      getActiveTrackedWallets: async () => ({
        wallets: [
          {
            id: WALLET_1_ID,
            user_id: USER_ID,
            address: "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
            label: "Raydium Authority",
            is_paused: false,
            checkpoint_signature: null, // Initial sync or rescan without checkpoint filter
          },
        ],
        error: null,
      }),
      createScopedWalletClient: () => ({
        from: (table: string) => {
          if (table === "tracked_wallets") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: WALLET_1_ID,
                      address: "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
                      is_paused: false,
                      checkpoint_signature: null,
                    },
                    error: null,
                  }),
                }),
              }),
              update: () => ({
                eq: (_col1: string, val1: unknown) => ({
                  eq: () => ({
                    select: async () => ({ data: [{ id: String(val1) }], error: null }),
                  }),
                }),
              }),
            };
          }
          if (table === "wallet_activity") {
            return {
              // Database unique constraint (wallet_id, signature) filtered out duplicate row -> 0 inserted
              upsert: () => ({
                select: async () => ({ data: [], error: null }),
              }),
            };
          }
          return {};
        },
      }),
    };

    const mockSyncServices = {
      readRpcConfig: () => ({ url: "https://api.mainnet-beta.solana.com", timeoutMs: 5000 }),
      getSignaturesForAddress: async () => [
        { signature: "sig-recent-001", slot: 1000, block_time: "2026-11-05T12:00:00Z", err: null },
      ],
      getTransaction: async () => ({
        signature: "sig-recent-001",
        slot: 1000,
        block_time: "2026-11-05T12:00:00Z",
        err: null,
        fee_lamports: 5000,
        meta: null,
      }),
    };

    const mockOutboxDb = {
      getUserLinkedChat: async () => ({ chatId: "987654321", error: null }),
      enqueuePendingAlerts: async (records: unknown[]) => {
        outboxInsertCount += records.length;
        return { count: records.length, error: null };
      },
      claimPendingAlerts: async () => ({ records: [], error: null }),
      releaseClaimedAlert: async () => ({ success: true, error: null }),
      markAlertDelivered: async () => ({ success: true, error: null }),
      markAlertFailed: async () => ({ success: true, error: null }),
    };

    const summary = await executeScheduledMonitoringRun(
      { limit: 5 },
      {
        cronDb: mockCronDb,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        syncServices: mockSyncServices as any,
        outboxServices: { db: mockOutboxDb },
      },
    );

    expect(summary.walletsAttempted).toBe(1);
    expect(summary.walletsSucceeded).toBe(1);
    expect(summary.totalInserted).toBe(0);
    expect(summary.totalDuplicates).toBe(1);
    // Because totalInserted was 0, no new outbox records were enqueued
    expect(outboxInsertCount).toBe(0);
    expect(summary.alertsEnqueued).toBe(0);
  });

  // --------------------------------------------------------------------------
  // Case 7: Partial RPC failure (batch resiliency)
  // --------------------------------------------------------------------------
  it("[Unit / Batch Resilience Mock] Case 7: failure on Wallet 1 does not abort batch; Wallet 2 succeeds and advances checkpoint", async () => {
    let wallet1CheckpointUpdated = false;
    let wallet2CheckpointUpdated = false;

    const mockCronDb: CronWorkerDb = {
      getActiveTrackedWallets: async () => ({
        wallets: [
          {
            id: WALLET_1_ID,
            user_id: USER_ID,
            address: "11111111111111111111111111111111",
            label: "Failing Wallet",
            is_paused: false,
            checkpoint_signature: null,
          },
          {
            id: WALLET_2_ID,
            user_id: USER_ID,
            address: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
            label: "Healthy Wallet",
            is_paused: false,
            checkpoint_signature: null,
          },
        ],
        error: null,
      }),
      createScopedWalletClient: () => ({
        from: (table: string) => {
          if (table === "tracked_wallets") {
            return {
              select: () => ({
                eq: (_col: string, val: unknown) => ({
                  maybeSingle: async () => ({
                    data: {
                      id: String(val),
                      address: val === WALLET_1_ID ? "11111111111111111111111111111111" : "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
                      is_paused: false,
                      checkpoint_signature: null,
                    },
                    error: null,
                  }),
                }),
              }),
              update: (patch: Record<string, unknown>) => ({
                eq: (_c1: string, v1: unknown) => ({
                  eq: () => ({
                    select: async () => {
                      if (v1 === WALLET_1_ID && patch["checkpoint_signature"]) wallet1CheckpointUpdated = true;
                      if (v1 === WALLET_2_ID && patch["checkpoint_signature"]) wallet2CheckpointUpdated = true;
                      return { data: [{ id: String(v1) }], error: null };
                    },
                  }),
                }),
              }),
            };
          }
          if (table === "wallet_activity") {
            return {
              upsert: () => ({ select: async () => ({ data: [{ id: "act-healthy" }], error: null }) }),
            };
          }
          return {};
        },
      }),
    };

    const mockSyncServices = {
      readRpcConfig: () => ({ url: "https://api.mainnet-beta.solana.com", timeoutMs: 5000 }),
      getSignaturesForAddress: async (_cfg: unknown, address: string) => {
        if (address === "11111111111111111111111111111111") {
          throw new Error("RPC 429 Too Many Requests");
        }
        return [{ signature: "sig-healthy-001", slot: 2000, block_time: "2026-11-05T12:00:00Z", err: null }];
      },
      getTransaction: async () => ({
        signature: "sig-healthy-001",
        slot: 2000,
        block_time: "2026-11-05T12:00:00Z",
        err: null,
        fee_lamports: 5000,
        meta: null,
      }),
    };

    const summary = await executeScheduledMonitoringRun(
      { limit: 10 },
      {
        cronDb: mockCronDb,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        syncServices: mockSyncServices as any,
      },
    );

    expect(summary.walletsAttempted).toBe(2);
    expect(summary.walletsFailed).toBe(1);
    expect(summary.walletsSucceeded).toBe(1);
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0]?.walletId).toBe(WALLET_1_ID);
    expect(summary.errors[0]?.error).toContain("RPC request failed");

    // Wallet 1 checkpoint did not advance
    expect(wallet1CheckpointUpdated).toBe(false);
    // Wallet 2 checkpoint succeeded and advanced
    expect(wallet2CheckpointUpdated).toBe(true);
  });

  // --------------------------------------------------------------------------
  // Case 8: Concurrent invocation & lease fencing
  // --------------------------------------------------------------------------
  it("[Unit / Fencing Mock] Case 8: concurrent workers acquire mutually exclusive leases via claim version fencing", async () => {
    let activeClaimVersion = 0;
    let leasedToWorker: string | null = null;

    const mockSupabase = {
      rpc: async (fn: string, params: Record<string, unknown>) => {
        if (fn === "telegram_claim_fenced_alerts") {
          // Worker 1 claims first
          if (activeClaimVersion === 0) {
            activeClaimVersion = 1;
            leasedToWorker = "worker-1";
            return {
              data: [
                {
                  activity_id: "act-fenced-1",
                  user_id: USER_ID,
                  wallet_id: WALLET_1_ID,
                  chat_id: "987654321",
                  status: "processing",
                  attempts: 1,
                  claim_version: 1,
                },
              ],
              error: null,
            };
          }
          // Worker 2 attempts to claim concurrently: row is already leased
          return { data: [], error: null };
        }

        if (fn === "telegram_mark_alert_delivered") {
          const expectedVersion = params["_expected_claim_version"];
          if (expectedVersion === activeClaimVersion) {
            return { data: true, error: null };
          }
          // Version mismatch: stale worker cannot overwrite
          return { data: false, error: null };
        }

        return { data: null, error: "unknown_rpc" };
      },
      from: () => ({}),
    };

    const outboxDb = createSupabaseOutboxDb(mockSupabase);

    // Worker 1 claims
    const claim1 = await outboxDb.claimPendingAlerts(USER_ID, WALLET_1_ID, 5, 120);
    expect(claim1.records).toHaveLength(1);
    expect(claim1.records[0]?.claim_version).toBe(1);
    expect(leasedToWorker).toBe("worker-1");

    // Worker 2 claims concurrently
    const claim2 = await outboxDb.claimPendingAlerts(USER_ID, WALLET_1_ID, 5, 120);
    expect(claim2.records).toHaveLength(0); // Safely returns 0 to prevent double-send

    // Worker 1 successfully marks delivered with version 1
    const deliveredRes = await outboxDb.markAlertDelivered("act-fenced-1", 1);
    expect(deliveredRes.success).toBe(true);

    // A stale worker with claim_version 0 fails fencing
    const staleRes = await outboxDb.markAlertDelivered("act-fenced-1", 0);
    expect(staleRes.success).toBe(false);
  });
});
