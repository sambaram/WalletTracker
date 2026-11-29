import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const SECRET = "telegram_watch_token_mint_test_secret";

const guardMock = vi.hoisted(() => ({
  assertTrackableWalletAddress: vi.fn(
    async (_address: string): Promise<{ ok: true } | { ok: false; error: string }> => ({
      ok: true,
    }),
  ),
}));
vi.mock("./token-address-guard.server", () => guardMock);

const sendTelegramMessageMock = vi.hoisted(() =>
  vi.fn(async (_text: string, _config: unknown) => ({ ok: true })),
);
vi.mock("./telegram.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./telegram.server")>();
  return { ...actual, sendTelegramMessage: sendTelegramMessageMock };
});

const insertMock = vi.hoisted(() => vi.fn(async () => ({ error: null })));
const supabaseAdminMock = vi.hoisted(() => ({
  from: vi.fn((table: string) => {
    if (table === "telegram_links") {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({ data: { user_id: "user-1" }, error: null })),
          })),
        })),
      };
    }
    if (table === "tracked_wallets") {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: null })) })),
          })),
        })),
        insert: insertMock,
      };
    }
    throw new Error(`Unexpected table ${table}`);
  }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: supabaseAdminMock }));

import { handleTelegramWebhookRequest } from "./telegram-webhook.server";

function watchRequest(address: string): Request {
  return new Request("https://cadelyt.local/api/telegram-webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": SECRET,
    },
    body: JSON.stringify({
      update_id: 1,
      message: {
        text: `/watch ${address}`,
        chat: { id: 424242, type: "private" },
        from: { id: 424242, is_bot: false },
      },
    }),
  });
}

describe("Telegram /watch token-mint guard", () => {
  const originalSecret = process.env["TELEGRAM_WEBHOOK_SECRET"];
  const originalBotToken = process.env["TELEGRAM_BOT_TOKEN"];

  beforeEach(() => {
    process.env["TELEGRAM_WEBHOOK_SECRET"] = SECRET;
    process.env["TELEGRAM_BOT_TOKEN"] = "123456:test-token";
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env["TELEGRAM_WEBHOOK_SECRET"];
    else process.env["TELEGRAM_WEBHOOK_SECRET"] = originalSecret;
    if (originalBotToken === undefined) delete process.env["TELEGRAM_BOT_TOKEN"];
    else process.env["TELEGRAM_BOT_TOKEN"] = originalBotToken;
  });

  it("replies with a rejection and never inserts a token mint", async () => {
    guardMock.assertTrackableWalletAddress.mockResolvedValueOnce({
      ok: false,
      error: "This address is an SPL token mint, not a wallet.",
    });

    const res = await handleTelegramWebhookRequest(watchRequest(MINT));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      action: "watch_token_mint",
    });
    expect(guardMock.assertTrackableWalletAddress).toHaveBeenCalledWith(MINT);
    expect(insertMock).not.toHaveBeenCalled();
    expect(sendTelegramMessageMock).toHaveBeenCalledTimes(1);
    expect(String(sendTelegramMessageMock.mock.calls[0]?.[0])).toContain("token mint");
  });

  it("still follows a real wallet", async () => {
    const res = await handleTelegramWebhookRequest(watchRequest(WALLET));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, action: "watch_command" });
    expect(guardMock.assertTrackableWalletAddress).toHaveBeenCalledWith(WALLET);
    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: "user-1", address: WALLET }),
    );
  });
});
