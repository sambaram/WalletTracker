import { describe, expect, it } from "vitest";
import { deriveAlertEvents } from "./alert-events";

/**
 * Deduplication contract for alert events.
 *
 * The key is `wallet_activity.id`. These tests pin the properties that make a
 * retried sync unable to produce duplicate alert events:
 *  - the input is only what the activity insert actually created;
 *  - ids are de-duplicated and normalised;
 *  - the result carries NOTHING a caller could use to choose an owner.
 *
 * Offline: no database, no network.
 */

const ids = (events: ReturnType<typeof deriveAlertEvents>) => events.map((e) => e.activity_id);

describe("deriveAlertEvents - deduplication key", () => {
  it("emits one event per newly inserted activity id", () => {
    expect(ids(deriveAlertEvents(["a1", "a2"]))).toEqual(["a1", "a2"]);
  });

  it("collapses repeated ids to a single event", () => {
    // Defensive: a batch could list the same row twice even though the unique
    // constraint would refuse a second insert of it.
    expect(ids(deriveAlertEvents(["a1", "a2", "a1", "a3", "a2"]))).toEqual(["a1", "a2", "a3"]);
  });

  it("is idempotent: deriving twice yields the same key set", () => {
    const first = deriveAlertEvents(["a1", "a2", "a1"]);
    const second = deriveAlertEvents([...ids(first), "a2"]);
    expect(ids(second)).toEqual(ids(first));
    expect(ids(second)).toEqual(["a1", "a2"]);
  });

  it("produces nothing for a retried sync (no newly inserted rows)", () => {
    // A retried sync re-offers the same signatures; ignoreDuplicates filters all
    // of them, so `.select("id")` returns nothing. No ids => no events.
    expect(deriveAlertEvents([])).toEqual([]);
  });

  it("preserves first-appearance order so delivery is stable", () => {
    expect(ids(deriveAlertEvents(["b", "a", "c", "a"]))).toEqual(["b", "a", "c"]);
  });

  it("drops blank and whitespace-only ids rather than emitting a bogus key", () => {
    expect(ids(deriveAlertEvents(["", "   ", "a1", "\t"]))).toEqual(["a1"]);
  });

  it("trims surrounding whitespace so ' a1 ' and 'a1' are the same key", () => {
    expect(ids(deriveAlertEvents([" a1 ", "a1"]))).toEqual(["a1"]);
  });

  it("the emitted event carries ONLY the deduplication key", () => {
    const events = deriveAlertEvents(["a1"]);
    expect(events).toHaveLength(1);
    expect(Object.keys(events[0]!)).toEqual(["activity_id"]);
  });

  it("cannot carry an owner, wallet, signature, or classification", () => {
    // Ownership is derived by the database from the parent activity row. The
    // shape makes client-supplied attribution impossible by construction.
    const [event] = deriveAlertEvents(["a1"]) as unknown as [Record<string, unknown>];
    for (const forbidden of ["user_id", "userId", "wallet_id", "address", "signature", "status"]) {
      expect(event).not.toHaveProperty(forbidden);
    }
  });
});
