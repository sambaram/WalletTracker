import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LeaderboardView } from "./LeaderboardView";

const mocks = vi.hoisted(() => ({ getLeaderboard: vi.fn() }));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
}));

vi.mock("@/lib/leaderboard.functions", () => ({
  getLeaderboardFn: mocks.getLeaderboard,
}));

const ENTRY = {
  address: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
  label: "Alpha Trader",
  winRate: 75,
  totalProfitSol: 12.5,
  totalTrades: 4,
  winsCount: 3,
  lossesCount: 1,
  volumeSol: 42.25,
  buyCount: 4,
  sellCount: 2,
  openPositions: 1,
  bestTrade: { symbol: "BONK", profitSol: 5, pnlPercent: 120 },
  activityCount: 12,
  lastActiveAt: "2026-11-27T10:00:00.000Z",
  recentTrades: [],
  isUserTracked: true,
  rank: 1,
  isTop10: true,
  isTop50: true,
};

function leaderboardResponse(overrides: Record<string, unknown> = {}) {
  return {
    ok: true as const,
    entries: [ENTRY],
    userTrackedCount: 3,
    isPro: true,
    canViewTop10: true,
    canViewTop50: true,
    totalTrackedWallets: 4,
    period: "7d" as const,
    degraded: false,
    generatedAt: "2026-11-27T10:05:00.000Z",
    activityRowsScanned: 120,
    ...overrides,
  };
}

function renderView() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <LeaderboardView isPro={true} walletCount={3} onNavigateTab={() => {}} />
    </QueryClientProvider>,
  );
}

describe("LeaderboardView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders ranked wallets with win rate, 7D volume and open positions", async () => {
    mocks.getLeaderboard.mockResolvedValue(leaderboardResponse());

    renderView();

    expect(await screen.findByText("Alpha Trader")).toBeInTheDocument();
    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("42.25 SOL")).toBeInTheDocument();
    expect(screen.getByText(/6 actions · 1 open/)).toBeInTheDocument();
    expect(screen.getByText("+12.5 SOL")).toBeInTheDocument();
  });

  it("shows a retry panel instead of spinning forever when the scan fails", async () => {
    mocks.getLeaderboard.mockRejectedValue(new Error("leaderboard_unavailable"));

    renderView();

    expect(
      await screen.findByText(/Leaderboard could not be loaded/i, {}, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("warns when the 7-day scan was cut short (degraded)", async () => {
    mocks.getLeaderboard.mockResolvedValue(leaderboardResponse({ degraded: true }));

    renderView();

    expect(await screen.findByText(/Partial 7-day scan/i)).toBeInTheDocument();
  });

  it("explains an empty board and offers a filter reset", async () => {
    mocks.getLeaderboard.mockResolvedValue(leaderboardResponse({ entries: [] }));

    renderView();

    expect(await screen.findByText(/No ranked wallets in the last 7 days/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /clear filters/i })).toBeInTheDocument();
  });
});
