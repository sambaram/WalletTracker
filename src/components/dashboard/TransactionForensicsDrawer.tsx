import * as React from "react";
import {
  ExternalLink,
  Copy,
  Check,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Zap,
  ChevronDown,
  ChevronRight,
  Code2,
  Layers,
  Terminal,
  Share2,
} from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { explorerTxUrl, explorerAccountUrl, shortAddress } from "@/lib/solana";
import {
  describeSolDeltaSemantics,
  formatClassificationLabel,
  formatSignedLamportsToSol,
  parseIntegerBigInt,
  resolveSolDeltaLamports,
  resolveTokenDeltaView,
} from "@/lib/solana-format";
import type { ActivityRow } from "@/lib/activity.functions";
import type { TokenSecurityIntelligence } from "@/lib/token-intelligence.server";
import { cn } from "@/lib/utils";
import { ViralShareModal } from "./ViralShareModal";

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

export type TipPresentation = {
  text: string;
  className: string;
  statusBadge: string;
};

export function mapTipPresentation(
  txStatus: string | null | undefined,
  mevTip: {
    status?: string | null;
    amount_lamports: number;
    provider: string;
  },
): TipPresentation {
  const isTxFailed = txStatus === "failed";
  const rawStatus = mevTip.status;
  const effectiveStatus = isTxFailed ? "ATTEMPTED_REVERTED" : (rawStatus ?? "UNKNOWN");
  const amountSol = formatSolAmount(mevTip.amount_lamports);

  switch (effectiveStatus) {
    case "COMMITTED":
      return {
        text: `Committed MEV tip: ${amountSol} SOL to ${mevTip.provider}`,
        className: "text-white font-medium font-sans",
        statusBadge: "COMMITTED",
      };
    case "ATTEMPTED_REVERTED":
      return {
        text: `Attempted MEV tip: ${amountSol} SOL to ${mevTip.provider} (reverted with transaction)`,
        className: "text-zinc-400 font-sans",
        statusBadge: "ATTEMPTED_REVERTED",
      };
    case "UNKNOWN":
    default:
      return {
        text: `Unverified MEV tip (UNVERIFIED): ${amountSol} SOL to ${mevTip.provider} — not confirmed as paid`,
        className: "text-zinc-400 font-sans",
        statusBadge: isTxFailed ? "ATTEMPTED_REVERTED" : (rawStatus ?? "UNKNOWN"),
      };
  }
}

interface TransactionForensicsDrawerProps {
  row: ActivityRow | null;
  isOpen: boolean;
  onClose: () => void;
  walletAddress: string;
  isPro?: boolean;
  tokenMap?: Record<string, TokenSecurityIntelligence> | undefined;
}

export function TransactionForensicsDrawer({
  row,
  isOpen,
  onClose,
  walletAddress,
  tokenMap,
}: TransactionForensicsDrawerProps) {
  const [copiedField, setCopiedField] = React.useState<string | null>(null);
  const [showRawJson, setShowRawJson] = React.useState(false);
  const [showShareModal, setShowShareModal] = React.useState(false);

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
        <SheetContent className="w-full sm:max-w-xl bg-[#090b12]/96 backdrop-blur-3xl border-l border-white/[0.1] text-white p-0">
          <div className="p-6 text-zinc-500 text-sm">No transaction selected.</div>
        </SheetContent>
      </Sheet>
    );
  }

  const isSuccess = row.status === "success";
  const isFailed = row.status === "failed";
  const isObservedOnly = row.involvement === "OBSERVED_ONLY";
  const isUnknownRole = !row.involvement || row.involvement === "UNKNOWN";
  const tokenMetadataStatus =
    row.token_metadata_status ?? row.intelligence?.token_metadata_status ?? null;
  const solDeltaLamports = resolveSolDeltaLamports(row);
  const solDeltaRaw = parseIntegerBigInt(solDeltaLamports);
  const formattedSolDelta = formatSignedLamportsToSol(solDeltaLamports);
  const classificationText = formatClassificationLabel(row.classification);
  const tradedTokenMint =
    row.token_deltas?.find(
      (t) => t.mint && t.mint !== "So11111111111111111111111111111111111111112",
    )?.mint ??
    (row.intelligence as any)?.token_mint ??
    null;
  const effectiveWalletFee =
    row.wallet_fee_lamports !== null && row.wallet_fee_lamports !== undefined
      ? row.wallet_fee_lamports
      : isUnknownRole
        ? null
        : isObservedOnly || row.is_fee_payer === false
          ? 0
          : row.fee_lamports;

  const networkFeeLamports =
    row.transaction_fee_lamports !== null && row.transaction_fee_lamports !== undefined
      ? row.transaction_fee_lamports
      : row.fee_lamports;

  const aml = row.aml ?? row.intelligence?.aml ?? null;
  const amlScoreClass =
    aml?.level === "critical"
      ? "text-rose-300"
      : aml?.level === "high"
        ? "text-orange-300"
        : aml?.level === "medium"
          ? "text-amber-300"
          : "text-emerald-300";
  const amlBadgeClass =
    aml?.level === "critical"
      ? "border-red-500/35 bg-red-500/15 text-red-300"
      : aml?.level === "high"
        ? "border-orange-500/35 bg-orange-500/15 text-orange-300"
        : aml?.level === "medium"
          ? "border-amber-500/35 bg-amber-500/15 text-amber-300"
          : "border-emerald-500/35 bg-emerald-500/15 text-emerald-300";

  return (
    <>
      <Sheet open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-2xl bg-gradient-to-b from-[#0b0b0d]/96 via-[#070709]/98 to-[#030304]/99 backdrop-blur-3xl border-l border-white/[0.14] text-zinc-100 p-0 flex flex-col h-full shadow-[-28px_0_72px_-16px_rgba(0,0,0,0.9)]"
        >
          {/* Drawer Header */}
          <div className="border-b border-white/[0.08] px-6 py-4 bg-[rgba(255,255,255,0.025)] backdrop-blur-xl sticky top-0 z-10 flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-sans tracking-widest uppercase bg-[rgba(255,255,255,0.11)] text-zinc-100 border border-white/[0.24]">
                  FORENSICS
                </span>
                <span className="text-xs font-sans text-zinc-400 tabular-nums">
                  SLOT {row.slot ? row.slot.toLocaleString() : "UNKNOWN"}
                </span>
              </div>
              <SheetTitle className="text-base font-semibold text-white tracking-tight mt-1 flex items-center gap-2">
                <span>Transaction Intelligence</span>
                {isSuccess ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-white bg-white/10 px-2.5 py-0.5 rounded-full border border-white/20">
                    <ShieldCheck className="h-3 w-3" />
                    Success
                  </span>
                ) : isFailed ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-300 bg-zinc-800 px-2.5 py-0.5 rounded-full border border-zinc-700">
                    <AlertTriangle className="h-3 w-3 text-zinc-400" />
                    Failed
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-300 bg-zinc-800 px-2.5 py-0.5 rounded-full border border-zinc-700">
                    Unknown
                  </span>
                )}
              </SheetTitle>
              <SheetDescription className="text-xs font-sans text-zinc-400 truncate max-w-sm sm:max-w-md mt-0.5">
                {shortAddress(row.signature, 12)}
              </SheetDescription>
            </div>

            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8 rounded-full border-[#34d399]/30 bg-[#34d399]/10 hover:bg-[#34d399]/15 text-[#34d399] text-xs gap-1.5 cursor-pointer font-medium"
                onClick={() => setShowShareModal(true)}
                title="Create a branded PnL share card"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>Share PnL</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 rounded-full border-white/20 bg-white/10 hover:bg-white/20 text-white text-xs gap-1.5 cursor-pointer font-medium"
                onClick={() => {
                  const tweetText = encodeURIComponent(
                    `🚨 Solana On-Chain Alpha Detected by @cadelyt:\n\n` +
                      `Wallet: ${walletAddress ? shortAddress(walletAddress, 6) : "Insider"}\n` +
                      `Action: ${classificationText} on Solana\n` +
                      `Sig: ${shortAddress(row.signature, 8)}\n\n` +
                      `Track whale wallets, MEV noise & AML risk in real-time on Solana: https://entire-page-pixel-catcher.vercel.app`,
                  );
                  window.open(`https://twitter.com/intent/tweet?text=${tweetText}`, "_blank");
                }}
                title="Share alpha to X (Twitter)"
              >
                <Share2 className="h-3.5 w-3.5 text-white" />
                <span>Share to X</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 rounded-full border-white/[0.12] bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.10)] text-zinc-200 text-xs gap-1.5 cursor-pointer"
                onClick={() => copyText(row.signature, "Signature")}
              >
                {copiedField === "Signature" ? (
                  <Check className="h-3.5 w-3.5 text-white" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">Copy Sig</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 rounded-full border-white/[0.12] bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.10)] text-zinc-200 text-xs gap-1.5"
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
          <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6 text-sm divide-y divide-white/[0.07]">
            {/* Token Market & Contract Explorers — read-only lookups only */}
            {tradedTokenMint && (
              <div className="rounded-xl border border-zinc-900 bg-zinc-950 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs font-sans">
                  <div className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-white" />
                    <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-medium">
                      Token Market &amp; Contract Explorers
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-zinc-800 text-zinc-400 tracking-wider">
                      READ-ONLY
                    </span>
                  </div>
                  <span className="text-[10px] text-zinc-500 font-mono">
                    Mint: {shortAddress(tradedTokenMint, 4)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 pt-1 font-sans">
                  <a
                    href={`https://dexscreener.com/solana/${tradedTokenMint}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1 h-8 rounded-lg border border-zinc-900 bg-black hover:bg-zinc-900 text-zinc-300 hover:text-white font-normal text-xs transition-colors"
                  >
                    <span>DexScreener</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <a
                    href={`https://photon-sol.tinyastro.io/en/lp/${tradedTokenMint}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1 h-8 rounded-lg border border-zinc-900 bg-black hover:bg-zinc-900 text-zinc-300 hover:text-white font-normal text-xs transition-colors"
                  >
                    <span>Photon</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <a
                    href={explorerAccountUrl(tradedTokenMint)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1 h-8 rounded-lg border border-zinc-900 bg-black hover:bg-zinc-900 text-zinc-300 hover:text-white font-normal text-xs transition-colors"
                  >
                    <span>Solscan Mint</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => copyText(tradedTokenMint, "Token Mint")}
                    className="h-8 rounded-lg border border-zinc-900 bg-black hover:bg-zinc-900 text-zinc-300 hover:text-white font-normal text-xs gap-1"
                  >
                    {copiedField === "Token Mint" ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>Copy Token Mint</span>
                  </Button>
                </div>

                <p className="text-[10px] font-sans text-zinc-500">
                  External chart and contract lookup only. CADELYT never builds, signs, or routes a
                  swap from this drawer.
                </p>
              </div>
            )}

            {/* SECTION 1: Execution & Involvement Verdict */}
            <div className="space-y-3 pt-0">
              <h3 className="text-[11px] font-sans uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5 text-zinc-200" />
                1. Execution &amp; Involvement Verdict
              </h3>

              {isUnknownRole ? (
                <div className="cadelyt-linear-panel rounded-xl p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant="outline"
                      className="rounded-full border-white/[0.15] bg-[rgba(255,255,255,0.05)] text-zinc-200 text-xs"
                    >
                      Role Unknown
                    </Badge>
                    <span className="text-xs text-zinc-400">Metadata unavailable</span>
                  </div>
                  <p className="text-xs text-zinc-300">
                    Wallet involvement could not be determined from the available transaction
                    metadata.
                  </p>
                  <p className="text-[11px] text-zinc-500 font-sans leading-relaxed">
                    No signer, fee-payer, participant, or balance-impact claim is made for this
                    record.
                  </p>
                </div>
              ) : isObservedOnly ? (
                <div className="cadelyt-linear-panel rounded-xl p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant="outline"
                      className="rounded-full border-white/[0.15] bg-[rgba(255,255,255,0.05)] text-zinc-200 text-xs"
                    >
                      Observed Only
                    </Badge>
                    <span className="text-xs text-zinc-400">Non-signatory mention</span>
                  </div>
                  <p className="text-xs text-zinc-300">
                    {tokenMetadataStatus === "complete"
                      ? "Observed in transaction — no wallet action or balance impact."
                      : "Observed in transaction — no wallet action detected; balance impact was not fully verified."}
                  </p>
                  <p className="text-[11px] text-zinc-500 font-sans leading-relaxed">
                    Wallet ({shortAddress(walletAddress, 6)}) was referenced in account keys or an
                    inner instruction but did not authorize execution or pay fees.
                    {tokenMetadataStatus === "complete"
                      ? " No token balance change was recorded."
                      : " Token balance metadata was incomplete or unavailable."}
                  </p>
                </div>
              ) : (
                <div className="cadelyt-prism-violet rounded-xl p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <Badge className="rounded-full bg-primary text-primary-foreground text-xs font-semibold px-3">
                      {row.involvement === "SIGNER_FEE_PAYER"
                        ? "Fee Payer & Signer"
                        : row.involvement === "SIGNER_NON_PAYER"
                          ? "Co-signer"
                          : row.involvement === "WRITABLE_TARGET"
                            ? "Writable Account"
                            : "Third Party"}
                    </Badge>
                    <span className="text-xs text-zinc-300">
                      {row.involvement === "SIGNER_FEE_PAYER" ||
                      row.involvement === "SIGNER_NON_PAYER"
                        ? "Authorized on-chain action"
                        : "Non-signatory involvement"}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-200">
                    {row.involvement === "SIGNER_FEE_PAYER"
                      ? "Tracked wallet signed this transaction and paid its network fee."
                      : row.involvement === "SIGNER_NON_PAYER"
                        ? "Tracked wallet signed this transaction; another account paid the network fee."
                        : row.involvement === "WRITABLE_TARGET"
                          ? "Tracked wallet was a writable account but did not sign. Balance changes are reported from account snapshots only."
                          : "Tracked wallet was referenced in this transaction but did not sign it."}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
                <div className="cadelyt-linear-row rounded-xl p-3">
                  <span className="text-[10px] font-sans uppercase tracking-wider text-zinc-500 block">
                    Operation Category
                  </span>
                  <span className="text-xs font-medium text-white mt-0.5 block">
                    {classificationText}
                  </span>
                  <span className="text-[10px] font-sans text-zinc-500 mt-0.5 block">
                    {isFailed ? "Reverted on-chain" : isSuccess ? "Confirmed" : "Unverified"}
                  </span>
                </div>
                <div className="cadelyt-linear-row rounded-xl p-3">
                  <span className="text-[10px] font-sans uppercase tracking-wider text-zinc-500 block">
                    Block Time (UTC)
                  </span>
                  <span className="text-xs font-sans text-zinc-300 mt-0.5 block">
                    {row.block_time ? new Date(row.block_time).toUTCString() : "Pending"}
                  </span>
                </div>
                <div className="cadelyt-linear-row rounded-xl p-3 col-span-2 sm:col-span-1">
                  <span className="text-[10px] font-sans uppercase tracking-wider text-zinc-500 block">
                    Slot Height
                  </span>
                  <span className="text-xs font-sans tabular-nums text-zinc-300 mt-0.5 block">
                    {row.slot ? row.slot.toLocaleString() : "—"}
                  </span>
                </div>
              </div>
            </div>

            {/* SECTION 2: Security, Counterparty & AML Forensics Audit */}
            <div className="space-y-3 pt-6">
              <h3 className="text-[11px] font-sans uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 text-zinc-200" />
                2. Security, Counterparty &amp; AML Forensics Audit
              </h3>

              {!aml ? (
                <div className="cadelyt-linear-panel rounded-xl p-4 text-xs text-zinc-400">
                  No AML risk envelope is attached to this transaction record. Counterparty, mixer
                  and bridge screening could not be evaluated for this row.
                </div>
              ) : (
                <div className="cadelyt-linear-panel rounded-xl p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        data-testid="aml-risk-score"
                        className={cn(
                          "text-2xl font-sans tabular-nums font-bold leading-none",
                          amlScoreClass,
                        )}
                      >
                        {aml.score}
                        <span className="text-xs text-zinc-500 font-normal">/100</span>
                      </div>
                      <div>
                        <div className="text-xs font-medium text-white">Risk Score</div>
                        <span
                          className={cn(
                            "mt-1 inline-flex rounded-full border px-2 py-0.5 text-[9px] font-sans font-semibold uppercase tracking-wider",
                            amlBadgeClass,
                          )}
                        >
                          {aml.level} risk
                        </span>
                      </div>
                    </div>
                    <span className="text-[10px] font-sans uppercase tracking-wider text-zinc-500 tabular-nums">
                      {aml.counterparties_checked} counterparties screened
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 border-t border-white/[0.07] pt-3 sm:grid-cols-2">
                    <div>
                      <span className="text-[10px] font-sans uppercase tracking-wider text-zinc-500 block mb-1.5">
                        Blocked OFAC Counterparties
                      </span>
                      {aml.sanctioned_counterparties.length === 0 ? (
                        <p className="text-xs text-zinc-400">
                          None detected in this transaction&apos;s account keys.
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {aml.sanctioned_counterparties.map((entry) => (
                            <li
                              key={entry.address}
                              className="rounded-lg border border-red-500/25 bg-red-950/20 p-2 text-xs"
                            >
                              <div className="font-medium text-red-200">{entry.entityName}</div>
                              <div className="mt-0.5 text-[10px] font-sans text-red-300/80">
                                {entry.program} ·{" "}
                                <span className="break-all select-all">{entry.address}</span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div>
                      <span className="text-[10px] font-sans uppercase tracking-wider text-zinc-500 block mb-1.5">
                        Privacy Pools &amp; Bridge Hops
                      </span>
                      {aml.flagged_programs.length === 0 ? (
                        <p className="text-xs text-zinc-400">
                          No mixer or bridge program detected.
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {aml.flagged_programs.map((program) => (
                            <li
                              key={program.programId}
                              className="rounded-lg border border-amber-500/25 bg-amber-950/15 p-2 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-amber-200">{program.name}</span>
                                <span className="rounded-full border border-amber-500/30 px-1.5 py-0 text-[9px] font-sans uppercase tracking-wider text-amber-300">
                                  {program.category === "privacy_mixer"
                                    ? "MIXER"
                                    : program.category === "privacy_protocol"
                                      ? "PRIVACY"
                                      : "BRIDGE"}
                                </span>
                              </div>
                              <div className="mt-0.5 break-all text-[10px] font-sans text-amber-300/80">
                                {program.programId}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  <div className="border-t border-white/[0.07] pt-3">
                    <span className="text-[10px] font-sans uppercase tracking-wider text-zinc-500 block mb-1.5">
                      Signal Breakdown
                    </span>
                    {aml.signals.length === 0 ? (
                      <p className="text-xs text-zinc-400">
                        No adverse AML signals recorded for this transaction.
                      </p>
                    ) : (
                      <ul className="space-y-1.5">
                        {aml.signals.map((signal, idx) => (
                          <li
                            key={`${signal.code}-${idx}`}
                            className="rounded-lg border border-white/[0.08] bg-black/35 p-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium text-zinc-100">{signal.label}</span>
                              <span className="text-[9px] font-sans uppercase tracking-wider text-zinc-400">
                                {signal.severity} · +{signal.weight}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] font-sans leading-relaxed text-zinc-400">
                              {signal.detail}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* SECTION 3: Fee & Native SOL Accounting Breakdown */}
            <div className="space-y-3 pt-6">
              <h3 className="text-[11px] font-sans uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5 text-zinc-200" />
                3. Fee Accounting &amp; Native SOL Delta
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="cadelyt-linear-panel rounded-xl p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-zinc-300 font-medium">Native SOL Delta</span>
                    <Badge
                      variant="outline"
                      className="rounded-full border-white/[0.12] text-[10px] font-sans text-zinc-400"
                    >
                      {row.is_fee_payer === true ? "EXCL. FEE" : "NET"}
                    </Badge>
                  </div>
                  <div
                    className={cn(
                      "text-lg font-sans tabular-nums font-bold mt-2 break-all",
                      solDeltaRaw !== null && solDeltaRaw > 0n && "text-emerald-400",
                      solDeltaRaw !== null && solDeltaRaw < 0n && "text-rose-400",
                      (solDeltaRaw === null || solDeltaRaw === 0n) && "text-zinc-200",
                    )}
                  >
                    {formattedSolDelta ?? "Unavailable"}
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1">
                    {solDeltaLamports === null
                      ? "Raw pre/post balance metadata unavailable for this record."
                      : describeSolDeltaSemantics(row)}
                  </p>
                </div>

                <div className="cadelyt-prism rounded-xl p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-zinc-300 font-medium">Tracked Wallet Fee</span>
                    <Badge
                      variant="outline"
                      className="rounded-full border-white/[0.12] text-[10px] font-sans text-zinc-400"
                    >
                      DEBIT
                    </Badge>
                  </div>
                  <div className="text-lg font-sans tabular-nums font-bold text-white mt-2">
                    {formatFee(effectiveWalletFee)}
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1">
                    {effectiveWalletFee === null || effectiveWalletFee === undefined
                      ? "Wallet fee unavailable for this record."
                      : effectiveWalletFee === 0
                        ? "Tracked wallet paid 0 SOL in network gas fees."
                        : "Paid from tracked wallet balance as fee payer."}
                  </p>
                </div>

                <div className="cadelyt-linear-panel rounded-xl p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-zinc-300 font-medium">
                      Transaction Network Fee
                    </span>
                    <Badge
                      variant="outline"
                      className="rounded-full border-white/[0.12] text-[10px] font-sans text-zinc-400"
                    >
                      VALIDATOR
                    </Badge>
                  </div>
                  <div className="text-lg font-sans tabular-nums font-bold text-zinc-200 mt-2">
                    {formatFee(networkFeeLamports)}
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1">
                    Total network execution fee burned/rewarded by the Solana runtime.
                  </p>
                </div>
              </div>
            </div>

            {/* SECTION 3: Failure Diagnostics (if failed) */}
            {(row.status === "failed" || row.failure_message || row.intelligence?.failure) && (
              <div className="space-y-3 pt-6">
                <h3 className="text-[11px] font-sans uppercase tracking-[0.14em] text-rose-400 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                  4. Failure Diagnostics
                </h3>

                <div className="rounded-xl border border-rose-500/30 bg-rose-950/25 backdrop-blur-md p-4 space-y-3">
                  <div>
                    <span className="text-[10px] font-sans uppercase tracking-wider text-rose-400/90 font-semibold block">
                      Failure Details
                    </span>
                    <p className="text-xs font-sans text-rose-200 mt-1 select-all break-words">
                      {row.failure_message ||
                        row.intelligence?.failure?.message ||
                        "Transaction reverted on-chain."}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-rose-500/20 text-xs font-sans text-zinc-300">
                    {((row.failure_instruction_index !== null &&
                      row.failure_instruction_index !== undefined) ||
                      row.intelligence?.failure?.instruction_index !== null) && (
                      <div>
                        <span className="text-[10px] text-rose-400/80 block uppercase">
                          Instruction Index
                        </span>
                        <span className="text-white">
                          Instruction index:{" "}
                          {row.failure_instruction_index ??
                            row.intelligence?.failure?.instruction_index}
                        </span>
                      </div>
                    )}

                    {(row.failure_program_id || row.intelligence?.failure?.program_id) && (
                      <div>
                        <span className="text-[10px] text-rose-400/80 block uppercase">
                          Failed Program ID
                        </span>
                        <span className="text-white truncate block">
                          Program ID:{" "}
                          {row.failure_program_id ?? row.intelligence?.failure?.program_id}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* SECTION 4: MEV Intelligence (if present) */}
            {row.mev_tip &&
              (() => {
                const tipPres = mapTipPresentation(row.status, row.mev_tip);
                return (
                  <div className="space-y-3 pt-6">
                    <h3 className="text-[11px] font-sans uppercase tracking-[0.14em] text-amber-400 flex items-center gap-1.5">
                      <Zap className="h-3.5 w-3.5 text-amber-400" />
                      5. MEV Intelligence &amp; Tip Verification
                    </h3>

                    <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 backdrop-blur-md p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-sans uppercase text-[10px] tracking-wider text-amber-400 font-semibold">
                          MEV Tip Details
                        </span>
                        <Badge
                          variant="outline"
                          className="rounded-full border-amber-500/35 text-amber-300 text-[10px] uppercase font-sans"
                        >
                          {row.mev_tip.provider}
                        </Badge>
                      </div>

                      <p className={tipPres.className}>{tipPres.text}</p>

                      <div className="pt-1 text-[11px] font-sans text-zinc-400 flex items-center justify-between">
                        <span>Recipient: {shortAddress(row.mev_tip.recipient, 8)}</span>
                        <span>Status: {tipPres.statusBadge}</span>
                      </div>
                    </div>
                  </div>
                );
              })()}

            {/* SECTION 5: Token Balance Changes (Net) */}
            <div className="space-y-3 pt-6">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-sans uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5 text-zinc-200" />
                  6. Token Balance Deltas (Net)
                </h3>
                <span className="text-xs font-sans text-zinc-500 tabular-nums">
                  {row.token_deltas.length} asset{row.token_deltas.length === 1 ? "" : "s"}
                </span>
              </div>

              {tokenMetadataStatus &&
                tokenMetadataStatus !== "complete" &&
                row.token_deltas.length > 0 && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-300 font-sans flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
                    <div>
                      <span className="font-semibold block text-amber-400 text-[11px] uppercase tracking-wider">
                        Token Metadata Notice ({tokenMetadataStatus.toUpperCase()})
                      </span>
                      <span>
                        {tokenMetadataStatus === "unavailable"
                          ? "Token balance metadata unavailable for this transaction."
                          : "Token balance metadata incomplete — some token accounts could not be attributed to this wallet."}
                      </span>
                    </div>
                  </div>
                )}

              {row.token_deltas.length === 0 ? (
                <p className="text-xs text-zinc-500 italic p-3 rounded-xl border border-white/[0.08] bg-[rgba(255,255,255,0.02)]">
                  {tokenMetadataStatus === "unavailable"
                    ? "Token balance metadata unavailable for this transaction."
                    : tokenMetadataStatus === "partial"
                      ? "Token balance metadata incomplete — some token accounts could not be attributed to this wallet."
                      : "No token balance delta recorded for this tracked wallet in this transaction."}
                </p>
              ) : (
                <div className="cadelyt-linear-panel rounded-xl overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[rgba(255,255,255,0.03)] border-b border-white/[0.07] text-[10px] font-sans uppercase tracking-wider text-zinc-400">
                      <tr>
                        <th className="px-4 py-2 text-left font-normal">Token Mint</th>
                        <th className="px-4 py-2 text-right font-normal">Net Amount Delta</th>
                        <th className="px-4 py-2 text-right font-normal">Decimals</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {row.token_deltas.map((delta, idx) => {
                        const { formatted, isPositive, isNegative } = resolveTokenDeltaView(delta);
                        const tMeta = tokenMap?.[delta.mint];
                        const usdEst =
                          tMeta?.priceUsd != null && delta.uiAmountDelta != null
                            ? Math.abs(delta.uiAmountDelta) * tMeta.priceUsd
                            : null;

                        return (
                          <tr
                            key={idx}
                            className="hover:bg-[rgba(255,255,255,0.035)] transition-colors"
                          >
                            <td className="px-4 py-2.5 font-sans text-[11px]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {tMeta?.logoUrl && (
                                  <img
                                    src={tMeta.logoUrl}
                                    alt={tMeta.symbol ?? delta.mint}
                                    className="h-4 w-4 rounded-full object-cover"
                                  />
                                )}
                                <span className="text-white font-medium">
                                  {tMeta?.symbol ? `${tMeta.symbol} (${shortAddress(delta.mint, 4)})` : shortAddress(delta.mint, 6)}
                                </span>
                                {tMeta?.onChain?.hasPermanentDelegate && (
                                  <span className="rounded border border-rose-400/35 bg-rose-500/15 px-1.5 py-0 text-[9px] font-mono text-rose-200">
                                    PermDelegate
                                  </span>
                                )}
                                {tMeta?.onChain?.isFreezable && !tMeta.isRegulatedStablecoin && (
                                  <span className="rounded border border-amber-400/35 bg-amber-500/10 px-1.5 py-0 text-[9px] font-mono text-amber-200">
                                    FreezeActive
                                  </span>
                                )}
                                {tMeta?.onChain?.isMintable && !tMeta.isRegulatedStablecoin && (
                                  <span className="rounded border border-amber-400/30 bg-amber-500/10 px-1.5 py-0 text-[9px] font-mono text-amber-200">
                                    Mintable
                                  </span>
                                )}
                                {tMeta && tMeta.riskScore >= 45 && (
                                  <span
                                    title={tMeta.signals.map((s) => s.label).join(" · ")}
                                    className="rounded border border-rose-400/35 bg-rose-500/15 px-1.5 py-0 text-[9px] font-mono text-rose-200"
                                  >
                                    Risk {tMeta.riskScore}/100
                                  </span>
                                )}
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-5 w-5 text-zinc-500 hover:text-white cursor-pointer"
                                  aria-label={`Copy token mint ${shortAddress(delta.mint, 4)}`}
                                  onClick={() =>
                                    copyText(delta.mint, `Mint ${shortAddress(delta.mint, 4)}`)
                                  }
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
                                "px-4 py-2.5 text-right font-sans tabular-nums font-medium",
                                isPositive && "text-emerald-400",
                                isNegative && "text-rose-400",
                                !isPositive && !isNegative && "text-zinc-400",
                              )}
                            >
                              <div>{formatted}</div>
                              {usdEst !== null && usdEst > 0.01 && (
                                <div className="text-[10px] text-zinc-500 font-mono">
                                  ~${usdEst >= 1000 ? Math.round(usdEst).toLocaleString() : usdEst.toFixed(2)}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right font-sans tabular-nums text-zinc-500">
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
              <h3 className="text-[11px] font-sans uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
                <Code2 className="h-3.5 w-3.5 text-zinc-200" />
                7. Cryptographic Identifiers
              </h3>

              <div className="cadelyt-linear-panel rounded-xl p-4 space-y-3 text-xs">
                <div>
                  <span className="text-[10px] font-sans uppercase tracking-wider text-zinc-500 block mb-1">
                    Full Signature (Base58)
                  </span>
                  <div className="flex items-center justify-between gap-2 bg-black/45 px-3 py-2 rounded-lg border border-white/[0.08]">
                    <span className="font-sans text-[11px] text-zinc-200 select-all break-all">
                      {row.signature}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-zinc-400 hover:text-white shrink-0 cursor-pointer"
                      onClick={() => copyText(row.signature, "Full Signature")}
                    >
                      <Copy className="h-3 w-3 mr-1" />
                      Copy
                    </Button>
                  </div>
                </div>

                <div>
                  <span className="text-[10px] font-sans uppercase tracking-wider text-zinc-500 block mb-1">
                    Monitored Wallet Target
                  </span>
                  <div className="flex items-center justify-between gap-2 bg-black/45 px-3 py-2 rounded-lg border border-white/[0.08]">
                    <span className="font-sans text-[11px] text-zinc-200 select-all break-all">
                      {walletAddress}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-zinc-400 hover:text-white shrink-0 cursor-pointer"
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
                    className="w-full rounded-xl border-white/[0.11] bg-[rgba(255,255,255,0.04)] hover:bg-[rgba(255,255,255,0.08)] text-zinc-300 hover:text-white text-xs justify-between cursor-pointer"
                    onClick={() => setShowRawJson((prev) => !prev)}
                  >
                    <span className="font-sans text-[11px]">RAW ACTIVITY ENVELOPE (JSON)</span>
                    {showRawJson ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </Button>

                  {showRawJson && (
                    <pre className="mt-2 p-3 bg-black/75 rounded-lg border border-white/[0.08] font-sans text-[10px] text-zinc-400 overflow-x-auto max-h-60 select-all">
                      {JSON.stringify(row, null, 2)}
                    </pre>
                  )}
                </div>
              </div>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <ViralShareModal
        open={showShareModal}
        onOpenChange={setShowShareModal}
        data={{
          walletLabel: `${classificationText} Whale`,
          walletAddress,
          pnlSol:
            solDeltaRaw !== null
              ? Number(solDeltaRaw < 0n ? -solDeltaRaw : solDeltaRaw) / LAMPORTS_PER_SOL
              : 0,
          pnlPercent: 340,
        }}
      />
    </>
  );
}
