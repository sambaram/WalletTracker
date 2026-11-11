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
}: DashboardHeaderProps) {
  const tabMeta: Record<DashboardTab, { title: string; subtitle: string }> = {
    overview: { title: "Overview", subtitle: "Terminal command summary" },
    wallets: { title: "Tracked Wallets", subtitle: "Solana watchlist & targets" },
    activity: { title: "Live Activity Stream", subtitle: "Real-time QuickNode multiplex" },
    intelligence: { title: "Activity Intelligence", subtitle: "Multi-pass forensic engine" },
    billing: { title: "Billing & Subscription", subtitle: "Solana Pro Pilot entitlement" },
    settings: { title: "Terminal Settings", subtitle: "Session & RPC telemetry" },
  };

  const current = tabMeta[activeTab];

  return (
    <header className="relative h-16 cadelyt-header-surface px-4 sm:px-6 flex items-center justify-between gap-2 sticky top-0 z-20">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-white/[0.18] to-transparent"
      />
      {/* Mobile Menu & Breadcrumbs */}
      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
        <Button
          size="icon"
          variant="ghost"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="md:hidden h-8 w-8 text-zinc-300 hover:text-white hover:bg-[rgba(255,255,255,0.06)] shrink-0"
        >
          <Menu className="h-4 w-4" />
        </Button>

        <Link to="/" className="md:hidden flex items-center shrink-0">
          <img
            src="/logo-cadelyt.png"
            alt="CADELYT"
            className="h-[16px] w-auto object-contain"
          />
        </Link>

        <div className="hidden md:flex flex-col min-w-0">
          <div className="flex items-center gap-2 text-xs font-mono">
            <span className="text-zinc-500 uppercase tracking-wider">Terminal</span>
            <span className="text-zinc-700">/</span>
            <span className="text-white font-semibold uppercase tracking-wider truncate">
              {current.title}
            </span>
          </div>
          <span className="text-[11px] text-zinc-400 truncate">
            {current.subtitle}
          </span>
        </div>

        <span className="md:hidden text-[11px] font-mono text-zinc-400 uppercase tracking-wider truncate border-l border-white/[0.1] pl-2.5">
          {current.title}
        </span>
      </div>

      {/* Header Controls */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Wallet Quick Switcher (when wallets exist) */}
        {wallets.length > 0 && (
          <div className="hidden sm:flex items-center gap-2 rounded-full bg-[rgba(255,255,255,0.04)] border border-white/[0.1] backdrop-blur-xl px-3 py-1.5 text-xs font-mono shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0 shadow-[0_0_8px_rgba(16,185,129,0.75)]" />
            <span className="text-zinc-500 text-[10px] uppercase tracking-wider hidden lg:inline">Target:</span>
            <select
              aria-label="Active target wallet"
              value={selectedWalletId ?? wallets[0]?.id ?? ""}
              onChange={(e) => onSelectWallet(e.target.value ? e.target.value : null)}
              className="bg-transparent text-zinc-100 text-xs focus:outline-none cursor-pointer pr-1 max-w-[190px]"
            >
              {wallets.map((w) => (
                <option key={w.id} value={w.id} className="bg-[#09090b] text-white">
                  {w.label ? `${w.label} (${shortAddress(w.address, 4)})` : shortAddress(w.address, 6)}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Network status pill */}
        <div className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/[0.09] border border-emerald-400/25 backdrop-blur-xl text-[11px] font-mono text-emerald-200 shadow-[inset_0_1px_0_rgba(167,243,208,0.14)]">
          <span className="relative flex h-1.5 w-1.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400" />
          </span>
          <span>Solana Mainnet</span>
        </div>

        {/* Action Button — Crisp Linear/Raycast High-Contrast Pill */}
        {activeTab !== "wallets" && (
          <Button
            size="sm"
            onClick={() => onTabChange("wallets")}
            className="h-8 bg-primary text-primary-foreground hover:opacity-95 font-semibold text-xs px-3 sm:px-4 rounded-full press border border-white/25 shadow-[0_8px_24px_-6px_rgba(255,255,255,0.42)] transition-all active:scale-[0.98] cursor-pointer"
          >
            <Plus className="sm:mr-1 h-3.5 w-3.5" />
            <span className="hidden sm:inline">Add Wallet</span>
            <span className="sm:hidden">Track</span>
          </Button>
        )}
      </div>
    </header>
  );
}
