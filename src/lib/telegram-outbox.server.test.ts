import { describe, expect, it, vi } from "vitest";
import {
  processOutboxAlerts,
  createSupabaseOutboxDb,
  type AlertActivityItem,
  type AlertDeliveryRecord,
  type TelegramOutboxDb,
} from "./telegram-outbox.server";
import type { TelegramConfig } from "./telegram.server";
import { DEFAULT_TRACKING_ALERT_PREFERENCES } from "./scam-detector";

const VALID_SIG =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc";

function makeActivity(id: string, sig = VALID_SIG): AlertActivityItem {
  return {
    id,
    wallet_id: "wallet-111",
    signature: sig,
    status: "success",
    classification: "transfer",
    wallet_address: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
    wallet_label: "Treasury",
    slot: 284102941,
    block_time: "2026-03-30T12:00:00Z",
  };
}

describe("processOutboxAlerts (Per-User Telegram Outbound Delivery & Fencing)", () => {
  it("delivers new activity only to the authenticated wallet owner's linked Telegram chat", async () => {
    const enqueued: AlertDeliveryRecord[] = [];
    const sentMessages: { text: string; chatId: string }[] = [];
    const deliveredIds: string[] = [];

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat(userId) {
        if (userId === "user-alpha") {
          return { chatId: "100111222", error: null };
        }
        return { chatId: null, error: null };
      },
      async enqueuePendingAlerts(records) {
        enqueued.push(...records);
        return { count: records.length, error: null };
      },
      async claimPendingAlerts(userId, walletId) {
        const records = enqueued.filter(
          (r) => r.user_id === userId && r.wallet_id === walletId && r.status === "pending",
        );
        for (const r of records) {
          r.status = "processing";
          r.claim_version = (r.claim_version ?? 0) + 1;
        }
        return { records, error: null };
      },
      async releaseClaimedAlert(activityId, claimVersion) {
        const item = enqueued.find(
          (r) => r.activity_id === activityId && r.claim_version === claimVersion,
        );
        if (item) item.status = "pending";
        return { success: Boolean(item), error: null };
      },
      async markAlertDelivered(activityId, claimVersion) {
        deliveredIds.push(activityId);
        const item = enqueued.find(
          (r) => r.activity_id === activityId && r.claim_version === claimVersion,
        );
        if (item) item.status = "delivered";
        return { success: Boolean(item), error: null };
      },
      async markAlertFailed(activityId, claimVersion, errorReason, attempts) {
        const item = enqueued.find(
          (r) => r.activity_id === activityId && r.claim_version === claimVersion,
        );
        if (item) {
          item.status = attempts >= 3 ? "failed" : "pending";
          item.attempts = attempts;
        }
        return { success: Boolean(item), error: null };
      },
    };

    const res = await processOutboxAlerts(
      {
        userId: "user-alpha",
        walletId: "wallet-111",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        walletLabel: "Treasury",
        newActivities: [makeActivity("act-1"), makeActivity("act-2")],
      },
      {
        db: mockDb,
        readBotToken: () => "123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11",
        sendTelegramMessage: async (text: string, cfg: TelegramConfig) => {
          sentMessages.push({ text, chatId: cfg.chatId });
          return { ok: true, messageId: 42 };
        },
      },
    );

    expect(res.enqueued).toBe(2);
    expect(res.sent).toBe(2);
    expect(res.skipped).toBe(false);

    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[0]?.chatId).toBe("100111222");
    expect(sentMessages[1]?.chatId).toBe("100111222");
    expect(deliveredIds).toEqual(["act-1", "act-2"]);
  });

  it("safely skips delivery if the wallet owner has no linked Telegram chat", async () => {
    const enqueueMock = vi.fn();
    const sendMock = vi.fn();

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat() {
        return { chatId: null, error: null }; // Unlinked user
      },
      enqueuePendingAlerts: enqueueMock,
      async claimPendingAlerts() {
        return { records: [], error: null };
      },
      async releaseClaimedAlert() {
        return { success: true, error: null };
      },
      async markAlertDelivered() {
        return { success: true, error: null };
      },
      async markAlertFailed() {
        return { success: true, error: null };
      },
    };

    const res = await processOutboxAlerts(
      {
        userId: "user-unlinked",
        walletId: "wallet-111",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        newActivities: [makeActivity("act-1")],
      },
      {
        db: mockDb,
        readBotToken: () => "123456:ABC-DEF",
        sendTelegramMessage: sendMock,
      },
    );

    expect(res.skipped).toBe(true);
    expect(res.reason).toBe("user_not_linked");
    expect(enqueueMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("handles distinct users with distinct chats in isolation without cross-contamination", async () => {
    const userChats: Record<string, string> = {
      "user-1": "chat-111",
      "user-2": "chat-222",
    };
    const sentDispatches: { userId: string; chatId: string; actId: string }[] = [];

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat(userId) {
        return { chatId: userChats[userId] ?? null, error: null };
      },
      async enqueuePendingAlerts(records) {
        return { count: records.length, error: null };
      },
      async claimPendingAlerts(userId, walletId) {
        return {
          records: [
            {
              user_id: userId,
              wallet_id: walletId,
              activity_id: `act-for-${userId}`,
              chat_id: userChats[userId]!,
              status: "processing",
              claim_version: 1,
              attempts: 0,
            },
          ],
          error: null,
        };
      },
      async releaseClaimedAlert() {
        return { success: true, error: null };
      },
      async markAlertDelivered() {
        return { success: true, error: null };
      },
      async markAlertFailed() {
        return { success: true, error: null };
      },
    };

    // User 1 sync
    await processOutboxAlerts(
      {
        userId: "user-1",
        walletId: "w-1",
        walletAddress: "addr-1",
        newActivities: [makeActivity("act-for-user-1")],
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: async (_, cfg) => {
          sentDispatches.push({ userId: "user-1", chatId: cfg.chatId, actId: "act-for-user-1" });
          return { ok: true };
        },
      },
    );

    // User 2 sync
    await processOutboxAlerts(
      {
        userId: "user-2",
        walletId: "w-2",
        walletAddress: "addr-2",
        newActivities: [makeActivity("act-for-user-2")],
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: async (_, cfg) => {
          sentDispatches.push({ userId: "user-2", chatId: cfg.chatId, actId: "act-for-user-2" });
          return { ok: true };
        },
      },
    );

    expect(sentDispatches).toHaveLength(2);
    expect(sentDispatches[0]).toEqual({
      userId: "user-1",
      chatId: "chat-111",
      actId: "act-for-user-1",
    });
    expect(sentDispatches[1]).toEqual({
      userId: "user-2",
      chatId: "chat-222",
      actId: "act-for-user-2",
    });
  });

  it("handles Telegram network failures gracefully, increments attempts, and keeps alert pending for retry", async () => {
    let failedAttempts = 0;
    let failedReason = "";

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat() {
        return { chatId: "100111222", error: null };
      },
      async enqueuePendingAlerts(records) {
        return { count: records.length, error: null };
      },
      async claimPendingAlerts(userId, walletId) {
        return {
          records: [
            {
              user_id: userId,
              wallet_id: walletId,
              activity_id: "act-err",
              chat_id: "100111222",
              status: "processing",
              claim_version: 1,
              attempts: 0,
            },
          ],
          error: null,
        };
      },
      async releaseClaimedAlert() {
        return { success: true, error: null };
      },
      async markAlertDelivered() {
        return { success: true, error: null };
      },
      async markAlertFailed(_, __, reason, attempts) {
        failedReason = reason;
        failedAttempts = attempts;
        return { success: true, error: null };
      },
    };

    const res = await processOutboxAlerts(
      {
        userId: "user-alpha",
        walletId: "wallet-111",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        newActivities: [makeActivity("act-err")],
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: async () => {
          return { ok: false, kind: "network", error: "Connection timed out" };
        },
      },
    );

    expect(res.sent).toBe(0);
    expect(failedAttempts).toBe(1);
    expect(failedReason).toBe("Connection timed out");
  });

  it("escapes hostile or malformed on-chain transaction content", async () => {
    const hostileActivity = makeActivity("act-hostile");
    hostileActivity.wallet_label = "<script>alert(1)</script>\nDROP TABLE users;--";

    const sentTexts: string[] = [];
    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat() {
        return { chatId: "12345", error: null };
      },
      async enqueuePendingAlerts() {
        return { count: 1, error: null };
      },
      async claimPendingAlerts(userId, walletId) {
        return {
          records: [
            {
              user_id: userId,
              wallet_id: walletId,
              activity_id: "act-hostile",
              chat_id: "12345",
              status: "processing",
              claim_version: 1,
              attempts: 0,
            },
          ],
          error: null,
        };
      },
      async releaseClaimedAlert() {
        return { success: true, error: null };
      },
      async markAlertDelivered() {
        return { success: true, error: null };
      },
      async markAlertFailed() {
        return { success: true, error: null };
      },
    };

    await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        walletLabel: hostileActivity.wallet_label,
        newActivities: [hostileActivity],
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: async (text) => {
          sentTexts.push(text);
          return { ok: true };
        },
      },
    );

    expect(sentTexts).toHaveLength(1);
    expect(sentTexts[0]).toContain("<script>alert(1)</script> DROP TABLE users;--");
    expect(sentTexts[0]).not.toContain("\nDROP TABLE");
  });

  it("delivers to updated Chat B if user relinks after outbox was enqueued with Chat A", async () => {
    const sentChats: string[] = [];
    let currentChat = "Chat_A";

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat() {
        return { chatId: currentChat, error: null };
      },
      async enqueuePendingAlerts(records) {
        return { count: records.length, error: null };
      },
      async claimPendingAlerts(userId, walletId) {
        return {
          records: [
            {
              user_id: userId,
              wallet_id: walletId,
              activity_id: "act-relink",
              chat_id: "Chat_A",
              status: "processing",
              claim_version: 1,
              attempts: 0,
            },
          ],
          error: null,
        };
      },
      async releaseClaimedAlert() {
        return { success: true, error: null };
      },
      async markAlertDelivered() {
        return { success: true, error: null };
      },
      async markAlertFailed() {
        return { success: true, error: null };
      },
    };

    // Before dispatch, user relinks to Chat_B
    currentChat = "Chat_B";

    await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: "addr-1",
        newActivities: [makeActivity("act-relink")],
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: async (_, cfg) => {
          sentChats.push(cfg.chatId);
          return { ok: true };
        },
      },
    );

    expect(sentChats).toEqual(["Chat_B"]);
    expect(sentChats).not.toContain("Chat_A");
  });

  it("defers claimed alerts and releases them if user unlinks right before dispatch", async () => {
    const releasedIds: string[] = [];
    let firstCall = true;

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat() {
        if (firstCall) {
          firstCall = false;
          return { chatId: "Chat_A", error: null };
        }
        // Second call (verification before send): user unlinked!
        return { chatId: null, error: null };
      },
      async enqueuePendingAlerts(records) {
        return { count: records.length, error: null };
      },
      async claimPendingAlerts(userId, walletId) {
        return {
          records: [
            {
              user_id: userId,
              wallet_id: walletId,
              activity_id: "act-unlinked-race",
              chat_id: "Chat_A",
              status: "processing",
              claim_version: 1,
              attempts: 0,
            },
          ],
          error: null,
        };
      },
      async releaseClaimedAlert(id) {
        releasedIds.push(id);
        return { success: true, error: null };
      },
      async markAlertDelivered() {
        return { success: true, error: null };
      },
      async markAlertFailed() {
        return { success: true, error: null };
      },
    };

    const sendMock = vi.fn();

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: "addr-1",
        newActivities: [makeActivity("act-unlinked-race")],
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: sendMock,
      },
    );

    expect(res.skipped).toBe(true);
    expect(res.reason).toBe("user_unlinked_during_processing");
    expect(releasedIds).toEqual(["act-unlinked-race"]);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("reconciles orphan activities on a later zero-new-activity sync and delivers them", async () => {
    const sentDispatches: string[] = [];
    let orphanReconciled = false;

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat() {
        return { chatId: "chat-active", error: null };
      },
      async enqueuePendingAlerts() {
        return { count: 0, error: null };
      },
      async reconcileOrphanActivities() {
        orphanReconciled = true;
        return { reconciledCount: 1, error: null };
      },
      async claimPendingAlerts(userId, walletId) {
        if (!orphanReconciled) return { records: [], error: null };
        return {
          records: [
            {
              user_id: userId,
              wallet_id: walletId,
              activity_id: "act-orphan-recovered",
              chat_id: "chat-active",
              status: "processing",
              claim_version: 1,
              attempts: 0,
            },
          ],
          error: null,
        };
      },
      async getActivityDetailsForAlerts(activityIds) {
        return {
          activities: [makeActivity(activityIds[0]!)],
          error: null,
        };
      },
      async releaseClaimedAlert() {
        return { success: true, error: null };
      },
      async markAlertDelivered(activityId) {
        sentDispatches.push(activityId);
        return { success: true, error: null };
      },
      async markAlertFailed() {
        return { success: true, error: null };
      },
    };

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: "addr-1",
        newActivities: [], // ZERO new activities discovered on-chain!
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: async () => ({ ok: true }),
      },
    );

    expect(res.enqueued).toBe(1); // 1 orphan reconciled into outbox
    expect(res.sent).toBe(1);
    expect(sentDispatches).toEqual(["act-orphan-recovered"]);
  });

  it("fences state mutations: stale worker with older claim_version cannot mark delivered or increment attempts", async () => {
    let deliveredCalled = false;

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat() {
        return { chatId: "chat-active", error: null };
      },
      async enqueuePendingAlerts() {
        return { count: 0, error: null };
      },
      async claimPendingAlerts(userId, walletId) {
        return {
          records: [
            {
              user_id: userId,
              wallet_id: walletId,
              activity_id: "act-stale",
              chat_id: "chat-active",
              status: "processing",
              claim_version: 1, // Worker 1 claims version 1
              attempts: 0,
            },
          ],
          error: null,
        };
      },
      async releaseClaimedAlert() {
        return { success: false, error: "stale_fencing_token" };
      },
      async markAlertDelivered(_activityId, claimVersion) {
        deliveredCalled = true;
        // Simulate database check: Worker 2 already reclaimed it with claim_version 2!
        if (claimVersion === 1) {
          // Version 1 is STALE! Reject mutation!
          return { success: false, error: "claim_version_mismatch" };
        }
        return { success: true, error: null };
      },
      async markAlertFailed() {
        return { success: false, error: "claim_version_mismatch" };
      },
    };

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: "addr-1",
        newActivities: [makeActivity("act-stale")],
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: async () => ({ ok: true }),
      },
    );

    expect(deliveredCalled).toBe(true);
    // Since markAlertDelivered was rejected by fencing token, sent count is 0
    expect(res.sent).toBe(0);
  });

  it("fails closed when claim RPC fails: does not dispatch and does not invoke legacy unfenced claim", async () => {
    const sendMock = vi.fn();

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat() {
        return { chatId: "chat-active", error: null };
      },
      async enqueuePendingAlerts() {
        return { count: 0, error: null };
      },
      async claimPendingAlerts() {
        // Simulated failure of the fenced claim RPC (e.g. database error or RPC error)
        return { records: [], error: "fenced_claim_rpc_failed" };
      },
      async releaseClaimedAlert() {
        return { success: false, error: null };
      },
      async markAlertDelivered() {
        return { success: false, error: null };
      },
      async markAlertFailed() {
        return { success: false, error: null };
      },
    };

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: "addr-1",
        newActivities: [makeActivity("act-fail-closed")],
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: sendMock,
      },
    );

    // Fails closed: 0 sent, no messages dispatched to Telegram
    expect(res.sent).toBe(0);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("handles Telegram 429 rate limit by releasing claimed alerts and aborting batch", async () => {
    const releasedIds: string[] = [];
    const failedMock = vi.fn();

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat() {
        return { chatId: "chat-429", error: null };
      },
      async enqueuePendingAlerts() {
        return { count: 0, error: null };
      },
      async claimPendingAlerts() {
        return {
          records: [
            {
              activity_id: "act-429-1",
              user_id: "u-1",
              wallet_id: "w-1",
              chat_id: "chat-429",
              status: "processing",
              attempts: 0,
              claim_version: 1,
            },
            {
              activity_id: "act-429-2",
              user_id: "u-1",
              wallet_id: "w-1",
              chat_id: "chat-429",
              status: "processing",
              attempts: 0,
              claim_version: 1,
            },
          ],
          error: null,
        };
      },
      async releaseClaimedAlert(activityId) {
        releasedIds.push(activityId);
        return { success: true, error: null };
      },
      async markAlertDelivered() {
        return { success: true, error: null };
      },
      markAlertFailed: failedMock,
    };

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: "addr-1",
        newActivities: [makeActivity("act-429-1"), makeActivity("act-429-2")],
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: async () => {
          return {
            ok: false,
            kind: "rate_limited",
            error: "Telegram error: Too Many Requests: retry after 9",
            status: 429,
            retryAfterSeconds: 9,
          };
        },
      },
    );

    expect(res.sent).toBe(0);
    // Both the rate-limited item and subsequent items are released back to pending
    expect(releasedIds).toContain("act-429-1");
    expect(releasedIds).toContain("act-429-2");
    // markAlertFailed should NOT be called on rate-limit so attempts are not burned
    expect(failedMock).not.toHaveBeenCalled();
  });

  it("handles HTTP 403 blocked by user by permanently failing the alert", async () => {
    let failedReason = "";
    let failedAttempts = 0;

    const mockDb: TelegramOutboxDb = {
      async getUserLinkedChat() {
        return { chatId: "chat-blocked", error: null };
      },
      async enqueuePendingAlerts() {
        return { count: 0, error: null };
      },
      async claimPendingAlerts() {
        return {
          records: [
            {
              activity_id: "act-blocked-1",
              user_id: "u-1",
              wallet_id: "w-1",
              chat_id: "chat-blocked",
              status: "processing",
              attempts: 0,
              claim_version: 1,
            },
          ],
          error: null,
        };
      },
      async releaseClaimedAlert() {
        return { success: true, error: null };
      },
      async markAlertDelivered() {
        return { success: true, error: null };
      },
      async markAlertFailed(activityId, claimVer, reason, attempts) {
        failedReason = reason;
        failedAttempts = attempts;
        return { success: true, error: null };
      },
    };

    const res = await processOutboxAlerts(
      {
        userId: "u-1",
        walletId: "w-1",
        walletAddress: "addr-1",
        newActivities: [makeActivity("act-blocked-1")],
      },
      {
        db: mockDb,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: async () => {
          return {
            ok: false,
            kind: "blocked_or_deactivated",
            error: "Forbidden: bot was blocked by the user",
            status: 403,
            isBlocked: true,
          };
        },
      },
    );

    expect(res.sent).toBe(0);
    expect(failedReason).toBe("bot_blocked_by_user");
    expect(failedAttempts).toBe(3); // MAX_ALERT_ATTEMPTS
  });

  describe("Telegram Activity ID vs Delivery ID Contract Forensics", () => {
    it("passes activity_id (NOT delivery_id / row id) to markAlertDelivered, markAlertFailed, and releaseClaimedAlert", async () => {
      const deliveryRowId = "delivery-row-uuid-999";
      const activityRowId = "activity-row-uuid-111";
      const receivedDeliveredIds: string[] = [];

      const mockDb: TelegramOutboxDb = {
        async getUserLinkedChat() {
          return { chatId: "chat-valid", error: null };
        },
        async enqueuePendingAlerts() {
          return { count: 0, error: null };
        },
        async claimPendingAlerts(userId, walletId) {
          return {
            records: [
              {
                id: deliveryRowId, // PK of telegram_alert_deliveries
                user_id: userId,
                wallet_id: walletId,
                activity_id: activityRowId, // FK referencing wallet_activity.id
                chat_id: "chat-valid",
                status: "processing",
                claim_version: 1,
                attempts: 0,
              },
            ],
            error: null,
          };
        },
        async releaseClaimedAlert(id) {
          // Must match activity_id strictly, fail if deliveryRowId was mistakenly passed
          return {
            success: id === activityRowId,
            error: id === activityRowId ? null : "id_mismatch",
          };
        },
        async markAlertDelivered(id) {
          receivedDeliveredIds.push(id);
          // Must match activity_id strictly, fail if deliveryRowId was mistakenly passed
          return {
            success: id === activityRowId,
            error: id === activityRowId ? null : "id_mismatch",
          };
        },
        async markAlertFailed(id) {
          return {
            success: id === activityRowId,
            error: id === activityRowId ? null : "id_mismatch",
          };
        },
      };

      const res = await processOutboxAlerts(
        {
          userId: "u-1",
          walletId: "w-1",
          walletAddress: "addr-1",
          newActivities: [makeActivity(activityRowId)],
        },
        {
          db: mockDb,
          readBotToken: () => "123:TOKEN",
          sendTelegramMessage: async () => ({ ok: true }),
        },
      );

      expect(res.sent).toBe(1);
      expect(receivedDeliveredIds).toEqual([activityRowId]);
      expect(receivedDeliveredIds).not.toContain(deliveryRowId);
    });

    it("regression: fails state transition if delivery_id is mistakenly supplied instead of activity_id", async () => {
      const deliveryRowId = "delivery-row-uuid-999";
      const activityRowId = "activity-row-uuid-111";

      // Simulated DB table adhering to migration 0010/0012 where WHERE clause is activity_id = _activity_id
      const tableRecord = {
        id: deliveryRowId,
        activity_id: activityRowId,
        claim_version: 1,
        status: "processing",
      };

      const simulateRpc = (calledId: string, expectedVersion: number) => {
        if (tableRecord.activity_id === calledId && tableRecord.claim_version === expectedVersion) {
          return { success: true, error: null };
        }
        return { success: false, error: null }; // 0 rows updated
      };

      const mockDb: TelegramOutboxDb = {
        getUserLinkedChat: vi.fn(),
        enqueuePendingAlerts: vi.fn(),
        claimPendingAlerts: vi.fn(),
        async releaseClaimedAlert(id, version) {
          return simulateRpc(id, version);
        },
        async markAlertDelivered(id, version) {
          return simulateRpc(id, version);
        },
        async markAlertFailed(id, version) {
          return simulateRpc(id, version);
        },
      };

      // When deliveryRowId is erroneously passed -> fails (0 rows updated)
      const badDelivered = await mockDb.markAlertDelivered(deliveryRowId, 1);
      expect(badDelivered.success).toBe(false);

      const badFailed = await mockDb.markAlertFailed(deliveryRowId, 1, "test_error", 1);
      expect(badFailed.success).toBe(false);

      const badRelease = await mockDb.releaseClaimedAlert(deliveryRowId, 1);
      expect(badRelease.success).toBe(false);

      // When activityRowId is correctly passed -> succeeds
      const goodDelivered = await mockDb.markAlertDelivered(activityRowId, 1);
      expect(goodDelivered.success).toBe(true);

      const goodFailed = await mockDb.markAlertFailed(activityRowId, 1, "test_error", 1);
      expect(goodFailed.success).toBe(true);

      const goodRelease = await mockDb.releaseClaimedAlert(activityRowId, 1);
      expect(goodRelease.success).toBe(true);
    });

    it("createSupabaseOutboxDb maps parameters strictly to _activity_id and _expected_claim_version RPC arguments", async () => {
      const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
      const mockSupabase = {
        rpc: async (fn: string, params: Record<string, unknown>) => {
          rpcCalls.push({ fn, params });
          if (fn === "telegram_mark_alert_delivered") {
            // Verify expected parameter names
            const hasActivityId = typeof params["_activity_id"] === "string";
            const hasExpectedVersion = typeof params["_expected_claim_version"] === "number";
            return { data: hasActivityId && hasExpectedVersion, error: null };
          }
          if (fn === "telegram_mark_alert_failed") {
            const hasActivityId = typeof params["_activity_id"] === "string";
            const hasExpectedVersion = typeof params["_expected_claim_version"] === "number";
            const hasReason = typeof params["_error_reason"] === "string";
            const hasAttempts = typeof params["_attempts"] === "number";
            return {
              data: hasActivityId && hasExpectedVersion && hasReason && hasAttempts,
              error: null,
            };
          }
          if (fn === "telegram_release_claimed_alert") {
            const hasActivityId = typeof params["_activity_id"] === "string";
            const hasExpectedVersion = typeof params["_expected_claim_version"] === "number";
            return { data: hasActivityId && hasExpectedVersion, error: null };
          }
          return { data: null, error: "unknown_rpc" };
        },
        from: () => ({}),
      };

      const db = createSupabaseOutboxDb(mockSupabase);

      const deliveredRes = await db.markAlertDelivered("act-uuid-1", 2);
      expect(deliveredRes.success).toBe(true);
      expect(rpcCalls[0]?.fn).toBe("telegram_mark_alert_delivered");
      expect(rpcCalls[0]?.params).toEqual({
        _activity_id: "act-uuid-1",
        _expected_claim_version: 2,
      });

      const failedRes = await db.markAlertFailed("act-uuid-1", 2, "rate_limited", 1);
      expect(failedRes.success).toBe(true);
      expect(rpcCalls[1]?.fn).toBe("telegram_mark_alert_failed");
      expect(rpcCalls[1]?.params).toEqual({
        _activity_id: "act-uuid-1",
        _expected_claim_version: 2,
        _error_reason: "rate_limited",
        _attempts: 1,
      });

      const releaseRes = await db.releaseClaimedAlert("act-uuid-1", 2);
      expect(releaseRes.success).toBe(true);
      expect(rpcCalls[2]?.fn).toBe("telegram_release_claimed_alert");
      expect(rpcCalls[2]?.params).toEqual({
        _activity_id: "act-uuid-1",
        _expected_claim_version: 2,
      });
    });

    it("attaches read-only forensics and chart links when token mint is present", async () => {
      const tradedMint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
      const activityWithToken: AlertActivityItem = {
        ...makeActivity("act-forensics-1"),
        token_mint: tradedMint,
        swap_direction: "buy",
      };

      const mockDb: TelegramOutboxDb = {
        getUserLinkedChat: async () => ({ chatId: "998877", error: null }),
        enqueuePendingAlerts: async () => ({ count: 1, error: null }),
        claimPendingAlerts: async () => ({
          records: [
            {
              activity_id: "act-forensics-1",
              user_id: "u-forensics",
              wallet_id: "w-forensics",
              chat_id: "998877",
              status: "processing",
              attempts: 0,
              claim_version: 1,
            },
          ],
          error: null,
        }),
        releaseClaimedAlert: async () => ({ success: true, error: null }),
        markAlertDelivered: async () => ({ success: true, error: null }),
        markAlertFailed: async () => ({ success: true, error: null }),
      };

      let capturedOptions: any = null;
      const res = await processOutboxAlerts(
        {
          userId: "u-forensics",
          walletId: "w-forensics",
          walletAddress: "addr-forensics",
          newActivities: [activityWithToken],
        },
        {
          db: mockDb,
          readBotToken: () => "123:TOKEN",
          sendTelegramMessage: async (_text, _cfg, _fetch, options) => {
            capturedOptions = options;
            return { ok: true };
          },
        },
      );

      expect(res.sent).toBe(1);
      expect(capturedOptions?.reply_markup).toBeDefined();
      expect(capturedOptions?.reply_markup.inline_keyboard).toEqual([
        [
          {
            text: "Solscan Tx",
            url: `https://solscan.io/tx/${VALID_SIG}`,
          },
          {
            text: "DexScreener",
            url: `https://dexscreener.com/solana/${tradedMint}`,
          },
          {
            text: "⚡ Fast Buy",
            url: `https://jup.ag/swap/SOL-${tradedMint}`,
          },
        ],
        [{ text: "📋 Copy CA", copy_text: { text: tradedMint } }],
        [{ text: "🔕 Mute Token 24h", callback_data: `mute:${tradedMint}` }],
      ]);
    });
  });
});

describe("Telegram zero-noise delivery gate", () => {
  it("does not enqueue observed-only activity", async () => {
    const enqueue = vi.fn(async (_records: AlertDeliveryRecord[]) => ({
      count: _records.length,
      error: null,
    }));
    const send = vi.fn(async () => ({ ok: true as const }));
    const db: TelegramOutboxDb = {
      getUserLinkedChat: async () => ({ chatId: "900100200", error: null }),
      enqueuePendingAlerts: enqueue,
      claimPendingAlerts: async () => ({ records: [], error: null }),
      releaseClaimedAlert: async () => ({ success: true, error: null }),
      markAlertDelivered: async () => ({ success: true, error: null }),
      markAlertFailed: async () => ({ success: true, error: null }),
    };

    const result = await processOutboxAlerts(
      {
        userId: "u-noise",
        walletId: "w-noise",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        newActivities: [
          {
            ...makeActivity("observed-only"),
            involvement: "OBSERVED_ONLY",
            is_signer: false,
            is_fee_payer: false,
            wallet_fee_lamports: 0,
          },
        ],
      },
      {
        db,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: send,
      },
    );

    expect(result.enqueued).toBe(0);
    expect(result.sent).toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("terminates an already-claimed unsigned dusting alert without a send", async () => {
    const markDelivered = vi.fn(async () => ({ success: true, error: null }));
    const send = vi.fn(async () => ({ ok: true as const }));
    const db: TelegramOutboxDb = {
      getUserLinkedChat: async () => ({ chatId: "900100200", error: null }),
      enqueuePendingAlerts: async () => ({ count: 0, error: null }),
      claimPendingAlerts: async () => ({
        records: [
          {
            activity_id: "dust",
            user_id: "u-noise",
            wallet_id: "w-noise",
            chat_id: "900100200",
            status: "processing",
            attempts: 0,
            claim_version: 1,
          },
        ],
        error: null,
      }),
      releaseClaimedAlert: async () => ({ success: true, error: null }),
      markAlertDelivered: markDelivered,
      markAlertFailed: async () => ({ success: true, error: null }),
      getActivityDetailsForAlerts: async () => ({
        activities: [
          {
            ...makeActivity("dust"),
            is_signer: false,
            intelligence: {
              aml: {
                score: 15,
                level: "medium",
                signals: [{ code: "DUSTING_INBOUND_MICRO_SOL", severity: "medium" }],
              },
            },
          },
        ],
        error: null,
      }),
    };

    const result = await processOutboxAlerts(
      {
        userId: "u-noise",
        walletId: "w-noise",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
      },
      {
        db,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: send,
      },
    );

    expect(result.sent).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(markDelivered).toHaveBeenCalledWith("dust", 1);
  });

  it("delivers an observed-only AML warning instead of hiding it as noise", async () => {
    const send = vi.fn(
      async (
        _text: string,
        _config: TelegramConfig,
        _fetchFn?: typeof fetch,
        _options?: unknown,
      ) => ({ ok: true as const }),
    );
    const activity: AlertActivityItem = {
      ...makeActivity("sanctioned-observation"),
      involvement: "OBSERVED_ONLY",
      is_signer: false,
      wallet_fee_lamports: 0,
      intelligence: {
        aml: {
          score: 100,
          level: "critical",
          sanctioned_counterparties: [
            {
              address: "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi",
              entityName: "OFAC Match",
            },
          ],
          signals: [{ code: "OFAC_COUNTERPARTY", severity: "critical", label: "OFAC match" }],
        },
      },
    };
    const db: TelegramOutboxDb = {
      getUserLinkedChat: async () => ({ chatId: "900100200", error: null }),
      enqueuePendingAlerts: async (records) => ({ count: records.length, error: null }),
      claimPendingAlerts: async () => ({
        records: [
          {
            activity_id: activity.id,
            user_id: "u-noise",
            wallet_id: "w-noise",
            chat_id: "900100200",
            status: "processing",
            attempts: 0,
            claim_version: 1,
          },
        ],
        error: null,
      }),
      releaseClaimedAlert: async () => ({ success: true, error: null }),
      markAlertDelivered: async () => ({ success: true, error: null }),
      markAlertFailed: async () => ({ success: true, error: null }),
    };

    const result = await processOutboxAlerts(
      {
        userId: "u-noise",
        walletId: "w-noise",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        newActivities: [activity],
      },
      {
        db,
        readBotToken: () => "123:TOKEN",
        sendTelegramMessage: send,
      },
    );

    expect(result.sent).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toContain("[SCAM / AML WARNING]");
  });
});

describe("processOutboxAlerts token market enrichment", () => {
  it("resolves the symbol and USD price so the alert matches the dashboard row", async () => {
    const mint = "7YC2VCbnqRVR5RUVEj9RQ73jZEfV7ybNeysytAepump";
    const activity: AlertActivityItem = {
      ...makeActivity("act-enriched", VALID_SIG),
      classification: "swap",
      swap_direction: "buy",
      token_mint: mint,
      token_symbol: "Pump.fun",
      token_amount_ui: 213944.0224,
      sol_delta_lamports: "-500010000",
      token_deltas: [
        {
          mint: "So11111111111111111111111111111111111111112",
          amountDelta: "-500000000",
          decimals: 9,
          uiAmountDelta: -0.5,
        },
        {
          mint,
          amountDelta: "213944022400",
          decimals: 6,
          uiAmountDelta: 213944.0224,
        },
      ],
      involvement: "OBSERVED_ONLY",
      is_signer: false,
      is_fee_payer: false,
      wallet_fee_lamports: 0,
      network_fee_lamports: 5923,
      block_time: "2026-11-27T13:38:44.000Z",
    };

    const sentTexts: string[] = [];
    const db: TelegramOutboxDb = {
      getUserLinkedChat: async () => ({ chatId: "900100200", error: null }),
      enqueuePendingAlerts: async (records) => ({ count: records.length, error: null }),
      claimPendingAlerts: async () => ({
        records: [
          {
            activity_id: activity.id,
            user_id: "u-market",
            wallet_id: "wallet-111",
            chat_id: "900100200",
            status: "processing",
            attempts: 0,
            claim_version: 1,
          },
        ],
        error: null,
      }),
      releaseClaimedAlert: async () => ({ success: true, error: null }),
      markAlertDelivered: async () => ({ success: true, error: null }),
      markAlertFailed: async () => ({ success: true, error: null }),
    };

    const resolveTokenMarket = vi.fn(async () => ({
      [mint]: { symbol: "WINSTON", priceUsd: 0.00017165, marketCapUsd: 1_240_000 },
    }));

    const result = await processOutboxAlerts(
      {
        userId: "u-market",
        walletId: "wallet-111",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        walletLabel: "Decu",
        newActivities: [activity],
      },
      {
        db,
        readBotToken: () => "123:TOKEN",
        resolveTokenMarket,
        sendTelegramMessage: async (text) => {
          sentTexts.push(text);
          return { ok: true };
        },
      },
    );

    expect(resolveTokenMarket).toHaveBeenCalledWith([mint]);
    expect(result.sent).toBe(1);
    expect(sentTexts[0]).toContain("$WINSTON");
    expect(sentTexts[0]).toContain("0.5 SOL → 213.9K WINSTON");
    expect(sentTexts[0]).toContain("≈$36.72");
    // Contract address + market cap travel with the alert for instant copy.
    expect(sentTexts[0]).toContain(`CA: ${mint}`);
    expect(sentTexts[0]).toContain("MC $1.24M");
  });

  it("still delivers when market enrichment fails", async () => {
    const sentTexts: string[] = [];
    const activity: AlertActivityItem = {
      ...makeActivity("act-enrich-failure", VALID_SIG),
      classification: "swap",
      swap_direction: "buy",
      token_mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    };

    const db: TelegramOutboxDb = {
      getUserLinkedChat: async () => ({ chatId: "900100200", error: null }),
      enqueuePendingAlerts: async (records) => ({ count: records.length, error: null }),
      claimPendingAlerts: async () => ({
        records: [
          {
            activity_id: activity.id,
            user_id: "u-market",
            wallet_id: "wallet-111",
            chat_id: "900100200",
            status: "processing",
            attempts: 0,
            claim_version: 1,
          },
        ],
        error: null,
      }),
      releaseClaimedAlert: async () => ({ success: true, error: null }),
      markAlertDelivered: async () => ({ success: true, error: null }),
      markAlertFailed: async () => ({ success: true, error: null }),
    };

    const result = await processOutboxAlerts(
      {
        userId: "u-market",
        walletId: "wallet-111",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        newActivities: [activity],
      },
      {
        db,
        readBotToken: () => "123:TOKEN",
        resolveTokenMarket: async () => {
          throw new Error("dexscreener_unavailable");
        },
        sendTelegramMessage: async (text) => {
          sentTexts.push(text);
          return { ok: true };
        },
      },
    );

    expect(result.sent).toBe(1);
    expect(sentTexts[0]).toContain("🟢 BUY");
  });
});

describe("processOutboxAlerts signal filters and DCA folding", () => {
  const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const FILTER_PREFS = {
    ...DEFAULT_TRACKING_ALERT_PREFERENCES,
    minTradeUsd: 100,
    minTradeSol: 0.25,
    alertActionTypes: "both" as const,
    marketCapFilter: "any" as const,
    confluenceOnly: false,
    alertOnTransfers: false,
    dcaCooldownSeconds: 0,
  };

  function filterDb(records: AlertDeliveryRecord[], delivered: string[]) {
    return {
      getUserLinkedChat: async () => ({ chatId: "998877", error: null }),
      getUserAlertPreferences: async () => FILTER_PREFS,
      getAlertFilterState: async () => ({ mutedMints: new Set<string>(), walletMinTradeUsd: null }),
      enqueuePendingAlerts: async (rows: AlertDeliveryRecord[]) => {
        records.push(...rows);
        return { count: rows.length, error: null };
      },
      claimPendingAlerts: async () => {
        const claimed = records.filter((r) => r.status === "pending");
        for (const record of claimed) {
          record.status = "processing";
          record.claim_version = 1;
        }
        return { records: claimed, error: null };
      },
      releaseClaimedAlert: async () => ({ success: true, error: null }),
      markAlertDelivered: async (activityId: string) => {
        delivered.push(activityId);
        return { success: true, error: null };
      },
      markAlertFailed: async () => ({ success: true, error: null }),
    };
  }

  it("suppresses sub-$100 swaps and plain transfers when preferences are durable", async () => {
    const lowValueSwap: AlertActivityItem = {
      ...makeActivity("low-swap"),
      classification: "swap",
      swap_direction: "buy",
      token_mint: MINT,
      token_amount_ui: 50,
    };
    const transfer: AlertActivityItem = {
      ...makeActivity("transfer-1"),
      classification: "transfer",
      token_mint: MINT,
    };

    const records: AlertDeliveryRecord[] = [];
    const delivered: string[] = [];
    let sends = 0;

    const res = await processOutboxAlerts(
      {
        userId: "u-filter",
        walletId: "wallet-111",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        newActivities: [lowValueSwap, transfer],
      },
      {
        db: filterDb(records, delivered),
        readBotToken: () => "123:TOKEN",
        resolveTokenMarket: async () => ({ [MINT]: { priceUsd: 1, symbol: "TEST" } }),
        sendTelegramMessage: async () => {
          sends += 1;
          return { ok: true, messageId: 7 };
        },
      },
    );

    expect(res.enqueued).toBe(2);
    expect(res.sent).toBe(0);
    expect(sends).toBe(0);
    expect(delivered.sort()).toEqual(["low-swap", "transfer-1"]);
  });

  it("edits the previous message for a second DCA leg instead of sending again", async () => {
    const buy = (id: string): AlertActivityItem => ({
      ...makeActivity(id),
      classification: "swap",
      swap_direction: "buy",
      token_mint: MINT,
      token_amount_ui: 500,
    });

    const records: AlertDeliveryRecord[] = [];
    const delivered: string[] = [];
    const sentTexts: string[] = [];
    const editedTexts: string[] = [];
    const coalesced = new Map<string, { messageId: number; text: string; updatedAtMs: number }>();

    const db: TelegramOutboxDb = {
      ...filterDb(records, delivered),
      getUserAlertPreferences: async () => ({ ...FILTER_PREFS, dcaCooldownSeconds: 180 }),
      getCoalescedAlert: async (key) => {
        const cacheKey = JSON.stringify(key);
        return coalesced.get(cacheKey) ?? null;
      },
      recordCoalescedAlert: async (key, messageId, text) => {
        coalesced.set(JSON.stringify(key), { messageId, text, updatedAtMs: Date.now() });
      },
    };

    const res = await processOutboxAlerts(
      {
        userId: "u-dca",
        walletId: "wallet-111",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        newActivities: [buy("dca-1"), buy("dca-2")],
      },
      {
        db,
        readBotToken: () => "123:TOKEN",
        resolveTokenMarket: async () => ({ [MINT]: { priceUsd: 1, symbol: "TEST" } }),
        sendTelegramMessage: async (text) => {
          sentTexts.push(text);
          return { ok: true, messageId: 42 };
        },
        editTelegramMessage: async (text, _cfg, messageId) => {
          editedTexts.push(text);
          expect(messageId).toBe(42);
          return { ok: true, messageId };
        },
      },
      { maxConcurrency: 1 },
    );

    expect(res.sent).toBe(2);
    expect(sentTexts).toHaveLength(1);
    expect(editedTexts).toHaveLength(1);
    expect(editedTexts[0]).toContain("➕");
    expect(delivered.sort()).toEqual(["dca-1", "dca-2"]);
  });
});
