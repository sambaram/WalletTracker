import React from "react";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  Bell,
  CreditCard,
  LayoutGrid,
  LogOut,
  ShieldCheck,
  Wallet,
  Cpu,
  Settings,
  ChevronRight,
  ExternalLink,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/solana";

export type DashboardTab =
  | "overview"
  | "wallets"
  | "activity"
  | "intelligence"
  | "alerts"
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
        <span className="font-mono text-[10px] tabular px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
          {walletCount}/{walletLimit}
        </span>
      ),
    },
    {
      id: "activity",
      label: "Live Activity",
      icon: Activity,
      badge: (
        <span className="flex h-2 w-2 relative">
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
      id: "alerts",
      label: "Telegram Alerts",
      icon: Bell,
    },
    {
      id: "billing",
      label: "Billing & Quota",
      icon: CreditCard,
      badge: isPro ? (
        <span className="text-[10px] font-mono uppercase text-emerald-400 font-medium">Pro</span>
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
        "flex flex-col h-full bg-[#09090b] border-r border-zinc-800/80 text-zinc-300 select-none",
        className,
      )}
    >
      {/* Brand Header */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-zinc-800/80 bg-zinc-950/40">
        <Link to="/" className="flex items-center gap-2.5 group">
          <div className="h-6 w-6 rounded bg-primary text-primary-foreground flex items-center justify-center font-bold text-xs tracking-tighter">
            C
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-semibold tracking-[0.16em] text-white group-hover:text-zinc-200 transition-colors">
              CADELYT
            </span>
            <span className="text-[9px] font-mono tracking-widest text-zinc-500 uppercase">
              Terminal // v2.4
            </span>
          </div>
        </Link>
        <div className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
          <span className="text-[10px] font-mono text-zinc-400 uppercase tracking-wider">Mainnet</span>
        </div>
      </div>

      {/* Selected Wallet Quick Context */}
      {selectedWallet && (
        <div className="px-4 py-3 border-b border-zinc-800/60 bg-zinc-900/30">
          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 mb-1">
            <span className="uppercase tracking-wider">Active Wallet</span>
            <button
              onClick={() => handleTabSelect("activity")}
              className="text-zinc-400 hover:text-white flex items-center gap-0.5 transition-colors"
            >
              Stream <ChevronRight className="h-3 w-3" />
            </button>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-white truncate max-w-[130px]">
              {selectedWallet.label || "Unlabeled"}
            </span>
            <span className="text-[11px] font-mono text-zinc-400">
              {shortAddress(selectedWallet.address, 4)}
            </span>
          </div>
        </div>
      )}

      {/* Main Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        <div className="px-3 pb-2 text-[10px] font-mono uppercase tracking-widest text-zinc-500 font-medium">
          Navigation
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => handleTabSelect(item.id)}
              className={cn(
                "w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-all text-left group",
                isActive
                  ? "bg-zinc-800/90 text-white shadow-xs font-semibold"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/60",
              )}
            >
              <div className="flex items-center gap-2.5">
                <Icon
                  className={cn(
                    "h-4 w-4 transition-colors",
                    isActive ? "text-white" : "text-zinc-500 group-hover:text-zinc-300",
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
      <div className="p-3 mx-3 mb-3 rounded-lg border border-zinc-800/80 bg-zinc-950/60 text-xs">
        <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono mb-1.5">
          <span>CAPACITY</span>
          <span className="text-white font-medium">
            {walletCount} / {walletLimit}
          </span>
        </div>
        <div className="w-full bg-zinc-800 h-1 rounded-full overflow-hidden mb-2">
          <div
            className={cn(
              "h-full rounded-full transition-all",
              walletCount >= walletLimit ? "bg-amber-400" : "bg-primary",
            )}
            style={{ width: `${Math.min(100, (walletCount / walletLimit) * 100)}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[10px] font-mono">
          <span className="text-zinc-500">{isPro ? "PRO PILOT" : "FREE TIER"}</span>
          <button
            onClick={() => handleTabSelect("billing")}
            className="text-zinc-400 hover:text-white underline underline-offset-2"
          >
            {isPro ? "Extend" : "Upgrade"}
          </button>
        </div>
      </div>

      {/* User Session & Logout */}
      <div className="p-3 border-t border-zinc-800/80 bg-zinc-950/40">
        <div className="flex items-center justify-between px-2 py-1.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-7 w-7 rounded-full bg-zinc-800 flex items-center justify-center text-[11px] font-mono font-medium text-zinc-200 shrink-0">
              {userEmail ? userEmail.charAt(0).toUpperCase() : "U"}
            </div>
            <div className="min-w-0 flex flex-col">
              <span className="text-xs font-medium text-zinc-200 truncate">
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
            className="h-7 w-7 text-zinc-400 hover:text-rose-400 hover:bg-zinc-900"
            title="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </aside>
  );
}
