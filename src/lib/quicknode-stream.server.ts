/**
 * QuickNode Streams Webhook Handler for 24/7 Sub-Second Solana Alerts.
 *
 * Receives push notifications from QuickNode Streams (Solana Mainnet blocks/txs),
 * verifies authenticity via HMAC-SHA256 (`x-qn-signature` + `x-qn-nonce` + `x-qn-timestamp`)
 * or shared bearer/header secret, matches involved addresses against `tracked_wallets`,
 * persists new activity idempotently, and dispatches instant Telegram alerts.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ACTIVITY_TABLE } from "./activity.functions";
import { normalizeActivity } from "./solana-activity";
import type { RawTransaction, SignatureInfo } from "./solana-rpc.server";
import {
  createSupabaseOutboxDb,
  processOutboxAlerts,
  readBotTokenFromEnv,
} from "./telegram-outbox.server";
import { sendTelegramMessage } from "./telegram.server";

export const QUICKNODE_STREAM_WEBHOOK_PATH = "/api/webhooks/quicknode-stream";

type StreamAccountKey = string | { pubkey?: string | null } | null | undefined;

type StreamRawTx = RawTransaction & {
  signature?: string;
  signatures?: string[];
  transaction?: {
    signatures?: string[];
    message?: {
      accountKeys?: StreamAccountKey[];
      staticAccountKeys?: StreamAccountKey[];
    };
  };
  meta?: RawTransaction["meta"] & {
    loadedAddresses?: {
      writable?: string[];
      readonly?: string[];
    };
  };
};

type TrackedWalletMatch = {
  id: string;
  user_id: string;
  address: string;
  label: string | null;
};

function safeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verifies incoming QuickNode Stream webhook requests using either:
 * 1. QuickNode HMAC signature headers (`x-qn-nonce`, `x-qn-timestamp`, `x-qn-signature`)
 * 2. Shared secret via `x-quicknode-secret` or `Authorization: Bearer <secret>`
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
 * Extracts normalized transaction entries from any QuickNode Streams Solana payload shape:
 * - Array of transactions
 * - Array of blocks containing `{ transactions: [...] }`
 * - Wrapper object `{ data: [...] }` or `{ transactions: [...] }`
 * - Single transaction object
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

/**
 * Collects all Solana account addresses touched by a stream transaction.
 */
export function extractInvolvedAddresses(tx: StreamRawTx): string[] {
  const addresses = new Set<string>();
  const addKey = (k: StreamAccountKey): void => {
    if (typeof k === "string" && k.length >= 32) {
      addresses.add(k);
    } else if (k && typeof k === "object" && typeof k.pubkey === "string" && k.pubkey.length >= 32) {
      addresses.add(k.pubkey);
    }
  };

  for (const k of tx.transaction?.message?.accountKeys ?? []) addKey(k);
  for (const k of tx.transaction?.message?.staticAccountKeys ?? []) addKey(k);
  for (const k of tx.meta?.loadedAddresses?.writable ?? []) addKey(k);
  for (const k of tx.meta?.loadedAddresses?.readonly ?? []) addKey(k);

  return [...addresses];
}

export async function handleQuickNodeStreamRequest(request: Request): Promise<Response> {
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
    return new Response(JSON.stringify({ ok: true, processed: 0, inserted: 0, alertsSent: 0 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // Gather all unique addresses across the batch so we only query tracked_wallets once.
  const allAddresses = new Set<string>();
  for (const tx of transactions) {
    for (const addr of extractInvolvedAddresses(tx)) {
      allAddresses.add(addr);
    }
  }

  if (allAddresses.size === 0) {
    return new Response(
      JSON.stringify({ ok: true, processed: transactions.length, inserted: 0, alertsSent: 0 }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }

  const { data: matchedWallets, error: walletErr } = await supabaseAdmin
    .from("tracked_wallets")
    .select("id, user_id, address, label")
    .in("address", [...allAddresses])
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
      JSON.stringify({ ok: true, processed: transactions.length, inserted: 0, alertsSent: 0 }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }

  let totalInserted = 0;
  let totalAlertsSent = 0;
  const outboxDb = createSupabaseOutboxDb(supabaseAdmin);
  const botToken = readBotTokenFromEnv();

  for (const tx of transactions) {
    const signature = getTxSignature(tx);
    if (!signature) continue;

    const txAddresses = extractInvolvedAddresses(tx);
    const info: SignatureInfo = {
      signature,
      slot: typeof tx.slot === "number" ? tx.slot : undefined,
      blockTime: typeof tx.blockTime === "number" ? tx.blockTime : null,
      err: tx.meta?.err ?? null,
    };

    for (const addr of txAddresses) {
      const targets = walletsByAddress.get(addr);
      if (!targets) continue;

      for (const wallet of targets) {
        const normalized = normalizeActivity(info, tx, wallet.address);
        if (!normalized) continue;

        const rowToInsert = {
          wallet_id: wallet.id,
          address: wallet.address,
          signature: normalized.signature,
          slot: normalized.slot,
          block_time: normalized.block_time,
          status: normalized.status,
          fee_lamports: normalized.fee_lamports,
          classification: normalized.classification,
          token_deltas: normalized.intelligence
            ? { deltas: normalized.token_deltas, intelligence: normalized.intelligence }
            : normalized.token_deltas,
          source_host: "quicknode-stream",
        };

        const { data: insertedRows, error: insertErr } = await supabaseAdmin
          .from(ACTIVITY_TABLE)
          .upsert(rowToInsert as never, { onConflict: "wallet_id,signature", ignoreDuplicates: true })
          .select("id, created_at");

        if (insertErr || !insertedRows || insertedRows.length === 0) {
          continue;
        }

        totalInserted++;
        const insertedRow = insertedRows[0];
        if (!insertedRow) continue;

        if (botToken) {
          const alertRes = await processOutboxAlerts(
            {
              userId: wallet.user_id,
              walletId: wallet.id,
              walletAddress: wallet.address,
              walletLabel: wallet.label,
              newActivities: [
                {
                  id: insertedRow.id,
                  wallet_id: wallet.id,
                  wallet_address: wallet.address,
                  wallet_label: wallet.label,
                  signature: normalized.signature,
                  status: normalized.status,
                  classification: normalized.classification,
                  token_deltas: normalized.token_deltas,
                  sol_delta_lamports: normalized.intelligence?.sol_delta_lamports ?? null,
                },
              ],
            },
            {
              db: outboxDb,
              sendTelegramMessage,
              readBotToken: () => botToken,
            },
          );
          totalAlertsSent += alertRes.sent;
        }
      }
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      processed: transactions.length,
      inserted: totalInserted,
      alertsSent: totalAlertsSent,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}
