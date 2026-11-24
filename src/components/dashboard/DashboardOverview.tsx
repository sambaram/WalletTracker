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
      <div className="border-b border-zinc-900 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-[10px] font-sans uppercase tracking-[0.2em] text-zinc-500 font-medium">
            CADELYT TERMINAL // SURVEILLANCE
          </span>
          <h1 className="text-2xl sm:text-3xl font-normal tracking-tight text-white mt-1.5 font-display">
            On-Chain <span className="font-serif italic text-zinc-400">Intelligence</span> &amp; Telemetry.
          </h1>
          <p className="text-zinc-500 text-xs sm:text-sm mt-1.5 max-w-lg font-light leading-relaxed">
            Real-time Solana ledger inspection, sub-340ms Telegram alert pipeline, and automated MEV noise quarantine.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <Button
            size="sm"
            onClick={() => onNavigateTab("wallets")}
            className="h-8 px-3.5 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-medium cursor-pointer"
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Track Target
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onNavigateTab("activity")}
            className="h-8 px-3.5 rounded-lg border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer"
          >
            Live Activity <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <WhaleRadar variant="dashboard" isPro={isPro} />

      {/* Quiet Key Metrics Row - 4 Clean Columns without Clutter Boxes */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6 py-1 border-b border-zinc-900 pb-8">
        <div>
          <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-500">
            Monitored Targets
          </div>
          <div className="text-2xl font-light text-white font-sans mt-1.5 tabular">
            {wallets.length} <span className="text-xs text-zinc-600 font-light">/ {effectiveLimit}</span>
          </div>
          <div className="text-[11px] text-zinc-500 font-sans mt-0.5">
            {activeCount} active · {wallets.length - activeCount} paused
          </div>
        </div>

        <div>
          <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-500">
            Telemetry Feed
          </div>
          <div className="text-2xl font-light text-white font-sans mt-1.5 flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span>Active</span>
          </div>
          <div className="text-[11px] text-zinc-500 font-sans mt-0.5">
            WebSocket logsSubscribe
          </div>
        </div>

        <div>
          <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-500">
            Dispatch Latency
          </div>
          <div className="text-2xl font-light text-white font-sans mt-1.5 tabular">
            &lt; 340<span className="text-xs text-zinc-500 font-sans">ms</span>
          </div>
          <div className="text-[11px] text-zinc-500 font-sans mt-0.5">
            Zero mempool front-run
          </div>
        </div>

        <div>
          <div className="text-[10px] font-sans uppercase tracking-wider text-zinc-500">
            License Tier
          </div>
          <div className="text-2xl font-light text-white font-sans mt-1.5">
            {isPro ? "Pro Pilot" : "Free"}
          </div>
          <div className="text-[11px] text-zinc-500 font-sans mt-0.5">
            {isPro ? "Full quota unlocked" : "Standard capacity"}
          </div>
        </div>
      </div>

      {/* Clean Monitored Wallets Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between pb-2">
          <div>
            <h2 className="text-base font-medium text-white font-sans">
              Watchlist Targets
            </h2>
            <p className="text-xs text-zinc-500">
              Wallets currently streaming transactions into your telemetry feed.
            </p>
          </div>
          <button
            onClick={() => onNavigateTab("wallets")}
            className="text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            Manage Targets →
          </button>
        </div>

        {wallets.length === 0 ? (
          <div className="py-16 text-center border border-zinc-900 rounded-xl bg-zinc-950">
            <p className="text-xs text-zinc-500">No targets monitored currently.</p>
            <Button
              size="sm"
              onClick={() => onNavigateTab("wallets")}
              className="mt-4 h-8 px-4 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-medium cursor-pointer"
            >
              Add First Target
            </Button>
          </div>
        ) : (
          <div className="border border-zinc-900 rounded-xl bg-zinc-950 divide-y divide-zinc-900">
            {wallets.slice(0, 5).map((w) => (
              <div
                key={w.id}
                onClick={() => onSelectWallet(w.id)}
                className="p-4 flex items-center justify-between hover:bg-zinc-900/40 transition-colors cursor-pointer group"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white flex items-center gap-2">
                    <span>{w.label || "Target Wallet"}</span>
                    {w.is_paused && (
                      <span className="text-[9px] font-sans uppercase tracking-wider text-zinc-500 bg-zinc-900 px-1.5 py-0.5 rounded">
                        Paused
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-sans text-zinc-500 mt-0.5">
                    {shortAddress(w.address, 6)}
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs font-sans text-zinc-500 group-hover:text-white transition-colors">
                  <span>Open Stream</span>
                  <ArrowRight className="h-3 w-3" />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
