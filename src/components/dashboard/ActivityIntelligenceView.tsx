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
      {/* Header Overview Card */}
      <div className="cadelyt-glass-violet rounded-xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-violet-400/30 bg-gradient-to-br from-violet-500/25 via-indigo-500/20 to-cyan-500/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]">
              <Cpu className="h-5 w-5 text-cyan-300" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-white">
                  Activity Intelligence &amp; Forensics Engine
                </h2>
                <Badge className="bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 font-mono text-[10px] tracking-wide py-0.5">
                  Real-time Enriched
                </Badge>
              </div>
              <p className="text-xs text-zinc-300/80 mt-0.5 leading-relaxed">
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
              className="h-8 bg-gradient-to-r from-violet-500 via-indigo-500 to-cyan-500 text-white hover:brightness-110 border border-white/15 shadow-[0_8px_22px_-6px_rgba(124,58,237,0.65)] text-xs font-medium px-3.5 transition-all"
            >
              <Activity className="mr-1.5 h-3.5 w-3.5 text-emerald-300" />
              Inspect Live Stream
            </Button>
          )}
        </div>

        {/* Intelligence Pillars Grid */}
        <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4 pt-6 border-t border-violet-400/15">
          <div className="cadelyt-glass-emerald cadelyt-glass-hover rounded-lg p-4 space-y-2">
            <div className="flex items-center gap-2 text-[11px] font-mono text-emerald-200/80">
              <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
              <span className="uppercase tracking-[0.12em]">Observed-Only Isolation</span>
            </div>
            <p className="text-xs text-zinc-200/90 leading-relaxed">
              Third-party arbitrage, liquidations, and multi-hop DEX routings that mention a tracked
              wallet are marked as <strong className="text-white">Observed Only</strong> with{" "}
              <strong className="text-white">0 SOL</strong> wallet fee.
            </p>
          </div>

          <div className="cadelyt-glass-indigo cadelyt-glass-hover rounded-lg p-4 space-y-2">
            <div className="flex items-center gap-2 text-[11px] font-mono text-indigo-200/80">
              <Zap className="h-4 w-4 text-amber-400 shrink-0" />
              <span className="uppercase tracking-[0.12em]">MEV Tip Verification</span>
            </div>
            <p className="text-xs text-zinc-200/90 leading-relaxed">
              Jito and Helius bundles are decoded for tip transfers. Reverted transactions accurately
              flag uncommitted tips to prevent false fee accounting.
            </p>
          </div>

          <div className="cadelyt-glass-cyan cadelyt-glass-hover rounded-lg p-4 space-y-2">
            <div className="flex items-center gap-2 text-[11px] font-mono text-cyan-200/80">
              <FileSearch className="h-4 w-4 text-cyan-300 shrink-0" />
              <span className="uppercase tracking-[0.12em]">SPL Token Balance Deltas</span>
            </div>
            <p className="text-xs text-zinc-200/90 leading-relaxed">
              Net balance changes are computed from pre- and post-token balances across all mints,
              preserving exact decimal precision and mint addresses.
            </p>
          </div>
        </div>
      </div>

      {/* 10 Forensics Sections Reference Card */}
      <div className="cadelyt-glass-indigo rounded-xl p-5 sm:p-6">
        <h3 className="text-[11px] font-mono uppercase tracking-[0.14em] text-indigo-200/80 font-semibold mb-2">
          Integrated Forensics Drawer Architecture
        </h3>
        <p className="text-xs text-zinc-300/80 mb-6 leading-relaxed">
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
              className="cadelyt-glass-subtle cadelyt-glass-hover p-3.5 rounded-lg space-y-1.5"
            >
              <div className="inline-flex items-center justify-center rounded border border-cyan-400/25 bg-gradient-to-r from-indigo-500/20 to-cyan-500/20 px-1.5 py-0.5 text-[10px] text-cyan-200 font-semibold tabular-nums">
                {item.num}
              </div>
              <div className="text-white font-medium text-xs leading-snug">{item.title}</div>
              <div className="text-[11px] text-zinc-400 leading-snug">{item.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
