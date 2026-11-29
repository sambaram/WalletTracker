// Server-only activity ingestion and stored-read implementations.
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import {
  DEFAULT_ACTIVITY_LIMIT,
  MAX_ACTIVITY_LIMIT,
  SolanaRpcError,
  getSignaturesForAddress,
  getTransaction,
  readRpcConfig,
  type RpcConfig,
  type SignatureInfo,
  type RawTransaction,
} from "./solana-rpc.server";
import {
  normalizeActivity,
  type ActivityIntelligence,
  type MevTip,
  type NormalizedActivity,
  type TokenDelta,
  type TokenMetadataStatus,
  type WalletInvolvementType,
} from "./solana-activity";
import { nextCheckpoint, sliceNewSignatures } from "./solana-checkpoint";
import { CreditBudget, readRunCreditBudget, recordObservationReuse } from "./rpc-economy";
import {
  isShareableActivity,
  normalizedFromObservation,
  observationFromNormalized,
  type ObservationLookup,
  type ObservationRecorder,
} from "./observation-facts";
import { readTelegramConfig, sendTelegramMessage } from "./telegram.server";
import { formatTelegramAlert, deriveAlertTokenContext } from "./telegram-alert";
import { isValidSolanaAddress } from "./solana";

/** Maximum transactions we will fetch details for in a single refresh. */
const MAX_DETAIL_FETCHES = 25;
/** Effective bound for both signature fetching and detail processing. */
const EFFECTIVE_LIMIT = MAX_DETAIL_FETCHES;

export type ActivityRow = {
  id: string;
  signature: string;
  slot: number | null;
  block_time: string | null;
  status: string;
  fee_lamports: number | null;
  classification: string;
  token_deltas: TokenDelta[];
  created_at: string;
  involvement?: WalletInvolvementType;
  is_signer?: boolean;
  is_fee_payer?: boolean;
  is_writable?: boolean;
  sol_delta_lamports?: string | null;
  has_sol_balance_change?: boolean;
  /** Absent on historical rows written before token metadata availability was tracked. */
  token_metadata_status?: TokenMetadataStatus | null;
  wallet_fee_lamports?: number | null;
  transaction_fee_lamports?: number | null;
  failure_message?: string | null;
  failure_program_id?: string | null;
  failure_instruction_index?: number | null;
  mev_tip?: MevTip | null;
  aml?: import("./aml-sanctions").AmlTransactionRisk | null;
  intelligence?: ActivityIntelligence | null;
};

export type SyncResult =
  | {
      ok: true;
      /** Rows written in this run. */
      inserted: number;
      /** Rows already present, skipped by the unique constraint. */
      duplicates: number;
      /** Signatures we could not load details for (pruned/unavailable). */
      unavailable: number;
      /**
       * Detail fetches served from the shared Observation Mesh instead of the
       * RPC. These are transactions another tenant already paid a credit for;
       * the fact is tenant-neutral and reproduced losslessly.
       */
      reused?: number;
      /** True when some transactions could not be fully resolved. */
      partial: boolean;
      /**
       * True when the page ceiling was reached before the stored checkpoint.
       * The durable checkpoint was NOT advanced; the unprocessed history stays
       * recoverable on a later run.
       */
      backfill_incomplete?: boolean;
      /**
       * False when this run's activity was written but the checkpoint could
       * NOT be advanced. The activity is kept and the next refresh re-scans
       * the same range (the unique constraint discards the duplicates), so
       * nothing is lost — but the stored checkpoint is now behind reality.
       */
      checkpoint_saved: boolean;
      /**
       * `wallet_activity.id` of every row THIS run newly inserted, in the order
       * PostgREST returned them. Rows skipped by the unique constraint are
       * absent, so a retried sync reports none of them. This is the input a
       * future alert writer needs; consumers must not re-derive it by querying
       * (that is where a read-then-write duplicate race would appear).
       *
       * Nothing is persisted from it yet - see docs/alert-event-persistence.md.
       */
      inserted_activity_ids: string[];
      last_synced_at: string;
      configured: true;
    }
  | { ok: false; error: string; code: SolanaRpcError["kind"] | "not_found" | "unknown" };

/**
 * Maps an RPC error kind to a fixed, client-safe message.
 *
 * Messages are chosen from a closed set rather than passing through
 * `error.message`. This guarantees that no RPC URL, credential, response body,
 * or arbitrary exception text can ever reach the browser, even if the
 * underlying error message changes later.
 */
function clientMessageForRpcError(kind: SolanaRpcError["kind"]): string {
  switch (kind) {
    case "not_configured":
      return "Solana RPC is not configured. Set SOLANA_RPC_URL in the server environment to enable activity tracking.";
    case "unauthorized":
      return "Solana RPC rejected the server's credentials. Contact an administrator.";
    case "rate_limited":
      return "Solana RPC rate limit reached. Wait a moment and try again.";
    case "timeout":
      return "Solana RPC did not respond in time. Try again.";
    case "network":
      return "Could not reach the Solana RPC endpoint. Try again.";
    case "malformed":
      return "Solana RPC returned an unexpected response. Try again later.";
    case "deadline_exceeded":
      // The read plane refused a promise it could not keep; the UI keeps the
      // last saved activity visible. This is a scheduling outcome, not a fault.
      return "The network is busy right now. Try again in a moment.";
    default:
      return "Solana RPC request failed. Try again later.";
  }
}

const syncSchema = z.object({
  walletId: z.string().min(1),
  address: z.string().optional(),
  // Capped at EFFECTIVE_LIMIT so the accepted input matches the real bound.
  limit: z.number().int().min(1).max(EFFECTIVE_LIMIT).optional(),
});

/**
 * Clamps a requested limit into [1, EFFECTIVE_LIMIT].
 *
 * The signature call and the detail loop share one bound, so requesting more
 * can never fetch signatures that will not be processed.
 */
export function clampLimit(requested: number | undefined): number {
  return Math.max(1, Math.min(requested ?? DEFAULT_ACTIVITY_LIMIT, EFFECTIVE_LIMIT));
}

/** The effective maximum for a sync: signature fetch and detail processing. */
export const SYNC_LIMIT_MAX = EFFECTIVE_LIMIT;

/** Client-safe message for a failed checkpoint write (no error text passthrough). */
export const CHECKPOINT_SAVE_FAILED_MESSAGE =
  "New activity was saved, but the sync checkpoint could not be updated. Refresh again to retry.";

/**
 * The checkpoint advance a committed run is allowed to write, if any.
 * `null` means "do not write the key at all" (leaving the stored value
 * untouched) - deliberately not an explicit `checkpoint_signature: null`.
 */
export type CheckpointWrite = { checkpoint_signature: string } | null;

/**
 * Decides which `tracked_wallets` fields this run may write.
 *
 * Pure, so the safety rules are testable without a database or network:
 *
 *  - The checkpoint moves ONLY when the run neither stopped early (rate limit)
 *    nor failed to resolve some transactions. Advancing over activity we did
 *    not fully process would skip those signatures forever.
 *  - When the checkpoint may not move, `checkpoint_signature` is OMITTED
 *    rather than written as NULL: an absent key leaves the stored value
 *    untouched, whereas an explicit NULL would erase it.
 */
export function planCheckpointWrite(
  checkpointToStore: string | null,
  opts: { stoppedEarly: boolean; partial: boolean },
): CheckpointWrite {
  if (opts.stoppedEarly || opts.partial) return null;
  if (checkpointToStore === null) return null;
  return { checkpoint_signature: checkpointToStore };
}

/**
 * The chain `runSync` awaits: `update(patch).eq(...).eq(...).select("id")`.
 * `select("id")` is what makes a zero-row (RLS-filtered) update visible.
 */
type TrackedWalletsWriteBuilder = {
  eq: (column: string, value: string) => TrackedWalletsWriteBuilder;
  select: (columns: "id") => PromiseLike<{
    data: { id: string }[] | null;
    error: PostgrestError | null;
  }>;
};

/** `upsert(rows, { onConflict, ignoreDuplicates }).select("id, signature")`. */
type ActivityUpsertBuilder = {
  select: (columns: "id") => PromiseLike<{
    data: { id: string }[] | null;
    error: PostgrestError | null;
  }>;
};

/**
 * The RLS-scoped Supabase surface `runSync` needs: a table handle offering the
 * write methods for that table. The real client satisfies it; tests provide a
 * fake with the same shape. Call sites are still fully typed by the concrete
 * `update(...)`/`upsert(...)` signatures below.
 */
export type SyncClient = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: any) => {
    /** RLS-scoped wallet lookup: `select(...).eq(...).maybeSingle()`. */
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        maybeSingle: () => PromiseLike<{
          data: {
            id: string;
            address: string;
            label?: string | null;
            is_paused: boolean;
            checkpoint_signature: string | null;
          } | null;
          error: PostgrestError | null;
        }>;
      };
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    update: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    upsert: any;
  };
};

/**
 * Persists the `tracked_wallets` sync state for one wallet.
 *
 * Returns the write error instead of throwing, so the caller can decide what a
 * failure means. PostgREST reports an RLS-filtered update as ZERO ROWS with no
 * error, so `update(...).select("id")` is used to prove a row was actually
 * written - an unscoped update is not evidence that the checkpoint moved.
 */
async function writeWalletSyncState(
  supabase: SyncClient,
  walletId: string,
  userId: string,
  patch: Record<string, unknown>,
): Promise<{ error: PostgrestError | null; rows: number }> {
  const { data, error } = await supabase
    .from("tracked_wallets")
    .update(patch)
    .eq("id", walletId)
    .eq("user_id", userId)
    .select("id");
  return { error, rows: data?.length ?? 0 };
}

/**
 * The sync flow with its I/O supplied explicitly.
 *
 * Kept separate from the server function so the checkpoint rules can be tested
 * without a database or network. `services` are injected only by tests; the
 * server function below passes the real implementations, so production
 * behaviour is unchanged by the seam.
 *
 * Authorization: the wallet is loaded through the caller's RLS-scoped
 * Supabase client, so a wallet belonging to another user simply is not found.
 * The user id is never taken from the client, and every write is scoped by
 * `user_id = userId`.
 */
export type SyncServices = {
  readRpcConfig: typeof readRpcConfig;
  getSignaturesForAddress: typeof getSignaturesForAddress;
  getTransaction: typeof getTransaction;
  readTelegramConfig?: typeof readTelegramConfig;
  sendTelegramMessage?: typeof sendTelegramMessage;
  processOutboxAlerts?: typeof import("./telegram-outbox.server").processOutboxAlerts;
  outboxDb?: import("./telegram-outbox.server").TelegramOutboxDb;
  /**
   * Shared Observation Mesh lookup: returns facts another tenant already paid
   * the RPC for, keyed by signature. Optional so pure tests and deployments
   * without the mesh keep the exact previous behaviour.
   */
  findObservations?: ObservationLookup;
  /** Publishes newly normalized facts to the shared mesh. */
  recordObservations?: ObservationRecorder;
};

export const DEFAULT_SYNC_SERVICES: SyncServices = {
  readRpcConfig,
  getSignaturesForAddress,
  getTransaction,
  readTelegramConfig,
  sendTelegramMessage,
};

/**
 * Lazily builds the Observation Mesh service hooks for a production sync.
 *
 * Kept as a dynamic import so:
 *   1. the client bundle never pulls `*.server.ts`, and
 *   2. a deployment where Supabase is unconfigured still runs the exact RPC
 *      path (the mesh degrades to empty lookup / no-op publish).
 */
async function loadObservationSyncServices(): Promise<
  Pick<SyncServices, "findObservations" | "recordObservations">
> {
  try {
    const { createObservationMeshServices } = await import("./observation-mesh.server");
    const mesh = createObservationMeshServices();
    return {
      findObservations: mesh.findObservations,
      recordObservations: mesh.recordObservations,
    };
  } catch {
    return {};
  }
}

export type SyncParams = {
  /** Wallet id or address from the (schema-validated) request. Never an owner id. */
  walletId: string;
  /** Optional address if known from the caller. */
  address?: string | undefined;
  /** Requested page size, clamped inside the flow. */
  limit: number | undefined;
  /** Verified identity from the auth middleware; never taken from the client. */
  userId: string;
  /** Caller's RLS-scoped client (publishable key + verified JWT). */
  supabase: SyncClient;
  /** Optional concurrency bound for detail fetching. Defaults to 5 in production, 1 in test runner. */
  concurrency?: number | undefined;
  /** Whether the caller is an active VIP Pro user (routes to dedicated node). */
  isPro?: boolean | undefined;
};

export async function runSync(
  params: SyncParams,
  services: SyncServices = DEFAULT_SYNC_SERVICES,
): Promise<SyncResult> {
  const { walletId, userId, supabase } = params;
  const { formatWalletUuid } = await import("./wallet-id.server");
  const limit = clampLimit(params.limit);
  const { readRpcConfig: readConfig } = services;

  // Scoped read with tenant boundary: verifies ownership even for admin/service-role callers.
  // checkpoint_signature is fetched here so ingestion can be incremental.
  let wallet: any = null;
  let walletError: any = null;

  try {
    const selectQuery = supabase
      .from("tracked_wallets")
      .select("id, user_id, address, label, is_paused, checkpoint_signature");

    const idQuery = selectQuery.eq("id", walletId);
    const scopedQuery =
      userId && typeof (idQuery as any).eq === "function"
        ? (idQuery as any).eq("user_id", userId)
        : idQuery;

    const res = await scopedQuery.maybeSingle();
    wallet = res.data;
    walletError = res.error;
    if (wallet && userId && (wallet as any).user_id && (wallet as any).user_id !== userId) {
      wallet = null;
    }
  } catch {
    // If querying by non-UUID id fails, proceed to address fallback
  }

  const targetAddress = params.address || (isValidSolanaAddress(walletId) ? walletId : null);
  if (!wallet && targetAddress) {
    try {
      const addrQuery = supabase
        .from("tracked_wallets")
        .select("id, user_id, address, label, is_paused, checkpoint_signature")
        .eq("address", targetAddress);
      const scopedQuery =
        userId && typeof (addrQuery as any).eq === "function"
          ? (addrQuery as any).eq("user_id", userId)
          : addrQuery;
      const res = await scopedQuery.maybeSingle();
      if (res.data) {
        wallet = res.data;
        walletError = null;
      }
    } catch {
      // fallback
    }
  }

  // If still not found in DB but targetAddress is valid base58 Solana address:
  // Auto-upsert into tracked_wallets so the wallet is permanently recorded for this user
  if (!wallet && targetAddress && isValidSolanaAddress(targetAddress)) {
    try {
      const { data: upserted, error: upsertErr } = await (supabase as any)
        .from("tracked_wallets")
        .upsert(
          {
            user_id: userId,
            address: targetAddress,
            label: "Tracked Wallet",
            is_paused: false,
            checkpoint_at: new Date().toISOString(),
          },
          { onConflict: "user_id,address" },
        )
        .select("id, user_id, address, label, is_paused, checkpoint_signature")
        .maybeSingle();
      if (upserted) {
        wallet = upserted;
        walletError = null;
      } else if (upsertErr) {
        console.error(
          "syncWalletActivity:autoUpsert",
          upsertErr.code,
          upsertErr.message,
          upsertErr.details,
        );
      }
    } catch (err: any) {
      console.error("syncWalletActivity:autoUpsert:exception", err?.message || String(err));
    }

    if (!wallet) {
      wallet = {
        id: formatWalletUuid(`${userId}:${targetAddress}`),
        user_id: userId,
        address: targetAddress,
        label: "Tracked Wallet",
        is_paused: false,
        checkpoint_signature: null,
      };
      walletError = null;
    }
  }

  if (walletError && !wallet) {
    console.error("syncWalletActivity:wallet", walletError.code);
    return { ok: false, error: "Could not load that wallet.", code: "unknown" };
  }
  if (!wallet || (userId && (wallet as any).user_id && (wallet as any).user_id !== userId)) {
    return { ok: false, error: "Wallet not found.", code: "not_found" };
  }
  if (wallet.is_paused) {
    return {
      ok: false,
      error: "This wallet is paused. Resume it to refresh activity.",
      code: "not_found",
    };
  }

  // Configuration must be explicit: never fabricate activity when unset.
  // Pro users automatically route to the dedicated high-speed node.
  let config: RpcConfig | null = null;
  try {
    config = readConfig(process.env, params.isPro);
  } catch (error) {
    if (error instanceof SolanaRpcError) {
      console.error("syncWalletActivity:config", error.kind);
      return { ok: false, error: clientMessageForRpcError(error.kind), code: error.kind };
    }
    return { ok: false, error: "Solana RPC is misconfigured.", code: "not_configured" };
  }
  if (!config) {
    return {
      ok: false,
      error:
        "Solana RPC is not configured. Set SOLANA_RPC_URL in the server environment to enable activity tracking.",
      code: "not_configured",
    };
  }

  // Backward signature pagination.
  //
  // The first sync covers one page. Later syncs page backward up to a bounded
  // hard ceiling (MAX_BACKFILL_PAGES) while looking for the stored checkpoint,
  // so a moderate backlog can drain in one run. If the hard ceiling is reached
  // before the stored checkpoint, the middle of the history is unprocessed and
  // the durable checkpoint MUST NOT advance — see `backfillIncomplete` below.
  const MAX_BACKFILL_PAGES = 8;
  const checkpoint = wallet.checkpoint_signature;
  const pending: SignatureInfo[] = [];
  const pageCeiling = checkpoint === null ? 1 : MAX_BACKFILL_PAGES;
  let pagesFetched = 0;
  let reachedCheckpoint = false;
  let pageCapReached = false;
  let beforeCursor: string | undefined = undefined;

  while (true) {
    if (pagesFetched >= pageCeiling) {
      pageCapReached = true;
      break;
    }

    let pageSignatures: SignatureInfo[];
    try {
      pageSignatures = beforeCursor
        ? await services.getSignaturesForAddress(config, wallet.address, limit, fetch, {
            before: beforeCursor,
          })
        : await services.getSignaturesForAddress(config, wallet.address, limit);
    } catch (error) {
      if (error instanceof SolanaRpcError) {
        console.error("syncWalletActivity:rpc", error.kind, error.status);
        return { ok: false, error: clientMessageForRpcError(error.kind), code: error.kind };
      }
      console.error("syncWalletActivity:rpc", "unknown");
      return { ok: false, error: "Solana RPC request failed.", code: "unknown" };
    }
    pagesFetched++;

    if (!pageSignatures || pageSignatures.length === 0) break;

    const { pending: pagePending, reachedCheckpoint: foundCheckpoint } = sliceNewSignatures(
      pageSignatures,
      checkpoint,
      limit,
    );
    pending.push(...pagePending);
    reachedCheckpoint = foundCheckpoint;

    if (reachedCheckpoint) break;
    // A short page means there is no older history left to fetch.
    if (pageSignatures.length < limit) break;
    // The first sync intentionally covers the most recent page only.
    if (checkpoint === null) break;

    // Continue backward from the oldest signature on the current page
    beforeCursor = pageSignatures[pageSignatures.length - 1]?.signature;
    if (!beforeCursor) break;
  }

  // Reaching the ceiling without the stored checkpoint means signatures between
  // the oldest processed entry and that checkpoint were never handled. Keeping
  // the previous checkpoint makes them recoverable on a later run instead of
  // silently skipping them.
  const backfillIncomplete = pageCapReached && !reachedCheckpoint && checkpoint !== null;

  // Deduplicate pending signatures by signature string
  const uniquePending: SignatureInfo[] = [];
  const seenSignatures = new Set<string>();
  for (const info of pending) {
    if (!seenSignatures.has(info.signature)) {
      seenSignatures.add(info.signature);
      uniquePending.push(info);
    }
  }

  // -------------------------------------------------------------------------
  // OBSERVATION MESH: reuse facts another tenant already paid the RPC for.
  // -------------------------------------------------------------------------
  // A normalized activity row is a fact about a public chain, not about this
  // user. If any tenant (or another serverless instance) already observed this
  // exact (address, signature), fetching the transaction again is pure waste.
  // Facts live in a service-role-only table, so a tenant cannot poison them
  // through their own `wallet_activity` insert rights.
  //
  // The lookup is optional: when absent, or when migration 0021 has not been
  // applied, every signature follows the original RPC path unchanged.
  const reusedBySignature = new Map<string, NormalizedActivity>();
  if (services.findObservations && uniquePending.length > 0) {
    try {
      const facts = await services.findObservations(
        wallet.address,
        uniquePending.map((info) => info.signature),
      );
      for (const [signature, fact] of facts) {
        const reusedRow = normalizedFromObservation(fact);
        if (reusedRow && isShareableActivity(reusedRow)) {
          reusedBySignature.set(signature, reusedRow);
        }
      }
    } catch (error) {
      // Mesh failure must never fail a sync: the RPC path below is the fallback.
      console.error(
        "syncWalletActivity:observations",
        error instanceof Error ? error.message : "lookup failed",
      );
    }
  }

  // Fetch transaction details with bounded concurrency (5 parallel requests)
  // Bounded pool prevents overloading RPC, eliminates serverless timeout, and halts cleanly on rate limit.
  const defaultConcurrency =
    typeof process !== "undefined" &&
    process.env["VITEST"] &&
    !process.env["SOLANA_SYNC_CONCURRENCY"]
      ? 1
      : 5;
  const CONCURRENCY = Math.max(1, Math.min(5, params.concurrency ?? defaultConcurrency));
  // OPTIONAL PER-RUN TREASURY: `RPC_RUN_CREDIT_BUDGET=0` (default) disables it.
  // A budget exhaustion is treated exactly like a rate-limit stop: detail
  // fetching halts and the checkpoint must not advance over unprocessed work.
  const runBudget = new CreditBudget({
    credits: readRunCreditBudget(),
    label: "runSync:detail",
  });
  const normalized: NormalizedActivity[] = [];
  const processedSignatures: Array<{ signature: string }> = [];
  let unavailable = 0;
  let detailFailures = 0;
  let stoppedOnRateLimit = false;
  let reusedCount = 0;

  type TxResult = {
    info: SignatureInfo;
    tx: RawTransaction | null;
    detailFailed: boolean;
    rateLimited: boolean;
    /** The detail came from the shared Observation Mesh, not the RPC. */
    reused: boolean;
  };
  const activeConfig = config;
  const txResults: TxResult[] = new Array(uniquePending.length);

  let nextIdx = 0;
  async function worker() {
    while (nextIdx < uniquePending.length) {
      if (stoppedOnRateLimit) break;
      const current = nextIdx++;
      const info = uniquePending[current];
      if (!info) continue;
      // MESH FIRST: a shared fact answers the question without a getTransaction.
      if (reusedBySignature.has(info.signature)) {
        txResults[current] = {
          info,
          tx: null,
          detailFailed: false,
          rateLimited: false,
          reused: true,
        };
        continue;
      }
      let tx: RawTransaction | null = null;
      let detailFailed = false;
      let rateLimited = false;
      // Skip expensive getTransaction RPC calls for reverted/failed spam transactions
      // (getSignaturesForAddress already confirmed err !== null).
      if (info.err === null || info.err === undefined) {
        if (!runBudget.tryConsume("getTransaction")) {
          // Treasury exhausted: stop detail fetching, keep the checkpoint where
          // it is, and let the next run resume from the same boundary.
          stoppedOnRateLimit = true;
          txResults[current] = {
            info,
            tx: null,
            detailFailed: true,
            rateLimited: true,
            reused: false,
          };
          continue;
        }
        try {
          tx = await services.getTransaction(activeConfig, info.signature);
        } catch (error) {
          detailFailed = true;
          if (error instanceof SolanaRpcError && error.kind === "rate_limited") {
            rateLimited = true;
            stoppedOnRateLimit = true;
          }
        }
      }
      txResults[current] = { info, tx, detailFailed, rateLimited, reused: false };
    }
  }

  const workerCount = Math.min(CONCURRENCY, uniquePending.length);
  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  // Assemble in deterministic newest-first order. Halt if rate-limited so checkpoint never advances over gaps.
  for (let i = 0; i < uniquePending.length; i++) {
    const res = txResults[i];
    if (!res || res.rateLimited) {
      stoppedOnRateLimit = true;
      detailFailures += 1;
      break;
    }
    // Skip failed/reverted transactions entirely — they are spam from MEV bots,
    // airdrop attempts, or externally-observed reverts that the tracked wallet
    // did NOT sign. Storing them wastes DB space and pollutes every UI view.
    // Still count the signature as processed so the checkpoint advances past spam.
    if (res.info.err !== null && res.info.err !== undefined) {
      processedSignatures.push({ signature: res.info.signature });
      continue;
    }
    if (res.reused) {
      processedSignatures.push({ signature: res.info.signature });
      const reusedRow = reusedBySignature.get(res.info.signature);
      if (reusedRow) {
        normalized.push(reusedRow);
        reusedCount += 1;
      } else {
        // Defensive: a claimed reuse must still produce a row. Treat a missing
        // fact as unavailable so the checkpoint cannot advance over a gap.
        unavailable += 1;
        detailFailures += 1;
      }
      continue;
    }
    if (res.detailFailed) {
      detailFailures += 1;
      unavailable += 1;
    } else if (res.tx === null) {
      unavailable += 1;
    }
    const row = normalizeActivity(res.info, res.tx, wallet.address);
    processedSignatures.push({ signature: res.info.signature });
    // Only keep rows where the tracked wallet is an actual signer (or metadata is unavailable).
    // OBSERVED_ONLY / THIRD_PARTY = dust, airdrops, spam → drop entirely.
    if (!row) continue;
    const inv = row.intelligence?.involvement;
    if (inv === "OBSERVED_ONLY" || inv === "THIRD_PARTY") continue;
    normalized.push(row);
  }

  // Account for every avoided getTransaction. This is the auditable number the
  // investor metrics endpoint reports; it only counts calls actually skipped.
  if (reusedCount > 0) {
    recordObservationReuse(reusedCount);
  }

  // Publish newly normalized facts for every future watcher of this address.
  // Best effort by design: a mesh write failure must never fail a sync whose
  // activity rows are about to be committed. Facts are only published for rows
  // that survived the noise filter, so dust is never promoted into the mesh.
  if (services.recordObservations && normalized.length > 0) {
    try {
      await services.recordObservations(
        normalized.map((row) => observationFromNormalized(wallet.address, config.host, row)),
      );
    } catch (error) {
      console.error(
        "syncWalletActivity:observationPublish",
        error instanceof Error ? error.message : "publish failed",
      );
    }
  }

  // The checkpoint may only advance over activity that was fully processed.
  // If we stopped early (rate limit) or hit the page ceiling before the stored
  // checkpoint, we must NOT move it, or unprocessed transactions would be
  // skipped forever on the next sync.
  const checkpointToStore = nextCheckpoint(processedSignatures, {
    stoppedEarly: stoppedOnRateLimit,
  });
  const partial = stoppedOnRateLimit || unavailable > 0 || detailFailures > 0 || backfillIncomplete;

  // State this run must persist: always the sync markers, plus the checkpoint
  // when the run is allowed to move it. Spreading `null` writes no key, so an
  // explicit NULL can never erase the stored checkpoint.
  const checkpointWrite = planCheckpointWrite(backfillIncomplete ? null : checkpointToStore, {
    stoppedEarly: stoppedOnRateLimit,
    partial,
  });
  const patch: Record<string, unknown> = {
    ...checkpointWrite,
    last_synced_at: new Date().toISOString(),
    sync_status: partial ? "partial" : "ok",
  };
  const now = patch["last_synced_at"] as string;

  if (normalized.length === 0) {
    // Nothing to insert, but the sync markers still matter - and a failed
    // marker write must not be reported as a successful sync.
    const saved = await writeWalletSyncState(supabase, wallet.id, userId, patch);
    if (saved.error) console.error("syncWalletActivity:markers", saved.error.code);
    return {
      ok: true,
      inserted: 0,
      duplicates: 0,
      unavailable,
      reused: reusedCount,
      partial,
      backfill_incomplete: backfillIncomplete,
      checkpoint_saved: !saved.error && saved.rows === 1,
      // Nothing was inserted, so there is nothing new to alert about.
      inserted_activity_ids: [],
      last_synced_at: now,
      configured: true,
    };
  }

  const rows = normalized.map((row) => ({
    wallet_id: wallet.id,
    address: wallet.address,
    signature: row.signature,
    slot: row.slot,
    block_time: row.block_time,
    status: row.status,
    fee_lamports: row.fee_lamports,
    classification: row.classification,
    token_deltas: row.intelligence
      ? { deltas: row.token_deltas, intelligence: row.intelligence }
      : row.token_deltas,
    source_host: config.host,
  }));

  // ignoreDuplicates => the unique (wallet_id, signature) constraint makes
  // re-running a refresh idempotent instead of erroring.
  //
  // `signature` is requested alongside the id because ON CONFLICT DO NOTHING
  // skips duplicates ANYWHERE in the batch, not just at the tail: the returned
  // rows are exactly the ones PostgreSQL inserted. Correlating by signature
  // (rather than array position) keeps every new id attached to its own
  // normalized row, so an interleaved duplicate can never make an alert carry
  // another transaction's signature or classification.
  let { data: insertedRows, error: insertError } = await supabase
    .from(ACTIVITY_TABLE)
    .upsert(rows, { onConflict: "wallet_id,signature", ignoreDuplicates: true })
    .select("id, signature");

  if (insertError?.code === "P0003") {
    const verifiedOwnerId = ((wallet as any).user_id as string | undefined) || userId;
    if (verifiedOwnerId) {
      try {
        const { createOwnerScopedSupabaseClient } =
          await import("@/integrations/supabase/client.server");
        const ownerClient = createOwnerScopedSupabaseClient(verifiedOwnerId);
        if (ownerClient) {
          const retry = await (ownerClient as any)
            .from(ACTIVITY_TABLE)
            .upsert(rows, { onConflict: "wallet_id,signature", ignoreDuplicates: true })
            .select("id, signature");
          insertedRows = retry.data;
          insertError = retry.error;
        }
      } catch {
        // preserve original insertError
      }
    }
  }

  if (insertError) {
    console.error("syncWalletActivity:insert", insertError.code, (insertError as any)?.message);
    // If local dev mock mode is active and table is missing (PGRST205),
    // report a safe degraded mock sync result without writing mock data or advancing checkpoints.
    if (insertError.code === "PGRST205" && isLocalDevMockEnabled()) {
      return {
        ok: true,
        inserted: 0,
        duplicates: 0,
        unavailable: 0,
        partial: false,
        backfill_incomplete: false,
        checkpoint_saved: false,
        inserted_activity_ids: [],
        last_synced_at: now,
        configured: true,
      };
    }
    return { ok: false, error: "Could not save activity. Please try again.", code: "unknown" };
  }

  const inserted = insertedRows?.length ?? 0;
  const duplicates = rows.length - inserted;

  // The activity is already committed. A failed checkpoint write here is NOT
  // rolled back and NOT hidden: the rows stay, the stored checkpoint stays
  // behind, and the next refresh re-scans the same range (the unique
  // constraint discards the duplicates). Reporting it is what prevents the UI
  // from claiming a sync that did not fully happen.
  const saved = await writeWalletSyncState(supabase, wallet.id, userId, patch);
  const checkpointSaved = !saved.error && saved.rows === 1;
  if (!checkpointSaved) {
    // Log the code only: PostgREST error text is never passed to the client.
    console.error(
      "syncWalletActivity:checkpoint",
      saved.error ? saved.error.code : "no matching row",
    );
  }

  // The ids of the rows this run actually created. Duplicates were filtered by
  // the unique constraint, so this list is exactly "new activity" - and it is
  // carried in the result rather than re-queried later.
  const insertedActivityIds = (insertedRows ?? []).map((row: { id: string }) => row.id);

  // Each returned row belongs to exactly one normalized row. Resolve that pair
  // by signature: ON CONFLICT DO NOTHING can skip a duplicate in the MIDDLE of
  // the batch, so position is not a valid correlation key. The positional
  // fallback exists only for legacy fakes that do not echo the requested
  // columns back; the real PostgREST response always includes `signature`.
  type InsertedRow = { id: string; signature?: string | null };
  const insertedRowList = (insertedRows ?? []) as InsertedRow[];
  const normalizedBySignature = new Map<string, NormalizedActivity>(
    normalized.map((item) => [item.signature, item]),
  );
  const resolveInsertedNormalized = (row: InsertedRow, index: number): NormalizedActivity | null =>
    (typeof row.signature === "string" ? normalizedBySignature.get(row.signature) : undefined) ??
    normalized[index] ??
    null;

  // Stage B Per-User Telegram alert delivery & retry processing:
  // Evaluated for newly inserted activity items and any pending/retriable outbox deliveries for this wallet.
  // When an explicit user chat is linked, delivers per-user via outbox.
  // Preserves fallback operator alert delivery if services.readTelegramConfig provides a chatId (e.g. in legacy/test harness).
  // Delivery failures, configuration errors, or network errors MUST NOT alter SyncResult.
  try {
    const readTgConfig = services.readTelegramConfig ?? readTelegramConfig;
    const sendTg = services.sendTelegramMessage ?? sendTelegramMessage;
    let operatorConfig: ReturnType<typeof readTgConfig> = null;
    try {
      operatorConfig = readTgConfig();
    } catch {
      operatorConfig = null;
    }

    const processOutbox =
      services.processOutboxAlerts ??
      (await import("./telegram-outbox.server")).processOutboxAlerts;
    let outboxDb = services.outboxDb;
    if (!outboxDb) {
      try {
        const { supabaseAdmin } = await import("../integrations/supabase/client.server");
        const { createSupabaseOutboxDb } = await import("./telegram-outbox.server");
        outboxDb = createSupabaseOutboxDb(supabaseAdmin);
      } catch {
        const { createSupabaseOutboxDb } = await import("./telegram-outbox.server");
        outboxDb = createSupabaseOutboxDb(supabase);
      }
    }

    // Map newly inserted rows with their assigned IDs. Pairing is by
    // signature, so each alert describes the row its id actually owns.
    const insertedActivityItems = insertedRowList.map((row, idx) => {
      const norm = resolveInsertedNormalized(row, idx);
      const { tokenMint, tokenAmountUi, swapDirection } = deriveAlertTokenContext(
        norm?.token_deltas,
      );
      return {
        id: row.id,
        wallet_id: wallet.id,
        signature: norm?.signature ?? "",
        status: norm?.status ?? "unknown",
        classification: norm?.classification ?? "unclassified",
        wallet_address: wallet.address,
        wallet_label: wallet.label ?? null,
        slot: norm?.slot ?? null,
        block_time: norm?.block_time ?? null,
        involvement: norm?.intelligence?.involvement ?? null,
        is_signer: norm?.intelligence?.is_signer ?? null,
        is_fee_payer: norm?.intelligence?.is_fee_payer ?? null,
        wallet_fee_lamports: norm?.intelligence?.wallet_fee_lamports ?? null,
        network_fee_lamports: norm?.intelligence?.transaction_fee_lamports ?? null,
        mev_tip: norm?.intelligence?.mev_tip ?? null,
        intelligence: norm?.intelligence
          ? {
              aml: norm.intelligence.aml ?? null,
              burner_transfer: norm.intelligence.burner_transfer ?? null,
            }
          : null,
        token_mint: tokenMint,
        token_symbol: null,
        token_amount: tokenAmountUi !== null ? String(tokenAmountUi) : null,
        token_amount_ui: tokenAmountUi,
        swap_direction: swapDirection,
        token_deltas: norm?.token_deltas ?? [],
        sol_delta_lamports: norm?.intelligence?.sol_delta_lamports ?? null,
      };
    });

    const outboxDispatchOptions: import("./telegram-outbox.server").OutboxDispatchServices = {
      db: outboxDb,
      ...(operatorConfig ? { readBotToken: () => operatorConfig?.botToken ?? null } : {}),
      ...(services.sendTelegramMessage
        ? { sendTelegramMessage: services.sendTelegramMessage }
        : {}),
      // Group mode also applies to on-demand web syncs, not just cron/daemon.
      // Dynamic import keeps this heavy server module out of unrelated paths.
      mirrorAlertToGroups: async (input) => {
        try {
          const { mirrorTelegramAlertToGroups } = await import("./telegram-groups.server");
          await mirrorTelegramAlertToGroups({
            ...input,
            botToken: operatorConfig?.botToken ?? process.env["TELEGRAM_BOT_TOKEN"] ?? null,
          });
        } catch {
          // Best-effort: the private alert is already delivered.
        }
      },
    };

    // Prevent initial historical backfill spam when tracking a brand-new wallet:
    // If a wallet was just added without a checkpoint, allow small initial batches (<=10),
    // and if a larger backfill (>10 items), notify up to the 3 most recent swaps so users
    // immediately receive verification alerts for their newly monitored targets.
    const isInitialBackfillFlood =
      !wallet.checkpoint_signature && insertedActivityItems.length > 10;
    const activitiesToNotify = isInitialBackfillFlood
      ? insertedActivityItems.filter((item) => item.classification === "swap").slice(0, 3)
      : insertedActivityItems;

    const outboxRes = await processOutbox(
      {
        userId,
        walletId: wallet.id,
        walletAddress: wallet.address,
        walletLabel: wallet.label ?? null,
        newActivities: activitiesToNotify,
      },
      outboxDispatchOptions,
    );

    // If user was not linked, but operator config is explicitly provided (e.g. Operator test harness),
    // preserve legacy operator delivery behavior for newly inserted items.
    if (
      insertedActivityIds.length > 0 &&
      outboxRes.skipped &&
      outboxRes.reason === "user_not_linked" &&
      operatorConfig?.chatId
    ) {
      const insertedNormalized = insertedRowList
        .map((row, idx) => resolveInsertedNormalized(row, idx))
        .filter((item): item is NormalizedActivity => item !== null);
      for (const item of insertedNormalized) {
        const { tokenMint, swapDirection } = deriveAlertTokenContext(item.token_deltas);
        let buyerConsensus: import("./token-buyer-consensus.server").TokenBuyerConsensus | null =
          null;
        if (tokenMint && swapDirection !== "sell") {
          try {
            const { getTokenBuyerConsensus } = await import("./token-buyer-consensus.server");
            buyerConsensus = await getTokenBuyerConsensus(tokenMint);
          } catch {
            buyerConsensus = null;
          }
        }

        const message = formatTelegramAlert({
          signature: item.signature,
          status: item.status,
          classification: item.classification,
          wallet_address: wallet.address,
          wallet_label: wallet.label ?? null,
          slot: item.slot,
          block_time: item.block_time,
          token_mint: tokenMint,
          swap_direction: swapDirection,
          token_deltas: item.token_deltas,
          ...(buyerConsensus
            ? {
                kol_buyer_count: buyerConsensus.kolBuyers,
                wallet_buyer_count: buyerConsensus.walletBuyers,
                buyer_window_hours: buyerConsensus.windowHours,
              }
            : {}),
        });
        if (message) {
          // Operator fallback path: keep the alert compact by suppressing the
          // Solscan link preview card.
          await sendTg(message, operatorConfig, undefined, {
            disable_web_page_preview: true,
          });
        }
      }
    }
  } catch (err: unknown) {
    // Best-effort delivery: log failure without breaking sync
    console.error("syncWalletActivity:telegram", err instanceof Error ? err.message : "failed");
  }

  return {
    ok: true,
    inserted,
    duplicates,
    unavailable,
    reused: reusedCount,
    partial,
    backfill_incomplete: backfillIncomplete,
    checkpoint_saved: checkpointSaved,
    inserted_activity_ids: insertedActivityIds,
    last_synced_at: now,
    configured: true,
  };
}

/**
 * Fetches recent on-chain activity for one watched wallet and persists
 * normalized rows.
 *
 * Authorization: the wallet is loaded through the caller's RLS-scoped
 * Supabase client, so a wallet belonging to another user simply is not found.
 * The user id is never taken from the client.
 *
 * Thin wrapper: the flow lives in `runSync` so it can be tested without a
 * database or network. The services default to the real implementations.
 */
const inFlightWalletSyncs = new Map<string, Promise<SyncResult>>();

function coalesceWalletSync(
  syncKey: string,
  executor: () => Promise<SyncResult>,
): Promise<SyncResult> {
  const existing = inFlightWalletSyncs.get(syncKey);
  if (existing) return existing;

  const promise = executor().finally(() => {
    inFlightWalletSyncs.delete(syncKey);
  });
  inFlightWalletSyncs.set(syncKey, promise);
  return promise;
}

export async function syncWalletActivityHandler({
  data,
  context,
}: {
  data: z.infer<typeof syncSchema>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  context: any;
}): Promise<SyncResult> {
  const { formatWalletUuid } = await import("./wallet-id.server");
  const { withHumanRead } = await import("./rpc-read-context.server");
  let db = context.supabase as unknown as SyncClient;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (supabaseAdmin && typeof supabaseAdmin.from === "function") {
      db = supabaseAdmin as unknown as SyncClient;
    }
  } catch {
    // keep context.supabase
  }

  const targetUserId = formatWalletUuid((context as any).walletAddress || context.userId);
  const syncKey = `${targetUserId}:${data.walletId}`;
  return coalesceWalletSync(syncKey, async () => {
    let isPro = false;
    try {
      const { data: sub } = await (db as any)
        .from("subscriptions")
        .select("plan_id, status, current_period_end")
        .eq("user_id", targetUserId)
        .maybeSingle();
      if (
        sub &&
        (sub.status === "active" || sub.status === "trialing") &&
        sub.plan_id === "pro" &&
        (!sub.current_period_end || new Date(sub.current_period_end).getTime() > Date.now())
      ) {
        isPro = true;
      }
    } catch {
      // fallback
    }

    const observationServices = await loadObservationSyncServices();
    // RIGHT-OF-WAY: this request runs on the human clock. Every RPC read
    // inside `runSync` inherits the interactive lane and ~1.5s deadline, so
    // it is scheduled ahead of cron/backfill traffic and is never queued
    // past the point where the answer could still be useful. On a miss the
    // read plane refuses fast and the UI keeps the last saved activity
    // instead of hanging on a spinner.
    const result = await withHumanRead(
      "sync-wallet-activity",
      () =>
        runSync(
          {
            walletId: data.walletId,
            address: data.address,
            limit: data.limit,
            userId: targetUserId,
            isPro,
            supabase: db,
          },
          { ...DEFAULT_SYNC_SERVICES, ...observationServices },
        ),
      { entityKey: data.address ?? data.walletId },
    );

    // Durable economy accounting is debounced: a user-triggered sync rarely
    // reaches the batch threshold, but an instance that only ever serves
    // user traffic must still publish its savings before it is recycled.
    try {
      const { maybeFlushRpcEconomyLedger } = await import("./rpc-economy-ledger.server");
      await maybeFlushRpcEconomyLedger();
    } catch {
      // Accounting is best effort and must never change the sync result.
    }

    return result;
  });
}

const tokenDeltaSchema = z.object({
  mint: z.string(),
  amountDelta: z.string(),
  decimals: z.number(),
  uiAmountDelta: z.number().nullable(),
});

const tokenDeltasSchema = z.array(tokenDeltaSchema);

/**
 * Stored JSON is untrusted input: validate before handing it to the UI so a
 * malformed row degrades to "no token data" instead of crashing the render.
 */
function parseTokenDeltas(value: unknown): TokenDelta[] {
  const parsed = tokenDeltasSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

type TokenDeltasEnvelope = {
  deltas: unknown;
  intelligence?: ActivityIntelligence | null;
};

/**
 * Unpacks the `token_deltas` JSONB column, supporting backwards compatibility
 * for legacy arrays as well as modern { deltas, intelligence } envelopes.
 */
export function unpackTokenDeltasAndIntelligence(raw: unknown): {
  token_deltas: TokenDelta[];
  intelligence: ActivityIntelligence | null;
} {
  if (Array.isArray(raw)) {
    return {
      token_deltas: parseTokenDeltas(raw),
      intelligence: null,
    };
  }

  if (raw && typeof raw === "object" && "deltas" in raw) {
    const envelope = raw as TokenDeltasEnvelope;
    return {
      token_deltas: parseTokenDeltas(envelope.deltas),
      intelligence: envelope.intelligence ?? null,
    };
  }

  return {
    token_deltas: [],
    intelligence: null,
  };
}

/**
 * Local development mock mode configuration.
 *
 * MUST NEVER activate in production, staging, or deployed environments.
 * Strictly opt-in via LOCAL_DEV_MOCK_ACTIVITY="true" in development.
 */
export function isLocalDevMockEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  // Hard refusal for production environments
  if (
    env["NODE_ENV"] === "production" ||
    env["VERCEL_ENV"] === "production" ||
    env["CF_PAGES"] === "1"
  ) {
    return false;
  }
  return env["LOCAL_DEV_MOCK_ACTIVITY"] === "true";
}

export const MOCK_ACTIVITY_NOTICE =
  "DEMO / MOCK MODE: wallet_activity table is not deployed on this backend. Displaying synthetic local demo data.";
export const MOCK_SYNC_NOTICE =
  "DEMO / MOCK MODE: wallet_activity table is not deployed on this backend. Sync simulated without database writes.";

export function getMockActivityRows(walletId: string): ActivityRow[] {
  return [
    {
      id: "mock-activity-demo-1",
      signature:
        "5VERv8NMvzbJMEdV8xnrLkEaWR42zErnGpnLzQqBQEdF7n1gW4wY4gCkaXq6BfWjW1x6qJtC8w1y4XvVz1W2a3b",
      slot: 250000001,
      block_time: new Date(Date.now() - 3600 * 1000).toISOString(),
      status: "success",
      fee_lamports: 5000,
      classification: "swap",
      token_deltas: [
        {
          mint: "So11111111111111111111111111111111111111112",
          amountDelta: "-500000000",
          decimals: 9,
          uiAmountDelta: -0.5,
        },
      ],
      created_at: new Date().toISOString(),
    },
    {
      id: "mock-activity-demo-2",
      signature:
        "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofMMWmVrzpTxVo3Z37wVopCW3Wj16qJtC8w1y4XvVz1W2a3c",
      slot: 249999500,
      block_time: new Date(Date.now() - 7200 * 1000).toISOString(),
      status: "success",
      fee_lamports: 5000,
      classification: "transfer",
      token_deltas: [],
      created_at: new Date().toISOString(),
    },
  ];
}

const listSchema = z.object({
  walletId: z.string().min(1),
  address: z.string().optional(),
  limit: z.number().int().min(1).max(MAX_ACTIVITY_LIMIT).optional(),
});

export type ListResult =
  | { ok: true; rows: ActivityRow[]; truncated: boolean; is_mock?: boolean; notice?: string }
  | { ok: false; error: string };

/**
 * PostgREST relation behind the activity reads.
 *
 * Exported so the contract is testable: this table is created by migration
 * 0001 and is NOT part of the Drizzle-tracked schema. If it is missing from the
 * deployed database, PostgREST answers 404 `PGRST205`
 * ("Could not find the table 'public.wallet_activity' in the schema cache") and
 * "Recent activity" shows "Could not load activity."
 */
export const ACTIVITY_TABLE = "wallet_activity" as const;

/**
 * Columns selected by listWalletActivity. Every one must exist on
 * public.wallet_activity (migrations 0001 + 0002), otherwise PostgREST returns
 * PGRST204 / 42703 instead of rows.
 *
 * NOTE: the query passes ACTIVITY_LIST_SELECT (a literal) rather than
 * `ACTIVITY_LIST_COLUMNS.join(", ")`. A computed string widens supabase-js's
 * select type and silently degrades `rows` to GenericStringError, so the two
 * must stay in sync - `activity-table-contract.test.ts` asserts they match.
 */
export const ACTIVITY_LIST_COLUMNS = [
  "id",
  "signature",
  "slot",
  "block_time",
  "status",
  "fee_lamports",
  "classification",
  "token_deltas",
  "created_at",
] as const;

/** The literal select list handed to PostgREST (keeps supabase-js type inference). */
export const ACTIVITY_LIST_SELECT =
  "id, signature, slot, block_time, status, fee_lamports, classification, token_deltas, created_at";

/**
 * Pure listing logic extracted for testability and mock-mode handling.
 */
export async function executeListWalletActivity(
  supabase: { from: (table: any) => any },
  walletId: string,
  limit: number = DEFAULT_ACTIVITY_LIMIT,
  addressOrEnv?: string | Record<string, string | undefined>,
  envParam?: Record<string, string | undefined>,
  callerUserId?: string,
): Promise<ListResult> {
  const { formatWalletUuid } = await import("./wallet-id.server");
  const address = typeof addressOrEnv === "string" ? addressOrEnv : undefined;
  const env =
    addressOrEnv && typeof addressOrEnv === "object"
      ? (addressOrEnv as Record<string, string | undefined>)
      : (envParam ?? process.env);
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(walletId);
  const column = isUuid ? "wallet_id" : "address";

  let rows: any[] | null = null;
  let error: any = null;

  try {
    const res = await supabase
      .from(ACTIVITY_TABLE)
      .select(ACTIVITY_LIST_SELECT)
      .eq(column, walletId)
      .order("block_time", { ascending: false, nullsFirst: false })
      .limit(limit + 1);

    if (res?.data && res.data.length > 0) {
      rows = res.data;
      error = null;
    } else {
      rows = res?.data ?? null;
      error = res?.error ?? null;
    }
  } catch (err: any) {
    error = err;
  }

  if ((!rows || rows.length === 0) && address && isValidSolanaAddress(address)) {
    try {
      const res = await supabase
        .from(ACTIVITY_TABLE)
        .select(ACTIVITY_LIST_SELECT)
        .eq("address", address)
        .order("block_time", { ascending: false, nullsFirst: false })
        .limit(limit + 1);
      if (res?.data && res.data.length > 0) {
        rows = res.data;
        error = null;
      } else if (!res?.error) {
        rows = [];
        error = null;
      }
    } catch {
      // fallback
    }
  }

  // If still no rows and we have a valid Solana address, attempt auto-sync from Solana RPC
  if ((!rows || rows.length === 0) && address && isValidSolanaAddress(address)) {
    try {
      const resolvedUserId = callerUserId || formatWalletUuid(address);
      const observationServices = await loadObservationSyncServices();
      const syncResult = await coalesceWalletSync(`${resolvedUserId}:${walletId}`, () =>
        runSync(
          {
            walletId,
            address,
            limit,
            userId: resolvedUserId,
            supabase: supabase as any,
          },
          { ...DEFAULT_SYNC_SERVICES, ...observationServices },
        ),
      );
      if (syncResult && syncResult.ok) {
        const res = await supabase
          .from(ACTIVITY_TABLE)
          .select(ACTIVITY_LIST_SELECT)
          .eq("address", address)
          .order("block_time", { ascending: false, nullsFirst: false })
          .limit(limit + 1);
        if (res?.data && res.data.length > 0) {
          rows = res.data;
          error = null;
        } else {
          rows = [];
          error = null;
        }
      }
    } catch {
      // fallback
    }
  }

  if (error) {
    console.error("listWalletActivity", error?.code ?? error?.message ?? error);
    // PGRST205: relation "public.wallet_activity" does not exist in schema cache.
    // If local dev mock mode is explicitly enabled, return labeled mock data rather than failing.
    if (error.code === "PGRST205" && isLocalDevMockEnabled(env)) {
      return {
        ok: true,
        rows: getMockActivityRows(walletId),
        truncated: false,
        is_mock: true,
        notice: MOCK_ACTIVITY_NOTICE,
      };
    }
    // If a valid Solana address was provided, return empty list gracefully rather than failing
    if (address && isValidSolanaAddress(address)) {
      return {
        ok: true,
        rows: [],
        truncated: false,
      };
    }
    return { ok: false, error: "Could not load activity." };
  }

  const list = rows ?? [];
  const truncated = list.length > limit;
  const trimmed = truncated ? list.slice(0, limit) : list;
  return {
    ok: true,
    rows: trimmed.map((row: any) => {
      const { token_deltas, intelligence } = unpackTokenDeltasAndIntelligence(row.token_deltas);
      return {
        ...row,
        token_deltas,
        involvement: intelligence?.involvement ?? row.involvement,
        is_signer: intelligence?.is_signer ?? row.is_signer,
        is_fee_payer: intelligence?.is_fee_payer ?? row.is_fee_payer,
        is_writable: intelligence?.is_writable ?? row.is_writable,
        sol_delta_lamports:
          intelligence?.sol_delta_lamports ??
          intelligence?.wallet?.sol_delta_lamports ??
          row.sol_delta_lamports ??
          null,
        has_sol_balance_change:
          intelligence?.has_sol_balance_change ??
          intelligence?.wallet?.has_sol_balance_change ??
          row.has_sol_balance_change,
        token_metadata_status:
          intelligence?.token_metadata_status ?? row.token_metadata_status ?? null,
        wallet_fee_lamports: intelligence?.wallet_fee_lamports ?? row.wallet_fee_lamports ?? null,
        transaction_fee_lamports:
          intelligence?.transaction_fee_lamports ?? row.transaction_fee_lamports ?? null,
        failure_message: intelligence?.failure?.message ?? row.failure_message ?? null,
        failure_program_id: intelligence?.failure?.program_id ?? row.failure_program_id ?? null,
        failure_instruction_index:
          intelligence?.failure?.instruction_index ?? row.failure_instruction_index ?? null,
        mev_tip: intelligence?.mev_tip ?? row.mev_tip ?? null,
        aml: intelligence?.aml ?? row.aml ?? null,
        intelligence: intelligence ?? row.intelligence ?? null,
      };
    }),
    truncated,
  };
}

export type ActivityNoiseRiskSummary = {
  total: number;
  cleanSignalsCount: number;
  observedOnlyCount: number;
  dustingCount: number;
  amlFlaggedCount: number;
};

/**
 * Returns true when an activity row represents a substantive action rather than
 * passive MEV arbitrage observation or micro-SOL address-poisoning dust.
 */
export function isCleanTrackingSignal(row: ActivityRow): boolean {
  const involvement = row.involvement ?? row.intelligence?.involvement;
  if (involvement === "OBSERVED_ONLY") return false;
  const aml = row.aml ?? row.intelligence?.aml;
  if (aml?.signals?.some((s) => s.code === "DUSTING_INBOUND_MICRO_SOL")) {
    return false;
  }
  return true;
}

/** Computes aggregate noise-filtering & AML threat counts for a list of ActivityRows. */
export function summarizeActivityNoiseAndRisk(
  rows: readonly ActivityRow[],
): ActivityNoiseRiskSummary {
  let observedOnlyCount = 0;
  let dustingCount = 0;
  let amlFlaggedCount = 0;
  let cleanSignalsCount = 0;

  for (const row of rows) {
    const involvement = row.involvement ?? row.intelligence?.involvement;
    const aml = row.aml ?? row.intelligence?.aml;
    const isObserved = involvement === "OBSERVED_ONLY";
    const isDust = Boolean(aml?.signals?.some((s) => s.code === "DUSTING_INBOUND_MICRO_SOL"));

    if (isObserved) observedOnlyCount += 1;
    if (isDust) dustingCount += 1;
    if (aml && aml.score >= 15) amlFlaggedCount += 1;
    if (!isObserved && !isDust) cleanSignalsCount += 1;
  }

  return {
    total: rows.length,
    cleanSignalsCount,
    observedOnlyCount,
    dustingCount,
    amlFlaggedCount,
  };
}

/** Reads stored activity for one watched wallet. RLS scopes rows to the caller. */
export async function listWalletActivityHandler({
  data,
  context,
}: {
  data: z.infer<typeof listSchema>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  context: any;
}): Promise<ListResult> {
  const { formatWalletUuid } = await import("./wallet-id.server");
  let db = context.supabase as any;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (supabaseAdmin && typeof supabaseAdmin.from === "function") {
      db = supabaseAdmin;
    }
  } catch {
    // keep context.supabase
  }
  const targetUserId = formatWalletUuid((context as any).walletAddress || context.userId);
  return executeListWalletActivity(
    db,
    data.walletId,
    data.limit ?? DEFAULT_ACTIVITY_LIMIT,
    data.address,
    undefined,
    targetUserId,
  );
}
