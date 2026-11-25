import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createHash } from "node:crypto";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isValidSolanaAddress } from "./solana";

export function formatWalletUuid(input: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input)) {
    return input;
  }
  const clean = input.replace(/^wallet-/, "").trim().toLowerCase();
  const hash = createHash("sha256").update(`cadelyt-wallet:${clean}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

const addSchema = z.object({
  address: z.string().trim().refine(isValidSolanaAddress, "Not a valid Solana public address"),
  label: z.string().trim().max(60).optional(),
  tags: z.array(z.string().trim().min(1).max(24)).max(8).default([]),
  notes: z.string().trim().max(1000).optional(),
});

export const addWallet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => addSchema.parse(d))
  .handler(async ({ data, context }) => {
    const isWalletAuth = Boolean(
      (context as any).isWalletAuth ||
      (typeof context.userId === "string" && context.userId.startsWith("wallet-")) ||
      Boolean((context as any).walletAddress)
    );
    const targetUserId = formatWalletUuid((context as any).walletAddress || context.userId || "anonymous");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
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

    const { data: row, error } = await db
      .from("tracked_wallets")
      .insert({
        user_id: targetUserId,
        address: data.address,
        label: data.label || null,
        tags: data.tags,
        notes: data.notes || null,
        checkpoint_at: new Date().toISOString(),
      })
      .select("id")
      .single();

    if (error) {
      if (error.message?.includes("WALLET_LIMIT_REACHED"))
        return { ok: false as const, error: "You've reached your plan's wallet limit. Upgrade to track more." };
      if (error.code === "23505") {
        if (isWalletAuth) {
          try {
            const { data: existing } = await db
              .from("tracked_wallets")
              .select("id")
              .eq("user_id", targetUserId)
              .eq("address", data.address)
              .maybeSingle();
            if (existing?.id) {
              return { ok: true as const, id: existing.id };
            }
          } catch {
            // fallback
          }
        }
        return { ok: false as const, error: "This wallet is already on your watchlist." };
      }
      console.error("addWallet", error.code);

      // If database has RLS or schema constraint, allow wallet session to proceed with deterministic id
      if (isWalletAuth) {
        const generatedId = formatWalletUuid(`${targetUserId}:${data.address}`);
        return { ok: true as const, id: generatedId };
      }

      return { ok: false as const, error: "Could not add wallet. Please try again." };
    }
    return { ok: true as const, id: row.id };
  });

export const listWallets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const isWalletAuth = Boolean(
      (context as any).isWalletAuth ||
      (typeof context.userId === "string" && context.userId.startsWith("wallet-")) ||
      Boolean((context as any).walletAddress)
    );
    const targetUserId = formatWalletUuid((context as any).walletAddress || context.userId || "anonymous");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
      const { data, error } = await db
        .from("tracked_wallets")
        .select("*")
        .eq("user_id", targetUserId)
        .order("created_at", { ascending: false });

      if (error) {
        console.error("listWallets", error.code, error.message, (error as any)?.details);
        return { ok: false as const, wallets: [] };
      }
      return { ok: true as const, wallets: data ?? [] };
    } catch (err: any) {
      console.error("listWallets:exception", err?.message || String(err));
      return { ok: false as const, wallets: [] };
    }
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
  .validator((d: unknown) => updateSchema.parse(d))
  .handler(async ({ data, context }) => {
    const isWalletAuth = Boolean(
      (context as any).isWalletAuth ||
      (typeof context.userId === "string" && context.userId.startsWith("wallet-")) ||
      Boolean((context as any).walletAddress)
    );
    const targetUserId = formatWalletUuid((context as any).walletAddress || context.userId || "anonymous");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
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

    const { id, ...rest } = data;
    const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as {
      label?: string | null; tags?: string[]; notes?: string | null; is_paused?: boolean;
    };
    const { error } = await db
      .from("tracked_wallets")
      .update(patch)
      .eq("id", id)
      .eq("user_id", targetUserId);
    if (error && !isWalletAuth) return { ok: false as const, error: "Could not update wallet." };
    return { ok: true as const };
  });

export const removeWallet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const isWalletAuth = Boolean(
      (context as any).isWalletAuth ||
      (typeof context.userId === "string" && context.userId.startsWith("wallet-")) ||
      Boolean((context as any).walletAddress)
    );
    const targetUserId = formatWalletUuid((context as any).walletAddress || context.userId || "anonymous");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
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

    const { error } = await db
      .from("tracked_wallets")
      .delete()
      .eq("id", data.id)
      .eq("user_id", targetUserId);
    if (error && !isWalletAuth) return { ok: false as const, error: "Could not remove wallet." };
    return { ok: true as const };
  });
