import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Zap,
  Users,
  ShieldCheck,
  AlertTriangle,
  ExternalLink,
  Flame,
  ArrowRight,
  TrendingUp,
  Clock,
} from "lucide-react";
import { getWatchlistConfluenceFn, type EnrichedConfluenceSignal } from "@/lib/portfolio.functions";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

function shortAddress(addr: string): string {
  if (!addr || addr.length < 10) return addr;
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

function formatCryptoAmount(amount: number): string {
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 10_000) return amount.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (amount >= 1) return amount.toFixed(2);
  return amount.toFixed(4);
}

function formatUsd(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "";
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 10_000) return `$${amount.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  if (amount >= 1) return `$${amount.toFixed(2)}`;
  return `<$1`;
}

export function ConfluenceRadarCard({
  className,
  onInspectToken,
}: {
  className?: string;
  onInspectToken?: ((mint: string) => void) | undefined;
}) {
  const getConfluence = useServerFn(getWatchlistConfluenceFn);

  const query = useQuery({
    queryKey: ["watchlist-confluence"],
    queryFn: async () => {
      const res = await getConfluence();
      if (!res.ok) throw new Error(res.error);
      return res;
    },
    staleTime: 30_000,
    refetchInterval: 30_000,
  });

  const signals = query.data?.signals ?? [];
  const trackedCount = query.data?.trackedWalletsCount ?? 0;

  return (
    <div
      className={cn(
        "rounded-2xl border border-white/[0.08] bg-black/40 backdrop-blur-xl p-5 sm:p-6 text-white shadow-2xl relative overflow-hidden",
        className,
      )}
    >
      {/* Glow accent */}
      <div className="absolute top-0 left-0 -ml-20 -mt-20 w-64 h-64 rounded-full bg-amber-500/5 blur-3xl pointer-events-none" />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
            <Zap className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold tracking-tight text-white">
                Smart Money Confluence Radar
              </h3>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-sans uppercase font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                Multi-Wallet Consensus
              </span>
            </div>
            <p className="text-[11px] font-sans text-zinc-400 mt-0.5">
              100% Deterministic Algorithm · Flags when $\ge 2$ tracked wallets accumulate the same mint
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-zinc-400 font-mono">
          <Users className="w-3.5 h-3.5 text-zinc-500" />
          <span>{trackedCount} Wallets Evaluated</span>
        </div>
      </div>

      {/* Body */}
      {query.isLoading ? (
        <div className="py-6 space-y-3">
          <Skeleton className="h-16 w-full bg-zinc-900/80" />
          <Skeleton className="h-16 w-full bg-zinc-900/80" />
        </div>
      ) : signals.length === 0 ? (
        <div className="py-8 text-center">
          <div className="w-12 h-12 rounded-full bg-white/[0.03] border border-white/10 flex items-center justify-center text-zinc-500 mx-auto mb-3">
            <TrendingUp className="w-6 h-6" />
          </div>
          <h4 className="text-xs font-medium text-zinc-300">
            {trackedCount < 2
              ? "Track at least 2 wallets to unlock Smart Money Confluence"
              : "No multi-wallet accumulation consensus in current window"}
          </h4>
          <p className="text-[11px] text-zinc-500 max-w-md mx-auto mt-1">
            {trackedCount < 2
              ? "Add whales, top traders, or fund wallets to your watchlist. Cadelyt will alert when they independently rotate into the same token."
              : "All tracked wallets are currently executing independent positions. Real-time consensus scanner is actively monitoring."}
          </p>
        </div>
      ) : (
        <div className="py-4 space-y-3">
          {signals.map((sig) => {
            const meta = sig.tokenMetadata;
            const priceUsd = meta?.priceUsd;
            const approxTotalUsd = priceUsd ? sig.totalUiInflow * priceUsd : null;

            return (
              <div
                key={sig.mint}
                className="p-4 rounded-xl border border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.04] transition-all"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {/* Left: Token info */}
                  <div className="flex items-center gap-3 min-w-0">
                    {meta?.logoUrl ? (
                      <img
                        src={meta.logoUrl}
                        alt={meta.symbol || "Token"}
                        className="w-9 h-9 rounded-full bg-zinc-900 object-cover border border-white/10 flex-shrink-0"
                        onError={(e) => {
                          (e.currentTarget as HTMLElement).style.display = "none";
                        }}
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-xs font-bold text-amber-300 flex-shrink-0">
                        {(meta?.symbol || "SPL").slice(0, 3)}
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-white">
                          {meta?.name || meta?.symbol || shortAddress(sig.mint)}
                        </span>
                        {meta?.symbol && (
                          <span className="text-xs font-mono text-zinc-400 uppercase">
                            ${meta.symbol}
                          </span>
                        )}
                        <span
                          className={cn(
                            "px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider",
                            sig.consensusTier === "STRONG_CONSENSUS"
                              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                              : "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30",
                          )}
                        >
                          {sig.walletCount} Wallets Accumulated
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-[11px] text-zinc-400 mt-1">
                        <span className="font-mono text-emerald-400 font-medium">
                          +{formatCryptoAmount(sig.totalUiInflow)} tokens
                          {approxTotalUsd ? ` (≈ ${formatUsd(approxTotalUsd)})` : ""}
                        </span>
                        {sig.timeSpreadMinutes !== null && (
                          <span className="flex items-center gap-1 text-zinc-500 font-mono">
                            <Clock className="w-3 h-3" />
                            Within {sig.timeSpreadMinutes}m
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Right: Security & Confluence Score */}
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <div className="text-[10px] uppercase font-sans tracking-wider text-zinc-500">
                        Consensus Score
                      </div>
                      <div className="text-base font-bold font-mono text-amber-300">
                        {sig.confluenceScore}/100
                      </div>
                    </div>

                    <a
                      href={`https://solscan.io/token/${sig.mint}`}
                      target="_blank"
                      rel="noreferrer"
                      className="p-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-zinc-400 hover:text-white border border-white/10 transition-colors"
                      title="View Mint on Solscan"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  </div>
                </div>

                {/* Participating Wallets Sub-bar */}
                <div className="mt-3 pt-3 border-t border-white/[0.05] flex flex-wrap items-center gap-2">
                  <span className="text-[10px] uppercase font-sans tracking-wider text-zinc-500">
                    Buyers:
                  </span>
                  {sig.participants.map((p) => (
                    <div
                      key={p.address}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.03] border border-white/[0.08] text-[11px] font-mono text-zinc-300"
                    >
                      <span className="text-white font-medium">
                        {p.label || shortAddress(p.address)}
                      </span>
                      <span className="text-emerald-400 text-[10px]">
                        +{formatCryptoAmount(p.accumulatedUiAmount)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
