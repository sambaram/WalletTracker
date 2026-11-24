import { describe, expect, it, vi } from "vitest";
import {
  SolanaRpcError,
  callRpcWithRetry,
  getSignaturesForAddress,
  getTransaction,
  readRpcConfig,
  redactUrl,
  type RpcConfig,
} from "./solana-rpc.server";

const SECRET_URL = "https://rpc.example.com/SUPER-SECRET-API-KEY";
const config: RpcConfig = { url: SECRET_URL, host: "rpc.example.com", timeoutMs: 50 };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("readRpcConfig", () => {
  it("returns null when unconfigured so callers surface a clear error", () => {
    expect(readRpcConfig({})).toBeNull();
    expect(readRpcConfig({ SOLANA_RPC_URL: "   " })).toBeNull();
  });

  it("parses a valid endpoint and clamps the timeout", () => {
    const parsed = readRpcConfig({ SOLANA_RPC_URL: "https://rpc.example.com", SOLANA_RPC_TIMEOUT_MS: "5000" });
    expect(parsed?.host).toBe("rpc.example.com");
    expect(parsed?.timeoutMs).toBe(5000);

    const fallback = readRpcConfig({ SOLANA_RPC_URL: "https://rpc.example.com", SOLANA_RPC_TIMEOUT_MS: "999999" });
    expect(fallback?.timeoutMs).toBe(12000);
  });

  it("rejects a malformed URL and a non-http protocol", () => {
    expect(() => readRpcConfig({ SOLANA_RPC_URL: "not-a-url" })).toThrow(SolanaRpcError);
    expect(() => readRpcConfig({ SOLANA_RPC_URL: "ftp://rpc.example.com" })).toThrow(SolanaRpcError);
  });

  it("supports tier-gated routing between Free (standard) and Pro VIP ($300 node)", () => {
    const env = {
      SOLANA_RPC_URL_FREE: "https://free-node.quicknode.pro/free-key",
      SOLANA_RPC_URL_PRO: "https://pro-node.quicknode.pro/pro-key",
    };

    // Free user routes to free endpoint
    const freeConfig = readRpcConfig(env, false);
    expect(freeConfig?.url).toBe("https://free-node.quicknode.pro/free-key");
    expect(freeConfig?.tier).toBe("free");
    expect(freeConfig?.isDedicated).toBe(false);

    // Pro user routes to dedicated VIP endpoint
    const proConfig = readRpcConfig(env, true);
    expect(proConfig?.url).toBe("https://pro-node.quicknode.pro/pro-key");
    expect(proConfig?.tier).toBe("pro");
    expect(proConfig?.isDedicated).toBe(true);

    // Fallback to SOLANA_RPC_URL if specific tier is not set
    const fallbackEnv = {
      SOLANA_RPC_URL: "https://shared-node.quicknode.pro/shared-key",
    };
    const fallbackFree = readRpcConfig(fallbackEnv, false);
    const fallbackPro = readRpcConfig(fallbackEnv, true);
    expect(fallbackFree?.url).toBe("https://shared-node.quicknode.pro/shared-key");
    expect(fallbackPro?.url).toBe("https://shared-node.quicknode.pro/shared-key");
  });
});

describe("redactUrl", () => {
  it("strips path and query so provider keys never reach logs", () => {
    expect(redactUrl("https://rpc.example.com/secret-key?api-key=abc123")).toBe("https://rpc.example.com");
    expect(redactUrl("nonsense")).toBe("<invalid-url>");
  });
});

describe("getSignaturesForAddress", () => {
  it("returns parsed signatures on success", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: [{ signature: "5" + "a".repeat(63), slot: 100, blockTime: 1700000000, err: null }],
      }),
    );
    const rows = await getSignaturesForAddress(
      config,
      "So11111111111111111111111111111111111111112",
      10,
      fetchMock,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.slot).toBe(100);
  });

  it("maps HTTP 429 to a rate_limited error", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 429));
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toMatchObject({
      kind: "rate_limited",
    });
  });

  it("maps a JSON-RPC 429 code to rate_limited", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: 429, message: "Too many requests" } }),
    );
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toMatchObject({
      kind: "rate_limited",
    });
  });

  it("maps 401/403 to unauthorized", async () => {
    for (const status of [401, 403]) {
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, status));
      await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toMatchObject({
        kind: "unauthorized",
      });
    }
  });

  it("maps a non-JSON body to malformed", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("<html>oops</html>", { status: 200 }));
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toMatchObject({
      kind: "malformed",
    });
  });

  it("maps an unexpected result shape to malformed", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ jsonrpc: "2.0", id: 1, result: { not: "an array" } }),
    );
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toMatchObject({
      kind: "malformed",
    });
  });

  it("maps a network failure to a network error", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toMatchObject({
      kind: "network",
    });
  });

  it("maps an abort to a timeout error", async () => {
    const fetchMock = vi.fn().mockImplementation(() => {
      const error = new Error("aborted");
      error.name = "AbortError";
      return Promise.reject(error);
    });
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toMatchObject({
      kind: "timeout",
    });
  });

  it("clamps the requested limit into a bounded single page", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ jsonrpc: "2.0", id: 1, result: [] }));
    await getSignaturesForAddress(config, "addr", 999_999, fetchMock);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { params: unknown[] };
    const options = body.params[1] as { limit: number };
    expect(options.limit).toBeLessThanOrEqual(1000);
  });
});

describe("getTransaction", () => {
  it("returns null when the RPC has no record (pruned/unavailable)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ jsonrpc: "2.0", id: 1, result: null }));
    await expect(getTransaction(config, "sig", fetchMock)).resolves.toBeNull();
  });

  it("returns parsed data for a valid transaction", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { slot: 5, blockTime: 1700000000, meta: { err: null, fee: 5000 } },
      }),
    );
    const tx = await getTransaction(config, "sig", fetchMock);
    expect(tx?.slot).toBe(5);
    expect(tx?.meta?.fee).toBe(5000);
  });

  it("tolerates missing meta without throwing", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ jsonrpc: "2.0", id: 1, result: { slot: 5 } }));
    const tx = await getTransaction(config, "sig", fetchMock);
    expect(tx?.meta).toBeUndefined();
  });

  it("rejects an unexpected shape as malformed", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ jsonrpc: "2.0", id: 1, result: { slot: "nope" } }));
    await expect(getTransaction(config, "sig", fetchMock)).rejects.toMatchObject({ kind: "malformed" });
  });

  it("supports passing finalized commitment option", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { slot: 5, blockTime: 1700000000, meta: { err: null } },
      }),
    );
    await getTransaction(config, "sig", fetchMock, { commitment: "finalized" });
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { params: unknown[] };
    const rpcOptions = body.params[1] as { commitment?: string };
    expect(rpcOptions.commitment).toBe("finalized");
  });
});

describe("credential safety in error messages", () => {
  it("never includes the RPC URL in a rate-limit error message", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 429));
    try {
      await getSignaturesForAddress(config, "addr", 10, fetchMock);
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(SolanaRpcError);
      const message = (error as Error).message;
      expect(message).not.toContain("SUPER-SECRET-API-KEY");
      expect(message).not.toContain(SECRET_URL);
    }
  });

  it("never includes the RPC URL in an auth error message", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 401));
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toSatisfy((error: unknown) => {
      const message = (error as Error).message;
      return !message.includes("SUPER-SECRET-API-KEY") && !message.includes(SECRET_URL);
    });
  });

  it("never includes the RPC URL in a JSON-RPC error message", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "internal" } }),
    );
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toSatisfy((error: unknown) => {
      const message = (error as Error).message;
      return !message.includes("SUPER-SECRET-API-KEY") && !message.includes(SECRET_URL);
    });
  });

  it("redactUrl removes the credential-bearing path", () => {
    expect(redactUrl(SECRET_URL)).toBe("https://rpc.example.com");
    expect(redactUrl(SECRET_URL)).not.toContain("SUPER-SECRET-API-KEY");
  });

  it("never includes the RPC URL in a network error message", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError(`fetch failed for ${SECRET_URL}`));
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toSatisfy(
      (error: unknown) => {
        const message = (error as Error).message;
        return !message.includes("SUPER-SECRET-API-KEY") && !message.includes(SECRET_URL);
      },
    );
  });

  it("never includes the RPC URL in a timeout error message", async () => {
    const fetchMock = vi.fn().mockImplementation(() => {
      const error = new Error(`aborted while calling ${SECRET_URL}`);
      error.name = "AbortError";
      return Promise.reject(error);
    });
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toSatisfy(
      (error: unknown) => {
        const message = (error as Error).message;
        return !message.includes("SUPER-SECRET-API-KEY") && !message.includes(SECRET_URL);
      },
    );
  });

  it("never echoes provider-supplied error text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32000, message: `internal failure at ${SECRET_URL}` },
      }),
    );
    await expect(getSignaturesForAddress(config, "addr", 10, fetchMock)).rejects.toSatisfy(
      (error: unknown) => {
        const message = (error as Error).message;
        return (
          !message.includes("SUPER-SECRET-API-KEY") &&
          !message.includes(SECRET_URL) &&
          !message.includes("internal failure")
        );
      },
    );
  });

  it("never includes the RPC URL in a retry-exhausted rate-limit message", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 429));
    await expect(
      callRpcWithRetry(config, "getSignaturesForAddress", [], fetchMock, 0),
    ).rejects.toSatisfy((error: unknown) => {
      const message = (error as Error).message;
      return !message.includes("SUPER-SECRET-API-KEY") && !message.includes(SECRET_URL);
    });
  });
});


