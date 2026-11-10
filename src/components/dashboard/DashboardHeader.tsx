import React from "react";
import { Link } from "@tanstack/react-router";
import { Menu, Plus, Activity, ChevronRight, Layers, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  const selectedWallet = wallets.find((w) => w.id === selectedWalletId);

  const tabLabels: Record<DashboardTab, string> = {
    overview: "Overview",
    wallets: "Tracked Wallets",
    activity: "Live Activity Stream",
    intelligence: "Activity Intelligence",
    alerts: "Telegram Notifications",
    billing: "Billing & Subscription",
    settings: "Terminal Settings",
  };

  return (
    <header className="h-16 border-b border-zinc-800/80 bg-[#09090b]/90 backdrop-blur-md px-6 flex items-center justify-between sticky top-0 z-20">
      {/* Mobile Menu & Breadcrumbs */}
      <div className="flex items-center gap-3">
        <Button
          size="icon"
          variant="ghost"
          onClick={onOpenMobileMenu}
          className="md:hidden h-8 w-8 text-zinc-400 hover:text-white"
        >
          <Menu className="h-4 w-4" />
        </Button>

        <Link to="/" className="md:hidden flex items-center">
          <img
            src="/logo.jpg"
            alt="CADELYT"
            className="h-7 w-7 rounded-md object-cover border border-zinc-800"
          />
        </Link>

        <div className="flex items-center gap-2 text-xs font-mono">
          <span className="text-zinc-500 uppercase tracking-wider hidden sm:inline">CADELYT</span>
          <span className="text-zinc-600 hidden sm:inline">/</span>
          <span className="text-white font-medium uppercase tracking-wider">
            {tabLabels[activeTab]}
          </span>
        </div>
      </div>

      {/* Header Controls */}
      <div className="flex items-center gap-3">
        {/* Wallet Quick Switcher (when wallets exist) */}
        {wallets.length > 0 && (
          <div className="hidden sm:flex items-center gap-2 bg-zinc-900/80 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs font-mono">
            <span className="text-zinc-500 text-[10px] uppercase tracking-wider">ACTIVE:</span>
            <select
              value={selectedWalletId ?? ""}
              onChange={(e) => onSelectWallet(e.target.value ? e.target.value : null)}
              className="bg-transparent text-zinc-200 text-xs focus:outline-none cursor-pointer pr-1"
            >
              <option value="" className="bg-zinc-900 text-zinc-400">
                All Wallets ({wallets.length})
              </option>
              {wallets.map((w) => (
                <option key={w.id} value={w.id} className="bg-zinc-900 text-white">
                  {w.label ? `${w.label} (${shortAddress(w.address, 4)})` : shortAddress(w.address, 6)}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Network status pill */}
        <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-zinc-800/80 bg-zinc-900/60 text-[11px] font-mono text-zinc-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
          <span>Solana Mainnet</span>
        </div>

        {/* Action Button */}
        {activeTab !== "wallets" && (
          <Button
            size="sm"
            onClick={() => onTabChange("wallets")}
            className="h-8 bg-primary text-primary-foreground hover:bg-primary/90 font-medium text-xs px-3 press"
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            Add Wallet
          </Button>
        )}
      </div>
    </header>
  );
}
