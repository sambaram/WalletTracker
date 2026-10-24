import { describe, expect, it } from "vitest";
import { buildRepairPatch, selectRepairCandidates, type RepairCandidate } from "./solana-repair";

const row = (n: number, over: Partial<RepairCandidate> = {}): RepairCandidate => ({
  id: `id-${n}`,
  signature: `sig-${n}`,
  status: "unknown",
  fee_lamports: null,
  attempts: 0,
  ...over,
});

const none = new Set<string>();
const opts = (over: Partial<Parameters<typeof selectRepairCandidates>[1]> = {}) => ({
  attemptedThisSync: none,
  maxCandidates: 3,
  maxAttempts: 3,
  ...over,
});

describe("selectRepairCandidates", () => {
  it("caps the selection at maxCandidates", () => {
    const rows = [row(1), row(2), row(3), row(4), row(5)];
    const picked = selectRepairCandidates(rows, opts({ maxCandidates: 3 }));
    expect(picked).toHaveLength(3);
    expect(picked.map((r) => r.signature)).toEqual(["sig-1", "sig-2", "sig-3"]);
  });

  it("does not retry rows that reached the attempt limit", () => {
    const rows = [row(1, { attempts: 3 }), row(2, { attempts: 4 }), row(3, { attempts: 2 })];
    const picked = selectRepairCandidates(rows, opts());
    expect(picked.map((r) => r.signature)).toEqual(["sig-3"]);
  });

  it("skips signatures already attempted in the current sync", () => {
    const rows = [row(1), row(2), row(3)];
    const picked = selectRepairCandidates(
      rows,
      opts({ attemptedThisSync: new Set(["sig-1", "sig-3"]) }),
    );
    expect(picked.map((r) => r.signature)).toEqual(["sig-2"]);
  });

  it("ignores rows that already have a known status", () => {
    const rows = [row(1, { status: "success" }), row(2, { status: "failed" }), row(3)];
    const picked = selectRepairCandidates(rows, opts());
    expect(picked.map((r) => r.signature)).toEqual(["sig-3"]);
  });

  it("ignores rows that already have a fee", () => {
    const rows = [row(1, { fee_lamports: 5000 }), row(2, { fee_lamports: 0 }), row(3)];
    const picked = selectRepairCandidates(rows, opts());
    expect(picked.map((r) => r.signature)).toEqual(["sig-3"]);
  });

  it("treats a zero fee as present data, not as missing", () => {
    const picked = selectRepairCandidates([row(1, { fee_lamports: 0 })], opts());
    expect(picked).toEqual([]);
  });

  it("returns nothing for an empty candidate list", () => {
    expect(selectRepairCandidates([], opts())).toEqual([]);
  });

  it("handles maxCandidates of zero safely", () => {
    expect(selectRepairCandidates([row(1)], opts({ maxCandidates: 0 }))).toEqual([]);
  });
});

describe("buildRepairPatch", () => {
  const existing = { status: "unknown", fee_lamports: null };

  it("produces a patch when the status became known", () => {
    const patch = buildRepairPatch(existing, {
      status: "success",
      fee_lamports: 5000,
      classification: "transfer",
      token_deltas: [],
    });
    expect(patch).not.toBeNull();
    expect(patch?.status).toBe("success");
    expect(patch?.fee_lamports).toBe(5000);
  });

  it("produces a patch when only the fee was gained", () => {
    const patch = buildRepairPatch(existing, {
      status: "unknown",
      fee_lamports: 5000,
      classification: "unknown",
      token_deltas: [],
    });
    expect(patch).not.toBeNull();
    expect(patch?.fee_lamports).toBe(5000);
  });

  it("returns null when the new data is no better (incomplete)", () => {
    const patch = buildRepairPatch(existing, {
      status: "unknown",
      fee_lamports: null,
      classification: "unknown",
      token_deltas: [],
    });
    expect(patch).toBeNull();
  });

  it("never overwrites good existing data with unknown data", () => {
    const patch = buildRepairPatch(
      { status: "success", fee_lamports: 5000 },
      { status: "unknown", fee_lamports: null, classification: "unknown", token_deltas: [] },
    );
    expect(patch).toBeNull();
  });

  it("never downgrades a known status to a different known status", () => {
    const patch = buildRepairPatch(
      { status: "success", fee_lamports: 5000 },
      { status: "failed", fee_lamports: 5000, classification: "other", token_deltas: [] },
    );
    expect(patch).toBeNull();
  });

  it("preserves a zero fee when the status became known", () => {
    const patch = buildRepairPatch(existing, {
      status: "failed",
      fee_lamports: 0,
      classification: "other",
      token_deltas: [],
    });
    expect(patch?.fee_lamports).toBe(0);
  });
});
