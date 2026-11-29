/**
 * Pure scam, phishing, and tracking-noise detection for Solana activity.
 *
 * This module performs no I/O. Every verdict is derived only from the supplied
 * on-chain activity data. It never estimates token prices, USD values, or PnL.
 *
 * "THREAT_SCAMMER" is reserved for deterministic combinations of observed
 * evidence, such as a lookalike address receiving micro-value, an AML sanction
 * match, or repeated unsolicited token airdrops. A single ambiguous signal is
 * reported as suspicious/noise instead of being promoted to a scam accusation.
 */

import {
  HIGH_RISK_AND_BRIDGE_PROGRAMS,
  type AmlProgramCategory,
  type AmlTransactionRisk,
} from "./aml-sanctions";

export type TrackingNoiseLevel =
  "HIGH_SIGNAL" | "BRIDGE_OR_PRIVACY" | "NOISE_OBSERVED" | "NOISE_DUST" | "THREAT_SCAMMER";

export type ScamSignalCode =
  | "LOOKALIKE_PREFIX"
  | "LOOKALIKE_SUFFIX"
  | "LOOKALIKE_PREFIX_AND_SUFFIX"
  | "MICRO_SOL_LOOKALIKE_TRANSFER"
  | "ZERO_TOKEN_LOOKALIKE_TRANSFER"
  | "UNSOLICITED_TOKEN_AIRDROP"
  | "MULTIPLE_UNRECOGNIZED_MINTS"
  | "REPEATED_UNSOLICITED_MINT"
  | "FRACTIONAL_TOKEN_LOT"
  | "REPEATED_FAILED_TOKEN_ACTIVITY"
  | "OFAC_COUNTERPARTY"
  | "BRIDGE_OR_PRIVACY_PROGRAM"
  | "MICRO_SOL_DUST";

export type ScamSignalSeverity = "info" | "warning" | "critical";

export type ScamSignal = {
  code: ScamSignalCode;
  severity: ScamSignalSeverity;
  description: string;
  address?: string;
  mint?: string;
};

export type DetectorTokenDelta = {
  mint: string;
  amountDelta?: string | number | bigint | null;
  uiAmountDelta?: number | null;
  decimals?: number;
};

export type ScamActivityLike = {
  id?: string;
  signature?: string;
  status?: string | null;
  classification?: string | null;
  involvement?: string | null;
  isSigner?: boolean | null;
  is_signer?: boolean | null;
  isFeePayer?: boolean | null;
  is_fee_payer?: boolean | null;
  solDeltaLamports?: string | number | bigint | null;
  sol_delta_lamports?: string | number | bigint | null;
  tokenDeltas?: readonly DetectorTokenDelta[] | null;
  token_deltas?: readonly DetectorTokenDelta[] | null;
  tokenMetadataStatus?: string | null;
  token_metadata_status?: string | null;
  failureMessage?: string | null;
  failure_message?: string | null;
  failureProgramId?: string | null;
  failure_program_id?: string | null;
  programIds?: readonly string[] | null;
  aml?: AmlTransactionRisk | null;
};

export type CounterpartyTransfer = {
  address: string;
  direction?: "inbound" | "outbound" | "unknown";
  /** Native SOL moved by this counterparty entry, in lamports. */
  transferLamports?: string | number | bigint | null;
  /** Alias used by activity rows that store a signed SOL delta. */
  solDeltaLamports?: string | number | bigint | null;
  tokenDeltas?: readonly DetectorTokenDelta[] | null;
};

export type LookalikeMatchKind = "prefix_and_suffix" | "prefix_only" | "suffix_only";

export type LookalikeCandidate = {
  address: string;
  match: LookalikeMatchKind;
  prefixMatch: boolean;
  suffixMatch: boolean;
  transferLamports: bigint | null;
  hasMicroSolTransfer: boolean;
  hasZeroTokenTransfer: boolean;
  isPoisoningAttempt: boolean;
};

export type AddressPoisoningDetection = {
  detected: boolean;
  trackedAddress: string;
  candidates: LookalikeCandidate[];
  attacks: LookalikeCandidate[];
  signals: ScamSignal[];
};

export type AddressPoisoningOptions = {
  prefixLength?: number;
  suffixLength?: number;
  /** Defaults to 50,000 lamports (0.00005 SOL). */
  microTransferLamports?: bigint | number | string;
};

export type SpamTokenRiskLevel = "NONE" | "SUSPICIOUS" | "PHISHING";

export type SpamTokenDetection = {
  riskLevel: SpamTokenRiskLevel;
  hasSpam: boolean;
  unsolicitedMints: string[];
  unrecognizedMints: string[];
  fractionalLotMints: string[];
  repeatedFailedAttempts: number;
  signals: ScamSignal[];
};

export type SpamTokenDetectionOptions = {
  /**
   * Mints already established in the wallet's history. Any other mint received
   * without the wallet signing is treated as unrecognized, not automatically
   * malicious.
   */
  knownMints?: readonly string[];
  /** Defaults to 50,000 lamports (0.00005 SOL). */
  microSolThresholdLamports?: bigint | number | string;
  /** Number of repeated failures before emitting a warning. Defaults to 2. */
  repeatedFailureThreshold?: number;
};

export type AlertActionTypes = "buy" | "sell" | "both";
export type AlertMarketCapFilter = "any" | "under_5m" | "over_10m";

export type TrackingAlertPreferences = {
  hideObservedOnly: boolean;
  hideMicroDust: boolean;
  alertOnAmlThreat: boolean;
  /** Minimum absolute SOL movement, expressed in SOL rather than lamports. */
  minSolThreshold: number;
  /**
   * Conviction gate for BUY alerts: 0 = deliver every buy, otherwise only
   * deliver a buy at least this multiple of the wallet's own 30D average (or
   * its first buy of the mint when `alertOnFirstTokenBuy` is on).
   */
  minConvictionMultiple: number;
  /** Keep the first buy of a mint visible even below the size multiple. */
  alertOnFirstTokenBuy: boolean;
  /** Minimum trade size in USD; Free is pinned to $100 by `alert-noise.ts`. */
  minTradeUsd: number;
  /** SOL fallback used only when a USD value cannot be established. */
  minTradeSol: number;
  /** Which swap directions are delivered. Free is pinned to buy-only. */
  alertActionTypes: AlertActionTypes;
  /** Market-cap band (Pro). "under_5m" / "over_10m" / "any". */
  marketCapFilter: AlertMarketCapFilter;
  /** Pro: deliver only 2+ wallet confluence BUYs inside the look-back window. */
  confluenceOnly: boolean;
  /** Deliver plain transfers / fresh-wallet funding (default off). */
  alertOnTransfers: boolean;
  /** Fold split/DCA orders for one wallet+token into one message. 0 = off. */
  dcaCooldownSeconds: number;
};

export const DEFAULT_TRACKING_ALERT_PREFERENCES: Readonly<TrackingAlertPreferences> = {
  hideObservedOnly: true,
  hideMicroDust: true,
  alertOnAmlThreat: true,
  minSolThreshold: 0,
  minConvictionMultiple: 0,
  alertOnFirstTokenBuy: true,
  minTradeUsd: 100,
  minTradeSol: 0.25,
  alertActionTypes: "both",
  marketCapFilter: "any",
  confluenceOnly: false,
  alertOnTransfers: false,
  dcaCooldownSeconds: 180,
};

export type TrackingClassificationContext = {
  trackedAddress?: string | null;
  counterparties?: readonly CounterpartyTransfer[];
  knownMints?: readonly string[];
  sampleActivities?: readonly ScamActivityLike[];
  programIds?: readonly string[];
};

const LAMPORTS_PER_SOL = 1_000_000_000;
const SOL_MINT = "So11111111111111111111111111111111111111112";
const DEFAULT_PREFIX_LENGTH = 4;
const DEFAULT_SUFFIX_LENGTH = 4;
const DEFAULT_MICRO_LAMPORTS = 50_000n;

function parseInteger(value: string | number | bigint | null | undefined): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    return Number.isFinite(value) && Number.isInteger(value) ? BigInt(value) : null;
  }
  if (typeof value !== "string") return null;
  const clean = value.trim();
  return /^-?\d+$/.test(clean) ? BigInt(clean) : null;
}

function absoluteBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function resolveMicroThreshold(
  value: bigint | number | string | undefined,
  fallback: bigint,
): bigint {
  const parsed = parseInteger(value ?? fallback);
  return parsed !== null && parsed >= 0n ? parsed : fallback;
}

function activityTokenDeltas(activity: ScamActivityLike): readonly DetectorTokenDelta[] {
  return activity.token_deltas ?? activity.tokenDeltas ?? [];
}

function activityIsSigner(activity: ScamActivityLike): boolean | null {
  const explicit = activity.is_signer ?? activity.isSigner;
  if (typeof explicit === "boolean") return explicit;
  const involvement = activity.involvement?.trim().toUpperCase();
  if (involvement === "OBSERVED_ONLY") return false;
  if (involvement === "SIGNER_FEE_PAYER" || involvement === "SIGNER_NON_PAYER") {
    return true;
  }
  return null;
}

function activitySolDelta(activity: ScamActivityLike): bigint | null {
  return parseInteger(activity.sol_delta_lamports ?? activity.solDeltaLamports);
}

function activityProgramIds(activity: ScamActivityLike): string[] {
  const ids = new Set<string>();
  for (const id of activity.programIds ?? []) {
    const clean = id.trim();
    if (clean) ids.add(clean);
  }
  const failureProgram = (activity.failure_program_id ?? activity.failureProgramId)?.trim();
  if (failureProgram) ids.add(failureProgram);
  for (const program of activity.aml?.flagged_programs ?? []) {
    if (program.programId) ids.add(program.programId);
  }
  return Array.from(ids);
}

function tokenDeltaIsPositive(delta: DetectorTokenDelta): boolean {
  const parsed = parseInteger(delta.amountDelta);
  if (parsed !== null) return parsed > 0n;
  return typeof delta.uiAmountDelta === "number" && delta.uiAmountDelta > 0;
}

function tokenDeltaIsZero(delta: DetectorTokenDelta): boolean {
  const parsed = parseInteger(delta.amountDelta);
  if (parsed !== null) return parsed === 0n;
  return delta.uiAmountDelta === 0;
}

function tokenDeltaIsFractionalLot(delta: DetectorTokenDelta): boolean {
  const amount = delta.uiAmountDelta;
  return typeof amount === "number" && Number.isFinite(amount) && amount > 0 && amount < 1;
}

/**
 * Compares one address against a tracked address using Solana's case-sensitive
 * base58 representation. The tracked address itself is never considered a
 * lookalike.
 */
export function looksLikeTrackedAddress(
  trackedAddress: string,
  candidateAddress: string,
  options: Pick<AddressPoisoningOptions, "prefixLength" | "suffixLength"> = {},
): { isLookalike: boolean; match: LookalikeMatchKind | null } {
  const tracked = trackedAddress.trim();
  const candidate = candidateAddress.trim();
  if (!tracked || !candidate || tracked === candidate) {
    return { isLookalike: false, match: null };
  }

  const prefixLength = Math.max(1, Math.floor(options.prefixLength ?? DEFAULT_PREFIX_LENGTH));
  const suffixLength = Math.max(1, Math.floor(options.suffixLength ?? DEFAULT_SUFFIX_LENGTH));
  if (
    tracked.length < Math.max(prefixLength, suffixLength) ||
    candidate.length < Math.max(prefixLength, suffixLength)
  ) {
    return { isLookalike: false, match: null };
  }

  const prefixMatch = candidate.slice(0, prefixLength) === tracked.slice(0, prefixLength);
  const suffixMatch = candidate.slice(-suffixLength) === tracked.slice(-suffixLength);
  if (prefixMatch && suffixMatch) {
    return { isLookalike: true, match: "prefix_and_suffix" };
  }
  if (prefixMatch) return { isLookalike: true, match: "prefix_only" };
  if (suffixMatch) return { isLookalike: true, match: "suffix_only" };
  return { isLookalike: false, match: null };
}

/**
 * Detects address-poisoning / lookalike-spoofing attempts.
 *
 * A lookalike is only an attack when it is accompanied by observed transfer
 * evidence: a micro-SOL value or an explicit zero-token delta. Similar prefix
 * or suffix alone can be coincidental and is returned as a candidate only.
 */
export function detectAddressPoisoning(
  trackedAddress: string,
  counterparties: readonly CounterpartyTransfer[],
  options: AddressPoisoningOptions = {},
): AddressPoisoningDetection {
  const tracked = trackedAddress.trim();
  const microThreshold = resolveMicroThreshold(
    options.microTransferLamports,
    DEFAULT_MICRO_LAMPORTS,
  );
  const candidates: LookalikeCandidate[] = [];
  const seen = new Set<string>();

  for (const counterparty of counterparties) {
    const address = counterparty.address.trim();
    if (!address || address === tracked || seen.has(address)) continue;
    seen.add(address);

    const comparison = looksLikeTrackedAddress(tracked, address, options);
    if (!comparison.isLookalike || comparison.match === null) continue;

    const transferLamports = parseInteger(
      counterparty.transferLamports ?? counterparty.solDeltaLamports,
    );
    const absoluteTransfer = transferLamports === null ? null : absoluteBigInt(transferLamports);
    const hasMicroSolTransfer =
      absoluteTransfer !== null && absoluteTransfer > 0n && absoluteTransfer <= microThreshold;
    const hasZeroTokenTransfer = (counterparty.tokenDeltas ?? []).some(tokenDeltaIsZero);

    candidates.push({
      address,
      match: comparison.match,
      prefixMatch: comparison.match !== "suffix_only",
      suffixMatch: comparison.match !== "prefix_only",
      transferLamports,
      hasMicroSolTransfer,
      hasZeroTokenTransfer,
      isPoisoningAttempt: hasMicroSolTransfer || hasZeroTokenTransfer,
    });
  }

  const attacks = candidates.filter((candidate) => candidate.isPoisoningAttempt);
  const signals: ScamSignal[] = [];
  for (const attack of attacks) {
    signals.push({
      code:
        attack.match === "prefix_and_suffix"
          ? "LOOKALIKE_PREFIX_AND_SUFFIX"
          : attack.match === "prefix_only"
            ? "LOOKALIKE_PREFIX"
            : "LOOKALIKE_SUFFIX",
      severity: "critical",
      description:
        attack.match === "prefix_and_suffix"
          ? "Counterparty matches both the first and last four characters of the tracked address."
          : "Counterparty shares an edge match with the tracked address.",
      address: attack.address,
    });
    if (attack.hasMicroSolTransfer) {
      signals.push({
        code: "MICRO_SOL_LOOKALIKE_TRANSFER",
        severity: "critical",
        description: `Lookalike address moved ${absoluteBigInt(attack.transferLamports ?? 0n).toString()} lamports.`,
        address: attack.address,
      });
    }
    if (attack.hasZeroTokenTransfer) {
      signals.push({
        code: "ZERO_TOKEN_LOOKALIKE_TRANSFER",
        severity: "critical",
        description: "Lookalike address produced an explicit zero-token transfer.",
        address: attack.address,
      });
    }
  }

  return {
    detected: attacks.length > 0,
    trackedAddress: tracked,
    candidates,
    attacks,
    signals,
  };
}

/**
 * Detects known spam-airdrop and token-phishing patterns across one or more
 * activity rows.
 *
 * Unrecognized mints are established relative to `knownMints`; omission means
 * the caller has no history and all received mints are treated as unrecognized.
 * Fractional lots are evidence, not proof, and never trigger `PHISHING` alone.
 */
export function detectSpamTokenActivity(
  input: ScamActivityLike | readonly ScamActivityLike[],
  options: SpamTokenDetectionOptions = {},
): SpamTokenDetection {
  const activities = Array.isArray(input) ? input : [input];
  const knownMints = new Set(
    (options.knownMints ?? []).map((mint) => mint.trim()).filter((mint) => mint.length > 0),
  );
  const unsolicited = new Map<string, number>();
  const unrecognized = new Set<string>();
  const fractional = new Set<string>();
  const signals: ScamSignal[] = [];

  for (const activity of activities) {
    const isSigner = activityIsSigner(activity);
    const tokenDeltas = activityTokenDeltas(activity);
    for (const delta of tokenDeltas) {
      const mint = delta.mint?.trim();
      if (!mint || mint === SOL_MINT) continue;

      const isPositive = tokenDeltaIsPositive(delta);
      const isUnsolicited = isSigner === false && isPositive;
      const isUnrecognized = !knownMints.has(mint);

      if (isUnsolicited) {
        unsolicited.set(mint, (unsolicited.get(mint) ?? 0) + 1);
        signals.push({
          code: "UNSOLICITED_TOKEN_AIRDROP",
          severity: "warning",
          description: `Received ${mint} without the tracked wallet signing.`,
          mint,
        });
        if (isUnrecognized) unrecognized.add(mint);
        if (tokenDeltaIsFractionalLot(delta)) {
          fractional.add(mint);
          signals.push({
            code: "FRACTIONAL_TOKEN_LOT",
            severity: "info",
            description:
              "Received a fractional token amount; this is recorded as evidence without assigning a fiat value.",
            mint,
          });
        }
      }
    }
  }

  const failedGroups = new Map<string, number>();
  for (const activity of activities) {
    if (activity.status?.trim().toLowerCase() !== "failed") continue;
    const tokenMints = activityTokenDeltas(activity)
      .map((delta) => delta.mint?.trim())
      .filter((mint): mint is string => Boolean(mint && mint !== SOL_MINT))
      .sort();
    const program =
      (activity.failure_program_id ?? activity.failureProgramId)?.trim() ||
      activityProgramIds(activity)[0] ||
      "token_token_activity";
    const failureKey = `${program}:${tokenMints.join(",")}`;
    failedGroups.set(failureKey, (failedGroups.get(failureKey) ?? 0) + 1);
  }

  const repeatedFailureThreshold = Math.max(2, Math.floor(options.repeatedFailureThreshold ?? 2));
  let repeatedFailedAttempts = 0;
  for (const count of failedGroups.values()) {
    if (count >= repeatedFailureThreshold) {
      repeatedFailedAttempts = Math.max(repeatedFailedAttempts, count);
    }
  }

  for (const mint of Array.from(unsolicited.keys())) {
    if (!knownMints.has(mint) && (unsolicited.get(mint) ?? 0) >= 2) {
      signals.push({
        code: "REPEATED_UNSOLICITED_MINT",
        severity: "critical",
        description: `The same unrecognized token was received without signing multiple times: ${mint}.`,
        mint,
      });
    }
  }

  if (unrecognized.size >= 2) {
    signals.push({
      code: "MULTIPLE_UNRECOGNIZED_MINTS",
      severity: "critical",
      description: `Observed ${unrecognized.size} different unrecognized mints received without a wallet signature.`,
    });
  }

  if (repeatedFailedAttempts > 0) {
    signals.push({
      code: "REPEATED_FAILED_TOKEN_ACTIVITY",
      severity: "warning",
      description: `Observed ${repeatedFailedAttempts} repeated failed interactions for the same token/program context.`,
    });
  }

  const repeatedUnrecognizedMint = Array.from(unsolicited.entries()).some(
    ([mint, count]) => !knownMints.has(mint) && count >= 2,
  );
  const hasHighConfidencePhishing = unrecognized.size >= 2 || repeatedUnrecognizedMint;
  const hasSpam = unsolicited.size > 0;
  const riskLevel: SpamTokenRiskLevel = hasHighConfidencePhishing
    ? "PHISHING"
    : hasSpam || repeatedFailedAttempts > 0
      ? "SUSPICIOUS"
      : "NONE";

  return {
    riskLevel,
    hasSpam,
    unsolicitedMints: Array.from(unsolicited.keys()).sort(),
    unrecognizedMints: Array.from(unrecognized).sort(),
    fractionalLotMints: Array.from(fractional).sort(),
    repeatedFailedAttempts,
    signals,
  };
}

function hasSanctionThreat(activity: ScamActivityLike): boolean {
  const aml = activity.aml;
  if (!aml) return false;
  return (
    aml.sanctioned_counterparties.length > 0 ||
    aml.signals.some((signal) => signal.code === "OFAC_COUNTERPARTY")
  );
}

function isBridgeOrPrivacyCategory(category: AmlProgramCategory): boolean {
  return (
    category === "cross_chain_bridge" ||
    category === "privacy_protocol" ||
    category === "privacy_mixer"
  );
}

function hasBridgeOrPrivacyEvidence(
  activity: ScamActivityLike,
  context: TrackingClassificationContext,
): boolean {
  for (const program of activity.aml?.flagged_programs ?? []) {
    if (isBridgeOrPrivacyCategory(program.category)) return true;
  }
  const ids = new Set([
    ...activityProgramIds(activity),
    ...(context.programIds ?? []).map((id) => id.trim()).filter(Boolean),
  ]);
  for (const id of ids) {
    const descriptor = HIGH_RISK_AND_BRIDGE_PROGRAMS.get(id);
    if (descriptor && isBridgeOrPrivacyCategory(descriptor.category)) return true;
  }
  return false;
}

function isInboundMicroSol(activity: ScamActivityLike, threshold: bigint): boolean {
  if (activityIsSigner(activity) !== false) return false;
  const delta = activitySolDelta(activity);
  return delta !== null && delta > 0n && delta <= threshold;
}

function hasZeroTokenEvidence(activity: ScamActivityLike): boolean {
  return activityTokenDeltas(activity).some(tokenDeltaIsZero);
}

/**
 * Classifies one activity row using shared precedence for UI, cron, and alert
 * settings. When metadata is missing, ambiguous rows remain HIGH_SIGNAL so
 * callers fail open rather than silently hiding unknown activity.
 */
export function classifyTrackingNoiseLevel(
  activity: ScamActivityLike,
  context: TrackingClassificationContext = {},
): TrackingNoiseLevel {
  if (hasSanctionThreat(activity)) return "THREAT_SCAMMER";

  if (context.trackedAddress && context.counterparties?.length) {
    const poisoning = detectAddressPoisoning(context.trackedAddress, context.counterparties);
    if (poisoning.detected) return "THREAT_SCAMMER";
  }

  const sampleActivities = context.sampleActivities ?? [activity];
  const spam = detectSpamTokenActivity(
    sampleActivities,
    context.knownMints ? { knownMints: context.knownMints } : {},
  );
  if (spam.riskLevel === "PHISHING") return "THREAT_SCAMMER";

  if (hasBridgeOrPrivacyEvidence(activity, context)) return "BRIDGE_OR_PRIVACY";

  if (isInboundMicroSol(activity, DEFAULT_MICRO_LAMPORTS) || hasZeroTokenEvidence(activity)) {
    return "NOISE_DUST";
  }

  if (spam.hasSpam) return "NOISE_DUST";

  if (activity.classification === "swap") {
    return "HIGH_SIGNAL";
  }

  if (activity.involvement?.trim().toUpperCase() === "OBSERVED_ONLY") {
    return "NOISE_OBSERVED";
  }

  return "HIGH_SIGNAL";
}

function preferenceThresholdLamports(preferences: TrackingAlertPreferences): bigint {
  const sol = preferences.minSolThreshold;
  if (!Number.isFinite(sol) || sol <= 0) return 0n;
  return BigInt(Math.round(sol * LAMPORTS_PER_SOL));
}

/**
 * Applies user preferences after classification. Security threats and bridge /
 * privacy context bypass the generic low-value threshold; a user can still
 * explicitly disable AML threat alerts.
 */
export function shouldDeliverTrackingActivity(
  activity: ScamActivityLike,
  level: TrackingNoiseLevel,
  preferences: TrackingAlertPreferences = DEFAULT_TRACKING_ALERT_PREFERENCES,
): boolean {
  // DEX Swaps are high-conviction trading signals, ALWAYS deliver 100%!
  if (activity.classification === "swap") return true;
  if (level === "THREAT_SCAMMER") return preferences.alertOnAmlThreat;
  if (level === "BRIDGE_OR_PRIVACY") return true;
  if (level === "NOISE_OBSERVED" && preferences.hideObservedOnly) return false;
  if (level === "NOISE_DUST" && preferences.hideMicroDust) return false;

  const threshold = preferenceThresholdLamports(preferences);
  if (threshold > 0n) {
    const delta = activitySolDelta(activity);
    if (delta !== null && absoluteBigInt(delta) < threshold) return false;
  }

  return true;
}

export type FilteredTrackingActivities<T extends ScamActivityLike> = {
  deliver: T[];
  suppressed: Array<{ activity: T; level: TrackingNoiseLevel }>;
  counts: Record<TrackingNoiseLevel, number>;
};

/**
 * Shared high-signal filter for UI lists and cron workers.
 */
export function filterTrackingActivities<T extends ScamActivityLike>(
  activities: readonly T[],
  context: TrackingClassificationContext = {},
  preferences: TrackingAlertPreferences = DEFAULT_TRACKING_ALERT_PREFERENCES,
): FilteredTrackingActivities<T> {
  const counts: Record<TrackingNoiseLevel, number> = {
    HIGH_SIGNAL: 0,
    BRIDGE_OR_PRIVACY: 0,
    NOISE_OBSERVED: 0,
    NOISE_DUST: 0,
    THREAT_SCAMMER: 0,
  };
  const deliver: T[] = [];
  const suppressed: Array<{ activity: T; level: TrackingNoiseLevel }> = [];

  for (const activity of activities) {
    const level = classifyTrackingNoiseLevel(activity, {
      ...context,
      sampleActivities: activities,
    });
    counts[level] += 1;
    if (shouldDeliverTrackingActivity(activity, level, preferences)) {
      deliver.push(activity);
    } else {
      suppressed.push({ activity, level });
    }
  }

  return { deliver, suppressed, counts };
}
