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
        <span className="font-mono text-[10px] tabular px-1.5 py-0.5 rounded-md bg-gradient-to-r from-cyan-500/20 to-indigo-500/20 border border-cyan-400/30 text-cyan-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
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
        <span className="text-[10px] font-mono uppercase text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded font-medium">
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
        "flex flex-col h-full bg-gradient-to-b from-[#0b0e20]/82 via-[#070917]/86 to-[#050712]/90 backdrop-blur-2xl border-r border-indigo-400/18 text-zinc-300 select-none shadow-[inset_-1px_0_0_rgba(129,140,248,0.1)]",
        className,
      )}
    >
      {/* Brand Header */}
      <div className="h-16 px-4 flex items-center justify-between gap-2 border-b border-indigo-400/15 bg-gradient-to-r from-indigo-500/[0.08] via-violet-500/[0.04] to-transparent">
        <Link to="/" className="flex items-center group focus:outline-none min-w-0 shrink">
          <img
            src="/logo-cadelyt.png"
            alt="CADELYT"
            className="h-[18px] w-auto object-contain brightness-100 group-hover:brightness-125 transition-all"
          />
        </Link>
        <div className="flex items-center gap-1.5 shrink-0 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
          <span className="text-[10px] font-mono text-emerald-300 uppercase tracking-wider">Mainnet</span>
        </div>
      </div>

      {/* Selected Wallet Quick Context */}
      {selectedWallet && (
        <div className="mx-3 mt-3 p-3 rounded-xl cadelyt-glass-cyan">
          <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400 mb-1.5">
            <span className="uppercase tracking-wider flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/80" />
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
            <span className="text-[11px] font-mono text-zinc-400 shrink-0">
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
                "w-full relative flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition-all duration-200 text-left group cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-400/70",
                isActive
                  ? "bg-gradient-to-r from-indigo-500/28 via-violet-500/18 to-cyan-500/10 text-white border border-indigo-400/35 shadow-[0_8px_24px_-8px_rgba(99,102,241,0.55),inset_0_1px_0_rgba(255,255,255,0.16)] font-semibold"
                  : "text-zinc-300/80 border border-transparent hover:text-white hover:bg-gradient-to-r hover:from-indigo-500/[0.12] hover:to-transparent hover:border-indigo-400/15",
              )}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-1 rounded-r-full bg-gradient-to-b from-cyan-400 via-indigo-400 to-violet-500 shadow-[0_0_10px_rgba(56,189,248,0.65)]"
                />
              )}
              <div className="flex items-center gap-2.5">
                <Icon
                  className={cn(
                    "h-4 w-4 transition-colors",
                    isActive ? "text-white" : "text-zinc-500 group-hover:text-zinc-200",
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
      <div className="p-3.5 mx-3 mb-3 rounded-xl cadelyt-glass-indigo text-xs">
        <div className="flex items-center justify-between text-[10px] text-zinc-400 font-mono mb-2 uppercase tracking-wider">
          <span>Watchlist Quota</span>
          <span className="text-white font-semibold tabular">
            {walletCount} / {walletLimit}
          </span>
        </div>
        <div className="w-full bg-indigo-950/60 border border-indigo-400/15 h-1.5 rounded-full overflow-hidden mb-2.5">
          <div
            className={cn(
              "h-full rounded-full transition-all duration-300",
              walletCount >= walletLimit
                ? "bg-gradient-to-r from-amber-400 to-orange-400 shadow-[0_0_10px_rgba(251,191,36,0.6)]"
                : "bg-gradient-to-r from-indigo-400 via-violet-400 to-cyan-400 shadow-[0_0_12px_rgba(99,102,241,0.65)]",
            )}
            style={{ width: `${Math.min(100, (walletCount / Math.max(1, walletLimit)) * 100)}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[10px] font-mono">
          <span className={isPro ? "text-cyan-300 font-medium" : "text-indigo-200/75"}>
            {isPro ? "PRO PILOT · 25 MAX" : "FREE TIER · 3 MAX"}
          </span>
          <button
            onClick={() => handleTabSelect("billing")}
            className="text-cyan-300 hover:text-white underline underline-offset-4 cursor-pointer transition-colors"
          >
            {isPro ? "Extend" : "Upgrade"}
          </button>
        </div>
      </div>

      {/* User Session & Logout */}
      <div className="p-3 border-t border-indigo-400/15 bg-gradient-to-r from-indigo-500/[0.08] via-violet-500/[0.04] to-transparent">
        <div className="flex items-center justify-between px-2 py-1.5 rounded-lg">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-7 w-7 rounded-full bg-gradient-to-br from-indigo-500/35 to-cyan-500/25 border border-indigo-400/35 flex items-center justify-center text-[11px] font-mono font-semibold text-white shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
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
