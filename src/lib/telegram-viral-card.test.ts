import { describe, expect, it } from "vitest";
import {
  buildTelegramAlertKeyboard,
  formatTelegramAlert,
  formatTelegramWatermark,
  formatTokenSafetyLine,
  type FormattableActivity,
} from "./telegram-alert";
import { formatPureSwapTelegramAlert, type GroupedSwapAlert } from "./quicknode-stream.server";

const VALID_SIG =
  "5VERv8NMvzbJMEdV8xnrLkEaWR42zErnGpnLzQqBQEdF7n1gW4wY4gCkaXq6BfWjW1x6qJtC8w1y4XvVz1W2a3b";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // BONK
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

function activity(overrides: Partial<FormattableActivity> = {}): FormattableActivity {
  return {
    signature: VALID_SIG,
    status: "success",
    classification: "swap",
    token_mint: MINT,
    token_symbol: "BONK",
    swap_direction: "buy",
    wallet_address: WALLET,
    ...overrides,
  };
}

function groupedSwap(overrides: Partial<GroupedSwapAlert> = {}): GroupedSwapAlert {
  return {
    walletId: "wallet-1",
    userId: "user-1",
    walletAddress: WALLET,
    walletLabel: "Alpha",
    side: "BUY",
    quoteAsset: "SOL",
    totalQuoteDelta: -0.5,
    tokenMint: MINT,
    totalTokenDelta: 1000,
    tokenDecimals: 6,
    dexName: "Jupiter v6",
    txCount: 1,
    signatures: [VALID_SIG],
    latestSignature: VALID_SIG,
    ...overrides,
  };
}

describe("viral watermark", () => {
  it("closes every plain-text alert with the bot handle and domain", () => {
    const out = formatTelegramAlert(activity());
    expect(out?.endsWith("🛰 Powered by @CADELYTbot | cadelyt.com")).toBe(true);
    expect(out?.split("\n").at(-1)).toBe(formatTelegramWatermark(null));
  });

  it("uses the configured bot handle and rejects malformed ones", () => {
    expect(formatTelegramWatermark("cadelyt_bot")).toBe("🛰 Powered by @cadelyt_bot | cadelyt.com");
    expect(formatTelegramWatermark("bad handle")).toContain("@CADELYTbot");
    expect(formatTelegramWatermark("@CADELYTbot")).toBe("🛰 Powered by @CADELYTbot | cadelyt.com");
  });

  it("keeps the watermark when the body is truncated", () => {
    const out = formatTelegramAlert(activity({ wallet_label: "x".repeat(400) }), {
      maxMessageLength: 200,
    });
    expect(out?.length).toBeLessThanOrEqual(200);
    expect(out?.endsWith("🛰 Powered by @CADELYTbot | cadelyt.com")).toBe(true);
  });

  it("closes the HTML swap alert with the same watermark", () => {
    const out = formatPureSwapTelegramAlert(groupedSwap(), null, { botUsername: "cadelyt_bot" });
    expect(out.split("\n").at(-1)).toBe("🛰 Powered by @cadelyt_bot | cadelyt.com");
  });
});

describe("confluence card headline", () => {
  const confluence = { walletCount: 2, windowSeconds: 3600, spreadSeconds: 12, listSize: null };

  it("leads a BUY alert with the shareable card headline", () => {
    const out = formatTelegramAlert(activity({ confluence }));
    const lines = out?.split("\n") ?? [];
    expect(lines[0]).toBe("🔥 CONFLUENCE ALERT (2 Wallets) | CADELYT");
    // The card head replaces, rather than duplicates, the generic header.
    expect(out).not.toContain("🔔 CADELYT Alert");
    expect(out).toContain("🔥 2 tracked wallets bought in 12s");
  });

  it("never lets a SELL claim confluence", () => {
    const out = formatTelegramAlert(activity({ swap_direction: "sell", confluence }));
    expect(out).not.toContain("CONFLUENCE ALERT");
    expect(out?.startsWith("🔔 CADELYT Alert")).toBe(true);
  });

  it("leads the live-stream alert with the same headline", () => {
    const out = formatPureSwapTelegramAlert(groupedSwap(), null, { confluence });
    const lines = out.split("\n");
    expect(lines[0]).toBe("🔥 CONFLUENCE ALERT (2 Wallets) | CADELYT");
    expect(lines[1]).toContain("BUY SWAP");
  });

  it("does not invent confluence below the two-wallet threshold", () => {
    const out = formatTelegramAlert(activity({ confluence: { ...confluence, walletCount: 1 } }));
    expect(out).not.toContain("CONFLUENCE ALERT");
  });
});

describe("verified safety line", () => {
  it("prints only revoked authorities", () => {
    expect(
      formatTokenSafetyLine({ mintAuthorityDisabled: true, freezeAuthorityDisabled: true }),
    ).toBe("🛡 Safety: ✅ No Mint | ✅ No Freeze");
  });

  it("warns when an authority is still active", () => {
    const line = formatTokenSafetyLine({
      mintAuthorityDisabled: false,
      freezeAuthorityDisabled: true,
    });
    expect(line).toContain("⚠️ Mintable");
    expect(line).toContain("✅ No Freeze");
  });

  it("never claims safety it did not verify", () => {
    expect(formatTokenSafetyLine(null)).toBeNull();
    expect(formatTokenSafetyLine({})).toBeNull();
    // A Freeze-only reading must not invent a mint verdict.
    expect(formatTokenSafetyLine({ freezeAuthorityDisabled: true })).toBe("🛡 Safety: ✅ No Freeze");
  });

  it("adds the line to the alert card only when data exists", () => {
    const withSafety = formatTelegramAlert(
      activity({ token_safety: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true } }),
    );
    expect(withSafety).toContain("🛡 Safety: ✅ No Mint | ✅ No Freeze");

    const without = formatTelegramAlert(activity());
    expect(without).not.toContain("🛡 Safety:");
  });

  it("renders the same line in the live-stream HTML card", () => {
    const out = formatPureSwapTelegramAlert(groupedSwap(), null, {
      tokenSafety: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true },
    });
    expect(out).toContain("🛡 Safety: ✅ No Mint | ✅ No Freeze");
  });
});

describe("alert keyboard trade link", () => {
  it("keeps forensic links and copy only (no one-tap swap)", () => {
    const kb = buildTelegramAlertKeyboard({ tokenMint: MINT, signature: VALID_SIG });
    expect(kb?.inline_keyboard[0]).toEqual([
      { text: "Solscan Tx", url: `https://solscan.io/tx/${VALID_SIG}` },
      { text: "DexScreener", url: `https://dexscreener.com/solana/${MINT}` },
    ]);
    expect(JSON.stringify(kb)).not.toContain("jup.ag");
    expect(JSON.stringify(kb)).not.toContain("Fast Buy");
  });

  it("never links a quote asset as a trade target", () => {
    const kb = buildTelegramAlertKeyboard({
      tokenMint: "So11111111111111111111111111111111111111112",
    });
    expect(JSON.stringify(kb)).not.toContain("jup.ag");
  });
});
