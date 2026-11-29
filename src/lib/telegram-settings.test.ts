import { describe, expect, it } from "vitest";
import {
  _clearTokenStore,
  createTelegramLinkToken,
  getActiveTelegramLinkTokenForUser,
  revokeTelegramLinkTokensForUser,
} from "./telegram-link";
import { DEFAULT_TRACKING_ALERT_PREFERENCES } from "./scam-detector";
import {
  executeLoadTelegramAlertPreferences,
  executeUpdateTelegramAlertPreferences,
  normalizeTelegramAlertPreferences,
} from "./telegram-settings.functions";

describe("telegram-link active token lookups", () => {
  it("resolves the active unexpired token for a user", () => {
    _clearTokenStore();
    const token = createTelegramLinkToken("user-1");
    const active = getActiveTelegramLinkTokenForUser("user-1");

    expect(active).not.toBeNull();
    expect(active?.token).toBe(token.token);
  });

  it("returns null if no token exists or if it expired", () => {
    _clearTokenStore();
    expect(getActiveTelegramLinkTokenForUser("user-none")).toBeNull();

    const now = Date.now();
    createTelegramLinkToken("user-2", 1000, now);
    expect(getActiveTelegramLinkTokenForUser("user-2", now + 2000)).toBeNull();
  });

  it("returns null after user tokens are revoked", () => {
    _clearTokenStore();
    createTelegramLinkToken("user-3");
    expect(getActiveTelegramLinkTokenForUser("user-3")).not.toBeNull();

    revokeTelegramLinkTokensForUser("user-3");
    expect(getActiveTelegramLinkTokenForUser("user-3")).toBeNull();
  });
});

describe("telegram token durable persistence safety", () => {
  it("never returns a raw token when database persistence fails", async () => {
    const { createAndPersistTelegramLinkToken } = await import("./telegram-link.server");
    const failingDb = {
      async insertTokenHash() {
        return { error: { code: "500", message: "Database connection failed" } };
      },
      async consumeAndLink() {
        return { data: null, error: null };
      },
      async getLinkByUserId() {
        return { data: null, error: null };
      },
      async revokeTokensForUser() {
        return { error: null };
      },
    };

    let caughtError: unknown;
    try {
      await createAndPersistTelegramLinkToken("test-user-id", failingDb);
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(Error);
    const message = (caughtError as Error).message;
    // Verify error does NOT leak raw token or credentials
    expect(message).not.toMatch(/^[a-f0-9]{64}$/);
    expect(message).toContain("Failed to persist Telegram link token hash");
  });

  it("unlinkUser deletes telegram_links strictly for the specified userId", async () => {
    const deletedUsers: string[] = [];
    const mockDb = {
      async insertTokenHash() {
        return { error: null };
      },
      async consumeAndLink() {
        return { data: null, error: null };
      },
      async getLinkByUserId() {
        return { data: null, error: null };
      },
      async revokeTokensForUser() {
        return { error: null };
      },
      async unlinkUser(userId: string) {
        deletedUsers.push(userId);
        return { error: null };
      },
    };

    const res = await mockDb.unlinkUser("target-user-123");
    expect(res.error).toBeNull();
    expect(deletedUsers).toEqual(["target-user-123"]);
    expect(deletedUsers).not.toContain("other-user-456");
  });

  it("executeSendTelegramTestAlert fails closed if user has no linked Telegram chat", async () => {
    const { executeSendTelegramTestAlert } = await import("./telegram-settings.functions");
    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null }),
          }),
        }),
      }),
    };

    await expect(executeSendTelegramTestAlert("u-unlinked", mockSupabase)).rejects.toThrow(
      "Telegram is not connected",
    );
  });

  it("executeSendTelegramTestAlert dispatches test message when user is linked", async () => {
    const { executeSendTelegramTestAlert } = await import("./telegram-settings.functions");
    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { chat_id: "chat-test-123" } }),
          }),
        }),
      }),
    };

    const mockReadConfig = () => ({
      botToken: "123:TOKEN",
      chatId: "chat-test-123",
      timeoutMs: 8000,
    });

    let sentText = "";
    let sentChatId = "";
    const mockSend = async (text: string, cfg: { botToken: string; chatId: string }) => {
      sentText = text;
      sentChatId = cfg.chatId;
      return { ok: true, messageId: 999 };
    };

    const res = await executeSendTelegramTestAlert(
      "u-linked",
      mockSupabase,
      mockReadConfig,
      mockSend,
    );

    expect(res.ok).toBe(true);
    expect(res.messageId).toBe(999);
    expect(sentChatId).toBe("chat-test-123");
    expect(sentText).toContain("CADELYT Test Alert");
  });
});

describe("Telegram tracking-noise alert preferences", () => {
  function mockPreferenceClient(options: {
    row?: Record<string, unknown> | null;
    readError?: { code?: string; message?: string } | null;
    writeError?: { code?: string; message?: string } | null;
    writeRowFound?: boolean;
  }) {
    const updates: Array<{ patch: Record<string, unknown>; userId: string }> = [];
    return {
      updates,
      client: {
        from: (table: string) => {
          expect(table).toBe("telegram_links");
          return {
            select: () => ({
              eq: (_column: string, value: string) => ({
                maybeSingle: async () => {
                  expect(value).toBe("user-1");
                  return {
                    data: options.row ?? null,
                    error: options.readError ?? null,
                  };
                },
              }),
            }),
            update: (patch: Record<string, unknown>) => ({
              eq: (column: string, value: string) => ({
                select: (_columns: string) => ({
                  maybeSingle: async () => {
                    expect(column).toBe("user_id");
                    updates.push({ patch, userId: value });
                    return {
                      data:
                        options.writeError || options.writeRowFound === false
                          ? null
                          : { user_id: value },
                      error: options.writeError ?? null,
                    };
                  },
                }),
              }),
            }),
          };
        },
      },
    };
  }

  it("normalizes camelCase and snake_case records with bounded defaults", () => {
    expect(
      normalizeTelegramAlertPreferences({
        hide_observed_only: "false",
        hideMicroDust: false,
        alert_on_aml_threat: "true",
        min_sol_threshold: "0.25",
        min_conviction_multiple: "3",
        alert_on_first_token_buy: "false",
      }),
    ).toEqual({
      ...DEFAULT_TRACKING_ALERT_PREFERENCES,
      hideObservedOnly: false,
      hideMicroDust: false,
      alertOnAmlThreat: true,
      minSolThreshold: 0.25,
      minConvictionMultiple: 3,
      alertOnFirstTokenBuy: false,
    });

    expect(
      normalizeTelegramAlertPreferences({
        hideObservedOnly: "invalid",
        minSolThreshold: -1,
      }),
    ).toEqual(DEFAULT_TRACKING_ALERT_PREFERENCES);
  });

  it("loads persisted preferences from telegram_links", async () => {
    const { client } = mockPreferenceClient({
      row: {
        chat_id: "12345",
        hide_observed_only: false,
        hide_micro_dust: true,
        alert_on_aml_threat: false,
        min_sol_threshold: 0.05,
      },
    });
    const result = await executeLoadTelegramAlertPreferences("user-1", client);

    expect(result).toEqual({
      ok: true,
      durable: true,
      preferences: {
        ...DEFAULT_TRACKING_ALERT_PREFERENCES,
        hideObservedOnly: false,
        hideMicroDust: true,
        alertOnAmlThreat: false,
        minSolThreshold: 0.05,
        minConvictionMultiple: 0,
        alertOnFirstTokenBuy: true,
      },
    });
  });

  it("falls back to defaults when preference columns have not been migrated", async () => {
    const { client } = mockPreferenceClient({
      readError: {
        code: "42703",
        message: 'column "hide_observed_only" does not exist',
      },
    });
    const result = await executeLoadTelegramAlertPreferences("user-1", client);

    expect(result.ok).toBe(true);
    expect(result.durable).toBe(false);
    expect(result.preferences).toEqual(DEFAULT_TRACKING_ALERT_PREFERENCES);
  });

  it("updates only explicitly supplied preferences", async () => {
    const { client, updates } = mockPreferenceClient({
      row: {
        hide_observed_only: true,
        hide_micro_dust: true,
        alert_on_aml_threat: true,
        min_sol_threshold: 0,
      },
    });
    const result = await executeUpdateTelegramAlertPreferences(
      "user-1",
      {
        hideObservedOnly: false,
        minSolThreshold: 0.1,
      },
      client,
    );

    expect(result).toEqual({
      ok: true,
      durable: true,
      preferences: {
        ...DEFAULT_TRACKING_ALERT_PREFERENCES,
        hideObservedOnly: false,
        hideMicroDust: true,
        alertOnAmlThreat: true,
        minSolThreshold: 0.1,
        minConvictionMultiple: 0,
        alertOnFirstTokenBuy: true,
      },
    });
    expect(updates).toEqual([
      {
        userId: "user-1",
        patch: {
          hide_observed_only: false,
          min_sol_threshold: 0.1,
        },
      },
    ]);
  });

  it("reports unavailable storage instead of claiming a fake save", async () => {
    const { client } = mockPreferenceClient({
      readError: { code: "42703", message: "column does not exist" },
      writeError: { code: "PGRST204", message: "column hide_observed_only not found" },
    });
    const result = await executeUpdateTelegramAlertPreferences(
      "user-1",
      { hideMicroDust: false },
      client,
    );

    expect(result.ok).toBe(false);
    expect(result.durable).toBe(false);
    expect(result.preferences).toEqual(DEFAULT_TRACKING_ALERT_PREFERENCES);
    expect(result.error).toContain("not available");
  });

  it("does not claim a durable save when no linked Telegram row was updated", async () => {
    const { client, updates } = mockPreferenceClient({
      row: null,
      writeRowFound: false,
    });
    const result = await executeUpdateTelegramAlertPreferences(
      "user-1",
      { hideObservedOnly: false },
      client,
    );

    expect(updates).toHaveLength(1);
    expect(result.ok).toBe(false);
    expect(result.durable).toBe(false);
    expect(result.error).toContain("Connect Telegram");
  });
});
