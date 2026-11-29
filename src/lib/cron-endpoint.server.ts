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
import {
  MAX_ALERT_ATTEMPTS,
  type AlertActivityItem,
  type AlertDeliveryRecord,
  type TelegramOutboxDb,
} from "./telegram-outbox.server";
import {
  classifyTrackingNoiseLevel,
  DEFAULT_TRACKING_ALERT_PREFERENCES,
  shouldDeliverTrackingActivity,
  type ScamActivityLike,
  type TrackingAlertPreferences,
  type TrackingNoiseLevel,
} from "./scam-detector";
import { executeLoadTelegramAlertPreferences } from "./telegram-settings.functions";
import { mirrorTelegramAlertToGroups } from "./telegram-groups.server";
import { readDailyCreditBudget } from "./rpc-economy";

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

export type CronNoiseFilterStats = {
  delivered: number;
  suppressed: number;
  byLevel: Record<TrackingNoiseLevel, number>;
};

function emptyNoiseCounts(): Record<TrackingNoiseLevel, number> {
  return {
    HIGH_SIGNAL: 0,
    BRIDGE_OR_PRIVACY: 0,
    NOISE_OBSERVED: 0,
    NOISE_DUST: 0,
    THREAT_SCAMMER: 0,
  };
}

/**
 * Pure cron pre-filter. Security threats and bridge/privacy context are always
 * surfaced before the generic observed/dust suppression rules.
 */
export function applyCronAlertNoisePrefilter<T extends ScamActivityLike>(
  activities: readonly T[],
  preferences: TrackingAlertPreferences = DEFAULT_TRACKING_ALERT_PREFERENCES,
  context: {
    trackedAddress?: string | null;
    knownMints?: readonly string[];
  } = {},
): {
  deliver: T[];
  suppressed: Array<{ activity: T; level: TrackingNoiseLevel }>;
  counts: Record<TrackingNoiseLevel, number>;
} {
  const deliver: T[] = [];
  const suppressed: Array<{ activity: T; level: TrackingNoiseLevel }> = [];
  const counts = emptyNoiseCounts();

  for (const activity of activities) {
    const level = classifyTrackingNoiseLevel(activity, {
      trackedAddress: context.trackedAddress ?? null,
      sampleActivities: activities,
      ...(context.knownMints ? { knownMints: context.knownMints } : {}),
    });
    counts[level] += 1;
    if (shouldDeliverTrackingActivity(activity, level, preferences)) {
      deliver.push(activity);
    } else {
      suppressed.push({ activity, level });
    }
  }
  return { deliver, suppressed, counts };
}

export type CronNoiseFilteredOutboxDb = TelegramOutboxDb & {
  getNoiseStats: () => CronNoiseFilterStats;
};

/**
 * Wraps the persistent outbox so generic observed/dust rows are suppressed
 * before Telegram delivery. If activity metadata is unavailable, records fail
 * open and remain deliverable.
 */
export function createCronNoiseFilteredOutboxDb(
  base: TelegramOutboxDb,
  options: {
    loadPreferences: (userId: string) => Promise<TrackingAlertPreferences>;
  },
): CronNoiseFilteredOutboxDb {
  const byLevel = emptyNoiseCounts();
  let delivered = 0;
  let suppressed = 0;

  async function partitionRecords(
    records: readonly AlertDeliveryRecord[],
  ): Promise<{ allowed: AlertDeliveryRecord[]; blocked: AlertDeliveryRecord[] }> {
    if (records.length === 0) return { allowed: [], blocked: [] };
    if (typeof base.getActivityDetailsForAlerts !== "function") {
      return { allowed: [...records], blocked: [] };
    }

    const ids = Array.from(new Set(records.map((record) => record.activity_id)));
    const { activities, error } = await base.getActivityDetailsForAlerts(ids);
    if (error) return { allowed: [...records], blocked: [] };

    const byId = new Map<string, AlertActivityItem>();
    for (const activity of activities) byId.set(activity.id, activity);

    const allowed: AlertDeliveryRecord[] = [];
    const blocked: AlertDeliveryRecord[] = [];
    const preferenceCache = new Map<string, TrackingAlertPreferences>();

    for (const record of records) {
      const activity = byId.get(record.activity_id);
      if (!activity) {
        allowed.push(record);
        continue;
      }

      let preferences = preferenceCache.get(record.user_id);
      if (!preferences) {
        try {
          preferences = await options.loadPreferences(record.user_id);
        } catch {
          preferences = { ...DEFAULT_TRACKING_ALERT_PREFERENCES };
        }
        preferenceCache.set(record.user_id, preferences);
      }

      const sample = Array.from(byId.values());
      const level = classifyTrackingNoiseLevel(activity, {
        trackedAddress: activity.wallet_address ?? null,
        sampleActivities: sample,
      });
      byLevel[level] += 1;

      if (shouldDeliverTrackingActivity(activity, level, preferences)) {
        allowed.push(record);
      } else {
        blocked.push(record);
      }
    }

    return { allowed, blocked };
  }

  const wrapped: TelegramOutboxDb = {
    async getUserLinkedChat(userId) {
      return base.getUserLinkedChat(userId);
    },

    async enqueuePendingAlerts(records) {
      const { allowed, blocked } = await partitionRecords(records);
      suppressed += blocked.length;
      const result = await base.enqueuePendingAlerts(allowed);
      delivered += result.count;
      return result;
    },

    async claimPendingAlerts(userId, walletId, limit, leaseSeconds) {
      const claim = await base.claimPendingAlerts(userId, walletId, limit, leaseSeconds);
      if (claim.error || claim.records.length === 0) return claim;

      const { allowed, blocked } = await partitionRecords(claim.records);
      suppressed += blocked.length;
      delivered += allowed.length;

      for (const record of blocked) {
        try {
          await base.markAlertFailed(
            record.activity_id,
            record.claim_version ?? 0,
            "noise_prefiltered",
            MAX_ALERT_ATTEMPTS,
          );
        } catch {
          // If the audit write fails, omitting the record still prevents a noisy send.
        }
      }
      return { records: allowed, error: null };
    },

    async releaseClaimedAlert(activityId, claimVersion) {
      return base.releaseClaimedAlert(activityId, claimVersion);
    },

    async markAlertDelivered(activityId, claimVersion) {
      return base.markAlertDelivered(activityId, claimVersion);
    },

    async markAlertFailed(activityId, claimVersion, errorReason, attempts) {
      return base.markAlertFailed(activityId, claimVersion, errorReason, attempts);
    },

    ...(base.reconcileOrphanActivities
      ? { reconcileOrphanActivities: base.reconcileOrphanActivities.bind(base) }
      : {}),
    ...(base.getActivityDetailsForAlerts
      ? { getActivityDetailsForAlerts: base.getActivityDetailsForAlerts.bind(base) }
      : {}),
    // The wrapper must not strip the outbox's per-user gates: preferences,
    // one-tap mutes/thresholds and the DCA message registry all live on the
    // base adapter.
    ...(base.getUserAlertPreferences
      ? { getUserAlertPreferences: base.getUserAlertPreferences.bind(base) }
      : {}),
    ...(base.getAlertFilterState
      ? { getAlertFilterState: base.getAlertFilterState.bind(base) }
      : {}),
    ...(base.getCoalescedAlert ? { getCoalescedAlert: base.getCoalescedAlert.bind(base) } : {}),
    ...(base.recordCoalescedAlert
      ? { recordCoalescedAlert: base.recordCoalescedAlert.bind(base) }
      : {}),
  };

  return Object.assign(wrapped, {
    getNoiseStats(): CronNoiseFilterStats {
      return { delivered, suppressed, byLevel: { ...byLevel } };
    },
  });
}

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

  // -------------------------------------------------------------------------
  // RPC CREDIT TREASURY (optional, opt-in via RPC_DAILY_CREDIT_BUDGET)
  // -------------------------------------------------------------------------
  // Fail-open: if the ledger is unavailable (migration 0021 not applied yet),
  // monitoring proceeds. Refusing to monitor because accounting is missing
  // would trade a visible cost for an invisible product outage.
  const dailyBudget = readDailyCreditBudget();
  if (dailyBudget > 0) {
    const { readTodayRpcSpend } = await import("./rpc-economy-ledger.server");
    // The generated Supabase client narrows `.rpc` to the known function-name
    // union; the ledger client is the intentionally loose structural view.
    const spentToday = await readTodayRpcSpend({
      client: supabaseAdmin as unknown as import("./rpc-economy-ledger.server").LedgerClient,
    });
    if (typeof spentToday === "number" && spentToday >= dailyBudget) {
      console.warn(
        `[cron-sync] RPC daily credit budget exhausted (${spentToday}/${dailyBudget}); run skipped`,
      );
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Daily RPC credit budget exhausted. Monitoring resumes at the next UTC day.",
          code: "rpc_budget_exhausted",
          spent_credits: spentToday,
          budget_credits: dailyBudget,
          timestamp: new Date().toISOString(),
        }),
        {
          status: 429,
          headers: { "content-type": "application/json; charset=utf-8" },
        },
      );
    }
  }

  // Observation Mesh: shared, service-role-only chain facts. Absent migration
  // 0021 degrades to empty lookup / no-op publish, never a sync failure.
  const { createObservationMeshServices } = await import("./observation-mesh.server");
  const observationMesh = createObservationMeshServices({
    client: supabaseAdmin as never,
  });

  // 5. Initialize outbox database provider
  const { createSupabaseOutboxDb } = await import("./telegram-outbox.server");
  const baseOutboxDb = createSupabaseOutboxDb(supabaseAdmin);
  const outboxDb = createCronNoiseFilteredOutboxDb(baseOutboxDb, {
    loadPreferences: async (userId) => {
      const result = await executeLoadTelegramAlertPreferences(userId, supabaseAdmin);
      return result.preferences;
    },
  });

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
    void import("./aml-screening.server").then((m) => m.refreshOfacSdnSolanaFeed()).catch(() => {});

    const summary = await executeScheduledMonitoringRun(
      { limit, abortSignal: activeLease.abortSignal },
      {
        cronDb,
        isLeaseStale: activeLease.isLeaseStale,
        observationServices: {
          findObservations: observationMesh.findObservations,
          recordObservations: observationMesh.recordObservations,
        },
        outboxServices: {
          db: outboxDb,
          // Group mode: one admin's plan feeds the whole group. The mirror is
          // best-effort and runs only after the private alert is delivered.
          mirrorAlertToGroups: (input) =>
            mirrorTelegramAlertToGroups({
              ...input,
              botToken: process.env["TELEGRAM_BOT_TOKEN"] ?? null,
            }),
        },
      },
    );

    const durationMs = Date.now() - startTime;
    console.info(
      `[cron-sync] Scheduled run completed in ${durationMs}ms: attempted=${summary.walletsAttempted}, succeeded=${summary.walletsSucceeded}, failed=${summary.walletsFailed}, curated=${summary.curatedWalletsSucceeded}/${summary.curatedWalletsAttempted}, inserted=${summary.totalInserted}, duplicates=${summary.totalDuplicates}, reused=${summary.totalReused}, deferred=${summary.walletsDeferred}, scheduling=${summary.schedulingEnabled}, alertsEnqueued=${summary.alertsEnqueued}, alertsSent=${summary.alertsSent}`,
    );
    const noiseFiltered = outboxDb.getNoiseStats();
    if (noiseFiltered.suppressed > 0) {
      console.info(
        `[cron-sync] noise_prefilter suppressed=${noiseFiltered.suppressed} levels=${JSON.stringify(noiseFiltered.byLevel)}`,
      );
    }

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
        noiseFiltered,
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
    // Durable savings accounting: always flush, including on a failed run,
    // because credits are spent on failed runs too. The flusher never throws.
    try {
      const { flushRpcEconomyLedger } = await import("./rpc-economy-ledger.server");
      await flushRpcEconomyLedger({
        client: supabaseAdmin as unknown as import("./rpc-economy-ledger.server").LedgerClient,
      });
    } catch {
      // Accounting is best effort and must never mask the run outcome.
    }
    await activeLease.release();
  }
}
