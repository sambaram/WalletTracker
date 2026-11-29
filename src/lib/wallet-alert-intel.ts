/**
 * CADELYT — Wallet behaviour intelligence + multi-wallet confluence formatting.
 *
 * SCOPE: this module is deliberately PURE — no I/O, no env reads, no database,
 * no network. The server-side counterpart is `wallet-alert-intel.server.ts`.
 *
 * HONESTY RULES (same contract as `telegram-alert.ts`):
 *  - PnL is REALIZED only. A position is tracked with an average cost basis
 *    built from the SOL leg of the wallet's own swaps inside the window, so an
 *    open position can never contribute invented profit.
 *  - A sell whose cost basis was not established inside the window is counted
 *    as `unbasisSells` and excluded from the win rate instead of being guessed.
 *  - A swap with no provable SOL leg (no WSOL balance delta and no SOL balance
 *    delta) or that touches more than one non-quote mint is skipped entirely.
 *  - Freshness/funding labels are printed only when the chain data shows them;
 *    otherwise the line is omitted.
 */

/** Quote assets: a mint in this set is the money leg, never the traded token. */
const QUOTE_MINTS: ReadonlySet<string> = new Set([
  "So11111111111111111111111111111111111111112", // WSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

const WSOL_MINT = "So11111111111111111111111111111111111111112";
const LAMPORTS_PER_SOL = 1_000_000_000;
const QTY_EPSILON = 1e-9;
const MAX_SWAPS_SCANNED = 500;

/** Default look-back for realized PnL / win rate. */
export const WALLET_INTEL_WINDOW_DAYS = 7;

/** Look-back used for the per-wallet average buy size (the conviction baseline). */
export const WALLET_BASELINE_WINDOW_DAYS = 30;

/** A buy must be this many times the wallet's own average to be an outlier. */
export const CONVICTION_OUTLIER_MULTIPLE = 1.5;

/** Below this many baseline buys an "average" is not evidence of anything. */
export const CONVICTION_MIN_BASELINE_BUYS = 3;

/** Default confluence window: "same token, same few minutes". */
export const CONFLUENCE_WINDOW_SECONDS = 300;

/** A trade at or above this USD value is escalated to the whale headline. */
export const WHALE_TRADE_USD = 1_000;

/**
 * Shared BUY/SELL headline. Kept here (rather than in the formatter) so the
 * outbox and the real-time stream cannot drift on the whale threshold.
 */
export function formatAlertActionLabel(
  direction: "buy" | "sell" | null | undefined,
  valueUsd: number | null | undefined,
): string {
  const whale =
    typeof valueUsd === "number" && Number.isFinite(valueUsd) && valueUsd >= WHALE_TRADE_USD;
  if (direction === "buy") return whale ? "🐳 WHALE BUY" : "🟢 BUY";
  if (direction === "sell") return whale ? "🐳 WHALE SELL" : "🔴 SELL";
  return "";
}

/** Two independent tracked wallets are the minimum for a confluence signal. */
export const CONFLUENCE_MIN_WALLETS = 2;

export type WalletIntelDelta = {
  mint?: string | null;
  amountDelta?: string | null;
  uiAmountDelta?: number | null;
};

export type WalletIntelRow = {
  signature?: string | null;
  block_time?: string | null;
  status?: string | null;
  classification?: string | null;
  token_deltas?: ReadonlyArray<WalletIntelDelta> | null;
  sol_delta_lamports?: string | number | null;
};

export type WalletTradingStats = {
  windowDays: number;
  /** Swaps that carried a provable SOL leg and exactly one traded mint. */
  swaps: number;
  /** Positions fully closed inside the window (the win-rate denominator). */
  closedTrades: number;
  wins: number;
  losses: number;
  /** Sells excluded from the win rate because cost basis was unknown. */
  unbasisSells: number;
  /** Realized PnL in SOL (partial exits included, open positions excluded). */
  realizedSol: number;
  /** Summed absolute SOL leg of all counted swaps. */
  volumeSol: number;
  /** Buys with a provable SOL leg (the conviction baseline denominator). */
  buys: number;
  /** Summed SOL spent on those buys. */
  buyVolumeSol: number;
  /** buyVolumeSol / buys; 0 when the wallet made no counted buy. */
  avgBuySol: number;
};

export type FreshWalletIntel = {
  /** ISO timestamp of the wallet's first observed transaction. */
  firstSeenAt: string;
  /** Minutes between the first transaction and the alert. */
  ageMinutes: number;
  /** Resolved funding venue, e.g. "Binance". Null when it is a plain wallet. */
  funderLabel: string | null;
  funderCategory: "cex" | "bridge" | "mixer" | "ofac" | "wallet" | "dex" | null;
};

/**
 * Per-wallet behaviour baseline used to judge whether the current buy is
 * unusual. `mintBuys` is the number of counted buys of the alerting token
 * inside the baseline window (including the one that triggered the alert), so
 * `1` is a defensible "first buy in 30D" and anything else is not.
 */
export type AlertBuyBaseline = {
  windowDays: number;
  buys: number;
  avgBuySol: number;
  /** Counted buys of one specific mint, when the caller asked for it. */
  mintBuys: number | null;
  /** Counted buys per mint inside the window (bounded, first-seen order). */
  mintBuysByMint?: Record<string, number> | null;
};

export type AlertBuyConviction = {
  /** SOL spent on the alerting buy; null when the alert had no provable SOL leg. */
  buySol: number | null;
  /** Baselines the verdict was drawn from. */
  baseline: AlertBuyBaseline;
  /** buySol / avgBuySol, null when either side is unknown. */
  multiple: number | null;
  /** No prior counted buy of this mint inside the baseline window. */
  firstMintBuy: boolean;
  /** The buy cleared CONVICTION_OUTLIER_MULTIPLE. */
  sizeOutlier: boolean;
};

export type AlertWalletIntel = {
  address: string;
  windowDays: number;
  stats: WalletTradingStats;
  fresh: FreshWalletIntel | null;
  /** Present only when the caller asked for a specific mint's conviction. */
  baseline?: AlertBuyBaseline | null;
};

export type AlertConfluenceBurst = {
  /** Distinct tracked/curated wallets that bought the mint inside the window. */
  walletCount: number;
  windowSeconds: number;
  /** Seconds between the first and the last tracked buy; null when identical. */
  spreadSeconds: number | null;
  /** Active wallets in the scope (the user's private list); null for global. */
  listSize?: number | null;
};

function parseLamports(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function toUiAmount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value !== 0 ? value : null;
}

type Position = {
  qty: number;
  costSol: number;
  realizedSol: number;
};

/**
 * Deterministic average-cost accounting over a wallet's own swap rows.
 *
 * Walk forward in block-time order. Every BUY adds quantity and cost, every
 * SELL releases the proportional cost basis and realizes the difference.
 * Rows without a trustworthy SOL leg or with an ambiguous (multi-token) trade
 * are ignored, so the output can only under-report — never fabricate — profit.
 */
type CountedSwap = {
  mint: string;
  amount: number;
  solMagnitude: number;
  atMs: number;
};

/**
 * Shared row contract for every derived metric: only successful swaps with a
 * provable SOL leg and exactly one traded (non-quote) mint are counted. Keeping
 * this in one place means the PnL window, the buy-size baseline and the
 * first-buy check can never disagree about what a "swap" is.
 */
function collectCountedSwaps(
  rows: ReadonlyArray<WalletIntelRow> | null | undefined,
  options: { windowDays?: number; nowMs?: number },
): { windowDays: number; swaps: CountedSwap[] } {
  const windowDays = clampInt(options.windowDays ?? WALLET_INTEL_WINDOW_DAYS, 1, 30);
  const nowMs =
    typeof options.nowMs === "number" && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const sinceMs = nowMs - windowDays * 24 * 60 * 60 * 1000;

  const dated: Array<{ row: WalletIntelRow; atMs: number }> = [];
  for (const row of rows ?? []) {
    if (!row || typeof row !== "object") continue;
    if ((row.status ?? "").toLowerCase() !== "success") continue;
    if ((row.classification ?? "").toLowerCase() !== "swap") continue;
    const rawTime = typeof row.block_time === "string" ? row.block_time : "";
    const atMs = rawTime ? Date.parse(rawTime) : Number.NaN;
    if (!Number.isFinite(atMs) || atMs < sinceMs || atMs > nowMs) continue;
    dated.push({ row, atMs });
  }

  dated.sort((a, b) => a.atMs - b.atMs);

  const swaps: CountedSwap[] = [];
  for (const { row, atMs } of dated.slice(-MAX_SWAPS_SCANNED)) {
    const deltas = Array.isArray(row.token_deltas) ? row.token_deltas : [];

    // SOL leg: prefer the WSOL balance movement (what the dashboard shows),
    // fall back to the wallet's net SOL delta.
    const wsol = deltas.find(
      (delta) => delta?.mint === WSOL_MINT && toUiAmount(delta?.uiAmountDelta) !== null,
    );
    let solMagnitude = wsol ? Math.abs(toUiAmount(wsol.uiAmountDelta) as number) : 0;
    if (solMagnitude === 0) {
      const lamports = parseLamports(row.sol_delta_lamports);
      if (lamports !== null) solMagnitude = Math.abs(lamports) / LAMPORTS_PER_SOL;
    }
    if (solMagnitude <= 0) continue;

    const traded = deltas.filter(
      (delta) =>
        typeof delta?.mint === "string" &&
        delta.mint.length > 0 &&
        !QUOTE_MINTS.has(delta.mint) &&
        toUiAmount(delta?.uiAmountDelta) !== null,
    );
    // Ambiguous multi-token transaction: do not attribute the SOL leg to one mint.
    if (traded.length !== 1) continue;

    const delta = traded[0] as WalletIntelDelta;
    const amount = toUiAmount(delta.uiAmountDelta);
    if (amount === null) continue;
    swaps.push({ mint: delta.mint as string, amount, solMagnitude, atMs });
  }

  return { windowDays, swaps };
}

/**
 * Number of counted buys of `mint` inside the window. Used to answer "is this
 * the wallet's first buy of this token in the baseline period?" without making
 * a claim about its entire history.
 */
export function countWalletBuysForMint(
  rows: ReadonlyArray<WalletIntelRow> | null | undefined,
  mint: string,
  options: { windowDays?: number; nowMs?: number } = {},
): number {
  const cleanMint = typeof mint === "string" ? mint.trim() : "";
  if (!cleanMint) return 0;
  const { swaps } = collectCountedSwaps(rows, options);
  return swaps.filter((swap) => swap.mint === cleanMint && swap.amount > 0).length;
}

/** Max distinct mints tracked in the per-alert baseline map. */
export const BASELINE_MAX_MINTS = 40;

/**
 * Buy counts for every mint the wallet bought inside the window, capped at
 * BASELINE_MAX_MINTS so one alert payload cannot grow without bound.
 */
export function countWalletBuysByMint(
  rows: ReadonlyArray<WalletIntelRow> | null | undefined,
  options: { windowDays?: number; nowMs?: number } = {},
): Record<string, number> {
  const { swaps } = collectCountedSwaps(rows, options);
  const counts: Record<string, number> = {};
  for (const swap of swaps) {
    if (swap.amount <= 0) continue;
    if (!(swap.mint in counts) && Object.keys(counts).length >= BASELINE_MAX_MINTS) continue;
    counts[swap.mint] = (counts[swap.mint] ?? 0) + 1;
  }
  return counts;
}

export function computeWalletTradingStats(
  rows: ReadonlyArray<WalletIntelRow> | null | undefined,
  options: { windowDays?: number; nowMs?: number } = {},
): WalletTradingStats {
  const { windowDays, swaps } = collectCountedSwaps(rows, options);

  const stats: WalletTradingStats = {
    windowDays,
    swaps: 0,
    closedTrades: 0,
    wins: 0,
    losses: 0,
    unbasisSells: 0,
    realizedSol: 0,
    volumeSol: 0,
    buys: 0,
    buyVolumeSol: 0,
    avgBuySol: 0,
  };

  const positions = new Map<string, Position>();

  for (const swap of swaps) {
    stats.swaps += 1;
    stats.volumeSol += swap.solMagnitude;

    const position = positions.get(swap.mint) ?? { qty: 0, costSol: 0, realizedSol: 0 };

    if (swap.amount > 0) {
      stats.buys += 1;
      stats.buyVolumeSol += swap.solMagnitude;
      position.qty += swap.amount;
      position.costSol += swap.solMagnitude;
      positions.set(swap.mint, position);
      continue;
    }

    const qtySold = Math.abs(swap.amount);
    if (position.qty <= QTY_EPSILON) {
      // Position opened outside the window: cost basis is unknown, so this sell
      // is excluded from the win rate rather than credited as a win.
      stats.unbasisSells += 1;
      continue;
    }

    const coveredQty = Math.min(qtySold, position.qty);
    const coveredShare = coveredQty / qtySold;
    const basisShare = coveredQty / position.qty;
    const costBasis = position.costSol * basisShare;
    const proceeds = swap.solMagnitude * coveredShare;
    const realized = proceeds - costBasis;

    position.qty -= coveredQty;
    position.costSol = Math.max(0, position.costSol - costBasis);
    position.realizedSol += realized;
    stats.realizedSol += realized;

    if (position.qty <= QTY_EPSILON) {
      stats.closedTrades += 1;
      if (position.realizedSol > 0) stats.wins += 1;
      else stats.losses += 1;
      positions.delete(swap.mint);
    } else {
      positions.set(swap.mint, position);
    }
  }

  const buyVolumeSol = roundSol(stats.buyVolumeSol);
  return {
    ...stats,
    realizedSol: roundSol(stats.realizedSol),
    volumeSol: roundSol(stats.volumeSol),
    buyVolumeSol,
    avgBuySol: stats.buys > 0 ? roundSol(buyVolumeSol / stats.buys) : 0,
  };
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function roundSol(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(4));
}

function trimTrailingZeros(value: string): string {
  return value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** Deterministic SOL magnitude formatting (no Intl, no locale drift). */
function formatSolMagnitude(value: number): string {
  const abs = Math.abs(value);
  if (!Number.isFinite(abs) || abs === 0) return "0";
  if (abs >= 1_000) return Math.round(abs).toString();
  if (abs >= 100) return trimTrailingZeros(abs.toFixed(0));
  if (abs >= 1) return trimTrailingZeros(abs.toFixed(1));
  if (abs >= 0.01) return trimTrailingZeros(abs.toFixed(2));
  return trimTrailingZeros(abs.toFixed(4));
}

/** "+85.2" / "-2.4" / "0". */
function formatSignedSol(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) < 0.0001) return "0";
  return `${value > 0 ? "+" : "-"}${formatSolMagnitude(value)}`;
}

function formatAgeMinutes(ageMinutes: number): string {
  const minutes = Math.max(0, Math.round(ageMinutes));
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function formatSpreadSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "just now";
  // Below two minutes, exact seconds make the "90s" confluence window legible;
  // rounding 90s to "2m" understates how tight the burst was.
  if (seconds < 120) return `${Math.round(seconds)}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.round(minutes / 60)}h`;
}

/**
 * One compact line, e.g. `📊 7D · PnL +85.2 SOL · WR 72% (13/18)`.
 * With no closed position inside the window the line reports swap count and
 * volume instead of inventing a PnL figure.
 */
export function formatWalletIntelLine(intel: AlertWalletIntel | null | undefined): string | null {
  if (!intel || typeof intel !== "object") return null;
  const stats = intel.stats;
  if (!stats || typeof stats !== "object") return null;

  const windowDays = clampInt(intel.windowDays ?? WALLET_INTEL_WINDOW_DAYS, 1, 30);
  const parts: string[] = [];

  if (stats.closedTrades > 0) {
    parts.push(`PnL ${formatSignedSol(stats.realizedSol)} SOL`);
    const winRate = Math.round((stats.wins / stats.closedTrades) * 100);
    parts.push(`WR ${winRate}% (${stats.wins}/${stats.closedTrades})`);
  } else if (stats.swaps > 0) {
    parts.push(`${stats.swaps} swap${stats.swaps === 1 ? "" : "s"}`);
    if (stats.volumeSol > 0) parts.push(`${formatSolMagnitude(stats.volumeSol)} SOL volume`);
  }

  if (parts.length === 0) return null;
  return `📊 ${windowDays}D · ${parts.join(" · ")}`;
}

/**
 * `🆕 Fresh wallet · funded 2m ago via Binance` — only printed when the first
 * observed transaction is recent; the funder part only when it was resolved.
 */
export function formatFreshWalletLine(fresh: FreshWalletIntel | null | undefined): string | null {
  if (!fresh || typeof fresh !== "object") return null;
  if (!Number.isFinite(fresh.ageMinutes)) return null;
  const venue = fresh.funderLabel ? ` via ${fresh.funderLabel}` : "";
  return `🆕 Fresh wallet · funded ${formatAgeMinutes(fresh.ageMinutes)} ago${venue}`;
}

/**
 * Compares one buy against the wallet's own 30-day buy-size baseline.
 *
 * A verdict is only returned when the evidence supports one:
 *  - `sizeOutlier` requires at least CONVICTION_MIN_BASELINE_BUYS baseline buys
 *    (the "average" is otherwise meaningless) and a buy >= 1.5x that average.
 *  - `firstMintBuy` requires `mintBuys === 1`, i.e. the alerting buy is the only
 *    counted buy of that mint inside the baseline window. It does NOT claim the
 *    wallet never bought the token before the window.
 */
export function computeBuyConviction(input: {
  buySol?: number | null;
  mint?: string | null;
  baseline?: AlertBuyBaseline | null;
}): AlertBuyConviction | null {
  const baseline = input.baseline;
  if (!baseline || typeof baseline !== "object") return null;

  const buySol =
    typeof input.buySol === "number" && Number.isFinite(input.buySol) && input.buySol > 0
      ? input.buySol
      : null;

  const baselineBuys = Number.isFinite(baseline.buys) ? Math.max(0, baseline.buys) : 0;
  const avgBuySol =
    Number.isFinite(baseline.avgBuySol) && baseline.avgBuySol > 0 ? baseline.avgBuySol : 0;
  const multiple = buySol !== null && avgBuySol > 0 ? buySol / avgBuySol : null;
  const sizeOutlier =
    multiple !== null &&
    baselineBuys >= CONVICTION_MIN_BASELINE_BUYS &&
    multiple >= CONVICTION_OUTLIER_MULTIPLE;

  const cleanMint = typeof input.mint === "string" ? input.mint.trim() : "";
  const mintBuys =
    typeof baseline.mintBuys === "number"
      ? baseline.mintBuys
      : cleanMint && baseline.mintBuysByMint
        ? (baseline.mintBuysByMint[cleanMint] ?? 0)
        : null;
  // A first buy is a signal on its own; it does not need a provable SOL leg.
  const firstMintBuy = mintBuys === 1;

  if (!sizeOutlier && !firstMintBuy) return null;

  return {
    buySol,
    baseline,
    multiple: multiple === null ? null : Number(multiple.toFixed(2)),
    firstMintBuy,
    sizeOutlier,
  };
}

/**
 * Delivery gate shared by every alert path (outbox + real-time stream).
 *
 * Returns false (deliver) whenever the evidence is incomplete: gate disabled,
 * no 30D baseline with enough buys, no provable buy size, or no conviction
 * verdict. Returns true only when the buy is confidently below the user's gate
 * and is not a protected first buy.
 */
export function shouldSuppressLowConvictionBuy(input: {
  buySol?: number | null | undefined;
  mint?: string | null | undefined;
  baseline?: AlertBuyBaseline | null | undefined;
  minConvictionMultiple?: number | null | undefined;
  alertOnFirstTokenBuy?: boolean | null | undefined;
}): boolean {
  const gate =
    typeof input.minConvictionMultiple === "number" && Number.isFinite(input.minConvictionMultiple)
      ? input.minConvictionMultiple
      : 0;
  if (gate <= 0) return false;

  const buySol =
    typeof input.buySol === "number" && Number.isFinite(input.buySol) && input.buySol > 0
      ? input.buySol
      : null;
  if (buySol === null) return false;

  const baseline = input.baseline;
  if (!baseline || baseline.buys < CONVICTION_MIN_BASELINE_BUYS) return false;

  const conviction = computeBuyConviction({
    buySol,
    mint: input.mint ?? null,
    baseline,
  });
  if (!conviction) return true;
  if (conviction.multiple !== null && conviction.multiple >= gate) return false;
  if (conviction.firstMintBuy && (input.alertOnFirstTokenBuy ?? true)) return false;
  return true;
}

/** `🔥 10x avg buy size · 5 SOL vs 0.5 SOL` (multiple rounded for print). */
function formatMultiple(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value >= 10) return Math.round(value).toString();
  return trimTrailingZeros(value.toFixed(1));
}

/**
 * `🔥 10x avg buy size · 🆕 first buy in 30D` — the conviction tag.
 * Returns null when neither the size nor the first-buy evidence holds.
 */
export function formatConvictionLine(
  conviction: AlertBuyConviction | null | undefined,
): string | null {
  if (!conviction || typeof conviction !== "object") return null;
  const parts: string[] = [];
  if (conviction.sizeOutlier && conviction.multiple !== null) {
    const buy = conviction.buySol !== null ? formatSolMagnitude(conviction.buySol) : null;
    const avg = formatSolMagnitude(conviction.baseline.avgBuySol);
    const sizes = buy ? ` · ${buy} SOL vs ${avg} SOL` : "";
    parts.push(`🔥 ${formatMultiple(conviction.multiple)}x avg buy size${sizes}`);
  }
  if (conviction.firstMintBuy) {
    parts.push(`🆕 first buy in ${conviction.baseline.windowDays}D`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * `🔥 4 tracked wallets bought in 45s` — the multi-wallet confluence alarm.
 * Returns null below the two-wallet threshold, so a single wallet never
 * masquerades as consensus.
 *
 * When the burst is scoped to a user's private list, `listSize` renders the
 * denominator the paid-tier offer is built on: "3/200 of your wallets".
 */
export function formatConfluenceLine(
  burst: AlertConfluenceBurst | null | undefined,
): string | null {
  if (!burst || typeof burst !== "object") return null;
  if (!Number.isFinite(burst.walletCount)) return null;
  const walletCount = Math.floor(burst.walletCount);
  if (walletCount < CONFLUENCE_MIN_WALLETS) return null;
  const spread = formatSpreadSeconds(burst.spreadSeconds);
  const listSize =
    typeof burst.listSize === "number" && Number.isFinite(burst.listSize) && burst.listSize > 0
      ? Math.floor(burst.listSize)
      : null;
  if (listSize !== null) {
    return `⚡ LIST CONFLUENCE · ${walletCount}/${listSize} of your wallets bought in ${spread}`;
  }
  return `🔥 ${walletCount} tracked wallets bought in ${spread}`;
}

/**
 * The shareable card headline for a multi-wallet burst:
 * `🔥 CONFLUENCE ALERT (3 Wallets) | CADELYT`.
 *
 * This is the first line of the alert, so a screenshot of the message carries
 * the product name and the one signal users brag about. Below two wallets it
 * returns null and the normal per-wallet headline is used instead.
 */
export function formatConfluenceHeadline(
  burst: AlertConfluenceBurst | null | undefined,
  brand = "CADELYT",
): string | null {
  if (!burst || typeof burst !== "object") return null;
  if (!Number.isFinite(burst.walletCount)) return null;
  const walletCount = Math.floor(burst.walletCount);
  if (walletCount < CONFLUENCE_MIN_WALLETS) return null;
  const noun = walletCount === 1 ? "Wallet" : "Wallets";
  return `🔥 CONFLUENCE ALERT (${walletCount} ${noun}) | ${brand}`;
}
