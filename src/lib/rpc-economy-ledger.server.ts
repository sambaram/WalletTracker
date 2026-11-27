/**
 * RPC Economy Ledger — durable, cross-instance savings accounting.
 *
 * `rpc-economy.ts` keeps counters in memory, which is enough to prove a single
 * sync avoided work but useless for an investor metric: serverless instances
 * recycle, and a fleet has many of them. This module drains those counters into
 * `public.rpc_economy_ledger` (migration 0021) through one atomic SQL function,
 * so totals are additive across every instance and survive restarts.
 *
 * DESIGN NOTES
 * ------------
 *  - Flushes are batched: one PostgREST round-trip per run, never one per RPC
 *    call. The ledger must always be cheaper than the credits it records.
 *  - Missing table/function is a normal deployment state (code ships before the
 *    migration). Every function degrades to a no-op and never throws.
 *  - The stored `provider` is a class (`shared` | `dedicated`), never a host:
 *    public metrics must not reveal endpoint identifiers.
 */

import {
  drainRpcEconomyPending,
  type RpcEconomyLedgerEntry,
  type RpcProviderClass,
} from "./rpc-economy";

export const RPC_ECONOMY_TABLE = "rpc_economy_ledger" as const;
export const RPC_ECONOMY_RECORD_FUNCTION = "rpc_economy_record_batch" as const;

type LedgerError = { code?: string | null; message?: string | null } | null;

export type LedgerClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data?: unknown; error: LedgerError }>;
  from: (table: string) => {
    select: (columns: string) => {
      gte: (
        column: string,
        value: string,
      ) => PromiseLike<{ data: unknown[] | null; error: LedgerError }>;
    };
  };
};

export type RpcEconomyLedgerDay = {
  day: string;
  spentCredits: number;
  savedCredits: number;
  reusedObservations: number;
  events: number;
};

export type RpcEconomyLedgerReport = {
  available: boolean;
  days: number;
  totals: {
    spentCredits: number;
    savedCredits: number;
    savedRatio: number;
    reusedObservations: number;
  };
  daily: RpcEconomyLedgerDay[];
};

const EMPTY_REPORT: RpcEconomyLedgerReport = {
  available: false,
  days: 0,
  totals: { spentCredits: 0, savedCredits: 0, savedRatio: 0, reusedObservations: 0 },
  daily: [],
};

function isUnavailable(error: LedgerError): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "42883" || error.code === "PGRST202") return true;
  return /does not exist|schema cache/i.test(error.message ?? "");
}

async function resolveClient(client?: LedgerClient | null): Promise<LedgerClient | null> {
  if (client !== undefined) return client;
  if (typeof process === "undefined") return null;
  const url = process.env["SUPABASE_URL"]?.trim();
  const key =
    process.env["SUPABASE_SECRET_KEY"]?.trim() || process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
  if (!url || !key) return null;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return supabaseAdmin as unknown as LedgerClient;
  } catch {
    return null;
  }
}

/**
 * Flushes pending counters to Postgres.
 *
 * Returns false when the ledger is unavailable or the write failed; callers must
 * NOT treat that as a sync failure. Entries are drained before the write, so a
 * transient failure loses that batch rather than duplicating it on retry —
 * under-counting is safer than inflating a fundraising metric.
 */
export async function flushRpcEconomyLedger(
  options: { client?: LedgerClient | null; day?: string } = {},
): Promise<boolean> {
  const entries = drainRpcEconomyPending();
  if (entries.length === 0) return true;

  const client = await resolveClient(options.client);
  if (!client) return false;

  const day = options.day ?? new Date().toISOString().slice(0, 10);
  const payload = entries.map((entry) => ({
    day,
    kind: entry.kind,
    provider: entry.provider,
    method: entry.method,
    events: entry.events,
    credits: entry.credits,
  }));

  try {
    const { error } = await client.rpc(RPC_ECONOMY_RECORD_FUNCTION, { p_entries: payload });
    if (error) {
      if (!isUnavailable(error)) {
        console.warn("rpc-economy-ledger:write", error.code ?? "unknown");
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Debounced flush for request-scoped syncs.
 *
 * A user-triggered sync produces one or two entries. Writing them immediately
 * would cost more Postgres traffic than the RPC credit they describe, so this
 * waits until enough work has accumulated or enough time has passed. The cron
 * run flushes unconditionally at the end of every cycle.
 */
const FLUSH_MIN_EVENTS = 6;
const FLUSH_MIN_INTERVAL_MS = 30_000;
let lastFlushAttemptMs = 0;

export async function maybeFlushRpcEconomyLedger(
  options: { client?: LedgerClient | null; force?: boolean; nowMs?: number } = {},
): Promise<boolean> {
  const now = options.nowMs ?? Date.now();
  if (!options.force && now - lastFlushAttemptMs < FLUSH_MIN_INTERVAL_MS) {
    return false;
  }
  lastFlushAttemptMs = now;
  return flushRpcEconomyLedger(options.client !== undefined ? { client: options.client } : {});
}

/** Test seam: resets the debounce clock. */
export function resetRpcEconomyLedgerClock(): void {
  lastFlushAttemptMs = 0;
}

function parseLedgerRow(raw: unknown): {
  day: string;
  kind: string;
  provider: RpcProviderClass;
  events: number;
  credits: number;
} | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const day = typeof row["day"] === "string" ? row["day"] : null;
  const kind = typeof row["kind"] === "string" ? row["kind"] : null;
  const provider = row["provider"] === "dedicated" ? "dedicated" : "shared";
  const events = typeof row["events"] === "number" ? row["events"] : Number(row["events"] ?? 0);
  const credits = typeof row["credits"] === "number" ? row["credits"] : Number(row["credits"] ?? 0);
  if (!day || !kind || !Number.isFinite(events) || !Number.isFinite(credits)) return null;
  return { day, kind, provider, events, credits };
}

/**
 * Reads the durable ledger for the metrics endpoint.
 *
 * Returns `available: false` (not an error) when the migration has not been
 * applied, so the endpoint can still report live process counters.
 */
export async function readRpcEconomyLedger(
  options: { client?: LedgerClient | null; days?: number; nowMs?: number } = {},
): Promise<RpcEconomyLedgerReport> {
  const days = Math.max(1, Math.min(90, Math.floor(options.days ?? 7)));
  const client = await resolveClient(options.client);
  if (!client) return { ...EMPTY_REPORT, days };

  const now = options.nowMs ?? Date.now();
  const cutoff = new Date(now - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  try {
    const { data, error } = await client
      .from(RPC_ECONOMY_TABLE)
      .select("day, kind, provider, events, credits")
      .gte("day", cutoff);
    if (error) {
      if (!isUnavailable(error)) {
        console.warn("rpc-economy-ledger:read", error.code ?? "unknown");
      }
      return { ...EMPTY_REPORT, days };
    }

    const byDay = new Map<string, RpcEconomyLedgerDay>();
    let spentCredits = 0;
    let savedCredits = 0;
    let reusedObservations = 0;

    for (const raw of data ?? []) {
      const row = parseLedgerRow(raw);
      if (!row) continue;
      const bucket =
        byDay.get(row.day) ??
        ({
          day: row.day,
          spentCredits: 0,
          savedCredits: 0,
          reusedObservations: 0,
          events: 0,
        } satisfies RpcEconomyLedgerDay);

      bucket.events += row.events;
      if (row.kind === "spent") {
        bucket.spentCredits += row.credits;
        spentCredits += row.credits;
      } else {
        bucket.savedCredits += row.credits;
        savedCredits += row.credits;
        if (row.kind === "reuse") {
          bucket.reusedObservations += row.events;
          reusedObservations += row.events;
        }
      }
      byDay.set(row.day, bucket);
    }

    const total = spentCredits + savedCredits;
    return {
      available: true,
      days,
      totals: {
        spentCredits,
        savedCredits,
        savedRatio: total > 0 ? savedCredits / total : 0,
        reusedObservations,
      },
      daily: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
    };
  } catch {
    return { ...EMPTY_REPORT, days };
  }
}

/**
 * Reads today's spend for the daily treasury guard.
 * Returns null when the ledger is unavailable (guard must fail open: refusing
 * to monitor because accounting is missing would be worse than the overspend).
 */
export async function readTodayRpcSpend(
  options: { client?: LedgerClient | null; day?: string } = {},
): Promise<number | null> {
  const client = await resolveClient(options.client);
  if (!client) return null;
  const day = options.day ?? new Date().toISOString().slice(0, 10);
  try {
    const { data, error } = await client
      .from(RPC_ECONOMY_TABLE)
      .select("day, kind, provider, events, credits")
      .gte("day", day);
    if (error) return null;
    let spent = 0;
    for (const raw of data ?? []) {
      const row = parseLedgerRow(raw);
      if (row && row.day === day && row.kind === "spent") spent += row.credits;
    }
    return spent;
  } catch {
    return null;
  }
}

/** Exported for tests: the entry shape sent to the SQL batch function. */
export type RpcEconomyLedgerPayloadEntry = {
  day: string;
  kind: RpcEconomyLedgerEntry["kind"];
  provider: RpcProviderClass;
  method: string;
  events: number;
  credits: number;
};
