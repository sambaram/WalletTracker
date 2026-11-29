/**
 * Server-only Telegram Bot API client for CADELYT alert notifications.
 *
 * SECURITY:
 *  - Reads `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` from server environment only.
 *  - Must NEVER be imported into client components or route files.
 *  - Never log the request URL (it contains the bot token).
 *  - Never log headers or payloads containing secrets.
 *  - Redact all URLs and errors so tokens never escape.
 *  - Enforce bounded timeouts and validate API-level response (`ok: true`).
 */

import { z } from "zod";

const DEFAULT_TIMEOUT_MS = 8_000;
const TELEGRAM_API_BASE = "https://api.telegram.org";
const MAX_MESSAGE_LENGTH = 4096;

export type TelegramErrorKind =
  | "not_configured"
  | "invalid_config"
  | "timeout"
  | "network"
  | "http_error"
  | "telegram_error"
  | "malformed_response"
  | "payload_too_large"
  | "rate_limited"
  | "blocked_or_deactivated";

export type TelegramInlineKeyboardButton = {
  text: string;
  url?: string;
  callback_data?: string;
  /** Tap-to-copy button (Telegram Bot API 7.11+). */
  copy_text?: { text: string };
};

export type TelegramInlineKeyboardMarkup = {
  inline_keyboard: TelegramInlineKeyboardButton[][];
};

export type TelegramSendOptions = {
  reply_markup?: TelegramInlineKeyboardMarkup | undefined;
  parse_mode?: "HTML" | "Markdown" | "MarkdownV2" | undefined;
  disable_web_page_preview?: boolean | undefined;
};

export type TelegramSendResult =
  | { ok: true; messageId?: number | undefined }
  | {
      ok: false;
      kind: TelegramErrorKind;
      error: string;
      status?: number | undefined;
      retryAfterSeconds?: number | undefined;
      isBlocked?: boolean | undefined;
    };

export type TelegramConfig = {
  botToken: string;
  chatId: string;
  timeoutMs: number;
};

/**
 * Validates and reads Telegram configuration from the environment.
 * Fails closed (returns null) if unconfigured.
 * Throws a sanitized Error if configuration is malformed or invalid.
 */
export function readTelegramConfig(
  env: Record<string, string | undefined> = process.env,
): TelegramConfig | null {
  const rawToken = env["TELEGRAM_BOT_TOKEN"]?.trim();
  const rawChatId = env["TELEGRAM_CHAT_ID"]?.trim();

  // If both missing, treat as safely not configured
  if (!rawToken && !rawChatId) {
    return null;
  }

  if (!rawToken || !rawChatId) {
    throw new Error(
      "Telegram configuration is incomplete. Both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required.",
    );
  }

  // Basic sanity check: bot token format is typically <number>:<string>
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(rawToken)) {
    throw new Error("TELEGRAM_BOT_TOKEN format is invalid.");
  }

  // Chat ID is typically numeric (user or group/channel starting with -)
  if (!/^-?\d+$/.test(rawChatId)) {
    throw new Error("TELEGRAM_CHAT_ID format is invalid.");
  }

  const timeoutRaw = Number(env["TELEGRAM_TIMEOUT_MS"]);
  const timeoutMs =
    Number.isFinite(timeoutRaw) && timeoutRaw > 0 && timeoutRaw <= 30_000
      ? timeoutRaw
      : DEFAULT_TIMEOUT_MS;

  return {
    botToken: rawToken,
    chatId: rawChatId,
    timeoutMs,
  };
}

const telegramApiResponseSchema = z.object({
  ok: z.boolean(),
  result: z
    .object({
      message_id: z.number().optional(),
    })
    .optional(),
  description: z.string().optional(),
  error_code: z.number().optional(),
  parameters: z
    .object({
      retry_after: z.number().optional(),
      migrate_to_chat_id: z.number().optional(),
    })
    .optional(),
});

export type TelegramFetchFn = typeof fetch;

/**
 * Sends a message via the Telegram Bot API sendMessage endpoint.
 *
 * Uses injected fetch for testing seam. Never logs the bot token or full URL.
 */
export async function sendTelegramMessage(
  text: string,
  config: TelegramConfig,
  fetchFn: TelegramFetchFn = fetch,
  options?: TelegramSendOptions,
): Promise<TelegramSendResult> {
  if (!text || text.trim().length === 0) {
    return {
      ok: false,
      kind: "telegram_error",
      error: "Message text cannot be empty.",
    };
  }

  if (text.length > MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      kind: "payload_too_large",
      error: `Message length exceeds maximum Telegram limit (${MAX_MESSAGE_LENGTH}).`,
    };
  }

  const endpoint = `${TELEGRAM_API_BASE}/bot${config.botToken}/sendMessage`;
  const sanitizedRedactedUrl = `${TELEGRAM_API_BASE}/bot[REDACTED]/sendMessage`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const payload: Record<string, unknown> = {
      chat_id: config.chatId,
      text: text,
    };
    if (options?.reply_markup) {
      payload["reply_markup"] = options.reply_markup;
    }
    if (options?.parse_mode) {
      payload["parse_mode"] = options.parse_mode;
    }
    if (options?.disable_web_page_preview !== undefined) {
      payload["disable_web_page_preview"] = options.disable_web_page_preview;
    }

    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    let rawJson: unknown;
    try {
      rawJson = await res.json();
    } catch {
      return {
        ok: false,
        kind: "malformed_response",
        error: "Telegram API returned a non-JSON response.",
        status: res.status,
      };
    }

    const parsed = telegramApiResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      return {
        ok: false,
        kind: "malformed_response",
        error: "Telegram API response schema mismatch.",
        status: res.status,
      };
    }

    if (!res.ok || !parsed.data.ok) {
      const description = parsed.data.description
        ? parsed.data.description.replace(config.botToken, "[REDACTED]")
        : "Telegram API error.";
      const status = res.status || parsed.data.error_code;

      // Handle Telegram 429 Too Many Requests
      if (status === 429 || parsed.data.error_code === 429) {
        let retryAfterSeconds = parsed.data.parameters?.retry_after;
        if (!retryAfterSeconds && typeof res.headers?.get === "function") {
          const headerVal = res.headers.get("retry-after");
          if (headerVal && !isNaN(Number(headerVal))) {
            retryAfterSeconds = Number(headerVal);
          }
        }
        if (!retryAfterSeconds) {
          const match = /retry after (\d+)/i.exec(description);
          if (match && match[1]) {
            retryAfterSeconds = Number(match[1]);
          }
        }
        return {
          ok: false,
          kind: "rate_limited",
          error: `Telegram error: ${description}`,
          status: 429,
          retryAfterSeconds: retryAfterSeconds ?? 5,
        };
      }

      // Check for blocked/deactivated/invalid chat
      const isBlocked =
        status === 403 ||
        description.toLowerCase().includes("bot was blocked") ||
        description.toLowerCase().includes("user is deactivated");

      return {
        ok: false,
        kind: isBlocked ? "blocked_or_deactivated" : res.ok ? "telegram_error" : "http_error",
        error: `Telegram error: ${description}`,
        status: res.status,
        ...(isBlocked ? { isBlocked: true } : {}),
      };
    }

    return {
      ok: true,
      messageId: parsed.data.result?.message_id,
    };
  } catch (err: unknown) {
    if (err instanceof Error) {
      if (err.name === "AbortError" || controller.signal.aborted) {
        return {
          ok: false,
          kind: "timeout",
          error: "Telegram request timed out.",
        };
      }
      // Scrub any accidental token leaks if the error message contained the URL
      const cleanMsg = err.message.replace(config.botToken, "[REDACTED]");
      return {
        ok: false,
        kind: "network",
        error: `Network error sending Telegram message: ${cleanMsg}`,
      };
    }
    return {
      ok: false,
      kind: "network",
      error: "Unknown network error sending Telegram message.",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Edits a message the bot previously sent (used to fold DCA/split orders into
 * one alert). Returns the same result shape as `sendTelegramMessage`; callers
 * fall back to a fresh send whenever the edit cannot be applied.
 */
export async function editTelegramMessageText(
  text: string,
  config: TelegramConfig,
  messageId: number,
  fetchFn: TelegramFetchFn = fetch,
  options?: TelegramSendOptions,
): Promise<TelegramSendResult> {
  if (!Number.isFinite(messageId) || messageId <= 0) {
    return { ok: false, kind: "invalid_config", error: "A valid message id is required." };
  }
  if (!text || text.trim().length === 0) {
    return { ok: false, kind: "telegram_error", error: "Message text cannot be empty." };
  }
  if (text.length > MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      kind: "payload_too_large",
      error: `Message length exceeds maximum Telegram limit (${MAX_MESSAGE_LENGTH}).`,
    };
  }

  const endpoint = `${TELEGRAM_API_BASE}/bot${config.botToken}/editMessageText`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const payload: Record<string, unknown> = {
      chat_id: config.chatId,
      message_id: messageId,
      text,
    };
    if (options?.reply_markup) payload["reply_markup"] = options.reply_markup;
    if (options?.parse_mode) payload["parse_mode"] = options.parse_mode;
    if (options?.disable_web_page_preview !== undefined) {
      payload["disable_web_page_preview"] = options.disable_web_page_preview;
    }

    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    let rawJson: unknown;
    try {
      rawJson = await res.json();
    } catch {
      return {
        ok: false,
        kind: "malformed_response",
        error: "Telegram API returned a non-JSON response.",
        status: res.status,
      };
    }

    const parsed = telegramApiResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      return {
        ok: false,
        kind: "malformed_response",
        error: "Telegram API response schema mismatch.",
        status: res.status,
      };
    }

    if (!res.ok || !parsed.data.ok) {
      const description = parsed.data.description
        ? parsed.data.description.replace(config.botToken, "[REDACTED]")
        : "Telegram API error.";
      const status = res.status || parsed.data.error_code;

      // Editing a message to the identical text is a no-op, not a failure.
      if (/message is not modified/i.test(description)) {
        return { ok: true, messageId };
      }

      if (status === 429 || parsed.data.error_code === 429) {
        const retryAfterSeconds = parsed.data.parameters?.retry_after ?? 5;
        return {
          ok: false,
          kind: "rate_limited",
          error: `Telegram error: ${description}`,
          status: 429,
          retryAfterSeconds,
        };
      }

      return {
        ok: false,
        kind: res.ok ? "telegram_error" : "http_error",
        error: `Telegram error: ${description}`,
        status: res.status,
      };
    }

    return { ok: true, messageId };
  } catch (err: unknown) {
    if (err instanceof Error) {
      if (err.name === "AbortError" || controller.signal.aborted) {
        return { ok: false, kind: "timeout", error: "Telegram request timed out." };
      }
      const cleanMsg = err.message.replace(config.botToken, "[REDACTED]");
      return {
        ok: false,
        kind: "network",
        error: `Network error editing Telegram message: ${cleanMsg}`,
      };
    }
    return {
      ok: false,
      kind: "network",
      error: "Unknown network error editing Telegram message.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export type TelegramAnswerCallbackOptions = {
  text?: string;
  showAlert?: boolean;
  url?: string;
};

/**
 * Acknowledges a Telegram callback query to stop the loading spinner on the user's client.
 */
export async function answerTelegramCallbackQuery(
  callbackQueryId: string,
  botToken: string,
  options?: TelegramAnswerCallbackOptions,
  fetchFn: TelegramFetchFn = fetch,
): Promise<{ ok: boolean }> {
  if (!callbackQueryId || !botToken) return { ok: false };
  const endpoint = `${TELEGRAM_API_BASE}/bot${botToken}/answerCallbackQuery`;
  try {
    const payload: Record<string, unknown> = {
      callback_query_id: callbackQueryId,
    };
    if (options?.text) payload["text"] = options.text;
    if (options?.showAlert !== undefined) payload["show_alert"] = options.showAlert;
    if (options?.url) payload["url"] = options.url;

    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}
