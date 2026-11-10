import React from "react";
import {
  Cpu,
  ShieldCheck,
  Zap,
  Activity,
  Layers,
  FileSearch,
  Search,
  ArrowRight,
  ExternalLink,
  Info,
} from "lucide-react";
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
      <div className="rounded-xl border border-zinc-800/80 bg-[#09090b] shadow-2xl overflow-hidden p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/80">
              <Cpu className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-white">
                  Activity Intelligence & Forensics Engine
                </h2>
                <Badge className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 font-mono text-[10px] tracking-wide py-0.5">
                  Real-time Enriched
                </Badge>
              </div>
              <p className="text-xs text-zinc-400 mt-0.5">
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
              className="h-8 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-medium px-3.5"
            >
              <Activity className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
              Inspect Live Stream
            </Button>
          )}
        </div>

        {/* Intelligence Pillars Grid */}
        <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4 pt-6 border-t border-zinc-800/80">
          <div className="rounded-lg border border-zinc-800/60 bg-zinc-950/40 p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span className="uppercase tracking-wider">OBSERVED-ONLY ISOLATION</span>
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Third-party arbitrage, liquidations, and multi-hop DEX routings that mention a tracked
              wallet are marked as <strong>Observed Only</strong> with <strong>0 SOL</strong> wallet fee.
            </p>
          </div>

          <div className="rounded-lg border border-zinc-800/60 bg-zinc-950/40 p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
              <Zap className="h-4 w-4 text-amber-400" />
              <span className="uppercase tracking-wider">MEV TIP VERIFICATION</span>
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Jito and Helius bundles are decoded for tip transfers. Reverted transactions accurately
              flag uncommitted tips to prevent false fee accounting.
            </p>
          </div>

          <div className="rounded-lg border border-zinc-800/60 bg-zinc-950/40 p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
              <FileSearch className="h-4 w-4 text-sky-400" />
              <span className="uppercase tracking-wider">SPL TOKEN BALANCE DELTAS</span>
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Net balance changes are computed from pre- and post-token balances across all mints,
              preserving exact decimal precision and mint addresses.
            </p>
          </div>
        </div>
      </div>

      {/* 10 Forensics Sections Reference Card */}
      <div className="rounded-xl border border-zinc-800/80 bg-[#09090b] shadow-2xl overflow-hidden p-6">
        <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400 font-semibold mb-4">
          Integrated Forensics Drawer Architecture
        </h3>
        <p className="text-xs text-zinc-400 mb-6 leading-relaxed">
          Clicking <strong>Inspect</strong> on any transaction in the Live Activity table reveals the complete 10-section forensic audit:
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
              className="p-3 rounded-lg border border-zinc-800/60 bg-zinc-950/40 space-y-1"
            >
              <div className="text-[10px] text-zinc-500 font-bold">{item.num}</div>
              <div className="text-white font-medium text-xs truncate">{item.title}</div>
              <div className="text-[11px] text-zinc-400 leading-tight">{item.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
