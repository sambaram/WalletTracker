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

/**
 * Formats an ISO date string into a relative countdown (e.g. 5s ago, 2m ago, 1h ago).
 * Crucial for real-time trader telemetry.
 */
export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "Time unavailable";
  const d = new Date(iso);
  const time = d.getTime();
  if (Number.isNaN(time)) return "Time unavailable";
  const now = Date.now();
  const diffMs = now - time;
  if (diffMs < 5000) return "just now";
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h ago`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return d.toLocaleDateString();
}

const QUOTE_MINTS = new Set([
  "So11111111111111111111111111111111111111112", // Wrapped SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

function isQuoteAsset(mint?: string | null, symbol?: string | null): boolean {
  if (mint && QUOTE_MINTS.has(mint)) return true;
  if (symbol && (symbol === "SOL" || symbol === "WSOL" || symbol === "USDC" || symbol === "USDT"))
    return true;
  return false;
}

export interface ActivityActionDetail {
  action: "BUY" | "SELL" | "SWAP" | "TRANSFER";
  actionColor: "emerald" | "rose" | "sky" | "zinc";
  tokenSymbol: string;
  tokenName?: string | null | undefined;
  tokenLogo?: string | null | undefined;
  tokenMint?: string | undefined;
  summary: string;
  flow?: string | undefined;
  valueUsd: number | null;
  valueSol: string | null;
  tokenAmountFormatted?: string | undefined;
}

/**
 * Resolves high-signal trading action (BUY, SELL, SEND, RECEIVE, EXEC) and net value (USD / SOL)
 * from on-chain activity row and security intelligence.
 */
export function resolveActivityAction(
  row: {
    classification?: string | null;
    involvement?: string | null;
    sol_delta_lamports?: string | null;
    status?: string | null;
    token_deltas?: Array<{
      mint: string;
      amountDelta: string;
      decimals: number;
      uiAmountDelta: number | null;
    }>;
    intelligence?: any;
  },
  tokenMap: Record<
    string,
    {
      symbol?: string | null | undefined;
      name?: string | null | undefined;
      logoUrl?: string | null | undefined;
      priceUsd?: number | null | undefined;
    }
  > = {},
  solPriceUsd?: number | null,
): ActivityActionDetail {
  const solDeltaLamports = resolveSolDeltaLamports(row);
  const solDeltaRaw = parseIntegerBigInt(solDeltaLamports);
  const solDeltaSol = solDeltaRaw !== null ? Number(solDeltaRaw) / 1e9 : null;
  const absSol = solDeltaSol !== null ? Math.abs(solDeltaSol) : 0;
  const solFormatted =
    absSol > 0
      ? `${absSol < 0.001 ? absSol.toFixed(4) : absSol < 1 ? absSol.toFixed(3) : absSol.toFixed(2)} SOL`
      : null;

  const deltas = row.token_deltas ?? [];
  const analyzedDeltas = deltas.map((d) => {
    const view = resolveTokenDeltaView(d);
    const meta = tokenMap[d.mint];
    const symbol = meta?.symbol || (d.mint ? `${d.mint.slice(0, 4)}…${d.mint.slice(-4)}` : "SPL");
    const name = meta?.name;
    const logoUrl = meta?.logoUrl ?? null;
    const priceUsd = meta?.priceUsd ?? null;
    const absUi =
      d.uiAmountDelta !== null
        ? Math.abs(d.uiAmountDelta)
        : Math.abs(Number(d.amountDelta || "0") / 10 ** (d.decimals || 0));
    const formattedAmount =
      absUi >= 1_000_000
        ? `${(absUi / 1_000_000).toFixed(2)}M`
        : absUi >= 1_000
          ? `${(absUi / 1_000).toFixed(1)}k`
          : absUi > 0 && absUi < 0.01
            ? absUi.toFixed(4)
            : absUi.toLocaleString(undefined, { maximumFractionDigits: 2 });

    return {
      mint: d.mint,
      view,
      meta,
      symbol,
      name,
      logoUrl,
      priceUsd,
      absUi,
      formattedAmount,
      isPositive: view.isPositive,
      isNegative: view.isNegative,
    };
  });

  const positiveDelta = analyzedDeltas.find((d) => d.isPositive);
  const negativeDelta = analyzedDeltas.find((d) => d.isNegative);

  // 1. SWAP CLASSIFICATION (or implied swap via opposing SOL and token deltas)
  const isExplicitSwap = row.classification === "swap";
  const isImpliedSwap =
    (solDeltaRaw !== null && solDeltaRaw < 0n && Boolean(positiveDelta)) ||
    (solDeltaRaw !== null && solDeltaRaw > 0n && Boolean(negativeDelta)) ||
    (Boolean(positiveDelta) && Boolean(negativeDelta));

  if (isExplicitSwap || isImpliedSwap) {
    const isSolQuote = solDeltaRaw !== null && solDeltaRaw !== 0n;
    const isPositiveQuote = positiveDelta
      ? isQuoteAsset(positiveDelta.mint, positiveDelta.symbol)
      : false;
    const isNegativeQuote = negativeDelta
      ? isQuoteAsset(negativeDelta.mint, negativeDelta.symbol)
      : false;

    // A. SOL <-> Stablecoin / Quote Token swap (e.g. SOL <-> USDC or SOL <-> USDT) => Pure SWAP!
    if (
      isSolQuote &&
      (isPositiveQuote || isNegativeQuote) &&
      !analyzedDeltas.some((d) => !isQuoteAsset(d.mint, d.symbol))
    ) {
      const quoteDelta = (isPositiveQuote ? positiveDelta : negativeDelta)!;
      const isSolToQuote = solDeltaRaw! < 0n; // Sol spent, quote token gained
      const flow = isSolToQuote
        ? `${solFormatted ? `${solFormatted} → ` : ""}${quoteDelta.formattedAmount} $${quoteDelta.symbol}`
        : `${quoteDelta.formattedAmount} $${quoteDelta.symbol}${solFormatted ? ` → ${solFormatted}` : ""}`;
      const valUsd =
        quoteDelta.priceUsd && quoteDelta.absUi > 0
          ? quoteDelta.absUi * quoteDelta.priceUsd
          : quoteDelta.symbol === "USDC" || quoteDelta.symbol === "USDT"
            ? quoteDelta.absUi
            : solPriceUsd && absSol > 0
              ? absSol * solPriceUsd
              : null;

      return {
        action: "SWAP",
        actionColor: "sky",
        tokenSymbol: quoteDelta.symbol,
        tokenName: quoteDelta.name,
        tokenLogo: quoteDelta.logoUrl,
        tokenMint: quoteDelta.mint,
        tokenAmountFormatted: quoteDelta.formattedAmount,
        summary: `SWAP ${flow}`,
        flow,
        valueUsd: valUsd,
        valueSol: solFormatted,
      };
    }

    // B. Quote-to-Quote Token swap (e.g. USDC <-> USDT, WSOL <-> USDC) => Pure SWAP!
    if (positiveDelta && negativeDelta && isPositiveQuote && isNegativeQuote) {
      const valUsd =
        positiveDelta.priceUsd && positiveDelta.absUi > 0
          ? positiveDelta.absUi * positiveDelta.priceUsd
          : negativeDelta.priceUsd && negativeDelta.absUi > 0
            ? negativeDelta.absUi * negativeDelta.priceUsd
            : positiveDelta.symbol === "USDC" || positiveDelta.symbol === "USDT"
              ? positiveDelta.absUi
              : null;

      const flow = `${negativeDelta.formattedAmount} $${negativeDelta.symbol} → ${positiveDelta.formattedAmount} $${positiveDelta.symbol}`;
      return {
        action: "SWAP",
        actionColor: "sky",
        tokenSymbol: positiveDelta.symbol,
        tokenName: positiveDelta.name,
        tokenLogo: positiveDelta.logoUrl,
        tokenMint: positiveDelta.mint,
        tokenAmountFormatted: positiveDelta.formattedAmount,
        summary: `SWAP ${flow}`,
        flow,
        valueUsd: valUsd,
        valueSol:
          negativeDelta.symbol === "SOL" || negativeDelta.symbol === "WSOL"
            ? `${negativeDelta.formattedAmount} SOL`
            : solFormatted,
      };
    }

    // C. Regular BUY: Spent SOL (or quote token), gained target speculative token
    if (solDeltaRaw !== null && solDeltaRaw < 0n && positiveDelta && !isPositiveQuote) {
      const valUsd =
        solPriceUsd && absSol > 0
          ? absSol * solPriceUsd
          : positiveDelta.priceUsd && positiveDelta.absUi > 0
            ? positiveDelta.absUi * positiveDelta.priceUsd
            : null;

      return {
        action: "BUY",
        actionColor: "emerald",
        tokenSymbol: positiveDelta.symbol,
        tokenName: positiveDelta.name,
        tokenLogo: positiveDelta.logoUrl,
        tokenMint: positiveDelta.mint,
        tokenAmountFormatted: positiveDelta.formattedAmount,
        summary: `BUY ${solFormatted ? `${solFormatted} → ` : ""}${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
        flow: `${solFormatted ? `${solFormatted} → ` : ""}${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
        valueUsd: valUsd,
        valueSol: solFormatted,
      };
    }

    // D. Regular SELL: Sold target speculative token, gained SOL (or quote token)
    if (solDeltaRaw !== null && solDeltaRaw > 0n && negativeDelta && !isNegativeQuote) {
      const valUsd =
        solPriceUsd && absSol > 0
          ? absSol * solPriceUsd
          : negativeDelta.priceUsd && negativeDelta.absUi > 0
            ? negativeDelta.absUi * negativeDelta.priceUsd
            : null;

      return {
        action: "SELL",
        actionColor: "rose",
        tokenSymbol: negativeDelta.symbol,
        tokenName: negativeDelta.name,
        tokenLogo: negativeDelta.logoUrl,
        tokenMint: negativeDelta.mint,
        tokenAmountFormatted: negativeDelta.formattedAmount,
        summary: `SELL ${negativeDelta.formattedAmount} $${negativeDelta.symbol}${solFormatted ? ` → ${solFormatted}` : ""}`,
        flow: `${negativeDelta.formattedAmount} $${negativeDelta.symbol}${solFormatted ? ` → ${solFormatted}` : ""}`,
        valueUsd: valUsd,
        valueSol: solFormatted,
      };
    }

    // E. Token to Token swap
    if (positiveDelta && negativeDelta) {
      if (isNegativeQuote && !isPositiveQuote) {
        // Spent quote asset (SOL/WSOL/USDC/USDT) to buy target token => BUY!
        const valUsd =
          positiveDelta.priceUsd && positiveDelta.absUi > 0
            ? positiveDelta.absUi * positiveDelta.priceUsd
            : negativeDelta.priceUsd && negativeDelta.absUi > 0
              ? negativeDelta.absUi * negativeDelta.priceUsd
              : (negativeDelta.symbol === "SOL" || negativeDelta.symbol === "WSOL") && solPriceUsd
                ? negativeDelta.absUi * solPriceUsd
                : null;

        return {
          action: "BUY",
          actionColor: "emerald",
          tokenSymbol: positiveDelta.symbol,
          tokenName: positiveDelta.name,
          tokenLogo: positiveDelta.logoUrl,
          tokenMint: positiveDelta.mint,
          tokenAmountFormatted: positiveDelta.formattedAmount,
          summary: `BUY ${negativeDelta.formattedAmount} $${negativeDelta.symbol} → ${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
          flow: `${negativeDelta.formattedAmount} $${negativeDelta.symbol} → ${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
          valueUsd: valUsd,
          valueSol:
            negativeDelta.symbol === "SOL" || negativeDelta.symbol === "WSOL"
              ? `${negativeDelta.formattedAmount} SOL`
              : solFormatted,
        };
      }

      if (isPositiveQuote && !isNegativeQuote) {
        // Sold target token to receive quote asset (SOL/WSOL/USDC/USDT) => SELL!
        const valUsd =
          negativeDelta.priceUsd && negativeDelta.absUi > 0
            ? negativeDelta.absUi * negativeDelta.priceUsd
            : positiveDelta.priceUsd && positiveDelta.absUi > 0
              ? positiveDelta.absUi * positiveDelta.priceUsd
              : (positiveDelta.symbol === "SOL" || positiveDelta.symbol === "WSOL") && solPriceUsd
                ? positiveDelta.absUi * solPriceUsd
                : null;

        return {
          action: "SELL",
          actionColor: "rose",
          tokenSymbol: negativeDelta.symbol,
          tokenName: negativeDelta.name,
          tokenLogo: negativeDelta.logoUrl,
          tokenMint: negativeDelta.mint,
          tokenAmountFormatted: negativeDelta.formattedAmount,
          summary: `SELL ${negativeDelta.formattedAmount} $${negativeDelta.symbol} → ${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
          flow: `${negativeDelta.formattedAmount} $${negativeDelta.symbol} → ${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
          valueUsd: valUsd,
          valueSol:
            positiveDelta.symbol === "SOL" || positiveDelta.symbol === "WSOL"
              ? `${positiveDelta.formattedAmount} SOL`
              : solFormatted,
        };
      }

      // Token to Token swap between two non-quote tokens (e.g. BONK -> WIF):
      // Trader swapped Token A for Token B => SWAP!
      const valUsd = positiveDelta.priceUsd
        ? positiveDelta.absUi * positiveDelta.priceUsd
        : negativeDelta.priceUsd
          ? negativeDelta.absUi * negativeDelta.priceUsd
          : null;

      return {
        action: "SWAP",
        actionColor: "sky",
        tokenSymbol: positiveDelta.symbol,
        tokenName: positiveDelta.name,
        tokenLogo: positiveDelta.logoUrl,
        tokenMint: positiveDelta.mint,
        tokenAmountFormatted: positiveDelta.formattedAmount,
        summary: `SWAP ${negativeDelta.formattedAmount} $${negativeDelta.symbol} → ${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
        flow: `${negativeDelta.formattedAmount} $${negativeDelta.symbol} → ${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
        valueUsd: valUsd,
        valueSol: solFormatted,
      };
    }

    // F. Fallback swap if single delta
    if (positiveDelta) {
      const isQuote = isQuoteAsset(positiveDelta.mint, positiveDelta.symbol);
      return {
        action: isQuote ? "SWAP" : "BUY",
        actionColor: isQuote ? "sky" : "emerald",
        tokenSymbol: positiveDelta.symbol,
        tokenName: positiveDelta.name,
        tokenLogo: positiveDelta.logoUrl,
        tokenMint: positiveDelta.mint,
        tokenAmountFormatted: positiveDelta.formattedAmount,
        summary: `${isQuote ? "SWAP " : ""}+${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
        flow: `+${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
        valueUsd:
          positiveDelta.priceUsd && positiveDelta.absUi > 0
            ? positiveDelta.absUi * positiveDelta.priceUsd
            : positiveDelta.symbol === "USDC" || positiveDelta.symbol === "USDT"
              ? positiveDelta.absUi
              : null,
        valueSol: solFormatted,
      };
    }

    if (negativeDelta) {
      const isQuote = isQuoteAsset(negativeDelta.mint, negativeDelta.symbol);
      return {
        action: isQuote ? "SWAP" : "SELL",
        actionColor: isQuote ? "sky" : "rose",
        tokenSymbol: negativeDelta.symbol,
        tokenName: negativeDelta.name,
        tokenLogo: negativeDelta.logoUrl,
        tokenMint: negativeDelta.mint,
        tokenAmountFormatted: negativeDelta.formattedAmount,
        summary: `${isQuote ? "SWAP " : ""}-${negativeDelta.formattedAmount} $${negativeDelta.symbol}`,
        flow: `-${negativeDelta.formattedAmount} $${negativeDelta.symbol}`,
        valueUsd:
          negativeDelta.priceUsd && negativeDelta.absUi > 0
            ? negativeDelta.absUi * negativeDelta.priceUsd
            : negativeDelta.symbol === "USDC" || negativeDelta.symbol === "USDT"
              ? negativeDelta.absUi
              : null,
        valueSol: solFormatted,
      };
    }

    // G. Fallback DEX swap with no token deltas detected => SWAP!
    return {
      action: "SWAP",
      actionColor: "sky",
      tokenSymbol: "DEX",
      summary: "Token Swap",
      flow: "Token Swap $DEX",
      valueUsd: solPriceUsd && absSol > 0 ? absSol * solPriceUsd : null,
      valueSol: solFormatted,
    };
  }

  // 2. TRANSFER CLASSIFICATION
  if (row.classification === "transfer") {
    if (positiveDelta) {
      return {
        action: "TRANSFER",
        actionColor: "zinc",
        tokenSymbol: positiveDelta.symbol,
        tokenName: positiveDelta.name,
        tokenLogo: positiveDelta.logoUrl,
        tokenMint: positiveDelta.mint,
        tokenAmountFormatted: positiveDelta.formattedAmount,
        summary: `Receive +${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
        flow: `+${positiveDelta.formattedAmount} $${positiveDelta.symbol}`,
        valueUsd: positiveDelta.priceUsd ? positiveDelta.absUi * positiveDelta.priceUsd : null,
        valueSol: solFormatted,
      };
    }

    if (negativeDelta) {
      return {
        action: "TRANSFER",
        actionColor: "zinc",
        tokenSymbol: negativeDelta.symbol,
        tokenName: negativeDelta.name,
        tokenLogo: negativeDelta.logoUrl,
        tokenMint: negativeDelta.mint,
        tokenAmountFormatted: negativeDelta.formattedAmount,
        summary: `Send -${negativeDelta.formattedAmount} $${negativeDelta.symbol}`,
        flow: `-${negativeDelta.formattedAmount} $${negativeDelta.symbol}`,
        valueUsd: negativeDelta.priceUsd ? negativeDelta.absUi * negativeDelta.priceUsd : null,
        valueSol: solFormatted,
      };
    }

    if (solDeltaRaw !== null && solDeltaRaw > 0n) {
      return {
        action: "TRANSFER",
        actionColor: "zinc",
        tokenSymbol: "SOL",
        summary: `Receive +${solFormatted}`,
        flow: `+${solFormatted}`,
        valueUsd: solPriceUsd && absSol > 0 ? absSol * solPriceUsd : null,
        valueSol: solFormatted,
      };
    }

    if (solDeltaRaw !== null && solDeltaRaw < 0n) {
      return {
        action: "TRANSFER",
        actionColor: "zinc",
        tokenSymbol: "SOL",
        summary: `Send -${solFormatted}`,
        flow: `-${solFormatted}`,
        valueUsd: solPriceUsd && absSol > 0 ? absSol * solPriceUsd : null,
        valueSol: solFormatted,
      };
    }

    if (row.involvement === "OBSERVED_ONLY") {
      return {
        action: "TRANSFER",
        actionColor: "zinc",
        tokenSymbol: "",
        summary: "Observed Transfer",
        flow: "Observed Transfer",
        valueUsd: null,
        valueSol: null,
      };
    }

    return {
      action: "TRANSFER",
      actionColor: "zinc",
      tokenSymbol: "SOL",
      summary: "Account Transfer",
      flow: "Account Transfer",
      valueUsd: null,
      valueSol: null,
    };
  }

  // 3. OBSERVED / CONTRACT EXECUTION
  return {
    action: "TRANSFER",
    actionColor: "zinc",
    tokenSymbol: "",
    summary: row.involvement === "OBSERVED_ONLY" ? "Observed Interaction" : "Contract Execution",
    flow: row.involvement === "OBSERVED_ONLY" ? "Observed Interaction" : "Contract Execution",
    valueUsd: null,
    valueSol: null,
  };
}

/**
 * Compact USD magnitude for token market caps / FDV: 1_240_000 -> "$1.24M".
 * Returns null when the value is unknown so callers can omit the field entirely.
 */
export function formatCompactUsd(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const abs = Math.abs(value);
  const trim = (amount: number, digits: number): string =>
    amount
      .toFixed(digits)
      .replace(/(\.\d*?)0+$/, "$1")
      .replace(/\.$/, "");
  if (abs >= 1_000_000_000) return `$${trim(abs / 1_000_000_000, 2)}B`;
  if (abs >= 1_000_000) return `$${trim(abs / 1_000_000, 2)}M`;
  if (abs >= 1_000) return `$${trim(abs / 1_000, 1)}K`;
  return `$${trim(abs, 2)}`;
}
