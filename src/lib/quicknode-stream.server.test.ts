import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  evaluatePureSwap,
  extractSignerAddresses,
  extractStreamTransactions,
  PureSwapDebouncer,
  SWAP_DEBOUNCE_MS,
  verifyQuickNodeStreamAuth,
  WSOL_MINT,
  type GroupedSwapAlert,
  type StreamRawTx,
} from "./quicknode-stream.server";

const WALLET = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";
const OTHER_WALLET = "7n84gquK7kMcvAJdSmo4M3PqTFu8nJnvrP7AwFwAeu86";
const TOKEN_MINT = "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump";
const OTHER_MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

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
}): StreamRawTx {
  const isSigner = overrides.isSigner ?? true;
  const owner = overrides.tokenOwner ?? WALLET;
  const mint = overrides.tokenMint ?? TOKEN_MINT;
  const preSol = overrides.preSolLamports ?? 10_000_000_000;
  const postSol = overrides.postSolLamports ?? 9_000_000_000;
  const preTok = overrides.preTokenAmount ?? 0;
  const postTok = overrides.postTokenAmount ?? 150_000;

  return {
    slot: 350_000_000,
    blockTime: 1_795_615_000,
    transaction: {
      signatures: [overrides.signature ?? "5SigDefaultBuy1111111111111111111111111111111"],
      message: {
        accountKeys: [
          { pubkey: WALLET, signer: isSigner, writable: true },
          { pubkey: OTHER_WALLET, signer: !isSigner, writable: true },
        ],
      },
    },
    meta: {
      err: overrides.err !== undefined ? overrides.err : null,
      fee: 5000,
      preBalances: [preSol, 5_000_000_000],
      postBalances: [postSol, 5_000_000_000],
      preTokenBalances: [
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
      ],
      postTokenBalances: [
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
      ],
    },
  };
}

describe("quicknode-stream.server — Pure Swap Filter", () => {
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

  it("Rule 1: ignores failed transactions (meta.err !== null) and non-signer wallets", () => {
    const failedTx = makeSwapTx({ err: { InstructionError: [0, "Custom"] } });
    expect(evaluatePureSwap(failedTx, WALLET)).toBeNull();

    const nonSignerTx = makeSwapTx({ isSigner: false });
    expect(evaluatePureSwap(nonSignerTx, WALLET)).toBeNull();
    expect(extractSignerAddresses(nonSignerTx)).toEqual([OTHER_WALLET]);
  });

  it("Rule 2 & 3: detects genuine BUY (>0.05 SOL spent + token gained) and SELL (>0.05 SOL gained + token sold)", () => {
    // BUY: spent 1.0 SOL, gained 150,000 token
    const buyTx = makeSwapTx({
      signature: "sigBuy1",
      preSolLamports: 10_000_000_000,
      postSolLamports: 8_950_000_000, // -1.05 SOL
      preTokenAmount: 0,
      postTokenAmount: 150_000,
    });
    const buySwap = evaluatePureSwap(buyTx, WALLET);
    expect(buySwap).not.toBeNull();
    expect(buySwap?.side).toBe("BUY");
    expect(buySwap?.tokenMint).toBe(TOKEN_MINT);
    expect(buySwap?.solDelta).toBeCloseTo(-1.05, 6);
    expect(buySwap?.tokenDelta).toBe(150_000);

    // SELL: sold 100,000 token, received +2.5 SOL
    const sellTx = makeSwapTx({
      signature: "sigSell1",
      preSolLamports: 5_000_000_000,
      postSolLamports: 7_500_000_000, // +2.5 SOL
      preTokenAmount: 100_000,
      postTokenAmount: 0,
    });
    const sellSwap = evaluatePureSwap(sellTx, WALLET);
    expect(sellSwap).not.toBeNull();
    expect(sellSwap?.side).toBe("SELL");
    expect(sellSwap?.solDelta).toBeCloseTo(2.5, 6);
    expect(sellSwap?.tokenDelta).toBe(-100_000);
  });

  it("Rule 3: ignores 1-way transfers, rent reclaim (0.002 SOL), sub-0.05 SOL micro swaps, WSOL wrapping, and other owners' token deltas", () => {
    // Rent reclaim (+0.00203928 SOL) when closing an empty token account (token delta = 0)
    const rentReclaimTx = makeSwapTx({
      preSolLamports: 1_000_000_000,
      postSolLamports: 1_002_039_280,
      preTokenAmount: 0,
      postTokenAmount: 0,
    });
    expect(evaluatePureSwap(rentReclaimTx, WALLET)).toBeNull();

    // Small swap below 0.05 SOL threshold (-0.04 SOL)
    const microSwapTx = makeSwapTx({
      preSolLamports: 1_000_000_000,
      postSolLamports: 960_000_000, // -0.04 SOL
      preTokenAmount: 0,
      postTokenAmount: 5000,
    });
    expect(evaluatePureSwap(microSwapTx, WALLET)).toBeNull();

    // 1-way SOL transfer (no token deltas owned by WALLET)
    const oneWayTransferTx = makeSwapTx({
      preSolLamports: 5_000_000_000,
      postSolLamports: 4_000_000_000,
      tokenOwner: OTHER_WALLET, // token change belongs to someone else!
      preTokenAmount: 0,
      postTokenAmount: 1000,
    });
    expect(evaluatePureSwap(oneWayTransferTx, WALLET)).toBeNull();

    // Wrapping SOL -> WSOL
    const wrapSolTx = makeSwapTx({
      tokenMint: WSOL_MINT,
      preSolLamports: 5_000_000_000,
      postSolLamports: 4_000_000_000,
      preTokenAmount: 0,
      postTokenAmount: 1,
    });
    expect(evaluatePureSwap(wrapSolTx, WALLET)).toBeNull();
  });

  it("Rule 4: deduplicates signatures and debounces consecutive same-token swaps for 10 seconds into 1 alert", async () => {
    vi.useFakeTimers();
    const debouncer = new PureSwapDebouncer(SWAP_DEBOUNCE_MS);
    const flushed: GroupedSwapAlert[] = [];

    const wallet = { id: "w-1", user_id: "u-1", address: WALLET, label: "Whale 1" };

    // Duplicate signature check
    expect(debouncer.claimSignature(WALLET, "sig-1")).toBe(true);
    expect(debouncer.claimSignature(WALLET, "sig-1")).toBe(false);

    const swap1 = evaluatePureSwap(
      makeSwapTx({
        signature: "sig-1",
        preSolLamports: 10_000_000_000,
        postSolLamports: 9_000_000_000, // -1.0 SOL
        preTokenAmount: 0,
        postTokenAmount: 1000,
      }),
      WALLET,
    )!;
    const swap2 = evaluatePureSwap(
      makeSwapTx({
        signature: "sig-2",
        preSolLamports: 9_000_000_000,
        postSolLamports: 8_500_000_000, // -0.5 SOL
        preTokenAmount: 1000,
        postTokenAmount: 1600, // +600 tokens
      }),
      WALLET,
    )!;
    const swapOtherToken = evaluatePureSwap(
      makeSwapTx({
        signature: "sig-3",
        tokenMint: OTHER_MINT,
        preSolLamports: 8_500_000_000,
        postSolLamports: 8_000_000_000, // -0.5 SOL
        preTokenAmount: 0,
        postTokenAmount: 200,
      }),
      WALLET,
    )!;

    const p1 = debouncer.enqueue(wallet, swap1, (g) => {
      flushed.push(g);
    });
    await vi.advanceTimersByTimeAsync(5_000);
    // Still debouncing at 5s
    expect(flushed).toHaveLength(0);

    // Consecutive buy on SAME token resets the 10s debounce timer & accumulates!
    debouncer.enqueue(wallet, swap2, (g) => {
      flushed.push(g);
    });
    debouncer.enqueue(wallet, swapOtherToken, (g) => {
      flushed.push(g);
    });

    await vi.advanceTimersByTimeAsync(6_000);
    // At t=11s (6s after swap2), still waiting for the full 10s debounce window after swap2!
    expect(flushed).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(4_500);
    await p1;

    // Now both groups flushed cleanly: TOKEN_MINT grouped (2 txs), OTHER_MINT (1 tx)
    expect(flushed).toHaveLength(2);
    const groupedMain = flushed.find((f) => f.tokenMint === TOKEN_MINT)!;
    expect(groupedMain.txCount).toBe(2);
    expect(groupedMain.totalSolDelta).toBeCloseTo(-1.5, 6);
    expect(groupedMain.totalTokenDelta).toBe(1600);
    expect(groupedMain.signatures).toEqual(["sig-1", "sig-2"]);
  });

  it("extracts transactions from block arrays", () => {
    const innerTx = makeSwapTx({ signature: "sigBlock1" });
    delete innerTx.slot;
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
