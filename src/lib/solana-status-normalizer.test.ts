import { describe, expect, it } from "vitest";
import { normalizeActivity, normalizeStatus } from "./solana-activity";

/**
 * BLK-P0-01 regression suite: Solana activity status truthfulness.
 *
 * Contract:
 *  - `success` requires an explicit `err: null` from transaction metadata.
 *  - A missing/pruned transaction body is never evidence of success.
 *  - A malformed error representation (scalar, array, empty object) is never
 *    evidence of failure either: it stays `unknown`.
 *  - A non-empty plain object keyed by a Solana error variant (InstructionError,
 *    InsufficientFundsForFee, AccountInUse, Custom errors, ...) is a real
 *    failure and must be `failed`.
 */
describe("Solana status normalization — truthfulness invariants", () => {
  it("reports success only for an explicit null metadata error", () => {
    expect(normalizeStatus({ err: null }, null)).toBe("success");
    expect(normalizeStatus({ err: null }, { SomeError: 1 })).toBe("success");
  });

  it("decodes InstructionError and Custom variants as failed", () => {
    expect(normalizeStatus({ err: { InstructionError: [0, { Custom: 6000 }] } }, null)).toBe(
      "failed",
    );
    expect(normalizeStatus({ err: { InstructionError: [2, "InvalidAccountData"] } }, null)).toBe(
      "failed",
    );
    expect(normalizeStatus({ err: { InstructionError: [0, "InsufficientFunds"] } }, null)).toBe(
      "failed",
    );
  });

  it("decodes top-level transaction error variants as failed", () => {
    expect(normalizeStatus({ err: { InsufficientFundsForFee: {} } }, null)).toBe("failed");
    expect(normalizeStatus({ err: { AccountInUse: {} } }, null)).toBe("failed");
    expect(normalizeStatus({ err: { DuplicateInstruction: 0 } }, null)).toBe("failed");
  });

  it("never manufactures success when the transaction body is missing", () => {
    expect(normalizeStatus(null, null)).toBe("unknown");
    expect(normalizeStatus(undefined, null)).toBe("unknown");
    expect(normalizeStatus(null, undefined)).toBe("unknown");
    expect(normalizeStatus(undefined, undefined)).toBe("unknown");
  });

  it("keeps empty and malformed error representations unknown on both paths", () => {
    for (const malformed of [{}, [], "", "BlockhashNotFound", 0, 123, false, true]) {
      expect(normalizeStatus({ err: malformed }, null)).toBe("unknown");
      expect(normalizeStatus(null, malformed)).toBe("unknown");
    }
  });

  it("uses a well-formed signature error only when the body is unavailable", () => {
    expect(normalizeStatus(null, { InstructionError: [1, { Custom: 1 }] })).toBe("failed");
    // Metadata presence (even without an err field) beats the fallback: the
    // signature listing can never stand in for an incomplete body.
    expect(normalizeStatus({}, { InstructionError: [1, { Custom: 1 }] })).toBe("unknown");
  });

  it("propagates unknown into normalizeActivity when the transaction is unavailable", () => {
    const row = normalizeActivity(
      { signature: "5" + "s".repeat(63), slot: 1, err: null },
      null,
    );
    expect(row?.status).toBe("unknown");
    expect(row?.classification).toBe("unknown");
    expect(row?.intelligence.involvement).toBe("UNKNOWN");
  });

  it("reports a signature-only failure without inventing a classification", () => {
    const row = normalizeActivity(
      {
        signature: "5" + "t".repeat(63),
        slot: 2,
        err: { InstructionError: [0, "InsufficientFunds"] },
      },
      null,
    );
    expect(row?.status).toBe("failed");
    expect(row?.classification).toBe("unknown");
    expect(row?.intelligence.failure).not.toBeNull();
  });
});
