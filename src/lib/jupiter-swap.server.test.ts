import { describe, expect, it, vi } from "vitest";
import {
  CADELYT_TREASURY_WALLET,
  WSOL_MINT,
  PLATFORM_FEE_BPS,
  REFERRER_FEE_SHARE_PERCENT,
  getJupiterQuote,
  createJupiterSwapTransaction,
  buildTraderExecutionLinks,
  calculateReferralSplit,
  type JupiterQuoteResponse,
} from "./jupiter-swap.server";

describe("jupiter-swap.server constants", () => {
  it("enforces immutable treasury wallet and platform fee settings", () => {
    expect(CADELYT_TREASURY_WALLET).toBe("5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz");
    expect(WSOL_MINT).toBe("So11111111111111111111111111111111111111112");
    expect(PLATFORM_FEE_BPS).toBe(100); // 1.00%
    expect(REFERRER_FEE_SHARE_PERCENT).toBe(35); // 35% of fee
  });
});

describe("getJupiterQuote", () => {
  const targetMint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

  it("calls Jupiter quote API with 1% platform fee and proper parameters", async () => {
    let capturedUrl = "";
    const fakeFetch = vi.fn().mockImplementation(async (url: string) => {
      capturedUrl = url;
      const dummyQuote: JupiterQuoteResponse = {
        inputMint: WSOL_MINT,
        inAmount: "500000000",
        outputMint: targetMint,
        outAmount: "1234567890",
        otherAmountThreshold: "1222222222",
        swapMode: "ExactIn",
        slippageBps: 100,
        platformFee: {
          amount: "5000000",
          feeBps: 100,
        },
        priceImpactPct: "0.01",
        routePlan: [],
      };
      return {
        ok: true,
        status: 200,
        json: async () => dummyQuote,
      };
    });

    const res = await getJupiterQuote(
      {
        outputMint: targetMint,
        amountLamports: 500_000_000, // 0.5 SOL
        slippageBps: 150,
      },
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.quote.inAmount).toBe("500000000");
      expect(res.quote.outputMint).toBe(targetMint);
    }

    const parsed = new URL(capturedUrl);
    expect(parsed.origin).toBe("https://quote-api.jup.ag");
    expect(parsed.pathname).toBe("/v6/quote");
    expect(parsed.searchParams.get("inputMint")).toBe(WSOL_MINT);
    expect(parsed.searchParams.get("outputMint")).toBe(targetMint);
    expect(parsed.searchParams.get("amount")).toBe("500000000");
    expect(parsed.searchParams.get("slippageBps")).toBe("150");
    expect(parsed.searchParams.get("platformFeeBps")).toBe("100");
  });

  it("fails early if output mint is missing", async () => {
    const res = await getJupiterQuote({
      outputMint: "",
      amountLamports: 1000,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("Output mint is required");
    }
  });

  it("fails gracefully when Jupiter API returns non-200", async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => "Insufficient liquidity",
    });

    const res = await getJupiterQuote(
      {
        outputMint: targetMint,
        amountLamports: 500_000_000,
      },
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("400");
      expect(res.error).toContain("Insufficient liquidity");
    }
  });
});

describe("createJupiterSwapTransaction", () => {
  const dummyQuote: JupiterQuoteResponse = {
    inputMint: WSOL_MINT,
    inAmount: "500000000",
    outputMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    outAmount: "1234567890",
    otherAmountThreshold: "1222222222",
    swapMode: "ExactIn",
    slippageBps: 100,
    priceImpactPct: "0.01",
    routePlan: [],
  };

  it("submits serialized swap payload to Jupiter swap endpoint", async () => {
    let capturedBody: any = null;
    const fakeFetch = vi.fn().mockImplementation(async (_url: string, init: any) => {
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          swapTransaction: "base64SerializedTxString",
          lastValidBlockHeight: 1234567,
        }),
      };
    });

    const res = await createJupiterSwapTransaction(
      {
        quoteResponse: dummyQuote,
        userPublicKey: "UserPublicKey1111111111111111111111111111111",
        wrapAndUnwrapSol: true,
      },
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.swap.swapTransaction).toBe("base64SerializedTxString");
    }
    expect(capturedBody.userPublicKey).toBe("UserPublicKey1111111111111111111111111111111");
    expect(capturedBody.wrapAndUnwrapSol).toBe(true);
  });
});

describe("buildTraderExecutionLinks", () => {
  it("generates correct fallback links pointing to treasury ref and charting tools", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const links = buildTraderExecutionLinks(mint);

    expect(links.jupiterUrl).toBe(
      `https://jup.ag/swap/SOL-${mint}?ref=5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz`,
    );
    expect(links.dexScreenerUrl).toBe(`https://dexscreener.com/solana/${mint}`);
    expect(links.photonUrl).toBe(`https://photon-sol.tinyastro.io/en/lp/${mint}`);
    expect(links.solscanUrl).toBe(`https://solscan.io/token/${mint}`);
  });

  it("routes swap with 0% platform fee (no ref) when user is Pro subscriber", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const links = buildTraderExecutionLinks(mint, true);
    expect(links.jupiterUrl).toBe(`https://jup.ag/swap/SOL-${mint}`);
  });
});

describe("calculateReferralSplit", () => {
  it("calculates 1% platform fee with 35% referrer cut and 65% treasury cut", () => {
    // 100 SOL = 100,000,000,000 lamports
    const volumeLamports = 100_000_000_000n;
    const split = calculateReferralSplit(volumeLamports);

    // 1% fee = 1 SOL = 1,000,000,000 lamports
    expect(split.platformFeeLamports).toBe(1_000_000_000n);
    // 35% to referrer = 0.35 SOL = 350,000,000 lamports
    expect(split.referrerShareLamports).toBe(350_000_000n);
    // 65% to treasury = 0.65 SOL = 650,000,000 lamports
    expect(split.treasuryShareLamports).toBe(650_000_000n);
    // Sum matches exactly
    expect(split.referrerShareLamports + split.treasuryShareLamports).toBe(split.platformFeeLamports);
  });
});
