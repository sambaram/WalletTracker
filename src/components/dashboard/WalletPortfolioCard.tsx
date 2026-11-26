import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Wallet,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Flame,
  Search,
  Filter,
  Eye,
  EyeOff,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { getWalletPortfolioFn } from "@/lib/portfolio.functions";
import type { PortfolioTokenHolding, WalletPortfolioSnapshot } from "@/lib/portfolio.server";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

function formatUsd(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "$--";
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 10_000) return `$${amount.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  if (amount >= 1) return `$${amount.toFixed(2)}`;
  if (amount >= 0.0001) return `$${amount.toFixed(4)}`;
  return `<$0.0001`;
}

function formatCryptoAmount(amount: number): string {
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 10_000) return amount.toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (amount >= 1) return amount.toFixed(3);
  if (amount >= 0.001) return amount.toFixed(4);
  return amount.toFixed(6);
}

function shortMint(mint: string): string {
  if (!mint || mint.length < 10) return mint;
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

export function WalletPortfolioCard({
  address,
  className,
}: {
  address: string;
  className?: string;
}) {
  const getPortfolio = useServerFn(getWalletPortfolioFn);
  const [hideDust, setHideDust] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  const query = useQuery({
    queryKey: ["portfolio-snapshot", address],
    queryFn: async () => {
      const res = await getPortfolio({ data: { address } });
      if (!res.ok) throw new Error(res.error);
      return res.portfolio;
    },
    staleTime: 20_000,
    refetchOnWindowFocus: false,
  });

  const snapshot = query.data;

  const holdings = React.useMemo(() => {
    if (!snapshot?.holdings) return [];
    return snapshot.holdings.filter((h) => {
      if (hideDust && h.isSpamDust) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchSymbol = (h.symbol || "").toLowerCase().includes(q);
        const matchName = (h.name || "").toLowerCase().includes(q);
        const matchMint = h.mint.toLowerCase().includes(q);
        if (!matchSymbol && !matchName && !matchMint) return false;
      }
      return true;
    });
  }, [snapshot?.holdings, hideDust, searchQuery]);

  React.useEffect(() => {
    setCurrentPage(1);
  }, [hideDust, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(holdings.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedHoldings = holdings.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div
      className={cn(
        "rounded-2xl border border-white/[0.08] bg-[#0a0a0c] p-5 sm:p-6 text-white shadow-xl relative overflow-hidden",
        className,
      )}
    >
      {/* Background glow accent */}
      <div className="absolute top-0 right-0 -mr-20 -mt-20 w-64 h-64 rounded-full bg-white/[0.03] blur-3xl pointer-events-none" />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-white">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold tracking-tight text-white">Live On-Chain Holdings</h3>
              <span className="flex h-2 w-2 rounded-full bg-white animate-pulse" title="Live RPC state" />
              <a
                href={`https://solscan.io/account/${address}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-zinc-300 hover:border-white/25 hover:text-white transition-colors"
                title="View wallet on Solscan"
              >
                {shortMint(address)}
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            </div>
            <p className="text-[11px] font-sans text-zinc-400 mt-0.5">
              Verified Solana RPC · SPL &amp; Token-2022 Accounts · DexScreener Pricing
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 transition-colors disabled:opacity-50 cursor-pointer"
            title="Refresh portfolio from blockchain"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", query.isFetching && "animate-spin text-white")} />
            <span>{query.isFetching ? "Syncing…" : "Refresh"}</span>
          </button>
        </div>
      </div>

      {/* Balance Summary Header */}
      {query.isLoading ? (
        <div className="py-6 space-y-3">
          <Skeleton className="h-10 w-48 bg-zinc-900/80" />
          <Skeleton className="h-5 w-64 bg-zinc-900/80" />
        </div>
      ) : query.isError ? (
        <div className="py-8 text-center text-xs text-zinc-400 space-y-2.5">
          <p className="text-white font-medium">Failed to query on-chain balances</p>
          <p className="text-[11px] text-zinc-500 max-w-sm mx-auto">{query.error?.message}</p>
          <button
            type="button"
            onClick={() => query.refetch()}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] hover:bg-white/[0.1] px-3.5 py-1 text-[11px] text-white transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" /> Retry
          </button>
        </div>
      ) : snapshot ? (
        <div className="py-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pb-4">
            <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
              <span className="text-[10px] uppercase font-sans tracking-wider text-zinc-500">Estimated Net Worth</span>
              <div className="text-2xl font-bold font-mono tracking-tight text-white mt-1">
                {formatUsd(snapshot.totalValueUsd)}
              </div>
              <span className="text-[11px] text-zinc-400 mt-1 block">
                {snapshot.tokensCount} token assets held
              </span>
            </div>

            <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
              <span className="text-[10px] uppercase font-sans tracking-wider text-zinc-500">Native SOL Balance</span>
              <div className="text-xl font-bold font-mono tracking-tight text-white mt-1">
                {formatCryptoAmount(snapshot.solBalance)} SOL
              </div>
              <span className="text-[11px] text-zinc-400 mt-1 block">
                ≈ {formatUsd(snapshot.solValueUsd)} {snapshot.solPriceUsd ? `(@ $${snapshot.solPriceUsd.toFixed(2)})` : ""}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
              <span className="text-[10px] uppercase font-sans tracking-wider text-zinc-500">SPL Security Scan</span>
              <div className="flex items-center gap-2 mt-2">
                <ShieldCheck className="w-4 h-4 text-white" />
                <span className="text-xs font-medium text-zinc-200">
                  {snapshot.tokensCount - snapshot.spamTokensCount} Clean Assets
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-1 block">
                {snapshot.spamTokensCount > 0 ? `${snapshot.spamTokensCount} spam/dust assets flagged` : "0 high-risk rug flags"}
              </span>
            </div>
          </div>

          {/* Controls: Search + Dust Filter Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 pb-3">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search symbol, name, mint…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-white/[0.03] border border-white/10 text-white placeholder-zinc-500 focus:outline-none focus:border-white/35"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setHideDust(!hideDust)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-sans border transition-all cursor-pointer",
                  hideDust
                    ? "bg-white text-black border-white font-medium"
                    : "bg-white/[0.04] text-zinc-400 border-white/10 hover:text-white",
                )}
              >
                {hideDust ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>
                  {hideDust ? `Hide Dust / Spam (${snapshot.spamTokensCount})` : "Showing All Assets"}
                </span>
              </button>
            </div>
          </div>

          {/* Holdings List */}
          {holdings.length === 0 && searchQuery.trim() && !"solana sol".includes(searchQuery.toLowerCase()) ? (
            <div className="p-8 text-center text-xs text-zinc-500 border border-white/[0.06] rounded-xl bg-white/[0.01]">
              No holdings match your search filter "{searchQuery}".
            </div>
          ) : (
            <div className="border border-white/[0.07] rounded-xl bg-black/30 overflow-hidden shadow-inner">
              <div className="overflow-x-auto max-h-[380px] overflow-y-auto cadelyt-table-scroll">
                <table className="w-full text-left text-xs font-sans">
                  <thead className="sticky top-0 z-10 bg-[#0d0d10] border-b border-white/[0.08] shadow-sm">
                    <tr className="text-[10px] uppercase tracking-wider text-zinc-400">
                      <th className="py-2.5 px-4 font-medium">Asset</th>
                      <th className="py-2.5 px-4 font-medium text-right">Balance</th>
                      <th className="py-2.5 px-4 font-medium text-right">Price</th>
                      <th className="py-2.5 px-4 font-medium text-right">Value (USD)</th>
                      <th className="py-2.5 px-4 font-medium text-right">Security Audit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {/* Native SOL Row on Page 1 */}
                    {safePage === 1 && (!searchQuery.trim() || "solana sol".includes(searchQuery.toLowerCase())) && (
                      <tr className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <div className="w-7 h-7 rounded-full bg-white text-black flex items-center justify-center text-[10px] font-bold flex-shrink-0">
                              SOL
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-white flex items-center gap-1.5">
                                <span>Solana</span>
                                <span className="text-[10px] font-mono text-zinc-500 uppercase">Native</span>
                              </div>
                              <div className="text-[11px] font-mono text-zinc-500 truncate">SOL</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-white">
                          {formatCryptoAmount(snapshot.solBalance)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-zinc-300">
                          {snapshot.solPriceUsd ? `$${snapshot.solPriceUsd.toFixed(2)}` : "--"}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-white">
                          {formatUsd(snapshot.solValueUsd)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-white/[0.08] text-white border border-white/20">
                            <ShieldCheck className="w-3 h-3" />
                            Native L1
                          </span>
                        </td>
                      </tr>
                    )}

                    {/* Paginated SPL Tokens */}
                    {paginatedHoldings.map((token) => (
                      <tr
                        key={token.mint}
                        className={cn(
                          "hover:bg-white/[0.02] transition-colors",
                          token.isSpamDust && "opacity-60",
                        )}
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            {token.logoUrl ? (
                              <img
                                src={token.logoUrl}
                                alt={token.symbol || "Token"}
                                className="w-7 h-7 rounded-full bg-zinc-900 object-cover flex-shrink-0 border border-white/10"
                                onError={(e) => {
                                  (e.currentTarget as HTMLElement).style.display = "none";
                                }}
                              />
                            ) : (
                              <div className="w-7 h-7 rounded-full bg-white/[0.05] border border-white/10 flex items-center justify-center text-[10px] font-bold text-zinc-300 flex-shrink-0">
                                {(token.symbol || "SPL").slice(0, 3)}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="font-medium text-white flex items-center gap-1.5 truncate">
                                <span>{token.name || token.symbol || `Unlisted Asset (${shortMint(token.mint)})`}</span>
                                {token.symbol && (
                                  <span className="text-[10px] font-mono text-zinc-400 uppercase">
                                    ${token.symbol}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1 text-[10px] font-mono text-zinc-500">
                                <span>{shortMint(token.mint)}</span>
                                <a
                                  href={`https://solscan.io/token/${token.mint}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="hover:text-white transition-colors"
                                  title="View on Solscan"
                                >
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-4 text-right font-mono text-white">
                          {formatCryptoAmount(token.uiAmount)}
                        </td>

                        <td className="py-3 px-4 text-right font-mono text-zinc-400">
                          {token.priceUsd ? formatUsd(token.priceUsd) : "--"}
                        </td>

                        <td className="py-3 px-4 text-right font-mono font-medium text-white">
                          {token.valueUsd !== null ? (
                            <span className={cn(token.valueUsd >= 50 && "text-white font-semibold")}>
                              {formatUsd(token.valueUsd)}
                            </span>
                          ) : (
                            <span className="text-zinc-500">--</span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right">
                          {token.riskScore >= 60 ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-white text-black border border-white"
                              title={`Flagged high risk (Score: ${token.riskScore})`}
                            >
                              <AlertTriangle className="w-3 h-3" />
                              Rug Risk
                            </span>
                          ) : token.onChain?.mintAuthority ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-white/[0.08] text-zinc-200 border border-white/25"
                              title="Mint authority remains active (inflationary)"
                            >
                              <Flame className="w-3 h-3" />
                              Mintable
                            </span>
                          ) : token.onChain?.freezeAuthority ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-white/[0.06] text-zinc-300 border border-dashed border-white/25"
                              title="Freeze authority remains active"
                            >
                              Freezeable
                            </span>
                          ) : token.onChain ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/25" title="No critical rug indicators detected">
                              <ShieldCheck className="w-3 h-3 text-emerald-400" />
                              Clean
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono text-zinc-500 bg-white/[0.02] border border-white/[0.07]"
                              title="No active DEX liquidity pool detected"
                            >
                              Unlisted
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}

                    {/* Empty holdings on current filter */}
                    {holdings.length === 0 && (
                      <tr className="hover:bg-transparent">
                        <td colSpan={5} className="py-8 text-center text-xs text-zinc-500">
                          {searchQuery
                            ? "No additional token holdings match your search."
                            : "No other token holdings detected. Pure native SOL."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between px-4 py-2.5 border-t border-white/[0.06] bg-black/40 text-[11px] text-zinc-400">
                  <div>
                    Showing <span className="font-mono text-zinc-200">{(safePage - 1) * pageSize + 1}</span>–
                    <span className="font-mono text-zinc-200">{Math.min(safePage * pageSize, holdings.length)}</span> of{" "}
                    <span className="font-mono text-zinc-200">{holdings.length}</span> assets
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={safePage <= 1}
                      className="px-2.5 py-1 rounded-md border border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-30 disabled:pointer-events-none transition-colors flex items-center gap-1 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <span className="px-2 font-mono text-zinc-400">
                      {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safePage >= totalPages}
                      className="px-2.5 py-1 rounded-md border border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-30 disabled:pointer-events-none transition-colors flex items-center gap-1 cursor-pointer"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
