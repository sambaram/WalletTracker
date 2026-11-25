/**
 * CADELYT — 100% Deterministic Algorithmic Wallet & Behavior Intelligence Engine.
 *
 * Pure zero-I/O, zero-AI mathematical algorithms operating on decoded on-chain
 * transactions (`ActivityRow[]`), entity dictionaries, and numeric flow graphs:
 *   - Verified Solana CEX / DEX / Bridge / Privacy entity attribution
 *   - Herfindahl-Hirschman Index (HHI) funding concentration analysis
 *   - Wash-flipping / round-trip swap churn ratio calculation
 *   - Burst-cadence / automated bot interval variance analysis
 *   - Net SOL & SPL accumulation/distribution ledger
 *   - Deterministic rule-based Behavioral Archetype classification
 */

import type { ActivityRow } from "./activity.functions";
import { checkLocalOfacSanction, HIGH_RISK_AND_BRIDGE_PROGRAMS } from "./aml-sanctions";

export type EntityCategory = "ofac" | "cex" | "mixer" | "bridge" | "dex" | "wallet";

export interface KnownSolanaEntity {
  address: string;
  label: string;
  category: Exclude<EntityCategory, "wallet">;
}

/**
 * Verified Solana Mainnet institutional, exchange, and protocol addresses.
 * Used strictly for factual attribution in flow graphs and wallet profiles.
 */
export const KNOWN_SOLANA_ENTITIES: ReadonlyMap<string, KnownSolanaEntity> = new Map([
  // Centralized Exchange Hot Wallets (Mainnet verified)
  [
    "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9",
    { address: "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9", label: "Binance Hot Wallet", category: "cex" },
  ],
  [
    "H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS",
    { address: "H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS", label: "Coinbase Hot Wallet 1", category: "cex" },
  ],
  [
    "GJRs4FwHtemZ5ZE9x3FNvJ8TMwitKTh21yxdRPqn7npE",
    { address: "GJRs4FwHtemZ5ZE9x3FNvJ8TMwitKTh21yxdRPqn7npE", label: "Coinbase Hot Wallet 2", category: "cex" },
  ],
  [
    "is6MTRHEgyFLNTfYcuV4QBWLjrZBfmhVNYR6ccgr8KV",
    { address: "is6MTRHEgyFLNTfYcuV4QBWLjrZBfmhVNYR6ccgr8KV", label: "OKX Hot Wallet", category: "cex" },
  ],
  [
    "AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2",
    { address: "AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2", label: "Bybit Hot Wallet", category: "cex" },
  ],
  [
    "6LY1JzAFVZsP2a2xKrtU6znQMQ5h4i7tocWdgrkZzkzF",
    { address: "6LY1JzAFVZsP2a2xKrtU6znQMQ5h4i7tocWdgrkZzkzF", label: "Kraken Hot Wallet 1", category: "cex" },
  ],
  [
    "FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5",
    { address: "FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5", label: "Kraken Hot Wallet 2", category: "cex" },
  ],
  // Core DEX Routers & Pools
  [
    "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
    { address: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", label: "Jupiter v6 Router", category: "dex" },
  ],
  [
    "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
    { address: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", label: "Raydium AMM v4", category: "dex" },
  ],
  [
    "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
    { address: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", label: "Raydium CPMM", category: "dex" },
  ],
  [
    "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaWDAeGnUi5Yn",
    { address: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaWDAeGnUi5Yn", label: "Raydium CLMM", category: "dex" },
  ],
  [
    "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
    { address: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", label: "Pump.fun Bonding Curve", category: "dex" },
  ],
  [
    "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo",
    { address: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", label: "Meteora DLMM", category: "dex" },
  ],
  [
    "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
    { address: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", label: "Orca Whirlpool", category: "dex" },
  ],
]);

export function resolveSolanaEntity(address: string): {
  address: string;
  label: string | null;
  category: EntityCategory;
} {
  const clean = address.trim();
  const ofac = checkLocalOfacSanction(clean);
  if (ofac.sanctioned && ofac.entry) {
    return {
      address: clean,
      label: `OFAC: ${ofac.entry.entityName}`,
      category: "ofac",
    };
  }

  const prog = HIGH_RISK_AND_BRIDGE_PROGRAMS.get(clean);
  if (prog) {
    return {
      address: clean,
      label: prog.name,
      category: prog.category === "privacy_mixer" || prog.category === "privacy_protocol" ? "mixer" : "bridge",
    };
  }

  const known = KNOWN_SOLANA_ENTITIES.get(clean);
  if (known) {
    return {
      address: known.address,
      label: known.label,
      category: known.category,
    };
  }

  return { address: clean, label: null, category: "wallet" };
}

/**
 * Computes the normalized Herfindahl-Hirschman Index (HHI) in [0, 1] over a list
 * of positive flow weights/volumes:
 *   HHI_norm = (sum(s_i^2) - 1/N) / (1 - 1/N)  for N > 1, and 1.0 when N === 1.
 *
 * Values >= 0.75 indicate extreme single-source concentration (common in funded
 * burner wallets); values < 0.35 indicate diversified counterparties.
 */
export function computeHerfindahlConcentration(volumes: readonly number[]): number {
  const clean = volumes.filter((v) => Number.isFinite(v) && v > 0);
  if (clean.length === 0) return 0;
  if (clean.length === 1) return 1;

  const total = clean.reduce((sum, v) => sum + v, 0);
  if (total <= 0) return 0;

  let rawHhi = 0;
  for (const v of clean) {
    const share = v / total;
    rawHhi += share * share;
  }

  const minHhi = 1 / clean.length;
  const normalized = (rawHhi - minHhi) / (1 - minHhi);
  return Math.max(0, Math.min(1, Number(normalized.toFixed(4))));
}

export interface TokenNetFlowEntry {
  mint: string;
  netRawAmount: string;
  netUiAmount: number | null;
  decimals: number;
  inflowCount: number;
  outflowCount: number;
  txCount: number;
  isRoundTripFlip: boolean;
  direction: "accumulated" | "distributed" | "neutral";
}

export type BehaviorArchetypeId =
  | "SANCTIONED_EXPOSURE"
  | "DUST_TARGETED"
  | "HIGH_FREQ_BOT"
  | "WASH_OR_FLIP_TRADER"
  | "CONVICTION_ACCUMULATOR"
  | "ACTIVE_TRADER"
  | "QUIET_OR_NEW";

export interface BehaviorRuleEvidence {
  metric: string;
  value: string;
  threshold: string;
  explanation: string;
}

export interface WalletBehaviorProfile {
  archetype: BehaviorArchetypeId;
  archetypeLabel: string;
  confidenceScore: number; // deterministic rule coverage 0..100
  txAnalyzed: number;
  cleanSignalsCount: number;
  observedOnlyCount: number;
  dustingCount: number;
  failedCount: number;
  solNetLamports: string;
  walletFeesPaidLamports: string;
  committedMevTipsLamports: string;
  burstCadenceRatio: number; // 0..1 share of tx gaps <= 15s
  roundTripMintRatio: number; // 0..1 share of traded mints showing buy+sell churn
  medianGapSeconds: number | null;
  tokenFlows: TokenNetFlowEntry[];
  evidence: BehaviorRuleEvidence[];
}

const LAMPORTS_DUST_MAX = 50_000n;
const WSOL_MINT = "So11111111111111111111111111111111111111112";

function safeParseBigInt(raw: string | null | undefined): bigint | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  return BigInt(trimmed);
}

function rawToApproxNumber(raw: bigint, decimals: number): number | null {
  if (decimals < 0 || decimals > 18) return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return num / 10 ** decimals;
}

/**
 * Pure algorithmic analyzer computing net accumulation, churn/wash-flipping ratio,
 * burst interval cadence, and behavioral classification directly from stored ledger rows.
 */
export function computeWalletBehaviorProfile(rows: readonly ActivityRow[]): WalletBehaviorProfile {
  let solNet = 0n;
  let feesPaid = 0n;
  let mevTips = 0n;
  let observedOnlyCount = 0;
  let dustingCount = 0;
  let failedCount = 0;
  let amlCriticalCount = 0;
  let cleanSignalsCount = 0;

  const timestamps: number[] = [];
  const tokenMap = new Map<
    string,
    {
      decimals: number;
      netRaw: bigint;
      inflowAbs: bigint;
      outflowAbs: bigint;
      inflowCount: number;
      outflowCount: number;
      txCount: number;
    }
  >();

  for (const row of rows) {
    const involvement = row.involvement ?? row.intelligence?.involvement;
    const aml = row.aml ?? row.intelligence?.aml;

    if (row.status === "failed") failedCount += 1;
    if (aml && aml.score >= 80) amlCriticalCount += 1;

    const isDust = Boolean(aml?.signals?.some((s) => s.code === "DUSTING_INBOUND_MICRO_SOL"));
    if (isDust) dustingCount += 1;

    if (involvement === "OBSERVED_ONLY") {
      observedOnlyCount += 1;
      continue;
    }

    if (!isDust) {
      cleanSignalsCount += 1;
    }

    if (row.block_time) {
      const ms = Date.parse(row.block_time);
      if (Number.isFinite(ms)) timestamps.push(Math.floor(ms / 1000));
    }

    const solDelta = safeParseBigInt(row.sol_delta_lamports ?? row.intelligence?.sol_delta_lamports);
    if (solDelta !== null && !(isDust && solDelta > 0n && solDelta <= LAMPORTS_DUST_MAX)) {
      solNet += solDelta;
    }

    const wFee = row.wallet_fee_lamports ?? row.intelligence?.wallet_fee_lamports;
    if (typeof wFee === "number" && Number.isFinite(wFee) && wFee > 0) {
      feesPaid += BigInt(Math.floor(wFee));
    }

    const tip = row.mev_tip ?? row.intelligence?.mev_tip;
    if (tip && tip.status === "COMMITTED" && Number.isFinite(tip.amount_lamports) && tip.amount_lamports > 0) {
      mevTips += BigInt(Math.floor(tip.amount_lamports));
    }

    for (const d of row.token_deltas ?? []) {
      if (!d.mint || d.mint === WSOL_MINT) continue;
      const amt = safeParseBigInt(d.amountDelta);
      if (amt === null || amt === 0n) continue;

      const cur = tokenMap.get(d.mint) ?? {
        decimals: d.decimals,
        netRaw: 0n,
        inflowAbs: 0n,
        outflowAbs: 0n,
        inflowCount: 0,
        outflowCount: 0,
        txCount: 0,
      };
      cur.netRaw += amt;
      cur.txCount += 1;
      if (amt > 0n) {
        cur.inflowAbs += amt;
        cur.inflowCount += 1;
      } else {
        cur.outflowAbs += -amt;
        cur.outflowCount += 1;
      }
      tokenMap.set(d.mint, cur);
    }
  }

  // Sort timestamps ascending and calculate adjacent inter-arrival gaps
  timestamps.sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let i = 1; i < timestamps.length; i++) {
    gaps.push(Math.max(0, (timestamps[i] as number) - (timestamps[i - 1] as number)));
  }

  const burstCount = gaps.filter((g) => g <= 15).length;
  const burstCadenceRatio = gaps.length > 0 ? Number((burstCount / gaps.length).toFixed(4)) : 0;

  let medianGapSeconds: number | null = null;
  if (gaps.length > 0) {
    const sortedGaps = [...gaps].sort((a, b) => a - b);
    const mid = Math.floor(sortedGaps.length / 2);
    medianGapSeconds =
      sortedGaps.length % 2 === 1
        ? (sortedGaps[mid] as number)
        : Math.round(((sortedGaps[mid - 1] as number) + (sortedGaps[mid] as number)) / 2);
  }

  const tokenFlows: TokenNetFlowEntry[] = [];
  let roundTripMints = 0;

  for (const [mint, stats] of tokenMap.entries()) {
    // Round-trip / flip detection: wallet both bought AND sold same mint with >= 60% turnover
    const totalTurnover = stats.inflowAbs + stats.outflowAbs;
    const netAbs = stats.netRaw < 0n ? -stats.netRaw : stats.netRaw;
    const isRoundTripFlip =
      stats.inflowCount > 0 &&
      stats.outflowCount > 0 &&
      totalTurnover > 0n &&
      netAbs * 10n <= totalTurnover * 4n; // retained <= 40% of round-trip volume

    if (isRoundTripFlip) roundTripMints += 1;

    tokenFlows.push({
      mint,
      netRawAmount: stats.netRaw.toString(),
      netUiAmount: rawToApproxNumber(stats.netRaw, stats.decimals),
      decimals: stats.decimals,
      inflowCount: stats.inflowCount,
      outflowCount: stats.outflowCount,
      txCount: stats.txCount,
      isRoundTripFlip,
      direction: stats.netRaw > 0n ? "accumulated" : stats.netRaw < 0n ? "distributed" : "neutral",
    });
  }

  tokenFlows.sort((a, b) => b.txCount - a.txCount);

  const roundTripMintRatio =
    tokenFlows.length > 0 ? Number((roundTripMints / tokenFlows.length).toFixed(4)) : 0;
  const failedRatio = rows.length > 0 ? failedCount / rows.length : 0;
  const dustRatio = rows.length > 0 ? dustingCount / rows.length : 0;
  const positiveAccMints = tokenFlows.filter((t) => t.direction === "accumulated").length;

  // Deterministic rule precedence tree
  const evidence: BehaviorRuleEvidence[] = [];
  let archetype: BehaviorArchetypeId = "QUIET_OR_NEW";
  let archetypeLabel = "Low-Activity / Holding";
  let confidenceScore = 60;

  if (amlCriticalCount > 0) {
    archetype = "SANCTIONED_EXPOSURE";
    archetypeLabel = "Critical AML / Sanctioned Counterparty";
    confidenceScore = 98;
    evidence.push({
      metric: "Critical AML Hits",
      value: `${amlCriticalCount} tx`,
      threshold: ">= 1 tx with score >= 80",
      explanation: "At least one transaction involved an OFAC-designated or high-severity flagged counterparty.",
    });
  } else if (dustingCount >= 2 || dustRatio >= 0.35) {
    archetype = "DUST_TARGETED";
    archetypeLabel = "Dusting & Poisoning Target";
    confidenceScore = 88;
    evidence.push({
      metric: "Inbound Micro-SOL Dust",
      value: `${dustingCount}/${rows.length} txs`,
      threshold: ">= 2 txs or >= 35% ratio",
      explanation: "Wallet frequently receives unsolicited <= 0.00005 SOL transfers typical of address-poisoning campaigns.",
    });
  } else if (gaps.length >= 4 && (burstCadenceRatio >= 0.55 || (medianGapSeconds !== null && medianGapSeconds <= 10))) {
    archetype = "HIGH_FREQ_BOT";
    archetypeLabel = "High-Frequency / Automated Cadence";
    confidenceScore = 90;
    evidence.push({
      metric: "Sub-15s Burst Ratio",
      value: `${Math.round(burstCadenceRatio * 100)}% (median ${medianGapSeconds ?? 0}s)`,
      threshold: ">= 55% of gaps <= 15s",
      explanation: "Inter-transaction timing intervals cluster below human execution latency.",
    });
  } else if (tokenFlows.length >= 2 && roundTripMintRatio >= 0.5) {
    archetype = "WASH_OR_FLIP_TRADER";
    archetypeLabel = "Rapid Flip / Round-Trip Rotation";
    confidenceScore = 84;
    evidence.push({
      metric: "Round-Trip Mint Churn",
      value: `${roundTripMints}/${tokenFlows.length} mints`,
      threshold: ">= 50% mints rotated in & out",
      explanation: "Wallet repeatedly buys and unwinds >= 60% of the same token positions within the scanned window.",
    });
  } else if (cleanSignalsCount >= 2 && positiveAccMints >= 1 && roundTripMintRatio < 0.4) {
    archetype = "CONVICTION_ACCUMULATOR";
    archetypeLabel = "Net Token Accumulator";
    confidenceScore = 82;
    evidence.push({
      metric: "Net Accumulated Mints",
      value: `${positiveAccMints} positive net mints`,
      threshold: ">= 1 net accumulated mint & < 40% churn",
      explanation: "Directional spot inflows retained without rapid round-trip liquidation.",
    });
  } else if (cleanSignalsCount >= 2) {
    archetype = "ACTIVE_TRADER";
    archetypeLabel = "Active DEX Participant";
    confidenceScore = 75;
    evidence.push({
      metric: "Clean Executed Txs",
      value: `${cleanSignalsCount} signed/active txs`,
      threshold: ">= 2 substantive transactions",
      explanation: "Regular on-chain swap/transfer participation after filtering passive MEV noise.",
    });
  }

  if (observedOnlyCount > 0) {
    evidence.push({
      metric: "Noise Excluded (Observed-Only)",
      value: `${observedOnlyCount} txs`,
      threshold: "0 SOL wallet fee",
      explanation: "Passive third-party MEV/aggregator mentions isolated from balance and fee totals.",
    });
  }
  if (failedRatio >= 0.25 && failedCount >= 2) {
    evidence.push({
      metric: "Revert / Slippage Failure Rate",
      value: `${Math.round(failedRatio * 100)}%`,
      threshold: ">= 25% failed",
      explanation: "Elevated transaction revert frequency (slippage exhaustion or bot contention).",
    });
  }

  return {
    archetype,
    archetypeLabel,
    confidenceScore,
    txAnalyzed: rows.length,
    cleanSignalsCount,
    observedOnlyCount,
    dustingCount,
    failedCount,
    solNetLamports: solNet.toString(),
    walletFeesPaidLamports: feesPaid.toString(),
    committedMevTipsLamports: mevTips.toString(),
    burstCadenceRatio,
    roundTripMintRatio,
    medianGapSeconds,
    tokenFlows,
    evidence,
  };
}
