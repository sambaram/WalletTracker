import { describe, expect, it } from "vitest";
import {
  processOutboxAlerts,
  readBotTokenFromEnv,
  type AlertActivityItem,
  type AlertDeliveryRecord,
  type TelegramOutboxDb,
} from "@/lib/telegram-outbox.server";
import type { TelegramSendOptions } from "@/lib/telegram.server";

const VALID_SIG =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc";
const TOKEN_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WALLET = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";
const BOT_TOKEN = "123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11";

type Delivery = AlertDeliveryRecord & { claim_version: number };

function makeActivity(index: number): AlertActivityItem {
  return {
    id: `act-${index}`,
    wallet_id: "wallet-concurrent",
    signature: VALID_SIG,
    status: "success",
    classification: "swap",
    wallet_address: WALLET,
    wallet_label: "Whale Alpha",
    slot: 300_000_000 + index,
    block_time: "2026-11-23T12:00:00Z",
    token_mint: TOKEN_MINT,
    token_symbol: "BONK",
    swap_direction: "buy",
    sol_delta_lamports: "-25500000000", // 25.5 SOL spent, fee excluded
  };
}

function createSharedOutbox(activities: AlertActivityItem[]) {
  const activityMap = new Map(activities.map((activity) => [activity.id, activity]));
  const deliveries = new Map<string, Delivery>();
  const sent: Array<{ text: string; options?: TelegramSendOptions | undefined }> = [];
  const deliveredIds: string[] = [];
  const deliveredVersions = new Map<string, number>();
  let enqueuedTotal = 0;
  let claimCalls = 0;

  const db: TelegramOutboxDb = {
    async getUserLinkedChat(userId) {
      return userId === "user-concurrent"
        ? { chatId: "998877", error: null }
        : { chatId: null, error: null };
    },

    async enqueuePendingAlerts(records) {
      let count = 0;
      for (const record of records) {
        if (deliveries.has(record.activity_id)) continue;
        deliveries.set(record.activity_id, {
          ...record,
          status: "pending",
          attempts: 0,
          claim_version: 0,
        });
        count++;
      }
      enqueuedTotal += count;
      return { count, error: null };
    },

    async claimPendingAlerts(userId, walletId, limit = 5) {
      claimCalls++;
      // Synchronous until return => atomic under the JS event loop. This mirrors
      // the fenced SQL RPC, which updates status and increments claim_version
      // under a row lock.
      const claimed: Delivery[] = [];
      for (const delivery of deliveries.values()) {
        if (claimed.length >= limit) break;
        if (delivery.user_id !== userId || delivery.wallet_id !== walletId) continue;
        if (delivery.status !== "pending") continue;
        delivery.status = "processing";
        delivery.claim_version += 1;
        claimed.push({ ...delivery });
      }
      return { records: claimed, error: null };
    },

    async getActivityDetailsForAlerts(activityIds) {
      return {
        activities: activityIds
          .map((id) => activityMap.get(id))
          .filter((activity): activity is AlertActivityItem => Boolean(activity)),
        error: null,
      };
    },

    async releaseClaimedAlert(activityId, claimVersion) {
      const delivery = deliveries.get(activityId);
      if (!delivery || delivery.claim_version !== claimVersion) {
        return { success: false, error: null };
      }
      delivery.status = "pending";
      return { success: true, error: null };
    },

    async markAlertDelivered(activityId, claimVersion) {
      const delivery = deliveries.get(activityId);
      if (
        !delivery ||
        delivery.claim_version !== claimVersion ||
        delivery.status !== "processing"
      ) {
        return { success: false, error: null };
      }
      delivery.status = "delivered";
      deliveredIds.push(activityId);
      deliveredVersions.set(activityId, claimVersion);
      return { success: true, error: null };
    },

    async markAlertFailed(activityId, claimVersion, _errorReason, attempts) {
      const delivery = deliveries.get(activityId);
      if (!delivery || delivery.claim_version !== claimVersion) {
        return { success: false, error: null };
      }
      delivery.status = attempts >= 3 ? "failed" : "pending";
      delivery.attempts = attempts;
      return { success: true, error: null };
    },
  };

  async function sendMessage(
    text: string,
    _config: unknown,
    _fetchImpl?: unknown,
    options?: TelegramSendOptions,
  ) {
    // Yield so all 50 dispatchers interleave claims/sends.
    await Promise.resolve();
    sent.push({ text, options });
    return { ok: true as const, messageId: sent.length };
  }

  return {
    db,
    sent,
    deliveredIds,
    deliveredVersions,
    get enqueuedTotal() {
      return enqueuedTotal;
    },
    get claimCalls() {
      return claimCalls;
    },
    deliveries,
    sendMessage,
  };
}

function dispatch(
  outbox: ReturnType<typeof createSharedOutbox>,
  newActivities: AlertActivityItem[],
) {
  return processOutboxAlerts(
    {
      userId: "user-concurrent",
      walletId: "wallet-concurrent",
      walletAddress: WALLET,
      walletLabel: "Whale Alpha",
      newActivities,
    },
    {
      db: outbox.db,
      readBotToken: () => BOT_TOKEN,
      sendTelegramMessage: outbox.sendMessage,
    },
  );
}

describe("Telegram outbox — 50 concurrent wallet updates", () => {
  it("delivers every message exactly once when 50 wallet syncs race to enqueue and claim", async () => {
    const activities = Array.from({ length: 50 }, (_, index) => makeActivity(index));
    const outbox = createSharedOutbox(activities);

    const results = await Promise.all(activities.map((activity) => dispatch(outbox, [activity])));

    const totalSent = results.reduce((sum, result) => sum + result.sent, 0);
    expect(totalSent).toBe(50);
    expect(outbox.sent).toHaveLength(50);
    expect(outbox.enqueuedTotal).toBe(50);

    // Exactly one successful delivery mark per activity; no drops, no duplicates.
    expect(outbox.deliveredIds).toHaveLength(50);
    expect(new Set(outbox.deliveredIds).size).toBe(50);
    expect(outbox.deliveries.size).toBe(50);
    for (const delivery of outbox.deliveries.values()) {
      expect(delivery.status).toBe("delivered");
      expect(delivery.claim_version).toBe(1);
    }

    // Every buy alert used the structured HTML path and Sprint-2 keyboard.
    for (const message of outbox.sent) {
      expect(message.options?.parse_mode).toBe("HTML");
      expect(message.text).toContain("<b>WHALE BUY DETECTED</b>");
      expect(message.text).toContain("<b>Bought:</b> 25.5 SOL");
      const rows = message.options?.reply_markup?.inline_keyboard ?? [];
      expect(rows[0]?.map((button) => button.text)).toEqual([
        "⚡ Snipe 0.5 SOL",
        "⚡ Snipe 1.0 SOL",
        "⚡ Snipe 2.0 SOL",
      ]);
      expect(rows[1]?.[0]?.text).toBe("🔍 Forensics Drawer");
    }
  });

  it("does not lock or drop a preloaded 50-record queue drained by 50 concurrent workers", async () => {
    const activities = Array.from({ length: 50 }, (_, index) => makeActivity(index));
    const outbox = createSharedOutbox(activities);

    // Preload the outbox exactly as a burst of inserts would.
    const enqueueResult = await outbox.db.enqueuePendingAlerts(
      activities.map((activity) => ({
        user_id: "user-concurrent",
        wallet_id: "wallet-concurrent",
        activity_id: activity.id,
        chat_id: "998877",
        status: "pending",
        attempts: 0,
      })),
    );
    expect(enqueueResult.count).toBe(50);

    const results = await Promise.all(Array.from({ length: 50 }, () => dispatch(outbox, [])));

    expect(results.every((result) => result.error === undefined)).toBe(true);
    expect(results.reduce((sum, result) => sum + result.sent, 0)).toBe(50);
    expect(outbox.sent).toHaveLength(50);
    expect(outbox.deliveredIds).toHaveLength(50);
    expect(new Set(outbox.deliveredIds).size).toBe(50);
    expect(outbox.claimCalls).toBeGreaterThan(0);
  });

  it("never falls back to a hardcoded bot token", () => {
    const previous = process.env["TELEGRAM_BOT_TOKEN"];
    try {
      delete process.env["TELEGRAM_BOT_TOKEN"];
      expect(readBotTokenFromEnv()).toBeNull();
      process.env["TELEGRAM_BOT_TOKEN"] = "not-a-valid-token";
      expect(readBotTokenFromEnv()).toBeNull();
      process.env["TELEGRAM_BOT_TOKEN"] = BOT_TOKEN;
      expect(readBotTokenFromEnv()).toBe(BOT_TOKEN);
    } finally {
      if (previous === undefined) {
        delete process.env["TELEGRAM_BOT_TOKEN"];
      } else {
        process.env["TELEGRAM_BOT_TOKEN"] = previous;
      }
    }
  });

  it("rejects stale claim versions so a slow worker cannot double-deliver", async () => {
    const activities = [makeActivity(0)];
    const outbox = createSharedOutbox(activities);
    await outbox.db.enqueuePendingAlerts([
      {
        user_id: "user-concurrent",
        wallet_id: "wallet-concurrent",
        activity_id: activities[0]!.id,
        chat_id: "998877",
        status: "pending",
        attempts: 0,
      },
    ]);

    const firstClaim = await outbox.db.claimPendingAlerts(
      "user-concurrent",
      "wallet-concurrent",
      1,
    );
    const claimed = firstClaim.records[0]!;
    expect(claimed.claim_version).toBe(1);
    expect(await outbox.db.markAlertDelivered(claimed.activity_id, 1)).toEqual({
      success: true,
      error: null,
    });
    // A second worker holding the original version 0 cannot re-mark or release.
    expect(await outbox.db.markAlertDelivered(claimed.activity_id, 0)).toEqual({
      success: false,
      error: null,
    });
    expect(await outbox.db.releaseClaimedAlert(claimed.activity_id, 0)).toEqual({
      success: false,
      error: null,
    });
    expect(outbox.deliveredIds).toEqual([claimed.activity_id]);
  });
});
