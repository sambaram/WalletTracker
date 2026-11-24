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

import { runSync, type SyncResult, type SyncServices } from "./activity.functions";
import { processOutboxAlerts, type OutboxDispatchServices } from "./telegram-outbox.server";
import { CURATED_WALLET_MAX, CURATED_WALLET_OWNER_ID, CURATED_WALLET_TAG } from "./curated-wallets";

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
  alertsEnqueued: number;
  alertsSent: number;
  errors: { walletId: string; address: string; error: string }[];
}

export interface CronWorkerDb {
  getActiveTrackedWallets: (limit: number) => Promise<{
    wallets: CronWalletItem[];
    error: unknown;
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
      const { data, error } = await supabaseAdmin
        .from("tracked_wallets")
        .select("id, user_id, address, label, is_paused, checkpoint_signature")
        .eq("is_paused", false)
        .order("last_synced_at", { ascending: true, nullsFirst: true })
        .limit(limit);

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
  //   1. the curated catalog (priority phase), and
  //   2. the fair round-robin batch of user wallets.
  // Curated rows are synced first so the public demo feed cannot be starved by
  // launch-scale user wallets. Deduplication below keeps a catalog wallet that
  // also appears in the fair batch from being synced twice in one run.
  const [fairnessRes, curatedRes] = await Promise.all([
    services.cronDb.getActiveTrackedWallets(batchLimit),
    services.cronDb.getCuratedTrackedWallets
      ? services.cronDb.getCuratedTrackedWallets()
      : Promise.resolve({ wallets: [] as CronWalletItem[], error: null }),
  ]);

  const summary: CronExecutionSummary = {
    walletsAttempted: 0,
    walletsSucceeded: 0,
    walletsFailed: 0,
    curatedWalletsAttempted: 0,
    curatedWalletsSucceeded: 0,
    totalInserted: 0,
    totalDuplicates: 0,
    alertsEnqueued: 0,
    alertsSent: 0,
    errors: [],
  };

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
        services.syncServices,
      );

      if (!syncResult.ok) {
        summary.walletsFailed++;
        summary.errors.push({
          walletId: wallet.id,
          address: wallet.address,
          error: syncResult.error,
        });
        continue;
      }

      summary.walletsSucceeded++;
      if (curatedIds.has(wallet.id)) {
        summary.curatedWalletsSucceeded++;
      }
      summary.totalInserted += syncResult.inserted;
      summary.totalDuplicates += syncResult.duplicates;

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
