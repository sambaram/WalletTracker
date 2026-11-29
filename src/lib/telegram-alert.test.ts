import { describe, expect, it } from "vitest";
import {
  formatTelegramAlert,
  formatTelegramAlertAddendum,
  buildTelegramAlertKeyboard,
  deriveAlertTokenContext,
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
    expect(out1).toContain("🔔 CADELYT Alert");
    expect(out1).toContain("Swap");
    // Compact: header + headline + the viral watermark footer. The explorer URL
    // lives on the inline keyboard, never in the body.
    expect(out1!.split("\n").length).toBeLessThanOrEqual(3);
    expect(out1).not.toContain("Classification:");
    expect(out1).not.toContain("https://solscan.io/tx/");
    // The link must still be one tap away.
    const markup = buildTelegramAlertKeyboard({ signature: VALID_SIG });
    expect(markup?.inline_keyboard[0]?.[0]).toEqual({
      text: "Solscan Tx",
      url: `https://solscan.io/tx/${VALID_SIG}`,
    });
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
    expect(out).toContain("Other");
    expect(out).toContain("Status unknown");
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
    expect(out).toContain(
      "Treasury Wallet (9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM) · 22 Oct 13:00 UTC · Slot 12345678",
    );
    expect(out).toContain("Transfer");
    expect(out).toContain("Slot 12345678");
    expect(out).toContain("22 Oct 13:00 UTC");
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

    // The explorer URL no longer pads the body, so the bound is exercised with a
    // tighter limit: header + headline + a 160-char wallet line still overflows.
    const out = formatTelegramAlert(activity, { maxMessageLength: 120 });
    expect(out).not.toBeNull();
    expect(out!.length).toBeLessThanOrEqual(120);
    // The body is cut short, but the watermark still closes the message.
    expect(out).toContain("…");
    expect(out!.endsWith("🛰 Powered by @CADELYTbot | cadelyt.com")).toBe(true);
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
    // The public @handle watermark is intentional; credentials and internal
    // identifiers are what must never leak.
    expect(out).toContain("@CADELYTbot");
    expect(out).not.toContain("TELEGRAM_BOT_TOKEN");
    expect(out).not.toContain("bot_token");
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
    expect(out).toContain("Whale Alpha (4vw5…9Ud9) · 24 Oct 12:00 UTC · Slot 298123456");
    expect(out).toContain("Swap");
    expect(out).toContain("❌ Failed");
    expect(out).toContain("👁 Observed");
    expect(out).toContain("⛽ Fee 0.000005923 SOL");
    expect(out).not.toContain("Wallet fee");
    expect(out).not.toContain("https://solscan.io/tx/");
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
    expect(out).toContain("Treasury (4vw5…9Ud9)");
    expect(out).toContain("Fee 0.0000065 SOL");
    expect(out).toContain("MEV Committed 0.001 SOL via jito");
    // A signer's participation is the default expectation, so it is not printed.
    expect(out).not.toContain("Participating");
    expect(out).not.toContain("Observed");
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
    expect(out).toContain("❌ Failed");
    expect(out).toContain("👁 Observed");
    expect(out).toContain("MEV Attempted Reverted 0.001475644 SOL via helius");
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
    expect(out).toContain("🟢 BUY");
    expect(out).toContain("$BONK");
    // The full contract address is printed so users can copy it immediately.
    expect(out).toContain("CA: DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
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
    expect(out).toContain("🔄 SWAP");
    expect(out).toContain("$USDC");
  });

  it("treats the Pump.fun ingestion placeholder as a missing symbol", () => {
    const out = formatTelegramAlert({
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      swap_direction: "buy",
      token_mint: "7YC2VCbnqRVR5RUVEj9RQ73jZEfV7ybNeysytAepump",
      token_symbol: "Pump.fun",
    });

    expect(out).not.toContain("$Pump.fun");
    expect(out).toContain("7YC2…pump");
  });

  it("prints the contract address and market cap so the alert is actionable", () => {
    const mint = "9hDgsB43KGcB8Dmq5w2YLFdLsdLGzFvtmuRd9dhH84";
    const out = formatTelegramAlert({
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      swap_direction: "buy",
      token_mint: mint,
      token_symbol: "9hDg",
      token_amount_ui: 54_300_000,
      token_market_cap_usd: 1_240_000,
      sol_delta_lamports: "-5000000000",
    });

    expect(out).toContain(`CA: ${mint}`);
    expect(out).toContain("MC $1.24M");
  });

  it("keeps the contract line for every action label, including quote swaps", () => {
    const out = formatTelegramAlert({
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      swap_direction: "swap",
      token_mint: "So11111111111111111111111111111111111111112",
      token_symbol: "SOL",
    });

    expect(out).toContain("CA: So11111111111111111111111111111111111111112");
  });

  it("renders a dashboard-parity flow line from WSOL and token deltas", () => {
    const out = formatTelegramAlert({
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      swap_direction: "buy",
      wallet_address: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
      wallet_label: "Decu",
      short_address: "4vw5…9Ud9",
      token_mint: "7YC2VCbnqRVR5RUVEj9RQ73jZEfV7ybNeysytAepump",
      token_symbol: "WINSTON",
      token_amount_ui: 213944.0224,
      value_usd: 36.72,
      token_deltas: [
        {
          mint: "So11111111111111111111111111111111111111112",
          amountDelta: "-500000000",
          uiAmountDelta: -0.5,
        },
        {
          mint: "7YC2VCbnqRVR5RUVEj9RQ73jZEfV7ybNeysytAepump",
          amountDelta: "213944022400",
          uiAmountDelta: 213944.0224,
        },
      ],
      sol_delta_lamports: "-500010000",
      block_time: "2026-11-27T13:38:44.000Z",
    });

    expect(out).toContain("🟢 BUY");
    expect(out).toContain("$WINSTON");
    expect(out).toContain("0.5 SOL → 213.9K WINSTON · ≈$36.72");
    expect(out).toContain("Decu (4vw5…9Ud9) · 27 Nov 13:38 UTC");
    // Six lines at most: header, headline, flow, meta, link (+ telemetry).
    expect(out!.split("\n").length).toBeLessThanOrEqual(6);
  });
});

describe("deriveAlertTokenContext", () => {
  const WSOL = "So11111111111111111111111111111111111111112";
  const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const TOKEN = "9hDgsB43KGcB8Dmq5w2YLFdLsdLGzFvtmuRd9dhH84";

  it("labels a SOL -> token trade as BUY (same as the dashboard TYPE column)", () => {
    const ctx = deriveAlertTokenContext([
      { mint: WSOL, amountDelta: "-5000000000", decimals: 9, uiAmountDelta: -5 },
      { mint: TOKEN, amountDelta: "54300000000000", decimals: 6, uiAmountDelta: 54_300_000 },
    ]);

    expect(ctx.tokenMint).toBe(TOKEN);
    expect(ctx.swapDirection).toBe("buy");
    expect(ctx.tokenAmountUi).toBe(54_300_000);
  });

  it("labels a token -> SOL trade as SELL", () => {
    const ctx = deriveAlertTokenContext([
      { mint: TOKEN, amountDelta: "-188900000", decimals: 6, uiAmountDelta: -188_900 },
      { mint: WSOL, amountDelta: "722000000", decimals: 9, uiAmountDelta: 0.722 },
    ]);

    expect(ctx.swapDirection).toBe("sell");
    expect(ctx.tokenMint).toBe(TOKEN);
  });

  it("labels SOL <-> stablecoin trades as SWAP, never BUY/SELL", () => {
    const ctx = deriveAlertTokenContext([
      { mint: WSOL, amountDelta: "-10000000", decimals: 9, uiAmountDelta: -0.01 },
      { mint: USDC, amountDelta: "10000000", decimals: 6, uiAmountDelta: 10 },
    ]);

    expect(ctx.swapDirection).toBe("swap");
  });

  it("returns an empty context when the transaction moved no tokens", () => {
    expect(deriveAlertTokenContext([])).toEqual({
      tokenMint: null,
      tokenAmountUi: null,
      swapDirection: null,
      delta: null,
    });
  });
});

describe("buildTelegramAlertKeyboard", () => {
  it("generates tracking links, a copy button and the two quick-filter callbacks", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const wallet = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";
    const kb = buildTelegramAlertKeyboard({
      tokenMint: mint,
      signature: VALID_SIG,
      walletAddress: wallet,
    });

    expect(kb).toBeDefined();
    expect(kb?.inline_keyboard.length).toBe(3);

    expect(kb!.inline_keyboard[0]).toEqual([
      { text: "Solscan Tx", url: `https://solscan.io/tx/${VALID_SIG}` },
      {
        text: "DexScreener",
        url: `https://dexscreener.com/solana/${mint}`,
      },
      {
        text: "⚡ Fast Buy",
        url: `https://jup.ag/swap/SOL-${mint}`,
      },
    ]);
    expect(kb!.inline_keyboard[1]).toEqual([{ text: "📋 Copy CA", copy_text: { text: mint } }]);
    expect(kb!.inline_keyboard[2]).toEqual([
      { text: "🔕 Mute Token 24h", callback_data: `mute:${mint}` },
      { text: "💵 Min $500+", callback_data: `min:500:${wallet}` },
    ]);
    expect(JSON.stringify(kb)).not.toContain("Inspect Forensics");
  });

  it("still offers a copy button for native WSOL or an absent signature", () => {
    const mint = "So11111111111111111111111111111111111111112";
    const kb = buildTelegramAlertKeyboard({
      tokenMint: mint,
      signature: VALID_SIG,
    });

    expect(kb).toBeDefined();
    expect(kb!.inline_keyboard[0]).toEqual([
      {
        text: "Solscan Tx",
        url: `https://solscan.io/tx/${VALID_SIG}`,
      },
    ]);
    expect(kb!.inline_keyboard[1]).toEqual([{ text: "📋 Copy CA", copy_text: { text: mint } }]);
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

  it("includes the SOL leg of the swap when sol_delta_lamports is provided", () => {
    const out = formatTelegramAlert({
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      swap_direction: "buy",
      sol_delta_lamports: "-1500000000",
    });

    expect(out).toContain("🟢 BUY");
    expect(out).toContain("1.5 SOL");
    // The direction is carried by the BUY/SELL label, not a signed delta.
    expect(out).not.toContain("-1.5 SOL");
  });

  it("escalates a $1,000+ buy to the whale headline", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const base: FormattableActivity = {
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      token_mint: mint,
      token_symbol: "BONK",
      swap_direction: "buy",
      token_amount_ui: 1_000,
    };

    expect(formatTelegramAlert({ ...base, value_usd: 999 })).toContain("🟢 BUY");
    expect(formatTelegramAlert({ ...base, value_usd: 1_000 })).toContain("🐳 WHALE BUY");
  });

  it("builds a compact DCA addendum for the edit path", () => {
    const addendum = formatTelegramAlertAddendum({
      signature: VALID_SIG,
      status: "success",
      classification: "swap",
      token_mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
      token_symbol: "BONK",
      swap_direction: "buy",
      token_amount_ui: 500,
      value_usd: 120,
      block_time: "2026-11-29T12:00:00.000Z",
      token_deltas: [
        {
          mint: "So11111111111111111111111111111111111111112",
          uiAmountDelta: -0.5,
          amountDelta: "-500000000",
        },
      ],
    });

    expect(addendum).toContain("➕");
    expect(addendum).toContain("0.5 SOL");
    expect(addendum).toContain("≈$120");
    expect(addendum).toContain("BONK");
  });
});
