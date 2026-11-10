import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { handleLiveActivityStreamRequest } from "./live-activity-stream.server";

describe("Live Activity Stream Endpoint (live-activity-stream.server.ts)", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      SUPABASE_URL: "https://test.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
      SUPABASE_SECRET_KEY: "test-secret-key",
      SOLANA_RPC_URL: "https://rpc.example.com",
    };
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it("rejects non-GET requests with 405 Method Not Allowed", async () => {
    const req = new Request("http://localhost:3000/api/live-activity", { method: "POST" });
    const res = await handleLiveActivityStreamRequest(req);
    expect(res.status).toBe(405);
  });

  it("rejects requests missing an authentication token with 401", async () => {
    const req = new Request("http://localhost:3000/api/live-activity?walletId=bae63646-2d3d-4006-a03e-d0f63ad8ca8e", {
      method: "GET",
    });
    const res = await handleLiveActivityStreamRequest(req);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toContain("Missing authentication token");
  });

  it("rejects requests missing walletId with 400", async () => {
    const req = new Request("http://localhost:3000/api/live-activity?token=fake-token", {
      method: "GET",
    });
    const res = await handleLiveActivityStreamRequest(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("Missing walletId parameter");
  });
});
