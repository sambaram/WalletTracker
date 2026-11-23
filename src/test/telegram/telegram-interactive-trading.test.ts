import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSnipeExecutionUrl,
  FREE_PLAN_WALLET_LIMIT,
  handleTelegramWebhookRequest,
  type AddTelegramWalletResult,
  type TelegramTradingService,
  type TelegramWebhookDependencies,
} from "@/lib/telegram-webhook.server";
import type {
  TelegramConfig,
  TelegramSendOptions,
  TelegramSendResult,
} from "@/lib/telegram.server";
import { CADELYT_TREASURY_WALLET, WSOL_MINT } from "@/lib/jupiter-swap.server";

const SECRET = "telegram-interactive-test-secret";
const CHAT_ID = "700100200";
const USER_ID = "8fd4fdf4-df84-4f6d-9e6c-7854fb9df607";
const WALLET_ID = "4c6264d2-6f1a-4ea7-bc76-97df7909444c";
const WALLET_ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const TOKEN_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function requestFor(body: unknown): Request {
  return new Request("https://cadelyt.local/api/telegram-webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": SECRET,
    },
    body: JSON.stringify(body),
  });
}

function messageUpdate(text: string) {
  return {
    update_id: 1,
    message: {
      text,
      chat: { id: Number(CHAT_ID), type: "private" },
      from: { id: Number(CHAT_ID), is_bot: false },
    },
  };
}

function callbackUpdate(data: string) {
  return {
    update_id: 2,
    callback_query: {
      id: "callback-query-1",
      data,
      message: {
        chat: { id: Number(CHAT_ID), type: "private" },
      },
    },
  };
}

function createService(overrides: Partial<TelegramTradingService> = {}): TelegramTradingService {
  return {
    resolveUserIdByChat: async () => USER_ID,
    getEntitlement: async (userId) => ({
      userId,
      isPro: false,
      walletLimit: FREE_PLAN_WALLET_LIMIT,
    }),
    addWallet: async () => ({ ok: true, id: WALLET_ID }),
    listWallets: async () => [
      {
        id: WALLET_ID,
        address: WALLET_ADDRESS,
        label: "Alpha Wallet",
        isPaused: false,
      },
    ],
    setWalletPaused: async () => true,
    removeWallet: async () => true,
    createProInvoice: async () => ({
      id: "9fb3ef62-1cd2-4e90-8654-6088cb64031b",
      amountLamports: "50000000",
      recipientAddress: CADELYT_TREASURY_WALLET,
      network: "mainnet-beta",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }),
    ...overrides,
  };
}

function createDependencies(trading = createService()) {
  const sentMessages: Array<{ text: string; options?: TelegramSendOptions }> = [];
  const sendMessage = vi.fn(
    async (
      text: string,
      _config: TelegramConfig,
      _fetchFn?: typeof fetch,
      options?: TelegramSendOptions,
    ): Promise<TelegramSendResult> => {
      sentMessages.push({ text, ...(options ? { options } : {}) });
      return { ok: true, messageId: sentMessages.length };
    },
  );
  const answerCallbackQuery = vi.fn(async () => ({ ok: true }));

  return {
    dependencies: {
      botToken: "123456:telegram-test-token",
      trading,
      sendMessage,
      answerCallbackQuery,
    } satisfies TelegramWebhookDependencies,
    sentMessages,
    sendMessage,
    answerCallbackQuery,
  };
}

describe("Telegram interactive trading", () => {
  beforeEach(() => {
    process.env["TELEGRAM_WEBHOOK_SECRET"] = SECRET;
    process.env["TELEGRAM_BOT_USERNAME"] = "CADELYTbot";
  });

  it("adds a wallet from /track and binds it to the linked user", async () => {
    const addWallet = vi.fn(
      async (
        _userId: string,
        _address: string,
        _label?: string,
      ): Promise<AddTelegramWalletResult> => ({ ok: true, id: WALLET_ID }),
    );
    const service = createService({ addWallet });
    const { dependencies, sentMessages } = createDependencies(service);

    const response = await handleTelegramWebhookRequest(
      requestFor(messageUpdate(`/track ${WALLET_ADDRESS} Alpha Wallet`)),
      undefined,
      dependencies,
    );

    expect(response.status).toBe(200);
    expect(addWallet).toHaveBeenCalledWith(USER_ID, WALLET_ADDRESS, "Alpha Wallet");
    expect(sentMessages.at(-1)?.text).toContain("Wallet added to live tracking");
    expect(sentMessages.at(-1)?.text).toContain("Alpha Wallet");
  });

  it("rejects /track with a human-friendly quota message when the plan limit is reached", async () => {
    const addWallet = vi.fn(
      async (
        _userId: string,
        _address: string,
        _label?: string,
      ): Promise<AddTelegramWalletResult> => ({
        ok: false,
        code: "wallet_limit",
        error: "Your plan's wallet limit has been reached.",
      }),
    );
    const { dependencies, sentMessages } = createDependencies(createService({ addWallet }));

    const response = await handleTelegramWebhookRequest(
      requestFor(messageUpdate(`/track ${WALLET_ADDRESS}`)),
      undefined,
      dependencies,
    );

    expect(response.status).toBe(200);
    expect(sentMessages.at(-1)?.text).toContain(
      `Your Free plan allows ${FREE_PLAN_WALLET_LIMIT} tracked wallets`,
    );
    expect(sentMessages.at(-1)?.options?.reply_markup?.inline_keyboard[0]?.[0]).toMatchObject({
      callback_data: "pro",
    });
  });

  it.each([
    ["0.5", false],
    ["0.5", true],
    ["1.0", false],
    ["2.0", true],
  ])("routes a %s SOL snipe with the correct %s fee tier", async (amountSol, isPro) => {
    const service = createService({
      getEntitlement: async (userId) => ({
        userId,
        isPro,
        walletLimit: isPro ? 25 : FREE_PLAN_WALLET_LIMIT,
      }),
    });
    const { dependencies, sentMessages, answerCallbackQuery } = createDependencies(service);

    const response = await handleTelegramWebhookRequest(
      requestFor(callbackUpdate(`snipe:${amountSol}:${TOKEN_MINT}`)),
      undefined,
      dependencies,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      action: "snipe_execution_ready",
    });
    expect(answerCallbackQuery).toHaveBeenCalledTimes(1);

    const button = sentMessages.at(-1)?.options?.reply_markup?.inline_keyboard[0]?.[0];
    const url = new URL(button?.url ?? "");
    expect(url.searchParams.get("amount")).toBe(amountSol);
    expect(url.searchParams.get("inputMint")).toBe(WSOL_MINT);
    expect(url.searchParams.get("outputMint")).toBe(TOKEN_MINT);
    if (isPro) {
      expect(url.searchParams.has("ref")).toBe(false);
    } else {
      expect(url.searchParams.get("ref")).toBe(CADELYT_TREASURY_WALLET);
    }
  });

  it("supports the track callback and watchlist mute/remove controls", async () => {
    const addWallet = vi.fn(
      async (
        _userId: string,
        _address: string,
        _label?: string,
      ): Promise<AddTelegramWalletResult> => ({ ok: true, id: WALLET_ID }),
    );
    const setWalletPaused = vi.fn(async () => true);
    const removeWallet = vi.fn(async () => true);
    const service = createService({ addWallet, setWalletPaused, removeWallet });
    const { dependencies } = createDependencies(service);

    let response = await handleTelegramWebhookRequest(
      requestFor(callbackUpdate(`track:${WALLET_ADDRESS}`)),
      undefined,
      dependencies,
    );
    expect(response.status).toBe(200);
    expect(addWallet).toHaveBeenCalledWith(USER_ID, WALLET_ADDRESS, undefined);

    response = await handleTelegramWebhookRequest(
      requestFor(callbackUpdate(`mute:${WALLET_ID}`)),
      undefined,
      dependencies,
    );
    expect(response.status).toBe(200);
    expect(setWalletPaused).toHaveBeenCalledWith(USER_ID, WALLET_ID, true);

    response = await handleTelegramWebhookRequest(
      requestFor(callbackUpdate(`remove:${WALLET_ID}`)),
      undefined,
      dependencies,
    );
    expect(response.status).toBe(200);
    expect(removeWallet).toHaveBeenCalledWith(USER_ID, WALLET_ID);
  });

  it("creates a prefilled Solana Pay checkout from /pro", async () => {
    const createProInvoice = vi.fn(async () => ({
      id: "9fb3ef62-1cd2-4e90-8654-6088cb64031b",
      amountLamports: "50000000",
      recipientAddress: CADELYT_TREASURY_WALLET,
      network: "mainnet-beta",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }));
    const { dependencies, sentMessages } = createDependencies(createService({ createProInvoice }));

    const response = await handleTelegramWebhookRequest(
      requestFor(messageUpdate("/pro")),
      undefined,
      dependencies,
    );

    expect(response.status).toBe(200);
    expect(createProInvoice).toHaveBeenCalledWith(USER_ID);
    const payButton = sentMessages.at(-1)?.options?.reply_markup?.inline_keyboard[0]?.[0];
    expect(payButton?.url).toContain(`solana:${CADELYT_TREASURY_WALLET}?`);
    expect(payButton?.url).toContain("amount=0.05");
    expect(payButton?.url).toContain("memo=9fb3ef62-1cd2-4e90-8654-6088cb64031b");
  });

  it("returns friendly guidance for an invalid address and malformed webhook command", async () => {
    const addWallet = vi.fn(
      async (
        _userId: string,
        _address: string,
        _label?: string,
      ): Promise<AddTelegramWalletResult> => ({ ok: true, id: WALLET_ID }),
    );
    const { dependencies, sentMessages } = createDependencies(createService({ addWallet }));

    const invalidAddressResponse = await handleTelegramWebhookRequest(
      requestFor(messageUpdate("/track not-a-solana-address")),
      undefined,
      dependencies,
    );
    expect(invalidAddressResponse.status).toBe(200);
    expect(addWallet).not.toHaveBeenCalled();
    expect(sentMessages.at(-1)?.text).toContain("not a valid Solana wallet address");

    const malformedResponse = await handleTelegramWebhookRequest(
      requestFor(messageUpdate("/track")),
      undefined,
      dependencies,
    );
    expect(malformedResponse.status).toBe(200);
    expect(sentMessages.at(-1)?.text).toContain("/track &lt;solana_address&gt; [optional label]");
  });

  it("builds the exact Jupiter amount without float formatting", () => {
    const url = new URL(buildSnipeExecutionUrl(TOKEN_MINT, "0.5", false));
    expect(url.searchParams.get("amount")).toBe("0.5");
    expect(url.toString()).toContain("SOL-");
  });
});
