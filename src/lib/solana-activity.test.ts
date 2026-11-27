import { describe, expect, it } from "vitest";
import {
  classifyActivity,
  computeTokenDeltas,
  computeTokenDeltasDetailed,
  decodeFailureIntelligence,
  deriveWalletInvolvement,
  detectMevTip,
  DEX_PROGRAM_IDS,
  HELIUS_TIP_ACCOUNTS,
  JITO_TIP_ACCOUNTS,
  normalizeActivity,
  normalizeBlockTime,
  normalizeStatus,
  PUMPFUN_PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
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
    expect(normalizeStatus({ err: null }, null)).toBe("success");
    expect(normalizeStatus({ err: null }, { SomeError: 1 })).toBe("success");
  });

  it("reports unknown for an empty metadata error object, never success", () => {
    expect(normalizeStatus({ err: {} }, null)).toBe("unknown");
    expect(normalizeStatus({ err: [] }, null)).toBe("unknown");
  });

  it("treats a non-empty metadata error object as failed", () => {
    expect(normalizeStatus({ err: { InstructionError: [0, "Custom"] } }, undefined)).toBe("failed");
    expect(normalizeStatus({ err: { AccountInUse: {} } }, null)).toBe("failed");
    expect(normalizeStatus({ err: { DuplicateInstruction: 0 } }, null)).toBe("failed");
  });

  it("reports unknown when metadata exists but has no err field", () => {
    expect(normalizeStatus({}, undefined)).toBe("unknown");
    expect(normalizeStatus({ err: undefined }, undefined)).toBe("unknown");
    // A signature error cannot stand in for missing metadata evidence.
    expect(normalizeStatus({}, { SomeError: 1 })).toBe("unknown");
  });

  it("reports unknown for malformed metadata error representations", () => {
    for (const malformed of ["", "BlockhashNotFound", "custom", 0, 123, false, true, [], [1, 2]]) {
      expect(normalizeStatus({ err: malformed }, null)).toBe("unknown");
    }
  });

  it("never reports success from a null signature fallback when metadata is missing", () => {
    expect(normalizeStatus(null, null)).toBe("unknown");
    expect(normalizeStatus(undefined, null)).toBe("unknown");
    expect(normalizeStatus(null, undefined)).toBe("unknown");
    expect(normalizeStatus(undefined, undefined)).toBe("unknown");
  });

  it("reports unknown for an empty signature fallback object", () => {
    expect(normalizeStatus(null, {})).toBe("unknown");
    expect(normalizeStatus(undefined, {})).toBe("unknown");
  });

  it("treats a non-empty signature fallback object as failed when metadata is missing", () => {
    expect(normalizeStatus(null, { InstructionError: [0, "Custom"] })).toBe("failed");
    expect(normalizeStatus(undefined, { SomeError: 1 })).toBe("failed");
    expect(normalizeStatus(null, { AccountInUse: {} })).toBe("failed");
  });

  it("reports unknown for malformed signature fallback representations", () => {
    for (const malformed of ["", "BlockhashNotFound", "custom", 0, 123, false, true, [], [1, 2]]) {
      expect(normalizeStatus(null, malformed)).toBe("unknown");
    }
  });

  it("prefers metadata evidence over the signature err", () => {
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
        {
          accountIndex: 1,
          mint: "MintAAA",
          uiTokenAmount: { amount: "1500", decimals: 2, uiAmount: 15 },
        },
      ],
    });
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toMatchObject({
      mint: "MintAAA",
      amountDelta: "1500",
      decimals: 2,
      uiAmountDelta: 15,
    });
  });

  it("computes a negative delta for a sent token", () => {
    const deltas = computeTokenDeltas({
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: "MintAAA",
          uiTokenAmount: { amount: "2000", decimals: 2, uiAmount: 20 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: "MintAAA",
          uiTokenAmount: { amount: "500", decimals: 2, uiAmount: 5 },
        },
      ],
    });
    expect(deltas[0]).toMatchObject({ amountDelta: "-1500", uiAmountDelta: -15 });
  });

  it("omits unchanged mints", () => {
    const deltas = computeTokenDeltas({
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: "MintAAA",
          uiTokenAmount: { amount: "100", decimals: 0, uiAmount: 100 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: "MintAAA",
          uiTokenAmount: { amount: "100", decimals: 0, uiAmount: 100 },
        },
      ],
    });
    expect(deltas).toEqual([]);
  });

  it("aggregates the same mint across multiple account indexes into a net delta", () => {
    const deltas = computeTokenDeltas({
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: "MintAAA",
          uiTokenAmount: { amount: "100", decimals: 0, uiAmount: 100 },
        },
        {
          accountIndex: 2,
          mint: "MintAAA",
          uiTokenAmount: { amount: "0", decimals: 0, uiAmount: 0 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: "MintAAA",
          uiTokenAmount: { amount: "0", decimals: 0, uiAmount: 0 },
        },
        {
          accountIndex: 2,
          mint: "MintAAA",
          uiTokenAmount: { amount: "50", decimals: 0, uiAmount: 50 },
        },
      ],
    });
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toMatchObject({
      mint: "MintAAA",
      amountDelta: "-50",
      decimals: 0,
      uiAmountDelta: -50,
    });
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
        {
          accountIndex: 1,
          mint: "MintBad",
          uiTokenAmount: { amount: "not-a-number", decimals: 2, uiAmount: 1 },
        },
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

  it("still records the signature when details are unavailable, without claiming success", () => {
    const row = normalizeActivity(info, null);
    expect(row).toMatchObject({ signature: info.signature, slot: 42, status: "unknown" });
    expect(row?.classification).toBe("unknown");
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
    const row = normalizeActivity(
      { signature: "5" + "c".repeat(63) },
      { slot: 7, meta: { err: null } },
    );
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
      const row = normalizeActivity(
        { signature: sig, slot: 10, blockTime: 1_700_000_000 },
        { slot: 10 },
      );
      expect(row?.status).toBe("unknown");
      expect(row?.classification).toBe("unknown");
    });

    it("still records the signature, slot and time when metadata is missing", () => {
      const row = normalizeActivity(
        { signature: sig, slot: 10, blockTime: 1_700_000_000 },
        { slot: 10 },
      );
      expect(row?.signature).toBe(sig);
      expect(row?.slot).toBe(10);
      expect(row?.block_time).toBe(new Date(1_700_000_000_000).toISOString());
    });

    it("uses the signature err when metadata is absent but never invents a classification", () => {
      const row = normalizeActivity(
        { signature: sig, slot: 10, err: { InstructionError: [0, "Custom"] } },
        { slot: 10 },
      );
      expect(row?.status).toBe("failed");
      // No transaction metadata: the failure category is unknown, not "other".
      expect(row?.classification).toBe("unknown");
      expect(row?.intelligence.involvement).toBe("UNKNOWN");
      expect(row?.token_metadata_status).toBe("unavailable");
    });

    it("reports success only with positive metadata evidence", () => {
      const row = normalizeActivity(
        { signature: sig, slot: 10 },
        { slot: 10, meta: { err: null, fee: 5000 } },
      );
      expect(row?.status).toBe("success");
      expect(row?.classification).toBe("transfer");
      expect(row?.fee_lamports).toBe(5000);
    });

    it("reports failed for an explicit metadata error", () => {
      const row = normalizeActivity(
        { signature: sig, slot: 10 },
        { slot: 10, meta: { err: { InstructionError: [0, "Custom"] } } },
      );
      expect(row?.status).toBe("failed");
    });

    it("reports unknown when tx is null and the signature has no err either", () => {
      // info.err is undefined and tx is null: no evidence at all.
      const row = normalizeActivity({ signature: sig, slot: 10 }, null);
      expect(row?.status).toBe("unknown");
    });

    it("does not claim success or a transfer when tx is null", () => {
      const row = normalizeActivity({ signature: sig, slot: 10, err: null }, null);
      // A missing transaction body is not evidence of success, even when the
      // signature listing reports no error.
      expect(row?.status).toBe("unknown");
      expect(row?.classification).toBe("unknown");
      expect(row?.intelligence.involvement).toBe("UNKNOWN");
      expect(row?.token_metadata_status).toBe("unavailable");
      expect(row?.fee_lamports).toBeNull();
    });
  });
});

describe("Activity Intelligence — Wallet Involvement Detection", () => {
  const WALLET_A = "WalletA1111111111111111111111111111111111";
  const WALLET_B = "WalletB2222222222222222222222222222222222";
  const WALLET_C = "WalletC3333333333333333333333333333333333";
  const MINT_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

  it("identifies tracked wallet as SIGNER_FEE_PAYER when at accountKeys[0]", () => {
    const rawTx: RawTransaction = {
      slot: 100,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: WALLET_A, signer: true, writable: true },
            { pubkey: WALLET_B, signer: false, writable: true },
          ],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000, 500_000],
        postBalances: [995_000, 500_000], // Only paid fee 5000
        preTokenBalances: [],
        postTokenBalances: [],
      },
    };

    const inv = deriveWalletInvolvement({
      tx: rawTx,
      walletAddress: WALLET_A,
      tokenDeltas: [],
    });

    expect(inv.is_fee_payer).toBe(true);
    expect(inv.is_signer).toBe(true);
    expect(inv.is_writable).toBe(true);
    expect(inv.wallet_fee_lamports).toBe(5000);
    expect(inv.transaction_fee_lamports).toBe(5000);
    expect(inv.has_sol_balance_change).toBe(false); // Fee excluded
    expect(inv.has_token_balance_change).toBe(false);
    expect(inv.involvement).toBe("SIGNER_FEE_PAYER");
  });

  it("detects pure SOL balance change when fee payer transfers SOL", () => {
    const rawTx: RawTransaction = {
      slot: 100,
      transaction: {
        message: {
          accountKeys: [WALLET_A, WALLET_B],
          header: {
            numRequiredSignatures: 1,
            numReadonlySignedAccounts: 0,
            numReadonlyUnsignedAccounts: 0,
          },
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000, 500_000],
        postBalances: [895_000, 600_000], // 100_000 sent + 5000 fee
      },
    };

    const inv = deriveWalletInvolvement({
      tx: rawTx,
      walletAddress: WALLET_A,
      tokenDeltas: [],
    });

    expect(inv.is_fee_payer).toBe(true);
    expect(inv.has_sol_balance_change).toBe(true);
    expect(inv.involvement).toBe("SIGNER_FEE_PAYER");
  });

  it("identifies tracked wallet as SIGNER_NON_PAYER when co-signer", () => {
    const rawTx: RawTransaction = {
      slot: 100,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: WALLET_A, signer: true, writable: true },
            { pubkey: WALLET_B, signer: true, writable: false },
          ],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000, 500_000],
        postBalances: [995_000, 500_000],
      },
    };

    const inv = deriveWalletInvolvement({
      tx: rawTx,
      walletAddress: WALLET_B,
      tokenDeltas: [],
    });

    expect(inv.is_fee_payer).toBe(false);
    expect(inv.is_signer).toBe(true);
    expect(inv.wallet_fee_lamports).toBe(0);
    expect(inv.transaction_fee_lamports).toBe(5000);
    expect(inv.involvement).toBe("SIGNER_NON_PAYER");
  });

  it("identifies tracked wallet as WRITABLE_TARGET when recipient non-signer", () => {
    const rawTx: RawTransaction = {
      slot: 100,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: WALLET_A, signer: true, writable: true },
            { pubkey: WALLET_B, signer: false, writable: true },
          ],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000, 500_000],
        postBalances: [945_000, 550_000], // received 50k
      },
    };

    const inv = deriveWalletInvolvement({
      tx: rawTx,
      walletAddress: WALLET_B,
      tokenDeltas: [],
    });

    expect(inv.is_fee_payer).toBe(false);
    expect(inv.is_signer).toBe(false);
    expect(inv.is_writable).toBe(true);
    expect(inv.has_sol_balance_change).toBe(true);
    expect(inv.wallet_fee_lamports).toBe(0);
    expect(inv.involvement).toBe("WRITABLE_TARGET");
  });

  it("identifies tracked wallet as OBSERVED_ONLY when all 5 conditions hold", () => {
    const rawTx: RawTransaction = {
      slot: 100,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: WALLET_A, signer: true, writable: true },
            { pubkey: WALLET_B, signer: false, writable: true },
            { pubkey: WALLET_C, signer: false, writable: false },
          ],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000, 500_000, 200_000],
        postBalances: [995_000, 500_000, 200_000], // WALLET_C delta is 0
      },
    };

    const inv = deriveWalletInvolvement({
      tx: rawTx,
      walletAddress: WALLET_C,
      tokenDeltas: [],
    });

    expect(inv.is_signer).toBe(false);
    expect(inv.is_fee_payer).toBe(false);
    expect(inv.is_writable).toBe(false);
    expect(inv.has_sol_balance_change).toBe(false);
    expect(inv.has_token_balance_change).toBe(false);
    expect(inv.wallet_fee_lamports).toBe(0);
    expect(inv.involvement).toBe("OBSERVED_ONLY");
  });

  it("identifies tracked wallet as THIRD_PARTY when non-writable but has token balance change", () => {
    const rawTx: RawTransaction = {
      slot: 100,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: WALLET_A, signer: true, writable: true },
            { pubkey: WALLET_B, signer: false, writable: false },
          ],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000, 500_000],
        postBalances: [995_000, 500_000],
      },
    };

    const tokenDeltas = [
      { mint: MINT_USDC, amountDelta: "50000000", decimals: 6, uiAmountDelta: 50 },
    ];

    const inv = deriveWalletInvolvement({
      tx: rawTx,
      walletAddress: WALLET_B,
      tokenDeltas,
    });

    expect(inv.is_signer).toBe(false);
    expect(inv.is_fee_payer).toBe(false);
    expect(inv.is_writable).toBe(false);
    expect(inv.has_token_balance_change).toBe(true);
    expect(inv.involvement).toBe("THIRD_PARTY");
  });

  it("correctly decodes legacy message.header permissions", () => {
    // 4 accounts:
    // numRequiredSignatures: 2
    // numReadonlySignedAccounts: 1 -> acc 0 is writable signer, acc 1 is readonly signer
    // numReadonlyUnsignedAccounts: 1 -> acc 2 is writable unsigned, acc 3 is readonly unsigned
    const header = {
      numRequiredSignatures: 2,
      numReadonlySignedAccounts: 1,
      numReadonlyUnsignedAccounts: 1,
    };
    const accountKeys = [
      "Payer11111111111111111111111111111111111",
      "SignerRo222222222222222222222222222222222",
      "TargetWr333333333333333333333333333333333",
      "ObservedRo44444444444444444444444444444444",
    ];

    const baseTx: RawTransaction = {
      transaction: {
        message: { accountKeys, header, instructions: [] },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1000, 1000, 1000, 1000],
        postBalances: [1000, 1000, 1000, 1000],
      },
    };

    const inv0 = deriveWalletInvolvement({
      tx: baseTx,
      walletAddress: accountKeys[0],
      tokenDeltas: [],
    });
    expect(inv0.is_fee_payer).toBe(true);
    expect(inv0.is_signer).toBe(true);
    expect(inv0.is_writable).toBe(true);

    const inv1 = deriveWalletInvolvement({
      tx: baseTx,
      walletAddress: accountKeys[1],
      tokenDeltas: [],
    });
    expect(inv1.is_fee_payer).toBe(false);
    expect(inv1.is_signer).toBe(true);
    expect(inv1.is_writable).toBe(false);
    expect(inv1.involvement).toBe("SIGNER_NON_PAYER");

    const inv2 = deriveWalletInvolvement({
      tx: baseTx,
      walletAddress: accountKeys[2],
      tokenDeltas: [],
    });
    expect(inv2.is_signer).toBe(false);
    expect(inv2.is_writable).toBe(true);
    expect(inv2.involvement).toBe("WRITABLE_TARGET");

    const inv3 = deriveWalletInvolvement({
      tx: baseTx,
      walletAddress: accountKeys[3],
      tokenDeltas: [],
    });
    expect(inv3.is_signer).toBe(false);
    expect(inv3.is_writable).toBe(false);
    expect(inv3.involvement).toBe("OBSERVED_ONLY");
  });

  it("recognizes address lookup table (ALT) loaded addresses", () => {
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [WALLET_A],
          loadedAddresses: {
            writable: [WALLET_B],
            readonly: [WALLET_C],
          },
          instructions: [],
        },
      },
      meta: { err: null, fee: 5000 },
    };

    const invB = deriveWalletInvolvement({ tx: rawTx, walletAddress: WALLET_B, tokenDeltas: [] });
    expect(invB.is_signer).toBe(false);
    expect(invB.is_writable).toBe(true);
    expect(invB.involvement).toBe("WRITABLE_TARGET");

    const invC = deriveWalletInvolvement({ tx: rawTx, walletAddress: WALLET_C, tokenDeltas: [] });
    expect(invC.is_signer).toBe(false);
    expect(invC.is_writable).toBe(false);
    expect(invC.involvement).toBe("OBSERVED_ONLY");
  });
});

describe("Activity Intelligence — MEV Tip Registry & Detection", () => {
  const JITO_TIP_1 = "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5";
  const HELIUS_TIP_1 = "3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT";

  it("verifies Jito tip accounts registry contains all 8 verified addresses", () => {
    expect(JITO_TIP_ACCOUNTS.size).toBe(8);
    expect(JITO_TIP_ACCOUNTS.has("96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5")).toBe(true);
    expect(JITO_TIP_ACCOUNTS.has("HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe")).toBe(true);
    expect(JITO_TIP_ACCOUNTS.has("Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY")).toBe(true);
    expect(JITO_TIP_ACCOUNTS.has("ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49")).toBe(true);
    expect(JITO_TIP_ACCOUNTS.has("DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh")).toBe(true);
    expect(JITO_TIP_ACCOUNTS.has("ADuUkR4vqLUMWXxW9gh6D6L8pWHLnjvnxKLQm3AoZ27z")).toBe(true);
    expect(JITO_TIP_ACCOUNTS.has("DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL")).toBe(true);
    expect(JITO_TIP_ACCOUNTS.has("3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT")).toBe(true);
  });

  it("verifies Helius tip accounts registry contains all 7 verified addresses", () => {
    expect(HELIUS_TIP_ACCOUNTS.size).toBe(7);
    expect(HELIUS_TIP_ACCOUNTS.has("3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT")).toBe(true);
    expect(HELIUS_TIP_ACCOUNTS.has("4ACfpUFoaSD9bfPdeu6DBt89gB6ENTeHBXCAi87NhDEE")).toBe(true);
    expect(HELIUS_TIP_ACCOUNTS.has("D2L6yPZ2FmmmTKPgzaMKdhu6EWZcTpLy1Vhx8uvZe7NZ")).toBe(true);
    expect(HELIUS_TIP_ACCOUNTS.has("9bnz4RShgq1hAnLnZbP8kbgBg1kEmcJBYQq3gQbmnSta")).toBe(true);
    expect(HELIUS_TIP_ACCOUNTS.has("5VY91ws6B2hMmBFRsXkoAAdsPHBJwRfBht4DXox3xkwn")).toBe(true);
    expect(HELIUS_TIP_ACCOUNTS.has("2nyhqdwKcJZR2vcqCyrYsaPVdAnFoJjiksCXJ7hfEYgD")).toBe(true);
    expect(HELIUS_TIP_ACCOUNTS.has("2q5pghRs6arqVjRvT5gfgWfWcHWmw1ZuCzphgd5KfWGJ")).toBe(true);
  });

  it("detects Jito tip in parsed instructions on success with COMMITTED status", () => {
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: ["Sender1111111111111111111111111111111111", JITO_TIP_1],
          instructions: [
            {
              program: "system",
              parsed: {
                type: "transfer",
                info: {
                  destination: JITO_TIP_1,
                  lamports: 100_000,
                  source: "Sender1111111111111111111111111111111111",
                },
              },
            },
          ],
        },
      },
      meta: { err: null, fee: 5000 },
    };

    const tip = detectMevTip(rawTx, "success");
    expect(tip).toEqual({
      provider: "jito",
      recipient: JITO_TIP_1,
      amount_lamports: 100_000,
      status: "COMMITTED",
    });
  });

  it("marks tip as ATTEMPTED_REVERTED on failed transaction (never display successfully paid tip)", () => {
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: ["Sender1111111111111111111111111111111111", HELIUS_TIP_1],
          instructions: [
            {
              program: "system",
              parsed: {
                type: "transfer",
                info: {
                  destination: HELIUS_TIP_1,
                  lamports: 250_000,
                  source: "Sender1111111111111111111111111111111111",
                },
              },
            },
          ],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 6000 }] }, fee: 5000 },
    };

    const tip = detectMevTip(rawTx, "failed");
    expect(tip).toEqual({
      provider: "helius",
      recipient: HELIUS_TIP_1,
      amount_lamports: 250_000,
      status: "ATTEMPTED_REVERTED",
    });
  });

  it("detects tip in innerInstructions", () => {
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: ["Sender1111111111111111111111111111111111", JITO_TIP_1],
          instructions: [{ program: "router" }],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                program: "system",
                parsed: {
                  type: "transfer",
                  info: {
                    destination: JITO_TIP_1,
                    lamports: 50_000,
                    source: "Sender1111111111111111111111111111111111",
                  },
                },
              },
            ],
          },
        ],
      },
    };

    const tip = detectMevTip(rawTx, "success");
    expect(tip).toEqual({
      provider: "jito",
      recipient: JITO_TIP_1,
      amount_lamports: 50_000,
      status: "COMMITTED",
    });
  });

  it("returns null when no tip instruction is present", () => {
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [
            "Sender1111111111111111111111111111111111",
            "RandomUser1111111111111111111111111111111",
          ],
          instructions: [
            {
              program: "system",
              parsed: {
                type: "transfer",
                info: {
                  destination: "RandomUser1111111111111111111111111111111",
                  lamports: 10_000,
                },
              },
            },
          ],
        },
      },
      meta: { err: null },
    };

    expect(detectMevTip(rawTx, "success")).toBeNull();
  });
});

describe("Activity Intelligence — Failure Intelligence & Error Decoding", () => {
  it("decodes Pump.fun slippage exceeded error (6000 / 0x1770)", () => {
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: ["User11111111111111111111111111111111111", PUMPFUN_PROGRAM_ID],
          instructions: [{ programId: PUMPFUN_PROGRAM_ID }],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 6000 }] } },
    };

    const failure = decodeFailureIntelligence(rawTx.meta?.err, rawTx);
    expect(failure).toMatchObject({
      instruction_index: 0,
      program_id: PUMPFUN_PROGRAM_ID,
      error_code: 6000,
      error_name: "SlippageExceeded",
    });
    expect(failure?.message).toContain("Too much slippage / Slippage exceeded");
    expect(failure?.message).toContain("0x1770 / 6000");
  });

  it("decodes SPL Token InsufficientFunds error (1 / 0x1)", () => {
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: ["User11111111111111111111111111111111111", TOKEN_PROGRAM_ID],
          instructions: [{ programId: TOKEN_PROGRAM_ID }],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 1 }] } },
    };

    const failure = decodeFailureIntelligence(rawTx.meta?.err, rawTx);
    expect(failure).toMatchObject({
      instruction_index: 0,
      program_id: TOKEN_PROGRAM_ID,
      error_code: 1,
      error_name: "InsufficientFunds",
    });
    expect(failure?.message).toContain("Insufficient funds");
  });

  it("decodes System Program ResultWithNegativeLamports error (1)", () => {
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: ["User11111111111111111111111111111111111", SYSTEM_PROGRAM_ID],
          instructions: [{ program: "system" }],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 1 }] } },
    };

    const failure = decodeFailureIntelligence(rawTx.meta?.err, rawTx);
    expect(failure).toMatchObject({
      instruction_index: 0,
      program_id: SYSTEM_PROGRAM_ID,
      error_code: 1,
      error_name: "ResultWithNegativeLamports",
    });
    expect(failure?.message).toContain("Resulting balance would be negative");
  });

  it("honestly formats unmapped custom errors without guessing", () => {
    const UNMAPPED_PROGRAM = "UnmappedProgram11111111111111111111111111111";
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: ["User11111111111111111111111111111111111", UNMAPPED_PROGRAM],
          instructions: [{ programId: UNMAPPED_PROGRAM }],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 0x1234 }] } },
    };

    const failure = decodeFailureIntelligence(rawTx.meta?.err, rawTx);
    expect(failure).toEqual({
      raw_error: { InstructionError: [0, { Custom: 0x1234 }] },
      instruction_index: 0,
      program_id: UNMAPPED_PROGRAM,
      error_code: 4660,
      error_name: null,
      message:
        "Instruction 0 failed in program " + UNMAPPED_PROGRAM + ": Custom error 0x1234 (4660)",
    });
  });

  it("handles string instruction errors and top-level errors", () => {
    const strErr = decodeFailureIntelligence({ InstructionError: [2, "InvalidAccountData"] }, null);
    expect(strErr).toMatchObject({
      instruction_index: 2,
      error_code: "InvalidAccountData",
      error_name: "InvalidAccountData",
      message: "Instruction 2 failed in program unknown: InvalidAccountData",
    });

    const blockhashErr = decodeFailureIntelligence("BlockhashNotFound", null);
    expect(blockhashErr).toMatchObject({
      instruction_index: null,
      program_id: null,
      error_code: "BlockhashNotFound",
      message: "Transaction failed: BlockhashNotFound",
    });

    expect(decodeFailureIntelligence(null, null)).toBeNull();
    expect(decodeFailureIntelligence({}, null)).toBeNull();
  });
});

describe("Activity Classification Intelligence", () => {
  const RAYDIUM_AMM_V4 = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
  const JUPITER_V6 = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
  const WHIRLPOOL = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";

  it("classifies failed Pump.fun transaction as swap", () => {
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [PUMPFUN_PROGRAM_ID],
          instructions: [{ programId: PUMPFUN_PROGRAM_ID }],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 6000 }] } },
    };

    const classification = classifyActivity({
      tokenDeltas: [],
      status: "failed",
      tx: rawTx,
      failure: decodeFailureIntelligence(rawTx.meta?.err, rawTx),
    });

    expect(classification).toBe("swap");
  });

  it("classifies failed Raydium transaction as swap", () => {
    const rawTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [RAYDIUM_AMM_V4],
          instructions: [{ programId: RAYDIUM_AMM_V4 }],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 30 }] } },
    };

    const classification = classifyActivity({
      tokenDeltas: [],
      status: "failed",
      tx: rawTx,
      failure: decodeFailureIntelligence(rawTx.meta?.err, rawTx),
    });

    expect(classification).toBe("swap");
  });

  it("classifies failed Jupiter and Whirlpool transactions as swap", () => {
    const jupTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [JUPITER_V6],
          instructions: [{ programId: JUPITER_V6 }],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 6000 }] } },
    };
    expect(classifyActivity({ tokenDeltas: [], status: "failed", tx: jupTx })).toBe("swap");

    const orcaTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [WHIRLPOOL],
          instructions: [{ programId: WHIRLPOOL }],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 6000 }] } },
    };
    expect(classifyActivity({ tokenDeltas: [], status: "failed", tx: orcaTx })).toBe("swap");
  });

  it("classifies failed transfer as transfer", () => {
    const transferTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [SYSTEM_PROGRAM_ID],
          instructions: [{ parsed: { type: "transfer" } }],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 1 }] } },
    };

    expect(classifyActivity({ tokenDeltas: [], status: "failed", tx: transferTx })).toBe(
      "transfer",
    );
  });

  it("classifies generic failed call with no DEX/transfer as other", () => {
    const stakeTx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: ["Stake11111111111111111111111111111111111111"],
          instructions: [{ programId: "Stake11111111111111111111111111111111111111" }],
        },
      },
      meta: { err: { InstructionError: [0, { Custom: 5 }] } },
    };

    expect(classifyActivity({ tokenDeltas: [], status: "failed", tx: stakeTx })).toBe("other");
  });

  it("strictly abides by postgres check constraint ('swap', 'transfer', 'other', 'unknown')", () => {
    const allowed = new Set(["swap", "transfer", "other", "unknown"]);
    expect(allowed.has(classifyActivity({ tokenDeltas: [], status: "success" }))).toBe(true);
    expect(allowed.has(classifyActivity({ tokenDeltas: [], status: "failed" }))).toBe(true);
    expect(allowed.has(classifyActivity({ tokenDeltas: [], status: "unknown" }))).toBe(true);
  });
});

describe("normalizeActivity — End-to-End Activity Intelligence Integration", () => {
  const WALLET_TRACKED = "TrackedPayer111111111111111111111111111111";
  const WALLET_OTHER = "OtherRecipient222222222222222222222222222";
  const JITO_TIP = "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5";

  it("derives wallet_fee_lamports = meta.fee when tracked wallet is fee payer", () => {
    const rawTx: RawTransaction = {
      slot: 200,
      blockTime: 1_700_000_100,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: WALLET_TRACKED, signer: true, writable: true },
            { pubkey: WALLET_OTHER, signer: false, writable: true },
          ],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 6500,
        preBalances: [1_000_000, 500_000],
        postBalances: [993_500, 500_000],
      },
    };

    const row = normalizeActivity(
      { signature: "5" + "e".repeat(63), slot: 200 },
      rawTx,
      WALLET_TRACKED,
    );

    expect(row).toBeDefined();
    expect(row?.fee_lamports).toBe(6500);
    expect(row?.intelligence.is_fee_payer).toBe(true);
    expect(row?.intelligence.wallet_fee_lamports).toBe(6500);
    expect(row?.intelligence.transaction_fee_lamports).toBe(6500);
    expect(row?.intelligence.involvement).toBe("SIGNER_FEE_PAYER");
  });

  it("derives wallet_fee_lamports = 0 when tracked wallet is NOT fee payer", () => {
    const rawTx: RawTransaction = {
      slot: 200,
      blockTime: 1_700_000_100,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: WALLET_OTHER, signer: true, writable: true },
            { pubkey: WALLET_TRACKED, signer: false, writable: true },
          ],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 6500,
        preBalances: [1_000_000, 500_000],
        postBalances: [893_500, 600_000],
      },
    };

    const row = normalizeActivity(
      { signature: "5" + "f".repeat(63), slot: 200 },
      rawTx,
      WALLET_TRACKED,
    );

    expect(row).toBeDefined();
    expect(row?.fee_lamports).toBe(0); // Tracked wallet did NOT pay the fee!
    expect(row?.intelligence.is_fee_payer).toBe(false);
    expect(row?.intelligence.wallet_fee_lamports).toBe(0);
    expect(row?.intelligence.transaction_fee_lamports).toBe(6500);
    expect(row?.intelligence.involvement).toBe("WRITABLE_TARGET");
  });

  it("attaches complete intelligence with MEV tip and decoded failure", () => {
    const rawTx: RawTransaction = {
      slot: 200,
      blockTime: 1_700_000_100,
      transaction: {
        message: {
          accountKeys: [WALLET_TRACKED, PUMPFUN_PROGRAM_ID, JITO_TIP],
          instructions: [
            { programId: PUMPFUN_PROGRAM_ID },
            {
              program: "system",
              parsed: {
                type: "transfer",
                info: { destination: JITO_TIP, lamports: 80_000, source: WALLET_TRACKED },
              },
            },
          ],
        },
      },
      meta: {
        err: { InstructionError: [0, { Custom: 6000 }] },
        fee: 5000,
      },
    };

    const row = normalizeActivity(
      { signature: "5" + "g".repeat(63), slot: 200 },
      rawTx,
      WALLET_TRACKED,
    );

    expect(row?.status).toBe("failed");
    expect(row?.classification).toBe("swap"); // Failed swap on pump.fun
    expect(row?.intelligence.failure).toMatchObject({
      program_id: PUMPFUN_PROGRAM_ID,
      error_code: 6000,
      error_name: "SlippageExceeded",
    });
    expect(row?.intelligence.mev_tip).toEqual({
      provider: "jito",
      recipient: JITO_TIP,
      amount_lamports: 80_000,
      status: "ATTEMPTED_REVERTED",
    });
  });
});

describe("Window 2 — adversarial ingestion (malformed instructions & swap accuracy)", () => {
  const ADV_WALLET = "5wJGoVtqi94wM19GZSGjZYsYz7FbJyLhM95Wz7e4v4eV";
  const ADV_POOL = "9kYprBfpTgyiFFBcdWimh7zbkask3nh9XB9uAtDyi1CE";
  const ADV_MINT_A = "48tB3zWseNAs2xwTg3WuLcghTcy9WWRYYNdCVkCFpump";
  const ADV_MINT_B = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const RAYDIUM_AMM_V4 = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
  const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";

  it("never throws on unexpected top-level or inner instruction shapes and still detects an inner DEX call", () => {
    const adversarialTx: RawTransaction = {
      slot: 900,
      blockTime: 1_700_000_900,
      transaction: {
        message: {
          accountKeys: [ADV_WALLET, RAYDIUM_AMM_V4],
          instructions: [
            null,
            "garbage",
            7,
            [],
            { programIdIndex: "not-a-number" },
            { programIdIndex: 999 },
            { parsed: { type: 42, info: "not-an-object" } },
          ],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 1],
        postBalances: [999_995_000, 1],
        innerInstructions: [
          null,
          [],
          "x",
          5,
          { instructions: null },
          { instructions: "nope" },
          {
            instructions: [
              null,
              "x",
              3,
              [],
              { programIdIndex: "no" },
              { programIdIndex: 999 },
              { programIdIndex: 1 },
            ],
          },
        ],
      },
    };

    expect(() => detectMevTip(adversarialTx, "success")).not.toThrow();
    expect(() =>
      decodeFailureIntelligence({ InstructionError: [0, { Custom: 6000 }] }, adversarialTx),
    ).not.toThrow();

    const row = normalizeActivity(info, adversarialTx, ADV_WALLET);
    expect(row).not.toBeNull();
    expect(row?.status).toBe("success");
    // The only well-formed inner instruction points at Raydium AMM v4.
    expect(row?.classification).toBe("swap");
    // Fee-only movement: fee-payer delta excludes the network fee.
    expect(row?.intelligence.sol_delta_lamports).toBe("0");
    expect(row?.intelligence.wallet_fee_lamports).toBe(5000);
  });

  it("parses a Pump.fun bonding-curve buy with exact token and fee-excluded SOL deltas", () => {
    const pumpBuy: RawTransaction = {
      slot: 901,
      blockTime: 1_700_000_901,
      transaction: {
        message: {
          accountKeys: [
            ADV_WALLET,
            ADV_POOL,
            "PoolTokenAccount111",
            "WalletTokenAccount1",
            PUMPFUN_PROGRAM_ID,
          ],
          instructions: [{ programIdIndex: 4, accounts: [0, 1, 2, 3], data: "buy" }],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 500_000_000, 1, 1, 1],
        postBalances: [949_995_000, 550_000_000, 1, 1, 1],
        preTokenBalances: [
          {
            accountIndex: 2,
            mint: ADV_MINT_A,
            owner: ADV_POOL,
            uiTokenAmount: { amount: "1000000000000", decimals: 6, uiAmount: 1_000_000 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 2,
            mint: ADV_MINT_A,
            owner: ADV_POOL,
            uiTokenAmount: { amount: "900000000000", decimals: 6, uiAmount: 900_000 },
          },
          {
            accountIndex: 3,
            mint: ADV_MINT_A,
            owner: ADV_WALLET,
            uiTokenAmount: { amount: "100000000000", decimals: 6, uiAmount: 100_000 },
          },
        ],
      },
    };

    const row = normalizeActivity(info, pumpBuy, ADV_WALLET);
    expect(row).not.toBeNull();
    expect(row?.classification).toBe("swap");
    // Trader receives the minted tokens; the pool's opposing delta is excluded.
    expect(row?.token_deltas).toEqual([
      { mint: ADV_MINT_A, amountDelta: "100000000000", decimals: 6, uiAmountDelta: 100_000 },
    ]);
    // -50,005,000 lamports net balance change + 5,000 fee == -50,000,000 spend.
    expect(row?.intelligence.sol_delta_lamports).toBe("-50000000");
    expect(row?.intelligence.involvement).toBe("SIGNER_FEE_PAYER");
    expect(row?.intelligence.wallet_fee_lamports).toBe(5000);
    expect(row?.fee_lamports).toBe(5000);
  });

  it("parses a Raydium two-mint swap routed only through inner instructions", () => {
    const raydiumSwap: RawTransaction = {
      slot: 902,
      blockTime: 1_700_000_902,
      transaction: {
        message: {
          accountKeys: [
            ADV_WALLET,
            "WalletTokenAccountA",
            "WalletTokenAccountB",
            COMPUTE_BUDGET,
            RAYDIUM_AMM_V4,
          ],
          instructions: [{ programIdIndex: 3, accounts: [], data: "limit" }],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 1, 1, 1, 1],
        postBalances: [999_995_000, 1, 1, 1, 1],
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: ADV_MINT_A,
            owner: ADV_WALLET,
            uiTokenAmount: { amount: "5000000", decimals: 6, uiAmount: 5 },
          },
          {
            accountIndex: 2,
            mint: ADV_MINT_B,
            owner: ADV_WALLET,
            uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: ADV_MINT_A,
            owner: ADV_WALLET,
            uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
          },
          {
            accountIndex: 2,
            mint: ADV_MINT_B,
            owner: ADV_WALLET,
            uiTokenAmount: { amount: "200000", decimals: 6, uiAmount: 0.2 },
          },
        ],
        innerInstructions: [
          { index: 0, instructions: [{ programIdIndex: 4, accounts: [0, 1, 2], data: "swap" }] },
        ],
      },
    };

    const row = normalizeActivity(info, raydiumSwap, ADV_WALLET);
    expect(row).not.toBeNull();
    expect(row?.classification).toBe("swap");

    const deltasByMint = Object.fromEntries(
      (row?.token_deltas ?? []).map((delta) => [delta.mint, delta]),
    );
    expect(deltasByMint[ADV_MINT_A]).toEqual({
      mint: ADV_MINT_A,
      amountDelta: "-5000000",
      decimals: 6,
      uiAmountDelta: -5,
    });
    expect(deltasByMint[ADV_MINT_B]).toEqual({
      mint: ADV_MINT_B,
      amountDelta: "200000",
      decimals: 6,
      uiAmountDelta: 0.2,
    });
    // The router only paid the network fee; no SOL spend is misattributed.
    expect(row?.intelligence.sol_delta_lamports).toBe("0");
  });

  it("marks metadata partial instead of mixing raw units when one mint reports contradictory decimals across accounts", () => {
    const contradictory = {
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: ADV_MINT_A,
          owner: ADV_WALLET,
          uiTokenAmount: { amount: "100", decimals: 6, uiAmount: 0.0001 },
        },
        {
          accountIndex: 2,
          mint: ADV_MINT_A,
          owner: ADV_WALLET,
          uiTokenAmount: { amount: "0", decimals: 9, uiAmount: 0 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: ADV_MINT_A,
          owner: ADV_WALLET,
          uiTokenAmount: { amount: "200", decimals: 6, uiAmount: 0.0002 },
        },
        {
          accountIndex: 2,
          mint: ADV_MINT_A,
          owner: ADV_WALLET,
          uiTokenAmount: { amount: "1000", decimals: 9, uiAmount: 0.000001 },
        },
      ],
    };

    const detailed = computeTokenDeltasDetailed(contradictory, ADV_WALLET);
    expect(detailed.status).toBe("partial");
    // Only the first account contributes; raw units from the 9-decimals
    // account are never added to a 6-decimals delta.
    expect(detailed.deltas).toEqual([
      { mint: ADV_MINT_A, amountDelta: "100", decimals: 6, uiAmountDelta: 0.0001 },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Window 2 — Meteora DLMM / Raydium CPMM / Pump.fun dynamic-pool edge cases
// ---------------------------------------------------------------------------

describe("Window 2 — Meteora, Raydium CPMM and Pump.fun pool edge cases", () => {
  const DLMM_WALLET = "5wJGoVtqi94wM19GZSGjZYsYz7FbJyLhM95Wz7e4v4eV";
  const POOL_AUTHORITY = "9kYprBfpTgyiFFBcdWimh7zbkask3nh9XB9uAtDyi1CE";
  const METEORA_DLMM = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
  const METEORA_DYNAMIC = "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB";
  const RAYDIUM_CPMM = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
  const JUPITER_V6 = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
  const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
  const MINT_MEME = "48tB3zWseNAs2xwTg3WuLcghTcy9WWRYYNdCVkCFpump";
  const MINT_WSOL = "So11111111111111111111111111111111111111112";
  const WALLET_TOKEN_MEME = "WalletTokenMeme11111111111111111111111111";
  const POOL_VAULT_MEME = "PoolVaultMeme1111111111111111111111111111";
  const POOL_VAULT_WSOL = "PoolVaultWsol1111111111111111111111111111";
  const dlmmInfo: SignatureInfo = {
    signature: "5" + "w".repeat(63),
    slot: 950,
    blockTime: 1_700_000_950,
    err: null,
  };

  it("registers Meteora DLMM, Meteora Dynamic Pools and Raydium CPMM as DEX venues", () => {
    for (const programId of [METEORA_DLMM, METEORA_DYNAMIC, RAYDIUM_CPMM, JUPITER_V6]) {
      expect(DEX_PROGRAM_IDS.has(programId)).toBe(true);
    }
  });

  it("attributes a Meteora DLMM buy routed by Jupiter to the wallet only, with exact decimals", () => {
    const meteoraDlmmBuy: RawTransaction = {
      slot: 950,
      blockTime: 1_700_000_950,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: DLMM_WALLET, signer: true, writable: true },
            WALLET_TOKEN_MEME,
            POOL_VAULT_MEME,
            POOL_VAULT_WSOL,
            JUPITER_V6,
            METEORA_DLMM,
          ],
          instructions: [{ programIdIndex: 4, accounts: [0, 1, 2, 3], data: "route" }],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 1, 1, 1, 1, 1],
        postBalances: [949_995_000, 1, 1, 1, 1, 1],
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_MEME,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
          },
          {
            accountIndex: 2,
            mint: MINT_MEME,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "1000000000000", decimals: 6, uiAmount: 1_000_000 },
          },
          {
            accountIndex: 3,
            mint: MINT_WSOL,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "50000000000", decimals: 9, uiAmount: 50 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_MEME,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "123456000000", decimals: 6, uiAmount: 123_456 },
          },
          {
            accountIndex: 2,
            mint: MINT_MEME,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "999876544000", decimals: 6, uiAmount: 999_876.544 },
          },
          {
            accountIndex: 3,
            mint: MINT_WSOL,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "49980000000", decimals: 9, uiAmount: 49.98 },
          },
        ],
        innerInstructions: [
          { index: 0, instructions: [{ programIdIndex: 5, accounts: [2, 3], data: "swap" }] },
        ],
      },
    };

    const row = normalizeActivity(dlmmInfo, meteoraDlmmBuy, DLMM_WALLET);
    expect(row).not.toBeNull();
    expect(row?.classification).toBe("swap");
    expect(row?.token_metadata_status).toBe("complete");
    // Pool vault snapshots belong to the pool authority and must never leak
    // into the tracked wallet's balance.
    expect(row?.token_deltas).toEqual([
      { mint: MINT_MEME, amountDelta: "123456000000", decimals: 6, uiAmountDelta: 123_456 },
    ]);
    // -50,005,000 lamports net + 5,000 fee == -50,000,000 SOL spend.
    expect(row?.intelligence.sol_delta_lamports).toBe("-50000000");
    expect(row?.intelligence.involvement).toBe("SIGNER_FEE_PAYER");
  });

  it("keeps a u64-sized Meteora Dynamic Pools sell exact even when the UI float is unavailable", () => {
    const meteoraDynamicSell: RawTransaction = {
      slot: 951,
      blockTime: 1_700_000_951,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: DLMM_WALLET, signer: true, writable: true },
            WALLET_TOKEN_MEME,
            POOL_VAULT_MEME,
            COMPUTE_BUDGET,
          ],
          instructions: [{ programId: COMPUTE_BUDGET, accounts: [], data: "limit" }],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 1, 1, 1],
        postBalances: [999_995_000, 1, 1, 1],
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_MEME,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "18446744073709551615", decimals: 9, uiAmount: null },
          },
          {
            accountIndex: 2,
            mint: MINT_MEME,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "0", decimals: 9, uiAmount: 0 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_MEME,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "0", decimals: 9, uiAmount: 0 },
          },
          {
            accountIndex: 2,
            mint: MINT_MEME,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "18446744073709551615", decimals: 9, uiAmount: null },
          },
        ],
        // Inner routing only: the top-level instruction is a compute-budget call.
        innerInstructions: [{ instructions: [{ programId: METEORA_DYNAMIC, accounts: [1, 2] }] }],
      },
    };

    const row = normalizeActivity(dlmmInfo, meteoraDynamicSell, DLMM_WALLET);
    expect(row).not.toBeNull();
    expect(row?.classification).toBe("swap");
    expect(row?.token_metadata_status).toBe("complete");
    // The exact u64 raw value survives; the float view is refused rather than
    // rounded, so UI code must use the raw string.
    expect(row?.token_deltas).toEqual([
      {
        mint: MINT_MEME,
        amountDelta: "-18446744073709551615",
        decimals: 9,
        uiAmountDelta: null,
      },
    ]);
    expect(row?.intelligence.sol_delta_lamports).toBe("0");
  });

  it("parses a Raydium CPMM two-mint swap with 0- and 6-decimal accounts exactly", () => {
    const cpmmSwap: RawTransaction = {
      slot: 952,
      blockTime: 1_700_000_952,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: DLMM_WALLET, signer: true, writable: true },
            "WalletTokenA111111111111111111111111111111",
            "WalletTokenB111111111111111111111111111111",
            COMPUTE_BUDGET,
            "PoolVaultA11111111111111111111111111111111",
            "PoolVaultB11111111111111111111111111111111",
            RAYDIUM_CPMM,
          ],
          instructions: [{ programIdIndex: 3, accounts: [], data: "limit" }],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 1, 1, 1, 1, 1, 1],
        postBalances: [999_995_000, 1, 1, 1, 1, 1, 1],
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_MEME,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "10", decimals: 0, uiAmount: 10 },
          },
          {
            accountIndex: 2,
            mint: MINT_WSOL,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
          },
          {
            accountIndex: 4,
            mint: MINT_MEME,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "0", decimals: 0, uiAmount: 0 },
          },
          {
            accountIndex: 5,
            mint: MINT_WSOL,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "9000000", decimals: 6, uiAmount: 9 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_MEME,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "0", decimals: 0, uiAmount: 0 },
          },
          {
            accountIndex: 2,
            mint: MINT_WSOL,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "1500000", decimals: 6, uiAmount: 1.5 },
          },
          {
            accountIndex: 4,
            mint: MINT_MEME,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "10", decimals: 0, uiAmount: 10 },
          },
          {
            accountIndex: 5,
            mint: MINT_WSOL,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "7500000", decimals: 6, uiAmount: 7.5 },
          },
        ],
        innerInstructions: [
          { index: 0, instructions: [{ programIdIndex: 6, accounts: [1, 2, 4, 5] }] },
        ],
      },
    };

    const row = normalizeActivity(dlmmInfo, cpmmSwap, DLMM_WALLET);
    expect(row).not.toBeNull();
    expect(row?.classification).toBe("swap");
    expect(row?.token_metadata_status).toBe("complete");

    const byMint = Object.fromEntries(
      (row?.token_deltas ?? []).map((delta) => [delta.mint, delta]),
    );
    expect(byMint[MINT_MEME]).toEqual({
      mint: MINT_MEME,
      amountDelta: "-10",
      decimals: 0,
      uiAmountDelta: -10,
    });
    expect(byMint[MINT_WSOL]).toEqual({
      mint: MINT_WSOL,
      amountDelta: "1500000",
      decimals: 6,
      uiAmountDelta: 1.5,
    });
    expect(row?.token_deltas).toHaveLength(2);
  });

  it("marks metadata partial when a pool vault snapshot omits its owner", () => {
    const missingOwnerVault: RawTransaction = {
      slot: 953,
      blockTime: 1_700_000_953,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: DLMM_WALLET, signer: true, writable: true },
            WALLET_TOKEN_MEME,
            POOL_VAULT_MEME,
            METEORA_DLMM,
          ],
          instructions: [{ programId: METEORA_DLMM, accounts: [], data: "swap" }],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 1, 1, 1],
        postBalances: [999_995_000, 1, 1, 1],
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_MEME,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
          },
          {
            accountIndex: 2,
            mint: MINT_MEME,
            uiTokenAmount: { amount: "1000", decimals: 6, uiAmount: 0.001 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_MEME,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "500", decimals: 6, uiAmount: 0.0005 },
          },
          {
            accountIndex: 2,
            mint: MINT_MEME,
            uiTokenAmount: { amount: "500", decimals: 6, uiAmount: 0.0005 },
          },
        ],
      },
    };

    const row = normalizeActivity(dlmmInfo, missingOwnerVault, DLMM_WALLET);
    expect(row).not.toBeNull();
    // Unknown ownership is never assumed to belong to the wallet, and never
    // treated as proof of a zero balance: the snapshot is downgraded.
    expect(row?.token_metadata_status).toBe("partial");
    expect(row?.token_deltas).toEqual([
      { mint: MINT_MEME, amountDelta: "500", decimals: 6, uiAmountDelta: 0.0005 },
    ]);
  });

  it("attributes a Pump.fun bonding-curve sell that closes the wallet token account", () => {
    const pumpSell: RawTransaction = {
      slot: 954,
      blockTime: 1_700_000_954,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: DLMM_WALLET, signer: true, writable: true },
            WALLET_TOKEN_MEME,
            POOL_VAULT_MEME,
            PUMPFUN_PROGRAM_ID,
          ],
          instructions: [{ programId: PUMPFUN_PROGRAM_ID, accounts: [0, 1, 2], data: "sell" }],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 1, 1, 1],
        postBalances: [1_049_995_000, 1, 1, 1],
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: MINT_MEME,
            owner: DLMM_WALLET,
            uiTokenAmount: { amount: "500000000", decimals: 6, uiAmount: 500 },
          },
          {
            accountIndex: 2,
            mint: MINT_MEME,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
          },
        ],
        // The wallet's token account is closed: no post entry exists for it.
        postTokenBalances: [
          {
            accountIndex: 2,
            mint: MINT_MEME,
            owner: POOL_AUTHORITY,
            uiTokenAmount: { amount: "500000000", decimals: 6, uiAmount: 500 },
          },
        ],
      },
    };

    const row = normalizeActivity(dlmmInfo, pumpSell, DLMM_WALLET);
    expect(row).not.toBeNull();
    expect(row?.classification).toBe("swap");
    expect(row?.token_metadata_status).toBe("complete");
    expect(row?.token_deltas).toEqual([
      { mint: MINT_MEME, amountDelta: "-500000000", decimals: 6, uiAmountDelta: -500 },
    ]);
    // +50,000,000 lamports net movement includes the fee: +50,005,000 - 5,000.
    expect(row?.intelligence.sol_delta_lamports).toBe("50000000");
    expect(row?.intelligence.involvement).toBe("SIGNER_FEE_PAYER");
  });

  it("extracts transaction-level swap deltas when the tracked wallet is an involved non-owner in a swap", () => {
    const BOT_WALLET = "sAdNbe1cKNMDqDsa4npB3TfL62T14uAo2MsUQfLvzLT";
    const BUYER_WALLET = "AFx5jrq7TTsqHTakr5pERV33C6tB5maUDrFEDMvB2xQC";
    const PUMP_MINT = "28EYW8iJzPxfP227WBuNHQiPTUbRcqwBiedLyzudpump";

    const tx: RawTransaction = {
      slot: 12345,
      blockTime: 1700000000,
      transaction: {
        message: {
          accountKeys: [
            BUYER_WALLET,
            "6Vo3245eszAb5wuqEMw8mGdbfRUdKbHhDHP5LcaGuTAB",
            BOT_WALLET,
          ],
          instructions: [
            { programId: "6Vo3245eszAb5wuqEMw8mGdbfRUdKbHhDHP5LcaGuTAB", accounts: [BUYER_WALLET, BOT_WALLET], data: "" },
          ],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [100000000, 0, 500000000],
        postBalances: [20000000, 0, 500000000],
        preTokenBalances: [
          {
            accountIndex: 0,
            mint: PUMP_MINT,
            owner: BUYER_WALLET,
            uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 0,
            mint: PUMP_MINT,
            owner: BUYER_WALLET,
            uiTokenAmount: { amount: "500000000", decimals: 6, uiAmount: 500 },
          },
        ],
      },
    };

    const row = normalizeActivity(dlmmInfo, tx, BOT_WALLET);
    expect(row).not.toBeNull();
    expect(row?.classification).toBe("swap");
    expect(row?.token_deltas).toEqual([
      { mint: PUMP_MINT, amountDelta: "500000000", decimals: 6, uiAmountDelta: 500 },
    ]);
    expect(row?.intelligence.sol_delta_lamports).toBe("-79995000");
  });
});
