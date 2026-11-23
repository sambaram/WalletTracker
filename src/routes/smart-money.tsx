import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, Bot, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { MarketingLayout } from "@/components/site/MarketingLayout";
import { SmartMoneyLeaderboard } from "@/components/site/SmartMoneyLeaderboard";
import { PricingTable } from "@/components/site/PricingTable";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/smart-money")({
  head: () => ({
    meta: [
      { title: "Smart Money Leaderboard — CADELYT" },
      {
        name: "description",
        content:
          "Track the top 0.1% of Solana traders, their 7-day realized PnL, win rates, top tokens, and latest high-conviction activity.",
      },
      { property: "og:title", content: "Smart Money Leaderboard — CADELYT" },
      {
        property: "og:description",
        content:
          "Follow the highest win-rate Solana wallets and receive sub-second Telegram alerts.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SmartMoneyPage,
});

const proofPoints = [
  { value: "20", label: "Ranked operators" },
  { value: "7D", label: "Realized window" },
  { value: "<1s", label: "Telegram signal" },
  { value: "0%", label: "Pro platform fee" },
];

function SmartMoneyPage() {
  return (
    <MarketingLayout>
      <section className="relative overflow-hidden border-b border-white/[0.07]">
        <div className="pointer-events-none absolute left-1/2 top-[-28rem] h-[52rem] w-[52rem] -translate-x-1/2 rounded-full bg-[#34d399]/[0.075] blur-[150px]" />
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.025)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.025)_1px,transparent_1px)] bg-[size:72px_72px] [mask-image:linear-gradient(to_bottom,black,transparent_78%)]" />

        <div className="relative mx-auto max-w-7xl px-6 pb-20 pt-24 md:px-12 md:pb-28 md:pt-32">
          <div className="max-w-5xl">
            <div className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.24em] text-[#34d399]">
              <Sparkles className="h-3.5 w-3.5" />
              Solana smart money terminal
            </div>
            <h1 className="mt-6 max-w-5xl text-4xl font-medium leading-[0.96] tracking-[-0.045em] text-white sm:text-6xl md:text-7xl">
              TRACK THE TOP 0.1% OF SOLANA TRADERS IN REAL TIME.
            </h1>
            <p className="mt-7 max-w-2xl text-sm font-light leading-7 text-zinc-400 sm:text-base">
              Instant sub-second Telegram alerts when the highest-win-rate wallets buy. 0% platform
              fees for Pro members.
            </p>

            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <Button
                asChild
                className="h-12 rounded-full bg-[#f4f4f5] px-7 text-xs font-semibold text-black hover:bg-[#d4d4d8]"
              >
                <Link to="/dashboard">
                  Launch Terminal
                  <ArrowUpRight className="h-4 w-4" />
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                className="h-12 rounded-full border-white/[0.15] bg-transparent px-7 text-xs font-medium text-white hover:bg-[rgba(255,255,255,0.06)]"
              >
                <a href="https://t.me/cadelyt_bot" target="_blank" rel="noopener noreferrer">
                  <Bot className="h-4 w-4 text-[#34d399]" />
                  Join Telegram Bot
                </a>
              </Button>
            </div>
          </div>

          <div className="mt-16 grid grid-cols-2 overflow-hidden rounded-[22px] border border-white/[0.09] bg-[rgba(255,255,255,0.018)] md:grid-cols-4">
            {proofPoints.map((point, index) => (
              <div
                key={point.label}
                className={`px-5 py-5 md:px-6 ${index > 0 ? "border-l border-white/[0.07]" : ""} ${index >= 2 ? "border-t border-white/[0.07] md:border-t-0" : ""}`}
              >
                <div className="font-mono text-2xl font-medium tabular-nums text-white">
                  {point.value}
                </div>
                <div className="mt-1 text-[9px] uppercase tracking-[0.16em] text-zinc-500">
                  {point.label}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-6 py-16 md:px-12 md:py-24">
        <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <div className="text-[10px] uppercase tracking-[0.2em] text-zinc-500">
              Leaderboard / 7D
            </div>
            <h2 className="mt-2 text-3xl font-medium tracking-tight text-white">
              Follow the wallets already winning.
            </h2>
          </div>
          <div className="flex items-center gap-2 text-[10px] text-zinc-500">
            <ShieldCheck className="h-3.5 w-3.5 text-[#34d399]" />
            Server-verified wallet limits. Non-custodial execution.
          </div>
        </div>
        <SmartMoneyLeaderboard />
      </section>

      <section className="border-t border-white/[0.07] bg-[#030303]">
        <div className="mx-auto max-w-7xl px-6 py-16 md:px-12 md:py-24">
          <div className="mb-9 flex flex-col justify-between gap-5 md:flex-row md:items-end">
            <div>
              <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-[#34d399]">
                <Zap className="h-3.5 w-3.5" />
                Upgrade the signal
              </div>
              <h2 className="mt-3 text-3xl font-medium tracking-tight text-white">
                Track more. Pay zero platform fees.
              </h2>
            </div>
            <p className="max-w-md text-xs leading-relaxed text-zinc-500">
              Pro Pilot unlocks 25 wallet targets, priority Telegram dispatch, and 0% Jupiter
              execution fees. Pro will never be charged the Free-tier platform fee.
            </p>
          </div>
          <PricingTable />
        </div>
      </section>

      <div className="border-t border-white/[0.06] px-6 py-6 text-center text-[10px] leading-relaxed text-zinc-600">
        Smart Money rankings are research signals, not financial advice. Past performance does not
        guarantee future returns.
      </div>
    </MarketingLayout>
  );
}
