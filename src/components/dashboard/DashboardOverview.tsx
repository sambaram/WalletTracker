import React from "react";
import {
  Activity,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Clock,
  Cpu,
  CreditCard,
  Plus,
  ShieldCheck,
  Wallet,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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

  return (
    <div className="space-y-6">
      {/* Top Telemetry Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Metric 1: Tracked Wallets */}
        <div className="rounded-xl border border-zinc-800/80 bg-[#09090b] p-5 shadow-lg relative overflow-hidden">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-mono">
            <span className="uppercase tracking-wider">MONITORED WALLETS</span>
            <Wallet className="h-4 w-4 text-zinc-500" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tracking-tight text-white">
              {wallets.length}
            </span>
            <span className="text-xs font-mono text-zinc-500">/ {walletLimit} max</span>
          </div>
          <div className="mt-3 flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <span>{activeCount} active · {pausedCount} paused</span>
            <button
              onClick={() => onNavigateTab("wallets")}
              className="text-zinc-300 hover:text-white flex items-center gap-0.5 underline underline-offset-2"
            >
              Manage <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Metric 2: Live Ingestion Engine */}
        <div className="rounded-xl border border-zinc-800/80 bg-[#09090b] p-5 shadow-lg relative overflow-hidden">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-mono">
            <span className="uppercase tracking-wider">SOLANA STREAM</span>
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tracking-tight text-white">LIVE</span>
            <span className="text-xs font-mono text-emerald-400">QuickNode Multiplex</span>
          </div>
          <div className="mt-3 flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <span>Zero-poll push architecture</span>
            <button
              onClick={() => onNavigateTab("activity")}
              className="text-zinc-300 hover:text-white flex items-center gap-0.5 underline underline-offset-2"
            >
              Open Feed <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Metric 3: Forensics & Intelligence */}
        <div className="rounded-xl border border-zinc-800/80 bg-[#09090b] p-5 shadow-lg relative overflow-hidden">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-mono">
            <span className="uppercase tracking-wider">ACTIVITY FORENSICS</span>
            <Cpu className="h-4 w-4 text-zinc-500" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tracking-tight text-white">100%</span>
            <span className="text-xs font-mono text-zinc-400">Enriched</span>
          </div>
          <div className="mt-3 flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <span>Observed vs Payer accounting</span>
            <button
              onClick={() => onNavigateTab("intelligence")}
              className="text-zinc-300 hover:text-white flex items-center gap-0.5 underline underline-offset-2"
            >
              Insights <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Metric 4: Subscription Tier */}
        <div className="rounded-xl border border-zinc-800/80 bg-[#09090b] p-5 shadow-lg relative overflow-hidden">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-mono">
            <span className="uppercase tracking-wider">ENTITLEMENT</span>
            <CreditCard className="h-4 w-4 text-zinc-500" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tracking-tight text-white">
              {isPro ? "PRO PILOT" : "FREE TIER"}
            </span>
          </div>
          <div className="mt-3 flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <span>{isPro ? "25 Wallets · Priority Alerts" : "3 Wallets · Standard"}</span>
            <button
              onClick={() => onNavigateTab("billing")}
              className="text-zinc-300 hover:text-white flex items-center gap-0.5 underline underline-offset-2"
            >
              {isPro ? "Details" : "Upgrade"} <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Quick Launchpad & Watchlist Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Watchlist Quick Access (2 cols) */}
        <div className="lg:col-span-2 rounded-xl border border-zinc-800/80 bg-[#09090b] shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-800/80 px-6 py-4 bg-zinc-950/40">
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-white">Active Watchlist</h2>
              <p className="text-xs text-zinc-400 mt-0.5">Quick access to monitored wallets</p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onNavigateTab("wallets")}
              className="h-8 border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:bg-zinc-800 hover:text-white text-xs"
            >
              <Plus className="mr-1 h-3 w-3" /> Add Wallet
            </Button>
          </div>

          <div className="p-6">
            {wallets.length === 0 ? (
              <div className="py-8 text-center text-zinc-400 text-xs space-y-3">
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
              <div className="divide-y divide-zinc-800/60">
                {wallets.slice(0, 5).map((w) => (
                  <div
                    key={w.id}
                    className="py-3 flex items-center justify-between hover:bg-zinc-900/30 px-2 rounded-lg transition-colors"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-white text-xs">
                          {w.label || "Unlabeled"}
                        </span>
                        {w.tags.slice(0, 2).map((t, idx) => (
                          <span
                            key={idx}
                            className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-400 border border-zinc-800"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                      <span className="text-[11px] font-mono text-zinc-400 block mt-0.5">
                        {shortAddress(w.address, 8)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          onSelectWallet(w.id);
                          onNavigateTab("activity");
                        }}
                        className="h-7 text-xs font-mono text-zinc-300 hover:text-white hover:bg-zinc-800 px-2.5"
                      >
                        <Activity className="h-3 w-3 mr-1 text-emerald-400" /> Live Stream
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Live Engine Architecture Summary (1 col) */}
        <div className="rounded-xl border border-zinc-800/80 bg-[#09090b] shadow-2xl overflow-hidden p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-zinc-400 uppercase tracking-wider mb-2">
              <Zap className="h-4 w-4 text-emerald-400" />
              <span>Real-Time Engine</span>
            </div>
            <h3 className="text-base font-semibold text-white tracking-tight">
              Push-Based Solana Telemetry
            </h3>
            <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
              CADELYT connects directly to QuickNode Solana Mainnet RPC nodes with single-flight transaction
              deduplication and rate-limited multiplexing.
            </p>

            <div className="mt-4 space-y-2 text-xs font-mono">
              <div className="flex items-center justify-between p-2 rounded bg-zinc-950/60 border border-zinc-800/60">
                <span className="text-zinc-400">LATENCY TIER</span>
                <span className="text-emerald-400 font-medium">&lt; 400ms Sub-slot</span>
              </div>
              <div className="flex items-center justify-between p-2 rounded bg-zinc-950/60 border border-zinc-800/60">
                <span className="text-zinc-400">UPSTREAM DEDUPLICATION</span>
                <span className="text-white font-medium">Single-Flight Map</span>
              </div>
              <div className="flex items-center justify-between p-2 rounded bg-zinc-950/60 border border-zinc-800/60">
                <span className="text-zinc-400">IDEMPOTENT DB</span>
                <span className="text-white font-medium">Supabase RLS</span>
              </div>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-zinc-800/80">
            <Button
              size="sm"
              onClick={() => onNavigateTab("activity")}
              className="w-full h-8 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-medium"
            >
              Open Live Stream Terminal
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
