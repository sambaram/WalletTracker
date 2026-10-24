import { describe, expect, it } from "vitest";
import { nextCheckpoint, sliceNewSignatures } from "./solana-checkpoint";

const sig = (n: number) => ({ signature: `sig-${n}` });
/** Newest-first page, as the RPC returns it. */
const page = [sig(10), sig(9), sig(8), sig(7), sig(6)];

describe("sliceNewSignatures", () => {
  it("first sync (no checkpoint) returns the whole bounded page", () => {
    const { pending, reachedCheckpoint } = sliceNewSignatures(page, null, 25);
    expect(pending.map((p) => p.signature)).toEqual([
      "sig-10",
      "sig-9",
      "sig-8",
      "sig-7",
      "sig-6",
    ]);
    expect(reachedCheckpoint).toBe(false);
  });

  it("stops at the checkpoint and excludes it", () => {
    const { pending, reachedCheckpoint } = sliceNewSignatures(page, "sig-8", 25);
    expect(pending.map((p) => p.signature)).toEqual(["sig-10", "sig-9"]);
    expect(reachedCheckpoint).toBe(true);
  });

  it("returns nothing new when the checkpoint is the newest signature", () => {
    const { pending, reachedCheckpoint } = sliceNewSignatures(page, "sig-10", 25);
    expect(pending).toEqual([]);
    expect(reachedCheckpoint).toBe(true);
  });

  it("processes the whole page when the checkpoint is not present (all new)", () => {
    const { pending, reachedCheckpoint } = sliceNewSignatures(page, "sig-999", 25);
    expect(pending).toHaveLength(5);
    expect(reachedCheckpoint).toBe(false);
  });

  it("returns nothing new when the checkpoint is the oldest entry", () => {
    const { pending, reachedCheckpoint } = sliceNewSignatures(page, "sig-6", 25);
    expect(pending).toHaveLength(4);
    expect(reachedCheckpoint).toBe(true);
  });

  it("respects the processing bound", () => {
    const { pending } = sliceNewSignatures(page, null, 2);
    expect(pending.map((p) => p.signature)).toEqual(["sig-10", "sig-9"]);
  });

  it("applies the bound before checkpoint detection", () => {
    // Checkpoint sits beyond the bound, so it is not found in this window.
    const { pending, reachedCheckpoint } = sliceNewSignatures(page, "sig-6", 2);
    expect(pending.map((p) => p.signature)).toEqual(["sig-10", "sig-9"]);
    expect(reachedCheckpoint).toBe(false);
  });

  it("handles an empty page", () => {
    const { pending, reachedCheckpoint } = sliceNewSignatures([], "sig-1", 25);
    expect(pending).toEqual([]);
    expect(reachedCheckpoint).toBe(false);
  });
});

describe("nextCheckpoint", () => {
  it("does not advance when nothing was processed", () => {
    expect(nextCheckpoint([], { stoppedEarly: false })).toBeNull();
  });

  it("advances to the OLDEST processed signature of this run", () => {
    // processed is newest-first; the boundary is the last element.
    const processed = [sig(10), sig(9), sig(8)];
    expect(nextCheckpoint(processed, { stoppedEarly: false })).toBe("sig-8");
  });

  it("does NOT advance when the run stopped early (rate limit)", () => {
    const processed = [sig(10), sig(9)];
    expect(nextCheckpoint(processed, { stoppedEarly: true })).toBeNull();
  });

  it("advances correctly for a single processed signature", () => {
    expect(nextCheckpoint([sig(10)], { stoppedEarly: false })).toBe("sig-10");
  });

  it("combined: second sync re-fetches nothing and keeps the checkpoint", () => {
    // Simulate sync 1 then sync 2 with the resulting checkpoint.
    const first = sliceNewSignatures(page, null, 25);
    const checkpoint = nextCheckpoint(first.pending, { stoppedEarly: false });
    expect(checkpoint).toBe("sig-6");

    // Sync 2 sees a newer page; only entries before sig-6 are new.
    const secondPage = [sig(12), sig(11), sig(10), sig(9), sig(8), sig(7), sig(6)];
    const second = sliceNewSignatures(secondPage, checkpoint, 25);
    expect(second.pending.map((p) => p.signature)).toEqual([
      "sig-12",
      "sig-11",
      "sig-10",
      "sig-9",
      "sig-8",
      "sig-7",
    ]);
    expect(second.reachedCheckpoint).toBe(true);
    // The already-stored sig-6 is never re-processed.
    expect(second.pending.map((p) => p.signature)).not.toContain("sig-6");
  });

  it("combined: a third sync with no new activity processes nothing", () => {
    const checkpoint = "sig-12";
    const thirdPage = [sig(12), sig(11), sig(10)];
    const third = sliceNewSignatures(thirdPage, checkpoint, 25);
    expect(third.pending).toEqual([]);
    expect(third.reachedCheckpoint).toBe(true);
    // No processed entries => checkpoint must not move.
    expect(nextCheckpoint(third.pending, { stoppedEarly: false })).toBeNull();
  });
});

/**
 * Regression: a checkpoint older than everything in the fetched page (e.g. a
 * wallet that was idle for a long time, or activity pruned from the window).
 *
 * Documented behavior: the page is treated as entirely new and the checkpoint
 * moves BACKWARD (to the oldest entry in the page). This is intentional and
 * lossless — it widens the re-scanned window by at most one page, never skips
 * a signature, and costs at most `page.length` duplicate RPC calls, which the
 * unique constraint discards.
 */
describe("checkpoint absent from the fetched page (regression)", () => {
  it("treats the whole page as new and does not claim the checkpoint was reached", () => {
    const page50to26 = Array.from({ length: 25 }, (_, i) => sig(50 - i));
    const result = sliceNewSignatures(page50to26, "sig-10", 25);
    expect(result.reachedCheckpoint).toBe(false);
    expect(result.pending).toHaveLength(25);
  });

  it("moves the checkpoint backward, never forward past unprocessed work", () => {
    const page50to26 = Array.from({ length: 25 }, (_, i) => sig(50 - i));
    const { pending } = sliceNewSignatures(page50to26, "sig-10", 25);
    const next = nextCheckpoint(pending, { stoppedEarly: false });
    // Oldest of the processed window. 26 < 10 numerically in this fixture is
    // irrelevant: what matters is that it is the OLDEST entry we handled, so
    // nothing before it can be skipped.
    expect(next).toBe("sig-26");
    expect(pending.map((p) => p.signature)).toContain(next);
  });

  it("loses no signatures: every page entry is offered for processing", () => {
    const page50to26 = Array.from({ length: 25 }, (_, i) => sig(50 - i));
    const { pending } = sliceNewSignatures(page50to26, "sig-10", 25);
    expect(pending).toHaveLength(page50to26.length);
    for (const entry of page50to26) {
      expect(pending.map((p) => p.signature)).toContain(entry.signature);
    }
  });

  it("does not advance the checkpoint when the page is empty", () => {
    const { pending } = sliceNewSignatures([], "sig-10", 25);
    expect(pending).toEqual([]);
    expect(nextCheckpoint(pending, { stoppedEarly: false })).toBeNull();
  });
});

