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

    return new Response(
      JSON.stringify({
        ok: true,
        summary,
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
  }
}
