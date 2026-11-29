import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActivityRow } from "./activity.functions";
import { buildAlgorithmicFundingGraph } from "./funding-graph.server";
import {
  _resetTokenIntelligenceCache,
  _resetTokenSafetyCache,
  decodeSplMintBinary,
  encodeBase58,
  evaluateTokenSecurityRisk,
  resolveTokenSafetySnapshots,
  scanTokenSecurityAndMarket,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  USDC_MINT,
} from "./token-intelligence.server";
import {
  computeHerfindahlConcentration,
  computeWalletBehaviorProfile,
  resolveSolanaEntity,
} from "./wallet-intelligence-algo";

const CLEAN_ROOT = "suqh5sHtr8HyJ7q8scBimULPkPpA557prMG47xCHQfK";
const BURNER_HOP1 = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const OFAC_HOP2 = "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi";
const BINANCE_HOT = "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9";
const TEST_MINT_A = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
const TEST_MINT_B = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function buildMockSplMintBuffer(options: {
  mintAuthority?: Uint8Array | null;
  freezeAuthority?: Uint8Array | null;
  supply?: bigint;
  decimals?: number;
  extensions?: Array<{ type: number; data: Uint8Array }>;
}): Buffer {
  const extBytes = (options.extensions ?? []).reduce((sum, e) => sum + 4 + e.data.length, 0);
  const totalSize = extBytes > 0 ? 166 + extBytes : 82;
  const buf = Buffer.alloc(totalSize, 0);

  if (options.mintAuthority) {
    buf.writeUInt32LE(1, 0);
    Buffer.from(options.mintAuthority).copy(buf, 4, 0, 32);
  }
  buf.writeBigUInt64LE(options.supply ?? 1_000_000_000n, 36);
  buf.writeUInt8(options.decimals ?? 6, 44);
  buf.writeUInt8(1, 45); // isInitialized

  if (options.freezeAuthority) {
    buf.writeUInt32LE(1, 46);
    Buffer.from(options.freezeAuthority).copy(buf, 50, 0, 32);
  }

  if (extBytes > 0) {
    buf.writeUInt8(1, 165); // AccountType::Mint
    let offset = 166;
    for (const ext of options.extensions ?? []) {
      buf.writeUInt16LE(ext.type, offset);
      buf.writeUInt16LE(ext.data.length, offset + 2);
      Buffer.from(ext.data).copy(buf, offset + 4);
      offset += 4 + ext.data.length;
    }
  }

  return buf;
}

function makeActivityRow(overrides: Partial<ActivityRow> = {}): ActivityRow {
  return {
    id: overrides.id ?? "row-1",
    signature: overrides.signature ?? "5".repeat(88),
    slot: overrides.slot ?? 300_000_000,
    block_time: overrides.block_time ?? "2026-11-25T10:00:00.000Z",
    status: overrides.status ?? "success",
    fee_lamports: overrides.fee_lamports ?? 5000,
    classification: overrides.classification ?? "swap",
    token_deltas: overrides.token_deltas ?? [],
    created_at: overrides.created_at ?? "2026-11-25T10:00:01.000Z",
    ...overrides,
  };
}

afterEach(() => {
  _resetTokenIntelligenceCache();
});

describe("Algorithmic Intelligence & 2-Hop Funding Graph Suite", () => {
  it("decodes binary 82-byte SPL Mint + Token-2022 TLV extensions deterministically", () => {
    const authBytes = new Uint8Array(32).fill(7);
    const buf = buildMockSplMintBuffer({
      mintAuthority: authBytes,
      freezeAuthority: authBytes,
      supply: 987_654_321n,
      decimals: 9,
      extensions: [
        { type: 14, data: new Uint8Array(32).fill(9) }, // PermanentDelegate
        { type: 9, data: new Uint8Array([2]) }, // DefaultAccountState::Frozen
        { type: 1, data: new Uint8Array(4) }, // TransferFeeConfig
        { type: 16, data: new Uint8Array(32) }, // TransferHook
      ],
    });

    const decoded = decodeSplMintBinary(buf.toString("base64"), TOKEN_2022_PROGRAM_ID);
    expect(decoded.program).toBe("token-2022");
    expect(decoded.decimals).toBe(9);
    expect(decoded.supplyRaw).toBe("987654321");
    expect(decoded.isMintable).toBe(true);
    expect(decoded.isFreezable).toBe(true);
    expect(decoded.mintAuthority).toBe(encodeBase58(authBytes));
    expect(decoded.hasPermanentDelegate).toBe(true);
    expect(decoded.defaultFrozen).toBe(true);
    expect(decoded.hasTransferFee).toBe(true);
    expect(decoded.hasTransferHook).toBe(true);

    const revoked = decodeSplMintBinary(
      buildMockSplMintBuffer({ decimals: 6 }).toString("base64"),
      TOKEN_PROGRAM_ID,
    );
    expect(revoked.program).toBe("spl-token");
    expect(revoked.isMintable).toBe(false);
    expect(revoked.isFreezable).toBe(false);
  });

  it("resolves alert safety only from verified mint accounts and caches it", async () => {
    _resetTokenSafetyCache();
    const revokedBuf = buildMockSplMintBuffer({ decimals: 6 });
    const activeBuf = buildMockSplMintBuffer({
      mintAuthority: new Uint8Array(32).fill(7),
      freezeAuthority: null,
      decimals: 6,
    });
    const mintRevoked = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
    const mintActive = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.method !== "getMultipleAccounts") {
        return new Response("{}", { status: 404 });
      }
      const mints: string[] = body.params?.[0] ?? [];
      const value = mints.map((mint) =>
        mint === mintRevoked
          ? { owner: TOKEN_PROGRAM_ID, data: [revokedBuf.toString("base64"), "base64"] }
          : mint === mintActive
            ? { owner: TOKEN_PROGRAM_ID, data: [activeBuf.toString("base64"), "base64"] }
            : null,
      );
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { value } }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    const rpcConfig = {
      url: "https://rpc.example.com",
      host: "rpc.example.com",
      timeoutMs: 5000,
      tier: "pro" as const,
      isDedicated: true,
    };

    const snapshots = await resolveTokenSafetySnapshots([mintRevoked, mintActive, "not-a-mint"], {
      rpcConfig,
      fetchImpl: fetchMock,
    });
    expect(snapshots[mintRevoked]).toMatchObject({
      mintAuthorityDisabled: true,
      freezeAuthorityDisabled: true,
    });
    expect(snapshots[mintActive]).toMatchObject({
      mintAuthorityDisabled: false,
      freezeAuthorityDisabled: true,
    });
    expect(snapshots["not-a-mint"]).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // A second call is served from the 10-minute cache, not from the RPC.
    const cached = await resolveTokenSafetySnapshots([mintRevoked], {
      rpcConfig,
      fetchImpl: vi.fn(async () => {
        throw new Error("must not fetch");
      }) as unknown as typeof fetch,
    });
    expect(cached[mintRevoked]?.mintAuthorityDisabled).toBe(true);
  });

  it("scores phishing metadata, active Freeze/PermanentDelegate rugs, and avoids false positives on USDC", async () => {
    const authBytes = new Uint8Array(32).fill(3);
    const scamMintBuf = buildMockSplMintBuffer({
      mintAuthority: authBytes,
      freezeAuthority: authBytes,
      extensions: [{ type: 14, data: new Uint8Array(32) }],
    });
    const cleanUsdcBuf = buildMockSplMintBuffer({
      mintAuthority: authBytes,
      freezeAuthority: authBytes,
      decimals: 6,
    });

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("api.dexscreener.com")) {
        return new Response(
          JSON.stringify([
            {
              chainId: "solana",
              dexId: "raydium",
              pairAddress: "Pair111",
              baseToken: {
                address: TEST_MINT_A,
                name: "CLAIM AIRDROP at free-sol.xyz",
                symbol: "SCAM",
              },
              priceUsd: "0.0001",
              liquidity: { usd: 850 },
              fdv: 5_000_000,
              volume: { h24: 1200 },
            },
            {
              chainId: "solana",
              dexId: "orca",
              pairAddress: "PairUSDC",
              baseToken: { address: USDC_MINT, name: "USD Coin", symbol: "USDC" },
              priceUsd: "1.0",
              liquidity: { usd: 120_000_000 },
              fdv: 40_000_000_000,
              volume: { h24: 500_000_000 },
            },
          ]),
          { status: 200 },
        );
      }

      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.method === "getMultipleAccounts") {
        const mints: string[] = body.params?.[0] ?? [];
        const value = mints.map((m) =>
          m === TEST_MINT_A
            ? { owner: TOKEN_2022_PROGRAM_ID, data: [scamMintBuf.toString("base64"), "base64"] }
            : m === USDC_MINT
              ? { owner: TOKEN_PROGRAM_ID, data: [cleanUsdcBuf.toString("base64"), "base64"] }
              : null,
        );
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { value } }), {
          status: 200,
        });
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const results = await scanTokenSecurityAndMarket([TEST_MINT_A, USDC_MINT], {
      rpcConfig: {
        url: "https://rpc.example.com",
        host: "rpc.example.com",
        timeoutMs: 5000,
        tier: "pro",
        isDedicated: true,
      },
      fetchImpl: mockFetch,
    });

    const scam = results[TEST_MINT_A];
    expect(scam?.riskLevel).toBe("critical");
    expect(scam?.riskScore).toBe(100);
    expect(scam?.signals.map((s) => s.code)).toContain("PHISHING_METADATA");
    expect(scam?.signals.map((s) => s.code)).toContain("PERMANENT_DELEGATE");
    expect(scam?.signals.map((s) => s.code)).toContain("THIN_LIQUIDITY");

    const usdc = results[USDC_MINT];
    expect(usdc?.symbol).toBe("USDC");
    expect(usdc?.isRegulatedStablecoin).toBe(true);
    expect(usdc?.riskScore).toBe(0);
    expect(usdc?.riskLevel).toBe("low");

    // Direct purity test of evaluator
    const evalLow = evaluateTokenSecurityRisk({
      mint: TEST_MINT_B,
      name: "Bonk",
      symbol: "BONK",
      liquidityUsd: 4_000_000,
      fdvUsd: 20_000_000,
      onChain: null,
    });
    expect(evalLow.riskScore).toBe(0);
  });

  it("attributes known entities, computes HHI concentration, and classifies wallet behavior algorithmically", () => {
    expect(resolveSolanaEntity(BINANCE_HOT)).toMatchObject({
      category: "cex",
      label: "Binance Hot Wallet",
    });
    expect(resolveSolanaEntity(OFAC_HOP2).category).toBe("ofac");

    expect(computeHerfindahlConcentration([100])).toBe(1);
    expect(computeHerfindahlConcentration([50, 50])).toBe(0);
    expect(computeHerfindahlConcentration([90, 10])).toBeGreaterThan(0.6);

    // High-frequency bot burst (< 15s gaps)
    const botRows: ActivityRow[] = [0, 3, 6, 10, 14, 18].map((sec, idx) =>
      makeActivityRow({
        id: `bot-${idx}`,
        involvement: "SIGNER_FEE_PAYER",
        block_time: new Date(1_730_000_000_000 + sec * 1000).toISOString(),
        sol_delta_lamports: "-1000000",
        wallet_fee_lamports: 5000,
      }),
    );
    const botProfile = computeWalletBehaviorProfile(botRows);
    expect(botProfile.archetype).toBe("HIGH_FREQ_BOT");
    expect(botProfile.burstCadenceRatio).toBe(1);

    // Wash / Flip trader rotating same mints in & out
    const flipRows: ActivityRow[] = [
      makeActivityRow({
        id: "f1",
        involvement: "SIGNER_FEE_PAYER",
        block_time: "2026-11-25T10:00:00.000Z",
        token_deltas: [
          { mint: TEST_MINT_A, amountDelta: "1000000", decimals: 6, uiAmountDelta: 1 },
        ],
      }),
      makeActivityRow({
        id: "f2",
        involvement: "SIGNER_FEE_PAYER",
        block_time: "2026-11-25T10:05:00.000Z",
        token_deltas: [
          { mint: TEST_MINT_A, amountDelta: "-950000", decimals: 6, uiAmountDelta: -0.95 },
        ],
      }),
      makeActivityRow({
        id: "f3",
        involvement: "SIGNER_FEE_PAYER",
        block_time: "2026-11-25T10:12:00.000Z",
        token_deltas: [{ mint: TEST_MINT_B, amountDelta: "500000", decimals: 5, uiAmountDelta: 5 }],
      }),
      makeActivityRow({
        id: "f4",
        involvement: "SIGNER_FEE_PAYER",
        block_time: "2026-11-25T10:20:00.000Z",
        token_deltas: [
          { mint: TEST_MINT_B, amountDelta: "-500000", decimals: 5, uiAmountDelta: -5 },
        ],
      }),
      // Passive observed-only MEV row must be isolated from totals
      makeActivityRow({
        id: "noise-obs",
        involvement: "OBSERVED_ONLY",
        sol_delta_lamports: "999999999",
        wallet_fee_lamports: 0,
      }),
    ];
    const flipProfile = computeWalletBehaviorProfile(flipRows);
    expect(flipProfile.archetype).toBe("WASH_OR_FLIP_TRADER");
    expect(flipProfile.observedOnlyCount).toBe(1);
    expect(flipProfile.roundTripMintRatio).toBe(1);
  });

  it("builds a 2-hop Best-First BFS Funding Graph and propagates taint decay from Hop-2 OFAC while pruning CEX origins", async () => {
    const sigRootFromBurner = "R1".padEnd(88, "A");
    const sigRootFromBinance = "R2".padEnd(88, "B");
    const sigBurnerFromOfac = "H2".padEnd(88, "C");

    const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.method === "getSignaturesForAddress") {
        const addr = body.params?.[0];
        if (addr === CLEAN_ROOT) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: [
                { signature: sigRootFromBurner, slot: 310000002, blockTime: 1730000100, err: null },
                {
                  signature: sigRootFromBinance,
                  slot: 310000001,
                  blockTime: 1730000050,
                  err: null,
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (addr === BURNER_HOP1) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: [
                { signature: sigBurnerFromOfac, slot: 310000000, blockTime: 1730000000, err: null },
              ],
            }),
            { status: 200 },
          );
        }
        // BINANCE_HOT should be pruned and NEVER queried!
        throw new Error(`Unexpected Hop-2 expansion of terminal entity: ${addr}`);
      }

      if (body.method === "getTransaction") {
        const sig = body.params?.[0];
        if (sig === sigRootFromBurner) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                slot: 310000002,
                blockTime: 1730000100,
                meta: {
                  err: null,
                  fee: 5000,
                  preBalances: [2e9, 0],
                  postBalances: [95_000_000, 1_900_000_000],
                },
                transaction: {
                  message: {
                    accountKeys: [BURNER_HOP1, CLEAN_ROOT],
                    instructions: [
                      {
                        program: "system",
                        parsed: {
                          type: "transfer",
                          info: {
                            source: BURNER_HOP1,
                            destination: CLEAN_ROOT,
                            lamports: 1_900_000_000,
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
        if (sig === sigRootFromBinance) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                slot: 310000001,
                blockTime: 1730000050,
                meta: {
                  err: null,
                  fee: 5000,
                  preBalances: [5e9, 0],
                  postBalances: [4_899_995_000, 100_000_000],
                },
                transaction: {
                  message: {
                    accountKeys: [BINANCE_HOT, CLEAN_ROOT],
                    instructions: [
                      {
                        program: "system",
                        parsed: {
                          type: "transfer",
                          info: {
                            source: BINANCE_HOT,
                            destination: CLEAN_ROOT,
                            lamports: 100_000_000,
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
        if (sig === sigBurnerFromOfac) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                slot: 310000000,
                blockTime: 1730000000,
                meta: {
                  err: null,
                  fee: 5000,
                  preBalances: [3e9, 0],
                  postBalances: [999_995_000, 2_000_000_000],
                },
                transaction: {
                  message: {
                    accountKeys: [OFAC_HOP2, BURNER_HOP1],
                    instructions: [
                      {
                        program: "system",
                        parsed: {
                          type: "transfer",
                          info: {
                            source: OFAC_HOP2,
                            destination: BURNER_HOP1,
                            lamports: 2_000_000_000,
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
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const graph = await buildAlgorithmicFundingGraph(CLEAN_ROOT, {
      rpcConfig: {
        url: "https://rpc.example.com",
        host: "rpc.example.com",
        timeoutMs: 5000,
        tier: "pro",
        isDedicated: true,
      },
      fetchImpl: mockFetch,
    });

    expect(graph.rpcAvailable).toBe(true);
    expect(graph.hopsExplored).toBe(2);
    expect(graph.summary.directOfacHit).toBe(false);
    expect(graph.summary.multiHopTaintHit).toBe(true);
    expect(graph.summary.funderHhi).toBeGreaterThan(0.8); // 1.9 SOL vs 0.1 SOL -> strongly single-source
    expect(graph.summary.singleSourceControlled).toBe(true);
    expect(graph.summary.cexOrigins).toHaveLength(1);
    expect(graph.summary.cexOrigins[0]?.label).toBe("Binance Hot Wallet");

    const rootNode = graph.nodes.find((n) => n.id === CLEAN_ROOT);
    const burnerNode = graph.nodes.find((n) => n.id === BURNER_HOP1);
    const ofacNode = graph.nodes.find((n) => n.id === OFAC_HOP2);
    expect(ofacNode?.taintScore).toBe(100);
    expect(burnerNode?.taintScore).toBe(68);
    expect(rootNode?.taintScore).toBeGreaterThanOrEqual(40);
  });
});
