import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { handleLiveActivityStreamRequest } from "./live-activity-stream.server";
import { issueStreamTicket, __resetStreamTicketsForTests } from "./stream-ticket.server";

/**
 * Regression tests for the SSE authentication surface.
 *
 * The original design accepted the session JWT in the stream URL, which leaks a
 * bearer credential into access logs, CDN logs, browser history and Referer
 * headers. These tests pin the replacement contract.
 */
describe("Live activity SSE authentication", () => {
  const noRpc = () => null; // short-circuits before any RPC work

  it("REJECTS a session JWT supplied via ?token=", async () => {
    __resetStreamTicketsForTests();

    const req = new Request(
      "http://localhost:3000/api/live-activity?walletId=11111111-1111-1111-1111-111111111111&token=a.b.c",
    );

    const res = await handleLiveActivityStreamRequest(req, { readConfig: noRpc });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("ticket");
  });

  it("rejects a non-GET method", async () => {
    const req = new Request("http://localhost:3000/api/live-activity", { method: "POST" });
    const res = await handleLiveActivityStreamRequest(req, { readConfig: noRpc });
    expect(res.status).toBe(405);
  });

  it("rejects a missing walletId", async () => {
    const req = new Request("http://localhost:3000/api/live-activity?ticket=abc");
    const res = await handleLiveActivityStreamRequest(req, { readConfig: noRpc });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("walletId");
  });

  it("rejects an unknown/expired ticket", async () => {
    const req = new Request(
      "http://localhost:3000/api/live-activity?walletId=11111111-1111-1111-1111-111111111111&ticket=bogus",
    );
    const res = await handleLiveActivityStreamRequest(req, { readConfig: noRpc });
    expect(res.status).toBe(401);
  });

  it("rejects a valid ticket presented for a DIFFERENT wallet", async () => {
    __resetStreamTicketsForTests();

    const { ticket } = issueStreamTicket({
      userId: "11111111-1111-1111-1111-111111111111",
      walletId: "22222222-2222-2222-2222-222222222222",
    });

    // Ticket was minted for wallet-2222 but presented for wallet-1111.
    const req = new Request(
      `http://localhost:3000/api/live-activity?walletId=11111111-1111-1111-1111-111111111111&ticket=${encodeURIComponent(ticket)}`,
    );

    const res = await handleLiveActivityStreamRequest(req, { readConfig: noRpc });
    expect(res.status).toBe(403);
  });

  it("does not accept a bearer token that is not actually a JWT", async () => {
    const req = new Request("http://localhost:3000/api/live-activity?walletId=abc", {
      headers: { authorization: "Bearer not-a-jwt" },
    });
    const res = await handleLiveActivityStreamRequest(req, { readConfig: noRpc });
    // Fails auth (401/403/500 depending on env) but must never succeed.
    expect(res.status).not.toBe(200);
  });

  it("the browser hook never puts a JWT in the stream URL", () => {
    // Source-level guard: this is the exact defect that was removed. If someone
    // reintroduces `token=` with a session token in the hook, this fails.
    const src = readFileSync(resolve(process.cwd(), "src/hooks/useLiveActivity.ts"), "utf8");

    expect(src).not.toMatch(/[?&]token=\$\{/);
    expect(src).toContain("ticket=");
    // It must not read the access token at all any more.
    expect(src).not.toMatch(/access_token\s*;\s*$/m);
  });
});
