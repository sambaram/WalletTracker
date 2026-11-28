/* eslint-disable @typescript-eslint/no-this-alias */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import {
  deriveWssUrl,
  subscribeWalletLogs,
  resetMultiplexedPoolsForTesting,
  getMultiplexedPoolStats,
  QuickNodeMultiplexer,
  type SolanaLogNotification,
} from "./quicknode-wss.server";
import type { RpcConfig } from "./solana-rpc.server";

// Mock WebSocket class
class MockWebSocket extends EventEmitter {
  static OPEN = 1;
  static CLOSED = 3;
  readyState = 1;
  sentMessages: string[] = [];
  pingCalled = 0;
  terminateCalled = 0;

  send(data: string) {
    this.sentMessages.push(data);
  }

  ping() {
    this.pingCalled++;
  }

  terminate() {
    this.terminateCalled++;
    this.close();
  }

  close() {
    this.readyState = 3;
    this.emit("close");
  }
}

describe("QuickNode WebSocket Manager & Multiplexer (quicknode-wss.server.ts)", () => {
  const config: RpcConfig = {
    url: "https://rpc.example.com/test-key",
    host: "rpc.example.com",
    timeoutMs: 10000,
  };

  beforeEach(() => {
    resetMultiplexedPoolsForTesting();
  });

  afterEach(() => {
    resetMultiplexedPoolsForTesting();
  });

  it("derives wss:// URL correctly from https:// RPC URL", () => {
    const httpUrl = "https://ultra-dawn-sanctuary.solana-mainnet.quiknode.pro/secret-token-123/";
    const wssUrl = deriveWssUrl(httpUrl);
    expect(wssUrl).toBe("wss://ultra-dawn-sanctuary.solana-mainnet.quiknode.pro/secret-token-123/");
  });

  it("derives ws:// URL correctly from http:// RPC URL", () => {
    const httpUrl = "http://localhost:8899/";
    const wssUrl = deriveWssUrl(httpUrl);
    expect(wssUrl).toBe("ws://localhost:8899/");
  });

  it("throws clear error on malformed URL", () => {
    expect(() => deriveWssUrl("not-a-url")).toThrow(/Invalid RPC URL/);
  });

  it("subscribes to logs with account mentions filter and confirmed commitment", () => {
    const targetAddress = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";

    let mockWsInstance: MockWebSocket | null = null;
    const MockWsCtor = class extends MockWebSocket {
      constructor() {
        super();
        mockWsInstance = this;
      }
    } as any;

    const onNotification = vi.fn();
    const handle = subscribeWalletLogs(
      config,
      targetAddress,
      onNotification,
      undefined,
      MockWsCtor,
    );

    // Simulate open
    mockWsInstance!.emit("open");

    expect(mockWsInstance!.sentMessages.length).toBe(1);
    const sent = JSON.parse(mockWsInstance!.sentMessages[0]!);
    expect(sent.method).toBe("logsSubscribe");
    expect(sent.params[0]).toEqual({ mentions: [targetAddress] });
    expect(sent.params[1]).toEqual({ commitment: "confirmed" });

    // Simulate subscription ID response
    mockWsInstance!.emit(
      "message",
      Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 998877 })),
    );
    expect(handle.subscriptionId).toBe(998877);

    // Simulate logsNotification
    const notificationPayload = {
      jsonrpc: "2.0",
      method: "logsNotification",
      params: {
        subscription: 998877,
        result: {
          context: { slot: 34567890 },
          value: {
            signature: "5XYZtestSig1234567890abcdefghijklmnopqrstuvwxyz",
            err: null,
            logs: ["Program 11111111111111111111111111111111 invoke [1]"],
          },
        },
      },
    };

    mockWsInstance!.emit("message", Buffer.from(JSON.stringify(notificationPayload)));

    expect(onNotification).toHaveBeenCalledTimes(1);
    const notification: SolanaLogNotification = onNotification.mock.calls[0]![0];
    expect(notification.signature).toBe("5XYZtestSig1234567890abcdefghijklmnopqrstuvwxyz");
    expect(notification.slot).toBe(34567890);
    expect(notification.err).toBeNull();
    expect(notification.logs.length).toBe(1);

    // Unsubscribe cleanly
    handle.unsubscribe();
    expect(mockWsInstance!.sentMessages.length).toBe(2);
    const unsub = JSON.parse(mockWsInstance!.sentMessages[1]!);
    expect(unsub.method).toBe("logsUnsubscribe");
    expect(unsub.params).toEqual([998877]);
    expect(mockWsInstance!.readyState).toBe(MockWebSocket.CLOSED);
  });

  it("multiplexes multiple listeners on the same address with reference counting", () => {
    const targetAddress = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";

    let mockWsInstance: MockWebSocket | null = null;
    const MockWsCtor = class extends MockWebSocket {
      constructor() {
        super();
        mockWsInstance = this;
      }
    } as any;

    const onNotification1 = vi.fn();
    const onNotification2 = vi.fn();

    // 1. First listener subscribes
    const handle1 = subscribeWalletLogs(
      config,
      targetAddress,
      onNotification1,
      undefined,
      MockWsCtor,
    );
    mockWsInstance!.emit("open");

    expect(mockWsInstance!.sentMessages.length).toBe(1);
    expect(JSON.parse(mockWsInstance!.sentMessages[0]!).method).toBe("logsSubscribe");

    // Server acknowledges subscription
    mockWsInstance!.emit(
      "message",
      Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 112233 })),
    );
    expect(handle1.subscriptionId).toBe(112233);

    // 2. Second listener subscribes to the SAME address
    const handle2 = subscribeWalletLogs(
      config,
      targetAddress,
      onNotification2,
      undefined,
      MockWsCtor,
    );

    // Must NOT send another logsSubscribe upstream!
    expect(mockWsInstance!.sentMessages.length).toBe(1);
    expect(handle2.subscriptionId).toBe(112233);

    // Check stats
    const stats = getMultiplexedPoolStats();
    expect(stats.activeConnections).toBe(1);
    expect(stats.activeAddresses).toBe(1);
    expect(stats.totalListeners).toBe(2);

    // 3. Incoming notification must fan out to BOTH listeners
    mockWsInstance!.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "logsNotification",
          params: {
            subscription: 112233,
            result: {
              context: { slot: 100 },
              value: { signature: "SigMulti1", err: null, logs: [] },
            },
          },
        }),
      ),
    );

    expect(onNotification1).toHaveBeenCalledTimes(1);
    expect(onNotification2).toHaveBeenCalledTimes(1);

    // 4. First listener unsubscribes
    handle1.unsubscribe();

    // Must NOT send logsUnsubscribe yet because handle2 is still listening!
    expect(mockWsInstance!.sentMessages.length).toBe(1);
    expect(mockWsInstance!.readyState).toBe(MockWebSocket.OPEN);

    // 5. Second listener unsubscribes
    handle2.unsubscribe();

    // NOW it must send logsUnsubscribe and close the idle socket
    expect(mockWsInstance!.sentMessages.length).toBe(2);
    const unsub = JSON.parse(mockWsInstance!.sentMessages[1]!);
    expect(unsub.method).toBe("logsUnsubscribe");
    expect(unsub.params).toEqual([112233]);
    expect(mockWsInstance!.readyState).toBe(MockWebSocket.CLOSED);
  });

  it("multiplexes multiple different wallet addresses over a single WebSocket connection with strict isolation", () => {
    const addressA = "AddressAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const addressB = "AddressBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

    let mockWsInstance: MockWebSocket | null = null;
    const MockWsCtor = class extends MockWebSocket {
      constructor() {
        super();
        mockWsInstance = this;
      }
    } as any;

    const onNotificationA = vi.fn();
    const onNotificationB = vi.fn();

    const handleA = subscribeWalletLogs(config, addressA, onNotificationA, undefined, MockWsCtor);
    mockWsInstance!.emit("open");

    const handleB = subscribeWalletLogs(config, addressB, onNotificationB, undefined, MockWsCtor);

    // Exactly 1 upstream socket connection was created
    expect(mockWsInstance).not.toBeNull();
    const stats = getMultiplexedPoolStats();
    expect(stats.activeConnections).toBe(1);
    expect(stats.activeAddresses).toBe(2);
    expect(stats.totalListeners).toBe(2);

    // Two distinct logsSubscribe calls were sent over the same socket
    expect(mockWsInstance!.sentMessages.length).toBe(2);
    const subA = JSON.parse(mockWsInstance!.sentMessages[0]!);
    const subB = JSON.parse(mockWsInstance!.sentMessages[1]!);
    expect(subA.params[0]).toEqual({ mentions: [addressA] });
    expect(subB.params[0]).toEqual({ mentions: [addressB] });

    // Respond with distinct subscription IDs
    mockWsInstance!.emit(
      "message",
      Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: subA.id, result: 101 })),
    );
    mockWsInstance!.emit(
      "message",
      Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: subB.id, result: 202 })),
    );

    expect(handleA.subscriptionId).toBe(101);
    expect(handleB.subscriptionId).toBe(202);

    // Notification for Address A must ONLY be received by listener A
    mockWsInstance!.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "logsNotification",
          params: {
            subscription: 101,
            result: {
              context: { slot: 200 },
              value: { signature: "SigForAOnly", err: null, logs: [] },
            },
          },
        }),
      ),
    );

    expect(onNotificationA).toHaveBeenCalledTimes(1);
    expect(onNotificationB).not.toHaveBeenCalled();

    // Notification for Address B must ONLY be received by listener B
    mockWsInstance!.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "logsNotification",
          params: {
            subscription: 202,
            result: {
              context: { slot: 201 },
              value: { signature: "SigForBOnly", err: null, logs: [] },
            },
          },
        }),
      ),
    );

    expect(onNotificationA).toHaveBeenCalledTimes(1);
    expect(onNotificationB).toHaveBeenCalledTimes(1);

    // Unsubscribe A: leaves B active
    handleA.unsubscribe();
    expect(mockWsInstance!.readyState).toBe(MockWebSocket.OPEN);
    expect(mockWsInstance!.sentMessages.length).toBe(3); // logsUnsubscribe for 101

    // Unsubscribe B: all addresses gone, socket closes
    handleB.unsubscribe();
    expect(mockWsInstance!.readyState).toBe(MockWebSocket.CLOSED);
    expect(mockWsInstance!.sentMessages.length).toBe(4); // logsUnsubscribe for 202
  });

  it("handles heartbeat ping and terminates silent dead connection", () => {
    vi.useFakeTimers();
    try {
      const targetAddress = "HeartbeatAddress1111111111111111111111111111";

      let mockWsInstance: MockWebSocket | null = null;
      const MockWsCtor = class extends MockWebSocket {
        constructor() {
          super();
          mockWsInstance = this;
        }
      } as any;

      const handle = subscribeWalletLogs(config, targetAddress, vi.fn(), undefined, MockWsCtor);
      mockWsInstance!.emit("open");

      // Advance by 25s: first ping should be sent
      vi.advanceTimersByTime(25_000);
      expect(mockWsInstance!.pingCalled).toBe(1);

      // Respond with pong
      mockWsInstance!.emit("pong");

      // Advance another 25s: second ping sent
      vi.advanceTimersByTime(25_000);
      expect(mockWsInstance!.pingCalled).toBe(2);

      // No pong response: advance 25s more -> heartbeat timeout terminates connection
      vi.advanceTimersByTime(25_000);
      expect(mockWsInstance!.terminateCalled).toBe(1);
      expect(mockWsInstance!.readyState).toBe(MockWebSocket.CLOSED);

      handle.unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it("automatically re-subscribes active addresses on reconnect", () => {
    vi.useFakeTimers();
    try {
      const address1 = "AddressReconnect11111111111111111111111111";
      const address2 = "AddressReconnect22222222222222222222222222";

      const instances: MockWebSocket[] = [];
      const MockWsCtor = class extends MockWebSocket {
        constructor() {
          super();
          instances.push(this);
        }
      } as any;

      const onNotif1 = vi.fn();
      const onNotif2 = vi.fn();

      const handle1 = subscribeWalletLogs(config, address1, onNotif1, undefined, MockWsCtor);
      instances[0]!.emit("open");
      const handle2 = subscribeWalletLogs(config, address2, onNotif2, undefined, MockWsCtor);

      expect(instances.length).toBe(1);
      expect(instances[0]!.sentMessages.length).toBe(2);

      // Simulate unexpected socket close
      instances[0]!.emit("close");

      // Fast-forward past reconnect backoff timer (1000ms + jitter)
      vi.advanceTimersByTime(2_000);

      // Second WebSocket instance must have been created
      expect(instances.length).toBe(2);

      // Simulate open on the new connection
      instances[1]!.emit("open");

      // Both addresses should be re-subscribed automatically on the new connection
      expect(instances[1]!.sentMessages.length).toBe(2);
      const reSub1 = JSON.parse(instances[1]!.sentMessages[0]!);
      const reSub2 = JSON.parse(instances[1]!.sentMessages[1]!);
      expect(reSub1.params[0]).toEqual({ mentions: [address1] });
      expect(reSub2.params[0]).toEqual({ mentions: [address2] });

      handle1.unsubscribe();
      handle2.unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });
});
