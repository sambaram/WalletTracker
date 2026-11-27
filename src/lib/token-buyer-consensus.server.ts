/**
 * Token Buyer Consensus — "how many KOLs bought this coin?"
 *
 * Used by Telegram alerts to append a consensus line such as:
 *
 *   👥 KOL buyers: 7 · 12 tracked wallets (24h)
 *
 * KOL DEFINITION (deliberately explicit):
 *   - every active address in the curated smart-money catalog, plus
 *   - every distinct tracked wallet tagged `smart-money`, `whale`, or `kol`.
 *
 * The count is DISTINCT ADDRESSES, so two users watching the same KOL count
 * once. It is computed retroactively from `wallet_activity` (no new ingestion
 * table), restricted to successful swaps with a positive token delta in the
 * window. A missing migration degrades to "no line", never to a failed alert.
 *
 * Server-only: reads the service-role Supabase client.
 */

import { QUOTE_MINTS } from "./telegram-alert";

export const TOKEN_BUYER_WINDOW_HOURS = 24;
const CACHE_TTL_MS = 60_000;
const NEGATIVE_CACHE_TTL_MS = 30_000;
const CACHE_MAX_ENTRIES = 500;
const MINT_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export type TokenBuyerConsensus = {
  /** Distinct KOL addresses that bought the token in the window. */
  kolBuyers: number;
  /** Distinct tracked addresses that bought the token in the window. */
  walletBuyers: number;
  /** Window used for both counts. */
  windowHours: number;
};

type ConsensusError = { code?: string | null; message?: string | null } | null;

type ConsensusClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data?: unknown; error: ConsensusError }>;
};

type CacheEntry = { value: TokenBuyerConsensus | null; expiresAt: number };

const cache = new Map<string, CacheEntry>();

/** Test seam: clears the process-local consensus cache. */
export function resetTokenBuyerConsensusCache(): void {
  cache.clear();
}

function cacheKey(mint: string, hours: number): string {
  return `${mint}:${hours}`;
}

function readCache(key: string, nowMs: number): CacheEntry | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    cache.delete(key);
    return null;
  }
  return entry;
}

function writeCache(
  key: string,
  value: TokenBuyerConsensus | null,
  nowMs: number,
  ttlMs: number,
): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: nowMs + ttlMs });
}

function isMissingFunction(error: ConsensusError): boolean {
  if (!error) return false;
  if (error.code === "PGRST202" || error.code === "42883" || error.code === "42P01") return true;
  return /does not exist|schema cache|function .* not found/i.test(error.message ?? "");
}

function toCount(value: unknown): number | null {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.min(1_000_000, Math.floor(parsed));
}

async function resolveClient(client?: ConsensusClient | null): Promise<ConsensusClient | null> {
  if (client !== undefined) return client;
  if (typeof process === "undefined") return null;
  const url = process.env["SUPABASE_URL"]?.trim();
  const key =
    process.env["SUPABASE_SECRET_KEY"]?.trim() || process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
  if (!url || !key) return null;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return supabaseAdmin as unknown as ConsensusClient;
  } catch {
    return null;
  }
}

/**
 * Reads the distinct KOL / tracked-wallet buyer counts for one token.
 *
 * Returns null when the token is invalid, a quote asset, the database is
 * unavailable, or migration 0022 is absent. Callers must treat null as
 * "omit the consensus line".
 */
export async function getTokenBuyerConsensus(
  mint: string,
  options: {
    hours?: number;
    client?: ConsensusClient | null;
    nowMs?: number;
    skipCache?: boolean;
  } = {},
): Promise<TokenBuyerConsensus | null> {
  const cleanMint = typeof mint === "string" ? mint.trim() : "";
  if (!MINT_REGEX.test(cleanMint) || QUOTE_MINTS.has(cleanMint)) return null;

  const hours = Math.max(1, Math.min(168, Math.floor(options.hours ?? TOKEN_BUYER_WINDOW_HOURS)));
  const nowMs = options.nowMs ?? Date.now();
  const key = cacheKey(cleanMint, hours);

  if (!options.skipCache) {
    const cached = readCache(key, nowMs);
    if (cached) return cached.value;
  }

  const client = await resolveClient(options.client);
  if (!client) {
    writeCache(key, null, nowMs, NEGATIVE_CACHE_TTL_MS);
    return null;
  }

  try {
    const since = new Date(nowMs - hours * 60 * 60 * 1000).toISOString();
    const { data, error } = await client.rpc("token_buyer_consensus", {
      p_mint: cleanMint,
      p_since: since,
    });

    if (error) {
      if (!isMissingFunction(error)) {
        console.warn("token-buyer-consensus:query", error.code ?? "unknown");
      }
      writeCache(key, null, nowMs, NEGATIVE_CACHE_TTL_MS);
      return null;
    }

    const rows = Array.isArray(data) ? data : data ? [data] : [];
    const row = rows[0] as Record<string, unknown> | undefined;
    const kolBuyers = toCount(row?.["kol_bought"]);
    const walletBuyers = toCount(row?.["wallets_bought"]);
    if (kolBuyers === null || walletBuyers === null) {
      writeCache(key, null, nowMs, NEGATIVE_CACHE_TTL_MS);
      return null;
    }

    const consensus: TokenBuyerConsensus = { kolBuyers, walletBuyers, windowHours: hours };
    writeCache(key, consensus, nowMs, CACHE_TTL_MS);
    return consensus;
  } catch {
    writeCache(key, null, nowMs, NEGATIVE_CACHE_TTL_MS);
    return null;
  }
}

/**
 * Convenience gate for alert paths: only BUY/SWAP contexts ask for consensus.
 * A SELL alert must never print "KOL buyers" for a position being exited.
 */
export async function getBuyerConsensusForActivity(activity: {
  token_mint?: string | null;
  classification?: string | null;
  swap_direction?: "buy" | "sell" | "swap" | null;
}): Promise<TokenBuyerConsensus | null> {
  if (activity.classification !== "swap") return null;
  if (activity.swap_direction === "sell") return null;
  const mint = typeof activity.token_mint === "string" ? activity.token_mint.trim() : "";
  if (!mint) return null;
  return getTokenBuyerConsensus(mint);
}
