import React, { useState } from "react";
import {
  Copy,
  Check,
  Filter,
  ScanSearch,
  Send,
  Share2,
  ShieldCheck,
  Signal,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";

interface ReferralEarningsViewProps {
  userWalletAddress?: string | null | undefined;
  userId?: string | null | undefined;
}

const PRO_TRACKER_BENEFITS = [
  {
    icon: Signal,
    title: "Dedicated QuickNode Pro Stream",
    description:
      "An isolated high-throughput RPC and WSS logsSubscribe lane for every tracked wallet, with no shared free-tier queueing.",
    tag: "Infrastructure",
  },
  {
    icon: ScanSearch,
    title: "1-Hop Scammer / AML Scanner",
    description:
      "OFAC SDN seed, live US Treasury feed, Scorechain Layer 2, and upstream funder / co-signer tracing on any Solana address.",
    tag: "Compliance",
  },
  {
    icon: Filter,
    title: "Zero-Noise Filters",
    description:
      "Observed-only MEV routing and micro-SOL dusting are removed before alerts are dispatched, keeping telemetry signal-first.",
    tag: "Signal Quality",
  },
  {
    icon: Send,
    title: "Priority Telegram Telemetry",
    description:
      "Wallet-tracking alerts are queued ahead of standard traffic with the same sub-340ms delivery pipeline.",
    tag: "Delivery",
  },
] as const;

export function ReferralEarningsView({ userWalletAddress, userId }: ReferralEarningsViewProps) {
  const [copiedTg, setCopiedTg] = useState(false);
  const [copiedWeb, setCopiedWeb] = useState(false);

  // Fallback identifier for link generation
  const refCode = userWalletAddress || userId || "trader";
  const tgBotLink = `https://t.me/cadelyt_bot?start=ref_${refCode}`;
  const webLink =
    typeof window !== "undefined"
      ? `${window.location.origin}/dashboard?ref=${refCode}`
      : `https://cadelyt.com/dashboard?ref=${refCode}`;

  const copyTg = () => {
    navigator.clipboard.writeText(tgBotLink);
    setCopiedTg(true);
    setTimeout(() => setCopiedTg(false), 2000);
  };

  const copyWeb = () => {
    navigator.clipboard.writeText(webLink);
    setCopiedWeb(true);
    setTimeout(() => setCopiedWeb(false), 2000);
  };

  return (
    <div className="space-y-10 max-w-5xl">
      {/* Editorial Header */}
      <div className="border-b border-white/[0.08] pb-8">
        <div className="flex items-center gap-2 mb-3">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
          <span className="text-[10px] font-sans uppercase tracking-[0.2em] font-bold text-emerald-400">
            TRACKER NETWORK // PRO ACCESS
          </span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white font-display">
          <span>Referral &amp;</span>{" "}
          <span className="editorial-serif italic font-light text-zinc-200">Pro Tracker</span>{" "}
          <span>Access.</span>
        </h1>
        <p className="text-zinc-200 text-sm mt-3 max-w-2xl leading-relaxed font-normal">
          Share your surveillance link with fellow capital allocators and wallet-tracking
          communities. This program is built around tracking intelligence — not trade execution or
          swap-fee rebates.
        </p>
      </div>

      {/* Shareable Links Grid - Frosted Glass Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Telegram Bot Link */}
        <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 space-y-3 shadow-[0_8px_30px_rgba(0,0,0,0.5)]">
          <div className="flex items-center justify-between text-xs">
            <span className="text-white font-medium flex items-center gap-2 drop-shadow-sm">
              <Share2 className="h-3.5 w-3.5 text-zinc-300" />
              Telegram Bot Direct Link
            </span>
            <span className="text-[10px] font-mono text-zinc-400 border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 rounded-full uppercase tracking-wider">
              Priority Alerts
            </span>
          </div>
          <p className="text-zinc-400 text-xs">
            Opens the CADELYT Bot in Telegram with wallet-tracking alerts ready to configure.
          </p>
          <div className="flex items-center gap-2 pt-1">
            <input
              readOnly
              value={tgBotLink}
              aria-label="Telegram referral link"
              className="flex-1 bg-white/[0.03] border border-white/[0.12] rounded-xl px-3 py-2 text-xs font-mono text-zinc-200 focus:outline-none backdrop-blur-md"
            />
            <Button
              size="sm"
              onClick={copyTg}
              className="h-9 px-4 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold shadow-[0_4px_16px_rgba(255,255,255,0.25)] transition-all cursor-pointer"
            >
              {copiedTg ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>

        {/* Web Dashboard Link */}
        <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-xl p-5 space-y-3 shadow-[0_8px_30px_rgba(0,0,0,0.5)]">
          <div className="flex items-center justify-between text-xs">
            <span className="text-white font-medium flex items-center gap-2 drop-shadow-sm">
              <Users className="h-3.5 w-3.5 text-zinc-300" />
              Web Terminal Link
            </span>
            <span className="text-[10px] font-mono text-zinc-400 border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 rounded-full uppercase tracking-wider">
              Full Forensics
            </span>
          </div>
          <p className="text-zinc-400 text-xs">
            Directs referees to the CADELYT web terminal for real-time wallet tracking and AML
            screening.
          </p>
          <div className="flex items-center gap-2 pt-1">
            <input
              readOnly
              value={webLink}
              aria-label="Web referral link"
              className="flex-1 bg-white/[0.03] border border-white/[0.12] rounded-xl px-3 py-2 text-xs font-mono text-zinc-200 focus:outline-none backdrop-blur-md"
            />
            <Button
              size="sm"
              onClick={copyWeb}
              className="h-9 px-4 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold shadow-[0_4px_16px_rgba(255,255,255,0.25)] transition-all cursor-pointer"
            >
              {copiedWeb ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      </div>

      {/* Pro Tracker Benefits */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-2xl p-6 sm:p-8 space-y-6 shadow-[0_10px_35px_rgba(0,0,0,0.5)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.08] pb-5">
          <div>
            <h2 className="text-base font-bold text-white tracking-tight flex items-center gap-2 font-display">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              What Referred Trackers Unlock
            </h2>
            <p className="text-zinc-300 text-xs mt-1">
              The Pro tracking stack is built for surveillance quality, compliance coverage, and
              alert latency.
            </p>
          </div>
          <span className="text-[11px] font-mono text-zinc-300 border border-white/[0.12] bg-white/[0.04] rounded-full px-3 py-1 self-start sm:self-auto backdrop-blur-md">
            PRO // WALLET TRACKING
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {PRO_TRACKER_BENEFITS.map((benefit) => {
            const Icon = benefit.icon;
            return (
              <div
                key={benefit.title}
                className="rounded-2xl border border-white/[0.08] bg-black/50 p-5 space-y-3 shadow-[0_4px_20px_rgba(0,0,0,0.4)] hover:border-white/[0.18] transition-all"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.12] bg-white/[0.04]">
                      <Icon className="h-4 w-4 text-white" />
                    </div>
                    <span className="text-[10px] font-sans uppercase tracking-[0.14em] text-zinc-400">
                      {benefit.tag}
                    </span>
                  </div>
                  <span className="text-[9px] font-sans uppercase tracking-widest text-white border border-white/[0.15] bg-white/[0.08] px-2 py-0.5 rounded-md font-semibold">
                    PRO
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-white font-sans">{benefit.title}</h3>
                <p className="text-zinc-300 text-xs leading-relaxed font-normal">
                  {benefit.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Program Mechanics (3 Pillars) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
        <div className="p-5 rounded-2xl border border-white/[0.08] bg-black/50 backdrop-blur-xl space-y-2 shadow-[0_4px_20px_rgba(0,0,0,0.4)]">
          <div className="text-[10px] uppercase tracking-widest text-emerald-400 font-mono font-medium">
            01 // SHARE SIGNAL
          </div>
          <h3 className="text-white font-medium text-sm font-sans drop-shadow-sm">
            Wallet-Tracking Referral
          </h3>
          <p className="text-zinc-300 text-xs leading-relaxed font-normal">
            Send your link to allocators, researchers, and teams who need source-of-funds and
            counterparty intelligence on Solana wallets.
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-white/[0.08] bg-black/50 backdrop-blur-xl space-y-2 shadow-[0_4px_20px_rgba(0,0,0,0.4)]">
          <div className="text-[10px] uppercase tracking-widest text-cyan-400 font-mono font-medium">
            02 // PRO TRACKER
          </div>
          <h3 className="text-white font-medium text-sm font-sans drop-shadow-sm">
            Surveillance Stack
          </h3>
          <p className="text-zinc-300 text-xs leading-relaxed font-normal">
            Referred trackers get access to the dedicated Pro stream, AML scanner, zero-noise
            filters, and priority Telegram delivery when they activate Pro.
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-white/[0.08] bg-black/50 backdrop-blur-xl space-y-2 shadow-[0_4px_20px_rgba(0,0,0,0.4)]">
          <div className="text-[10px] uppercase tracking-widest text-purple-400 font-mono font-medium">
            03 // REPUTATION
          </div>
          <h3 className="text-white font-medium text-sm font-sans drop-shadow-sm">
            Priority Node Quota
          </h3>
          <p className="text-zinc-300 text-xs leading-relaxed font-normal">
            Every active referral strengthens your surveillance standing and priority access to
            dedicated node capacity and Telegram telemetry.
          </p>
        </div>
      </div>

      <p className="text-[11px] text-zinc-500 leading-relaxed max-w-3xl">
        CADELYT is a monitoring and compliance terminal. Referral links never enable trade execution
        or swap-fee revenue sharing.
      </p>
    </div>
  );
}
