import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isValidSolanaAddress } from "./solana";
import { formatWalletUuid } from "./wallets.functions";
import type { AmlFeedStats, WalletAmlExposureReport } from "./aml-screening.server";

const screenWalletAmlSchema = z.object({
  address: z.string().trim().min(1).max(64),
  maxTxs: z.number().int().min(1).max(12).optional(),
});

export type ScreenWalletAmlResult =
  | { ok: true; report: WalletAmlExposureReport }
  | { ok: false; code: "invalid_address" | "scan_failed"; message: string };

export type AmlStatusSummaryResult = {
  ok: true;
  stats: AmlFeedStats;
};

/**
 * Pure dependency-injected executor for wallet AML + 1-hop exposure scanning.
 */
export async function executeScreenWalletAml(params: {
  address: string;
  maxTxs?: number | undefined;
  isPro?: boolean | undefined;
  tracer?: ((address: string, options?: any) => Promise<WalletAmlExposureReport>) | undefined;
}): Promise<ScreenWalletAmlResult> {
  const clean = typeof params.address === "string" ? params.address.trim() : "";
  if (!isValidSolanaAddress(clean)) {
    return {
      ok: false,
      code: "invalid_address",
      message: "Please provide a valid base58 Solana wallet address.",
    };
  }

  try {
    const tracer =
      params.tracer ??
      (await import("./aml-screening.server")).traceWalletAmlExposure;
    const report = await tracer(clean, {
      context: "watchlist",
      isPro: Boolean(params.isPro),
      maxTxs: params.maxTxs ?? 8,
    });
    return { ok: true, report };
  } catch (err) {
    return {
      ok: false,
      code: "scan_failed",
      message: err instanceof Error ? err.message : "Unable to complete AML exposure scan.",
    };
  }
}

async function resolveIsProSubscription(
  context: { supabase?: unknown; userId?: string; walletAddress?: string },
): Promise<boolean> {
  let db = context.supabase as any;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (supabaseAdmin && typeof supabaseAdmin.from === "function") {
      db = supabaseAdmin;
    }
  } catch {
    // keep context.supabase
  }

  try {
    const targetUserId = formatWalletUuid(context.walletAddress || context.userId || "");
    if (!targetUserId || !db || typeof db.from !== "function") return false;
    const { data: sub } = await db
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
      return true;
    }
  } catch {
    // non-fatal
  }

  return false;
}

/**
 * Authenticated server function to run Layer 1 + Layer 2 + 1-hop upstream
 * source-of-funds & counterparty AML screening on any Solana wallet address.
 */
export const screenWalletAmlFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => screenWalletAmlSchema.parse(d))
  .handler(async ({ data, context }): Promise<ScreenWalletAmlResult> => {
    const isPro = await resolveIsProSubscription(context as any);
    return executeScreenWalletAml({
      address: data.address,
      maxTxs: data.maxTxs,
      isPro,
    });
  });

/**
 * Returns live Layer 1 OFAC SDN cache counts and Layer 2 Scorechain status,
 * warming the US Treasury SDN feed once if cold.
 */
export const getAmlStatusSummaryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<AmlStatusSummaryResult> => {
    const mod = await import("./aml-screening.server");
    const current = mod.getAmlFeedStats();
    if (current.liveCount === 0) {
      await mod.refreshOfacSdnSolanaFeed();
    }
    return {
      ok: true,
      stats: mod.getAmlFeedStats(),
    };
  });
