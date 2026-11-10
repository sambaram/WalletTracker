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
import {
  normalizeActivity,
  type NormalizedActivity,
} from "./solana-activity";
import {
  ACTIVITY_TABLE,
  unpackTokenDeltasAndIntelligence,
  type ActivityRow,
} from "./activity.functions";
import type { SolanaLogNotification } from "./quicknode-wss.server";
import { nextCheckpoint } from "./solana-checkpoint";

export type LiveProcessResult =
  | { ok: true; row: ActivityRow; inserted: boolean }
  | { ok: false; reason: string };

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
 * Processes a live log notification from QuickNode WebSocket, normalizes via
 * Activity Intelligence, and idempotently persists the record to PostgreSQL.
 */
export async function processLiveNotification(
  config: RpcConfig,
  wallet: { id: string; address: string; checkpoint_signature?: string | null },
  notification: SolanaLogNotification,
  supabase: SupabaseClient,
  fetchImpl: typeof fetch = fetch,
): Promise<LiveProcessResult> {
  const info: SignatureInfo = {
    signature: notification.signature,
    slot: notification.slot ?? undefined,
    err: notification.err,
  };

  // 1. Fetch transaction metadata with bounded retry
  let rawTx: RawTransaction | null = null;
  try {
    rawTx = await getTransactionWithRetry(config, notification.signature, 3, 350, fetchImpl);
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
  const { data: insertedRows, error: insertError } = await supabase
    .from(ACTIVITY_TABLE)
    .upsert(rowToInsert, { onConflict: "wallet_id,signature", ignoreDuplicates: true })
    .select("id, created_at");

  if (insertError) {
    console.error("processLiveNotification:insert", insertError.code);
    return { ok: false, reason: `Database insert failed: ${insertError.code}` };
  }

  const inserted = (insertedRows?.length ?? 0) > 0;
  const recordId = insertedRows?.[0]?.id ?? `live-${normalized.signature.slice(0, 16)}`;
  const createdAt = insertedRows?.[0]?.created_at ?? new Date().toISOString();

  // 5. Update wallet checkpoint if this was a new insertion
  if (inserted) {
    const nextSig = nextCheckpoint([normalized], { stoppedEarly: false });
    if (nextSig) {
      await supabase
        .from("tracked_wallets")
        .update({
          checkpoint_signature: nextSig,
          last_synced_at: new Date().toISOString(),
          sync_status: "ok",
        })
        .eq("id", wallet.id);
    }
  }

  // 6. Format the enriched ActivityRow for delivery
  const { token_deltas, intelligence } = unpackTokenDeltasAndIntelligence(
    rowToInsert.token_deltas,
  );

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
    ...(intelligence?.is_fee_payer !== undefined ? { is_fee_payer: intelligence.is_fee_payer } : {}),
    ...(intelligence?.is_writable !== undefined ? { is_writable: intelligence.is_writable } : {}),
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
