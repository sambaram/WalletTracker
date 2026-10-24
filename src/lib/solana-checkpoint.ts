/**
 * Pure checkpoint logic for incremental activity ingestion.
 *
 * Kept separate from the server function so the stop rules and checkpoint
 * advancement can be unit-tested without an RPC endpoint or database.
 */

/**
 * Returns the newest-first slice of signatures that still need processing.
 *
 * Signatures arrive newest-first, so the stored checkpoint marks the boundary:
 * everything strictly before it is new. Three cases:
 *   - no stored checkpoint   -> first sync; the whole page is interesting.
 *   - checkpoint not in page -> the page is entirely new; return all of it.
 *   - checkpoint in page     -> return only the entries before it.
 */
export function sliceNewSignatures<T extends { signature: string }>(
  page: readonly T[],
  checkpoint: string | null,
  maxToProcess: number,
): { pending: T[]; reachedCheckpoint: boolean } {
  const bounded = page.slice(0, maxToProcess);
  if (checkpoint === null) return { pending: bounded, reachedCheckpoint: false };

  const index = bounded.findIndex((entry) => entry.signature === checkpoint);
  if (index === -1) return { pending: bounded, reachedCheckpoint: false };
  return { pending: bounded.slice(0, index), reachedCheckpoint: true };
}

/**
 * Computes the checkpoint to persist after a sync.
 *
 * The checkpoint may only advance over activity that was fully processed. If
 * the run stopped early (e.g. rate limiting), advancing would permanently skip
 * the unprocessed transactions, so we return null and leave the stored value
 * untouched.
 *
 * `processed` is newest-first and ordered as it was ingested, so its LAST
 * element is the oldest transaction we completed this run — the correct new
 * boundary.
 */
export function nextCheckpoint(
  processedNewestFirst: readonly { signature: string }[],
  opts: { stoppedEarly: boolean },
): string | null {
  if (opts.stoppedEarly) return null;
  const oldest = processedNewestFirst[processedNewestFirst.length - 1];
  return oldest?.signature ?? null;
}
