import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Trophy,
  TrendingUp,
  Award,
  Lock,
  Sparkles,
  ExternalLink,
  Plus,
  Check,
  Search,
  Filter,
  ArrowUpDown,
  Flame,
  ShieldCheck,
  Activity,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { shortAddress, explorerAccountUrl } from "@/lib/solana";
import { getLeaderboardFn } from "@/lib/leaderboard.functions";
import type { LeaderboardSortOption, RankedLeaderboardEntry } from "@/lib/wallet-leaderboard-algo";
import { toast } from "sonner";

interface LeaderboardViewProps {
  isPro?: boolean;
  walletCount?: number;
  onNavigateTab: (tab: any) => void;
  onTrackWallet?: (address: string) => Promise<void> | void;
  onInspectWallet?: (address: string) => void;
}

export function LeaderboardView({
  isPro = false,
  walletCount = 0,
  onNavigateTab,
  onTrackWallet,
  onInspectWallet,
}: LeaderboardViewProps) {
  const [sortBy, setSortBy] = useState<LeaderboardSortOption>("winrate");
  const [minWinRate, setMinWinRate] = useState<number | undefined>(undefined);
  const [minProfitSol, setMinProfitSol] = useState<number | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState("");
  const [trackingLoading, setTrackingLoading] = useState<string | null>(null);

  const fetchLeaderboard = useServerFn(getLeaderboardFn);

  const { data, isLoading, isError, isFetching, error, refetch } = useQuery({
    queryKey: ["7d-leaderboard", sortBy, minWinRate, minProfitSol],
    queryFn: async () => {
      const res = await fetchLeaderboard({
        data: {
          sortBy,
          minWinRate,
          minProfitSol,
        },
      });
      if (!res.ok) {
        throw new Error(res.error || "Failed to load leaderboard");
      }
      return res;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const effectiveIsPro = data?.isPro ?? isPro;
  const userTrackedCount = data?.userTrackedCount ?? walletCount;
  const canViewTop10 = data?.canViewTop10 ?? effectiveIsPro;
  const canViewTop50 = data?.canViewTop50 ?? (effectiveIsPro || userTrackedCount >= 3);

  const rawEntries = data?.entries ?? [];
  const filteredEntries = rawEntries.filter((entry) => {
    if (!searchQuery.trim()) return true;
    const query = searchQuery.trim().toLowerCase();
    const addr = entry.address.toLowerCase();
    const label = (entry.label || "").toLowerCase();
    return addr.includes(query) || label.includes(query);
  });

  const handleQuickTrack = async (address: string) => {
    if (!onTrackWallet) {
      onNavigateTab("wallets");
      return;
    }
    setTrackingLoading(address);
    try {
      await onTrackWallet(address);
      toast.success(`Tracking ${shortAddress(address, 4)}`);
      void refetch();
    } catch {
      toast.error("Could not add wallet to tracking.");
    } finally {
      setTrackingLoading(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-3xl border border-white/[0.1] bg-gradient-to-b from-zinc-900/90 via-zinc-950/80 to-black p-6 sm:p-8 backdrop-blur-xl shadow-2xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-medium border border-amber-500/30 bg-amber-500/10 text-amber-300">
                <Trophy className="h-3.5 w-3.5" />
                7-Day Smart Money Leaderboard
              </span>
              {effectiveIsPro ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-sans uppercase tracking-wider font-semibold border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                  <Sparkles className="h-3 w-3" />
                  PRO PILOT UNLOCKED (TOP 100)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-sans uppercase tracking-wider font-medium border border-white/15 bg-white/[0.05] text-zinc-300">
                  Free Tier (Top 11–50)
                </span>
              )}
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
              Highest Win-Rate &amp; Alpha Wallets
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl leading-relaxed">
              Deterministic 7-day ranking calculated directly from verified on-chain DEX swaps and
              round-trip flips across all wallets tracked on CADELYT.
            </p>
          </div>

          {!effectiveIsPro && (
            <Button
              onClick={() => onNavigateTab("billing")}
              className="h-10 px-5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer shadow-lg shrink-0 flex items-center gap-2"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              <span>Unlock Top 10 Alpha ($49/mo)</span>
            </Button>
          )}
        </div>
      </div>

      {/* Free Tier Unlocking Banner when user has < 3 wallets */}
      {!effectiveIsPro && !canViewTop50 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 backdrop-blur-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Lock className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-sm font-semibold text-white">
                Unlock 7-Day Leaderboard (Top 11 – Top 50)
              </h4>
              <p className="text-xs text-amber-200/80 mt-1">
                You are currently tracking{" "}
                <span className="font-mono font-bold text-white">{userTrackedCount}/3</span>{" "}
                required wallets. Track at least 3 valid Solana wallets to unlock community alpha
                rankings, or upgrade to Pro to unlock Top 1 – Top 100 immediately.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <Button
              onClick={() => onNavigateTab("wallets")}
              size="sm"
              variant="outline"
              className="h-9 rounded-full border-amber-500/40 text-amber-200 hover:text-white hover:bg-amber-500/20 text-xs font-medium cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 mr-1" />
              Track Wallets ({userTrackedCount}/3)
            </Button>
            <Button
              onClick={() => onNavigateTab("billing")}
              size="sm"
              className="h-9 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
            >
              Upgrade to Pro
            </Button>
          </div>
        </div>
      )}

      {/* Controls & Filter Toolbar */}
      <div className="cadelyt-linear-panel rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        {/* Sort Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] uppercase tracking-wider text-zinc-500 mr-2 font-medium flex items-center gap-1">
            <ArrowUpDown className="h-3 w-3" />
            Sort:
          </span>
          <button
            onClick={() => setSortBy("winrate")}
            className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
              sortBy === "winrate"
                ? "bg-white text-black font-semibold shadow-sm"
                : "text-zinc-400 hover:text-white bg-white/[0.04] border border-white/[0.08]"
            }`}
          >
            <Award className="h-3.5 w-3.5" />
            Highest Win Rate
          </button>
          <button
            onClick={() => setSortBy("profit")}
            className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
              sortBy === "profit"
                ? "bg-white text-black font-semibold shadow-sm"
                : "text-zinc-400 hover:text-white bg-white/[0.04] border border-white/[0.08]"
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            Highest Profit (SOL)
          </button>
          <button
            onClick={() => setSortBy("trades")}
            className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
              sortBy === "trades"
                ? "bg-white text-black font-semibold shadow-sm"
                : "text-zinc-400 hover:text-white bg-white/[0.04] border border-white/[0.08]"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Most Active (Trades)
          </button>
        </div>

        {/* Filters & Search */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Win Rate Filter */}
          <div className="flex items-center gap-1 bg-white/[0.03] border border-white/[0.08] rounded-full p-1 text-xs">
            <span className="text-[10px] text-zinc-500 px-2 uppercase font-medium">Min WR:</span>
            {[
              { label: "All", val: undefined },
              { label: "≥50%", val: 50 },
              { label: "≥70%", val: 70 },
              { label: "≥80%", val: 80 },
            ].map((f) => (
              <button
                key={f.label}
                onClick={() => setMinWinRate(f.val)}
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono transition-all cursor-pointer ${
                  minWinRate === f.val
                    ? "bg-white/20 text-white font-semibold"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Search box */}
          <div className="relative min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search wallet or label..."
              className="h-9 pl-8 pr-3 text-xs bg-white/[0.04] border-white/[0.08] rounded-full text-white placeholder:text-zinc-600 focus-visible:ring-1 focus-visible:ring-white/30"
            />
          </div>

          {/* Refresh + freshness */}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void refetch()}
            disabled={isFetching}
            title="Refresh leaderboard"
            className="h-9 rounded-full border border-white/[0.08] text-xs text-zinc-300 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isFetching ? "animate-spin" : ""}`} />
            {isFetching ? "Updating" : "Refresh"}
          </Button>
          {data?.generatedAt && (
            <span className="text-[10px] font-mono text-zinc-500">
              Updated{" "}
              {new Date(data.generatedAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          )}
        </div>
      </div>

      {/* Leaderboard Table / Cards */}
      {isError ? (
        <div className="rounded-3xl border border-rose-500/25 bg-rose-500/[0.06] p-10 text-center space-y-3 backdrop-blur-xl">
          <ShieldCheck className="h-8 w-8 text-rose-300 mx-auto" />
          <h4 className="text-sm font-semibold text-white">Leaderboard could not be loaded</h4>
          <p className="text-xs text-rose-200/80 max-w-md mx-auto">
            {error instanceof Error && error.message
              ? error.message
              : "The 7-day scan did not finish. Try again."}
          </p>
          <Button
            size="sm"
            onClick={() => void refetch()}
            className="h-9 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Try again
          </Button>
        </div>
      ) : isLoading ? (
        <div className="rounded-3xl border border-white/[0.08] bg-zinc-950/60 p-12 text-center space-y-3 backdrop-blur-xl">
          <div className="h-6 w-6 border-2 border-white/20 border-t-white rounded-full animate-spin mx-auto" />
          <p className="text-xs font-mono text-zinc-400">
            Analyzing 7-day on-chain activities &amp; win rates...
          </p>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="rounded-3xl border border-white/[0.08] bg-zinc-950/60 p-12 text-center space-y-3 backdrop-blur-xl">
          <Trophy className="h-8 w-8 text-zinc-600 mx-auto" />
          <h4 className="text-sm font-semibold text-white">No ranked wallets in the last 7 days</h4>
          <p className="text-xs text-zinc-400 max-w-md mx-auto">
            The leaderboard counts verified DEX swaps ingested in the last 7 days for wallets
            tracked on CADELYT. If you just added wallets, activity appears after the next sync — or
            relax the win-rate filter above.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setMinWinRate(undefined);
                setMinProfitSol(undefined);
              }}
              className="h-8 rounded-full border border-white/[0.1] text-xs text-zinc-300 hover:text-white cursor-pointer"
            >
              Clear filters
            </Button>
            <Button
              size="sm"
              onClick={() => void refetch()}
              className="h-8 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Re-scan
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {data?.degraded && (
            <div className="rounded-2xl border border-amber-500/25 bg-amber-500/10 px-4 py-2.5 text-[11px] text-amber-200">
              Partial 7-day scan — the activity query hit its time limit, so some wallets may be
              missing. Press Refresh to retry.
            </div>
          )}
          {filteredEntries.map((entry) => {
            const isLockedTop10 = !canViewTop10 && entry.isTop10;
            const isLockedTop50 = !canViewTop50 && !entry.isTop10;

            if (isLockedTop10) {
              return (
                <div
                  key={`locked-${entry.rank}`}
                  className="relative overflow-hidden rounded-2xl border border-amber-500/20 bg-zinc-950/40 p-4 sm:p-5 backdrop-blur-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all"
                >
                  <div className="flex items-center gap-4">
                    <div className="h-10 w-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center font-mono font-bold text-amber-300 text-sm shrink-0">
                      #{entry.rank}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <Lock className="h-3.5 w-3.5 text-amber-400" />
                        <span className="font-mono text-xs font-semibold text-white blur-[4px] select-none">
                          {shortAddress(entry.address, 4)}
                        </span>
                        <span className="text-[10px] uppercase font-sans tracking-wider px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-semibold border border-amber-500/30">
                          TOP 10 ALPHA
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        High-conviction trader · Win rate &amp; full activity locked on Free tier.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-6">
                    <div className="text-right blur-[5px] select-none hidden sm:block">
                      <div className="font-mono text-emerald-400 font-semibold text-sm">
                        88.5% WR
                      </div>
                      <div className="text-[10px] text-zinc-500 font-mono">+45.20 SOL</div>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => onNavigateTab("billing")}
                      className="h-8 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer shrink-0"
                    >
                      Unlock with Pro
                    </Button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={entry.address}
                className="group relative rounded-2xl border border-white/[0.08] bg-zinc-950/70 hover:border-white/[0.22] hover:bg-zinc-900/60 p-4 sm:p-5 backdrop-blur-xl transition-all duration-200 shadow-sm"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  {/* Left: Rank & Wallet Info */}
                  <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                    {/* Rank Badge */}
                    <div
                      className={`h-10 w-10 rounded-xl flex items-center justify-center font-mono font-bold text-sm shrink-0 ${
                        entry.rank === 1
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-[0_0_12px_rgba(245,158,11,0.2)]"
                          : entry.rank === 2
                            ? "bg-zinc-300/20 text-zinc-200 border border-zinc-300/40"
                            : entry.rank === 3
                              ? "bg-amber-700/20 text-amber-400 border border-amber-700/40"
                              : "bg-white/[0.04] text-zinc-400 border border-white/[0.08]"
                      }`}
                    >
                      {entry.rank === 1
                        ? "🥇"
                        : entry.rank === 2
                          ? "🥈"
                          : entry.rank === 3
                            ? "🥉"
                            : `#${entry.rank}`}
                    </div>

                    {/* Address & Label */}
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white text-sm tracking-tight truncate">
                          {entry.label || shortAddress(entry.address, 6)}
                        </span>
                        {entry.isUserTracked && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-white/[0.08] text-zinc-300 border border-white/20">
                            <Check className="h-3 w-3 text-emerald-400" />
                            Watching
                          </span>
                        )}
                        {entry.isTop10 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-sans uppercase tracking-wider bg-amber-500/10 text-amber-300 border border-amber-500/30 font-semibold">
                            Top 10
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-zinc-400">
                        <span>{shortAddress(entry.address, 6)}</span>
                        <a
                          href={explorerAccountUrl(entry.address)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:text-white transition-colors p-0.5"
                          title="View on Solscan"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        {entry.lastActiveAt && (
                          <span className="text-[11px] text-zinc-500">
                            · active {new Date(entry.lastActiveAt).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Center/Right: Metrics & Quick Action */}
                  <div className="flex flex-wrap items-center justify-between sm:justify-end gap-6 pt-2 sm:pt-0 border-t sm:border-t-0 border-white/[0.06]">
                    {/* Win Rate */}
                    <div className="space-y-1 min-w-[100px]">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-medium">
                        7D Win Rate
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono text-base font-bold ${
                            entry.winRate >= 70
                              ? "text-emerald-400"
                              : entry.winRate >= 50
                                ? "text-amber-300"
                                : entry.totalTrades === 0
                                  ? "text-zinc-500"
                                  : "text-rose-400"
                          }`}
                        >
                          {entry.totalTrades > 0 ? `${entry.winRate}%` : "No Swaps"}
                        </span>
                        {entry.totalTrades > 0 && (
                          <span className="text-[10px] font-mono text-zinc-400">
                            ({entry.winsCount}W - {entry.lossesCount}L)
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 7D Realized Profit */}
                    <div className="space-y-1 min-w-[110px]">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-medium">
                        7D Realized PnL
                      </div>
                      <div
                        className={`font-mono text-base font-bold ${
                          entry.totalProfitSol > 0
                            ? "text-emerald-400"
                            : entry.totalProfitSol < 0
                              ? "text-rose-400"
                              : "text-zinc-400"
                        }`}
                      >
                        {entry.totalProfitSol > 0
                          ? `+${entry.totalProfitSol} SOL`
                          : `${entry.totalProfitSol} SOL`}
                      </div>
                    </div>

                    {/* 7D Volume & activity */}
                    <div className="hidden sm:block space-y-1 min-w-[110px]">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-medium">
                        7D Volume
                      </div>
                      <div className="font-mono text-sm font-semibold text-zinc-200">
                        {(entry.volumeSol ?? 0).toFixed(2)} SOL
                      </div>
                      <div className="text-[10px] font-mono text-zinc-500">
                        {(entry.buyCount ?? 0) + (entry.sellCount ?? 0)} actions
                        {entry.openPositions ? ` · ${entry.openPositions} open` : ""}
                      </div>
                    </div>

                    {/* Best Trade */}
                    {entry.bestTrade && (
                      <div className="hidden lg:block space-y-1 min-w-[100px]">
                        <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-medium">
                          Best 7D Trade
                        </div>
                        <div className="text-xs font-mono text-zinc-200">
                          <span className="text-emerald-400 font-semibold">
                            +{entry.bestTrade.profitSol} SOL
                          </span>
                          <span className="text-zinc-500 ml-1">({entry.bestTrade.symbol})</span>
                        </div>
                      </div>
                    )}

                    {/* Action buttons */}
                    <div className="flex items-center gap-2 shrink-0">
                      {onInspectWallet && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onInspectWallet(entry.address)}
                          className="h-8 rounded-full border border-white/[0.1] hover:bg-white/[0.08] hover:text-white text-xs font-medium cursor-pointer"
                        >
                          Inspect
                        </Button>
                      )}

                      {!entry.isUserTracked && (
                        <Button
                          size="sm"
                          onClick={() => void handleQuickTrack(entry.address)}
                          disabled={trackingLoading === entry.address}
                          className="h-8 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer shadow-sm"
                        >
                          <Plus className="h-3 w-3 mr-1" />
                          {trackingLoading === entry.address ? "Adding..." : "Track"}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
