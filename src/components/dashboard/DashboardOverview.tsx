import React from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Cpu,
  CreditCard,
  PauseCircle,
  Plus,
  Share2,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/solana";
import { WhaleRadar } from "@/components/site/WhaleRadar";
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
  const effectiveLimit = isPro ? 25 : walletLimit;
  const activeCount = wallets.filter((w) => !w.is_paused).length;

  return (
    <div className="space-y-8 max-w-4xl">
      {/* Calm Editorial Hero */}
      <div className="border-b border-white/[0.08] pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-[10px] font-sans uppercase tracking-[0.2em] font-semibold bg-gradient-to-r from-emerald-400 to-cyan-400 bg-clip-text text-transparent">
            CADELYT TERMINAL // SURVEILLANCE
          </span>
          <h1 className="text-2xl sm:text-3xl font-normal tracking-tight text-white mt-2 font-display">
            <span className="bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-[0_2px_18px_rgba(255,255,255,0.2)]">On-Chain</span>{" "}
            <span className="editorial-serif italic font-light bg-gradient-to-b from-white via-zinc-200 to-zinc-400 bg-clip-text text-transparent drop-shadow-sm">Intelligence</span>{" "}
            <span className="bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-[0_2px_18px_rgba(255,255,255,0.2)]">&amp; Telemetry.</span>
          </h1>
          <p className="text-zinc-300 text-xs sm:text-sm mt-2 max-w-lg font-normal leading-relaxed drop-shadow-sm">
            Real-time Solana ledger inspection, sub-340ms Telegram alert pipeline, and automated MEV noise quarantine.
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

      <WhaleRadar variant="dashboard" isPro={isPro} />

      {/* Frosted Key Metrics Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 py-2 border-b border-white/[0.08] pb-8">
        <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 shadow-[0_8px_30px_rgba(0,0,0,0.5)] hover:border-white/[0.18] transition-all">
          <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-400 font-medium">
            Monitored Targets
          </div>
          <div className="text-2xl font-normal font-sans mt-2 tabular bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-sm">
            {wallets.length} <span className="text-xs text-zinc-400 font-light">/ {effectiveLimit}</span>
          </div>
          <div className="text-[11px] text-zinc-400 font-sans mt-1">
            {activeCount} active · {wallets.length - activeCount} paused
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 shadow-[0_8px_30px_rgba(0,0,0,0.5)] hover:border-white/[0.18] transition-all">
          <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-400 font-medium">
            Telemetry Feed
          </div>
          <div className="text-2xl font-normal font-sans mt-2 flex items-center gap-2 bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-sm">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
            <span>Active</span>
          </div>
          <div className="text-[11px] text-zinc-400 font-sans mt-1">
            WebSocket logsSubscribe
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 shadow-[0_8px_30px_rgba(0,0,0,0.5)] hover:border-white/[0.18] transition-all">
          <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-400 font-medium">
            Dispatch Latency
          </div>
          <div className="text-2xl font-normal font-sans mt-2 tabular bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-sm">
            &lt; 340<span className="text-xs text-zinc-400 font-sans">ms</span>
          </div>
          <div className="text-[11px] text-zinc-400 font-sans mt-1">
            Zero mempool front-run
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 shadow-[0_8px_30px_rgba(0,0,0,0.5)] hover:border-white/[0.18] transition-all">
          <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-400 font-medium">
            License Tier
          </div>
          <div className="text-2xl font-normal font-sans mt-2 bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-sm">
            {isPro ? "Pro Pilot" : "Free"}
          </div>
          <div className="text-[11px] text-zinc-400 font-sans mt-1">
            {isPro ? "Full quota unlocked" : "Standard capacity"}
          </div>
        </div>
      </div>

      {/* Clean Monitored Wallets Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between pb-2">
          <div>
            <h2 className="text-base font-semibold font-sans bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-sm">
              Watchlist Targets
            </h2>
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
          <div className="py-16 text-center border border-white/[0.08] rounded-2xl bg-black/60 backdrop-blur-xl shadow-[0_10px_35px_rgba(0,0,0,0.5)]">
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
          <div className="border border-white/[0.08] rounded-2xl bg-black/60 backdrop-blur-xl divide-y divide-white/[0.06] shadow-[0_10px_35px_rgba(0,0,0,0.5)] overflow-hidden">
            {wallets.slice(0, 5).map((w) => (
              <div
                key={w.id}
                onClick={() => onSelectWallet(w.id)}
                className="p-4 flex items-center justify-between hover:bg-white/[0.04] transition-colors cursor-pointer group"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white flex items-center gap-2">
                    <span className="drop-shadow-sm group-hover:text-zinc-100">{w.label || "Target Wallet"}</span>
                    {w.is_paused && (
                      <span className="text-[9px] font-sans uppercase tracking-wider text-zinc-300 border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 rounded-full backdrop-blur-md">
                        Paused
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-400 mt-1">
                    {shortAddress(w.address, 6)}
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs font-sans text-zinc-400 group-hover:text-white transition-colors">
                  <span>Open Stream</span>
                  <ArrowRight className="h-3 w-3 group-hover:translate-x-0.5 transition-transform" />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
