import { describe, expect, it } from "vitest";
import {
  classifyActivity,
  computeTokenDeltas,
  computeTokenDeltasDetailed,
  deriveWalletInvolvement,
  detectMevTip,
  formatSignedLamportsToSol,
  formatTokenRawDelta,
  HELIUS_TIP_ACCOUNTS,
  JITO_TIP_ACCOUNTS,
  normalizeActivity,
  SYSTEM_PROGRAM_ID,
} from "./solana-activity";
import {
  describeSolDeltaSemantics,
  parseIntegerBigInt,
  resolveSolDeltaLamports,
  resolveTokenDeltaView,
} from "./solana-format";
import { isProductionRuntime } from "./billing.functions";
import { unpackTokenDeltasAndIntelligence } from "./activity.functions";
import type { RawTransaction, SignatureInfo } from "./solana-rpc.server";

const FEE_PAYER = "ASxBrscA8wwRGayKU5WKvQfFBndkNThqhHoJcmpQLaqr";
const RECEIVER = "65MvXxPpopc8pBowEZgJpZVJpeHuhV2YFCUrqSmNti8f";
const OBSERVER = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";
const SIG_BASE = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc";

describe("Phase L.1 Regression Suite", () => {
  describe("Priority 1 — Accurate Signed Native SOL Balance Delta", () => {
    it("1. Fee payer receiving SOL computes positive movement excluding fee", () => {
      const tx: RawTransaction = {
        slot: 100,
        blockTime: 1_700_000_000,
        transaction: {
          signatures: [SIG_BASE],
          message: {
            accountKeys: [
              { pubkey: FEE_PAYER, signer: true, writable: true },
              { pubkey: RECEIVER, signer: true, writable: true },
              { pubkey: SYSTEM_PROGRAM_ID, signer: false, writable: false },
            ],
            instructions: [
              {
                program: "system",
                parsed: {
                  type: "transfer",
                  info: { source: RECEIVER, destination: FEE_PAYER, lamports: 500_000_000 },
                },
              },
            ],
          },
        },
        meta: {
          err: null,
          fee: 5_000,
          preBalances: [1_000_000_000, 2_000_000_000, 1],
          postBalances: [1_499_995_000, 1_500_000_000, 1],
        },
      };

      const inv = deriveWalletInvolvement({ tx, walletAddress: FEE_PAYER, tokenDeltas: [] });
      expect(inv.is_fee_payer).toBe(true);
      expect(inv.wallet_fee_lamports).toBe(5_000);
      expect(inv.transaction_fee_lamports).toBe(5_000);
      expect(inv.sol_delta_lamports).toBe("500000000");
      expect(inv.has_sol_balance_change).toBe(true);
      expect(formatSignedLamportsToSol(inv.sol_delta_lamports)).toBe("+0.5 SOL");
    });

    it("2. Fee payer sending SOL computes negative movement excluding fee", () => {
      const tx: RawTransaction = {
        slot: 101,
        transaction: {
          message: {
            accountKeys: [
              { pubkey: FEE_PAYER, signer: true, writable: true },
              { pubkey: RECEIVER, signer: false, writable: true },
            ],
            instructions: [],
          },
        },
        meta: {
          err: null,
          fee: 5_000,
          preBalances: [2_000_005_000, 100_000_000],
          postBalances: [1_000_000_000, 1_100_000_000],
        },
      };

      const inv = deriveWalletInvolvement({ tx, walletAddress: FEE_PAYER, tokenDeltas: [] });
      expect(inv.is_fee_payer).toBe(true);
      expect(inv.sol_delta_lamports).toBe("-1000000000");
      expect(inv.has_sol_balance_change).toBe(true);
      expect(formatSignedLamportsToSol(inv.sol_delta_lamports)).toBe("-1 SOL");
    });

    it("2b. Fee payer with fee-only deduction reports 0 SOL movement", () => {
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: [{ pubkey: FEE_PAYER, signer: true, writable: true }],
            instructions: [],
          },
        },
        meta: {
          err: null,
          fee: 10_000,
          preBalances: [500_000_000],
          postBalances: [499_990_000],
        },
      };

      const inv = deriveWalletInvolvement({ tx, walletAddress: FEE_PAYER, tokenDeltas: [] });
      expect(inv.sol_delta_lamports).toBe("0");
      expect(inv.has_sol_balance_change).toBe(false);
      expect(inv.wallet_fee_lamports).toBe(10_000);
      expect(formatSignedLamportsToSol(inv.sol_delta_lamports)).toBe("0 SOL");
    });

    it("3. Non-fee-payer wallet receiving SOL computes positive delta with 0 wallet fee", () => {
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: [
              { pubkey: FEE_PAYER, signer: true, writable: true },
              { pubkey: RECEIVER, signer: false, writable: true },
            ],
            instructions: [],
          },
        },
        meta: {
          err: null,
          fee: 5_000,
          preBalances: [2_000_005_000, 250_000_000],
          postBalances: [1_000_000_000, 1_250_000_000],
        },
      };

      const inv = deriveWalletInvolvement({ tx, walletAddress: RECEIVER, tokenDeltas: [] });
      expect(inv.is_fee_payer).toBe(false);
      expect(inv.wallet_fee_lamports).toBe(0);
      expect(inv.transaction_fee_lamports).toBe(5_000);
      expect(inv.sol_delta_lamports).toBe("1000000000");
      expect(inv.has_sol_balance_change).toBe(true);
      expect(formatSignedLamportsToSol(inv.sol_delta_lamports)).toBe("+1 SOL");
    });

    it("4. Non-fee-payer wallet sending SOL computes negative delta with 0 wallet fee", () => {
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: [
              { pubkey: FEE_PAYER, signer: true, writable: true },
              { pubkey: RECEIVER, signer: true, writable: true },
            ],
            instructions: [],
          },
        },
        meta: {
          err: null,
          fee: 5_000,
          preBalances: [500_005_000, 3_000_000_000],
          postBalances: [1_250_000_000, 2_250_000_000],
        },
      };

      const inv = deriveWalletInvolvement({ tx, walletAddress: RECEIVER, tokenDeltas: [] });
      expect(inv.is_fee_payer).toBe(false);
      expect(inv.is_signer).toBe(true);
      expect(inv.wallet_fee_lamports).toBe(0);
      expect(inv.sol_delta_lamports).toBe("-750000000");
      expect(inv.has_sol_balance_change).toBe(true);
      expect(formatSignedLamportsToSol(inv.sol_delta_lamports)).toBe("-0.75 SOL");
    });

    it("5. Observed-only wallet is never marked initiator and reports 0 SOL change without fee leakage", () => {
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: [
              { pubkey: FEE_PAYER, signer: true, writable: true },
              { pubkey: OBSERVER, signer: false, writable: false },
            ],
            instructions: [],
          },
        },
        meta: {
          err: null,
          fee: 15_000,
          preBalances: [1_000_000_000, 42_000_000],
          postBalances: [999_985_000, 42_000_000],
        },
      };

      const inv = deriveWalletInvolvement({ tx, walletAddress: OBSERVER, tokenDeltas: [] });
      expect(inv.involvement).toBe("OBSERVED_ONLY");
      expect(inv.is_signer).toBe(false);
      expect(inv.is_fee_payer).toBe(false);
      expect(inv.wallet_fee_lamports).toBe(0);
      expect(inv.transaction_fee_lamports).toBe(15_000);
      expect(inv.sol_delta_lamports).toBe("0");
      expect(inv.has_sol_balance_change).toBe(false);
      expect(describeSolDeltaSemantics(inv)).toContain("did not initiate");
    });

    it("6. Failed transaction separates reverted 0 SOL movement from paid network fee", () => {
      const info: SignatureInfo = { signature: SIG_BASE, slot: 200, err: { InstructionError: [0, { Custom: 6000 }] } };
      const tx: RawTransaction = {
        slot: 200,
        blockTime: 1_794_388_749,
        transaction: {
          signatures: [SIG_BASE],
          message: {
            accountKeys: [{ pubkey: FEE_PAYER, signer: true, writable: true }],
            instructions: [{ programId: "term9YPb9mzAsABaqN71A4xdbxHmpBNZavpBiQKZzN3" }],
          },
        },
        meta: {
          err: { InstructionError: [0, { Custom: 6000 }] },
          fee: 105_000,
          preBalances: [811_974_071],
          postBalances: [811_869_071],
        },
      };

      const normalized = normalizeActivity(info, tx, FEE_PAYER);
      expect(normalized?.status).toBe("failed");
      expect(normalized?.fee_lamports).toBe(105_000);
      expect(normalized?.intelligence.sol_delta_lamports).toBe("0");
      expect(normalized?.intelligence.wallet.sol_delta_lamports).toBe("0");
      expect(normalized?.intelligence.has_sol_balance_change).toBe(false);
    });

    it("7. Missing balance metadata produces null (unavailable) SOL delta without guessing zero", () => {
      const txNoMeta: RawTransaction = {
        transaction: {
          message: {
            accountKeys: [{ pubkey: FEE_PAYER, signer: true, writable: true }],
            instructions: [],
          },
        },
        meta: { err: null, fee: 5_000 },
      };

      const invMissingBalances = deriveWalletInvolvement({
        tx: txNoMeta,
        walletAddress: FEE_PAYER,
        tokenDeltas: [],
      });
      expect(invMissingBalances.sol_delta_lamports).toBeNull();
      expect(formatSignedLamportsToSol(invMissingBalances.sol_delta_lamports)).toBeNull();

      const invNullTx = deriveWalletInvolvement({
        tx: null,
        walletAddress: FEE_PAYER,
        tokenDeltas: [],
      });
      expect(invNullTx.sol_delta_lamports).toBeNull();

      // Legacy DB activity record backward compatibility
      const unpacked = unpackTokenDeltasAndIntelligence([]);
      expect(unpacked.intelligence).toBeNull();
      expect(resolveSolDeltaLamports({ intelligence: unpacked.intelligence })).toBeNull();
    });

    it("8. Supports BigInt formatting beyond MAX_SAFE_INTEGER without float rounding", () => {
      expect(formatSignedLamportsToSol("18446744073709551615")).toBe("+18446744073.709551615 SOL");
      expect(formatSignedLamportsToSol("-9007199254740993")).toBe("-9007199.254740993 SOL");
    });
  });

  describe("Priority 2 — BigInt Token Delta Formatting & Null uiAmount Fix", () => {
    it("1. Handles real Mainnet jup_v6_swap case: post amount='0', decimals=6, uiAmount=null", () => {
      const mint = "TiMSdJrkVwUpeEWJpuqRvHt4wVS7uH77LbNPGGVJXNw";
      const info: SignatureInfo = { signature: SIG_BASE, slot: 468070310, err: null };
      const tx: RawTransaction = {
        slot: 468070310,
        blockTime: 1_794_388_710,
        transaction: {
          signatures: [SIG_BASE],
          message: {
            accountKeys: [
              { pubkey: FEE_PAYER, signer: true, writable: true },
              { pubkey: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", signer: false, writable: false },
            ],
            instructions: [
              { programId: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", accounts: [] },
            ],
          },
        },
        meta: {
          err: null,
          fee: 55_777,
          preBalances: [16_263_552_307, 1],
          postBalances: [16_870_115_854, 1],
          preTokenBalances: [
            {
              accountIndex: 2,
              mint,
              owner: FEE_PAYER,
              uiTokenAmount: { amount: "81658579550", decimals: 6, uiAmount: 81658.57955 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 2,
              mint,
              owner: FEE_PAYER,
              uiTokenAmount: { amount: "0", decimals: 6, uiAmount: null },
            },
          ],
        },
      };

      const row = normalizeActivity(info, tx, FEE_PAYER);
      expect(row?.classification).toBe("swap");
      expect(row?.intelligence.sol_delta_lamports).toBe("606619324");
      expect(formatSignedLamportsToSol(row?.intelligence.sol_delta_lamports)).toBe("+0.606619324 SOL");
      expect(row?.token_deltas).toEqual([
        {
          mint,
          amountDelta: "-81658579550",
          decimals: 6,
          uiAmountDelta: -81658.57955,
        },
      ]);
      const view = resolveTokenDeltaView(row!.token_deltas[0]!);
      expect(view.formatted).toBe("-81658.57955");
      expect(view.isNegative).toBe(true);
    });

    it("2. Calculates positive token delta when pre balance has amount='0' and uiAmount=null", () => {
      const row = normalizeActivity(
        { signature: SIG_BASE, slot: 10 },
        {
          meta: {
            err: null,
            fee: 5000,
            preTokenBalances: [
              {
                accountIndex: 1,
                mint: "MintZeroPre111111111111111111111111111111",
                owner: FEE_PAYER,
                uiTokenAmount: { amount: "0", decimals: 6, uiAmount: null },
              },
            ],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: "MintZeroPre111111111111111111111111111111",
                owner: FEE_PAYER,
                uiTokenAmount: { amount: "1234567", decimals: 6, uiAmount: 1.234567 },
              },
            ],
          },
        },
        FEE_PAYER,
      );
      expect(row?.token_deltas[0]).toEqual({
        mint: "MintZeroPre111111111111111111111111111111",
        amountDelta: "1234567",
        decimals: 6,
        uiAmountDelta: 1.234567,
      });
      expect(resolveTokenDeltaView(row!.token_deltas[0]!).formatted).toBe("+1.234567");
    });

    it("3. Handles both zero balances (pre=0, post=0, uiAmount=null) cleanly without phantom delta", () => {
      const row = normalizeActivity(
        { signature: SIG_BASE, slot: 11 },
        {
          meta: {
            err: null,
            fee: 5000,
            preTokenBalances: [
              {
                accountIndex: 1,
                mint: "MintUnchanged1111111111111111111111111111",
                owner: FEE_PAYER,
                uiTokenAmount: { amount: "0", decimals: 6, uiAmount: null },
              },
            ],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: "MintUnchanged1111111111111111111111111111",
                owner: FEE_PAYER,
                uiTokenAmount: { amount: "0", decimals: 6, uiAmount: null },
              },
            ],
          },
        },
        FEE_PAYER,
      );
      expect(row?.token_deltas).toEqual([]);
      expect(formatTokenRawDelta("0", 6)).toBe("0");
    });

    it("4. Formats large > MAX_SAFE_INTEGER u64 quantities accurately with BigInt without losing precision", () => {
      const hugeDelta = {
        mint: "MintHuge1111111111111111111111111111111111",
        amountDelta: "18446744073709551615",
        decimals: 9,
        uiAmountDelta: null,
      };
      expect(formatTokenRawDelta(hugeDelta.amountDelta, hugeDelta.decimals)).toBe("+18446744073.709551615");
      expect(resolveTokenDeltaView(hugeDelta)).toEqual({
        formatted: "+18446744073.709551615",
        isPositive: true,
        isNegative: false,
      });
      // Backward compatibility with legacy persisted row that stored uiAmountDelta: null
      const legacyDelta = {
        mint: "TiMSdJrkVwUpeEWJpuqRvHt4wVS7uH77LbNPGGVJXNw",
        amountDelta: "-81658579550",
        decimals: 6,
        uiAmountDelta: null,
      };
      expect(resolveTokenDeltaView(legacyDelta).formatted).toBe("-81658.57955");
    });
  });

  describe("Priority 3 — Runtime Production Billing Mode Detection", () => {
    it("returns true ONLY when VERCEL_ENV is production", () => {
      expect(isProductionRuntime({ VERCEL_ENV: "production" })).toBe(true);
      expect(isProductionRuntime({ VERCEL_ENV: " production " })).toBe(true);
      expect(isProductionRuntime({ VERCEL_ENV: "preview", NODE_ENV: "production" })).toBe(false);
      expect(isProductionRuntime({ VERCEL_ENV: "development", NODE_ENV: "production" })).toBe(false);
      expect(isProductionRuntime({ NODE_ENV: "production" })).toBe(false);
      expect(isProductionRuntime({})).toBe(false);
    });
  });

  describe("Priority 5 — Honest Classification & Reverted Jito/Helius Tip Separation", () => {
    it("1. Failed unknown-program tx + Jito tip is classified 'other' (NOT 'transfer') and tip ATTEMPTED_REVERTED", () => {
      const jitoDest = Array.from(JITO_TIP_ACCOUNTS)[1]!; // HFqU5x63...
      const signer = "4sZCpS1xPiVBfLZRW8nEqb4GgfycfeqAFKogt1sbKKM3";
      const tx: RawTransaction = {
        slot: 468070556,
        blockTime: 1_794_388_749,
        version: 1,
        transaction: {
          signatures: [SIG_BASE],
          message: {
            accountKeys: [{ pubkey: signer, signer: true, writable: true }],
            instructions: [
              { programId: "term9YPb9mzAsABaqN71A4xdbxHmpBNZavpBiQKZzN3", accounts: [] },
              {
                program: "system",
                programId: SYSTEM_PROGRAM_ID,
                parsed: {
                  type: "transfer",
                  info: { source: signer, destination: jitoDest, lamports: 100_000 },
                },
              },
            ],
          },
        },
        meta: {
          err: { InstructionError: [0, { Custom: 6000 }] },
          fee: 105_000,
          preBalances: [811_974_071],
          postBalances: [811_869_071],
        },
      };

      const normalized = normalizeActivity(
        { signature: SIG_BASE, slot: 468070556, err: { InstructionError: [0, { Custom: 6000 }] } },
        tx,
        signer,
      );
      expect(normalized?.status).toBe("failed");
      expect(normalized?.classification).toBe("other");
      expect(normalized?.intelligence.sol_delta_lamports).toBe("0");
      expect(normalized?.intelligence.wallet_fee_lamports).toBe(105_000);
      expect(normalized?.intelligence.mev_tip).toEqual({
        provider: "jito",
        recipient: jitoDest,
        amount_lamports: 100_000,
        status: "ATTEMPTED_REVERTED",
      });
    });

    it("2. Failed custom program + Helius tip reports ATTEMPTED_REVERTED and non-transfer classification", () => {
      const heliusDest = Array.from(HELIUS_TIP_ACCOUNTS)[0]!;
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: [{ pubkey: FEE_PAYER, signer: true, writable: true }],
            instructions: [
              { programId: "CustomProg111111111111111111111111111111111" },
              {
                program: "system",
                parsed: { type: "transfer", info: { source: FEE_PAYER, destination: heliusDest, lamports: 250_000 } },
              },
            ],
          },
        },
        meta: { err: { InstructionError: [0, { Custom: 1 }] }, fee: 5000 },
      };

      expect(detectMevTip(tx, "failed")?.status).toBe("ATTEMPTED_REVERTED");
      expect(classifyActivity({ tokenDeltas: [], status: "failed", tx })).toBe("other");
    });

    it("3. Keeps genuine failed user SOL transfer classified as 'transfer'", () => {
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: [{ pubkey: FEE_PAYER, signer: true, writable: true }],
            instructions: [
              {
                program: "system",
                parsed: { type: "transfer", info: { source: FEE_PAYER, destination: RECEIVER, lamports: 100_000 } },
              },
            ],
          },
        },
        meta: { err: { InstructionError: [0, "Custom"] }, fee: 5000 },
      };
      expect(classifyActivity({ tokenDeltas: [], status: "failed", tx })).toBe("transfer");
    });

    it("4. Keeps unregistered DEX program (Meteora DAMM v2) swaps honestly classified as 'unknown'", () => {
      const METEORA_DAMM_V2 = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: [{ pubkey: FEE_PAYER, signer: true, writable: true }, METEORA_DAMM_V2],
            instructions: [{ programId: METEORA_DAMM_V2 }],
          },
        },
        meta: { err: null, fee: 5000 },
      };
      const cls = classifyActivity({
        tokenDeltas: [{ mint: "Mint111111111111111111111111111111111111111", amountDelta: "500000", decimals: 6, uiAmountDelta: 0.5 }],
        status: "success",
        tx,
      });
      expect(cls).toBe("unknown");
      expect(cls).not.toBe("swap");
    });
  });
});

// ---------------------------------------------------------------------------
// Phase L.1A — Verified Mainnet regression fixture
//
// Signature: 2C1no7CcECXpBhCYHqCYaVofV3eEcA8k4GjkKzaj1oLsF9mXnGNBEaeL5g4Mw5Lt82nsdPt3Ds6SayAL1RP3hNJa
// Slot: 468070559, blockTime: 1794388754, status: success
//
// Raw transaction metadata verified read-only against Solana Mainnet RPC:
//   accountKeys[0] (fee payer) preBalances  = 16_263_552_307 lamports
//   accountKeys[0] (fee payer) postBalances = 16_870_115_854 lamports
//   actual net balance change               = +606_563_547 lamports (0.606563547 SOL)
//   network fee                             = 55_777 lamports
//   fee-excluded movement used by CADELYT   = +606_563_547 + 55_777 = +606_619_324 lamports
//
// The tracked token account (accountIndex 2) fell from 81_658_579_550 raw units
// to 0, and the RPC returned `uiAmount: null` for the post balance.
// ---------------------------------------------------------------------------

const TX_L1A_SIGNATURE =
  "2C1no7CcECXpBhCYHqCYaVofV3eEcA8k4GjkKzaj1oLsF9mXnGNBEaeL5g4Mw5Lt82nsdPt3Ds6SayAL1RP3hNJa";
const TX_L1A_FEE_PAYER = "ASxBrscA8wwRGayKU5WKvQfFBndkNThqhHoJcmpQLaqr";
const TX_L1A_MINT = "TiMSdJrkVwUpeEWJpuqRvHt4wVS7uH77LbNPGGVJXNw";

const txL1aSignatureInfo: SignatureInfo = {
  signature: TX_L1A_SIGNATURE,
  slot: 468070559,
  blockTime: 1_794_388_754,
  err: null,
};

const txL1aFixture: RawTransaction = {
  slot: 468070559,
  blockTime: 1_794_388_754,
  version: 0,
  transaction: {
    signatures: [TX_L1A_SIGNATURE],
    message: {
      accountKeys: [
        { pubkey: TX_L1A_FEE_PAYER, signer: true, writable: true },
        { pubkey: "8f7a2sD8T8kmRJu9K6nuW5RTFD2WitfNbwFDYJJuuBF4", signer: false, writable: true },
        { pubkey: "C3n2PMxSF9xxxArUw23KAi2pmkpRyN61k7ioxPYH5KaH", signer: false, writable: true },
        { pubkey: "ComputeBudget111111111111111111111111111111", signer: false, writable: false },
        { pubkey: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", signer: false, writable: false },
        { pubkey: "11111111111111111111111111111111", signer: false, writable: false },
        { pubkey: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", signer: false, writable: false },
        { pubkey: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", signer: false, writable: false },
        { pubkey: "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf", signer: false, writable: false },
      ],
      loadedAddresses: {
        writable: [
          "6H9LwRBATqsFTXtsiMmZhwncpXTezk1KLSJ4BC7jz1NU",
          "4gZUoS7mBJoVzkeWHuxm8KfmAg9TnRgSK54QqsNTm4FC",
          "FaqCDRNH9GQ4pEYHNwT37SbtE1YxNpEu5MG5zzrxTbrY",
          "6aniremktn8QVxkcpnPnq9gG3Ck3jArjLvJvRydxW9d1",
        ],
        readonly: [
          "So11111111111111111111111111111111111111112",
          "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
          "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL",
          "D4FPEruKEHrG5TenZ2mpDGEfu1iUvTiqBxvpU8HLBvC2",
          TX_L1A_MINT,
        ],
      },
      instructions: [
        { programIdIndex: 3, accounts: [], data: "FdnbKV" },
        { programIdIndex: 3, accounts: [], data: "3dg3iKgzxT4b" },
        { programIdIndex: 4, accounts: [0, 1, 0, 13, 5, 6], data: "2" },
        {
          programIdIndex: 7,
          accounts: [6, 0, 2, 1, 7, 13, 7, 8, 7, 14, 0, 15, 16, 9, 2, 1, 10, 11, 6, 6, 17, 13, 12],
          data: "PrpFmsY4d26dKbdKMyFdagTW3bMbsZuVgYfcuK5nQdKbqYrj",
        },
        { programIdIndex: 6, accounts: [1, 0, 0], data: "A" },
      ],
    },
  },
  meta: {
    err: null,
    fee: 55_777,
    preBalances: [
      16_263_552_307, 0, 1_488_440, 1, 3_388_612_899, 1, 240_130_698, 6_982_116_527, 6_711_053,
      3_886_200, 1_488_440, 271_040_770_581, 21_351_240, 1_867_348_828_562, 50_334_585,
      1_274_756_502_850, 2_584_522, 1_066_800,
    ],
    postBalances: [
      16_870_115_854, 0, 1_488_440, 1, 3_388_612_899, 1, 240_130_698, 6_982_116_527, 6_711_053,
      3_886_200, 1_488_440, 270_434_151_257, 21_351_240, 1_867_348_828_562, 50_334_585,
      1_274_756_502_850, 2_584_522, 1_066_800,
    ],
    preTokenBalances: [
      {
        accountIndex: 2,
        mint: TX_L1A_MINT,
        owner: TX_L1A_FEE_PAYER,
        uiTokenAmount: { amount: "81658579550", decimals: 6, uiAmount: 81_658.57955 },
      },
      {
        accountIndex: 10,
        mint: TX_L1A_MINT,
        owner: "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL",
        uiTokenAmount: { amount: "36313116993270", decimals: 6, uiAmount: 36_313_116.99327 },
      },
      {
        accountIndex: 11,
        mint: "So11111111111111111111111111111111111111112",
        owner: "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL",
        uiTokenAmount: { amount: "271039282141", decimals: 9, uiAmount: 271.039282141 },
      },
    ],
    postTokenBalances: [
      {
        accountIndex: 2,
        mint: TX_L1A_MINT,
        owner: TX_L1A_FEE_PAYER,
        uiTokenAmount: { amount: "0", decimals: 6, uiAmount: null },
      },
      {
        accountIndex: 10,
        mint: TX_L1A_MINT,
        owner: "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL",
        uiTokenAmount: { amount: "36394775572820", decimals: 6, uiAmount: 36_394_775.57282 },
      },
      {
        accountIndex: 11,
        mint: "So11111111111111111111111111111111111111112",
        owner: "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL",
        uiTokenAmount: { amount: "270432662817", decimals: 9, uiAmount: 270.432662817 },
      },
    ],
  },
};

describe("Phase L.1A — Verified Mainnet fixture", () => {
  it("reproduces the verified +606,563,547 lamport net increase and reports fee-excluded movement", () => {
    // The fixture's raw metadata is the source of truth for this expectation.
    const pre = BigInt(txL1aFixture.meta!.preBalances![0]!);
    const post = BigInt(txL1aFixture.meta!.postBalances![0]!);
    expect(post - pre).toBe(606_563_547n);
    expect(txL1aFixture.meta!.fee).toBe(55_777);

    const row = normalizeActivity(txL1aSignatureInfo, txL1aFixture, TX_L1A_FEE_PAYER);
    expect(row).not.toBeNull();
    expect(row!.status).toBe("success");
    expect(row!.classification).toBe("swap");

    const intel = row!.intelligence;
    expect(intel.involvement).toBe("SIGNER_FEE_PAYER");
    expect(intel.is_fee_payer).toBe(true);
    // CADELYT semantics: tracked-wallet movement excludes the network fee,
    // which is reported separately. Movement - fee == actual net balance change.
    expect(intel.sol_delta_lamports).toBe("606619324");
    expect(intel.has_sol_balance_change).toBe(true);
    expect(intel.wallet_fee_lamports).toBe(55_777);
    expect(intel.transaction_fee_lamports).toBe(55_777);
    expect(BigInt(intel.sol_delta_lamports!) - BigInt(intel.wallet_fee_lamports!)).toBe(
      606_563_547n,
    );
    expect(row!.fee_lamports).toBe(55_777);
    expect(formatSignedLamportsToSol(intel.sol_delta_lamports)).toBe("+0.606619324 SOL");
  });

  it("derives the token delta from raw amount and decimals when post uiAmount is null", () => {
    const row = normalizeActivity(txL1aSignatureInfo, txL1aFixture, TX_L1A_FEE_PAYER);
    expect(row).not.toBeNull();

    const trackedPost = txL1aFixture.meta!.postTokenBalances![0]!;
    expect(trackedPost.owner).toBe(TX_L1A_FEE_PAYER);
    expect(trackedPost.uiTokenAmount.amount).toBe("0");
    expect(trackedPost.uiTokenAmount.uiAmount).toBeNull();

    expect(row!.token_deltas).toEqual([
      {
        mint: TX_L1A_MINT,
        amountDelta: "-81658579550",
        decimals: 6,
        uiAmountDelta: -81_658.57955,
      },
    ]);
    const view = resolveTokenDeltaView(row!.token_deltas[0]!);
    expect(view.formatted).toBe("-81658.57955");
    expect(view.isPositive).toBe(false);
    expect(view.isNegative).toBe(true);
  });

  it("returns no token deltas when token balance metadata is missing", () => {
    const row = normalizeActivity(
      { signature: TX_L1A_SIGNATURE, slot: 1, err: null },
      { slot: 1, meta: { err: null, fee: 5_000 } },
      TX_L1A_FEE_PAYER,
    );
    expect(row).not.toBeNull();
    expect(row!.token_deltas).toEqual([]);
    expect(row!.intelligence.has_token_balance_change).toBe(false);

    expect(
      normalizeActivity(
        { signature: TX_L1A_SIGNATURE, slot: 2, err: null },
        {
          slot: 2,
          meta: {
            err: null,
            fee: 5_000,
            preTokenBalances: null,
            postTokenBalances: null,
          },
        },
        TX_L1A_FEE_PAYER,
      )!.token_deltas,
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Phase L.1B — Adversarial matrix: precision boundaries, ALT balance indexing,
// malformed metadata failure modes, token account integrity, and serialization.
// ---------------------------------------------------------------------------

const ALT_PAYER = "PayerALT1111111111111111111111111111111111";
const ALT_STATIC = "StaticAccount11111111111111111111111111111";
const ALT_WALLET = "LoadedWallet111111111111111111111111111111";
const ALT_OTHER_W = "LoadedOtherW1111111111111111111111111111111";
const ALT_OTHER_R = "LoadedOtherR1111111111111111111111111111111";

function altTx(params: {
  loaded: { writable: string[]; readonly: string[] };
  preBalances: number[];
  postBalances: number[];
  fee?: number;
}): RawTransaction {
  return {
    transaction: {
      message: {
        accountKeys: [
          { pubkey: ALT_PAYER, signer: true, writable: true },
          { pubkey: ALT_STATIC, signer: false, writable: true },
        ],
        loadedAddresses: params.loaded,
        instructions: [],
      },
    },
    meta: {
      err: null,
      fee: params.fee ?? 5_000,
      preBalances: params.preBalances,
      postBalances: params.postBalances,
    },
  };
}

function tokenBalance(
  accountIndex: number,
  mint: string,
  owner: string,
  amount: string,
  decimals: number,
) {
  return {
    accountIndex,
    mint,
    owner,
    uiTokenAmount: { amount, decimals, uiAmount: null },
  };
}

describe("Phase L.1B — Unsafe and malformed numeric metadata", () => {
  it("rejects JS numbers outside the safe-integer range instead of fabricating precision", () => {
    expect(parseIntegerBigInt(Number.MAX_SAFE_INTEGER)).toBe(9_007_199_254_740_991n);
    // The same magnitude as an integer STRING stays exact.
    expect(parseIntegerBigInt("9007199254740992")).toBe(9_007_199_254_740_992n);
    expect(parseIntegerBigInt(Number.MAX_SAFE_INTEGER + 2)).toBeNull();
    expect(parseIntegerBigInt(1.5)).toBeNull();
    expect(parseIntegerBigInt(Number.NaN)).toBeNull();
    expect(parseIntegerBigInt(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("reports an unsafe lamport balance as unavailable, never as a rounded delta", () => {
    const unsafe = Number.MAX_SAFE_INTEGER + 2;
    const tx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [{ pubkey: FEE_PAYER, signer: true, writable: true }],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 5_000,
        preBalances: [unsafe],
        postBalances: [unsafe + 2_048],
      },
    };

    const inv = deriveWalletInvolvement({ tx, walletAddress: FEE_PAYER, tokenDeltas: [] });
    expect(inv.sol_delta_lamports).toBeNull();
    expect(inv.has_sol_balance_change).toBe(false);
    expect(formatSignedLamportsToSol(inv.sol_delta_lamports)).toBeNull();
  });

  it("reports negative lamport balances as malformed instead of computing a movement", () => {
    const tx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [{ pubkey: FEE_PAYER, signer: true, writable: true }],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 5_000,
        preBalances: [-1],
        postBalances: [999_999],
      },
    };

    const inv = deriveWalletInvolvement({ tx, walletAddress: FEE_PAYER, tokenDeltas: [] });
    expect(inv.sol_delta_lamports).toBeNull();
    expect(inv.has_sol_balance_change).toBe(false);
  });

  it("treats an unsafe/unknown network fee as unavailable rather than zero", () => {
    const tx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [{ pubkey: FEE_PAYER, signer: true, writable: true }],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: Number.MAX_SAFE_INTEGER + 2,
        preBalances: [1_000_000],
        postBalances: [999_900],
      },
    };

    const inv = deriveWalletInvolvement({ tx, walletAddress: FEE_PAYER, tokenDeltas: [] });
    // Fee cannot be excluded without a trustworthy fee value.
    expect(inv.sol_delta_lamports).toBeNull();
    expect(inv.transaction_fee_lamports).toBeNull();
    // The raw balance still proves a change occurred.
    expect(inv.has_sol_balance_change).toBe(true);
  });
});

describe("Phase L.1B — Address lookup table balance indexing", () => {
  it("reads a loaded writable wallet's balance at staticCount + writableIndex", () => {
    const tx = altTx({
      loaded: { writable: [ALT_OTHER_W, ALT_WALLET], readonly: [ALT_OTHER_R] },
      // index: 0 payer, 1 static, 2 other writable, 3 wallet, 4 other readonly
      preBalances: [1_000_000, 2_000_000, 3_000_000, 4_000_000, 5_000_000],
      postBalances: [995_000, 2_000_000, 3_000_000, 4_500_000, 5_000_000],
    });

    const inv = deriveWalletInvolvement({
      tx,
      walletAddress: ALT_WALLET,
      tokenDeltas: [],
    });
    expect(inv.is_fee_payer).toBe(false);
    expect(inv.is_writable).toBe(true);
    expect(inv.sol_delta_lamports).toBe("500000");
    expect(inv.has_sol_balance_change).toBe(true);
    expect(inv.involvement).toBe("WRITABLE_TARGET");

    // The fee payer's own movement is still fee-excluded and exact.
    const payer = deriveWalletInvolvement({
      tx,
      walletAddress: ALT_PAYER,
      tokenDeltas: [],
    });
    expect(payer.sol_delta_lamports).toBe("0");
  });

  it("reads a loaded readonly wallet's balance after all loaded writable keys", () => {
    const tx = altTx({
      loaded: { writable: [ALT_OTHER_W], readonly: [ALT_OTHER_R, ALT_WALLET] },
      // index: 0 payer, 1 static, 2 other writable, 3 other readonly, 4 wallet
      preBalances: [1_000, 2_000, 3_000, 4_000, 5_000_000],
      postBalances: [1_000, 2_000, 3_000, 7_000, 5_250_000],
    });

    const inv = deriveWalletInvolvement({
      tx,
      walletAddress: ALT_WALLET,
      tokenDeltas: [],
    });
    expect(inv.is_writable).toBe(false);
    expect(inv.sol_delta_lamports).toBe("250000");
    expect(formatSignedLamportsToSol(inv.sol_delta_lamports)).toBe("+0.00025 SOL");
  });

  it("reads the recorded Mainnet fixture's ALT-loaded writable account at the correct index", () => {
    const loadedWritable = txL1aFixture.transaction!.message!.loadedAddresses!.writable!;
    const poolVault = loadedWritable[2]!;
    expect(poolVault).toBe("FaqCDRNH9GQ4pEYHNwT37SbtE1YxNpEu5MG5zzrxTbrY");

    // 9 static keys + loaded writable position 2 => balance index 11.
    const pre = BigInt(txL1aFixture.meta!.preBalances![11]!);
    const post = BigInt(txL1aFixture.meta!.postBalances![11]!);
    expect(post - pre).toBe(-606_619_324n);

    const inv = deriveWalletInvolvement({
      tx: txL1aFixture,
      walletAddress: poolVault,
      tokenDeltas: [],
    });
    expect(inv.is_fee_payer).toBe(false);
    expect(inv.is_writable).toBe(true);
    expect(inv.sol_delta_lamports).toBe("-606619324");
    expect(formatSignedLamportsToSol(inv.sol_delta_lamports)).toBe("-0.606619324 SOL");
  });

  it("uses the direct index when jsonParsed accountKeys already include loaded accounts", () => {
    const tx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [
            { pubkey: ALT_PAYER, signer: true, writable: true },
            { pubkey: ALT_STATIC, signer: false, writable: false },
            { pubkey: ALT_OTHER_W, signer: false, writable: true, source: "lookupTable" },
            { pubkey: ALT_WALLET, signer: false, writable: true, source: "lookupTable" },
          ],
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 5_000,
        // index: 0 payer, 1 static, 2 other loaded, 3 wallet
        preBalances: [1_000, 2_000, 3_000, 4_000_000],
        postBalances: [1_000, 2_000, 3_000, 4_250_000],
      },
    };

    const inv = deriveWalletInvolvement({
      tx,
      walletAddress: ALT_WALLET,
      tokenDeltas: [],
    });
    // No offset is added a second time: index 3 is already the wallet's slot.
    expect(inv.sol_delta_lamports).toBe("250000");
    expect(inv.is_writable).toBe(true);
  });

  it("refuses to index when the balance arrays do not match the account count exactly", () => {
    const tx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [{ pubkey: ALT_PAYER, signer: true, writable: true }],
          loadedAddresses: { writable: [ALT_WALLET] },
          instructions: [],
        },
      },
      meta: {
        err: null,
        fee: 5_000,
        // 3 balances but only 2 accounts are described: the true wallet index
        // is ambiguous, so another account's balance must not be used.
        preBalances: [1_000_000, 2_000_000, 3_000_000],
        postBalances: [995_000, 2_500_000, 3_000_000],
      },
    };

    const inv = deriveWalletInvolvement({
      tx,
      walletAddress: ALT_WALLET,
      tokenDeltas: [],
    });
    expect(inv.sol_delta_lamports).toBeNull();
    expect(inv.has_sol_balance_change).toBe(false);
  });

  it("refuses to index when static account keys are missing entirely", () => {
    const tx: RawTransaction = {
      transaction: {},
      meta: {
        err: null,
        fee: 5_000,
        loadedAddresses: { writable: [ALT_WALLET] },
        preBalances: [1_000_000, 2_000_000],
        postBalances: [1_000_000, 3_000_000],
      },
    };

    const inv = deriveWalletInvolvement({
      tx,
      walletAddress: ALT_WALLET,
      tokenDeltas: [],
    });
    expect(inv.sol_delta_lamports).toBeNull();
    expect(inv.has_sol_balance_change).toBe(false);
  });
});

describe("Phase L.1B — Token account integrity", () => {
  const MINT_A = "MintAAA11111111111111111111111111111111111";
  const MINT_B = "MintBBB11111111111111111111111111111111111";
  const OTHER = "OtherOwner111111111111111111111111111111111";

  it("rejects negative raw token amounts instead of folding them into a delta", () => {
    const deltas = computeTokenDeltas(
      {
        preTokenBalances: [tokenBalance(1, MINT_A, FEE_PAYER, "-5", 6)],
        postTokenBalances: [tokenBalance(1, MINT_A, FEE_PAYER, "10", 6)],
      },
      FEE_PAYER,
      null,
    );
    expect(deltas).toEqual([]);
  });

  it("refuses to subtract snapshots whose mint changed", () => {
    const deltas = computeTokenDeltas(
      {
        preTokenBalances: [tokenBalance(1, MINT_A, FEE_PAYER, "100", 6)],
        postTokenBalances: [tokenBalance(1, MINT_B, FEE_PAYER, "50", 6)],
      },
      FEE_PAYER,
      null,
    );
    expect(deltas).toEqual([]);
  });

  it("refuses to subtract snapshots whose decimals changed", () => {
    const deltas = computeTokenDeltas(
      {
        preTokenBalances: [tokenBalance(1, MINT_A, FEE_PAYER, "100", 6)],
        postTokenBalances: [tokenBalance(1, MINT_A, FEE_PAYER, "50", 9)],
      },
      FEE_PAYER,
      null,
    );
    expect(deltas).toEqual([]);
  });

  it("refuses to subtract snapshots whose owner changed", () => {
    const deltas = computeTokenDeltas(
      {
        preTokenBalances: [tokenBalance(1, MINT_A, FEE_PAYER, "100", 6)],
        postTokenBalances: [tokenBalance(1, MINT_A, OTHER, "50", 6)],
      },
      FEE_PAYER,
      null,
    );
    expect(deltas).toEqual([]);
  });

  it("aggregates multiple owned accounts of the same mint and ignores other owners", () => {
    const deltas = computeTokenDeltas(
      {
        preTokenBalances: [
          tokenBalance(1, MINT_A, FEE_PAYER, "100", 2),
          tokenBalance(2, MINT_A, FEE_PAYER, "50", 2),
          tokenBalance(3, MINT_A, OTHER, "1000", 2),
        ],
        postTokenBalances: [
          tokenBalance(1, MINT_A, FEE_PAYER, "160", 2),
          tokenBalance(2, MINT_A, FEE_PAYER, "10", 2),
          tokenBalance(3, MINT_A, OTHER, "2000", 2),
        ],
      },
      FEE_PAYER,
      null,
    );

    expect(deltas).toEqual([{ mint: MINT_A, amountDelta: "20", decimals: 2, uiAmountDelta: 0.2 }]);
    expect(resolveTokenDeltaView(deltas[0]!)).toEqual({
      formatted: "+0.2",
      isPositive: true,
      isNegative: false,
    });
  });

  it("keeps distinct mints as distinct deltas with exact formatting", () => {
    const deltas = computeTokenDeltas(
      {
        preTokenBalances: [
          tokenBalance(1, MINT_A, FEE_PAYER, "0", 2),
          tokenBalance(2, MINT_B, FEE_PAYER, "500", 0),
        ],
        postTokenBalances: [
          tokenBalance(1, MINT_A, FEE_PAYER, "150", 2),
          tokenBalance(2, MINT_B, FEE_PAYER, "300", 0),
        ],
      },
      FEE_PAYER,
      null,
    );

    const byMint = new Map(deltas.map((d) => [d.mint, d]));
    expect(byMint.get(MINT_A)).toEqual({
      mint: MINT_A,
      amountDelta: "150",
      decimals: 2,
      uiAmountDelta: 1.5,
    });
    expect(byMint.get(MINT_B)).toEqual({
      mint: MINT_B,
      amountDelta: "-200",
      decimals: 0,
      uiAmountDelta: -200,
    });
    expect(resolveTokenDeltaView(byMint.get(MINT_A)!).formatted).toBe("+1.5");
    expect(resolveTokenDeltaView(byMint.get(MINT_B)!).formatted).toBe("-200");
  });
});

describe("Phase L.1B — Serialization boundary", () => {
  it("JSON-serializes normalized activity without BigInt leakage and preserves exact strings", () => {
    const row = normalizeActivity(txL1aSignatureInfo, txL1aFixture, TX_L1A_FEE_PAYER);
    expect(row).not.toBeNull();

    const json = JSON.stringify(row);
    expect(typeof json).toBe("string");

    const parsed = JSON.parse(json);
    expect(parsed.intelligence.sol_delta_lamports).toBe("606619324");
    expect(parsed.intelligence.wallet.sol_delta_lamports).toBe("606619324");
    expect(parsed.token_deltas[0].amountDelta).toBe("-81658579550");
    // The fee-excluded movement reconciles exactly with the net balance change.
    expect(
      BigInt(parsed.intelligence.sol_delta_lamports) -
        BigInt(parsed.intelligence.wallet_fee_lamports),
    ).toBe(606_563_547n);
  });
});

// ---------------------------------------------------------------------------
// Release hardening — token metadata availability, unknown fees, missing tx.
// ---------------------------------------------------------------------------

const AVAIL_WALLET = "AvailWallet11111111111111111111111111111111";
const AVAIL_MINT = "AvailMint1111111111111111111111111111111111";

function availEntry(
  owner: string | undefined,
  amount = "100000000",
  decimals = 6,
  accountIndex = 2,
) {
  return {
    accountIndex,
    mint: AVAIL_MINT,
    ...(owner !== undefined ? { owner } : {}),
    uiTokenAmount: { amount, decimals, uiAmount: null },
  };
}

function availTx(metaOverrides: Record<string, unknown>): RawTransaction {
  return {
    slot: 1,
    transaction: {
      message: {
        accountKeys: [{ pubkey: AVAIL_WALLET, signer: true, writable: true }],
        instructions: [],
      },
    },
    meta: { err: null, fee: 5_000, ...metaOverrides },
  };
}

describe("Release — token metadata availability", () => {
  it("never turns an unavailable post snapshot into a fabricated token closure", () => {
    const meta = { preTokenBalances: [availEntry(AVAIL_WALLET)], postTokenBalances: null };
    expect(computeTokenDeltasDetailed(meta, AVAIL_WALLET, null)).toEqual({
      deltas: [],
      status: "unavailable",
    });
    expect(computeTokenDeltas(meta, AVAIL_WALLET, null)).toEqual([]);

    const row = normalizeActivity(
      { signature: "SigAvailPostNull", slot: 1, err: null },
      availTx(meta),
      AVAIL_WALLET,
    );
    expect(row?.token_deltas).toEqual([]);
    expect(row?.token_metadata_status).toBe("unavailable");
    expect(row?.intelligence.token_metadata_status).toBe("unavailable");
    expect(row?.intelligence.has_token_balance_change).toBe(false);
  });

  it("never turns an unavailable pre snapshot into a fabricated token creation", () => {
    const meta = { preTokenBalances: null, postTokenBalances: [availEntry(AVAIL_WALLET)] };
    expect(computeTokenDeltasDetailed(meta, AVAIL_WALLET, null)).toEqual({
      deltas: [],
      status: "unavailable",
    });
    expect(computeTokenDeltas(meta, AVAIL_WALLET, null)).toEqual([]);
  });

  it("treats two explicitly present empty snapshots as complete metadata", () => {
    expect(
      computeTokenDeltasDetailed(
        { preTokenBalances: [], postTokenBalances: [] },
        AVAIL_WALLET,
        null,
      ),
    ).toEqual({ deltas: [], status: "complete" });
  });

  it("keeps legitimate creation and closure deltas when both snapshots are present", () => {
    const created = computeTokenDeltasDetailed(
      { preTokenBalances: [], postTokenBalances: [availEntry(AVAIL_WALLET, "50000000")] },
      AVAIL_WALLET,
      null,
    );
    expect(created.status).toBe("complete");
    expect(created.deltas).toEqual([
      { mint: AVAIL_MINT, amountDelta: "50000000", decimals: 6, uiAmountDelta: 50 },
    ]);

    const closed = computeTokenDeltasDetailed(
      { preTokenBalances: [availEntry(AVAIL_WALLET, "50000000")], postTokenBalances: [] },
      AVAIL_WALLET,
      null,
    );
    expect(closed.status).toBe("complete");
    expect(closed.deltas).toEqual([
      { mint: AVAIL_MINT, amountDelta: "-50000000", decimals: 6, uiAmountDelta: -50 },
    ]);
  });

  it("does not infer a zero balance from missing token-account ownership", () => {
    const missingPreOwner = computeTokenDeltasDetailed(
      {
        preTokenBalances: [availEntry(undefined)],
        postTokenBalances: [availEntry(AVAIL_WALLET)],
      },
      AVAIL_WALLET,
      null,
    );
    expect(missingPreOwner).toEqual({ deltas: [], status: "partial" });

    const missingPostOwner = computeTokenDeltasDetailed(
      {
        preTokenBalances: [availEntry(AVAIL_WALLET)],
        postTokenBalances: [availEntry(undefined)],
      },
      AVAIL_WALLET,
      null,
    );
    expect(missingPostOwner).toEqual({ deltas: [], status: "partial" });
  });

  it("marks metadata partial instead of silently dropping a malformed owned amount", () => {
    const result = computeTokenDeltasDetailed(
      {
        preTokenBalances: [availEntry(AVAIL_WALLET, "not-a-number")],
        postTokenBalances: [availEntry(AVAIL_WALLET)],
      },
      AVAIL_WALLET,
      null,
    );
    expect(result).toEqual({ deltas: [], status: "partial" });
  });

  it("preserves the verified raw delta when both snapshots are present and uiAmount is null", () => {
    const row = normalizeActivity(txL1aSignatureInfo, txL1aFixture, TX_L1A_FEE_PAYER);
    expect(row?.token_metadata_status).toBe("complete");
    expect(row?.token_deltas).toEqual([
      {
        mint: TX_L1A_MINT,
        amountDelta: "-81658579550",
        decimals: 6,
        uiAmountDelta: -81658.57955,
      },
    ]);
  });

  it("classifies a missing transaction response as unknown, never as a transfer", () => {
    const row = normalizeActivity(
      { signature: "SigMissingTx", slot: 1, err: null },
      null,
      AVAIL_WALLET,
    );
    // The signature listing's null err cannot prove success without the body.
    expect(row?.status).toBe("unknown");
    expect(row?.classification).toBe("unknown");
    expect(row?.intelligence.involvement).toBe("UNKNOWN");
    expect(row?.token_metadata_status).toBe("unavailable");
    expect(row?.fee_lamports).toBeNull();
  });

  it("does not present an unknown fee as zero for a fee payer", () => {
    const tx: RawTransaction = {
      transaction: {
        message: {
          accountKeys: [{ pubkey: AVAIL_WALLET, signer: true, writable: true }],
          instructions: [],
        },
      },
      meta: { err: null, preBalances: [1_000_000], postBalances: [999_000] },
    };

    const involvement = deriveWalletInvolvement({
      tx,
      walletAddress: AVAIL_WALLET,
      tokenDeltas: [],
    });
    expect(involvement.is_fee_payer).toBe(true);
    expect(involvement.transaction_fee_lamports).toBeNull();
    expect(involvement.wallet_fee_lamports).toBeNull();
    // Fee-excluded movement cannot be established without a fee.
    expect(involvement.sol_delta_lamports).toBeNull();

    const row = normalizeActivity(
      { signature: "SigUnknownFee", slot: 1, err: null },
      tx,
      AVAIL_WALLET,
    );
    expect(row?.fee_lamports).toBeNull();
  });

  it("renders malformed stored token amounts as unavailable, not as a human-readable number", () => {
    expect(
      resolveTokenDeltaView({ amountDelta: "not-a-number", decimals: 6, uiAmountDelta: null }),
    ).toEqual({ formatted: "Unavailable", isPositive: false, isNegative: false });
  });

  it("serializes token metadata availability inside the persisted intelligence envelope", () => {
    const row = normalizeActivity(txL1aSignatureInfo, txL1aFixture, TX_L1A_FEE_PAYER);
    const parsed = JSON.parse(JSON.stringify(row));
    expect(parsed.intelligence.token_metadata_status).toBe("complete");
    expect(parsed.token_metadata_status).toBe("complete");
  });
});
