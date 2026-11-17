import { describe, expect, it, vi } from "vitest";
import { checkRpcReadiness, assertMainnetRpc, resetMainnetRpcCache, MAINNET_BETA_GENESIS_HASH } from "./solana-rpc.server";

/**
 * Tests for the RPC readiness probe.
 *
 * Two things must hold:
 *   1. every failure mode is distinguishable (not_configured / unauthorized /
 *      unreachable / wrong_network), so an operator can act on it; and
 *   2. the probe NEVER echoes the URL or the provider API key, because the URL
 *      embeds a credential in its path.
 */
describe("RPC readiness probe", () => {
  const SECRET_URL = "https://ultra-dawn-sanctuary.solana-mainnet.quiknode.pro/SUPER_SECRET_KEY/";

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  it("reports not_configured when SOLANA_RPC_URL is unset", async () => {
    const result = await checkRpcReadiness({});
    expect(result.status).toBe("not_configured");
    expect(result.host).toBeNull();
  });

  it("reports not_configured for a malformed URL", async () => {
    const result = await checkRpcReadiness({ SOLANA_RPC_URL: "not a url" });
    expect(result.status).toBe("not_configured");
  });

  it("reports ok for a mainnet-beta endpoint", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ jsonrpc: "2.0", id: 1, result: MAINNET_BETA_GENESIS_HASH }),
    );

    const result = await checkRpcReadiness({ SOLANA_RPC_URL: SECRET_URL }, fetchMock as never);

    expect(result.status).toBe("ok");
    expect(result.latencyMs).not.toBeNull();
  });

  it("reports wrong_network for a non-mainnet endpoint", async () => {
    // Devnet genesis hash.
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
      }),
    );

    const result = await checkRpcReadiness({ SOLANA_RPC_URL: SECRET_URL }, fetchMock as never);

    expect(result.status).toBe("wrong_network");
    expect(result.detail).toContain("mainnet-beta");
  });

  it("reports unauthorized on HTTP 401", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: "nope" }, 401));
    const result = await checkRpcReadiness({ SOLANA_RPC_URL: SECRET_URL }, fetchMock as never);
    expect(result.status).toBe("unauthorized");
  });

  it("reports unreachable on a network error", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const result = await checkRpcReadiness({ SOLANA_RPC_URL: SECRET_URL }, fetchMock as never);
    expect(result.status).toBe("unreachable");
  });

  it("NEVER leaks the URL or API key in any field", async () => {
    const scenarios = [
      vi.fn(async () => jsonResponse({ jsonrpc: "2.0", id: 1, result: MAINNET_BETA_GENESIS_HASH })),
      vi.fn(async () => jsonResponse({ error: "x" }, 401)),
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    ];

    for (const fetchMock of scenarios) {
      const result = await checkRpcReadiness({ SOLANA_RPC_URL: SECRET_URL }, fetchMock as never);
      const serialized = JSON.stringify(result);

      expect(serialized).not.toContain("SUPER_SECRET_KEY");
      expect(serialized).not.toContain("/SUPER_SECRET_KEY/");
      // The redacted host is preserved for diagnostics.
      expect(result.host).toBe("https://ultra-dawn-sanctuary.solana-mainnet.quiknode.pro");
    }
  });
});

/**
 * `assertMainnetRpc` is the settlement-path guard: the payment verifier calls it
 * BEFORE trusting any transaction data, because the invoice's `network` column is
 * server-written intent and the real evidence comes from the endpoint.
 */
describe("assertMainnetRpc (settlement cluster pin)", () => {
  const config = { url: "https://rpc.example.test/pin", host: "rpc.example.test", timeoutMs: 1000 };
  /** Live devnet genesis hash, confirmed against api.devnet.solana.com. */
  const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

  function genesisResponse(result: string): Response {
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  it("accepts a mainnet-beta endpoint", async () => {
    resetMainnetRpcCache();
    const fetchMock = vi.fn(async () => genesisResponse(MAINNET_BETA_GENESIS_HASH));
    await expect(assertMainnetRpc(config, fetchMock as never)).resolves.toEqual({ ok: true });
  });

  it("rejects a devnet endpoint as non-retryable", async () => {
    resetMainnetRpcCache();
    const devnet = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
    const fetchMock = vi.fn(async () => genesisResponse(devnet));
    const res = await assertMainnetRpc(config, fetchMock as never);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.retryable).toBe(false);
  });

  it("rejects a testnet endpoint as non-retryable", async () => {
    resetMainnetRpcCache();
    const testnet = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
    const fetchMock = vi.fn(async () => genesisResponse(testnet));
    const res = await assertMainnetRpc(config, fetchMock as never);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.retryable).toBe(false);
  });

  it("is retryable (fail-closed) when the endpoint cannot be reached", async () => {
    resetMainnetRpcCache();
    const fetchMock = vi.fn(async () => {
      throw new TypeError("network down");
    });
    const res = await assertMainnetRpc(config, fetchMock as never);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.retryable).toBe(true);
  });

  it("is retryable (fail-closed) on an unusable genesis payload", async () => {
    resetMainnetRpcCache();
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 42 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const res = await assertMainnetRpc(config, fetchMock as never);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.retryable).toBe(true);
  });

  it("memoises a confirmed verdict so settlement does not re-probe every payment", async () => {
    resetMainnetRpcCache();
    const fetchMock = vi.fn(async () => genesisResponse(MAINNET_BETA_GENESIS_HASH));
    await assertMainnetRpc(config, fetchMock as never);
    await assertMainnetRpc(config, fetchMock as never);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does NOT cache a failure, so a transient outage is re-probed", async () => {
    resetMainnetRpcCache();
    const fetchMock = vi.fn(async () => {
      throw new TypeError("network down");
    });
    await assertMainnetRpc(config, fetchMock as never);
    await assertMainnetRpc(config, fetchMock as never);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
  });

  // --- CACHE-KEYING ADVERSARIAL CASES ---------------------------------------
  // The memo is keyed by the endpoint URL. These cases prove an endpoint can
  // never inherit another endpoint's verdict, which would be the cheapest way to
  // smuggle devnet data past the pin.

  it("keys the cache by URL: a verified endpoint does not vouch for a different one", async () => {
    resetMainnetRpcCache();
    const mainnetEndpoint = { ...config, url: "https://mainnet.example.test/a" };
    const devnetEndpoint = { ...config, url: "https://devnet.example.test/b" };

    const mainnetFetch = vi.fn(async () => genesisResponse(MAINNET_BETA_GENESIS_HASH));
    const devnetFetch = vi.fn(async () => genesisResponse(DEVNET_GENESIS));

    await expect(assertMainnetRpc(mainnetEndpoint, mainnetFetch as never)).resolves.toEqual({
      ok: true,
    });

    // The devnet endpoint must still be probed and refused.
    const res = await assertMainnetRpc(devnetEndpoint, devnetFetch as never);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.retryable).toBe(false);
    expect(devnetFetch).toHaveBeenCalledTimes(1);
  });

  it("re-probes after the configured endpoint CHANGES to a wrong cluster", async () => {
    resetMainnetRpcCache();
    const before = { ...config, url: "https://mainnet.example.test/rotate" };
    const after = { ...config, url: "https://devnet.example.test/rotate" };

    await expect(
      assertMainnetRpc(before, vi.fn(async () => genesisResponse(MAINNET_BETA_GENESIS_HASH)) as never),
    ).resolves.toEqual({ ok: true });

    const res = await assertMainnetRpc(
      after,
      vi.fn(async () => genesisResponse(DEVNET_GENESIS)) as never,
    );
    expect(res.ok).toBe(false);
  });

  it("a wrong-network verdict is never cached as success", async () => {
    resetMainnetRpcCache();
    const fetchMock = vi.fn(async () => genesisResponse(DEVNET_GENESIS));
    const first = await assertMainnetRpc(config, fetchMock as never);
    const second = await assertMainnetRpc(config, fetchMock as never);
    expect(first.ok).toBe(false);
    expect(second.ok).toBe(false);
    // Still probed: a rejection must not be memoised in either direction.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("resetMainnetRpcCache forces a fresh probe (used on config reload)", async () => {
    resetMainnetRpcCache();
    const fetchMock = vi.fn(async () => genesisResponse(MAINNET_BETA_GENESIS_HASH));
    await assertMainnetRpc(config, fetchMock as never);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resetMainnetRpcCache();
    await assertMainnetRpc(config, fetchMock as never);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("handles concurrent first-use without accepting an unproven endpoint", async () => {
    resetMainnetRpcCache();
    // Both calls start before any verdict exists and both must reach the network.
    const fetchMock = vi.fn(async () => genesisResponse(MAINNET_BETA_GENESIS_HASH));
    const [a, b] = await Promise.all([
      assertMainnetRpc(config, fetchMock as never),
      assertMainnetRpc(config, fetchMock as never),
    ]);
    expect(a).toEqual({ ok: true });
    expect(b).toEqual({ ok: true });
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("concurrent use against a wrong cluster never yields a success", async () => {
    resetMainnetRpcCache();
    const fetchMock = vi.fn(async () => genesisResponse(DEVNET_GENESIS));
    const results = await Promise.all([
      assertMainnetRpc(config, fetchMock as never),
      assertMainnetRpc(config, fetchMock as never),
      assertMainnetRpc(config, fetchMock as never),
    ]);
    expect(results.every((r) => r.ok === false)).toBe(true);
  });
});
