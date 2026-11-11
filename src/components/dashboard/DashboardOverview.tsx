import React from "react";
import {
  Activity,
  ArrowUpRight,
  Cpu,
  CreditCard,
  PauseCircle,
  Plus,
  Wallet,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/solana";
import type { DashboardTab } from "./DashboardSidebar";
import type { TrackedWalletItem } from "./TrackedWalletsList";

interface DashboardOverviewProps {
  wallets: TrackedWalletItem[];
  walletLimit: number;
  isPro?: boolean | undefined;
  onNavigateTab: (tab: DashboardTab) => void;
  onSelectWallet: (id: string) => void;
}

export function DashboardOverview({
  wallets,
  walletLimit,
  isPro,
  onNavigateTab,
  onSelectWallet,
}: DashboardOverviewProps) {
  const activeCount = wallets.filter((w) => !w.is_paused).length;
  const pausedCount = wallets.filter((w) => w.is_paused).length;
  const quotaRatio =
    walletLimit > 0 ? Math.min(100, Math.round((wallets.length / walletLimit) * 100)) : 0;

  return (
    <div className="space-y-6">
      {/* Terminal Command Strip */}
      <div className="cadelyt-glass-subtle rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>Solana Mainnet Telemetry</span>
          </div>
          <h2 className="text-base sm:text-lg font-semibold tracking-tight text-white">
            Wallet Operations &amp; Activity Overview
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => onNavigateTab("wallets")}
            className="h-8 border-zinc-800/90 bg-zinc-900/60 text-zinc-200 hover:bg-zinc-800/80 hover:text-white text-xs"
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Wallet
          </Button>
          <Button
            size="sm"
            onClick={() => onNavigateTab("activity")}
            className="h-8 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-medium"
          >
            <Activity className="mr-1.5 h-3.5 w-3.5" /> Open Live Feed
          </Button>
        </div>
      </div>

      {/* Top Telemetry Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Metric 1: Tracked Wallets + Real Quota Utilization */}
        <div className="cadelyt-glass cadelyt-glass-hover rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-zinc-400 text-[11px] font-mono">
              <span className="uppercase tracking-[0.12em]">Monitored Wallets</span>
              <Wallet className="h-4 w-4 text-zinc-500" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-semibold font-mono tabular-nums tracking-tight text-white">
                {wallets.length}
              </span>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                / {walletLimit} quota
              </span>
            </div>
            <div className="mt-3 h-1 w-full rounded-full bg-zinc-900 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  wallets.length >= walletLimit ? "bg-amber-400" : "bg-primary/80"
                }`}
                style={{ width: `${quotaRatio}%` }}
              />
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <span className="tabular-nums">
              {activeCount} active · {pausedCount} paused
            </span>
            <button
              onClick={() => onNavigateTab("wallets")}
              className="text-zinc-300 hover:text-white inline-flex items-center gap-0.5 transition-colors"
            >
              Manage <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Metric 2: Live Ingestion Engine */}
        <div className="cadelyt-glass cadelyt-glass-hover rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-zinc-400 text-[11px] font-mono">
              <span className="uppercase tracking-[0.12em]">Solana Stream</span>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-70" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-semibold font-mono tracking-tight text-white">
                LIVE
              </span>
              <span className="text-xs font-mono text-emerald-400">QuickNode Multiplex</span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-zinc-800/50 flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <span>Push WebSocket ingestion</span>
            <button
              onClick={() => onNavigateTab("activity")}
              className="text-zinc-300 hover:text-white inline-flex items-center gap-0.5 transition-colors"
            >
              Open Feed <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Metric 3: Forensics & Intelligence */}
        <div className="cadelyt-glass cadelyt-glass-hover rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-zinc-400 text-[11px] font-mono">
              <span className="uppercase tracking-[0.12em]">Activity Forensics</span>
              <Cpu className="h-4 w-4 text-zinc-500" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-semibold font-mono tracking-tight text-white">
                ACTIVE
              </span>
              <span className="text-xs font-mono text-zinc-400">Enriched</span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-zinc-800/50 flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <span>Observed vs Payer accounting</span>
            <button
              onClick={() => onNavigateTab("intelligence")}
              className="text-zinc-300 hover:text-white inline-flex items-center gap-0.5 transition-colors"
            >
              Insights <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Metric 4: Subscription Tier */}
        <div className="cadelyt-glass cadelyt-glass-hover rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-zinc-400 text-[11px] font-mono">
              <span className="uppercase tracking-[0.12em]">Entitlement</span>
              <CreditCard className="h-4 w-4 text-zinc-500" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-semibold font-mono tracking-tight text-white">
                {isPro ? "PRO PILOT" : "FREE TIER"}
              </span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-zinc-800/50 flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <span>{isPro ? "25 Wallets · Extended Quota" : "3 Wallets · Standard"}</span>
            <button
              onClick={() => onNavigateTab("billing")}
              className="text-zinc-300 hover:text-white inline-flex items-center gap-0.5 transition-colors"
            >
              {isPro ? "Details" : "Upgrade"} <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Quick Launchpad & Watchlist Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Watchlist Quick Access (2 cols) */}
        <div className="lg:col-span-2 cadelyt-glass rounded-xl overflow-hidden flex flex-col">
          <div className="flex items-center justify-between border-b border-zinc-800/60 px-6 py-4 bg-zinc-950/35">
            <div>
              <h3 className="text-sm font-semibold tracking-tight text-white">Active Watchlist</h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Quick access to monitored Solana addresses
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onNavigateTab("wallets")}
              className="h-8 border-zinc-800/90 bg-zinc-900/70 text-zinc-300 hover:bg-zinc-800 hover:text-white text-xs"
            >
              <Plus className="mr-1 h-3 w-3" /> Add Wallet
            </Button>
          </div>

          <div className="p-4 sm:p-5 flex-1">
            {wallets.length === 0 ? (
              <div className="py-10 text-center text-zinc-400 text-xs space-y-3">
                <p>No Solana wallets are being tracked yet.</p>
                <Button
                  size="sm"
                  onClick={() => onNavigateTab("wallets")}
                  className="h-8 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-medium"
                >
                  Track First Wallet
                </Button>
              </div>
            ) : (
              <div className="divide-y divide-zinc-800/50">
                {wallets.slice(0, 5).map((w, idx) => (
                  <div
                    key={w.id}
                    className="py-3 px-2.5 flex items-center justify-between gap-3 rounded-lg hover:bg-zinc-900/40 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="h-7 w-7 rounded-md border border-zinc-800/80 bg-zinc-950/70 flex items-center justify-center text-[10px] font-mono text-zinc-500 shrink-0 tabular-nums">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-white text-xs truncate">
                            {w.label || "Unlabeled"}
                          </span>
                          {w.is_paused ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-950/40 text-amber-300 border border-amber-800/40">
                              <PauseCircle className="h-2.5 w-2.5" /> Paused
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-950/40 text-emerald-300 border border-emerald-800/40">
                              Live
                            </span>
                          )}
                          {w.tags.slice(0, 2).map((t, tagIdx) => (
                            <span
                              key={tagIdx}
                              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-900/80 text-zinc-400 border border-zinc-800/80"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                        <span className="text-[11px] font-mono text-zinc-400 block mt-0.5 truncate">
                          {shortAddress(w.address, 8)}
                        </span>
                      </div>
                    </div>

                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        onSelectWallet(w.id);
                        onNavigateTab("activity");
                      }}
                      className="h-7 shrink-0 text-xs font-mono text-zinc-300 hover:text-white hover:bg-zinc-800/80 px-2.5"
                    >
                      <Activity className="h-3 w-3 mr-1 text-emerald-400" /> Stream
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Live Engine Architecture Summary (1 col) */}
        <div className="cadelyt-glass rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400 uppercase tracking-[0.14em] mb-2">
              <Zap className="h-3.5 w-3.5 text-emerald-400" />
              <span>Real-Time Engine</span>
            </div>
            <h3 className="text-base font-semibold text-white tracking-tight">
              Push-Based Solana Telemetry
            </h3>
            <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
              Connected to QuickNode Solana Mainnet RPC with single-flight transaction
              deduplication, bounded retries, and idempotent activity indexing.
            </p>

            <div className="mt-5 space-y-2 text-xs font-mono">
              <div className="cadelyt-glass-subtle flex items-center justify-between px-3 py-2 rounded-lg">
                <span className="text-zinc-400">TRANSPORT</span>
                <span className="text-emerald-400 font-medium">logsSubscribe</span>
              </div>
              <div className="cadelyt-glass-subtle flex items-center justify-between px-3 py-2 rounded-lg">
                <span className="text-zinc-400">DEDUPLICATION</span>
                <span className="text-white font-medium">Single-Flight Map</span>
              </div>
              <div className="cadelyt-glass-subtle flex items-center justify-between px-3 py-2 rounded-lg">
                <span className="text-zinc-400">PERSISTENCE</span>
                <span className="text-white font-medium">Supabase RLS</span>
              </div>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-zinc-800/60">
            <Button
              size="sm"
              onClick={() => onNavigateTab("activity")}
              className="w-full h-9 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-medium"
            >
              Open Live Stream Terminal
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
