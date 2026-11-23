import { describe, expect, it, vi, beforeEach } from "vitest";
import { handleCronSyncRequest } from "./cron-endpoint.server";

describe("Cron endpoint authentication & handling (/api/cron/sync-wallets)", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  it("rejects unsupported HTTP methods (e.g. DELETE, PUT) with 405 Method Not Allowed", async () => {
    const reqDelete = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "DELETE",
    });
    const resDelete = await handleCronSyncRequest(reqDelete);
    expect(resDelete.status).toBe(405);
    const bodyDelete = await resDelete.json();
    expect(bodyDelete.error).toContain("Method not allowed");
    expect(resDelete.headers.get("allow")).toBe("GET, POST");

    const reqPut = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "PUT",
    });
    const resPut = await handleCronSyncRequest(reqPut);
    expect(resPut.status).toBe(405);
  });

  it("returns 500 when neither LOVABLE_CRON_SECRET nor CRON_SECRET is configured", async () => {
    delete process.env["LOVABLE_CRON_SECRET"];
    delete process.env["CRON_SECRET"];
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
      method: "GET",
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
      method: "GET",
      headers: { authorization: "Bearer invalid-attempt" },
    });
    const res = await handleCronSyncRequest(req);
    const text = await res.text();
    expect(text).not.toContain("sensitive-cron-secret-12345");
  });

  it("authenticates successfully via GET for Vercel Cron with CRON_SECRET", async () => {
    delete process.env["LOVABLE_CRON_SECRET"];
    process.env["CRON_SECRET"] = "vercel-cron-secret-77777";

    const reqVercel = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "GET",
      headers: { authorization: "Bearer vercel-cron-secret-77777" },
    });
    const res = await handleCronSyncRequest(reqVercel);
    // Auth succeeds, proceeds to DB logic (not 401 and not 405)
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(405);
  });

  it("authenticates successfully when Authorization token matches rotated previous secret", async () => {
    process.env["LOVABLE_CRON_SECRET"] = "new-primary-secret-99999";
    process.env["LOVABLE_CRON_SECRET_PREVIOUS"] = "old-rotated-secret-88888";

    // Simulate request with previous secret
    const reqPrevious = new Request("http://localhost:3000/api/cron/sync-wallets", {
      method: "POST",
      headers: { authorization: "Bearer old-rotated-secret-88888" },
    });
    const res = await handleCronSyncRequest(reqPrevious);
    // Authentication succeeded, so it proceeds to DB connection (not 401 and not 405)
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(405);
  });

  it("proceeds past 503 when allow_unlocked=1 is provided even if lease is unavailable", async () => {
    process.env["CRON_SECRET"] = "secret-allow-unlocked";
    const req = new Request("http://localhost:3000/api/cron/sync-wallets?allow_unlocked=1", {
      method: "POST",
      headers: { authorization: "Bearer secret-allow-unlocked" },
    });
    const res = await handleCronSyncRequest(req);
    expect(res.status).not.toBe(503);
    expect(res.status).not.toBe(401);
  });
});
