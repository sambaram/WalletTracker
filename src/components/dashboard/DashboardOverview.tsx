import React, { useEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Loader2,
  Plus,
  Radar,
  ScanSearch,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Wallet,
  Trophy,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { listWalletActivity, type ActivityRow } from "@/lib/activity.functions";
import { inspectTokensSecurityFn } from "@/lib/aml.functions";
import { checkLocalOfacSanction } from "@/lib/aml-sanctions";
import { computeWalletBehaviorProfile } from "@/lib/wallet-intelligence-algo";
import { shortAddress } from "@/lib/solana";
import { cn } from "@/lib/utils";
import type { DashboardTab } from "./DashboardSidebar";
import {
  resolveWalletGroup,
  WALLET_GROUP_OPTIONS,
  type TrackedWalletItem,
} from "./TrackedWalletsList";
import {
  readSignalFilters,
  SIGNAL_FILTERS_EVENT,
  type SignalFilterSettings,
} from "./DashboardSettingsView";
import { generateTelegramLinkToken } from "@/lib/telegram-settings.functions";
import { ConfluenceRadarCard } from "./ConfluenceRadarCard";
import { WatchlistHealthCard } from "./WatchlistHealthCard";
import { WalletPortfolioCard } from "./WalletPortfolioCard";
import { getLeaderboardFn } from "@/lib/leaderboard.functions";

interface DashboardOverviewProps {
  wallets: TrackedWalletItem[];
  selectedWalletId?: string | null | undefined;
  walletLimit: number;
  isPro?: boolean | undefined;
  onNavigateTab: (tab: DashboardTab) => void;
  onSelectWallet: (id: string) => void;
  isTelegramLinked?: boolean | undefined;
  /** Pauses/resumes one wallet; shared with the Tracked Wallets tab. */
  onPauseWallet?: ((id: string, currentPaused: boolean) => Promise<void> | void) | undefined;
}

const STAT_WALLET_CAP = 5;
const CLEAN_INVOLVEMENTS = new Set(["SIGNER_FEE_PAYER", "SIGNER_NON_PAYER", "WRITABLE_TARGET"]);

export function DashboardOverview({
  wallets,
  selectedWalletId,
  walletLimit,
  isPro,
  onNavigateTab,
  onSelectWallet,
  isTelegramLinked,
  onPauseWallet,
}: DashboardOverviewProps) {
  const effectiveLimit = isPro ? 100 : walletLimit;
  const activeCount = wallets.filter((w) => !w.is_paused).length;
  const featuredWallet =
    (selectedWalletId ? wallets.find((w) => w.id === selectedWalletId) : undefined) ??
    wallets[0] ??
    null;

  const [isConnectingTelegram, setIsConnectingTelegram] = useState(false);
  const generateLink = useServerFn(generateTelegramLinkToken);

  const handleQuickConnectTelegram = async () => {
    setIsConnectingTelegram(true);
    const isTest = typeof process !== "undefined" && Boolean(process.env["VITEST"]);
    let newTab: Window | null = null;
    if (!isTest && typeof window !== "undefined") {
      try {
        newTab = window.open("about:blank", "_blank");
      } catch {
        newTab = null;
      }
    }

    try {
      const result = await generateLink();
      if (!isTest && typeof window !== "undefined") {
        try {
          if (newTab && !newTab.closed) {
            newTab.location.href = result.linkUrl;
          } else {
            const anchor = document.createElement("a");
            anchor.href = result.linkUrl;
            anchor.target = "_blank";
            anchor.rel = "noopener noreferrer";
            document.body.appendChild(anchor);
            anchor.click();
            document.body.removeChild(anchor);
          }
        } catch {
          window.open(result.linkUrl, "_blank", "noopener,noreferrer");
        }
      }
      toast.success("Opening Telegram in a new tab...");
    } catch {
      if (newTab && !newTab.closed) {
        newTab.close();
      }
      toast.error("Could not connect to Telegram. Please try again.");
    } finally {
      setIsConnectingTelegram(false);
    }
  };

  const [filters, setFilters] = useState<SignalFilterSettings>(() => readSignalFilters());

  useEffect(() => {
    const sync = () => setFilters(readSignalFilters());
    window.addEventListener(SIGNAL_FILTERS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SIGNAL_FILTERS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const list = useServerFn(listWalletActivity);
  const fetchLeaderboard = useServerFn(getLeaderboardFn);

  const leaderboardQuery = useQuery({
    queryKey: ["7d-leaderboard-overview"],
    queryFn: async () => {
      const res = await fetchLeaderboard({ data: { sortBy: "winrate" } });
      return res.ok ? res : null;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  // Aggregate activity that has already been synced at least once. Reading a
  // never-synced wallet would auto-trigger an RPC backfill for every target on
  // dashboard open, so those wait for the Live Activity tab.
  const statWallets = useMemo(
    () => wallets.filter((wallet) => Boolean(wallet.last_synced_at)).slice(0, STAT_WALLET_CAP),
    [wallets],
  );
  const hasStatTargets = statWallets.length > 0;

  const activityQueries = useQueries({
    queries: statWallets.map((wallet) => ({
      queryKey: ["activity", wallet.id, wallet.address] as const,
      queryFn: async () => {
        const res = await list({ data: { walletId: wallet.id, address: wallet.address } });
        if (!res.ok) throw new Error(res.error);
        return res;
      },
      retry: false,
      staleTime: 60_000,
      gcTime: 300_000,
    })),
  });

  const rows: ActivityRow[] = useMemo(
    () =>
      activityQueries.flatMap((query) =>
        query.data?.ok ? query.data.rows : ([] as ActivityRow[]),
      ),
    [activityQueries],
  );

  const isLoadingStats = activityQueries.some((query) => query.isLoading);
  const hasLoadedStats = activityQueries.some((query) => query.data?.ok);

  const sanctionedWallets = useMemo(
    () => wallets.filter((wallet) => checkLocalOfacSanction(wallet.address).sanctioned),
    [wallets],
  );

  const stats = useMemo(() => {
    const noiseRows = rows.filter((row) => row.involvement === "OBSERVED_ONLY");
    const cleanRows = rows.filter(
      (row) => row.involvement !== undefined && CLEAN_INVOLVEMENTS.has(row.involvement),
    );

    const visibleRows = filters.hideObservedOnly
      ? rows.filter((row) => row.involvement !== "OBSERVED_ONLY")
      : rows;

    const swaps = visibleRows.filter((row) => row.classification === "swap").length;
    const transfers = visibleRows.filter((row) => row.classification === "transfer").length;

    const dustSignals = rows.reduce((count, row) => {
      const signals = row.aml?.signals ?? [];
      return count + signals.filter((signal) => signal.code === "DUSTING_INBOUND_MICRO_SOL").length;
    }, 0);

    const amlFlaggedRows = visibleRows.filter((row) => {
      const aml = row.aml;
      if (!aml) return false;
      const signals = aml.signals ?? [];
      const onlyDust =
        signals.length > 0 &&
        signals.every((signal) => signal.code === "DUSTING_INBOUND_MICRO_SOL");
      if (filters.hideMicroDust && onlyDust) return false;
      return aml.score >= 15 || signals.length > 0 || aml.sanctioned_counterparties.length > 0;
    });

    const signalDenominator = cleanRows.length + noiseRows.length;
    const cleanRate =
      signalDenominator > 0 ? Math.round((cleanRows.length / signalDenominator) * 100) : null;

    return {
      total: rows.length,
      cleanRows: cleanRows.length,
      noiseRows: noiseRows.length,
      cleanRate,
      swaps,
      transfers,
      amlFlaggedRows: amlFlaggedRows.length,
      dustSignals,
    };
  }, [rows, filters.hideObservedOnly, filters.hideMicroDust]);

  const riskAlertCount = stats.amlFlaggedRows + sanctionedWallets.length;
  const statsReady = hasLoadedStats && !isLoadingStats;

  const behaviorProfile = useMemo(() => computeWalletBehaviorProfile(rows), [rows]);
  const topFlowMints = useMemo(
    () => behaviorProfile.tokenFlows.slice(0, 6).map((t) => t.mint),
    [behaviorProfile.tokenFlows],
  );
  const inspectTokens = useServerFn(inspectTokensSecurityFn);
  const tokenMetaQuery = useQuery({
    queryKey: ["overview-token-meta", topFlowMints.join(",")],
    enabled: topFlowMints.length > 0,
    staleTime: 120_000,
    retry: false,
    queryFn: async () => {
      try {
        const res = await inspectTokens({ data: { mints: topFlowMints } });
        return res.ok ? res.tokens : {};
      } catch {
        return {};
      }
    },
  });
  const tokenMap = tokenMetaQuery.data ?? {};

  return (
    <div className="space-y-8 max-w-4xl">
      {/* Calm Editorial Hero */}
      <div className="border-b border-white/[0.08] pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-[10px] font-sans uppercase tracking-[0.2em] font-bold text-white">
            CADELYT TERMINAL // SURVEILLANCE
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-2 font-display">
            <span>Wallet Tracking</span>{" "}
            <span className="editorial-serif italic font-light text-zinc-200">Intelligence</span>{" "}
            <span>&amp; Compliance.</span>
          </h1>
          <p className="text-zinc-200 text-xs sm:text-sm mt-2 max-w-lg font-normal leading-relaxed">
            Live Solana ledger inspection, 1-hop scammer / AML screening, and zero-noise Telegram
            telemetry for every tracked target.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <Button
            size="sm"
            onClick={() => onNavigateTab("wallets")}
            className="h-9 px-5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold shadow-[0_4px_16px_rgba(255,255,255,0.25)] transition-all cursor-pointer"
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Track Target
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onNavigateTab("activity")}
            className="h-9 px-5 rounded-full border border-white/20 bg-white/[0.04] hover:bg-white/[0.09] hover:border-white/40 text-white text-xs font-medium backdrop-blur-xl transition-all cursor-pointer"
          >
            Live Activity <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Telegram Real-Time Telemetry Quick Action */}
      {!isTelegramLinked ? (
        <div className="rounded-2xl border border-sky-500/30 bg-gradient-to-r from-sky-950/40 via-zinc-950/80 to-black/90 p-4 sm:p-5 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.4)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="h-10 w-10 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center shrink-0 text-sky-400 shadow-[0_0_15px_rgba(56,189,248,0.25)]">
              <Send className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-white">
                  Telegram Real-Time Telemetry
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  Sub-340ms Push
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                Receive instant push alerts on Telegram whenever tracked wallets execute BUY, SELL,
                or major transfers.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <Button
              size="sm"
              onClick={handleQuickConnectTelegram}
              disabled={isConnectingTelegram}
              className="h-9 px-5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold shadow-[0_4px_16px_rgba(255,255,255,0.25)] transition-all cursor-pointer"
            >
              {isConnectingTelegram ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
              ) : (
                <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
              )}
              {isConnectingTelegram ? "Connecting..." : "Connect Telegram"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/20 px-4 py-2.5 flex items-center justify-between text-xs backdrop-blur-md">
          <div className="flex items-center gap-2 text-zinc-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
            <span className="text-white font-medium">Telegram Telemetry Active:</span>
            <span className="text-zinc-400">
              Streaming real-time transaction telemetry to your linked Telegram chat.
            </span>
          </div>
          <button
            onClick={() => onNavigateTab("settings")}
            className="text-emerald-400 hover:text-emerald-300 text-[11px] underline underline-offset-4 font-medium transition-colors cursor-pointer"
          >
            Configure Filters ↗
          </button>
        </div>
      )}

      {/* Real Wallet-Tracking Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 shadow-[0_8px_30px_rgba(0,0,0,0.5)] hover:border-white/[0.18] transition-all">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-400 font-medium">
              Clean Signals
            </div>
            <ShieldCheck className="h-3.5 w-3.5 text-white" />
          </div>
          <div className="text-2xl font-bold font-sans mt-2 tabular text-white">
            {stats.cleanRate === null ? "—" : `${stats.cleanRate}%`}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
            <div
              className="h-full rounded-full bg-white transition-all duration-500"
              style={{ width: `${stats.cleanRate ?? 0}%` }}
            />
          </div>
          <div className="text-[11px] text-zinc-400 font-sans mt-2">
            {isLoadingStats && !hasLoadedStats
              ? "Loading stored activity…"
              : !hasStatTargets
                ? "No synced targets yet"
                : `${stats.cleanRows} clean · ${stats.noiseRows} filtered noise`}
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 shadow-[0_8px_30px_rgba(0,0,0,0.5)] hover:border-white/[0.18] transition-all">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-400 font-medium">
              Swap / Transfer
            </div>
            <ArrowLeftRight className="h-3.5 w-3.5 text-white" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-sans tabular">
            <span className="text-2xl font-bold text-white">{stats.swaps}</span>
            <span className="text-xs text-zinc-500">swap</span>
            <span className="text-zinc-600">/</span>
            <span className="text-2xl font-bold text-white">{stats.transfers}</span>
            <span className="text-xs text-zinc-500">transfer</span>
          </div>
          <div className="text-[11px] text-zinc-400 font-sans mt-2">
            {filters.hideObservedOnly
              ? "Observed-only MEV noise excluded"
              : "All loaded activity included"}
          </div>
        </div>

        <div
          className={cn(
            "rounded-2xl border backdrop-blur-xl p-5 shadow-[0_8px_30px_rgba(0,0,0,0.5)] transition-all",
            riskAlertCount > 0
              ? "border-white/35 bg-white/[0.06] hover:border-white/50"
              : "border-white/[0.08] bg-black/60 hover:border-white/[0.18]",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-400 font-medium">
              AML / Dust Alerts
            </div>
            {riskAlertCount > 0 ? (
              <ShieldAlert className="h-3.5 w-3.5 text-white" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 text-zinc-300" />
            )}
          </div>
          <div className="text-2xl font-bold font-sans mt-2 tabular text-white">
            {riskAlertCount}
          </div>
          <div className="text-[11px] text-zinc-400 font-sans mt-2">
            {sanctionedWallets.length} OFAC target
            {sanctionedWallets.length === 1 ? "" : "s"} · {stats.dustSignals} dusting ·{" "}
            {stats.amlFlaggedRows} AML row{stats.amlFlaggedRows === 1 ? "" : "s"}
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 shadow-[0_8px_30px_rgba(0,0,0,0.5)] hover:border-white/[0.18] transition-all">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-400 font-medium">
              Watchlist
            </div>
            <Wallet className="h-3.5 w-3.5 text-zinc-300" />
          </div>
          <div className="text-2xl font-bold font-sans mt-2 tabular text-white">
            {wallets.length}{" "}
            <span className="text-xs text-zinc-400 font-light">/ {effectiveLimit}</span>
          </div>
          <div className="text-[11px] text-zinc-400 font-sans mt-2">
            {activeCount} active · {wallets.length - activeCount} paused
          </div>
        </div>
      </div>

      {/* Smart Money Confluence Radar (Deterministic Consensus Across Watchlist) */}
      <ConfluenceRadarCard isPro={isPro} onUpgradeClick={() => onNavigateTab("billing")} />

      {/* Weekly Watchlist Health: top performers + one-tap prune list */}
      <WatchlistHealthCard
        isPro={isPro}
        onPauseWallet={onPauseWallet}
        onUpgradeClick={() => onNavigateTab("billing")}
      />

      {/* 7-Day Alpha Leaderboard Quick Glance */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 sm:p-6 shadow-[0_8px_30px_rgba(0,0,0,0.5)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-300">
              <Trophy className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500 flex items-center gap-2">
                <span>7-Day Smart Money Leaderboard</span>
                <span className="h-1 w-1 rounded-full bg-emerald-400" />
                <span className="text-zinc-400">Live Win Rates &amp; PnL</span>
              </div>
              <div className="text-sm font-bold text-white mt-0.5">
                Top Performing Tracked Wallets
              </div>
            </div>
          </div>

          <Button
            size="sm"
            variant="ghost"
            onClick={() => onNavigateTab("leaderboard")}
            className="h-8 rounded-full border border-white/10 hover:bg-white/[0.08] hover:text-white text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <span>View Full Leaderboard</span>
            <ArrowRight className="h-3 w-3" />
          </Button>
        </div>

        {leaderboardQuery.isLoading ? (
          <div className="py-6 text-center text-xs font-mono text-zinc-500">
            Scanning 7-day DEX win rates across tracked wallets...
          </div>
        ) : (leaderboardQuery.data?.entries ?? []).length === 0 ? (
          <div className="py-6 text-center text-xs text-zinc-500">
            No tracked wallets have recorded 7-day swaps yet.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            {(leaderboardQuery.data?.entries ?? []).slice(0, 3).map((entry) => (
              <div
                key={entry.address}
                onClick={() => onNavigateTab("leaderboard")}
                className="group rounded-xl border border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.05] hover:border-white/[0.18] p-3.5 transition-all cursor-pointer space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-amber-300 flex items-center gap-1">
                    {entry.rank === 1 ? "🥇 #1" : entry.rank === 2 ? "🥈 #2" : "🥉 #3"}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-400 truncate max-w-[120px]">
                    {entry.label || shortAddress(entry.address, 4)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between pt-1">
                  <div>
                    <span className="text-[10px] text-zinc-500 block uppercase">Win Rate</span>
                    <span className="text-sm font-mono font-bold text-emerald-400">
                      {entry.totalTrades > 0 ? `${entry.winRate}%` : "No Swaps"}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-zinc-500 block uppercase">7D Profit</span>
                    <span className="text-sm font-mono font-bold text-white">
                      {entry.totalProfitSol > 0
                        ? `+${entry.totalProfitSol} SOL`
                        : `${entry.totalProfitSol} SOL`}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live On-Chain Portfolio Holdings (Active Tracked Target) */}
      {featuredWallet && <WalletPortfolioCard address={featuredWallet.address} />}

      {/* Algorithmic Behavior Profile & Net Token Flow Ledger */}
      {statsReady && rows.length > 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 sm:p-6 shadow-[0_8px_30px_rgba(0,0,0,0.5)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.04]">
                <Cpu className="h-4 w-4 text-white" />
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500">
                  Algorithmic Behavior Profiler · Deterministic Rule Engine
                </div>
                <div className="text-sm font-bold text-white flex flex-wrap items-center gap-2 mt-0.5">
                  <span>{behaviorProfile.archetypeLabel}</span>
                  <Badge className="rounded-full border border-white/25 bg-white/[0.10] text-white text-[9px] font-mono px-2 py-0">
                    Rule Match {behaviorProfile.confidenceScore}%
                  </Badge>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-1.5">
                <span className="text-zinc-500 text-[10px] block">NET SOL FLOW</span>
                <span className="text-white font-semibold">
                  {(Number(behaviorProfile.solNetLamports) / 1_000_000_000).toFixed(4)} SOL
                </span>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-1.5">
                <span className="text-zinc-500 text-[10px] block">BOT BURST ≤15S</span>
                <span className="text-white font-semibold">
                  {Math.round(behaviorProfile.burstCadenceRatio * 100)}%
                </span>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-1.5">
                <span className="text-zinc-500 text-[10px] block">FLIP CHURN</span>
                <span className="text-white font-semibold">
                  {Math.round(behaviorProfile.roundTripMintRatio * 100)}%
                </span>
              </div>
            </div>
          </div>

          {behaviorProfile.tokenFlows.length > 0 && (
            <div className="space-y-2">
              <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-500">
                Top Net Token Flows (Noise Excluded)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {behaviorProfile.tokenFlows.slice(0, 6).map((tf) => {
                  const meta = tokenMap[tf.mint];
                  const usdEst =
                    meta?.priceUsd != null && tf.netUiAmount != null
                      ? Math.abs(tf.netUiAmount) * meta.priceUsd
                      : null;
                  return (
                    <div
                      key={tf.mint}
                      className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-white truncate">
                            {meta?.symbol ?? shortAddress(tf.mint, 4)}
                          </span>
                          {tf.isRoundTripFlip && (
                            <span className="rounded border border-white/25 bg-white/[0.08] px-1 py-0 text-[9px] text-zinc-200 font-mono">
                              FLIP
                            </span>
                          )}
                          {meta && meta.riskScore >= 45 && (
                            <span className="rounded border border-white bg-white px-1 py-0 text-[9px] text-black font-bold font-mono">
                              RUG RISK
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] font-mono text-zinc-500">
                          {tf.inflowCount} in · {tf.outflowCount} out
                        </div>
                      </div>
                      <div className="text-right font-mono shrink-0">
                        <div
                          className={cn(
                            "text-xs font-semibold",
                            tf.direction === "accumulated"
                              ? "text-white"
                              : tf.direction === "distributed"
                                ? "text-zinc-300"
                                : "text-zinc-500",
                          )}
                        >
                          {tf.netUiAmount !== null
                            ? `${tf.netUiAmount > 0 ? "+" : ""}${tf.netUiAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                            : tf.netRawAmount}
                        </div>
                        {usdEst !== null && usdEst > 0.01 && (
                          <div className="text-[10px] text-zinc-500">
                            ~$
                            {usdEst >= 1000
                              ? Math.round(usdEst).toLocaleString()
                              : usdEst.toFixed(2)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Quick Actions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => onNavigateTab("intelligence")}
          className="group flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-black/60 px-5 py-4 text-left backdrop-blur-xl transition-all hover:border-white/[0.22] hover:bg-white/[0.04] cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.04]">
              <ScanSearch className="h-4 w-4 text-white" />
            </div>
            <div>
              <div className="text-xs font-semibold text-white font-sans">
                Scammer &amp; AML Scanner
              </div>
              <div className="text-[11px] text-zinc-400 font-sans mt-0.5">
                Screen any address · 1-hop funder tracing
              </div>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-zinc-500 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("settings")}
          className="group flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-black/60 px-5 py-4 text-left backdrop-blur-xl transition-all hover:border-white/[0.22] hover:bg-white/[0.04] cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.04]">
              <SlidersHorizontal className="h-4 w-4 text-white" />
            </div>
            <div>
              <div className="text-xs font-semibold text-white font-sans">
                Noise &amp; Compliance Filters
              </div>
              <div className="text-[11px] text-zinc-400 font-sans mt-0.5">
                Observed-only MEV · micro-SOL dust · OFAC alerts
              </div>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-zinc-500 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
        </button>
      </div>

      {/* Watchlist Targets */}
      <div className="space-y-4">
        <div className="flex items-center justify-between pb-2">
          <div>
            <h2 className="text-base font-bold font-sans text-white">Watchlist Targets</h2>
            <p className="text-xs text-zinc-300 mt-0.5 drop-shadow-sm">
              Wallets currently streaming transactions into your telemetry feed.
            </p>
          </div>
          <button
            onClick={() => onNavigateTab("wallets")}
            className="text-xs text-zinc-300 hover:text-white transition-colors cursor-pointer font-medium flex items-center gap-1"
          >
            Manage Targets →
          </button>
        </div>

        {wallets.length === 0 ? (
          <div className="py-16 text-center border border-white/[0.08] rounded-2xl bg-[#0a0a0c] shadow-xl">
            <p className="text-xs text-zinc-400">No targets monitored currently.</p>
            <Button
              size="sm"
              onClick={() => onNavigateTab("wallets")}
              className="mt-4 h-9 px-5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold shadow-[0_4px_16px_rgba(255,255,255,0.25)] transition-all cursor-pointer"
            >
              Add First Target
            </Button>
          </div>
        ) : (
          <div className="border border-white/[0.08] rounded-2xl bg-[#0a0a0c] divide-y divide-white/[0.06] shadow-xl overflow-hidden">
            {wallets.slice(0, 5).map((wallet) => {
              const sanction = checkLocalOfacSanction(wallet.address);
              const group = resolveWalletGroup(wallet.tags);
              const groupMeta = group
                ? WALLET_GROUP_OPTIONS.find((option) => option.key === group)
                : null;

              return (
                <div
                  key={wallet.id}
                  onClick={() => onSelectWallet(wallet.id)}
                  className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-white/[0.04] transition-colors cursor-pointer group"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-white flex flex-wrap items-center gap-2">
                      <span className="drop-shadow-sm group-hover:text-zinc-100">
                        {wallet.label || "Target Wallet"}
                      </span>
                      {sanction.sanctioned && (
                        <Badge className="rounded-full bg-white text-black border border-white text-[9px] font-sans font-bold uppercase py-0 px-2 h-4">
                          OFAC Sanctioned
                        </Badge>
                      )}
                      {groupMeta && (
                        <span className="text-[9px] font-sans uppercase tracking-wider text-zinc-300 border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 rounded-full">
                          {groupMeta.label}
                        </span>
                      )}
                      {wallet.is_paused && (
                        <span className="text-[9px] font-sans uppercase tracking-wider text-zinc-300 border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 rounded-full backdrop-blur-md">
                          Paused
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-400 mt-1">
                      {shortAddress(wallet.address, 6)}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelectWallet(wallet.id);
                        onNavigateTab("intelligence");
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-[10px] font-sans text-zinc-200 hover:bg-white/[0.10] hover:border-white/[0.22] hover:text-white transition-all cursor-pointer"
                      title="Open Scammer & AML scanner for this wallet"
                    >
                      <Radar className="h-3 w-3" />
                      Security Scan
                    </button>
                    <span className="flex items-center gap-2 text-xs font-sans text-zinc-400 group-hover:text-white transition-colors">
                      <span>Open Stream</span>
                      <ArrowRight className="h-3 w-3 group-hover:translate-x-0.5 transition-transform" />
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {statsReady && stats.total > 0 && (
          <p className="flex items-center gap-2 text-[11px] font-sans text-zinc-500 px-1">
            <Activity className="h-3 w-3" />
            Aggregated from {Math.min(statWallets.length, wallets.length)} watched wallet
            {statWallets.length === 1 ? "" : "s"} · {stats.total} stored transaction
            {stats.total === 1 ? "" : "s"}.
          </p>
        )}

        {!isLoadingStats && !hasLoadedStats && wallets.length > 0 && (
          <p className="flex items-center gap-2 text-[11px] font-sans text-zinc-400 px-1">
            <AlertTriangle className="h-3 w-3 text-zinc-300" />
            Stored activity is not available yet. Open Live Activity to run the first sync.
          </p>
        )}
      </div>
    </div>
  );
}
