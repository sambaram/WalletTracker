import { describe, expect, it } from "vitest";
import {
  CADELYT_TREASURY_WALLET,
  PLATFORM_FEE_BPS,
  REFERRER_FEE_SHARE_PERCENT,
  calculateReferralSplit,
} from "./jupiter-swap.server";

describe("referral fee accounting", () => {
  it("keeps the public referral constants stable", () => {
    expect(CADELYT_TREASURY_WALLET).toBe("5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz");
    expect(PLATFORM_FEE_BPS).toBe(100);
    expect(REFERRER_FEE_SHARE_PERCENT).toBe(35);
  });

  it("splits the 1% platform fee into exact referrer and treasury shares", () => {
    expect(calculateReferralSplit(100_000_000_000)).toEqual({
      volumeLamports: 100_000_000_000n,
      platformFeeLamports: 1_000_000_000n,
      referrerShareLamports: 350_000_000n,
      treasuryShareLamports: 650_000_000n,
    });
  });

  it("supports exact bigint volumes without float rounding", () => {
    const split = calculateReferralSplit(18_446_744_073_709_551_615n);
    expect(split.volumeLamports).toBe(18_446_744_073_709_551_615n);
    expect(split.referrerShareLamports + split.treasuryShareLamports).toBe(
      split.platformFeeLamports,
    );
  });

  it("fails closed for negative, fractional, unsafe, and out-of-range volumes", () => {
    for (const volume of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, -1n, 18_446_744_073_709_551_616n]) {
      expect(() => calculateReferralSplit(volume)).toThrow(RangeError);
    }
  });
});
