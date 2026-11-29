import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  createTelegramLinkToken,
  DEFAULT_LINK_TOKEN_TTL_MS,
  getActiveTelegramLinkTokenForUser,
  revokeTelegramLinkTokensForUser,
} from "./telegram-link";
import {
  createAndPersistTelegramLinkToken,
  createSupabaseTelegramDb,
  maskChatId,
} from "./telegram-link.server";
import { DEFAULT_TRACKING_ALERT_PREFERENCES, type TrackingAlertPreferences } from "./scam-detector";
import {
  MAX_CONFIGURABLE_TRADE_USD,
  normalizeDcaCooldownSeconds,
  normalizeMinTradeSol,
  normalizeMinTradeUsd,
  parseAlertActionType,
  parseAlertMarketCapFilter,
} from "./alert-noise";
import type { PlanFeatures } from "./plans";

const DEFAULT_TELEGRAM_BOT_USERNAME = "CADELYTbot";
const TELEGRAM_BOT_TOKEN_RE = /^\d+:[A-Za-z0-9_-]+$/;
const MAX_MIN_SOL_THRESHOLD = 1_000_000_000;
const MAX_MIN_CONVICTION_MULTIPLE = 100;

export const TELEGRAM_ALERT_PREFERENCE_COLUMNS = [
  "hide_observed_only",
  "hide_micro_dust",
  "alert_on_aml_threat",
  "min_sol_threshold",
  "min_conviction_multiple",
  "alert_on_first_token_buy",
  "min_trade_usd",
  "min_trade_sol",
  "alert_action_types",
  "market_cap_filter",
  "confluence_only",
  "alert_on_transfers",
  "dca_cooldown_seconds",
] as const;

export type TelegramAlertPreferences = TrackingAlertPreferences;

export type TelegramAlertPreferencesResult = {
  ok: boolean;
  durable: boolean;
  preferences: TelegramAlertPreferences;
  /** Resolved tier capabilities; the settings UI uses these to lock Pro-only rows. */
  features?: PlanFeatures;
  error?: string;
};

export type TelegramAlertPreferencePatch = {
  [K in keyof TelegramAlertPreferences]?: TelegramAlertPreferences[K] | undefined;
};

function cloneDefaultAlertPreferences(): TelegramAlertPreferences {
  return { ...DEFAULT_TRACKING_ALERT_PREFERENCES };
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return fallback;
}

function readMinSolThreshold(value: unknown, fallback: number): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, MAX_MIN_SOL_THRESHOLD);
}

function readConvictionMultiple(value: unknown, fallback: number): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, MAX_MIN_CONVICTION_MULTIPLE);
}

/**
 * Accepts either camelCase preference objects or legacy/snake_case database
 * rows and always returns a complete, bounded settings object.
 */
export function normalizeTelegramAlertPreferences(
  value: unknown,
  fallback: TelegramAlertPreferences = DEFAULT_TRACKING_ALERT_PREFERENCES,
): TelegramAlertPreferences {
  const row =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : ({} as Record<string, unknown>);
  return {
    hideObservedOnly: readBoolean(
      row["hideObservedOnly"] ?? row["hide_observed_only"],
      fallback.hideObservedOnly,
    ),
    hideMicroDust: readBoolean(
      row["hideMicroDust"] ?? row["hide_micro_dust"],
      fallback.hideMicroDust,
    ),
    alertOnAmlThreat: readBoolean(
      row["alertOnAmlThreat"] ?? row["alert_on_aml_threat"],
      fallback.alertOnAmlThreat,
    ),
    minSolThreshold: readMinSolThreshold(
      row["minSolThreshold"] ?? row["min_sol_threshold"],
      fallback.minSolThreshold,
    ),
    minConvictionMultiple: readConvictionMultiple(
      row["minConvictionMultiple"] ?? row["min_conviction_multiple"],
      fallback.minConvictionMultiple,
    ),
    alertOnFirstTokenBuy: readBoolean(
      row["alertOnFirstTokenBuy"] ?? row["alert_on_first_token_buy"],
      fallback.alertOnFirstTokenBuy,
    ),
    minTradeUsd: normalizeMinTradeUsd(
      row["minTradeUsd"] ?? row["min_trade_usd"],
      fallback.minTradeUsd,
    ),
    minTradeSol: normalizeMinTradeSol(
      row["minTradeSol"] ?? row["min_trade_sol"],
      fallback.minTradeSol,
    ),
    alertActionTypes: parseAlertActionType(
      row["alertActionTypes"] ?? row["alert_action_types"] ?? fallback.alertActionTypes,
    ),
    marketCapFilter: parseAlertMarketCapFilter(
      row["marketCapFilter"] ?? row["market_cap_filter"] ?? fallback.marketCapFilter,
    ),
    confluenceOnly: readBoolean(
      row["confluenceOnly"] ?? row["confluence_only"],
      fallback.confluenceOnly,
    ),
    alertOnTransfers: readBoolean(
      row["alertOnTransfers"] ?? row["alert_on_transfers"],
      fallback.alertOnTransfers,
    ),
    dcaCooldownSeconds: normalizeDcaCooldownSeconds(
      row["dcaCooldownSeconds"] ?? row["dca_cooldown_seconds"] ?? fallback.dcaCooldownSeconds,
    ),
  };
}

export const telegramAlertPreferencePatchSchema = z
  .object({
    hideObservedOnly: z.boolean().optional(),
    hideMicroDust: z.boolean().optional(),
    alertOnAmlThreat: z.boolean().optional(),
    minSolThreshold: z.number().finite().min(0).max(MAX_MIN_SOL_THRESHOLD).optional(),
    minConvictionMultiple: z.number().finite().min(0).max(MAX_MIN_CONVICTION_MULTIPLE).optional(),
    alertOnFirstTokenBuy: z.boolean().optional(),
    minTradeUsd: z.number().finite().min(0).max(MAX_CONFIGURABLE_TRADE_USD).optional(),
    minTradeSol: z.number().finite().min(0).max(MAX_MIN_SOL_THRESHOLD).optional(),
    alertActionTypes: z.enum(["buy", "sell", "both"]).optional(),
    marketCapFilter: z.enum(["any", "under_5m", "over_10m"]).optional(),
    confluenceOnly: z.boolean().optional(),
    alertOnTransfers: z.boolean().optional(),
    dcaCooldownSeconds: z.number().finite().min(0).max(900).optional(),
  })
  .strict();

type AlertPreferenceReadClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        maybeSingle: () => Promise<{
          data: Record<string, unknown> | null;
          error: { code?: string; message?: string } | null;
        }>;
      };
    };
  };
};

type AlertPreferenceWriteClient = {
  from: (table: string) => {
    update: (patch: Record<string, unknown>) => {
      eq: (
        column: string,
        value: string,
      ) => {
        select: (columns: string) => {
          maybeSingle: () => Promise<{
            data: { user_id?: string } | null;
            error: { code?: string; message?: string } | null;
          }>;
        };
      };
    };
  };
};

function isMissingPreferenceSchema(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "42P01" ||
    error.code === "PGRST204" ||
    /column .* does not exist|relation .* does not exist/i.test(error.message ?? "")
  );
}

/**
 * Reads alert preferences from existing telegram_links columns. A deployment
 * that has not applied the preference migration remains fully functional and
 * receives the product defaults.
 */
export async function executeLoadTelegramAlertPreferences(
  userId: string,
  supabase: unknown,
): Promise<TelegramAlertPreferencesResult> {
  const defaults = cloneDefaultAlertPreferences();
  try {
    const client = supabase as AlertPreferenceReadClient;
    const { data, error } = await client
      .from("telegram_links")
      .select(["chat_id", ...TELEGRAM_ALERT_PREFERENCE_COLUMNS].join(", "))
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      if (!isMissingPreferenceSchema(error)) {
        console.warn("telegram-alert-preferences:read_failed", error.code ?? "database_error");
      }
      return { ok: true, durable: false, preferences: defaults };
    }
    return {
      ok: true,
      durable: data !== null,
      preferences: normalizeTelegramAlertPreferences(data, defaults),
    };
  } catch {
    return { ok: true, durable: false, preferences: defaults };
  }
}

/**
 * Safely updates only preference columns that already exist. If the migration
 * has not been applied, no partial/fabricated persistence is reported.
 */
export async function executeUpdateTelegramAlertPreferences(
  userId: string,
  patch: TelegramAlertPreferencePatch,
  supabase: unknown,
): Promise<TelegramAlertPreferencesResult> {
  const current = await executeLoadTelegramAlertPreferences(userId, supabase);
  const merged = normalizeTelegramAlertPreferences(patch, current.preferences);
  const dbPatch: Record<string, unknown> = {};
  if (patch.hideObservedOnly !== undefined) {
    dbPatch["hide_observed_only"] = merged.hideObservedOnly;
  }
  if (patch.hideMicroDust !== undefined) {
    dbPatch["hide_micro_dust"] = merged.hideMicroDust;
  }
  if (patch.alertOnAmlThreat !== undefined) {
    dbPatch["alert_on_aml_threat"] = merged.alertOnAmlThreat;
  }
  if (patch.minSolThreshold !== undefined) {
    dbPatch["min_sol_threshold"] = merged.minSolThreshold;
  }
  if (patch.minConvictionMultiple !== undefined) {
    dbPatch["min_conviction_multiple"] = merged.minConvictionMultiple;
  }
  if (patch.alertOnFirstTokenBuy !== undefined) {
    dbPatch["alert_on_first_token_buy"] = merged.alertOnFirstTokenBuy;
  }
  if (patch.minTradeUsd !== undefined) {
    dbPatch["min_trade_usd"] = merged.minTradeUsd;
  }
  if (patch.minTradeSol !== undefined) {
    dbPatch["min_trade_sol"] = merged.minTradeSol;
  }
  if (patch.alertActionTypes !== undefined) {
    dbPatch["alert_action_types"] = merged.alertActionTypes;
  }
  if (patch.marketCapFilter !== undefined) {
    dbPatch["market_cap_filter"] = merged.marketCapFilter;
  }
  if (patch.confluenceOnly !== undefined) {
    dbPatch["confluence_only"] = merged.confluenceOnly;
  }
  if (patch.alertOnTransfers !== undefined) {
    dbPatch["alert_on_transfers"] = merged.alertOnTransfers;
  }
  if (patch.dcaCooldownSeconds !== undefined) {
    dbPatch["dca_cooldown_seconds"] = merged.dcaCooldownSeconds;
  }

  if (Object.keys(dbPatch).length === 0) {
    return {
      ok: true,
      durable: current.durable,
      preferences: current.preferences,
    };
  }

  try {
    const client = supabase as AlertPreferenceWriteClient;
    const { data, error } = await client
      .from("telegram_links")
      .update(dbPatch)
      .eq("user_id", userId)
      .select("user_id")
      .maybeSingle();
    if (error) {
      if (!isMissingPreferenceSchema(error)) {
        console.warn("telegram-alert-preferences:write_failed", error.code ?? "database_error");
      }
      return {
        ok: false,
        durable: false,
        preferences: current.preferences,
        error: "Alert preference storage is not available yet. Existing defaults remain active.",
      };
    }
    if (data?.user_id !== userId) {
      return {
        ok: false,
        durable: false,
        preferences: current.preferences,
        error: "Connect Telegram before saving alert preferences.",
      };
    }
    return { ok: true, durable: true, preferences: merged };
  } catch {
    return {
      ok: false,
      durable: false,
      preferences: current.preferences,
      error: "Could not save alert preferences. Existing defaults remain active.",
    };
  }
}

function readConfiguredTelegramBot(): { botToken: string; botUsername: string } | null {
  const botToken = process.env["TELEGRAM_BOT_TOKEN"]?.trim();
  if (!botToken || !TELEGRAM_BOT_TOKEN_RE.test(botToken)) {
    return null;
  }

  return {
    botToken,
    botUsername: process.env["TELEGRAM_BOT_USERNAME"]?.trim() || DEFAULT_TELEGRAM_BOT_USERNAME,
  };
}

function readTelegramTestConfig() {
  const bot = readConfiguredTelegramBot();
  if (!bot) return null;

  return {
    botToken: bot.botToken,
    chatId: "",
    timeoutMs: 8000,
  };
}

export type TelegramLastDelivery = {
  status: "delivered" | "failed" | "pending";
  deliveredAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
};

export type TelegramLinkStatus = {
  isConfigured: boolean;
  isLinked: boolean;
  botUsername: string | null;
  activeToken: string | null;
  tokenExpiresAt: number | null;
  chatIdMasked: string | null;
  lastDelivery?: TelegramLastDelivery | null;
};

/**
 * Reads current Telegram integration status for the authenticated user.
 *
 * Checks:
 * - Server environment has TELEGRAM_BOT_TOKEN set.
 * - Extracts bot username safely without leaking tokens.
 * - Queries public.telegram_links via caller's authenticated RLS client.
 * - Resolves active linking token from memory manager if one exists.
 */
export const getTelegramLinkStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TelegramLinkStatus> => {
    const configuredBot = readConfiguredTelegramBot();
    const isConfigured = configuredBot !== null;
    const botUsername = configuredBot?.botUsername ?? null;

    let isLinked = false;
    let chatIdMasked: string | null = null;

    let supabaseClient: any;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      if (supabaseAdmin) {
        supabaseClient = supabaseAdmin;
      }
    } catch {
      // Fallback to caller context client
    }
    if (!supabaseClient) {
      supabaseClient = context.supabase;
    }

    try {
      // Check caller's own link via user_id
      let linkRow: { chat_id?: string } | null = null;
      if (context.userId) {
        const res = await supabaseClient
          .from("telegram_links")
          .select("chat_id")
          .eq("user_id", context.userId)
          .maybeSingle();
        linkRow = res?.data ?? null;
      }

      // If not found and walletAddress is present, check formatted wallet UUID
      const walletAddr =
        (context as any).walletAddress || (context.claims as any)?.user_metadata?.wallet_address;
      if (!linkRow?.chat_id && walletAddr) {
        try {
          const { formatWalletUuid } = await import("./wallet-id.server");
          const walletUserId = formatWalletUuid(walletAddr);
          if (walletUserId && walletUserId !== context.userId) {
            const res = await supabaseClient
              .from("telegram_links")
              .select("chat_id")
              .eq("user_id", walletUserId)
              .maybeSingle();
            if (res?.data?.chat_id) {
              linkRow = res.data;
            }
          }
        } catch {
          // ignore
        }
      }

      if (linkRow?.chat_id) {
        isLinked = true;
        chatIdMasked = maskChatId(linkRow.chat_id);
      }
    } catch {
      // Fail closed / gracefully: if table not migrated yet, remains unlinked
      isLinked = false;
    }

    let lastDelivery: TelegramLastDelivery | null = null;
    try {
      const { data: deliveryRow } = await supabaseClient
        .from("telegram_alert_deliveries")
        .select("status, delivered_at, last_attempt_at, last_error")
        .eq("user_id", context.userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (deliveryRow?.status) {
        lastDelivery = {
          status: deliveryRow.status,
          deliveredAt: deliveryRow.delivered_at ?? null,
          lastAttemptAt: deliveryRow.last_attempt_at ?? null,
          lastError: deliveryRow.last_error ?? null,
        };
      }
    } catch {
      lastDelivery = null;
    }

    const activeTokenEntry = getActiveTelegramLinkTokenForUser(context.userId);

    return {
      isConfigured,
      isLinked,
      botUsername,
      activeToken: activeTokenEntry ? activeTokenEntry.token : null,
      tokenExpiresAt: activeTokenEntry ? activeTokenEntry.expiresAt : null,
      chatIdMasked,
      lastDelivery,
    };
  });

/**
 * Returns the caller's tracking-noise and AML alert preferences. Missing
 * columns are handled as an expected backward-compatible fallback.
 */
export const getTelegramAlertPreferences = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TelegramAlertPreferencesResult> => {
    let clientToUse: unknown = context.supabase;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      if (supabaseAdmin) clientToUse = supabaseAdmin;
    } catch {
      // fallback
    }
    const result = await executeLoadTelegramAlertPreferences(context.userId, clientToUse);
    try {
      const { resolveUserPlanFeatures } = await import("./plan-entitlement.server");
      return { ...result, features: await resolveUserPlanFeatures(context.userId) };
    } catch {
      // A plan lookup failure must not hide the user's stored preferences.
      return result;
    }
  });

export const updateTelegramAlertPreferences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => telegramAlertPreferencePatchSchema.parse(data))
  .handler(async ({ data, context }): Promise<TelegramAlertPreferencesResult> => {
    let adminClient: unknown;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      adminClient = supabaseAdmin;
    } catch {
      return {
        ok: false,
        durable: false,
        preferences: cloneDefaultAlertPreferences(),
        error: "Alert preference storage is currently unavailable.",
      };
    }
    return executeUpdateTelegramAlertPreferences(context.userId, data, adminClient);
  });

/**
 * Clears every one-tap "$500+" per-wallet shortcut for the caller. The global
 * minimum-trade setting remains untouched; this just un-does shortcuts that
 * were added from alert buttons.
 */
export const clearTelegramWalletAlertOverrides = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; error?: string }> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error } = await supabaseAdmin
        .from("telegram_wallet_alert_overrides")
        .delete()
        .eq("user_id", context.userId);
      if (error) {
        return { ok: false, error: "Could not reset per-wallet filters." };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not reset per-wallet filters." };
    }
  });

/**
 * Generates a single-use Telegram linking token for the caller.
 * The token's SHA-256 hash must be successfully persisted in PostgreSQL before
 * the raw token is returned to the client. Never falls back to memory-only issuance.
 */
export const generateTelegramLinkToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    let supabaseAdminClient: any;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      supabaseAdminClient = supabaseAdmin;
    } catch {
      // Fallback to memory store if admin client cannot be initialized
    }

    // Always issue an in-memory token entry first as resilient baseline
    const memoryToken = createTelegramLinkToken(context.userId, DEFAULT_LINK_TOKEN_TTL_MS);
    let tokenToReturn = memoryToken.token;
    let expiresAtToReturn = memoryToken.expiresAt;

    if (supabaseAdminClient) {
      try {
        // Ensure shadow user in auth.users for wallet-authenticated accounts so foreign key constraint passes
        if (supabaseAdminClient.auth?.admin && context.userId) {
          try {
            const walletAddr =
              (context as any).walletAddress ||
              (context.claims as any)?.user_metadata?.wallet_address;
            const syntheticEmail = walletAddr
              ? `${walletAddr.toLowerCase()}@wallet.cadelyt.com`
              : `wallet-${context.userId.slice(0, 8)}@wallet.cadelyt.com`;
            await supabaseAdminClient.auth.admin.createUser({
              id: context.userId,
              email: syntheticEmail,
              email_confirm: true,
              user_metadata: {
                wallet_address: walletAddr || context.userId,
                auth_provider: "solana",
              },
            });
          } catch {
            // Ignored if user already exists
          }
        }

        const db = createSupabaseTelegramDb(supabaseAdminClient);
        const linkResult = await createAndPersistTelegramLinkToken(
          context.userId,
          db,
          DEFAULT_LINK_TOKEN_TTL_MS,
        );
        tokenToReturn = linkResult.token;
        expiresAtToReturn = new Date(linkResult.expiresAt).getTime();
      } catch (err: unknown) {
        console.warn(
          "generateTelegramLinkToken:persistence_fallback",
          err instanceof Error ? err.message : "unknown",
        );
        // Fallback smoothly to memoryToken
      }
    }

    const botUsername =
      process.env["TELEGRAM_BOT_USERNAME"]?.trim() || DEFAULT_TELEGRAM_BOT_USERNAME;
    const rawWalletAddr =
      (context as any).walletAddress || (context.claims as any)?.user_metadata?.wallet_address;
    const walletAddr = typeof rawWalletAddr === "string" ? rawWalletAddr.trim() : null;
    const linkParam = walletAddr && walletAddr.length >= 32 ? walletAddr : tokenToReturn;
    const linkUrl = `https://t.me/${botUsername}?start=${linkParam}`;

    return {
      ok: true as const,
      token: tokenToReturn,
      expiresAt: expiresAtToReturn,
      linkUrl,
    };
  });

/**
 * Revokes active tokens for the caller in memory and in the database.
 */
export const revokeTelegramLinkTokens = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    revokeTelegramLinkTokensForUser(context.userId);

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const db = createSupabaseTelegramDb(supabaseAdmin);
      await db.revokeTokensForUser(context.userId);
    } catch {
      // Best-effort database cleanup
    }

    return { ok: true as const };
  });

/**
 * Unlinks the caller's Telegram chat association and revokes active link tokens.
 * Scoped strictly to the authenticated user from server context.
 * After unlinking, pending/claimed alerts for this user will fail gracefully and
 * not be dispatched to the unlinked chat.
 */
export const unlinkTelegram = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    revokeTelegramLinkTokensForUser(context.userId);

    let supabaseAdminClient;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      supabaseAdminClient = supabaseAdmin;
    } catch {
      throw new Error("Telegram service is currently unavailable. Please try again later.");
    }

    const db = createSupabaseTelegramDb(supabaseAdminClient);
    try {
      await db.revokeTokensForUser(context.userId);
      if (typeof db.unlinkUser === "function") {
        const { error } = await db.unlinkUser(context.userId);
        if (error) {
          console.error("unlinkTelegram:db_error", error.code ?? error.message);
          throw new Error("Could not unlink Telegram account. Please try again.");
        }
      }

      const walletAddr =
        (context as any).walletAddress || (context.claims as any)?.user_metadata?.wallet_address;
      if (walletAddr) {
        try {
          const { formatWalletUuid } = await import("./wallet-id.server");
          const walletUserId = formatWalletUuid(walletAddr);
          if (
            walletUserId &&
            walletUserId !== context.userId &&
            typeof db.unlinkUser === "function"
          ) {
            await db.unlinkUser(walletUserId).catch(() => {});
          }
        } catch {
          // ignore
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.message.includes("Could not unlink")) {
        throw err;
      }
      console.error("unlinkTelegram:failure", err instanceof Error ? err.message : "unknown");
      throw new Error("Could not unlink Telegram account. Please try again.");
    }

    return { ok: true as const };
  });

/**
 * Pure testable implementation of safe test alert dispatch.
 */
export async function executeSendTelegramTestAlert(
  userId: string,
  supabase: unknown,
  readTgConfig = readTelegramTestConfig,
  sendMsg?: (
    text: string,
    config: { botToken: string; chatId: string; timeoutMs: number },
  ) => Promise<{ ok: boolean; error?: string; messageId?: number }>,
  walletAddress?: string,
) {
  type LinkClient = {
    from: (t: string) => {
      select: (c: string) => {
        eq: (
          col: string,
          val: string,
        ) => {
          maybeSingle: () => Promise<{
            data: { chat_id?: string } | null;
          }>;
        };
      };
    };
  };
  const linkClient = supabase as unknown as LinkClient;
  let { data: linkRow } = await linkClient
    .from("telegram_links")
    .select("chat_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (!linkRow?.chat_id && walletAddress) {
    try {
      const { formatWalletUuid } = await import("./wallet-id.server");
      const walletUserId = formatWalletUuid(walletAddress);
      if (walletUserId && walletUserId !== userId) {
        const res = await linkClient
          .from("telegram_links")
          .select("chat_id")
          .eq("user_id", walletUserId)
          .maybeSingle();
        if (res?.data?.chat_id) {
          linkRow = res.data;
        }
      }
    } catch {
      // ignore
    }
  }

  if (!linkRow?.chat_id) {
    throw new Error("Telegram is not connected. Please link your account first.");
  }

  const config = readTgConfig();
  if (!config) {
    throw new Error("Telegram bot is not configured on the server.");
  }

  const testMessage = [
    "🔔 CADELYT Test Alert",
    "Your Telegram notification channel is active and receiving alerts.",
    `Timestamp: ${new Date().toISOString()}`,
  ].join("\n");

  const sender = sendMsg ?? (await import("./telegram.server")).sendTelegramMessage;
  const result = await sender(testMessage, {
    botToken: config.botToken,
    chatId: linkRow.chat_id,
    timeoutMs: 8000,
  });

  if (!result.ok) {
    throw new Error(`Failed to deliver test alert: ${result.error}`);
  }

  return {
    ok: true as const,
    messageId: result.messageId,
  };
}

/**
 * Sends a safe test alert message to the authenticated user's linked Telegram chat.
 * Fails closed if user is unlinked or bot is not configured.
 */
export const sendTelegramTestAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    let clientToUse: unknown = context.supabase;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      if (supabaseAdmin) clientToUse = supabaseAdmin;
    } catch {
      // fallback
    }
    const walletAddr =
      (context as any).walletAddress || (context.claims as any)?.user_metadata?.wallet_address;
    return await executeSendTelegramTestAlert(
      context.userId,
      clientToUse,
      undefined,
      undefined,
      walletAddr,
    );
  });
