import { describe, expect, it } from "vitest";
import {
  classifyActivity,
  computeTokenDeltas,
  normalizeActivity,
  normalizeBlockTime,
  normalizeStatus,
} from "./solana-activity";
import type { RawTransaction, SignatureInfo } from "./solana-rpc.server";

const info: SignatureInfo = {
  signature: "5" + "a".repeat(63),
  slot: 42,
  blockTime: 1_700_000_000,
  err: null,
};

function tx(overrides: Partial<RawTransaction> = {}): RawTransaction {
  return { slot: 42, blockTime: 1_700_000_000, meta: { err: null, fee: 5000 }, ...overrides };
}

describe("normalizeStatus", () => {
  it("treats explicitly-null metadata error as success", () => {
    expect(normalizeStatus({ err: null }, "ignored")).toBe("success");
    expect(normalizeStatus({ err: {} }, "ignored")).toBe("success");
  });

  it("treats a populated error object as failed", () => {
    expect(normalizeStatus({ err: { InstructionError: [0, "Custom"] } }, undefined)).toBe("failed");
  });

  it("reports unknown when metadata exists but has no err field", () => {
    expect(normalizeStatus({}, undefined)).toBe("unknown");
    expect(normalizeStatus({ err: undefined }, undefined)).toBe("unknown");
  });

  it("falls back to the signature err when metadata is absent", () => {
    expect(normalizeStatus(null, null)).toBe("success");
    expect(normalizeStatus(undefined, { SomeError: 1 })).toBe("failed");
    expect(normalizeStatus(null, { SomeError: 1 })).toBe("failed");
  });

  it("reports unknown when no evidence is available from either source", () => {
    expect(normalizeStatus(null, undefined)).toBe("unknown");
    expect(normalizeStatus(undefined, undefined)).toBe("unknown");
  });

  it("prefers metadata over the signature err", () => {
    // Signature says failed, metadata says success: metadata is authoritative.
    expect(normalizeStatus({ err: null }, { SomeError: 1 })).toBe("success");
  });
});

describe("normalizeBlockTime", () => {
  it("converts unix seconds to ISO", () => {
    expect(normalizeBlockTime(1_700_000_000)).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it("returns null for missing or invalid values", () => {
    expect(normalizeBlockTime(null)).toBeNull();
    expect(normalizeBlockTime(undefined)).toBeNull();
    expect(normalizeBlockTime(0)).toBeNull();
    expect(normalizeBlockTime(-5)).toBeNull();
    expect(normalizeBlockTime(Number.NaN)).toBeNull();
  });
});

describe("computeTokenDeltas", () => {
  it("returns empty when token balances are unavailable", () => {
    expect(computeTokenDeltas(undefined)).toEqual([]);
    expect(computeTokenDeltas(null)).toEqual([]);
    expect(computeTokenDeltas({})).toEqual([]);
  });

  it("computes a positive delta for a received token", () => {
    const deltas = computeTokenDeltas({
      preTokenBalances: [],
      postTokenBalances: [
        { accountIndex: 1, mint: "MintAAA", uiTokenAmount: { amount: "1500", decimals: 2, uiAmount: 15 } },
      ],
    });
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toMatchObject({ mint: "MintAAA", amountDelta: "1500", decimals: 2, uiAmountDelta: 15 });
  });

  it("computes a negative delta for a sent token", () => {
    const deltas = computeTokenDeltas({
      preTokenBalances: [
        { accountIndex: 1, mint: "MintAAA", uiTokenAmount: { amount: "2000", decimals: 2, uiAmount: 20 } },
      ],
      postTokenBalances: [
        { accountIndex: 1, mint: "MintAAA", uiTokenAmount: { amount: "500", decimals: 2, uiAmount: 5 } },
      ],
    });
    expect(deltas[0]).toMatchObject({ amountDelta: "-1500", uiAmountDelta: -15 });
  });

  it("omits unchanged mints", () => {
    const deltas = computeTokenDeltas({
      preTokenBalances: [
        { accountIndex: 1, mint: "MintAAA", uiTokenAmount: { amount: "100", decimals: 0, uiAmount: 100 } },
      ],
      postTokenBalances: [
        { accountIndex: 1, mint: "MintAAA", uiTokenAmount: { amount: "100", decimals: 0, uiAmount: 100 } },
      ],
    });
    expect(deltas).toEqual([]);
  });

  it("aggregates the same mint across multiple account indexes into a net delta", () => {
    const deltas = computeTokenDeltas({
      preTokenBalances: [
        { accountIndex: 1, mint: "MintAAA", uiTokenAmount: { amount: "100", decimals: 0, uiAmount: 100 } },
        { accountIndex: 2, mint: "MintAAA", uiTokenAmount: { amount: "0", decimals: 0, uiAmount: 0 } },
      ],
      postTokenBalances: [
        { accountIndex: 1, mint: "MintAAA", uiTokenAmount: { amount: "0", decimals: 0, uiAmount: 0 } },
        { accountIndex: 2, mint: "MintAAA", uiTokenAmount: { amount: "50", decimals: 0, uiAmount: 50 } },
      ],
    });
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toMatchObject({ mint: "MintAAA", amountDelta: "-50", decimals: 0, uiAmountDelta: -50 });
  });

describe("computeTokenDeltas — tracked wallet net accuracy & regression suite", () => {
  const TRACKED_WALLET = "TrackedWallet111111111111111111111111111111";
  const EXTERNAL_WALLET = "ExternalWallet22222222222222222222222222222";
  const MINT_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const MINT_BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

  it("1. Transfer between two token accounts owned by the same tracked wallet (zero net change)", () => {
    const meta = {
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "100000000", decimals: 6, uiAmount: 100 },
        },
        {
          accountIndex: 2,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "20000000", decimals: 6, uiAmount: 20 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "60000000", decimals: 6, uiAmount: 60 },
        },
        {
          accountIndex: 2,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "60000000", decimals: 6, uiAmount: 60 },
        },
      ],
    };

    const deltas = computeTokenDeltas(meta, TRACKED_WALLET);
    expect(deltas).toEqual([]);
  });

  it("2. Transfer from the tracked wallet to an external wallet", () => {
    const meta = {
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "100000000", decimals: 6, uiAmount: 100 },
        },
        {
          accountIndex: 2,
          mint: MINT_USDC,
          owner: EXTERNAL_WALLET,
          uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "70000000", decimals: 6, uiAmount: 70 },
        },
        {
          accountIndex: 2,
          mint: MINT_USDC,
          owner: EXTERNAL_WALLET,
          uiTokenAmount: { amount: "30000000", decimals: 6, uiAmount: 30 },
        },
      ],
    };

    const deltas = computeTokenDeltas(meta, TRACKED_WALLET);
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toEqual({
      mint: MINT_USDC,
      amountDelta: "-30000000",
      decimals: 6,
      uiAmountDelta: -30,
    });
  });

  it("3. Transfer from an external wallet to the tracked wallet", () => {
    const meta = {
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: EXTERNAL_WALLET,
          uiTokenAmount: { amount: "50000000", decimals: 6, uiAmount: 50 },
        },
        {
          accountIndex: 2,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "10000000", decimals: 6, uiAmount: 10 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: EXTERNAL_WALLET,
          uiTokenAmount: { amount: "20000000", decimals: 6, uiAmount: 20 },
        },
        {
          accountIndex: 2,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "40000000", decimals: 6, uiAmount: 40 },
        },
      ],
    };

    const deltas = computeTokenDeltas(meta, TRACKED_WALLET);
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toEqual({
      mint: MINT_USDC,
      amountDelta: "30000000",
      decimals: 6,
      uiAmountDelta: 30,
    });
  });

  it("4. Swap involving two different mints (excludes opposing liquidity pool deltas)", () => {
    const POOL_WALLET = "PoolWallet333333333333333333333333333333333";
    const meta = {
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "100000000", decimals: 6, uiAmount: 100 },
        },
        {
          accountIndex: 2,
          mint: MINT_BONK,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "0", decimals: 5, uiAmount: 0 },
        },
        {
          accountIndex: 3,
          mint: MINT_USDC,
          owner: POOL_WALLET,
          uiTokenAmount: { amount: "100000000000", decimals: 6, uiAmount: 100000 },
        },
        {
          accountIndex: 4,
          mint: MINT_BONK,
          owner: POOL_WALLET,
          uiTokenAmount: { amount: "500000000000", decimals: 5, uiAmount: 5000000 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
        },
        {
          accountIndex: 2,
          mint: MINT_BONK,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "500000000", decimals: 5, uiAmount: 5000 },
        },
        {
          accountIndex: 3,
          mint: MINT_USDC,
          owner: POOL_WALLET,
          uiTokenAmount: { amount: "100100000000", decimals: 6, uiAmount: 100100 },
        },
        {
          accountIndex: 4,
          mint: MINT_BONK,
          owner: POOL_WALLET,
          uiTokenAmount: { amount: "499500000000", decimals: 5, uiAmount: 4995000 },
        },
      ],
    };

    const deltas = computeTokenDeltas(meta, TRACKED_WALLET);
    expect(deltas).toHaveLength(2);
    expect(deltas).toContainEqual({
      mint: MINT_USDC,
      amountDelta: "-100000000",
      decimals: 6,
      uiAmountDelta: -100,
    });
    expect(deltas).toContainEqual({
      mint: MINT_BONK,
      amountDelta: "500000000",
      decimals: 5,
      uiAmountDelta: 5000,
    });
  });

  it("5. Newly created token account (absent in preTokenBalances)", () => {
    const meta = {
      preTokenBalances: [],
      postTokenBalances: [
        {
          accountIndex: 8,
          mint: MINT_BONK,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "685027163990", decimals: 6, uiAmount: 685027.16399 },
        },
      ],
    };

    const deltas = computeTokenDeltas(meta, TRACKED_WALLET);
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toEqual({
      mint: MINT_BONK,
      amountDelta: "685027163990",
      decimals: 6,
      uiAmountDelta: 685027.16399,
    });
  });

  it("6. Closed token account (absent in postTokenBalances)", () => {
    const meta = {
      preTokenBalances: [
        {
          accountIndex: 4,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "50000000", decimals: 6, uiAmount: 50 },
        },
      ],
      postTokenBalances: [],
    };

    const deltas = computeTokenDeltas(meta, TRACKED_WALLET);
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toEqual({
      mint: MINT_USDC,
      amountDelta: "-50000000",
      decimals: 6,
      uiAmountDelta: -50,
    });
  });

  it("7. Multiple accounts holding the same mint (aggregated net amount)", () => {
    const meta = {
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "100000000", decimals: 6, uiAmount: 100 },
        },
        {
          accountIndex: 2,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "20000000", decimals: 6, uiAmount: 20 },
        },
        {
          accountIndex: 3,
          mint: MINT_USDC,
          owner: EXTERNAL_WALLET,
          uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "50000000", decimals: 6, uiAmount: 50 },
        },
        {
          accountIndex: 2,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "40000000", decimals: 6, uiAmount: 40 },
        },
        {
          accountIndex: 3,
          mint: MINT_USDC,
          owner: EXTERNAL_WALLET,
          uiTokenAmount: { amount: "30000000", decimals: 6, uiAmount: 30 },
        },
      ],
    };

    const deltas = computeTokenDeltas(meta, TRACKED_WALLET);
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toEqual({
      mint: MINT_USDC,
      amountDelta: "-30000000",
      decimals: 6,
      uiAmountDelta: -30,
    });
  });

  it("8. Missing pre/post token balance entries or corrupt amounts", () => {
    expect(computeTokenDeltas(undefined, TRACKED_WALLET)).toEqual([]);
    expect(computeTokenDeltas(null, TRACKED_WALLET)).toEqual([]);
    expect(computeTokenDeltas({}, TRACKED_WALLET)).toEqual([]);

    const corruptMeta = {
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "not-a-number", decimals: 6, uiAmount: 1 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "50000000", decimals: 6, uiAmount: 50 },
        },
      ],
    };
    expect(computeTokenDeltas(corruptMeta, TRACKED_WALLET)).toEqual([]);
  });

  it("9. Zero net wallet-level balance change across unchanged and offsetting accounts", () => {
    const meta = {
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "50000000", decimals: 6, uiAmount: 50 },
        },
        {
          accountIndex: 2,
          mint: MINT_BONK,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "10000000", decimals: 5, uiAmount: 100 },
        },
        {
          accountIndex: 3,
          mint: MINT_BONK,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "0", decimals: 5, uiAmount: 0 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: MINT_USDC,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "50000000", decimals: 6, uiAmount: 50 },
        },
        {
          accountIndex: 2,
          mint: MINT_BONK,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "0", decimals: 5, uiAmount: 0 },
        },
        {
          accountIndex: 3,
          mint: MINT_BONK,
          owner: TRACKED_WALLET,
          uiTokenAmount: { amount: "10000000", decimals: 5, uiAmount: 100 },
        },
      ],
    };

    const deltas = computeTokenDeltas(meta, TRACKED_WALLET);
    expect(deltas).toEqual([]);
  });

  it("10. Prevents opposing pool deltas from real Mainnet Pump/Raydium swap transaction", () => {
    const TRADER_WALLET = "5wJGoVtqi94wM19GZSGjZYsYz7FbJyLhM95Wz7e4v4eV";
    const POOL_WALLET = "9kYprBfpTgyiFFBcdWimh7zbkask3nh9XB9uAtDyi1CE";
    const PUMP_MINT = "48tB3zWseNAs2xwTg3WuLcghTcy9WWRYYNdCVkCFpump";

    const realMeta = {
      preTokenBalances: [
        {
          accountIndex: 16,
          mint: PUMP_MINT,
          owner: POOL_WALLET,
          uiTokenAmount: { amount: "980989186742591", decimals: 6, uiAmount: 980989186.742591 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 8,
          mint: PUMP_MINT,
          owner: TRADER_WALLET,
          uiTokenAmount: { amount: "685027163990", decimals: 6, uiAmount: 685027.16399 },
        },
        {
          accountIndex: 16,
          mint: PUMP_MINT,
          owner: POOL_WALLET,
          uiTokenAmount: { amount: "980304159578601", decimals: 6, uiAmount: 980304159.578601 },
        },
      ],
    };

    const traderDeltas = computeTokenDeltas(realMeta, TRADER_WALLET);
    expect(traderDeltas).toEqual([
      {
        mint: PUMP_MINT,
        amountDelta: "685027163990",
        decimals: 6,
        uiAmountDelta: 685027.16399,
      },
    ]);

    const poolDeltas = computeTokenDeltas(realMeta, POOL_WALLET);
    expect(poolDeltas).toEqual([
      {
        mint: PUMP_MINT,
        amountDelta: "-685027163990",
        decimals: 6,
        uiAmountDelta: -685027.16399,
      },
    ]);
  });
});


  it("handles u64-scale amounts without precision loss", () => {
    const deltas = computeTokenDeltas({
      preTokenBalances: [],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: "MintBig",
          uiTokenAmount: { amount: "18446744073709551615", decimals: 9, uiAmount: null },
        },
      ],
    });
    expect(deltas[0]?.amountDelta).toBe("18446744073709551615");
    expect(deltas[0]?.uiAmountDelta).toBeNull();
  });

  it("drops an unparseable amount rather than guessing", () => {
    const deltas = computeTokenDeltas({
      preTokenBalances: [],
      postTokenBalances: [
        { accountIndex: 1, mint: "MintBad", uiTokenAmount: { amount: "not-a-number", decimals: 2, uiAmount: 1 } },
      ],
    });
    expect(deltas).toEqual([]);
  });
});

describe("classifyActivity", () => {
  it("never claims a swap or a buy/sell for token movement", () => {
    const result = classifyActivity({
      tokenDeltas: [{ mint: "MintAAA", amountDelta: "-100", decimals: 0, uiAmountDelta: -100 }],
      status: "success",
    });
    expect(result).toBe("unknown");
    expect(result).not.toBe("swap");
  });

  it("reports a plain SOL movement as a transfer", () => {
    expect(classifyActivity({ tokenDeltas: [], status: "success" })).toBe("transfer");
  });

  it("reports a failed transaction with no token movement as other", () => {
    expect(classifyActivity({ tokenDeltas: [], status: "failed" })).toBe("other");
  });

  it("does not infer a transfer when the status is unknown", () => {
    expect(classifyActivity({ tokenDeltas: [], status: "unknown" })).toBe("unknown");
  });
});

describe("normalizeActivity", () => {
  it("builds a full row from a resolved transaction", () => {
    const row = normalizeActivity(info, tx());
    expect(row).toMatchObject({
      signature: info.signature,
      slot: 42,
      status: "success",
      fee_lamports: 5000,
      classification: "transfer",
    });
    expect(row?.block_time).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it("still records the signature when details are unavailable", () => {
    const row = normalizeActivity(info, null);
    expect(row).toMatchObject({ signature: info.signature, slot: 42, status: "success" });
    expect(row?.fee_lamports).toBeNull();
    expect(row?.token_deltas).toEqual([]);
  });

  it("leaves slot and block_time null when the RPC omits them", () => {
    const row = normalizeActivity({ signature: "5" + "b".repeat(63) }, null);
    expect(row?.slot).toBeNull();
    expect(row?.block_time).toBeNull();
    // No transaction and no reported err: status is honestly unknown.
    expect(row?.status).toBe("unknown");
  });

  it("marks a failed transaction and never fabricates a fee", () => {
    const row = normalizeActivity(info, {
      slot: 42,
      blockTime: null,
      meta: { err: { InstructionError: [0, "Custom"] } },
    });
    expect(row?.status).toBe("failed");
    expect(row?.fee_lamports).toBeNull();
    // blockTime is absent on the tx, so the signature entry's time is used.
    expect(row?.block_time).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it("leaves block_time null when neither source provides a time", () => {
    const row = normalizeActivity({ signature: "5" + "c".repeat(63) }, { slot: 7, meta: { err: null } });
    expect(row?.block_time).toBeNull();
  });

  it("rejects a signature-less entry instead of storing junk", () => {
    expect(normalizeActivity({ signature: "   " }, null)).toBeNull();
  });

  it("ignores a non-integer or negative slot and fee", () => {
    const row = normalizeActivity(info, { slot: -1, blockTime: 1_700_000_000, meta: { fee: -3 } });
    expect(row?.slot).toBeNull();
    expect(row?.fee_lamports).toBeNull();
  });

  it("is deterministic, so re-ingesting the same transaction is idempotent", () => {
    const a = normalizeActivity(info, tx());
    const b = normalizeActivity(info, tx());
    expect(a).toEqual(b);
  });

  it("produces no price, USD value, PnL, or ranking fields", () => {
    const row = normalizeActivity(info, tx());
    const keys = Object.keys(row ?? {});
    for (const forbidden of ["price", "usd", "pnl", "profit", "score", "rank", "winRate"]) {
      expect(keys).not.toContain(forbidden);
    }
  });

describe("normalizeActivity — missing metadata regression", () => {
  const sig = "5" + "d".repeat(63);

  it("does NOT report success when the transaction object has no metadata", () => {
    const row = normalizeActivity({ signature: sig, slot: 10, blockTime: 1_700_000_000 }, { slot: 10 });
    expect(row?.status).toBe("unknown");
    expect(row?.classification).toBe("unknown");
  });

  it("still records the signature, slot and time when metadata is missing", () => {
    const row = normalizeActivity({ signature: sig, slot: 10, blockTime: 1_700_000_000 }, { slot: 10 });
    expect(row?.signature).toBe(sig);
    expect(row?.slot).toBe(10);
    expect(row?.block_time).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it("uses the signature err when metadata is absent but the signature reports one", () => {
    const row = normalizeActivity({ signature: sig, slot: 10, err: { InstructionError: [0, "Custom"] } }, { slot: 10 });
    expect(row?.status).toBe("failed");
    expect(row?.classification).toBe("other");
  });

  it("reports success only with positive metadata evidence", () => {
    const row = normalizeActivity({ signature: sig, slot: 10 }, { slot: 10, meta: { err: null, fee: 5000 } });
    expect(row?.status).toBe("success");
    expect(row?.classification).toBe("transfer");
    expect(row?.fee_lamports).toBe(5000);
  });

  it("reports failed for an explicit metadata error", () => {
    const row = normalizeActivity({ signature: sig, slot: 10 }, { slot: 10, meta: { err: { InstructionError: [0, "Custom"] } } });
    expect(row?.status).toBe("failed");
  });

  it("reports unknown when tx is null and the signature has no err either", () => {
    // info.err is undefined and tx is null: no evidence at all.
    const row = normalizeActivity({ signature: sig, slot: 10 }, null);
    expect(row?.status).toBe("unknown");
  });

  it("keeps success when tx is null but the signature explicitly reports no error", () => {
    const row = normalizeActivity({ signature: sig, slot: 10, err: null }, null);
    expect(row?.status).toBe("success");
    expect(row?.classification).toBe("transfer");
  });
});

});

