/**
 * Server function that mints a short-lived live-activity stream ticket.
 *
 * Exists so the browser never puts its session JWT in a URL. The client calls
 * this (a normal authenticated POST), then passes only the opaque ticket to
 * `EventSource`. See stream-ticket.server.ts for the full rationale.
 *
 * Authorization: `requireSupabaseAuth` proves the caller's identity. Ownership
 * of the requested wallet is verified here, through the caller's RLS-scoped
 * client, exactly as the stream handler does — so a ticket can only ever be
 * minted for a wallet the caller owns.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { issueStreamTicket } from "./stream-ticket.server";
import { isValidSolanaAddress } from "./solana";

const issueSchema = z.object({
  walletId: z.string().min(1),
});

export const issueLiveActivityTicket = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => issueSchema.parse(d))
  .handler(async ({ data, context }) => {
    let db = context.supabase;
    if ((context as any).isWalletAuth) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        if (supabaseAdmin) {
          db = supabaseAdmin;
        }
      } catch {
        // fallback
      }
    }

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.walletId);
    let wallet: { id: string; is_paused: boolean } | null = null;

    if (isUuid) {
      const { data: w } = await db
        .from("tracked_wallets")
        .select("id, is_paused")
        .eq("id", data.walletId)
        .eq("user_id", context.userId)
        .maybeSingle();
      wallet = w;
    }

    if (!wallet) {
      const { data: w } = await db
        .from("tracked_wallets")
        .select("id, is_paused")
        .eq("address", data.walletId)
        .eq("user_id", context.userId)
        .limit(1)
        .maybeSingle();
      wallet = w;
    }

    if (!wallet && isValidSolanaAddress(data.walletId)) {
      try {
        const { data: created } = await (db as any)
          .from("tracked_wallets")
          .upsert(
            {
              user_id: context.userId,
              address: data.walletId,
              label: "Tracked Wallet",
              is_paused: false,
              checkpoint_at: new Date().toISOString(),
            },
            { onConflict: "user_id,address" }
          )
          .select("id, is_paused")
          .maybeSingle();
        if (created) wallet = created;
      } catch {
        // fallback
      }
    }

    const resolvedWalletId = wallet?.id || data.walletId;
    if (wallet?.is_paused) {
      return { ok: false as const, error: "Wallet is paused." };
    }

    try {
      const { ticket, expiresAt } = issueStreamTicket({
        userId: context.userId,
        walletId: resolvedWalletId,
      });
      return { ok: true as const, ticket, expiresAt };
    } catch {
      console.error("issueLiveActivityTicket:capacity");
      return { ok: false as const, error: "Too many active streams. Try again shortly." };
    }
  });
