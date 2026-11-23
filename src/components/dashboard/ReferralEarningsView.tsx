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
      <div className="border-b border-zinc-900 pb-8">
        <div className="flex items-center gap-2 mb-3">
          <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
          <span className="text-[11px] font-sans uppercase tracking-[0.2em] text-zinc-400 font-medium">
            REVENUE SHARING // 35% LIFETIME
          </span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-normal tracking-tight text-white font-display">
          Referral &amp; <span className="font-serif italic text-zinc-300">Revenue</span> Distribution.
        </h1>
        <p className="text-zinc-400 text-sm mt-3 max-w-2xl leading-relaxed font-light">
          Distribute your unique surveillance link to fellow capital allocators and trading communities. Receive 35% of all 1% platform swap fees settled instantly on-chain in SOL.
        </p>
      </div>

      {/* Shareable Links Grid - Clean Minimalist Boxes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Telegram Bot Link */}
        <div className="rounded-2xl border border-zinc-900 bg-zinc-950 p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-white font-medium flex items-center gap-2">
              <Share2 className="h-3.5 w-3.5 text-zinc-400" />
              Telegram Bot Direct Link
            </span>
            <span className="text-[10px] font-sans text-zinc-500 uppercase tracking-widest">
              1-Click Snipe
            </span>
          </div>
          <p className="text-zinc-500 text-xs">
            Opens CADELYT Bot in Telegram with pre-configured 1-click execution.
          </p>
          <div className="flex items-center gap-2 pt-1">
            <input
              readOnly
              value={tgBotLink}
              className="flex-1 bg-black border border-zinc-900 rounded-lg px-3 py-2 text-xs font-sans text-zinc-300 focus:outline-none"
            />
            <Button
              variant="outline"
              size="sm"
              onClick={copyTg}
              className="h-8 px-4 rounded-lg border-zinc-800 bg-zinc-900 hover:bg-zinc-800 hover:text-white text-xs font-sans"
            >
              {copiedTg ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>

        {/* Web Dashboard Link */}
        <div className="rounded-2xl border border-zinc-900 bg-zinc-950 p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-white font-medium flex items-center gap-2">
              <Users className="h-3.5 w-3.5 text-zinc-400" />
              Web Terminal Link
            </span>
            <span className="text-[10px] font-sans text-zinc-500 uppercase tracking-widest">
              Full Forensics
            </span>
          </div>
          <p className="text-zinc-500 text-xs">
            Directs referees to CADELYT web platform for real-time wallet tracking.
          </p>
          <div className="flex items-center gap-2 pt-1">
            <input
              readOnly
              value={webLink}
              className="flex-1 bg-black border border-zinc-900 rounded-lg px-3 py-2 text-xs font-sans text-zinc-300 focus:outline-none"
            />
            <Button
              variant="outline"
              size="sm"
              onClick={copyWeb}
              className="h-8 px-4 rounded-lg border-zinc-800 bg-zinc-900 hover:bg-zinc-800 hover:text-white text-xs font-sans"
            >
              {copiedWeb ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      </div>

      {/* Interactive Yield Calculator - Haute-Couture Matte Luxury */}
      <div className="rounded-2xl border border-zinc-900 bg-zinc-950 p-6 sm:p-8 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-zinc-900/80 pb-5">
          <div>
            <h2 className="text-base font-medium text-white tracking-tight flex items-center gap-2 font-display">
              <TrendingUp className="h-4 w-4 text-zinc-400" />
              Volume &amp; Royalty Simulator
            </h2>
            <p className="text-zinc-500 text-xs mt-0.5">
              Estimate monthly passive attribution based on simulated referee trading volume.
            </p>
          </div>
          <span className="text-[11px] font-sans text-zinc-400 border border-zinc-800 rounded-full px-3 py-1 self-start sm:self-auto">
            1% Swap Fee · 35% Allocation
          </span>
        </div>

        {/* Range Slider */}
        <div className="space-y-4">
          <div className="flex justify-between items-baseline">
            <span className="text-xs text-zinc-400">Monthly Referee Trade Volume</span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-light text-white font-sans tabular">
                {simulatedVolume.toLocaleString()}
              </span>
              <span className="text-xs text-zinc-500 font-sans">SOL</span>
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

          <div className="flex justify-between text-[11px] font-sans text-zinc-600">
            <span>0 SOL</span>
            <span>1,250 SOL</span>
            <span>2,500 SOL</span>
            <span>3,750 SOL</span>
            <span>5,000 SOL</span>
          </div>
        </div>

        {/* Output Metrics - Clean Minimalist Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
          <div className="p-5 rounded-xl border border-zinc-900 bg-black">
            <div className="text-zinc-500 text-[11px] font-sans uppercase tracking-wider mb-2">
              Total 1% Platform Fees
            </div>
            <div className="text-xl font-light text-zinc-300 font-sans tabular">
              {botFeeSol.toFixed(2)} SOL
            </div>
            <div className="text-zinc-600 text-xs font-sans mt-1">
              ≈ ${(botFeeSol * solPriceUsd).toLocaleString()} USD
            </div>
          </div>

          <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/60">
            <div className="text-zinc-300 text-[11px] font-sans uppercase tracking-wider mb-2 font-medium">
              Your 35% Allocation
            </div>
            <div className="text-2xl font-normal text-white font-sans tabular">
              +{referrerRewardSol.toFixed(2)} SOL
            </div>
            <div className="text-zinc-400 text-xs font-sans mt-1">
              ≈ +${Math.round(referrerRewardUsd).toLocaleString()} USD / month
            </div>
          </div>

          <div className="p-5 rounded-xl border border-zinc-900 bg-black">
            <div className="text-zinc-500 text-[11px] font-sans uppercase tracking-wider mb-2">
              Treasury / Buyback
            </div>
            <div className="text-xl font-light text-zinc-400 font-sans tabular">
              {(botFeeSol - referrerRewardSol).toFixed(2)} SOL
            </div>
            <div className="text-zinc-600 text-xs font-sans mt-1">
              Infrastructure &amp; Node Operations
            </div>
          </div>
        </div>
      </div>

      {/* Program Mechanics (3 Pillars) - Clean, Minimalist List */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
        <div className="p-5 rounded-2xl border border-zinc-900 bg-zinc-950 space-y-2">
          <div className="text-xs uppercase tracking-widest text-zinc-500 font-sans font-medium">
            01 // INSTANT ROYALTY
          </div>
          <h3 className="text-white font-medium text-sm font-sans">Native SOL Settlement</h3>
          <p className="text-zinc-400 text-xs leading-relaxed font-light">
            Every Jupiter swap completed through a CADELYT alert immediately attributes 35% of the 1% fee directly to your balance.
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-zinc-900 bg-zinc-950 space-y-2">
          <div className="text-xs uppercase tracking-widest text-zinc-500 font-sans font-medium">
            02 // MEV ISOLATION
          </div>
          <h3 className="text-white font-medium text-sm font-sans">Jito Anti-Sandwich Protection</h3>
          <p className="text-zinc-400 text-xs leading-relaxed font-light">
            Trades are bundled with MEV protection and prioritized tips, preventing front-run losses for your referees.
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-zinc-900 bg-zinc-950 space-y-2">
          <div className="text-xs uppercase tracking-widest text-zinc-500 font-sans font-medium">
            03 // REPUTATION
          </div>
          <h3 className="text-white font-medium text-sm font-sans">On-Chain Multiplier</h3>
          <p className="text-zinc-400 text-xs leading-relaxed font-light">
            All verified referee volume attributes to your surveillance standing and priority node quota.
          </p>
        </div>
      </div>
    </div>
  );
}
