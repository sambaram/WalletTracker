import { describe, expect, it, vi } from "vitest";
import {
  editTelegramMessageText,
  readTelegramConfig,
  sendTelegramMessage,
  answerTelegramCallbackQuery,
  type TelegramConfig,
} from "./telegram.server";

const VALID_TOKEN = "123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ_1234567";
const VALID_CHAT_ID = "-1001234567890";
const VALID_CONFIG: TelegramConfig = {
  botToken: VALID_TOKEN,
  chatId: VALID_CHAT_ID,
  timeoutMs: 1000,
};

describe("readTelegramConfig", () => {
  it("returns null when both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are absent", () => {
    expect(readTelegramConfig({})).toBeNull();
    expect(
      readTelegramConfig({
        TELEGRAM_BOT_TOKEN: "",
        TELEGRAM_CHAT_ID: "",
      }),
    ).toBeNull();
  });

  it("throws error when TELEGRAM_BOT_TOKEN is missing but TELEGRAM_CHAT_ID is set", () => {
    expect(() =>
      readTelegramConfig({
        TELEGRAM_CHAT_ID: VALID_CHAT_ID,
      }),
    ).toThrow("Telegram configuration is incomplete");
  });

  it("throws error when TELEGRAM_CHAT_ID is missing but TELEGRAM_BOT_TOKEN is set", () => {
    expect(() =>
      readTelegramConfig({
        TELEGRAM_BOT_TOKEN: VALID_TOKEN,
      }),
    ).toThrow("Telegram configuration is incomplete");
  });

  it("throws error when bot token format is invalid", () => {
    expect(() =>
      readTelegramConfig({
        TELEGRAM_BOT_TOKEN: "invalid-token",
        TELEGRAM_CHAT_ID: VALID_CHAT_ID,
      }),
    ).toThrow("TELEGRAM_BOT_TOKEN format is invalid");
  });

  it("throws error when chat ID format is invalid", () => {
    expect(() =>
      readTelegramConfig({
        TELEGRAM_BOT_TOKEN: VALID_TOKEN,
        TELEGRAM_CHAT_ID: "invalid-chat-id",
      }),
    ).toThrow("TELEGRAM_CHAT_ID format is invalid");
  });

  it("returns parsed config for valid variables", () => {
    const config = readTelegramConfig({
      TELEGRAM_BOT_TOKEN: VALID_TOKEN,
      TELEGRAM_CHAT_ID: VALID_CHAT_ID,
    });
    expect(config).toEqual({
      botToken: VALID_TOKEN,
      chatId: VALID_CHAT_ID,
      timeoutMs: 8000,
    });
  });

  it("respects custom TELEGRAM_TIMEOUT_MS when valid", () => {
    const config = readTelegramConfig({
      TELEGRAM_BOT_TOKEN: VALID_TOKEN,
      TELEGRAM_CHAT_ID: VALID_CHAT_ID,
      TELEGRAM_TIMEOUT_MS: "5000",
    });
    expect(config?.timeoutMs).toBe(5000);
  });
});

describe("sendTelegramMessage", () => {
  it("sends message successfully when Telegram returns ok: true", async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        result: { message_id: 42 },
      }),
    });

    const res = await sendTelegramMessage(
      "Test alert",
      VALID_CONFIG,
      fakeFetch as unknown as typeof fetch,
    );

    expect(res).toEqual({
      ok: true,
      messageId: 42,
    });
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    const [url, init] = fakeFetch.mock.calls[0]!;
    expect(url).toContain(VALID_TOKEN);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      chat_id: VALID_CHAT_ID,
      text: "Test alert",
    });
  });

  it("handles non-2xx HTTP status safely without leaking token", async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        ok: false,
        error_code: 400,
        description: `Bad Request: token ${VALID_TOKEN} failed`,
      }),
    });

    const res = await sendTelegramMessage(
      "Test alert",
      VALID_CONFIG,
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("http_error");
      expect(res.status).toBe(400);
      expect(res.error).toContain("[REDACTED]");
      expect(res.error).not.toContain(VALID_TOKEN);
    }
  });

  it("handles Telegram ok: false with 200 HTTP response", async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: false,
        description: "Chat not found",
      }),
    });

    const res = await sendTelegramMessage(
      "Test alert",
      VALID_CONFIG,
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("telegram_error");
      expect(res.error).toContain("Chat not found");
      expect(res.error).not.toContain(VALID_TOKEN);
    }
  });

  it("handles malformed JSON body safely", async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error("Unexpected token < in JSON at position 0");
      },
    });

    const res = await sendTelegramMessage(
      "Test alert",
      VALID_CONFIG,
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("malformed_response");
      expect(res.error).toContain("non-JSON response");
    }
  });

  it("handles network rejection safely without leaking token", async () => {
    const fakeFetch = vi
      .fn()
      .mockRejectedValue(
        new Error(`Connect failed to https://api.telegram.org/bot${VALID_TOKEN}/sendMessage`),
      );

    const res = await sendTelegramMessage(
      "Test alert",
      VALID_CONFIG,
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("network");
      expect(res.error).toContain("[REDACTED]");
      expect(res.error).not.toContain(VALID_TOKEN);
    }
  });

  it("handles abort / timeout safely", async () => {
    const fakeFetch = vi.fn().mockImplementation(() => {
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      return Promise.reject(err);
    });

    const res = await sendTelegramMessage(
      "Test alert",
      VALID_CONFIG,
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("timeout");
      expect(res.error).toContain("timed out");
    }
  });

  it("rejects empty text without attempting network call", async () => {
    const fakeFetch = vi.fn();
    const res = await sendTelegramMessage("", VALID_CONFIG, fakeFetch as unknown as typeof fetch);

    expect(res.ok).toBe(false);
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("rejects text exceeding Telegram limit without network call", async () => {
    const fakeFetch = vi.fn();
    const res = await sendTelegramMessage(
      "A".repeat(5000),
      VALID_CONFIG,
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("payload_too_large");
    }
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("handles HTTP 429 rate limit and extracts retry-after seconds", async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers({ "retry-after": "12" }),
      json: async () => ({
        ok: false,
        error_code: 429,
        description: "Too Many Requests: retry after 12",
        parameters: { retry_after: 12 },
      }),
    });

    const res = await sendTelegramMessage(
      "Test alert",
      VALID_CONFIG,
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("rate_limited");
      expect(res.status).toBe(429);
      expect(res.retryAfterSeconds).toBe(12);
    }
  });

  it("handles HTTP 403 when bot was blocked by user", async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({
        ok: false,
        error_code: 403,
        description: "Forbidden: bot was blocked by the user",
      }),
    });

    const res = await sendTelegramMessage(
      "Test alert",
      VALID_CONFIG,
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("blocked_or_deactivated");
      expect(res.status).toBe(403);
      expect(res.isBlocked).toBe(true);
    }
  });

  it("attaches inline keyboard reply_markup and parse_mode to payload when provided", async () => {
    let capturedBody: Record<string, unknown> | null = null;
    const fakeFetch = vi.fn().mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 101 } }),
      };
    });

    const markup = {
      inline_keyboard: [[{ text: "Solscan Tx", url: "https://solscan.io/tx/fake" }]],
    };

    const res = await sendTelegramMessage(
      "Alert with markup",
      VALID_CONFIG,
      fakeFetch as unknown as typeof fetch,
      {
        reply_markup: markup,
        parse_mode: "HTML",
      },
    );

    expect(res.ok).toBe(true);
    expect(capturedBody).toEqual({
      chat_id: VALID_CHAT_ID,
      text: "Alert with markup",
      reply_markup: markup,
      parse_mode: "HTML",
    });
  });
});

describe("answerTelegramCallbackQuery", () => {
  it("calls Telegram answerCallbackQuery endpoint with callback_query_id", async () => {
    let capturedEndpoint = "";
    let capturedBody: Record<string, unknown> | null = null;

    const fakeFetch = vi.fn().mockImplementation(async (endpoint, init) => {
      capturedEndpoint = endpoint;
      capturedBody = JSON.parse(init.body);
      return { ok: true };
    });

    const result = await answerTelegramCallbackQuery(
      "cb_query_999",
      VALID_TOKEN,
      { text: "Opening wallet intelligence...", showAlert: false },
      fakeFetch as unknown as typeof fetch,
    );

    expect(result.ok).toBe(true);
    expect(capturedEndpoint).toBe(`https://api.telegram.org/bot${VALID_TOKEN}/answerCallbackQuery`);
    expect(capturedBody).toEqual({
      callback_query_id: "cb_query_999",
      text: "Opening wallet intelligence...",
      show_alert: false,
    });
  });
});

describe("editTelegramMessageText", () => {
  it("calls editMessageText with chat_id, message_id, text and HTML mode", async () => {
    let capturedEndpoint = "";
    let capturedBody: Record<string, unknown> | null = null;

    const fakeFetch = vi.fn().mockImplementation(async (endpoint, init) => {
      capturedEndpoint = endpoint;
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        json: async () => ({ ok: true, result: { message_id: 42 } }),
      };
    });

    const res = await editTelegramMessageText(
      "updated alert",
      VALID_CONFIG,
      42,
      fakeFetch as unknown as typeof fetch,
      { parse_mode: "HTML", disable_web_page_preview: true },
    );

    expect(res).toEqual({ ok: true, messageId: 42 });
    expect(capturedEndpoint).toBe(`https://api.telegram.org/bot${VALID_TOKEN}/editMessageText`);
    expect(capturedBody).toEqual({
      chat_id: VALID_CHAT_ID,
      message_id: 42,
      text: "updated alert",
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
  });

  it("treats 'message is not modified' as a successful no-op", async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        ok: false,
        error_code: 400,
        description: "Bad Request: message is not modified",
      }),
    });

    const res = await editTelegramMessageText(
      "same text",
      VALID_CONFIG,
      42,
      fakeFetch as unknown as typeof fetch,
    );

    expect(res).toEqual({ ok: true, messageId: 42 });
  });

  it("rejects invalid message ids without touching the network", async () => {
    const fakeFetch = vi.fn();
    const res = await editTelegramMessageText(
      "text",
      VALID_CONFIG,
      0,
      fakeFetch as unknown as typeof fetch,
    );
    expect(res.ok).toBe(false);
    expect(fakeFetch).not.toHaveBeenCalled();
  });
});
