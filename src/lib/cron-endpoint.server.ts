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
 * Advisory-lock key for the scheduled sync run.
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
 * Acquires the single-flight lease for the sync run.
 *
 * Returns a release function on success, or null when another run holds it.
 * Attempts a Postgres session-level advisory lock through the service-role
 * client's RPC bridge; if that is unavailable (older schema, or a client that
 * cannot open a dedicated session), returns a no-op acquire so the endpoint
 * still runs. The lease is an optimisation for correctness under overlap, and
 * must never make the scheduled run itself unavailable.
 */
async function acquireRunLease(
  supabaseAdmin: unknown,
): Promise<{ release: () => Promise<void> } | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const client = supabaseAdmin as any;
    if (!client || typeof client.rpc !== "function") {
      return { release: async () => {} };
    }

    const { data, error } = await client.rpc("try_cron_sync_lock", {
      p_lock_key: CRON_SYNC_ADVISORY_LOCK_KEY,
    });
    if (error) {
      // Missing helper function is expected until the migration is applied.
      // Fall back to running without a lease rather than failing the run.
      console.warn("cron-sync:lease_unavailable", error.code ?? "unknown");
      return { release: async () => {} };
    }
    if (data !== true) {
      return null;
    }
    return {
      release: async () => {
        try {
          await client.rpc("release_cron_sync_lock", {
            p_lock_key: CRON_SYNC_ADVISORY_LOCK_KEY,
          });
        } catch {
          // A leaked lock self-clears when the DB session ends.
        }
      },
    };
  } catch {
    // Includes a service-role client whose accessor itself throws (e.g. missing
    // env). The lease is an optimisation for correctness under overlap; it must
    // never be the reason a scheduled run cannot execute.
    return { release: async () => {} };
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
  const lease = await acquireRunLease(supabaseAdmin);
  if (!lease) {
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

  try {
    const summary = await executeScheduledMonitoringRun(
      { limit },
      {
        cronDb,
        outboxServices: {
          db: outboxDb,
        },
      },
    );

    const durationMs = Date.now() - startTime;
    console.info(
      `[cron-sync] Scheduled run completed in ${durationMs}ms: attempted=${summary.walletsAttempted}, succeeded=${summary.walletsSucceeded}, failed=${summary.walletsFailed}, inserted=${summary.totalInserted}, duplicates=${summary.totalDuplicates}, alertsEnqueued=${summary.alertsEnqueued}, alertsSent=${summary.alertsSent}`,
    );

    // SURFACE PARTIAL/FAILED RUNS: a run that processed zero wallets, or that
    // failed wallets, must not be reported as a plain success. Monitoring is the
    // product; a silently degraded run is indistinguishable from "no activity".
    const degraded = summary.walletsFailed > 0;
    if (degraded) {
      console.error(
        `[cron-sync] ALERT: ${summary.walletsFailed} wallet(s) failed this run`,
      );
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
      queueFullRejections:
        metricsAfter.queueFullRejections - metricsBefore.queueFullRejections,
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
    await lease.release();
  }
}
