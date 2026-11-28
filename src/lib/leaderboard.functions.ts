import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { optionalSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CURATED_WHALE_WALLETS } from "./curated-wallets";
import {
  calculateWallet7DayMetrics,
  rankLeaderboardWallets,
  type LeaderboardSortOption,
  type RankedLeaderboardEntry,
} from "./wallet-leaderboard-algo";
import { createSupabaseBillingDb, evaluateUserEntitlement } from "./billing.functions";

export const getLeaderboardSchema = z.object({
  sortBy: z.enum(["winrate", "profit", "trades"]).default("winrate"),
  minWinRate: z.number().min(0).max(100).optional(),
  minProfitSol: z.number().optional(),
});

export type LeaderboardResponse =
  | {
      ok: true;
      entries: RankedLeaderboardEntry[];
      userTrackedCount: number;
      isPro: boolean;
      canViewTop10: boolean;
      canViewTop50: boolean;
      totalTrackedWallets: number;
      period: "7d";
      /** True when the activity scan hit its deadline and results are partial. */
      degraded: boolean;
      generatedAt: string;
      activityRowsScanned: number;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Hard deadlines: the dashboard must never sit on a spinner forever because a
 * DB scan is slow. Partial (degraded) results are better than no answer.
 */
const WALLET_LOOKUP_DEADLINE_MS = 2_500;
const ACTIVITY_SCAN_DEADLINE_MS = 6_000;
const MAX_WALLETS = 300;
const MAX_ACTIVITY_ROWS = 2_000;

type WalletMeta = { id: string; address: string; label: string | null };

type DeadlineResult<T> = { value: T | null; timedOut: boolean };

function withDeadline<T>(promise: PromiseLike<T>, ms: number): Promise<DeadlineResult<T>> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ value: null, timedOut: true });
    }, ms);

    Promise.resolve(promise).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ value, timedOut: false });
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ value: null, timedOut: false });
      },
    );
  });
}

/**
 * Server function to fetch and rank the 7-day Smart Money Leaderboard
 * based on activities of wallets tracked across CADELYT.
 *
 * Query strategy: wallet_activity is only indexed on (wallet_id, block_time) and
 * (user_id, block_time), so the scan is scoped by wallet_id (not by the
 * un-indexed `address` column) and every stage has a hard deadline.
 */
export const getLeaderboardFn = createServerFn({ method: "POST" })
  .middleware([optionalSupabaseAuth])
  .validator((d: unknown) => getLeaderboardSchema.parse(d ?? {}))
  .handler(async ({ data, context }): Promise<LeaderboardResponse> => {
    const { formatWalletUuid } = await import("./wallet-id.server");
    const generatedAt = new Date().toISOString();
    let db: any = context.supabase;
    let isPro = false;
    let userTrackedCount = 0;
    const userTrackedAddresses = new Set<string>();

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      if (supabaseAdmin) {
        db = supabaseAdmin;
      }
    } catch {
      // fallback to context.supabase
    }

    // 1. Resolve User Entitlement and tracked wallets count
    const userId = context.userId;
    if (userId && db) {
      try {
        const billingDb = createSupabaseBillingDb(db);
        const sub = await billingDb.getUserSubscription(userId);
        const entitlement = evaluateUserEntitlement(sub);
        isPro = entitlement.isActivePro;

        const targetUserId = formatWalletUuid(
          (context as any).walletAddress || userId || "anonymous",
        );

        const { value: userWallets } = await withDeadline(
          db.from("tracked_wallets").select("address").eq("user_id", targetUserId),
          WALLET_LOOKUP_DEADLINE_MS,
        );

        for (const w of (userWallets as Array<{ address: string | null }> | null) ?? []) {
          if (w.address) userTrackedAddresses.add(w.address.trim());
        }
        userTrackedCount = userTrackedAddresses.size;
      } catch (err) {
        console.warn("[getLeaderboardFn] entitlement resolution error:", err);
      }
    }

    // 2. Load wallet metadata (id is required for the indexed activity scan)
    const walletByAddress = new Map<string, WalletMeta>();
    const addressById = new Map<string, string>();
    const curatedLabels = new Map<string, string | null>();

    for (const cw of CURATED_WHALE_WALLETS) {
      curatedLabels.set(cw.address, cw.label);
    }

    if (db) {
      try {
        const { value: dbWallets } = await withDeadline(
          db
            .from("tracked_wallets")
            .select("id, address, label")
            .eq("is_paused", false)
            .limit(MAX_WALLETS),
          WALLET_LOOKUP_DEADLINE_MS,
        );

        for (const row of (dbWallets as Array<{
          id: string | null;
          address: string | null;
          label: string | null;
        }> | null) ?? []) {
          const address = row.address?.trim();
          if (!address || !row.id) continue;
          const existing = walletByAddress.get(address);
          walletByAddress.set(address, {
            id: row.id,
            address,
            label: row.label?.trim() || existing?.label || curatedLabels.get(address) || null,
          });
          addressById.set(row.id, address);
        }
      } catch (err) {
        console.warn("[getLeaderboardFn] failed to load tracked_wallets:", err);
      }
    }

    // 3. Fetch 7-day rows using the indexed wallet_id column
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
    const walletIds = Array.from(walletByAddress.values()).map((w) => w.id);

    const activityByAddress = new Map<string, any[]>();
    let degraded = false;
    let activityRowsScanned = 0;

    if (db && walletIds.length > 0) {
      try {
        const { value: activities, timedOut } = await withDeadline(
          db
            .from("wallet_activity")
            .select(
              "wallet_id, address, signature, block_time, status, classification, token_deltas",
            )
            .in("wallet_id", walletIds)
            .gte("block_time", sevenDaysAgo)
            .order("block_time", { ascending: false })
            .limit(MAX_ACTIVITY_ROWS),
          ACTIVITY_SCAN_DEADLINE_MS,
        );

        degraded = timedOut;

        for (const act of (activities as Array<{
          wallet_id: string | null;
          address: string | null;
          signature: string | null;
          block_time: string | null;
          status: string | null;
          classification: string | null;
          token_deltas: unknown;
        }> | null) ?? []) {
          const address =
            act.address?.trim() ||
            (act.wallet_id ? addressById.get(act.wallet_id) : undefined) ||
            "";
          if (!address) continue;
          activityRowsScanned += 1;
          const list = activityByAddress.get(address) ?? [];
          list.push(act);
          activityByAddress.set(address, list);
        }
      } catch (err) {
        console.warn("[getLeaderboardFn] failed to load activities:", err);
        degraded = true;
      }
    }

    // 4. Compute metrics only for wallets that actually traded in the window
    const metricsList = Array.from(walletByAddress.values())
      .map((wallet) => {
        const rows = activityByAddress.get(wallet.address) ?? [];
        const metrics = calculateWallet7DayMetrics(rows, wallet.address, wallet.label);
        return {
          ...metrics,
          isUserTracked: userTrackedAddresses.has(wallet.address),
        };
      })
      .filter((m) => m.activityCount > 0 || m.totalTrades > 0);

    // 5. Apply filters
    let filtered = metricsList;
    if (typeof data.minWinRate === "number") {
      filtered = filtered.filter((m) => m.winRate >= (data.minWinRate ?? 0));
    }
    if (typeof data.minProfitSol === "number") {
      filtered = filtered.filter((m) => m.totalProfitSol >= (data.minProfitSol ?? 0));
    }

    // 6. Rank entries
    const ranked = rankLeaderboardWallets(filtered, data.sortBy as LeaderboardSortOption);

    return {
      ok: true,
      entries: ranked,
      userTrackedCount,
      isPro,
      canViewTop10: isPro,
      canViewTop50: isPro || userTrackedCount >= 3,
      totalTrackedWallets: walletByAddress.size,
      period: "7d",
      degraded,
      generatedAt,
      activityRowsScanned,
    };
  });
