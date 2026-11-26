import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fetchWalletPortfolioSnapshot,
  clearPortfolioCache,
} from "./portfolio.server";
import * as solanaRpc from "./solana-rpc.server";
import * as tokenIntelligence from "./token-intelligence.server";

const MOCK_WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const MOCK_BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MOCK_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("portfolio.server (Algorithmic On-Chain Portfolio Engine)", () => {
  beforeEach(() => {
    clearPortfolioCache();
    vi.restoreAllMocks();
  });

  it("extracts native SOL and SPL token balances with DexScreener pricing", async () => {
    const mockRpcConfig: solanaRpc.RpcConfig = {
      url: "https://solana-mock-rpc.com",
      host: "solana-mock-rpc.com",
      timeoutMs: 5000,
    };

    // Mock RPC calls: getBalance, getTokenAccountsByOwner (SPL), getTokenAccountsByOwner (Token-2022)
    const callRpcSpy = vi.spyOn(solanaRpc, "callRpc").mockImplementation(async (_config, method, params) => {
      if (method === "getBalance") {
        return { context: { slot: 100 }, value: 5_500_000_000 }; // 5.5 SOL
      }
      if (method === "getTokenAccountsByOwner") {
        const programId = (params[1] as any)?.programId;
        if (programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA") {
          return {
            context: { slot: 100 },
            value: [
              {
                pubkey: "tokenAcc1",
                account: {
                  data: {
                    program: "spl-token",
                    parsed: {
                      info: {
                        mint: MOCK_USDC_MINT,
                        owner: MOCK_WALLET,
                        tokenAmount: {
                          amount: "250000000",
                          decimals: 6,
                          uiAmount: 250.0,
                          uiAmountString: "250",
                        },
                      },
                      type: "account",
                    },
                  },
                },
              },
              {
                pubkey: "tokenAcc2",
                account: {
                  data: {
                    program: "spl-token",
                    parsed: {
                      info: {
                        mint: MOCK_BONK_MINT,
                        owner: MOCK_WALLET,
                        tokenAmount: {
                          amount: "1000000000",
                          decimals: 5,
                          uiAmount: 10000.0,
                          uiAmountString: "10000",
                        },
                      },
                      type: "account",
                    },
                  },
                },
              },
            ],
          };
        }
        return { context: { slot: 100 }, value: [] };
      }
      throw new Error(`Unexpected method: ${method}`);
    });

    // Mock token intelligence
    vi.spyOn(tokenIntelligence, "scanTokenSecurityAndMarket").mockResolvedValue({
      "So11111111111111111111111111111111111111112": {
        mint: "So11111111111111111111111111111111111111112",
        symbol: "SOL",
        name: "Wrapped SOL",
        logoUrl: null,
        priceUsd: 150.0,
        liquidityUsd: 100_000_000,
        fdvUsd: 80_000_000_000,
        volume24hUsd: 1_000_000,
        dexId: "raydium",
        pairAddress: "mockPairSol",
        isRegulatedStablecoin: false,
        onChain: null,
        riskScore: 0,
        riskLevel: "low",
        signals: [],
        checkedAt: "2026-11-25T12:00:00.000Z",
      },
      [MOCK_USDC_MINT]: {
        mint: MOCK_USDC_MINT,
        symbol: "USDC",
        name: "USD Coin",
        logoUrl: null,
        priceUsd: 1.0,
        liquidityUsd: 50_000_000,
        fdvUsd: 5_000_000_000,
        volume24hUsd: 500_000,
        dexId: "raydium",
        pairAddress: "mockPairUsdc",
        isRegulatedStablecoin: true,
        onChain: null,
        riskScore: 0,
        riskLevel: "low",
        signals: [],
        checkedAt: "2026-11-25T12:00:00.000Z",
      },
      [MOCK_BONK_MINT]: {
        mint: MOCK_BONK_MINT,
        symbol: "BONK",
        name: "Bonk",
        logoUrl: null,
        priceUsd: 0.00002,
        liquidityUsd: 10_000_000,
        fdvUsd: 20_000_000,
        volume24hUsd: 200_000,
        dexId: "raydium",
        pairAddress: "mockPairBonk",
        isRegulatedStablecoin: false,
        onChain: null,
        riskScore: 0,
        riskLevel: "low",
        signals: [],
        checkedAt: "2026-11-25T12:00:00.000Z",
      },
    });

    const snapshot = await fetchWalletPortfolioSnapshot(MOCK_WALLET, {
      rpcConfig: mockRpcConfig,
    });

    expect(snapshot.address).toBe(MOCK_WALLET);
    expect(snapshot.solBalance).toBe(5.5);
    expect(snapshot.solPriceUsd).toBe(150.0);
    expect(snapshot.solValueUsd).toBe(825.0); // 5.5 * 150

    expect(snapshot.holdings).toHaveLength(2);

    const usdc = snapshot.holdings.find((h) => h.mint === MOCK_USDC_MINT);
    expect(usdc).toBeDefined();
    expect(usdc?.uiAmount).toBe(250.0);
    expect(usdc?.valueUsd).toBe(250.0);
    expect(usdc?.isSpamDust).toBe(false);

    const bonk = snapshot.holdings.find((h) => h.mint === MOCK_BONK_MINT);
    expect(bonk).toBeDefined();
    expect(bonk?.uiAmount).toBe(10000.0);
    expect(bonk?.valueUsd).toBe(0.2); // 10000 * 0.00002

    // Total net worth = 825 (SOL) + 250 (USDC) + 0.2 (BONK) = 1075.2
    expect(snapshot.totalValueUsd).toBeCloseTo(1075.2, 1);
  });

  it("flags honeypot / rug token holdings as spam dust", async () => {
    const mockRpcConfig: solanaRpc.RpcConfig = {
      url: "https://solana-mock-rpc.com",
      host: "solana-mock-rpc.com",
      timeoutMs: 5000,
    };

    const rugMint = "RugToken111111111111111111111111111111111111";

    vi.spyOn(solanaRpc, "callRpc").mockImplementation(async (_config, method) => {
      if (method === "getBalance") return { context: { slot: 100 }, value: 0 };
      if (method === "getTokenAccountsByOwner") {
        return {
          context: { slot: 100 },
          value: [
            {
              pubkey: "tokenAccRug",
              account: {
                data: {
                  program: "spl-token",
                  parsed: {
                    info: {
                      mint: rugMint,
                      owner: MOCK_WALLET,
                      tokenAmount: {
                        amount: "50000",
                        decimals: 2,
                        uiAmount: 500.0,
                        uiAmountString: "500",
                      },
                    },
                    type: "account",
                  },
                },
              },
            },
          ],
        };
      }
      return { context: { slot: 100 }, value: [] };
    });

    vi.spyOn(tokenIntelligence, "scanTokenSecurityAndMarket").mockResolvedValue({
      [rugMint]: {
        mint: rugMint,
        symbol: "SCAM",
        name: "Claim Airdrop Scammer",
        logoUrl: null,
        priceUsd: 0.001,
        liquidityUsd: 100,
        fdvUsd: 1000,
        volume24hUsd: 50,
        dexId: "pumpfun",
        pairAddress: "mockPairScam",
        isRegulatedStablecoin: false,
        onChain: null,
        riskScore: 85,
        riskLevel: "critical",
        signals: [
          {
            code: "MINT_AUTHORITY_ACTIVE",
            severity: "high",
            weight: 30,
            label: "Active Mint Authority",
            detail: "Mint authority is not revoked",
          },
        ],
        checkedAt: "2026-11-25T12:00:00.000Z",
      },
    });

    const snapshot = await fetchWalletPortfolioSnapshot(MOCK_WALLET, {
      rpcConfig: mockRpcConfig,
    });

    expect(snapshot.holdings).toHaveLength(1);
    expect(snapshot.holdings[0]?.isSpamDust).toBe(true);
    expect(snapshot.spamTokensCount).toBe(1);
    expect(snapshot.holdings[0]?.riskScore).toBe(85);
  });

  it("flags unverified zero-price unknown tokens as spam/dust automatically", async () => {
    const mockRpcConfig: solanaRpc.RpcConfig = {
      url: "https://solana-mock-rpc.com",
      host: "solana-mock-rpc.com",
      timeoutMs: 5000,
    };

    const unknownMint = "4vw5mockUnknownMint9Ud9mockUnknownMint1234567";

    vi.spyOn(solanaRpc, "callRpc").mockImplementation(async (_config, method) => {
      if (method === "getBalance") return { context: { slot: 100 }, value: 1_000_000_000 };
      if (method === "getTokenAccountsByOwner") {
        return {
          context: { slot: 100 },
          value: [
            {
              pubkey: "tokenAccUnknown",
              account: {
                data: {
                  program: "spl-token",
                  parsed: {
                    info: {
                      mint: unknownMint,
                      owner: MOCK_WALLET,
                      tokenAmount: {
                        amount: "23960000000000",
                        decimals: 6,
                        uiAmount: 23960000.0,
                        uiAmountString: "23960000",
                      },
                    },
                    type: "account",
                  },
                },
              },
            },
          ],
        };
      }
      throw new Error(`Unexpected method: ${method}`);
    });

    // Mock DexScreener having no price or unknown symbol
    vi.spyOn(tokenIntelligence, "scanTokenSecurityAndMarket").mockResolvedValue({
      [unknownMint]: {
        mint: unknownMint,
        symbol: null,
        name: null,
        logoUrl: null,
        priceUsd: null,
        liquidityUsd: null,
        fdvUsd: null,
        volume24hUsd: null,
        dexId: null,
        pairAddress: null,
        isRegulatedStablecoin: false,
        onChain: null,
        riskScore: 0,
        riskLevel: "low",
        signals: [],
        checkedAt: "2026-11-25T12:00:00.000Z",
      },
    });

    const snapshot = await fetchWalletPortfolioSnapshot(MOCK_WALLET, {
      rpcConfig: mockRpcConfig,
    });

    expect(snapshot.holdings).toHaveLength(1);
    expect(snapshot.holdings[0]?.isSpamDust).toBe(true);
    expect(snapshot.spamTokensCount).toBe(1);
  });

  it("throws when all RPC balance/account calls reject instead of returning fake zero balances", async () => {
    const mockRpcConfig: solanaRpc.RpcConfig = {
      url: "https://solana-mock-rpc.com",
      host: "solana-mock-rpc.com",
      timeoutMs: 5000,
    };

    vi.spyOn(solanaRpc, "callRpc").mockRejectedValue(new Error("RPC timeout"));

    await expect(
      fetchWalletPortfolioSnapshot(MOCK_WALLET, { rpcConfig: mockRpcConfig }),
    ).rejects.toThrow("Solana RPC failed to respond");
  });
});
