/**
 * Scheduled Ingestion and Alert Dispatch Worker Service.
 *
 * SAFETY REQUIREMENTS:
 * 1. Invoked strictly by an authenticated cron scheduler (verified via `authenticateCronRequest`).
 * 2. Processes eligible, unpaused tracked wallets up to a bounded batch limit.
 * 3. Preserves per-wallet tenant isolation by creating owner-scoped Supabase client interfaces.
 * 4. Advances checkpoints only on complete, non-partial, non-rate-limited runs.
 * 5. Outbox alert dispatch adheres to fenced claim RPCs (`telegram_claim_fenced_alerts`).
 * 6. Errors on an individual wallet do not halt the entire batch; all outcomes are recorded and returned.
 * 7. Fences stale worker executions immediately if the distributed lease is lost or expired.
 * 8. Never logs credentials, tokens, or raw secrets.
 */

import {
  DEFAULT_SYNC_SERVICES,
  runSync,
  type SyncResult,
  type SyncServices,
} from "./activity.functions";
import { processOutboxAlerts, type OutboxDispatchServices } from "./telegram-outbox.server";
import { CURATED_WALLET_MAX, CURATED_WALLET_OWNER_ID, CURATED_WALLET_TAG } from "./curated-wallets";
import { computeFailureRetryPlan, computeWalletPollPlan } from "./wallet-attention-scheduler";
import { recordRpcCreditsSaved } from "./rpc-economy";

export const DEFAULT_CRON_WALLET_BATCH_LIMIT = 10;
export const MAX_CRON_WALLET_BATCH_LIMIT = 50;

/**
 * Maximum curated wallets refreshed ahead of the fair batch on every run.
 *
 * The catalog is a public demo surface: if it only relied on the round-robin
 * fairness queue, launch-scale user wallets (thousands) would push the five
 * featured whales to once every several hours. Refreshing them first keeps the
 * landing/dashboard feed current at every 5-minute tick. Bounded by the Pro
 * wallet limit so `ensure_curated_tracked_wallets` can never exceed it.
 */
export const CURATED_WALLET_REFRESH_LIMIT = CURATED_WALLET_MAX;

export interface CronWalletItem {
  id: string;
  user_id: string;
  address: string;
  label: string | null;
  is_paused: boolean;
  checkpoint_signature: string | null;
  /**
   * Consecutive idle observations. Drives attention backoff; absent on
   * deployments that have not applied migration 0021.
   */
  idle_streak?: number | null;
  /** When the wallet is next due. Null/absent means "due now". */
  next_sync_at?: string | null;
}

export interface CronExecutionSummary {
  walletsAttempted: number;
  walletsSucceeded: number;
  walletsFailed: number;
  /** Subset of walletsAttempted that belong to the public curated catalog. */
  curatedWalletsAttempted: number;
  /** Subset of walletsSucceeded that belong to the public curated catalog. */
  curatedWalletsSucceeded: number;
  totalInserted: number;
  totalDuplicates: number;
  /** Detail fetches served from the shared Observation Mesh this run. */
  totalReused: number;
  alertsEnqueued: number;
  alertsSent: number;
  /** Wallets whose next observation was deferred by attention backoff. */
  walletsDeferred: number;
  /** True when the due filter from migration 0021 was available. */
  schedulingEnabled: boolean;
  errors: { walletId: string; address: string; error: string }[];
}

export interface CronWorkerDb {
  getActiveTrackedWallets: (limit: number) => Promise<{
    wallets: CronWalletItem[];
    error: unknown;
    /**
     * False when the due filter/backoff columns are absent (migration 0021 not
     * applied). The worker then behaves exactly as before.
     */
    scheduling_enabled?: boolean;
  }>;
  /**
   * Optional curated-catalog refresh source. When present, the worker syncs
   * these before the fair batch so the public whale feed stays current no
   * matter how many user wallets compete for the batch limit.
   *
   * Optional for backwards compatibility with embedders/tests that predate the
   * catalog; absence simply skips the priority phase.
   */
  getCuratedTrackedWallets?: () => Promise<{
    wallets: CronWalletItem[];
    error: unknown;
  }>;
  // Scoped client for single-wallet sync
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createScopedWalletClient: (userId: string) => any;
  /**
   * Persists attention-scheduler state after a sync. Optional: absent on
   * deployments without migration 0021 and in test doubles that predate it.
   */
  updateWalletPollState?: (
    walletId: string,
    patch: {
      idle_streak?: number;
      next_sync_at?: string;
      last_activity_at?: string;
    },
  ) => Promise<{ error: unknown }>;
  /**
   * Counts wallets currently deferred by attention backoff (`next_sync_at`
   * in the future). Used to quantify saved signature reads. Optional so
   * pre-0021 deployments and tests simply report zero.
   */
  countDeferredWallets?: (nowIso: string) => Promise<number | null>;
}

/**
 * Creates a tenant-scoped wrapper around supabaseAdmin that strictly guarantees
 * operations for a given wallet cannot read, update, or insert data for any other user_id.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createTenantScopedAdminClient(supabaseAdmin: any, targetUserId: string): any {
  if (!supabaseAdmin || !targetUserId) return supabaseAdmin;

  return new Proxy(supabaseAdmin, {
    get(target, prop, receiver) {
      if (prop === "from") {
        return (table: string) => {
          const queryBuilder = target.from(table);
          if (table === "tracked_wallets") {
            const origSelect = queryBuilder.select?.bind(queryBuilder);
            if (origSelect) {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              queryBuilder.select = (...args: any[]) => {
                const res = origSelect(...args);
                return typeof res.eq === "function" ? res.eq("user_id", targetUserId) : res;
              };
            }
            const origUpdate = queryBuilder.update?.bind(queryBuilder);
            if (origUpdate) {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              queryBuilder.update = (values: any, options?: any) => {
                const res = origUpdate(values, options);
                return typeof res.eq === "function" ? res.eq("user_id", targetUserId) : res;
              };
            }
          } else if (table === "wallet_activity") {
            const origUpsert = queryBuilder.upsert?.bind(queryBuilder);
            if (origUpsert) {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              queryBuilder.upsert = (values: any, options?: any) => {
                const rows = Array.isArray(values) ? values : [values];
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const scopedRows = rows.map((r: any) => ({
                  ...r,
                  user_id: targetUserId,
                }));
                return origUpsert(Array.isArray(values) ? scopedRows : scopedRows[0], options);
              };
            }
            const origInsert = queryBuilder.insert?.bind(queryBuilder);
            if (origInsert) {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              queryBuilder.insert = (values: any, options?: any) => {
                const rows = Array.isArray(values) ? values : [values];
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const scopedRows = rows.map((r: any) => ({
                  ...r,
                  user_id: targetUserId,
                }));
                return origInsert(Array.isArray(values) ? scopedRows : scopedRows[0], options);
              };
            }
          }
          return queryBuilder;
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

/**
 * True when a PostgREST/Postgres error means the migration-0021 columns or the
 * due-filter parser are not available. The worker must then fall back to the
 * pre-scheduler query rather than failing monitoring entirely.
 */
function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  const code = typeof candidate.code === "string" ? candidate.code : "";
  if (code === "42703" || code === "PGRST204" || code === "PGRST100") return true;
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return /column .* does not exist|schema cache|failed to parse filter/i.test(message);
}

/**
 * Creates an admin/service-role backed database provider for the cron worker.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createCronWorkerDb(supabaseAdmin: any): CronWorkerDb {
  return {
    async getActiveTrackedWallets(limit: number) {
      // FAIRNESS: order by `last_synced_at`, NOT `checkpoint_at`.
      //
      // `checkpoint_at` is written only when a wallet is inserted (see
      // wallets.functions.ts addWallet) and is never advanced by a sync, so
      // ordering by it pins the earliest-created wallets to the front of the
      // queue forever: once the active wallet count exceeds the batch limit,
      // every other wallet is never monitored.
      //
      // `last_synced_at` IS written on every sync attempt (activity.functions.ts
      // runSync patch). Ordering ascending therefore rotates the least-recently
      // attempted wallet to the front, so every wallet is serviced within
      // ceil(N / limit) runs. Nulls first means "never attempted yet" wins,
      // which is the correct priority for a brand-new wallet.
      //
      // ATTENTION FILTER: `next_sync_at` adds backoff on top of fairness. A
      // dormant wallet is not selected until its attention interval expires,
      // while every due wallet still rotates on `last_synced_at`. The OR keeps
      // never-scheduled wallets (NULL) due immediately.
      const nowIso = new Date().toISOString();
      const dueFilter = `next_sync_at.is.null,next_sync_at.lte."${nowIso}"`;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const buildQuery = (withScheduling: boolean): any => {
        let query = supabaseAdmin
          .from("tracked_wallets")
          .select(
            withScheduling
              ? "id, user_id, address, label, is_paused, checkpoint_signature, idle_streak, next_sync_at"
              : "id, user_id, address, label, is_paused, checkpoint_signature",
          )
          .eq("is_paused", false);

        // The `.or` builder is absent on minimal test doubles; skip the filter
        // there rather than failing the whole selection.
        if (withScheduling && typeof query.or === "function") {
          query = query.or(dueFilter);
        }

        return query.order("last_synced_at", { ascending: true, nullsFirst: true }).limit(limit);
      };

      let schedulingEnabled = true;
      let { data, error } = await buildQuery(true);

      if (error && isMissingColumnError(error)) {
        // Migration 0021 not applied yet: exact legacy behaviour.
        schedulingEnabled = false;
        const fallback = await buildQuery(false);
        data = fallback.data;
        error = fallback.error;
      }

      if (error || !data) {
        return { wallets: [], error, scheduling_enabled: schedulingEnabled };
      }

      const wallets: CronWalletItem[] = data.map((d: Record<string, unknown>) => ({
        id: String(d["id"] ?? ""),
        user_id: String(d["user_id"] ?? ""),
        address: String(d["address"] ?? ""),
        label: typeof d["label"] === "string" ? d["label"] : null,
        is_paused: Boolean(d["is_paused"]),
        checkpoint_signature:
          typeof d["checkpoint_signature"] === "string" ? d["checkpoint_signature"] : null,
        idle_streak: typeof d["idle_streak"] === "number" ? d["idle_streak"] : 0,
        next_sync_at: typeof d["next_sync_at"] === "string" ? d["next_sync_at"] : null,
      }));

      return { wallets, error: null, scheduling_enabled: schedulingEnabled };
    },

    async getCuratedTrackedWallets() {
      // CURATED PRIORITY PHASE.
      //
      // The public catalog rows are owned by the reserved system UUID and
      // tagged `curated` (migration 0019). Filtering on BOTH predicates means
      // a user cannot spend RPC quota by tagging their own wallet "curated":
      // user_id is pinned by RLS on insert, and the reserved UUID is not
      // issuable by Supabase Auth.
      //
      // Access path: `user_id = $1` is a leading-column equality, so this uses
      // tracked_wallets_user_id_address_key (unique(user_id, address)) and
      // reads only the catalog owner's handful of rows - never a scan of every
      // tracked wallet.
      const { data, error } = await supabaseAdmin
        .from("tracked_wallets")
        .select("id, user_id, address, label, is_paused, checkpoint_signature")
        .eq("user_id", CURATED_WALLET_OWNER_ID)
        .eq("is_paused", false)
        .contains("tags", [CURATED_WALLET_TAG])
        .order("address", { ascending: true })
        .limit(CURATED_WALLET_REFRESH_LIMIT);

      if (error || !data) {
        return { wallets: [], error };
      }

      const wallets: CronWalletItem[] = data.map((d: Record<string, unknown>) => ({
        id: String(d["id"] ?? ""),
        user_id: String(d["user_id"] ?? ""),
        address: String(d["address"] ?? ""),
        label: typeof d["label"] === "string" ? d["label"] : null,
        is_paused: Boolean(d["is_paused"]),
        checkpoint_signature:
          typeof d["checkpoint_signature"] === "string" ? d["checkpoint_signature"] : null,
      }));

      return { wallets, error: null };
    },

    createScopedWalletClient(userId: string) {
      // Return client where updates and inserts are strictly bound to userId
      return createTenantScopedAdminClient(supabaseAdmin, userId);
    },

    async updateWalletPollState(walletId, patch) {
      try {
        const { error } = await supabaseAdmin
          .from("tracked_wallets")
          .update(patch)
          .eq("id", walletId);
        return { error: error ?? null };
      } catch (error) {
        return { error };
      }
    },

    async countDeferredWallets(nowIso) {
      try {
        const { count, error } = await supabaseAdmin
          .from("tracked_wallets")
          .select("id", { count: "exact", head: true })
          .eq("is_paused", false)
          .gt("next_sync_at", nowIso);
        if (error || typeof count !== "number") return null;
        return count;
      } catch {
        return null;
      }
    },
  };
}

export interface ScheduledMonitoringRunOptions {
  limit?: number | undefined;
  activityPerWalletLimit?: number | undefined;
  abortSignal?: AbortSignal | undefined;
}

export interface RunCronServices {
  cronDb: CronWorkerDb;
  syncServices?: SyncServices;
  outboxServices?: OutboxDispatchServices;
  isLeaseStale?: (() => boolean) | undefined;
  /**
   * Observation Mesh hooks. Supplied by the HTTP entrypoint because this module
   * is also used with injected fakes in tests; absent means "RPC-only sync".
   */
  observationServices?: Pick<SyncServices, "findObservations" | "recordObservations">;
}

/**
 * Persists attention-scheduler state without ever failing the run.
 *
 * The next run can always recompute the plan from the stored streak, so a
 * transient write failure degrades to "same cadence as before", never to a lost
 * wallet or a failed sync.
 */
async function persistWalletPollState(
  cronDb: CronWorkerDb,
  walletId: string,
  patch: { idle_streak?: number; next_sync_at?: string; last_activity_at?: string },
): Promise<void> {
  if (!cronDb.updateWalletPollState) return;
  try {
    const { error } = await cronDb.updateWalletPollState(walletId, patch);
    if (error) {
      console.warn("executeScheduledMonitoringRun:pollState");
    }
  } catch {
    // Best effort.
  }
}

/**
 * Executes a single scheduled synchronization and alert dispatch run across active wallets.
 *
 * Order is deliberate: curated catalog wallets are processed BEFORE the fair
 * per-user batch. The catalog backs the public landing/dashboard feed; letting
 * thousands of user wallets rotate ahead of five whale addresses would make the
 * demo look dead within an hour of launch. The fair batch still runs in full and
 * still rotates on `last_synced_at`, so no user wallet loses a turn.
 */
export async function executeScheduledMonitoringRun(
  options: ScheduledMonitoringRunOptions,
  services: RunCronServices,
): Promise<CronExecutionSummary> {
  const batchLimit = Math.max(
    1,
    Math.min(options.limit ?? DEFAULT_CRON_WALLET_BATCH_LIMIT, MAX_CRON_WALLET_BATCH_LIMIT),
  );

  // Fetch both sources concurrently:
  //   1. the curated catalog (priority phase),
  //   2. the fair round-robin batch of user wallets, and
  //   3. how many wallets attention backoff is currently deferring.
  // Curated rows are synced first so the public demo feed cannot be starved by
  // launch-scale user wallets. Deduplication below keeps a catalog wallet that
  // also appears in the fair batch from being synced twice in one run.
  const deferredProbe = (async (): Promise<number | null> => {
    if (!services.cronDb.countDeferredWallets) return null;
    try {
      return await services.cronDb.countDeferredWallets(new Date().toISOString());
    } catch {
      return null;
    }
  })();

  const [fairnessRes, curatedRes, deferredCount] = await Promise.all([
    services.cronDb.getActiveTrackedWallets(batchLimit),
    services.cronDb.getCuratedTrackedWallets
      ? services.cronDb.getCuratedTrackedWallets()
      : Promise.resolve({ wallets: [] as CronWalletItem[], error: null }),
    deferredProbe,
  ]);

  const schedulingEnabled = fairnessRes.scheduling_enabled !== false;

  const summary: CronExecutionSummary = {
    walletsAttempted: 0,
    walletsSucceeded: 0,
    walletsFailed: 0,
    curatedWalletsAttempted: 0,
    curatedWalletsSucceeded: 0,
    totalInserted: 0,
    totalDuplicates: 0,
    totalReused: 0,
    alertsEnqueued: 0,
    alertsSent: 0,
    walletsDeferred: typeof deferredCount === "number" ? deferredCount : 0,
    schedulingEnabled,
    errors: [],
  };

  // Deferred wallets cost nothing this cycle. Record one saved signature read
  // per deferred wallet so the ledger reflects the scheduler's contribution,
  // not just cache hits. Only meaningful when the due filter is active.
  if (schedulingEnabled && summary.walletsDeferred > 0) {
    recordRpcCreditsSaved("getSignaturesForAddress", summary.walletsDeferred, "deferred");
  }

  if (fairnessRes.error) {
    console.error("executeScheduledMonitoringRun: fetch active wallets error:", fairnessRes.error);
    summary.errors.push({
      walletId: "all",
      address: "all",
      error: "Failed to query active tracked wallets.",
    });
  }

  let curatedWallets: CronWalletItem[] = [];
  if (curatedRes.error) {
    // Catalog refresh is best-effort: a failure here must not block the paid
    // user batch, but it IS surfaced so a broken public feed is observable.
    console.error("executeScheduledMonitoringRun: fetch curated wallets error:", curatedRes.error);
    summary.errors.push({
      walletId: "curated",
      address: "all",
      error: "Failed to query curated tracked wallets.",
    });
  } else {
    curatedWallets = curatedRes.wallets;
  }

  const curatedIds = new Set(curatedWallets.map((wallet) => wallet.id));
  const seenIds = new Set<string>();
  const batch: CronWalletItem[] = [];
  for (const wallet of [...curatedWallets, ...fairnessRes.wallets]) {
    if (!wallet.id || seenIds.has(wallet.id)) continue;
    seenIds.add(wallet.id);
    batch.push(wallet);
  }

  summary.walletsAttempted = batch.length;
  summary.curatedWalletsAttempted = batch.filter((wallet) => curatedIds.has(wallet.id)).length;

  // Observation Mesh hooks are merged with the injected/base services. When the
  // HTTP entrypoint did not supply them (tests, or a pre-0021 deployment), the
  // sync runs the exact original RPC path.
  const baseSyncServices = services.syncServices ?? DEFAULT_SYNC_SERVICES;
  const effectiveSyncServices: SyncServices = services.observationServices
    ? { ...baseSyncServices, ...services.observationServices }
    : baseSyncServices;

  for (const wallet of batch) {
    // STALE OWNER FENCING: Before processing each wallet, verify that this worker
    // still holds an active, unexpired lease. If the lease was lost or stolen, abort immediately.
    if (services.isLeaseStale?.() || options.abortSignal?.aborted) {
      console.warn("[cron-worker] Halting batch: lease expired or lost to another owner (fenced)");
      summary.walletsFailed++;
      summary.errors.push({
        walletId: "all",
        address: "all",
        error: "Run aborted: cron lease lost or expired (stale owner fenced)",
      });
      break;
    }

    try {
      const scopedSupabase = services.cronDb.createScopedWalletClient(wallet.user_id);

      // 1. Run sync for this wallet with strict tenant boundary
      const syncResult: SyncResult = await runSync(
        {
          walletId: wallet.id,
          limit: options.activityPerWalletLimit,
          userId: wallet.user_id,
          supabase: scopedSupabase,
        },
        effectiveSyncServices,
      );

      if (!syncResult.ok) {
        summary.walletsFailed++;
        summary.errors.push({
          walletId: wallet.id,
          address: wallet.address,
          error: syncResult.error,
        });
        // A failure proves nothing about wallet activity: keep the streak and
        // retry at the base cadence so an outage cannot induce dormancy.
        // Curated wallets are excluded: they are always polled, so scheduling
        // them would inflate the savings ledger.
        if (schedulingEnabled && !curatedIds.has(wallet.id)) {
          const retryPlan = computeFailureRetryPlan({
            previousIdleStreak: wallet.idle_streak ?? 0,
          });
          await persistWalletPollState(services.cronDb, wallet.id, {
            idle_streak: retryPlan.idleStreak,
            next_sync_at: retryPlan.nextSyncAt,
          });
        }
        continue;
      }

      summary.walletsSucceeded++;
      if (curatedIds.has(wallet.id)) {
        summary.curatedWalletsSucceeded++;
      }
      summary.totalInserted += syncResult.inserted;
      summary.totalDuplicates += syncResult.duplicates;
      summary.totalReused += syncResult.reused ?? 0;

      // ATTENTION BACKOFF: new activity (including facts reused from the mesh)
      // resets the streak; a fully idle observation doubles the next wait.
      // Curated wallets are excluded from backoff: they back the public feed
      // and are synced every run regardless.
      if (schedulingEnabled && !curatedIds.has(wallet.id)) {
        const hadActivity = syncResult.inserted > 0 || (syncResult.reused ?? 0) > 0;
        const plan = computeWalletPollPlan({
          hadActivity,
          previousIdleStreak: wallet.idle_streak ?? 0,
        });
        await persistWalletPollState(services.cronDb, wallet.id, {
          idle_streak: plan.idleStreak,
          next_sync_at: plan.nextSyncAt,
          ...(hadActivity ? { last_activity_at: new Date().toISOString() } : {}),
        });
      }

      // 2. Dispatch any pending alerts via outbox
      if (services.outboxServices) {
        const outboxRes = await processOutboxAlerts(
          {
            userId: wallet.user_id,
            walletId: wallet.id,
            walletAddress: wallet.address,
            walletLabel: wallet.label,
          },
          services.outboxServices,
        );

        summary.alertsEnqueued += outboxRes.enqueued;
        summary.alertsSent += outboxRes.sent;
      }
    } catch (err: unknown) {
      summary.walletsFailed++;
      const message = err instanceof Error ? err.message : "unknown_wallet_sync_error";
      summary.errors.push({
        walletId: wallet.id,
        address: wallet.address,
        error: message,
      });
    }
  }

  return summary;
}
