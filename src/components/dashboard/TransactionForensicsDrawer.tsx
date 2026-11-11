import * as React from "react";
import {
  X,
  ExternalLink,
  Copy,
  Check,
  ShieldCheck,
  AlertTriangle,
  Zap,
  ArrowUpRight,
  ArrowDownLeft,
  ChevronDown,
  ChevronRight,
  Code2,
  Layers,
  Clock,
  Terminal,
} from "lucide-react";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { explorerTxUrl, explorerAccountUrl, shortAddress } from "@/lib/solana";
import type { ActivityRow } from "@/lib/activity.functions";
import { cn } from "@/lib/utils";

const LAMPORTS_PER_SOL = 1_000_000_000;

function formatFee(lamports: number | null | undefined): string {
  if (lamports === null || lamports === undefined) return "—";
  if (lamports === 0) return "0 SOL";
  return `${(lamports / LAMPORTS_PER_SOL).toFixed(9)} SOL`;
}

function formatSolAmount(lamports: number): string {
  const sol = lamports / LAMPORTS_PER_SOL;
  return parseFloat(sol.toFixed(9)).toString();
}

interface TransactionForensicsDrawerProps {
  row: ActivityRow | null;
  isOpen: boolean;
  onClose: () => void;
  walletAddress: string;
}

export function TransactionForensicsDrawer({
  row,
  isOpen,
  onClose,
  walletAddress,
}: TransactionForensicsDrawerProps) {
  const [copiedField, setCopiedField] = React.useState<string | null>(null);
  const [showRawJson, setShowRawJson] = React.useState(false);

  function copyText(text: string, fieldName: string) {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    toast.success(`Copied ${fieldName} to clipboard`);
    setTimeout(() => {
      setCopiedField((cur) => (cur === fieldName ? null : cur));
    }, 2000);
  }

  if (!row) {
    return (
      <Sheet open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <SheetContent className="w-full sm:max-w-xl bg-[#070709]/95 backdrop-blur-2xl border-l border-zinc-800/70 text-white p-0">
          <div className="p-6 text-zinc-500 text-sm">No transaction selected.</div>
        </SheetContent>
      </Sheet>
    );
  }

  const isSuccess = row.status === "success";
  const isObservedOnly = row.involvement === "OBSERVED_ONLY";
  const effectiveWalletFee =
    row.wallet_fee_lamports !== null && row.wallet_fee_lamports !== undefined
      ? row.wallet_fee_lamports
      : isObservedOnly || row.is_fee_payer === false
        ? 0
        : row.fee_lamports;

  const networkFeeLamports =
    row.transaction_fee_lamports !== null && row.transaction_fee_lamports !== undefined
      ? row.transaction_fee_lamports
      : row.fee_lamports;

  return (
    <Sheet open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-2xl bg-gradient-to-b from-[#0c1129]/95 via-[#070a1a]/96 to-[#050612]/98 backdrop-blur-2xl border-l border-indigo-400/25 text-zinc-100 p-0 flex flex-col h-full shadow-[-24px_0_64px_-16px_rgba(79,70,229,0.35)]"
      >
        {/* Drawer Header */}
        <div className="border-b border-indigo-400/20 px-6 py-4 bg-gradient-to-r from-indigo-500/[0.14] via-violet-500/[0.08] to-transparent backdrop-blur-xl sticky top-0 z-10 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono tracking-widest uppercase bg-gradient-to-r from-indigo-500/25 to-cyan-500/20 text-cyan-200 border border-indigo-400/35">
                FORENSICS
              </span>
              <span className="text-xs font-mono text-zinc-400">
                SLOT {row.slot ? row.slot.toLocaleString() : "UNKNOWN"}
              </span>
            </div>
            <SheetTitle className="text-base font-semibold text-white tracking-tight mt-1 flex items-center gap-2">
              <span>Transaction Intelligence</span>
              {isSuccess ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                  <ShieldCheck className="h-3 w-3" />
                  Success
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded border border-rose-500/20">
                  <AlertTriangle className="h-3 w-3" />
                  Failed
                </span>
              )}
            </SheetTitle>
            <SheetDescription className="text-xs font-mono text-zinc-400 truncate max-w-sm sm:max-w-md mt-0.5">
              {shortAddress(row.signature, 12)}
            </SheetDescription>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8 border-zinc-800 bg-zinc-900/60 hover:bg-zinc-800 text-zinc-300 text-xs gap-1.5"
              onClick={() => copyText(row.signature, "Signature")}
            >
              {copiedField === "Signature" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">Copy Sig</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 border-zinc-800 bg-zinc-900/60 hover:bg-zinc-800 text-zinc-300 text-xs gap-1.5"
              asChild
            >
              <a href={explorerTxUrl(row.signature)} target="_blank" rel="noreferrer">
                <span>Solscan</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </Button>
          </div>
        </div>

        {/* Drawer Body Scroll Area */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6 text-sm divide-y divide-zinc-800/60">
          {/* SECTION 1: Execution & Involvement Verdict */}
          <div className="space-y-3 pt-0">
            <h3 className="text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
              <Terminal className="h-3.5 w-3.5 text-zinc-400" />
              1. Execution & Involvement Verdict
            </h3>

            {isObservedOnly ? (
              <div className="cadelyt-glass-subtle rounded-lg p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="border-zinc-700/80 bg-zinc-900/70 text-zinc-300 text-xs">
                    Observed Only
                  </Badge>
                  <span className="text-xs text-zinc-400">Non-signatory mention</span>
                </div>
                <p className="text-xs text-zinc-300">
                  Observed in transaction — no wallet action or balance impact.
                </p>
                <p className="text-[11px] text-zinc-500 font-mono leading-relaxed">
                  Wallet ({shortAddress(walletAddress, 6)}) was referenced in account keys or an inner instruction but did not authorize execution, pay fees, or alter token balances.
                </p>
              </div>
            ) : (
              <div className="cadelyt-glass-subtle rounded-lg p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <Badge className="bg-primary text-primary-foreground text-xs font-medium">
                    {row.involvement === "SIGNER_FEE_PAYER" || row.is_fee_payer
                      ? "Fee Payer & Signer"
                      : "Participating Signer"}
                  </Badge>
                  <span className="text-xs text-zinc-400">Authorized on-chain action</span>
                </div>
                <p className="text-xs text-zinc-300">
                  Tracked wallet actively authorized and participated in this transaction.
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
              <div className="cadelyt-glass-subtle rounded-lg p-3">
                <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 block">
                  Classification
                </span>
                <span className="text-xs font-medium text-white capitalize mt-0.5 block">
                  {row.classification || "Unclassified"}
                </span>
              </div>
              <div className="cadelyt-glass-subtle rounded-lg p-3">
                <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 block">
                  Block Time (UTC)
                </span>
                <span className="text-xs font-mono text-zinc-300 mt-0.5 block">
                  {row.block_time ? new Date(row.block_time).toUTCString() : "Pending"}
                </span>
              </div>
              <div className="cadelyt-glass-subtle rounded-lg p-3 col-span-2 sm:col-span-1">
                <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 block">
                  Slot Height
                </span>
                <span className="text-xs font-mono tabular-nums text-zinc-300 mt-0.5 block">
                  {row.slot ? row.slot.toLocaleString() : "—"}
                </span>
              </div>
            </div>
          </div>

          {/* SECTION 2: Fee Accounting Breakdown */}
          <div className="space-y-3 pt-6">
            <h3 className="text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-zinc-400" />
              2. Fee Accounting & Network Attribution
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="cadelyt-glass-subtle rounded-lg p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-zinc-400 font-medium">Tracked Wallet Fee</span>
                  <Badge variant="outline" className="border-zinc-800 text-[10px] font-mono text-zinc-400">
                    DEBIT
                  </Badge>
                </div>
                <div className="text-lg font-mono tabular-nums font-bold text-white mt-2">
                  {formatFee(effectiveWalletFee)}
                </div>
                <p className="text-[11px] text-zinc-500 mt-1">
                  {effectiveWalletFee === 0
                    ? "Tracked wallet paid 0 SOL in network gas fees."
                    : "Paid from tracked wallet balance as fee payer."}
                </p>
              </div>

              <div className="cadelyt-glass-subtle rounded-lg p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-zinc-400 font-medium">Transaction Network Fee</span>
                  <Badge variant="outline" className="border-zinc-800 text-[10px] font-mono text-zinc-400">
                    VALIDATOR
                  </Badge>
                </div>
                <div className="text-lg font-mono tabular-nums font-bold text-zinc-300 mt-2">
                  {formatFee(networkFeeLamports)}
                </div>
                <p className="text-[11px] text-zinc-500 mt-1">
                  Total network execution fee burned/rewarded by the Solana runtime.
                </p>
              </div>
            </div>
          </div>

          {/* SECTION 3: Failure Diagnostics (if failed) */}
          {(row.status === "failed" || row.failure_message || row.intelligence?.failure) && (
            <div className="space-y-3 pt-6">
              <h3 className="text-[11px] font-mono uppercase tracking-[0.14em] text-rose-400 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                3. Failure Diagnostics
              </h3>

              <div className="rounded-lg border border-rose-500/30 bg-rose-950/20 backdrop-blur-md p-4 space-y-3">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-rose-400/90 font-semibold block">
                    Failure Details
                  </span>
                  <p className="text-xs font-mono text-rose-200 mt-1 select-all break-words">
                    {row.failure_message || row.intelligence?.failure?.message || "Transaction reverted on-chain."}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-rose-500/20 text-xs font-mono text-zinc-300">
                  {((row.failure_instruction_index !== null && row.failure_instruction_index !== undefined) ||
                    row.intelligence?.failure?.instruction_index !== null) && (
                    <div>
                      <span className="text-[10px] text-rose-400/80 block uppercase">Instruction Index</span>
                      <span className="text-white">
                        Instruction index: {row.failure_instruction_index ?? row.intelligence?.failure?.instruction_index}
                      </span>
                    </div>
                  )}

                  {(row.failure_program_id || row.intelligence?.failure?.program_id) && (
                    <div>
                      <span className="text-[10px] text-rose-400/80 block uppercase">Failed Program ID</span>
                      <span className="text-white truncate block">
                        Program ID: {row.failure_program_id ?? row.intelligence?.failure?.program_id}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 4: MEV Intelligence (if present) */}
          {row.mev_tip && (
            <div className="space-y-3 pt-6">
              <h3 className="text-[11px] font-mono uppercase tracking-[0.14em] text-amber-400 flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5 text-amber-400" />
                4. MEV Intelligence & Tip Verification
              </h3>

              <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 backdrop-blur-md p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-subtle font-mono uppercase text-[10px] tracking-wider text-amber-400 font-semibold">
                    MEV Tip Details
                  </span>
                  <Badge variant="outline" className="border-amber-500/30 text-amber-400 text-[10px] uppercase font-mono">
                    {row.mev_tip.provider}
                  </Badge>
                </div>

                {row.status === "failed" || row.mev_tip.status === "ATTEMPTED_REVERTED" ? (
                  <p className="text-amber-300 font-mono">
                    Attempted MEV tip: {formatSolAmount(row.mev_tip.amount_lamports)} SOL to {row.mev_tip.provider} (reverted with transaction)
                  </p>
                ) : (
                  <p className="text-emerald-300 font-mono">
                    Committed MEV tip: {formatSolAmount(row.mev_tip.amount_lamports)} SOL to {row.mev_tip.provider}
                  </p>
                )}

                <div className="pt-1 text-[11px] font-mono text-zinc-400 flex items-center justify-between">
                  <span>Recipient: {shortAddress(row.mev_tip.recipient, 8)}</span>
                  <span>Status: {row.status === "failed" ? "ATTEMPTED_REVERTED" : row.mev_tip.status}</span>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 5: Token Balance Changes (Net) */}
          <div className="space-y-3 pt-6">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5 text-zinc-400" />
                5. Token Balance Deltas (Net)
              </h3>
              <span className="text-xs font-mono text-zinc-500 tabular-nums">
                {row.token_deltas.length} asset{row.token_deltas.length === 1 ? "" : "s"}
              </span>
            </div>

            {row.token_deltas.length === 0 ? (
              <p className="text-xs text-zinc-500 italic p-3 rounded-lg border border-zinc-800/70 bg-zinc-950/35">
                No SPL token balance changes occurred for this tracked wallet in this transaction.
              </p>
            ) : (
              <div className="cadelyt-glass-subtle rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-zinc-900/55 border-b border-zinc-800/70 text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                    <tr>
                      <th className="px-4 py-2 text-left font-normal">Token Mint</th>
                      <th className="px-4 py-2 text-right font-normal">Net Amount Delta</th>
                      <th className="px-4 py-2 text-right font-normal">Decimals</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/40">
                    {row.token_deltas.map((delta, idx) => {
                      const isPositive =
                        delta.uiAmountDelta !== null
                          ? delta.uiAmountDelta > 0
                          : !delta.amountDelta.startsWith("-") && delta.amountDelta !== "0";
                      const isNegative =
                        delta.uiAmountDelta !== null
                          ? delta.uiAmountDelta < 0
                          : delta.amountDelta.startsWith("-");

                      return (
                        <tr key={idx} className="hover:bg-zinc-900/40 transition-colors">
                          <td className="px-4 py-2.5 font-mono text-[11px]">
                            <div className="flex items-center gap-1.5">
                              <span className="text-white font-medium">{shortAddress(delta.mint, 6)}</span>
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-5 w-5 text-zinc-500 hover:text-white"
                                aria-label={`Copy token mint ${shortAddress(delta.mint, 4)}`}
                                onClick={() => copyText(delta.mint, `Mint ${shortAddress(delta.mint, 4)}`)}
                              >
                                <Copy className="h-3 w-3" />
                              </Button>
                              <a
                                href={explorerAccountUrl(delta.mint)}
                                target="_blank"
                                rel="noreferrer"
                                aria-label={`View token mint ${shortAddress(delta.mint, 4)} on Solscan`}
                                className="text-zinc-500 hover:text-white inline-flex"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          </td>
                          <td
                            className={cn(
                              "px-4 py-2.5 text-right font-mono tabular-nums font-medium",
                              isPositive && "text-emerald-400",
                              isNegative && "text-rose-400",
                              !isPositive && !isNegative && "text-zinc-400",
                            )}
                          >
                            {delta.uiAmountDelta !== null
                              ? `${delta.uiAmountDelta > 0 ? "+" : ""}${delta.uiAmountDelta}`
                              : `${isPositive ? "+" : ""}${delta.amountDelta}`}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-500">
                            {delta.decimals}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* SECTION 6: Full Identifiers & Diagnostics */}
          <div className="space-y-3 pt-6">
            <h3 className="text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
              <Code2 className="h-3.5 w-3.5 text-zinc-400" />
              6. Cryptographic Identifiers
            </h3>

            <div className="cadelyt-glass-subtle rounded-lg p-4 space-y-3 text-xs">
              <div>
                <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 block mb-1">
                  Full Signature (Base58)
                </span>
                <div className="flex items-center justify-between gap-2 bg-zinc-900/75 px-3 py-2 rounded-md border border-zinc-800/80">
                  <span className="font-mono text-[11px] text-zinc-200 select-all break-all">
                    {row.signature}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-zinc-400 hover:text-white shrink-0"
                    onClick={() => copyText(row.signature, "Full Signature")}
                  >
                    <Copy className="h-3 w-3 mr-1" />
                    Copy
                  </Button>
                </div>
              </div>

              <div>
                <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 block mb-1">
                  Monitored Wallet Target
                </span>
                <div className="flex items-center justify-between gap-2 bg-zinc-900/75 px-3 py-2 rounded-md border border-zinc-800/80">
                  <span className="font-mono text-[11px] text-zinc-200 select-all break-all">
                    {walletAddress}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-zinc-400 hover:text-white shrink-0"
                    onClick={() => copyText(walletAddress, "Wallet Address")}
                  >
                    <Copy className="h-3 w-3 mr-1" />
                    Copy
                  </Button>
                </div>
              </div>

              {/* Raw JSON toggle */}
              <div className="pt-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full border-zinc-800/80 bg-zinc-900/50 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 text-xs justify-between"
                  onClick={() => setShowRawJson((prev) => !prev)}
                >
                  <span className="font-mono text-[11px]">RAW ACTIVITY ENVELOPE (JSON)</span>
                  {showRawJson ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </Button>

                {showRawJson && (
                  <pre className="mt-2 p-3 bg-black/80 rounded-md border border-zinc-800/80 font-mono text-[10px] text-zinc-400 overflow-x-auto max-h-60 select-all">
                    {JSON.stringify(row, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
