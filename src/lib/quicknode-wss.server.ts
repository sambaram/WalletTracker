/**
 * Server-only QuickNode Solana WebSocket connection & subscription manager.
 *
 * Connects to the QuickNode Solana WebSocket endpoint (wss://) derived from the
 * server-side SOLANA_RPC_URL environment variable.
 *
 * SECURITY:
 *  - This module must NEVER be imported from client-side code.
 *  - WebSocket URL and credentials are strictly kept server-side.
 */

import WebSocket from "ws";
import type { RpcConfig } from "./solana-rpc.server";

export type SolanaLogNotification = {
  signature: string;
  slot: number | null;
  err: unknown | null;
  logs: string[];
};

export type LogNotificationCallback = (notification: SolanaLogNotification) => void;
export type ErrorCallback = (error: Error) => void;

/**
 * Derives the WebSocket URL from an HTTP(S) RPC URL.
 */
export function deriveWssUrl(httpUrl: string): string {
  try {
    const parsed = new URL(httpUrl);
    const protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${parsed.host}${parsed.pathname}${parsed.search}`;
  } catch {
    throw new Error("Invalid RPC URL for WebSocket derivation.");
  }
}

export type SubscriptionHandle = {
  readonly subscriptionId: number | null;
  readonly unsubscribe: () => void;
  readonly isConnected: () => boolean;
};

/**
 * Subscribes to Solana logs for an account mention via QuickNode WebSocket.
 *
 * @param config The server RpcConfig containing the upstream RPC URL.
 * @param walletAddress The Solana public key to monitor.
 * @param onNotification Called whenever a matching transaction log notification arrives.
 * @param onError Optional error callback.
 * @param WebSocketImpl Injection point for unit testing.
 */
export function subscribeWalletLogs(
  config: RpcConfig,
  walletAddress: string,
  onNotification: LogNotificationCallback,
  onError?: ErrorCallback,
  WebSocketImpl: typeof WebSocket = WebSocket,
): SubscriptionHandle {
  const wssUrl = deriveWssUrl(config.url);
  let ws: WebSocket | null = new WebSocketImpl(wssUrl);
  let subscriptionId: number | null = null;
  let isClosed = false;
  let requestId = 1;

  function cleanup() {
    isClosed = true;
    if (ws) {
      if (ws.readyState === WebSocket.OPEN && subscriptionId !== null) {
        try {
          ws.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: ++requestId,
              method: "logsUnsubscribe",
              params: [subscriptionId],
            }),
          );
        } catch {
          // Ignore write error on closing connection
        }
      }
      try {
        ws.close();
      } catch {
        // Ignore close error
      }
      ws = null;
    }
  }

  ws.on("open", () => {
    if (isClosed || !ws) return;
    const req = {
      jsonrpc: "2.0",
      id: requestId,
      method: "logsSubscribe",
      params: [{ mentions: [walletAddress] }, { commitment: "confirmed" }],
    };
    ws.send(JSON.stringify(req));
  });

  ws.on("message", (raw: WebSocket.Data) => {
    if (isClosed) return;
    let message: any;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }

    // Capture subscription ID confirmation
    if (message.id === requestId && typeof message.result === "number") {
      subscriptionId = message.result;
      return;
    }

    // Handle logsNotification
    if (message.method === "logsNotification" && message.params?.result) {
      const result = message.params.result;
      const val = result.value ?? {};
      const context = result.context ?? {};

      if (typeof val.signature === "string") {
        onNotification({
          signature: val.signature,
          slot: typeof context.slot === "number" ? context.slot : null,
          err: val.err ?? null,
          logs: Array.isArray(val.logs) ? val.logs : [],
        });
      }
    }
  });

  ws.on("error", (err: Error) => {
    if (!isClosed && onError) {
      onError(err);
    }
  });

  ws.on("close", () => {
    isClosed = true;
  });

  return {
    get subscriptionId() {
      return subscriptionId;
    },
    unsubscribe: cleanup,
    isConnected: () => ws !== null && ws.readyState === WebSocket.OPEN,
  };
}
