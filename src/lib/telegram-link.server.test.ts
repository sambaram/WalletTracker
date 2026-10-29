import { describe, expect, it, vi } from "vitest";
import {
  consumeAndLinkTelegramChat,
  createAndPersistTelegramLinkToken,
  hashTelegramToken,
  maskChatId,
  type TelegramLinkingDb,
} from "./telegram-link.server";

describe("telegram-link.server token hashing & masking", () => {
  it("hashes tokens with sha256 to a 64 hex character string", () => {
    const raw = "a".repeat(64);
    const hash = hashTelegramToken(raw);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toBe(raw);
  });

  it("masks chat ID to the last 4 characters for privacy", () => {
    expect(maskChatId("123456789")).toBe("...6789");
    expect(maskChatId("-100123456789")).toBe("...6789");
    expect(maskChatId("123")).toBe("123");
    expect(maskChatId(null)).toBeNull();
  });
});

describe("createAndPersistTelegramLinkToken", () => {
  it("generates a 64 hex token and writes only its hash to the database", async () => {
    const inserted: { tokenHash: string; userId: string; expiresAt: string }[] = [];
    const mockDb: TelegramLinkingDb = {
      async insertTokenHash(params) {
        inserted.push(params);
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
    };

    const res = await createAndPersistTelegramLinkToken("user-123", mockDb);

    expect(res.token).toMatch(/^[a-f0-9]{64}$/);
    expect(res.tokenHash).toBe(hashTelegramToken(res.token));
    expect(res.userId).toBe("user-123");
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.tokenHash).toBe(res.tokenHash);
    expect(inserted[0]?.tokenHash).not.toBe(res.token);
  });

  it("throws if database insert fails", async () => {
    const mockDb: TelegramLinkingDb = {
      async insertTokenHash() {
        return { error: { code: "PGRST500", message: "Disk full" } };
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

    await expect(createAndPersistTelegramLinkToken("user-1", mockDb)).rejects.toThrow(
      /Failed to persist Telegram link token hash/,
    );
  });
});

describe("consumeAndLinkTelegramChat", () => {
  it("successfully consumes token hash and binds chat ID to verified user atomically", async () => {
    const rawToken = "f".repeat(64);
    const expectedHash = hashTelegramToken(rawToken);
    let calledParams: { tokenHash: string; chatId: string } | null = null;

    const mockDb: TelegramLinkingDb = {
      async insertTokenHash() {
        return { error: null };
      },
      async consumeAndLink(params) {
        calledParams = params;
        return {
          data: {
            ok: true,
            user_id: "user-abc-456",
            chat_id: "987654321",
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

    const res = await consumeAndLinkTelegramChat(rawToken, "987654321", mockDb);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.userId).toBe("user-abc-456");
      expect(res.chatId).toBe("987654321");
      expect(res.alreadyLinked).toBe(false);
    }
    expect(calledParams).toEqual({ tokenHash: expectedHash, chatId: "987654321" });
  });

  it("rejects invalid Telegram chat ID format without contacting database", async () => {
    const consumeMock = vi.fn();
    const mockDb: TelegramLinkingDb = {
      async insertTokenHash() {
        return { error: null };
      },
      consumeAndLink: consumeMock,
      async getLinkByUserId() {
        return { data: null, error: null };
      },
      async revokeTokensForUser() {
        return { error: null };
      },
    };

    const res = await consumeAndLinkTelegramChat("f".repeat(64), "invalid-chat-id", mockDb);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("invalid_chat_id");
    }
    expect(consumeMock).not.toHaveBeenCalled();
  });

  it("rejects already consumed or expired token without creating link", async () => {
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

    const res = await consumeAndLinkTelegramChat("f".repeat(64), "987654321", mockDb);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("token_not_found_or_consumed");
    }
  });

  it("rejects when chat ID is already owned by another user and maps to chat_already_claimed", async () => {
    const mockDb: TelegramLinkingDb = {
      async insertTokenHash() {
        return { error: null };
      },
      async consumeAndLink() {
        return {
          data: {
            ok: false,
            code: "chat_already_claimed",
            error: "This Telegram chat is already linked to another account.",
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

    const res = await consumeAndLinkTelegramChat("f".repeat(64), "987654321", mockDb);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("chat_already_claimed");
      expect(res.error).toBe("This Telegram chat is already linked to another CADELYT account.");
    }
  });

  it("fails closed on database errors during atomic linking", async () => {
    const mockDb: TelegramLinkingDb = {
      async insertTokenHash() {
        return { error: null };
      },
      async consumeAndLink() {
        return { data: null, error: { code: "500", message: "DB timeout" } };
      },
      async getLinkByUserId() {
        return { data: null, error: null };
      },
      async revokeTokensForUser() {
        return { error: null };
      },
    };

    const res = await consumeAndLinkTelegramChat("f".repeat(64), "987654321", mockDb);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("db_error");
    }
  });
});
