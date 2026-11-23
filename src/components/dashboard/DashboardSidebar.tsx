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
  TrendingUp,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/solana";

export type DashboardTab =
  | "overview"
  | "wallets"
  | "activity"
  | "intelligence"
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
  const effectiveLimit = isPro ? 25 : walletLimit;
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
        <span className="font-sans text-[10px] tabular text-zinc-500">
          {walletCount}/{effectiveLimit}
        </span>
      ),
    },
    {
      id: "activity",
      label: "Live Activity",
      icon: Activity,
      badge: (
        <span className="h-1.5 w-1.5 rounded-full bg-white/70" title="Live network stream" />
      ),
    },
    {
      id: "intelligence",
      label: "Activity Intelligence",
      icon: Cpu,
    },
    {
      id: "referral",
      label: "Referral & Earn",
      icon: Users,
      badge: (
        <span className="text-[10px] font-sans text-zinc-400">
          35%
        </span>
      ),
    },
    {
      id: "billing",
      label: "Billing & Quota",
      icon: CreditCard,
      badge: isPro ? (
        <span className="text-[9px] font-sans uppercase tracking-widest text-zinc-400">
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
        "flex flex-col h-full bg-black text-zinc-300 select-none",
        className,
      )}
    >
      {/* Brand Header */}
      <div className="h-16 px-6 flex items-center justify-between border-b border-zinc-900/80">
        <Link to="/" className="flex items-center group focus:outline-none">
          <img
            src="/logo-cadelyt.png"
            alt="CADELYT"
            className="h-[18px] w-auto object-contain brightness-90 group-hover:brightness-100 transition-all"
          />
        </Link>
        <span className="text-[10px] font-sans text-zinc-600 uppercase tracking-widest">v1.0</span>
      </div>

      {/* Main Navigation */}
      <nav aria-label="Dashboard Navigation" className="flex-1 px-4 py-6 space-y-1 overflow-y-auto">
        <div className="px-3 pb-3 text-[10px] font-sans uppercase tracking-[0.2em] text-zinc-600 font-medium">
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
                "w-full relative flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors duration-150 text-left cursor-pointer",
                isActive
                  ? "bg-zinc-900 text-white font-medium"
                  : "text-zinc-400 hover:text-white hover:bg-zinc-950",
              )}
            >
              <div className="flex items-center gap-2.5">
                <Icon
                  className={cn(
                    "h-3.5 w-3.5",
                    isActive ? "text-white" : "text-zinc-500",
                  )}
                />
                <span>{item.label}</span>
              </div>
              {item.badge}
            </button>
          );
        })}
        <Link
          to="/smart-money"
          onClick={onCloseMobile}
          className="mt-2 flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs text-zinc-400 transition-colors hover:bg-zinc-950 hover:text-white"
        >
          <div className="flex items-center gap-2.5">
            <TrendingUp className="h-3.5 w-3.5 text-zinc-500" />
            <span>Smart Money</span>
          </div>
          <ChevronRight className="h-3.5 w-3.5 text-zinc-600" />
        </Link>
      </nav>

      {/* User Session & Logout */}
      <div className="p-4 border-t border-zinc-900/80 bg-black flex items-center justify-between text-xs">
        <div className="min-w-0 pr-2">
          <div className="text-white text-xs truncate font-medium">
            {userEmail ? userEmail.split("@")[0] : "Connected Wallet"}
          </div>
          <div className="text-[11px] text-zinc-500 truncate font-sans">
            {walletCount}/{effectiveLimit} Targets Monitored
          </div>
        </div>
        <Button
          size="icon"
          variant="ghost"
          onClick={onSignOut}
          title="Sign out"
          aria-label="Sign out"
          className="h-8 w-8 text-zinc-500 hover:text-white hover:bg-zinc-900 rounded-lg shrink-0 cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
        </Button>
      </div>
    </aside>
  );
}
