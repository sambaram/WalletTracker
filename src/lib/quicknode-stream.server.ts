/**
 * QuickNode Streams Webhook Handler — Pure Swap Filter (24/7 Sub-Second Alerts).
 *
 * Filtering & Alert Rules:
 * 1. Ignore if `meta.err !== null` or the tracked wallet is NOT a signer.
 * 2. Compute net balance delta (post - pre) strictly for the tracked wallet only
 *    (native SOL via preBalances/postBalances and SPL tokens via owner === wallet).
 * 3. Emit alerts ONLY for genuine Swaps above 0.05 SOL:
 *    - BUY:  SOL delta < -0.05 SOL AND at least 1 non-WSOL SPL token delta > 0
 *    - SELL: SOL delta > +0.05 SOL AND at least 1 non-WSOL SPL token delta < 0
 *    Transfers, 0.002 SOL rent reclaims, and spam/dust airdrops are ignored.
 * 4. Deduplicate by signature and debounce/group consecutive swaps for the same
 *    (wallet, side, tokenMint) within a 10-second window into a single alert.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ACTIVITY_TABLE } from "./activity.functions";
import { normalizeActivity } from "./solana-activity";
import { shortAddress } from "./solana";
import type { RawTransaction, SignatureInfo } from "./solana-rpc.server";
import { createSupabaseOutboxDb, readBotTokenFromEnv } from "./telegram-outbox.server";
import { sendTelegramMessage } from "./telegram.server";

export const QUICKNODE_STREAM_WEBHOOK_PATH = "/api/webhooks/quicknode-stream";
export const MIN_SOL_SWAP_THRESHOLD = 0.05;
export const SWAP_DEBOUNCE_MS = 10_000;
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
const LAMPORTS_PER_SOL = 1_000_000_000;
const MAX_SEEN_SIGNATURES = 5_000;

type StreamAccountKey =
  | string
  | { pubkey?: string | null; signer?: boolean | undefined }
  | null
  | undefined;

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
    };
  };
  meta?: (RawTransaction["meta"] & {
    loadedAddresses?: {
      writable?: string[];
      readonly?: string[];
    };
    preTokenBalances?: StreamTokenBalance[] | null;
    postTokenBalances?: StreamTokenBalance[] | null;
  }) | null;
};

export type SwapSide = "BUY" | "SELL";

export type PureSwapEvent = {
  signature: string;
  walletAddress: string;
  side: SwapSide;
  tokenMint: string;
  solDelta: number;
  tokenDelta: number;
  tokenDecimals: number;
  slot: number | null;
  blockTime: number | null;
};

export type GroupedSwapAlert = {
  walletId: string;
  userId: string;
  walletAddress: string;
  walletLabel: string | null;
  side: SwapSide;
  tokenMint: string;
  totalSolDelta: number;
  totalTokenDelta: number;
  tokenDecimals: number;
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
 * Rule 1 helper: Returns the account index if `walletAddress` is an explicit signer
 * of the transaction, or -1 if it is not a signer.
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

    // Raw/unparsed accountKeys array: signers occupy indices [0, numRequiredSignatures).
    const signerCount =
      typeof numRequiredSigners === "number" && numRequiredSigners > 0 ? numRequiredSigners : 1;
    return i < signerCount ? i : -1;
  }

  return -1;
}

/**
 * Collects unique signer addresses present in a stream transaction so we only
 * look up wallets that actually signed the transaction.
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
 * Rule 2 helper: Computes native SOL and SPL Token balance deltas (post - pre)
 * strictly owned by `walletAddress`.
 */
export function computeWalletBalanceDelta(
  tx: StreamRawTx,
  walletAddress: string,
  walletIndex: number,
): {
  solDelta: number;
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

  const tokenDeltas = new Map<string, { delta: number; decimals: number }>();
  for (const [mint, totals] of tokenTotals.entries()) {
    const delta = totals.post - totals.pre;
    if (delta !== 0) {
      tokenDeltas.set(mint, { delta, decimals: totals.decimals });
    }
  }

  return { solDelta, tokenDeltas };
}

/**
 * Rules 1, 2 & 3: Evaluates whether a transaction is a genuine Pure Swap by `walletAddress`.
 * Returns null for failed txs, non-signer mentions, transfers, rent reclaims, and spam/dust.
 */
export function evaluatePureSwap(tx: StreamRawTx, walletAddress: string): PureSwapEvent | null {
  // Rule 1: Must succeed (meta.err === null) and wallet must be a signer
  if (!tx.meta || tx.meta.err !== null) {
    return null;
  }

  const signature = getTxSignature(tx);
  if (!signature) return null;

  const signerIndex = findWalletSignerIndex(tx, walletAddress);
  if (signerIndex < 0) {
    return null;
  }

  // Rule 2: Compute post - pre strictly for walletAddress
  const { solDelta, tokenDeltas } = computeWalletBalanceDelta(tx, walletAddress, signerIndex);
  if (tokenDeltas.size === 0) {
    return null;
  }

  // Rule 3: Pure Swap Filter
  // BUY: solDelta < -0.05 AND at least 1 token delta > 0
  if (solDelta < -MIN_SOL_SWAP_THRESHOLD) {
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
        tokenMint: bestMint,
        solDelta,
        tokenDelta: bestDelta,
        tokenDecimals: bestDecimals,
        slot: typeof tx.slot === "number" ? tx.slot : null,
        blockTime: typeof tx.blockTime === "number" ? tx.blockTime : null,
      };
    }
  }

  // SELL: solDelta > +0.05 AND at least 1 token delta < 0
  if (solDelta > MIN_SOL_SWAP_THRESHOLD) {
    let bestMint: string | null = null;
    let bestDelta = 0; // most negative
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
        tokenMint: bestMint,
        solDelta,
        tokenDelta: bestDelta,
        tokenDecimals: bestDecimals,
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
 * Rule 4: Deduplicates signatures and debounces/groups consecutive swaps for the
 * same (walletAddress, side, tokenMint) over a 10-second window.
 */
export class PureSwapDebouncer {
  private readonly seenSignatures = new Set<string>();
  private readonly pendingGroups = new Map<string, PendingGroupState>();
  private readonly debounceMs: number;

  constructor(debounceMs: number = SWAP_DEBOUNCE_MS) {
    this.debounceMs = debounceMs;
  }

  /** Marks signature as seen; returns false if it was already processed. */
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

  /**
   * Enqueues a verified Pure Swap and schedules/resets a 10-second debounce timer.
   * Returns the Promise representing the eventual flush (safe to pass to ctx.waitUntil).
   */
  enqueue(
    wallet: TrackedWalletMatch,
    swap: PureSwapEvent,
    onFlush: (grouped: GroupedSwapAlert) => Promise<void> | void,
  ): Promise<void> {
    const groupKey = `${swap.walletAddress}:${swap.side}:${swap.tokenMint}`;
    const existing = this.pendingGroups.get(groupKey);

    if (existing) {
      clearTimeout(existing.timer);
      existing.alert.totalSolDelta += swap.solDelta;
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
      tokenMint: swap.tokenMint,
      totalSolDelta: swap.solDelta,
      totalTokenDelta: swap.tokenDelta,
      tokenDecimals: swap.tokenDecimals,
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

export function formatPureSwapTelegramAlert(grouped: GroupedSwapAlert): string {
  const isBuy = grouped.side === "BUY";
  const badge = isBuy ? "🟢 <b>BUY SWAP</b>" : "🔴 <b>SELL SWAP</b>";
  const walletTitle = grouped.walletLabel?.trim()
    ? `${grouped.walletLabel.trim()} (<code>${shortAddress(grouped.walletAddress, 4)}</code>)`
    : `<code>${shortAddress(grouped.walletAddress, 4)}</code>`;
  const solSign = grouped.totalSolDelta >= 0 ? "+" : "";
  const tokenSign = grouped.totalTokenDelta >= 0 ? "+" : "";
  const formattedTokenAmount = Math.abs(grouped.totalTokenDelta).toLocaleString("en-US", {
    maximumFractionDigits: 4,
  });
  const groupTag = grouped.txCount > 1 ? ` <i>(${grouped.txCount} txs grouped / 10s)</i>` : "";

  return [
    `${badge}${groupTag}`,
    "",
    `<b>Wallet:</b> ${walletTitle}`,
    `<b>Token:</b> <code>${grouped.tokenMint}</code>`,
    `<b>SOL Delta:</b> <code>${solSign}${grouped.totalSolDelta.toFixed(4)} SOL</code>`,
    `<b>Token Delta:</b> <code>${tokenSign}${grouped.totalTokenDelta >= 0 ? formattedTokenAmount : `-${formattedTokenAmount}`}</code>`,
    "",
    `<a href="https://solscan.io/tx/${grouped.latestSignature}">Solscan Tx</a> · <a href="https://dexscreener.com/solana/${grouped.tokenMint}">DexScreener</a>`,
  ].join("\n");
}

async function dispatchGroupedSwapToTelegram(grouped: GroupedSwapAlert): Promise<void> {
  const botToken = readBotTokenFromEnv();
  if (!botToken) return;

  const outboxDb = createSupabaseOutboxDb(supabaseAdmin);
  const { chatId, error } = await outboxDb.getUserLinkedChat(grouped.userId);
  if (error || !chatId) return;

  const message = formatPureSwapTelegramAlert(grouped);
  await sendTelegramMessage(
    message,
    { botToken, chatId, timeoutMs: 8000 },
    fetch,
    { parse_mode: "HTML", disable_web_page_preview: true },
  );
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

  const secret =
    process.env["QUICKNODE_STREAM_SECRET"]?.trim() || process.env["CRON_SECRET"]?.trim();
  if (!secret) {
    return new Response(JSON.stringify({ ok: false, error: "Stream secret not configured" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }

  const rawBody = await request.text();
  if (!verifyQuickNodeStreamAuth(request, rawBody, secret)) {
    return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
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

  // Collect only successful transactions and their signer addresses before querying DB.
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
        // Rule 4: Deduplicate by (walletAddress, signature)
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

          const { data: insertedRows, error: insertErr } = await supabaseAdmin
            .from(ACTIVITY_TABLE)
            .upsert(rowToInsert as never, { onConflict: "wallet_id,signature", ignoreDuplicates: true })
            .select("id");

          if (insertErr || !insertedRows || insertedRows.length === 0) {
            // Already persisted in DB -> skip duplicate alert
            continue;
          }
          totalInserted++;
        }

        debouncedCount++;
        const flushPromise = defaultSwapDebouncer.enqueue(wallet, swap, dispatchGroupedSwapToTelegram);
        ctx?.waitUntil?.(flushPromise);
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
