/**
 * Referral fee accounting used by the dashboard and settlement tests.
 *
 * Execution routing and transaction construction are intentionally not
 * exported here. Telegram alerts are tracking/forensics surfaces and must not
 * expose wallet-signing or swap-route actions.
 */

export const CADELYT_TREASURY_WALLET = "5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz";
export const PLATFORM_FEE_BPS = 100;
export const REFERRER_FEE_SHARE_PERCENT = 35;

const U64_MAX = 18_446_744_073_709_551_615n;

/**
 * Calculates the two-tier referral fee split for collected platform volume.
 *
 * Fail-closed: non-integer, unsafe, negative, or out-of-range volumes throw
 * rather than producing a rounded or negative credit.
 */
export function calculateReferralSplit(tradeVolumeLamports: number | bigint): {
  volumeLamports: bigint;
  platformFeeLamports: bigint;
  referrerShareLamports: bigint;
  treasuryShareLamports: bigint;
} {
  let volume: bigint;
  if (typeof tradeVolumeLamports === "bigint") {
    if (tradeVolumeLamports < 0n || tradeVolumeLamports > U64_MAX) {
      throw new RangeError("Trade volume must be within the unsigned u64 range");
    }
    volume = tradeVolumeLamports;
  } else if (
    typeof tradeVolumeLamports === "number" &&
    Number.isSafeInteger(tradeVolumeLamports) &&
    tradeVolumeLamports >= 0
  ) {
    volume = BigInt(tradeVolumeLamports);
  } else {
    throw new RangeError("Trade volume must be a non-negative safe integer or bigint");
  }

  const platformFee = (volume * BigInt(PLATFORM_FEE_BPS)) / 10_000n;
  const referrerShare = (platformFee * BigInt(REFERRER_FEE_SHARE_PERCENT)) / 100n;
  const treasuryShare = platformFee - referrerShare;

  return {
    volumeLamports: volume,
    platformFeeLamports: platformFee,
    referrerShareLamports: referrerShare,
    treasuryShareLamports: treasuryShare,
  };
}
