import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  parseRetryAfterHeader,
  calculateBackoffDelay,
  isRetryableRpcError,
  RpcConcurrencyLimiter,
  getRpcMetrics,
  resetRpcMetrics,
  callRpc,
  callRpcWithRetry,
  SolanaRpcError,
  type RpcConfig,
} from "./solana-rpc.server";

describe("Solana RPC Resilience: Rate Limiting, Backoff & Semaphore (solana-rpc.server.ts)", () => {
  const config: RpcConfig = {
    url: "https://ultra-dawn-sanctuary.solana-mainnet.quiknode.pro/mock-key",
    host: "ultra-dawn-sanctuary.solana-mainnet.quiknode.pro",
    timeoutMs: 2000,
  };

  beforeEach(() => {
    resetRpcMetrics();
  });

  describe("parseRetryAfterHeader", () => {
    it("parses numeric delta-seconds accurately into milliseconds", () => {
      expect(parseRetryAfterHeader("5")).toBe(5000);
      expect(parseRetryAfterHeader("1")).toBe(1000);
      expect(parseRetryAfterHeader("0")).toBe(0);
      expect(parseRetryAfterHeader(" 12 ")).toBe(12000);
    });

    it("clamps negative delta-seconds to 0", () => {
      expect(parseRetryAfterHeader("-10")).toBe(0);
    });

    it("parses RFC 7231 HTTP-date correctly", () => {
      // Align to second boundary to avoid floor truncation differences
      const futureDate = new Date(Date.now() + 5000);
      const httpDate = futureDate.toUTCString();

      const parsed = parseRetryAfterHeader(httpDate);
      expect(parsed).not.toBeNull();
      expect(parsed!).toBeGreaterThan(2000);
      expect(parsed!).toBeLessThanOrEqual(5500);
    });

    it("returns null on malformed strings or null/undefined", () => {
      expect(parseRetryAfterHeader(null)).toBeNull();
      expect(parseRetryAfterHeader(undefined)).toBeNull();
      expect(parseRetryAfterHeader("invalid-date-string")).toBeNull();
      expect(parseRetryAfterHeader("")).toBeNull();
    });

    it("respects custom provider reset header when Retry-After is absent", () => {
      const nowSeconds = Math.floor(Date.now() / 1000);
      const resetTimestamp = String(nowSeconds + 6); // 6 seconds in future

      const parsed = parseRetryAfterHeader(null, resetTimestamp);
      expect(parsed).not.toBeNull();
      expect(parsed!).toBeGreaterThanOrEqual(4500);
      expect(parsed!).toBeLessThanOrEqual(6500);
    });
  });

  describe("calculateBackoffDelay", () => {
    it("applies exponential backoff with full jitter bounded by maxDelayMs", () => {
      for (let i = 0; i < 50; i++) {
        const delay0 = calculateBackoffDelay(0, null, 200, 3000);
        expect(delay0).toBeGreaterThanOrEqual(0);
        expect(delay0).toBeLessThanOrEqual(200);

        const delay1 = calculateBackoffDelay(1, null, 200, 3000);
        expect(delay1).toBeGreaterThanOrEqual(0);
        expect(delay1).toBeLessThanOrEqual(400);

        const delay5 = calculateBackoffDelay(5, null, 200, 3000);
        expect(delay5).toBeGreaterThanOrEqual(0);
        expect(delay5).toBeLessThanOrEqual(3000);
      }
    });

    it("respects parsed retryAfterMs with small jitter bounded by maxDelayMs", () => {
      for (let i = 0; i < 20; i++) {
        const delay = calculateBackoffDelay(1, 1500, 200, 3000);
        expect(delay).toBeGreaterThanOrEqual(1500);
        expect(delay).toBeLessThanOrEqual(1750);
      }
    });

    it("clamps excessive retryAfterMs to maxDelayMs", () => {
      const delay = calculateBackoffDelay(1, 60000, 200, 3000);
      expect(delay).toBe(3000);
    });
  });

  describe("isRetryableRpcError", () => {
    it("identifies rate_limited, network, and timeout as retryable", () => {
      expect(isRetryableRpcError(new SolanaRpcError("rate_limited", "Too many requests"))).toBe(
        true,
      );
      expect(isRetryableRpcError(new SolanaRpcError("network", "Fetch failed"))).toBe(true);
      expect(isRetryableRpcError(new SolanaRpcError("timeout", "Request timed out"))).toBe(true);
    });

    it("identifies 502, 503, 504 server errors as retryable", () => {
      expect(isRetryableRpcError(new SolanaRpcError("rpc_error", "Bad Gateway", 502))).toBe(true);
      expect(isRetryableRpcError(new SolanaRpcError("rpc_error", "Service Unavailable", 503))).toBe(
        true,
      );
      expect(isRetryableRpcError(new SolanaRpcError("rpc_error", "Gateway Timeout", 504))).toBe(
        true,
      );
    });

    it("rejects non-retryable errors like unauthorized, malformed, 400, 401, 403", () => {
      expect(isRetryableRpcError(new SolanaRpcError("unauthorized", "Unauthorized", 401))).toBe(
        false,
      );
      expect(isRetryableRpcError(new SolanaRpcError("unauthorized", "Forbidden", 403))).toBe(false);
      expect(isRetryableRpcError(new SolanaRpcError("malformed", "Malformed JSON"))).toBe(false);
      expect(isRetryableRpcError(new SolanaRpcError("rpc_error", "Bad Request", 400))).toBe(false);
      expect(isRetryableRpcError(new Error("Generic Javascript error"))).toBe(false);
    });
  });

  describe("RpcConcurrencyLimiter (Semaphore)", () => {
    it("limits concurrent executions to maxConcurrent and processes FIFO", async () => {
      const limiter = new RpcConcurrencyLimiter(2, 10);
      const executionOrder: number[] = [];
      let activePeak = 0;

      async function task(id: number, delayMs: number) {
        return limiter.execute(async () => {
          activePeak = Math.max(activePeak, limiter.getActiveCount());
          executionOrder.push(id);
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          return id;
        });
      }

      const p1 = task(1, 40);
      const p2 = task(2, 40);
      const p3 = task(3, 10);
      const p4 = task(4, 10);

      const results = await Promise.all([p1, p2, p3, p4]);
      expect(results).toEqual([1, 2, 3, 4]);
      expect(activePeak).toBeLessThanOrEqual(2);
      expect(executionOrder).toEqual([1, 2, 3, 4]);
      expect(limiter.getActiveCount()).toBe(0);
      expect(limiter.getQueueDepth()).toBe(0);
    });

    it("rejects with queue_full when queue depth exceeds maxQueueDepth", async () => {
      const limiter = new RpcConcurrencyLimiter(1, 2); // 1 active, max 2 queued

      let resolveBlocker: () => void = () => {};
      const blocker = new Promise<void>((r) => {
        resolveBlocker = r;
      });

      // 1 active task
      const p1 = limiter.execute(async () => {
        await blocker;
      });

      // 2 queued tasks
      const p2 = limiter.execute(async () => "task2");
      const p3 = limiter.execute(async () => "task3");

      // 4th task exceeds queue depth (2) -> must reject immediately
      await expect(limiter.execute(async () => "task4")).rejects.toThrow(SolanaRpcError);
      await expect(limiter.execute(async () => "task4")).rejects.toMatchObject({
        kind: "rate_limited",
        message: expect.stringContaining("RPC concurrency queue depth limit reached"),
      });

      // Local queue pressure is observable, so operators can distinguish it
      // from provider-side rate limits.
      expect(getRpcMetrics().queueFullRejections).toBe(2);

      resolveBlocker();
      await Promise.all([p1, p2, p3]);
    });

    it("cancels queued task when caller AbortSignal triggers", async () => {
      const limiter = new RpcConcurrencyLimiter(1, 5);

      let resolveBlocker: () => void = () => {};
      const blocker = new Promise<void>((r) => {
        resolveBlocker = r;
      });

      // Block the single concurrency slot
      const p1 = limiter.execute(async () => {
        await blocker;
      });

      // Queue an abortable task
      const abortController = new AbortController();
      const pQueued = limiter.execute(async () => "queued", abortController.signal);

      expect(limiter.getQueueDepth()).toBe(1);

      // Abort while waiting in queue
      abortController.abort();

      await expect(pQueued).rejects.toMatchObject({
        kind: "timeout",
        message: expect.stringContaining("RPC request aborted while queued"),
      });

      expect(limiter.getQueueDepth()).toBe(0);

      resolveBlocker();
      await p1;
    });
  });

  describe("callRpcWithRetry", () => {
    it("propagates HTTP Retry-After as retryAfterMs on a 429", async () => {
      const fetchMock = vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "rate limit" }), {
            status: 429,
            headers: { "content-type": "application/json", "retry-after": "7" },
          }),
      );

      await expect(callRpc(config, "getSlot", [], fetchMock as any)).rejects.toMatchObject({
        kind: "rate_limited",
        status: 429,
        retryAfterMs: 7000,
      });
    });

    it("propagates provider reset headers from a JSON-RPC 429 inside HTTP 200", async () => {
      const resetAtSeconds = Math.floor(Date.now() / 1000) + 5;
      const fetchMock = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              error: { code: -32005, message: "rate limit" },
            }),
            {
              status: 200,
              headers: {
                "content-type": "application/json",
                "x-ratelimit-reset": String(resetAtSeconds),
              },
            },
          ),
      );

      try {
        await callRpc(config, "getSlot", [], fetchMock as any);
        throw new Error("expected rejection");
      } catch (error) {
        expect(error).toBeInstanceOf(SolanaRpcError);
        const rpcError = error as SolanaRpcError;
        expect(rpcError.kind).toBe("rate_limited");
        expect(rpcError.status).toBe(429);
        // ~5s from now, with tolerance for the second boundary.
        expect(rpcError.retryAfterMs).not.toBeNull();
        expect(rpcError.retryAfterMs!).toBeGreaterThanOrEqual(3500);
        expect(rpcError.retryAfterMs!).toBeLessThanOrEqual(5500);
      }
    });

    it("retries HTTP 429 using Retry-After and succeeds on retry", async () => {
      let callCount = 0;
      const fetchMock = vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          return new Response(JSON.stringify({ error: "rate limit" }), {
            status: 429,
            headers: {
              "content-type": "application/json",
              "retry-after": "0", // immediate retry
            },
          });
        }
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { slot: 100 } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      });

      const res = await callRpcWithRetry(config, "getSlot", [], fetchMock as any, 2);

      expect(res).toEqual({ slot: 100 });
      expect(callCount).toBe(2);

      const metrics = getRpcMetrics();
      expect(metrics.totalRequests).toBe(2);
      expect(metrics.retriesCount).toBe(1);
      expect(metrics.rateLimitResponses).toBe(1);
    });

    it("retries transient 503 and succeeds", async () => {
      let callCount = 0;
      const fetchMock = vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          return new Response("Service Unavailable", { status: 503 });
        }
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 42 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      });

      const res = await callRpcWithRetry(config, "getSlot", [], fetchMock as any, 2);

      expect(res).toBe(42);
      expect(callCount).toBe(2);
    });

    it("fails with rate_limited error when retry budget is exhausted", async () => {
      const fetchMock = vi.fn().mockImplementation(async () => {
        return new Response(JSON.stringify({ error: "rate limit" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "0" },
        });
      });

      await expect(
        callRpcWithRetry(config, "getSlot", [], fetchMock as any, 2),
      ).rejects.toMatchObject({
        kind: "rate_limited",
      });

      const metrics = getRpcMetrics();
      expect(metrics.totalRequests).toBe(3); // 1 initial + 2 retries
      expect(metrics.retriesCount).toBe(2);
      expect(metrics.rateLimitResponses).toBe(3);
    });

    it("does not retry permanent errors like 401 Unauthorized", async () => {
      let callCount = 0;
      const fetchMock = vi.fn().mockImplementation(async () => {
        callCount++;
        return new Response(JSON.stringify({ error: "unauthorized" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      });

      await expect(
        callRpcWithRetry(config, "getSlot", [], fetchMock as any, 3),
      ).rejects.toMatchObject({
        kind: "unauthorized",
      });

      expect(callCount).toBe(1); // No retries
    });
  });
});

// ---------------------------------------------------------------------------
// Window 2 — 100-response rate-limit / connection-loss storms
// ---------------------------------------------------------------------------

describe("Window 2 — RPC 429 & connection-loss storms", () => {
  const config: RpcConfig = {
    url: "https://storm.example.invalid/secret-key",
    host: "storm.example.invalid",
    timeoutMs: 2000,
  };

  beforeEach(() => {
    resetRpcMetrics();
  });

  function trackUnhandledRejections() {
    let count = 0;
    const handler = () => {
      count += 1;
    };
    process.on("unhandledRejection", handler);
    return () => {
      process.off("unhandledRejection", handler);
      return count;
    };
  }

  it("survives 100 consecutive HTTP 429 responses with bounded retries and no leaks", async () => {
    const limiter = new RpcConcurrencyLimiter(100, 200);
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "rate limit" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "0" },
        }),
    );
    const stopTracking = trackUnhandledRejections();

    try {
      const results = await Promise.all(
        Array.from({ length: 100 }, () =>
          callRpcWithRetry(config, "getSlot", [], fetchMock as never, undefined, {
            limiter,
          }).then(
            () => ({ ok: true as const }),
            (error: unknown) => ({ ok: false as const, error }),
          ),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      for (const result of results) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toBeInstanceOf(SolanaRpcError);
          expect((result.error as SolanaRpcError).kind).toBe("rate_limited");
        }
      }

      // Every call exhausts the retry budget: 1 initial attempt + 3 retries.
      expect(fetchMock).toHaveBeenCalledTimes(400);

      const metrics = getRpcMetrics();
      expect(metrics.totalRequests).toBe(400);
      expect(metrics.retriesCount).toBe(300);
      expect(metrics.rateLimitResponses).toBe(400);
      expect(metrics.activeRequests).toBe(0);
      expect(metrics.queueDepth).toBe(0);
      expect(limiter.getActiveCount()).toBe(0);
      expect(limiter.getQueueDepth()).toBe(0);
    } finally {
      expect(stopTracking()).toBe(0);
    }
  });

  it("survives 100 consecutive connection failures with no uncaught rejections", async () => {
    const limiter = new RpcConcurrencyLimiter(100, 200);
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const stopTracking = trackUnhandledRejections();

    try {
      const results = await Promise.all(
        Array.from({ length: 100 }, () =>
          callRpcWithRetry(config, "getTransaction", [], fetchMock as never, 2, {
            limiter,
          }).then(
            () => ({ ok: true as const }),
            (error: unknown) => ({ ok: false as const, error }),
          ),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      for (const result of results) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toBeInstanceOf(SolanaRpcError);
          expect((result.error as SolanaRpcError).kind).toBe("network");
        }
      }

      // 1 initial attempt + 2 retries per call.
      expect(fetchMock).toHaveBeenCalledTimes(300);
      const metrics = getRpcMetrics();
      expect(metrics.totalRequests).toBe(300);
      expect(metrics.retriesCount).toBe(200);
      expect(metrics.activeRequests).toBe(0);
      expect(limiter.getActiveCount()).toBe(0);
      expect(limiter.getQueueDepth()).toBe(0);
    } finally {
      expect(stopTracking()).toBe(0);
    }
  });

  it("classifies 100 JSON-RPC rate-limit errors inside HTTP 200 as rate_limited", async () => {
    const limiter = new RpcConcurrencyLimiter(100, 200);
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "rate" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );

    const results = await Promise.all(
      Array.from({ length: 100 }, () =>
        callRpcWithRetry(config, "getSlot", [], fetchMock as never, 0, { limiter }).then(
          () => ({ ok: true as const }),
          (error: unknown) => ({ ok: false as const, error }),
        ),
      ),
    );

    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect((result.error as SolanaRpcError).kind).toBe("rate_limited");
      }
    }

    expect(fetchMock).toHaveBeenCalledTimes(100);
    expect(getRpcMetrics().rateLimitResponses).toBe(100);
    expect(getRpcMetrics().activeRequests).toBe(0);
    expect(limiter.getActiveCount()).toBe(0);
  });

  it("releases every abort listener across a burst of retried calls", async () => {
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, "addEventListener");
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
    const limiter = new RpcConcurrencyLimiter(50, 200);
    const fetchMock = vi.fn(
      async () => new Response("{}", { status: 429, headers: { "retry-after": "0" } }),
    );

    await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        callRpcWithRetry(config, "getSlot", [], fetchMock as never, 2, {
          limiter,
          signal: controller.signal,
        }),
      ),
    );

    expect(addSpy.mock.calls.length).toBeGreaterThan(0);
    expect(removeSpy.mock.calls.length).toBe(addSpy.mock.calls.length);
    expect(limiter.getActiveCount()).toBe(0);
    expect(limiter.getQueueDepth()).toBe(0);
  });

  it("releases unread 401/429/503 response bodies during a storm", async () => {
    for (const status of [401, 429, 503]) {
      const cancel = vi.fn().mockResolvedValue(undefined);
      const response = {
        status,
        ok: false,
        headers: new Headers(status === 429 ? { "retry-after": "0" } : {}),
        body: { cancel },
      };
      const fetchMock = vi.fn(async () => response);

      await expect(
        callRpc(config, "getSlot", [], fetchMock as unknown as typeof fetch),
      ).rejects.toBeInstanceOf(SolanaRpcError);

      expect(cancel).toHaveBeenCalledTimes(1);
    }
  });

  function hangingFetchMock() {
    return vi.fn(
      (_url: string, init: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          const abort = () => {
            const error = new Error("The operation was aborted");
            error.name = "AbortError";
            reject(error);
          };
          if (init.signal?.aborted) {
            abort();
            return;
          }
          init.signal?.addEventListener("abort", abort, { once: true });
        }),
    );
  }

  it("survives 100 consecutive RPC timeouts without hanging or leaking", async () => {
    const limiter = new RpcConcurrencyLimiter(100, 200);
    const timeoutConfig: RpcConfig = { ...config, timeoutMs: 5 };
    const fetchMock = hangingFetchMock();
    const stopTracking = trackUnhandledRejections();

    try {
      const results = await Promise.all(
        Array.from({ length: 100 }, () =>
          callRpcWithRetry(timeoutConfig, "getSlot", [], fetchMock as never, 0, {
            limiter,
          }).then(
            () => ({ ok: true as const }),
            (error: unknown) => ({ ok: false as const, error }),
          ),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      for (const result of results) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toBeInstanceOf(SolanaRpcError);
          expect((result.error as SolanaRpcError).kind).toBe("timeout");
        }
      }

      expect(fetchMock).toHaveBeenCalledTimes(100);
      const metrics = getRpcMetrics();
      expect(metrics.totalRequests).toBe(100);
      expect(metrics.activeRequests).toBe(0);
      expect(metrics.queueDepth).toBe(0);
      expect(limiter.getActiveCount()).toBe(0);
      expect(limiter.getQueueDepth()).toBe(0);
    } finally {
      expect(stopTracking()).toBe(0);
    }
  });

  it("retries timeouts within the bounded budget and then fails closed", async () => {
    const limiter = new RpcConcurrencyLimiter(20, 40);
    const timeoutConfig: RpcConfig = { ...config, timeoutMs: 2 };
    const fetchMock = hangingFetchMock();
    const stopTracking = trackUnhandledRejections();

    try {
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          callRpcWithRetry(timeoutConfig, "getTransaction", [], fetchMock as never, 2, {
            limiter,
          }).then(
            () => ({ ok: true as const }),
            (error: unknown) => ({ ok: false as const, error }),
          ),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      for (const result of results) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect((result.error as SolanaRpcError).kind).toBe("timeout");
        }
      }

      // 1 initial attempt + 2 retries per call, then the budget is exhausted.
      expect(fetchMock).toHaveBeenCalledTimes(30);
      expect(getRpcMetrics().retriesCount).toBe(20);
      expect(getRpcMetrics().activeRequests).toBe(0);
      expect(limiter.getActiveCount()).toBe(0);
      expect(limiter.getQueueDepth()).toBe(0);
    } finally {
      expect(stopTracking()).toBe(0);
    }
  });
});
