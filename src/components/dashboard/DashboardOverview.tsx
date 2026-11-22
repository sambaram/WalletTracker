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
    <div className="space-y-8">
      {/* Top Asymmetric Bento Cluster */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left: Telemetry Overview Hero (7 cols) */}
        <div className="lg:col-span-7 rounded-3xl border border-white/[0.08] bg-zinc-950/70 p-8 sm:p-10 flex flex-col justify-between transition-all duration-500 hover:border-white/20">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-white/[0.04] border border-white/15 px-3.5 py-1 text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-300">
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-white" />
              </span>
              <span>SOLANA ON-CHAIN TELEMETRY</span>
            </div>

            <h2 className="mt-6 text-3xl sm:text-4xl font-semibold tracking-[-0.04em] leading-[1.1] text-white">
              Surveillance &amp; Capital Flow Operations
            </h2>
            <p className="mt-3 text-sm font-light text-zinc-400 leading-relaxed max-w-[50ch]">
              High-throughput QuickNode websocket ingestion, signer fee attribution, and real-time MEV bribe telemetry.
            </p>
          </div>

          <div className="mt-8 pt-6 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-end justify-between gap-6">
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500">
                ACTIVE MONITORING CAPACITY
              </div>
              <div className="mt-2 flex items-baseline gap-3">
                <span className="text-4xl leading-none font-semibold font-mono tabular-nums tracking-tight text-white">
                  {wallets.length}
                </span>
                <span className="text-sm font-mono tabular-nums text-zinc-400">
                  / {walletLimit} quota targets
                </span>
              </div>

              <div className="mt-4 h-1.5 w-56 max-w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500 bg-white"
                  style={{ width: `${quotaRatio}%` }}
                />
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 border border-white/10 px-3 py-1 text-xs font-mono text-zinc-200 tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full bg-white" />
                  {activeCount} Active
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 border border-white/10 px-3 py-1 text-xs font-mono text-zinc-400 tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                  {pausedCount} Paused
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Button
                size="sm"
                variant="outline"
                onClick={() => onNavigateTab("wallets")}
                className="h-10 px-5 rounded-full border-white/20 bg-transparent hover:bg-white/5 text-white text-xs font-medium tracking-wide transition-all"
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" /> Track Target
              </Button>
              <Button
                size="sm"
                onClick={() => onNavigateTab("activity")}
                className="h-10 px-6 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-medium tracking-wide transition-all"
              >
                Open Live Stream <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>

        {/* Right: Live Stream Pulse + Twin Cards (5 cols) */}
        <div className="lg:col-span-5 flex flex-col gap-6">
          {/* Solana Stream Pulse Card */}
          <div className="rounded-3xl border border-white/[0.08] bg-zinc-950/70 p-6 flex items-center justify-between gap-6 transition-all duration-500 hover:border-white/20">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-400">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
                </span>
                <span>SOLANA RPC PIPELINE</span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-baseline gap-2">
                <span className="text-2xl font-bold font-mono tracking-tight text-white">
                  CONNECTED
                </span>
                <span className="text-xs font-mono text-zinc-400">WebSocket Multiplex</span>
              </div>
              <p className="mt-1 text-xs font-light text-zinc-400">
                Direct block ingestion · logsSubscribe
              </p>
            </div>

            {/* Live SVG EKG */}
            <button
              type="button"
              onClick={() => onNavigateTab("activity")}
              title="Open Live Activity Stream"
              className="shrink-0 group cursor-pointer focus:outline-none p-2 rounded-xl bg-white/[0.02] border border-white/[0.08] hover:border-white/30 transition-all"
            >
              <svg
                width="96"
                height="40"
                viewBox="0 0 104 44"
                fill="none"
                aria-hidden="true"
                className="overflow-visible"
              >
                <path
                  d="M2 23 H18 L24 14 L30 33 L38 7 L46 37 L53 20 L60 23 H90"
                  stroke="rgba(255, 255, 255, 0.25)"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="90" cy="23" r="8" fill="rgba(255, 255, 255, 0.15)" className="group-hover:scale-125 origin-center transition-transform" />
                <circle cx="90" cy="23" r="3.5" fill="#ffffff" />
              </svg>
            </button>
          </div>

          {/* Twin Spatial Tiles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 flex-1">
            {/* Activity Forensics */}
            <div className="rounded-3xl border border-white/[0.08] bg-zinc-950/70 p-6 flex flex-col justify-between transition-all duration-500 hover:border-white/20">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500">
                    FORENSICS
                  </span>
                  <span className="h-7 w-7 rounded-full bg-white/[0.05] border border-white/10 flex items-center justify-center text-white">
                    <Cpu className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-4 text-xl font-bold font-mono tracking-tight text-white">
                  ENRICHED
                </div>
                <div className="mt-1 text-xs font-light text-zinc-400">
                  Multi-Pass Parser
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-white/[0.08] flex items-center justify-between text-xs font-mono text-zinc-400">
                <span>Signer / Fee Payer</span>
                <button
                  onClick={() => onNavigateTab("intelligence")}
                  className="text-white hover:text-zinc-300 inline-flex items-center gap-1 font-medium transition-colors cursor-pointer"
                >
                  Inspect <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            </div>

            {/* Entitlement */}
            <div className="rounded-3xl border border-white/[0.08] bg-zinc-950/70 p-6 flex flex-col justify-between transition-all duration-500 hover:border-white/20">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500">
                    TIER STATUS
                  </span>
                  <span className="h-7 w-7 rounded-full bg-white/[0.05] border border-white/10 flex items-center justify-center text-white">
                    <CreditCard className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-4 text-xl font-bold font-mono tracking-tight text-white">
                  {isPro ? "PRO PILOT" : "FREE TIER"}
                </div>
                <div className="mt-1 text-xs font-light text-zinc-400">
                  {isPro ? "25 Targets · Extended Quota" : "3 Targets · Standard"}
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-white/[0.08] flex items-center justify-between text-xs font-mono text-zinc-400">
                <span>{isPro ? "Active Plan" : "Max 3 Wallets"}</span>
                <button
                  onClick={() => onNavigateTab("billing")}
                  className="text-white hover:text-zinc-300 inline-flex items-center gap-1 font-medium transition-colors cursor-pointer"
                >
                  {isPro ? "Details" : "Upgrade"} <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Minimalist Precision Watchlist Table */}
      <div className="rounded-3xl border border-white/[0.08] bg-zinc-950/70 p-8 sm:p-10 transition-all duration-500 hover:border-white/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-white/[0.08]">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500">
              CURRENT TARGETS
            </div>
            <h3 className="text-xl font-semibold tracking-tight text-white mt-1">
              Active Watchlist
            </h3>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onNavigateTab("wallets")}
            className="h-9 px-5 rounded-full border-white/20 bg-transparent hover:bg-white/5 text-white text-xs font-medium tracking-wide self-start sm:self-auto"
          >
            Manage All Targets
          </Button>
        </div>

        {wallets.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-sm font-light text-zinc-400">No wallets added yet.</p>
            <Button
              size="sm"
              onClick={() => onNavigateTab("wallets")}
              className="mt-4 h-9 px-6 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-medium"
            >
              Add First Wallet
            </Button>
          </div>
        ) : (
          <div className="mt-6 divide-y divide-white/[0.04]">
            {wallets.slice(0, 5).map((w) => (
              <div
                key={w.id}
                onClick={() => onSelectWallet(w.id)}
                className="group py-4.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer transition-colors duration-300 hover:bg-white/[0.02] px-3 -mx-3 rounded-xl"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white group-hover:text-zinc-200 flex items-center gap-2">
                    <span>{w.label || "Unlabeled Target"}</span>
                    {w.is_paused && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/10 text-zinc-400">
                        Paused
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-xs text-zinc-500 mt-0.5">
                    {shortAddress(w.address, 6)}
                  </div>
                </div>

                <div className="flex items-center gap-3 self-end sm:self-auto">
                  <span className="text-xs font-mono text-zinc-400 group-hover:text-white flex items-center gap-1">
                    Live Stream <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
