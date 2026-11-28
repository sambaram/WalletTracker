import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchTokenTopHolders, resetTokenHoldersCache } from "./token-holders.server";
import type { RpcConfig } from "./solana-rpc.server";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // BONK
const WSOL = "So11111111111111111111111111111111111111112";
const OWNER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const RAYDIUM_AUTHORITY = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";

const CONFIG: RpcConfig = {
  url: "https://rpc.example.test",
  host: "rpc.example.test",
  timeoutMs: 5_000,
};

function jsonResponse(result: unknown, status = 200): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const SUPPLY = {
  context: { slot: 1 },
  value: { amount: "1000000000000", decimals: 6, uiAmount: 1_000_000, uiAmountString: "1000000" },
};

const LARGEST = {
  context: { slot: 1 },
  value: [
    {
      address: "Acct1111111111111111111111111111111111111111",
      amount: "600000000000",
      uiAmount: 600_000,
    },
    {
      address: "Acct2222222222222222222222222222222222222222",
      amount: "400000000000",
      uiAmount: 400_000,
    },
  ],
};

const OWNERS = {
  context: { slot: 1 },
  value: [
    {
      data: {
        program: "spl-token",
        parsed: { info: { owner: RAYDIUM_AUTHORITY } },
        type: "account",
      },
    },
    { data: { program: "spl-token", parsed: { info: { owner: OWNER } }, type: "account" } },
  ],
};

function makeFetch(
  options: {
    largest?: unknown;
    accounts?: unknown;
    failAccounts?: boolean;
    failAll?: boolean;
  } = {},
) {
  const methods: string[] = [];
  const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
    if (options.failAll) throw new Error("network down");
    const body = JSON.parse(String(init?.body ?? "{}")) as { method: string };
    methods.push(body.method);

    if (body.method === "getTokenSupply") return jsonResponse(SUPPLY);
    if (body.method === "getTokenLargestAccounts") {
      return jsonResponse(options.largest ?? LARGEST);
    }
    if (body.method === "getMultipleAccounts") {
      if (options.failAccounts) throw new Error("owner lookup failed");
      return jsonResponse(options.accounts ?? OWNERS);
    }
    return jsonResponse(null);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, methods };
}

describe("fetchTokenTopHolders", () => {
  beforeEach(() => resetTokenHoldersCache());

  it("resolves the wallet behind every large token account", async () => {
    const { fetchImpl, methods } = makeFetch();

    const result = await fetchTokenTopHolders(MINT, { rpcConfig: CONFIG, fetchImpl });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(methods).toEqual(["getTokenSupply", "getTokenLargestAccounts", "getMultipleAccounts"]);
    expect(result.snapshot.decimals).toBe(6);
    expect(result.snapshot.supplyUi).toBe(1_000_000);
    expect(result.snapshot.partial).toBe(false);

    const [largest, second] = result.snapshot.holders;
    expect(largest?.owner).toBe(RAYDIUM_AUTHORITY);
    expect(largest?.kind).toBe("pool");
    expect(largest?.label).toBe("Raydium Authority V4");
    expect(largest?.pctOfSupply).toBe(60);

    expect(second?.owner).toBe(OWNER);
    expect(second?.kind).toBe("wallet");
    expect(second?.pctOfSupply).toBe(40);
  });

  it("caches per mint so repeated lookups cost one batch", async () => {
    const { fetchImpl, methods } = makeFetch();

    await fetchTokenTopHolders(MINT, { rpcConfig: CONFIG, fetchImpl });
    await fetchTokenTopHolders(MINT, { rpcConfig: CONFIG, fetchImpl });

    expect(methods).toHaveLength(3);
  });

  it("marks the snapshot partial instead of inventing owners", async () => {
    const { fetchImpl } = makeFetch({ failAccounts: true });

    const result = await fetchTokenTopHolders(MINT, { rpcConfig: CONFIG, fetchImpl });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.partial).toBe(true);
    expect(result.snapshot.holders).toHaveLength(2);
    for (const holder of result.snapshot.holders) {
      expect(holder.owner).toBeNull();
      expect(holder.kind).toBe("wallet");
      expect(holder.label).toBeNull();
    }
  });

  it("rejects invalid mints and quote assets without touching the RPC", async () => {
    const { fetchImpl, methods } = makeFetch();

    await expect(
      fetchTokenTopHolders("not-a-mint", { rpcConfig: CONFIG, fetchImpl }),
    ).resolves.toMatchObject({ ok: false, error: "invalid_mint" });

    await expect(
      fetchTokenTopHolders(WSOL, { rpcConfig: CONFIG, fetchImpl }),
    ).resolves.toMatchObject({ ok: false, error: "quote_asset" });

    expect(methods).toHaveLength(0);
  });

  it("reports no_holders when every token account is empty", async () => {
    const { fetchImpl } = makeFetch({ largest: { context: { slot: 1 }, value: [] } });

    await expect(
      fetchTokenTopHolders(MINT, { rpcConfig: CONFIG, fetchImpl }),
    ).resolves.toMatchObject({ ok: false, error: "no_holders" });
  });

  it("caps the list at the requested limit", async () => {
    const { fetchImpl } = makeFetch();

    const result = await fetchTokenTopHolders(MINT, { rpcConfig: CONFIG, fetchImpl, limit: 1 });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.snapshot.holders).toHaveLength(1);
  });

  it("fails closed when the RPC is not configured", async () => {
    const { fetchImpl, methods } = makeFetch();

    await expect(fetchTokenTopHolders(MINT, { rpcConfig: null, fetchImpl })).resolves.toMatchObject(
      {
        ok: false,
        error: "rpc_unavailable",
      },
    );
    expect(methods).toHaveLength(0);
  });

  it("reports rpc_failed when the node is unreachable", async () => {
    const { fetchImpl } = makeFetch({ failAll: true });

    await expect(
      fetchTokenTopHolders(MINT, { rpcConfig: CONFIG, fetchImpl }),
    ).resolves.toMatchObject({ ok: false, error: "rpc_failed" });
  });
});
