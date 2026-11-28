/**
 * CADELYT — 100% Deterministic 7-Day Wallet Activity Win Rate & PnL Engine.
 *
 * SCOPE:
 *  - Calculates realized Win Rate (percentage of profitable round-trip & swap trades).
 *  - Calculates realized Profit / Loss in SOL (FIFO / weighted cost-basis delta).
 *  - 100% deterministic, zero-AI mathematical processing of stored on-chain activities.
 *  - Ranks tracked wallets into a dynamic 7-Day Smart Money Leaderboard.
 */

import type { ActivityRow } from "./activity.functions";
import { shortAddress } from "./solana";

const LAMPORTS_PER_SOL = 1_000_000_000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const WSOL_MINT = "So11111111111111111111111111111111111111112";

/**
 * Base currencies & stablecoins excluded from speculative Win Rate & PnL trades.
 * Pure currency swaps (SOL <-> USDC, SOL <-> USDT, USDC <-> USDT) represent cash management/hedging,
 * not speculative token trades.
 */
export const QUOTE_AND_STABLE_MINTS = new Set([
  WSOL_MINT,
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

export interface WalletTradeRecord {
  mint: string;
  tokenSymbol: string;
  buySol: number;
  sellSol: number;
  realizedPnlSol: number;
  pnlPercent: number;
  isWin: boolean;
  closedAt: string | null;
  txSignature?: string;
}

export interface WalletLeaderboardMetrics {
  address: string;
  label?: string | null;
  winRate: number; // 0 .. 100 (%)
  totalProfitSol: number; // Realized PnL in SOL
  totalTrades: number;
  winsCount: number;
  lossesCount: number;
  /** 7-day traded volume in SOL (absolute flow, excludes failed transactions). */
  volumeSol?: number;
  /** Inflow (buy) token legs observed in the window. */
  buyCount?: number;
  /** Outflow (sell) token legs observed in the window. */
  sellCount?: number;
  /** Bought tokens that have not been sold yet inside the window. */
  openPositions?: number;
  /**
   * Sell legs omitted from realized metrics because the window does not contain
   * a verified buy and positive SOL cost basis for that token.
   */
  unpricedSellCount?: number;
  bestTrade: {
    symbol: string;
    profitSol: number;
    pnlPercent: number;
  } | null;
  activityCount: number;
  lastActiveAt: string | null;
  recentTrades: WalletTradeRecord[];
  isUserTracked?: boolean;
}

export interface RankedLeaderboardEntry extends WalletLeaderboardMetrics {
  rank: number;
  isTop10: boolean;
  isTop50: boolean;
}

export type LeaderboardSortOption = "winrate" | "profit" | "trades";

/**
 * Row shape returned by the public `list_curated_wallet_activity` RPC
 * (migration 0019). Only curated catalog wallets are reachable through it, so
 * it is safe to render without an authenticated session.
 */
export type CuratedFeedRow = {
  id: string;
  address: string;
  label: string;
  tagline?: string | null;
  display_rank: number;
  signature: string;
  slot: number | null;
  block_time: string | null;
  status: string;
  fee_lamports: number | null;
  classification: string;
  token_deltas: unknown;
  created_at: string;
};

/** Compact row returned by migration 0027's smart-money feed. */
export type CuratedSmartMoneyActivityRow = {
  address: string;
  signature: string;
  block_time: string | null;
  status: string;
  classification: string;
  sol_delta_lamports: string | null;
  token_deltas: unknown;
  created_at: string;
};

/**
 * The `token_deltas` JSONB column is either a legacy raw array or the modern
 * `{ deltas, intelligence }` envelope. Metrics only need the delta array.
 */
function unwrapTokenDeltas(raw: unknown): ActivityRow["token_deltas"] {
  if (Array.isArray(raw)) return raw as ActivityRow["token_deltas"];
  if (raw && typeof raw === "object" && "deltas" in raw) {
    const deltas = (raw as { deltas?: unknown }).deltas;
    if (Array.isArray(deltas)) return deltas as ActivityRow["token_deltas"];
  }
  return [];
}

/**
 * Groups the public curated-wallet feed into per-address activity rows ready
 * for `calculateWallet7DayMetrics`. When `addresses` is provided, rows for any
 * other address are discarded (defence in depth on top of the RPC's own scope).
 */
export function groupCuratedFeedActivity(
  rows: ReadonlyArray<CuratedFeedRow> | null | undefined,
  addresses?: ReadonlyArray<string> | null,
): Map<string, ActivityRow[]> {
  const allowed = addresses
    ? new Set(addresses.map((address) => address.trim()).filter((address) => address.length > 0))
    : null;
  const grouped = new Map<string, ActivityRow[]>();

  for (const row of rows ?? []) {
    if (!row || typeof row.address !== "string") continue;
    const address = row.address.trim();
    if (!address) continue;
    if (allowed && !allowed.has(address)) continue;

    const list = grouped.get(address) ?? [];
    list.push({
      id: row.id,
      signature: row.signature,
      slot: row.slot ?? null,
      block_time: row.block_time ?? null,
      status: row.status,
      fee_lamports: row.fee_lamports ?? null,
      classification: row.classification,
      token_deltas: unwrapTokenDeltas(row.token_deltas),
      created_at: row.created_at,
    });
    grouped.set(address, list);
  }

  return grouped;
}

/**
 * Groups the compact 7-day metrics feed without reconstructing presentation
 * fields the query deliberately does not expose.
 */
export function groupCuratedSmartMoneyActivity(
  rows: ReadonlyArray<CuratedSmartMoneyActivityRow> | null | undefined,
  addresses?: ReadonlyArray<string> | null,
): Map<string, ActivityRow[]> {
  const allowed = addresses
    ? new Set(addresses.map((address) => address.trim()).filter((address) => address.length > 0))
    : null;
  const grouped = new Map<string, ActivityRow[]>();

  for (const row of rows ?? []) {
    if (!row || typeof row.address !== "string" || typeof row.signature !== "string") continue;
    const address = row.address.trim();
    if (!address || (allowed && !allowed.has(address))) continue;

    const list = grouped.get(address) ?? [];
    list.push({
      id: `${address}:${row.signature}`,
      signature: row.signature,
      slot: null,
      block_time: row.block_time,
      status: row.status,
      fee_lamports: null,
      classification: row.classification,
      token_deltas: unwrapTokenDeltas(row.token_deltas),
      created_at: row.created_at,
      sol_delta_lamports: row.sol_delta_lamports,
    });
    grouped.set(address, list);
  }

  return grouped;
}

function safeParseBigInt(val: string | number | bigint | null | undefined): bigint | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "bigint") return val;
  const str = String(val).trim();
  if (!/^-?\d+$/.test(str)) return null;
  try {
    return BigInt(str);
  } catch {
    return null;
  }
}

/**
 * Calculates 7-day realized Win Rate and PnL metrics from on-chain activity ledger rows.
 */
export function calculateWallet7DayMetrics(
  rows: readonly ActivityRow[],
  walletAddress: string,
  walletLabel?: string | null,
  nowMs: number = Date.now(),
): WalletLeaderboardMetrics {
  const cleanAddr = walletAddress.trim();
  const cutoffMs = nowMs - SEVEN_DAYS_MS;

  // Filter rows within the 7-day window and exclude unverified failures
  const recentRows = rows.filter((r) => {
    const timeStr = r.block_time || r.created_at;
    if (!timeStr) return true; // keep if timestamp missing to not drop activity
    const ms = Date.parse(timeStr);
    return !Number.isFinite(ms) || ms >= cutoffMs;
  });

  // Sort ascending by time (chronological) to evaluate buy -> sell lifecycles
  const sorted = [...recentRows].sort((a, b) => {
    const tA = a.block_time ? Date.parse(a.block_time) : 0;
    const tB = b.block_time ? Date.parse(b.block_time) : 0;
    return tA - tB;
  });

  const trades: WalletTradeRecord[] = [];
  let latestActiveTime: string | null = null;
  let volumeLamports = 0n;
  let buyCount = 0;
  let sellCount = 0;
  let unpricedSellCount = 0;

  // Track token positions: mint -> { boughtTokens: bigint, spentLamports: bigint, symbol: string }
  const positionMap = new Map<
    string,
    {
      symbol: string;
      boughtTokens: bigint;
      spentLamports: bigint;
    }
  >();

  for (const row of sorted) {
    if (row.block_time) {
      latestActiveTime = row.block_time;
    }
    if (row.status === "failed") continue;

    // Parse SOL balance change (from sol_delta_lamports or WSOL token delta)
    let solDelta = safeParseBigInt(row.sol_delta_lamports ?? row.intelligence?.sol_delta_lamports);

    const tokenDeltas = row.token_deltas ?? [];
    const wsolDelta = tokenDeltas.find((d) => d.mint === WSOL_MINT);
    if ((solDelta === null || solDelta === 0n) && wsolDelta) {
      solDelta = safeParseBigInt(wsolDelta.amountDelta);
    }

    // Process speculative token changes (exclude base currencies and stablecoins like SOL, WSOL, USDC, USDT)
    const speculativeDeltas = tokenDeltas.filter(
      (d) => d.mint && !QUOTE_AND_STABLE_MINTS.has(d.mint),
    );

    if (solDelta !== null && solDelta !== 0n) {
      volumeLamports += solDelta < 0n ? -solDelta : solDelta;
    }

    for (const delta of speculativeDeltas) {
      const tokenAmount = safeParseBigInt(delta.amountDelta);
      if (tokenAmount === null || tokenAmount === 0n) continue;

      const mint = delta.mint;
      const symbol = (delta as { tokenSymbol?: string }).tokenSymbol || shortAddress(mint, 4);
      const pos = positionMap.get(mint) ?? {
        symbol,
        boughtTokens: 0n,
        spentLamports: 0n,
      };

      if (tokenAmount > 0n) {
        // INFLOW / BUY
        buyCount += 1;
        pos.boughtTokens += tokenAmount;
        if (solDelta !== null && solDelta < 0n) {
          pos.spentLamports += -solDelta;
        }
        positionMap.set(mint, pos);
      } else if (tokenAmount < 0n) {
        // OUTFLOW / SELL -> Realized Trade
        sellCount += 1;
        const tokensSold = -tokenAmount;
        const solReceived = solDelta !== null && solDelta > 0n ? solDelta : 0n;

        // A sell with no observed buy or no SOL proceeds is not a complete
        // round trip. Treating its entire proceeds as profit would invent alpha.
        if (pos.boughtTokens <= 0n || pos.spentLamports <= 0n || solReceived <= 0n) {
          unpricedSellCount += 1;
          continue;
        }

        let costLamports = 0n;
        if (tokensSold >= pos.boughtTokens) {
          costLamports = pos.spentLamports;
          pos.boughtTokens = 0n;
          pos.spentLamports = 0n;
        } else {
          // Proportional cost basis
          costLamports = (pos.spentLamports * tokensSold) / pos.boughtTokens;
          pos.boughtTokens -= tokensSold;
          pos.spentLamports -= costLamports;
        }

        const pnlLamports = solReceived - costLamports;
        const pnlSol = Number(pnlLamports) / LAMPORTS_PER_SOL;
        const buySol = Number(costLamports) / LAMPORTS_PER_SOL;
        const sellSol = Number(solReceived) / LAMPORTS_PER_SOL;
        const pnlPercent = buySol > 0 ? (pnlSol / buySol) * 100 : pnlSol > 0 ? 100 : 0;

        trades.push({
          mint,
          tokenSymbol: symbol,
          buySol: Number(buySol.toFixed(4)),
          sellSol: Number(sellSol.toFixed(4)),
          realizedPnlSol: Number(pnlSol.toFixed(4)),
          pnlPercent: Number(pnlPercent.toFixed(1)),
          isWin: pnlSol > 0,
          closedAt: row.block_time,
          txSignature: row.signature,
        });

        positionMap.set(mint, pos);
      }
    }

    // A one-sided SOL balance change with no token legs is not enough to
    // reconstruct a round trip. It contributes volume/actions above, but never
    // a synthetic profit or loss.
  }

  const winsCount = trades.filter((t) => t.isWin).length;
  const lossesCount = trades.filter((t) => !t.isWin).length;
  const totalTrades = trades.length;

  const winRate = totalTrades > 0 ? Number(((winsCount / totalTrades) * 100).toFixed(1)) : 0;

  const totalProfitSol = Number(trades.reduce((sum, t) => sum + t.realizedPnlSol, 0).toFixed(4));

  const bestTrade =
    trades.length > 0 ? [...trades].sort((a, b) => b.realizedPnlSol - a.realizedPnlSol)[0]! : null;

  let openPositions = 0;
  for (const pos of positionMap.values()) {
    if (pos.boughtTokens > 0n) openPositions += 1;
  }

  return {
    address: cleanAddr,
    label: walletLabel || null,
    winRate,
    totalProfitSol,
    totalTrades,
    winsCount,
    lossesCount,
    volumeSol: Number((Number(volumeLamports) / LAMPORTS_PER_SOL).toFixed(4)),
    buyCount,
    sellCount,
    openPositions,
    unpricedSellCount,
    bestTrade: bestTrade
      ? {
          symbol: bestTrade.tokenSymbol,
          profitSol: bestTrade.realizedPnlSol,
          pnlPercent: bestTrade.pnlPercent,
        }
      : null,
    activityCount: recentRows.length,
    lastActiveAt: latestActiveTime,
    recentTrades: trades.slice(-10).reverse(), // latest 10 trades
  };
}

/**
 * Sorts and ranks wallets into a 7-day leaderboard.
 */
export function rankLeaderboardWallets(
  metricsList: readonly WalletLeaderboardMetrics[],
  sortBy: LeaderboardSortOption = "winrate",
): RankedLeaderboardEntry[] {
  const sorted = [...metricsList].sort((a, b) => {
    if (sortBy === "profit") {
      if (b.totalProfitSol !== a.totalProfitSol) {
        return b.totalProfitSol - a.totalProfitSol;
      }
      return b.winRate - a.winRate;
    }

    if (sortBy === "trades") {
      const aActions = (a.buyCount ?? 0) + (a.sellCount ?? 0);
      const bActions = (b.buyCount ?? 0) + (b.sellCount ?? 0);
      if (bActions !== aActions) {
        return bActions - aActions;
      }
      if (b.totalTrades !== a.totalTrades) {
        return b.totalTrades - a.totalTrades;
      }
      return b.totalProfitSol - a.totalProfitSol;
    }

    // Default: winrate
    // Prioritize wallets with actual closed trades first
    const aHasTrades = a.totalTrades > 0 ? 1 : 0;
    const bHasTrades = b.totalTrades > 0 ? 1 : 0;
    if (aHasTrades !== bHasTrades) {
      return bHasTrades - aHasTrades;
    }

    if (b.winRate !== a.winRate) {
      return b.winRate - a.winRate;
    }
    if (b.totalProfitSol !== a.totalProfitSol) {
      return b.totalProfitSol - a.totalProfitSol;
    }
    return b.totalTrades - a.totalTrades;
  });

  return sorted.map((item, index) => {
    const rank = index + 1;
    return {
      ...item,
      rank,
      isTop10: rank <= 10,
      isTop50: rank <= 50,
    };
  });
}
