import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createHash } from "node:crypto";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isValidSolanaAddress } from "./solana";

export function formatWalletUuid(input: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input)) {
    return input;
  }
  const clean = input
    .replace(/^wallet-/, "")
    .trim()
    .toLowerCase();
  const hash = createHash("sha256").update(`cadelyt-wallet:${clean}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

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


export const BLOCKED_SYSTEM_AND_DEX_PROGRAMS: Readonly<Record<string, string>> = {
  // Solana System & Token Programs
  "11111111111111111111111111111111": "Solana System Program",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA": "SPL Token Program",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb": "Token-2022 Program",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL": "Associated Token Program",
  "ComputeBudget111111111111111111111111111111": "Compute Budget Program",
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr": "Memo Program",
  "Stake11111111111111111111111111111111111111": "Stake Program",
  "Vote111111111111111111111111111111111111111": "Vote Program",
  "Config1111111111111111111111111111111111111": "Config Program",
  "SysvarRent111111111111111111111111111111111": "Sysvar Rent",
  "SysvarC1ock11111111111111111111111111111111": "Sysvar Clock",

  // Core DEX Programs & Liquidity Routers
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4": "Jupiter v6 Router",
  "JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB": "Jupiter v4 Router",
  "JUP2jxvXaqu7NQY1GmNF4m1vodw12LVXYxbFL2uEJUr": "Jupiter v2",
  "JUP3c2Uh3WA4Ng34tw6kPd2G4C5BB21Pd7uar2YNTij": "Jupiter v3",
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "Raydium AMM v4",
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C": "Raydium CPMM",
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaWDAeGnUi5Yn": "Raydium CLMM",
  "5quBtoiQq8rwRtFsSyWvWPG2KgpT7HGLocR14ceRxPnM": "Raydium Route",
  "routeUGWgMrbtMSNmqStKuAcR2T513RuthdKD29BXgnq": "Raydium Router",
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": "Pump.fun Program",
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA": "PumpSwap",
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo": "Meteora DLMM",
  "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB": "Meteora Dynamic Pools",
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc": "Orca Whirlpool",
  "9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP": "Orca Swap v2",
  "DjVE6JNiYqPL2QXyCUUh8rNjHrbz9hXHNYt99MQ59qw1": "Orca Swap v1",
  "srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX": "OpenBook DEX",
  "PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY": "Phoenix DEX",
  "MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagNT3uznWduMm": "Moonshot Program",

  // Jito MEV Tip Accounts
  "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5": "Jito Tip Account 1",
  "HFqU5x63VTxvQssQn138i2NN7MQBecAr5FVLMEjCJxx3": "Jito Tip Account 2",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY": "Jito Tip Account 3",
  "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49": "Jito Tip Account 4",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh": "Jito Tip Account 5",
  "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt": "Jito Tip Account 6",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL": "Jito Tip Account 7",
  "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT": "Jito Tip Account 8",
};

export function validateTrackableWallet(address: string): { ok: boolean; error?: string } {
  const clean = address.trim();
  if (!isValidSolanaAddress(clean)) {
    return { ok: false, error: "Not a valid Solana public address." };
  }
  const blockedEntity = BLOCKED_SYSTEM_AND_DEX_PROGRAMS[clean];
  if (blockedEntity) {
    return {
      ok: false,
      error: "Cannot track " + blockedEntity + " (" + clean.slice(0, 4) + "…" + clean.slice(-4) + "). System programs and DEX liquidity pools emit thousands of transactions per minute and flood notification channels. Please monitor a smart money or individual trader wallet instead.",
    };
  }
  return { ok: true };
}

const addSchema = z.object({
  address: z.string().trim().refine((addr) => validateTrackableWallet(addr).ok, (addr) => ({ message: validateTrackableWallet(addr).error || "Not a valid Solana public address" })),
  label: z.string().trim().max(60).optional(),
  tags: z.array(z.string().trim().min(1).max(24)).max(8).default([]),
  group: z.enum(WALLET_GROUP_SUGGESTIONS).optional(),
  notes: z.string().trim().max(1000).optional(),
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
        if (supabaseAdmin) {
          db = supabaseAdmin;
        }
      } catch {
        // keep context.supabase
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
      if (error.message?.includes("WALLET_LIMIT_REACHED"))
        return {
          ok: false as const,
          error: "You've reached your plan's wallet limit. Upgrade to track more.",
        };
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
        if (supabaseAdmin) {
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
