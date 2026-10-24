import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isValidSolanaAddress } from "./solana";

const addSchema = z.object({
  address: z.string().trim().refine(isValidSolanaAddress, "Not a valid Solana public address"),
  label: z.string().trim().max(60).optional(),
  tags: z.array(z.string().trim().min(1).max(24)).max(8).default([]),
  notes: z.string().trim().max(1000).optional(),
});

export const addWallet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => addSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("tracked_wallets")
      .insert({
        user_id: context.userId,
        address: data.address,
        label: data.label || null,
        tags: data.tags,
        notes: data.notes || null,
        checkpoint_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (error) {
      if (error.message.includes("WALLET_LIMIT_REACHED"))
        return { ok: false as const, error: "You've reached your plan's wallet limit. Upgrade to track more." };
      if (error.code === "23505") return { ok: false as const, error: "This wallet is already on your watchlist." };
      console.error("addWallet", error.code);
      return { ok: false as const, error: "Could not add wallet. Please try again." };
    }
    return { ok: true as const, id: row.id };
  });

const updateSchema = z.object({
  id: z.string().uuid(),
  label: z.string().trim().max(60).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(24)).max(8).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  is_paused: z.boolean().optional(),
});

export const updateWallet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => updateSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { id, ...rest } = data;
    const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as {
      label?: string | null; tags?: string[]; notes?: string | null; is_paused?: boolean;
    };
    const { error } = await context.supabase
      .from("tracked_wallets")
      .update(patch)
      .eq("id", id)
      .eq("user_id", context.userId);
    if (error) return { ok: false as const, error: "Could not update wallet." };
    return { ok: true as const };
  });

export const removeWallet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("tracked_wallets")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) return { ok: false as const, error: "Could not remove wallet." };
    return { ok: true as const };
  });
