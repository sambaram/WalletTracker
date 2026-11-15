/**
 * Short-lived, single-use tickets for authenticating the live-activity SSE stream.
 *
 * WHY THIS EXISTS
 * ---------------
 * `EventSource` cannot send custom headers, so the original implementation put
 * the user's full session JWT in the stream URL:
 *
 *     /api/live-activity?walletId=...&token=<JWT>
 *
 * A bearer JWT in a URL leaks into reverse-proxy and CDN access logs, browser
 * history, and `Referer` headers, and stays valid for the token's full lifetime.
 * That is a credential-confidentiality defect (not an authorization one: wallet
 * ownership was, and still is, enforced via RLS).
 *
 * WHAT THIS REPLACES IT WITH
 * --------------------------
 * The client asks a normal authenticated server function for a ticket, then puts
 * only the opaque ticket in the URL. A ticket is:
 *   - random (128 bits, unsuitable for guessing)
 *   - bound to exactly one (userId, walletId) pair
 *   - single-use (consumed atomically on redemption)
 *   - short-lived (60 seconds)
 *
 * Stealing it from a log yields at most one already-consumed, narrowly-scoped,
 * nearly-expired value.
 *
 * STORAGE
 * -------
 * In-process Map, matching the existing process-local architecture (the QuickNode
 * WebSocket multiplexer is also process-local; see quicknode-wss.server.ts).
 *
 * KNOWN LIMITATION, STATED HONESTLY: with multiple serverless instances, a ticket
 * issued by instance A and redeemed on instance B will be rejected, causing one
 * SSE reconnect. The client already implements backoff reconnection
 * (useLiveActivity.ts), so the failure mode is a brief delay, not a broken
 * feature. A shared store (Redis / a DB table) would remove it; that is a
 * deliberate post-MVP scaling decision, not an oversight.
 */

import { randomBytes } from "node:crypto";

/** How long an issued ticket stays redeemable. */
export const STREAM_TICKET_TTL_MS = 60_000;

/**
 * Hard cap on concurrently outstanding tickets, so a client that requests many
 * tickets without redeeming them cannot grow this map without bound.
 */
export const STREAM_TICKET_MAX_OUTSTANDING = 10_000;

export type StreamTicketBinding = {
  userId: string;
  walletId: string;
};

type StoredTicket = StreamTicketBinding & { expiresAt: number };

const tickets = new Map<string, StoredTicket>();

/** Removes expired entries. Called opportunistically on issue/redeem. */
function sweep(now: number): void {
  for (const [key, value] of tickets) {
    if (value.expiresAt <= now) tickets.delete(key);
  }
}

/** Test-only: clear all outstanding tickets. */
export function __resetStreamTicketsForTests(): void {
  tickets.clear();
}

/**
 * Issues a ticket bound to one user and one wallet.
 * Returns the opaque ticket string and its absolute expiry timestamp.
 */
export function issueStreamTicket(
  binding: StreamTicketBinding,
  now: number = Date.now(),
): { ticket: string; expiresAt: number } {
  sweep(now);

  // Bound growth. If a caller floods issues without redeeming, fail closed by
  // evicting nothing and refusing, rather than silently dropping other users'
  // valid tickets.
  if (tickets.size >= STREAM_TICKET_MAX_OUTSTANDING) {
    throw new Error("STREAM_TICKET_CAPACITY_EXCEEDED");
  }

  const ticket = randomBytes(16).toString("base64url");
  const expiresAt = now + STREAM_TICKET_TTL_MS;
  tickets.set(ticket, { ...binding, expiresAt });
  return { ticket, expiresAt };
}

/**
 * Redeems a ticket exactly once.
 *
 * Returns the bound (userId, walletId) when the ticket is valid, unexpired, and
 * unused. The entry is deleted on ANY redemption attempt so a stolen ticket
 * cannot be replayed — including replay by the legitimate holder.
 */
export function redeemStreamTicket(
  ticket: string,
  now: number = Date.now(),
): StreamTicketBinding | null {
  const stored = tickets.get(ticket);
  if (!stored) return null;

  // Single-use: remove regardless of validity outcome.
  tickets.delete(ticket);

  if (stored.expiresAt <= now) return null;

  return { userId: stored.userId, walletId: stored.walletId };
}
