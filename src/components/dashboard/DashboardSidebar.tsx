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
        <span className="font-sans text-[10px] tabular px-2.5 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-zinc-300">
          {walletCount}/{effectiveLimit}
        </span>
      ),
    },
    {
      id: "activity",
      label: "Live Activity",
      icon: Activity,
      badge: (
        <span className="flex h-2 w-2 relative" title="Live network stream">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-white"></span>
        </span>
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
        <span className="text-[10px] font-sans text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full font-semibold">
          35% SOL
        </span>
      ),
    },
    {
      id: "billing",
      label: "Billing & Quota",
      icon: CreditCard,
      badge: isPro ? (
        <span className="text-[10px] font-sans uppercase text-black bg-white px-2 py-0.5 rounded-full font-semibold">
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
        "flex flex-col h-full bg-black text-zinc-300 select-none",
        className,
      )}
    >
      {/* Brand Header */}
      <div className="h-20 px-6 flex items-center justify-between gap-3 border-b border-white/[0.08]">
        <Link to="/" className="flex items-center group focus:outline-none min-w-0">
          <img
            src="/logo-cadelyt.png"
            alt="CADELYT"
            className="h-[20px] w-auto object-contain brightness-100 group-hover:brightness-125 transition-all"
          />
        </Link>
        <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.03] border border-white/15">
          <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
          <span className="text-[10px] font-sans text-zinc-300 uppercase tracking-widest">Mainnet</span>
        </div>
      </div>

      {/* Selected Wallet Quick Context */}
      {selectedWallet && (
        <div className="mx-5 mt-6 p-4 rounded-2xl border border-white/[0.08] bg-white/[0.02]">
          <div className="flex items-center justify-between text-[10px] font-sans text-zinc-500 mb-2">
            <span className="uppercase tracking-widest flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
              TARGET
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
              {selectedWallet.label || "Unlabeled Target"}
            </span>
            <span className="text-[11px] font-sans text-zinc-400 shrink-0 tabular">
              {shortAddress(selectedWallet.address, 4)}
            </span>
          </div>
        </div>
      )}

      {/* Main Navigation */}
      <nav aria-label="Dashboard Navigation" className="flex-1 px-4 py-6 space-y-1.5 overflow-y-auto">
        <div className="px-3 pb-3 luxury-eyebrow text-zinc-500 font-medium">
          TERMINAL // NAVIGATION
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => handleTabSelect(item.id)}
              className={cn(
                "w-full relative flex items-center justify-between px-4 py-3 rounded-xl text-xs font-medium transition-all duration-300 text-left group cursor-pointer",
                isActive
                  ? "bg-white text-black font-semibold shadow-[0_4px_24px_rgba(255,255,255,0.30)] scale-[1.01]"
                  : "text-zinc-400 hover:text-white hover:bg-white/[0.06] hover:translate-x-0.5",
              )}
            >
              <div className="flex items-center gap-3">
                <Icon
                  className={cn(
                    "h-4 w-4 transition-all duration-300",
                    isActive
                      ? "text-black"
                      : "text-zinc-500 group-hover:text-white",
                  )}
                />
                <span className={isActive ? "font-semibold tracking-tight" : "tracking-normal"}>{item.label}</span>
              </div>
              {item.badge}
            </button>
          );
        })}
      </nav>

      {/* System & Quota Callout */}
      <div className="p-4 mx-5 mb-5 rounded-2xl border border-white/[0.08] bg-white/[0.02] text-xs">
        <div className="flex items-center justify-between text-[10px] text-zinc-500 font-sans mb-2.5 uppercase tracking-wider">
          <span>Watchlist Quota</span>
          <span className="text-white font-semibold tabular">
            {walletCount} / {effectiveLimit}
          </span>
        </div>
        <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden mb-3">
          <div
            className="h-full rounded-full transition-all duration-500 bg-white"
            style={{ width: `${Math.min(100, (walletCount / Math.max(1, effectiveLimit)) * 100)}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[10px] font-sans">
          <span className={isPro ? "text-zinc-200 font-medium" : "text-zinc-500"}>
            {isPro ? "PRO PILOT // 25 MAX" : "FREE TIER // 3 MAX"}
          </span>
          <button
            onClick={() => handleTabSelect("billing")}
            className="text-white hover:text-zinc-300 underline underline-offset-4 cursor-pointer transition-colors"
          >
            {isPro ? "Extend" : "Upgrade"}
          </button>
        </div>
      </div>

      {/* User Session & Logout */}
      <div className="p-4 border-t border-white/[0.08] bg-black">
        <div className="flex items-center justify-between px-2 py-1">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-8 w-8 rounded-full bg-white/10 border border-white/20 flex items-center justify-center text-[11px] font-sans font-semibold text-white shrink-0">
              {userEmail ? userEmail.charAt(0).toUpperCase() : "W"}
            </div>
            <div className="min-w-0 flex flex-col">
              <span className="text-xs font-medium text-white truncate">
                {userEmail ? userEmail.split("@")[0] : "Solana Wallet"}
              </span>
              <span className="text-[10px] font-sans text-zinc-500 truncate">
                {userEmail || "Connected"}
              </span>
            </div>
          </div>
          <Button
            size="icon"
            variant="ghost"
            onClick={onSignOut}
            className="h-8 w-8 text-zinc-500 hover:text-white hover:bg-white/[0.06] rounded-full"
            title="Disconnect & Sign out"
            aria-label="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </aside>
  );
}
