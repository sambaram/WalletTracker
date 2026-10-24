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
