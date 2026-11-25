import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OFAC_SDN_SOLANA_SEED,
  assessTransactionAmlRisk,
  checkLocalOfacSanction,
  findSanctionedAddresses,
  parseOfacSdnCsvForSolana,
} from "./aml-sanctions";
import {
  _resetAmlCachesForTesting,
  refreshOfacSdnSolanaFeed,
  screenAddressLayer1Sync,
  screenSolanaAddressAml,
  traceWalletAmlExposure,
} from "./aml-screening.server";
import { executeScreenWalletAml } from "./aml.functions";
import { normalizeActivity } from "./solana-activity";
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

  it("assesses transaction counterparty OFAC, privacy pool, bridge hops, and dusting deterministically", () => {
    const ofacTx = assessTransactionAmlRisk({
      accountKeys: [CLEAN_WALLET, SANCTIONED_OFAC_SOL_1],
      programIds: ["11111111111111111111111111111111"],
    });
    expect(ofacTx.score).toBe(100);
    expect(ofacTx.level).toBe("critical");
    expect(ofacTx.sanctioned_counterparties).toHaveLength(1);
    expect(ofacTx.signals[0]?.code).toBe("OFAC_COUNTERPARTY");

    const mixerBridgeTx = assessTransactionAmlRisk({
      accountKeys: [CLEAN_WALLET],
      programIds: [
        "4CgyHKuP6yi1vbmcdsArngEKcETR4nZupqYEMk2hEoQd", // Elusiv Privacy Pool
        "wormDTUJ6AWPNvk59vGQbDvGJmqbDTdgWgAqcLBCgUb", // Wormhole Token Bridge
      ],
      solDeltaLamports: 1000n,
      isSigner: false,
    });
    expect(mixerBridgeTx.level).toBe("high");
    expect(mixerBridgeTx.score).toBe(75); // 45 Elusiv + 15 Wormhole + 15 Dusting
    expect(mixerBridgeTx.signals.map((s) => s.code)).toEqual([
      "PRIVACY_MIXER_PROGRAM",
      "CROSS_CHAIN_BRIDGE",
      "DUSTING_INBOUND_MICRO_SOL",
    ]);

    const cleanTx = assessTransactionAmlRisk({
      accountKeys: [CLEAN_WALLET],
      programIds: ["JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"],
      solDeltaLamports: -50_000_000n,
      isSigner: true,
    });
    expect(cleanTx.score).toBe(0);
    expect(cleanTx.level).toBe("low");
    expect(cleanTx.signals).toHaveLength(0);
  });

  it("attaches intelligence.aml in normalizeActivity when tx exists and leaves null when tx is missing", () => {
    const missing = normalizeActivity({ signature: "5".repeat(88) }, null, CLEAN_WALLET);
    expect(missing?.intelligence.aml).toBeNull();

    const dusted = normalizeActivity(
      { signature: "6".repeat(88), slot: 100, blockTime: 1_700_000_000, err: null },
      {
        slot: 100,
        blockTime: 1_700_000_000,
        meta: {
          err: null,
          fee: 5000,
          preBalances: [1_000_000_000, 100_000],
          postBalances: [999_990_000, 105_000],
        },
        transaction: {
          message: {
            accountKeys: [
              { pubkey: "Vote111111111111111111111111111111111111111", signer: true, writable: true },
              { pubkey: CLEAN_WALLET, signer: false, writable: true },
            ],
            instructions: [],
          },
        },
      },
      CLEAN_WALLET,
    );
    expect(dusted?.intelligence.aml?.score).toBe(15);
    expect(dusted?.intelligence.aml?.signals[0]?.code).toBe("DUSTING_INBOUND_MICRO_SOL");
  });

  it("traces 1-hop upstream OFAC funding and bridge/dust exposure in traceWalletAmlExposure", async () => {
    const hopSig1 = "A".repeat(88);
    const hopSig2 = "B".repeat(88);
    const nowTs = Math.floor(Date.now() / 1000);

    const mockRpcFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.method === "getSignaturesForAddress") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: [
              { signature: hopSig1, slot: 310000001, blockTime: nowTs - 10, err: null },
              { signature: hopSig2, slot: 310000002, blockTime: nowTs - 5, err: null },
            ],
          }),
          { status: 200 },
        );
      }
      if (body.method === "getTransaction") {
        const sig = body.params?.[0];
        if (sig === hopSig1) {
          // SANCTIONED_OFAC_SOL_1 funded CLEAN_WALLET with 1 SOL
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                slot: 310000001,
                blockTime: nowTs - 10,
                meta: { err: null, fee: 5000, preBalances: [2_000_000_000, 0], postBalances: [999_995_000, 1_000_000_000] },
                transaction: {
                  message: {
                    accountKeys: [SANCTIONED_OFAC_SOL_1, CLEAN_WALLET],
                    instructions: [
                      {
                        program: "system",
                        parsed: {
                          type: "transfer",
                          info: { source: SANCTIONED_OFAC_SOL_1, destination: CLEAN_WALLET, lamports: 1_000_000_000 },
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
        // hopSig2 interacts with deBridge DLN Source
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              slot: 310000002,
              blockTime: nowTs - 5,
              meta: { err: null, fee: 5000, preBalances: [1_000_000_000], postBalances: [999_995_000] },
              transaction: {
                message: {
                  accountKeys: [CLEAN_WALLET, "src5qyZHqTqecJV4aY6Cb6zDZLMDzrDKKezs22MPHr4"],
                  instructions: [{ programId: "src5qyZHqTqecJV4aY6Cb6zDZLMDzrDKKezs22MPHr4" }],
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const report = await traceWalletAmlExposure(CLEAN_WALLET, {
      rpcConfig: { url: "https://rpc.example.com", host: "rpc.example.com", timeoutMs: 5000, tier: "pro", isDedicated: true },
      fetchImpl: mockRpcFetch,
      skipScorechain: true,
      skipDbLookup: true,
      skipLiveFeedRefresh: true,
    });

    expect(report.directScreening.allowed).toBe(true);
    expect(report.rpcAvailable).toBe(true);
    expect(report.transactionsScanned).toBe(2);
    expect(report.riskScore).toBe(100);
    expect(report.riskLevel).toBe("critical");
    expect(report.sanctionedCounterparties[0]).toMatchObject({
      address: SANCTIONED_OFAC_SOL_1,
      relation: "1_hop_funder",
    });
    expect(report.flaggedPrograms.some((p) => p.name === "deBridge DLN Source")).toBe(true);
  });

  it("blocks burner/peel-chain settlement when clean payer received 1-hop SOL funding from OFAC wallet", async () => {
    const paySig = "C".repeat(88);
    const fundingSig = "D".repeat(88);
    const applyInvoicePayment = vi.fn();

    const mockRpcFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.method === "getGenesisHash") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" }),
          { status: 200 },
        );
      }
      if (body.method === "getSignaturesForAddress") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: [{ signature: fundingSig, slot: 299999999, blockTime: Math.floor(Date.now() / 1000) - 60, err: null }],
          }),
          { status: 200 },
        );
      }
      if (body.method === "getTransaction") {
        const sig = body.params?.[0];
        if (sig === paySig) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                slot: 300000000,
                blockTime: Math.floor(Date.now() / 1000),
                meta: { err: null, fee: 5000, preBalances: [1_000_000_000, 0], postBalances: [949_995_000, 50_000_000] },
                transaction: {
                  message: {
                    accountKeys: [CLEAN_WALLET, CADELYT_BILLING_ADDRESS],
                    instructions: [
                      {
                        program: "system",
                        parsed: {
                          type: "transfer",
                          info: { source: CLEAN_WALLET, destination: CADELYT_BILLING_ADDRESS, lamports: 50_000_000 },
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
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              slot: 299999999,
              blockTime: Math.floor(Date.now() / 1000) - 60,
              meta: { err: null, fee: 5000, preBalances: [2_000_000_000, 0], postBalances: [999_995_000, 1_000_000_000] },
              transaction: {
                message: {
                  accountKeys: [SANCTIONED_OFAC_SOL_2, CLEAN_WALLET],
                  instructions: [
                    {
                      program: "system",
                      parsed: {
                        type: "transfer",
                        info: { source: SANCTIONED_OFAC_SOL_2, destination: CLEAN_WALLET, lamports: 1_000_000_000 },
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
          id: "inv-aml-hop1",
          userId: "clean-user-uuid",
          planId: "pro",
          amountLamports: 50_000_000n,
          recipientAddress: CADELYT_BILLING_ADDRESS,
          status: "pending",
          expiresAt: new Date(Date.now() + 3600_000),
          createdAt: new Date(Date.now() - 60_000),
        },
        userId: "clean-user-uuid",
        signature: paySig,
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
    expect(outcome.verification.message).toMatch(/upstream SOL funding/i);
    expect(applyInvoicePayment).not.toHaveBeenCalled();
  });

  it("validates addresses and delegates AML exposure scan cleanly in executeScreenWalletAml", async () => {
    const bad = await executeScreenWalletAml({ address: "not-a-wallet" });
    expect(bad).toEqual({
      ok: false,
      code: "invalid_address",
      message: "Please provide a valid base58 Solana wallet address.",
    });

    const ok = await executeScreenWalletAml({
      address: CLEAN_WALLET,
      tracer: async (addr) => ({
        address: addr,
        directScreening: {
          allowed: true,
          sanctioned: false,
          riskLevel: "low",
          layer: "clean",
          checkedAt: new Date().toISOString(),
        },
        riskScore: 0,
        riskLevel: "low",
        rpcAvailable: true,
        transactionsScanned: 0,
        upstreamFundersChecked: 0,
        sanctionedCounterparties: [],
        flaggedPrograms: [],
        signals: [],
        hopTraces: [],
        layerStatus: {
          seedCount: 4,
          liveCount: 0,
          liveLoadedAt: null,
          scorechainConfigured: false,
        },
        checkedAt: new Date().toISOString(),
      }),
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.report.address).toBe(CLEAN_WALLET);
      expect(ok.report.riskLevel).toBe("low");
    }
  });
});
