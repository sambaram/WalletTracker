const LAMPORTS_DECIMALS = 9;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Parses an integer numeric input into a BigInt.
 * Accepts bigint, signed decimal integer strings, or SAFE integer numbers.
 * Returns null for floats, NaN, Infinity, unsafe numbers, or malformed strings.
 *
 * Numbers outside Number.MAX_SAFE_INTEGER may already be rounded approximations
 * of a raw u64 (JSON.parse has no 64-bit integer type). Converting them would
 * fabricate precision, so such values are treated as unavailable instead.
 */
export function parseIntegerBigInt(
  value: bigint | string | number | null | undefined,
): bigint | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      return null;
    }
    return BigInt(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) return null;
    try {
      return BigInt(trimmed);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Formats a raw integer amount into an exact decimal string using pure BigInt
 * arithmetic without IEEE-754 floating-point precision loss.
 */
export function formatDecimalBigInt(
  raw: bigint,
  decimals: number,
  options: { trimTrailingZeros?: boolean; signedPositive?: boolean } = {},
): string | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    return null;
  }

  const trimTrailingZeros = options.trimTrailingZeros ?? true;
  const signedPositive = options.signedPositive ?? false;

  if (raw === 0n) {
    if (decimals === 0 || trimTrailingZeros) return "0";
    return `0.${"0".repeat(decimals)}`;
  }

  const isNegative = raw < 0n;
  const abs = isNegative ? -raw : raw;
  const signPrefix = isNegative ? "-" : signedPositive ? "+" : "";

  if (decimals === 0) {
    return `${signPrefix}${abs.toString()}`;
  }

  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  const remainder = abs % scale;
  let frac = remainder.toString().padStart(decimals, "0");

  if (trimTrailingZeros) {
    frac = frac.replace(/0+$/, "");
  }

  return frac.length > 0
    ? `${signPrefix}${whole.toString()}.${frac}`
    : `${signPrefix}${whole.toString()}`;
}

/**
 * Formats a signed native SOL balance delta (in lamports) using integer-safe
 * BigInt arithmetic. Positive deltas are prefixed with `+`, negative with `-`,
 * and zero renders as `0 SOL`. Returns `null` when unavailable.
 */
export function formatSignedLamportsToSol(
  lamports: bigint | string | number | null | undefined,
): string | null {
  const raw = parseIntegerBigInt(lamports);
  if (raw === null) return null;
  const formatted = formatDecimalBigInt(raw, LAMPORTS_DECIMALS, {
    trimTrailingZeros: true,
    signedPositive: true,
  });
  return formatted === null ? null : `${formatted} SOL`;
}

/**
 * Formats a raw integer token balance delta using pure BigInt arithmetic and
 * token decimals. Immune to null RPC `uiAmount` and IEEE-754 float precision loss.
 */
export function formatTokenRawDelta(
  amountDelta: bigint | string | null | undefined,
  decimals: number | null | undefined,
): string | null {
  if (decimals === null || decimals === undefined) return null;
  const raw = parseIntegerBigInt(amountDelta);
  if (raw === null) return null;
  return formatDecimalBigInt(raw, decimals, {
    trimTrailingZeros: true,
    signedPositive: true,
  });
}

/**
 * Converts a raw BigInt token delta and decimals into an exact JS number ONLY
 * when representable without precision loss; otherwise returns null so UI and
 * callers rely on BigInt string formatting (`formatTokenRawDelta`).
 */
export function rawBigIntToSafeNumber(raw: bigint, decimals: number): number | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    return null;
  }
  const abs = raw < 0n ? -raw : raw;
  if (abs > MAX_SAFE_BIGINT) {
    return null;
  }
  const str = formatDecimalBigInt(raw, decimals, {
    trimTrailingZeros: true,
    signedPositive: false,
  });
  if (str === null) return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

export function resolveTokenDeltaView(delta: {
  amountDelta: string;
  decimals: number;
  uiAmountDelta: number | null;
}): {
  formatted: string;
  isPositive: boolean;
  isNegative: boolean;
} {
  const raw = parseIntegerBigInt(delta.amountDelta);
  const isPositive =
    raw !== null ? raw > 0n : delta.uiAmountDelta !== null && delta.uiAmountDelta > 0;
  const isNegative =
    raw !== null ? raw < 0n : delta.uiAmountDelta !== null && delta.uiAmountDelta < 0;

  const bigIntFormatted = formatTokenRawDelta(delta.amountDelta, delta.decimals);
  if (bigIntFormatted !== null) {
    return { formatted: bigIntFormatted, isPositive, isNegative };
  }

  if (delta.uiAmountDelta !== null && Number.isFinite(delta.uiAmountDelta)) {
    return {
      formatted: `${delta.uiAmountDelta > 0 ? "+" : ""}${delta.uiAmountDelta}`,
      isPositive: delta.uiAmountDelta > 0,
      isNegative: delta.uiAmountDelta < 0,
    };
  }

  // Neither exact raw formatting nor a usable UI amount exists. Never render a
  // malformed raw integer as if it were a human-readable balance.
  return {
    formatted: "Unavailable",
    isPositive: false,
    isNegative: false,
  };
}

export function resolveSolDeltaLamports(row: {
  sol_delta_lamports?: string | null;
  intelligence?: {
    sol_delta_lamports?: string | null;
    wallet?: { sol_delta_lamports?: string | null } | null;
  } | null;
}): string | null {
  return (
    row.sol_delta_lamports ??
    row.intelligence?.sol_delta_lamports ??
    row.intelligence?.wallet?.sol_delta_lamports ??
    null
  );
}

export function describeSolDeltaSemantics(row: {
  involvement?: string | null;
  is_fee_payer?: boolean | null;
}): string {
  if (row.involvement === "UNKNOWN") {
    return "Wallet role and SOL movement unavailable — transaction metadata could not be resolved.";
  }
  if (row.involvement === "OBSERVED_ONLY") {
    return "Observed-only involvement — wallet did not initiate this transaction or pay network fees.";
  }
  if (row.is_fee_payer === true) {
    return "Excludes wallet network fee paid by fee payer (fee reported separately).";
  }
  if (row.is_fee_payer === false) {
    return "Wallet was not fee payer; network transaction fee paid by another account.";
  }
  return "Wallet SOL movement excluding wallet network fee when applicable.";
}

export function formatClassificationLabel(classification: string | null | undefined): string {
  if (classification === "transfer") return "Transfer";
  if (classification === "swap") return "Swap";
  if (classification === "other") return "Other";
  if (classification === "unknown") return "Unknown";
  return "Unclassified";
}
