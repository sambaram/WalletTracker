import React from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Cpu,
  CreditCard,
  PauseCircle,
  Plus,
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
    <div className="space-y-5">
      {/* Top Asymmetric Bento Cluster */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Phantom Spotlight Hero Telemetry Panel (7 cols) */}
        <div className="lg:col-span-7 cadelyt-hero-phantom cadelyt-sheen-sweep cadelyt-interactive-card cadelyt-enter rounded-[20px] p-6 sm:p-7 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-[rgba(255,255,255,0.11)] border border-white/[0.22] px-3 py-1 text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400" />
              </span>
              <span>Solana Mainnet Telemetry</span>
            </div>

            <h2 className="mt-4 text-[22px] sm:text-[26px] font-bold tracking-[-0.028em] leading-[1.15] text-white">
              Wallet Operations &amp; Activity Overview
            </h2>
            <p className="mt-2 text-[13px] text-zinc-200/80 leading-relaxed max-w-[48ch]">
              Multiplexed QuickNode WebSocket ingestion, fee-payer attribution, and real-time MEV tip verification.
            </p>
          </div>

          <div className="mt-6 pt-5 border-t border-white/[0.14] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-300/80">
                Monitored Wallets
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-[32px] leading-none font-bold font-mono tabular-nums tracking-[-0.03em] text-white">
                  {wallets.length}
                </span>
                <span className="text-sm font-mono tabular-nums text-zinc-300/75">
                  / {walletLimit} quota
                </span>
              </div>

              <div className="mt-3 h-1.5 w-44 max-w-full rounded-full bg-black/35 border border-white/[0.14] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 cadelyt-quota-fill ${
                    wallets.length >= walletLimit
                      ? "bg-gradient-to-r from-amber-400 via-orange-400 to-amber-300"
                      : "bg-gradient-to-r from-white via-zinc-200 to-emerald-400 shadow-[0_0_10px_rgba(167,243,208,0.45)]"
                  }`}
                  style={{ width: `${quotaRatio}%` }}
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-mono text-emerald-200 tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {activeCount} Active
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-400/30 px-2.5 py-0.5 text-[11px] font-mono text-amber-200 tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                  {pausedCount} Paused
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <Button
                size="sm"
                variant="outline"
                onClick={() => onNavigateTab("wallets")}
                className="h-9 px-4 rounded-full bg-[rgba(255,255,255,0.10)] hover:bg-[rgba(255,255,255,0.16)] border border-white/[0.22] text-white text-xs font-medium backdrop-blur-md transition-all cursor-pointer"
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Wallet
              </Button>
              <Button
                size="sm"
                onClick={() => onNavigateTab("activity")}
                className="h-9 px-5 rounded-full bg-primary text-primary-foreground hover:opacity-95 text-xs font-semibold shadow-[0_10px_28px_-6px_rgba(255,255,255,0.48)] transition-all active:scale-[0.98] cursor-pointer"
              >
                Open Live Feed <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>

        {/* Right: Raycast Stream Pulse + Twin visionOS Spatial Tiles (5 cols) */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          {/* Solana Stream Card with Live Animated Telemetry Pulse */}
          <div className="cadelyt-stream-glass cadelyt-interactive-card cadelyt-enter cadelyt-delay-1 rounded-[20px] p-5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.15em] text-emerald-200/80">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                </span>
                <span>Solana Stream</span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-2">
                <span className="text-[22px] font-bold font-mono tracking-tight text-white">
                  LIVE
                </span>
                <span className="text-xs font-mono text-emerald-300">QuickNode Multiplex</span>
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-[11px] font-mono text-zinc-400">
                <span>Push WebSocket ingestion · logsSubscribe</span>
              </div>
            </div>

            {/* Live animated EKG pulse SVG */}
            <button
              type="button"
              onClick={() => onNavigateTab("activity")}
              title="Open Live Activity Stream"
              className="shrink-0 group cursor-pointer focus:outline-none"
            >
              <svg
                width="104"
                height="44"
                viewBox="0 0 104 44"
                fill="none"
                aria-hidden="true"
                className="overflow-visible"
              >
                <defs>
                  <linearGradient id="cadelyt-ekg-grad" x1="0" y1="0" x2="104" y2="0" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="rgba(16, 185, 129, 0.12)" />
                    <stop offset="55%" stopColor="rgba(52, 211, 153, 0.85)" />
                    <stop offset="100%" stopColor="#38BDF8" />
                  </linearGradient>
                </defs>
                <path
                  d="M2 23 H18 L24 14 L30 33 L38 7 L46 37 L53 20 L60 23 H90"
                  stroke="rgba(16, 185, 129, 0.2)"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M2 23 H18 L24 14 L30 33 L38 7 L46 37 L53 20 L60 23 H90"
                  stroke="url(#cadelyt-ekg-grad)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="cadelyt-ekg-line"
                />
                <circle cx="90" cy="23" r="8" fill="rgba(16, 185, 129, 0.18)" className="group-hover:scale-125 origin-center transition-transform" />
                <circle cx="90" cy="23" r="3.5" fill="#34D399" />
              </svg>
            </button>
          </div>

          {/* Twin visionOS Spatial Prism Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1">
            {/* Activity Forensics */}
            <div className="cadelyt-prism-violet cadelyt-interactive-card cadelyt-enter cadelyt-delay-2 rounded-[20px] p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-300/80">
                    Activity Forensics
                  </span>
                  <span className="h-6 w-6 rounded-md bg-[rgba(255,255,255,0.08)] border border-white/[0.15] flex items-center justify-center text-zinc-100">
                    <Cpu className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-3 text-[20px] font-bold font-mono tracking-tight text-white">
                  ACTIVE
                </div>
                <div className="mt-0.5 text-xs text-zinc-300/75">
                  Enriched Multi-Pass
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-white/[0.10] flex items-center justify-between text-[11px] font-mono text-zinc-400">
                <span>Observed vs Payer</span>
                <button
                  onClick={() => onNavigateTab("intelligence")}
                  className="text-white hover:text-zinc-300 inline-flex items-center gap-0.5 font-medium transition-colors cursor-pointer"
                >
                  Insights <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            </div>

            {/* Entitlement */}
            <div className="cadelyt-prism cadelyt-interactive-card cadelyt-enter cadelyt-delay-3 rounded-[20px] p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-300/80">
                    Entitlement
                  </span>
                  <span className="h-6 w-6 rounded-md bg-[rgba(255,255,255,0.08)] border border-white/[0.15] flex items-center justify-center text-zinc-100">
                    <CreditCard className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-3 text-[20px] font-bold font-mono tracking-tight text-white">
                  {isPro ? "PRO PILOT" : "FREE TIER"}
                </div>
                <div className="mt-0.5 text-xs text-zinc-300/75">
                  {isPro ? "25 Wallets · Extended Quota" : "3 Wallets · Standard"}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-white/[0.10] flex items-center justify-between text-[11px] font-mono text-zinc-400">
                <span>{isPro ? "Active Plan" : "Pro Pilot · 25 max"}</span>
                <button
                  onClick={() => onNavigateTab("billing")}
                  className="text-white hover:text-zinc-300 inline-flex items-center gap-0.5 font-medium transition-colors cursor-pointer"
                >
                  {isPro ? "Details" : "Upgrade"} <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Asymmetric Row: Linear Precision Watchlist + Engine Architecture */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Active Watchlist (8 cols) */}
        <div className="lg:col-span-8 cadelyt-linear-panel cadelyt-enter cadelyt-delay-2 rounded-[20px] p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-white/[0.07]">
              <div>
                <h3 className="text-sm font-semibold tracking-tight text-white">
                  Active Watchlist
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Quick access to monitored Solana addresses
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onNavigateTab("wallets")}
                className="h-8 px-3.5 rounded-full bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.10)] border border-white/[0.12] text-zinc-200 hover:text-white text-xs font-medium transition-all cursor-pointer shrink-0"
              >
                <Plus className="mr-1 h-3 w-3" /> Add Wallet
              </Button>
            </div>

            {wallets.length === 0 ? (
              <div className="py-12 text-center text-zinc-400 text-xs space-y-3">
                <p>No Solana wallets are being tracked yet.</p>
                <Button
                  size="sm"
                  onClick={() => onNavigateTab("wallets")}
                  className="h-8 px-4 rounded-full bg-primary text-primary-foreground hover:opacity-95 text-xs font-semibold cursor-pointer"
                >
                  Track First Wallet
                </Button>
              </div>
            ) : (
              <div className="mt-4 space-y-2.5">
                {wallets.slice(0, 5).map((w, idx) => (
                  <div
                    key={w.id}
                    className="cadelyt-linear-row rounded-xl px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <span className="h-8 w-8 rounded-lg border border-white/[0.12] bg-[rgba(255,255,255,0.04)] flex items-center justify-center text-[11px] font-mono text-zinc-300 shrink-0 tabular-nums">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-white text-[13px] whitespace-nowrap truncate max-w-[165px]">
                            {w.label || "Unlabeled"}
                          </span>
                          {w.is_paused ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-300 border border-amber-400/25 shrink-0">
                              <PauseCircle className="h-2.5 w-2.5" /> Paused
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-300 border border-emerald-400/25 shrink-0">
                              Live
                            </span>
                          )}
                          {w.tags.slice(0, 2).map((t, tagIdx) => (
                            <span
                              key={tagIdx}
                              className="hidden sm:inline-flex text-[10px] font-mono px-2 py-0.5 rounded-full bg-[rgba(255,255,255,0.04)] text-zinc-400 border border-white/[0.09] shrink-0"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                        <span className="text-[11px] font-mono text-zinc-500 block mt-0.5 truncate tabular-nums">
                          {shortAddress(w.address, 8)}
                        </span>
                      </div>
                    </div>

                    <div className="hidden md:flex items-center gap-1.5 text-[11px] font-mono shrink-0 mr-2">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          w.is_paused ? "bg-amber-400/75" : "bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.75)]"
                        }`}
                      />
                      <span className={w.is_paused ? "text-zinc-500" : "text-zinc-300"}>
                        {w.is_paused ? "Awaiting resume" : "Real-time WSS active"}
                      </span>
                    </div>

                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        onSelectWallet(w.id);
                        onNavigateTab("activity");
                      }}
                      className="h-8 shrink-0 rounded-full bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.11)] border border-white/[0.10] hover:border-white/[0.32] text-xs font-mono text-zinc-200 hover:text-white px-3 transition-all cursor-pointer"
                    >
                      <Activity className="h-3 w-3 mr-1.5 text-emerald-400" /> Stream
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-zinc-500">
            <span className="tabular-nums">
              {wallets.length} / {walletLimit} monitored slots · Shared upstream logsSubscribe
            </span>
            <button
              onClick={() => onNavigateTab("wallets")}
              className="text-zinc-300 hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              Manage Watchlist <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Right: Connected 3-Stage Engine Architecture (4 cols) */}
        <div className="lg:col-span-4 cadelyt-prism-violet cadelyt-interactive-card cadelyt-enter cadelyt-delay-3 rounded-[20px] p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <div className="text-[10px] font-mono text-zinc-300 uppercase tracking-[0.15em]">
              Real-Time Engine Architecture
            </div>
            <h3 className="mt-1.5 text-[16px] font-semibold text-white tracking-tight">
              Push-Based Solana Telemetry
            </h3>
            <p className="mt-1.5 text-xs text-zinc-300/80 leading-relaxed">
              Connected to QuickNode Solana Mainnet RPC with single-flight transaction deduplication, bounded retries, and idempotent activity indexing.
            </p>

            {/* Connected 3-Stage Vertical Pipeline */}
            <div className="relative mt-5 space-y-2.5 text-xs font-mono">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-[7px] top-4 bottom-4 w-px bg-gradient-to-b from-emerald-400/55 via-white/35 to-zinc-500/40 overflow-hidden"
              >
                <div className="cadelyt-pipeline-spark h-3 w-full bg-gradient-to-b from-transparent via-white to-transparent" />
              </div>

              <div className="flex items-center gap-3">
                <span className="relative z-10 h-3.5 w-3.5 shrink-0 rounded-full border border-emerald-400/50 bg-[#0b1514] flex items-center justify-center">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.9)]" />
                </span>
                <div className="flex-1 flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[rgba(255,255,255,0.045)] border border-white/[0.09] backdrop-blur-md">
                  <span className="text-zinc-400">01 TRANSPORT</span>
                  <span className="text-emerald-300 font-medium">WSS logsSubscribe</span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="relative z-10 h-3.5 w-3.5 shrink-0 rounded-full border border-white/45 bg-zinc-950 flex items-center justify-center">
                  <span className="h-1.5 w-1.5 rounded-full bg-[rgba(255,255,255,0.95)] shadow-[0_0_8px_rgba(255,255,255,0.75)]" />
                </span>
                <div className="flex-1 flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[rgba(255,255,255,0.045)] border border-white/[0.09] backdrop-blur-md">
                  <span className="text-zinc-400">02 DEDUPLICATION</span>
                  <span className="text-zinc-100 font-medium">Single-Flight Map</span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="relative z-10 h-3.5 w-3.5 shrink-0 rounded-full border border-zinc-400/50 bg-zinc-950 flex items-center justify-center">
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-300 shadow-[0_0_8px_rgba(212,212,216,0.6)]" />
                </span>
                <div className="flex-1 flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[rgba(255,255,255,0.045)] border border-white/[0.09] backdrop-blur-md">
                  <span className="text-zinc-400">03 PERSISTENCE</span>
                  <span className="text-zinc-100 font-medium">Supabase RLS</span>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-white/[0.10]">
            <Button
              size="sm"
              onClick={() => onNavigateTab("activity")}
              className="w-full h-9 rounded-full bg-[rgba(255,255,255,0.12)] hover:bg-[rgba(255,255,255,0.20)] border border-white/[0.26] text-white text-xs font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] transition-all cursor-pointer"
            >
              Open Live Stream Terminal <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
