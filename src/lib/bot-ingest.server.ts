/**
 * CADELYT — always-on wallet sweep that runs INSIDE the Fly bot daemon.
 *
 * WHY: real-time ingestion only existed when a browser tab held an SSE listener
 * (QuickNode `logsSubscribe` opens on first listener), plus a once-a-day Vercel
 * cron. Closing the dashboard therefore stopped activity, and alerts only
 * resumed after the user reopened the web app. This module removes that
 * dependency: the daemon sweeps tracked wallets on a timer, through the exact
 * same, already-tested code path the cron endpoint uses.
 *
 * SAFETY: one sweep at a time (no overlap), every failure is swallowed and
 * logged, and the shared cron lease/observation-mesh logic still deduplicates
 * activity so a sweep can never double-alert.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  DEFAULT_CRON_WALLET_BATCH_LIMIT,
  createCronWorkerDb,
  executeScheduledMonitoringRun,
} from "./cron-worker.server";
import { createObservationMeshServices } from "./observation-mesh.server";
import { createSupabaseOutboxDb } from "./telegram-outbox.server";

type SweepResult =
  | { skipped: true }
  | { skipped: false; ok: true; attempted: number; inserted: number; alertsEnqueued: number }
  | { skipped: false; ok: false };

let sweeping = false;

export function isBotIngestSweeping(): boolean {
  return sweeping;
}

/** One bounded pass over the fair wallet batch + the curated catalog. */
export async function runBotIngestSweep(
  limit: number = DEFAULT_CRON_WALLET_BATCH_LIMIT,
): Promise<SweepResult> {
  if (sweeping) return { skipped: true };
  sweeping = true;
  try {
    const cronDb = createCronWorkerDb(supabaseAdmin as never);
    const observationMesh = createObservationMeshServices({ client: supabaseAdmin as never });
    const outboxDb = createSupabaseOutboxDb(supabaseAdmin);

    const summary = await executeScheduledMonitoringRun(
      { limit, abortSignal: new AbortController().signal },
      {
        cronDb,
        isLeaseStale: () => false,
        observationServices: {
          findObservations: observationMesh.findObservations,
          recordObservations: observationMesh.recordObservations,
        },
        outboxServices: { db: outboxDb },
      },
    );

    console.info(
      `[bot-ingest] attempted=${summary.walletsAttempted} ok=${summary.walletsSucceeded} failed=${summary.walletsFailed} inserted=${summary.totalInserted} alertsEnqueued=${summary.alertsEnqueued} alertsSent=${summary.alertsSent}`,
    );

    return {
      skipped: false,
      ok: true,
      attempted: summary.walletsAttempted,
      inserted: summary.totalInserted,
      alertsEnqueued: summary.alertsEnqueued,
    };
  } catch (error) {
    console.error(
      "[bot-ingest] sweep failed:",
      error instanceof Error ? error.message : "unknown",
    );
    return { skipped: false, ok: false };
  } finally {
    sweeping = false;
  }
}

/** Starts the timer; returns a stop function for graceful shutdown/tests. */
export function startBotIngestLoop(intervalMs: number): () => void {
  const timer = setInterval(() => {
    void runBotIngestSweep();
  }, intervalMs);
  // Never keep the process alive just for the sweep timer.
  if (typeof timer.unref === "function") timer.unref();
  return () => clearInterval(timer);
}
