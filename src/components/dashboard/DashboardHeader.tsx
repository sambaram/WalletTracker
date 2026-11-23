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
  const tabTitles: Record<DashboardTab, string> = {
    overview: "Overview",
    wallets: "Tracked Wallets",
    activity: "Live Stream",
    intelligence: "Intelligence",
    referral: "Referral & Earn",
    billing: "Billing",
    settings: "Settings",
  };

  return (
    <header className="h-16 bg-black border-b border-zinc-900/80 px-6 sm:px-10 flex items-center justify-between sticky top-0 z-20">
      {/* Title */}
      <div className="flex items-center gap-4 min-w-0">
        <Button
          size="icon"
          variant="ghost"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="md:hidden h-8 w-8 text-zinc-400 hover:text-white shrink-0"
        >
          <Menu className="h-4 w-4" />
        </Button>

        <h1 className="text-sm font-medium text-white tracking-tight font-sans">
          {tabTitles[activeTab]}
        </h1>
      </div>

      {/* Header Actions */}
      <div className="flex items-center gap-4">
        {/* Wallet Target Selector (Only when > 1 wallet) */}
        {wallets.length > 1 && (
          <div className="hidden sm:flex items-center gap-2 text-xs text-zinc-400">
            <span className="text-zinc-600">Target:</span>
            <select
              aria-label="Active target wallet"
              value={selectedWalletId ?? wallets[0]?.id ?? ""}
              onChange={(e) => onSelectWallet(e.target.value ? e.target.value : null)}
              className="bg-transparent text-zinc-300 text-xs focus:outline-none cursor-pointer hover:text-white transition-colors"
            >
              {wallets.map((w) => (
                <option key={w.id} value={w.id} className="bg-zinc-950 text-white">
                  {w.label ? `${w.label} (${shortAddress(w.address, 4)})` : shortAddress(w.address, 6)}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Live Network Status */}
        <div className="flex items-center gap-2 text-xs font-sans text-zinc-500">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          <span className="hidden sm:inline">Mainnet</span>
        </div>

        {/* Primary Action Button */}
        {activeTab !== "wallets" && (
          <Button
            size="sm"
            onClick={onQuickAddWallet || (() => onTabChange("wallets"))}
            className="h-8 px-3.5 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-medium tracking-normal gap-1.5 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Track Wallet</span>
          </Button>
        )}
      </div>
    </header>
  );
}
