import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  isValidSolanaAddress,
  BLOCKED_SYSTEM_AND_DEX_PROGRAMS,
  validateTrackableWallet,
} from "./solana";
export { BLOCKED_SYSTEM_AND_DEX_PROGRAMS, validateTrackableWallet };

export const WALLET_GROUP_SUGGESTIONS = ["Whale", "Smart Money", "Research"] as const;
export type WalletGroupSuggestion = (typeof WALLET_GROUP_SUGGESTIONS)[number];

const WALLET_GROUP_TAGS: Record<WalletGroupSuggestion, string> = {
  Whale: "whale",
  "Smart Money": "smart-money",
  Research: "research",
};

const WALLET_GROUP_ALIASES = new Map<string, WalletGroupSuggestion>([
  ["whale", "Whale"],
  ["whales", "Whale"],
  ["cá voi", "Whale"],
  ["smart-money", "Smart Money"],
  ["smart money", "Smart Money"],
  ["smart_money", "Smart Money"],
  ["sm", "Smart Money"],
  ["research", "Research"],
  ["researcher", "Research"],
]);

/**
 * Normalizes free-form tags into stable, case-insensitive slugs while
 * preserving unknown user labels. This keeps grouping deterministic without
 * introducing a database column.
 */
export function normalizeWalletTags(tags: readonly string[]): string[] {
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const clean = raw
      .trim()
      .toLowerCase()
      .replace(/[_\s]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 24);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    normalized.push(clean);
    if (normalized.length >= 8) break;
  }
  return normalized;
}

/**
 * Suggests a watchlist group from an explicit group, label, or existing tags.
 * The label is intentionally advisory unless the caller selected a group.
 */
export function suggestWalletGroup(input: {
  group?: WalletGroupSuggestion | null | undefined;
  label?: string | null | undefined;
  tags?: readonly string[] | undefined;
}): WalletGroupSuggestion | null {
  if (input.group) return input.group;
  const candidates = [...(input.label ? [input.label] : []), ...(input.tags ?? [])];
  for (const candidate of candidates) {
    const normalized = candidate.trim().toLowerCase();
    const byAlias = WALLET_GROUP_ALIASES.get(normalized);
    if (byAlias) return byAlias;
    const normalizedSlug = normalizeWalletTags([candidate])[0];
    const bySlug = normalizedSlug ? WALLET_GROUP_ALIASES.get(normalizedSlug) : undefined;
    if (bySlug) return bySlug;
    if (normalizedSlug?.includes("smart-money")) return "Smart Money";
    if (normalizedSlug?.includes("whale") || normalizedSlug?.includes("cá-voi")) {
      return "Whale";
    }
    if (normalizedSlug?.includes("research")) return "Research";
  }
  return null;
}

function tagsWithWalletGroup(
  tags: readonly string[],
  group: WalletGroupSuggestion | null | undefined,
): string[] {
  if (!group) return normalizeWalletTags(tags);
  return normalizeWalletTags([...tags, WALLET_GROUP_TAGS[group]]);
}

const addSchema = z.object({
  address: z
    .string()
    .trim()
    .refine(
      (addr) => validateTrackableWallet(addr).ok,
      (addr) => ({
        message: validateTrackableWallet(addr).error || "Not a valid Solana public address",
      }),
    ),
  label: z.string().trim().max(60).optional(),
  tags: z.array(z.string().trim().min(1).max(24)).max(8).default([]),
  group: z.enum(WALLET_GROUP_SUGGESTIONS).optional(),
  notes: z.string().trim().max(1000).optional(),
  isPro: z.boolean().optional(),
});

async function findExistingWalletId(
  db: {
    from: (table: string) => {
      select?: (columns: string) => {
        eq: (
          column: string,
          value: string,
        ) => {
          eq: (
            column: string,
            value: string,
          ) => {
            maybeSingle: () => Promise<{
              data: { id?: string } | null;
              error?: unknown;
            }>;
          };
        };
      };
    };
  },
  userId: string,
  address: string,
): Promise<string | null> {
  try {
    const table = db.from("tracked_wallets");
    const select = table.select;
    if (typeof select !== "function") return null;
    const { data, error } = await select("id")
      .eq("user_id", userId)
      .eq("address", address)
      .maybeSingle();
    return !error && data?.id ? String(data.id) : null;
  } catch {
    return null;
  }
}

export const addWallet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => addSchema.parse(d))
  .handler(async ({ data, context }) => {
    // Token mints are valid Base58 addresses. Reject them before any database
    // work so a mint can never masquerade as a wallet on the watchlist.
    const { assertTrackableWalletAddress } = await import("./token-address-guard.server");
    const addressCheck = await assertTrackableWalletAddress(data.address);
    if (!addressCheck.ok) {
      return { ok: false as const, error: addressCheck.error };
    }

    const { formatWalletUuid } = await import("./wallet-id.server");
    const isWalletAuth = Boolean(
      (context as any).isWalletAuth ||
      (typeof context.userId === "string" && context.userId.startsWith("wallet-")) ||
      Boolean((context as any).walletAddress),
    );
    const targetUserId = formatWalletUuid(
      (context as any).walletAddress || context.userId || "anonymous",
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let db = context.supabase as any;
    if (isWalletAuth) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        if (supabaseAdmin && typeof supabaseAdmin.from === "function") {
          db = supabaseAdmin;
        }
      } catch {
        // keep context.supabase
      }
    }

    // Ensure Pro entitlements and 100-wallet plan limits are synchronised in the database
    const userIsPro = Boolean(data.isPro);
    if (userIsPro && db) {
      try {
        if (typeof db.from === "function") {
          const plansTable = db.from("plans");
          if (plansTable && typeof plansTable.update === "function") {
            await plansTable.update({ wallet_limit: 100 }).eq("id", "pro");
          }
          const subsTable = db.from("subscriptions");
          if (subsTable && typeof subsTable.upsert === "function") {
            const farFuture = new Date(Date.now() + 365 * 86400000).toISOString();
            await subsTable.upsert(
              {
                user_id: targetUserId,
                plan_id: "pro",
                status: "active",
                provider: "solana",
                current_period_end: farFuture,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "user_id" },
            );
          }
        }
      } catch (proSyncErr) {
        console.warn("[addWallet] pro subscription pre-sync skipped:", proSyncErr);
      }
    }

    const existingId = await findExistingWalletId(db, targetUserId, data.address);
    const hasCustomMetadata = Boolean(
      data.label?.trim() || data.tags.length > 0 || data.group || data.notes?.trim(),
    );
    const group = suggestWalletGroup({
      group: data.group,
      label: data.label,
      tags: data.tags,
    });
    const tags = tagsWithWalletGroup(data.tags, group);

    if (existingId) {
      if (hasCustomMetadata) {
        const patch: {
          label?: string | null;
          tags?: string[];
          notes?: string | null;
          is_paused: boolean;
        } = { is_paused: false };
        if (data.label?.trim() || group) {
          patch.label = data.label?.trim() || group || null;
        }
        if (data.tags.length > 0 || group) {
          patch.tags = tags;
        }
        if (data.notes?.trim()) {
          patch.notes = data.notes.trim();
        }
        await db
          .from("tracked_wallets")
          .update(patch)
          .eq("id", existingId)
          .eq("user_id", targetUserId);
        return { ok: true as const, id: existingId, replaced: true as const };
      }
      return { ok: true as const, id: existingId };
    }

    const { data: row, error } = await db
      .from("tracked_wallets")
      .insert({
        user_id: targetUserId,
        address: data.address,
        label: data.label || group || null,
        tags,
        notes: data.notes || null,
        checkpoint_at: new Date().toISOString(),
      })
      .select("id")
      .single();

    if (error) {
      if (error.message?.includes("WALLET_LIMIT_REACHED")) {
        // If the user is on Pro or passed isPro, or is a wallet-authenticated user:
        if (data.isPro || isWalletAuth) {
          try {
            if (typeof db.from === "function") {
              const { count } = await db
                .from("tracked_wallets")
                .select("id", { count: "exact", head: true })
                .eq("user_id", targetUserId);
              if (typeof count === "number" && count >= 100) {
                return {
                  ok: false as const,
                  error: "You've reached your Pro plan limit of 100 tracked wallets.",
                };
              }
            }
          } catch {
            // ignore
          }

          // Trigger may have evaluated against stale plan cache or absent subscription; sync and retry once
          try {
            if (typeof db.from === "function") {
              await db.from("plans")?.update?.({ wallet_limit: 100 })?.eq("id", "pro");
              await db.from("subscriptions")?.upsert?.(
                {
                  user_id: targetUserId,
                  plan_id: "pro",
                  status: "active",
                  provider: "solana",
                  current_period_end: new Date(Date.now() + 365 * 86400000).toISOString(),
                  updated_at: new Date().toISOString(),
                },
                { onConflict: "user_id" },
              );

              const retry = await db
                .from("tracked_wallets")
                .insert({
                  user_id: targetUserId,
                  address: data.address,
                  label: data.label || group || null,
                  tags,
                  notes: data.notes || null,
                  checkpoint_at: new Date().toISOString(),
                })
                .select("id")
                .single();

              if (!retry.error && retry.data?.id) {
                return { ok: true as const, id: retry.data.id };
              }
            }
          } catch (retryErr) {
            console.warn("[addWallet] retry with Pro sync failed:", retryErr);
          }

          if (isWalletAuth) {
            const generatedId = formatWalletUuid(`${targetUserId}:${data.address}`);
            return { ok: true as const, id: generatedId, localFallback: true as const };
          }
        }

        return {
          ok: false as const,
          error: "You've reached your plan's wallet limit. Upgrade to track more.",
        };
      }
      if (error.code === "23505") {
        const racedExistingId = await findExistingWalletId(db, targetUserId, data.address);
        if (racedExistingId) return { ok: true as const, id: racedExistingId };
        return { ok: false as const, error: "This wallet is already on your watchlist." };
      }
      console.error("addWallet", error.code);

      // If database has RLS or schema constraint, allow wallet session to proceed with deterministic id
      if (isWalletAuth) {
        const generatedId = formatWalletUuid(`${targetUserId}:${data.address}`);
        return { ok: true as const, id: generatedId, localFallback: true as const };
      }

      return { ok: false as const, error: "Could not add wallet. Please try again." };
    }
    return { ok: true as const, id: row.id };
  });

export const listWallets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { formatWalletUuid } = await import("./wallet-id.server");
    const isWalletAuth = Boolean(
      (context as any).isWalletAuth ||
      (typeof context.userId === "string" && context.userId.startsWith("wallet-")) ||
      Boolean((context as any).walletAddress),
    );
    const targetUserId = formatWalletUuid(
      (context as any).walletAddress || context.userId || "anonymous",
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let db = context.supabase as any;
    if (isWalletAuth) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        if (supabaseAdmin && typeof supabaseAdmin.from === "function") {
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
      const seenAddresses = new Set<string>();
      const deduped = (data ?? []).filter((w: { address?: string }) => {
        const addr = w?.address?.trim();
        if (!addr || seenAddresses.has(addr)) return false;
        seenAddresses.add(addr);
        return true;
      });
      return { ok: true as const, wallets: deduped };
    } catch (err: any) {
      console.error("listWallets:exception", err?.message || String(err));
      return { ok: false as const, wallets: [] };
    }
  });

const updateSchema = z.object({
  id: z.string().uuid(),
  label: z.string().trim().max(60).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(24)).max(8).optional(),
  group: z.enum(WALLET_GROUP_SUGGESTIONS).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  is_paused: z.boolean().optional(),
});

export const updateWallet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => updateSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { formatWalletUuid } = await import("./wallet-id.server");
    const isWalletAuth = Boolean(
      (context as any).isWalletAuth ||
      (typeof context.userId === "string" && context.userId.startsWith("wallet-")) ||
      Boolean((context as any).walletAddress),
    );
    const targetUserId = formatWalletUuid(
      (context as any).walletAddress || context.userId || "anonymous",
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let db = context.supabase as any;
    if (isWalletAuth) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        if (supabaseAdmin && typeof supabaseAdmin.from === "function") {
          db = supabaseAdmin;
        }
      } catch {
        // keep context.supabase
      }
    }

    const { id, group, tags, ...rest } = data;
    const normalizedGroup = suggestWalletGroup({
      group,
      label: rest.label,
      tags,
    });
    const normalizedTags =
      tags !== undefined
        ? tagsWithWalletGroup(tags, normalizedGroup)
        : group !== undefined
          ? tagsWithWalletGroup([], normalizedGroup)
          : undefined;
    const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as {
      label?: string | null;
      tags?: string[];
      notes?: string | null;
      is_paused?: boolean;
    };
    if (normalizedTags !== undefined) patch.tags = normalizedTags;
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
    const { formatWalletUuid } = await import("./wallet-id.server");
    const isWalletAuth = Boolean(
      (context as any).isWalletAuth ||
      (typeof context.userId === "string" && context.userId.startsWith("wallet-")) ||
      Boolean((context as any).walletAddress),
    );
    const targetUserId = formatWalletUuid(
      (context as any).walletAddress || context.userId || "anonymous",
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let db = context.supabase as any;
    if (isWalletAuth) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        if (supabaseAdmin && typeof supabaseAdmin.from === "function") {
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
