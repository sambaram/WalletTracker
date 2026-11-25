import { useState } from "react";
import {
  ArrowUpRight,
  Flame,
  Gem,
  Radio,
  Shield,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Waves,
} from "lucide-react";
import { TransactionForensicsDrawer } from "@/components/dashboard/TransactionForensicsDrawer";
import type { ActivityRow } from "@/lib/activity.functions";
import { shortAddress } from "@/lib/solana";
import { cn } from "@/lib/utils";

export type WhaleRadarItem = {
  id: "pnut-accumulator" | "sol-accumulator" | "smart-money";
  rank: string;
  title: string;
  eyebrow: string;
  address: string;
  stat: string;
  statLabel: string;
  detail: string;
  accessibleLabel: string;
  accent: "emerald" | "sky" | "amber";
  activity: ActivityRow;
};

function sampleActivity(input: {
  id: string;
  signature: string;
  slot: number;
  solDeltaLamports: string;
  feeLamports: number;
  classification: "swap" | "transfer";
  tokenMint: string;
  tokenAmountDelta: string;
  tokenDecimals: number;
  minutesAgo: number;
}): ActivityRow {
  const now = Date.now();
  return {
    id: input.id,
    signature: input.signature,
    slot: input.slot,
    block_time: new Date(now - input.minutesAgo * 60_000).toISOString(),
    status: "success",
    fee_lamports: input.feeLamports,
    classification: input.classification,
    token_deltas: [
      {
        mint: input.tokenMint,
        amountDelta: input.tokenAmountDelta,
        decimals: input.tokenDecimals,
        uiAmountDelta: Number(input.tokenAmountDelta) / 10 ** input.tokenDecimals,
      },
    ],
    created_at: new Date(now - input.minutesAgo * 60_000 + 500).toISOString(),
    involvement: "SIGNER_FEE_PAYER",
    is_signer: true,
    is_fee_payer: true,
    is_writable: true,
    sol_delta_lamports: input.solDeltaLamports,
    has_sol_balance_change: true,
    wallet_fee_lamports: input.feeLamports,
    transaction_fee_lamports: input.feeLamports,
  };
}

export const WHALE_RADAR_ITEMS: WhaleRadarItem[] = [
  {
    id: "pnut-accumulator",
    rank: "WHALE 01",
    title: "$PNUT Accumulator",
    eyebrow: "PNUT · HIGH-CONVICTION",
    address: "7n84gquK7kMcvAJdSmo4M3PqTFu8nJnvrP7AwFwAeu86",
    stat: "+$420k",
    statLabel: "PROFIT",
    detail: "Caught the first accumulation leg before the crowd.",
    accessibleLabel: "Whale 1: PNUT Accumulator (Profit +$420k)",
    accent: "emerald",
    activity: sampleActivity({
      id: "radar-pnut-latest",
      signature:
        "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
      slot: 348221104,
      solDeltaLamports: "-12050000000",
      feeLamports: 50_000,
      classification: "swap",
      tokenMint: "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump",
      tokenAmountDelta: "420000000000",
      tokenDecimals: 6,
      minutesAgo: 1,
    }),
  },
  {
    id: "sol-accumulator",
    rank: "WHALE 02",
    title: "$SOL Accumulator",
    eyebrow: "NATIVE SOL · TREASURY FLOW",
    address: "76yGJGQKY69K4ZaV5zVytn5wtCGYQje6x7baWxJm28QA",
    stat: "14,000 SOL",
    statLabel: "ACCUMULATED",
    detail: "Persistent spot accumulation with no visible exchange dump.",
    accessibleLabel: "Whale 2: SOL Accumulator (Balance 14,000 SOL)",
    accent: "sky",
    activity: sampleActivity({
      id: "radar-sol-latest",
      signature:
        "4K7R1bW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU1q2gGzBypQ37pVC5Z4u7RwhE5VERv8NMvzbJMEkV8xnrLkE",
      slot: 348219867,
      solDeltaLamports: "14000000000000",
      feeLamports: 12_500,
      classification: "swap",
      tokenMint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
      tokenAmountDelta: "14000000000",
      tokenDecimals: 6,
      minutesAgo: 4,
    }),
  },
  {
    id: "smart-money",
    rank: "WHALE 03",
    title: "Smart Money",
    eyebrow: "MULTI-PROTOCOL · CONSISTENT",
    address: "ASxBrscA8wwRGayKU5WKvQfFBndkNThqhHoJcmpQLaqr",
    stat: "85%",
    statLabel: "WIN RATE",
    detail: "Clean swap cadence with disciplined risk and invalidation.",
    accessibleLabel: "Whale 3: Smart Money (Win Rate 85%)",
    accent: "amber",
    activity: sampleActivity({
      id: "radar-smart-money-latest",
      signature:
        "3N7R1bW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU1q2gGzBypQ37pVC5Z4u7RwhE5VERv8NMvzbJMEkV8xnrLkE",
      slot: 348218442,
      solDeltaLamports: "85100000000",
      feeLamports: 18_250,
      classification: "swap",
      tokenMint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
      tokenAmountDelta: "85000000000",
      tokenDecimals: 6,
      minutesAgo: 8,
    }),
  },
];

const ACCENTS = {
  emerald: {
    icon: Flame,
    border: "hover:border-emerald-300/40",
    glow: "bg-emerald-300/10",
    text: "text-emerald-300",
    dot: "bg-emerald-300",
  },
  sky: {
    icon: Waves,
    border: "hover:border-sky-300/40",
    glow: "bg-sky-300/10",
    text: "text-sky-300",
    dot: "bg-sky-300",
  },
  amber: {
    icon: Gem,
    border: "hover:border-amber-300/40",
    glow: "bg-amber-300/10",
    text: "text-amber-300",
    dot: "bg-amber-300",
  },
} as const;

interface WhaleRadarProps {
  variant?: "landing" | "dashboard";
  isPro?: boolean | undefined;
}

export function WhaleRadar({ variant = "landing", isPro = false }: WhaleRadarProps) {
  const [selected, setSelected] = useState<WhaleRadarItem | null>(null);
  const isDashboard = variant === "dashboard";

  return (
    <section aria-labelledby="whale-radar-heading" className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-300">
            <Radio className="h-3.5 w-3.5 animate-pulse" />
            Live Whale Radar
          </div>
          <h2
            id="whale-radar-heading"
            className={cn(
              "mt-2 font-medium tracking-tight text-white",
              isDashboard ? "text-xl" : "text-2xl sm:text-3xl",
            )}
          >
            Follow conviction before it becomes consensus.
          </h2>
          <p className="mt-2 max-w-2xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
            Open any wallet&apos;s latest transaction in one click. No address lookup, no pasting —
            zero-noise MEV filtering, scammer &amp; address-poisoning detection, and 1-hop AML
            source-of-funds audits are built into every dossier.
          </p>
        </div>
        <div className="inline-flex shrink-0 items-center gap-2 text-[10px] font-medium uppercase tracking-[0.16em] text-zinc-500">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 shadow-[0_0_9px_rgba(110,231,183,0.8)]" />
          Curated mainnet dossiers
        </div>
      </div>

      <div className={cn("grid gap-3", isDashboard ? "md:grid-cols-3" : "md:grid-cols-3")}>
        {WHALE_RADAR_ITEMS.map((whale) => {
          const accent = ACCENTS[whale.accent];
          const Icon = accent.icon;
          return (
            <button
              key={whale.id}
              type="button"
              aria-label={`${whale.accessibleLabel}. Open live transaction stream.`}
              onClick={() => setSelected(whale)}
              className={cn(
                "group relative overflow-hidden rounded-2xl border border-white/[0.1] bg-black/55 p-4 text-left",
                "transition-all duration-300 hover:-translate-y-0.5 hover:bg-[#08090a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70",
                accent.border,
              )}
            >
              <div
                className={cn(
                  "pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full blur-3xl transition-opacity duration-300 group-hover:opacity-100",
                  accent.glow,
                )}
              />
              <span className="sr-only">{whale.accessibleLabel}</span>
              <div className="relative flex items-center justify-between">
                <span className="font-mono text-[9px] font-semibold tracking-[0.18em] text-zinc-500">
                  {whale.rank}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.025] px-2 py-1 text-[8px] font-semibold uppercase tracking-[0.13em] text-zinc-400">
                  <span className={cn("h-1.5 w-1.5 animate-pulse rounded-full", accent.dot)} />
                  Live
                </span>
              </div>

              <div className="relative mt-7 flex items-start gap-3">
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.04]",
                    accent.text,
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-[9px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                    {whale.eyebrow}
                  </div>
                  <div className="mt-1 truncate text-sm font-semibold tracking-tight text-white">
                    {whale.title}
                  </div>
                </div>
              </div>

              <div className="relative mt-7 flex items-end justify-between gap-4">
                <div>
                  <div className="font-mono text-2xl font-semibold tracking-tight text-white">
                    {whale.stat}
                  </div>
                  <div
                    className={cn("mt-0.5 text-[9px] font-semibold tracking-[0.16em]", accent.text)}
                  >
                    {whale.statLabel}
                  </div>
                </div>
                <ArrowUpRight className="mb-1 h-4 w-4 text-zinc-600 transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-white" />
              </div>

              <p className="relative mt-4 line-clamp-2 text-[11px] leading-relaxed text-zinc-500">
                {whale.detail}
              </p>

              <div className="relative mt-4 flex items-center justify-between border-t border-white/[0.07] pt-3">
                <span className="font-mono text-[9px] text-zinc-600">
                  {shortAddress(whale.address, 5)}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 text-[9px] font-semibold",
                    accent.text,
                  )}
                >
                  <ShieldCheck className="h-3 w-3" />
                  Threat screened
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[10px] text-zinc-500">
        <span className="inline-flex items-center gap-1.5">
          <TrendingUp className="h-3 w-3 text-zinc-400" />
          Real-time whale wallet tracking
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Shield className="h-3 w-3 text-zinc-400" />
          Zero-noise MEV filtering
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Sparkles className="h-3 w-3 text-zinc-400" />
          1-hop AML source-of-funds audit
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="h-3 w-3 text-zinc-400" />
          Scammer &amp; address-poisoning detection · verify live chain state before trading
        </span>
      </div>

      <TransactionForensicsDrawer
        row={selected?.activity ?? null}
        isOpen={Boolean(selected)}
        onClose={() => setSelected(null)}
        walletAddress={selected?.address ?? ""}
        isPro={isPro}
      />
    </section>
  );
}
