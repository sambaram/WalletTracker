import React, { useState } from "react";
import { Copy, Check, Share2, Sparkles, Zap, ShieldCheck, TrendingUp, Users, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CADELYT_TREASURY_WALLET, REFERRER_FEE_SHARE_PERCENT } from "@/lib/jupiter-swap.server";

interface ReferralEarningsViewProps {
  userWalletAddress?: string | null | undefined;
  userId?: string | null | undefined;
}

export function ReferralEarningsView({
  userWalletAddress,
  userId,
}: ReferralEarningsViewProps) {
  const [copiedTg, setCopiedTg] = useState(false);
  const [copiedWeb, setCopiedWeb] = useState(false);
  const [simulatedVolume, setSimulatedVolume] = useState<number>(500);

  // Fallback identifier for link generation
  const refCode = userWalletAddress || userId || "trader";
  const tgBotLink = `https://t.me/cadelyt_bot?start=ref_${refCode}`;
  const webLink = typeof window !== "undefined" 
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

  // Calculator computations: 1% total fee, 35% referrer share
  const solPriceUsd = 220; // Estimated current benchmark
  const botFeeSol = simulatedVolume * 0.01;
  const referrerRewardSol = botFeeSol * (REFERRER_FEE_SHARE_PERCENT / 100);
  const referrerRewardUsd = referrerRewardSol * solPriceUsd;

  return (
    <div className="space-y-10 max-w-5xl">
      {/* Editorial Minimalist Header */}
      <div className="border-b border-white/[0.08] pb-8">
        <div className="flex items-center gap-2 mb-3">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
          <span className="text-[10px] font-sans uppercase tracking-[0.2em] font-semibold bg-gradient-to-r from-emerald-400 to-cyan-400 bg-clip-text text-transparent">
            REVENUE SHARING // 35% LIFETIME
          </span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-normal tracking-tight text-white font-display">
          <span className="bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-[0_2px_18px_rgba(255,255,255,0.2)]">Referral &amp;</span>{" "}
          <span className="editorial-serif italic font-light bg-gradient-to-b from-white via-zinc-200 to-zinc-400 bg-clip-text text-transparent drop-shadow-sm">Revenue</span>{" "}
          <span className="bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-[0_2px_18px_rgba(255,255,255,0.2)]">Distribution.</span>
        </h1>
        <p className="text-zinc-300 text-sm mt-3 max-w-2xl leading-relaxed font-normal drop-shadow-sm">
          Distribute your unique surveillance link to fellow capital allocators and trading communities. Receive 35% of all 1% platform swap fees settled instantly on-chain in SOL.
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
              1-Click Snipe
            </span>
          </div>
          <p className="text-zinc-400 text-xs">
            Opens CADELYT Bot in Telegram with pre-configured 1-click execution.
          </p>
          <div className="flex items-center gap-2 pt-1">
            <input
              readOnly
              value={tgBotLink}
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
            Directs referees to CADELYT web platform for real-time wallet tracking.
          </p>
          <div className="flex items-center gap-2 pt-1">
            <input
              readOnly
              value={webLink}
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

      {/* Interactive Yield Calculator */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-2xl p-6 sm:p-8 space-y-8 shadow-[0_10px_35px_rgba(0,0,0,0.5)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.08] pb-5">
          <div>
            <h2 className="text-base font-semibold text-white tracking-tight flex items-center gap-2 font-display bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-sm">
              <TrendingUp className="h-4 w-4 text-emerald-400" />
              Volume &amp; Royalty Simulator
            </h2>
            <p className="text-zinc-300 text-xs mt-1 drop-shadow-sm">
              Estimate monthly passive attribution based on simulated referee trading volume.
            </p>
          </div>
          <span className="text-[11px] font-mono text-zinc-300 border border-white/[0.12] bg-white/[0.04] rounded-full px-3 py-1 self-start sm:self-auto backdrop-blur-md">
            1% Swap Fee · 35% Allocation
          </span>
        </div>

        {/* Range Slider */}
        <div className="space-y-4">
          <div className="flex justify-between items-baseline">
            <span className="text-xs text-zinc-300 font-medium">Monthly Referee Trade Volume</span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-light text-white font-sans tabular bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-sm">
                {simulatedVolume.toLocaleString()}
              </span>
              <span className="text-xs text-zinc-400 font-mono">SOL</span>
            </div>
          </div>

          <input
            type="range"
            min="0"
            max="5000"
            step="50"
            value={simulatedVolume}
            onChange={(e) => setSimulatedVolume(Number(e.target.value))}
            className="w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-white"
          />

          <div className="flex justify-between text-[11px] font-mono text-zinc-400">
            <span>0 SOL</span>
            <span>1,250 SOL</span>
            <span>2,500 SOL</span>
            <span>3,750 SOL</span>
            <span>5,000 SOL</span>
          </div>
        </div>

        {/* Output Metrics */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
          <div className="p-5 rounded-2xl border border-white/[0.08] bg-black/50 backdrop-blur-xl">
            <div className="text-zinc-400 text-[11px] font-sans uppercase tracking-wider mb-2 font-medium">
              Total 1% Platform Fees
            </div>
            <div className="text-xl font-normal text-zinc-200 font-sans tabular">
              {botFeeSol.toFixed(2)} SOL
            </div>
            <div className="text-zinc-400 text-xs font-mono mt-1">
              ≈ ${(botFeeSol * solPriceUsd).toLocaleString()} USD
            </div>
          </div>

          <div className="p-5 rounded-2xl border border-emerald-400/25 bg-emerald-500/[0.06] backdrop-blur-xl shadow-[0_4px_20px_rgba(16,185,129,0.1)]">
            <div className="text-emerald-300 text-[11px] font-sans uppercase tracking-wider mb-2 font-medium">
              Your 35% Allocation
            </div>
            <div className="text-2xl font-normal text-white font-sans tabular bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-sm">
              +{referrerRewardSol.toFixed(2)} SOL
            </div>
            <div className="text-emerald-200/90 text-xs font-mono mt-1">
              ≈ +${Math.round(referrerRewardUsd).toLocaleString()} USD / month
            </div>
          </div>

          <div className="p-5 rounded-2xl border border-white/[0.08] bg-black/50 backdrop-blur-xl">
            <div className="text-zinc-400 text-[11px] font-sans uppercase tracking-wider mb-2 font-medium">
              Treasury / Buyback
            </div>
            <div className="text-xl font-normal text-zinc-300 font-sans tabular">
              {(botFeeSol - referrerRewardSol).toFixed(2)} SOL
            </div>
            <div className="text-zinc-400 text-xs font-sans mt-1">
              Infrastructure &amp; Node Operations
            </div>
          </div>
        </div>
      </div>

      {/* Program Mechanics (3 Pillars) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
        <div className="p-5 rounded-2xl border border-white/[0.08] bg-black/50 backdrop-blur-xl space-y-2 shadow-[0_4px_20px_rgba(0,0,0,0.4)]">
          <div className="text-[10px] uppercase tracking-widest text-emerald-400 font-mono font-medium">
            01 // INSTANT ROYALTY
          </div>
          <h3 className="text-white font-medium text-sm font-sans drop-shadow-sm">Native SOL Settlement</h3>
          <p className="text-zinc-300 text-xs leading-relaxed font-normal">
            Every Jupiter swap completed through a CADELYT alert immediately attributes 35% of the 1% fee directly to your balance.
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-white/[0.08] bg-black/50 backdrop-blur-xl space-y-2 shadow-[0_4px_20px_rgba(0,0,0,0.4)]">
          <div className="text-[10px] uppercase tracking-widest text-cyan-400 font-mono font-medium">
            02 // MEV ISOLATION
          </div>
          <h3 className="text-white font-medium text-sm font-sans drop-shadow-sm">Jito Anti-Sandwich Protection</h3>
          <p className="text-zinc-300 text-xs leading-relaxed font-normal">
            Trades are bundled with MEV protection and prioritized tips, preventing front-run losses for your referees.
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-white/[0.08] bg-black/50 backdrop-blur-xl space-y-2 shadow-[0_4px_20px_rgba(0,0,0,0.4)]">
          <div className="text-[10px] uppercase tracking-widest text-purple-400 font-mono font-medium">
            03 // REPUTATION
          </div>
          <h3 className="text-white font-medium text-sm font-sans drop-shadow-sm">On-Chain Multiplier</h3>
          <p className="text-zinc-300 text-xs leading-relaxed font-normal">
            All verified referee volume attributes to your surveillance standing and priority node quota.
          </p>
        </div>
      </div>
    </div>
  );
}
