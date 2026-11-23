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
  buildTelegramSnipeKeyboard,
  type FormattableActivity,
} from "./telegram-alert";
import { buildStructuredBuyKeyboard, formatStructuredBuyAlert } from "./telegram-alert.server";
import { unpackTokenDeltasAndIntelligence } from "./activity.functions";
import { shortAddress } from "./solana";
import {
  readTelegramConfig,
  sendTelegramMessage,
  type TelegramConfig,
  type TelegramSendOptions,
  type TelegramSendResult,
} from "./telegram.server";

export const MAX_ALERT_ATTEMPTS = 3;
export const DEFAULT_LEASE_SECONDS = 120;
export const DEFAULT_CLAIM_BATCH_LIMIT = 5;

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
}

export type AlertActivityItem = FormattableActivity & {
  id: string;
  wallet_id: string;
  /** Signed wallet SOL movement in lamports from persisted intelligence; negative = spent. */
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
        if (error) return { chatId: null, error };
        return { chatId: data?.chat_id ?? null, error: null };
      } catch (err) {
        return { chatId: null, error: err };
      }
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
          const targetDelta =
            token_deltas.find(
              (td) =>
                !td.amountDelta.startsWith("-") &&
                td.mint !== "So11111111111111111111111111111111111111112",
            ) ??
            token_deltas.find((td) => td.mint !== "So11111111111111111111111111111111111111112");
          const targetMint = targetDelta?.mint ?? null;
          const swapDirection = targetDelta
            ? targetDelta.amountDelta.startsWith("-")
              ? "sell"
              : "buy"
            : null;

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
            sol_delta_lamports: intelligence?.sol_delta_lamports ?? null,
            mev_tip: intelligence?.mev_tip ?? null,
            token_mint: targetMint,
            swap_direction: swapDirection,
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
  sendTelegramMessage?: (
    text: string,
    config: TelegramConfig,
    fetchFn?: typeof fetch,
    options?: TelegramSendOptions,
  ) => Promise<TelegramSendResult>;
};

/**
 * Reads the bot token from the server environment.
 *
 * SECURITY: fails closed. There is deliberately no hardcoded fallback token:
 * a committed credential would be usable by anyone with the source and would
 * silently dispatch alerts from an environment that never configured one.
 * Alerts stay pending when the token is absent (reason: bot_not_configured).
 */
export function readBotTokenFromEnv(): string | null {
  const token = process.env["TELEGRAM_BOT_TOKEN"]?.trim();
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    return null;
  }
  return token;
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
): Promise<{ enqueued: number; sent: number; skipped: boolean; reason?: string; error?: string }> {
  const { userId, walletId, walletAddress, walletLabel, newActivities = [] } = params;
  const { db } = services;

  // 1. Resolve recipient from authenticated user's linked Telegram chat
  const { chatId, error: linkErr } = await db.getUserLinkedChat(userId);
  if (linkErr || !chatId) {
    // User does not have a linked Telegram account; skip safely without sending
    return { enqueued: 0, sent: 0, skipped: true, reason: "user_not_linked" };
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
      };
    }
    enqueuedCount = count;
  }

  // 3. Resolve bot token for dispatch
  const botToken = (services.readBotToken ?? readBotTokenFromEnv)();
  if (!botToken) {
    // Bot token is not configured in server environment; alerts remain pending in outbox
    return { enqueued: enqueuedCount, sent: 0, skipped: true, reason: "bot_not_configured" };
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

  // 5. Atomically claim pending alerts for this wallet using conservative batch limit (default 5)
  const { records: claimedAlerts, error: claimErr } = await db.claimPendingAlerts(
    userId,
    walletId,
    DEFAULT_CLAIM_BATCH_LIMIT,
  );
  if (claimErr || !claimedAlerts || claimedAlerts.length === 0) {
    return { enqueued: enqueuedCount, sent: 0, skipped: false };
  }

  // 6. Build activity details map.
  //
  // newActivities from the sync path are intentionally sparse (no persisted
  // token_deltas/intelligence), so ALWAYS re-fetch the stored row for every
  // claimed alert. Structured buy alerts need swap direction, mint and SOL
  // volume; without enrichment only retries would ever receive them. A failed
  // enrichment is non-fatal: the sparse item still yields a generic alert.
  const activityMap = new Map<string, AlertActivityItem>();
  for (const act of newActivities) {
    activityMap.set(act.id, act);
  }

  const claimedActivityIds = [
    ...new Set(claimedAlerts.map((item) => item.activity_id).filter(Boolean)),
  ];
  if (claimedActivityIds.length > 0 && typeof db.getActivityDetailsForAlerts === "function") {
    const { activities } = await db.getActivityDetailsForAlerts(claimedActivityIds);
    for (const act of activities) {
      const existing = activityMap.get(act.id);
      activityMap.set(act.id, existing ? { ...existing, ...act } : act);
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
    };
  }

  let sentCount = 0;

  for (const item of claimedAlerts) {
    const claimVersion = item.claim_version ?? 0;
    const act = activityMap.get(item.activity_id);
    if (!act) {
      // Activity details could not be found; mark failed to prevent infinite claim
      await db.markAlertFailed(
        item.activity_id,
        claimVersion,
        "activity_not_found",
        item.attempts + 1,
      );
      continue;
    }

    // Structured BUY alert requires established direction + a valid mint. It
    // is HTML and carries the 0.5/1.0/2.0 snipe + Forensics keyboard. Any
    // missing evidence falls back to the honest generic plain-text alert;
    // a formatting failure must never drop a queued alert.
    const structuredMessage =
      act.swap_direction === "buy"
        ? formatStructuredBuyAlert({
            signature: act.signature,
            walletAddress,
            walletLabel: walletLabel ?? null,
            tokenMint: act.token_mint ?? null,
            tokenSymbol: act.token_symbol ?? null,
            solDeltaLamports: act.sol_delta_lamports ?? null,
            slot: act.slot ?? null,
            blockTime: act.block_time ?? null,
          })
        : null;

    const message =
      structuredMessage ??
      formatTelegramAlert({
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
        token_symbol: act.token_symbol ?? null,
        swap_direction: act.swap_direction ?? null,
      });

    if (!message) {
      await db.markAlertFailed(
        item.activity_id,
        claimVersion,
        "formatting_failed",
        item.attempts + 1,
      );
      continue;
    }

    const genericKeyboard = buildTelegramSnipeKeyboard({
      tokenMint: act.token_mint,
      signature: act.signature,
    });
    const replyMarkup =
      act.swap_direction === "buy"
        ? (buildStructuredBuyKeyboard({
            tokenMint: act.token_mint,
            signature: act.signature,
            walletAddress,
          }) ?? genericKeyboard)
        : genericKeyboard;

    // Only the structured message is HTML; the generic fallback is plain text.
    const sendOptions: TelegramSendOptions | undefined =
      replyMarkup || structuredMessage
        ? {
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
            ...(structuredMessage ? { parse_mode: "HTML" as const } : {}),
          }
        : undefined;

    // Always use the latest active chatId for this user, never a stale snapshot
    const targetConfig: TelegramConfig = {
      botToken,
      chatId: latestChatId,
      timeoutMs: 8000,
    };

    try {
      const res = await sendFn(message, targetConfig, fetch, sendOptions);
      if (res.ok) {
        const { success } = await db.markAlertDelivered(item.activity_id, claimVersion);
        if (success) {
          sentCount++;
        }
      } else {
        if (res.kind === "rate_limited" || res.status === 429) {
          // Telegram 429 rate limit: release alert without burning attempt and abort batch
          console.warn(
            `[telegram-outbox] Telegram 429 rate limited. Retry-after: ${res.retryAfterSeconds ?? 5}s. Releasing claimed alerts for cooldown.`,
          );
          await db.releaseClaimedAlert(item.activity_id, claimVersion);

          // Release all remaining claimed alerts in this batch
          const currentIndex = claimedAlerts.indexOf(item);
          for (let i = currentIndex + 1; i < claimedAlerts.length; i++) {
            const nextItem = claimedAlerts[i];
            if (nextItem) {
              await db.releaseClaimedAlert(nextItem.activity_id, nextItem.claim_version ?? 0);
            }
          }
          break;
        }

        if (res.isBlocked || res.kind === "blocked_or_deactivated" || res.status === 403) {
          // Permanent failure: user blocked the bot or chat was deleted
          console.warn(
            `[telegram-outbox] Telegram delivery failed: bot was blocked by user or chat invalid. Marking permanently failed.`,
          );
          await db.markAlertFailed(
            item.activity_id,
            claimVersion,
            "bot_blocked_by_user",
            MAX_ALERT_ATTEMPTS,
          );
          continue;
        }

        await db.markAlertFailed(item.activity_id, claimVersion, res.error, item.attempts + 1);
      }
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : "network_error";
      await db.markAlertFailed(item.activity_id, claimVersion, reason, item.attempts + 1);
    }
  }

  return {
    enqueued: enqueuedCount,
    sent: sentCount,
    skipped: false,
  };
}
