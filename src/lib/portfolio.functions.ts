import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createHash } from "node:crypto";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isValidSolanaAddress } from "./solana";
import { fetchWalletPortfolioSnapshot, type WalletPortfolioSnapshot } from "./portfolio.server";
import { withHumanRead } from "./rpc-read-context.server";
import {
  detectSmartMoneyConfluence,
  type ConfluenceSignal,
  type WalletActivityDeltaSource,
} from "./confluence-algo";
import {
  scanTokenSecurityAndMarket,
  type TokenSecurityIntelligence,
} from "./token-intelligence.server";

function formatWalletUuid(address: string): string {
  const clean = address.trim().toLowerCase();
  const hash = createHash("sha256").update(`cadelyt-wallet:${clean}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

const getPortfolioSchema = z.object({
  address: z.string().trim().refine(isValidSolanaAddress, {
    message: "Invalid Solana address format",
  }),
});

export type GetPortfolioResult =
  { ok: true; portfolio: WalletPortfolioSnapshot } | { ok: false; error: string };

/**
 * Fetches real-time portfolio snapshot: SOL + SPL balances with DexScreener pricing
 * and SPL Mint binary security flags.
 */
export const getWalletPortfolioFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => getPortfolioSchema.parse(d))
  .handler(async ({ data }): Promise<GetPortfolioResult> => {
    try {
      // RIGHT-OF-WAY: a person is waiting on this snapshot, so its RPC reads
      // run in the interactive lane. If the node cannot answer within the
      // human deadline the plane refuses the read fast instead of stacking it
      // behind background work; the component keeps its last rendered values.
      const snapshot = await withHumanRead(
        "wallet-portfolio",
        () => fetchWalletPortfolioSnapshot(data.address),
        { entityKey: data.address },
      );
      return { ok: true, portfolio: snapshot };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load wallet portfolio";
      return { ok: false, error: msg };
    }
  });

export type EnrichedConfluenceSignal = ConfluenceSignal & {
  tokenMetadata?: TokenSecurityIntelligence | null;
};

export type GetConfluenceResult =
  | {
      ok: true;
      signals: EnrichedConfluenceSignal[];
      trackedWalletsCount: number;
    }
  | { ok: false; error: string };

/**
 * Analyzes activity across all tracked wallets in the user's watchlist
 * to detect Smart Money Confluence (multiple wallets accumulating the same token).
 */
export const getWatchlistConfluenceFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<GetConfluenceResult> => {
    const isWalletAuth = Boolean(
      (context as any).isWalletAuth ||
      (typeof context.userId === "string" && context.userId.startsWith("wallet-")) ||
      Boolean((context as any).walletAddress),
    );
    const targetUserId = formatWalletUuid(
      (context as any).walletAddress || context.userId || "anonymous",
    );

    let db = context.supabase as any;
    if (isWalletAuth) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        if (supabaseAdmin) {
          db = supabaseAdmin;
        }
      } catch {
        // keep context.supabase
      }
    }

    try {
      // 1. Fetch user's active tracked wallets
      const { data: wallets, error: walletsErr } = await db
        .from("tracked_wallets")
        .select("id, address, label, is_paused")
        .eq("user_id", targetUserId)
        .eq("is_paused", false);

      if (walletsErr || !wallets || wallets.length === 0) {
        return { ok: true, signals: [], trackedWalletsCount: wallets?.length ?? 0 };
      }

      const walletIds = wallets.map((w: any) => w.id);

      // 2. Fetch recent activity rows for these wallets (last 100 rows per batch)
      const { data: activities, error: actErr } = await db
        .from("wallet_activity")
        .select(
          "id, wallet_id, signature, block_time, classification, involvement, status, token_deltas",
        )
        .in("wallet_id", walletIds)
        .order("block_time", { ascending: false })
        .limit(300);

      if (actErr || !activities || activities.length === 0) {
        return { ok: true, signals: [], trackedWalletsCount: wallets.length };
      }

      // Group activities by wallet
      const activityByWalletId = new Map<string, any[]>();
      for (const act of activities) {
        const arr = activityByWalletId.get(act.wallet_id) ?? [];
        arr.push(act);
        activityByWalletId.set(act.wallet_id, arr);
      }

      const deltaSources: WalletActivityDeltaSource[] = wallets.map((w: any) => ({
        walletId: w.id,
        address: w.address,
        label: w.label || undefined,
        activities: activityByWalletId.get(w.id) ?? [],
      }));

      // 3. Detect confluence using pure deterministic algorithm
      const rawSignals = detectSmartMoneyConfluence(deltaSources);

      if (rawSignals.length === 0) {
        return { ok: true, signals: [], trackedWalletsCount: wallets.length };
      }

      // 4. Enrich detected consensus tokens with DexScreener market metadata & rug audits
      const consensusMints = rawSignals.map((s) => s.mint);
      let marketMeta: Record<string, TokenSecurityIntelligence> = {};
      try {
        marketMeta = await scanTokenSecurityAndMarket(consensusMints);
      } catch {
        marketMeta = {};
      }

      const enrichedSignals: EnrichedConfluenceSignal[] = rawSignals.map((sig) => ({
        ...sig,
        tokenMetadata: marketMeta[sig.mint] ?? null,
      }));

      return {
        ok: true,
        signals: enrichedSignals,
        trackedWalletsCount: wallets.length,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to analyze smart money confluence";
      return { ok: false, error: msg };
    }
  });
