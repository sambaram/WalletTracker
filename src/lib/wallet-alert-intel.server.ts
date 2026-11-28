/**
 * CADELYT — server-side Wallet Intelligence enrichment for Telegram alerts.
 *
 * Two independent lookups, both cached and both fail-open (a missing migration,
 * a cold RPC or an unconfigured client simply omits the alert line):
 *
 *  1. `getWalletAlertIntel` — realized 7D PnL / win rate for one wallet from
 *     `wallet_activity`, plus a "fresh wallet" verdict that requires chain
 *     evidence (short transaction history whose first transaction is recent)
 *     and resolves the funding venue through the known-entity catalogue.
 *  2. `getTrackedWalletBurst` — multi-wallet confluence: how many distinct
 *     tracked/curated wallets bought one mint inside a short window.
 *
 * Server-only: reads the service-role Supabase client and the Solana RPC.
 */

import { unpackTokenDeltasAndIntelligence } from "./activity.functions";
import {
  getSignaturesForAddress,
  getTransaction,
  readRpcConfig,
  type RawTransaction,
  type RpcConfig,
} from "./solana-rpc.server";
import { isValidSolanaAddress } from "./solana";
import { resolveSolanaEntity } from "./wallet-intelligence-algo";
import {
  computeWalletTradingStats,
  countWalletBuysByMint,
  CONFLUENCE_MIN_WALLETS,
  CONFLUENCE_WINDOW_SECONDS,
  WALLET_BASELINE_WINDOW_DAYS,
  WALLET_INTEL_WINDOW_DAYS,
  type AlertBuyBaseline,
  type AlertConfluenceBurst,
  type AlertWalletIntel,
  type FreshWalletIntel,
  type WalletIntelRow,
} from "./wallet-alert-intel";

/** Bounded scan so one alert can never read a wallet's entire history. */
export const WALLET_INTEL_MAX_ROWS = 500;

/** A wallet is "fresh" only while its first transaction is younger than this. */
export const FRESH_WALLET_WINDOW_HOURS = 72;

/**
 * History probe size. A wallet with at least this many signatures is treated as
 * established, so a user adding a well-known whale never gets a "fresh" label.
 */
export const FRESH_HISTORY_PROBE_LIMIT = 25;

const CACHE_TTL_MS = 5 * 60_000;
const NEGATIVE_CACHE_TTL_MS = 30 * 60_000;
const CACHE_MAX_ENTRIES = 500;
const MINT_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Normalizes a user id for the private-list scope; null means "global". */
function normalizeUserScope(userId: string | null | undefined): string | null {
  if (typeof userId !== "string") return null;
  const clean = userId.trim();
  return UUID_REGEX.test(clean) ? clean.toLowerCase() : null;
}

type IntelError = { code?: string | null; message?: string | null } | null;

type IntelQueryResult = { data: Record<string, unknown>[] | null; error: IntelError };

type IntelQuery = {
  gte: (column: string, value: unknown) => IntelQuery;
  order: (column: string, opts: { ascending: boolean }) => IntelQuery;
  limit: (count: number) => PromiseLike<IntelQueryResult>;
};

type IntelClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: unknown) => IntelQuery;
    };
  };
  rpc?: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data?: unknown; error: IntelError }>;
};

export type FunderAttribution = {
  label: string | null;
  category: "cex" | "bridge" | "mixer" | "ofac" | "wallet" | "dex" | null;
};

type CacheEntry<T> = { value: T; expiresAt: number };

const intelCache = new Map<string, CacheEntry<AlertWalletIntel | null>>();
const burstCache = new Map<string, CacheEntry<AlertConfluenceBurst | null>>();

/** Test seam: clears both process-local caches. */
export function resetWalletAlertIntelCache(): void {
  intelCache.clear();
  burstCache.clear();
}

function readCache<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  nowMs: number,
): CacheEntry<T> | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    cache.delete(key);
    return null;
  }
  return entry;
}

function writeCache<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  nowMs: number,
  ttlMs: number,
): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: nowMs + ttlMs });
}

async function resolveClient(client?: IntelClient | null): Promise<IntelClient | null> {
  if (client !== undefined) return client;
  if (typeof process === "undefined") return null;
  const url = process.env["SUPABASE_URL"]?.trim();
  const key =
    process.env["SUPABASE_SECRET_KEY"]?.trim() || process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
  if (!url || !key) return null;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return supabaseAdmin as unknown as IntelClient;
  } catch {
    return null;
  }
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

function toIso(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

/** "Binance Hot Wallet" -> "Binance"; leaves plain labels untouched. */
function shortenVenueLabel(label: string | null): string | null {
  if (!label) return null;
  const trimmed = label
    .replace(/\s*(hot\s*)?wallet(\s*\d+)?$/i, "")
    .replace(/\s*(router|program|v\d+)$/i, "")
    .trim();
  return trimmed || label;
}

async function readWalletRows(
  client: IntelClient,
  address: string,
  sinceIso: string,
): Promise<WalletIntelRow[]> {
  let query: IntelQuery;
  try {
    query = client
      .from("wallet_activity")
      .select("signature, block_time, status, classification, token_deltas")
      .eq("address", address)
      .gte("block_time", sinceIso)
      // Newest-first so the bounded 500-row scan covers the recent window;
      // the pure stats function re-sorts ascending for cost-basis accounting.
      .order("block_time", { ascending: false });
  } catch {
    return [];
  }

  let data: Record<string, unknown>[] | null;
  try {
    const res = await query.limit(WALLET_INTEL_MAX_ROWS);
    data = res.data;
  } catch {
    data = null;
  }
  if (!Array.isArray(data)) return [];

  return data.map((row) => {
    const { token_deltas, intelligence } = unpackTokenDeltasAndIntelligence(row["token_deltas"]);
    return {
      signature: typeof row["signature"] === "string" ? row["signature"] : null,
      block_time: typeof row["block_time"] === "string" ? row["block_time"] : null,
      status: typeof row["status"] === "string" ? row["status"] : null,
      classification: typeof row["classification"] === "string" ? row["classification"] : null,
      token_deltas,
      sol_delta_lamports:
        intelligence?.sol_delta_lamports ?? intelligence?.wallet?.sol_delta_lamports ?? null,
    } satisfies WalletIntelRow;
  });
}

/** Earliest row we ever ingested for this address (any user). */
async function readFirstSeen(client: IntelClient, address: string): Promise<string | null> {
  try {
    const { data } = await client
      .from("wallet_activity")
      .select("block_time")
      .eq("address", address)
      .order("block_time", { ascending: true })
      .limit(1);
    const row = Array.isArray(data) ? data[0] : null;
    return row ? toIso(row["block_time"]) : null;
  } catch {
    return null;
  }
}
const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";

/**
 * Extracts the largest inbound SOL transfer to `address` from the wallet's
 * first transaction. Only decoded `system.transfer` instructions count; nothing
 * is inferred from heuristics, so an unattributable funder prints no venue.
 */
function extractInboundSol(tx: RawTransaction | null, address: string): string | null {
  if (!tx) return null;
  const rawKeys = tx.transaction?.message?.accountKeys ?? [];
  const accountKeys = rawKeys.map((k) => (typeof k === "string" ? k : (k?.pubkey ?? "")));
  let best: { source: string; lamports: bigint } | null = null;

  const scan = (instructions: unknown): void => {
    if (!Array.isArray(instructions)) return;
    for (const ix of instructions) {
      if (!ix || typeof ix !== "object") continue;
      const obj = ix as Record<string, unknown>;
      const programId =
        typeof obj["programId"] === "string"
          ? obj["programId"]
          : typeof obj["programIdIndex"] === "number"
            ? accountKeys[obj["programIdIndex"] as number]
            : undefined;
      if (programId !== SYSTEM_PROGRAM_ID) continue;

      const parsed = obj["parsed"];
      if (!parsed || typeof parsed !== "object") continue;
      const parsedObj = parsed as Record<string, unknown>;
      const type = parsedObj["type"];
      if (type !== "transfer" && type !== "transferWithSeed") continue;
      const info = parsedObj["info"];
      if (!info || typeof info !== "object") continue;

      const infoObj = info as Record<string, unknown>;
      const source = typeof infoObj["source"] === "string" ? infoObj["source"] : "";
      const destination = typeof infoObj["destination"] === "string" ? infoObj["destination"] : "";
      if (destination !== address || !source || source === address) continue;

      const rawLamports = infoObj["lamports"];
      const lamports =
        typeof rawLamports === "number" && Number.isSafeInteger(rawLamports) && rawLamports > 0
          ? BigInt(rawLamports)
          : typeof rawLamports === "string" && /^\d+$/.test(rawLamports)
            ? BigInt(rawLamports)
            : 0n;
      if (lamports <= 0n) continue;
      if (!best || lamports > best.lamports) best = { source, lamports };
    }
  };

  scan(tx.transaction?.message?.instructions);
  for (const group of tx.meta?.innerInstructions ?? []) {
    if (group && typeof group === "object" && "instructions" in group) {
      scan((group as { instructions?: unknown[] }).instructions);
    }
  }

  return best ? (best as { source: string }).source : null;
}

/**
 * Chain probe for genuinely fresh wallets: two bounded RPC calls
 * (`getSignaturesForAddress` + `getTransaction` on the oldest signature).
 * Returns null whenever the evidence is missing, the history is long, or the
 * first transaction is older than the freshness window.
 */
export async function probeFreshWalletFunder(
  address: string,
  options: {
    nowMs?: number;
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<{ firstSeenAt: string; ageMinutes: number; funder: FunderAttribution | null } | null> {
  const clean = typeof address === "string" ? address.trim() : "";
  if (!isValidSolanaAddress(clean)) return null;

  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
  if (env["VITEST"] === "true") return null;

  const fetchImpl = options.fetchImpl ?? fetch;
  let config: RpcConfig | null = null;
  try {
    config = readRpcConfig(env);
  } catch {
    config = null;
  }
  if (!config) return null;

  const nowMs = options.nowMs ?? Date.now();

  try {
    const signatures = await getSignaturesForAddress(
      config,
      clean,
      FRESH_HISTORY_PROBE_LIMIT,
      fetchImpl,
    );
    if (signatures.length === 0) return null;
    // A full page means there may be more history: treat as established.
    if (signatures.length >= FRESH_HISTORY_PROBE_LIMIT) return null;

    const oldest = signatures[signatures.length - 1];
    const firstBlockTime = typeof oldest?.blockTime === "number" ? oldest.blockTime : null;
    if (firstBlockTime === null) return null;

    const ageMinutes = Math.max(0, Math.round((nowMs - firstBlockTime * 1000) / 60_000));
    if (ageMinutes > FRESH_WALLET_WINDOW_HOURS * 60) return null;

    const tx = oldest?.signature ? await getTransaction(config, oldest.signature, fetchImpl) : null;
    const funderAddress = extractInboundSol(tx, clean);
    const funder: FunderAttribution | null = funderAddress
      ? (() => {
          const entity = resolveSolanaEntity(funderAddress);
          return { label: shortenVenueLabel(entity.label), category: entity.category };
        })()
      : null;

    return {
      firstSeenAt: new Date(firstBlockTime * 1000).toISOString(),
      ageMinutes,
      funder,
    };
  } catch {
    return null;
  }
}

export type WalletAlertIntelOptions = {
  client?: IntelClient | null;
  nowMs?: number;
  skipCache?: boolean;
  windowDays?: number;
  /**
   * When set, the result also carries a 30D buy-size baseline and the number of
   * counted buys of this mint, which the alert formatter turns into the
   * conviction tag. Omitted for the dashboard's plain PnL line.
   */
  mint?: string | null;
  /** Test seam: resolve the wallet's first funder without touching the RPC. */
  resolveFunder?: (address: string) => Promise<FunderAttribution | null>;
};

/**
 * Wallet intelligence for one tracked address.
 *
 * Returns null when the wallet has no usable evidence inside the window, so the
 * alert simply omits the line instead of printing an empty "0 PnL" claim.
 */
export async function getWalletAlertIntel(
  address: string,
  options: WalletAlertIntelOptions = {},
): Promise<AlertWalletIntel | null> {
  const clean = typeof address === "string" ? address.trim() : "";
  if (!isValidSolanaAddress(clean)) return null;

  const windowDays = Math.max(
    1,
    Math.min(30, Math.floor(options.windowDays ?? WALLET_INTEL_WINDOW_DAYS)),
  );
  const mint = typeof options.mint === "string" ? options.mint.trim() : "";
  const nowMs = options.nowMs ?? Date.now();
  const cacheKey = `intel:${clean}:${windowDays}:${mint || "none"}`;

  if (!options.skipCache) {
    const cached = readCache(intelCache, cacheKey, nowMs);
    if (cached) return cached.value;
  }

  const client = await resolveClient(options.client);
  if (!client) {
    writeCache(intelCache, cacheKey, null, nowMs, NEGATIVE_CACHE_TTL_MS);
    return null;
  }

  // One read covers both the short PnL window and the 30D buy-size baseline.
  const readDays = Math.max(windowDays, WALLET_BASELINE_WINDOW_DAYS);
  const sinceIso = new Date(nowMs - readDays * 24 * 60 * 60 * 1000).toISOString();
  const [rows, firstSeenAt] = await Promise.all([
    readWalletRows(client, clean, sinceIso),
    readFirstSeen(client, clean),
  ]);

  const stats = computeWalletTradingStats(rows, { windowDays, nowMs });
  const baselineStats = computeWalletTradingStats(rows, {
    windowDays: WALLET_BASELINE_WINDOW_DAYS,
    nowMs,
  });
  const mintBuysByMint = countWalletBuysByMint(rows, {
    windowDays: WALLET_BASELINE_WINDOW_DAYS,
    nowMs,
  });
  const baseline: AlertBuyBaseline = {
    windowDays: WALLET_BASELINE_WINDOW_DAYS,
    buys: baselineStats.buys,
    avgBuySol: baselineStats.avgBuySol,
    mintBuys: mint && MINT_REGEX.test(mint) ? (mintBuysByMint[mint] ?? 0) : null,
    mintBuysByMint,
  };

  // The database first-seen is only a cheap pre-filter: a wallet added today may
  // be years old, so freshness additionally requires short on-chain history.
  const firstSeenMs = firstSeenAt ? Date.parse(firstSeenAt) : Number.NaN;
  const possiblyFresh =
    Number.isFinite(firstSeenMs) &&
    nowMs - firstSeenMs <= FRESH_WALLET_WINDOW_HOURS * 60 * 60 * 1000;

  let fresh: FreshWalletIntel | null = null;
  if (possiblyFresh) {
    if (typeof options.resolveFunder === "function") {
      const funder = await options.resolveFunder(clean).catch(() => null);
      fresh = {
        firstSeenAt: firstSeenAt as string,
        ageMinutes: Math.max(0, Math.round((nowMs - firstSeenMs) / 60_000)),
        funderLabel: funder?.label ?? null,
        funderCategory: funder?.category ?? null,
      };
    } else {
      const probe = await probeFreshWalletFunder(clean, { nowMs });
      if (probe) {
        fresh = {
          firstSeenAt: probe.firstSeenAt,
          ageMinutes: probe.ageMinutes,
          funderLabel: probe.funder?.label ?? null,
          funderCategory: probe.funder?.category ?? null,
        };
      }
    }
  }

  if (stats.swaps === 0 && !fresh) {
    writeCache(intelCache, cacheKey, null, nowMs, NEGATIVE_CACHE_TTL_MS);
    return null;
  }

  const intel: AlertWalletIntel = {
    address: clean,
    windowDays,
    stats,
    fresh,
    baseline,
  };
  writeCache(intelCache, cacheKey, intel, nowMs, CACHE_TTL_MS);
  return intel;
}

export type ConfluenceOptions = {
  client?: IntelClient | null;
  nowMs?: number;
  windowSeconds?: number;
  skipCache?: boolean;
  /**
   * Scope the burst to one user's private watchlist. When omitted (or not a
   * UUID) the burst covers the global curated + tracked set, which is what the
   * operator feed wants.
   */
  userId?: string | null;
};

/**
 * Multi-wallet confluence: how many distinct tracked/curated wallets bought
 * `mint` inside the window and how wide the buy spread was. Returns null below
 * the two-wallet threshold, for quote assets, invalid mints, or when the
 * migration is absent.
 */
export async function getTrackedWalletBurst(
  mint: string,
  options: ConfluenceOptions = {},
): Promise<AlertConfluenceBurst | null> {
  const cleanMint = typeof mint === "string" ? mint.trim() : "";
  if (!MINT_REGEX.test(cleanMint)) return null;
  if (cleanMint === "So11111111111111111111111111111111111111112") return null;

  const windowSeconds = Math.max(
    30,
    Math.min(3_600, Math.floor(options.windowSeconds ?? CONFLUENCE_WINDOW_SECONDS)),
  );
  const nowMs = options.nowMs ?? Date.now();
  const userScope = normalizeUserScope(options.userId);
  const cacheKey = `burst:${cleanMint}:${windowSeconds}:${userScope ?? "global"}`;

  if (!options.skipCache) {
    const cached = readCache(burstCache, cacheKey, nowMs);
    if (cached) return cached.value;
  }

  const client = await resolveClient(options.client);
  if (!client || typeof client.rpc !== "function") {
    writeCache(burstCache, cacheKey, null, nowMs, NEGATIVE_CACHE_TTL_MS);
    return null;
  }

  try {
    const since = new Date(nowMs - windowSeconds * 1000).toISOString();
    const { data, error } = await client.rpc("tracked_wallet_burst", {
      p_mint: cleanMint,
      p_since: since,
      p_user: userScope,
    });
    if (error) {
      writeCache(burstCache, cacheKey, null, nowMs, NEGATIVE_CACHE_TTL_MS);
      return null;
    }

    const rows = Array.isArray(data) ? data : data ? [data] : [];
    const row = rows[0] as Record<string, unknown> | undefined;
    const walletCount = toCount(row?.["wallet_count"]);
    if (walletCount === null || walletCount < CONFLUENCE_MIN_WALLETS) {
      writeCache(burstCache, cacheKey, null, nowMs, 30_000);
      return null;
    }

    const firstMs = row?.["first_buy_at"] ? Date.parse(String(row["first_buy_at"])) : Number.NaN;
    const lastMs = row?.["last_buy_at"] ? Date.parse(String(row["last_buy_at"])) : Number.NaN;
    const spreadSeconds =
      Number.isFinite(firstMs) && Number.isFinite(lastMs)
        ? Math.max(0, Math.round((lastMs - firstMs) / 1000))
        : null;

    if (spreadSeconds !== null && spreadSeconds > windowSeconds) {
      writeCache(burstCache, cacheKey, null, nowMs, 30_000);
      return null;
    }

    const listSize = toCount(row?.["list_size"]);
    const burst: AlertConfluenceBurst = {
      walletCount,
      windowSeconds,
      spreadSeconds,
      ...(userScope && listSize !== null ? { listSize } : {}),
    };
    writeCache(burstCache, cacheKey, burst, nowMs, 30_000);
    return burst;
  } catch {
    writeCache(burstCache, cacheKey, null, nowMs, NEGATIVE_CACHE_TTL_MS);
    return null;
  }
}
