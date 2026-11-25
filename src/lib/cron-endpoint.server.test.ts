import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  applyCronAlertNoisePrefilter,
  createCronNoiseFilteredOutboxDb,
  handleCronSyncRequest,
} from "./cron-endpoint.server";
import { DEFAULT_TRACKING_ALERT_PREFERENCES, type ScamActivityLike } from "./scam-detector";
import type { AlertActivityItem, AlertDeliveryRecord } from "./telegram-outbox.server";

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

describe("cron alert noise pre-filter", () => {
  function row(overrides: Partial<ScamActivityLike> = {}): ScamActivityLike {
    return {
      signature: "5".repeat(88),
      status: "success",
      involvement: "SIGNER_FEE_PAYER",
      is_signer: true,
      sol_delta_lamports: "-1000000000",
      token_deltas: [],
      ...overrides,
    };
  }

  it("suppresses observed-only and dust rows while prioritizing threats and size", () => {
    const observed = row({
      id: "observed",
      involvement: "OBSERVED_ONLY",
      is_signer: false,
      sol_delta_lamports: "0",
    });
    const dust = row({
      id: "dust",
      involvement: "OBSERVED_ONLY",
      is_signer: false,
      sol_delta_lamports: "1000",
    });
    const threat = row({
      id: "threat",
      sol_delta_lamports: "0",
      aml: {
        score: 100,
        level: "critical",
        sanctioned_counterparties: [
          {
            address: "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi",
            list: "OFAC_SDN",
            entityName: "Test",
            program: "OFAC",
          },
        ],
        flagged_programs: [],
        signals: [],
        counterparties_checked: 1,
      },
    });
    const large = row({ id: "large", sol_delta_lamports: "-1000000000" });
    const result = applyCronAlertNoisePrefilter([observed, dust, threat, large], {
      ...DEFAULT_TRACKING_ALERT_PREFERENCES,
      minSolThreshold: 0.01,
    });

    expect(result.deliver.map((item) => item.id)).toEqual(["threat", "large"]);
    expect(result.suppressed.map((item) => item.level)).toEqual(["NOISE_OBSERVED", "NOISE_DUST"]);
    expect(result.counts.THREAT_SCAMMER).toBe(1);
  });

  it("filters claimed outbox records before delivery and permanently retires suppressed rows", async () => {
    const claimed: AlertDeliveryRecord[] = [
      {
        user_id: "user-1",
        wallet_id: "wallet-1",
        activity_id: "noise-id",
        chat_id: "chat-1",
        status: "processing",
        attempts: 0,
        claim_version: 1,
      },
      {
        user_id: "user-1",
        wallet_id: "wallet-1",
        activity_id: "signal-id",
        chat_id: "chat-1",
        status: "processing",
        attempts: 0,
        claim_version: 1,
      },
    ];
    const details: AlertActivityItem[] = [
      {
        id: "noise-id",
        wallet_id: "wallet-1",
        signature: "n".repeat(88),
        status: "success",
        classification: "transfer",
        wallet_address: "11111111111111111111111111111111",
        involvement: "OBSERVED_ONLY",
        is_signer: false,
        sol_delta_lamports: "0",
        token_deltas: [],
      },
      {
        id: "signal-id",
        wallet_id: "wallet-1",
        signature: "s".repeat(88),
        status: "success",
        classification: "transfer",
        wallet_address: "11111111111111111111111111111111",
        involvement: "SIGNER_FEE_PAYER",
        is_signer: true,
        sol_delta_lamports: "-1000000000",
        token_deltas: [],
      },
    ];
    const markAlertFailed = vi.fn(async () => ({ success: true, error: null }));
    const base = {
      getUserLinkedChat: vi.fn(async () => ({ chatId: "chat-1", error: null })),
      enqueuePendingAlerts: vi.fn(async () => ({ count: 0, error: null })),
      claimPendingAlerts: vi.fn(async () => ({ records: claimed, error: null })),
      releaseClaimedAlert: vi.fn(async () => ({ success: true, error: null })),
      markAlertDelivered: vi.fn(async () => ({ success: true, error: null })),
      markAlertFailed,
      getActivityDetailsForAlerts: vi.fn(async () => ({
        activities: details,
        error: null,
      })),
    };
    const filtered = createCronNoiseFilteredOutboxDb(base, {
      loadPreferences: async () => ({ ...DEFAULT_TRACKING_ALERT_PREFERENCES }),
    });

    const result = await filtered.claimPendingAlerts("user-1", "wallet-1");

    expect(result.records.map((record) => record.activity_id)).toEqual(["signal-id"]);
    expect(markAlertFailed).toHaveBeenCalledWith("noise-id", 1, "noise_prefiltered", 3);
    expect(filtered.getNoiseStats()).toMatchObject({
      delivered: 1,
      suppressed: 1,
    });
  });

  it("fails open when activity metadata cannot be loaded", async () => {
    const claimed: AlertDeliveryRecord[] = [
      {
        user_id: "user-1",
        wallet_id: "wallet-1",
        activity_id: "unknown-id",
        chat_id: "chat-1",
        status: "processing",
        attempts: 0,
        claim_version: 2,
      },
    ];
    const base = {
      getUserLinkedChat: vi.fn(async () => ({ chatId: "chat-1", error: null })),
      enqueuePendingAlerts: vi.fn(async () => ({ count: 0, error: null })),
      claimPendingAlerts: vi.fn(async () => ({ records: claimed, error: null })),
      releaseClaimedAlert: vi.fn(async () => ({ success: true, error: null })),
      markAlertDelivered: vi.fn(async () => ({ success: true, error: null })),
      markAlertFailed: vi.fn(async () => ({ success: true, error: null })),
      getActivityDetailsForAlerts: vi.fn(async () => ({
        activities: [],
        error: { message: "metadata unavailable" },
      })),
    };
    const filtered = createCronNoiseFilteredOutboxDb(base, {
      loadPreferences: async () => ({ ...DEFAULT_TRACKING_ALERT_PREFERENCES }),
    });

    const result = await filtered.claimPendingAlerts("user-1", "wallet-1");
    expect(result.records).toEqual(claimed);
    expect(base.markAlertFailed).not.toHaveBeenCalled();
  });
});
