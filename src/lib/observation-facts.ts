/**
 * Chain Observation Facts — the tenant-neutral unit of the Observation Mesh.
 *
 * WHY THIS EXISTS
 * ---------------
 * `wallet_activity` is tenant-scoped: the same on-chain transaction observed for
 * two users who track the same wallet is stored twice, and — worse — used to be
 * fetched from the RPC twice. A normalized activity row is not user data: it is
 * a fact about a public chain, keyed by `(address, signature)`. This module
 * defines that fact shape and the lossless conversions between it and
 * `NormalizedActivity`.
 *
 * The fact is stored in the service-role-only `chain_observations` table. It is
 * deliberately separate from `wallet_activity` because authenticated users have
 * INSERT rights on their own activity rows; sharing those rows across tenants
 * would let one tenant fabricate another tenant's intelligence. Only server
 * code can write observations.
 *
 * Pure by design: no I/O, no Supabase, no Node built-ins.
 */

import type {
  ActivityClassification,
  ActivityIntelligence,
  ActivityStatus,
  NormalizedActivity,
  TokenDelta,
} from "./solana-activity";

export type ObservationFact = {
  /** Solana address the fact describes. */
  address: string;
  /** Transaction signature. Unique within an address. */
  signature: string;
  slot: number | null;
  /** ISO-8601 or null when the RPC did not report a block time. */
  block_time: string | null;
  status: ActivityStatus;
  fee_lamports: number | null;
  classification: ActivityClassification;
  /** Token balance changes exactly as normalized. Never priced. */
  token_deltas: TokenDelta[];
  /**
   * Wallet-role intelligence for THIS address. Null means the row predates
   * intelligence tracking or the RPC could not resolve it; such facts are not
   * reused because their involvement cannot be trusted.
   */
  intelligence: ActivityIntelligence | null;
  /** Redacted RPC host that produced the fact (never credentials). */
  source_host: string | null;
};

export type ObservationLookup = (
  address: string,
  signatures: readonly string[],
) => Promise<Map<string, ObservationFact>>;

export type ObservationRecorder = (facts: readonly ObservationFact[]) => Promise<void>;

/**
 * Converts a normalized activity row into a shared fact.
 *
 * Callers must only pass rows that survived noise filtering: mesh facts are
 * inserted into every future tenant's feed, so observed-only dust must not be
 * promoted into the shared layer.
 */
export function observationFromNormalized(
  address: string,
  sourceHost: string | null,
  activity: NormalizedActivity,
): ObservationFact {
  return {
    address,
    signature: activity.signature,
    slot: activity.slot,
    block_time: activity.block_time,
    status: activity.status,
    fee_lamports: activity.fee_lamports,
    classification: activity.classification,
    token_deltas: activity.token_deltas,
    intelligence: activity.intelligence ?? null,
    source_host: sourceHost,
  };
}

/**
 * Reconstructs a normalized row from a shared fact.
 *
 * Returns null when the fact cannot be safely reused:
 *   - no intelligence object (involvement would be unprovable), or
 *   - a status/classification outside the closed schema sets.
 *
 * Refusing an untrusted fact is always safe: the caller falls back to the
 * normal RPC path.
 */
export function normalizedFromObservation(fact: ObservationFact): NormalizedActivity | null {
  if (!fact.intelligence || typeof fact.intelligence !== "object") return null;
  if (fact.status !== "success" && fact.status !== "failed" && fact.status !== "unknown") {
    return null;
  }
  if (
    fact.classification !== "swap" &&
    fact.classification !== "transfer" &&
    fact.classification !== "other" &&
    fact.classification !== "unknown"
  ) {
    return null;
  }
  if (!Array.isArray(fact.token_deltas)) return null;

  return {
    signature: fact.signature,
    slot: fact.slot,
    block_time: fact.block_time,
    status: fact.status,
    fee_lamports: fact.fee_lamports,
    classification: fact.classification,
    token_deltas: fact.token_deltas,
    token_metadata_status: fact.intelligence.token_metadata_status ?? "unavailable",
    intelligence: fact.intelligence,
  };
}

/**
 * True when a normalized row is substantive enough to share.
 *
 * Mirrors the ingestion drop rule in `runSync`: OBSERVED_ONLY and THIRD_PARTY
 * rows are dust/MEV observations, not the tracked wallet's own actions.
 */
export function isShareableActivity(activity: NormalizedActivity): boolean {
  const involvement = activity.intelligence?.involvement;
  return involvement !== "OBSERVED_ONLY" && involvement !== "THIRD_PARTY";
}
