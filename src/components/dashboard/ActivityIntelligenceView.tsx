import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  ExternalLink,
  FileSearch,
  Fingerprint,
  Loader2,
  Radar,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Waves,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  getAmlStatusSummaryFn,
  inspectTokensSecurityFn,
  screenWalletAmlFn,
  traceFundingGraphFn,
  type ScreenWalletAmlResult,
} from "@/lib/aml.functions";
import type { SanctionedExposureHit, WalletAmlExposureReport } from "@/lib/aml-screening.server";
import type { AlgorithmicFundingGraph } from "@/lib/funding-graph.server";
import type { TokenSecurityIntelligence } from "@/lib/token-intelligence.server";
import type { AmlRiskLevel } from "@/lib/aml-sanctions";
import { FundingFlowGraph } from "./FundingFlowGraph";
import { WalletPortfolioCard } from "./WalletPortfolioCard";
import {
  explorerAccountUrl,
  explorerTxUrl,
  isValidSolanaAddress,
  shortAddress,
} from "@/lib/solana";
import { cn } from "@/lib/utils";
import type { DashboardTab } from "./DashboardSidebar";
import type { TrackedWalletItem } from "./TrackedWalletsList";

interface ActivityIntelligenceViewProps {
  wallets: TrackedWalletItem[];
  selectedWalletId: string | null;
  onNavigateTab: (tab: DashboardTab) => void;
  onSelectWallet: (id: string) => void;
}

const RISK_PRESENTATION: Record<
  AmlRiskLevel,
  { label: string; text: string; bar: string; chip: string }
> = {
  low: {
    label: "Low Risk",
    text: "text-emerald-300",
    bar: "bg-emerald-400",
    chip: "border-emerald-400/30 bg-emerald-500/10 text-emerald-200",
  },
  medium: {
    label: "Medium Risk",
    text: "text-amber-300",
    bar: "bg-amber-400",
    chip: "border-amber-400/30 bg-amber-500/10 text-amber-200",
  },
  high: {
    label: "High Risk",
    text: "text-orange-300",
    bar: "bg-orange-400",
    chip: "border-orange-400/30 bg-orange-500/10 text-orange-200",
  },
  critical: {
    label: "Critical Risk",
    text: "text-rose-300",
    bar: "bg-rose-400",
    chip: "border-rose-400/30 bg-rose-500/10 text-rose-200",
  },
};

const RELATION_LABEL: Record<SanctionedExposureHit["relation"], string> = {
  direct: "Direct match",
  "1_hop_funder": "1-Hop upstream funder",
  co_signer: "Co-signer",
  counterparty: "1-Hop counterparty",
};

const LAYER_1_MATCH_LAYERS = new Set([
  "ofac_sdn_local",
  "ofac_sdn_live",
  "custom_blocklist",
  "supabase_blacklist",
]);

const PRIVACY_BRIDGE_FAMILIES = [
  { key: "elusiv", label: "Elusiv", kind: "Privacy pool", match: /elusiv/i },
  { key: "light", label: "Light Protocol", kind: "ZK privacy", match: /light protocol/i },
  { key: "wormhole", label: "Wormhole", kind: "Bridge", match: /wormhole/i },
  { key: "debridge", label: "deBridge", kind: "Bridge", match: /debridge/i },
  { key: "mayan", label: "Mayan", kind: "Bridge", match: /mayan/i },
] as const;

const SEVERITY_CHIP: Record<AmlRiskLevel, string> = {
  low: "border-white/[0.14] bg-white/[0.05] text-zinc-300",
  medium: "border-amber-400/25 bg-amber-500/10 text-amber-200",
  high: "border-orange-400/25 bg-orange-500/10 text-orange-200",
  critical: "border-rose-400/30 bg-rose-500/10 text-rose-200",
};

function readScanParamAddress(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = new URLSearchParams(window.location.search).get("scan");
    const clean = raw?.trim() ?? "";
    return clean && isValidSolanaAddress(clean) ? clean : null;
  } catch {
    return null;
  }
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString([], {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function RelationBadge({ relation }: { relation: SanctionedExposureHit["relation"] }) {
  const isDirect = relation === "direct";
  const isCritical = relation === "1_hop_funder" || relation === "co_signer";
  return (
    <Badge
      className={cn(
        "rounded-full border px-2 py-0 text-[9px] font-sans uppercase tracking-wider",
        isDirect
          ? "border-rose-400/40 bg-rose-500/15 text-rose-200"
          : isCritical
            ? "border-orange-400/35 bg-orange-500/10 text-orange-200"
            : "border-white/[0.14] bg-white/[0.05] text-zinc-300",
      )}
    >
      {RELATION_LABEL[relation]}
    </Badge>
  );
}

export function ActivityIntelligenceView({
  wallets,
  selectedWalletId,
  onNavigateTab,
  onSelectWallet,
}: ActivityIntelligenceViewProps) {
  const selectedWallet = wallets.find((w) => w.id === selectedWalletId) ?? wallets[0] ?? null;
  const defaultAddress = selectedWallet?.address ?? "";

  const [scanAddress, setScanAddress] = useState(() => readScanParamAddress() ?? defaultAddress);
  const [scanDepth, setScanDepth] = useState(8);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [report, setReport] = useState<WalletAmlExposureReport | null>(null);
  const [fundingGraph, setFundingGraph] = useState<AlgorithmicFundingGraph | null>(null);
  const [tokenMintInput, setTokenMintInput] = useState("");
  const [tokenAudit, setTokenAudit] = useState<TokenSecurityIntelligence | null>(null);
  const [isAuditingToken, setIsAuditingToken] = useState(false);
  const [tokenAuditError, setTokenAuditError] = useState<string | null>(null);
  const autoFilledAddress = useRef(defaultAddress);
  const pendingAutoScan = useRef<string | null>(readScanParamAddress());

  // Wallets load after the panel mounts; fill the input once they arrive without
  // overwriting an address the user already typed.
  useEffect(() => {
    const nextAddress = selectedWallet?.address ?? "";
    setScanAddress((current) =>
      current.trim() === "" || current === autoFilledAddress.current ? nextAddress : current,
    );
    autoFilledAddress.current = nextAddress;
  }, [selectedWallet?.address]);

  // Deep link from the watchlist "Security Scan" action (?scan=<address>):
  // run exactly one scan for the requested address on mount.
  useEffect(() => {
    const address = pendingAutoScan.current;
    if (!address) return;
    pendingAutoScan.current = null;

    // Consume the one-shot deep link so remounting this tab does not re-scan.
    try {
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        if (url.searchParams.has("scan")) {
          url.searchParams.delete("scan");
          window.history.replaceState({}, "", url.toString());
        }
      }
    } catch {
      // Best-effort URL cleanup; the scan still runs.
    }

    void runScan(address);
    // Intentionally on mount only; runScan reads the default trace depth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scanWallet = useServerFn(screenWalletAmlFn);
  const traceGraph = useServerFn(traceFundingGraphFn);
  const inspectTokens = useServerFn(inspectTokensSecurityFn);
  const getAmlStatus = useServerFn(getAmlStatusSummaryFn);

  const feedStatusQuery = useQuery({
    queryKey: ["aml-feed-status"],
    queryFn: async () => {
      const res = await getAmlStatus();
      return res.stats;
    },
    retry: false,
    staleTime: 5 * 60_000,
  });

  const layerStatus = report?.layerStatus ?? feedStatusQuery.data ?? null;

  const risk = report ? RISK_PRESENTATION[report.riskLevel] : null;
  const layer1Match = Boolean(
    report?.directScreening.sanctioned && LAYER_1_MATCH_LAYERS.has(report.directScreening.layer),
  );
  const scorechainMatch = report?.directScreening.layer === "scorechain_api";

  const sortedSignals = useMemo(() => {
    if (!report) return [];
    return [...report.signals].sort((a, b) => b.weight - a.weight);
  }, [report]);

  const families = useMemo(() => {
    if (!report) return [];
    return PRIVACY_BRIDGE_FAMILIES.map((family) => {
      const hits = report.flaggedPrograms.filter((program) => family.match.test(program.name));
      return {
        ...family,
        hits,
        count: hits.reduce((sum, hit) => sum + hit.count, 0),
      };
    });
  }, [report]);

  const matchedFamilies = families.filter((family) => family.count > 0);
  const dustSignal = report?.signals.find((signal) => signal.code === "INBOUND_DUSTING_PATTERN");

  async function runScan(rawAddress: string) {
    const address = rawAddress.trim();
    if (!address) {
      setScanError("Paste a Solana wallet address or scan the active wallet.");
      return;
    }
    if (!isValidSolanaAddress(address)) {
      setScanError("Invalid Solana public address (must be 32-44 base58 characters).");
      return;
    }

    setIsScanning(true);
    setScanError(null);
    try {
      const [res, graphRes] = await Promise.all([
        scanWallet({ data: { address, maxTxs: scanDepth } }),
        traceGraph({ data: { address, rootMaxTxs: Math.min(scanDepth, 12) } }).catch(() => null),
      ]);
      if (!res.ok) {
        setReport(null);
        setFundingGraph(null);
        setScanError(
          res.code === "invalid_address"
            ? res.message
            : "The AML scan could not complete. Verify RPC availability and try again.",
        );
        return;
      }
      setScanAddress(address);
      setReport(res.report);
      setFundingGraph(graphRes && graphRes.ok ? graphRes.graph : null);
    } catch {
      setReport(null);
      setFundingGraph(null);
      setScanError("The AML scan could not complete. Verify RPC availability and try again.");
    } finally {
      setIsScanning(false);
    }
  }

  async function runTokenAudit(rawMint: string) {
    const cleanMint = rawMint.trim();
    if (!isValidSolanaAddress(cleanMint)) {
      setTokenAuditError("Enter a valid Solana Token Mint address (32–44 base58 chars).");
      return;
    }
    setIsAuditingToken(true);
    setTokenAuditError(null);
    try {
      const res = await inspectTokens({ data: { mints: [cleanMint] } });
      if (!res.ok || !res.tokens[cleanMint]) {
        setTokenAudit(null);
        setTokenAuditError(res.ok ? "Mint metadata unavailable." : res.message);
        return;
      }
      setTokenAudit(res.tokens[cleanMint] ?? null);
    } catch {
      setTokenAudit(null);
      setTokenAuditError("Unable to inspect token mint on-chain.");
    } finally {
      setIsAuditingToken(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Scammer & AML Scanner Console */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-5 sm:p-8 backdrop-blur-2xl shadow-[0_10px_35px_rgba(0,0,0,0.5)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.04] text-white shadow-[0_2px_10px_rgba(0,0,0,0.5)]">
              <ScanSearch className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-base sm:text-xl font-bold tracking-tight text-white font-display">
                  <span>Scammer &amp; AML</span>{" "}
                  <span className="editorial-serif italic font-light text-zinc-200">
                    1-Hop Compliance Scanner
                  </span>
                </h2>
                <Badge className="rounded-full border border-white/[0.14] bg-white/[0.04] text-zinc-200 font-sans text-[10px] tracking-wide px-3 py-1 backdrop-blur-md">
                  2-Layer + 1-Hop
                </Badge>
              </div>
              <p className="text-xs sm:text-sm text-zinc-300 mt-1.5 leading-relaxed max-w-[70ch]">
                Screen any Solana wallet against the US Treasury OFAC SDN list, live sanctions
                feeds, and Scorechain, then trace upstream funders, co-signers, privacy pools and
                bridges.
              </p>
            </div>
          </div>

          <Button
            size="sm"
            onClick={() => {
              if (!selectedWallet) return;
              setScanAddress(selectedWallet.address);
              void runScan(selectedWallet.address);
            }}
            disabled={!selectedWallet || isScanning}
            className="h-10 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold px-5 shadow-[0_4px_16px_rgba(255,255,255,0.25)] transition-all cursor-pointer shrink-0"
          >
            {isScanning ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-black" />
            ) : (
              <Radar className="mr-1.5 h-3.5 w-3.5 text-black" />
            )}
            {isScanning ? "Scanning…" : "Scan Active Wallet"}
          </Button>
        </div>

        {/* Address Input */}
        <form
          className="mt-6 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void runScan(scanAddress);
          }}
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Fingerprint className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={scanAddress}
                onChange={(event) => setScanAddress(event.target.value)}
                placeholder="Paste any Solana wallet address…"
                aria-label="Solana wallet address to scan"
                spellCheck={false}
                autoComplete="off"
                className="w-full h-11 rounded-2xl border border-white/[0.12] bg-white/[0.03] pl-10 pr-3 text-xs sm:text-sm font-mono text-white placeholder-zinc-600 focus:outline-none focus:border-white/30 focus:ring-1 focus:ring-white/20 backdrop-blur-md transition-all"
              />
            </div>
            <Button
              type="submit"
              disabled={isScanning}
              className="h-11 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold px-6 shrink-0 cursor-pointer"
            >
              <ShieldAlert className="mr-1.5 h-3.5 w-3.5" />
              Scan Address
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-sans text-zinc-500">
            <div className="flex items-center gap-2">
              <span className="uppercase tracking-[0.14em] text-zinc-500">Trace depth</span>
              <div className="flex items-center rounded-full border border-white/[0.09] bg-white/[0.04] p-0.5">
                {[4, 8, 12].map((depth) => (
                  <button
                    key={depth}
                    type="button"
                    onClick={() => setScanDepth(depth)}
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-[10px] font-mono transition-all cursor-pointer",
                      scanDepth === depth
                        ? "bg-white/[0.16] text-white border border-white/[0.28]"
                        : "text-zinc-400 hover:text-white border border-transparent",
                    )}
                  >
                    {depth} tx
                  </button>
                ))}
              </div>
            </div>
            {selectedWallet && (
              <button
                type="button"
                onClick={() => setScanAddress(selectedWallet.address)}
                className="inline-flex items-center gap-1.5 text-zinc-400 hover:text-white transition-colors cursor-pointer"
              >
                <Activity className="h-3 w-3" />
                Active wallet {shortAddress(selectedWallet.address, 4)}
              </button>
            )}
          </div>
        </form>

        {scanError && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-400/25 bg-rose-500/[0.06] px-4 py-3 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{scanError}</span>
          </div>
        )}

        {isScanning && (
          <div className="mt-6 rounded-2xl border border-white/[0.08] bg-black/40 p-5">
            <div className="flex items-center gap-2 text-xs font-sans text-zinc-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Verifying Layer 1 OFAC SDN, Scorechain Layer 2, and 1-hop source-of-funds…
            </div>
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-[11px] font-sans text-zinc-500">
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                01 · Direct sanctions match
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                02 · Upstream SOL funders
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                03 · Privacy &amp; bridge programs
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Scan Report */}
      {report && risk && (
        <div className="space-y-6">
          {/* Risk Score Overview */}
          <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-5 sm:p-8 backdrop-blur-2xl shadow-[0_10px_35px_rgba(0,0,0,0.5)]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <span className="text-[10px] font-sans uppercase tracking-[0.18em] text-zinc-400 font-semibold">
                  Risk verdict
                </span>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <span className="text-4xl font-bold tabular font-sans text-white">
                    {report.riskScore}
                    <span className="text-sm text-zinc-500 font-normal">/100</span>
                  </span>
                  <Badge
                    className={cn(
                      "rounded-full border px-3 py-1 text-[10px] font-sans uppercase tracking-wider",
                      risk.chip,
                    )}
                  >
                    {risk.label}
                  </Badge>
                  <Badge className="rounded-full border border-white/[0.14] bg-white/[0.04] px-3 py-1 text-[10px] font-mono text-zinc-300">
                    {report.directScreening.sanctioned ? "DIRECT MATCH" : "DIRECT CLEAR"}
                  </Badge>
                </div>
                <div className="mt-4 max-w-xl">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className={cn("h-full rounded-full transition-all duration-500", risk.bar)}
                      style={{ width: `${Math.max(2, report.riskScore)}%` }}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-sans text-zinc-500">
                    <span className="font-mono text-zinc-300">
                      {shortAddress(report.address, 6)}
                    </span>
                    <a
                      href={explorerAccountUrl(report.address)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-zinc-400 hover:text-white transition-colors"
                    >
                      Solscan <ExternalLink className="h-3 w-3" />
                    </a>
                    <span>Scanned {formatTimestamp(report.checkedAt)}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 w-full sm:w-auto">
                {[
                  { label: "Txs scanned", value: report.transactionsScanned },
                  { label: "Funders checked", value: report.upstreamFundersChecked },
                  { label: "Sanctioned hits", value: report.sanctionedCounterparties.length },
                  { label: "Flagged programs", value: report.flaggedPrograms.length },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5 min-w-[92px]"
                  >
                    <div className="text-[9px] font-sans uppercase tracking-[0.12em] text-zinc-500">
                      {stat.label}
                    </div>
                    <div className="mt-1 text-lg font-bold tabular font-sans text-white">
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {report.directScreening.sanctioned && (
              <div className="mt-4 rounded-xl border border-rose-400/25 bg-rose-500/[0.06] px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-rose-200 font-medium">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Direct screening match: {report.directScreening.entityName ?? "Sanctioned entity"}
                  <span className="font-mono text-[10px] text-rose-200/80">
                    {report.directScreening.program ?? "OFAC-SDN"} · {report.directScreening.layer}
                  </span>
                </div>
                {report.directScreening.reason && (
                  <p className="mt-1.5 text-[11px] text-zinc-300">
                    {report.directScreening.reason}
                  </p>
                )}
              </div>
            )}

            {!report.rpcAvailable && (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] px-4 py-3 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  RPC tracing was unavailable for this scan. Direct Layer 1 / Layer 2 sanctions
                  results are still valid; 1-hop funder tracing could not run.
                </span>
              </div>
            )}
          </div>

          {/* 2-Hop Algorithmic Funding Flow Graph & Taint Propagation */}
          {fundingGraph && (
            <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-5 sm:p-6 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.5)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold font-sans text-white flex items-center gap-2">
                    <Radar className="h-4 w-4 text-sky-400" />
                    2-Hop Algorithmic Funding Graph &amp; Taint Decay
                  </h3>
                  <p className="text-[11px] text-zinc-400 mt-1">
                    Pure Best-First BFS over SOL transfers ({fundingGraph.hopsExplored} hops ·{" "}
                    {fundingGraph.rpcRequestsUsed} RPC calls). Click any neighbor node to pivot trace.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                  <span
                    className={cn(
                      "rounded-full border px-2.5 py-0.5",
                      fundingGraph.summary.singleSourceControlled
                        ? "border-amber-400/35 bg-amber-500/10 text-amber-200"
                        : "border-white/15 bg-white/5 text-zinc-300",
                    )}
                    title="Herfindahl-Hirschman Index (0 = diversified, 1 = single source funded)"
                  >
                    HHI Concentration: {fundingGraph.summary.funderHhi.toFixed(2)}
                    {fundingGraph.summary.singleSourceControlled ? " (Single-Source)" : ""}
                  </span>
                  <span
                    className={cn(
                      "rounded-full border px-2.5 py-0.5",
                      fundingGraph.summary.maxTaintScore >= 40
                        ? "border-rose-400/35 bg-rose-500/15 text-rose-200"
                        : "border-emerald-400/30 bg-emerald-500/10 text-emerald-200",
                    )}
                  >
                    Max Taint: {fundingGraph.summary.maxTaintScore}/100
                  </span>
                </div>
              </div>

              {fundingGraph.summary.cexOrigins.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                    CEX Provenance:
                  </span>
                  {fundingGraph.summary.cexOrigins.map((cex) => (
                    <span
                      key={cex.address}
                      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] text-emerald-200 font-medium"
                    >
                      {cex.label} · Hop -{cex.hop}
                    </span>
                  ))}
                </div>
              )}

              <FundingFlowGraph
                graph={fundingGraph}
                onPivotAddress={(addr) => void runScan(addr)}
              />

              {scanAddress && (
                <div className="mt-6">
                  <WalletPortfolioCard address={scanAddress} />
                </div>
              )}
            </div>
          )}

          {/* Layer Status */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-5 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.5)]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[10px] font-sans uppercase tracking-[0.14em] text-zinc-400">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  Layer 1 · OFAC SDN
                </div>
                <Badge
                  className={cn(
                    "rounded-full border px-2.5 py-0 text-[9px] font-sans uppercase tracking-wider",
                    layer1Match
                      ? "border-rose-400/40 bg-rose-500/15 text-rose-200"
                      : "border-emerald-400/25 bg-emerald-500/10 text-emerald-200",
                  )}
                >
                  {layer1Match ? "Match" : "Clear"}
                </Badge>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-xs font-sans">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    Local seed
                  </div>
                  <div className="mt-1 text-white font-semibold tabular">
                    {layerStatus?.seedCount ?? "—"} addresses
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    Live Treasury
                  </div>
                  <div className="mt-1 text-white font-semibold tabular">
                    {layerStatus?.liveCount ?? "—"} addresses
                  </div>
                </div>
              </div>
              <p className="mt-3 text-[11px] text-zinc-500 leading-relaxed">
                {layerStatus?.liveLoadedAt
                  ? `Treasury sdn.csv synced ${formatTimestamp(layerStatus.liveLoadedAt)}.`
                  : "Live Treasury feed will warm on the next scan."}
              </p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-5 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.5)]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[10px] font-sans uppercase tracking-[0.14em] text-zinc-400">
                  <Zap className="h-4 w-4 text-cyan-400" />
                  Layer 2 · Scorechain API
                </div>
                <Badge
                  className={cn(
                    "rounded-full border px-2.5 py-0 text-[9px] font-sans uppercase tracking-wider",
                    scorechainMatch
                      ? "border-rose-400/40 bg-rose-500/15 text-rose-200"
                      : layerStatus?.scorechainConfigured
                        ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-200"
                        : "border-white/[0.14] bg-white/[0.04] text-zinc-400",
                  )}
                >
                  {scorechainMatch
                    ? "Match"
                    : layerStatus?.scorechainConfigured
                      ? "Configured"
                      : "Not configured"}
                </Badge>
              </div>
              <p className="mt-4 text-xs text-zinc-300 leading-relaxed">
                {layerStatus?.scorechainConfigured
                  ? "Live sanctions REST screening executed for this address. Clean Layer 1 + Layer 2 means no direct designation was found."
                  : "SCORECHAIN_API_KEY is not configured on this deployment. Layer 1 OFAC SDN checks still run, including the live Treasury feed."}
              </p>
              <div className="mt-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px] font-sans text-zinc-500">
                Direct layer result:{" "}
                <span className="font-mono text-zinc-300">{report.directScreening.layer}</span>
              </div>
            </div>
          </div>

          {/* 1-Hop Sanctioned Exposure */}
          <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-5 sm:p-6 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.5)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold font-sans text-white flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-rose-400" />
                1-Hop Sanctioned Counterparties
              </h3>
              <span className="text-[10px] font-mono text-zinc-500">
                {report.upstreamFundersChecked} upstream funders checked
              </span>
            </div>

            {report.sanctionedCounterparties.length === 0 ? (
              <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.05] px-4 py-3 text-xs text-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                No OFAC / blocklisted funders or co-signers in the scanned window.
              </div>
            ) : (
              <div className="mt-4 space-y-2.5">
                {report.sanctionedCounterparties.map((hit) => (
                  <div
                    key={`${hit.address}-${hit.relation}`}
                    className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <RelationBadge relation={hit.relation} />
                        <span className="text-xs font-medium text-white">{hit.entityName}</span>
                        <span className="text-[10px] font-mono text-zinc-500">{hit.program}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <a
                          href={explorerAccountUrl(hit.address)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-mono text-zinc-400 hover:text-white transition-colors"
                        >
                          {shortAddress(hit.address, 4)}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        {hit.signature && (
                          <a
                            href={explorerTxUrl(hit.signature)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-white transition-colors"
                          >
                            tx <ArrowUpRight className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Privacy / Bridge Exposure */}
          <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-5 sm:p-6 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.5)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold font-sans text-white flex items-center gap-2">
                <Waves className="h-4 w-4 text-purple-400" />
                Privacy &amp; Bridge Interaction
              </h3>
              <span className="text-[10px] font-mono text-zinc-500">
                {matchedFamilies.length} of {PRIVACY_BRIDGE_FAMILIES.length} families seen
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {families.map((family) => (
                <div
                  key={family.key}
                  className={cn(
                    "rounded-xl border px-3 py-3",
                    family.count > 0
                      ? "border-amber-400/25 bg-amber-500/[0.06]"
                      : "border-white/[0.07] bg-white/[0.02]",
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-medium text-white">{family.label}</span>
                    {family.count > 0 ? (
                      <span className="text-[10px] font-mono text-amber-200">{family.count}x</span>
                    ) : (
                      <CheckCircle2 className="h-3 w-3 text-zinc-600" />
                    )}
                  </div>
                  <div className="mt-1 text-[9px] font-sans uppercase tracking-wider text-zinc-500">
                    {family.kind}
                  </div>
                </div>
              ))}
            </div>

            {report.flaggedPrograms.length > 0 ? (
              <div className="mt-4 space-y-2">
                {report.flaggedPrograms.map((program) => (
                  <div
                    key={program.programId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Badge className="rounded-full border border-white/[0.12] bg-white/[0.04] px-2 py-0 text-[9px] font-sans uppercase tracking-wider text-zinc-300">
                        {program.category.replaceAll("_", " ")}
                      </Badge>
                      <span className="text-white font-medium truncate">{program.name}</span>
                      <span className="text-[10px] font-mono text-zinc-500">
                        {shortAddress(program.programId, 4)}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-amber-200">{program.count}x</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-[11px] text-zinc-500 leading-relaxed">
                No Elusiv, Light Protocol, Wormhole, deBridge or Mayan program interaction in the
                scanned window.
              </p>
            )}
          </div>

          {/* Signals & Dusting */}
          <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-5 sm:p-6 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.5)]">
            <h3 className="text-sm font-bold font-sans text-white flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-zinc-300" />
              Risk Signals
              <span className="text-[10px] font-mono font-normal text-zinc-500">
                weighted composite
              </span>
            </h3>

            {dustSignal && (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] px-4 py-3 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div>
                  <div className="font-medium">{dustSignal.label}</div>
                  <p className="mt-0.5 text-[11px] text-amber-200/80">{dustSignal.detail}</p>
                </div>
              </div>
            )}

            {sortedSignals.length === 0 ? (
              <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.05] px-4 py-3 text-xs text-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                No exposure signals were raised from the scanned window.
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                {sortedSignals.map((signal) => (
                  <div
                    key={`${signal.code}-${signal.label}`}
                    className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          className={cn(
                            "rounded-full border px-2 py-0 text-[9px] font-sans uppercase tracking-wider",
                            SEVERITY_CHIP[signal.severity],
                          )}
                        >
                          {signal.severity}
                        </Badge>
                        <span className="text-xs font-medium text-white">{signal.label}</span>
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500">+{signal.weight}</span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">
                      {signal.detail}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hop Traces */}
          {report.hopTraces.length > 0 && (
            <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-5 sm:p-6 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.5)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold font-sans text-white flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-cyan-400" />
                  Scanned Transaction Window
                </h3>
                <span className="text-[10px] font-mono text-zinc-500">
                  {report.hopTraces.length} signatures
                </span>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-[11px] font-sans">
                  <thead className="text-[9px] uppercase tracking-[0.14em] text-zinc-500 border-b border-white/[0.07]">
                    <tr>
                      <th className="px-2 py-2 text-left font-normal">Signature</th>
                      <th className="px-2 py-2 text-left font-normal">Direction</th>
                      <th className="px-2 py-2 text-left font-normal">Counterparties</th>
                      <th className="px-2 py-2 text-left font-normal">Flags</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {report.hopTraces.map((hop) => (
                      <tr key={hop.signature} className="hover:bg-white/[0.03] transition-colors">
                        <td className="px-2 py-2">
                          <a
                            href={explorerTxUrl(hop.signature)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-zinc-300 hover:text-white transition-colors"
                          >
                            {shortAddress(hop.signature, 5)}
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        </td>
                        <td className="px-2 py-2">
                          <span
                            className={cn(
                              "rounded-full border px-2 py-0.5 text-[9px] uppercase tracking-wider",
                              hop.direction === "inbound"
                                ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-200"
                                : hop.direction === "outbound"
                                  ? "border-zinc-500/30 bg-white/[0.04] text-zinc-300"
                                  : "border-white/[0.1] bg-white/[0.03] text-zinc-400",
                            )}
                          >
                            {hop.direction}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-zinc-400 font-mono">
                          {hop.counterparties.length > 0
                            ? hop.counterparties
                                .slice(0, 3)
                                .map((a) => shortAddress(a, 3))
                                .join(", ")
                            : "—"}
                        </td>
                        <td className="px-2 py-2">
                          {hop.sanctionedHits.length > 0 || hop.flaggedPrograms.length > 0 ? (
                            <span className="inline-flex flex-wrap gap-1">
                              {hop.sanctionedHits.length > 0 && (
                                <span className="rounded-full border border-rose-400/30 bg-rose-500/10 px-2 py-0.5 text-[9px] uppercase tracking-wider text-rose-200">
                                  {hop.sanctionedHits.length} sanction
                                </span>
                              )}
                              {hop.flaggedPrograms.length > 0 && (
                                <span className="rounded-full border border-amber-400/25 bg-amber-500/[0.08] px-2 py-0.5 text-[9px] uppercase tracking-wider text-amber-200">
                                  {hop.flaggedPrograms.length} program
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Algorithmic On-Chain SPL Token Rug & Authority Auditor */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-5 sm:p-8 backdrop-blur-2xl shadow-[0_10px_35px_rgba(0,0,0,0.5)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-white font-display flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              On-Chain SPL Token Rug &amp; Authority Auditor
            </h3>
            <p className="text-xs text-zinc-400 mt-1">
              Decodes raw 82-byte SPL &amp; Token-2022 mint buffers directly via RPC plus DexScreener
              liquidity (zero LLM — pure binary byte verification).
            </p>
          </div>
          <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 border border-white/10 rounded-full px-2.5 py-0.5 bg-white/[0.03]">
            SPL + Token-2022 TLV
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runTokenAudit(tokenMintInput);
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            value={tokenMintInput}
            onChange={(e) => {
              setTokenMintInput(e.target.value);
              if (tokenAuditError) setTokenAuditError(null);
            }}
            placeholder="Paste Solana Token Mint address (e.g. EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v)"
            aria-label="Solana token mint to audit"
            className="w-full h-10 rounded-xl border border-white/[0.1] bg-black/70 px-3.5 text-xs font-mono text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
          />
          <Button
            type="submit"
            disabled={isAuditingToken}
            className="h-10 rounded-xl bg-white/[0.09] text-white border border-white/[0.16] hover:bg-white/[0.16] text-xs font-semibold px-5 cursor-pointer shrink-0"
          >
            {isAuditingToken ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileSearch className="mr-1.5 h-3.5 w-3.5" />
            )}
            Audit Token Mint
          </Button>
        </form>

        {tokenAuditError && (
          <div className="rounded-xl border border-rose-400/25 bg-rose-500/[0.06] px-4 py-2.5 text-xs text-rose-200">
            {tokenAuditError}
          </div>
        )}

        {tokenAudit && (
          <div className="rounded-xl border border-white/[0.09] bg-black/45 p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {tokenAudit.logoUrl && (
                  <img
                    src={tokenAudit.logoUrl}
                    alt={tokenAudit.symbol ?? tokenAudit.mint}
                    className="h-7 w-7 rounded-full border border-white/15 object-cover"
                  />
                )}
                <div>
                  <div className="flex items-center gap-2 font-semibold text-white">
                    <span>{tokenAudit.symbol ?? shortAddress(tokenAudit.mint, 5)}</span>
                    {tokenAudit.name && (
                      <span className="text-zinc-400 font-normal">{tokenAudit.name}</span>
                    )}
                    {tokenAudit.isRegulatedStablecoin && (
                      <Badge className="rounded-full bg-emerald-500/15 text-emerald-300 border-emerald-400/30 text-[9px] px-2 py-0">
                        Regulated Stablecoin
                      </Badge>
                    )}
                  </div>
                  <div className="text-[10px] font-mono text-zinc-500 mt-0.5">
                    {tokenAudit.onChain?.program ?? "spl-token"}
                    {tokenAudit.priceUsd !== null ? ` · $${tokenAudit.priceUsd.toPrecision(4)}` : ""}
                    {tokenAudit.liquidityUsd !== null
                      ? ` · Liq $${Math.round(tokenAudit.liquidityUsd).toLocaleString()}`
                      : ""}
                  </div>
                </div>
              </div>
              <Badge
                className={cn(
                  "rounded-full border px-3 py-0.5 text-[10px] font-mono uppercase",
                  RISK_PRESENTATION[tokenAudit.riskLevel].chip,
                )}
              >
                Token Risk {tokenAudit.riskScore}/100 ({RISK_PRESENTATION[tokenAudit.riskLevel].label})
              </Badge>
            </div>

            {tokenAudit.onChain && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                  <div className="text-[9px] uppercase text-zinc-500">Mint Authority</div>
                  <div
                    className={cn(
                      "mt-0.5 font-mono font-semibold",
                      tokenAudit.onChain.isMintable && !tokenAudit.isRegulatedStablecoin
                        ? "text-amber-300"
                        : "text-emerald-300",
                    )}
                  >
                    {tokenAudit.onChain.isMintable ? "ACTIVE" : "REVOKED"}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                  <div className="text-[9px] uppercase text-zinc-500">Freeze Authority</div>
                  <div
                    className={cn(
                      "mt-0.5 font-mono font-semibold",
                      tokenAudit.onChain.isFreezable && !tokenAudit.isRegulatedStablecoin
                        ? "text-rose-300"
                        : "text-emerald-300",
                    )}
                  >
                    {tokenAudit.onChain.isFreezable ? "ACTIVE" : "REVOKED"}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                  <div className="text-[9px] uppercase text-zinc-500">Perm. Delegate</div>
                  <div
                    className={cn(
                      "mt-0.5 font-mono font-semibold",
                      tokenAudit.onChain.hasPermanentDelegate ? "text-rose-300" : "text-emerald-300",
                    )}
                  >
                    {tokenAudit.onChain.hasPermanentDelegate ? "DETECTED" : "NONE"}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                  <div className="text-[9px] uppercase text-zinc-500">Hook / Tax Fee</div>
                  <div
                    className={cn(
                      "mt-0.5 font-mono font-semibold",
                      tokenAudit.onChain.hasTransferHook || tokenAudit.onChain.hasTransferFee
                        ? "text-amber-300"
                        : "text-emerald-300",
                    )}
                  >
                    {tokenAudit.onChain.hasTransferHook || tokenAudit.onChain.hasTransferFee
                      ? "PRESENT"
                      : "NONE"}
                  </div>
                </div>
              </div>
            )}

            {tokenAudit.signals.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {tokenAudit.signals.map((sig) => (
                  <div
                    key={sig.code}
                    className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-medium text-white">{sig.label}: </span>
                      <span className="text-zinc-400">{sig.detail}</span>
                    </div>
                    <span className="font-mono text-[10px] text-zinc-500 shrink-0">+{sig.weight}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Engine Surface Archetypes / Empty State */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-6 sm:p-8 backdrop-blur-2xl shadow-[0_10px_35px_rgba(0,0,0,0.5)]">
        <h3 className="text-[11px] font-sans uppercase tracking-[0.18em] text-zinc-400 font-semibold mb-1.5">
          {report ? "Compliance engine architecture" : "What this scanner checks"}
        </h3>
        <p className="text-xs sm:text-sm text-zinc-300 mb-6 leading-relaxed max-w-[80ch]">
          {report
            ? "Every wallet scan combines deterministic local compliance, live sanctions APIs, and bounded on-chain funder tracing. Re-scan after large inflows or before transacting."
            : "Paste any address above or scan your active target. The same engine powers watchlist risk badges, payment settlement gates, and live transaction forensics."}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-sans">
          <div className="rounded-2xl border border-white/[0.08] bg-black/50 p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[10px] text-zinc-400">
              <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
              <span className="uppercase tracking-[0.14em]">Layer 1 · 0ms OFAC SDN</span>
            </div>
            <p className="text-zinc-300 leading-relaxed">
              Local US Treasury SDN Solana seed plus the live{" "}
              <span className="font-mono">sdn.csv</span> feed, platform blocklists, and the Supabase
              compliance table.
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-black/50 p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[10px] text-zinc-400">
              <Zap className="h-4 w-4 text-cyan-400 shrink-0" />
              <span className="uppercase tracking-[0.14em]">Layer 2 · Scorechain</span>
            </div>
            <p className="text-zinc-300 leading-relaxed">
              Live sanctions REST screening with a bounded cache, protecting every scan while
              staying inside the free-tier request budget.
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-black/50 p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[10px] text-zinc-400">
              <Radar className="h-4 w-4 text-purple-400 shrink-0" />
              <span className="uppercase tracking-[0.14em]">1-Hop · Funder Forensics</span>
            </div>
            <p className="text-zinc-300 leading-relaxed">
              Recent signatures are decoded for upstream SOL funders, co-signers, dusting, and
              privacy/bridge program exposure.
            </p>
          </div>
        </div>

        {!report && (
          <p className="mt-5 text-[11px] text-zinc-500 leading-relaxed">
            Scans are read-only and never sign or submit a transaction. No wallet connection is
            required to inspect a public address.
          </p>
        )}
      </div>

      {/* Forensics Drawer Reference */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/60 p-6 sm:p-8 backdrop-blur-2xl shadow-[0_10px_35px_rgba(0,0,0,0.5)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[11px] font-sans uppercase tracking-[0.18em] text-zinc-400 font-semibold mb-1.5">
              Integrated Forensics Drawer
            </h3>
            <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed max-w-[70ch]">
              Clicking <strong className="text-white font-medium">Inspect</strong> on a Live
              Activity row opens the full 10-section transaction audit, including token balance
              deltas and MEV tip accounting.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onNavigateTab("activity")}
            className="h-9 rounded-full border border-white/20 bg-white/[0.04] hover:bg-white/[0.09] hover:border-white/40 text-white text-xs font-medium backdrop-blur-xl transition-all cursor-pointer shrink-0"
          >
            <Activity className="mr-1.5 h-3.5 w-3.5" />
            Open Live Activity
          </Button>
        </div>

        <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs font-sans">
          {[
            { num: "01", title: "Execution Status" },
            { num: "02", title: "Involvement Verdict" },
            { num: "03", title: "Tracked Wallet Fee" },
            { num: "04", title: "Network Fee" },
            { num: "05", title: "Failure Diagnostics" },
            { num: "06", title: "MEV Tip Accounting" },
            { num: "07", title: "Token Deltas" },
            { num: "08", title: "SOL Balance Delta" },
            { num: "09", title: "Cryptographic IDs" },
            { num: "10", title: "Raw Envelope JSON" },
          ].map((item) => (
            <div
              key={item.num}
              className="flex items-center gap-2.5 rounded-xl border border-white/[0.07] bg-black/50 px-3 py-2.5"
            >
              <span className="inline-flex items-center justify-center rounded-md border border-white/[0.12] bg-white/[0.04] px-1.5 py-0.5 text-[9px] text-zinc-300 font-mono tabular-nums">
                {item.num}
              </span>
              <span className="text-[11px] text-zinc-300 leading-snug">{item.title}</span>
            </div>
          ))}
        </div>

        {selectedWallet && (
          <button
            type="button"
            onClick={() => {
              onSelectWallet(selectedWallet.id);
              onNavigateTab("activity");
            }}
            className="mt-5 inline-flex items-center gap-1.5 text-[11px] font-sans text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            <FileSearch className="h-3 w-3" />
            Inspect {selectedWallet.label || shortAddress(selectedWallet.address, 4)} live stream
            <ArrowUpRight className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}
