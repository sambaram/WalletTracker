/**
 * Alert-event derivation for newly ingested activity.
 *
 * SCOPE: this module is deliberately PURE and DB-free. It does NOT persist
 * anything, reference a table, send messages, or run on a schedule.
 *
 * Why it exists: the alert event for a transaction is identified by the
 * `wallet_activity.id` of the row that was *newly inserted*, because that id is
 * created exactly once (at insert), is never updated, and inherits the parent
 * row's `unique (wallet_id, signature)` guarantee. See
 * docs/alert-event-persistence.md for the design, threat review, and why a
 * dedicated table is blocked by the migration classifier today.
 *
 * The interesting property is the input contract: `runSync` passes only the ids
 * a `.select("id")` returned from an `ignoreDuplicates` upsert, i.e. only rows
 * THIS run created. A retried sync therefore yields no ids at all, which is what
 * makes retrying unable to produce duplicate alert events.
 */
export type AlertEventCandidate = {
  /** `wallet_activity.id` - the deterministic deduplication key. */
  activity_id: string;
};

/**
 * Normalises the ids returned by the activity insert into alert-event
 * candidates.
 *
 * Rules, all order-independent except for the output order:
 *  - ids are de-duplicated (defensive: the unique constraint should already
 *    prevent a repeat, but a batch insert could still list one twice);
 *  - blank/whitespace ids are dropped rather than emitted;
 *  - relative order of first appearance is preserved, so the result is stable
 *    for tests and for chronological delivery later on.
 *
 * Deliberately does NOT accept - and cannot accept - a `user_id`, wallet id,
 * signature, or classification from the caller: ownership is derived by the
 * database from the parent activity row, never here.
 */
export function deriveAlertEvents(insertedActivityIds: readonly string[]): AlertEventCandidate[] {
  const seen = new Set<string>();
  const events: AlertEventCandidate[] = [];

  for (const raw of insertedActivityIds) {
    if (typeof raw !== "string") continue;
    const activity_id = raw.trim();
    if (activity_id.length === 0) continue;
    if (seen.has(activity_id)) continue;
    seen.add(activity_id);
    events.push({ activity_id });
  }

  return events;
}
