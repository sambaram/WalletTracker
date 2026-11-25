import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildTelegramAlertKeyboard } from "@/lib/telegram-alert";
import { parseTelegramActionUpdate } from "@/lib/telegram-link-webhook";
import {
  _resetTelegramOutboxRateLimitState,
  processOutboxAlerts,
  type AlertDeliveryRecord,
  type TelegramOutboxDb,
} from "@/lib/telegram-outbox.server";
import { classifyPublicAlert, dispatchPublicChannelAlerts } from "@/lib/telegram-public.server";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const SIGNATURE =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc";

function makeActivity(id: string) {
  return {
    id,
    wallet_id: "wallet-1",
    signature: SIGNATURE,
    status: "success",
    classification: "swap",
    wallet_address: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
    wallet_label: "Alpha",
    token_mint: MINT,
    swap_direction: "buy" as const,
  };
}

function createBatchDb(records: AlertDeliveryRecord[]) {
  return {
    getUserLinkedChat: async () => ({ chatId: "900100200", error: null }),
    enqueuePendingAlerts: async (items: AlertDeliveryRecord[]) => ({
      count: items.length,
      error: null,
    }),
    claimPendingAlerts: async () => ({ records, error: null }),
    releaseClaimedAlert: async () => ({ success: true, error: null }),
    markAlertDelivered: async () => ({ success: true, error: null }),
    markAlertFailed: async () => ({ success: true, error: null }),
  } satisfies TelegramOutboxDb;
}

describe("Telegram final sprint", () => {
  beforeEach(() => {
    _resetTelegramOutboxRateLimitState();
  });

  it("rejects legacy execution commands and callback actions", () => {
    const parsed = parseTelegramActionUpdate({
      update_id: 1,
      message: {
        text: `/legacy ${MINT} 1.5`,
        chat: { id: 12345, type: "private" },
        from: { id: 12345, is_bot: false },
      },
    });
    expect(parsed.kind).toBe("ignored");

    expect(
      parseTelegramActionUpdate({
        update_id: 2,
        callback_query: {
          id: "cb-legacy",
          data: "legacy:action",
          message: { chat: { id: 12345 } },
        },
      }),
    ).toEqual({ kind: "ignored", reason: "callback actions are disabled" });
  });

  it("uses read-only forensics and chart links with no callbacks", () => {
    const keyboard = buildTelegramAlertKeyboard({
      tokenMint: MINT,
      signature: SIGNATURE,
      walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
    });
    expect(keyboard).toBeDefined();

    const callbacks = keyboard!.inline_keyboard.flatMap((row) =>
      row.flatMap((button) => ("callback_data" in button ? [String(button.callback_data)] : [])),
    );
    expect(callbacks).toEqual([]);
    expect(keyboard!.inline_keyboard[0]).toEqual([
      {
        text: "Inspect Forensics",
        url: "https://cadelyt.com/wallet-intelligence?wallet=A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
      },
      {
        text: "Solscan Tx",
        url: `https://solscan.io/tx/${SIGNATURE}`,
      },
    ]);
    expect(keyboard!.inline_keyboard[1]).toEqual([
      {
        text: "DexScreener",
        url: `https://dexscreener.com/solana/${MINT}`,
      },
    ]);
  });

  it("dispatches a 50-alert batch concurrently while respecting the concurrency bound", async () => {
    const records: AlertDeliveryRecord[] = Array.from({ length: 50 }, (_, index) => ({
      activity_id: `activity-${index}`,
      user_id: "user-1",
      wallet_id: "wallet-1",
      chat_id: "900100200",
      status: "processing",
      attempts: 0,
      claim_version: 1,
    }));
    const activities = records.map((record) => makeActivity(record.activity_id));
    let activeSends = 0;
    let peakConcurrency = 0;

    const result = await processOutboxAlerts(
      {
        userId: "user-1",
        walletId: "wallet-1",
        walletAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        newActivities: activities,
      },
      {
        db: createBatchDb(records),
        readBotToken: () => "123456:TOKEN",
        sendTelegramMessage: async () => {
          activeSends++;
          peakConcurrency = Math.max(peakConcurrency, activeSends);
          await new Promise((resolve) => setTimeout(resolve, 1));
          activeSends--;
          return { ok: true };
        },
      },
      {
        claimLimit: 50,
        maxConcurrency: 10,
        maxSendsPerSecond: 10_000,
        chatMinIntervalMs: 0,
        sleep: async () => undefined,
      },
    );

    expect(result.sent).toBe(50);
    expect(peakConcurrency).toBeGreaterThan(1);
    expect(peakConcurrency).toBeLessThanOrEqual(10);
  });

  it("suppresses additional sends while a Telegram 429 chat cooldown is active", async () => {
    const record: AlertDeliveryRecord = {
      activity_id: "rate-limited-activity",
      user_id: "user-1",
      wallet_id: "wallet-1",
      chat_id: "900100200",
      status: "processing",
      attempts: 0,
      claim_version: 1,
    };
    const db = createBatchDb([record]);
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false as const,
        kind: "rate_limited" as const,
        status: 429,
        retryAfterSeconds: 9,
        error: "Too Many Requests",
      })
      .mockResolvedValue({ ok: true as const });

    const first = await processOutboxAlerts(
      {
        userId: "user-1",
        walletId: "wallet-1",
        walletAddress: "addr-1",
        newActivities: [makeActivity(record.activity_id)],
      },
      {
        db,
        readBotToken: () => "123456:TOKEN",
        sendTelegramMessage: send,
      },
      { maxConcurrency: 1, chatMinIntervalMs: 0 },
    );

    expect(first.reason).toBe("telegram_rate_limited");
    expect(first.cooldownSeconds).toBe(9);
    expect(send).toHaveBeenCalledTimes(1);

    const second = await processOutboxAlerts(
      {
        userId: "user-1",
        walletId: "wallet-1",
        walletAddress: "addr-1",
        newActivities: [makeActivity(record.activity_id)],
      },
      {
        db,
        readBotToken: () => "123456:TOKEN",
        sendTelegramMessage: send,
      },
      { maxConcurrency: 1, chatMinIntervalMs: 0 },
    );

    expect(second.reason).toBe("telegram_cooldown");
    expect(second.cooldownSeconds).toBeGreaterThan(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("dispatches an eligible whale signal to the public channel with three action buttons", async () => {
    const activity = {
      ...makeActivity("public-whale-1"),
      token_deltas: [
        {
          mint: MINT,
          amountDelta: "2500000000000",
          decimals: 6,
          uiAmountDelta: 2_500_000,
        },
      ],
      sol_delta_lamports: `-${6n * 1_000_000_000n}`,
    };

    expect(classifyPublicAlert(activity)).toMatchObject({
      kind: "whale",
      tokenMint: MINT,
      solMoved: 6,
    });

    const send = vi.fn().mockResolvedValue({ ok: true as const });
    const result = await dispatchPublicChannelAlerts([activity], {
      readChannelId: () => "-1001234567890",
      readBotToken: () => "123456:TOKEN",
      sendTelegramMessage: send,
    });

    expect(result).toEqual({ eligible: 1, sent: 1, skipped: false });
    expect(send).toHaveBeenCalledTimes(1);
    const [, config, , options] = send.mock.calls[0]!;
    expect(config).toMatchObject({ chatId: "-1001234567890" });
    expect(options?.reply_markup?.inline_keyboard[0]).toEqual([
      {
        text: "Inspect Forensics",
        url: `https://cadelyt.com/wallet-intelligence?wallet=${encodeURIComponent(activity.wallet_address)}`,
      },
      {
        text: "Solscan Tx",
        url: `https://solscan.io/tx/${SIGNATURE}`,
      },
    ]);
    expect(options?.reply_markup?.inline_keyboard[1]).toEqual([
      {
        text: "DexScreener",
        url: `https://dexscreener.com/solana/${MINT}`,
      },
    ]);
  });

  it("runs public-channel dispatch automatically from the ingestion outbox path", async () => {
    const publicSend = vi.fn().mockResolvedValue({ ok: true as const });
    const activity = {
      ...makeActivity("public-auto-1"),
      token_deltas: [
        {
          mint: MINT,
          amountDelta: "9000000000",
          decimals: 6,
          uiAmountDelta: 9_000,
        },
      ],
      sol_delta_lamports: `-${7n * 1_000_000_000n}`,
    };

    const result = await processOutboxAlerts(
      {
        userId: "user-1",
        walletId: "wallet-1",
        walletAddress: activity.wallet_address,
        newActivities: [activity],
      },
      {
        db: createBatchDb([]),
        readBotToken: () => "123456:TOKEN",
        publicChannelServices: {
          readChannelId: () => "-1001234567890",
          readBotToken: () => "123456:TOKEN",
          sendTelegramMessage: publicSend,
        },
      },
      { maxConcurrency: 1, chatMinIntervalMs: 0 },
    );

    expect(result.publicAlertsSent).toBe(1);
    expect(publicSend).toHaveBeenCalledTimes(1);
  });

  it("uses a strict 5 SOL threshold and sends compact SOL flow without float artifacts", async () => {
    const activity = {
      ...makeActivity("public-threshold"),
      token_deltas: [
        {
          mint: MINT,
          amountDelta: "1000000",
          decimals: 6,
          uiAmountDelta: 1,
        },
      ],
      sol_delta_lamports: `-${5n * 1_000_000_000n}`,
    };

    expect(classifyPublicAlert(activity)?.kind).toBe("accumulation");
    const send = vi.fn().mockResolvedValue({ ok: true as const });
    await dispatchPublicChannelAlerts([activity], {
      readChannelId: () => "-1001234567890",
      readBotToken: () => "123456:TOKEN",
      sendTelegramMessage: send,
    });
    expect(send.mock.calls[0]?.[0]).toContain("<b>SOL Flow:</b> 5 SOL");
  });
});
