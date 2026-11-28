import { describe, expect, it } from "vitest";
import { buildWatchlistHealthReport, type WatchlistHealthInput } from "./watchlist-health";

const NOW = Date.parse("2026-11-28T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function wallet(overrides: Partial<WatchlistHealthInput> = {}): WatchlistHealthInput {
  return {
    id: "w-1",
    address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    label: "Alpha",
    isPaused: false,
    lastActivityAt: new Date(NOW - 2 * DAY).toISOString(),
    createdAt: new Date(NOW - 90 * DAY).toISOString(),
    winRate: 60,
    realizedSol: 12,
    trades7d: 5,
    activityCount: 20,
    ...overrides,
  };
}

describe("buildWatchlistHealthReport", () => {
  it("ranks only realized-profit wallets as top performers", () => {
    const report = buildWatchlistHealthReport(
      [
        wallet({ id: "a", realizedSol: 8.5 }),
        wallet({ id: "b", realizedSol: 21.2 }),
        wallet({ id: "c", realizedSol: 0.4 }),
        wallet({ id: "d", realizedSol: 100, trades7d: 0 }),
      ],
      { nowMs: NOW },
    );

    expect(report.topPerformers.map((w) => w.id)).toEqual(["b", "a", "c"]);
    expect(report.topPerformers.every((w) => w.realizedSol > 0)).toBe(true);
    expect(report.topPerformers[0]?.flags).toContain("top_performer");
  });

  it("flags dormant wallets after 30 days without activity", () => {
    const report = buildWatchlistHealthReport(
      [
        wallet({ id: "active", lastActivityAt: new Date(NOW - 5 * DAY).toISOString() }),
        wallet({
          id: "dormant",
          lastActivityAt: new Date(NOW - 31 * DAY).toISOString(),
          realizedSol: 0,
          trades7d: 0,
          activityCount: 0,
          winRate: 0,
        }),
      ],
      { nowMs: NOW },
    );

    expect(report.dormantCount).toBe(1);
    expect(report.pruneCandidates.map((w) => w.id)).toEqual(["dormant"]);
  });

  it("does not label unknown history as dormant", () => {
    const report = buildWatchlistHealthReport(
      [
        wallet({
          id: "old-but-unknown",
          lastActivityAt: null,
          createdAt: new Date(NOW - 45 * DAY).toISOString(),
        }),
        wallet({
          id: "new",
          lastActivityAt: null,
          createdAt: new Date(NOW - 2 * DAY).toISOString(),
        }),
      ],
      { nowMs: NOW },
    );

    expect(report.wallets.find((w) => w.id === "old-but-unknown")?.flags).not.toContain("dormant");
    expect(report.wallets.find((w) => w.id === "new")?.flags).not.toContain("dormant");
  });

  it("flags a low win rate only with enough closed trades", () => {
    const report = buildWatchlistHealthReport(
      [
        wallet({ id: "proven", winRate: 10, trades7d: 6, realizedSol: -3 }),
        wallet({ id: "thin", winRate: 0, trades7d: 1, realizedSol: -1 }),
      ],
      { nowMs: NOW },
    );

    expect(report.lowWinRateCount).toBe(1);
    expect(report.pruneCandidates.map((w) => w.id)).toEqual(["proven"]);
  });

  it("never proposes a paused or profitable wallet for pruning", () => {
    const report = buildWatchlistHealthReport(
      [
        wallet({
          id: "paused",
          isPaused: true,
          lastActivityAt: new Date(NOW - 60 * DAY).toISOString(),
        }),
        wallet({ id: "winner", winRate: 10, trades7d: 5, realizedSol: 4 }),
      ],
      { nowMs: NOW },
    );

    expect(report.pruneCandidates).toHaveLength(0);
  });

  it("scores activity and recency without inventing profit", () => {
    const report = buildWatchlistHealthReport(
      [
        wallet({
          id: "unproven",
          winRate: 0,
          realizedSol: 0,
          trades7d: 0,
          lastActivityAt: new Date(NOW - 1 * DAY).toISOString(),
        }),
      ],
      { nowMs: NOW },
    );

    const entry = report.wallets[0]!;
    expect(entry.healthScore).toBe(50); // 30 base + 20 recency, no profit credit
    expect(entry.flags).not.toContain("top_performer");
  });

  it("returns an empty report for an empty watchlist", () => {
    const report = buildWatchlistHealthReport([], { nowMs: NOW });
    expect(report.wallets).toEqual([]);
    expect(report.topPerformers).toEqual([]);
    expect(report.pruneCandidates).toEqual([]);
    expect(report.generatedAt).toBe(new Date(NOW).toISOString());
  });
});
