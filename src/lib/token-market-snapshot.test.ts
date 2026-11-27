import { afterEach, describe, expect, it, vi } from "vitest";
import {
  _resetTokenMarketSnapshotCache,
  resolveTokenMarketSnapshots,
  WSOL_MINT,
} from "./token-intelligence.server";

const WINSTON_MINT = "7YC2VCbnqRVR5RUVEj9RQ73jZEfV7ybNeysytAepump";

function dexFetch(pairs: unknown[]) {
  return vi.fn(
    async () => new Response(JSON.stringify(pairs), { status: 200 }),
  ) as unknown as typeof fetch;
}

afterEach(() => {
  _resetTokenMarketSnapshotCache();
});

describe("resolveTokenMarketSnapshots", () => {
  it("returns the symbol, USD price and market cap used by alert enrichment", async () => {
    const fetchImpl = dexFetch([
      {
        chainId: "solana",
        dexId: "pumpfun",
        baseToken: { address: WINSTON_MINT, name: "Winston", symbol: "WINSTON" },
        priceUsd: "0.00017165",
        marketCap: 1_240_000,
        fdv: 2_100_000,
        liquidity: { usd: 42_000 },
      },
    ]);

    const result = await resolveTokenMarketSnapshots([WINSTON_MINT], { fetchImpl });

    expect(result[WINSTON_MINT]).toEqual({
      symbol: "WINSTON",
      priceUsd: 0.00017165,
      marketCapUsd: 1_240_000,
    });
  });

  it("falls back to FDV when the DEX omits the market cap", async () => {
    const fetchImpl = dexFetch([
      {
        chainId: "solana",
        baseToken: { address: WINSTON_MINT, symbol: "WINSTON" },
        priceUsd: "0.00017165",
        fdv: 2_100_000,
        liquidity: { usd: 42_000 },
      },
    ]);

    const result = await resolveTokenMarketSnapshots([WINSTON_MINT], { fetchImpl });

    expect(result[WINSTON_MINT]?.marketCapUsd).toBe(2_100_000);
  });

  it("labels wrapped SOL as SOL without needing a DEX pair", async () => {
    const fetchImpl = dexFetch([]);

    const result = await resolveTokenMarketSnapshots([WSOL_MINT], { fetchImpl });

    expect(result[WSOL_MINT]?.symbol).toBe("SOL");
    expect(result[WSOL_MINT]?.priceUsd).toBeNull();
  });

  it("caches lookups so a burst of alerts does not re-hit the price API", async () => {
    const fetchImpl = dexFetch([
      {
        chainId: "solana",
        baseToken: { address: WINSTON_MINT, symbol: "WINSTON" },
        priceUsd: "0.00017165",
        liquidity: { usd: 42_000 },
      },
    ]);

    await resolveTokenMarketSnapshots([WINSTON_MINT], { fetchImpl });
    await resolveTokenMarketSnapshots([WINSTON_MINT], { fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("never throws on upstream failure and ignores invalid mints", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network_down");
    }) as unknown as typeof fetch;

    await expect(
      resolveTokenMarketSnapshots(["not-a-mint", WINSTON_MINT], { fetchImpl }),
    ).resolves.toEqual({});
  });
});
