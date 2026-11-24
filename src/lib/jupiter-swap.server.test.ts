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

// Valid base58 (32–44 chars) fixtures used by the adversarial suite.
const ADVERSARIAL_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ADVERSARIAL_USER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const ADVERSARIAL_FEE_ACCOUNT = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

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
    platformFee: {
      amount: "5000000",
      feeBps: 100,
    },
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
        userPublicKey: ADVERSARIAL_USER,
        wrapAndUnwrapSol: true,
      },
      fakeFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.swap.swapTransaction).toBe("base64SerializedTxString");
    }
    expect(capturedBody.userPublicKey).toBe(ADVERSARIAL_USER);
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
    expect(split.referrerShareLamports + split.treasuryShareLamports).toBe(
      split.platformFeeLamports,
    );
  });
});

// ---------------------------------------------------------------------------
// Window 2 — adversarial fee-routing, amount, and URL validation
// ---------------------------------------------------------------------------

function validQuote(overrides: Partial<JupiterQuoteResponse> = {}): JupiterQuoteResponse {
  return {
    inputMint: WSOL_MINT,
    inAmount: "500000000",
    outputMint: ADVERSARIAL_MINT,
    outAmount: "1234567890",
    otherAmountThreshold: "1222222222",
    swapMode: "ExactIn",
    slippageBps: 100,
    platformFee: { amount: "5000000", feeBps: 100 },
    priceImpactPct: "0.01",
    routePlan: [],
    ...overrides,
  };
}

function okQuoteResponse(quote: JupiterQuoteResponse) {
  return { ok: true, status: 200, json: async () => quote };
}

describe("Window 2 — adversarial Jupiter quote routing", () => {
  it("never lets a caller request a platform fee different from the 1% constant", async () => {
    // Includes the exact injections named in the Window 2 prompt: 0 and null,
    // plus strings/booleans/objects a JSON client could smuggle through.
    const overrides: unknown[] = [
      0,
      1,
      50,
      -100,
      10_000,
      NaN,
      Infinity,
      0.5,
      null,
      undefined,
      "0",
      "100",
      true,
      {},
      [],
    ];
    for (const override of overrides) {
      let captured = "";
      const fakeFetch = vi.fn(async (url: string) => {
        captured = url;
        return okQuoteResponse(validQuote());
      });

      const res = await getJupiterQuote(
        {
          outputMint: ADVERSARIAL_MINT,
          amountLamports: 1_000_000,
          platformFeeBps: override as number,
        },
        fakeFetch as unknown as typeof fetch,
      );

      expect(res.ok).toBe(true);
      expect(new URL(captured).searchParams.get("platformFeeBps")).toBe(String(PLATFORM_FEE_BPS));
    }
  });

  it("rejects every malformed amount fail-closed without calling Jupiter", async () => {
    const invalidAmounts: unknown[] = [
      undefined,
      null,
      NaN,
      Infinity,
      -Infinity,
      0,
      -5,
      1.5,
      0.000000001,
      0n,
      -5n,
      Number.MAX_SAFE_INTEGER + 1,
      18_446_744_073_709_551_616n, // u64 max + 1
      "1000",
      {},
      [],
    ];
    const fakeFetch = vi.fn();

    for (const amountLamports of invalidAmounts) {
      const res = await getJupiterQuote(
        { outputMint: ADVERSARIAL_MINT, amountLamports: amountLamports as number },
        fakeFetch as unknown as typeof fetch,
      );
      expect(res.ok).toBe(false);
    }

    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("accepts exact integer amounts across the full u64 range", async () => {
    const validAmounts = [1, Number.MAX_SAFE_INTEGER, 1n, 18_446_744_073_709_551_615n];

    for (const amountLamports of validAmounts) {
      let captured = "";
      const fakeFetch = vi.fn(async (url: string) => {
        captured = url;
        return okQuoteResponse(validQuote());
      });

      const res = await getJupiterQuote(
        { outputMint: ADVERSARIAL_MINT, amountLamports },
        fakeFetch as unknown as typeof fetch,
      );

      expect(res.ok).toBe(true);
      expect(new URL(captured).searchParams.get("amount")).toBe(amountLamports.toString());
    }
  });

  it("rejects mint strings that could alter the Jupiter query", async () => {
    const invalidMints = [
      "",
      "short",
      `${ADVERSARIAL_MINT}?ref=ATTACKER`,
      `${ADVERSARIAL_MINT}&ref=ATTACKER`,
      `${ADVERSARIAL_MINT}#frag`,
      "<script>alert(1)</script>",
      "javascript:alert(1)",
      "0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl",
    ];
    const fakeFetch = vi.fn();

    for (const outputMint of invalidMints) {
      const res = await getJupiterQuote(
        { outputMint, amountLamports: 1_000_000 },
        fakeFetch as unknown as typeof fetch,
      );
      expect(res.ok).toBe(false);
    }

    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("rejects an invalid input mint or user public key before any network call", async () => {
    const fakeFetch = vi.fn();

    const badInput = await getJupiterQuote(
      {
        inputMint: `${WSOL_MINT}&platformFeeBps=0`,
        outputMint: ADVERSARIAL_MINT,
        amountLamports: 1_000_000,
      },
      fakeFetch as unknown as typeof fetch,
    );
    expect(badInput.ok).toBe(false);

    const badUser = await getJupiterQuote(
      {
        outputMint: ADVERSARIAL_MINT,
        amountLamports: 1_000_000,
        userPublicKey: "not-a-pubkey",
      },
      fakeFetch as unknown as typeof fetch,
    );
    expect(badUser.ok).toBe(false);
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("rejects out-of-range or non-integer slippage", async () => {
    const fakeFetch = vi.fn();

    for (const slippageBps of [0, -1, 1.5, 10_001, NaN, Infinity]) {
      const res = await getJupiterQuote(
        { outputMint: ADVERSARIAL_MINT, amountLamports: 1_000_000, slippageBps },
        fakeFetch as unknown as typeof fetch,
      );
      expect(res.ok).toBe(false);
    }

    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it("fails closed when the quote request hangs past the timeout", async () => {
    vi.useFakeTimers();
    try {
      const hangingFetch = vi.fn(
        (_url: string, init: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              const error = new Error("The operation was aborted");
              error.name = "AbortError";
              reject(error);
            });
          }),
      );

      const pending = getJupiterQuote(
        { outputMint: ADVERSARIAL_MINT, amountLamports: 1_000_000 },
        hangingFetch as unknown as typeof fetch,
      );
      await vi.advanceTimersByTimeAsync(10_000);
      const res = await pending;

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toContain("timed out");
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Window 2 — swap transaction fee-routing integrity", () => {
  it("refuses to build a swap from a quote with no platform fee (0% attack)", async () => {
    const quote = validQuote();
    delete (quote as { platformFee?: unknown }).platformFee;
    const fetchMock = vi.fn();

    const res = await createJupiterSwapTransaction(
      { quoteResponse: quote, userPublicKey: ADVERSARIAL_USER },
      fetchMock as unknown as typeof fetch,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("platform fee");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a quote whose feeBps is not exactly the 1% constant", async () => {
    for (const feeBps of [0, 1, 99, 101, 10_000]) {
      const fetchMock = vi.fn();
      const res = await createJupiterSwapTransaction(
        {
          quoteResponse: validQuote({ platformFee: { amount: "0", feeBps } }),
          userPublicKey: ADVERSARIAL_USER,
        },
        fetchMock as unknown as typeof fetch,
      );
      expect(res.ok).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("refuses malformed quote amounts and fee amounts", async () => {
    const malformedQuotes = [
      validQuote({ inAmount: "0" }),
      validQuote({ outAmount: "0" }),
      validQuote({ inAmount: "1.5" }),
      validQuote({ outAmount: "-1" }),
      validQuote({ platformFee: { amount: "-1", feeBps: 100 } }),
      validQuote({ platformFee: { amount: "1.5", feeBps: 100 } }),
      validQuote({ platformFee: { amount: "abc", feeBps: 100 } }),
    ];

    for (const quote of malformedQuotes) {
      const fetchMock = vi.fn();
      const res = await createJupiterSwapTransaction(
        { quoteResponse: quote, userPublicKey: ADVERSARIAL_USER },
        fetchMock as unknown as typeof fetch,
      );
      expect(res.ok).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("validates the user public key and fee account", async () => {
    const invalidUsers = ["", "not-a-key", `${ADVERSARIAL_USER}&fee=attacker`];
    for (const userPublicKey of invalidUsers) {
      const res = await createJupiterSwapTransaction(
        { quoteResponse: validQuote(), userPublicKey },
        vi.fn() as unknown as typeof fetch,
      );
      expect(res.ok).toBe(false);
    }

    const badFeeAccount = await createJupiterSwapTransaction(
      { quoteResponse: validQuote(), userPublicKey: ADVERSARIAL_USER, feeAccount: "not-a-key" },
      vi.fn() as unknown as typeof fetch,
    );
    expect(badFeeAccount.ok).toBe(false);
  });

  it("validates the prioritization fee", async () => {
    for (const prioritizationFeeLamports of [-1, 1.5, NaN, Infinity]) {
      const res = await createJupiterSwapTransaction(
        {
          quoteResponse: validQuote(),
          userPublicKey: ADVERSARIAL_USER,
          prioritizationFeeLamports,
        },
        vi.fn() as unknown as typeof fetch,
      );
      expect(res.ok).toBe(false);
    }
  });

  it("builds the swap with a validated fee account and auto prioritization", async () => {
    let capturedBody: Record<string, unknown> = {};
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ swapTransaction: "base64SerializedTxString" }),
      };
    });

    const res = await createJupiterSwapTransaction(
      {
        quoteResponse: validQuote(),
        userPublicKey: ADVERSARIAL_USER,
        feeAccount: ADVERSARIAL_FEE_ACCOUNT,
      },
      fetchMock as unknown as typeof fetch,
    );

    expect(res.ok).toBe(true);
    expect(capturedBody["feeAccount"]).toBe(ADVERSARIAL_FEE_ACCOUNT);
    expect(capturedBody["prioritizationFeeLamports"]).toBe("auto");
  });
});

describe("Window 2 — ref parameter is immutable and URL-safe", () => {
  const maliciousMints = [
    `${ADVERSARIAL_MINT}?ref=ATTACKER`,
    `${ADVERSARIAL_MINT}&ref=ATTACKER`,
    `${ADVERSARIAL_MINT}#ref=ATTACKER`,
    `${ADVERSARIAL_MINT}%26ref%3DATTACKER`,
    " javascript:alert(1) ",
    "mint with spaces",
    "<script>alert(1)</script>",
  ];

  it("always pins the treasury ref for free tier and never adds extra params", () => {
    for (const mint of maliciousMints) {
      const url = new URL(buildTraderExecutionLinks(mint, false).jupiterUrl);
      expect(url.origin).toBe("https://jup.ag");
      expect(url.pathname.startsWith("/swap/SOL-")).toBe(true);
      expect([...url.searchParams.keys()]).toEqual(["ref"]);
      expect(url.searchParams.get("ref")).toBe(CADELYT_TREASURY_WALLET);
    }
  });

  it("emits no ref at all only for strictly verified Pro", () => {
    for (const mint of maliciousMints) {
      const url = new URL(buildTraderExecutionLinks(mint, true).jupiterUrl);
      expect(url.searchParams.has("ref")).toBe(false);
      expect([...url.searchParams.keys()]).toEqual([]);
    }
  });

  it('treats isPro = "true" (string) and every other non-boolean as Free tier', () => {
    // The prompt's explicit attack: `isPro: "true"` from JSON must never unlock
    // the 0% tier. Only the literal boolean `true` may.
    const stringy = new URL(
      buildTraderExecutionLinks(ADVERSARIAL_MINT, "true" as unknown as boolean).jupiterUrl,
    );
    expect(stringy.searchParams.get("ref")).toBe(CADELYT_TREASURY_WALLET);
    expect([...stringy.searchParams.keys()]).toEqual(["ref"]);

    const fakeProValues: unknown[] = ["true", "false", "1", 0, 1, -1, null, undefined, {}, [], NaN];
    for (const fakePro of fakeProValues) {
      const url = new URL(
        buildTraderExecutionLinks(ADVERSARIAL_MINT, fakePro as unknown as boolean).jupiterUrl,
      );
      expect(url.searchParams.get("ref")).toBe(CADELYT_TREASURY_WALLET);
      expect([...url.searchParams.keys()]).toEqual(["ref"]);
    }

    expect(
      new URL(buildTraderExecutionLinks(ADVERSARIAL_MINT, true).jupiterUrl).searchParams.has("ref"),
    ).toBe(false);
  });

  it("encodes the mint in every outbound link", () => {
    const links = buildTraderExecutionLinks(`${ADVERSARIAL_MINT}&ref=ATTACKER`, false);
    for (const key of ["dexScreenerUrl", "photonUrl", "solscanUrl"] as const) {
      expect(links[key]).not.toContain("&ref=");
      expect(links[key]).not.toContain("ref=ATTACKER");
    }
  });
});

describe("Window 2 — referral split arithmetic fails closed", () => {
  it("throws on negative, fractional, unsafe, or non-numeric volume", () => {
    const invalidVolumes: unknown[] = [
      -1,
      -1n,
      1.5,
      NaN,
      Infinity,
      -Infinity,
      Number.MAX_SAFE_INTEGER + 1,
      "1000",
      null,
      undefined,
      {},
      [],
    ];

    for (const volume of invalidVolumes) {
      expect(() => calculateReferralSplit(volume as never)).toThrow(RangeError);
    }
  });

  it("returns an exact zero split for zero volume", () => {
    const split = calculateReferralSplit(0);
    expect(split.platformFeeLamports).toBe(0n);
    expect(split.referrerShareLamports).toBe(0n);
    expect(split.treasuryShareLamports).toBe(0n);
  });

  it("floors the 1% fee and splits 35/65 without losing or inventing a lamport", () => {
    const volumes = [0n, 1n, 99n, 9_999n, 100_000_000_000n, 18_446_744_073_709_551_615n];

    for (const volume of volumes) {
      const split = calculateReferralSplit(volume);
      expect(split.volumeLamports).toBe(volume);
      expect(split.platformFeeLamports).toBe((volume * 100n) / 10_000n);
      expect(split.referrerShareLamports).toBe((split.platformFeeLamports * 35n) / 100n);
      expect(split.treasuryShareLamports).toBe(
        split.platformFeeLamports - split.referrerShareLamports,
      );
      expect(split.referrerShareLamports + split.treasuryShareLamports).toBe(
        split.platformFeeLamports,
      );
      expect(split.platformFeeLamports <= volume).toBe(true);
    }
  });

  it("accepts safe integer numbers and produces the same split as bigint", () => {
    const asNumber = calculateReferralSplit(100_000_000_000);
    const asBigInt = calculateReferralSplit(100_000_000_000n);
    expect(asNumber).toEqual(asBigInt);
  });
});
