import { describe, expect, it, vi } from "vitest";
import {
  SPL_TOKEN_2022_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
  TOKEN_MINT_TRACKING_ERROR,
  assertTrackableWalletAddress,
  classifyTrackableAddress,
} from "./token-address-guard.server";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
const RPC_CONFIG = {
  url: "https://rpc.example.test/",
  host: "rpc.example.test",
  timeoutMs: 1_000,
};

function rpcJson(result: unknown) {
  return {
    jsonrpc: "2.0",
    id: 1,
    result,
  };
}

function rpcResponse(result: unknown): typeof fetch {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(rpcJson(result)), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  ) as unknown as typeof fetch;
}

function parsedTokenAccount(
  owner: string,
  parsedType: string,
  space: number,
): { value: Record<string, unknown> } {
  return {
    value: {
      data: { program: "spl-token", parsed: { type: parsedType, info: {} }, space },
      executable: false,
      lamports: 1_461_600,
      owner,
      rentEpoch: 0,
      space,
    },
  };
}

describe("token-address-guard", () => {
  it("classifies an SPL Token mint as token-mint", async () => {
    const fetchImpl = rpcResponse(parsedTokenAccount(SPL_TOKEN_PROGRAM_ID, "mint", 82));

    await expect(
      classifyTrackableAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl }),
    ).resolves.toBe("token-mint");
  });

  it("classifies a Token-2022 mint as token-mint", async () => {
    const fetchImpl = rpcResponse(parsedTokenAccount(SPL_TOKEN_2022_PROGRAM_ID, "mint", 82));

    await expect(
      classifyTrackableAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl }),
    ).resolves.toBe("token-mint");
  });

  it("allows a token account (only mints are rejected)", async () => {
    const fetchImpl = rpcResponse(parsedTokenAccount(SPL_TOKEN_PROGRAM_ID, "account", 165));

    await expect(
      classifyTrackableAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl }),
    ).resolves.toBe("wallet");
  });

  it("allows a token-program multisig", async () => {
    const fetchImpl = rpcResponse(parsedTokenAccount(SPL_TOKEN_PROGRAM_ID, "multisig", 355));

    await expect(
      classifyTrackableAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl }),
    ).resolves.toBe("wallet");
  });

  it("allows a system-owned wallet", async () => {
    const fetchImpl = rpcResponse({
      value: {
        data: ["", "base64"],
        executable: false,
        lamports: 1_000_000_000,
        owner: SYSTEM_PROGRAM_ID,
        rentEpoch: 0,
        space: 0,
      },
    });

    await expect(
      classifyTrackableAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl }),
    ).resolves.toBe("wallet");
  });

  it("allows a never-funded address with no account", async () => {
    const fetchImpl = rpcResponse({ value: null });

    await expect(
      classifyTrackableAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl }),
    ).resolves.toBe("wallet");
  });

  it("allows executable programs", async () => {
    const fetchImpl = rpcResponse({
      value: {
        data: ["", "base64"],
        executable: true,
        lamports: 1,
        owner: "BPFLoaderUpgradeab1e11111111111111111111111",
        rentEpoch: 0,
        space: 36,
      },
    });

    await expect(
      classifyTrackableAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl }),
    ).resolves.toBe("wallet");
  });

  it("asks the RPC for jsonParsed account data", async () => {
    const fetchImpl = rpcResponse({ value: null });

    await classifyTrackableAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl });

    const call = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body.method).toBe("getAccountInfo");
    expect(body.params).toEqual([MINT, { encoding: "jsonParsed", commitment: "confirmed" }]);
  });

  it("returns unknown (fail-open) when no RPC is configured", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    await expect(classifyTrackableAddress(MINT, { rpcConfig: null, fetchImpl })).resolves.toBe(
      "unknown",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns unknown (fail-open) in unit tests without touching the network", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    await expect(
      classifyTrackableAddress(MINT, { env: { VITEST: "true" }, fetchImpl }),
    ).resolves.toBe("unknown");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns unknown (fail-open) when the RPC errors", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("upstream unavailable", { status: 503 }),
    ) as unknown as typeof fetch;

    await expect(
      classifyTrackableAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl }),
    ).resolves.toBe("unknown");
  });

  it("rejects only mints through the tracking assertion", async () => {
    const mintFetch = rpcResponse(parsedTokenAccount(SPL_TOKEN_PROGRAM_ID, "mint", 82));
    const walletFetch = rpcResponse({ value: null });

    await expect(
      assertTrackableWalletAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl: mintFetch }),
    ).resolves.toEqual({ ok: false, error: TOKEN_MINT_TRACKING_ERROR });

    await expect(
      assertTrackableWalletAddress(MINT, { rpcConfig: RPC_CONFIG, fetchImpl: walletFetch }),
    ).resolves.toEqual({ ok: true });
  });
});
