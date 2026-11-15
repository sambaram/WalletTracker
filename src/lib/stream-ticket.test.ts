import { describe, expect, it, beforeEach } from "vitest";
import {
  issueStreamTicket,
  redeemStreamTicket,
  __resetStreamTicketsForTests,
  STREAM_TICKET_TTL_MS,
} from "./stream-ticket.server";

/**
 * Security tests for the live-activity stream ticket.
 *
 * Replaces the previous design where the session JWT was placed in the stream
 * URL. The properties that must hold, or the credential-leak fix is fake:
 *   1. ticket is bound to one user AND one wallet
 *   2. ticket is single-use (no replay)
 *   3. ticket expires
 *   4. tickets are unguessable and mutually distinct
 */
describe("Stream ticket security", () => {
  beforeEach(() => {
    __resetStreamTicketsForTests();
  });

  it("issues a ticket that redeems to its exact binding", () => {
    const { ticket } = issueStreamTicket({ userId: "user-1", walletId: "wallet-1" });
    const binding = redeemStreamTicket(ticket);

    expect(binding).toEqual({ userId: "user-1", walletId: "wallet-1" });
  });

  it("is SINGLE-USE: a second redemption returns null (no replay)", () => {
    const { ticket } = issueStreamTicket({ userId: "user-1", walletId: "wallet-1" });

    expect(redeemStreamTicket(ticket)).not.toBeNull();
    // A stolen copy of the ticket is useless after the legitimate holder uses it.
    expect(redeemStreamTicket(ticket)).toBeNull();
    expect(redeemStreamTicket(ticket)).toBeNull();
  });

  it("binds the ticket to the wallet it was issued for", () => {
    const { ticket } = issueStreamTicket({ userId: "user-1", walletId: "wallet-1" });
    const binding = redeemStreamTicket(ticket);

    // The handler compares binding.walletId against the requested walletId.
    expect(binding?.walletId).toBe("wallet-1");
    expect(binding?.walletId).not.toBe("wallet-2");
  });

  it("EXPIRES after the TTL", () => {
    const start = 1_000_000;
    const { ticket, expiresAt } = issueStreamTicket(
      { userId: "user-1", walletId: "wallet-1" },
      start,
    );

    expect(expiresAt).toBe(start + STREAM_TICKET_TTL_MS);

    // One millisecond past expiry: rejected.
    expect(redeemStreamTicket(ticket, start + STREAM_TICKET_TTL_MS + 1)).toBeNull();
  });

  it("remains valid up to the TTL boundary", () => {
    const start = 2_000_000;
    const { ticket } = issueStreamTicket({ userId: "user-1", walletId: "wallet-1" }, start);
    expect(redeemStreamTicket(ticket, start + STREAM_TICKET_TTL_MS - 1)).not.toBeNull();
  });

  it("issues unique, high-entropy tickets", () => {
    const tickets = new Set<string>();
    for (let i = 0; i < 200; i++) {
      tickets.add(issueStreamTicket({ userId: "u", walletId: "w" }).ticket);
    }
    expect(tickets.size).toBe(200);

    // 16 random bytes base64url-encoded => 22 chars.
    for (const t of tickets) {
      expect(t.length).toBeGreaterThanOrEqual(20);
      expect(t).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });

  it("rejects an unknown ticket", () => {
    expect(redeemStreamTicket("not-a-real-ticket")).toBeNull();
  });

  it("keeps tickets for different wallets independent", () => {
    const a = issueStreamTicket({ userId: "user-1", walletId: "wallet-a" }).ticket;
    const b = issueStreamTicket({ userId: "user-1", walletId: "wallet-b" }).ticket;

    expect(a).not.toBe(b);
    expect(redeemStreamTicket(a)?.walletId).toBe("wallet-a");
    expect(redeemStreamTicket(b)?.walletId).toBe("wallet-b");
  });
});
