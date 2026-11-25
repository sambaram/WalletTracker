import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OFAC_SDN_SOLANA_SEED,
  checkLocalOfacSanction,
  findSanctionedAddresses,
  parseOfacSdnCsvForSolana,
} from "./aml-sanctions";
import {
  _resetAmlCachesForTesting,
  refreshOfacSdnSolanaFeed,
  screenAddressLayer1Sync,
  screenSolanaAddressAml,
} from "./aml-screening.server";
import { getWalletAuthChallenge, _resetChallengeStore } from "./wallet/auth.server";
import { settleVerifiedPayment } from "./billing-settlement.server";
import { CADELYT_BILLING_ADDRESS } from "./solana-payment.server";

const CLEAN_WALLET = "suqh5sHtr8HyJ7q8scBimULPkPpA557prMG47xCHQfK";
const SANCTIONED_OFAC_SOL_1 = "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi";
const SANCTIONED_OFAC_SOL_2 = "6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U";

afterEach(() => {
  _resetAmlCachesForTesting();
  _resetChallengeStore();
});

describe("AML & Sanctions Screening Suite", () => {
  it("flags all built-in official OFAC SDN Solana addresses in 0ms", () => {
    expect(OFAC_SDN_SOLANA_SEED.length).toBeGreaterThanOrEqual(4);
    for (const entry of OFAC_SDN_SOLANA_SEED) {
      const check = checkLocalOfacSanction(entry.address);
      expect(check.sanctioned).toBe(true);
      expect(check.entry?.address).toBe(entry.address);
    }

    const clean = checkLocalOfacSanction(CLEAN_WALLET);
    expect(clean.sanctioned).toBe(false);
    expect(clean.entry).toBeNull();
  });

  it("parses official US Treasury OFAC sdn.csv Digital Currency Address - SOL entries", () => {
    const sampleCsv = [
      `56360,"SOKOLOVSKI, Rolan","individual","ILLICIT-DRUGS-EO14059",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"Digital Currency Address - SOL ${SANCTIONED_OFAC_SOL_1}; alt. Digital Currency Address - SOL 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU; Passport P123"`,
      `99999,"CLEAN ENTITY",-0- ,"NONE",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"Digital Currency Address - SOL not-valid-addr;"`,
    ].join("\n");

    const parsed = parseOfacSdnCsvForSolana(sampleCsv);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      address: SANCTIONED_OFAC_SOL_1,
      list: "OFAC_SDN",
      entityName: "SOKOLOVSKI, Rolan",
      program: "ILLICIT-DRUGS-EO14059",
      uid: "56360",
    });
    expect(parsed[1]?.address).toBe("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
  });

  it("updates Layer 1 screening dynamically when live OFAC SDN feed refreshes", async () => {
    const dynamicTarget = "Vote111111111111111111111111111111111111111";
    expect(screenAddressLayer1Sync(dynamicTarget).allowed).toBe(true);

    const mockFetch = vi.fn(async () => {
      return new Response(
        `77777,"TEST SANCTIONED","individual","CYBER2",-0-,-0-,-0-,-0-,-0-,-0-,-0-,"Digital Currency Address - SOL ${dynamicTarget}"`,
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const refreshed = await refreshOfacSdnSolanaFeed(mockFetch, true);
    expect(refreshed).toEqual({ refreshed: true, count: 1 });

    const verdict = screenAddressLayer1Sync(dynamicTarget);
    expect(verdict.allowed).toBe(false);
    expect(verdict.sanctioned).toBe(true);
    expect(verdict.layer).toBe("ofac_sdn_live");
    expect(verdict.program).toBe("CYBER2");
  });

  it("enforces AML_CUSTOM_BLOCKLIST synchronously in Layer 1", async () => {
    const blocked = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
    const verdict = await screenSolanaAddressAml(blocked, {
      env: { AML_CUSTOM_BLOCKLIST: `${blocked}, invalid` },
      skipScorechain: true,
      skipDbLookup: true,
      skipLiveFeedRefresh: true,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.sanctioned).toBe(true);
    expect(verdict.layer).toBe("custom_blocklist");
  });

  it("queries Scorechain Free Sanctions API in Layer 2 with x-api-key and caches responses", async () => {
    const target = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`https://sanctions.api.scorechain.com/v1/addresses/${target}`);
      expect((init?.headers as Record<string, string>)?.["x-api-key"]).toBe("sc_test_key");
      return new Response(
        JSON.stringify({
          isSanctioned: true,
          lists: [{ listName: "EU_SANCTIONS", entityName: "Lazarus Group" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const first = await screenSolanaAddressAml(target, {
      env: { SCORECHAIN_API_KEY: "sc_test_key" },
      fetchImpl: mockFetch,
      skipDbLookup: true,
      skipLiveFeedRefresh: true,
    });
    expect(first.allowed).toBe(false);
    expect(first.sanctioned).toBe(true);
    expect(first.layer).toBe("scorechain_api");
    expect(first.program).toBe("EU_SANCTIONS");

    // Second call uses in-memory cache rather than spending Scorechain quota
    const second = await screenSolanaAddressAml(target, {
      env: { SCORECHAIN_API_KEY: "sc_test_key" },
      fetchImpl: mockFetch,
      skipDbLookup: true,
      skipLiveFeedRefresh: true,
    });
    expect(second.allowed).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("supports fail-open by default and optional fail-closed mode when Scorechain returns 429", async () => {
    const target = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    const mockFetch429 = vi.fn(async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch;

    const failOpen = await screenSolanaAddressAml(target, {
      env: { SCORECHAIN_API_KEY: "sc_test_key" },
      fetchImpl: mockFetch429,
      skipDbLookup: true,
      skipLiveFeedRefresh: true,
    });
    expect(failOpen.allowed).toBe(true);

    const failClosed = await screenSolanaAddressAml(target, {
      env: { SCORECHAIN_API_KEY: "sc_test_key", AML_FAIL_CLOSED_SCORECHAIN: "true" },
      fetchImpl: mockFetch429,
      skipDbLookup: true,
      skipLiveFeedRefresh: true,
    });
    expect(failClosed.allowed).toBe(false);
    expect(failClosed.layer).toBe("scorechain_unavailable");
  });

  it("identifies sanctioned counterparties across transaction address arrays", () => {
    const hits = findSanctionedAddresses([CLEAN_WALLET, SANCTIONED_OFAC_SOL_2, SANCTIONED_OFAC_SOL_2]);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.address).toBe(SANCTIONED_OFAC_SOL_2);
  });

  it("blocks OFAC-sanctioned Solana addresses at SIWS wallet login challenge", async () => {
    await expect(
      getWalletAuthChallenge({ address: SANCTIONED_OFAC_SOL_1 }),
    ).rejects.toThrow(/AML_SANCTIONED_ADDRESS/);
  });

  it("blocks payment settlement when the on-chain payer wallet (transfer.source) is OFAC-sanctioned", async () => {
    const sig = "5".repeat(88);
    const applyInvoicePayment = vi.fn();

    // Build a valid mainnet-beta RPC fetch where a *sanctioned* wallet paid the exact invoice amount
    const mockRpcFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.method === "getGenesisHash") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" }),
          { status: 200 },
        );
      }
      if (body.method === "getTransaction") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              slot: 300000000,
              blockTime: Math.floor(Date.now() / 1000),
              meta: {
                err: null,
                fee: 5000,
                preBalances: [1_000_000_000, 0],
                postBalances: [949_995_000, 50_000_000],
              },
              transaction: {
                message: {
                  accountKeys: [SANCTIONED_OFAC_SOL_1, CADELYT_BILLING_ADDRESS],
                  instructions: [
                    {
                      program: "system",
                      parsed: {
                        type: "transfer",
                        info: {
                          source: SANCTIONED_OFAC_SOL_1,
                          destination: CADELYT_BILLING_ADDRESS,
                          lamports: 50_000_000,
                        },
                      },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const outcome = await settleVerifiedPayment(
      {
        config: { url: "https://rpc.example.com", host: "rpc.example.com", timeoutMs: 5000, tier: "pro", isDedicated: true },
        invoice: {
          id: "inv-aml-1",
          userId: "clean-user-uuid",
          planId: "pro",
          amountLamports: 50_000_000n,
          recipientAddress: CADELYT_BILLING_ADDRESS,
          status: "pending",
          expiresAt: new Date(Date.now() + 3600_000),
          createdAt: new Date(Date.now() - 60_000),
        },
        userId: "clean-user-uuid",
        signature: sig,
        fetchImpl: mockRpcFetch,
      },
      {
        applyInvoicePayment,
        isSignatureReused: async () => false,
        invoiceAlreadySettled: async () => false,
      },
    );

    expect(outcome.status).toBe("rejected");
    expect(outcome.verification.status).toBe("sanctioned_payer");
    expect(outcome.verification.senderAddress).toBe(SANCTIONED_OFAC_SOL_1);
    expect(applyInvoicePayment).not.toHaveBeenCalled();
  });
});
