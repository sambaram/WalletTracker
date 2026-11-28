import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  Clipboard,
  Copy,
  Loader2,
  Radar,
  Search,
  Sparkles,
  Wallet,
} from "lucide-react";
import { getTokenHolders, type TokenRadarResponse } from "@/lib/token-holders.functions";
import { isValidSolanaAddress, shortAddress } from "@/lib/solana";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const DEBOUNCE_MS = 450;

function trimZeros(value: string): string {
  return value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** Compact token amount: 1.24B, 213.9K, 0.00042. */
function formatTokenAmount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000_000) return `${trimZeros((value / 1_000_000_000).toFixed(2))}B`;
  if (value >= 1_000_000) return `${trimZeros((value / 1_000_000).toFixed(2))}M`;
  if (value >= 10_000) return `${trimZeros((value / 1_000).toFixed(1))}K`;
  if (value >= 1) return trimZeros(value.toFixed(2));
  if (value < 0.0001) return "<0.0001";
  return trimZeros(value.toPrecision(3));
}

function formatUsd(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  if (value >= 1_000_000) return `$${trimZeros((value / 1_000_000).toFixed(2))}M`;
  if (value >= 1_000) return `$${Math.round(value).toLocaleString("en-US")}`;
  if (value >= 1) return `$${value.toFixed(2)}`;
  return `$${value.toPrecision(2)}`;
}

function kindLabel(kind: "pool" | "entity" | "wallet"): string | null {
  if (kind === "pool") return "POOL";
  if (kind === "entity") return "ENTITY";
  return null;
}

export type TokenRadarCardProps = {
  /** Adds the holder to the user's watchlist; omitted when unavailable. */
  onTrackWallet?: ((address: string, label?: string) => Promise<void> | void) | undefined;
  className?: string | undefined;
};

/**
 * Token Radar — paste a mint, instantly see the wallets holding it.
 *
 * Lookup is debounced and cached server-side (60s per mint), so typing never
 * floods the RPC. Results are the top on-chain token accounts (max 20); a row is
 * labelled POOL when the owner is a known AMM authority rather than a person.
 */
export function TokenRadarCard({ onTrackWallet, className }: TokenRadarCardProps) {
  const [input, setInput] = useState("");
  const [debounced, setDebounced] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [tracking, setTracking] = useState<Record<string, "pending" | "done" | "error">>({});

  const fetchHolders = useServerFn(getTokenHolders);

  // Instant-on-paste, debounced-while-typing.
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(input.trim()), DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [input]);

  const mint = debounced;
  const isMintValid = isValidSolanaAddress(mint);

  const query = useQuery<TokenRadarResponse>({
    queryKey: ["token-radar", mint],
    queryFn: async () => fetchHolders({ data: { mint } }),
    enabled: isMintValid,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const data = query.data;
  const snapshot = data?.ok ? data.snapshot : null;
  const market = data?.ok ? data.market : null;
  const errorMessage = data && !data.ok ? data.error : null;

  const header = useMemo(() => {
    const symbol = market?.symbol?.trim();
    if (symbol) return `$${symbol}`;
    return snapshot ? shortAddress(snapshot.mint, 4) : "";
  }, [market?.symbol, snapshot]);

  async function handleCopy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      setTimeout(() => setCopied((current) => (current === value ? null : current)), 1_500);
    } catch {
      // Clipboard permission denied: the address is still visible on screen.
    }
  }

  async function handleTrack(owner: string, label: string | null) {
    if (!onTrackWallet) return;
    setTracking((prev) => ({ ...prev, [owner]: "pending" }));
    try {
      await onTrackWallet(owner, label ?? undefined);
      setTracking((prev) => ({ ...prev, [owner]: "done" }));
    } catch {
      setTracking((prev) => ({ ...prev, [owner]: "error" }));
    }
  }

  return (
    <section
      className={cn(
        "rounded-3xl border border-white/[0.08] bg-zinc-950/70 p-5 sm:p-6 text-white backdrop-blur-xl",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.14] bg-white/[0.06]">
            <Radar className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight">Token Radar</h2>
            <p className="mt-0.5 max-w-md text-[11px] font-sans leading-relaxed text-zinc-400">
              Paste a token contract address to resolve the wallets holding it. Top 20 on-chain
              token accounts, pool vaults labelled separately.
            </p>
          </div>
        </div>
        <span className="rounded-full border border-white/[0.12] bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-sans uppercase tracking-widest text-zinc-300">
          On-chain
        </span>
      </div>

      <div className="mt-4">
        <label htmlFor="token-radar-mint" className="sr-only">
          Token contract address
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            id="token-radar-mint"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onPaste={(event) => {
              // Paste is a complete address: skip the debounce and resolve it now.
              const pasted = event.clipboardData?.getData("text") ?? "";
              const candidate = pasted.trim();
              if (isValidSolanaAddress(candidate)) {
                event.preventDefault();
                setInput(candidate);
                setDebounced(candidate);
              }
            }}
            placeholder="Token mint address (e.g. DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263)"
            spellCheck={false}
            autoComplete="off"
            className="h-11 w-full rounded-xl border border-white/[0.1] bg-black/50 pl-9 pr-24 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
          />
          <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
            {query.isFetching && <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-400" />}
            {input && (
              <button
                type="button"
                onClick={() => {
                  setInput("");
                  setDebounced("");
                }}
                className="rounded-lg px-2 py-1 text-[10px] font-sans text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
              >
                Clear
              </button>
            )}
          </div>
        </div>
        {input.trim() !== "" && !isMintValid && (
          <p className="mt-1.5 text-[11px] font-sans text-zinc-500">
            Keep typing — a Solana mint is 32–44 base58 characters.
          </p>
        )}
      </div>

      {!mint && (
        <div className="mt-6 flex items-center gap-2 rounded-xl border border-dashed border-white/[0.08] px-4 py-6 text-[11px] font-sans text-zinc-500">
          <Sparkles className="h-3.5 w-3.5" />
          Results appear as soon as a valid mint is entered.
        </div>
      )}

      {mint && query.isLoading && (
        <div className="mt-6 space-y-2">
          {[0, 1, 2].map((row) => (
            <div key={row} className="h-12 animate-pulse rounded-xl bg-white/[0.04]" />
          ))}
        </div>
      )}

      {errorMessage && (
        <div className="mt-6 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.08] px-3.5 py-3 text-[11px] font-sans text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {snapshot && (
        <div className="mt-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-semibold text-white">{header}</span>
                <span className="font-mono text-[10px] text-zinc-500">
                  {shortAddress(snapshot.mint, 4)}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] font-sans text-zinc-500">
                {formatUsd(market?.priceUsd) && <span>Price {formatUsd(market?.priceUsd)}</span>}
                {formatUsd(market?.marketCapUsd) && (
                  <span>MC {formatUsd(market?.marketCapUsd)}</span>
                )}
                {snapshot.supplyUi !== null && (
                  <span>Supply {formatTokenAmount(snapshot.supplyUi)}</span>
                )}
              </div>
            </div>
            <span className="rounded-full border border-white/[0.12] bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-sans text-zinc-300">
              {snapshot.holders.length} holders
            </span>
          </div>

          {snapshot.partial && (
            <p className="flex items-start gap-1.5 text-[10px] font-sans text-amber-200/90">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              Some token accounts could not be resolved to an owner; those rows are shown without a
              wallet.
            </p>
          )}

          <ol className="space-y-1.5">
            {snapshot.holders.map((holder, index) => {
              const badge = kindLabel(holder.kind);
              const owner = holder.owner;
              const ownerLabel = owner ? shortAddress(owner, 4) : "unresolved";
              const trackState = owner ? tracking[owner] : undefined;
              return (
                <li
                  key={holder.tokenAccount}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-black/40 px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="w-4 shrink-0 text-right font-mono text-[10px] text-zinc-600">
                      {index + 1}
                    </span>
                    <Wallet className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-mono text-[11px] text-zinc-100">
                          {ownerLabel}
                        </span>
                        {badge && (
                          <span className="rounded border border-white/[0.14] bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-sans uppercase tracking-wider text-zinc-300">
                            {badge}
                          </span>
                        )}
                        {holder.label && (
                          <span className="truncate text-[10px] font-sans text-zinc-400">
                            {holder.label}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[10px] font-sans text-zinc-500">
                        <span className="font-mono text-zinc-300">
                          {formatTokenAmount(holder.uiAmount)}
                        </span>
                        {holder.pctOfSupply !== null && (
                          <span>
                            · {holder.pctOfSupply.toFixed(holder.pctOfSupply < 1 ? 2 : 1)}%
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    {owner && (
                      <button
                        type="button"
                        onClick={() => void handleCopy(owner)}
                        title="Copy wallet address"
                        className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        {copied === owner ? (
                          <Clipboard className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                    {owner && holder.kind === "wallet" && onTrackWallet && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={trackState === "pending" || trackState === "done"}
                        onClick={() => void handleTrack(owner, holder.label)}
                        className="h-7 rounded-full border-white/15 bg-transparent px-3 text-[10px] font-semibold text-white hover:bg-white/5 disabled:opacity-60"
                      >
                        {trackState === "pending"
                          ? "Adding…"
                          : trackState === "done"
                            ? "Tracked"
                            : trackState === "error"
                              ? "Retry"
                              : "Track"}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>

          <p className="text-[10px] font-sans leading-relaxed text-zinc-600">
            Amounts and supply shares are read directly from the mint's on-chain token accounts.
            This is a top-20 leaderboard, not the complete holder set, and it is not financial
            advice.
          </p>
        </div>
      )}
    </section>
  );
}
