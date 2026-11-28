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
  Users,
  Trophy,
  Radar,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/solana";

export type DashboardTab =
  | "overview"
  | "wallets"
  | "activity"
  | "intelligence"
  | "token"
  | "leaderboard"
  | "referral"
  | "billing"
  | "settings";

interface DashboardSidebarProps {
  activeTab: DashboardTab;
  onTabChange: (tab: DashboardTab) => void;
  walletCount: number;
  walletLimit: number;
  userEmail?: string | null | undefined;
  isPro?: boolean | undefined;
  selectedWallet?:
    { id: string; address: string; label?: string | null | undefined } | null | undefined;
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
  const effectiveLimit = isPro ? 100 : walletLimit;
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
        <span className="font-mono text-[10px] tabular text-zinc-300 border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 rounded-md backdrop-blur-sm">
          {walletCount}/{effectiveLimit}
        </span>
      ),
    },
    {
      id: "activity",
      label: "Live Activity",
      icon: Activity,
      badge: (
        <span
          className="h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)] animate-pulse"
          title="Live network stream"
        />
      ),
    },
    {
      id: "intelligence",
      label: "Activity Intelligence",
      icon: Cpu,
    },
    {
      id: "token",
      label: "Token Radar",
      icon: Radar,
    },
    {
      id: "leaderboard",
      label: "Smart Money",
      icon: Trophy,
      badge: isPro ? (
        <span className="text-[9px] font-sans uppercase tracking-widest text-emerald-400 border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 rounded-md font-semibold">
          TOP 100
        </span>
      ) : (
        <span className="text-[9px] font-mono text-amber-300/90 border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 rounded-md">
          7D
        </span>
      ),
    },
    {
      id: "referral",
      label: "Referral & Earn",
      icon: Users,
      badge: (
        <span className="text-[10px] font-mono text-white border border-white/25 bg-white/[0.08] px-1.5 py-0.5 rounded-md">
          35%
        </span>
      ),
    },
    {
      id: "billing",
      label: "Billing & Quota",
      icon: CreditCard,
      badge: isPro ? (
        <span className="text-[9px] font-sans uppercase tracking-widest text-white border border-white/[0.15] bg-white/[0.08] px-1.5 py-0.5 rounded-md font-semibold">
          PRO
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
        "flex flex-col h-full bg-black/85 backdrop-blur-3xl text-zinc-300 select-none",
        className,
      )}
    >
      {/* Brand Header */}
      <div className="h-16 px-6 flex items-center justify-between border-b border-white/[0.08]">
        <Link to="/" className="flex items-center gap-2 group focus:outline-none">
          <span className="text-sm font-bold tracking-[0.2em] font-sans inline-block text-white">
            CADELYT
          </span>
        </Link>
        <span className="text-[10px] font-sans text-zinc-300 font-mono uppercase tracking-widest border border-white/[0.12] bg-white/[0.04] px-2 py-0.5 rounded-full backdrop-blur-md">
          v1.0
        </span>
      </div>

      {/* Main Navigation */}
      <nav aria-label="Dashboard Navigation" className="flex-1 px-4 py-6 space-y-1 overflow-y-auto">
        <div className="px-3 pb-3 text-[10px] font-sans uppercase tracking-[0.2em] text-zinc-400 font-semibold">
          TERMINAL
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => handleTabSelect(item.id)}
              className={cn(
                "w-full relative flex items-center justify-between px-3 py-2.5 rounded-xl text-xs transition-all duration-200 text-left cursor-pointer",
                isActive
                  ? "bg-white/[0.08] text-white font-medium border border-white/[0.18] shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_4px_16px_rgba(0,0,0,0.5)]"
                  : "text-zinc-300 hover:text-white hover:bg-white/[0.04] border border-transparent hover:border-white/[0.08]",
              )}
            >
              <div className="flex items-center gap-2.5">
                <Icon
                  className={cn(
                    "h-3.5 w-3.5 transition-colors",
                    isActive ? "text-white" : "text-zinc-400",
                  )}
                />
                <span className="drop-shadow-sm">{item.label}</span>
              </div>
              {item.badge}
            </button>
          );
        })}
      </nav>

      {/* User Session & Logout */}
      <div className="p-4 border-t border-white/[0.08] bg-black/60 backdrop-blur-xl flex items-center justify-between text-xs">
        <div className="min-w-0 pr-2">
          <div className="text-white text-xs truncate font-medium drop-shadow-sm">
            {userEmail ? userEmail.split("@")[0] : "Connected Wallet"}
          </div>
          <div className="text-[11px] text-zinc-400 truncate font-sans mt-0.5">
            {walletCount}/{effectiveLimit} Targets Monitored
          </div>
        </div>
        <Button
          size="icon"
          variant="ghost"
          onClick={onSignOut}
          title="Sign out"
          aria-label="Sign out"
          className="h-8 w-8 text-zinc-400 hover:text-white hover:bg-white/[0.08] rounded-xl shrink-0 cursor-pointer border border-transparent hover:border-white/[0.12] transition-all"
        >
          <LogOut className="h-3.5 w-3.5" />
        </Button>
      </div>
    </aside>
  );
}
