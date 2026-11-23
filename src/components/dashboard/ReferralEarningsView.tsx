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
    <div className="space-y-6">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-white/[0.04] to-transparent p-6 md:p-8 backdrop-blur-xl">
        <div className="absolute top-0 right-0 -mr-16 -mt-16 h-64 w-64 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none" />
        <div className="relative z-10 max-w-3xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-mono font-medium mb-4">
            <Zap className="h-3.5 w-3.5" />
            <span>Layer 3 Viral Growth Loop</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-white mb-2">
            Refer &amp; Earn 35% Lifetime Commission in SOL
          </h1>
          <p className="text-zinc-400 text-sm md:text-base leading-relaxed">
            Invite fellow traders, alpha callers, and communities to track whales with CADELYT.
            You receive <span className="text-white font-medium">35% of all 1% Jupiter swap fees</span> executed through their alerts—paid directly in native Solana.
          </p>
        </div>
      </div>

      {/* Shareable Links Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Telegram Bot Invite Link */}
        <Card className="border-white/10 bg-zinc-950/60 backdrop-blur-md">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base font-medium text-white flex items-center gap-2">
                <Share2 className="h-4 w-4 text-emerald-400" />
                Telegram Bot Referral Link
              </CardTitle>
              <span className="text-[11px] font-mono uppercase text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                1-Click Snipe
              </span>
            </div>
            <CardDescription className="text-zinc-400 text-xs">
              Opens CADELYT Bot directly in Telegram with pre-configured 1-click execution buttons.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-black/50 border border-white/10 font-mono text-xs text-zinc-300 break-all select-all">
              <span className="flex-1 truncate">{tgBotLink}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={copyTg}
                className="h-8 px-2.5 text-xs text-zinc-300 hover:text-white hover:bg-white/10 shrink-0"
              >
                {copiedTg ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                <span className="ml-1.5">{copiedTg ? "Copied" : "Copy"}</span>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Web App Invite Link */}
        <Card className="border-white/10 bg-zinc-950/60 backdrop-blur-md">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base font-medium text-white flex items-center gap-2">
                <Users className="h-4 w-4 text-cyan-400" />
                Web Dashboard Referral Link
              </CardTitle>
              <span className="text-[11px] font-mono uppercase text-cyan-400 bg-cyan-500/10 px-2 py-0.5 rounded border border-cyan-500/20">
                Full Forensics
              </span>
            </div>
            <CardDescription className="text-zinc-400 text-xs">
              Directs referees to CADELYT web platform for wallet forensics and real-time streaming.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-black/50 border border-white/10 font-mono text-xs text-zinc-300 break-all select-all">
              <span className="flex-1 truncate">{webLink}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={copyWeb}
                className="h-8 px-2.5 text-xs text-zinc-300 hover:text-white hover:bg-white/10 shrink-0"
              >
                {copiedWeb ? <Check className="h-4 w-4 text-cyan-400" /> : <Copy className="h-4 w-4" />}
                <span className="ml-1.5">{copiedWeb ? "Copied" : "Copy"}</span>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Interactive Yield Calculator */}
      <Card className="border-white/10 bg-zinc-950/70 backdrop-blur-md">
        <CardHeader>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-lg font-medium text-white flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-emerald-400" />
                Live Revenue Share Simulator
              </CardTitle>
              <CardDescription className="text-zinc-400 text-xs">
                Estimate your monthly passive earnings based on trading volume generated by referees.
              </CardDescription>
            </div>
            <div className="text-xs font-mono text-zinc-400 bg-white/[0.03] px-3 py-1.5 rounded-lg border border-white/5">
              1% Bot Fee • 35% Referrer Cut
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-3">
            <div className="flex justify-between items-center text-sm">
              <span className="text-zinc-400">Monthly Referee Trade Volume:</span>
              <div className="flex items-baseline gap-1.5">
                <span className="text-white font-mono font-semibold text-lg">
                  {simulatedVolume.toLocaleString()}
                </span>
                <span className="text-xs font-mono text-zinc-400">SOL</span>
              </div>
            </div>
            <div className="relative">
              <input
                type="range"
                min="0"
                max="5000"
                step="50"
                value={simulatedVolume}
                onChange={(e) => setSimulatedVolume(Number(e.target.value))}
                className="w-full h-2 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-500"
              />
              {/* Dynamic current value indicator marker above slider */}
              <div 
                className="absolute -top-6 -translate-x-1/2 pointer-events-none transition-all duration-75 text-[10px] font-mono text-emerald-400 bg-zinc-900 border border-emerald-500/30 px-1.5 py-0.5 rounded shadow-sm"
                style={{ left: `${Math.min(Math.max((simulatedVolume / 5000) * 100, 4), 96)}%` }}
              >
                {simulatedVolume.toLocaleString()} SOL
              </div>
            </div>
            <div className="flex justify-between text-[11px] font-mono text-zinc-500 pt-1">
              <span>0 SOL</span>
              <span>1,250 SOL</span>
              <span>2,500 SOL</span>
              <span>3,750 SOL</span>
              <span>5,000 SOL</span>
            </div>
          </div>

          {/* Calculator Output Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            <div className="p-4 rounded-xl bg-white/[0.02] border border-white/5">
              <div className="text-zinc-500 text-xs font-mono mb-1">TOTAL 1% BOT FEES</div>
              <div className="text-xl font-semibold text-white font-mono">
                {botFeeSol.toFixed(2)} SOL
              </div>
              <div className="text-zinc-500 text-[11px] font-mono mt-0.5">
                ≈ ${(botFeeSol * solPriceUsd).toLocaleString()} USD
              </div>
            </div>

            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
              <div className="text-emerald-400 text-xs font-mono mb-1 font-medium">YOUR 35% SHARE</div>
              <div className="text-2xl font-bold text-emerald-400 font-mono">
                +{referrerRewardSol.toFixed(2)} SOL
              </div>
              <div className="text-emerald-300 text-[11px] font-mono mt-0.5">
                ≈ +${Math.round(referrerRewardUsd).toLocaleString()} USD / month
              </div>
            </div>

            <div className="p-4 rounded-xl bg-white/[0.02] border border-white/5">
              <div className="text-zinc-500 text-xs font-mono mb-1">TREASURY PROTOCOL SHARE</div>
              <div className="text-xl font-semibold text-zinc-300 font-mono">
                {(botFeeSol - referrerRewardSol).toFixed(2)} SOL
              </div>
              <div className="text-zinc-500 text-[11px] font-mono mt-0.5">
                65% Buyback &amp; Infrastructure
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Program Mechanics (3 Pillars) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 rounded-xl border border-white/10 bg-zinc-950/40 space-y-2">
          <div className="h-8 w-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
            <Zap className="h-4 w-4" />
          </div>
          <h3 className="text-white font-medium text-sm">35% Instant Solana Royalty</h3>
          <p className="text-zinc-400 text-xs leading-relaxed">
            Every Jupiter swap completed through a CADELYT Telegram alert immediately attributes 35% of the 1% fee to your referral balance in native SOL.
          </p>
        </div>

        <div className="p-5 rounded-xl border border-white/10 bg-zinc-950/40 space-y-2">
          <div className="h-8 w-8 rounded-lg bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-400">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <h3 className="text-white font-medium text-sm">Jito Anti-Sandwich Protection</h3>
          <p className="text-zinc-400 text-xs leading-relaxed">
            Referees love trading via CADELYT because all swaps are packaged with MEV protection and auto-prioritized tips, eliminating front-run sandwich losses.
          </p>
        </div>

        <div className="p-5 rounded-xl border border-white/10 bg-zinc-950/40 space-y-2">
          <div className="h-8 w-8 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
            <Sparkles className="h-4 w-4" />
          </div>
          <h3 className="text-white font-medium text-sm">2x $CADELYT TGE Points</h3>
          <p className="text-zinc-400 text-xs leading-relaxed">
            All referral volume multiplies your points for the upcoming $CADELYT token generation event (February 2027), supercharging your ecosystem allocation.
          </p>
        </div>
      </div>
    </div>
  );
}
