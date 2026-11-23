import { describe, expect, it } from "vitest";
import {
  buildStructuredBuyKeyboard,
  deriveBuyVolumeLamports,
  formatStructuredBuyAlert,
  WHALE_BUY_MIN_LAMPORTS,
} from "@/lib/telegram-alert.server";

const VALID_SIG =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc";
const TOKEN_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WALLET = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";

describe("formatStructuredBuyAlert", () => {
  it("renders the Sprint-2 whale header, wallet, token and exact SOL volume as HTML", () => {
    const message = formatStructuredBuyAlert({
      signature: VALID_SIG,
      walletAddress: WALLET,
      walletLabel: "Decu",
      tokenMint: TOKEN_MINT,
      tokenSymbol: "BONK",
      solDeltaLamports: "-25500000000",
    });

    expect(message).not.toBeNull();
    expect(message).toContain("⚡️ <b>WHALE BUY DETECTED</b>");
    expect(message).toContain("<b>Wallet:</b> Decu (4vw5…9Ud9)");
    expect(message).toContain(`<b>Token:</b> ${TOKEN_MINT} (BONK)`);
    expect(message).toContain("<b>Bought:</b> 25.5 SOL");
    expect(message).toContain(`<b>Signature:</b> ${VALID_SIG}`);
    // No verified price source was supplied: never invent a USD figure.
    expect(message).not.toContain("$");
  });

  it("renders USD value and venue only when a verified caller supplies them", () => {
    const message = formatStructuredBuyAlert({
      signature: VALID_SIG,
      walletAddress: WALLET,
      tokenMint: TOKEN_MINT,
      solDeltaLamports: "-25500000000",
      usdValue: 5100,
      venue: "Raydium",
    });

    expect(message).toContain("<b>Bought:</b> 25.5 SOL ($5,100) on Raydium");
  });

  it("does not label a sub-threshold buy as a whale", () => {
    expect(WHALE_BUY_MIN_LAMPORTS).toBe(5_000_000_000n);
    const message = formatStructuredBuyAlert({
      signature: VALID_SIG,
      walletAddress: WALLET,
      tokenMint: TOKEN_MINT,
      solDeltaLamports: "-500000000", // 0.5 SOL
    });

    expect(message).toContain("⚡️ <b>BUY DETECTED</b>");
    expect(message).not.toContain("WHALE");
    expect(message).toContain("<b>Bought:</b> 0.5 SOL");
  });

  it("escapes hostile labels, symbols and venue names instead of injecting HTML", () => {
    const message = formatStructuredBuyAlert({
      signature: VALID_SIG,
      walletAddress: WALLET,
      walletLabel: "<b>pwn</b> & co",
      tokenMint: TOKEN_MINT,
      tokenSymbol: "<script>alert(1)</script>",
      solDeltaLamports: "-25500000000",
      venue: "<i>EvilVenue</i>",
    });

    expect(message).not.toContain("<script>");
    expect(message).not.toContain("<i>EvilVenue</i>");
    expect(message).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(message).toContain("&lt;b&gt;pwn&lt;/b&gt; &amp; co");
  });

  it("returns null when the signature or traded mint is not established", () => {
    expect(
      formatStructuredBuyAlert({
        signature: "not-a-signature",
        tokenMint: TOKEN_MINT,
        solDeltaLamports: "-1000000000",
      }),
    ).toBeNull();
    expect(
      formatStructuredBuyAlert({
        signature: VALID_SIG,
        tokenMint: "not-a-mint",
        solDeltaLamports: "-1000000000",
      }),
    ).toBeNull();
  });

  it("derives volume only from a strictly negative wallet delta", () => {
    expect(deriveBuyVolumeLamports("-25500000000")).toBe(25_500_000_000n);
    expect(deriveBuyVolumeLamports("0")).toBeNull();
    expect(deriveBuyVolumeLamports("1000")).toBeNull();
    expect(deriveBuyVolumeLamports(null)).toBeNull();
    expect(deriveBuyVolumeLamports("garbage")).toBeNull();
  });
});

describe("buildStructuredBuyKeyboard", () => {
  it("builds the 0.5 / 1.0 / 2.0 SOL snipe row, Forensics Drawer link, and discovery row", () => {
    const keyboard = buildStructuredBuyKeyboard({
      tokenMint: TOKEN_MINT,
      signature: VALID_SIG,
      walletAddress: WALLET,
    });

    expect(keyboard).toBeDefined();
    expect(keyboard?.inline_keyboard[0]).toEqual([
      { text: "⚡ Snipe 0.5 SOL", callback_data: `snipe:${TOKEN_MINT}:0.5` },
      { text: "⚡ Snipe 1.0 SOL", callback_data: `snipe:${TOKEN_MINT}:1.0` },
      { text: "⚡ Snipe 2.0 SOL", callback_data: `snipe:${TOKEN_MINT}:2.0` },
    ]);
    expect(keyboard?.inline_keyboard[1]?.[0]?.text).toBe("🔍 Forensics Drawer");
    expect(keyboard?.inline_keyboard[1]?.[0]?.url).toContain("https://cadelyt.com/dashboard");
    expect(keyboard?.inline_keyboard[1]?.[0]?.url).toContain(`wallet=${WALLET}`);
    expect(keyboard?.inline_keyboard[1]?.[0]?.url).toContain("signature=");
    expect(keyboard?.inline_keyboard[2]?.map((button) => button.text)).toEqual([
      "📊 DexScreener",
      "🔍 Solscan",
    ]);
  });

  it("returns undefined for native WSOL or an unverified mint so callers fall back", () => {
    expect(
      buildStructuredBuyKeyboard({
        tokenMint: "So11111111111111111111111111111111111111112",
        signature: VALID_SIG,
      }),
    ).toBeUndefined();
    expect(
      buildStructuredBuyKeyboard({ tokenMint: "invalid", signature: VALID_SIG }),
    ).toBeUndefined();
  });

  it("keeps callback_data within Telegram's 64-byte limit", () => {
    const keyboard = buildStructuredBuyKeyboard({
      tokenMint: TOKEN_MINT,
      signature: VALID_SIG,
      walletAddress: WALLET,
    });
    for (const row of keyboard?.inline_keyboard ?? []) {
      for (const button of row) {
        if (button.callback_data) {
          expect(Buffer.byteLength(button.callback_data, "utf8")).toBeLessThanOrEqual(64);
        }
      }
    }
  });
});
