import React, { useState } from "react";
import { Copy, Check, ExternalLink, Play, Pause, Trash2, Activity, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { explorerAccountUrl, shortAddress } from "@/lib/solana";
import { cn } from "@/lib/utils";

export interface TrackedWalletItem {
  id: string;
  address: string;
  label: string | null;
  tags: string[];
  is_paused: boolean;
  last_synced_at: string | null;
  created_at?: string;
}

interface TrackedWalletsListProps {
  wallets: TrackedWalletItem[];
  isLoading: boolean;
  selectedWalletId: string | null;
  onSelectWallet: (id: string | null) => void;
  onTogglePause: (id: string, currentPaused: boolean) => Promise<void>;
  onRemoveWallet: (id: string) => Promise<void>;
}

export function TrackedWalletsList({
  wallets,
  isLoading,
  selectedWalletId,
  onSelectWallet,
  onTogglePause,
  onRemoveWallet,
}: TrackedWalletsListProps) {
  const [search, setSearch] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filteredWallets = wallets.filter((w) =>
    [w.address, w.label ?? "", ...w.tags].join(" ").toLowerCase().includes(search.toLowerCase()),
  );

  const copyToClipboard = (address: string, id: string) => {
    navigator.clipboard.writeText(address);
    setCopiedId(id);
    toast.success("Address copied to clipboard");
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="cadelyt-glass rounded-xl overflow-hidden mt-6">
      {/* Header with Search */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-indigo-400/20 px-5 sm:px-6 py-4 bg-gradient-to-r from-cyan-500/[0.12] via-indigo-500/[0.08] to-transparent">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-white">Watchlist</h2>
          <p className="text-xs text-zinc-300/80 mt-0.5 tabular-nums">
            {wallets.length} monitored wallet{wallets.length === 1 ? "" : "s"} on Solana Mainnet
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-indigo-300/70" />
          <input
            type="text"
            placeholder="Search watchlist..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search watchlist"
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-indigo-400/25 bg-[#060919]/75 text-xs font-mono text-zinc-100 placeholder-slate-500 focus:outline-none focus:border-cyan-400/60"
          />
        </div>
      </div>

      {/* Single-DOM Responsive Watchlist Table / Mobile Stacked Rows */}
      <div>
        {isLoading ? (
          <div className="space-y-2 p-6">
            <Skeleton className="h-12 bg-zinc-900/70" />
            <Skeleton className="h-12 bg-zinc-900/70" />
            <Skeleton className="h-12 bg-zinc-900/70" />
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
            <thead className="hidden md:table-header-group bg-[#0a1026]/65 text-indigo-200/75 text-[10px] font-mono uppercase tracking-[0.14em] border-b border-indigo-400/20">
              <tr>
                <th className="px-6 py-3 text-left font-normal">Wallet &amp; Address</th>
                <th className="px-4 py-3 text-left font-normal">Tags</th>
                <th className="px-4 py-3 text-left font-normal">Ingestion Status</th>
                <th className="px-6 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="block md:table-row-group divide-y divide-indigo-400/12">
              {filteredWallets.map((w) => {
                const isSelected = selectedWalletId === w.id;
                return (
                  <tr
                    key={w.id}
                    className={cn(
                      "block md:table-row p-4 md:p-0 transition-all hover:bg-indigo-500/[0.08]",
                      isSelected &&
                        "bg-gradient-to-r from-indigo-500/18 via-violet-500/10 to-cyan-500/[0.04] md:border-l-2 md:border-l-cyan-400",
                    )}
                  >
                    {/* Wallet Identity */}
                    <td className="block md:table-cell md:px-6 md:py-3.5 pb-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-white text-xs">
                          {w.label || "Unlabeled"}
                        </span>
                        {isSelected && (
                          <Badge className="bg-gradient-to-r from-cyan-500/25 to-indigo-500/25 text-cyan-200 border border-cyan-400/35 text-[9px] font-mono uppercase py-0 px-1.5 h-4">
                            Active Stream
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-1">
                        <span className="font-mono text-[11px] text-zinc-400">
                          {shortAddress(w.address, 6)}
                        </span>
                        <button
                          onClick={() => copyToClipboard(w.address, w.id)}
                          className="text-zinc-500 hover:text-zinc-200 transition-colors"
                          title="Copy address"
                          aria-label={`Copy address for ${w.label || shortAddress(w.address)}`}
                        >
                          {copiedId === w.id ? (
                            <Check className="h-3 w-3 text-emerald-400" />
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
                        <div className="flex flex-wrap gap-1">
                          {w.tags.map((tag, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono bg-zinc-900/80 text-zinc-300 border border-zinc-800/80"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-zinc-600 font-mono">—</span>
                      )}
                    </td>

                    {/* Sync Status */}
                    <td className="block md:table-cell md:px-4 md:py-3.5 py-1.5">
                      {w.is_paused ? (
                        <span className="inline-flex items-center gap-1.5 text-zinc-400 font-mono text-[11px]">
                          <span className="h-1.5 w-1.5 rounded-full bg-zinc-600" />
                          Paused
                        </span>
                      ) : w.last_synced_at ? (
                        <span className="inline-flex items-center gap-1.5 text-zinc-300 font-mono text-[11px] tabular-nums">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                          Synced{" "}
                          {new Date(w.last_synced_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-zinc-400 font-mono text-[11px]">
                          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                          Awaiting first sync
                        </span>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="block md:table-cell md:px-6 md:py-3.5 pt-2.5 md:text-right whitespace-nowrap">
                      <div className="flex items-center md:justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant={isSelected ? "secondary" : "outline"}
                          onClick={() => onSelectWallet(isSelected ? null : w.id)}
                          className={cn(
                            "h-7 text-xs font-mono px-2.5 transition-all",
                            isSelected
                              ? "bg-gradient-to-r from-indigo-500/30 to-cyan-500/20 text-cyan-100 border border-cyan-400/35"
                              : "border-indigo-400/25 bg-[#0a1026]/70 text-indigo-100 hover:bg-indigo-500/20 hover:border-indigo-300/40 hover:text-white",
                          )}
                        >
                          <Activity className="mr-1 h-3 w-3" />
                          {isSelected ? "Hide Activity" : "Activity"}
                        </Button>

                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onTogglePause(w.id, w.is_paused)}
                          className="h-7 text-xs font-mono text-zinc-400 hover:text-white hover:bg-zinc-900/80 px-2"
                          title={w.is_paused ? "Resume monitoring" : "Pause monitoring"}
                        >
                          {w.is_paused ? (
                            <>
                              <Play className="h-3 w-3 mr-1 text-emerald-400" /> Resume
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
                          className="h-7 text-xs font-mono text-zinc-500 hover:text-rose-400 hover:bg-rose-950/30 px-2 ml-auto md:ml-0"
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
