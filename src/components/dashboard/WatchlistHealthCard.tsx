import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  ArrowDownRight,
  HeartPulse,
  Lock,
  Moon,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { getWatchlistHealthFn } from "@/lib/watchlist-health.functions";
import type { WatchlistHealthWallet } from "@/lib/watchlist-health";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

function shortAddress(address: string): string {
  if (!address || address.length < 10) return address;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

function formatSol(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const abs = Math.abs(value);
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  if (abs >= 1_000) return `${sign}${Math.round(abs)}`;
  if (abs >= 1) return `${sign}${abs.toFixed(2).replace(/\.?0+$/, "")}`;
  if (abs >= 0.01) return `${sign}${abs.toFixed(3).replace(/0+$/, "")}`;
  return `${sign}${abs.toFixed(4)}`;
}

function walletName(wallet: WatchlistHealthWallet): string {
  return wallet.label?.trim() || shortAddress(wallet.address);
}

function flagLabel(wallet: WatchlistHealthWallet): string {
  if (wallet.flags.includes("dormant")) {
    return wallet.daysInactive === null ? "No activity" : `${wallet.daysInactive}d quiet`;
  }
  if (wallet.flags.includes("low_winrate")) {
    return `WR ${Math.round(wallet.winRate)}% · ${wallet.trades7d} trades`;
  }
  return `${wallet.activityCount} events`;
}

export function WatchlistHealthCard({
  className,
  isPro = false,
  onPauseWallet,
  onUpgradeClick,
}: {
  className?: string | undefined;
  isPro?: boolean | undefined;
  onPauseWallet?: ((id: string, currentPaused: boolean) => Promise<void> | void) | undefined;
  onUpgradeClick?: (() => void) | undefined;
}) {
  const getHealth = useServerFn(getWatchlistHealthFn);
  const [pausingId, setPausingId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["watchlist-health"],
    queryFn: async () => {
      const res = await getHealth();
      if (!res.ok) throw new Error(res.error);
      return res;
    },
    enabled: Boolean(isPro),
    staleTime: 60_000,
    refetchInterval: 120_000,
  });

  const report = query.data?.report;
  const topPerformers = report?.topPerformers ?? [];
  const pruneCandidates = report?.pruneCandidates ?? [];
  const trackedCount = query.data?.trackedCount ?? 0;

  const handlePause = async (wallet: WatchlistHealthWallet) => {
    if (!onPauseWallet) return;
    setPausingId(wallet.id);
    try {
      await onPauseWallet(wallet.id, Boolean(wallet.isPaused));
      await query.refetch();
    } finally {
      setPausingId(null);
    }
  };

  return (
    <div
      className={cn(
        "rounded-2xl border border-white/[0.08] bg-black/40 backdrop-blur-xl p-5 sm:p-6 text-white shadow-2xl relative overflow-hidden",
        className,
      )}
    >
      <div className="absolute top-0 right-0 -mr-16 -mt-16 w-56 h-56 rounded-full bg-white/[0.03] blur-3xl pointer-events-none" />

      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/[0.14] flex items-center justify-center text-white">
            <HeartPulse className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold tracking-tight text-white">Watchlist Health</h3>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-sans uppercase font-medium bg-white/[0.08] text-zinc-200 border border-white/20">
                Weekly Scorecard
              </span>
              {!isPro && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold bg-white text-black">
                  PRO ONLY
                </span>
              )}
            </div>
            <p className="text-[11px] font-sans text-zinc-400 mt-0.5">
              Your top performers and the wallets that are no longer earning their slot
            </p>
          </div>
        </div>
        {isPro && report ? (
          <div className="flex items-center gap-2 text-[11px] text-zinc-400 font-mono">
            <Users className="w-3.5 h-3.5 text-zinc-500" />
            <span>{trackedCount} Wallets Scored</span>
          </div>
        ) : null}
      </div>

      {!isPro ? (
        <div className="py-7 text-center space-y-3 relative">
          <div className="w-11 h-11 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-white mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h4 className="text-xs font-semibold text-white">Unlock Weekly Watchlist Health</h4>
            <p className="text-[11px] text-zinc-400 leading-relaxed font-sans">
              Pro members see the three wallets that actually made money this week, plus a one-tap
              cleanup list for wallets that have gone quiet or keep losing.
            </p>
          </div>
          <div className="pt-2">
            <Button
              size="sm"
              onClick={
                onUpgradeClick ||
                (() => {
                  if (typeof window !== "undefined") {
                    window.location.assign("/dashboard#billing-checkout");
                  }
                })
              }
              className="h-8 px-4 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold shadow-[0_4px_16px_rgba(255,255,255,0.25)] cursor-pointer"
            >
              <Sparkles className="w-3 h-3 mr-1.5" />
              Upgrade to Pro ($49 / mo)
            </Button>
          </div>
        </div>
      ) : query.isLoading ? (
        <div className="py-6 space-y-3">
          <Skeleton className="h-14 w-full bg-zinc-900/80" />
          <Skeleton className="h-14 w-full bg-zinc-900/80" />
        </div>
      ) : query.isError ? (
        <div className="py-7 text-center">
          <p className="text-xs text-zinc-400">Could not load your watchlist health right now.</p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void query.refetch()}
            className="mt-2 h-7 px-3 text-[11px] text-zinc-300 hover:text-white"
          >
            Retry
          </Button>
        </div>
      ) : trackedCount === 0 ? (
        <div className="py-8 text-center">
          <div className="w-12 h-12 rounded-full bg-white/[0.03] border border-white/10 flex items-center justify-center text-zinc-500 mx-auto mb-3">
            <Activity className="w-6 h-6" />
          </div>
          <h4 className="text-xs font-medium text-zinc-300">Add wallets to score your list</h4>
          <p className="text-[11px] text-zinc-500 max-w-md mx-auto mt-1">
            Health is computed from your own wallets&apos; stored on-chain activity.
          </p>
        </div>
      ) : (
        <div className="pt-4 space-y-5">
          <div className="grid grid-cols-3 gap-2">
            <Stat label="With trades" value={report?.walletsWithTrades ?? 0} />
            <Stat label="Dormant 30d" value={report?.dormantCount ?? 0} tone="warn" />
            <Stat label="Winrate < 20%" value={report?.lowWinRateCount ?? 0} tone="warn" />
          </div>

          <section className="space-y-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
              <h4 className="text-[11px] uppercase tracking-wide font-semibold text-zinc-300">
                Top performers · 7D
              </h4>
            </div>
            {topPerformers.length === 0 ? (
              <p className="text-[11px] text-zinc-500 pl-5">
                No closed trade in your list has realized a profit this week.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {topPerformers.map((wallet, index) => (
                  <li
                    key={wallet.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-5 h-5 rounded-full bg-white/[0.08] text-[10px] font-semibold flex items-center justify-center shrink-0">
                        {index + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-white truncate">
                          {walletName(wallet)}
                        </p>
                        <p className="text-[10px] text-zinc-500 font-mono">
                          WR {Math.round(wallet.winRate)}% · {wallet.trades7d} closed
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-emerald-400 font-mono">
                      {formatSol(wallet.realizedSol)} SOL
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Moon className="w-3.5 h-3.5 text-zinc-400" />
                <h4 className="text-[11px] uppercase tracking-wide font-semibold text-zinc-300">
                  Cleanup suggestions
                </h4>
              </div>
              <span className="text-[10px] text-zinc-500">{pruneCandidates.length} to review</span>
            </div>
            {pruneCandidates.length === 0 ? (
              <p className="text-[11px] text-zinc-500 pl-5">
                Every active wallet has traded recently enough to keep its slot.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {pruneCandidates.slice(0, 5).map((wallet) => (
                  <li
                    key={wallet.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">
                        {walletName(wallet)}
                      </p>
                      <p className="text-[10px] text-zinc-500 flex items-center gap-1">
                        <ArrowDownRight className="w-3 h-3 text-zinc-500" />
                        {flagLabel(wallet)} · score {wallet.healthScore}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={pausingId === wallet.id || !onPauseWallet}
                      onClick={() => void handlePause(wallet)}
                      className="h-7 px-2.5 text-[10px] rounded-full border border-white/10 text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                    >
                      {pausingId === wallet.id ? "Pausing…" : "Pause"}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <p className="text-[10px] text-zinc-600">
            Scores use realized 7D PnL and stored on-chain activity only. Pausing keeps history and
            is reversible in Tracked Wallets.
          </p>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "warn" }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
      <p
        className={cn(
          "text-sm font-semibold font-mono",
          tone === "warn" && value > 0 ? "text-amber-300" : "text-white",
        )}
      >
        {value}
      </p>
      <p className="text-[10px] text-zinc-500 mt-0.5">{label}</p>
    </div>
  );
}
