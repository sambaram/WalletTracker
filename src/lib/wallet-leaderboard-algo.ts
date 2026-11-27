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

        let costLamports = 0n;
        if (pos.boughtTokens > 0n && pos.spentLamports > 0n) {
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

    // Direct DEX swaps where token deltas were completely missing from RPC response, but classification is "swap"
    const hasTokenDeltas = tokenDeltas.length > 0;
    if (!hasTokenDeltas && row.classification === "swap" && solDelta !== null && solDelta !== 0n) {
      const pnlSol = Number(solDelta) / LAMPORTS_PER_SOL;
      trades.push({
        mint: "SOL-SWAP",
        tokenSymbol: "DEX Swap",
        buySol: solDelta < 0n ? Number((-solDelta).toString()) / LAMPORTS_PER_SOL : 0,
        sellSol: solDelta > 0n ? Number(solDelta.toString()) / LAMPORTS_PER_SOL : 0,
        realizedPnlSol: Number(pnlSol.toFixed(4)),
        pnlPercent: pnlSol > 0 ? 100 : -100,
        isWin: pnlSol > 0,
        closedAt: row.block_time,
        txSignature: row.signature,
      });
    }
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
