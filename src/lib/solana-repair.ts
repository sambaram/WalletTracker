/**
 * Pure selection logic for the bounded metadata-repair pass.
 *
 * A row is a repair candidate when:
 *   - status is 'unknown'          (no evidence was available at write time)
 *   - fee_lamports IS NULL         (its metadata never resolved)
 *   - attempts < maxAttempts       (retry budget not exhausted)
 *   - its signature was not already attempted in this sync
 *
 * The result is capped so a repair pass can never issue unbounded RPC calls.
 * Kept pure and here so the rules are unit-testable without a database.
 */

export type RepairCandidate = {
  id: string;
  signature: string;
  status: string;
  fee_lamports: number | null;
  attempts: number;
};

export function selectRepairCandidates(
  rows: readonly RepairCandidate[],
  opts: { attemptedThisSync: ReadonlySet<string>; maxCandidates: number; maxAttempts: number },
): RepairCandidate[] {
  const selected: RepairCandidate[] = [];
  for (const row of rows) {
    if (selected.length >= Math.max(0, opts.maxCandidates)) break;
    if (row.status !== "unknown") continue;
    if (row.fee_lamports !== null) continue;
    if (row.attempts >= opts.maxAttempts) continue;
    if (opts.attemptedThisSync.has(row.signature)) continue;
    selected.push(row);
  }
  return selected;
}

/**
 * Decides whether a re-fetched transaction carries enough metadata to improve
 * a degraded row.
 *
 * "Improve" means the new data has authoritative transaction metadata that the
 * stored row lacked. We never replace good data with worse, so this only
 * returns a patch when the new status is no longer 'unknown', or when it is
 * still 'unknown' but a fee is now known.
 */
export function buildRepairPatch(
  existing: { status: string; fee_lamports: number | null },
  repaired: {
    status: string;
    fee_lamports: number | null;
    classification: string;
    token_deltas: unknown;
  },
): {
  status: string;
  fee_lamports: number | null;
  classification: string;
  token_deltas: unknown;
} | null {
  const wasUnknown = existing.status === "unknown";
  const nowKnown = repaired.status !== "unknown";
  const feeGained = existing.fee_lamports === null && repaired.fee_lamports !== null;

  if (!wasUnknown && !feeGained) return null;
  if (!nowKnown && !feeGained) return null;

  return {
    status: repaired.status,
    fee_lamports: repaired.fee_lamports,
    classification: repaired.classification,
    token_deltas: repaired.token_deltas,
  };
}
