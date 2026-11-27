import { describe, it, expect } from "vitest";
import { resolveActivityAction } from "./solana-format";

describe("resolveActivityAction", () => {
  const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
  const PUMP_MINT = "45tTdH2XkCvyjS1Fh8m6787h66d7k87pump";
  const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const WIF_MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

  it("classifies SOL -> USDC swap as SWAP (not BUY or SELL)", () => {
    const res = resolveActivityAction({
      classification: "swap",
      sol_delta_lamports: "-500000000", // Spent 0.5 SOL
      token_deltas: [
        {
          mint: USDC_MINT,
          amountDelta: "100000000",
          decimals: 6,
          uiAmountDelta: 100,
        },
      ],
    }, {
      [USDC_MINT]: { symbol: "USDC", name: "USD Coin" },
    }, 200);

    expect(res.action).toBe("SWAP");
    expect(res.actionColor).toBe("sky");
    expect(res.flow).toContain("0.500 SOL → 100 $USDC");
    expect(res.summary).toContain("SWAP");
  });

  it("classifies USDC -> SOL swap as SWAP (not SELL)", () => {
    // Like row 1 in user's screenshot: 0.07 $USDC → 0.0010 SOL
    const res = resolveActivityAction({
      classification: "swap",
      sol_delta_lamports: "1000000", // Gained 0.0010 SOL
      token_deltas: [
        {
          mint: USDC_MINT,
          amountDelta: "-70000",
          decimals: 6,
          uiAmountDelta: -0.07,
        },
      ],
    }, {
      [USDC_MINT]: { symbol: "USDC", name: "USD Coin" },
    }, 200);

    expect(res.action).toBe("SWAP");
    expect(res.actionColor).toBe("sky");
    expect(res.flow).toContain("0.07 $USDC → 0.001 SOL");
    expect(res.summary).toBe("SWAP 0.07 $USDC → 0.001 SOL");
  });

  it("classifies USDC -> USDT token swap as SWAP", () => {
    const res = resolveActivityAction({
      classification: "swap",
      sol_delta_lamports: "0",
      token_deltas: [
        {
          mint: USDC_MINT,
          amountDelta: "-50000000",
          decimals: 6,
          uiAmountDelta: -50,
        },
        {
          mint: USDT_MINT,
          amountDelta: "50000000",
          decimals: 6,
          uiAmountDelta: 50,
        },
      ],
    }, {
      [USDC_MINT]: { symbol: "USDC" },
      [USDT_MINT]: { symbol: "USDT" },
    });

    expect(res.action).toBe("SWAP");
    expect(res.actionColor).toBe("sky");
    expect(res.flow).toBe("50 $USDC → 50 $USDT");
  });

  it("classifies SOL -> speculative token swap as BUY", () => {
    // Like row 4 in user screenshot: 0.024 SOL → 43.0k $45tT..pump
    const res = resolveActivityAction({
      classification: "swap",
      sol_delta_lamports: "-24000000", // Spent 0.024 SOL
      token_deltas: [
        {
          mint: PUMP_MINT,
          amountDelta: "43000000000",
          decimals: 6,
          uiAmountDelta: 43000,
        },
      ],
    }, {
      [PUMP_MINT]: { symbol: "45tT..pump" },
    }, 150);

    expect(res.action).toBe("BUY");
    expect(res.actionColor).toBe("emerald");
    expect(res.flow).toContain("0.024 SOL → 43.0k $45tT..pump");
    expect(res.summary).toContain("BUY");
  });

  it("classifies speculative token -> SOL swap as SELL", () => {
    // Like row 3 in user screenshot: 43.0k $45tT..pump → 0.012 SOL
    const res = resolveActivityAction({
      classification: "swap",
      sol_delta_lamports: "12000000", // Received 0.012 SOL
      token_deltas: [
        {
          mint: PUMP_MINT,
          amountDelta: "-43000000000",
          decimals: 6,
          uiAmountDelta: -43000,
        },
      ],
    }, {
      [PUMP_MINT]: { symbol: "45tT..pump" },
    }, 150);

    expect(res.action).toBe("SELL");
    expect(res.actionColor).toBe("rose");
    expect(res.flow).toContain("43.0k $45tT..pump → 0.012 SOL");
    expect(res.summary).toContain("SELL");
  });

  it("classifies speculative token-to-token swap (BONK -> WIF) as SWAP", () => {
    const res = resolveActivityAction({
      classification: "swap",
      token_deltas: [
        {
          mint: BONK_MINT,
          amountDelta: "-10000000",
          decimals: 5,
          uiAmountDelta: -100,
        },
        {
          mint: WIF_MINT,
          amountDelta: "2000000",
          decimals: 6,
          uiAmountDelta: 2,
        },
      ],
    }, {
      [BONK_MINT]: { symbol: "BONK" },
      [WIF_MINT]: { symbol: "WIF" },
    });

    expect(res.action).toBe("SWAP");
    expect(res.actionColor).toBe("sky");
    expect(res.flow).toBe("100 $BONK → 2 $WIF");
  });

  it("classifies generic DEX swap with no token deltas as SWAP (not BUY)", () => {
    // Like row 5 in user screenshot: previously displayed "BUY" with flow "Token Swap $DEX"
    const res = resolveActivityAction({
      classification: "swap",
      sol_delta_lamports: "0",
      token_deltas: [],
    });

    expect(res.action).toBe("SWAP");
    expect(res.actionColor).toBe("sky");
    expect(res.flow).toBe("Token Swap $DEX");
  });

  it("classifies transfer as TRANSFER", () => {
    const res = resolveActivityAction({
      classification: "transfer",
      token_deltas: [
        {
          mint: USDC_MINT,
          amountDelta: "50000000",
          decimals: 6,
          uiAmountDelta: 50,
        },
      ],
    }, {
      [USDC_MINT]: { symbol: "USDC" },
    });

    expect(res.action).toBe("TRANSFER");
    expect(res.actionColor).toBe("zinc");
  });
});
