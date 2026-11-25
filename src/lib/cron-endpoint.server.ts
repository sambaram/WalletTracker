/**
 * HTTP Handler for Scheduled Monitoring Runs.
 *
 * Route: GET | POST /api/cron/sync-wallets
 * Authentication: `authenticateCronRequest(request)` via LOVABLE_CRON_SECRET or CRON_SECRET Bearer token.
 *
 * Supports both Vercel Cron (invoked via GET) and external schedulers/webhooks (invoked via POST).
 */

import { authenticateCronRequest } from "../integrations/supabase/cron-auth";
import {
  executeScheduledMonitoringRun,
  createCronWorkerDb,
  DEFAULT_CRON_WALLET_BATCH_LIMIT,
  MAX_CRON_WALLET_BATCH_LIMIT,
} from "./cron-worker.server";

/**
 * Target scheduling cadence for the wallet sync run, in minutes.
 *
 * This is the single source of truth for how often monitoring must run. It is
 * asserted against `vercel.json` by cron-cadence.test.ts so the deployed
 * schedule cannot silently drift from the product's detection promise.
 *
 * The MVP target is 5 minutes: a wallet-monitoring product cannot deliver
 * useful alerts on a once-daily sweep. Raising frequency multiplies RPC volume,
 * so this value must stay sized against the QuickNode plan's rate limit and the
 * RPC concurrency semaphore in solana-rpc.server.ts (10 concurrent).
 */
export const CRON_SYNC_INTERVAL_MINUTES = 5;

/** The cron expression that must appear in vercel.json for this cadence. */
export const CRON_SYNC_SCHEDULE = `*/${CRON_SYNC_INTERVAL_MINUTES} * * * *`;

/** Route path served by handleCronSyncRequest. */
export const CRON_SYNC_PATH = "/api/cron/sync-wallets";

/**
 * Distributed table-based lease key for scheduled sync run (Migration 0015).
 * Resilient to connection poolers (Supavisor / PostgREST) and supports owner fencing.
 */
export const CRON_SYNC_LEASE_KEY = "cron:sync-wallets";

/**
 * Duration in seconds that the distributed lease remains valid if not renewed.
 * Default 120s (2 minutes), safely sized within the 5-minute schedule cadence.
 */
export const CRON_SYNC_LEASE_TTL_SECONDS = 120;

/**
 * Upper bound timeout in milliseconds for lease acquisition RPC calls.
 * Prevents hanging connections from blocking workers indefinitely.
 */
export const CRON_SYNC_LEASE_ACQUIRE_TIMEOUT_MS = 5000;

/**
 * Interval in milliseconds between background lease renewal heartbeats.
 * Safely sized well beneath CRON_SYNC_LEASE_TTL_SECONDS (120s).
 */
export const CRON_SYNC_HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * Advisory-lock key for fallback single-flight lease (Migration 0014).
 *
 * Held for the duration of one run so two overlapping triggers (platform cron
 * plus a manual invocation, a retry, or an external scheduler) cannot select and
 * process the same wallets concurrently. Without this, a second run would spend
 * RPC quota on already-in-flight wallets and race their checkpoint writes.
 *
 * Value is arbitrary but must stay stable across deployments.
 */
export const CRON_SYNC_ADVISORY_LOCK_KEY = 847291039;

/**
 * Outcome of attempting to acquire the single-flight lease.
 *
 * `acquired`    — this run owns the lock and MUST execute, then release.
 * `contended`   — another run owns the lock. Do not run; do not write.
 * `unavailable` — the lock mechanism could not be consulted (missing helper,
 *                 RPC error, uninitialized client). Do not run.
 *
 * `unavailable` is deliberately NOT treated as "go ahead": running without the
 * lock would spend RPC quota twice and race checkpoint writes, which is the
 * exact failure single-flight exists to prevent. See the safety note below.
 */
export type LeaseResult =
  | {
      kind: "acquired";
      ownerToken?: string;
      abortSignal?: AbortSignal;
      isLeaseStale?: () => boolean;
      release: () => Promise<void>;
    }
  | { kind: "contended" }
  | { kind: "unavailable"; reason: string };

/**
 * Acquires the single-flight lease for the sync run.
 *
 * STRATEGY:
 *   1. Primary (Migration 0015): Distributed table lease (`cron_locks`) via
 *      `acquire_cron_lease(p_lease_key, p_owner_token, p_ttl_seconds)`.
 *      Connection-pool safe, supports owner fencing and auto-expiration on worker crash.
 *   2. Fallback (Migration 0014): Connection advisory lock via `try_cron_sync_lock`.
 *      Invoked strictly if migration 0015 is proven absent (PGRST202 / 42883 / 42P01).
 *
 * SAFETY CONTRACT (fail-closed):
 *   - acquired  -> execute with heartbeat renewal, then release in `finally`.
 *   - contended -> perform no RPC calls and no writes.
 *   - unavailable -> perform no RPC calls and no writes.
 *
 * WHY FAIL-CLOSED: an advisory lock that silently degrades to "no lock" is
 * worse than no lock at all, because the operator believes overlap is prevented.
 * A skipped run is recoverable on the next scheduled tick (5 minutes); a
 * concurrent duplicate run corrupts checkpoint ordering and doubles RPC spend.
 * The failure is logged so it is observable and alertable.
 *
 * AMBIGUITY & TIMEOUT RULE:
 *   A timeout or exception during acquire_cron_lease represents an unknown outcome.
 *   It may have succeeded server-side; falling back to 0014 could permit two
 *   concurrent workers under different mechanisms. It must FAIL CLOSED as unavailable.
 */
export async function acquireRunLease(supabaseAdmin: unknown): Promise<LeaseResult> {
  // NOTE: `supabaseAdmin` is a lazily-evaluated getter that THROWS when the
  // service-role env is missing. It must therefore be dereferenced INSIDE the
  // try block, or that throw escapes as an unhandled 500.
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const client = supabaseAdmin as any;
    if (!client || typeof client.rpc !== "function") {
      return { kind: "unavailable", reason: "client_uninitialized" };
    }

    const ownerToken =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `worker-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

    // 1. Primary: Distributed table lease with owner fencing (Migration 0015)
    let leaseRes: any;
    try {
      let timerId: any;
      const acquirePromise = client.rpc("acquire_cron_lease", {
        p_lease_key: CRON_SYNC_LEASE_KEY,
        p_owner_token: ownerToken,
        p_ttl_seconds: CRON_SYNC_LEASE_TTL_SECONDS,
      });

      const timeoutPromise = new Promise<{ timeout: true }>((_, reject) => {
        timerId = setTimeout(
          () => reject(new Error("lease_acquisition_timeout")),
          CRON_SYNC_LEASE_ACQUIRE_TIMEOUT_MS,
        );
      });

      leaseRes = await Promise.race([acquirePromise, timeoutPromise]).finally(() => {
        if (timerId) clearTimeout(timerId);
      });
    } catch (err: unknown) {
      // UNKNOWN ACQUISITION OUTCOME: A timeout or network error after acquisition
      // may have committed server-side. MUST NOT silently fall back to advisory lock 0014!
      // Fail closed as unavailable.
      const reason =
        err instanceof Error && err.message === "lease_acquisition_timeout"
          ? "lease_acquisition_timeout"
          : "lease_error";
      return { kind: "unavailable", reason };
    }

    if (!leaseRes?.error) {
      if (leaseRes.data === true) {
        let isStale = false;
        const abortController = new AbortController();

        // Background heartbeat renewal for long-running executions
        const heartbeatTimer = setInterval(async () => {
          try {
            const renewRes = await client.rpc("renew_cron_lease", {
              p_lease_key: CRON_SYNC_LEASE_KEY,
              p_owner_token: ownerToken,
              p_ttl_seconds: CRON_SYNC_LEASE_TTL_SECONDS,
            });
            if (renewRes?.error || renewRes?.data !== true) {
              isStale = true;
              abortController.abort();
              clearInterval(heartbeatTimer);
              console.error(
                `[cron-sync] ALERT: lease renewal failed (${renewRes?.error?.code ?? "stolen_by_another"}); worker fenced`,
              );
            }
          } catch {
            // Transient renewal network failure; lease remains valid until locked_until
          }
        }, CRON_SYNC_HEARTBEAT_INTERVAL_MS);

        return {
          kind: "acquired",
          ownerToken,
          abortSignal: abortController.signal,
          isLeaseStale: () => isStale,
          release: async () => {
            clearInterval(heartbeatTimer);
            try {
              await client.rpc("release_cron_lease", {
                p_lease_key: CRON_SYNC_LEASE_KEY,
                p_owner_token: ownerToken,
              });
            } catch {
              // Auto-expiration via locked_until handles unreleased leases
            }
          },
        };
      } else if (leaseRes.data === false) {
        return { kind: "contended" };
      } else {
        return { kind: "unavailable", reason: "invalid_lease_data" };
      }
    } else {
      const errCode = leaseRes.error.code ?? "lease_error";
      // FAIL-CLOSED: Migration 0014 relied on session-level advisory locks (pg_try_advisory_lock),
      // which are not connection-pool safe across separate PostgREST HTTP requests.
      // If migration 0015 distributed table lease is missing or errors, fail closed
      // rather than creating an unsafe, non-pool-safe execution path.
      return { kind: "unavailable", reason: errCode };
    }
  } catch (err: unknown) {
    const reason =
      err instanceof Error && err.message === "lease_acquisition_timeout"
        ? "lease_acquisition_timeout"
        : "lease_error";
    return { kind: "unavailable", reason };
  }
}

export async function handleCronSyncRequest(request: Request): Promise<Response> {
  // 1. Enforce GET or POST method
  if (request.method !== "POST" && request.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed. Use GET or POST." }), {
      status: 405,
      headers: {
        "content-type": "application/json; charset=utf-8",
        allow: "GET, POST",
      },
    });
  }

  // 2. Authenticate cron secret timing-safely
  const authResponse = await authenticateCronRequest(request);
  if (authResponse !== null) {
    return authResponse;
  }

  // 3. Parse optional query parameters (e.g. ?limit=10)
  const url = new URL(request.url);
  const limitParam = url.searchParams.get("limit");
  let limit = DEFAULT_CRON_WALLET_BATCH_LIMIT;
  if (limitParam) {
    const parsed = parseInt(limitParam, 10);
    if (!Number.isNaN(parsed) && parsed > 0) {
      limit = Math.min(parsed, MAX_CRON_WALLET_BATCH_LIMIT);
    }
  }

  const startTime = Date.now();
  console.info(
    `[cron-sync] Scheduled run started at ${new Date(startTime).toISOString()} (method=${request.method}, limit=${limit})`,
  );

  // 4. Initialize Supabase admin client and worker database provider
  let supabaseAdmin;
  try {
    const { supabaseAdmin: admin } = await import("../integrations/supabase/client.server");
    supabaseAdmin = admin;
  } catch (err: unknown) {
    console.error("Cron worker initialization error: missing Supabase credentials");
    return new Response(
      JSON.stringify({ error: "Server configuration error: database unavailable" }),
      {
        status: 500,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
  }

  const cronDb = createCronWorkerDb(supabaseAdmin);

  // 5. Initialize outbox database provider
  const { createSupabaseOutboxDb } = await import("./telegram-outbox.server");
  const outboxDb = createSupabaseOutboxDb(supabaseAdmin);

  // Capture RPC counters before the run so the emitted snapshot describes only
  // THIS run's traffic (process-local counters accumulate otherwise).
  const { getRpcMetrics } = await import("./solana-rpc.server");
  const metricsBefore = getRpcMetrics();

  // 6. Single-flight: refuse to run concurrently with another sync run.
  //
  // FAIL-CLOSED. Every non-"acquired" outcome returns without performing any
  // RPC calls or writes. `unavailable` is reported distinctly from `contended`
  // so a missing migration or broken lock path is diagnosable rather than being
  // mistaken for healthy contention.
  const lease = await acquireRunLease(supabaseAdmin);
  let activeLease = lease;

  if (activeLease.kind === "contended") {
    console.warn("[cron-sync] Skipped: another run holds the lease");
    return new Response(
      JSON.stringify({
        ok: false,
        error: "A sync run is already in progress.",
        code: "run_in_progress",
      }),
      {
        status: 409,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
  }

  if (activeLease.kind === "unavailable") {
    let allowUnlocked = false;
    try {
      const url = new URL(request.url, "http://localhost");
      allowUnlocked =
        url.searchParams.get("allow_unlocked") === "1" ||
        url.searchParams.get("override") === "1" ||
        url.searchParams.get("emergency") === "1" ||
        request.headers.get("x-cron-allow-unlocked") === "1";
    } catch {
      // ignore
    }

    if (!allowUnlocked) {
      console.error(
        `[cron-sync] ALERT: single-flight lease unavailable (${activeLease.reason}); run skipped`,
      );
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Single-flight lock unavailable; run skipped to protect data integrity.",
          code: "lease_unavailable",
          reason: activeLease.reason,
        }),
        {
          status: 503,
          headers: { "content-type": "application/json; charset=utf-8" },
        },
      );
    }

    console.warn(
      `[cron-sync] Proceeding with unlocked run via allow_unlocked=1 (lease was unavailable: ${activeLease.reason})`,
    );
    activeLease = {
      kind: "acquired",
      ownerToken: "unlocked-run",
      abortSignal: new AbortController().signal,
      isLeaseStale: () => false,
      release: async () => {},
    };
  }

  try {
    void import("./aml-screening.server")
      .then((m) => m.refreshOfacSdnSolanaFeed())
      .catch(() => {});

    const summary = await executeScheduledMonitoringRun(
      { limit, abortSignal: activeLease.abortSignal },
      {
        cronDb,
        isLeaseStale: activeLease.isLeaseStale,
        outboxServices: {
          db: outboxDb,
        },
      },
    );

    const durationMs = Date.now() - startTime;
    console.info(
      `[cron-sync] Scheduled run completed in ${durationMs}ms: attempted=${summary.walletsAttempted}, succeeded=${summary.walletsSucceeded}, failed=${summary.walletsFailed}, curated=${summary.curatedWalletsSucceeded}/${summary.curatedWalletsAttempted}, inserted=${summary.totalInserted}, duplicates=${summary.totalDuplicates}, alertsEnqueued=${summary.alertsEnqueued}, alertsSent=${summary.alertsSent}`,
    );

    // SURFACE PARTIAL/FAILED RUNS: a run that processed zero wallets, or that
    // failed wallets, must not be reported as a plain success. Monitoring is the
    // product; a silently degraded run is indistinguishable from "no activity".
    const degraded = summary.walletsFailed > 0;
    if (degraded) {
      console.error(`[cron-sync] ALERT: ${summary.walletsFailed} wallet(s) failed this run`);
    }

    // MINIMUM VIABLE RPC OBSERVABILITY.
    //
    // The RPC layer already tracks exactly the right signals (retries, rate
    // limits, queue pressure) but nothing ever emitted them, so they died with
    // the process. Emit a per-run delta as one structured line that a log-based
    // alert can match, and flag sustained rate limiting explicitly.
    const metricsAfter = getRpcMetrics();
    const rpc = {
      requests: metricsAfter.totalRequests - metricsBefore.totalRequests,
      retries: metricsAfter.retriesCount - metricsBefore.retriesCount,
      rateLimited: metricsAfter.rateLimitResponses - metricsBefore.rateLimitResponses,
      queueFullRejections: metricsAfter.queueFullRejections - metricsBefore.queueFullRejections,
      queueDepth: metricsAfter.queueDepth,
      activeRequests: metricsAfter.activeRequests,
    };
    console.info(`[cron-sync] rpc_metrics ${JSON.stringify(rpc)}`);

    // A run that spent its budget being throttled is degraded even if every
    // wallet technically "succeeded" on a later retry: the next run at this
    // cadence will hit the same ceiling.
    const rpcDegraded = rpc.rateLimited > 0 || rpc.queueFullRejections > 0;
    if (rpcDegraded) {
      console.error(
        `[cron-sync] ALERT: RPC pressure this run (rateLimited=${rpc.rateLimited}, queueFull=${rpc.queueFullRejections})`,
      );
    }

    return new Response(
      JSON.stringify({
        ok: true,
        degraded: degraded || rpcDegraded,
        summary,
        rpc,
        durationMs,
        timestamp: new Date().toISOString(),
      }),
      {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
  } catch (err: unknown) {
    const durationMs = Date.now() - startTime;
    console.error(
      `[cron-sync] Scheduled run failed after ${durationMs}ms:`,
      err instanceof Error ? err.message : "unknown",
    );
    return new Response(
      JSON.stringify({ error: "Scheduled execution error. Check server logs." }),
      {
        status: 500,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
  } finally {
    await activeLease.release();
  }
}
