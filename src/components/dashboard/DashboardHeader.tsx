import React from "react";
import { Link } from "@tanstack/react-router";
import { Menu, Plus } from "lucide-react";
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
}

export function DashboardHeader({
  activeTab,
  onTabChange,
  wallets,
  selectedWalletId,
  onSelectWallet,
  onOpenMobileMenu,
  onQuickAddWallet,
}: DashboardHeaderProps) {
  const tabMeta: Record<DashboardTab, { title: string; subtitle: string }> = {
    overview: { title: "Overview", subtitle: "Surveillance Telemetry & Metrics" },
    wallets: { title: "Tracked Wallets", subtitle: "Solana Watchlist Targets" },
    activity: { title: "Live Activity Stream", subtitle: "Real-time Block Multiplex" },
    intelligence: { title: "Activity Intelligence", subtitle: "Attribution Forensic Engine" },
    referral: { title: "Referral & Revenue Share", subtitle: "35% SOL Lifetime Commission & Viral Loop" },
    billing: { title: "Billing & Subscription", subtitle: "Pro Pilot Quota Management" },
    settings: { title: "Terminal Settings", subtitle: "RPC Telemetry & Session Management" },
  };

  const current = tabMeta[activeTab];

  return (
    <header className="relative h-20 bg-black/80 backdrop-blur-2xl border-b border-white/[0.08] px-6 sm:px-10 flex items-center justify-between gap-4 sticky top-0 z-20">
      {/* Mobile Menu & Breadcrumbs */}
      <div className="flex items-center gap-4 min-w-0">
        <Button
          size="icon"
          variant="ghost"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="md:hidden h-9 w-9 text-zinc-300 hover:text-white hover:bg-white/[0.06] shrink-0 rounded-full"
        >
          <Menu className="h-4 w-4" />
        </Button>

        <Link to="/" className="md:hidden flex items-center shrink-0">
          <img
            src="/logo-cadelyt.png"
            alt="CADELYT"
            className="h-[18px] w-auto object-contain"
          />
        </Link>

        <div className="hidden md:flex flex-col min-w-0">
          <div className="flex items-center gap-2 text-xs font-sans">
            <span className="luxury-eyebrow text-zinc-500">TERMINAL</span>
            <span className="text-zinc-700 font-light">/</span>
            <span className="text-white font-medium tracking-tight font-display text-sm truncate">
              {current.title}
            </span>
          </div>
          <span className="text-[11px] font-light text-zinc-400 truncate mt-0.5 tracking-wide">
            {current.subtitle}
          </span>
        </div>

        <span className="md:hidden text-xs font-sans text-zinc-300 truncate border-l border-white/[0.1] pl-3">
          {current.title}
        </span>
      </div>

      {/* Header Controls */}
      <div className="flex items-center gap-3 shrink-0">
        {/* Wallet Quick Switcher (when wallets exist) */}
        {wallets.length > 0 && (
          <div className="hidden sm:flex items-center gap-2.5 rounded-full bg-white/[0.03] border border-white/[0.1] backdrop-blur-xl px-4 py-2 text-xs font-sans">
            <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
            <span className="text-zinc-400 text-xs hidden lg:inline">Target:</span>
            <select
              aria-label="Active target wallet"
              value={selectedWalletId ?? wallets[0]?.id ?? ""}
              onChange={(e) => onSelectWallet(e.target.value ? e.target.value : null)}
              className="bg-transparent text-zinc-200 text-xs focus:outline-none cursor-pointer pr-1 max-w-[210px] hover:text-white transition-colors"
            >
              {wallets.map((w) => (
                <option key={w.id} value={w.id} className="bg-black text-white">
                  {w.label ? `${w.label} (${shortAddress(w.address, 4)})` : shortAddress(w.address, 6)}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Network status pill */}
        <div className="hidden lg:flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.04] border border-white/15 backdrop-blur-xl text-xs font-sans text-zinc-300">
          <span className="relative flex h-1.5 w-1.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
            <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-white" />
          </span>
          <span>Solana Mainnet</span>
        </div>

        {/* Action Button */}
        {activeTab !== "wallets" && (
          <Button
            size="sm"
            onClick={onQuickAddWallet || (() => onTabChange("wallets"))}
            className="press h-9 px-5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-medium tracking-wide gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Track Wallet</span>
          </Button>
        )}
      </div>
    </header>
  );
}
