import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { unpackTokenDeltasAndIntelligence, type ActivityRow } from "./activity.functions";
import { calculateWallet7DayMetrics } from "./wallet-leaderboard-algo";
import { buildWatchlistHealthReport, type WatchlistHealthReport } from "./watchlist-health";

const ACTIVITY_SCAN_LIMIT = 3_000;
const WALLET_LOOKUP_LIMIT = 500;

export type WatchlistHealthResult =
  | {
      ok: true;
      report: WatchlistHealthReport;
      trackedCount: number;
      /** True when a schema probe had to fall back or the activity scan failed. */
      degraded: boolean;
    }
  | { ok: false; error: string };

type WalletRow = {
  id: string;
  address: string;
  label: string | null;
  is_paused: boolean | null;
  last_activity_at?: string | null;
  created_at?: string | null;
};

type RawActivityRow = Record<string, unknown>;

function toActivityRow(row: RawActivityRow): ActivityRow | null {
  const id = typeof row["id"] === "string" ? row["id"] : "";
  const signature = typeof row["signature"] === "string" ? row["signature"] : "";
  if (!id || !signature) return null;
  const { token_deltas } = unpackTokenDeltasAndIntelligence(row["token_deltas"]);
  return {
    id,
    signature,
    slot: typeof row["slot"] === "number" ? row["slot"] : null,
    block_time: typeof row["block_time"] === "string" ? row["block_time"] : null,
    status: typeof row["status"] === "string" ? row["status"] : "unknown",
    fee_lamports: typeof row["fee_lamports"] === "number" ? row["fee_lamports"] : null,
    classification:
      typeof row["classification"] === "string" ? row["classification"] : "unclassified",
    token_deltas,
    created_at:
      typeof row["created_at"] === "string"
        ? row["created_at"]
        : typeof row["block_time"] === "string"
          ? row["block_time"]
          : "",
  };
}

function maxIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/**
 * Weekly Watchlist Health report for the authenticated user's own wallets.
 *
 * Metrics come from stored on-chain activity only. Wallets with no closed trade
 * are reported as active/unproven, never as profitable. Missing optional
 * columns (older deployments) degrade to the 7D activity window instead of
 * failing the card.
 */
export const getWatchlistHealthFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<WatchlistHealthResult> => {
    const { formatWalletUuid } = await import("./wallet-id.server");
    const isWalletAuth = Boolean(
      context.isWalletAuth ||
      (typeof context.userId === "string" && context.userId.startsWith("wallet-")) ||
      Boolean(context.walletAddress),
    );
    const targetUserId = formatWalletUuid(context.walletAddress || context.userId || "anonymous");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let db = context.supabase as any;
    if (isWalletAuth) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        if (supabaseAdmin) db = supabaseAdmin;
      } catch {
        // keep context.supabase
      }
    }

    try {
      let degraded = false;
      let wallets: WalletRow[] | null = null;
      let walletError: { code?: string; message?: string } | null = null;

      const fullSelect = "id, address, label, is_paused, last_activity_at, created_at";
      const fallbackSelect = "id, address, label, is_paused, created_at";
      try {
        const res = await db
          .from("tracked_wallets")
          .select(fullSelect)
          .eq("user_id", targetUserId)
          .limit(WALLET_LOOKUP_LIMIT);
        wallets = res.data as WalletRow[] | null;
        walletError = res.error ?? null;
      } catch {
        walletError = { message: "tracked_wallets lookup failed" };
      }

      if (walletError) {
        // Older deployment without last_activity_at: retry without it.
        try {
          const res = await db
            .from("tracked_wallets")
            .select(fallbackSelect)
            .eq("user_id", targetUserId)
            .limit(WALLET_LOOKUP_LIMIT);
          wallets = res.data as WalletRow[] | null;
          walletError = res.error ?? null;
          degraded = true;
        } catch {
          walletError = { message: "tracked_wallets lookup failed" };
        }
      }

      if (walletError) {
        return { ok: false, error: "Could not load your watchlist." };
      }

      const list = (wallets ?? []).filter(
        (wallet) => typeof wallet.id === "string" && typeof wallet.address === "string",
      );
      if (list.length === 0) {
        return {
          ok: true,
          trackedCount: 0,
          degraded,
          report: buildWatchlistHealthReport([]),
        };
      }

      const walletIds = list.map((wallet) => wallet.id);
      const nowMs = Date.now();
      const sinceIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();

      let activityRows: RawActivityRow[] = [];
      try {
        const res = await db
          .from("wallet_activity")
          .select(
            "id, wallet_id, signature, block_time, status, classification, token_deltas, created_at, fee_lamports",
          )
          .in("wallet_id", walletIds)
          .gte("block_time", sinceIso)
          .order("block_time", { ascending: false })
          .limit(ACTIVITY_SCAN_LIMIT);
        if (res.error) {
          degraded = true;
        } else if (Array.isArray(res.data)) {
          activityRows = res.data as RawActivityRow[];
        }
      } catch {
        degraded = true;
      }

      const rowsByWallet = new Map<string, ActivityRow[]>();
      const lastSeenByWallet = new Map<string, string>();
      for (const raw of activityRows) {
        const walletId = typeof raw["wallet_id"] === "string" ? raw["wallet_id"] : "";
        if (!walletId) continue;
        const parsed = toActivityRow(raw);
        if (!parsed) continue;
        const bucket = rowsByWallet.get(walletId) ?? [];
        bucket.push(parsed);
        rowsByWallet.set(walletId, bucket);
        if (parsed.block_time) {
          lastSeenByWallet.set(
            walletId,
            maxIso(lastSeenByWallet.get(walletId) ?? null, parsed.block_time) as string,
          );
        }
      }

      const report = buildWatchlistHealthReport(
        list.map((wallet) => {
          const rows = rowsByWallet.get(wallet.id) ?? [];
          const metrics = calculateWallet7DayMetrics(rows, wallet.address, wallet.label, nowMs);
          return {
            id: wallet.id,
            address: wallet.address,
            label: wallet.label,
            isPaused: wallet.is_paused,
            lastActivityAt: wallet.last_activity_at ?? lastSeenByWallet.get(wallet.id) ?? null,
            createdAt: wallet.created_at ?? null,
            winRate: metrics.winRate,
            realizedSol: metrics.totalProfitSol,
            trades7d: metrics.totalTrades,
            activityCount: rows.length,
          };
        }),
        { nowMs },
      );

      return {
        ok: true,
        trackedCount: list.length,
        degraded,
        report,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to analyze watchlist health";
      return { ok: false, error: message };
    }
  });
