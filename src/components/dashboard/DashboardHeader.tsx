import React from "react";
import { Link } from "@tanstack/react-router";
import { Menu, Plus, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/solana";
import type { DashboardTab } from "./DashboardSidebar";

interface DashboardHeaderProps {
  activeTab: DashboardTab;
  onTabChange: (tab: DashboardTab) => void;
  wallets: Array<{ id: string; address: string; label?: string | null | undefined }>;
  selectedWalletId: string | null;
  onSelectWallet: (id: string | null) => void;
  onOpenMobileMenu: () => void;
  onQuickAddWallet?: (() => void) | undefined;
  isTelegramLinked?: boolean | undefined;
}

export function DashboardHeader({
  activeTab,
  onTabChange,
  wallets,
  selectedWalletId,
  onSelectWallet,
  onOpenMobileMenu,
  onQuickAddWallet,
  isTelegramLinked,
}: DashboardHeaderProps) {
  const tabTitles: Record<DashboardTab, string> = {
    overview: "Overview",
    wallets: "Tracked Wallets",
    activity: "Live Stream",
    intelligence: "Intelligence",
    token: "Token Radar",
    leaderboard: "Smart Money",
    referral: "Referral & Earn",
    billing: "Billing",
    settings: "Settings",
  };

  return (
    <header className="h-16 bg-black/85 backdrop-blur-2xl border-b border-white/[0.08] px-6 sm:px-10 flex items-center justify-between sticky top-0 z-20 shadow-[0_4px_24px_rgba(0,0,0,0.5)]">
      {/* Title */}
      <div className="flex items-center gap-4 min-w-0">
        <Button
          size="icon"
          variant="ghost"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="md:hidden h-8 w-8 text-zinc-300 hover:text-white hover:bg-white/[0.08] rounded-xl shrink-0 transition-colors"
        >
          <Menu className="h-4 w-4" />
        </Button>

        <h1 className="text-sm font-bold tracking-tight font-sans text-white">
          {tabTitles[activeTab]}
        </h1>
      </div>

      {/* Header Actions */}
      <div className="flex items-center gap-3 sm:gap-4">
        {/* Wallet Target Selector (Only when > 1 wallet) */}
        {wallets.length > 1 && (
          <div className="hidden sm:flex items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-3 py-1 text-xs text-zinc-200 backdrop-blur-xl shadow-[0_2px_10px_rgba(0,0,0,0.5)]">
            <span className="text-zinc-400 font-mono text-[11px] uppercase tracking-wider">
              Target:
            </span>
            <select
              aria-label="Active target wallet"
              value={selectedWalletId ?? wallets[0]?.id ?? ""}
              onChange={(e) => onSelectWallet(e.target.value ? e.target.value : null)}
              className="bg-transparent text-white text-xs focus:outline-none cursor-pointer font-medium"
            >
              {wallets.map((w) => (
                <option key={w.id} value={w.id} className="bg-zinc-950 text-white">
                  {w.label
                    ? `${w.label} (${shortAddress(w.address, 4)})`
                    : shortAddress(w.address, 6)}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Telegram Quick Status / Connect Button */}
        {isTelegramLinked ? (
          <button
            onClick={() => onTabChange("settings")}
            title="Telegram Telemetry Active"
            className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-400 font-sans hover:bg-emerald-500/20 transition-all cursor-pointer shadow-[0_2px_10px_rgba(16,185,129,0.15)]"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
            <span className="hidden sm:inline font-medium text-[11px] tracking-wide">
              Telegram Live
            </span>
          </button>
        ) : (
          <button
            onClick={() => onTabChange("settings")}
            title="Connect Telegram Alerts"
            className="flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/15 px-3 py-1 text-xs text-sky-300 font-sans hover:bg-sky-500/25 transition-all cursor-pointer shadow-[0_2px_10px_rgba(56,189,248,0.2)] animate-pulse"
          >
            <Send className="h-3 w-3" />
            <span className="font-semibold text-[11px] tracking-wide">Connect Telegram</span>
          </button>
        )}

        {/* Live Network Status */}
        <div className="flex items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-3 py-1 text-xs font-sans text-zinc-200 backdrop-blur-xl shadow-[0_2px_10px_rgba(0,0,0,0.5)]">
          <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse shadow-[0_0_8px_rgba(255,255,255,0.85)]" />
          <span className="hidden sm:inline font-medium tracking-wide">Solana Mainnet</span>
        </div>

        {/* Primary Action Button */}
        {activeTab !== "wallets" && (
          <Button
            size="sm"
            onClick={onQuickAddWallet || (() => onTabChange("wallets"))}
            className="h-8 px-4 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold tracking-normal gap-1.5 cursor-pointer shadow-[0_4px_16px_rgba(255,255,255,0.25)] transition-all"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Track Wallet</span>
          </Button>
        )}
      </div>
    </header>
  );
}
