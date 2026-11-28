import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { ArrowRight, ExternalLink, RefreshCw, ShieldCheck, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";
import { Reveal } from "@/components/site/Reveal";
import { supabase } from "@/integrations/supabase/client";
import { CURATED_WHALE_WALLETS } from "@/lib/curated-wallets";
import { calculateWallet7DayMetrics } from "@/lib/wallet-leaderboard-algo";
import { loadCuratedSmartMoneyFeed, type SmartMoneyRpcClient } from "@/lib/smart-money-feed";
import { explorerAccountUrl, shortAddress } from "@/lib/solana";

export const Route = createFileRoute("/smart-money")({
  head: () => ({
    meta: [
      { title: "Smart Money — Live 7-Day Leaderboard — CADELYT" },
      {
        name: "description",
        content:
          "Live smart money leaderboard: realized 7-day win rate and PnL for curated Solana wallets, computed from verified on-chain swaps.",
      },
      { property: "og:title", content: "Smart Money — Live 7-Day Leaderboard — CADELYT" },
      {
        property: "og:description",
        content: "Live, evidence-based 7-day ranking of curated Solana smart-money wallets.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

const metrics = [
  "Realized round-trip PnL with cost basis from the wallet's own buys",
  "Win rate on positions that actually closed in the rolling 7-day window",
  "7-day traded volume and swap count",
  "Open positions, excluded from realized PnL",
  "Best and latest closed trades",
  "Sample size — a wallet with no closed trade is never ranked as a winner",
];

const evidenceRules = [
  [
    "Observed on-chain",
    "Every number is computed from stored, verified Solana swaps inside the rolling 7-day window.",
  ],
  [
    "Realized only",
    "PnL is realized round-trip PnL. Positions that are still open are excluded rather than marked to market.",
  ],
  [
    "Sample-aware",
    "A 100% win rate on two trades is shown next to those two trades. Small samples are not alpha.",
  ],
  [
    "Not a prediction",
    "A rank describes what closed in the past week. It is not a forecast, a fund, or a claim about who owns the wallet.",
  ],
] as const;

function formatSignedSol(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) < 0.0001) return "0";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
}

function Page() {
  const feedQuery = useQuery({
    queryKey: ["curated-smart-money-feed"],
    queryFn: async () => {
      return loadCuratedSmartMoneyFeed(
        supabase as unknown as SmartMoneyRpcClient,
        CURATED_WHALE_WALLETS.map((wallet) => wallet.address),
      );
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const cards = useMemo(
    () =>
      CURATED_WHALE_WALLETS.map((wallet) => {
        const rows = feedQuery.data?.activityByAddress.get(wallet.address) ?? [];
        return {
          wallet,
          metrics: calculateWallet7DayMetrics(rows, wallet.address, wallet.label),
        };
      }),
    [feedQuery.data],
  );

  const updatedAt = feedQuery.dataUpdatedAt
    ? new Date(feedQuery.dataUpdatedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;
  const hasFeedError = feedQuery.isError || Boolean(feedQuery.error);
  const hasAnyActivity = cards.some(
    ({ metrics: walletMetrics }) => walletMetrics.activityCount > 0,
  );
  const isLegacyPreview = feedQuery.data?.source === "legacy";
  const hasPartialWallets = (feedQuery.data?.partialAddresses.size ?? 0) > 0;
  const isLimitedPreview = isLegacyPreview || hasPartialWallets;
  const statusLabel = hasFeedError
    ? "Feed unavailable"
    : feedQuery.isLoading
      ? "Loading verified activity"
      : hasPartialWallets
        ? "Live · some wallets hit the activity cap"
        : isLegacyPreview
          ? "Limited preview · compact 7-day feed not deployed"
          : hasAnyActivity
            ? "Live · verified stored activity"
            : "Awaiting synced activity";

  return (
    <MarketingLayout>
      <PageIntro
        eyebrow={
          hasFeedError
            ? "Smart Money · Feed unavailable"
            : isLimitedPreview
              ? "Smart Money · Limited preview"
              : "Smart Money · Evidence first"
        }
        title="Skill is a claim. We look for evidence."
      >
        The 7-Day Smart Money Leaderboard ranks wallets by realized round-trip results computed from
        verified on-chain swaps — across your dashboard, and across the curated public catalog
        below. Missing evidence is excluded, never converted into a win.
      </PageIntro>

      <section className="border-b border-border/40 bg-zinc-950/60 px-6 py-4">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs font-mono text-zinc-400">
          <span className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                hasFeedError
                  ? "bg-rose-400"
                  : isLimitedPreview
                    ? "bg-amber-400"
                    : "bg-emerald-400 animate-pulse"
              }`}
            />
            <span>Status: {statusLabel}</span>
          </span>
          <span className="flex items-center gap-3 text-zinc-500">
            <span>
              Curated public catalog · your private watchlist is never published
              {updatedAt ? ` · updated ${updatedAt}` : ""}
            </span>
            <button
              type="button"
              onClick={() => void feedQuery.refetch()}
              disabled={feedQuery.isFetching}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1 text-[11px] text-zinc-300 transition-colors hover:border-white/25 hover:text-white disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${feedQuery.isFetching ? "animate-spin" : ""}`} />
              {feedQuery.isFetching ? "Refreshing" : "Refresh"}
            </button>
          </span>
        </div>
      </section>

      <section className="bg-ink text-ink-foreground">
        <div className="mx-auto max-w-7xl px-6 py-20">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-300">
                <Trophy className="h-3.5 w-3.5" />
                Curated Smart Money ·{" "}
                {isLimitedPreview ? "Limited 7-day preview" : "Realized 7-day metrics"}
              </div>
              <h2 className="mt-3 text-3xl font-semibold">
                The public catalog, scored by what actually closed.
              </h2>
              <p className="mt-3 max-w-2xl text-sm text-ink-muted">
                Curated from a public repeat-winner set and refreshed from stored mainnet activity.
                A quiet wallet is labelled quiet — never promoted to fill a leaderboard.
              </p>
            </div>
            <Button asChild size="lg" className="press shrink-0">
              <Link to="/dashboard" search={{ tab: "leaderboard" }}>
                Open the live leaderboard
                <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </div>

          {hasPartialWallets && !feedQuery.isError && (
            <div className="mt-6 rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 text-xs text-amber-100">
              {feedQuery.data?.partialAddresses.size} curated wallet
              {(feedQuery.data?.partialAddresses.size ?? 0) === 1 ? "" : "s"} reached the
              1,000-event cap inside the 7-day window. Their cards are a verified sample, not a
              complete week.
            </div>
          )}

          {isLegacyPreview && !feedQuery.isError && (
            <div className="mt-6 rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 text-xs text-amber-100">
              The compact 7-day feed is not deployed on this backend yet. These cards use the newest{" "}
              {feedQuery.data?.rowsRead ?? 0} stored events available from the limited catalog RPC,
              so a sell without its buy in that slice is excluded rather than counted as profit.
            </div>
          )}

          {feedQuery.isError ? (
            <div className="mt-10 rounded-2xl border border-rose-500/25 bg-rose-500/[0.06] p-10 text-center">
              <ShieldCheck className="mx-auto h-7 w-7 text-rose-300" />
              <h3 className="mt-3 text-sm font-semibold">Curated feed unavailable</h3>
              <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
                The public catalog could not be loaded right now. If this persists, the catalog
                migration or scheduled activity sync still needs attention.
              </p>
              <Button
                size="sm"
                onClick={() => void feedQuery.refetch()}
                className="mt-5 h-9 rounded-full text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                Try again
              </Button>
            </div>
          ) : feedQuery.isLoading ? (
            <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {CURATED_WHALE_WALLETS.map((wallet) => (
                <div
                  key={wallet.address}
                  className="h-64 animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.02]"
                />
              ))}
            </div>
          ) : (
            <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {cards.map(({ wallet, metrics: walletMetrics }) => {
                const hasClosed = walletMetrics.totalTrades > 0;
                const hasActivity = walletMetrics.activityCount > 0;
                return (
                  <article
                    key={wallet.address}
                    className="flex flex-col rounded-2xl border border-ink-border bg-black/40 p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-amber-300">
                        <Trophy className="h-3.5 w-3.5" />
                        Curated #{wallet.displayRank}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wider ${
                          hasActivity
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : "border-white/10 bg-white/[0.03] text-zinc-500"
                        }`}
                      >
                        {hasActivity ? "Live" : "No 7D activity"}
                      </span>
                    </div>

                    <h3 className="mt-3 text-lg font-medium">{wallet.label}</h3>
                    <a
                      href={explorerAccountUrl(wallet.address)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex w-fit items-center gap-1.5 font-mono text-xs text-zinc-400 transition-colors hover:text-white"
                    >
                      {shortAddress(wallet.address, 6)}
                      <ExternalLink className="h-3 w-3" />
                    </a>

                    <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4">
                      <div>
                        <dt className="text-[10px] uppercase tracking-wider text-zinc-500">
                          7D Win rate
                        </dt>
                        <dd
                          className={`mt-1 font-mono text-xl font-semibold ${
                            hasClosed ? "text-emerald-300" : "text-zinc-500"
                          }`}
                        >
                          {hasClosed ? `${walletMetrics.winRate}%` : "—"}
                        </dd>
                        {hasClosed && (
                          <p className="text-[10px] text-zinc-500">
                            {walletMetrics.winsCount}W · {walletMetrics.lossesCount}L
                          </p>
                        )}
                      </div>
                      <div>
                        <dt className="text-[10px] uppercase tracking-wider text-zinc-500">
                          7D Realized PnL
                        </dt>
                        <dd
                          className={`mt-1 font-mono text-xl font-semibold ${
                            hasClosed
                              ? walletMetrics.totalProfitSol > 0
                                ? "text-emerald-300"
                                : walletMetrics.totalProfitSol < 0
                                  ? "text-rose-300"
                                  : "text-zinc-300"
                              : "text-zinc-500"
                          }`}
                        >
                          {hasClosed ? `${formatSignedSol(walletMetrics.totalProfitSol)} SOL` : "—"}
                        </dd>
                        {!hasClosed && hasActivity && (
                          <p className="text-[10px] text-zinc-500">Open positions only</p>
                        )}
                      </div>
                      <div>
                        <dt className="text-[10px] uppercase tracking-wider text-zinc-500">
                          7D Volume
                        </dt>
                        <dd className="mt-1 font-mono text-sm text-zinc-300">
                          {(walletMetrics.volumeSol ?? 0).toFixed(2)} SOL
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] uppercase tracking-wider text-zinc-500">
                          7D Actions
                        </dt>
                        <dd className="mt-1 font-mono text-sm text-zinc-300">
                          {(walletMetrics.buyCount ?? 0) + (walletMetrics.sellCount ?? 0)}
                        </dd>
                        {(walletMetrics.unpricedSellCount ?? 0) > 0 && (
                          <p className="text-[10px] text-amber-300/80">
                            {walletMetrics.unpricedSellCount} unpriced sell excluded
                          </p>
                        )}
                      </div>
                    </dl>

                    {walletMetrics.bestTrade && (
                      <p className="mt-4 border-t border-ink-border pt-3 text-[11px] text-zinc-400">
                        Best trade{" "}
                        <span className="font-mono text-emerald-300">
                          {formatSignedSol(walletMetrics.bestTrade.profitSol)} SOL
                        </span>{" "}
                        ({walletMetrics.bestTrade.symbol})
                      </p>
                    )}
                    {!hasActivity && (
                      <p className="mt-4 border-t border-ink-border pt-3 text-[11px] text-zinc-500">
                        No stored swaps in the last 7 days. A quiet wallet is not labelled a winner
                        or a loser.
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="mx-auto grid max-w-7xl gap-14 px-6 py-24 md:grid-cols-2">
        <Reveal>
          <h2 className="text-3xl font-semibold">What the live leaderboard measures</h2>
          <ul className="mt-8 divide-y divide-border border-y border-border">
            {metrics.map((metric) => (
              <li key={metric} className="py-3.5 text-sm">
                {metric}
              </li>
            ))}
          </ul>
        </Reveal>
        <Reveal delay={100}>
          <h2 className="text-3xl font-semibold">How to read a rank</h2>
          <div className="mt-8 space-y-6">
            {evidenceRules.map(([title, description]) => (
              <div key={title}>
                <div className="font-medium">{title}</div>
                <p className="mt-1 text-sm text-muted-foreground">{description}</p>
              </div>
            ))}
          </div>
        </Reveal>
      </section>

      <section className="mx-auto max-w-3xl px-6 pb-28 text-center text-muted-foreground">
        <Reveal>
          <p>
            The dashboard leaderboard ranks wallets tracked across CADELYT over a rolling 7-day
            window; the catalog above is the public, curated slice. Your private watchlist, labels
            and notes are never published. PnL uses complete realized round trips only, so a sell
            without observed cost basis is excluded and a wallet with no closed trade is never
            presented as a winner. No rank is a prediction.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Button asChild size="lg" className="press">
              <Link to="/dashboard" search={{ tab: "leaderboard" }}>
                Open the live leaderboard
                <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="press">
              <Link to="/auth" search={{ mode: "signup" }}>
                Track your first wallet
              </Link>
            </Button>
          </div>
        </Reveal>
      </section>
    </MarketingLayout>
  );
}
