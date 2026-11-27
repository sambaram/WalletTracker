import { describe, expect, it } from "vitest";
import type { ActivityIntelligence, NormalizedActivity } from "./solana-activity";
import {
  isShareableActivity,
  normalizedFromObservation,
  observationFromNormalized,
  type ObservationFact,
} from "./observation-facts";

const ADDRESS = "So11111111111111111111111111111111111111112";
const SIGNATURE = "5".repeat(64);

function intelligence(overrides: Partial<ActivityIntelligence> = {}): ActivityIntelligence {
  return {
    is_signer: true,
    is_fee_payer: true,
    is_writable: true,
    has_sol_balance_change: true,
    has_token_balance_change: true,
    wallet_fee_lamports: 5000,
    transaction_fee_lamports: 5000,
    involvement: "SIGNER_FEE_PAYER",
    token_metadata_status: "complete",
    wallet: {
      is_signer: true,
      is_fee_payer: true,
      is_writable: true,
      has_sol_balance_change: true,
      has_token_balance_change: true,
      wallet_fee_lamports: 5000,
      transaction_fee_lamports: 5000,
      involvement: "SIGNER_FEE_PAYER",
    },
    mev_tip: null,
    failure: null,
    ...overrides,
  };
}

function normalized(overrides: Partial<NormalizedActivity> = {}): NormalizedActivity {
  return {
    signature: SIGNATURE,
    slot: 123,
    block_time: "2026-11-27T00:00:00.000Z",
    status: "success",
    fee_lamports: 5000,
    classification: "swap",
    token_deltas: [{ mint: "Mint111", amountDelta: "1000", decimals: 6, uiAmountDelta: 0.001 }],
    token_metadata_status: "complete",
    intelligence: intelligence(),
    ...overrides,
  };
}

describe("observation-facts: conversion", () => {
  it("round-trips a normalized row losslessly", () => {
    const fact = observationFromNormalized(ADDRESS, "rpc.example.com", normalized());
    expect(fact).toMatchObject({
      address: ADDRESS,
      signature: SIGNATURE,
      status: "success",
      classification: "swap",
      source_host: "rpc.example.com",
    });
    expect(fact.intelligence?.involvement).toBe("SIGNER_FEE_PAYER");

    const restored = normalizedFromObservation(fact);
    expect(restored).not.toBeNull();
    expect(restored).toMatchObject({
      signature: SIGNATURE,
      slot: 123,
      status: "success",
      classification: "swap",
      token_metadata_status: "complete",
    });
    expect(restored?.token_deltas).toEqual(fact.token_deltas);
    expect(restored?.intelligence).toBe(fact.intelligence);
  });

  it("refuses facts whose involvement cannot be proven", () => {
    const fact = observationFromNormalized(ADDRESS, null, normalized());
    expect(normalizedFromObservation({ ...fact, intelligence: null })).toBeNull();
  });

  it("refuses statuses/classifications outside the closed schema sets", () => {
    const fact: ObservationFact = observationFromNormalized(ADDRESS, null, normalized());
    expect(normalizedFromObservation({ ...fact, status: "pending" as never })).toBeNull();
    expect(normalizedFromObservation({ ...fact, classification: "buy" as never })).toBeNull();
    expect(normalizedFromObservation({ ...fact, token_deltas: null as never })).toBeNull();
  });

  it("defaults token metadata to unavailable when the fact predates the field", () => {
    const fact = observationFromNormalized(ADDRESS, null, normalized());
    const legacyIntelligence = { ...fact.intelligence } as ActivityIntelligence;
    delete (legacyIntelligence as { token_metadata_status?: unknown }).token_metadata_status;
    const restored = normalizedFromObservation({ ...fact, intelligence: legacyIntelligence });
    expect(restored?.token_metadata_status).toBe("unavailable");
  });
});

describe("observation-facts: shareability", () => {
  it("shares signer and writable-target activity", () => {
    expect(isShareableActivity(normalized())).toBe(true);
    expect(
      isShareableActivity(
        normalized({ intelligence: intelligence({ involvement: "WRITABLE_TARGET" }) }),
      ),
    ).toBe(true);
  });

  it("never promotes dust or third-party observations into the shared mesh", () => {
    expect(
      isShareableActivity(
        normalized({ intelligence: intelligence({ involvement: "OBSERVED_ONLY" }) }),
      ),
    ).toBe(false);
    expect(
      isShareableActivity(
        normalized({ intelligence: intelligence({ involvement: "THIRD_PARTY" }) }),
      ),
    ).toBe(false);
  });
});
