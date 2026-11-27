import { describe, expect, it } from "vitest";
import {
  formatTelegramAlert,
  buildTelegramAlertKeyboard,
  isValidTransactionSignature,
  shouldSkipTelegramAlert,
  type FormattableActivity,
} from "./telegram-alert";

const VALID_SIG =
  "5VERv8NMvzbJMEdV8xnrLkEaWR42zErnGpnLzQqBQEdF7n1gW4wY4gCkaXq6BfWjW1x6qJtC8w1y4XvVz1W2a3b";

describe("isValidTransactionSignature", () => {
  it("accepts a valid base58 signature in the 64-128 char range", () => {
    expect(isValidTransactionSignature(VALID_SIG)).toBe(true);
  });

  it("rejects non-base58 characters (0, O, I, l, etc.)", () => {
    expect(isValidTransactionSignature(VALID_SIG.replace("E", "0"))).toBe(false);
    expect(isValidTransactionSignature(VALID_SIG.replace("E", "O"))).toBe(false);
    expect(isValidTransactionSignature(VALID_SIG.replace("E", "I"))).toBe(false);
    expect(isValidTransactionSignature(VALID_SIG.replace("E", "l"))).toBe(false);
  });

  it("rejects too short or too long strings", () => {
    expect(isValidTransactionSignature("abc")).toBe(false);
    expect(isValidTransactionSignature("a".repeat(150))).toBe(false);
  });

  it("rejects empty or whitespace inputs", () => {
    expect(isValidTransactionSignature("")).toBe(false);
    expect(isValidTransactionSignature("   ")).toBe(false);
  });
});

describe("formatTelegramAlert", () => {
  it("formats valid minimal activity deterministically", () => {
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
    };

    const out1 = formatTelegramAlert(activity);
    const out2 = formatTelegramAlert(activity);

    expect(out1).not.toBeNull();
    expect(out1).toBe(out2);
    expect(out1).toContain("🔔 CADELYT Alert: New Activity Detected");
    expect(out1).toContain("Classification: Swap");
    expect(out1).toContain("Status: Success");
    expect(out1).toContain(`Signature: ${VALID_SIG}`);
    expect(out1).toContain(`Explorer: https://solscan.io/tx/${VALID_SIG}`);
  });

  it("handles absent optional fields gracefully without errors", () => {
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "unknown",
      classification: "other",
    };

    const out = formatTelegramAlert(activity);
    expect(out).not.toBeNull();
    expect(out).not.toContain("Wallet:");
    expect(out).not.toContain("Slot:");
    expect(out).not.toContain("Time:");
    expect(out).toContain("Classification: Other");
    expect(out).toContain("Status: Unknown");
  });

  it("handles wallet address and label when provided", () => {
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "success",
      classification: "transfer",
      wallet_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
      wallet_label: "Treasury Wallet",
      slot: 12345678,
      block_time: "2026-10-22T13:00:00Z",
    };

    const out = formatTelegramAlert(activity);
    expect(out).toContain("Wallet: Treasury Wallet (9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM)");
    expect(out).toContain("Classification: Transfer");
    expect(out).toContain("Slot: 12345678");
    expect(out).toContain("Time: 2026-10-22T13:00:00Z");
  });

  it("returns null for empty or missing signature", () => {
    expect(
      formatTelegramAlert({ signature: "", status: "success", classification: "swap" }),
    ).toBeNull();
    expect(
      formatTelegramAlert({
        signature: "   ",
        status: "success",
        classification: "swap",
      }),
    ).toBeNull();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(formatTelegramAlert(null as any)).toBeNull();
  });

  it("does not construct Solscan explorer link when signature is invalid", () => {
    const activity: FormattableActivity = {
      signature: "invalid-signature-123",
      status: "success",
      classification: "swap",
    };

    const out = formatTelegramAlert(activity);
    expect(out).not.toBeNull();
    expect(out).not.toContain("https://solscan.io/tx/");
    expect(out).toContain("Signature: [Invalid or unverified signature]");
  });

  it("bounds excessively long strings and total message length", () => {
    const longString = "A".repeat(500);
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      wallet_address: longString,
      wallet_label: longString,
    };

    const out = formatTelegramAlert(activity, { maxMessageLength: 200 });
    expect(out).not.toBeNull();
    expect(out!.length).toBeLessThanOrEqual(200);
    expect(out!.endsWith("…")).toBe(true);
  });

  it("never fabricates buy/sell/whale/profit claims", () => {
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
    };

    const out = formatTelegramAlert(activity);
    expect(out).not.toMatch(/\bbuy\b/i);
    expect(out).not.toMatch(/\bsell\b/i);
    expect(out).not.toMatch(/\bwhale\b/i);
    expect(out).not.toMatch(/\bsmart[- ]money\b/i);
    expect(out).not.toMatch(/\bprofit\b/i);
    expect(out).not.toMatch(/\bpnl\b/i);
    expect(out).not.toMatch(/\$/);
  });

  it("contains no bot tokens or recipient secrets", () => {
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
    };

    const out = formatTelegramAlert(activity);
    expect(out).not.toContain("bot");
    expect(out).not.toContain("token");
    expect(out).not.toContain("chat_id");
  });

  it("formats rich alert with OBSERVED_ONLY involvement, zero wallet fee, and network fee", () => {
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "failed",
      classification: "swap",
      wallet_address: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
      wallet_label: "Whale Alpha",
      short_address: "4vw5…9Ud9",
      involvement: "OBSERVED_ONLY",
      is_signer: false,
      is_fee_payer: false,
      wallet_fee_lamports: 0,
      network_fee_lamports: 5923,
      slot: 298123456,
      block_time: "2026-10-24T12:00:00Z",
    };

    const out = formatTelegramAlert(activity);
    expect(out).toContain("Wallet: Whale Alpha (4vw5…9Ud9)");
    expect(out).toContain("Classification: Swap");
    expect(out).toContain("Status: Failed");
    expect(out).toContain("Involvement: Observed Only");
    expect(out).toContain("Wallet Fee: 0 SOL");
    expect(out).toContain("Network Fee: 0.000005923 SOL");
    expect(out).toContain(`Signature: ${VALID_SIG}`);
    expect(out).toContain(`Explorer: https://solscan.io/tx/${VALID_SIG}`);
  });

  it("formats rich alert with PARTICIPATING signer, committed MEV tip, and short address option", () => {
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      wallet_address: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
      wallet_label: "Treasury",
      involvement: "SIGNER_FEE_PAYER",
      is_signer: true,
      is_fee_payer: true,
      wallet_fee_lamports: 6500,
      network_fee_lamports: 6500,
      mev_tip: {
        provider: "jito",
        amount_lamports: 1000000,
        status: "COMMITTED",
      },
    };

    const out = formatTelegramAlert(activity, { shortAddress: true });
    expect(out).toContain("Wallet: Treasury (4vw5…9Ud9)");
    expect(out).toContain("Involvement: Participating (Signer / Fee Payer)");
    expect(out).toContain("Wallet Fee: 0.0000065 SOL");
    expect(out).toContain("Network Fee: 0.0000065 SOL");
    expect(out).toContain("MEV Tip: Committed (0.001 SOL via jito)");
  });

  it("formats attempted reverted MEV tip accurately on failed transaction", () => {
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "failed",
      classification: "swap",
      involvement: "OBSERVED_ONLY",
      wallet_fee_lamports: 0,
      network_fee_lamports: 5012,
      mev_tip: {
        provider: "helius",
        amount_lamports: 1475644,
        status: "ATTEMPTED_REVERTED",
      },
    };

    const out = formatTelegramAlert(activity);
    expect(out).toContain("Status: Failed");
    expect(out).toContain("Involvement: Observed Only");
    expect(out).toContain("MEV Tip: Attempted Reverted (0.001475644 SOL via helius)");
  });

  it("formats token mint and buy action when provided", () => {
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      token_mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
      token_symbol: "BONK",
      swap_direction: "buy",
    };

    const out = formatTelegramAlert(activity);
    expect(out).toContain("Action: 🟢 BUY");
    expect(out).toContain("Token: DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 (BONK)");
  });

  it("formats swap action as 🔄 SWAP for pure currency / stablecoin swaps", () => {
    const activity: FormattableActivity = {
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      token_mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      token_symbol: "USDC",
      swap_direction: "swap",
    };

    const out = formatTelegramAlert(activity);
    expect(out).toContain("Action: 🔄 SWAP");
    expect(out).toContain("Token: EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v (USDC)");
  });
});

describe("buildTelegramAlertKeyboard", () => {
  it("generates read-only tracking and forensics buttons", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const kb = buildTelegramAlertKeyboard({
      tokenMint: mint,
      signature: VALID_SIG,
      walletAddress: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
    });

    expect(kb).toBeDefined();
    expect(kb?.inline_keyboard.length).toBe(1);

    const row = kb!.inline_keyboard[0]!;
    expect(row).toEqual([
      { text: "Solscan Tx", url: `https://solscan.io/tx/${VALID_SIG}` },
      {
        text: "DexScreener",
        url: `https://dexscreener.com/solana/${mint}`,
      },
    ]);
    expect(JSON.stringify(kb)).not.toContain("callback_data");
    expect(JSON.stringify(kb)).not.toContain("jup.ag");
    expect(JSON.stringify(kb)).not.toContain("Inspect Forensics");
  });

  it("returns Solscan button for native WSOL or an absent mint", () => {
    const kb = buildTelegramAlertKeyboard({
      tokenMint: "So11111111111111111111111111111111111111112",
      signature: VALID_SIG,
    });

    expect(kb).toBeDefined();
    expect(kb?.inline_keyboard.length).toBe(1);
    expect(kb!.inline_keyboard[0]).toEqual([
      {
        text: "Solscan Tx",
        url: `https://solscan.io/tx/${VALID_SIG}`,
      },
    ]);
  });

  it("returns undefined without a valid signature or token mint", () => {
    const kb = buildTelegramAlertKeyboard({
      tokenMint: null,
      signature: "invalid",
    });

    expect(kb).toBeUndefined();
  });
});

describe("shouldSkipTelegramAlert", () => {
  const base: FormattableActivity = {
    signature: VALID_SIG,
    status: "success",
    classification: "transfer",
  };

  it("suppresses passive observed-only transactions", () => {
    expect(
      shouldSkipTelegramAlert({
        ...base,
        involvement: "OBSERVED_ONLY",
        is_signer: false,
        wallet_fee_lamports: 0,
      }),
    ).toEqual({ skip: true, reason: "observed_only" });
  });

  it("suppresses unsigned micro-SOL dusting inbound", () => {
    expect(
      shouldSkipTelegramAlert({
        ...base,
        is_signer: false,
        intelligence: {
          aml: {
            level: "medium",
            signals: [{ code: "DUSTING_INBOUND_MICRO_SOL" }],
          },
        },
      }),
    ).toEqual({ skip: true, reason: "dusting_inbound_no_signer" });
  });

  it("allows signed activity and AML security warnings", () => {
    expect(
      shouldSkipTelegramAlert({
        ...base,
        involvement: "SIGNER_FEE_PAYER",
        is_signer: true,
        is_fee_payer: true,
        wallet_fee_lamports: 5000,
      }),
    ).toEqual({ skip: false });

    expect(
      shouldSkipTelegramAlert({
        ...base,
        involvement: "OBSERVED_ONLY",
        is_signer: false,
        wallet_fee_lamports: 0,
        intelligence: {
          aml: {
            level: "critical",
            sanctioned_counterparties: [
              { address: "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi" },
            ],
            signals: [{ code: "OFAC_COUNTERPARTY" }],
          },
        },
      }),
    ).toEqual({ skip: false });
  });

  it("suppresses failed/reverted transactions and non-signer THIRD_PARTY / WRITABLE_TARGET touches", () => {
    expect(
      shouldSkipTelegramAlert({
        ...base,
        status: "failed",
        involvement: "SIGNER_FEE_PAYER",
        is_signer: true,
      }),
    ).toEqual({ skip: true, reason: "failed_transaction" });

    expect(
      shouldSkipTelegramAlert({
        ...base,
        involvement: "THIRD_PARTY",
        is_signer: false,
        wallet_fee_lamports: null,
      }),
    ).toEqual({ skip: true, reason: "observed_only" });

    expect(
      shouldSkipTelegramAlert({
        ...base,
        involvement: "WRITABLE_TARGET",
        is_signer: false,
      }),
    ).toEqual({ skip: true, reason: "observed_only" });
  });

  it("always allows verified DEX swaps even if the wallet is a writable target or non-signer", () => {
    expect(
      shouldSkipTelegramAlert({
        ...base,
        classification: "swap",
        swap_direction: "buy",
        involvement: "WRITABLE_TARGET",
        is_signer: false,
        wallet_fee_lamports: 0,
      }),
    ).toEqual({ skip: false });

    expect(
      shouldSkipTelegramAlert({
        ...base,
        classification: "swap",
        swap_direction: "sell",
        involvement: "THIRD_PARTY",
        is_signer: false,
      }),
    ).toEqual({ skip: false });
  });
});

describe("formatTelegramAlert AML warnings", () => {
  it("surfaces sanctions, mixer, bridge, and dusting flags", () => {
    const out = formatTelegramAlert({
      signature: VALID_SIG,
      status: "success",
      classification: "transfer",
      intelligence: {
        aml: {
          score: 70,
          level: "high",
          sanctioned_counterparties: [
            {
              address: "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi",
              entityName: "OFAC match",
            },
          ],
          flagged_programs: [{ name: "Privacy Pool", category: "privacy_mixer" }],
          signals: [
            { code: "PRIVACY_MIXER_PROGRAM", label: "Privacy Pool" },
            { code: "CROSS_CHAIN_BRIDGE", label: "Bridge Hop" },
            { code: "DUSTING_INBOUND_MICRO_SOL", label: "Micro-SOL Dust" },
          ],
        },
      },
    });

    expect(out).toContain("[SCAM / AML WARNING]");
    expect(out).toContain("AML Risk: HIGH (70/100)");
    expect(out).toContain("AML Signal: PRIVACY_MIXER_PROGRAM - Privacy Pool");
    expect(out).toContain("AML Signal: CROSS_CHAIN_BRIDGE - Bridge Hop");
    expect(out).toContain("AML Signal: DUSTING_INBOUND_MICRO_SOL - Micro-SOL Dust");
    expect(out).toContain("Sanctioned Counterparty: OFAC match");
    expect(out).toContain("Flagged Program: Privacy Pool / privacy_mixer");
  });

  it("includes formatted SOL Delta when sol_delta_lamports is provided", () => {
    const out = formatTelegramAlert({
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      swap_direction: "buy",
      sol_delta_lamports: "-1500000000",
    });

    expect(out).toContain("Action: 🟢 BUY");
    expect(out).toContain("SOL Delta: -1.5 SOL");
  });
});
