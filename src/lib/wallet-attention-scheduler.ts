/**
 * Attention-Weighted Wallet Polling ("Proof-of-Attention").
 *
 * WHY THIS EXISTS
 * ---------------
 * A fair round-robin cron still spends one `getSignaturesForAddress` credit on
 * every wallet every cycle, whether that wallet has traded in the last minute
 * or the last three months. For a monitoring product the long tail is dormant:
 * most tracked wallets are quiet most of the time, yet they consume the same
 * RPC budget as a whale mid-session.
 *
 * This module computes, purely, how long a wallet should wait before its next
 * observation:
 *
 *   - Activity resets the streak and schedules the next check at the base
 *     cadence (the cron interval).
 *   - Each consecutive idle observation doubles the wait, capped.
 *   - A small jitter prevents every dormant wallet from becoming due on the
 *     same tick (a thundering herd that would spike the RPC semaphore).
 *
 * The cron query filters on `next_sync_at`, so a dormant wallet simply is not
 * selected — the saving is structural, not best-effort.
 *
 * This module is pure so the schedule can be tested without a database. The
 * database columns it feeds are added by migration 0021.
 */

export const ATTENTION_BASE_INTERVAL_MS = 5 * 60 * 1000;
export const ATTENTION_MAX_INTERVAL_MS = 60 * 60 * 1000;
/** Streak >= this value is treated as maximally dormant (delay capped anyway). */
export const ATTENTION_MAX_IDLE_STREAK = 6;
export const ATTENTION_JITTER_RATIO = 0.15;

export type WalletActivityVerdict = {
  /** True when the run produced new activity for this wallet. */
  hadActivity: boolean;
};

export type WalletPollPlan = {
  idleStreak: number;
  delayMs: number;
  nextSyncAt: string;
};

export type ComputeWalletPollPlanInput = {
  hadActivity: boolean;
  previousIdleStreak?: number | null;
  nowMs?: number;
  baseIntervalMs?: number;
  maxIntervalMs?: number;
  jitterRatio?: number;
  /** Injectable RNG for deterministic tests. Returns [0, 1). */
  random?: () => number;
};

function clampStreak(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(Math.floor(value), ATTENTION_MAX_IDLE_STREAK);
}

/** Advances the idle streak: any activity resets it to zero. */
export function nextIdleStreak(
  previousIdleStreak: number | null | undefined,
  hadActivity: boolean,
): number {
  if (hadActivity) return 0;
  return Math.min(clampStreak(previousIdleStreak) + 1, ATTENTION_MAX_IDLE_STREAK);
}

/**
 * Delay before the next check for a given streak.
 *
 * streak 0 (active) -> base
 * streak 1          -> base
 * streak 2          -> 2 * base
 * streak 3          -> 4 * base
 * streak 4+         -> capped at max
 *
 * The first idle observation still retries at the base cadence: a single quiet
 * cycle is not evidence of dormancy, and missing a burst right after a quiet
 * minute is the worst failure mode for an alerting product.
 */
export function attentionIntervalMs(
  idleStreak: number,
  options: { baseIntervalMs?: number; maxIntervalMs?: number } = {},
): number {
  const base = Math.max(1_000, options.baseIntervalMs ?? ATTENTION_BASE_INTERVAL_MS);
  const max = Math.max(base, options.maxIntervalMs ?? ATTENTION_MAX_INTERVAL_MS);
  const streak = clampStreak(idleStreak);
  if (streak <= 1) return Math.min(base, max);
  const exponent = Math.min(streak - 1, 10);
  return Math.min(max, base * 2 ** exponent);
}

/**
 * Computes the complete polling plan for one wallet after a sync attempt.
 *
 * A failure is NOT activity: callers should leave the streak untouched and
 * schedule a retry at the base cadence, because a failed observation proves
 * nothing about the wallet's behaviour.
 */
export function computeWalletPollPlan(input: ComputeWalletPollPlanInput): WalletPollPlan {
  const base = Math.max(1_000, input.baseIntervalMs ?? ATTENTION_BASE_INTERVAL_MS);
  const max = Math.max(base, input.maxIntervalMs ?? ATTENTION_MAX_INTERVAL_MS);
  const jitterRatio = Math.max(0, Math.min(0.5, input.jitterRatio ?? ATTENTION_JITTER_RATIO));
  const random = input.random ?? Math.random;

  const idleStreak = nextIdleStreak(input.previousIdleStreak, input.hadActivity);
  const interval = attentionIntervalMs(idleStreak, { baseIntervalMs: base, maxIntervalMs: max });
  const jitter = 1 + (random() * 2 - 1) * jitterRatio;
  const delayMs = Math.max(1_000, Math.round(interval * jitter));
  const nowMs = input.nowMs ?? Date.now();

  return {
    idleStreak,
    delayMs,
    nextSyncAt: new Date(nowMs + delayMs).toISOString(),
  };
}

/**
 * Computes the retry plan for a failed observation without changing the streak.
 * A failure must never escalate backoff: the wallet may be extremely active.
 */
export function computeFailureRetryPlan(input: {
  previousIdleStreak?: number | null;
  nowMs?: number;
  baseIntervalMs?: number;
  random?: () => number;
  jitterRatio?: number;
}): WalletPollPlan {
  const base = Math.max(1_000, input.baseIntervalMs ?? ATTENTION_BASE_INTERVAL_MS);
  const jitterRatio = Math.max(0, Math.min(0.5, input.jitterRatio ?? ATTENTION_JITTER_RATIO));
  const random = input.random ?? Math.random;
  const delayMs = Math.max(1_000, Math.round(base * (1 + (random() * 2 - 1) * jitterRatio)));
  return {
    idleStreak: clampStreak(input.previousIdleStreak),
    delayMs,
    nextSyncAt: new Date((input.nowMs ?? Date.now()) + delayMs).toISOString(),
  };
}

/**
 * Is a wallet due for an observation?
 *
 * Null/absent means "never scheduled" and is due immediately — that is the
 * correct state for a newly added wallet and for deployments that predate the
 * scheduler.
 */
export function isWalletDue(
  nextSyncAt: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!nextSyncAt) return true;
  const parsed = Date.parse(nextSyncAt);
  return Number.isNaN(parsed) ? true : parsed <= nowMs;
}

/**
 * Estimated signature reads avoided by deferral, for the savings ledger.
 *
 * Each skipped wallet costs one saved `getSignaturesForAddress` call per cron
 * cycle it misses. This is an estimate by construction: the worker only knows
 * how many wallets it did NOT select, not what they would have done.
 */
export function estimateDeferredSignatureSavings(
  deferredWallets: number,
  cyclesSkipped = 1,
): number {
  if (!Number.isFinite(deferredWallets) || deferredWallets <= 0) return 0;
  if (!Number.isFinite(cyclesSkipped) || cyclesSkipped <= 0) return 0;
  return Math.floor(deferredWallets * cyclesSkipped);
}
