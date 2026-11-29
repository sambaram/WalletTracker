/**
 * QuickNode Streams Webhook Handler — 3-Layer Zero-Spam Pure Swap Filter.
 *
 * Layer 1 (Source & Signer Check):
 *   - Reject if `meta.err !== null` (failed/reverted tx).
 *   - Reject if tracked wallet is NOT an explicit signer (`signer === true`).
 * Layer 2 (Pre/Post Balance Delta & Minimum Threshold):
 *   - Compute balance delta (post - pre) strictly for the tracked wallet only
 *     (native SOL, USDC, and SPL tokens).
 *   - Require simultaneous quote/token counter-movement:
 *       BUY:  (SOL dropped >= 0.1 SOL OR USDC dropped >= 10 USDC) AND another token increased > 0
 *       SELL: (SOL gained >= 0.1 SOL OR USDC gained >= 10 USDC) AND another token decreased < 0
 *   - Ignores 1-way transfers, rent reclaims (0.002 SOL), sub-threshold dust, and WSOL wrapping.
 * Layer 3 (Verified DEX Program ID Check):
 *   - Require interaction with a trusted Solana DEX Program ID (Jupiter, Raydium, Pump.fun, Meteora, Orca).
 * Layer 4 (Deduplication & 2s DCA Debounce Grouping):
 *   - Deduplicate by `(walletAddress, signature)` + Supabase `wallet_id,signature`.
 *   - Group consecutive same-wallet/same-side/same-token swaps within a 2-second window
 *     into 1 consolidated Telegram alert (e.g. "3 txs grouped").
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ACTIVITY_TABLE } from "./activity.functions";
import { normalizeActivity } from "./solana-activity";
import { observationFromNormalized } from "./observation-facts";
import { createObservationMeshServices } from "./observation-mesh.server";
import { shortAddress } from "./solana";
import { formatCompactUsd } from "./solana-format";
import type { RawTransaction, SignatureInfo } from "./solana-rpc.server";
import { createSupabaseOutboxDb, readBotTokenFromEnv } from "./telegram-outbox.server";
import { editTelegramMessageText, sendTelegramMessage } from "./telegram.server";
import { getTokenBuyerConsensus, type TokenBuyerConsensus } from "./token-buyer-consensus.server";
import { getTrackedWalletBurst, getWalletAlertIntel } from "./wallet-alert-intel.server";
import { resolveUserPlanFeatures } from "./plan-entitlement.server";
import { FREE_PLAN_FEATURES } from "./plans";
import {
  computeBuyConviction,
  formatAlertActionLabel,
  formatConfluenceHeadline,
  formatConfluenceLine,
  formatConvictionLine,
  formatFreshWalletLine,
  formatWalletIntelLine,
  shouldSuppressLowConvictionBuy,
  type AlertConfluenceBurst,
  type AlertWalletIntel,
} from "./wallet-alert-intel";
import {
  formatTelegramWatermark,
  formatTokenSafetyLine,
  type FormattableTokenSafety,
} from "./telegram-alert";
import { mirrorTelegramAlertToGroups } from "./telegram-groups.server";
import {
  alertCoalesceKey,
  CONFLUENCE_ONLY_WINDOW_SECONDS,
  decideAlertDelivery,
  resolveEffectiveAlertFilters,
} from "./alert-noise";
import {
  buildCoalescedAlertText,
  EMPTY_ALERT_FILTER_STATE,
  getCoalescedAlert as readCoalescedAlert,
  loadTelegramAlertFilterState,
  recordCoalescedAlert as writeCoalescedAlert,
} from "./telegram-alert-filter.server";

export const QUICKNODE_STREAM_WEBHOOK_PATH = "/api/webhooks/quicknode-stream";
export const MIN_SOL_SWAP_THRESHOLD = 0.001;
export const MIN_USDC_SWAP_THRESHOLD = 0.1;
export const SWAP_DEBOUNCE_MS = 2_000;
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const LAMPORTS_PER_SOL = 1_000_000_000;
const MAX_SEEN_SIGNATURES = 5_000;

export const TRUSTED_DEX_PROGRAM_IDS: Readonly<Record<string, string>> = {
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: "Jupiter v6",
  JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB: "Jupiter v4",
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "Raydium AMM",
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: "Raydium CPMM",
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: "Raydium CLMM",
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": "Pump.fun",
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: "PumpSwap",
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: "Meteora DLMM",
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: "Meteora Pools",
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: "Orca Whirlpool",
};

type StreamAccountKey =
  string | { pubkey?: string | null; signer?: boolean | undefined } | null | undefined;

type StreamTokenBalance = {
  accountIndex?: number;
  mint?: string;
  owner?: string | null;
  uiTokenAmount?: {
    amount?: string;
    decimals?: number;
    uiAmount?: number | null;
    uiAmountString?: string | null;
  };
};

type StreamInstructionLike = {
  programId?: string;
  programIdIndex?: number;
};

export type StreamRawTx = RawTransaction & {
  signature?: string;
  signatures?: string[];
  transaction?: {
    signatures?: string[];
    message?: {
      header?: {
        numRequiredSignatures?: number;
      };
      accountKeys?: StreamAccountKey[];
      staticAccountKeys?: StreamAccountKey[];
      instructions?: StreamInstructionLike[];
    };
  };
  meta?:
    | (RawTransaction["meta"] & {
        loadedAddresses?: {
          writable?: string[];
          readonly?: string[];
        };
        preTokenBalances?: StreamTokenBalance[] | null;
        postTokenBalances?: StreamTokenBalance[] | null;
        innerInstructions?: Array<{
          instructions?: StreamInstructionLike[];
        }> | null;
      })
    | null;
};

export type SwapSide = "BUY" | "SELL";
export type SwapQuoteAsset = "SOL" | "USDC";

export type PureSwapEvent = {
  signature: string;
  walletAddress: string;
  side: SwapSide;
  quoteAsset: SwapQuoteAsset;
  quoteDelta: number;
  tokenMint: string;
  tokenDelta: number;
  tokenDecimals: number;
  dexName: string;
  slot: number | null;
  blockTime: number | null;
};

export type GroupedSwapAlert = {
  walletId: string;
  userId: string;
  walletAddress: string;
  walletLabel: string | null;
  side: SwapSide;
  quoteAsset: SwapQuoteAsset;
  totalQuoteDelta: number;
  tokenMint: string;
  totalTokenDelta: number;
  tokenDecimals: number;
  dexName: string;
  txCount: number;
  signatures: string[];
  latestSignature: string;
};

type TrackedWalletMatch = {
  id: string;
  user_id: string;
  address: string;
  label: string | null;
};

type ExecutionContextLike = {
  waitUntil?: (promise: Promise<unknown>) => void;
};

function safeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verifies incoming QuickNode Stream webhook requests using either HMAC-SHA256
 * (`x-qn-nonce`, `x-qn-timestamp`, `x-qn-signature`) or shared secret headers.
 */
export function verifyQuickNodeStreamAuth(
  request: Request,
  rawBody: string,
  secret: string | null | undefined,
): boolean {
  const expected = secret?.trim();
  if (!expected) return false;

  const qnSignature = request.headers.get("x-qn-signature")?.trim();
  const qnNonce = request.headers.get("x-qn-nonce")?.trim();
  const qnTimestamp = request.headers.get("x-qn-timestamp")?.trim();

  if (qnSignature && qnNonce && qnTimestamp) {
    const payload = `${qnNonce}${qnTimestamp}${rawBody}`;
    const expectedHmac = createHmac("sha256", expected).update(payload).digest("hex");
    if (safeCompareStrings(qnSignature.toLowerCase(), expectedHmac.toLowerCase())) {
      return true;
    }
  }

  const headerSecret = request.headers.get("x-quicknode-secret")?.trim();
  if (headerSecret && safeCompareStrings(headerSecret, expected)) {
    return true;
  }

  const authHeader = request.headers.get("authorization")?.trim();
  if (authHeader?.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token && safeCompareStrings(token, expected)) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts normalized transaction entries from QuickNode Streams Solana payloads.
 */
export function extractStreamTransactions(payload: unknown): StreamRawTx[] {
  const results: StreamRawTx[] = [];

  const visit = (node: unknown): void => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node !== "object") return;
    const obj = node as Record<string, unknown>;

    if (Array.isArray(obj["data"])) {
      visit(obj["data"]);
      return;
    }
    if (Array.isArray(obj["transactions"])) {
      const blockSlot = typeof obj["slot"] === "number" ? obj["slot"] : undefined;
      const blockTime = typeof obj["blockTime"] === "number" ? obj["blockTime"] : undefined;
      for (const tx of obj["transactions"]) {
        if (tx && typeof tx === "object") {
          const txObj = tx as StreamRawTx;
          results.push({
            ...txObj,
            slot: txObj.slot ?? blockSlot,
            blockTime: txObj.blockTime ?? blockTime,
          });
        }
      }
      return;
    }

    if (
      typeof obj["signature"] === "string" ||
      (obj["transaction"] && typeof obj["transaction"] === "object")
    ) {
      results.push(obj as StreamRawTx);
    }
  };

  visit(payload);
  return results;
}

function getTxSignature(tx: StreamRawTx): string | null {
  if (typeof tx.signature === "string" && tx.signature.trim()) {
    return tx.signature.trim();
  }
  const sig0 = tx.transaction?.signatures?.[0] ?? tx.signatures?.[0];
  return typeof sig0 === "string" && sig0.trim() ? sig0.trim() : null;
}

function getMessageAccountKeys(tx: StreamRawTx): StreamAccountKey[] {
  const msg = tx.transaction?.message;
  if (!msg) return [];
  return msg.accountKeys ?? msg.staticAccountKeys ?? [];
}

function keyPubkey(entry: StreamAccountKey): string | null {
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object" && typeof entry.pubkey === "string") {
    return entry.pubkey;
  }
  return null;
}

/**
 * Layer 1 helper: Returns the account index if `walletAddress` is an explicit signer
 * (`signer === true`), or -1 if it is not a signer.
 */
export function findWalletSignerIndex(tx: StreamRawTx, walletAddress: string): number {
  const keys = getMessageAccountKeys(tx);
  const numRequiredSigners = tx.transaction?.message?.header?.numRequiredSignatures;

  for (let i = 0; i < keys.length; i++) {
    const entry = keys[i];
    if (keyPubkey(entry) !== walletAddress) continue;

    if (entry && typeof entry === "object" && typeof entry.signer === "boolean") {
      return entry.signer ? i : -1;
    }

    const signerCount =
      typeof numRequiredSigners === "number" && numRequiredSigners > 0 ? numRequiredSigners : 1;
    return i < signerCount ? i : -1;
  }

  return -1;
}

/**
 * Collects unique signer addresses present in a stream transaction.
 */
export function extractSignerAddresses(tx: StreamRawTx): string[] {
  const keys = getMessageAccountKeys(tx);
  const numRequiredSigners = tx.transaction?.message?.header?.numRequiredSignatures;
  const signers = new Set<string>();

  for (let i = 0; i < keys.length; i++) {
    const entry = keys[i];
    const pubkey = keyPubkey(entry);
    if (!pubkey || pubkey.length < 32) continue;

    if (entry && typeof entry === "object" && typeof entry.signer === "boolean") {
      if (entry.signer) signers.add(pubkey);
    } else {
      const signerCount =
        typeof numRequiredSigners === "number" && numRequiredSigners > 0 ? numRequiredSigners : 1;
      if (i < signerCount) signers.add(pubkey);
    }
  }

  return [...signers];
}

/**
 * Layer 3 helper: Identifies whether the transaction interacts with a trusted
 * Solana DEX Program ID (Jupiter, Raydium, Pump.fun, Meteora, Orca).
 */
export function detectTrustedDexProgram(tx: StreamRawTx): string | null {
  const candidates = new Set<string>();

  for (const k of getMessageAccountKeys(tx)) {
    const pk = keyPubkey(k);
    if (pk) candidates.add(pk);
  }
  for (const pk of tx.meta?.loadedAddresses?.writable ?? []) candidates.add(pk);
  for (const pk of tx.meta?.loadedAddresses?.readonly ?? []) candidates.add(pk);
  for (const ix of tx.transaction?.message?.instructions ?? []) {
    if (typeof ix?.programId === "string") candidates.add(ix.programId);
  }
  for (const inner of tx.meta?.innerInstructions ?? []) {
    for (const ix of inner?.instructions ?? []) {
      if (typeof ix?.programId === "string") candidates.add(ix.programId);
    }
  }

  for (const [programId, dexName] of Object.entries(TRUSTED_DEX_PROGRAM_IDS)) {
    if (candidates.has(programId)) {
      return dexName;
    }
  }
  return null;
}

function parseTokenUiAmount(tb: StreamTokenBalance): { amount: number; decimals: number } {
  const ui = tb.uiTokenAmount;
  if (!ui) return { amount: 0, decimals: 0 };
  const decimals = typeof ui.decimals === "number" ? ui.decimals : 0;
  if (typeof ui.uiAmountString === "string" && ui.uiAmountString.trim() !== "") {
    const parsed = Number(ui.uiAmountString);
    if (Number.isFinite(parsed)) return { amount: parsed, decimals };
  }
  if (typeof ui.uiAmount === "number" && Number.isFinite(ui.uiAmount)) {
    return { amount: ui.uiAmount, decimals };
  }
  if (typeof ui.amount === "string" && ui.amount.trim() !== "") {
    const raw = Number(ui.amount);
    if (Number.isFinite(raw)) {
      return { amount: raw / 10 ** decimals, decimals };
    }
  }
  return { amount: 0, decimals };
}

/**
 * Layer 2 helper: Computes native SOL, USDC, and SPL Token balance deltas (post - pre)
 * strictly owned by `walletAddress`.
 */
export function computeWalletBalanceDelta(
  tx: StreamRawTx,
  walletAddress: string,
  walletIndex: number,
): {
  solDelta: number;
  usdcDelta: number;
  tokenDeltas: Map<string, { delta: number; decimals: number }>;
} {
  const meta = tx.meta;
  const preLamports = meta?.preBalances?.[walletIndex];
  const postLamports = meta?.postBalances?.[walletIndex];
  const solDelta =
    typeof preLamports === "number" && typeof postLamports === "number"
      ? (postLamports - preLamports) / LAMPORTS_PER_SOL
      : 0;

  const tokenTotals = new Map<string, { pre: number; post: number; decimals: number }>();

  const accumulate = (list: StreamTokenBalance[] | null | undefined, field: "pre" | "post") => {
    if (!Array.isArray(list)) return;
    for (const tb of list) {
      if (tb.owner !== walletAddress || !tb.mint || tb.mint === WSOL_MINT) continue;
      const { amount, decimals } = parseTokenUiAmount(tb);
      const entry = tokenTotals.get(tb.mint) ?? { pre: 0, post: 0, decimals };
      entry[field] += amount;
      entry.decimals = decimals || entry.decimals;
      tokenTotals.set(tb.mint, entry);
    }
  };

  accumulate(meta?.preTokenBalances, "pre");
  accumulate(meta?.postTokenBalances, "post");

  let usdcDelta = 0;
  const tokenDeltas = new Map<string, { delta: number; decimals: number }>();
  for (const [mint, totals] of tokenTotals.entries()) {
    const delta = totals.post - totals.pre;
    if (delta === 0) continue;
    if (mint === USDC_MINT) {
      usdcDelta = delta;
    } else {
      tokenDeltas.set(mint, { delta, decimals: totals.decimals });
    }
  }

  return { solDelta, usdcDelta, tokenDeltas };
}

/**
 * 3-Layer Pure Swap Filter:
 * - Layer 1: `meta.err === null` AND `walletAddress` is an explicit signer (`signer === true`).
 * - Layer 2: Pre/post SOL (>= 0.1 SOL) or USDC (>= 10 USDC) + opposite token balance movement.
 * - Layer 3: Verified Solana DEX Program ID interaction (Jupiter, Raydium, Pump.fun, Meteora, Orca).
 */
export function evaluatePureSwap(tx: StreamRawTx, walletAddress: string): PureSwapEvent | null {
  // Layer 1: Must succeed and wallet must be a signer
  if (!tx.meta || tx.meta.err !== null) {
    return null;
  }

  const signature = getTxSignature(tx);
  if (!signature) return null;

  const signerIndex = findWalletSignerIndex(tx, walletAddress);
  if (signerIndex < 0) {
    return null;
  }

  // Layer 3: Must interact with a trusted DEX Program ID
  const dexName = detectTrustedDexProgram(tx);
  if (!dexName) {
    return null;
  }

  // Layer 2: Compute post - pre strictly for walletAddress & enforce threshold
  const { solDelta, usdcDelta, tokenDeltas } = computeWalletBalanceDelta(
    tx,
    walletAddress,
    signerIndex,
  );
  if (tokenDeltas.size === 0) {
    return null;
  }

  let quoteAsset: SwapQuoteAsset | null = null;
  let quoteDelta = 0;

  if (Math.abs(solDelta) >= MIN_SOL_SWAP_THRESHOLD) {
    quoteAsset = "SOL";
    quoteDelta = solDelta;
  } else if (Math.abs(usdcDelta) >= MIN_USDC_SWAP_THRESHOLD) {
    quoteAsset = "USDC";
    quoteDelta = usdcDelta;
  }

  if (!quoteAsset) {
    return null;
  }

  // BUY: Quote dropped >= threshold AND non-quote SPL token delta > 0
  if (quoteDelta < 0) {
    let bestMint: string | null = null;
    let bestDelta = 0;
    let bestDecimals = 0;
    for (const [mint, info] of tokenDeltas.entries()) {
      if (info.delta > bestDelta) {
        bestMint = mint;
        bestDelta = info.delta;
        bestDecimals = info.decimals;
      }
    }
    if (bestMint && bestDelta > 0) {
      return {
        signature,
        walletAddress,
        side: "BUY",
        quoteAsset,
        quoteDelta,
        tokenMint: bestMint,
        tokenDelta: bestDelta,
        tokenDecimals: bestDecimals,
        dexName,
        slot: typeof tx.slot === "number" ? tx.slot : null,
        blockTime: typeof tx.blockTime === "number" ? tx.blockTime : null,
      };
    }
  }

  // SELL: Quote gained >= threshold AND non-quote SPL token delta < 0
  if (quoteDelta > 0) {
    let bestMint: string | null = null;
    let bestDelta = 0;
    let bestDecimals = 0;
    for (const [mint, info] of tokenDeltas.entries()) {
      if (info.delta < bestDelta) {
        bestMint = mint;
        bestDelta = info.delta;
        bestDecimals = info.decimals;
      }
    }
    if (bestMint && bestDelta < 0) {
      return {
        signature,
        walletAddress,
        side: "SELL",
        quoteAsset,
        quoteDelta,
        tokenMint: bestMint,
        tokenDelta: bestDelta,
        tokenDecimals: bestDecimals,
        dexName,
        slot: typeof tx.slot === "number" ? tx.slot : null,
        blockTime: typeof tx.blockTime === "number" ? tx.blockTime : null,
      };
    }
  }

  return null;
}

type PendingGroupState = {
  alert: GroupedSwapAlert;
  timer: ReturnType<typeof setTimeout>;
  promise: Promise<void>;
  resolvePromise: () => void;
};

/**
 * Layer 4: Signature deduplication + 2-second DCA debouncing buffer keyed by
 * `(walletAddress, side, tokenMint)`.
 */
export class PureSwapDebouncer {
  private readonly seenSignatures = new Set<string>();
  private readonly pendingGroups = new Map<string, PendingGroupState>();
  private readonly debounceMs: number;

  constructor(debounceMs: number = SWAP_DEBOUNCE_MS) {
    this.debounceMs = debounceMs;
  }

  claimSignature(walletAddress: string, signature: string): boolean {
    const key = `${walletAddress}:${signature}`;
    if (this.seenSignatures.has(key)) return false;

    if (this.seenSignatures.size >= MAX_SEEN_SIGNATURES) {
      const oldest = this.seenSignatures.values().next().value;
      if (oldest) this.seenSignatures.delete(oldest);
    }
    this.seenSignatures.add(key);
    return true;
  }

  enqueue(
    wallet: TrackedWalletMatch,
    swap: PureSwapEvent,
    onFlush: (grouped: GroupedSwapAlert) => Promise<void> | void,
  ): Promise<void> {
    const groupKey = `${swap.walletAddress}:${swap.side}:${swap.tokenMint}:${swap.quoteAsset}`;
    const existing = this.pendingGroups.get(groupKey);

    if (existing) {
      clearTimeout(existing.timer);
      existing.alert.totalQuoteDelta += swap.quoteDelta;
      existing.alert.totalTokenDelta += swap.tokenDelta;
      existing.alert.txCount += 1;
      existing.alert.signatures.push(swap.signature);
      existing.alert.latestSignature = swap.signature;

      existing.timer = setTimeout(() => {
        void this.flushKey(groupKey, onFlush);
      }, this.debounceMs);
      if (typeof existing.timer.unref === "function") {
        existing.timer.unref();
      }
      return existing.promise;
    }

    let resolvePromise!: () => void;
    const promise = new Promise<void>((resolve) => {
      resolvePromise = resolve;
    });

    const alert: GroupedSwapAlert = {
      walletId: wallet.id,
      userId: wallet.user_id,
      walletAddress: wallet.address,
      walletLabel: wallet.label,
      side: swap.side,
      quoteAsset: swap.quoteAsset,
      totalQuoteDelta: swap.quoteDelta,
      tokenMint: swap.tokenMint,
      totalTokenDelta: swap.tokenDelta,
      tokenDecimals: swap.tokenDecimals,
      dexName: swap.dexName,
      txCount: 1,
      signatures: [swap.signature],
      latestSignature: swap.signature,
    };

    const timer = setTimeout(() => {
      void this.flushKey(groupKey, onFlush);
    }, this.debounceMs);
    if (typeof timer.unref === "function") {
      timer.unref();
    }

    this.pendingGroups.set(groupKey, {
      alert,
      timer,
      promise,
      resolvePromise,
    });

    return promise;
  }

  private async flushKey(
    groupKey: string,
    onFlush: (grouped: GroupedSwapAlert) => Promise<void> | void,
  ): Promise<void> {
    const entry = this.pendingGroups.get(groupKey);
    if (!entry) return;
    this.pendingGroups.delete(groupKey);
    clearTimeout(entry.timer);

    try {
      await onFlush(entry.alert);
    } catch (error) {
      console.error("PureSwapDebouncer:flushError", error);
    } finally {
      entry.resolvePromise();
    }
  }

  getPendingCount(): number {
    return this.pendingGroups.size;
  }

  clear(): void {
    for (const entry of this.pendingGroups.values()) {
      clearTimeout(entry.timer);
      entry.resolvePromise();
    }
    this.pendingGroups.clear();
    this.seenSignatures.clear();
  }
}

const defaultSwapDebouncer = new PureSwapDebouncer(SWAP_DEBOUNCE_MS);

/**
 * Observation Mesh publisher for Streams-first activity.
 *
 * A swap delivered by QuickNode Streams has already been paid for; publishing
 * its normalized fact means every later watcher of the same address can be
 * served without an RPC `getTransaction`. The publisher never throws: a missing
 * migration degrades to a no-op and must not affect alert delivery.
 */
const observationMesh = createObservationMeshServices({
  client: supabaseAdmin as never,
});

function escapeTelegramHtml(raw: string): string {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * BUY-only consensus line: how many KOL / tracked wallets bought this token
 * recently. SELL alerts never show it.
 */
function formatBuyerConsensusLine(
  grouped: GroupedSwapAlert,
  consensus: TokenBuyerConsensus | null | undefined,
): string | null {
  if (!consensus || grouped.side !== "BUY") return null;
  const hours = consensus.windowHours;
  if (consensus.kolBuyers > 0) {
    const walletPart =
      consensus.walletBuyers > 0 ? ` · ${consensus.walletBuyers} tracked wallets` : "";
    return `<b>👥 KOL buyers:</b> ${consensus.kolBuyers}${walletPart} (${hours}h)`;
  }
  if (consensus.walletBuyers > 0) {
    return `<b>👥 ${consensus.walletBuyers} tracked wallets bought</b> (${hours}h)`;
  }
  return null;
}

export type PureSwapAlertExtras = {
  /** Multi-wallet confluence burst for this mint (BUY alerts only). */
  confluence?: AlertConfluenceBurst | null;
  /** Wallet Intelligence for the alerting wallet. */
  walletIntel?: AlertWalletIntel | null;
  /** USD value of the quote leg; >= $1,000 escalates to the whale headline. */
  valueUsd?: number | null;
  /** Reported market cap / FDV in USD; `n/a` is printed when unknown. */
  tokenMarketCapUsd?: number | null;
  /** Bot @username for the viral watermark; defaults to the production bot. */
  botUsername?: string | null;
  /** Verified on-chain mint safety for the 🛡 line. */
  tokenSafety?: FormattableTokenSafety | null;
};

export function formatPureSwapTelegramAlert(
  grouped: GroupedSwapAlert,
  buyerConsensus?: TokenBuyerConsensus | null,
  extras: PureSwapAlertExtras = {},
): string {
  const isBuy = grouped.side === "BUY";
  const whaleLabel = formatAlertActionLabel(isBuy ? "buy" : "sell", extras.valueUsd ?? null);
  const badge = whaleLabel.startsWith("🐳")
    ? `${whaleLabel} <b>SWAP · ${escapeTelegramHtml(grouped.dexName)}</b>`
    : isBuy
      ? `🟢 <b>BUY SWAP · ${grouped.dexName}</b>`
      : `🔴 <b>SELL SWAP · ${grouped.dexName}</b>`;
  const cleanLabel = grouped.walletLabel?.trim();
  const walletTitle = cleanLabel
    ? `${escapeTelegramHtml(cleanLabel)} (<code>${shortAddress(grouped.walletAddress, 4)}</code>)`
    : `<code>${shortAddress(grouped.walletAddress, 4)}</code>`;
  const quoteDecimals = grouped.quoteAsset === "USDC" ? 2 : 4;
  const quoteSign = grouped.totalQuoteDelta >= 0 ? "+" : "";
  const tokenSign = grouped.totalTokenDelta >= 0 ? "+" : "";
  const formattedTokenAmount = Math.abs(grouped.totalTokenDelta).toLocaleString("en-US", {
    maximumFractionDigits: 4,
  });
  const groupTag = grouped.txCount > 1 ? ` <i>(${grouped.txCount} txs grouped)</i>` : "";
  const consensusLine = formatBuyerConsensusLine(grouped, buyerConsensus);
  const confluenceLine = isBuy ? formatConfluenceLine(extras.confluence ?? null) : null;
  // The shareable card headline sits above the badge, only for BUY bursts.
  const confluenceHeadline = isBuy ? formatConfluenceHeadline(extras.confluence ?? null) : null;
  const safetyLine = formatTokenSafetyLine(extras.tokenSafety ?? null);
  const freshLine = formatFreshWalletLine(extras.walletIntel?.fresh ?? null);
  const intelLine = formatWalletIntelLine(extras.walletIntel ?? null);
  // Conviction is computed only for SOL-quoted buys; a USDC leg cannot be
  // compared with the wallet's SOL-denominated 30D average.
  const convictionLine =
    isBuy && grouped.quoteAsset === "SOL"
      ? formatConvictionLine(
          computeBuyConviction({
            buySol: Math.abs(grouped.totalQuoteDelta),
            mint: grouped.tokenMint,
            baseline: extras.walletIntel?.baseline ?? null,
          }),
        )
      : null;

  const marketCapText = formatCompactUsd(extras.tokenMarketCapUsd ?? null);

  return [
    ...(confluenceHeadline ? [confluenceHeadline] : []),
    `${badge}${groupTag}`,
    ...(confluenceLine ? [confluenceLine] : []),
    "",
    `<b>Wallet:</b> ${walletTitle}`,
    `<b>Token:</b> <code>${grouped.tokenMint}</code>`,
    `<b>MC:</b> <code>${marketCapText ?? "n/a"}</code>`,
    `<b>${grouped.quoteAsset} Delta:</b> <code>${quoteSign}${grouped.totalQuoteDelta.toFixed(quoteDecimals)} ${grouped.quoteAsset}</code>`,
    `<b>Token Delta:</b> <code>${tokenSign}${grouped.totalTokenDelta >= 0 ? formattedTokenAmount : `-${formattedTokenAmount}`}</code>`,
    ...(safetyLine ? [safetyLine] : []),
    ...(consensusLine ? [consensusLine] : []),
    ...(freshLine ? [freshLine] : []),
    ...(intelLine ? [intelLine] : []),
    ...(convictionLine ? [convictionLine] : []),
    "",
    // No raw explorer URLs in the body: the inline keyboard already carries
    // "Solscan Tx" and "DexScreener", and a pasted link wraps on a phone and
    // pushes the next alert off screen.
    formatTelegramWatermark(extras.botUsername ?? null),
  ].join("\n");
}

/** One line appended when a DCA/split leg is folded into the previous alert. */
export function formatPureSwapAddendum(
  grouped: GroupedSwapAlert,
  valueUsd: number | null = null,
): string {
  const label = formatAlertActionLabel(grouped.side === "BUY" ? "buy" : "sell", valueUsd);
  const decimals = grouped.quoteAsset === "USDC" ? 2 : 4;
  const amount = Math.abs(grouped.totalQuoteDelta).toFixed(decimals);
  return `➕ <b>${label}</b> <code>${amount} ${grouped.quoteAsset}</code> · ${escapeTelegramHtml(grouped.dexName)}`;
}

async function dispatchGroupedSwapToTelegram(grouped: GroupedSwapAlert): Promise<void> {
  const botToken = readBotTokenFromEnv();
  if (!botToken) {
    console.warn("quicknode-stream:missing_bot_token");
    return;
  }

  const outboxDb = createSupabaseOutboxDb(supabaseAdmin);
  let { chatId, error } = await outboxDb.getUserLinkedChat(grouped.userId);

  if (!chatId && grouped.walletAddress) {
    try {
      const { formatWalletUuid } = await import("./wallet-id.server");
      const fallbackUuid = formatWalletUuid(grouped.walletAddress);
      if (fallbackUuid) {
        const fallback = await outboxDb.getUserLinkedChat(fallbackUuid);
        if (fallback.chatId) {
          chatId = fallback.chatId;
          error = null;
        }
      }
    } catch {
      // ignore
    }
  }

  if (!chatId) {
    try {
      const { data: firstLink } = await supabaseAdmin
        .from("telegram_links")
        .select("chat_id")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (firstLink?.chat_id) {
        chatId = firstLink.chat_id;
        error = null;
      }
    } catch {
      // ignore
    }
  }

  if (error || !chatId) {
    console.warn("quicknode-stream:no_linked_chat", grouped.userId, grouped.walletAddress);
    return;
  }

  // Load the preference row once; both the legacy SOL floor and the new
  // signal filters read from it.
  const alertPrefs =
    typeof outboxDb.getUserAlertPreferences === "function"
      ? await outboxDb.getUserAlertPreferences(grouped.userId).catch(() => null)
      : null;
  if (
    alertPrefs &&
    grouped.quoteAsset === "SOL" &&
    alertPrefs.minSolThreshold > 0 &&
    Math.abs(grouped.totalQuoteDelta) < alertPrefs.minSolThreshold
  ) {
    return;
  }

  // Tier gate — identical table to the outbox path: Free receives no Wallet
  // Intel, Starter receives no confluence banner, and the conviction baseline is
  // Pro-only. Fails closed to Free features.
  const planFeatures = await resolveUserPlanFeatures(grouped.userId).catch(
    () => FREE_PLAN_FEATURES,
  );
  const effectiveFilters = alertPrefs
    ? resolveEffectiveAlertFilters(alertPrefs, planFeatures)
    : null;
  const filterState = alertPrefs
    ? await loadTelegramAlertFilterState(supabaseAdmin, grouped.userId, grouped.walletAddress)
    : EMPTY_ALERT_FILTER_STATE;

  // Market data powers the USD value, the market-cap line, the market-cap band
  // and the whale headline. It is fetched for every delivery, not only when
  // deep filters are configured: the card must always show MC (or `n/a`), and a
  // missing USD value would silently downgrade the whale headline.
  const marketPromise = (async (): Promise<{
    tokenMarket: { marketCapUsd?: number | null } | undefined;
    solPriceUsd: number | null;
  }> => {
    try {
      const { resolveTokenMarketSnapshots } = await import("./token-intelligence.server");
      const snapshots = await resolveTokenMarketSnapshots([grouped.tokenMint, WSOL_MINT]);
      return {
        tokenMarket: snapshots[grouped.tokenMint],
        solPriceUsd: snapshots[WSOL_MINT]?.priceUsd ?? null,
      };
    } catch {
      // Leave the USD value unknown.
      return { tokenMarket: undefined, solPriceUsd: null };
    }
  })();

  // Multi-wallet confluence + wallet intelligence are fail-open: a cold cache or
  // an absent migration yields null and the alert prints exactly as before.
  const confluencePromise =
    grouped.side === "BUY" && planFeatures.confluence
      ? getTrackedWalletBurst(grouped.tokenMint, {
          userId: grouped.userId,
          ...(effectiveFilters?.confluenceOnly
            ? { windowSeconds: CONFLUENCE_ONLY_WINDOW_SECONDS }
            : {}),
        }).catch(() => null)
      : Promise.resolve(null);
  const walletIntelPromise = planFeatures.walletIntel
    ? getWalletAlertIntel(grouped.walletAddress).catch(() => null)
    : Promise.resolve(null);

  const [marketResult, confluence, walletIntelRaw] = await Promise.all([
    marketPromise,
    confluencePromise,
    walletIntelPromise,
  ]);
  const absQuote = Math.abs(grouped.totalQuoteDelta);
  const valueUsd =
    grouped.quoteAsset === "USDC"
      ? absQuote
      : marketResult.solPriceUsd !== null && Number.isFinite(marketResult.solPriceUsd)
        ? absQuote * marketResult.solPriceUsd
        : null;
  const walletIntel =
    walletIntelRaw && !planFeatures.conviction
      ? { ...walletIntelRaw, baseline: null }
      : walletIntelRaw;

  if (effectiveFilters) {
    const decision = decideAlertDelivery(
      {
        classification: "swap",
        swapDirection: grouped.side === "BUY" ? "buy" : "sell",
        tokenMint: grouped.tokenMint,
        valueUsd,
        solValue: grouped.quoteAsset === "SOL" ? absQuote : null,
        tokenMarketCapUsd: marketResult.tokenMarket?.marketCapUsd ?? null,
        tokenMuted: filterState.mutedMints.has(grouped.tokenMint),
        confluenceWalletCount: confluence?.walletCount ?? null,
      },
      effectiveFilters,
      filterState.walletMinTradeUsd,
    );
    if (!decision.deliver) return;
  }

  // The conviction gate applies to the real-time path too, otherwise a user who
  // configured "only 1.5x+ buys" would still receive every fast stream alert.
  if (
    grouped.side === "BUY" &&
    grouped.quoteAsset === "SOL" &&
    shouldSuppressLowConvictionBuy({
      buySol: Math.abs(grouped.totalQuoteDelta),
      mint: grouped.tokenMint,
      baseline: walletIntel?.baseline,
      minConvictionMultiple: alertPrefs?.minConvictionMultiple,
      alertOnFirstTokenBuy: alertPrefs?.alertOnFirstTokenBuy,
    })
  ) {
    return;
  }

  const { buildTelegramAlertKeyboard } = await import("./telegram-alert");
  const replyMarkup = buildTelegramAlertKeyboard({
    tokenMint: grouped.tokenMint,
    signature: grouped.latestSignature,
    walletAddress: grouped.walletAddress,
  });

  const buyerConsensus =
    grouped.side === "BUY" ? await getTokenBuyerConsensus(grouped.tokenMint) : null;

  // Verified mint safety for the card. Cached by mint for 10 minutes; a failed
  // RPC read omits the line instead of guessing.
  let tokenSafety: FormattableTokenSafety | null = null;
  try {
    const { resolveTokenSafetySnapshots } = await import("./token-intelligence.server");
    const snapshots = await resolveTokenSafetySnapshots([grouped.tokenMint]);
    tokenSafety = snapshots[grouped.tokenMint] ?? null;
  } catch {
    tokenSafety = null;
  }

  const message = formatPureSwapTelegramAlert(grouped, buyerConsensus, {
    confluence,
    walletIntel,
    valueUsd,
    tokenMarketCapUsd: marketResult.tokenMarket?.marketCapUsd ?? null,
    tokenSafety,
    botUsername: process.env["TELEGRAM_BOT_USERNAME"]?.trim() || null,
  });

  const targetConfig = { botToken, chatId, timeoutMs: 8000 };

  // DCA / split-order folding: edit the previous alert for this wallet+token
  // instead of sending another message. Best-effort; failure falls through.
  const coalesceKey =
    effectiveFilters && effectiveFilters.dcaCooldownSeconds > 0
      ? alertCoalesceKey({
          userId: grouped.userId,
          walletAddress: grouped.walletAddress,
          tokenMint: grouped.tokenMint,
          side: grouped.side === "BUY" ? "buy" : "sell",
        })
      : null;
  if (coalesceKey) {
    const prior = await readCoalescedAlert(
      supabaseAdmin,
      coalesceKey,
      effectiveFilters!.dcaCooldownSeconds,
    ).catch(() => null);
    if (prior) {
      const addendum = formatPureSwapAddendum(grouped, valueUsd);
      const nextText = buildCoalescedAlertText(prior, addendum);
      if (nextText) {
        const editRes = await editTelegramMessageText(
          nextText,
          targetConfig,
          prior.messageId,
          fetch,
          {
            parse_mode: "HTML",
            disable_web_page_preview: true,
          },
        );
        if (editRes.ok) {
          await writeCoalescedAlert(supabaseAdmin, coalesceKey, prior.messageId, nextText);
          return;
        }
      }
    }
  }

  const sendResult = await sendTelegramMessage(message, targetConfig, fetch, {
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: replyMarkup,
  });
  if (sendResult.ok && sendResult.messageId && coalesceKey) {
    await writeCoalescedAlert(supabaseAdmin, coalesceKey, sendResult.messageId, message).catch(
      () => {},
    );
  }

  // Group mode mirror for the live WSS path. Best-effort and only after the
  // private alert succeeded, so a group failure can never duplicate or drop it.
  if (sendResult.ok) {
    try {
      await mirrorTelegramAlertToGroups({
        userId: grouped.userId,
        text: message,
        valueUsd,
        replyMarkup,
        parseMode: "HTML",
        botToken,
      });
    } catch {
      // Group mirroring is not part of the private delivery contract.
    }
  }
}

export async function handleQuickNodeStreamRequest(
  request: Request,
  ctx?: ExecutionContextLike,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), {
      status: 405,
      headers: { "content-type": "application/json" },
    });
  }

  const configuredSecret = process.env["QUICKNODE_STREAM_SECRET"]?.trim();
  const rawBody = await request.text();

  if (configuredSecret) {
    if (!verifyQuickNodeStreamAuth(request, rawBody, configuredSecret)) {
      return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }
  }

  let payload: unknown;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }

  const transactions = extractStreamTransactions(payload);
  if (transactions.length === 0) {
    return new Response(
      JSON.stringify({ ok: true, processed: 0, swapsMatched: 0, inserted: 0, debounced: 0 }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }

  const successfulTxs: Array<{ tx: StreamRawTx; signers: string[] }> = [];
  const allSignerAddresses = new Set<string>();

  for (const tx of transactions) {
    if (!tx.meta || tx.meta.err !== null) continue;
    const signers = extractSignerAddresses(tx);
    if (signers.length === 0) continue;
    successfulTxs.push({ tx, signers });
    for (const signer of signers) allSignerAddresses.add(signer);
  }

  if (allSignerAddresses.size === 0) {
    return new Response(
      JSON.stringify({
        ok: true,
        processed: transactions.length,
        swapsMatched: 0,
        inserted: 0,
        debounced: 0,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }

  const { data: matchedWallets, error: walletErr } = await supabaseAdmin
    .from("tracked_wallets")
    .select("id, user_id, address, label")
    .in("address", [...allSignerAddresses])
    .eq("is_paused", false);

  if (walletErr) {
    console.error("quicknode-stream:tracked_wallets_query", walletErr);
    return new Response(JSON.stringify({ ok: false, error: "Database query failed" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }

  const walletsByAddress = new Map<string, TrackedWalletMatch[]>();
  for (const w of (matchedWallets ?? []) as TrackedWalletMatch[]) {
    const list = walletsByAddress.get(w.address) ?? [];
    list.push(w);
    walletsByAddress.set(w.address, list);
  }

  if (walletsByAddress.size === 0) {
    return new Response(
      JSON.stringify({
        ok: true,
        processed: transactions.length,
        swapsMatched: 0,
        inserted: 0,
        debounced: 0,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }

  let swapsMatched = 0;
  let totalInserted = 0;
  let debouncedCount = 0;

  for (const { tx, signers } of successfulTxs) {
    for (const signerAddr of signers) {
      const targets = walletsByAddress.get(signerAddr);
      if (!targets) continue;

      const swap = evaluatePureSwap(tx, signerAddr);
      if (!swap) continue;

      for (const wallet of targets) {
        if (!defaultSwapDebouncer.claimSignature(wallet.address, swap.signature)) {
          continue;
        }

        swapsMatched++;

        const info: SignatureInfo = {
          signature: swap.signature,
          slot: swap.slot ?? undefined,
          blockTime: swap.blockTime,
          err: null,
        };
        const normalized = normalizeActivity(info, tx, wallet.address);

        if (normalized) {
          const rowToInsert = {
            wallet_id: wallet.id,
            address: wallet.address,
            signature: normalized.signature,
            slot: normalized.slot,
            block_time: normalized.block_time,
            status: normalized.status,
            fee_lamports: normalized.fee_lamports,
            classification: "swap",
            token_deltas: normalized.intelligence
              ? { deltas: normalized.token_deltas, intelligence: normalized.intelligence }
              : normalized.token_deltas,
            source_host: "quicknode-stream",
          };

          try {
            const { data: insertedRows } = await supabaseAdmin
              .from(ACTIVITY_TABLE)
              .upsert(rowToInsert as never, {
                onConflict: "wallet_id,signature",
                ignoreDuplicates: true,
              })
              .select("id");
            if (insertedRows && insertedRows.length > 0) {
              totalInserted++;
            }
          } catch {
            // Keep dispatching even if local DB activity write was already cached
          }

          // Publish the same normalized fact to the shared Observation Mesh.
          // Best effort: a missing migration is a no-op and never blocks alerts.
          await observationMesh
            .recordObservations([
              observationFromNormalized(wallet.address, "quicknode-stream", normalized),
            ])
            .catch(() => undefined);
        }

        debouncedCount++;

        // On serverless (Vercel) without execution context, dispatch immediately and await
        // so the serverless function does not freeze before Telegram receives the message.
        if (ctx?.waitUntil) {
          const flushPromise = defaultSwapDebouncer.enqueue(
            wallet,
            swap,
            dispatchGroupedSwapToTelegram,
          );
          ctx.waitUntil(flushPromise);
        } else {
          try {
            const alertItem: GroupedSwapAlert = {
              walletId: wallet.id,
              userId: wallet.user_id,
              walletAddress: wallet.address,
              walletLabel: wallet.label,
              side: swap.side,
              quoteAsset: swap.quoteAsset,
              totalQuoteDelta: swap.quoteDelta,
              tokenMint: swap.tokenMint,
              totalTokenDelta: swap.tokenDelta,
              tokenDecimals: swap.tokenDecimals,
              dexName: swap.dexName,
              txCount: 1,
              signatures: [swap.signature],
              latestSignature: swap.signature,
            };
            await dispatchGroupedSwapToTelegram(alertItem);
          } catch (dispatchErr) {
            console.error("quicknode-stream:dispatch_error", dispatchErr);
          }
        }
      }
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      processed: transactions.length,
      swapsMatched,
      inserted: totalInserted,
      debounced: debouncedCount,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}
