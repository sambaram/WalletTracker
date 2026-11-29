import { describe, expect, it, vi } from "vitest";
import {
  buildTelegramFilterKeyboard,
  buildTelegramSettingsKeyboard,
  emptyTelegramAlertControls,
  executeTelegramAlertCallback,
  executeTelegramClearWalletMin,
  executeTelegramUnmuteToken,
  extractTelegramChatType,
  formatTelegramFilterSummary,
  formatTelegramHelpMessage,
  formatTelegramSettingsMessage,
  formatTelegramStatusMessage,
  formatTelegramWalletListText,
  handleTelegramWebhookRequest,
  loadTelegramAlertControls,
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

describe("Telegram zero-friction menu helpers", () => {
  it("builds the wallet list with plan counts and escaped labels", () => {
    const text = formatTelegramWalletListText(
      [
        {
          address: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
          label: "Cá <voi>",
          is_paused: false,
        },
      ],
      { walletCount: 2, walletLimit: 5, planId: "free" },
    );
    expect(text).toContain("Monitored Wallets (2/5)");
    expect(text).toContain("Cá &lt;voi&gt;");
    expect(text).toContain("+1 more on the web dashboard");
  });

  it("shows an actionable empty state", () => {
    const text = formatTelegramWalletListText([], {
      walletCount: 0,
      walletLimit: 5,
      planId: "free",
    });
    expect(text).toContain("No wallets yet");
    expect(text).toContain("Send a Solana address");
  });

  it("summarises the effective filters and Free lock", () => {
    const free = formatTelegramFilterSummary({
      planId: "free",
      isPaid: false,
      minTradeUsd: 100,
      minTradeSol: 0.25,
      actionTypes: "buy",
      marketCapFilter: "any",
      confluenceOnly: false,
      alertOnTransfers: false,
      dcaCooldownSeconds: 180,
      customAlertFilters: false,
    });
    expect(free).toContain("$100");
    expect(free).toContain("BUY only");
    expect(free).toContain("Free keeps a fixed $100 minimum");

    const pro = formatTelegramFilterSummary({
      planId: "pro",
      isPaid: true,
      minTradeUsd: 500,
      minTradeSol: 0.5,
      actionTypes: "both",
      marketCapFilter: "under_5m",
      confluenceOnly: true,
      alertOnTransfers: true,
      dcaCooldownSeconds: 300,
      customAlertFilters: true,
    });
    expect(pro).toContain("<b>Plan:</b> Pro");
    expect(pro).toContain("under $5M");
    expect(pro).toContain("2+ wallets / 1h");
    expect(pro).toContain("5 min");
  });

  it("offers the quick filter callbacks", () => {
    expect(buildTelegramFilterKeyboard().inline_keyboard.flat()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ callback_data: "fset:min:500" }),
        expect.objectContaining({ callback_data: "fset:action:both" }),
        expect.objectContaining({ callback_data: "fset:transfers:on" }),
        expect.objectContaining({ callback_data: "menu:upgrade" }),
      ]),
    );
  });


describe("alert settings hub (mutes + per-wallet minimums)", () => {
  const TOKEN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const WALLET = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";

  function controlClient(
    options: {
      mutes?: Array<Record<string, unknown>>;
      overrides?: Array<Record<string, unknown>>;
      deleteError?: unknown;
    } = {},
  ) {
    const deletes: Array<{ table: string; filters: Record<string, unknown> }> = [];
    const reads: Array<{
      table: string;
      columns: string;
      filters: Record<string, unknown>;
      mode?: string;
    }> = [];

    const client = {
      from(table: string) {
        return {
          select(columns: string) {
            const record: (typeof reads)[number] = { table, columns, filters: {} };
            reads.push(record);
            return {
              eq(column: string, value: unknown) {
                record.filters[column] = value;
                return {
                  gt(gtColumn: string, gtValue: unknown) {
                    record.filters[gtColumn] = gtValue;
                    record.mode = "gt";
                    return Promise.resolve({ data: options.mutes ?? [], error: null });
                  },
                  order(orderColumn: string, orderOptions: { ascending: boolean }) {
                    record.filters[`order:${orderColumn}`] = orderOptions.ascending;
                    record.mode = "order";
                    return Promise.resolve({ data: options.overrides ?? [], error: null });
                  },
                };
              },
            };
          },
          delete() {
            const record = { table, filters: {} as Record<string, unknown> };
            deletes.push(record);
            return {
              eq(column: string, value: unknown) {
                record.filters[column] = value;
                return {
                  eq(column2: string, value2: unknown) {
                    record.filters[column2] = value2;
                    return Promise.resolve({ error: options.deleteError ?? null });
                  },
                };
              },
            };
          },
        };
      },
    };

    return { client, deletes, reads };
  }

  it("deletes only the caller's mute for that exact token", async () => {
    const { client, deletes } = controlClient();

    const result = await executeTelegramUnmuteToken({
      userId: "user-1",
      tokenMint: TOKEN,
      client,
    });

    expect(result.ok).toBe(true);
    expect(result.message).toContain("resume");
    expect(deletes).toEqual([
      {
        table: "telegram_token_mutes",
        filters: { user_id: "user-1", token_mint: TOKEN },
      },
    ]);
  });

  it("refuses to unmute without a linked user or with a malformed mint", async () => {
    const { client, deletes } = controlClient();

    await expect(
      executeTelegramUnmuteToken({ userId: "  ", tokenMint: TOKEN, client }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      executeTelegramUnmuteToken({ userId: "user-1", tokenMint: "short", client }),
    ).resolves.toMatchObject({ ok: false });

    expect(deletes).toEqual([]);
  });

  it("reports a storage failure instead of claiming the mute was removed", async () => {
    const { client } = controlClient({ deleteError: { message: "denied" } });

    const result = await executeTelegramUnmuteToken({
      userId: "user-1",
      tokenMint: TOKEN,
      client,
    });

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Could not remove/i);
  });

  it("clears one wallet's one-tap minimum", async () => {
    const { client, deletes } = controlClient();

    const result = await executeTelegramClearWalletMin({
      userId: "user-1",
      walletAddress: WALLET,
      client,
    });

    expect(result.ok).toBe(true);
    expect(deletes).toEqual([
      {
        table: "telegram_wallet_alert_overrides",
        filters: { user_id: "user-1", wallet_address: WALLET },
      },
    ]);
  });

  it("reads active mutes and overrides, dropping malformed rows", async () => {
    const { client, reads } = controlClient({
      mutes: [
        { token_mint: TOKEN, muted_until: "2026-11-30T12:00:00.000Z" },
        { token_mint: "short", muted_until: "2026-11-30T12:00:00.000Z" },
      ],
      overrides: [
        { wallet_address: WALLET, min_trade_usd: "500" },
        { wallet_address: WALLET, min_trade_usd: 0 },
        { wallet_address: "bad", min_trade_usd: 500 },
      ],
    });

    const now = new Date("2026-11-29T12:00:00.000Z");
    const controls = await loadTelegramAlertControls(client, " user-1 ", now);

    expect(controls).toEqual({
      mutes: [{ tokenMint: TOKEN, mutedUntil: "2026-11-30T12:00:00.000Z" }],
      overrides: [{ walletAddress: WALLET, minTradeUsd: 500 }],
    });
    expect(reads.map((read) => read.table)).toEqual([
      "telegram_token_mutes",
      "telegram_wallet_alert_overrides",
    ]);
    // Expired mutes are excluded by the query itself, not by the renderer.
    expect(reads[0]?.filters).toMatchObject({
      user_id: "user-1",
      muted_until: "2026-11-29T12:00:00.000Z",
    });
    expect(reads[1]?.filters).toMatchObject({ user_id: "user-1", "order:updated_at": false });
  });

  it("renders the hub with each undo and a readable expiry", () => {
    const text = formatTelegramSettingsMessage({
      mutes: [{ tokenMint: TOKEN, mutedUntil: "2026-11-30T12:00:00.000Z" }],
      overrides: [{ walletAddress: WALLET, minTradeUsd: 500 }],
    });

    expect(text).toContain("Alert settings");
    expect(text).toContain("Muted tokens:</b> 1");
    expect(text).toContain("2026-11-30 12:00 UTC");
    expect(text).toContain("≥ $500");
    expect(text).toContain("/filters");
  });

  it("shows an explicit empty state instead of a blank hub", () => {
    const text = formatTelegramSettingsMessage(emptyTelegramAlertControls());

    expect(text).toContain("Muted tokens:</b> none");
    expect(text).toContain("Per-wallet minimums:</b> none");
  });

  it("appends the deep-filter summary so presets are discoverable", () => {
    const text = formatTelegramSettingsMessage(emptyTelegramAlertControls(), {
      filterSummary: "⚙️ <b>Alert filters</b>\n<b>Minimum trade:</b> $500 (fallback 0.5 SOL)",
    });

    expect(text).toContain("Alert filters");
    expect(text).toContain("Minimum trade:");
    expect(text).toContain("$500");
  });

  it("builds undo buttons inside Telegram's 64-byte callback limit", () => {
    const keyboard = buildTelegramSettingsKeyboard({
      mutes: [{ tokenMint: TOKEN, mutedUntil: "2026-11-30T12:00:00.000Z" }],
      overrides: [{ walletAddress: WALLET, minTradeUsd: 500 }],
    });

    const callbacks = keyboard.inline_keyboard
      .flat()
      .map((button) => button.callback_data)
      .filter((value): value is string => typeof value === "string");

    expect(callbacks).toEqual([`unmute:${TOKEN}`, `reset:${WALLET}`, "menu:filters", "menu:home"]);
    for (const value of callbacks) {
      expect(Buffer.byteLength(value, "utf8")).toBeLessThanOrEqual(64);
    }
  });
});

  it("extracts private vs group chat types from the raw update", () => {
    expect(extractTelegramChatType({ message: { chat: { type: "private" } } })).toBe("private");
    expect(extractTelegramChatType({ message: { chat: { type: "group" } } })).toBe("group");
    expect(extractTelegramChatType({})).toBeNull();
  });
});
