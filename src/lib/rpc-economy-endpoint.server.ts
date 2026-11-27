/**
 * RPC Economy Metrics Endpoint — GET /api/rpc-economy
 *
 * WHAT IT PROVES
 * --------------
 * This is the auditable answer to "how much RPC spend did the Observation Mesh
 * actually remove?". It combines:
 *
 *   - `live`: this process's counters since it started (spend, savings, cache
 *     hits, coalesced joins, reused observations, budget rejections),
 *   - `ledger`: durable totals across every serverless instance for the last N
 *     days (migration 0021),
 *   - `treasury`: the optional daily credit cap and today's spend,
 *   - `pricing`: a USD estimate only when `RPC_CREDIT_USD` is configured.
 *
 * SECURITY: aggregate numbers only. No RPC URL, host, key, wallet address,
 * user id, or transaction signature is ever returned. Safe for public/investor
 * sharing; the data describes the platform's economics, not a customer.
 */

import {
  estimateUsdSaved,
  getRpcEconomySnapshot,
  readDailyCreditBudget,
  readUsdPerCredit,
} from "./rpc-economy";
import { getRpcReadPlaneSnapshot } from "./solana-rpc.server";

const MAX_DAYS = 90;
const MIN_DAYS = 1;

function parseDays(raw: string | null): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 7;
  return Math.max(MIN_DAYS, Math.min(MAX_DAYS, Math.floor(parsed)));
}

export async function handleRpcEconomyRequest(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method not allowed. Use GET." }), {
      status: 405,
      headers: {
        "content-type": "application/json; charset=utf-8",
        allow: "GET, HEAD",
      },
    });
  }

  const url = new URL(request.url);
  const days = parseDays(url.searchParams.get("days"));
  const live = getRpcEconomySnapshot();
  const usdPerCredit = readUsdPerCredit();
  const dailyBudget = readDailyCreditBudget();

  let ledger = {
    available: false,
    days,
    totals: { spentCredits: 0, savedCredits: 0, savedRatio: 0, reusedObservations: 0 },
    daily: [] as Array<{
      day: string;
      spentCredits: number;
      savedCredits: number;
      reusedObservations: number;
      events: number;
    }>,
  };
  let spentToday: number | null = null;

  try {
    const { readRpcEconomyLedger, readTodayRpcSpend } = await import("./rpc-economy-ledger.server");
    ledger = await readRpcEconomyLedger({ days });
    spentToday = await readTodayRpcSpend();
  } catch {
    // Ledger unavailable (migration not applied, Supabase unconfigured). The
    // live counters above remain valid and the response says `available: false`.
  }

  const lifetimeSavedCredits = Math.max(live.savedCredits, ledger.totals.savedCredits);
  const remainingCredits =
    dailyBudget > 0 && typeof spentToday === "number"
      ? Math.max(0, dailyBudget - spentToday)
      : null;

  const body = JSON.stringify({
    ok: true,
    generated_at: new Date().toISOString(),
    window_days: days,
    live: {
      started_at: live.startedAt,
      uptime_ms: live.uptimeMs,
      spent_credits: live.spentCredits,
      saved_credits: live.savedCredits,
      saved_ratio: Number(live.savedRatio.toFixed(4)),
      observations_reused: live.observationsReused,
      cache_hits: live.cacheHits,
      coalesced_calls: live.coalescedCalls,
      budget_rejections: live.budgetRejections,
      by_method: live.byMethod,
    },
    ledger,
    treasury: {
      daily_budget_credits: dailyBudget > 0 ? dailyBudget : null,
      spent_today_credits: spentToday,
      remaining_credits: remainingCredits,
    },
    // Right-of-Way scheduling is part of the economics story: how much work
    // was refused before occupying a slot, how capacity adapted to provider
    // 429s, and how reads were distributed across the human/chain clocks.
    // Aggregate only — never an entity key, address, or operation label.
    read_plane: getRpcReadPlaneSnapshot(),
    pricing: {
      usd_per_credit: usdPerCredit,
      estimated_usd_saved: estimateUsdSaved(lifetimeSavedCredits, usdPerCredit),
    },
  });

  const headers = {
    "content-type": "application/json; charset=utf-8",
    // Metrics are aggregate and non-secret; a short shared cache keeps the
    // endpoint cheap even if an investor dashboard polls it.
    "cache-control": "public, max-age=30, stale-while-revalidate=60",
  };

  if (request.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }
  return new Response(body, { status: 200, headers });
}
