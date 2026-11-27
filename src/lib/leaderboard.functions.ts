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
import { formatWalletUuid } from "./wallets.functions";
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
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Server function to fetch and rank the 7-day Smart Money Leaderboard
 * based on activities of wallets tracked across CADELYT.
 */
export const getLeaderboardFn = createServerFn({ method: "POST" })
  .middleware([optionalSupabaseAuth])
  .validator((d: unknown) => getLeaderboardSchema.parse(d ?? {}))
  .handler(async ({ data, context }): Promise<LeaderboardResponse> => {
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

        const { data: userWallets } = await db
          .from("tracked_wallets")
          .select("address")
          .eq("user_id", targetUserId);

        if (userWallets) {
          for (const w of userWallets) {
            if (w.address) userTrackedAddresses.add(w.address.trim());
          }
          userTrackedCount = userTrackedAddresses.size;
        }
      } catch (err) {
        console.warn("[getLeaderboardFn] entitlement resolution error:", err);
      }
    }

    // 2. Fetch distinct tracked wallets from database + curated whales
    const walletMap = new Map<string, { address: string; label: string | null }>();

    // Seed with curated whale wallets so there is always verified smart money
    for (const cw of CURATED_WHALE_WALLETS) {
      walletMap.set(cw.address, { address: cw.address, label: cw.label });
    }

    if (db) {
      try {
        const { data: dbWallets } = await db
          .from("tracked_wallets")
          .select("address, label, is_paused")
          .eq("is_paused", false)
          .limit(200);

        if (dbWallets) {
          for (const dw of dbWallets) {
            if (!dw.address) continue;
            const addr = dw.address.trim();
            const existing = walletMap.get(addr);
            walletMap.set(addr, {
              address: addr,
              label: dw.label?.trim() || existing?.label || null,
            });
          }
        }
      } catch (err) {
        console.warn("[getLeaderboardFn] failed to load tracked_wallets:", err);
      }
    }

    const uniqueWallets = Array.from(walletMap.values());
    if (uniqueWallets.length === 0) {
      return {
        ok: true,
        entries: [],
        userTrackedCount,
        isPro,
        canViewTop10: isPro,
        canViewTop50: isPro || userTrackedCount >= 3,
        totalTrackedWallets: 0,
        period: "7d",
      };
    }

    // 3. Fetch 7-day activity rows
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
    const addresses = uniqueWallets.map((w) => w.address);

    const activityByAddress = new Map<string, any[]>();
    if (db) {
      try {
        const { data: activities } = await db
          .from("wallet_activity")
          .select("id, address, signature, slot, block_time, status, fee_lamports, classification, token_deltas, created_at")
          .in("address", addresses)
          .gte("block_time", sevenDaysAgo)
          .order("block_time", { ascending: false })
          .limit(1000);

        if (activities) {
          for (const act of activities) {
            if (!act.address) continue;
            const list = activityByAddress.get(act.address) ?? [];
            list.push(act);
            activityByAddress.set(act.address, list);
          }
        }
      } catch (err) {
        console.warn("[getLeaderboardFn] failed to load activities:", err);
      }
    }

    // 4. Compute metrics for each wallet
    const metricsList = uniqueWallets.map((w) => {
      const rows = activityByAddress.get(w.address) ?? [];
      const metrics = calculateWallet7DayMetrics(rows, w.address, w.label);
      return {
        ...metrics,
        isUserTracked: userTrackedAddresses.has(w.address),
      };
    });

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
      totalTrackedWallets: uniqueWallets.length,
      period: "7d",
    };
  });
