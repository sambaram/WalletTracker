import React from "react";
import { Cpu, ShieldCheck, Zap, Activity, FileSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { DashboardTab } from "./DashboardSidebar";
import type { TrackedWalletItem } from "./TrackedWalletsList";

interface ActivityIntelligenceViewProps {
  wallets: TrackedWalletItem[];
  selectedWalletId: string | null;
  onNavigateTab: (tab: DashboardTab) => void;
  onSelectWallet: (id: string) => void;
}

export function ActivityIntelligenceView({
  wallets,
  selectedWalletId,
  onNavigateTab,
  onSelectWallet,
}: ActivityIntelligenceViewProps) {
  const selectedWallet = wallets.find((w) => w.id === selectedWalletId) ?? wallets[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Header Engine Spotlight Card */}
      <div className="cadelyt-hero-phantom cadelyt-sheen-sweep cadelyt-enter rounded-[20px] p-6 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/[0.22] bg-[rgba(255,255,255,0.11)] shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]">
              <Cpu className="h-5 w-5 text-zinc-100" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-white">
                  Activity Intelligence &amp; Forensics Engine
                </h2>
                <Badge className="rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-400/30 font-mono text-[10px] tracking-wide px-2.5 py-0.5">
                  Real-time Enriched
                </Badge>
              </div>
              <p className="text-xs sm:text-[13px] text-zinc-200/80 mt-1 leading-relaxed">
                Multi-pass Solana transaction analysis separating genuine wallet action from passive observation.
              </p>
            </div>
          </div>

          {selectedWallet && (
            <Button
              size="sm"
              onClick={() => {
                onSelectWallet(selectedWallet.id);
                onNavigateTab("activity");
              }}
              className="h-9 rounded-full bg-primary text-primary-foreground hover:opacity-95 shadow-[0_10px_28px_-6px_rgba(255,255,255,0.48)] text-xs font-semibold px-4 transition-all active:scale-[0.98] cursor-pointer shrink-0"
            >
              <Activity className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
              Inspect Live Stream
            </Button>
          )}
        </div>

        {/* Distinct Intelligence Pillar Surface Archetypes */}
        <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4 pt-6 border-t border-white/[0.14]">
          <div className="cadelyt-stream-glass cadelyt-interactive-card cadelyt-enter cadelyt-delay-1 rounded-2xl p-4 sm:p-5 space-y-2">
            <div className="flex items-center gap-2 text-[10px] font-mono text-emerald-200/85">
              <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
              <span className="uppercase tracking-[0.13em]">Observed-Only Isolation</span>
            </div>
            <p className="text-xs text-zinc-200/90 leading-relaxed">
              Third-party arbitrage, liquidations, and multi-hop DEX routings that mention a tracked
              wallet are marked as <strong className="text-white">Observed Only</strong> with{" "}
              <strong className="text-white">0 SOL</strong> wallet fee.
            </p>
          </div>

          <div className="cadelyt-prism-violet cadelyt-interactive-card cadelyt-enter cadelyt-delay-2 rounded-2xl p-4 sm:p-5 space-y-2">
            <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-200/90">
              <Zap className="h-4 w-4 text-amber-300 shrink-0" />
              <span className="uppercase tracking-[0.13em]">MEV Tip Verification</span>
            </div>
            <p className="text-xs text-zinc-200/90 leading-relaxed">
              Jito and Helius bundles are decoded for tip transfers. Reverted transactions accurately
              flag uncommitted tips to prevent false fee accounting.
            </p>
          </div>

          <div className="cadelyt-prism cadelyt-interactive-card cadelyt-enter cadelyt-delay-3 rounded-2xl p-4 sm:p-5 space-y-2">
            <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-200/85">
              <FileSearch className="h-4 w-4 text-zinc-100 shrink-0" />
              <span className="uppercase tracking-[0.13em]">SPL Token Balance Deltas</span>
            </div>
            <p className="text-xs text-zinc-200/90 leading-relaxed">
              Net balance changes are computed from pre- and post-token balances across all mints,
              preserving exact decimal precision and mint addresses.
            </p>
          </div>
        </div>
      </div>

      {/* 10 Forensics Sections Reference Card */}
      <div className="cadelyt-linear-panel cadelyt-enter cadelyt-delay-2 rounded-[20px] p-5 sm:p-6">
        <h3 className="text-[11px] font-mono uppercase tracking-[0.15em] text-zinc-300 font-semibold mb-1.5">
          Integrated Forensics Drawer Architecture
        </h3>
        <p className="text-xs text-zinc-400 mb-6 leading-relaxed">
          Clicking <strong className="text-white">Inspect</strong> on any transaction in the Live Activity table reveals the complete 10-section forensic audit:
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs font-mono">
          {[
            { num: "01", title: "Execution Status", desc: "Confirmed slot & block time" },
            { num: "02", title: "Involvement Verdict", desc: "Observed vs Fee Payer" },
            { num: "03", title: "Tracked Wallet Fee", desc: "Actual SOL debited" },
            { num: "04", title: "Transaction Network Fee", desc: "Global Solana compute fee" },
            { num: "05", title: "Failure Diagnostics", desc: "Program ID & instruction index" },
            { num: "06", title: "MEV Tip Accounting", desc: "Committed vs Reverted status" },
            { num: "07", title: "Token Balance Deltas", desc: "Pre/post SPL balance differences" },
            { num: "08", title: "SOL Balance Delta", desc: "Tracked wallet lamport change" },
            { num: "09", title: "Cryptographic Identifiers", desc: "Signatures & blockhashes" },
            { num: "10", title: "Raw Envelope JSON", desc: "Unabridged Activity Intelligence" },
          ].map((item) => (
            <div
              key={item.num}
              className="cadelyt-linear-row p-4 rounded-xl space-y-2"
            >
              <div className="inline-flex items-center justify-center rounded-lg border border-white/[0.22] bg-[rgba(255,255,255,0.10)] px-2 py-0.5 text-[10px] text-zinc-100 font-semibold tabular-nums">
                {item.num}
              </div>
              <div className="text-white font-semibold text-xs leading-snug">{item.title}</div>
              <div className="text-[11px] text-zinc-400 leading-snug">{item.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
