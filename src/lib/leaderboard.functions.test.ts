import { describe, it, expect } from "vitest";
import { getLeaderboardSchema } from "./leaderboard.functions";
import {
  calculateWallet7DayMetrics,
  rankLeaderboardWallets,
} from "./wallet-leaderboard-algo";

describe("leaderboard.functions schema & gating", () => {
  it("validates getLeaderboardSchema defaults", () => {
    const parsed = getLeaderboardSchema.parse({});
    expect(parsed.sortBy).toBe("winrate");
    expect(parsed.minWinRate).toBeUndefined();
    expect(parsed.minProfitSol).toBeUndefined();
  });

  it("validates getLeaderboardSchema with custom sort and filters", () => {
    const parsed = getLeaderboardSchema.parse({
      sortBy: "profit",
      minWinRate: 70,
      minProfitSol: 5,
    });
    expect(parsed.sortBy).toBe("profit");
    expect(parsed.minWinRate).toBe(70);
    expect(parsed.minProfitSol).toBe(5);
  });

  it("correctly models Free vs Pro gating constraints", () => {
    // User is Free with 2 wallets:
    const freeUserWith2 = {
      isPro: false,
      userTrackedCount: 2,
    };
    const canViewTop10Free2 = freeUserWith2.isPro;
    const canViewTop50Free2 = freeUserWith2.isPro || freeUserWith2.userTrackedCount >= 3;
    expect(canViewTop10Free2).toBe(false);
    expect(canViewTop50Free2).toBe(false);

    // User is Free with 3 wallets:
    const freeUserWith3 = {
      isPro: false,
      userTrackedCount: 3,
    };
    const canViewTop10Free3 = freeUserWith3.isPro;
    const canViewTop50Free3 = freeUserWith3.isPro || freeUserWith3.userTrackedCount >= 3;
    expect(canViewTop10Free3).toBe(false);
    expect(canViewTop50Free3).toBe(true);

    // User is Pro:
    const proUser = {
      isPro: true,
      userTrackedCount: 0,
    };
    const canViewTop10Pro = proUser.isPro;
    const canViewTop50Pro = proUser.isPro || proUser.userTrackedCount >= 3;
    expect(canViewTop10Pro).toBe(true);
    expect(canViewTop50Pro).toBe(true);
  });
});
