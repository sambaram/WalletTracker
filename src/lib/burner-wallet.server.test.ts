import { beforeEach, describe, expect, it } from "vitest";
import { probeBurnerRotation, resetBurnerProbeCache } from "./burner-wallet.server";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const BURNER = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const NOW = Date.parse("2026-11-28T12:00:00.000Z");
const ENV = { SOLANA_RPC_URL: "https://rpc.example.invalid" };

function hint(lamports = "15000000000") {
  return { destination: BURNER, lamports };
}

function mockFetch(result: unknown): { fetchImpl: typeof fetch; calls: () => number } {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls: () => calls };
}

describe("probeBurnerRotation", () => {
  beforeEach(() => resetBurnerProbeCache());

  it("marks a zero-history destination as a fresh burner", async () => {
    const fetcher = mockFetch([]);
    const intel = await probeBurnerRotation(WALLET, hint(), {
      nowMs: NOW,
      env: ENV,
      fetchImpl: fetcher.fetchImpl,
    });

    expect(intel).toMatchObject({
      destination: BURNER,
      sourceAddress: WALLET,
      sol: 15,
      destinationIsFresh: true,
      destinationLabel: null,
    });
  });

  it("does not flag a destination with prior transactions", async () => {
    const fetcher = mockFetch([{ signature: "prior-sig", slot: 1 }]);
    const intel = await probeBurnerRotation(WALLET, hint(), {
      nowMs: NOW,
      env: ENV,
      fetchImpl: fetcher.fetchImpl,
    });

    expect(intel?.destinationIsFresh).toBe(false);
  });

  it("rejects sub-threshold amounts without an RPC call", async () => {
    const fetcher = mockFetch([]);
    await expect(
      probeBurnerRotation(WALLET, hint("500000000"), {
        nowMs: NOW,
        env: ENV,
        fetchImpl: fetcher.fetchImpl,
      }),
    ).resolves.toBeNull();
    expect(fetcher.calls()).toBe(0);
  });

  it("rejects invalid addresses and self-transfers", async () => {
    const fetcher = mockFetch([]);
    await expect(
      probeBurnerRotation(
        WALLET,
        { destination: "not-an-address", lamports: "2000000000" },
        {
          nowMs: NOW,
          env: ENV,
          fetchImpl: fetcher.fetchImpl,
        },
      ),
    ).resolves.toBeNull();
    await expect(
      probeBurnerRotation(
        WALLET,
        { destination: WALLET, lamports: "2000000000" },
        {
          nowMs: NOW,
          env: ENV,
          fetchImpl: fetcher.fetchImpl,
        },
      ),
    ).resolves.toBeNull();
  });

  it("caches freshness per destination", async () => {
    const fetcher = mockFetch([]);
    await probeBurnerRotation(WALLET, hint(), {
      nowMs: NOW,
      env: ENV,
      fetchImpl: fetcher.fetchImpl,
    });
    await probeBurnerRotation(WALLET, hint(), {
      nowMs: NOW + 1_000,
      env: ENV,
      fetchImpl: fetcher.fetchImpl,
    });

    expect(fetcher.calls()).toBe(1);
  });

  it("fails open when the RPC probe throws", async () => {
    const failing = (async () => {
      throw new Error("rpc_down");
    }) as unknown as typeof fetch;
    await expect(
      probeBurnerRotation(WALLET, hint(), { nowMs: NOW, env: ENV, fetchImpl: failing }),
    ).resolves.toBeNull();
  });
});
