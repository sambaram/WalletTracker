import { describe, expect, it, beforeEach } from "vitest";
import {
  CreditBudget,
  drainRpcEconomyPending,
  estimateUsdSaved,
  getRpcEconomySnapshot,
  parseRpcMethodWeights,
  peekRpcEconomyPending,
  readDailyCreditBudget,
  readRunCreditBudget,
  readUsdPerCredit,
  recordBudgetRejection,
  recordObservationReuse,
  recordRpcCall,
  recordRpcCreditsSaved,
  resetRpcEconomy,
  rpcCreditWeight,
} from "./rpc-economy";

describe("rpc-economy: method weights", () => {
  it("defaults every known monitoring method to one credit", () => {
    for (const method of [
      "getSignaturesForAddress",
      "getTransaction",
      "getBalance",
      "getTokenAccountsByOwner",
      "getMultipleAccounts",
    ]) {
      expect(rpcCreditWeight(method, {})).toBe(1);
    }
    expect(rpcCreditWeight("someUnlistedMethod", {})).toBe(1);
  });

  it("accepts a valid JSON override and ignores invalid entries", () => {
    const weights = parseRpcMethodWeights({
      RPC_CREDIT_WEIGHTS_JSON:
        '{"getProgramAccounts":10,"getTransaction":2,"bad":"x","negative":-1,"zero":0}',
    });
    expect(weights["getProgramAccounts"]).toBe(10);
    expect(weights["getTransaction"]).toBe(2);
    expect(weights["bad"]).toBeUndefined();
    expect(weights["negative"]).toBeUndefined();
    expect(weights["zero"]).toBeUndefined();
  });

  it("falls back to defaults on malformed JSON instead of throwing", () => {
    expect(() => parseRpcMethodWeights({ RPC_CREDIT_WEIGHTS_JSON: "{not json" })).not.toThrow();
    expect(parseRpcMethodWeights({ RPC_CREDIT_WEIGHTS_JSON: "[]" })["getTransaction"]).toBe(1);
  });
});

describe("rpc-economy: counters", () => {
  beforeEach(() => resetRpcEconomy());

  it("separates spent, cached, coalesced and reused savings", () => {
    recordRpcCall("getTransaction", "shared");
    recordRpcCall("getSignaturesForAddress", "dedicated");
    recordRpcCreditsSaved("getTransaction", 2, "cache");
    recordRpcCreditsSaved("getSignaturesForAddress", 1, "coalesced");
    recordObservationReuse(3);
    recordBudgetRejection(1);

    const snapshot = getRpcEconomySnapshot();
    expect(snapshot.spentCredits).toBe(2);
    expect(snapshot.savedCredits).toBe(6); // 2 tx cache + 1 sig coalesced + 3 tx reuse
    expect(snapshot.cacheHits).toBe(2);
    expect(snapshot.coalescedCalls).toBe(1);
    expect(snapshot.observationsReused).toBe(3);
    expect(snapshot.budgetRejections).toBe(1);
    expect(snapshot.savedRatio).toBeCloseTo(6 / 8, 5);
    expect(snapshot.byMethod["getTransaction"]).toEqual({ spent: 1, saved: 5 });
  });

  it("counts deferred wallet polls as saved signature reads", () => {
    recordRpcCreditsSaved("getSignaturesForAddress", 4, "deferred");
    const snapshot = getRpcEconomySnapshot();
    expect(snapshot.savedCredits).toBe(4);
    expect(snapshot.cacheHits).toBe(0);
    expect(snapshot.coalescedCalls).toBe(0);
  });

  it("drains pending ledger entries exactly once", () => {
    recordRpcCall("getTransaction", "shared");
    recordRpcCreditsSaved("getTransaction", 2, "cache");

    const pending = peekRpcEconomyPending();
    expect(pending).toHaveLength(2);

    const drained = drainRpcEconomyPending();
    expect(drained).toHaveLength(2);
    expect(drained.find((entry) => entry.kind === "spent")).toMatchObject({
      provider: "shared",
      method: "getTransaction",
      events: 1,
      credits: 1,
    });
    expect(drained.find((entry) => entry.kind === "saved")?.credits).toBe(2);
    expect(peekRpcEconomyPending()).toHaveLength(0);

    // Lifetime counters survive draining; only pending deltas reset.
    expect(getRpcEconomySnapshot().spentCredits).toBe(1);
    expect(getRpcEconomySnapshot().savedCredits).toBe(2);
  });
});

describe("rpc-economy: credit treasury", () => {
  beforeEach(() => resetRpcEconomy());

  it("is a no-op when disabled", () => {
    const budget = new CreditBudget({ credits: 0 });
    expect(budget.enabled).toBe(false);
    expect(budget.tryConsume("getTransaction")).toBe(true);
    expect(budget.spent).toBe(0);
    expect(budget.remaining).toBe(Number.POSITIVE_INFINITY);
  });

  it("refuses a call that would exceed the limit and records a rejection", () => {
    const budget = new CreditBudget({ credits: 2 });
    expect(budget.tryConsume("getTransaction")).toBe(true);
    expect(budget.tryConsume("getTransaction")).toBe(true);
    expect(budget.tryConsume("getTransaction")).toBe(false);
    expect(budget.spent).toBe(2);
    expect(budget.remaining).toBe(0);
    expect(getRpcEconomySnapshot().budgetRejections).toBe(1);
  });

  it("respects method weights", () => {
    const original = process.env["RPC_CREDIT_WEIGHTS_JSON"];
    process.env["RPC_CREDIT_WEIGHTS_JSON"] = '{"getProgramAccounts":5}';
    try {
      const budget = new CreditBudget({ credits: 4 });
      expect(budget.tryConsume("getProgramAccounts")).toBe(false);
      expect(budget.spent).toBe(0);
    } finally {
      if (original === undefined) delete process.env["RPC_CREDIT_WEIGHTS_JSON"];
      else process.env["RPC_CREDIT_WEIGHTS_JSON"] = original;
    }
  });
});

describe("rpc-economy: configuration and USD estimate", () => {
  it("reads budgets and treats unset/invalid as disabled", () => {
    expect(readRunCreditBudget({})).toBe(0);
    expect(readRunCreditBudget({ RPC_RUN_CREDIT_BUDGET: "50" })).toBe(50);
    expect(readRunCreditBudget({ RPC_RUN_CREDIT_BUDGET: "-5" })).toBe(0);
    expect(readDailyCreditBudget({})).toBe(0);
    expect(readDailyCreditBudget({ RPC_DAILY_CREDIT_BUDGET: "100000" })).toBe(100000);
  });

  it("returns null USD rather than inventing a provider price", () => {
    expect(readUsdPerCredit({})).toBeNull();
    expect(estimateUsdSaved(1000, null)).toBeNull();
    expect(estimateUsdSaved(1000, 0.0002)).toBe(0.2);
    expect(estimateUsdSaved(0, 0.0002)).toBe(0);
  });
});
