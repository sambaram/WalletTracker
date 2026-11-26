import React, { useState } from "react";
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  Eye,
  Gem,
  Pause,
  Pencil,
  Play,
  Radar,
  Search,
  Trash2,
  Waves,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { explorerAccountUrl, shortAddress } from "@/lib/solana";
import { checkLocalOfacSanction } from "@/lib/aml-sanctions";
import { cn } from "@/lib/utils";
import type { DashboardTab } from "./DashboardSidebar";

export interface TrackedWalletItem {
  id: string;
  address: string;
  label: string | null;
  tags: string[];
  is_paused: boolean;
  last_synced_at: string | null;
  created_at?: string;
}

export type WalletGroup = "whale" | "smart-money" | "counterparty-watch";

export const WALLET_GROUP_OPTIONS = [
  {
    key: "whale",
    label: "Whale",
    tag: "whale",
    description: "Large-balance treasury or market mover",
    icon: Waves,
  },
  {
    key: "smart-money",
    label: "Smart Money",
    tag: "smart-money",
    description: "Consistently early or high-quality flow",
    icon: Gem,
  },
  {
    key: "counterparty-watch",
    label: "Counterparty Watch",
    tag: "counterparty-watch",
    description: "Track who a target transacts with",
    icon: Eye,
  },
] as const;

export function resolveWalletGroup(tags: string[]): WalletGroup | null {
  const normalized = new Set(tags.map((tag) => tag.trim().toLowerCase().replaceAll("_", "-")));
  for (const option of WALLET_GROUP_OPTIONS) {
    if (normalized.has(option.tag)) return option.key;
  }
  return null;
}

interface TrackedWalletsListProps {
  wallets: TrackedWalletItem[];
  isLoading: boolean;
  selectedWalletId: string | null;
  onSelectWallet: (id: string | null) => void;
  onTogglePause: (id: string, currentPaused: boolean) => Promise<void>;
  onRenameWallet?: ((id: string, label: string) => Promise<void>) | undefined;
  onRemoveWallet: (id: string) => Promise<void>;
  /** Optional quick action: open the Intelligence tab for this wallet. */
  onSecurityScan?: ((id: string) => void) | undefined;
  /** Optional tab navigation fallback for the Security Scan action. */
  onNavigateTab?: ((tab: DashboardTab) => void) | undefined;
}

export function TrackedWalletsList({
  wallets,
  isLoading,
  selectedWalletId,
  onSelectWallet,
  onTogglePause,
  onRenameWallet,
  onRemoveWallet,
  onSecurityScan,
  onNavigateTab,
}: TrackedWalletsListProps) {
  const [search, setSearch] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState("");
  const [savingLabelId, setSavingLabelId] = useState<string | null>(null);

  const beginRename = (w: TrackedWalletItem) => {
    setEditingId(w.id);
    setDraftLabel(w.label ?? "");
  };

  const commitRename = async (w: TrackedWalletItem) => {
    if (!onRenameWallet) {
      setEditingId(null);
      return;
    }
    const trimmed = draftLabel.trim();
    if (trimmed === (w.label ?? "")) {
      setEditingId(null);
      return;
    }
    setSavingLabelId(w.id);
    try {
      await onRenameWallet(w.id, trimmed);
      setEditingId(null);
    } finally {
      setSavingLabelId(null);
    }
  };

  const filteredWallets = wallets.filter((w) =>
    [w.address, w.label ?? "", ...w.tags].join(" ").toLowerCase().includes(search.toLowerCase()),
  );

  const openSecurityScan = (wallet: TrackedWalletItem) => {
    if (onSecurityScan || onNavigateTab) {
      onSelectWallet(wallet.id);
      if (onSecurityScan) {
        onSecurityScan(wallet.id);
      } else {
        onNavigateTab?.("intelligence");
      }
      return;
    }
    // The dashboard route owns tab state. Until it forwards `onNavigateTab`,
    // deep-link into the scanner with the wallet pre-selected.
    if (typeof window !== "undefined") {
      window.location.assign(
        `/dashboard?tab=intelligence&scan=${encodeURIComponent(wallet.address)}`,
      );
    }
  };

  const copyToClipboard = (address: string, id: string) => {
    navigator.clipboard.writeText(address);
    setCopiedId(id);
    toast.success("Address copied to clipboard");
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-2xl overflow-hidden mt-6 shadow-[0_10px_35px_rgba(0,0,0,0.5)] transition-all">
      {/* Header with Command Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 sm:px-6 py-4">
        <div>
          <h2 className="text-sm font-bold tracking-tight font-sans text-white">Watchlist</h2>
          <p className="text-xs text-zinc-300 mt-0.5 tabular-nums drop-shadow-sm">
            {wallets.length} monitored wallet{wallets.length === 1 ? "" : "s"} on Solana Mainnet
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-400" />
          <input
            type="text"
            placeholder="Search watchlist..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search watchlist"
            className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-white/[0.12] bg-white/[0.03] text-xs font-sans text-white placeholder-zinc-500 focus:outline-none focus:border-white/30 backdrop-blur-md transition-all"
          />
        </div>
      </div>

      {/* Single-DOM Responsive Watchlist Table / Mobile Stacked Rows */}
      <div>
        {isLoading ? (
          <div className="space-y-2 p-6">
            <Skeleton className="h-12 bg-[rgba(255,255,255,0.04)]" />
            <Skeleton className="h-12 bg-[rgba(255,255,255,0.04)]" />
            <Skeleton className="h-12 bg-[rgba(255,255,255,0.04)]" />
          </div>
        ) : filteredWallets.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm text-zinc-400">
              {wallets.length === 0
                ? "No wallets yet. Paste a public address above to start."
                : "No matching wallets found."}
            </p>
          </div>
        ) : (
          <table className="block md:table w-full text-xs">
            <thead className="hidden md:table-header-group bg-[rgba(255,255,255,0.025)] text-zinc-400 text-[10px] font-sans uppercase tracking-[0.14em] border-b border-white/[0.07]">
              <tr>
                <th className="px-6 py-3 text-left font-normal">Wallet &amp; Address</th>
                <th className="px-4 py-3 text-left font-normal">Tags</th>
                <th className="px-4 py-3 text-left font-normal">Ingestion Status</th>
                <th className="px-6 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="block md:table-row-group divide-y divide-white/[0.065]">
              {filteredWallets.map((w) => {
                const isSelected = selectedWalletId === w.id;
                const sanctionCheck = checkLocalOfacSanction(w.address);
                const walletGroup = resolveWalletGroup(w.tags);
                const groupMeta = walletGroup
                  ? WALLET_GROUP_OPTIONS.find((option) => option.key === walletGroup)
                  : null;
                const GroupIcon = groupMeta?.icon;
                return (
                  <tr
                    key={w.id}
                    className={cn(
                      "block md:table-row p-4 md:p-0 transition-all hover:bg-[rgba(255,255,255,0.035)]",
                      isSelected &&
                        "bg-gradient-to-r from-[rgba(255,255,255,0.10)] via-[rgba(255,255,255,0.04)] to-transparent md:border-l-2 md:border-l-white",
                    )}
                  >
                    {/* Wallet Identity */}
                    <td className="block md:table-cell md:px-6 md:py-3.5 pb-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        {editingId === w.id ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={draftLabel}
                              maxLength={60}
                              onChange={(e) => setDraftLabel(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void commitRename(w);
                                if (e.key === "Escape") setEditingId(null);
                              }}
                              placeholder="Wallet label..."
                              aria-label="Edit wallet label"
                              autoFocus
                              className="h-7 w-36 rounded-lg border border-white/25 bg-black/70 px-2 text-xs text-white focus:outline-none focus:border-white/50"
                            />
                            <button
                              type="button"
                              disabled={savingLabelId === w.id}
                              onClick={() => void commitRename(w)}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-white/15 text-white hover:bg-white/25 cursor-pointer"
                              aria-label="Save label"
                            >
                              <Check className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 hover:text-white cursor-pointer"
                              aria-label="Cancel rename"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="font-semibold text-white text-[13px] whitespace-nowrap">
                              {w.label || "Unlabeled"}
                            </span>
                            {onRenameWallet && (
                              <button
                                type="button"
                                onClick={() => beginRename(w)}
                                className="text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
                                title="Rename wallet"
                                aria-label={`Rename ${w.label || shortAddress(w.address)}`}
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            )}
                          </>
                        )}
                        {isSelected && (
                          <Badge className="rounded-full bg-white/10 text-white border border-white/20 text-[9px] font-sans uppercase py-0 px-2 h-4">
                            Active Stream
                          </Badge>
                        )}
                        {sanctionCheck.sanctioned && (
                          <Badge
                            title={`AML Alert: ${sanctionCheck.entry?.entityName ?? "Sanctioned Entity"} (${sanctionCheck.entry?.program ?? "OFAC-SDN"})`}
                            className="rounded-full bg-red-500/15 text-red-300 border border-red-500/35 text-[9px] font-sans uppercase py-0 px-2 h-4"
                          >
                            OFAC Sanctioned
                          </Badge>
                        )}
                        {groupMeta && GroupIcon && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.04] px-2 py-0 text-[9px] font-sans uppercase tracking-wider text-zinc-300">
                            <GroupIcon className="h-2.5 w-2.5" />
                            {groupMeta.label}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-1">
                        <span className="font-sans text-[11px] text-zinc-400 tabular-nums">
                          {shortAddress(w.address, 6)}
                        </span>
                        <button
                          onClick={() => copyToClipboard(w.address, w.id)}
                          className="text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
                          title="Copy address"
                          aria-label={`Copy address for ${w.label || shortAddress(w.address)}`}
                        >
                          {copiedId === w.id ? (
                            <Check className="h-3 w-3 text-white" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                        <a
                          href={explorerAccountUrl(w.address)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-zinc-500 hover:text-zinc-200 transition-colors"
                          title="View on Solscan"
                          aria-label={`View ${w.label || shortAddress(w.address)} on Solscan`}
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </td>

                    {/* Tags */}
                    <td className="block md:table-cell md:px-4 md:py-3.5 py-1.5">
                      {w.tags.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {w.tags.map((tag, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-sans bg-[rgba(255,255,255,0.04)] text-zinc-300 border border-white/[0.08]"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-zinc-600 font-sans">—</span>
                      )}
                    </td>

                    {/* Sync Status */}
                    <td className="block md:table-cell md:px-4 md:py-3.5 py-1.5">
                      {w.is_paused ? (
                        <span className="inline-flex items-center gap-1.5 text-zinc-400 font-sans text-[11px]">
                          <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                          Paused
                        </span>
                      ) : w.last_synced_at ? (
                        <span className="inline-flex items-center gap-1.5 text-zinc-200 font-sans text-[11px] tabular-nums">
                          <span className="h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.75)]" />
                          Synced{" "}
                          {new Date(w.last_synced_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-zinc-400 font-sans text-[11px]">
                          <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                          Awaiting first sync
                        </span>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="block md:table-cell md:px-6 md:py-3.5 pt-2.5 md:text-right whitespace-nowrap">
                      <div className="flex flex-wrap md:flex-nowrap items-center md:justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openSecurityScan(w)}
                          className="h-7 rounded-full text-xs font-sans text-zinc-300 hover:text-white hover:bg-[rgba(255,255,255,0.06)] px-2.5 cursor-pointer"
                          title="Scan this wallet for scam / AML exposure on the Intelligence tab"
                        >
                          <Radar className="mr-1 h-3 w-3" />
                          Security Scan
                        </Button>

                        <Button
                          size="sm"
                          variant={isSelected ? "secondary" : "outline"}
                          onClick={() => onSelectWallet(isSelected ? null : w.id)}
                          className={cn(
                            "h-7 rounded-full text-xs font-sans px-3 transition-all cursor-pointer",
                            isSelected
                              ? "bg-[rgba(255,255,255,0.16)] text-white border border-white/[0.35] shadow-[inset_0_1px_0_rgba(255,255,255,0.20)]"
                              : "border-white/[0.11] bg-[rgba(255,255,255,0.04)] text-zinc-200 hover:bg-[rgba(255,255,255,0.10)] hover:border-white/[0.2] hover:text-white",
                          )}
                        >
                          <Activity className="mr-1 h-3 w-3 text-white" />
                          {isSelected ? "Hide Activity" : "Activity"}
                        </Button>

                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onTogglePause(w.id, w.is_paused)}
                          className="h-7 rounded-full text-xs font-sans text-zinc-400 hover:text-white hover:bg-[rgba(255,255,255,0.06)] px-2.5 cursor-pointer"
                          title={w.is_paused ? "Resume monitoring" : "Pause monitoring"}
                        >
                          {w.is_paused ? (
                            <>
                              <Play className="h-3 w-3 mr-1 text-white" /> Resume
                            </>
                          ) : (
                            <>
                              <Pause className="h-3 w-3 mr-1" /> Pause
                            </>
                          )}
                        </Button>

                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onRemoveWallet(w.id)}
                          className="h-7 rounded-full text-xs font-sans text-zinc-500 hover:text-white hover:bg-white/10 px-2 ml-auto md:ml-0 cursor-pointer"
                          title="Remove wallet"
                          aria-label={`Remove wallet ${w.label || shortAddress(w.address)}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
