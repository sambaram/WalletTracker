import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  detectTrustedDexProgram,
  evaluatePureSwap,
  extractSignerAddresses,
  extractStreamTransactions,
  PureSwapDebouncer,
  SWAP_DEBOUNCE_MS,
  USDC_MINT,
  verifyQuickNodeStreamAuth,
  WSOL_MINT,
  type GroupedSwapAlert,
  type StreamRawTx,
} from "./quicknode-stream.server";

const WALLET = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";
const OTHER_WALLET = "7n84gquK7kMcvAJdSmo4M3PqTFu8nJnvrP7AwFwAeu86";
const TOKEN_MINT = "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump";
const OTHER_MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const JUPITER_V6 = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const PUMP_FUN = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";

function makeSwapTx(overrides: {
  signature?: string;
  err?: unknown;
  isSigner?: boolean;
  preSolLamports?: number;
  postSolLamports?: number;
  preTokenAmount?: number;
  postTokenAmount?: number;
  tokenMint?: string;
  tokenOwner?: string;
  programId?: string | null;
  preUsdcAmount?: number;
  postUsdcAmount?: number;
  includeSlot?: boolean;
}): StreamRawTx {
  const isSigner = overrides.isSigner ?? true;
  const owner = overrides.tokenOwner ?? WALLET;
  const mint = overrides.tokenMint ?? TOKEN_MINT;
  const preSol = overrides.preSolLamports ?? 10_000_000_000;
  const postSol = overrides.postSolLamports ?? 9_000_000_000;
  const preTok = overrides.preTokenAmount ?? 0;
  const postTok = overrides.postTokenAmount ?? 150_000;
  const programId = overrides.programId === undefined ? JUPITER_V6 : overrides.programId;

  const accountKeys: Array<{ pubkey: string; signer: boolean; writable: boolean }> = [
    { pubkey: WALLET, signer: isSigner, writable: true },
    { pubkey: OTHER_WALLET, signer: !isSigner, writable: true },
  ];
  if (programId) {
    accountKeys.push({ pubkey: programId, signer: false, writable: false });
  }

  const preTokenBalances = [
    {
      accountIndex: 1,
      mint,
      owner,
      uiTokenAmount: {
        amount: String(preTok * 1_000_000),
        decimals: 6,
        uiAmount: preTok,
        uiAmountString: String(preTok),
      },
    },
  ];
  const postTokenBalances = [
    {
      accountIndex: 1,
      mint,
      owner,
      uiTokenAmount: {
        amount: String(postTok * 1_000_000),
        decimals: 6,
        uiAmount: postTok,
        uiAmountString: String(postTok),
      },
    },
  ];

  if (overrides.preUsdcAmount !== undefined || overrides.postUsdcAmount !== undefined) {
    const preUsdc = overrides.preUsdcAmount ?? 0;
    const postUsdc = overrides.postUsdcAmount ?? 0;
    preTokenBalances.push({
      accountIndex: 2,
      mint: USDC_MINT,
      owner,
      uiTokenAmount: {
        amount: String(preUsdc * 1_000_000),
        decimals: 6,
        uiAmount: preUsdc,
        uiAmountString: String(preUsdc),
      },
    });
    postTokenBalances.push({
      accountIndex: 2,
      mint: USDC_MINT,
      owner,
      uiTokenAmount: {
        amount: String(postUsdc * 1_000_000),
        decimals: 6,
        uiAmount: postUsdc,
        uiAmountString: String(postUsdc),
      },
    });
  }

  return {
    ...(overrides.includeSlot === false ? {} : { slot: 350_000_000 }),
    blockTime: 1_795_615_000,
    transaction: {
      signatures: [overrides.signature ?? "5SigDefaultBuy1111111111111111111111111111111"],
      message: {
        accountKeys,
      },
    },
    meta: {
      err: overrides.err !== undefined ? overrides.err : null,
      fee: 5000,
      preBalances: [preSol, 5_000_000_000],
      postBalances: [postSol, 5_000_000_000],
      preTokenBalances,
      postTokenBalances,
    },
  };
}

describe("quicknode-stream.server — 3-Layer Zero-Spam Pure Swap Filter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("verifies QuickNode HMAC-SHA256 and shared secret auth", () => {
    const SECRET = "test-qn-stream-secret-123456";
    const rawBody = JSON.stringify({ data: [] });
    const nonce = "abc123nonce";
    const timestamp = "1795615000";
    const sig = createHmac("sha256", SECRET)
      .update(`${nonce}${timestamp}${rawBody}`)
      .digest("hex");

    const reqHmac = new Request("https://cadelyt.com/api/webhooks/quicknode-stream", {
      method: "POST",
      headers: {
        "x-qn-nonce": nonce,
        "x-qn-timestamp": timestamp,
        "x-qn-signature": sig,
      },
      body: rawBody,
    });
    const reqBearer = new Request("https://cadelyt.com/api/webhooks/quicknode-stream", {
      method: "POST",
      headers: { Authorization: `Bearer ${SECRET}` },
    });

    expect(verifyQuickNodeStreamAuth(reqHmac, rawBody, SECRET)).toBe(true);
    expect(verifyQuickNodeStreamAuth(reqBearer, "{}", SECRET)).toBe(true);
    expect(verifyQuickNodeStreamAuth(reqBearer, "{}", "wrong")).toBe(false);
  });

  it("Layer 1: rejects failed transactions (meta.err !== null) and non-signer wallets", () => {
    const failedTx = makeSwapTx({ err: { InstructionError: [0, "Custom"] } });
    expect(evaluatePureSwap(failedTx, WALLET)).toBeNull();

    const nonSignerTx = makeSwapTx({ isSigner: false });
    expect(evaluatePureSwap(nonSignerTx, WALLET)).toBeNull();
    expect(extractSignerAddresses(nonSignerTx)).toEqual([OTHER_WALLET]);
  });

  it("Layer 2: detects genuine SOL BUY/SELL (>= 0.1 SOL) and USDC BUY (>= 10 USDC)", () => {
    // SOL BUY: spent 1.05 SOL, gained 150,000 token via Jupiter v6
    const buyTx = makeSwapTx({
      signature: "sigBuySol",
      preSolLamports: 10_000_000_000,
      postSolLamports: 8_950_000_000,
      preTokenAmount: 0,
      postTokenAmount: 150_000,
      programId: JUPITER_V6,
    });
    const buySwap = evaluatePureSwap(buyTx, WALLET);
    expect(buySwap).not.toBeNull();
    expect(buySwap?.side).toBe("BUY");
    expect(buySwap?.quoteAsset).toBe("SOL");
    expect(buySwap?.dexName).toBe("Jupiter v6");
    expect(buySwap?.quoteDelta).toBeCloseTo(-1.05, 6);
    expect(buySwap?.tokenDelta).toBe(150_000);

    // SOL SELL: sold 100,000 token, received +2.5 SOL via Pump.fun
    const sellTx = makeSwapTx({
      signature: "sigSellSol",
      preSolLamports: 5_000_000_000,
      postSolLamports: 7_500_000_000,
      preTokenAmount: 100_000,
      postTokenAmount: 0,
      programId: PUMP_FUN,
    });
    const sellSwap = evaluatePureSwap(sellTx, WALLET);
    expect(sellSwap).not.toBeNull();
    expect(sellSwap?.side).toBe("SELL");
    expect(sellSwap?.dexName).toBe("Pump.fun");
    expect(sellSwap?.quoteDelta).toBeCloseTo(2.5, 6);
    expect(sellSwap?.tokenDelta).toBe(-100_000);

    // USDC BUY: spent 50 USDC (SOL only paid 0.000005 gas fee)
    const usdcBuyTx = makeSwapTx({
      signature: "sigBuyUsdc",
      preSolLamports: 1_000_000_000,
      postSolLamports: 999_995_000,
      preUsdcAmount: 100,
      postUsdcAmount: 50,
      preTokenAmount: 0,
      postTokenAmount: 25_000,
    });
    const usdcBuy = evaluatePureSwap(usdcBuyTx, WALLET);
    expect(usdcBuy).not.toBeNull();
    expect(usdcBuy?.side).toBe("BUY");
    expect(usdcBuy?.quoteAsset).toBe("USDC");
    expect(usdcBuy?.quoteDelta).toBe(-50);
    expect(usdcBuy?.tokenDelta).toBe(25_000);
  });

  it("Layer 2 & 3: rejects non-DEX txs, sub-0.1 SOL dust, sub-10 USDC, 0.002 SOL rent reclaims, 1-way transfers, and WSOL wraps", () => {
    // Missing trusted DEX program ID -> Layer 3 rejects!
    const noDexTx = makeSwapTx({ programId: null });
    expect(detectTrustedDexProgram(noDexTx)).toBeNull();
    expect(evaluatePureSwap(noDexTx, WALLET)).toBeNull();

    // Below 0.001 SOL threshold (-0.0005 SOL)
    const microSolTx = makeSwapTx({
      preSolLamports: 1_000_000_000,
      postSolLamports: 999_500_000,
      preTokenAmount: 0,
      postTokenAmount: 5000,
    });
    expect(evaluatePureSwap(microSolTx, WALLET)).toBeNull();

    // Below 0.1 USDC threshold (-0.05 USDC)
    const microUsdcTx = makeSwapTx({
      preSolLamports: 1_000_000_000,
      postSolLamports: 999_995_000,
      preUsdcAmount: 50,
      postUsdcAmount: 49.95,
      preTokenAmount: 0,
      postTokenAmount: 5000,
    });
    expect(evaluatePureSwap(microUsdcTx, WALLET)).toBeNull();

    // Rent reclaim (+0.00203928 SOL)
    const rentReclaimTx = makeSwapTx({
      preSolLamports: 1_000_000_000,
      postSolLamports: 1_002_039_280,
      preTokenAmount: 0,
      postTokenAmount: 0,
    });
    expect(evaluatePureSwap(rentReclaimTx, WALLET)).toBeNull();

    // 1-way transfer / other owner's token deltas
    const oneWayTx = makeSwapTx({
      tokenOwner: OTHER_WALLET,
    });
    expect(evaluatePureSwap(oneWayTx, WALLET)).toBeNull();

    // WSOL wrap
    const wrapSolTx = makeSwapTx({
      tokenMint: WSOL_MINT,
      preTokenAmount: 0,
      postTokenAmount: 1,
    });
    expect(evaluatePureSwap(wrapSolTx, WALLET)).toBeNull();
  });

  it("Layer 4: deduplicates signatures and debounces rapid DCA buys over 2 seconds into 1 alert", async () => {
    vi.useFakeTimers();
    const debouncer = new PureSwapDebouncer(SWAP_DEBOUNCE_MS);
    const flushed: GroupedSwapAlert[] = [];
    const wallet = { id: "w-1", user_id: "u-1", address: WALLET, label: "KOL Whale" };

    expect(debouncer.claimSignature(WALLET, "sig-1")).toBe(true);
    expect(debouncer.claimSignature(WALLET, "sig-1")).toBe(false);

    const swap1 = evaluatePureSwap(
      makeSwapTx({
        signature: "sig-1",
        preSolLamports: 20_000_000_000,
        postSolLamports: 15_000_000_000, // -5 SOL
        preTokenAmount: 0,
        postTokenAmount: 1000,
      }),
      WALLET,
    )!;
    const swap2 = evaluatePureSwap(
      makeSwapTx({
        signature: "sig-2",
        preSolLamports: 15_000_000_000,
        postSolLamports: 5_000_000_000, // -10 SOL
        preTokenAmount: 1000,
        postTokenAmount: 3000, // +2000 tokens
      }),
      WALLET,
    )!;
    const swapOtherToken = evaluatePureSwap(
      makeSwapTx({
        signature: "sig-3",
        tokenMint: OTHER_MINT,
        preSolLamports: 5_000_000_000,
        postSolLamports: 4_000_000_000, // -1 SOL
        preTokenAmount: 0,
        postTokenAmount: 200,
      }),
      WALLET,
    )!;

    const p1 = debouncer.enqueue(wallet, swap1, (g) => {
      flushed.push(g);
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(flushed).toHaveLength(0);

    // Consecutive buy resets the 2s DCA buffer
    debouncer.enqueue(wallet, swap2, (g) => {
      flushed.push(g);
    });
    debouncer.enqueue(wallet, swapOtherToken, (g) => {
      flushed.push(g);
    });

    await vi.advanceTimersByTimeAsync(1_500);
    expect(flushed).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(600);
    await p1;

    expect(flushed).toHaveLength(2);
    const groupedMain = flushed.find((f) => f.tokenMint === TOKEN_MINT)!;
    expect(groupedMain.txCount).toBe(2);
    expect(groupedMain.totalQuoteDelta).toBeCloseTo(-15, 6);
    expect(groupedMain.totalTokenDelta).toBe(3000);
    expect(groupedMain.dexName).toBe("Jupiter v6");
    expect(groupedMain.signatures).toEqual(["sig-1", "sig-2"]);
  });

  it("extracts transactions from block arrays", () => {
    const innerTx = makeSwapTx({ signature: "sigBlock1", includeSlot: false });
    const blockPayload = [
      {
        slot: 300100,
        blockTime: 1795615000,
        transactions: [innerTx],
      },
    ];
    const extracted = extractStreamTransactions(blockPayload);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.slot).toBe(300100);
  });
});
