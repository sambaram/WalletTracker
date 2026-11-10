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

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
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
    return fetch(input, { ...init, headers });
  };
}

/**
 * Validates request authentication and wallet ownership.
 */
async function authenticateRequestAndWallet(
  request: Request,
  url: URL,
): Promise<{ ok: true; userId: string; wallet: { id: string; address: string; checkpoint_signature: string | null } } | { ok: false; status: number; error: string }> {
  const authHeader = request.headers.get("authorization");
  const queryToken = url.searchParams.get("token");
  const token = authHeader?.startsWith("Bearer ") ? authHeader.replace("Bearer ", "").trim() : queryToken?.trim();

  if (!token) {
    return { ok: false, status: 401, error: "Unauthorized: Missing authentication token" };
  }

  const walletId = url.searchParams.get("walletId")?.trim();
  if (!walletId) {
    return { ok: false, status: 400, error: "Bad Request: Missing walletId parameter" };
  }

  const SUPABASE_URL = process.env["SUPABASE_URL"]?.trim();
  const SUPABASE_PUBLISHABLE_KEY = process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim();
  const SUPABASE_SECRET_KEY = process.env["SUPABASE_SECRET_KEY"]?.trim() || process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();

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
    .select("id, address, checkpoint_signature, is_paused")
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

  const SUPABASE_URL = process.env["SUPABASE_URL"]!.trim();
  const SUPABASE_SECRET_KEY = (process.env["SUPABASE_SECRET_KEY"] || process.env["SUPABASE_SERVICE_ROLE_KEY"])!.trim();
  const adminClient = createClient<Database>(SUPABASE_URL, SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const subscribeLogs = deps.subscribeLogs ?? subscribeWalletLogs;
  const processNotification = deps.processNotification ?? processLiveNotification;

  let subscription: SubscriptionHandle | null = null;
  let heartbeatTimer: any = null;

  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();

      function sendEvent(event: string, data: unknown) {
        try {
          const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        } catch {
          // Stream might be closed
        }
      }

      function sendPing() {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          // Stream might be closed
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
          async (notification) => {
            try {
              const res = await processNotification(config, wallet, notification, adminClient);
              if (res.ok) {
                sendEvent("activity", res.row);
              }
            } catch (err) {
              console.error("LiveActivityStream:notificationError", err);
            }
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
