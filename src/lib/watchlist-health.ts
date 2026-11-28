/**
 * CADELYT — Watchlist Health (pure).
 *
 * The weekly retention hook: score the user's own watchlist, surface the three
 * wallets that actually made money this week, and name the wallets that have
 * gone quiet or keep losing so the user can prune them in one tap.
 *
 * HONESTY RULES:
 *  - Win rate and PnL come from `calculateWallet7DayMetrics`, which only counts
 *    realized round trips from stored chain activity.
 *  - A wallet with no closed trade is never ranked as a "top performer", even
 *    if it is active; activity is not profit.
 *  - A wallet with unknown history (`lastActivityAt === null` and a young
 *    `createdAt`) is not labelled dormant. Silence only becomes "dormant" after
 *    the wallet has existed longer than the dormant window.
 *  - The 0-100 score is an explicitly heuristic recency/consistency score, not
 *    a return forecast. It is computed from the fields in the report.
 */

export const WATCHLIST_DORMANT_DAYS = 30;
export const WATCHLIST_LOW_WIN_RATE = 20;
export const WATCHLIST_MIN_TRADES_FOR_WIN_RATE = 3;
export const WATCHLIST_TOP_PERFORMERS = 3;

export type WatchlistHealthFlag = "dormant" | "low_winrate" | "top_performer";

export type WatchlistHealthInput = {
  id: string;
  address: string;
  label?: string | null;
  isPaused?: boolean | null;
  /** Maintained by the cron worker; null when the deployment has no column. */
  lastActivityAt?: string | null;
  createdAt?: string | null;
  /** 7-day metrics from calculateWallet7DayMetrics. */
  winRate: number;
  realizedSol: number;
  /** Closed round trips inside the window. */
  trades7d: number;
  /** Total stored activity rows inside the window (swaps, transfers, …). */
  activityCount: number;
};

export type WatchlistHealthWallet = WatchlistHealthInput & {
  daysInactive: number | null;
  /** 0-100 heuristic: recency + evidence-backed win rate + realized PnL. */
  healthScore: number;
  flags: WatchlistHealthFlag[];
};

export type WatchlistHealthReport = {
  wallets: WatchlistHealthWallet[];
  topPerformers: WatchlistHealthWallet[];
  pruneCandidates: WatchlistHealthWallet[];
  dormantCount: number;
  lowWinRateCount: number;
  /** Wallets with at least one closed trade in the window. */
  walletsWithTrades: number;
  generatedAt: string;
};

function parseMs(value: string | null | undefined): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function computeScore(input: {
  winRate: number;
  realizedSol: number;
  trades7d: number;
  daysInactive: number | null;
}): number {
  // Base starts lower when there is no closed trade, so an active-but-unproven
  // wallet cannot outrank one that actually realized profit.
  const base = input.trades7d > 0 ? 50 : 30;
  const winPart = input.trades7d > 0 ? Math.round(clamp(input.winRate, 0, 100) * 0.3) : 0;
  const recencyPart =
    input.daysInactive === null
      ? 0
      : input.daysInactive <= 7
        ? 20
        : input.daysInactive <= 30
          ? 10
          : 0;
  const pnlPart = clamp(Math.round(input.realizedSol * 2), -20, 30);
  return clamp(base + winPart + recencyPart + pnlPart, 0, 100);
}

/**
 * Builds the weekly health report. Pure and deterministic for a given `nowMs`.
 */
export function buildWatchlistHealthReport(
  inputs: ReadonlyArray<WatchlistHealthInput> | null | undefined,
  options: {
    nowMs?: number;
    dormantDays?: number;
    lowWinRate?: number;
    minTradesForWinRate?: number;
    topCount?: number;
  } = {},
): WatchlistHealthReport {
  const nowMs =
    typeof options.nowMs === "number" && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const dormantDays = clamp(Math.floor(options.dormantDays ?? WATCHLIST_DORMANT_DAYS), 7, 180);
  const lowWinRate = clamp(options.lowWinRate ?? WATCHLIST_LOW_WIN_RATE, 0, 100);
  const minTrades = Math.max(
    1,
    Math.floor(options.minTradesForWinRate ?? WATCHLIST_MIN_TRADES_FOR_WIN_RATE),
  );
  const topCount = Math.max(1, Math.floor(options.topCount ?? WATCHLIST_TOP_PERFORMERS));
  const dormantMs = dormantDays * 24 * 60 * 60 * 1000;

  const wallets: WatchlistHealthWallet[] = (inputs ?? [])
    .filter((entry) => entry && typeof entry.id === "string" && typeof entry.address === "string")
    .map((entry) => {
      const lastMs = parseMs(entry.lastActivityAt);
      const daysInactive =
        lastMs !== null ? Math.max(0, Math.floor((nowMs - lastMs) / (24 * 60 * 60 * 1000))) : null;
      // Unknown history is not evidence of death. Only a known, old
      // lastActivityAt is allowed to produce the dormant label; otherwise a
      // wallet active 10 days ago (outside the 7D scan) would be mislabelled.
      const dormant = lastMs !== null && nowMs - lastMs >= dormantMs;
      const winRate = Number.isFinite(entry.winRate) ? entry.winRate : 0;
      const trades7d = Number.isFinite(entry.trades7d) ? Math.max(0, entry.trades7d) : 0;
      const lowWinRateFlag = trades7d >= minTrades && winRate < lowWinRate;

      const flags: WatchlistHealthFlag[] = [];
      if (dormant) flags.push("dormant");
      if (lowWinRateFlag) flags.push("low_winrate");

      return {
        ...entry,
        label: entry.label ?? null,
        isPaused: Boolean(entry.isPaused),
        daysInactive,
        healthScore: computeScore({
          winRate,
          realizedSol: Number.isFinite(entry.realizedSol) ? entry.realizedSol : 0,
          trades7d,
          daysInactive,
        }),
        flags,
      };
    });

  const topPerformers = wallets
    .filter((wallet) => wallet.realizedSol > 0 && wallet.trades7d > 0)
    .sort((a, b) => b.realizedSol - a.realizedSol || b.winRate - a.winRate)
    .slice(0, topCount)
    .map((wallet): WatchlistHealthWallet => ({
      ...wallet,
      flags: [...wallet.flags, "top_performer"],
    }));

  const topIds = new Set(topPerformers.map((wallet) => wallet.id));
  // A wallet that just made money is not a prune candidate even if its
  // historical win rate is low; this week's evidence wins.
  const pruneCandidates = wallets
    .filter(
      (wallet) =>
        !wallet.isPaused &&
        !topIds.has(wallet.id) &&
        (wallet.flags.includes("dormant") || wallet.flags.includes("low_winrate")),
    )
    .sort((a, b) => a.healthScore - b.healthScore || (b.daysInactive ?? 0) - (a.daysInactive ?? 0));

  return {
    wallets,
    topPerformers,
    pruneCandidates,
    dormantCount: wallets.filter((wallet) => wallet.flags.includes("dormant")).length,
    lowWinRateCount: wallets.filter((wallet) => wallet.flags.includes("low_winrate")).length,
    walletsWithTrades: wallets.filter((wallet) => wallet.trades7d > 0).length,
    generatedAt: new Date(nowMs).toISOString(),
  };
}
