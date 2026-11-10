import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "node:events";
import {
  deriveWssUrl,
  subscribeWalletLogs,
  type SolanaLogNotification,
} from "./quicknode-wss.server";
import type { RpcConfig } from "./solana-rpc.server";

// Mock WebSocket class
class MockWebSocket extends EventEmitter {
  static OPEN = 1;
  static CLOSED = 3;
  readyState = 1;
  sentMessages: string[] = [];

  send(data: string) {
    this.sentMessages.push(data);
  }

  close() {
    this.readyState = 3;
    this.emit("close");
  }
}

describe("QuickNode WebSocket Manager (quicknode-wss.server.ts)", () => {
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
    const config: RpcConfig = {
      url: "https://rpc.example.com/test-key",
      host: "rpc.example.com",
      timeoutMs: 10000,
    };
    const targetAddress = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";

    let mockWsInstance: MockWebSocket | null = null;
    const MockWsCtor = class extends MockWebSocket {
      constructor() {
        super();
        mockWsInstance = this;
      }
    } as any;

    const onNotification = vi.fn();
    const handle = subscribeWalletLogs(config, targetAddress, onNotification, undefined, MockWsCtor);

    // Simulate open
    mockWsInstance!.emit("open");

    expect(mockWsInstance!.sentMessages.length).toBe(1);
    const sent = JSON.parse(mockWsInstance!.sentMessages[0]!);
    expect(sent.method).toBe("logsSubscribe");
    expect(sent.params[0]).toEqual({ mentions: [targetAddress] });
    expect(sent.params[1]).toEqual({ commitment: "confirmed" });

    // Simulate subscription ID response
    mockWsInstance!.emit("message", Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 998877 })));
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
    const notification: SolanaLogNotification = onNotification.mock.calls[0][0];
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
});
