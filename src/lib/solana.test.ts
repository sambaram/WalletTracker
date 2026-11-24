import { describe, expect, it } from "vitest";
import {
  base58Decode,
  isValidSolanaAddress,
  formatLamportsToSol,
  shortAddress,
  explorerAccountUrl,
  explorerTxUrl,
} from "./solana";

describe("isValidSolanaAddress", () => {
  it("accepts a real 32-byte address", () => {
    expect(isValidSolanaAddress("So11111111111111111111111111111111111111112")).toBe(true);
    expect(isValidSolanaAddress("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM")).toBe(true);
  });
  it("rejects invalid characters and wrong lengths", () => {
    expect(isValidSolanaAddress("0OIl1111111111111111111111111111111")).toBe(false);
    expect(isValidSolanaAddress("abc")).toBe(false);
    expect(isValidSolanaAddress("0x742d35Cc6634C0532925a3b844Bc454e4438f44e")).toBe(false);
  });

  it("accepts legitimate addresses with leading zero bytes (the all-ones System Program id)", () => {
    // 32 leading `1` characters are 32 zero bytes, not 33.
    expect(base58Decode("11111111111111111111111111111111")).toEqual(new Uint8Array(32));
    expect(isValidSolanaAddress("11111111111111111111111111111111")).toBe(true);
    // A leading zero byte followed by real data is still a valid 32-byte key.
    expect(base58Decode("11111111111111111111111111111112")?.length).toBe(32);
    expect(isValidSolanaAddress("11111111111111111111111111111112")).toBe(true);
    // Leading-`1` vectors decode to exactly their zero-byte prefix.
    expect(Array.from(base58Decode("1")!)).toEqual([0]);
    expect(Array.from(base58Decode("11")!)).toEqual([0, 0]);
    expect(Array.from(base58Decode("12")!)).toEqual([0, 1]);
  });

  it("fails closed for every hostile wallet-address search input", () => {
    const hostileInputs = [
      "",
      "   ",
      "1".repeat(500),
      "a".repeat(500),
      "abc",
      "0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl",
      "0x742d35Cc6634C0532925a3b844Bc454e4438f44e",
      "'; DROP TABLE tracked_wallets; --",
      "11111111111111111111111111111111; DROP TABLE users",
      '<script>alert("xss")</script>',
      "javascript:alert(1)",
      "＄ｗａｌｌｅｔ１２３４５６７８９０",
      "🙈".repeat(40),
      "11111111111111111111111111111111\u0000",
      "1111111111111111111111111111111", // 31 characters: too short
      "1".repeat(33), // 33 zero bytes: too long
      "z".repeat(45), // 45 characters: above the base58 shape limit
    ];

    for (const input of hostileInputs) {
      expect(() => isValidSolanaAddress(input)).not.toThrow();
      expect(isValidSolanaAddress(input)).toBe(false);
    }
  });
});

describe("formatLamportsToSol", () => {
  it("formats exact 50,000,000 lamports as 0.050 SOL without floating-point math", () => {
    expect(formatLamportsToSol(50_000_000n)).toBe("0.050");
    expect(formatLamportsToSol("50000000")).toBe("0.050");
    expect(formatLamportsToSol(50_000_000)).toBe("0.050");
  });

  it("formats 1 SOL correctly", () => {
    expect(formatLamportsToSol(1_000_000_000n)).toBe("1.000");
  });

  it("formats zero lamports", () => {
    expect(formatLamportsToSol(0n)).toBe("0.000");
  });

  it("preserves high precision decimals", () => {
    expect(formatLamportsToSol(500_000n)).toBe("0.0005");
    expect(formatLamportsToSol(123_456_789n)).toBe("0.123456789");
  });

  it("handles invalid or non-numeric input safely", () => {
    expect(formatLamportsToSol("abc")).toBe("0.000");
  });
});

describe("shortAddress and explorer URLs", () => {
  it("shortens addresses cleanly", () => {
    expect(shortAddress("A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw", 4)).toBe("A3Bd…rKUw");
  });

  it("generates correct explorer URLs", () => {
    expect(explorerAccountUrl("A3Bd")).toBe("https://solscan.io/account/A3Bd");
    expect(explorerTxUrl("sig123")).toBe("https://solscan.io/tx/sig123");
  });
});
