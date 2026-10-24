import { describe, expect, it } from "vitest";
import { isValidSolanaAddress } from "./solana";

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
