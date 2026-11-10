import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fetchRawTransactionSingleFlight,
  clearRawTransactionCache,
  getRawTransactionCacheStats,
} from "./live-activity.server";
import type { RpcConfig } from "./solana-rpc.server";

describe("Single-Flight Transaction Fetching & TTL Cache (live-activity.server.ts)", () => {
  const config: RpcConfig = {
    url: "https://rpc.example.com/api-key",
    host: "rpc.example.com",
    timeoutMs: 5000,
  };

  beforeEach(() => {
    clearRawTransactionCache();
  });

  it("coalesces 5 concurrent requests for the same signature into exactly 1 RPC call", async () => {
    const signature = "5XYZSignatureCoalesceTest11111111111111111111111111111111";
    let rpcCallCount = 0;

    const mockFetch = vi.fn().mockImplementation(async () => {
      rpcCallCount++;
      // Simulate network latency
      await new Promise((resolve) => setTimeout(resolve, 30));
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            slot: 500,
            blockTime: 1700000000,
            meta: { err: null, fee: 5000 },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    // Fire 5 concurrent requests simultaneously
    const promises = [
      fetchRawTransactionSingleFlight(config, signature, mockFetch as any),
      fetchRawTransactionSingleFlight(config, signature, mockFetch as any),
      fetchRawTransactionSingleFlight(config, signature, mockFetch as any),
      fetchRawTransactionSingleFlight(config, signature, mockFetch as any),
      fetchRawTransactionSingleFlight(config, signature, mockFetch as any),
    ];

    const results = await Promise.all(promises);

    // Exactly 1 upstream fetch call occurred
    expect(rpcCallCount).toBe(1);

    // All 5 callers received identical transaction data
    for (const res of results) {
      expect(res).not.toBeNull();
      expect(res?.slot).toBe(500);
      expect(res?.meta?.fee).toBe(5000);
    }

    // In-flight map should be cleaned up immediately upon completion
    const stats = getRawTransactionCacheStats();
    expect(stats.inFlightCount).toBe(0);
    expect(stats.cachedCount).toBe(1);
  });

  it("serves subsequent requests within 60s TTL directly from memory cache without RPC calls", async () => {
    const signature = "CacheHitSignature1111111111111111111111111111111111111111";
    let rpcCallCount = 0;

    const mockFetch = vi.fn().mockImplementation(async () => {
      rpcCallCount++;
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { slot: 600, meta: { fee: 6000 } },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    // First call: populates cache
    const firstResult = await fetchRawTransactionSingleFlight(config, signature, mockFetch as any);
    expect(firstResult?.slot).toBe(600);
    expect(rpcCallCount).toBe(1);

    // Second call 10ms later: served from cache
    const secondResult = await fetchRawTransactionSingleFlight(config, signature, mockFetch as any);
    expect(secondResult?.slot).toBe(600);
    expect(rpcCallCount).toBe(1); // No new RPC call
  });

  it("expires cached transactions after 60-second TTL", async () => {
    vi.useFakeTimers();
    try {
      const signature = "TtlExpirySignature111111111111111111111111111111111111111";
      let rpcCallCount = 0;

      const mockFetch = vi.fn().mockImplementation(async () => {
        rpcCallCount++;
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { slot: 700 + rpcCallCount, meta: { fee: 7000 } },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      });

      // Initial fetch
      const res1 = await fetchRawTransactionSingleFlight(config, signature, mockFetch as any);
      expect(res1?.slot).toBe(701);
      expect(rpcCallCount).toBe(1);

      // Advance by 59 seconds: still cached
      vi.advanceTimersByTime(59_000);
      const res2 = await fetchRawTransactionSingleFlight(config, signature, mockFetch as any);
      expect(res2?.slot).toBe(701);
      expect(rpcCallCount).toBe(1);

      // Advance by 2 seconds (total 61s): cache expired
      vi.advanceTimersByTime(2_000);
      const res3 = await fetchRawTransactionSingleFlight(config, signature, mockFetch as any);
      expect(res3?.slot).toBe(702);
      expect(rpcCallCount).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does NOT cache null results or failed RPC responses", async () => {
    const signature = "NullSignature1111111111111111111111111111111111111111111";
    let rpcCallCount = 0;

    const mockFetch = vi.fn().mockImplementation(async () => {
      rpcCallCount++;
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const res1 = await fetchRawTransactionSingleFlight(config, signature, mockFetch as any);
    expect(res1).toBeNull();
    expect(rpcCallCount).toBe(3); // Retried up to 3 times by getTransactionWithRetry

    // Cache must remain empty because result was null
    const stats = getRawTransactionCacheStats();
    expect(stats.cachedCount).toBe(0);

    // Next request must call RPC again rather than returning cached null
    const res2 = await fetchRawTransactionSingleFlight(config, signature, mockFetch as any);
    expect(res2).toBeNull();
    expect(rpcCallCount).toBe(6);
  });

  it("bounds cache size by evicting oldest entries when capacity exceeds 1000", async () => {
    // Populate cache with 1005 items
    for (let i = 1; i <= 1005; i++) {
      const sig = `BatchSignature_${String(i).padStart(6, "0")}`;
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { slot: i, meta: { fee: 5000 } },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      await fetchRawTransactionSingleFlight(config, sig, mockFetch as any);
    }

    const stats = getRawTransactionCacheStats();
    // Cache must be bounded at 1000
    expect(stats.cachedCount).toBe(1000);
  });
});
