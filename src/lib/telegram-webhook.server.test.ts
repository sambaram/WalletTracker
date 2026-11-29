import { describe, expect, it, vi } from "vitest";
import {
  executeTelegramAlertCallback,
  formatTelegramHelpMessage,
  formatTelegramStatusMessage,
  handleTelegramWebhookRequest,
  resolveTelegramAirdropActivity,
  resolveTelegramLinkedStatus,
} from "./telegram-webhook.server";
import { calculateAirdropSeasonOnePoints, formatTelegramAirdropPoints } from "./telegram-points";
import type { TelegramLinkingDb } from "./telegram-link.server";

const VALID_TOKEN = "e".repeat(64);
const SECRET = "super_secure_webhook_secret_123";

function createValidWebhookRequest(body: unknown, secret: string | null = SECRET): Request {
  const headers = new Headers({
    "content-type": "application/json",
  });
  if (secret) {
    headers.set("X-Telegram-Bot-Api-Secret-Token", secret);
  }
  return new Request("https://cadelyt.local/api/telegram-webhook", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("Telegram Webhook Route Handler", () => {
  it("formats clean help and status messages without execution actions", () => {
    const help = formatTelegramHelpMessage();
    expect(help).toContain("CADELYT Wallet Intelligence &amp; Security");
    expect(help).toContain("/status");
    expect(help).toContain("/link");
    expect(help).toContain("Solscan");
    expect(help).toContain("Mute Token 24h");
    expect(help).not.toContain("Inspect Forensics");
    expect(help).not.toMatch(/snip|swap|jup\.ag|1-click execution/i);

    const linked = formatTelegramStatusMessage({ linked: true });
    expect(linked).toContain("Linked and receiving alerts");
    expect(linked).toContain("Zero-Noise filter:</b> Enabled");
    expect(linked).toContain("AML / Scam screening:</b> Enabled");
    expect(linked).not.toMatch(/snip|swap|jup\.ag|1-click execution/i);

    const unlinked = formatTelegramStatusMessage({ linked: false });
    expect(unlinked).toContain("Not linked");
    expect(unlinked).toContain("/link");
  });

  it("resolves /status linkage safely", async () => {
    const linked = await resolveTelegramLinkedStatus("778899", {
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => ({ data: { user_id: "user-1" } }),
                };
              },
            };
          },
        };
      },
    } as never);
    expect(linked).toBe(true);

    const unlinked = await resolveTelegramLinkedStatus("778899", {
      from() {
        throw new Error("db down");
      },
    } as never);
    expect(unlinked).toBe(false);
  });

  it("rejects non-POST requests with 405 Method Not Allowed", async () => {
    const req = new Request("https://cadelyt.local/api/telegram-webhook", {
      method: "GET",
    });
    const res = await handleTelegramWebhookRequest(req);
    expect(res.status).toBe(405);
  });

  it("fails closed with 500 when TELEGRAM_WEBHOOK_SECRET is not configured", async () => {
    const orig = process.env["TELEGRAM_WEBHOOK_SECRET"];
    delete process.env["TELEGRAM_WEBHOOK_SECRET"];
    try {
      const req = createValidWebhookRequest({ update_id: 1 });
      const res = await handleTelegramWebhookRequest(req);
      expect(res.status).toBe(500);
      const data = await res.json();
      expect(data.error).toBe("Server configuration error");
    } finally {
      process.env["TELEGRAM_WEBHOOK_SECRET"] = orig;
    }
  });

  it("rejects requests with wrong or missing webhook secret header with 401 Unauthorized", async () => {
    process.env["TELEGRAM_WEBHOOK_SECRET"] = SECRET;

    // Missing header
    const req1 = createValidWebhookRequest({ update_id: 1 }, null);
    const res1 = await handleTelegramWebhookRequest(req1);
    expect(res1.status).toBe(401);

    // Wrong header
    const req2 = createValidWebhookRequest({ update_id: 1 }, "wrong-secret");
    const res2 = await handleTelegramWebhookRequest(req2);
    expect(res2.status).toBe(401);
  });

  it("safely ignores non-linking updates with 200 OK (e.g. channel chat or normal message)", async () => {
    process.env["TELEGRAM_WEBHOOK_SECRET"] = SECRET;

    const req = createValidWebhookRequest({
      update_id: 123,
      message: {
        text: "hello world",
        chat: { id: 111, type: "private" },
        from: { id: 111, is_bot: false },
      },
    });

    const res = await handleTelegramWebhookRequest(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.status).toBe("ignored");
  });

  it("processes valid /start <token> and durably links account", async () => {
    process.env["TELEGRAM_WEBHOOK_SECRET"] = SECRET;

    let consumedHash = "";
    let boundChatId = "";

    const mockDb: TelegramLinkingDb = {
      async insertTokenHash() {
        return { error: null };
      },
      async consumeAndLink(params) {
        consumedHash = params.tokenHash;
        boundChatId = params.chatId;
        return {
          data: {
            ok: true,
            user_id: "user-target-777",
            chat_id: params.chatId,
            already_linked: false,
          },
          error: null,
        };
      },
      async getLinkByUserId() {
        return { data: null, error: null };
      },
      async revokeTokensForUser() {
        return { error: null };
      },
    };

    const req = createValidWebhookRequest(
      {
        update_id: 999,
        message: {
          text: `/start ${VALID_TOKEN}`,
          chat: { id: 555888, type: "private" },
          from: { id: 555888, is_bot: false },
        },
      },
      SECRET,
    );

    const res = await handleTelegramWebhookRequest(req, mockDb);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.linked).toBe(true);

    expect(consumedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(boundChatId).toBe("555888");
  });

  it("returns 200 OK with linked: false on consumed or expired token", async () => {
    process.env["TELEGRAM_WEBHOOK_SECRET"] = SECRET;

    const mockDb: TelegramLinkingDb = {
      async insertTokenHash() {
        return { error: null };
      },
      async consumeAndLink() {
        return {
          data: {
            ok: false,
            code: "token_not_found_or_consumed",
            error: "Token is invalid, expired, or already consumed.",
          },
          error: null,
        };
      },
      async getLinkByUserId() {
        return { data: null, error: null };
      },
      async revokeTokensForUser() {
        return { error: null };
      },
    };

    const req = createValidWebhookRequest(
      {
        update_id: 1000,
        message: {
          text: `/start ${VALID_TOKEN}`,
          chat: { id: 555888, type: "private" },
          from: { id: 555888, is_bot: false },
        },
      },
      SECRET,
    );

    const res = await handleTelegramWebhookRequest(req, mockDb);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.linked).toBe(false);
    expect(data.code).toBe("token_not_found_or_consumed");
  });

  it("returns 500 Internal Server Error when database fails during linking, enabling Telegram retry", async () => {
    process.env["TELEGRAM_WEBHOOK_SECRET"] = SECRET;

    const mockDb: TelegramLinkingDb = {
      async insertTokenHash() {
        return { error: null };
      },
      async consumeAndLink() {
        return { data: null, error: { code: "500", message: "Database connection lost" } };
      },
      async getLinkByUserId() {
        return { data: null, error: null };
      },
      async revokeTokensForUser() {
        return { error: null };
      },
    };

    const req = createValidWebhookRequest(
      {
        update_id: 1001,
        message: {
          text: `/start ${VALID_TOKEN}`,
          chat: { id: 555888, type: "private" },
          from: { id: 555888, is_bot: false },
        },
      },
      SECRET,
    );

    const res = await handleTelegramWebhookRequest(req, mockDb);
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.ok).toBe(false);
    expect(data.error).toBe("Internal server error");
    // Ensure sensitive DB error messages are NOT leaked in response
    expect(JSON.stringify(data)).not.toContain("Database connection lost");
  });

  it("routes through server.ts fetch entrypoint to the webhook handler for both /api/telegram-webhook and /api/telegram/webhook", async () => {
    process.env["TELEGRAM_WEBHOOK_SECRET"] = SECRET;
    const serverModule = await import("../server");
    const serverEntry = serverModule.default;

    for (const path of ["/api/telegram-webhook", "/api/telegram/webhook"]) {
      const headers = new Headers({
        "content-type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": SECRET,
      });
      const req = new Request(`https://cadelyt.local${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          update_id: 1002,
          message: {
            text: "hello chatter",
            chat: { id: 12345, type: "private" },
            from: { id: 12345, is_bot: false },
          },
        }),
      });

      const res = await serverEntry.fetch(req, {}, {});
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.status).toBe("ignored");
    }
  });

  it("resolves /points from the linked account's live wallet and activity counts", async () => {
    const db = {
      from(table: string) {
        if (table === "telegram_links") {
          return {
            select() {
              return {
                eq() {
                  return {
                    maybeSingle: async () => ({
                      data: { user_id: "user-points-1" },
                      error: null,
                    }),
                  };
                },
              };
            },
          };
        }
        return {
          select() {
            return {
              eq: async () => ({
                count: table === "tracked_wallets" ? 3 : 42,
                error: null,
              }),
            };
          },
        };
      },
    };

    const result = await resolveTelegramAirdropActivity(
      "778899",
      db as unknown as Parameters<typeof resolveTelegramAirdropActivity>[1],
    );

    expect(result).toEqual({
      ok: true,
      linked: true,
      activity: { trackedWallets: 3, activityEvents: 42 },
    });
    if (!result.ok) throw new Error("expected linked points response");
    expect(calculateAirdropSeasonOnePoints(result.activity)).toBe(360);
    expect(formatTelegramAirdropPoints(result.activity, { isLinked: true })).toContain(
      "360 points",
    );
  });
});

describe("executeTelegramAlertCallback", () => {
  const TOKEN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const WALLET = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";

  function callbackClient() {
    const writes: Array<{ table: string; row: Record<string, unknown> }> = [];
    return {
      writes,
      client: {
        from(table: string) {
          return {
            upsert: async (row: Record<string, unknown>) => {
              writes.push({ table, row });
              return { error: null };
            },
          };
        },
      },
    };
  }

  it("stores a 24h token mute", async () => {
    const { client, writes } = callbackClient();
    const now = new Date("2026-11-29T12:00:00.000Z");

    const result = await executeTelegramAlertCallback({
      userId: "user-1",
      action: { kind: "mute", tokenMint: TOKEN },
      client,
      now,
    });

    expect(result.ok).toBe(true);
    expect(result.message).toContain("24h");
    expect(writes).toEqual([
      {
        table: "telegram_token_mutes",
        row: {
          user_id: "user-1",
          token_mint: TOKEN,
          muted_until: "2026-11-30T12:00:00.000Z",
        },
      },
    ]);
  });

  it("stores a per-wallet $500 minimum", async () => {
    const { client, writes } = callbackClient();
    const now = new Date("2026-11-29T12:00:00.000Z");

    const result = await executeTelegramAlertCallback({
      userId: "user-1",
      action: { kind: "min", minTradeUsd: 500, walletAddress: WALLET },
      client,
      now,
    });

    expect(result.ok).toBe(true);
    expect(result.message).toContain("$500");
    expect(writes).toEqual([
      {
        table: "telegram_wallet_alert_overrides",
        row: {
          user_id: "user-1",
          wallet_address: WALLET,
          min_trade_usd: 500,
          updated_at: "2026-11-29T12:00:00.000Z",
        },
      },
    ]);
  });

  it("rejects invalid amounts and addresses without writing", async () => {
    const { client, writes } = callbackClient();
    expect(
      await executeTelegramAlertCallback({
        userId: "user-1",
        action: { kind: "min", minTradeUsd: 99999, walletAddress: WALLET },
        client,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await executeTelegramAlertCallback({
        userId: "user-1",
        action: { kind: "min", minTradeUsd: 500, walletAddress: "not-a-wallet" },
        client,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await executeTelegramAlertCallback({
        userId: "user-1",
        action: { kind: "mute", tokenMint: "not-a-mint" },
        client,
      }),
    ).toMatchObject({ ok: false });
    expect(writes).toEqual([]);
  });
});
