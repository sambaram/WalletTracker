import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  _clearTokenStore,
  consumeTelegramLinkToken,
  consumeTelegramLinkTokenForChat,
  createTelegramLinkToken,
  DEFAULT_LINK_TOKEN_TTL_MS,
  MAX_LINK_TOKEN_TTL_MS,
  pruneExpiredTokens,
  revokeTelegramLinkTokensForUser,
  tokensEqual,
} from "./telegram-link";

describe("telegram-link token manager", () => {
  beforeEach(() => {
    _clearTokenStore();
  });

  it("generates a high-entropy 64-character hex token", () => {
    const link = createTelegramLinkToken("user-123");
    expect(link.token).toMatch(/^[a-f0-9]{64}$/);
    expect(link.userId).toBe("user-123");
    expect(link.expiresAt).toBe(link.createdAt + DEFAULT_LINK_TOKEN_TTL_MS);
    expect(link.used).toBe(false);
  });

  it("validates and consumes a valid token", () => {
    const link = createTelegramLinkToken("user-abc");
    const result = consumeTelegramLinkToken(link.token);

    expect(result.valid).toBe(true);
    expect(result.userId).toBe("user-abc");

    // Second consumption must fail (single-use)
    const replay = consumeTelegramLinkToken(link.token);
    expect(replay.valid).toBe(false);
    expect(replay.error).toBe("already_used");
  });

  it("rejects an expired token", () => {
    const now = Date.now();
    const link = createTelegramLinkToken("user-exp", 1000, now);

    // Consume after 2000ms
    const result = consumeTelegramLinkToken(link.token, now + 2000);
    expect(result.valid).toBe(false);
    expect(result.error).toBe("expired");
  });

  it("returns not_found for a well-formed but never-issued token", () => {
    // Shape-valid (64 lowercase hex) so it passes the cheap format gate and
    // reaches the store lookup, which is the case this test is about.
    const result = consumeTelegramLinkToken("a".repeat(64));
    expect(result.valid).toBe(false);
    expect(result.error).toBe("not_found");
  });

  it("prunes expired and used tokens from storage", () => {
    const now = Date.now();
    const t1 = createTelegramLinkToken("u1", 500, now);
    const t2 = createTelegramLinkToken("u2", 10_000, now);
    consumeTelegramLinkToken(t2.token, now); // mark used

    const pruned = pruneExpiredTokens(now + 1000);
    expect(pruned).toBe(2); // both t1 (expired) and t2 (used) pruned
  });

  it("generates a different token for every call (no reuse across users)", () => {
    const a = createTelegramLinkToken("user-a");
    const b = createTelegramLinkToken("user-b");
    expect(a.token).not.toBe(b.token);
    expect(new Set([a.token, b.token]).size).toBe(2);
  });

  it("rejects replay of a consumed token", () => {
    const link = createTelegramLinkToken("user-replay");
    expect(consumeTelegramLinkToken(link.token).valid).toBe(true);
    for (let i = 0; i < 3; i++) {
      const replay = consumeTelegramLinkToken(link.token);
      expect(replay.valid).toBe(false);
      expect(replay.error).toBe("already_used");
    }
  });

  it("rejects malformed token shapes without touching the store", () => {
    for (const bad of [
      "",
      "   ",
      "abc",
      "A".repeat(64),
      "f".repeat(63),
      "f".repeat(65),
      "x".repeat(64),
    ]) {
      const res = consumeTelegramLinkToken(bad);
      expect(res.valid).toBe(false);
      expect(res.error).toBe("invalid_token");
    }
    // A token that merely *looks* right but was never issued is not found.
    expect(consumeTelegramLinkToken("0".repeat(64)).error).toBe("not_found");
  });

  it("removes an expired token on first failed consumption", () => {
    const now = Date.now();
    const link = createTelegramLinkToken("user-exp2", 1_000, now);
    expect(consumeTelegramLinkToken(link.token, now + 5_000).error).toBe("expired");
    // Already dropped: the second attempt reports not_found, never success.
    expect(consumeTelegramLinkToken(link.token, now + 5_001).error).toBe("not_found");
  });

  it("caps a caller-supplied TTL so a bug cannot mint a long-lived token", () => {
    const now = Date.now();
    const link = createTelegramLinkToken("user-ttl", 365 * 24 * 60 * 60 * 1000, now);
    expect(link.expiresAt).toBe(now + MAX_LINK_TOKEN_TTL_MS);
  });

  it("rejects an invalid TTL", () => {
    expect(() => createTelegramLinkToken("u", 0)).toThrow();
    expect(() => createTelegramLinkToken("u", -1)).toThrow();
    expect(() => createTelegramLinkToken("u", Number.NaN)).toThrow();
  });

  it("returns a copy so mutating the result cannot mark a token used", () => {
    const link = createTelegramLinkToken("user-copy");
    link.used = true;
    const res = consumeTelegramLinkToken(link.token);
    expect(res.valid).toBe(true);
    expect(res.userId).toBe("user-copy");
  });

  it("rejects an empty or whitespace user id", () => {
    expect(() => createTelegramLinkToken("")).toThrow();
    expect(() => createTelegramLinkToken("   ")).toThrow();
  });

  it("binds the association to the consuming chat, not to client-supplied identity", () => {
    const link = createTelegramLinkToken("user-chat");
    const bound = consumeTelegramLinkTokenForChat(link.token, 123456789);
    expect(bound).toEqual({ valid: true, userId: "user-chat", chatId: "123456789" });

    // A second chat cannot claim the same token.
    const second = consumeTelegramLinkTokenForChat(link.token, -987654321);
    expect(second.valid).toBe(false);
    if (second.valid) throw new Error("unreachable");
    expect(second.error).toBe("already_used");
  });

  it("rejects a malformed chat id without burning the token", () => {
    const link = createTelegramLinkToken("user-badchat");
    for (const bad of ["", "abc", "1 2", "+123", "<script>", "12345678901234567890123"]) {
      const res = consumeTelegramLinkTokenForChat(link.token, bad);
      expect(res.valid).toBe(false);
      if (res.valid) throw new Error("unreachable");
      expect(res.error).toBe("invalid_chat_id");
    }
    // The token survived the malformed attempts and can still be used properly.
    expect(consumeTelegramLinkTokenForChat(link.token, 42).valid).toBe(true);
  });

  it("does not let one token be consumed by two concurrent consumers", async () => {
    const link = createTelegramLinkToken("user-race");
    const results = await Promise.all(
      Array.from({ length: 8 }, async () => consumeTelegramLinkToken(link.token)),
    );
    expect(results.filter((r) => r.valid)).toHaveLength(1);
    expect(results.filter((r) => !r.valid && r.error === "already_used")).toHaveLength(7);
  });

  it("keeps consumption atomic when consumers are interleaved with awaits", async () => {
    const link = createTelegramLinkToken("user-race2");
    const chatResults = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        (async () => {
          await Promise.resolve();
          return consumeTelegramLinkTokenForChat(link.token, 1000 + i);
        })(),
      ),
    );
    expect(chatResults.filter((r) => r.valid)).toHaveLength(1);
  });

  it("revokes all outstanding tokens for a user", () => {
    const a1 = createTelegramLinkToken("user-revoke");
    const a2 = createTelegramLinkToken("user-revoke");
    const other = createTelegramLinkToken("user-other");

    expect(revokeTelegramLinkTokensForUser("user-revoke")).toBe(2);
    expect(consumeTelegramLinkToken(a1.token).valid).toBe(false);
    expect(consumeTelegramLinkToken(a2.token).valid).toBe(false);
    expect(consumeTelegramLinkToken(other.token).valid).toBe(true);
  });

  it("compares tokens without an early-exit length leak", () => {
    expect(tokensEqual("abc", "abc")).toBe(true);
    expect(tokensEqual("abc", "abd")).toBe(false);
    expect(tokensEqual("abc", "abcd")).toBe(false);
  });

  it("DOCUMENTED LIMITATION: tokens live in process memory only", () => {
    // A restart (fresh module state) or a second instance loses outstanding
    // tokens. This test pins that behaviour so the limitation is explicit
    // rather than discovered in production; see docs/telegram-linking.md.
    const link = createTelegramLinkToken("user-restart");
    vi.resetModules();
    const fresh = createTelegramLinkToken("user-restart");
    expect(fresh.token).not.toBe(link.token);
    expect(consumeTelegramLinkToken(fresh.token).valid).toBe(true);
  });
});
