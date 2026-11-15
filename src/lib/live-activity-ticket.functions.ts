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

const issueSchema = z.object({
  walletId: z.string().uuid(),
});

export const issueLiveActivityTicket = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => issueSchema.parse(d))
  .handler(async ({ data, context }) => {
    // RLS-scoped read: returns nothing when the wallet is not the caller's.
    const { data: wallet, error } = await context.supabase
      .from("tracked_wallets")
      .select("id, is_paused")
      .eq("id", data.walletId)
      .maybeSingle();

    if (error) {
      console.error("issueLiveActivityTicket:wallet", error.code);
      return { ok: false as const, error: "Could not verify wallet access." };
    }
    if (!wallet) {
      // Same response shape for "missing" and "not yours" so wallet existence is
      // not disclosed to a probing caller.
      return { ok: false as const, error: "Wallet not found or access denied." };
    }
    if (wallet.is_paused) {
      return { ok: false as const, error: "Wallet is paused." };
    }

    try {
      const { ticket, expiresAt } = issueStreamTicket({
        userId: context.userId,
        walletId: data.walletId,
      });
      return { ok: true as const, ticket, expiresAt };
    } catch {
      console.error("issueLiveActivityTicket:capacity");
      return { ok: false as const, error: "Too many active streams. Try again shortly." };
    }
  });
