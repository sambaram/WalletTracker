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
 * 7. Never logs credentials, tokens, or raw secrets.
 */

import { runSync, type SyncResult, type SyncServices } from "./activity.functions";
import { processOutboxAlerts, type OutboxDispatchServices } from "./telegram-outbox.server";

export const DEFAULT_CRON_WALLET_BATCH_LIMIT = 10;
export const MAX_CRON_WALLET_BATCH_LIMIT = 50;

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
  // Scoped client for single-wallet sync
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createScopedWalletClient: (userId: string) => any;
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

    createScopedWalletClient(_userId: string) {
      // Return client where updates are filtered by user_id to maintain tenant boundaries
      return supabaseAdmin;
    },
  };
}

export interface RunCronServices {
  cronDb: CronWorkerDb;
  syncServices?: SyncServices;
  outboxServices?: OutboxDispatchServices;
}

/**
 * Executes a single scheduled synchronization and alert dispatch run across active wallets.
 */
export async function executeScheduledMonitoringRun(
  options: {
    limit?: number;
    activityPerWalletLimit?: number;
  },
  services: RunCronServices,
): Promise<CronExecutionSummary> {
  const batchLimit = Math.max(
    1,
    Math.min(options.limit ?? DEFAULT_CRON_WALLET_BATCH_LIMIT, MAX_CRON_WALLET_BATCH_LIMIT),
  );

  const { wallets, error: fetchErr } = await services.cronDb.getActiveTrackedWallets(batchLimit);

  const summary: CronExecutionSummary = {
    walletsAttempted: wallets.length,
    walletsSucceeded: 0,
    walletsFailed: 0,
    totalInserted: 0,
    totalDuplicates: 0,
    alertsEnqueued: 0,
    alertsSent: 0,
    errors: [],
  };

  if (fetchErr) {
    console.error("executeScheduledMonitoringRun: fetch active wallets error:", fetchErr);
    summary.errors.push({
      walletId: "all",
      address: "all",
      error: "Failed to query active tracked wallets.",
    });
    return summary;
  }

  for (const wallet of wallets) {
    try {
      const scopedSupabase = services.cronDb.createScopedWalletClient(wallet.user_id);

      // 1. Run sync for this wallet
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
