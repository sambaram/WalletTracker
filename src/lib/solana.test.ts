import { describe, expect, it } from "vitest";
import {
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

