/**
 * Server-only QuickNode Solana WebSocket connection & subscription manager.
 *
 * Implements process-local connection multiplexing:
 *  - Reuses a single upstream WebSocket connection per Node.js process / container instance.
 *  - Multiplexes multiple wallet address subscriptions over the same upstream socket.
 *  - Reference counts registered listeners per wallet address.
 *  - Sends upstream `logsSubscribe` only when the first listener for an address registers.
 *  - Sends upstream `logsUnsubscribe` only when the final listener for an address disconnects.
 *  - Heartbeat: 25-second `ws.ping()` with pong timeout detection to catch silent dead connections.
 *  - Automatic subscription restoration on reconnect with exponential backoff and jitter.
 *
 * PROCESS-LOCAL ARCHITECTURE NOTE:
 *  Multiplexing and reference counting are strictly process-local (within the running
 *  Node.js process / Vercel Fluid Compute microVM instance). Each independent serverless
 *  instance maintains its own multiplexed connection pool.
 *
 * SECURITY & MULTI-TENANCY:
 *  - This module must NEVER be imported from client-side code.
 *  - WebSocket URL and credentials are strictly kept server-side.
 *  - Isolation: incoming notifications for a given wallet address are dispatched ONLY
 *    to listeners registered for that specific address. Downstream SSE handlers verify
 *    user authentication and wallet ownership via Supabase RLS before registering listeners.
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

export interface MultiplexerStats {
  activeConnections: number;
  activeAddresses: number;
  totalListeners: number;
  reconnectCount: number;
}

interface ListenerEntry {
  id: number;
  onNotification: LogNotificationCallback;
  onError?: ErrorCallback;
}

interface AddressEntry {
  address: string;
  subscriptionId: number | null;
  pendingRequestId: number | null;
  listeners: Map<number, ListenerEntry>;
}

const HEARTBEAT_INTERVAL_MS = 25_000;
const MAX_RECONNECT_DELAY_MS = 15_000;
const INITIAL_RECONNECT_DELAY_MS = 1_000;

export class QuickNodeMultiplexer {
  readonly wssUrl: string;
  readonly WebSocketImpl: typeof WebSocket;

  private ws: WebSocket | null = null;
  private addresses = new Map<string, AddressEntry>();
  private subscriptionIdToAddress = new Map<number, string>();
  private requestIdToAddress = new Map<number, string>();

  private nextRequestId = 0;
  private nextListenerId = 0;
  private heartbeatTimer: any = null;
  private isAlive = false;
  private reconnectTimer: any = null;
  private reconnectAttempts = 0;
  private reconnectCount = 0;
  private _isDestroyed = false;

  constructor(wssUrl: string, WebSocketImpl: typeof WebSocket = WebSocket) {
    this.wssUrl = wssUrl;
    this.WebSocketImpl = WebSocketImpl;
  }

  get isDestroyed(): boolean {
    return this._isDestroyed;
  }

  getTotalListeners(): number {
    let total = 0;
    for (const entry of this.addresses.values()) {
      total += entry.listeners.size;
    }
    return total;
  }

  getActiveAddressesCount(): number {
    return this.addresses.size;
  }

  getReconnectCount(): number {
    return this.reconnectCount;
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  /**
   * Registers a listener for log notifications matching a specific wallet address.
   */
  subscribe(
    address: string,
    onNotification: LogNotificationCallback,
    onError?: ErrorCallback,
  ): SubscriptionHandle {
    if (this._isDestroyed) {
      throw new Error("QuickNodeMultiplexer is destroyed.");
    }

    let entry = this.addresses.get(address);
    const isNewAddress = !entry;

    if (!entry) {
      entry = {
        address,
        subscriptionId: null,
        pendingRequestId: null,
        listeners: new Map(),
      };
      this.addresses.set(address, entry);
    }

    const listenerId = ++this.nextListenerId;
    entry.listeners.set(listenerId, {
      id: listenerId,
      onNotification,
      ...(onError ? { onError } : {}),
    });

    // Ensure connection is established
    this.ensureConnection();

    // If socket is already OPEN and address is new or needs subscription, send subscribe request
    if (this.isConnected() && isNewAddress) {
      this.sendSubscribe(address, entry);
    }

    return {
      get subscriptionId() {
        return entry?.subscriptionId ?? null;
      },
      unsubscribe: () => {
        this.unsubscribeListener(address, listenerId);
      },
      isConnected: () => this.isConnected(),
    };
  }

  /**
   * Unregisters a specific listener. Issues logsUnsubscribe only when the address has 0 listeners.
   */
  private unsubscribeListener(address: string, listenerId: number) {
    const entry = this.addresses.get(address);
    if (!entry) return;

    entry.listeners.delete(listenerId);

    // If no more listeners for this address, tear down upstream subscription
    if (entry.listeners.size === 0) {
      this.addresses.delete(address);

      if (entry.subscriptionId !== null) {
        this.subscriptionIdToAddress.delete(entry.subscriptionId);
        if (this.isConnected()) {
          this.sendUnsubscribe(entry.subscriptionId);
        }
      }

      // If pending request, remove from requestId map so result won't linger
      if (entry.pendingRequestId !== null) {
        this.requestIdToAddress.delete(entry.pendingRequestId);
      }

      // If no listeners left for ANY address, close socket to conserve resources
      if (this.getTotalListeners() === 0) {
        this.closeSocket();
      }
    }
  }

  private ensureConnection() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.connect();
  }

  private connect() {
    if (this._isDestroyed) return;

    this.clearHeartbeat();
    this.clearReconnectTimer();

    try {
      this.ws = new this.WebSocketImpl(this.wssUrl);
    } catch (err: any) {
      this.notifyAllErrors(err);
      this.scheduleReconnect();
      return;
    }

    this.ws.on("open", () => {
      this.isAlive = true;
      this.reconnectAttempts = 0;
      this.startHeartbeat();

      // Subscribe all registered addresses that need subscription
      for (const [address, entry] of this.addresses.entries()) {
        if (entry.listeners.size > 0) {
          this.sendSubscribe(address, entry);
        }
      }
    });

    this.ws.on("message", (raw: WebSocket.Data) => {
      this.handleMessage(raw);
    });

    this.ws.on("pong", () => {
      this.isAlive = true;
    });

    this.ws.on("error", (err: Error) => {
      this.notifyAllErrors(err);
    });

    this.ws.on("close", () => {
      this.clearHeartbeat();
      if (!this._isDestroyed && this.getTotalListeners() > 0) {
        this.scheduleReconnect();
      }
    });
  }

  private sendSubscribe(address: string, entry: AddressEntry) {
    if (!this.isConnected() || !this.ws) return;
    if (entry.pendingRequestId !== null || entry.subscriptionId !== null) return;

    const reqId = ++this.nextRequestId;
    entry.pendingRequestId = reqId;
    this.requestIdToAddress.set(reqId, address);

    const req = {
      jsonrpc: "2.0",
      id: reqId,
      method: "logsSubscribe",
      params: [{ mentions: [address] }, { commitment: "confirmed" }],
    };

    try {
      this.ws.send(JSON.stringify(req));
    } catch {
      // Socket write error will trigger error/close handler
    }
  }

  private sendUnsubscribe(subscriptionId: number) {
    if (!this.isConnected() || !this.ws) return;

    const reqId = ++this.nextRequestId;
    const req = {
      jsonrpc: "2.0",
      id: reqId,
      method: "logsUnsubscribe",
      params: [subscriptionId],
    };

    try {
      this.ws.send(JSON.stringify(req));
    } catch {
      // Ignore write error on closing connection
    }
  }

  private handleMessage(raw: WebSocket.Data) {
    let message: any;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }

    // 1. Subscription confirmation response
    if (typeof message.id === "number" && typeof message.result === "number") {
      const address = this.requestIdToAddress.get(message.id);
      if (address) {
        this.requestIdToAddress.delete(message.id);
        const entry = this.addresses.get(address);
        if (entry && entry.listeners.size > 0) {
          entry.subscriptionId = message.result;
          entry.pendingRequestId = null;
          this.subscriptionIdToAddress.set(message.result, address);
        } else {
          // Address unsubscribed while subscribe request was in-flight; immediately unsubscribe
          this.sendUnsubscribe(message.result);
        }
      }
      return;
    }

    // 2. Incoming logsNotification
    if (message.method === "logsNotification" && message.params?.result) {
      const subId = message.params.subscription;
      const address = typeof subId === "number" ? this.subscriptionIdToAddress.get(subId) : undefined;

      if (address) {
        const entry = this.addresses.get(address);
        if (entry && entry.listeners.size > 0) {
          const result = message.params.result;
          const val = result.value ?? {};
          const context = result.context ?? {};

          if (typeof val.signature === "string") {
            const notification: SolanaLogNotification = {
              signature: val.signature,
              slot: typeof context.slot === "number" ? context.slot : null,
              err: val.err ?? null,
              logs: Array.isArray(val.logs) ? val.logs : [],
            };

            for (const listener of entry.listeners.values()) {
              try {
                listener.onNotification(notification);
              } catch (dispatchErr) {
                console.error("QuickNodeMultiplexer:listenerNotificationError", dispatchErr);
              }
            }
          }
        }
      }
    }
  }

  private startHeartbeat() {
    this.clearHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (!this.isConnected() || !this.ws) return;

      if (!this.isAlive) {
        // Did not receive pong within heartbeat window; terminate silent dead connection
        try {
          const wsAny = this.ws as any;
          if (typeof wsAny.terminate === "function") {
            wsAny.terminate();
          } else {
            this.ws.close();
          }
        } catch {
          // Ignore close error
        }
        return;
      }

      this.isAlive = false;
      const wsAny = this.ws as any;
      if (typeof wsAny.ping === "function") {
        try {
          wsAny.ping();
        } catch {
          // Ignore ping error
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private clearHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect() {
    if (this._isDestroyed || this.reconnectTimer) return;

    this.reconnectAttempts++;
    this.reconnectCount++;

    // Exponential backoff with jitter
    const exponentialDelay = Math.min(
      INITIAL_RECONNECT_DELAY_MS * 2 ** (this.reconnectAttempts - 1),
      MAX_RECONNECT_DELAY_MS,
    );
    const jitter = Math.floor(Math.random() * 500);
    const delay = exponentialDelay + jitter;

    // Reset subscription IDs on disconnect since QuickNode invalidates them
    this.subscriptionIdToAddress.clear();
    this.requestIdToAddress.clear();
    for (const entry of this.addresses.values()) {
      entry.subscriptionId = null;
      entry.pendingRequestId = null;
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this._isDestroyed && this.getTotalListeners() > 0) {
        this.connect();
      }
    }, delay);
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private notifyAllErrors(err: Error) {
    for (const entry of this.addresses.values()) {
      for (const listener of entry.listeners.values()) {
        if (listener.onError) {
          try {
            listener.onError(err);
          } catch {
            // Ignore callback error
          }
        }
      }
    }
  }

  private closeSocket() {
    this.clearHeartbeat();
    this.clearReconnectTimer();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close error
      }
      this.ws = null;
    }
  }

  destroy() {
    this._isDestroyed = true;
    this.closeSocket();
    this.addresses.clear();
    this.subscriptionIdToAddress.clear();
    this.requestIdToAddress.clear();
  }
}

// Process-local multiplexer registry keyed by wssUrl
const pools = new Map<string, QuickNodeMultiplexer>();

export function getOrCreateMultiplexer(
  wssUrl: string,
  WebSocketImpl: typeof WebSocket = WebSocket,
): QuickNodeMultiplexer {
  let pool = pools.get(wssUrl);
  if (!pool || pool.isDestroyed || pool.WebSocketImpl !== WebSocketImpl) {
    if (pool) {
      pool.destroy();
    }
    pool = new QuickNodeMultiplexer(wssUrl, WebSocketImpl);
    pools.set(wssUrl, pool);
  }
  return pool;
}

export function resetMultiplexedPoolsForTesting(): void {
  for (const pool of pools.values()) {
    pool.destroy();
  }
  pools.clear();
}

export function getMultiplexedPoolStats(): MultiplexerStats {
  let activeConnections = 0;
  let activeAddresses = 0;
  let totalListeners = 0;
  let reconnectCount = 0;

  for (const pool of pools.values()) {
    if (pool.isConnected()) {
      activeConnections++;
    }
    activeAddresses += pool.getActiveAddressesCount();
    totalListeners += pool.getTotalListeners();
    reconnectCount += pool.getReconnectCount();
  }

  return {
    activeConnections,
    activeAddresses,
    totalListeners,
    reconnectCount,
  };
}

/**
 * Subscribes to Solana logs for an account mention via QuickNode WebSocket.
 *
 * Uses the process-local QuickNodeMultiplexer to share a single upstream
 * WebSocket connection across all subscribers on the same RPC host.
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
  const pool = getOrCreateMultiplexer(wssUrl, WebSocketImpl);
  return pool.subscribe(walletAddress, onNotification, onError);
}
