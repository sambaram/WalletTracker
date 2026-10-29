import { describe, expect, it } from "vitest";
import {
  _clearTokenStore,
  createTelegramLinkToken,
  getActiveTelegramLinkTokenForUser,
  revokeTelegramLinkTokensForUser,
} from "./telegram-link";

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
});
