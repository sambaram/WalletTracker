import { describe, it, expect } from "vitest";
import { isValidSolanaAddress } from "@/lib/solana";
import { normalizeActivity } from "@/lib/solana-activity";
import { nextCheckpoint, sliceNewSignatures } from "@/lib/solana-checkpoint";
import { formatTelegramAlert } from "@/lib/telegram-alert";
import { getValidatedBillingAddress, DEFAULT_PRO_LAMPORTS } from "@/lib/billing.functions";

describe("CADELYT Master Mission — Core User Journey Contracts", () => {
  it("1. Validates Solana public addresses accurately and rejects invalid inputs", () => {
    // Valid addresses (Base58, 32-44 chars)
    expect(isValidSolanaAddress("5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1")).toBe(true);
    expect(isValidSolanaAddress("vines1vzrYbzLMRdu58sy5XTSEPbEK7mg3R69gkKzk7")).toBe(true);

    // Invalid addresses
    expect(isValidSolanaAddress("")).toBe(false);
    expect(isValidSolanaAddress("0x1234567890abcdef")).toBe(false);
    expect(isValidSolanaAddress("not-a-solana-address")).toBe(false);
    expect(isValidSolanaAddress("5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1O")).toBe(false); // contains 'O' (invalid Base58)
  });

  it("2. Correctly normalizes on-chain Solana transactions (version 0 and version 1)", () => {
    const rawTx = {
      slot: 465680996,
      blockTime: 1762340487,
      meta: {
        err: null,
        fee: 6987,
        preBalances: [1000000000, 500000000],
        postBalances: [999993013, 500000000],
        preTokenBalances: [],
        postTokenBalances: [],
      },
    };

    const signature =
      "3i6MxFXgggRhQe6sMhUhAjiSs9jcLYhmBvZZQDbAXr2HXPc6NsBWQ87LUD8VqnTRrdoH4MGtcAomy6oShRvrwBgg";
    const normalized = normalizeActivity(
      { signature, slot: rawTx.slot, blockTime: rawTx.blockTime },
      rawTx,
    );

    expect(normalized).toBeDefined();
    expect(normalized?.signature).toBe(signature);
    expect(normalized?.slot).toBe(465680996);
    expect(normalized?.status).toBe("success");
    expect(normalized?.fee_lamports).toBe(6987);
    expect(normalized?.classification).toBe("transfer");
  });

  it("3. Enforces incremental checkpoint semantics without skipping transactions", () => {
    const signatures = [
      { signature: "sig-5", slot: 105 },
      { signature: "sig-4", slot: 104 },
      { signature: "sig-3", slot: 103 },
      { signature: "sig-2", slot: 102 },
      { signature: "sig-1", slot: 101 },
    ];

    // Checkpoint at sig-3: only sig-5 and sig-4 should be pending
    const { pending, reachedCheckpoint } = sliceNewSignatures(signatures, "sig-3", 10);
    expect(reachedCheckpoint).toBe(true);
    expect(pending.map((p) => p.signature)).toEqual(["sig-5", "sig-4"]);

    // Advancing checkpoint stores the boundary signature of processed batch
    const normalizedActivities = pending.map((p) => ({
      signature: p.signature,
      slot: p.slot,
      block_time: null,
      status: "success",
      fee_lamports: 5000,
      classification: "transfer",
      token_deltas: [],
    }));

    const checkpoint = nextCheckpoint(normalizedActivities, { stoppedEarly: false });
    expect(checkpoint).toBe("sig-4");
  });

  it("4. Formats Telegram alerts with accurate transaction metrics without exposing secrets", () => {
    const alert = formatTelegramAlert({
      wallet_address: "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
      wallet_label: "Raydium Vault",
      signature:
        "3i6MxFXgggRhQe6sMhUhAjiSs9jcLYhmBvZZQDbAXr2HXPc6NsBWQ87LUD8VqnTRrdoH4MGtcAomy6oShRvrwBgg",
      status: "success",
      classification: "swap",
      slot: 465680996,
      block_time: "2026-11-05T11:01:27.000Z",
    });

    expect(alert).toContain("Raydium Vault");
    expect(alert).toContain("5Q544f");
    expect(alert).toContain("Swap");
    // The transaction link is delivered as an inline button, not as body text.
    expect(alert).not.toContain("https://solscan.io/tx/");
    expect(alert).not.toContain("bot_token");
    expect(alert).not.toContain("secret");
  });

  it("5. Fails closed on unconfigured billing treasury and enforces fixed lamport pricing", () => {
    // Unset CADELYT_BILLING_ADDRESS
    const unconfigured = getValidatedBillingAddress({});
    expect(unconfigured.ok).toBe(false);
    if (!unconfigured.ok) {
      expect(unconfigured.error).toContain("Payments are paused");
    }

    // Configured with valid Base58 address
    const configured = getValidatedBillingAddress({
      CADELYT_BILLING_ADDRESS: "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
    });
    expect(configured.ok).toBe(true);

    // Default Pro lamports
    expect(DEFAULT_PRO_LAMPORTS).toBe(50_000_000n);
  });
});
