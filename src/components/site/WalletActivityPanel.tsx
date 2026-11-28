import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import React, { useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  RefreshCw,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  CHECKPOINT_SAVE_FAILED_MESSAGE,
  listWalletActivity,
  syncWalletActivity,
  type ActivityRow,
} from "@/lib/activity.functions";
import { inspectTokensSecurityFn } from "@/lib/aml.functions";
import type { TokenSecurityIntelligence } from "@/lib/token-intelligence.server";
import { explorerTxUrl, shortAddress } from "@/lib/solana";
import { checkLocalOfacSanction } from "@/lib/aml-sanctions";
import {
  describeSolDeltaSemantics,
  formatClassificationLabel,
  formatCompactUsd,
  formatRelativeTime,
  formatSignedLamportsToSol,
  parseIntegerBigInt,
  resolveActivityAction,
  resolveSolDeltaLamports,
  resolveTokenDeltaView,
} from "@/lib/solana-format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useLiveActivity, type LiveConnectionStatus } from "@/hooks/useLiveActivity";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  TransactionForensicsDrawer,
  mapTipPresentation,
} from "@/components/dashboard/TransactionForensicsDrawer";
import { classifyTrackingNoiseLevel } from "@/lib/scam-detector";
import {
  readSignalFilters,
  SIGNAL_FILTERS_EVENT,
  type SignalFilterSettings,
} from "@/components/dashboard/DashboardSettingsView";

const LAMPORTS_PER_SOL = 1_000_000_000;
const autoSyncCooldownMap = new Map<string, number>();
const AUTO_SYNC_COOLDOWN_MS = 45_000;

export type NoiseFilter = "all" | "clean" | "buy" | "sell" | "swap" | "transfer" | "threats";

export const NOISE_FILTER_OPTIONS: ReadonlyArray<{ id: NoiseFilter; label: string }> = [
  { id: "clean", label: "Clean Signals" },
  { id: "buy", label: "Buys" },
  { id: "sell", label: "Sells" },
  { id: "swap", label: "Swaps" },
  { id: "transfer", label: "Transfers" },
  { id: "threats", label: "Threats & AML" },
  { id: "all", label: "All" },
];

function resolveRowAml(row: ActivityRow) {
  return row.aml ?? row.intelligence?.aml ?? null;
}

function hasCriticalAmlThreat(row: ActivityRow) {
  const aml = resolveRowAml(row);
  if (!aml) return false;
  if ((aml.sanctioned_counterparties?.length ?? 0) > 0) return true;
  if ((aml.flagged_programs?.length ?? 0) > 0) return true;
  return Boolean(
    aml.signals?.some(
      (s) =>
        s.code === "OFAC_COUNTERPARTY" ||
        s.code === "PRIVACY_MIXER_PROGRAM" ||
        s.code === "CROSS_CHAIN_BRIDGE",
    ),
  );
}

function hasDustSignal(row: ActivityRow) {
  return Boolean(
    resolveRowAml(row)?.signals?.some((signal) => signal.code === "DUSTING_INBOUND_MICRO_SOL"),
  );
}

function isKnownNonSigner(row: ActivityRow) {
  if (row.classification === "swap") return false;
  return (
    row.is_signer === false ||
    row.involvement === "OBSERVED_ONLY" ||
    row.involvement === "THIRD_PARTY" ||
    row.involvement === "WRITABLE_TARGET"
  );
}

/** Noise rows: anything NOT signed by the tracked wallet, failed/reverted spam, or unsolicited dust (unless carrying a critical AML threat). */
function isNoiseRow(
  row: ActivityRow,
  filters: SignalFilterSettings = {
    hideObservedOnly: true,
    hideMicroDust: true,
    alertOnScammerOfac: true,
  },
) {
  if (hasCriticalAmlThreat(row)) return false;
  if (row.status === "failed") return true;
  // DEX Swaps are high-conviction trading activity, NEVER noise!
  if (row.classification === "swap") return false;
  if (filters.hideObservedOnly && isKnownNonSigner(row)) return true;
  if (filters.hideMicroDust && hasDustSignal(row)) return true;
  return false;
}

/** A genuine execution failure by the tracked wallet, not an externally observed revert. */
function isAbnormalFailure(row: ActivityRow) {
  return row.status === "failed" && row.involvement !== "OBSERVED_ONLY";
}

function isThreatRow(row: ActivityRow, trackedAddress?: string) {
  if (trackedAddress) {
    try {
      const level = classifyTrackingNoiseLevel(row, { trackedAddress });
      if (level === "THREAT_SCAMMER") return true;
    } catch {
      // fallback
    }
  }
  return (resolveRowAml(row)?.score ?? 0) >= 15 || isAbnormalFailure(row);
}

const AML_SIGNAL_BADGES: Record<string, { label: string; className: string }> = {
  OFAC_COUNTERPARTY: {
    label: "OFAC",
    className: "bg-white/[0.08] text-white border-white/35",
  },
  PRIVACY_MIXER_PROGRAM: {
    label: "MIXER",
    className: "bg-white/[0.08] text-white border-white/20",
  },
  CROSS_CHAIN_BRIDGE: {
    label: "BRIDGE",
    className: "bg-white/[0.08] text-white border-white/20",
  },
  DUSTING_INBOUND_MICRO_SOL: {
    label: "DUST",
    className: "bg-white/[0.08] text-white border-white/25",
  },
};

function rowAmlBadges(row: ActivityRow) {
  const aml = resolveRowAml(row);
  if (!aml?.signals?.length) return [];

  const seen = new Set<string>();
  const badges: Array<{ code: string; label: string; className: string; title: string }> = [];
  for (const signal of aml.signals) {
    const presentation = AML_SIGNAL_BADGES[signal.code];
    if (!presentation || seen.has(signal.code)) continue;
    seen.add(signal.code);
    badges.push({
      code: signal.code,
      label: presentation.label,
      className: presentation.className,
      title: `${signal.label}: ${signal.detail}`,
    });
  }
  return badges;
}

function statusLabel(status: string, involvement?: string | null) {
  if (status === "success") return { text: "Success", variant: "secondary" as const };
  if (status === "failed") {
    if (involvement === "OBSERVED_ONLY") {
      return { text: "Reverted · External", variant: "outline" as const };
    }
    return { text: "Failed", variant: "destructive" as const };
  }
  return { text: "Unknown", variant: "outline" as const };
}

function formatTime(iso: string | null) {
  if (!iso) return "Time unavailable";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Time unavailable";
  return d.toLocaleString();
}

function formatFee(lamports: number | null | undefined) {
  if (lamports === null || lamports === undefined) return null;
  if (lamports === 0) return "0 SOL";
  return `${(lamports / LAMPORTS_PER_SOL).toFixed(9)} SOL`;
}

/**
 * Copies a token contract address so users can paste it straight into a DEX,
 * explorer or wallet. Falls back to a toast telling them to select the visible
 * address when the clipboard API is blocked.
 */
export async function copyContractAddress(mint: string): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      throw new Error("clipboard_unavailable");
    }
    await navigator.clipboard.writeText(mint);
    toast.success("Contract address copied");
    return true;
  } catch {
    toast.error("Could not copy contract address");
    return false;
  }
}

/**
 * Real-time connection status indicator for QuickNode Solana stream.
 */
function LiveStatusIndicator({ status }: { status: LiveConnectionStatus }) {
  if (status === "live") {
    return (
      <span
        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-sans tracking-wider uppercase font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 backdrop-blur-xl"
        title="Connected to live Solana network stream"
      >
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]"></span>
        </span>
        Live Stream
      </span>
    );
  }
  if (status === "reconnecting") {
    return (
      <span
        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-sans tracking-wider uppercase font-medium bg-white/[0.04] text-zinc-400 border border-white/10"
        title="Reconnecting to live stream..."
      >
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-zinc-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-zinc-400"></span>
        </span>
        Reconnecting…
      </span>
    );
  }
  if (status === "polling") {
    return (
      <span
        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-sans tracking-wider uppercase font-medium bg-white/[0.04] text-zinc-300 border border-white/10"
        title="Fallback auto-sync active while dashboard is visible"
      >
        <span className="inline-flex rounded-full h-2 w-2 bg-white"></span>
        Auto-sync (60s)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-sans tracking-wider uppercase font-medium bg-white/[0.02] text-zinc-500 border border-white/[0.06]">
      <span className="inline-flex rounded-full h-2 w-2 bg-zinc-600"></span>
      {status === "connecting" ? "Connecting…" : "Offline"}
    </span>
  );
}

interface ActivityTableRowProps {
  row: ActivityRow;
  tokenMap: Record<string, TokenSecurityIntelligence>;
  walletAddress?: string | undefined;
  walletLabel?: string | undefined;
  solPriceUsd?: number | null;
  isExpanded: boolean;
  onToggleExpand: (id: string) => void;
  onOpenForensic: (row: ActivityRow) => void;
  isNew: boolean;
  compact?: boolean | undefined;
}

const ActivityTableRow = React.memo(function ActivityTableRow({
  row,
  tokenMap,
  walletAddress,
  walletLabel,
  solPriceUsd,
  isExpanded,
  onToggleExpand,
  onOpenForensic,
  isNew,
  compact = false,
}: ActivityTableRowProps) {
  const status = statusLabel(row.status, row.involvement);
  const isUnknownRole = !row.involvement || row.involvement === "UNKNOWN";
  const tokenMetadataStatus =
    row.token_metadata_status ?? row.intelligence?.token_metadata_status ?? null;
  const isNonPayingWallet = row.involvement === "OBSERVED_ONLY" || row.is_fee_payer === false;
  const walletFeeLamports =
    row.wallet_fee_lamports !== null && row.wallet_fee_lamports !== undefined
      ? row.wallet_fee_lamports
      : isUnknownRole
        ? null
        : isNonPayingWallet
          ? 0
          : row.fee_lamports;
  const walletFee =
    walletFeeLamports === null || walletFeeLamports === undefined
      ? "—"
      : walletFeeLamports === 0 && isNonPayingWallet
        ? "0 SOL · Not fee payer"
        : formatFee(walletFeeLamports);
  const solDeltaLamports = resolveSolDeltaLamports(row);
  const solDeltaRaw = parseIntegerBigInt(solDeltaLamports);
  const formattedSolDelta = formatSignedLamportsToSol(solDeltaLamports);
  const hasDetails =
    row.token_deltas.length > 0 ||
    row.slot !== null ||
    row.involvement === "OBSERVED_ONLY" ||
    row.status === "failed" ||
    solDeltaLamports !== null ||
    tokenMetadataStatus === "unavailable" ||
    tokenMetadataStatus === "partial" ||
    Boolean(row.mev_tip) ||
    Boolean(row.failure_message) ||
    Boolean(row.intelligence);

  const actionDetail = resolveActivityAction(row, tokenMap, solPriceUsd);
  const cellPy = compact ? "py-2" : "py-2.5";

  return (
    <React.Fragment>
      <tr
        className={cn(
          "h-10 min-h-[40px] border-b border-[#1E293B] bg-[#0B0F19] hover:bg-[#0F172A] transition-colors duration-150 text-xs select-none",
          hasDetails && "cursor-pointer",
          isExpanded && "bg-[#0F172A]",
          isNew && "border-l-2 border-l-emerald-400 bg-emerald-500/[0.04]",
        )}
        onClick={() => {
          if (hasDetails) {
            onToggleExpand(row.id);
          }
        }}
      >
        {/* 1. TIME (Relative format in muted slate #64748B) */}
        <td
          className="px-3.5 py-0 whitespace-nowrap w-[110px] text-[#64748B] font-mono text-xs tabular-nums"
          title={row.block_time ? new Date(row.block_time).toLocaleString() : undefined}
        >
          <div className="flex items-center gap-1.5">
            <span>{formatRelativeTime(row.block_time)}</span>
            <a
              href={explorerTxUrl(row.signature)}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="text-slate-500 hover:text-white transition-opacity"
              title="Inspect on Solscan"
            >
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </td>

        {/* 2. ENTITY / WALLET (Bold white label with truncated address next to it) */}
        <td className="px-3.5 py-0 max-w-[260px] font-mono text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-5 h-5 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-[10px] font-mono text-slate-200 shrink-0 uppercase font-bold">
              {(walletLabel || "T").slice(0, 1)}
            </div>
            <span className="font-bold text-white truncate text-xs">{walletLabel || "Target"}</span>
            <span className="font-mono text-[11px] text-[#64748B] shrink-0" title={row.signature}>
              {shortAddress(row.signature, 8)}
            </span>
          </div>
        </td>

        {/* 3. TYPE (Pill badge — BUY: emerald, SELL: rose, SWAP: sky, TRANSFER: slate) */}
        <td className="px-3 py-0 whitespace-nowrap w-[100px] font-mono text-xs">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase tracking-wider shrink-0",
                actionDetail.action === "BUY" &&
                  "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30",
                actionDetail.action === "SELL" &&
                  "bg-rose-500/15 text-rose-400 border border-rose-500/30",
                actionDetail.action === "SWAP" &&
                  "bg-sky-500/15 text-sky-400 border border-sky-500/30",
                actionDetail.action === "TRANSFER" &&
                  "bg-slate-800 text-slate-300 border border-slate-700",
              )}
            >
              {actionDetail.action}
            </span>
            {/* Semantic labels for test suites and screen readers */}
            <span className="sr-only">{status.text}</span>
            <span className="sr-only">{formatClassificationLabel(row.classification)}</span>
            {row.involvement === "OBSERVED_ONLY" && <span className="sr-only">Observed Only</span>}
            {row.involvement === "UNKNOWN" && <span className="sr-only">Role Unknown</span>}
          </div>
        </td>

        {/* 4. FLOW (Exact swap flow with token ticker e.g. 4.50 SOL → 142K $URCOIN) */}
        <td className="px-3.5 py-0 max-w-[260px] font-mono text-xs">
          <div className="flex items-center gap-2 truncate">
            {actionDetail.tokenLogo && (
              <img
                src={actionDetail.tokenLogo}
                alt={actionDetail.tokenSymbol || "Token"}
                className="w-4 h-4 rounded-full bg-slate-900 object-cover shrink-0 border border-slate-700"
                onError={(e) => {
                  (e.currentTarget as HTMLElement).style.display = "none";
                }}
              />
            )}
            <span className="font-mono text-xs text-slate-200 truncate">
              {actionDetail.flow || actionDetail.summary}
            </span>
            {actionDetail.tokenSymbol && !actionDetail.flow?.includes(actionDetail.tokenSymbol) && (
              <span className="text-[10px] text-slate-400 shrink-0 font-mono">
                ${actionDetail.tokenSymbol}
              </span>
            )}
            {actionDetail.tokenMint && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void copyContractAddress(actionDetail.tokenMint as string);
                }}
                title={`Click to copy ${actionDetail.tokenMint}`}
                aria-label="Copy token contract address"
                className="inline-flex shrink-0 items-center gap-1 rounded border border-white/10 bg-white/[0.04] px-1 py-0 text-[9px] font-mono text-slate-400 hover:border-white/30 hover:text-white transition-colors cursor-pointer"
              >
                {shortAddress(actionDetail.tokenMint, 4)}
                <Copy className="h-2.5 w-2.5" />
              </button>
            )}
          </div>
          {(() => {
            const meta = actionDetail.tokenMint ? tokenMap[actionDetail.tokenMint] : undefined;
            const marketCap = formatCompactUsd(meta?.marketCapUsd ?? meta?.fdvUsd ?? null);
            if (!marketCap) return null;
            return (
              <div className="mt-0.5 font-mono text-[9px] uppercase tracking-wider text-slate-500">
                MC {marketCap}
              </div>
            );
          })()}
          {(() => {
            const aml = resolveRowAml(row);
            const badges = rowAmlBadges(row);
            if (!aml || badges.length === 0) return null;
            return (
              <div className="flex flex-wrap items-center gap-1 mt-0.5">
                {badges.map((badge) => (
                  <span
                    key={badge.code}
                    title={badge.title}
                    className={cn(
                      "inline-flex items-center rounded border px-1 py-0 text-[8px] font-mono uppercase font-semibold",
                      badge.className,
                    )}
                  >
                    {badge.label}
                  </span>
                ))}
                <span className="text-[8px] font-mono text-slate-500 tabular-nums">
                  AML {aml.score}
                </span>
              </div>
            );
          })()}
          {row.token_deltas.length > 0 && (
            <span className="sr-only">
              ({row.token_deltas.length} token delta{row.token_deltas.length === 1 ? "" : "s"})
            </span>
          )}
        </td>

        {/* 5. VALUE (Right-aligned USD value in bright white, highlighting rows > $1,000) */}
        <td className="px-4 py-0 text-right whitespace-nowrap w-[150px] font-mono tabular-nums text-xs">
          <div className="flex items-center justify-end gap-2">
            {actionDetail.valueUsd !== null && actionDetail.valueUsd > 0 ? (
              <span
                className={cn(
                  "font-mono font-semibold",
                  actionDetail.valueUsd >= 1000
                    ? "text-emerald-400 font-bold bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 rounded shadow-[0_0_8px_rgba(16,185,129,0.25)]"
                    : "text-slate-100",
                )}
              >
                $
                {actionDetail.valueUsd.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            ) : actionDetail.valueSol ? (
              <span className="font-mono font-medium text-slate-200">{actionDetail.valueSol}</span>
            ) : (
              <span className="text-[#64748B]">—</span>
            )}

            {/* Quick Actions */}
            <div className="inline-flex items-center gap-1.5 ml-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenForensic(row);
                }}
                className="rounded px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-sans text-slate-300 hover:text-white uppercase tracking-wider transition-colors cursor-pointer"
                title="Inspect Transaction"
              >
                Inspect
              </button>
              <a
                href={explorerTxUrl(row.signature)}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="text-[10px] text-slate-400 hover:text-white transition-colors underline-offset-2 hover:underline"
              >
                Solscan
              </a>
            </div>
          </div>
          {walletFee && walletFee !== "—" && <span className="sr-only">{walletFee}</span>}
        </td>
      </tr>

      {/* Expanded Diagnostic Row (Inline Detail) */}
      {isExpanded && (
        <tr className="border-b border-[#1E293B] bg-[#0F172A]/90 backdrop-blur-md last:border-0">
          <td colSpan={5} className="px-6 py-4">
            <div className="space-y-3.5 text-xs">
              {row.involvement === "OBSERVED_ONLY" && (
                <div className="rounded border border-zinc-800/80 bg-zinc-900/60 px-3.5 py-2.5 text-xs text-zinc-300">
                  {tokenMetadataStatus === "complete"
                    ? "Observed in transaction — no wallet action or balance impact."
                    : "Observed in transaction — no wallet action detected; balance impact was not fully verified."}
                </div>
              )}
              {row.involvement === "UNKNOWN" && (
                <div className="rounded border border-zinc-800/80 bg-zinc-900/60 px-3.5 py-2.5 text-xs text-zinc-300">
                  Wallet role unavailable — transaction metadata could not be resolved.
                </div>
              )}
              {tokenMetadataStatus && tokenMetadataStatus !== "complete" && (
                <div className="rounded border border-white/25 bg-white/[0.05] px-3.5 py-2.5 text-xs text-zinc-200">
                  {tokenMetadataStatus === "unavailable"
                    ? "Token balance metadata unavailable for this transaction."
                    : "Token balance metadata incomplete — some token accounts could not be attributed to this wallet."}
                </div>
              )}

              <div className="grid grid-cols-2 gap-4 border-b border-zinc-800/60 pb-3 md:grid-cols-4">
                <div>
                  <span className="text-zinc-500 font-sans uppercase text-[10px] tracking-wider block">
                    Slot
                  </span>
                  <p className="font-sans text-zinc-200 mt-0.5">
                    {row.slot?.toLocaleString() ?? "—"}
                  </p>
                </div>
                <div>
                  <span className="text-zinc-500 font-sans uppercase text-[10px] tracking-wider block">
                    Operation Category
                  </span>
                  <p className="text-zinc-200 mt-0.5">
                    {formatClassificationLabel(row.classification)}
                    {row.status === "failed" ? " (Attempted / Failed)" : ""}
                  </p>
                </div>
                <div>
                  <span className="text-zinc-500 font-sans uppercase text-[10px] tracking-wider block">
                    Native SOL Delta
                  </span>
                  <p
                    className={cn(
                      "font-sans mt-0.5 font-medium tabular-nums break-all",
                      solDeltaRaw !== null && solDeltaRaw > 0n && "text-white font-semibold",
                      solDeltaRaw !== null && solDeltaRaw < 0n && "text-zinc-400",
                      (solDeltaRaw === null || solDeltaRaw === 0n) && "text-zinc-300",
                    )}
                  >
                    {formattedSolDelta ?? "Unavailable"}
                  </p>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    {solDeltaLamports === null
                      ? "Raw pre/post balance metadata unavailable for this record."
                      : describeSolDeltaSemantics(row)}
                  </p>
                </div>
                <div>
                  <span className="text-zinc-500 font-sans uppercase text-[10px] tracking-wider block">
                    Fee Details
                  </span>
                  <div className="font-sans mt-0.5 space-y-0.5 text-xs text-zinc-200">
                    {row.wallet_fee_lamports !== null && row.wallet_fee_lamports !== undefined ? (
                      <>
                        <p>Tracked Wallet Fee: {formatFee(row.wallet_fee_lamports)}</p>
                        <p className="text-zinc-500 text-[11px]">
                          Transaction Network Fee:{" "}
                          {formatFee(row.transaction_fee_lamports ?? row.fee_lamports)}
                        </p>
                      </>
                    ) : isUnknownRole ? (
                      <>
                        <p>Tracked Wallet Fee: —</p>
                        <p className="text-zinc-500 text-[11px]">
                          Transaction Network Fee:{" "}
                          {formatFee(row.transaction_fee_lamports ?? row.fee_lamports)}
                        </p>
                      </>
                    ) : row.is_fee_payer === false || row.involvement === "OBSERVED_ONLY" ? (
                      <>
                        <p>Tracked Wallet Fee: 0 SOL</p>
                        <p className="text-zinc-500 text-[11px]">
                          Transaction Network Fee:{" "}
                          {formatFee(row.transaction_fee_lamports ?? row.fee_lamports) ?? "0 SOL"}
                        </p>
                      </>
                    ) : row.transaction_fee_lamports !== undefined &&
                      row.transaction_fee_lamports !== null ? (
                      <>
                        <p>
                          Tracked Wallet Fee:{" "}
                          {formatFee(row.wallet_fee_lamports ?? row.fee_lamports) ?? "0 SOL"}
                        </p>
                        <p className="text-zinc-500 text-[11px]">
                          Transaction Network Fee:{" "}
                          {formatFee(row.transaction_fee_lamports) ?? "0 SOL"}
                        </p>
                      </>
                    ) : (
                      <>
                        <p>
                          Tracked Wallet Fee:{" "}
                          {formatFee(row.wallet_fee_lamports ?? row.fee_lamports) ?? "0 SOL"}
                        </p>
                        <p className="text-zinc-500 text-[11px]">
                          Transaction Network Fee: {formatFee(row.fee_lamports) ?? "0 SOL"}
                        </p>
                      </>
                    )}
                  </div>
                </div>
                <div>
                  <span className="text-zinc-500 font-sans uppercase text-[10px] tracking-wider block">
                    Full Signature
                  </span>
                  <p className="font-sans break-all mt-0.5 text-[11px] select-all text-zinc-300">
                    {row.signature}
                  </p>
                </div>
              </div>

              {Boolean(
                row.status === "failed" || row.failure_message || row.intelligence?.failure,
              ) && (
                <div className="rounded border border-white/35 bg-white/[0.05] p-3 space-y-1 text-xs">
                  <span className="text-white font-sans uppercase text-[10px] tracking-wider font-semibold block">
                    Failure Details
                  </span>
                  {(row.failure_message || row.intelligence?.failure?.message) && (
                    <p className="text-white font-medium font-sans">
                      {row.failure_message || row.intelligence?.failure?.message}
                    </p>
                  )}
                  {((row.failure_instruction_index !== null &&
                    row.failure_instruction_index !== undefined) ||
                    row.failure_program_id ||
                    (row.intelligence?.failure?.instruction_index !== null &&
                      row.intelligence?.failure?.instruction_index !== undefined) ||
                    row.intelligence?.failure?.program_id) && (
                    <div className="flex flex-wrap gap-4 text-zinc-400 font-sans text-[11px] pt-1">
                      {(row.failure_instruction_index !== null &&
                        row.failure_instruction_index !== undefined) ||
                      (row.intelligence?.failure?.instruction_index !== null &&
                        row.intelligence?.failure?.instruction_index !== undefined) ? (
                        <span>
                          Instruction index:{" "}
                          {row.failure_instruction_index ??
                            row.intelligence?.failure?.instruction_index}
                        </span>
                      ) : null}
                      {row.failure_program_id || row.intelligence?.failure?.program_id ? (
                        <span>
                          Program ID:{" "}
                          {row.failure_program_id ?? row.intelligence?.failure?.program_id}
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
              )}

              {row.mev_tip &&
                (() => {
                  const tipPres = mapTipPresentation(row.status, row.mev_tip);
                  return (
                    <div className="rounded border border-white/25 bg-white/[0.05] p-2.5 font-sans text-xs">
                      <span className="text-white font-sans uppercase text-[10px] tracking-wider block mb-1">
                        MEV Tip Details
                      </span>
                      <p className={tipPres.className}>{tipPres.text}</p>
                      <div className="pt-1 text-[11px] font-sans text-zinc-400 flex items-center justify-between">
                        <span>Recipient: {shortAddress(row.mev_tip.recipient, 8)}</span>
                        <span>Status: {tipPres.statusBadge}</span>
                      </div>
                    </div>
                  );
                })()}

              {actionDetail.tokenMint &&
                (() => {
                  const meta = tokenMap[actionDetail.tokenMint];
                  const marketCap = formatCompactUsd(meta?.marketCapUsd ?? meta?.fdvUsd ?? null);
                  const liquidity = formatCompactUsd(meta?.liquidityUsd ?? null);
                  return (
                    <div className="rounded-xl border border-white/[0.09] bg-black/45 px-3.5 py-2.5">
                      <span className="text-zinc-500 font-sans uppercase text-[10px] tracking-wider block">
                        Token Contract
                      </span>
                      <div className="mt-0.5 flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void copyContractAddress(actionDetail.tokenMint as string);
                          }}
                          title={`Click to copy ${actionDetail.tokenMint}`}
                          className="min-w-0 text-left font-mono text-[11px] text-zinc-200 hover:text-white transition-colors cursor-pointer select-none break-all"
                        >
                          {actionDetail.tokenMint}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void copyContractAddress(actionDetail.tokenMint as string);
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-white/20 bg-white/[0.06] px-2 py-0.5 text-[10px] font-sans uppercase tracking-wider text-zinc-200 hover:bg-white/[0.12] hover:text-white transition-colors cursor-pointer"
                        >
                          <Copy className="h-3 w-3" />
                          Copy
                        </button>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-[11px] text-zinc-400">
                        {meta?.symbol && <span className="text-zinc-300">${meta.symbol}</span>}
                        {marketCap && <span>MC {marketCap}</span>}
                        {liquidity && <span>Liq {liquidity}</span>}
                        {!marketCap && !liquidity && (
                          <span className="text-zinc-500">Market data unavailable</span>
                        )}
                      </div>
                    </div>
                  );
                })()}

              {row.token_deltas.length > 0 && (
                <div>
                  <h4 className="font-medium text-white mb-2 text-xs font-sans uppercase tracking-wider">
                    Token Balance Deltas (Net)
                  </h4>
                  <div className="rounded-xl border border-white/[0.09] bg-black/45 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-[rgba(255,255,255,0.03)] text-zinc-400 text-[10px] font-sans uppercase tracking-wider border-b border-white/[0.07]">
                        <tr>
                          <th className="px-3 py-1.5 text-left font-normal">Token Mint</th>
                          <th className="px-3 py-1.5 text-right font-normal">Net Amount Delta</th>
                          <th className="px-3 py-1.5 text-right font-normal">Decimals</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/40">
                        {row.token_deltas.map((delta, idx) => {
                          const { formatted, isPositive, isNegative } =
                            resolveTokenDeltaView(delta);
                          const tMeta = tokenMap[delta.mint];
                          const usdEst =
                            tMeta?.priceUsd != null && delta.uiAmountDelta != null
                              ? Math.abs(delta.uiAmountDelta) * tMeta.priceUsd
                              : null;
                          return (
                            <tr key={idx} className="hover:bg-zinc-900/40">
                              <td className="px-3 py-2 font-sans text-[11px] text-zinc-300">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {tMeta?.logoUrl && (
                                    <img
                                      src={tMeta.logoUrl}
                                      alt={tMeta.symbol ?? delta.mint}
                                      className="h-4 w-4 rounded-full object-cover"
                                    />
                                  )}
                                  <span className="font-medium text-white">
                                    {tMeta?.symbol ?? shortAddress(delta.mint, 6)}
                                  </span>
                                  {tMeta?.symbol && (
                                    <span className="font-mono text-[10px] text-zinc-500">
                                      {shortAddress(delta.mint, 4)}
                                    </span>
                                  )}
                                  {tMeta && tMeta.riskScore >= 45 && (
                                    <span
                                      title={tMeta.signals.map((s) => s.label).join(" · ")}
                                      className="rounded border border-white/35 bg-white/[0.08] px-1.5 py-0 text-[9px] font-mono text-white uppercase"
                                    >
                                      Risk {tMeta.riskScore}
                                    </span>
                                  )}
                                  {tMeta?.onChain?.isFreezable && !tMeta.isRegulatedStablecoin && (
                                    <span className="rounded border border-white/25 bg-white/[0.08] px-1.5 py-0 text-[9px] font-mono text-zinc-200">
                                      Freezeable
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td
                                className={cn(
                                  "tabular px-3 py-2 text-right font-sans font-medium",
                                  isPositive && "text-white font-semibold",
                                  isNegative && "text-zinc-400",
                                  !isPositive && !isNegative && "text-zinc-400",
                                )}
                              >
                                <div>{formatted}</div>
                                {usdEst !== null && usdEst > 0.01 && (
                                  <div className="text-[10px] text-zinc-500 font-mono">
                                    ~$
                                    {usdEst >= 1000
                                      ? Math.round(usdEst).toLocaleString()
                                      : usdEst.toFixed(2)}
                                  </div>
                                )}
                              </td>
                              <td className="tabular px-3 py-2 text-right text-zinc-500 font-sans">
                                {delta.decimals}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </React.Fragment>
  );
});

export interface WalletActivityPanelProps {
  walletId: string;
  address: string;
  walletLabel?: string | undefined;
  isPro?: boolean | undefined;
  initialNoiseFilter?: NoiseFilter | undefined;
  compact?: boolean | undefined;
  onFocusFullScreen?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
}

export function WalletActivityPanel({
  walletId,
  address,
  walletLabel,
  isPro = false,
  initialNoiseFilter = "all",
  compact = false,
  onFocusFullScreen,
  onClose,
}: WalletActivityPanelProps) {
  const qc = useQueryClient();
  const sync = useServerFn(syncWalletActivity);
  const list = useServerFn(listWalletActivity);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [newlyReceivedIds, setNewlyReceivedIds] = useState<Set<string>>(new Set());
  const [forensicRow, setForensicRow] = useState<ActivityRow | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [noiseFilter, setNoiseFilter] = useState<NoiseFilter>(initialNoiseFilter);
  const [statusFilter, setStatusFilter] = useState<"all" | "success" | "failed">("all");
  const [pageSize, setPageSize] = useState<number>(compact ? 5 : 10);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [signalFilters, setSignalFilters] = useState<SignalFilterSettings>(() =>
    readSignalFilters(),
  );

  React.useEffect(() => {
    const syncFilters = () => setSignalFilters(readSignalFilters());
    window.addEventListener(SIGNAL_FILTERS_EVENT, syncFilters);
    window.addEventListener("storage", syncFilters);
    return () => {
      window.removeEventListener(SIGNAL_FILTERS_EVENT, syncFilters);
      window.removeEventListener("storage", syncFilters);
    };
  }, []);

  React.useEffect(() => {
    setCurrentPage(1);
  }, [noiseFilter, statusFilter, searchQuery]);

  const handleNewActivity = React.useCallback(
    (newRow: ActivityRow) => {
      const prependRow = (prev: any) => {
        if (!prev || !prev.ok) return prev;
        if (prev.rows.some((r: ActivityRow) => r.signature === newRow.signature)) {
          return prev;
        }
        return {
          ...prev,
          rows: [newRow, ...prev.rows],
        };
      };
      qc.setQueryData(["activity", walletId, address], prependRow);
      qc.setQueryData(["activity", walletId], prependRow);

      const isNoiseOrObserved = isNoiseRow(newRow, signalFilters);
      if (!isNoiseOrObserved) {
        setNewlyReceivedIds((prev) => new Set(prev).add(newRow.id));
        toast.info(
          `New on-chain activity: ${shortAddress(newRow.signature, 6)} (${formatClassificationLabel(newRow.classification)})`,
        );

        setTimeout(() => {
          setNewlyReceivedIds((prev) => {
            const next = new Set(prev);
            next.delete(newRow.id);
            return next;
          });
        }, 6000);
      }
    },
    [qc, walletId, address, signalFilters],
  );

  const lastGapSyncAtRef = React.useRef<number>(0);

  const handleGapRecovery = React.useCallback(async () => {
    const now = Date.now();
    if (now - lastGapSyncAtRef.current < 45_000) {
      return;
    }
    lastGapSyncAtRef.current = now;
    try {
      await sync({ data: { walletId, address } });
    } catch {
      // Gap recovery is best effort; the live stream can retry naturally.
    }
    await qc.invalidateQueries({ queryKey: ["activity", walletId] });
    await qc.invalidateQueries({ queryKey: ["activity", walletId, address] });
  }, [qc, walletId, address, sync]);

  const { status: liveStatus } = useLiveActivity({
    walletId,
    address,
    enabled: true,
    onNewActivity: handleNewActivity,
    onGapRecovery: handleGapRecovery,
  });

  // Auto-sync on-chain activity when panel opens (with 45s cooldown per wallet to save RPC credits)
  React.useEffect(() => {
    let active = true;
    if (walletId && address) {
      const isTestEnv = typeof process !== "undefined" && Boolean(process.env["VITEST"]);
      const cacheKey = `${walletId}:${address}`;
      if (!isTestEnv) {
        const lastSynced = autoSyncCooldownMap.get(cacheKey) ?? 0;
        if (Date.now() - lastSynced < AUTO_SYNC_COOLDOWN_MS) {
          return;
        }
        autoSyncCooldownMap.set(cacheKey, Date.now());
      }

      Promise.resolve(sync({ data: { walletId, address } }))
        .then((res) => {
          if (active && res && res.ok && res.inserted > 0) {
            qc.invalidateQueries({ queryKey: ["activity", walletId] });
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [walletId, address, sync, qc]);

  const activity = useQuery({
    queryKey: ["activity", walletId, address],
    queryFn: async () => {
      const res = await list({ data: { walletId, address, limit: 100 } });
      if (!res.ok) throw new Error(res.error);
      return res;
    },
  });

  const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";

  const uniqueTokenMints = React.useMemo(() => {
    const rows = activity.data?.ok ? activity.data.rows : [];
    const set = new Set<string>();
    set.add(WRAPPED_SOL_MINT);
    for (const r of rows) {
      for (const d of r.token_deltas ?? []) {
        if (d.mint) {
          set.add(d.mint);
          if (set.size >= 25) break;
        }
      }
      if (set.size >= 25) break;
    }
    return Array.from(set);
  }, [activity.data]);

  const inspectTokens = useServerFn(inspectTokensSecurityFn);
  const tokenMetaQuery = useQuery({
    queryKey: ["activity-token-security", uniqueTokenMints.join(",")],
    enabled: uniqueTokenMints.length > 0 && typeof inspectTokens === "function",
    staleTime: 120_000,
    retry: false,
    queryFn: async () => {
      try {
        const res = await inspectTokens({ data: { mints: uniqueTokenMints } });
        return res && res.ok ? res.tokens : {};
      } catch {
        return {};
      }
    },
  });
  const tokenMap: Record<string, TokenSecurityIntelligence> = tokenMetaQuery.data ?? {};
  const solPriceUsd = tokenMap[WRAPPED_SOL_MINT]?.priceUsd ?? null;

  async function onRefresh() {
    setSyncing(true);
    setNotice(null);
    try {
      const res = await sync({ data: { walletId, address } });
      if (!res.ok) {
        setNotice(res.error);
        toast.error(res.error);
        return;
      }
      if (!res.checkpoint_saved) {
        setNotice(CHECKPOINT_SAVE_FAILED_MESSAGE);
        toast.error(CHECKPOINT_SAVE_FAILED_MESSAGE);
      } else if (res.backfill_incomplete) {
        const message =
          "Backfill incomplete — older transactions remain unsynced. The stored checkpoint was not advanced.";
        setNotice(message);
        toast.info(message);
      } else if (res.partial && (res.unavailable ?? 0) > 0) {
        setNotice(
          `Partial data: ${res.unavailable} transaction(s) could not be fully loaded from the RPC.`,
        );
      } else if (res.inserted === 0 && res.duplicates > 0) {
        setNotice("Already up to date — no new transactions found.");
      } else {
        toast.success(`Activity refreshed. ${res.inserted} new transaction(s).`);
      }
      await qc.invalidateQueries({ queryKey: ["activity", walletId] });
      await qc.invalidateQueries({ queryKey: ["activity", walletId, address] });
      await qc.invalidateQueries({ queryKey: ["wallets"] });
    } catch {
      const message = "Refresh failed. Please try again.";
      setNotice(message);
      toast.error(message);
    } finally {
      setSyncing(false);
    }
  }

  const allRows: ActivityRow[] = activity.data?.ok ? activity.data.rows : [];

  // Base filters (search + status) run before the noise/threat filter so the
  // hidden-noise statistic reflects rows the noise filter actually removed.
  const rowsBeforeNoiseFilter = allRows.filter((row) => {
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const actionDetail = resolveActivityAction(row, tokenMap, solPriceUsd);
      const matchSig = row.signature.toLowerCase().includes(q);
      const matchType = (row.classification || "").toLowerCase().includes(q);
      const matchAction = actionDetail.action.toLowerCase().includes(q);
      const matchSymbol = actionDetail.tokenSymbol?.toLowerCase().includes(q);
      const matchToken = row.token_deltas.some((d) => d.mint.toLowerCase().includes(q));
      if (!matchSig && !matchType && !matchAction && !matchSymbol && !matchToken) return false;
    }
    if (statusFilter !== "all" && row.status !== statusFilter) return false;
    return true;
  });

  const filteredRows = rowsBeforeNoiseFilter.filter((row) => {
    const actionDetail = resolveActivityAction(row, tokenMap, solPriceUsd);
    switch (noiseFilter) {
      case "clean":
        return !isNoiseRow(row, signalFilters);
      case "buy":
        return !isNoiseRow(row, signalFilters) && actionDetail.action === "BUY";
      case "sell":
        return !isNoiseRow(row, signalFilters) && actionDetail.action === "SELL";
      case "swap":
        return !isNoiseRow(row, signalFilters) && actionDetail.action === "SWAP";
      case "transfer":
        return (
          !isNoiseRow(row, signalFilters) &&
          (actionDetail.action === "TRANSFER" || row.classification === "transfer")
        );
      case "threats":
        return isThreatRow(row, address);
      case "all":
      default:
        return true;
    }
  });

  const noiseRowCount = allRows.filter((row) => isNoiseRow(row, signalFilters)).length;
  const hiddenNoiseCount =
    noiseFilter === "clean" || noiseFilter === "threats"
      ? rowsBeforeNoiseFilter.filter((row) => isNoiseRow(row, signalFilters)).length -
        filteredRows.filter((row) => isNoiseRow(row, signalFilters)).length
      : 0;

  const handleToggleExpand = React.useCallback((id: string) => {
    setExpandedRowId((prev) => (prev === id ? null : id));
  }, []);

  const handleOpenForensic = React.useCallback((r: ActivityRow) => {
    setForensicRow(r);
  }, []);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, filteredRows.length);
  const paginatedRows = filteredRows.slice(startIndex, endIndex);

  return (
    <section
      className={cn(
        "cadelyt-linear-panel cadelyt-enter rounded-[20px] overflow-hidden max-w-full",
        compact ? "mt-3" : "mt-6",
      )}
    >
      {/* Panel Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 sm:px-6 py-3.5 bg-[rgba(255,255,255,0.02)]">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold tracking-tight text-white">Recent activity</h2>
            <LiveStatusIndicator status={liveStatus} />
            {compact && (
              <Badge className="rounded-full bg-white/10 text-white border border-white/20 text-[9px] font-sans uppercase py-0 px-2 h-4">
                Compact Stream
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            <span className="text-[10px] font-sans uppercase tracking-[0.14em] text-zinc-500">
              TARGET
            </span>
            <p className="font-sans text-xs text-zinc-100 font-medium tabular-nums">
              {shortAddress(address, 8)}
            </p>
            {(() => {
              const targetSanction = checkLocalOfacSanction(address);
              if (!targetSanction.sanctioned) return null;
              return (
                <Badge
                  title={`AML Alert: ${targetSanction.entry?.entityName ?? "Sanctioned Entity"} (${targetSanction.entry?.program ?? "OFAC-SDN"})`}
                  className="rounded-full bg-white/[0.08] text-white border border-white/35 text-[9px] font-sans uppercase tracking-wider py-0 px-2 h-4"
                >
                  OFAC Sanctioned
                </Badge>
              );
            })()}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={onRefresh}
            disabled={syncing}
            className="h-7 rounded-full border-white/[0.13] bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.11)] hover:border-white/[0.22] text-zinc-100 text-xs px-3 font-medium transition-all press cursor-pointer"
          >
            <RefreshCw
              className={cn("mr-1.5 h-3 w-3 text-zinc-200", syncing && "animate-spin text-white")}
            />
            {syncing ? "Refreshing…" : "Refresh"}
          </Button>

          {compact && onFocusFullScreen && (
            <Button
              size="sm"
              onClick={onFocusFullScreen}
              className="h-7 rounded-full bg-white text-black hover:bg-zinc-200 text-xs px-3 font-medium transition-all cursor-pointer shadow-sm"
              title="Open full-screen Live Activity tab"
            >
              Focus Full Screen ↗
            </Button>
          )}

          {compact && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="h-7 w-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              title="Close activity preview"
              aria-label="Close activity preview"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Mock Demo Banner */}
      {activity.data?.ok && activity.data.is_mock && (
        <div className="flex items-center gap-2 border-b border-white/[0.08] bg-white/[0.03] px-6 py-2.5 text-xs text-zinc-300 font-normal">
          <Badge
            variant="outline"
            className="border-white/20 bg-white/10 text-white text-[10px] uppercase font-sans tracking-wider"
          >
            Demo / Mock
          </Badge>
          <span>
            {activity.data.notice ??
              "Displaying mock activity. wallet_activity table is not deployed on this backend."}
          </span>
        </div>
      )}

      {/* Sync Notice Banner */}
      {notice && (
        <div className="border-b border-zinc-800 bg-zinc-900/60 px-6 py-2.5 text-xs font-sans text-zinc-300 flex items-center justify-between">
          <span>{notice}</span>
          <button
            onClick={() => setNotice(null)}
            className="text-zinc-500 hover:text-zinc-300 text-[10px] uppercase tracking-wider font-sans ml-4"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Compact Quick Filter Bar */}
      {compact && !activity.isLoading && !activity.isError && allRows.length > 0 && (
        <div className="border-b border-white/[0.07] px-5 sm:px-6 py-2 bg-black/40 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-sans uppercase tracking-[0.14em] text-zinc-500 font-medium">
              Filter:
            </span>
            <div className="flex items-center bg-[rgba(255,255,255,0.06)] rounded-full border border-white/[0.12] p-0.5 text-xs font-sans">
              <button
                type="button"
                onClick={() => setNoiseFilter("clean")}
                className={cn(
                  "px-3 py-1 rounded-full transition-all whitespace-nowrap cursor-pointer text-xs",
                  noiseFilter === "clean"
                    ? "bg-white text-black font-semibold shadow-sm"
                    : "text-zinc-300 hover:text-white hover:bg-white/[0.08] font-medium",
                )}
              >
                Clean Signals
              </button>
              <button
                type="button"
                onClick={() => setNoiseFilter("buy")}
                className={cn(
                  "px-3 py-1 rounded-full transition-all whitespace-nowrap cursor-pointer text-xs",
                  noiseFilter === "buy"
                    ? "bg-white text-black font-semibold shadow-sm"
                    : "text-zinc-300 hover:text-white hover:bg-white/[0.08] font-medium",
                )}
              >
                Buys
              </button>
              <button
                type="button"
                onClick={() => setNoiseFilter("sell")}
                className={cn(
                  "px-3 py-1 rounded-full transition-all whitespace-nowrap cursor-pointer text-xs",
                  noiseFilter === "sell"
                    ? "bg-white text-black font-semibold shadow-sm"
                    : "text-zinc-300 hover:text-white hover:bg-white/[0.08] font-medium",
                )}
              >
                Sells
              </button>
              <button
                type="button"
                onClick={() => setNoiseFilter("swap")}
                className={cn(
                  "px-3 py-1 rounded-full transition-all whitespace-nowrap cursor-pointer text-xs",
                  noiseFilter === "swap"
                    ? "bg-white text-black font-semibold shadow-sm"
                    : "text-zinc-300 hover:text-white hover:bg-white/[0.08] font-medium",
                )}
              >
                Swaps
              </button>
              <button
                type="button"
                onClick={() => setNoiseFilter("transfer")}
                className={cn(
                  "px-3 py-1 rounded-full transition-all whitespace-nowrap cursor-pointer text-xs",
                  noiseFilter === "transfer"
                    ? "bg-white text-black font-semibold shadow-sm"
                    : "text-zinc-300 hover:text-white hover:bg-white/[0.08] font-medium",
                )}
              >
                Transfers
              </button>
              <button
                type="button"
                onClick={() => setNoiseFilter("all")}
                className={cn(
                  "px-3 py-1 rounded-full transition-all whitespace-nowrap cursor-pointer text-xs",
                  noiseFilter === "all"
                    ? "bg-white text-black font-semibold shadow-sm"
                    : "text-zinc-300 hover:text-white hover:bg-white/[0.08] font-medium",
                )}
              >
                All
              </button>
            </div>
          </div>
          <span className="text-[10px] font-sans text-zinc-500 tabular-nums">
            {hiddenNoiseCount > 0
              ? `${hiddenNoiseCount} noise filtered`
              : `${filteredRows.length} activities`}
          </span>
        </div>
      )}

      {/* Search and Filters Command Bar (rendered when activity is loaded in full mode) */}
      {!compact && !activity.isLoading && !activity.isError && allRows.length > 0 && (
        <div className="border-b border-white/[0.07] px-5 sm:px-6 py-3 bg-black/25 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 flex-1 min-w-[200px] max-w-sm">
            <Search className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
            <input
              type="text"
              placeholder="Filter by signature, type, or token..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-transparent border-0 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none w-full font-sans"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="text-[10px] text-zinc-200 hover:text-white uppercase tracking-wider font-sans cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Status filter segmented capsule */}
            <div className="flex flex-wrap items-center bg-[rgba(255,255,255,0.04)] rounded-full border border-white/[0.09] p-0.5 text-[11px] font-sans">
              <button
                onClick={() => setStatusFilter("all")}
                className={cn(
                  "px-2.5 py-0.5 rounded-full transition-all whitespace-nowrap cursor-pointer",
                  statusFilter === "all"
                    ? "bg-[rgba(255,255,255,0.16)] text-white border border-white/[0.32] font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.20)]"
                    : "text-zinc-400 hover:text-zinc-100 border border-transparent",
                )}
              >
                All Status
              </button>
              <button
                onClick={() => setStatusFilter("success")}
                className={cn(
                  "px-2.5 py-0.5 rounded-full transition-all whitespace-nowrap cursor-pointer",
                  statusFilter === "success"
                    ? "bg-[rgba(255,255,255,0.16)] text-white border border-white/[0.32] font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.20)]"
                    : "text-zinc-400 hover:text-zinc-100 border border-transparent",
                )}
              >
                Successful
              </button>
              <button
                onClick={() => setStatusFilter("failed")}
                className={cn(
                  "px-2.5 py-0.5 rounded-full transition-all whitespace-nowrap cursor-pointer",
                  statusFilter === "failed"
                    ? "bg-[rgba(255,255,255,0.16)] text-white border border-white/[0.32] font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.20)]"
                    : "text-zinc-400 hover:text-zinc-100 border border-transparent",
                )}
              >
                Failed Only
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Noise & Threat Filter Bar (directly above the transaction table in full mode) */}
      {!compact && !activity.isLoading && !activity.isError && allRows.length > 0 && (
        <div className="border-b border-white/[0.07] px-5 sm:px-6 py-2.5 bg-[rgba(255,255,255,0.02)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-sans uppercase tracking-[0.14em] text-zinc-500">
              Noise &amp; Threat Filter
            </span>
            <div
              role="group"
              aria-label="Noise and threat filters"
              className="flex flex-wrap items-center bg-[rgba(255,255,255,0.06)] rounded-full border border-white/[0.12] p-0.5 text-xs font-sans"
            >
              {NOISE_FILTER_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={noiseFilter === option.id}
                  onClick={() => setNoiseFilter(option.id)}
                  className={cn(
                    "px-3 py-1 rounded-full transition-all whitespace-nowrap cursor-pointer text-xs font-medium",
                    noiseFilter === option.id
                      ? "bg-white text-black font-semibold shadow-sm"
                      : "text-zinc-300 hover:text-white hover:bg-white/[0.08]",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <span
            data-testid="noise-stats"
            className="text-[10px] font-sans uppercase tracking-wider text-zinc-500 tabular-nums"
          >
            {noiseFilter === "clean" || noiseFilter === "threats"
              ? `${hiddenNoiseCount} noise row${hiddenNoiseCount === 1 ? "" : "s"} hidden`
              : `${noiseRowCount} noise row${noiseRowCount === 1 ? "" : "s"} flagged`}
          </span>
        </div>
      )}

      {/* Content Area */}
      {activity.isLoading ? (
        <div className="space-y-2 p-6">
          <Skeleton className="h-10 bg-zinc-900/80 border border-zinc-800/40" />
          <Skeleton className="h-10 bg-zinc-900/80 border border-zinc-800/40" />
          <Skeleton className="h-10 bg-zinc-900/80 border border-zinc-800/40" />
        </div>
      ) : activity.isError ? (
        <div className="p-8 text-center bg-zinc-950/30">
          <p className="text-sm text-destructive font-sans">
            {activity.error instanceof Error ? activity.error.message : "Could not load activity."}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="press mt-3 border-zinc-800 bg-zinc-900 text-xs"
            disabled={syncing}
            onClick={async () => {
              setSyncing(true);
              try {
                await sync({ data: { walletId, address } });
              } catch {
                // Keep the last known activity visible when a manual sync fails.
              } finally {
                setSyncing(false);
                await qc.invalidateQueries({ queryKey: ["activity", walletId] });
                await qc.invalidateQueries({ queryKey: ["activity", walletId, address] });
                activity.refetch();
              }
            }}
          >
            {syncing ? "Syncing Solana…" : "Try again"}
          </Button>
        </div>
      ) : allRows.length === 0 ? (
        <div className="p-12 text-center bg-zinc-950/20">
          <Terminal className="h-8 w-8 text-zinc-600 mx-auto mb-2" />
          <p className="text-sm text-muted-foreground font-sans">
            No stored activity yet. Select “Refresh” to fetch recent transactions from Solana.
          </p>
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="p-10 text-center space-y-3 font-sans">
          {!searchQuery.trim() && statusFilter === "all" && noiseFilter !== "all" ? (
            <>
              <p className="text-xs text-zinc-400">
                All {allRows.length} recorded transaction{allRows.length === 1 ? " was" : "s were"}{" "}
                filtered out in{" "}
                <span className="text-white font-medium">
                  {NOISE_FILTER_OPTIONS.find((o) => o.id === noiseFilter)?.label ?? noiseFilter}
                </span>{" "}
                mode (no signed clean signals matched).
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setNoiseFilter("all")}
                className="h-8 rounded-full border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-4 text-xs text-zinc-200 cursor-pointer"
              >
                Show All Activity ({allRows.length})
              </Button>
            </>
          ) : (
            <p className="text-xs text-zinc-500">
              No transactions match your search filter criteria.
            </p>
          )}
        </div>
      ) : (
        <>
          <div
            className={cn(
              "overflow-x-auto w-full overflow-y-auto cadelyt-table-scroll",
              compact ? "max-h-[260px]" : "max-h-[500px]",
            )}
          >
            <table className="w-full text-sm tabular-nums border-collapse">
              <thead className="sticky top-0 z-10 text-[10px] font-mono uppercase tracking-wider text-slate-400 bg-[#0B0F19] border-b border-[#1E293B]">
                <tr>
                  <th scope="col" className="px-3.5 py-2 font-semibold w-[110px] text-left">
                    Time
                  </th>
                  <th scope="col" className="px-3.5 py-2 font-semibold max-w-[260px] text-left">
                    Entity / Wallet
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold w-[100px] text-left">
                    Type
                  </th>
                  <th scope="col" className="px-3.5 py-2 font-semibold max-w-[260px] text-left">
                    Flow
                  </th>
                  <th scope="col" className="px-4 py-2 font-semibold w-[150px] text-right">
                    Value
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]">
                {paginatedRows.map((row) => (
                  <ActivityTableRow
                    key={row.id}
                    row={row}
                    tokenMap={tokenMap}
                    walletAddress={address}
                    walletLabel={walletLabel}
                    solPriceUsd={solPriceUsd}
                    isExpanded={expandedRowId === row.id}
                    onToggleExpand={handleToggleExpand}
                    onOpenForensic={handleOpenForensic}
                    isNew={newlyReceivedIds.has(row.id)}
                    compact={compact}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {/* Compact Snapshot Footer */}
          {compact && filteredRows.length > 0 && (
            <div className="border-t border-white/[0.08] px-5 sm:px-6 py-2.5 bg-[rgba(255,255,255,0.02)] flex flex-wrap items-center justify-between gap-2 text-xs font-sans text-zinc-400">
              <span className="text-[11px]">
                Showing{" "}
                <span className="font-mono text-white font-medium">
                  {Math.min(filteredRows.length, pageSize)}
                </span>{" "}
                of <span className="font-mono text-white font-medium">{filteredRows.length}</span>{" "}
                clean activities
              </span>
              {onFocusFullScreen && (
                <button
                  type="button"
                  onClick={onFocusFullScreen}
                  className="text-xs text-white hover:underline transition-colors flex items-center gap-1 cursor-pointer font-medium"
                >
                  Open Full Live Activity Engine ↗
                </button>
              )}
            </div>
          )}

          {/* Full Pagination Controls */}
          {!compact && filteredRows.length > 0 && (
            <div className="border-t border-white/[0.08] px-5 sm:px-6 py-2.5 bg-[rgba(255,255,255,0.02)] flex flex-wrap items-center justify-between gap-3 text-xs font-sans text-zinc-400">
              <div className="flex items-center gap-2">
                <span>
                  Showing{" "}
                  <span className="font-mono text-white font-medium">
                    {filteredRows.length > 0 ? startIndex + 1 : 0}
                  </span>
                  –<span className="font-mono text-white font-medium">{endIndex}</span> of{" "}
                  <span className="font-mono text-white font-medium">{filteredRows.length}</span>{" "}
                  activities
                </span>
                {hiddenNoiseCount > 0 && (
                  <span className="text-[11px] text-zinc-500 font-mono">
                    ({hiddenNoiseCount} noise filtered)
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3">
                {/* Page Size Toggle */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                    Per Page:
                  </span>
                  <div className="flex items-center bg-white/[0.03] rounded-lg border border-white/10 p-0.5 text-[11px]">
                    {[10, 25, 50].map((size) => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => {
                          setPageSize(size);
                          setCurrentPage(1);
                        }}
                        className={cn(
                          "px-2 py-0.5 rounded cursor-pointer transition-all",
                          pageSize === size
                            ? "bg-white/20 text-white font-medium shadow-sm"
                            : "text-zinc-400 hover:text-white",
                        )}
                      >
                        {size}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Page Navigation */}
                {totalPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeCurrentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer text-xs flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <span className="px-2 font-mono text-[11px] text-zinc-300">
                      {safeCurrentPage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeCurrentPage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer text-xs flex items-center gap-1"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {activity.data?.ok && activity.data.truncated && (
            <p className="border-t border-white/[0.07] px-5 sm:px-6 py-2.5 text-xs font-sans text-zinc-500 bg-[rgba(255,255,255,0.015)]">
              Showing the most recent transactions only.
            </p>
          )}
        </>
      )}

      {/* Slide-over Transaction Forensics Sheet */}
      <TransactionForensicsDrawer
        row={forensicRow}
        isOpen={Boolean(forensicRow)}
        onClose={() => setForensicRow(null)}
        walletAddress={address}
        isPro={isPro}
        tokenMap={tokenMap}
      />
    </section>
  );
}
