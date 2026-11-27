/**
 * Per-User Telegram Alert Outbox & Dispatcher.
 *
 * Requirements met:
 * 1. Alerts only for newly inserted activity records.
 * 2. Recipient is resolved strictly from the authenticated wallet owner's persisted `public.telegram_links`.
 * 3. Never trust client-supplied user_id or chat_id.
 * 4. Never send alerts to operator TELEGRAM_CHAT_ID.
 * 5. Persistent outbox (`telegram_alert_deliveries`) with `activity_id UNIQUE` constraint prevents duplicate queuing.
 * 6. Bounded retries (MAX_ATTEMPTS = 3).
 * 7. External Telegram send errors do not fail wallet synchronization.
 */

import {
  formatTelegramAlert,
  buildTelegramAlertKeyboard,
  shouldSkipTelegramAlert,
  type FormattableActivity,
} from "./telegram-alert";
import { unpackTokenDeltasAndIntelligence } from "./activity.functions";
import { shortAddress } from "./solana";
import {
  readTelegramConfig,
  sendTelegramMessage,
  type TelegramConfig,
  type TelegramSendOptions,
  type TelegramSendResult,
} from "./telegram.server";
import {
  dispatchPublicChannelAlerts,
  type PublicChannelDispatchServices,
} from "./telegram-public.server";
import type { TokenDelta } from "./solana-activity";
import {
  classifyTrackingNoiseLevel,
  shouldDeliverTrackingActivity,
  type TrackingAlertPreferences,
} from "./scam-detector";
import { executeLoadTelegramAlertPreferences } from "./telegram-settings.functions";

export const MAX_ALERT_ATTEMPTS = 3;
export const DEFAULT_LEASE_SECONDS = 120;
export const DEFAULT_CLAIM_BATCH_LIMIT = 50;
export const DEFAULT_MAX_CONCURRENCY = 10;
export const DEFAULT_MAX_SENDS_PER_SECOND = 25;
export const DEFAULT_CHAT_MIN_INTERVAL_MS = 1_000;

let nextGlobalSendAt = 0;
const nextChatSendAt = new Map<string, number>();
const chatCooldownUntil = new Map<string, number>();

export function getTelegramChatCooldownSeconds(chatId: string, now = Date.now()): number {
  const until = chatCooldownUntil.get(chatId) ?? 0;
  return Math.max(0, Math.ceil((until - now) / 1000));
}

export function _resetTelegramOutboxRateLimitState(): void {
  nextGlobalSendAt = 0;
  nextChatSendAt.clear();
  chatCooldownUntil.clear();
}

export interface AlertDeliveryRecord {
  id?: string;
  user_id: string;
  wallet_id: string;
  activity_id: string;
  chat_id: string;
  status: "pending" | "processing" | "delivered" | "failed";
  attempts: number;
  claim_version?: number;
  leased_until?: string | null;
  last_attempt_at?: string | null;
  delivered_at?: string | null;
  last_error?: string | null;
}

export interface TelegramOutboxDb {
  getUserLinkedChat: (userId: string) => Promise<{ chatId: string | null; error: unknown }>;
  enqueuePendingAlerts: (
    records: AlertDeliveryRecord[],
  ) => Promise<{ count: number; error: unknown }>;
  reconcileOrphanActivities?: (
    userId: string,
    walletId: string,
    chatId: string,
    limit?: number,
  ) => Promise<{ reconciledCount: number; error: unknown }>;
  claimPendingAlerts: (
    userId: string,
    walletId: string,
    limit?: number,
    leaseSeconds?: number,
  ) => Promise<{ records: AlertDeliveryRecord[]; error: unknown }>;
  releaseClaimedAlert: (
    activityId: string,
    claimVersion: number,
  ) => Promise<{ success: boolean; error: unknown }>;
  markAlertDelivered: (
    activityId: string,
    claimVersion: number,
  ) => Promise<{ success: boolean; error: unknown }>;
  markAlertFailed: (
    activityId: string,
    claimVersion: number,
    errorReason: string,
    attempts: number,
  ) => Promise<{ success: boolean; error: unknown }>;
  getActivityDetailsForAlerts?: (
    activityIds: string[],
  ) => Promise<{ activities: AlertActivityItem[]; error: unknown }>;
  getUserAlertPreferences?: (userId: string) => Promise<TrackingAlertPreferences | null>;
}

export type AlertActivityItem = FormattableActivity & {
  id: string;
  wallet_id: string;
  token_deltas?: TokenDelta[] | null;
  token_amount_ui?: number | null;
  sol_delta_lamports?: string | null;
};

type OutboxTableClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        maybeSingle: () => Promise<{
          data: { chat_id?: string } | null;
          error: unknown;
        }>;
        in?: (
          col2: string,
          valArray: unknown[],
        ) => Promise<{
          data: Record<string, unknown>[] | null;
          error: unknown;
        }>;
      };
      in?: (
        column: string,
        valArray: unknown[],
      ) => Promise<{
        data: Record<string, unknown>[] | null;
        error: unknown;
      }>;
    };
    upsert: (
      records: AlertDeliveryRecord[],
      opts: { onConflict: string; ignoreDuplicates: boolean },
    ) => {
      select: (col: string) => Promise<{
        data: { id: string }[] | null;
        error: unknown;
      }>;
    };
    update: (patch: Record<string, unknown>) => {
      eq: (column: string, value: unknown) => Promise<{ error: unknown }>;
      in?: (column: string, values: unknown[]) => Promise<{ error: unknown }>;
    };
  };
  rpc?: (
    fn: string,
    params: Record<string, unknown>,
  ) => Promise<{
    data: AlertDeliveryRecord[] | null;
    error: unknown;
  }>;
};

/**
 * Creates an implementation of TelegramOutboxDb using a Supabase client.
 */
export function createSupabaseOutboxDb(supabase: unknown): TelegramOutboxDb {
  const client = supabase as OutboxTableClient;
  return {
    async getUserLinkedChat(userId: string) {
      try {
        const { data, error } = await client
          .from("telegram_links")
          .select("chat_id")
          .eq("user_id", userId)
          .maybeSingle();
        if (data?.chat_id) return { chatId: data.chat_id, error: null };

        // Fallback: if userId is a base58 wallet address, check formatWalletUuid(userId)
        try {
          const { formatWalletUuid } = await import("./wallets.functions");
          const walletUuid = formatWalletUuid(userId);
          if (walletUuid && walletUuid !== userId) {
            const fallback = await client
              .from("telegram_links")
              .select("chat_id")
              .eq("user_id", walletUuid)
              .maybeSingle();
            if (fallback.data?.chat_id) {
              return { chatId: fallback.data.chat_id, error: null };
            }
          }
        } catch {
          // ignore
        }

        if (error) return { chatId: null, error };
        return { chatId: data?.chat_id ?? null, error: null };
      } catch (err) {
        return { chatId: null, error: err };
      }
    },

    async getUserAlertPreferences(userId: string) {
      const res = await executeLoadTelegramAlertPreferences(userId, supabase);
      return res.durable ? res.preferences : null;
    },

    async enqueuePendingAlerts(records: AlertDeliveryRecord[]) {
      if (!records || records.length === 0) return { count: 0, error: null };
      try {
        // Upsert with ignoreDuplicates on activity_id unique constraint
        const { data, error } = await client
          .from("telegram_alert_deliveries")
          .upsert(records, { onConflict: "activity_id", ignoreDuplicates: true })
          .select("id");
        return { count: data?.length ?? 0, error };
      } catch (err) {
        return { count: 0, error: err };
      }
    },

    async reconcileOrphanActivities(userId: string, walletId: string, chatId: string, limit = 25) {
      try {
        if (typeof client.rpc === "function") {
          const { data, error } = await client.rpc("telegram_reconcile_outbox_alerts", {
            _user_id: userId,
            _wallet_id: walletId,
            _chat_id: chatId,
            _limit: limit,
          });
          return { reconciledCount: (data as unknown as number) ?? 0, error };
        }
        return { reconciledCount: 0, error: "rpc_unavailable" };
      } catch (err) {
        return { reconciledCount: 0, error: err };
      }
    },

    async claimPendingAlerts(
      userId: string,
      walletId: string,
      limit = DEFAULT_CLAIM_BATCH_LIMIT,
      leaseSeconds = 120,
    ) {
      try {
        if (typeof client.rpc === "function") {
          // Strictly invoke fenced claim RPC; do NOT fall back to legacy unfenced claim RPC
          const { data, error } = await client.rpc("telegram_claim_fenced_alerts", {
            _user_id: userId,
            _wallet_id: walletId,
            _limit: limit,
            _lease_seconds: leaseSeconds,
          });
          if (error) {
            console.error("claimPendingAlerts: fenced claim RPC failed:", error);
            return { records: [], error };
          }
          return { records: (data as AlertDeliveryRecord[]) ?? [], error: null };
        }
        return { records: [], error: "rpc_unavailable" };
      } catch (err) {
        console.error("claimPendingAlerts: exception during claim:", err);
        return { records: [], error: err };
      }
    },

    async releaseClaimedAlert(activityId: string, claimVersion: number) {
      try {
        if (typeof client.rpc === "function") {
          const { data, error } = await client.rpc("telegram_release_claimed_alert", {
            _activity_id: activityId,
            _expected_claim_version: claimVersion,
          });
          if (!error) return { success: Boolean(data), error: null };
        }
        // Fallback for direct update
        const { error } = await client
          .from("telegram_alert_deliveries")
          .update({
            status: "pending",
            leased_until: null,
            updated_at: new Date().toISOString(),
          })
          .eq("activity_id", activityId);
        return { success: !error, error };
      } catch (err) {
        return { success: false, error: err };
      }
    },

    async markAlertDelivered(activityId: string, claimVersion: number) {
      try {
        if (typeof client.rpc === "function") {
          const { data, error } = await client.rpc("telegram_mark_alert_delivered", {
            _activity_id: activityId,
            _expected_claim_version: claimVersion,
          });
          if (!error) return { success: Boolean(data), error: null };
        }
        // Fallback for direct update
        const { error } = await client
          .from("telegram_alert_deliveries")
          .update({
            status: "delivered",
            leased_until: null,
            delivered_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("activity_id", activityId);
        return { success: !error, error };
      } catch (err) {
        return { success: false, error: err };
      }
    },

    async markAlertFailed(
      activityId: string,
      claimVersion: number,
      errorReason: string,
      attempts: number,
    ) {
      try {
        if (typeof client.rpc === "function") {
          const { data, error } = await client.rpc("telegram_mark_alert_failed", {
            _activity_id: activityId,
            _expected_claim_version: claimVersion,
            _error_reason: errorReason,
            _attempts: attempts,
          });
          if (!error) return { success: Boolean(data), error: null };
        }
        // Fallback for direct update
        const isPermanentlyFailed = attempts >= MAX_ALERT_ATTEMPTS;
        const { error } = await client
          .from("telegram_alert_deliveries")
          .update({
            status: isPermanentlyFailed ? "failed" : "pending",
            attempts,
            leased_until: null,
            last_attempt_at: new Date().toISOString(),
            last_error: errorReason.slice(0, 200),
            updated_at: new Date().toISOString(),
          })
          .eq("activity_id", activityId);
        return { success: !error, error };
      } catch (err) {
        return { success: false, error: err };
      }
    },

    async getActivityDetailsForAlerts(activityIds: string[]) {
      if (!activityIds || activityIds.length === 0) return { activities: [], error: null };
      try {
        const sel = client
          .from("wallet_activity")
          .select(
            "id, wallet_id, signature, status, classification, address, slot, block_time, token_deltas, fee_lamports",
          );
        const { data, error } = sel.in
          ? await sel.in("id", activityIds)
          : { data: [], error: null };
        if (error || !data) return { activities: [], error };
        const activities: AlertActivityItem[] = data.map((d: Record<string, unknown>) => {
          const { intelligence, token_deltas } = unpackTokenDeltasAndIntelligence(
            d["token_deltas"],
          );
          const feeLamports = typeof d["fee_lamports"] === "number" ? d["fee_lamports"] : null;
          const isQuoteMint = (mint?: string | null) =>
            mint === "So11111111111111111111111111111111111111112" ||
            mint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" ||
            mint === "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

          const targetDelta =
            token_deltas.find(
              (td) => !isQuoteMint(td.mint) && !td.amountDelta.startsWith("-"),
            ) ??
            token_deltas.find((td) => !isQuoteMint(td.mint)) ??
            token_deltas[0];
          const targetMint = targetDelta?.mint ?? null;
          const swapDirection = targetDelta
            ? isQuoteMint(targetMint)
              ? "swap"
              : targetDelta.amountDelta.startsWith("-")
                ? "sell"
                : "buy"
            : null;
          const solDeltaLamports =
            intelligence?.sol_delta_lamports ??
            intelligence?.wallet?.sol_delta_lamports ??
            null;

          return {
            id: String(d["id"] ?? ""),
            wallet_id: String(d["wallet_id"] ?? ""),
            signature: String(d["signature"] ?? ""),
            status: String(d["status"] ?? "unknown"),
            classification: String(d["classification"] ?? "unclassified"),
            wallet_address: String(d["address"] ?? ""),
            wallet_label: null,
            slot: typeof d["slot"] === "number" ? d["slot"] : null,
            block_time: typeof d["block_time"] === "string" ? d["block_time"] : null,
            involvement: intelligence?.involvement ?? null,
            is_signer: intelligence?.is_signer ?? null,
            is_fee_payer: intelligence?.is_fee_payer ?? null,
            wallet_fee_lamports:
              intelligence?.wallet_fee_lamports ?? (intelligence?.is_fee_payer ? feeLamports : 0),
            network_fee_lamports: intelligence?.transaction_fee_lamports ?? feeLamports,
            intelligence: intelligence ? { aml: intelligence.aml ?? null } : null,
            mev_tip: intelligence?.mev_tip ?? null,
            token_mint: targetMint,
            token_symbol:
              (targetDelta as { symbol?: string })?.symbol ??
              (targetMint?.endsWith("pump") ? "Pump.fun" : null),
            token_amount:
              targetDelta?.uiAmountDelta !== null && targetDelta?.uiAmountDelta !== undefined
                ? Math.abs(targetDelta.uiAmountDelta).toLocaleString(undefined, { maximumFractionDigits: 4 })
                : null,
            token_amount_ui:
              targetDelta?.uiAmountDelta !== null && targetDelta?.uiAmountDelta !== undefined
                ? Math.abs(targetDelta.uiAmountDelta)
                : null,
            token_deltas,
            swap_direction: swapDirection,
            sol_delta_lamports: solDeltaLamports,
          };
        });
        return { activities, error: null };
      } catch (err) {
        return { activities: [], error: err };
      }
    },
  };
}

export type OutboxDispatchServices = {
  db: TelegramOutboxDb;
  readBotToken?: () => string | null;
  publicChannelServices?: PublicChannelDispatchServices;
  /**
   * Resolves token symbol + USD price for alert enrichment so the Telegram
   * message matches the dashboard row (symbol instead of a raw mint, plus a USD
   * estimate). Optional/injectable so tests never touch the network.
   */
  resolveTokenMarket?: TokenMarketResolver;
  sendTelegramMessage?: (
    text: string,
    config: TelegramConfig,
    fetchFn?: typeof fetch,
    options?: TelegramSendOptions,
  ) => Promise<TelegramSendResult>;
};

export type TokenMarketResolver = (
  mints: string[],
) => Promise<Record<string, { symbol?: string | null; priceUsd?: number | null }>>;

type ResolvedMarketSnapshot = { symbol: string | null; priceUsd: number | null };

async function defaultResolveTokenMarket(
  mints: string[],
): Promise<Record<string, { symbol?: string | null; priceUsd?: number | null }>> {
  const { resolveTokenMarketSnapshots } = await import("./token-intelligence.server");
  return resolveTokenMarketSnapshots(mints);
}

export type OutboxDispatchOptions = {
  claimLimit?: number;
  maxConcurrency?: number;
  maxSendsPerSecond?: number;
  chatMinIntervalMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
};

export function readBotTokenFromEnv(): string | null {
  const token = process.env["TELEGRAM_BOT_TOKEN"]?.trim();
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    return null;
  }
  return token;
}

async function reserveTelegramSendSlot(
  chatId: string,
  options: OutboxDispatchOptions,
): Promise<void> {
  const now = options.now?.() ?? Date.now();
  const maxSendsPerSecond = Math.max(1, options.maxSendsPerSecond ?? DEFAULT_MAX_SENDS_PER_SECOND);
  const chatMinIntervalMs = Math.max(0, options.chatMinIntervalMs ?? DEFAULT_CHAT_MIN_INTERVAL_MS);
  const globalIntervalMs = 1_000 / maxSendsPerSecond;

  const globalSlot = Math.max(now, nextGlobalSendAt);
  nextGlobalSendAt = globalSlot + globalIntervalMs;
  const chatSlot = Math.max(globalSlot, nextChatSendAt.get(chatId) ?? 0);
  nextChatSendAt.set(chatId, chatSlot + chatMinIntervalMs);

  const waitMs = Math.max(0, chatSlot - now);
  if (waitMs > 0) {
    const sleep =
      options.sleep ??
      ((milliseconds: number) =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, milliseconds);
        }));
    await sleep(waitMs);
  }
}

const PLACEHOLDER_TOKEN_SYMBOLS = new Set(["pump.fun", "pumpfun"]);

/**
 * Ingestion writes "Pump.fun" as a placeholder ticker when it only knows the mint
 * suffix. That placeholder must never mask a symbol resolved from market data.
 */
function useTokenSymbol(value: string | null | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) return null;
  return PLACEHOLDER_TOKEN_SYMBOLS.has(trimmed.toLowerCase()) ? null : trimmed;
}

/**
 * Loads symbol + USD price for every distinct token mint in the batch so alert
 * text mirrors the dashboard. Failures are non-fatal: alerts still deliver with
 * the DB-only fields.
 */
async function loadMarketSnapshots(
  activities: Iterable<AlertActivityItem>,
  resolver: TokenMarketResolver | undefined,
): Promise<Map<string, ResolvedMarketSnapshot>> {
  const snapshots = new Map<string, ResolvedMarketSnapshot>();
  if (typeof resolver !== "function") return snapshots;

  const mints: string[] = [];
  for (const activity of activities) {
    const mint = typeof activity.token_mint === "string" ? activity.token_mint.trim() : "";
    if (mint && !mints.includes(mint)) mints.push(mint);
  }
  if (mints.length === 0) return snapshots;

  try {
    const resolved = await resolver(mints.slice(0, 30));
    for (const [mint, snapshot] of Object.entries(resolved ?? {})) {
      snapshots.set(mint, {
        symbol: typeof snapshot?.symbol === "string" ? snapshot.symbol : null,
        priceUsd:
          typeof snapshot?.priceUsd === "number" && Number.isFinite(snapshot.priceUsd)
            ? snapshot.priceUsd
            : null,
      });
    }
  } catch (err) {
    console.warn(
      "[telegram-outbox] token market enrichment skipped:",
      err instanceof Error ? err.message : "unknown_error",
    );
  }

  return snapshots;
}

/**
 * Handles enqueuing and dispatching alerts for a watched wallet.
 * Guaranteed:
 * - Scoped strictly to authenticated `userId` and `walletId`.
 * - Resolves current `chat_id` from `public.telegram_links`.
 * - Skips cleanly if user has no linked Telegram chat, or defers if unlinked during processing.
 * - Outbox atomic claim prevents duplicate concurrent sends.
 * - Supports fetching activity details on-demand so pending retries work even when newActivities is empty.
 */
export async function processOutboxAlerts(
  params: {
    userId: string;
    walletId: string;
    walletAddress: string;
    walletLabel?: string | null;
    newActivities?: AlertActivityItem[];
  },
  services: OutboxDispatchServices,
  options: OutboxDispatchOptions = {},
): Promise<{
  enqueued: number;
  sent: number;
  skipped: boolean;
  reason?: string;
  error?: string;
  cooldownSeconds?: number;
  publicAlertsSent?: number;
}> {
  const {
    userId,
    walletId,
    walletAddress,
    walletLabel,
    newActivities: requestedActivities = [],
  } = params;
  const { db } = services;

  let userAlertPrefs: TrackingAlertPreferences | null = null;
  if (typeof db.getUserAlertPreferences === "function") {
    try {
      userAlertPrefs = await db.getUserAlertPreferences(userId);
    } catch {
      userAlertPrefs = null;
    }
  }

  const shouldDeliverItem = (activity: AlertActivityItem): boolean => {
    if (shouldSkipTelegramAlert(activity).skip) return false;
    // Verified DEX swaps or buy/sell actions are primary signals: always deliver!
    if (
      activity.classification === "swap" ||
      activity.swap_direction === "buy" ||
      activity.swap_direction === "sell" ||
      activity.swap_direction === "swap"
    ) {
      return true;
    }
    if (!userAlertPrefs) return true;
    const scamLike = {
      id: activity.id,
      signature: activity.signature,
      status: activity.status,
      classification: activity.classification,
      involvement: activity.involvement ?? null,
      is_signer: activity.is_signer ?? null,
      is_fee_payer: activity.is_fee_payer ?? null,
      sol_delta_lamports: activity.sol_delta_lamports ?? null,
      token_deltas: activity.token_deltas ?? null,
      aml: (activity.intelligence?.aml as never) ?? null,
    };
    const level = classifyTrackingNoiseLevel(scamLike, { trackedAddress: walletAddress });
    return shouldDeliverTrackingActivity(scamLike, level, userAlertPrefs);
  };

  const newActivities = requestedActivities.filter(shouldDeliverItem);

  let publicAlertsSent = 0;
  if (newActivities.length > 0) {
    try {
      const publicRes = await dispatchPublicChannelAlerts(
        newActivities.map((activity) => ({
          id: activity.id,
          wallet_address: activity.wallet_address ?? walletAddress,
          wallet_label: activity.wallet_label ?? walletLabel ?? null,
          signature: activity.signature,
          status: activity.status,
          classification: activity.classification,
          token_deltas: activity.token_deltas ?? null,
          sol_delta_lamports: activity.sol_delta_lamports ?? null,
        })),
        services.publicChannelServices,
      );
      publicAlertsSent = publicRes.sent;
    } catch (error: unknown) {
      console.error(
        "Public Telegram dispatch failure:",
        error instanceof Error ? error.message : "unknown_error",
      );
    }
  }

  // 1. Resolve recipient from authenticated user's linked Telegram chat
  const { chatId, error: linkErr } = await db.getUserLinkedChat(userId);
  if (linkErr || !chatId) {
    // User does not have a linked Telegram account; skip safely without sending
    return {
      enqueued: 0,
      sent: 0,
      skipped: true,
      reason: "user_not_linked",
      publicAlertsSent,
    };
  }

  // 2. Enqueue pending delivery records for newly inserted activity items (if any)
  let enqueuedCount = 0;
  if (newActivities.length > 0) {
    const outboxRecords: AlertDeliveryRecord[] = newActivities.map((act) => ({
      user_id: userId,
      wallet_id: walletId,
      activity_id: act.id,
      chat_id: chatId,
      status: "pending",
      attempts: 0,
    }));

    const { count, error: enqueueErr } = await db.enqueuePendingAlerts(outboxRecords);
    if (enqueueErr) {
      console.error(
        "Outbox enqueue failure:",
        enqueueErr instanceof Error ? enqueueErr.message : "database_error",
      );
      return {
        enqueued: 0,
        sent: 0,
        skipped: true,
        reason: "enqueue_failed",
        error: "Failed to persist alert outbox records.",
        publicAlertsSent,
      };
    }
    enqueuedCount = count;
  }

  // 3. Resolve bot token for dispatch
  const botToken = (services.readBotToken ?? readBotTokenFromEnv)();
  if (!botToken) {
    // Bot token is not configured in server environment; alerts remain pending in outbox
    return {
      enqueued: enqueuedCount,
      sent: 0,
      skipped: true,
      reason: "bot_not_configured",
      publicAlertsSent,
    };
  }

  // 4. Reconcile orphan activities (e.g. from previous enqueue failures)
  if (typeof db.reconcileOrphanActivities === "function") {
    try {
      const { reconciledCount } = await db.reconcileOrphanActivities(userId, walletId, chatId);
      if (reconciledCount > 0) {
        enqueuedCount += reconciledCount;
      }
    } catch (recErr) {
      console.error("Outbox reconciliation non-blocking error:", recErr);
    }
  }

  const sendFn = services.sendTelegramMessage ?? sendTelegramMessage;

  // 5. Atomically claim a larger batch, then pace delivery with the shared limiter.
  const claimLimit = Math.min(100, Math.max(1, options.claimLimit ?? DEFAULT_CLAIM_BATCH_LIMIT));
  const { records: claimedAlerts, error: claimErr } = await db.claimPendingAlerts(
    userId,
    walletId,
    claimLimit,
    DEFAULT_LEASE_SECONDS,
  );
  if (claimErr || !claimedAlerts || claimedAlerts.length === 0) {
    return { enqueued: enqueuedCount, sent: 0, skipped: false, publicAlertsSent };
  }

  // 6. Build activity details map
  const activityMap = new Map<string, AlertActivityItem>();
  for (const act of newActivities) {
    activityMap.set(act.id, act);
  }

  // If any claimed alerts are not in newActivities, retrieve them from database
  const missingActivityIds = claimedAlerts
    .map((c) => c.activity_id)
    .filter((id) => !activityMap.has(id));

  if (missingActivityIds.length > 0 && typeof db.getActivityDetailsForAlerts === "function") {
    const { activities } = await db.getActivityDetailsForAlerts(missingActivityIds);
    for (const act of activities) {
      activityMap.set(act.id, act);
    }
  }

  // Re-verify that user is still linked to prevent relink/unlink races during claiming
  const { chatId: latestChatId } = await db.getUserLinkedChat(userId);
  if (!latestChatId) {
    // User unlinked while processing; release claimed alerts back to pending with claim fencing
    for (const item of claimedAlerts) {
      await db.releaseClaimedAlert(item.activity_id, item.claim_version ?? 0);
    }
    return {
      enqueued: enqueuedCount,
      sent: 0,
      skipped: true,
      reason: "user_unlinked_during_processing",
      publicAlertsSent,
    };
  }

  const activeCooldownSeconds = getTelegramChatCooldownSeconds(latestChatId);
  if (activeCooldownSeconds > 0) {
    for (const item of claimedAlerts) {
      await db.releaseClaimedAlert(item.activity_id, item.claim_version ?? 0);
    }
    return {
      enqueued: enqueuedCount,
      sent: 0,
      skipped: true,
      reason: "telegram_cooldown",
      cooldownSeconds: activeCooldownSeconds,
      publicAlertsSent,
    };
  }

  // Enrich the whole claim batch with one market lookup so the message text
  // matches what the dashboard renders (resolved symbol + USD estimate).
  const marketByMint = await loadMarketSnapshots(
    activityMap.values(),
    services.resolveTokenMarket ?? defaultResolveTokenMarket,
  );

  let sentCount = 0;
  let rateLimitCooldownSeconds = 0;
  const handled = new Set<string>();

  const deliverAlert = async (item: AlertDeliveryRecord): Promise<void> => {
    handled.add(item.activity_id);
    const claimVersion = item.claim_version ?? 0;
    const act = activityMap.get(item.activity_id);
    if (!act) {
      await db.markAlertFailed(
        item.activity_id,
        claimVersion,
        "activity_not_found",
        item.attempts + 1,
      );
      return;
    }

    if (!shouldDeliverItem(act)) {
      // Noise is terminal, not retryable. Mark it delivered so old/reconciled
      // records cannot keep re-entering the push queue.
      await db.markAlertDelivered(item.activity_id, claimVersion);
      return;
    }

    const market = act.token_mint ? marketByMint.get(act.token_mint) : undefined;
    const tokenAmountUi =
      typeof act.token_amount_ui === "number" && Number.isFinite(act.token_amount_ui)
        ? Math.abs(act.token_amount_ui)
        : typeof act.token_amount === "number" && Number.isFinite(act.token_amount)
          ? Math.abs(act.token_amount)
          : null;
    const valueUsd =
      tokenAmountUi !== null && typeof market?.priceUsd === "number"
        ? tokenAmountUi * market.priceUsd
        : null;

    const message = formatTelegramAlert({
      signature: act.signature,
      status: act.status,
      classification: act.classification,
      wallet_address: walletAddress,
      short_address: shortAddress(walletAddress, 4),
      wallet_label: walletLabel ?? null,
      slot: act.slot ?? null,
      block_time: act.block_time ?? null,
      involvement: act.involvement ?? null,
      is_signer: act.is_signer ?? null,
      is_fee_payer: act.is_fee_payer ?? null,
      wallet_fee_lamports: act.wallet_fee_lamports ?? null,
      network_fee_lamports: act.network_fee_lamports ?? null,
      mev_tip: act.mev_tip ?? null,
      token_mint: act.token_mint ?? null,
      token_symbol: useTokenSymbol(act.token_symbol) ?? market?.symbol ?? null,
      token_amount: act.token_amount ?? null,
      token_amount_ui: tokenAmountUi,
      value_usd: valueUsd,
      token_deltas: act.token_deltas ?? null,
      swap_direction: act.swap_direction ?? null,
      sol_delta_lamports: act.sol_delta_lamports ?? null,
      intelligence: act.intelligence ?? null,
    });

    if (!message) {
      await db.markAlertFailed(
        item.activity_id,
        claimVersion,
        "formatting_failed",
        item.attempts + 1,
      );
      return;
    }

    const replyMarkup = buildTelegramAlertKeyboard({
      tokenMint: act.token_mint,
      signature: act.signature,
      walletAddress,
    });

    // Always use the latest active chatId for this user, never a stale snapshot
    const targetConfig: TelegramConfig = {
      botToken,
      chatId: latestChatId,
      timeoutMs: 8000,
    };

    if (getTelegramChatCooldownSeconds(latestChatId, options.now?.() ?? Date.now()) > 0) {
      await db.releaseClaimedAlert(item.activity_id, claimVersion);
      return;
    }

    await reserveTelegramSendSlot(latestChatId, options);

    if (getTelegramChatCooldownSeconds(latestChatId, options.now?.() ?? Date.now()) > 0) {
      await db.releaseClaimedAlert(item.activity_id, claimVersion);
      return;
    }

    try {
      const res = await sendFn(
        message,
        targetConfig,
        fetch,
        replyMarkup ? { reply_markup: replyMarkup } : undefined,
      );
      if (res.ok) {
        const { success } = await db.markAlertDelivered(item.activity_id, claimVersion);
        if (success) {
          sentCount++;
        }
      } else {
        if (res.kind === "rate_limited" || res.status === 429) {
          const retryAfterSeconds = Math.max(1, res.retryAfterSeconds ?? 5);
          rateLimitCooldownSeconds = Math.max(rateLimitCooldownSeconds, retryAfterSeconds);
          chatCooldownUntil.set(
            latestChatId,
            (options.now?.() ?? Date.now()) + retryAfterSeconds * 1000,
          );
          console.warn(
            `[telegram-outbox] Telegram 429 rate limited. Retry-after: ${retryAfterSeconds}s. Releasing claimed alerts for cooldown.`,
          );
          await db.releaseClaimedAlert(item.activity_id, claimVersion);
          return;
        }

        if (res.isBlocked || res.kind === "blocked_or_deactivated" || res.status === 403) {
          console.warn(
            `[telegram-outbox] Telegram delivery failed: bot was blocked by user or chat invalid. Marking permanently failed.`,
          );
          await db.markAlertFailed(
            item.activity_id,
            claimVersion,
            "bot_blocked_by_user",
            MAX_ALERT_ATTEMPTS,
          );
          return;
        }

        await db.markAlertFailed(item.activity_id, claimVersion, res.error, item.attempts + 1);
      }
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : "network_error";
      await db.markAlertFailed(item.activity_id, claimVersion, reason, item.attempts + 1);
    }
  };

  const maxConcurrency = Math.min(
    claimedAlerts.length,
    Math.max(1, options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY),
  );
  let nextClaimIndex = 0;

  await Promise.all(
    Array.from({ length: maxConcurrency }, async () => {
      while (nextClaimIndex < claimedAlerts.length) {
        const item = claimedAlerts[nextClaimIndex];
        nextClaimIndex++;
        if (!item) continue;

        if (rateLimitCooldownSeconds > 0) {
          handled.add(item.activity_id);
          await db.releaseClaimedAlert(item.activity_id, item.claim_version ?? 0);
          continue;
        }

        await deliverAlert(item);
      }
    }),
  );

  for (const item of claimedAlerts) {
    if (!handled.has(item.activity_id)) {
      await db.releaseClaimedAlert(item.activity_id, item.claim_version ?? 0);
    }
  }

  if (rateLimitCooldownSeconds > 0) {
    return {
      enqueued: enqueuedCount,
      sent: sentCount,
      skipped: true,
      reason: "telegram_rate_limited",
      cooldownSeconds: rateLimitCooldownSeconds,
      publicAlertsSent,
    };
  }

  return {
    enqueued: enqueuedCount,
    sent: sentCount,
    skipped: false,
    publicAlertsSent,
  };
}
