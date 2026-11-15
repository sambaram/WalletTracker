import { describe, expect, it, vi } from "vitest";
import { checkRpcReadiness, MAINNET_BETA_GENESIS_HASH } from "./solana-rpc.server";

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
