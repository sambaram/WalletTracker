/**
 * Server-Sent Events (SSE) live activity stream endpoint handler.
 *
 * Route: GET /api/live-activity?walletId=<uuid>&token=<jwt>
 *
 * Upstream: QuickNode WebSocket logsSubscribe (mentions: [walletAddress])
 * Downstream: Authenticated client SSE stream
 *
 * Ensures:
 * - User is authenticated and strictly owns the requested walletId (multi-tenant safety).
 * - QuickNode credentials are never leaked to the client.
 * - Transactions are processed, persisted, and enriched before delivery.
 * - Upstream WebSocket subscription is closed immediately when the client disconnects.
 */

import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { readRpcConfig, type RpcConfig } from "./solana-rpc.server";
import { subscribeWalletLogs, type SubscriptionHandle } from "./quicknode-wss.server";
import { processLiveNotification } from "./live-activity.server";
import { redeemStreamTicket } from "./stream-ticket.server";
import { isValidSolanaAddress } from "./solana";

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return async (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    if (isNewSupabaseApiKey(supabaseKey) && headers.get("Authorization") === `Bearer ${supabaseKey}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", supabaseKey);
    let signal = init?.signal;
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      const timeoutSignal = AbortSignal.timeout(8_000);
      signal =
        signal && typeof AbortSignal.any === "function"
          ? AbortSignal.any([signal, timeoutSignal])
          : signal ?? timeoutSignal;
    }
    try {
      return await fetch(input, { ...init, headers, ...(signal ? { signal } : {}) });
    } catch (err: any) {
      const cause = err?.cause;
      console.error(
        "[Supabase Stream Fetch Error]",
        err?.name || "Error",
        err?.message || String(err),
        cause ? `cause=${cause?.code || cause?.name || ""} ${cause?.message || String(cause)}` : "",
      );
      throw err;
    }
  };
}

/**
 * Validates request authentication and wallet ownership.
 *
 * Accepts EITHER:
 *  - `Authorization: Bearer <jwt>` header (preferred; used by fetch-based clients), or
 *  - `?ticket=<opaque ticket>` query parameter (used by EventSource, which cannot
 *    set headers).
 *
 * A raw session JWT in the query string is REJECTED. Putting a bearer token in a
 * URL leaks it into proxy/CDN access logs, browser history and Referer headers.
 * See stream-ticket.server.ts for the ticket design.
 */
async function authenticateRequestAndWallet(
  request: Request,
  url: URL,
): Promise<{ ok: true; userId: string; wallet: { id: string; address: string; checkpoint_signature: string | null; label?: string | null } } | { ok: false; status: number; error: string }> {
  const authHeader = request.headers.get("authorization");
  const queryToken = url.searchParams.get("token");
  const queryTicket = url.searchParams.get("ticket");

  // SECURITY: refuse a bare JWT supplied via the URL. Only an opaque ticket is
  // accepted there. This makes the old leaky call pattern fail loudly instead of
  // silently continuing to work.
  const walletId = url.searchParams.get("walletId")?.trim();
  if (!walletId) {
    return { ok: false, status: 400, error: "Bad Request: Missing walletId parameter" };
  }

  if (!authHeader && queryToken) {
    return {
      ok: false,
      status: 400,
      error:
        "Bad Request: pass a short-lived ticket via ?ticket=, not a session token. Session tokens must never appear in a URL.",
    };
  }

  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.replace("Bearer ", "").trim()
    : undefined;

  if (!token && !queryTicket) {
    return { ok: false, status: 401, error: "Unauthorized: Missing authentication token" };
  }


  let SUPABASE_URL = process.env["SUPABASE_URL"]?.trim();
  if (SUPABASE_URL && SUPABASE_URL.includes("jlocpfuhffavjrnqirnb")) {
    SUPABASE_URL = "https://zafbemoqtnhtbccubfgu.supabase.co";
  }
  const SUPABASE_PUBLISHABLE_KEY = process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim();
  const legacyServiceRole = process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
  const modernSecret = process.env["SUPABASE_SECRET_KEY"]?.trim();
  const SUPABASE_SECRET_KEY =
    (legacyServiceRole && !isNewSupabaseApiKey(legacyServiceRole) ? legacyServiceRole : undefined) ||
    modernSecret ||
    legacyServiceRole;

  // -------------------------------------------------------------------------
  // Path A: opaque ticket (the EventSource path).
  //
  // The ticket was minted by issueLiveActivityTicket for one specific
  // (userId, walletId). Redeeming it is single-use, so this cannot be replayed.
  //
  // Ticket validation happens BEFORE the Supabase configuration check: an
  // unknown, expired, or wallet-mismatched ticket is a client error (401/403)
  // and must not be masked by a 500 caused by unconfigured server env.
  // -------------------------------------------------------------------------
  if (queryTicket) {
    const binding = redeemStreamTicket(queryTicket);
    if (!binding) {
      return { ok: false, status: 401, error: "Unauthorized: Invalid or expired ticket" };
    }

    // A ticket is bound to one wallet; it must not be reused for another.
    if (binding.walletId !== walletId) {
      return { ok: false, status: 403, error: "Forbidden: Ticket does not match wallet" };
    }

    if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
      return { ok: false, status: 500, error: "Internal Server Error: Supabase is not configured" };
    }

    // Re-verify the wallet and its stored owner with the service-role client, so
    // a revoked or transferred wallet cannot be streamed via an old ticket.
    const adminClient = createClient<Database>(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      global: { fetch: createSupabaseFetch(SUPABASE_SECRET_KEY) },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let { data: wallet, error: walletError } = await adminClient
      .from("tracked_wallets")
      .select("id, address, checkpoint_signature, is_paused, user_id, label")
      .eq("id", walletId)
      .eq("user_id", binding.userId)
      .maybeSingle();

    if (!wallet) {
      const { data: wByAddr } = await adminClient
        .from("tracked_wallets")
        .select("id, address, checkpoint_signature, is_paused, user_id, label")
        .eq("address", walletId)
        .eq("user_id", binding.userId)
        .limit(1)
        .maybeSingle();
      wallet = wByAddr;
    }

    if (!wallet && isValidSolanaAddress(walletId)) {
      const { data: provisioned } = await adminClient
        .from("tracked_wallets")
        .upsert(
          {
            user_id: binding.userId,
            address: walletId,
            label: "Tracked Wallet",
            is_paused: false,
            checkpoint_at: new Date().toISOString(),
          },
          { onConflict: "user_id,address" }
        )
        .select("id, address, checkpoint_signature, is_paused, user_id, label")
        .maybeSingle();
      wallet = provisioned;
    }

    if (!wallet) {
      return { ok: false, status: 403, error: "Forbidden: Wallet not found or access denied" };
    }
    if (wallet.user_id !== binding.userId) {
      return { ok: false, status: 403, error: "Forbidden: Wallet not found or access denied" };
    }
    if (wallet.is_paused) {
      return { ok: false, status: 400, error: "Bad Request: Wallet is paused" };
    }

    const { user_id: _owner, ...walletView } = wallet;
    return { ok: true, userId: binding.userId, wallet: walletView };
  }

  // -------------------------------------------------------------------------
  // Path B: Authorization: Bearer <jwt> header.
  // -------------------------------------------------------------------------
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !SUPABASE_SECRET_KEY) {
    return { ok: false, status: 500, error: "Internal Server Error: Supabase is not configured" };
  }

  // Create user-scoped client to verify token & RLS
  const userClient = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: {
      fetch: createSupabaseFetch(SUPABASE_PUBLISHABLE_KEY),
      headers: { Authorization: `Bearer ${token}` },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });


  const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(token);
  const userId = claimsData?.claims?.sub;

  if (claimsError || !userId) {
    return { ok: false, status: 401, error: "Unauthorized: Invalid token" };
  }

  // Query wallet through RLS to enforce user ownership
  const { data: wallet, error: walletError } = await userClient
    .from("tracked_wallets")
    .select("id, address, checkpoint_signature, is_paused, label")
    .eq("id", walletId)
    .maybeSingle();

  if (walletError || !wallet) {
    return { ok: false, status: 403, error: "Forbidden: Wallet not found or access denied" };
  }

  if (wallet.is_paused) {
    return { ok: false, status: 400, error: "Bad Request: Wallet is paused" };
  }

  return { ok: true, userId, wallet };
}

/**
 * Handles incoming SSE live activity stream requests.
 */
export async function handleLiveActivityStreamRequest(
  request: Request,
  deps: {
    readConfig?: () => RpcConfig | null;
    subscribeLogs?: typeof subscribeWalletLogs;
    processNotification?: typeof processLiveNotification;
  } = {},
): Promise<Response> {
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const url = new URL(request.url);
  const authResult = await authenticateRequestAndWallet(request, url);
  if (!authResult.ok) {
    return new Response(JSON.stringify({ error: authResult.error }), {
      status: authResult.status,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { wallet } = authResult;
  const readConfig = deps.readConfig ?? readRpcConfig;
  const config = readConfig();

  if (!config) {
    return new Response(JSON.stringify({ error: "Solana RPC not configured" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }

  let SUPABASE_URL = process.env["SUPABASE_URL"]!.trim();
  if (SUPABASE_URL.includes("jlocpfuhffavjrnqirnb")) {
    SUPABASE_URL = "https://zafbemoqtnhtbccubfgu.supabase.co";
  }
  const legacyServiceRole = process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
  const modernSecret = process.env["SUPABASE_SECRET_KEY"]?.trim();
  const SUPABASE_SECRET_KEY =
    ((legacyServiceRole && !isNewSupabaseApiKey(legacyServiceRole) ? legacyServiceRole : undefined) ||
      modernSecret ||
      legacyServiceRole)!;
  const adminClient = createClient<Database>(SUPABASE_URL, SUPABASE_SECRET_KEY, {
    global: { fetch: createSupabaseFetch(SUPABASE_SECRET_KEY) },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const subscribeLogs = deps.subscribeLogs ?? subscribeWalletLogs;
  const processNotification = deps.processNotification ?? processLiveNotification;

  const rpcConfig: RpcConfig = config;
  const ownerUserId = authResult.userId;

  let subscription: SubscriptionHandle | null = null;
  let heartbeatTimer: any = null;
  let closed = false;
  let inFlight = 0;
  const pendingNotifications: any[] = [];
  const MAX_CONCURRENT_NOTIFICATIONS = 2;
  const MAX_QUEUED_NOTIFICATIONS = 8;

  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();

      function sendEvent(event: string, data: unknown) {
        if (closed) return;
        try {
          const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        } catch {
          // Stream might be closed
        }
      }

      function sendPing() {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          // Stream might be closed
        }
      }

      function drainNotificationQueue() {
        while (!closed && inFlight < MAX_CONCURRENT_NOTIFICATIONS && pendingNotifications.length > 0) {
          const next = pendingNotifications.shift();
          if (!next) break;
          inFlight += 1;
          Promise.resolve(
            processNotification(
              rpcConfig,
              { ...wallet, user_id: ownerUserId },
              next,
              adminClient,
            ),
          )
            .then((res) => {
              const isTradeOrSigned =
                res.ok &&
                (res.row.classification === "swap" ||
                  Boolean(res.row.token_deltas && res.row.token_deltas.length > 0) ||
                  res.row.is_signer === true ||
                  res.row.involvement === "SIGNER_FEE_PAYER" ||
                  res.row.involvement === "SIGNER_NON_PAYER");
              if (!closed && res.ok && res.row.status !== "failed" && isTradeOrSigned) {
                sendEvent("activity", res.row);
                // Dispatch real-time Telegram alert for newly inserted, wallet-signed transactions
                // (deduped via telegram_alert_deliveries outbox and filtered by shouldSkipTelegramAlert).
                if (res.inserted) {
                  const row = res.row;
                  const isQuoteMint = (mint?: string | null) =>
                    mint === "So11111111111111111111111111111111111111112" ||
                    mint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" ||
                    mint === "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

                  const targetDelta =
                    row.token_deltas?.find(
                      (delta) =>
                        !isQuoteMint(delta.mint) &&
                        !delta.amountDelta.startsWith("-"),
                    ) ??
                    row.token_deltas?.find(
                      (delta) => !isQuoteMint(delta.mint),
                    ) ??
                    row.token_deltas?.[0];

                  const targetMint = targetDelta?.mint ?? null;
                  const tokenAmount =
                    targetDelta?.uiAmountDelta !== null && targetDelta?.uiAmountDelta !== undefined
                      ? Math.abs(targetDelta.uiAmountDelta).toLocaleString(undefined, { maximumFractionDigits: 4 })
                      : null;
                  const tokenAmountUi =
                    targetDelta?.uiAmountDelta !== null && targetDelta?.uiAmountDelta !== undefined
                      ? Math.abs(targetDelta.uiAmountDelta)
                      : null;
                  const solDeltaLamports =
                    row.sol_delta_lamports ??
                    row.intelligence?.sol_delta_lamports ??
                    null;

                  void import("./telegram-outbox.server")
                    .then(({ createSupabaseOutboxDb, processOutboxAlerts }) =>
                      processOutboxAlerts(
                        {
                          userId: ownerUserId,
                          walletId: wallet.id,
                          walletAddress: wallet.address,
                          walletLabel: wallet.label ?? null,
                          newActivities: [
                            {
                              id: row.id,
                              wallet_id: wallet.id,
                              signature: row.signature,
                              status: row.status,
                              classification: row.classification,
                              wallet_address: wallet.address,
                              wallet_label: wallet.label ?? null,
                              slot: row.slot,
                              block_time: row.block_time,
                              involvement: row.involvement ?? null,
                              is_signer: row.is_signer ?? null,
                              is_fee_payer: row.is_fee_payer ?? null,
                              wallet_fee_lamports: row.wallet_fee_lamports ?? null,
                              network_fee_lamports: row.transaction_fee_lamports ?? null,
                              mev_tip: row.mev_tip ?? null,
                              token_mint: targetMint,
                              token_symbol:
                                (targetDelta as { symbol?: string })?.symbol ??
                                (targetMint?.endsWith("pump") ? "Pump.fun" : null),
                              token_amount: tokenAmount,
                              token_amount_ui: tokenAmountUi,
                              swap_direction: targetDelta
                                ? isQuoteMint(targetMint)
                                  ? ("swap" as const)
                                  : targetDelta.amountDelta.startsWith("-")
                                    ? ("sell" as const)
                                    : ("buy" as const)
                                : null,
                              token_deltas: row.token_deltas ?? [],
                              sol_delta_lamports: solDeltaLamports,
                            },
                          ],
                        },
                        { db: createSupabaseOutboxDb(adminClient as any) },
                      ),
                    )
                    .catch((tgErr) => {
                      console.error("LiveActivityStream:telegramError", tgErr);
                    });
                }
              }
            })
            .catch((err) => {
              console.error("LiveActivityStream:notificationError", err);
            })
            .finally(() => {
              inFlight = Math.max(0, inFlight - 1);
              drainNotificationQueue();
            });
        }
      }

      // 1. Initial connection event
      sendEvent("connected", {
        status: "live",
        walletId: wallet.id,
        address: wallet.address,
        timestamp: new Date().toISOString(),
      });

      // 2. Start heartbeat (15s)
      heartbeatTimer = setInterval(sendPing, 15_000);

      // 3. Connect to QuickNode WebSocket
      try {
        subscription = subscribeLogs(
          config,
          wallet.address,
          (notification) => {
            if (closed) return;
            // Drop reverted/failed MEV bot spam before calling getTransaction to preserve QuickNode credits.
            if (notification.err) return;
            if (pendingNotifications.length >= MAX_QUEUED_NOTIFICATIONS) {
              // Drop oldest queued notification under extreme bursts (e.g. high-frequency sniper bots)
              pendingNotifications.shift();
            }
            pendingNotifications.push(notification);
            drainNotificationQueue();
          },
          (err) => {
            console.error("LiveActivityStream:wssError", err.message);
            sendEvent("warning", { message: "Upstream WebSocket connection error" });
          },
        );
      } catch (err: any) {
        console.error("LiveActivityStream:subscribeError", err.message);
        sendEvent("error", { message: "Failed to establish upstream subscription" });
      }
    },
    cancel() {
      closed = true;
      pendingNotifications.length = 0;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (subscription) {
        subscription.unsubscribe();
        subscription = null;
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
