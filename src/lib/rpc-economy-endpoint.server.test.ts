import { beforeEach, describe, expect, it } from "vitest";
import { handleRpcEconomyRequest } from "./rpc-economy-endpoint.server";
import {
  recordObservationReuse,
  recordRpcCall,
  recordRpcCreditsSaved,
  resetRpcEconomy,
} from "./rpc-economy";

type EconomyBody = {
  ok: boolean;
  window_days: number;
  live: {
    spent_credits: number;
    saved_credits: number;
    observations_reused: number;
    cache_hits: number;
  };
  ledger: { available: boolean; totals: { savedCredits: number } };
  treasury: { daily_budget_credits: number | null };
  pricing: { usd_per_credit: number | null; estimated_usd_saved: number | null };
};

describe("GET /api/rpc-economy", () => {
  beforeEach(() => resetRpcEconomy());

  it("reports live spend, savings and reuse without any provider coordinates", async () => {
    recordRpcCall("getTransaction", "shared");
    recordRpcCreditsSaved("getTransaction", 2, "cache");
    recordRpcCreditsSaved("getSignaturesForAddress", 3, "deferred");
    recordObservationReuse(4);

    const res = await handleRpcEconomyRequest(
      new Request("https://app.example/api/rpc-economy?days=7"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("max-age=30");

    const body = (await res.json()) as unknown as EconomyBody;
    expect(body.ok).toBe(true);
    expect(body.window_days).toBe(7);
    expect(body.live.spent_credits).toBe(1);
    expect(body.live.saved_credits).toBe(9);
    expect(body.live.observations_reused).toBe(4);
    expect(body.live.cache_hits).toBe(2);
    expect(body.pricing.usd_per_credit).toBeNull();
    expect(body.pricing.estimated_usd_saved).toBeNull();
    expect(body.treasury.daily_budget_credits).toBeNull();

    // No host, URL, key, address or signature may appear in the payload.
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("quicknode");
    expect(serialized).not.toContain("https://");
    expect(serialized).not.toContain("So111");
  });

  it("degrades to live-only when the durable ledger is unavailable", async () => {
    const res = await handleRpcEconomyRequest(new Request("https://app.example/api/rpc-economy"));
    const body = (await res.json()) as unknown as EconomyBody;
    expect(body.ledger.available).toBe(false);
    expect(body.ledger.totals.savedCredits).toBe(0);
  });

  it("clamps the requested window", async () => {
    const res = await handleRpcEconomyRequest(
      new Request("https://app.example/api/rpc-economy?days=100000"),
    );
    const body = (await res.json()) as unknown as EconomyBody;
    expect(body.window_days).toBe(90);
  });

  it("rejects non-GET methods and supports HEAD", async () => {
    const post = await handleRpcEconomyRequest(
      new Request("https://app.example/api/rpc-economy", { method: "POST" }),
    );
    expect(post.status).toBe(405);

    const head = await handleRpcEconomyRequest(
      new Request("https://app.example/api/rpc-economy", { method: "HEAD" }),
    );
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });
});
