/**
 * Server-only transaction processor for live Solana wallet activity notifications.
 *
 * Runs the Activity Intelligence pipeline and idempotently persists new records
 * to Supabase before delivering them to authenticated dashboard listeners.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getTransaction,
  type RawTransaction,
  type RpcConfig,
  type SignatureInfo,
} from "./solana-rpc.server";
import { normalizeActivity, type NormalizedActivity } from "./solana-activity";
import {
  ACTIVITY_TABLE,
  unpackTokenDeltasAndIntelligence,
  type ActivityRow,
} from "./activity.functions";
import type { SolanaLogNotification } from "./quicknode-wss.server";
import { withLiveRead } from "./rpc-read-context.server";

export type LiveProcessResult =
  { ok: true; row: ActivityRow; inserted: boolean } | { ok: false; reason: string };

/**
 * PROCESS-LOCAL SINGLE-FLIGHT & FINALIZED TRANSACTION CACHE
 *
 * NOTE: This optimization is process-local to the running Node.js runtime instance.
 * In serverless environments (e.g., Vercel Fluid Compute), instances scale horizontally;
 * this cache is not globally distributed or synchronized across isolated microVMs.
 *
 * Key guarantees:
 * 1. Single-Flight Promise Coalescing: Concurrent notifications across multiple users or
 *    listeners for the identical transaction signature share exactly one in-flight RPC call.
 * 2. Immutable Finalized Cache: Successful, finalized transactions are cached for 60 seconds (TTL 60,000ms).
 * 3. Never caches null (un-indexed/missing) or transient error responses.
 * 4. Bounded LRU/FIFO memory footprint (max 1,000 entries).
 * 5. Endpoint isolation: Keys are strictly scoped as `${config.host}:${signature}` to prevent
 *    cross-network contamination.
 * 6. Intelligence Separation: The cached item is strictly the raw, neutral `RawTransaction`.
 *    Wallet-specific involvement and fee intelligence are derived separately per caller.
 */

export const TRANSACTION_CACHE_TTL_MS = 60_000;
export const MAX_TRANSACTION_CACHE_SIZE = 1_000;

interface CachedTransactionEntry {
  rawTx: RawTransaction;
  expiresAt: number;
}

// Scoped by `${config.host}:${signature}`
const inFlightTransactions = new Map<string, Promise<RawTransaction | null>>();
const finalizedTransactionCache = new Map<string, CachedTransactionEntry>();

export function clearRawTransactionCache(): void {
  inFlightTransactions.clear();
  finalizedTransactionCache.clear();
}

export function getRawTransactionCacheStats(): {
  inFlightCount: number;
  cachedCount: number;
} {
  return {
    inFlightCount: inFlightTransactions.size,
    cachedCount: finalizedTransactionCache.size,
  };
}

function getCacheKey(host: string, signature: string): string {
  return `${host}:${signature}`;
}

function pruneExpiredCache(nowMs: number = Date.now()): void {
  for (const [key, entry] of finalizedTransactionCache.entries()) {
    if (entry.expiresAt <= nowMs) {
      finalizedTransactionCache.delete(key);
    }
  }
}

/**
 * Fetches transaction details with bounded retries if the metadata is momentarily indexing.
 */
export async function getTransactionWithRetry(
  config: RpcConfig,
  signature: string,
  maxAttempts = 3,
  delayMs = 400,
  fetchImpl: typeof fetch = fetch,
): Promise<RawTransaction | null> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const tx = await getTransaction(config, signature, fetchImpl);
    if (tx !== null) return tx;
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
  return null;
}

/**
 * Single-flight coalescing transaction fetcher with 60-second in-memory finalized cache.
 */
export async function fetchRawTransactionSingleFlight(
  config: RpcConfig,
  signature: string,
  fetchImpl: typeof fetch = fetch,
  ttlMs: number = TRANSACTION_CACHE_TTL_MS,
  maxAttempts = 3,
  delayMs = 350,
): Promise<RawTransaction | null> {
  const cacheKey = getCacheKey(config.host, signature);
  const now = Date.now();

  // 1. Check cache first
  const cached = finalizedTransactionCache.get(cacheKey);
  if (cached) {
    if (cached.expiresAt > now) {
      return cached.rawTx;
    }
    finalizedTransactionCache.delete(cacheKey);
  }

  // 2. Check in-flight promise
  const existingInFlight = inFlightTransactions.get(cacheKey);
  if (existingInFlight) {
    return await existingInFlight;
  }

  // 3. Create single-flight promise
  const fetchPromise = (async (): Promise<RawTransaction | null> => {
    try {
      const rawTx = await getTransactionWithRetry(
        config,
        signature,
        maxAttempts,
        delayMs,
        fetchImpl,
      );

      // Cache ONLY non-null, successful results
      if (rawTx !== null) {
        if (finalizedTransactionCache.size >= MAX_TRANSACTION_CACHE_SIZE) {
          pruneExpiredCache();
          if (finalizedTransactionCache.size >= MAX_TRANSACTION_CACHE_SIZE) {
            const oldestKey = finalizedTransactionCache.keys().next().value;
            if (oldestKey) finalizedTransactionCache.delete(oldestKey);
          }
        }
        finalizedTransactionCache.set(cacheKey, {
          rawTx,
          expiresAt: Date.now() + ttlMs,
        });
      }

      return rawTx;
    } finally {
      inFlightTransactions.delete(cacheKey);
    }
  })();

  inFlightTransactions.set(cacheKey, fetchPromise);
  return await fetchPromise;
}

/**
 * Processes a live log notification from QuickNode WebSocket, normalizes via
 * Activity Intelligence, and idempotently persists the record to PostgreSQL.
 */
export async function processLiveNotification(
  config: RpcConfig,
  wallet: {
    id: string;
    address: string;
    checkpoint_signature?: string | null;
    user_id?: string | null;
  },
  notification: SolanaLogNotification,
  supabase: SupabaseClient,
  fetchImpl: typeof fetch = fetch,
): Promise<LiveProcessResult> {
  const info: SignatureInfo = {
    signature: notification.signature,
    slot: notification.slot ?? undefined,
    err: notification.err,
  };

  // 1. Fetch transaction metadata via process-local single-flight & 60s finalized cache
  let rawTx: RawTransaction | null = null;
  try {
    // RIGHT-OF-WAY: this read feeds the live feed a person may be watching.
    // It gets the refresh lane — a real deadline and a fair share of capacity,
    // but it yields to interactive requests. It can never be starved by bulk
    // backfill, and it can never starve a human-facing read.
    rawTx = await withLiveRead(
      "live-activity-transaction",
      () =>
        fetchRawTransactionSingleFlight(
          config,
          notification.signature,
          fetchImpl,
          TRANSACTION_CACHE_TTL_MS,
          3,
          350,
        ),
      { entityKey: wallet.address },
    );
  } catch (error) {
    console.error("processLiveNotification:getTransaction", error);
  }

  // 2. Parse transaction through full Activity Intelligence pipeline
  const normalized: NormalizedActivity | null = normalizeActivity(info, rawTx, wallet.address);
  if (!normalized) {
    return { ok: false, reason: "Normalization failed" };
  }

  // 3. Prepare row for persistence
  const rowToInsert = {
    wallet_id: wallet.id,
    address: wallet.address,
    signature: normalized.signature,
    slot: normalized.slot,
    block_time: normalized.block_time,
    status: normalized.status,
    fee_lamports: normalized.fee_lamports,
    classification: normalized.classification,
    token_deltas: normalized.intelligence
      ? { deltas: normalized.token_deltas, intelligence: normalized.intelligence }
      : normalized.token_deltas,
    source_host: config.host,
  };

  // 4. Idempotently persist to public.wallet_activity
  let { data: insertedRows, error: insertError } = await supabase
    .from(ACTIVITY_TABLE)
    .upsert(rowToInsert, { onConflict: "wallet_id,signature", ignoreDuplicates: true })
    .select("id, created_at");

  if (insertError?.code === "P0003" && wallet.user_id) {
    try {
      const { createOwnerScopedSupabaseClient } =
        await import("@/integrations/supabase/client.server");
      const ownerClient = createOwnerScopedSupabaseClient(wallet.user_id);
      if (ownerClient) {
        const retry = await (ownerClient as any)
          .from(ACTIVITY_TABLE)
          .upsert(rowToInsert, { onConflict: "wallet_id,signature", ignoreDuplicates: true })
          .select("id, created_at");
        insertedRows = retry.data;
        insertError = retry.error;
      }
    } catch {
      // preserve original insertError
    }
  }

  if (insertError) {
    console.error(
      "processLiveNotification:insert",
      insertError.code,
      (insertError as any)?.message,
    );
    return { ok: false, reason: `Database insert failed: ${insertError.code}` };
  }

  const inserted = (insertedRows?.length ?? 0) > 0;
  const recordId = insertedRows?.[0]?.id ?? `live-${normalized.signature.slice(0, 16)}`;
  const createdAt = insertedRows?.[0]?.created_at ?? new Date().toISOString();

  // 5. Live insertion deliberately does NOT advance `tracked_wallets.checkpoint_signature`.
  //
  // Live events can arrive out of order, after a listener gap, or concurrently
  // with a historical sync. The durable checkpoint is owned exclusively by the
  // historical sync, which is the only path that can prove contiguous coverage.
  // Advancing it here could regress or skip history; the next historical sync
  // re-scans and deduplicates any row inserted by this live path.

  // 6. Format the enriched ActivityRow for delivery
  const { token_deltas, intelligence } = unpackTokenDeltasAndIntelligence(rowToInsert.token_deltas);

  const clientRow: ActivityRow = {
    id: recordId,
    signature: normalized.signature,
    slot: normalized.slot,
    block_time: normalized.block_time,
    status: normalized.status,
    fee_lamports: normalized.fee_lamports,
    classification: normalized.classification,
    token_deltas,
    created_at: createdAt,
    ...(intelligence?.involvement ? { involvement: intelligence.involvement } : {}),
    ...(intelligence?.is_signer !== undefined ? { is_signer: intelligence.is_signer } : {}),
    ...(intelligence?.is_fee_payer !== undefined
      ? { is_fee_payer: intelligence.is_fee_payer }
      : {}),
    ...(intelligence?.is_writable !== undefined ? { is_writable: intelligence.is_writable } : {}),
    sol_delta_lamports:
      intelligence?.sol_delta_lamports ?? intelligence?.wallet?.sol_delta_lamports ?? null,
    ...(intelligence?.has_sol_balance_change !== undefined
      ? { has_sol_balance_change: intelligence.has_sol_balance_change }
      : {}),
    token_metadata_status: intelligence?.token_metadata_status ?? null,
    wallet_fee_lamports: intelligence?.wallet_fee_lamports ?? null,
    transaction_fee_lamports: intelligence?.transaction_fee_lamports ?? null,
    failure_message: intelligence?.failure?.message ?? null,
    failure_program_id: intelligence?.failure?.program_id ?? null,
    failure_instruction_index: intelligence?.failure?.instruction_index ?? null,
    mev_tip: intelligence?.mev_tip ?? null,
    intelligence: intelligence ?? null,
  };

  return { ok: true, row: clientRow, inserted };
}
