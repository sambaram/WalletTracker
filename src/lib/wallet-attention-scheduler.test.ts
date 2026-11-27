import { describe, expect, it } from "vitest";
import {
  ATTENTION_BASE_INTERVAL_MS,
  ATTENTION_MAX_IDLE_STREAK,
  ATTENTION_MAX_INTERVAL_MS,
  attentionIntervalMs,
  computeFailureRetryPlan,
  computeWalletPollPlan,
  estimateDeferredSignatureSavings,
  isWalletDue,
  nextIdleStreak,
} from "./wallet-attention-scheduler";

const BASE = 5 * 60_000;
const MAX = 60 * 60_000;

describe("wallet-attention-scheduler: streaks", () => {
  it("resets on activity and increments on idle, capped", () => {
    expect(nextIdleStreak(4, true)).toBe(0);
    expect(nextIdleStreak(0, false)).toBe(1);
    expect(nextIdleStreak(2, false)).toBe(3);
    expect(nextIdleStreak(ATTENTION_MAX_IDLE_STREAK, false)).toBe(ATTENTION_MAX_IDLE_STREAK);
    expect(nextIdleStreak(null, false)).toBe(1);
    expect(nextIdleStreak(-3, false)).toBe(1);
  });
});

describe("wallet-attention-scheduler: intervals", () => {
  it("uses the base cadence for active and first-idle wallets", () => {
    expect(attentionIntervalMs(0, { baseIntervalMs: BASE, maxIntervalMs: MAX })).toBe(BASE);
    expect(attentionIntervalMs(1, { baseIntervalMs: BASE, maxIntervalMs: MAX })).toBe(BASE);
  });

  it("doubles the wait for consecutive idle observations", () => {
    expect(attentionIntervalMs(2, { baseIntervalMs: BASE, maxIntervalMs: MAX })).toBe(BASE * 2);
    expect(attentionIntervalMs(3, { baseIntervalMs: BASE, maxIntervalMs: MAX })).toBe(BASE * 4);
    expect(attentionIntervalMs(4, { baseIntervalMs: BASE, maxIntervalMs: MAX })).toBe(BASE * 8);
  });

  it("caps at the maximum interval", () => {
    expect(attentionIntervalMs(99, { baseIntervalMs: BASE, maxIntervalMs: MAX })).toBe(MAX);
  });

  it("never returns below one second even with absurd input", () => {
    expect(attentionIntervalMs(0, { baseIntervalMs: 0, maxIntervalMs: 0 })).toBeGreaterThanOrEqual(
      1_000,
    );
  });
});

describe("wallet-attention-scheduler: poll plan", () => {
  it("schedules an active wallet at the base cadence with bounded jitter", () => {
    const plan = computeWalletPollPlan({
      hadActivity: true,
      previousIdleStreak: 5,
      nowMs: 1_000_000,
      random: () => 0.5,
      baseIntervalMs: BASE,
      maxIntervalMs: MAX,
    });
    expect(plan.idleStreak).toBe(0);
    expect(plan.delayMs).toBe(BASE); // random 0.5 => zero jitter
    expect(plan.nextSyncAt).toBe(new Date(1_000_000 + BASE).toISOString());
  });

  it("keeps jitter inside the configured ratio", () => {
    const low = computeWalletPollPlan({
      hadActivity: true,
      nowMs: 0,
      random: () => 0,
      jitterRatio: 0.15,
      baseIntervalMs: BASE,
      maxIntervalMs: MAX,
    });
    const high = computeWalletPollPlan({
      hadActivity: true,
      nowMs: 0,
      random: () => 0.999999,
      jitterRatio: 0.15,
      baseIntervalMs: BASE,
      maxIntervalMs: MAX,
    });
    expect(low.delayMs).toBeGreaterThanOrEqual(Math.floor(BASE * 0.85));
    expect(high.delayMs).toBeLessThanOrEqual(Math.ceil(BASE * 1.15));
  });

  it("backs off an idle wallet according to its new streak", () => {
    const plan = computeWalletPollPlan({
      hadActivity: false,
      previousIdleStreak: 2,
      nowMs: 0,
      random: () => 0.5,
      baseIntervalMs: BASE,
      maxIntervalMs: MAX,
    });
    expect(plan.idleStreak).toBe(3);
    expect(plan.delayMs).toBe(BASE * 4);
  });

  it("does not escalate backoff on failure", () => {
    const plan = computeFailureRetryPlan({
      previousIdleStreak: 4,
      nowMs: 0,
      random: () => 0.5,
      baseIntervalMs: BASE,
    });
    expect(plan.idleStreak).toBe(4);
    expect(plan.delayMs).toBe(BASE);
  });
});

describe("wallet-attention-scheduler: due checks and estimates", () => {
  it("treats null/garbage timestamps as due and future timestamps as not due", () => {
    expect(isWalletDue(null, 1_000)).toBe(true);
    expect(isWalletDue(undefined, 1_000)).toBe(true);
    expect(isWalletDue("not-a-date", 1_000)).toBe(true);
    expect(isWalletDue(new Date(2_000).toISOString(), 1_000)).toBe(false);
    expect(isWalletDue(new Date(1_000).toISOString(), 1_000)).toBe(true);
  });

  it("estimates deferred signature savings without negative counts", () => {
    expect(estimateDeferredSignatureSavings(10, 1)).toBe(10);
    expect(estimateDeferredSignatureSavings(10, 3)).toBe(30);
    expect(estimateDeferredSignatureSavings(-1, 2)).toBe(0);
    expect(estimateDeferredSignatureSavings(Number.NaN, 2)).toBe(0);
  });

  it("exposes stable defaults used by the worker", () => {
    expect(ATTENTION_BASE_INTERVAL_MS).toBe(BASE);
    expect(ATTENTION_MAX_INTERVAL_MS).toBe(MAX);
  });
});
