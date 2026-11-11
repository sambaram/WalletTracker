import React from "react";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  CreditCard,
  LayoutGrid,
  LogOut,
  Wallet,
  Cpu,
  Settings,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/solana";

export type DashboardTab =
  | "overview"
  | "wallets"
  | "activity"
  | "intelligence"
  | "billing"
  | "settings";

interface DashboardSidebarProps {
  activeTab: DashboardTab;
  onTabChange: (tab: DashboardTab) => void;
  walletCount: number;
  walletLimit: number;
  userEmail?: string | null | undefined;
  isPro?: boolean | undefined;
  selectedWallet?: { id: string; address: string; label?: string | null | undefined } | null | undefined;
  onSignOut: () => Promise<void>;
  className?: string | undefined;
  onCloseMobile?: (() => void) | undefined;
}

export function DashboardSidebar({
  activeTab,
  onTabChange,
  walletCount,
  walletLimit,
  userEmail,
  isPro,
  selectedWallet,
  onSignOut,
  className,
  onCloseMobile,
}: DashboardSidebarProps) {
  const navItems: {
    id: DashboardTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: React.ReactNode;
  }[] = [
    {
      id: "overview",
      label: "Overview",
      icon: LayoutGrid,
    },
    {
      id: "wallets",
      label: "Tracked Wallets",
      icon: Wallet,
      badge: (
        <span className="font-mono text-[10px] tabular px-2 py-0.5 rounded-full bg-[rgba(255,255,255,0.06)] border border-white/[0.11] text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
          {walletCount}/{walletLimit}
        </span>
      ),
    },
    {
      id: "activity",
      label: "Live Activity",
      icon: Activity,
      badge: (
        <span className="flex h-2 w-2 relative" title="Live network stream">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
        </span>
      ),
    },
    {
      id: "intelligence",
      label: "Activity Intelligence",
      icon: Cpu,
    },
    {
      id: "billing",
      label: "Billing & Quota",
      icon: CreditCard,
      badge: isPro ? (
        <span className="text-[10px] font-mono uppercase text-emerald-300 bg-emerald-500/12 border border-emerald-400/25 px-1.5 py-0.5 rounded-full font-medium">
          Pro
        </span>
      ) : null,
    },
    {
      id: "settings",
      label: "Settings",
      icon: Settings,
    },
  ];

  const handleTabSelect = (tab: DashboardTab) => {
    onTabChange(tab);
    onCloseMobile?.();
  };

  return (
    <aside
      className={cn(
        "flex flex-col h-full cadelyt-sidebar-surface text-zinc-300 select-none",
        className,
      )}
    >
      {/* Brand Header */}
      <div className="h-16 px-4 flex items-center justify-between gap-2 border-b border-white/[0.075]">
        <Link to="/" className="flex items-center group focus:outline-none min-w-0 shrink">
          <img
            src="/logo-cadelyt.png"
            alt="CADELYT"
            className="h-[18px] w-auto object-contain brightness-100 group-hover:brightness-125 transition-all"
          />
        </Link>
        <div className="flex items-center gap-1.5 shrink-0 px-2.5 py-0.5 rounded-full bg-emerald-500/[0.09] border border-emerald-400/25 shadow-[inset_0_1px_0_rgba(167,243,208,0.12)]">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(16,185,129,0.75)]"></span>
          <span className="text-[10px] font-mono text-emerald-300 uppercase tracking-wider">Mainnet</span>
        </div>
      </div>

      {/* Selected Wallet Quick Context */}
      {selectedWallet && (
        <div className="mx-3 mt-3.5 p-3 rounded-xl cadelyt-linear-panel">
          <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400 mb-1.5">
            <span className="uppercase tracking-[0.14em] flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(16,185,129,0.75)]" />
              Active Target
            </span>
            <button
              onClick={() => handleTabSelect("activity")}
              className="text-zinc-300 hover:text-white flex items-center gap-0.5 transition-colors cursor-pointer"
            >
              Stream <ChevronRight className="h-3 w-3" />
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-white truncate">
              {selectedWallet.label || "Unlabeled"}
            </span>
            <span className="text-[11px] font-mono text-zinc-400 shrink-0 tabular">
              {shortAddress(selectedWallet.address, 4)}
            </span>
          </div>
        </div>
      )}

      {/* Main Navigation */}
      <nav aria-label="Dashboard Navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        <div className="px-3 pb-2 text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 font-medium">
          Terminal
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => handleTabSelect(item.id)}
              className={cn(
                "w-full relative flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition-all duration-200 text-left group cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60",
                isActive
                  ? "bg-gradient-to-r from-[rgba(255,255,255,0.14)] via-[rgba(255,255,255,0.06)] to-transparent text-white border border-white/[0.24] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_10px_24px_-12px_rgba(0,0,0,0.85)] font-semibold"
                  : "text-zinc-400 border border-transparent hover:text-white hover:bg-[rgba(255,255,255,0.04)] hover:border-white/[0.07]",
              )}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-[3px] rounded-r-full bg-gradient-to-b from-white to-zinc-400 shadow-[0_0_10px_rgba(255,255,255,0.55)]"
                />
              )}
              <div className="flex items-center gap-2.5">
                <Icon
                  className={cn(
                    "h-4 w-4 transition-all duration-200",
                    isActive
                      ? "text-white"
                      : "text-zinc-500 group-hover:text-zinc-200 group-hover:scale-105",
                  )}
                />
                <span>{item.label}</span>
              </div>
              {item.badge}
            </button>
          );
        })}
      </nav>

      {/* System & Quota Callout */}
      <div className="p-3.5 mx-3 mb-3 rounded-xl cadelyt-linear-panel text-xs">
        <div className="flex items-center justify-between text-[10px] text-zinc-400 font-mono mb-2 uppercase tracking-wider">
          <span>Watchlist Quota</span>
          <span className="text-white font-semibold tabular">
            {walletCount} / {walletLimit}
          </span>
        </div>
        <div className="w-full bg-[rgba(255,255,255,0.06)] border border-white/[0.08] h-1.5 rounded-full overflow-hidden mb-2.5">
          <div
            className={cn(
              "h-full rounded-full transition-all duration-500 cadelyt-quota-fill",
              walletCount >= walletLimit
                ? "bg-gradient-to-r from-amber-400 via-orange-400 to-amber-300 shadow-[0_0_10px_rgba(251,191,36,0.55)]"
                : "bg-gradient-to-r from-white via-zinc-200 to-emerald-400 shadow-[0_0_10px_rgba(255,255,255,0.30)]",
            )}
            style={{ width: `${Math.min(100, (walletCount / Math.max(1, walletLimit)) * 100)}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[10px] font-mono">
          <span className={isPro ? "text-zinc-100 font-medium" : "text-zinc-400"}>
            {isPro ? "PRO PILOT · 25 MAX" : "FREE TIER · 3 MAX"}
          </span>
          <button
            onClick={() => handleTabSelect("billing")}
            className="text-zinc-200 hover:text-white underline underline-offset-4 cursor-pointer transition-colors"
          >
            {isPro ? "Extend" : "Upgrade"}
          </button>
        </div>
      </div>

      {/* User Session & Logout */}
      <div className="p-3 border-t border-white/[0.07] bg-[rgba(255,255,255,0.015)]">
        <div className="flex items-center justify-between px-2 py-1.5 rounded-lg">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-7 w-7 rounded-full bg-gradient-to-br from-[rgba(255,255,255,0.18)] to-zinc-800/80 border border-white/[0.24] flex items-center justify-center text-[11px] font-mono font-semibold text-white shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
              {userEmail ? userEmail.charAt(0).toUpperCase() : "U"}
            </div>
            <div className="min-w-0 flex flex-col">
              <span className="text-xs font-medium text-zinc-100 truncate">
                {userEmail ? userEmail.split("@")[0] : "Authenticated"}
              </span>
              <span className="text-[10px] font-mono text-zinc-500 truncate">
                {userEmail || "Session Active"}
              </span>
            </div>
          </div>
          <Button
            size="icon"
            variant="ghost"
            onClick={onSignOut}
            className="h-7 w-7 text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </aside>
  );
}
