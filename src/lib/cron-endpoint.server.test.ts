import { describe, expect, it, vi, beforeEach } from "vitest";
import { handleCronSyncRequest } from "./cron-endpoint.server";

describe("Cron endpoint authentication & handling (/api/cron/sync-wallets)", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  it("rejects non-POST methods with 405 Method Not Allowed", async () => {
    const req = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "GET",
    });
    const res = await handleCronSyncRequest(req);
    expect(res.status).toBe(405);
    const body = await res.json();
    expect(body.error).toContain("Method not allowed");
  });

  it("returns 500 when LOVABLE_CRON_SECRET is not configured", async () => {
    delete process.env["LOVABLE_CRON_SECRET"];
    const req = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "POST",
      headers: { authorization: "Bearer some-token" },
    });
    const res = await handleCronSyncRequest(req);
    expect(res.status).toBe(500);
  });

  it("returns 401 when Authorization header is missing or malformed", async () => {
    process.env["LOVABLE_CRON_SECRET"] = "super-secret-cron-token";

    const reqMissing = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "POST",
    });
    const resMissing = await handleCronSyncRequest(reqMissing);
    expect(resMissing.status).toBe(401);

    const reqMalformed = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "POST",
      headers: { authorization: "Basic dXNlcjpwYXNz" },
    });
    const resMalformed = await handleCronSyncRequest(reqMalformed);
    expect(resMalformed.status).toBe(401);
  });

  it("returns 401 when Authorization token does not match secret", async () => {
    process.env["LOVABLE_CRON_SECRET"] = "super-secret-cron-token";

    const reqWrong = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "POST",
      headers: { authorization: "Bearer wrong-token" },
    });
    const resWrong = await handleCronSyncRequest(reqWrong);
    expect(resWrong.status).toBe(401);
  });

  it("never exposes secret token values in responses or errors", async () => {
    process.env["LOVABLE_CRON_SECRET"] = "sensitive-cron-secret-12345";

    const req = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "POST",
      headers: { authorization: "Bearer invalid-attempt" },
    });
    const res = await handleCronSyncRequest(req);
    const text = await res.text();
    expect(text).not.toContain("sensitive-cron-secret-12345");
  });

  it("authenticates successfully when Authorization token matches rotated previous secret", async () => {
    process.env["LOVABLE_CRON_SECRET"] = "new-primary-secret-99999";
    process.env["LOVABLE_CRON_SECRET_PREVIOUS"] = "old-rotated-secret-88888";

    // Simulate database failure so we test auth passed without needing a live DB
    const reqPrevious = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "POST",
      headers: { authorization: "Bearer old-rotated-secret-88888" },
    });
    const res = await handleCronSyncRequest(reqPrevious);
    // Authentication succeeded, so it proceeds to DB connection (500 in test environment without live credentials, NOT 401)
    expect(res.status).not.toBe(401);
  });
});
