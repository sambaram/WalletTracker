import { describe, expect, it } from "vitest";
import {
  classifyActivity,
  decodeFailureIntelligence,
  deriveWalletInvolvement,
  detectMevTip,
  normalizeActivity,
  normalizeStatus,
  rawToUiAmount,
  DEX_PROGRAM_IDS,
  HELIUS_TIP_ACCOUNTS,
  JITO_TIP_ACCOUNTS,
  PUMPFUN_PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@/lib/solana-activity";
import type { RawTransaction, SignatureInfo } from "@/lib/solana-rpc.server";
import {
  TARGET_WALLET,
  TX1_SIGNATURE,
  TX2_SIGNATURE,
  TX3_SIGNATURE,
  tx1Fixture,
  tx2Fixture,
  tx3Fixture,
  tx1SignatureInfo,
  tx2SignatureInfo,
  tx3SignatureInfo,
} from "./fixtures/solana-transactions";

describe("Activity Intelligence Regression Test Suite", () => {
  // =========================================================================
  // 1. Target Wallet Identification & Investigated Transactions
  // =========================================================================

  describe("Investigated Transactions Real RPC Fixtures (Target: 4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9)", () => {
    it("verifies target wallet address", () => {
      expect(TARGET_WALLET).toBe("4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9");
    });

    describe("TX1: 22nq7RFzQhTpCk9UpWPE3FnRw1fuM5PWyqCibv9TrkEgf9nQ7skFCd8L9QVhRWBiKjWsV3xS2tnqwWfj8FaLUNzV", () => {
      it("accurately normalizes TX1 with zero fee leakage and observed-only involvement", () => {
        const normalized = normalizeActivity(tx1SignatureInfo, tx1Fixture, TARGET_WALLET);
        expect(normalized).not.toBeNull();
        if (!normalized) return;

        expect(normalized.signature).toBe(TX1_SIGNATURE);
        expect(normalized.status).toBe("failed");
        expect(normalized.fee_lamports).toBe(0);
        expect(normalized.token_deltas).toEqual([]);

        const intel = normalized.intelligence;
        expect(intel.involvement).toBe("OBSERVED_ONLY");
        expect(intel.wallet_fee_lamports).toBe(0);
        expect(intel.transaction_fee_lamports).toBe(5923);
        expect(intel.has_sol_balance_change).toBe(false);
        expect(intel.has_token_balance_change).toBe(false);
        expect(intel.is_signer).toBe(false);
        expect(intel.is_fee_payer).toBe(false);

        // Wallet mirror object
        expect(intel.wallet.involvement).toBe("OBSERVED_ONLY");
        expect(intel.wallet.wallet_fee_lamports).toBe(0);
        expect(intel.wallet.transaction_fee_lamports).toBe(5923);
        expect(intel.wallet.has_sol_balance_change).toBe(false);
        expect(intel.wallet.has_token_balance_change).toBe(false);
        expect(intel.wallet.is_signer).toBe(false);
        expect(intel.wallet.is_fee_payer).toBe(false);

        // Failure intelligence
        expect(intel.failure).not.toBeNull();
        expect(intel.failure?.instruction_index).toBe(0);
        expect(intel.failure?.program_id).toBe("BMofZXeaBSzWWdSnMbnRQNFCabDfziwxMMeS32jKUoyf");
      });
    });

    describe("TX2: 4nyBCZp6jTEzpcbhT2ZZF5hNPN2EXW3jpA6yxQ33ZH7rKbJEUd4DPN4hDTDCNAf43VfryNgrzwPBvt7bT3t1sxK3", () => {
      it("accurately normalizes TX2 with zero fee leakage and observed-only involvement", () => {
        const normalized = normalizeActivity(tx2SignatureInfo, tx2Fixture, TARGET_WALLET);
        expect(normalized).not.toBeNull();
        if (!normalized) return;

        expect(normalized.signature).toBe(TX2_SIGNATURE);
        expect(normalized.status).toBe("failed");
        expect(normalized.fee_lamports).toBe(0);
        expect(normalized.token_deltas).toEqual([]);

        const intel = normalized.intelligence;
        expect(intel.involvement).toBe("OBSERVED_ONLY");
        expect(intel.wallet_fee_lamports).toBe(0);
        expect(intel.transaction_fee_lamports).toBe(5760);
        expect(intel.has_sol_balance_change).toBe(false);
        expect(intel.has_token_balance_change).toBe(false);
        expect(intel.is_signer).toBe(false);
        expect(intel.is_fee_payer).toBe(false);

        // Failure intelligence
        expect(intel.failure).not.toBeNull();
        expect(intel.failure?.instruction_index).toBe(0);
        expect(intel.failure?.program_id).toBe("6boYuqKaxxj7vQFZgCQJKvGSX44xAkHg5oBFkHPHc6uD");
      });
    });

    describe("TX3: x5xwttHpgyYyRNDPj8K7sdcNvQVNGVXXRNaA876pCY5PBetMppwXYoppXwMsYD5JH5Jazds53zg4ros4mtf2G5a", () => {
      it("accurately normalizes TX3 with MEV tip ATTEMPTED_REVERTED and observed-only involvement", () => {
        const normalized = normalizeActivity(tx3SignatureInfo, tx3Fixture, TARGET_WALLET);
        expect(normalized).not.toBeNull();
        if (!normalized) return;

        expect(normalized.signature).toBe(TX3_SIGNATURE);
        expect(normalized.status).toBe("failed");
        expect(normalized.fee_lamports).toBe(0);
        expect(normalized.token_deltas).toEqual([]);

        const intel = normalized.intelligence;
        expect(intel.involvement).toBe("OBSERVED_ONLY");
        expect(intel.wallet_fee_lamports).toBe(0);
        expect(intel.transaction_fee_lamports).toBe(5012);
        expect(intel.has_sol_balance_change).toBe(false);
        expect(intel.has_token_balance_change).toBe(false);
        expect(intel.is_signer).toBe(false);
        expect(intel.is_fee_payer).toBe(false);

        // MEV Tip verification: on a failed transaction it must NEVER report COMMITTED
        expect(intel.mev_tip).not.toBeNull();
        expect(intel.mev_tip?.provider).toBe("helius");
        expect(intel.mev_tip?.recipient).toBe("3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT");
        expect(intel.mev_tip?.amount_lamports).toBe(1475644);
        expect(intel.mev_tip?.status).toBe("ATTEMPTED_REVERTED");

        // Failure intelligence
        expect(intel.failure).not.toBeNull();
        expect(intel.failure?.instruction_index).toBe(1);
        expect(intel.failure?.program_id).toBe("DhpyNWkdxFh3DRPsBrwRwrK3TYC5t7Q4arnSvf3t84HY");
      });
    });
  });

  // =========================================================================
  // 2. Synthetic Test Cases: Transfers, Swaps & Signer/Payer Attribution
  // =========================================================================

  describe("Synthetic Test Matrix: Transfers, Swaps & Signer Roles", () => {
    const TRACKED_WALLET = "TrackedWa11et111111111111111111111111111111";
    const COUNTERPARTY = "CounterpartyWa11et1111111111111111111111111";
    const THIRD_PARTY_PAYER = "FeePayerWa11et11111111111111111111111111111";

    it("case 1: successful transfer where tracked wallet is sender & fee payer", () => {
      const sigInfo: SignatureInfo = {
        signature: "TransferSuccessSig111111111111111111111111111111111111111111111111111111111111111111",
        slot: 123456,
        blockTime: 1700000000,
        err: null,
      };

      const tx: RawTransaction = {
        slot: 123456,
        blockTime: 1700000000,
        transaction: {
          signatures: [sigInfo.signature],
          message: {
            accountKeys: [
              { pubkey: TRACKED_WALLET, signer: true, writable: true },
              { pubkey: COUNTERPARTY, signer: false, writable: true },
              { pubkey: SYSTEM_PROGRAM_ID, signer: false, writable: false },
            ],
            instructions: [
              {
                program: "system",
                programId: SYSTEM_PROGRAM_ID,
                parsed: {
                  type: "transfer",
                  info: {
                    source: TRACKED_WALLET,
                    destination: COUNTERPARTY,
                    lamports: 1_000_000_000,
                  },
                },
              },
            ],
          },
        },
        meta: {
          err: null,
          fee: 5000,
          preBalances: [2_000_005_000, 500_000_000, 1],
          postBalances: [1_000_000_000, 1_500_000_000, 1],
          preTokenBalances: [],
          postTokenBalances: [],
        },
      };

      const normalized = normalizeActivity(sigInfo, tx, TRACKED_WALLET);
      expect(normalized).not.toBeNull();
      if (!normalized) return;

      expect(normalized.status).toBe("success");
      expect(normalized.classification).toBe("transfer");
      expect(normalized.fee_lamports).toBe(5000);
      expect(normalized.intelligence.involvement).toBe("SIGNER_FEE_PAYER");
      expect(normalized.intelligence.is_signer).toBe(true);
      expect(normalized.intelligence.is_fee_payer).toBe(true);
      expect(normalized.intelligence.wallet_fee_lamports).toBe(5000);
      expect(normalized.intelligence.has_sol_balance_change).toBe(true);
    });

    it("case 2: successful swap where tracked wallet is fee payer", () => {
      const sigInfo: SignatureInfo = {
        signature: "SwapSuccessSig111111111111111111111111111111111111111111111111111111111111111111111",
        slot: 123457,
        blockTime: 1700000010,
        err: null,
      };

      const tx: RawTransaction = {
        slot: 123457,
        blockTime: 1700000010,
        transaction: {
          signatures: [sigInfo.signature],
          message: {
            accountKeys: [
              { pubkey: TRACKED_WALLET, signer: true, writable: true },
              { pubkey: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", signer: false, writable: false },
              { pubkey: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", signer: false, writable: false },
            ],
            instructions: [
              {
                programId: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
                accounts: [0, 1, 2],
                data: "3B5m",
              },
            ],
          },
        },
        meta: {
          err: null,
          fee: 10000,
          preBalances: [5_000_010_000, 1, 1],
          postBalances: [4_000_000_000, 1, 1],
          preTokenBalances: [
            {
              accountIndex: 0,
              mint: "TokenMintA111111111111111111111111111111111",
              owner: TRACKED_WALLET,
              uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 0,
              mint: "TokenMintA111111111111111111111111111111111",
              owner: TRACKED_WALLET,
              uiTokenAmount: { amount: "1000000", decimals: 6, uiAmount: 1 },
            },
          ],
        },
      };

      const normalized = normalizeActivity(sigInfo, tx, TRACKED_WALLET);
      expect(normalized).not.toBeNull();
      if (!normalized) return;

      expect(normalized.status).toBe("success");
      expect(normalized.classification).toBe("swap");
      expect(normalized.intelligence.involvement).toBe("SIGNER_FEE_PAYER");
      expect(normalized.intelligence.is_signer).toBe(true);
      expect(normalized.intelligence.is_fee_payer).toBe(true);
      expect(normalized.intelligence.wallet_fee_lamports).toBe(10000);
      expect(normalized.fee_lamports).toBe(10000);
      expect(normalized.token_deltas).toHaveLength(1);
    });

    it("case 3: transaction where tracked wallet signs but is NOT the fee payer (SIGNER_NON_PAYER)", () => {
      const sigInfo: SignatureInfo = {
        signature: "SponsoredTxSig11111111111111111111111111111111111111111111111111111111111111111111",
        slot: 123458,
        blockTime: 1700000020,
        err: null,
      };

      const tx: RawTransaction = {
        slot: 123458,
        blockTime: 1700000020,
        transaction: {
          signatures: [sigInfo.signature],
          message: {
            accountKeys: [
              // Index 0: Fee payer (NOT tracked wallet)
              { pubkey: THIRD_PARTY_PAYER, signer: true, writable: true },
              // Index 1: Tracked wallet (Signer, but not fee payer)
              { pubkey: TRACKED_WALLET, signer: true, writable: true },
              { pubkey: SYSTEM_PROGRAM_ID, signer: false, writable: false },
            ],
            instructions: [],
          },
        },
        meta: {
          err: null,
          fee: 5000,
          preBalances: [10000000, 20000000, 1],
          postBalances: [9995000, 20000000, 1],
          preTokenBalances: [],
          postTokenBalances: [],
        },
      };

      const normalized = normalizeActivity(sigInfo, tx, TRACKED_WALLET);
      expect(normalized).not.toBeNull();
      if (!normalized) return;

      expect(normalized.intelligence.involvement).toBe("SIGNER_NON_PAYER");
      expect(normalized.intelligence.is_signer).toBe(true);
      expect(normalized.intelligence.is_fee_payer).toBe(false);
      expect(normalized.intelligence.wallet_fee_lamports).toBe(0);
      expect(normalized.fee_lamports).toBe(0);
      expect(normalized.intelligence.transaction_fee_lamports).toBe(5000);
    });

    it("case 4: failed swap detection (classifies as swap, NOT generic other)", () => {
      const sigInfo: SignatureInfo = {
        signature: "FailedSwapSig111111111111111111111111111111111111111111111111111111111111111111111",
        slot: 123459,
        blockTime: 1700000030,
        err: { InstructionError: [0, { Custom: 6000 }] },
      };

      const tx: RawTransaction = {
        slot: 123459,
        blockTime: 1700000030,
        transaction: {
          signatures: [sigInfo.signature],
          message: {
            accountKeys: [
              { pubkey: TRACKED_WALLET, signer: true, writable: true },
              { pubkey: PUMPFUN_PROGRAM_ID, signer: false, writable: false },
            ],
            instructions: [
              {
                programId: PUMPFUN_PROGRAM_ID,
                accounts: [0, 1],
                data: "2b9u",
              },
            ],
          },
        },
        meta: {
          err: { InstructionError: [0, { Custom: 6000 }] },
          fee: 5000,
          preBalances: [10000000, 1],
          postBalances: [9995000, 1],
        },
      };

      const normalized = normalizeActivity(sigInfo, tx, TRACKED_WALLET);
      expect(normalized).not.toBeNull();
      if (!normalized) return;

      expect(normalized.status).toBe("failed");
      expect(normalized.classification).toBe("swap"); // Must NOT be generic "other"!
      expect(normalized.intelligence.failure).not.toBeNull();
      expect(normalized.intelligence.failure?.error_code).toBe(6000);
      expect(normalized.intelligence.failure?.error_name).toBe("SlippageExceeded");
    });

    it("case 5: failed transfer detection (classifies as transfer, status failed)", () => {
      const sigInfo: SignatureInfo = {
        signature: "FailedTransferSig11111111111111111111111111111111111111111111111111111111111111111",
        slot: 123460,
        blockTime: 1700000040,
        err: { InstructionError: [0, { Custom: 1 }] },
      };

      const tx: RawTransaction = {
        slot: 123460,
        blockTime: 1700000040,
        transaction: {
          signatures: [sigInfo.signature],
          message: {
            accountKeys: [
              { pubkey: TRACKED_WALLET, signer: true, writable: true },
              { pubkey: COUNTERPARTY, signer: false, writable: true },
              { pubkey: SYSTEM_PROGRAM_ID, signer: false, writable: false },
            ],
            instructions: [
              {
                program: "system",
                programId: SYSTEM_PROGRAM_ID,
                parsed: {
                  type: "transfer",
                  info: {
                    source: TRACKED_WALLET,
                    destination: COUNTERPARTY,
                    lamports: 50_000_000_000,
                  },
                },
              },
            ],
          },
        },
        meta: {
          err: { InstructionError: [0, { Custom: 1 }] },
          fee: 5000,
          preBalances: [10000000, 500000, 1],
          postBalances: [9995000, 500000, 1],
        },
      };

      const normalized = normalizeActivity(sigInfo, tx, TRACKED_WALLET);
      expect(normalized).not.toBeNull();
      if (!normalized) return;

      expect(normalized.status).toBe("failed");
      expect(normalized.classification).toBe("transfer");
      expect(normalized.intelligence.failure).not.toBeNull();
      expect(normalized.intelligence.failure?.program_id).toBe(SYSTEM_PROGRAM_ID);
      expect(normalized.intelligence.failure?.error_name).toBe("ResultWithNegativeLamports");
    });
  });

  // =========================================================================
  // 3. MEV Tip Verification Matrix
  // =========================================================================

  describe("MEV Tip Verification Matrix", () => {
    it("detects Jito tip on successful transaction as COMMITTED", () => {
      const jitoRecipient = Array.from(JITO_TIP_ACCOUNTS)[0]!;
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: ["Sender1111111111111111111111111111111111111"],
            instructions: [
              {
                program: "system",
                programId: SYSTEM_PROGRAM_ID,
                parsed: {
                  type: "transfer",
                  info: {
                    destination: jitoRecipient,
                    lamports: 2_000_000,
                  },
                },
              },
            ],
          },
        },
        meta: { err: null },
      };

      const tip = detectMevTip(tx, "success");
      expect(tip).toEqual({
        provider: "jito",
        recipient: jitoRecipient,
        amount_lamports: 2_000_000,
        status: "COMMITTED",
      });
    });

    it("detects Jito tip on failed transaction as ATTEMPTED_REVERTED", () => {
      const jitoRecipient = Array.from(JITO_TIP_ACCOUNTS)[1]!;
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: ["Sender1111111111111111111111111111111111111"],
            instructions: [
              {
                program: "system",
                programId: SYSTEM_PROGRAM_ID,
                parsed: {
                  type: "transfer",
                  info: {
                    destination: jitoRecipient,
                    lamports: 5_000_000,
                  },
                },
              },
            ],
          },
        },
        meta: { err: { InstructionError: [1, "Custom"] } },
      };

      const tip = detectMevTip(tx, "failed");
      expect(tip).toEqual({
        provider: "jito",
        recipient: jitoRecipient,
        amount_lamports: 5_000_000,
        status: "ATTEMPTED_REVERTED",
      });
    });

    it("detects Helius tip on inner instructions", () => {
      const heliusRecipient = Array.from(HELIUS_TIP_ACCOUNTS)[0]!;
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: ["Sender1111111111111111111111111111111111111"],
            instructions: [],
          },
        },
        meta: {
          err: null,
          innerInstructions: [
            {
              instructions: [
                {
                  program: "system",
                  programId: SYSTEM_PROGRAM_ID,
                  parsed: {
                    type: "transfer",
                    info: {
                      destination: heliusRecipient,
                      lamports: 1_500_000,
                    },
                  },
                },
              ],
            },
          ],
        },
      };

      const tip = detectMevTip(tx, "success");
      expect(tip).toEqual({
        provider: "helius",
        recipient: heliusRecipient,
        amount_lamports: 1_500_000,
        status: "COMMITTED",
      });
    });
  });

  // =========================================================================
  // 4. Edge Cases: Degraded Mode, Third Party, ALT Lookups
  // =========================================================================

  describe("Edge Cases & Safety Contracts", () => {
    it("handles null transaction object gracefully (degraded signature-only mode)", () => {
      const sigInfo: SignatureInfo = {
        signature: "DegradedSig11111111111111111111111111111111111111111111111111111111111111111111111",
        slot: 99999,
        blockTime: 1700000000,
        err: null,
      };

      const normalized = normalizeActivity(sigInfo, null, TARGET_WALLET);
      expect(normalized).not.toBeNull();
      if (!normalized) return;

      expect(normalized.signature).toBe(sigInfo.signature);
      // A missing transaction body is not evidence of success, even when the
      // signature listing reports no error.
      expect(normalized.status).toBe("unknown");
      expect(normalized.fee_lamports).toBeNull();
      // Missing metadata proves nothing about participation: never claim
      // OBSERVED_ONLY (which asserts no signer/balance impact).
      expect(normalized.intelligence.involvement).toBe("UNKNOWN");
      expect(normalized.classification).toBe("unknown");
      expect(normalized.token_metadata_status).toBe("unavailable");
      expect(normalized.intelligence.wallet_fee_lamports).toBeNull();
      expect(normalized.intelligence.failure).toBeNull();
      expect(normalized.intelligence.mev_tip).toBeNull();
    });

    it("categorizes as THIRD_PARTY when wallet is completely unmentioned", () => {
      const tx: RawTransaction = {
        transaction: {
          message: {
            accountKeys: [
              "Alice11111111111111111111111111111111111111",
              "Bob1111111111111111111111111111111111111111",
            ],
            instructions: [],
          },
        },
        meta: {
          err: null,
          fee: 5000,
          preBalances: [1000, 1000],
          postBalances: [995, 1000],
        },
      };

      const involvement = deriveWalletInvolvement({
        tx,
        walletAddress: "UnrelatedWallet1111111111111111111111111111",
        tokenDeltas: [],
      });

      expect(involvement.involvement).toBe("OBSERVED_ONLY");
      expect(involvement.is_signer).toBe(false);
      expect(involvement.is_fee_payer).toBe(false);
      expect(involvement.wallet_fee_lamports).toBe(0);
    });

    it("converts raw token amounts to UI amounts without float drift", () => {
      expect(rawToUiAmount(1234567n, 6)).toBe(1.234567);
      expect(rawToUiAmount(1000000000n, 9)).toBe(1);
      expect(rawToUiAmount(50n, 2)).toBe(0.5);
      expect(rawToUiAmount(-5000000n, 6)).toBe(-5);
    });

    it("formats unmapped custom errors cleanly without guessing or hallucinating", () => {
      const unmapped = decodeFailureIntelligence(
        { InstructionError: [2, { Custom: 99999 }] },
        {
          transaction: {
            message: {
              accountKeys: ["Account0", "Account1", "UnknownProgram1111111111111111111111111111"],
              instructions: [
                {},
                {},
                { programId: "UnknownProgram1111111111111111111111111111" },
              ],
            },
          },
        } as RawTransaction,
      );

      expect(unmapped).not.toBeNull();
      expect(unmapped?.instruction_index).toBe(2);
      expect(unmapped?.program_id).toBe("UnknownProgram1111111111111111111111111111");
      expect(unmapped?.error_code).toBe(99999);
      expect(unmapped?.error_name).toBeNull(); // Must NOT invent a name!
      expect(unmapped?.message).toContain("Custom error 0x1869f (99999)");
    });
  });
});
