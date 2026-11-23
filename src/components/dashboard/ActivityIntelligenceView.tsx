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
    <div className="space-y-8">
      {/* Header Engine Spotlight Card */}
      <div className="luxury-panel rounded-3xl p-6 sm:p-8 relative overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/[0.14] bg-white/[0.04]">
              <Cpu className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-base sm:text-xl font-medium tracking-tight text-white font-display">
                  Activity Intelligence &amp; <span className="luxury-serif-accent italic font-normal">Forensics Engine</span>
                </h2>
                <Badge className="rounded-full bg-white/10 text-white border border-white/20 font-sans text-[10px] tracking-wide px-3 py-0.5">
                  Real-time Enriched
                </Badge>
              </div>
              <p className="text-xs sm:text-sm text-zinc-400 mt-1 leading-relaxed font-light max-w-[65ch]">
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
              className="h-10 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold px-5 transition-all cursor-pointer shrink-0"
            >
              <Activity className="mr-1.5 h-3.5 w-3.5 text-black" />
              Inspect Live Stream
            </Button>
          )}
        </div>

        {/* Distinct Intelligence Pillar Surface Archetypes */}
        <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6 pt-6 border-t border-white/[0.06]">
          <div className="rounded-2xl border border-white/[0.06] bg-black/40 p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[10px] font-sans text-zinc-400">
              <ShieldCheck className="h-4 w-4 text-white shrink-0" />
              <span className="uppercase tracking-[0.14em]">Observed-Only Isolation</span>
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Third-party arbitrage, liquidations, and multi-hop DEX routings that mention a tracked
              wallet are marked as <strong className="text-white font-medium">Observed Only</strong> with{" "}
              <strong className="text-white font-medium">0 SOL</strong> wallet fee.
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.06] bg-black/40 p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[10px] font-sans text-zinc-400">
              <Zap className="h-4 w-4 text-white shrink-0" />
              <span className="uppercase tracking-[0.14em]">MEV Tip Verification</span>
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Jito and Helius bundles are decoded for tip transfers. Reverted transactions accurately
              flag uncommitted tips to prevent false fee accounting.
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.06] bg-black/40 p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[10px] font-sans text-zinc-400">
              <FileSearch className="h-4 w-4 text-white shrink-0" />
              <span className="uppercase tracking-[0.14em]">SPL Token Balance Deltas</span>
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Net balance changes are computed from pre- and post-token balances across all mints,
              preserving exact decimal precision and mint addresses.
            </p>
          </div>
        </div>
      </div>

      {/* 10 Forensics Sections Reference Card */}
      <div className="rounded-3xl border border-white/[0.08] bg-zinc-950/60 p-6 sm:p-8 backdrop-blur-xl">
        <h3 className="text-[11px] font-sans uppercase tracking-[0.18em] text-zinc-400 font-medium mb-1.5">
          Integrated Forensics Drawer Architecture
        </h3>
        <p className="text-xs sm:text-sm text-zinc-400 mb-8 leading-relaxed">
          Clicking <strong className="text-white font-medium">Inspect</strong> on any transaction in the Live Activity table reveals the complete 10-section forensic audit:
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs font-sans">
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
              className="p-5 rounded-2xl border border-white/[0.06] bg-black/40 space-y-2.5 transition-all hover:border-white/20"
            >
              <div className="inline-flex items-center justify-center rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-0.5 text-[10px] text-zinc-200 font-sans tabular-nums">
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
