/**
 * Jupiter V6 Swap Service with 1% Platform Fee Attribution.
 *
 * Requirements met:
 * 1. Routes all swaps with `platformFeeBps = 100` (1.00% fee).
 * 2. Hardcoded treasury address: `5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz`.
 * 3. 35% of collected fee attributed to referrer (Layer 3 Viral Loop).
 * 4. Jito MEV protection & auto-prioritization support.
 * 5. Instant 1-click execution fallback links (Jupiter, DexScreener, Photon).
 */

export const CADELYT_TREASURY_WALLET = "5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const PLATFORM_FEE_BPS = 100; // 1.00%
export const REFERRER_FEE_SHARE_PERCENT = 35; // 35% of platform fee

const JUPITER_QUOTE_API = "https://quote-api.jup.ag/v6/quote";
const JUPITER_SWAP_API = "https://quote-api.jup.ag/v6/swap";
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_SLIPPAGE_BPS = 100;
const MAX_SLIPPAGE_BPS = 10_000;

/** Base58 (32–44 chars) is the only shape a Solana mint / public key can take. */
const BASE58_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const U64_MAX = 18_446_744_073_709_551_615n;

export function isValidSolanaAddress(value: unknown): value is string {
  return typeof value === "string" && BASE58_ADDRESS_RE.test(value.trim());
}

/**
 * Coerces a base-unit amount into an exact BigInt, or returns null.
 *
 * Fail-closed by construction: NaN, Infinity, floats, zero, negatives, and
 * numbers already rounded past `Number.MAX_SAFE_INTEGER` are all rejected so
 * they can never reach the Jupiter API or the fee-split arithmetic.
 */
function normalizePositiveBaseUnits(amount: unknown): bigint | null {
  if (typeof amount === "bigint") {
    return amount > 0n && amount <= U64_MAX ? amount : null;
  }
  if (typeof amount === "number" && Number.isSafeInteger(amount) && amount > 0) {
    return BigInt(amount);
  }
  return null;
}

function isNonNegativeIntegerString(value: unknown): value is string {
  return typeof value === "string" && /^\d+$/.test(value.trim());
}

export interface JupiterQuoteParams {
  inputMint?: string;
  outputMint: string;
  amountLamports: number | bigint;
  slippageBps?: number;
  platformFeeBps?: number;
  userPublicKey?: string;
}

export interface JupiterQuoteResponse {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  platformFee?: {
    amount: string;
    feeBps: number;
  };
  priceImpactPct: string;
  routePlan: unknown[];
  contextSlot?: number;
  timeTaken?: number;
}

export interface JupiterSwapParams {
  quoteResponse: JupiterQuoteResponse;
  userPublicKey: string;
  feeAccount?: string;
  wrapAndUnwrapSol?: boolean;
  dynamicComputeUnitLimit?: boolean;
  prioritizationFeeLamports?: number | "auto";
}

export interface JupiterSwapResponse {
  swapTransaction: string; // Base64 encoded serialized VersionedTransaction
  lastValidBlockHeight?: number;
  prioritizationFeeLamports?: number;
}

export type JupiterFetchFn = typeof fetch;

/**
 * Fetches an optimal swap quote from Jupiter V6 with CADELYT 1% platform fee.
 *
 * FEE-ROUTING INVARIANT: the platform fee is a server constant. Even if a
 * caller passes `platformFeeBps: 0` (or any other value), the outbound quote is
 * always requested at `PLATFORM_FEE_BPS`. Pro-tier 0% execution is served only
 * as a direct `jup.ag` link built by `buildTraderExecutionLinks`, never by
 * dropping the fee on a server-built swap.
 */
export async function getJupiterQuote(
  params: JupiterQuoteParams,
  fetchFn: JupiterFetchFn = fetch,
): Promise<{ ok: true; quote: JupiterQuoteResponse } | { ok: false; error: string }> {
  if (!params || typeof params !== "object") {
    return { ok: false, error: "Quote parameters are required" };
  }

  const rawInputMint = typeof params.inputMint === "string" ? params.inputMint.trim() : "";
  const inputMint = rawInputMint || WSOL_MINT;
  const outputMint = typeof params.outputMint === "string" ? params.outputMint.trim() : "";

  if (!outputMint) {
    return { ok: false, error: "Output mint is required" };
  }
  if (!isValidSolanaAddress(outputMint)) {
    return { ok: false, error: "Output mint is not a valid Solana address" };
  }
  if (!isValidSolanaAddress(inputMint)) {
    return { ok: false, error: "Input mint is not a valid Solana address" };
  }

  const amountRaw = normalizePositiveBaseUnits(params.amountLamports);
  if (amountRaw === null) {
    return {
      ok: false,
      error: "Amount must be a positive whole number of base units within the u64 range",
    };
  }

  const slippageBps = params.slippageBps ?? DEFAULT_SLIPPAGE_BPS;
  if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > MAX_SLIPPAGE_BPS) {
    return {
      ok: false,
      error: `Slippage must be a whole number of basis points between 1 and ${MAX_SLIPPAGE_BPS}`,
    };
  }

  const userPublicKey =
    typeof params.userPublicKey === "string" ? params.userPublicKey.trim() : undefined;
  if (userPublicKey !== undefined && !isValidSolanaAddress(userPublicKey)) {
    return { ok: false, error: "User public key is not a valid Solana address" };
  }

  const amount = amountRaw.toString();
  // Never derive the fee tier from caller input (see FEE-ROUTING INVARIANT).
  const platformFeeBps = PLATFORM_FEE_BPS;

  const url = new URL(JUPITER_QUOTE_API);
  url.searchParams.set("inputMint", inputMint);
  url.searchParams.set("outputMint", outputMint);
  url.searchParams.set("amount", amount);
  url.searchParams.set("slippageBps", slippageBps.toString());
  url.searchParams.set("platformFeeBps", platformFeeBps.toString());

  if (userPublicKey) {
    url.searchParams.set("userPublicKey", userPublicKey);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  try {
    const res = await fetchFn(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "Unknown error");
      return { ok: false, error: `Jupiter quote API failed (${res.status}): ${errText}` };
    }

    const json = (await res.json()) as JupiterQuoteResponse;
    return { ok: true, quote: json };
  } catch (err: unknown) {
    if (err instanceof Error && (err.name === "AbortError" || controller.signal.aborted)) {
      return { ok: false, error: "Jupiter quote request timed out" };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error fetching Jupiter quote",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verifies a quote actually carries the CADELYT platform fee before a swap
 * transaction is built from it.
 *
 * WHY FAIL CLOSED: a quote with a missing `platformFee` block (or `feeBps: 0`)
 * would produce a transaction that collects nothing for the treasury. Building
 * it would silently route a 0% platform fee, so the request is refused instead.
 */
function validateFeeBearingQuote(quote: JupiterQuoteResponse): string | null {
  if (!quote || typeof quote !== "object") {
    return "Quote response is required";
  }
  if (!isNonNegativeIntegerString(quote.inAmount) || !isNonNegativeIntegerString(quote.outAmount)) {
    return "Quote response is missing exact in/out amounts";
  }
  if (BigInt(quote.inAmount.trim()) <= 0n || BigInt(quote.outAmount.trim()) <= 0n) {
    return "Quote in/out amounts must be greater than zero";
  }

  const platformFee = quote.platformFee;
  if (!platformFee || typeof platformFee !== "object") {
    return "Quote does not include the CADELYT platform fee; refusing to build an unfee'd swap";
  }
  if (platformFee.feeBps !== PLATFORM_FEE_BPS) {
    return `Quote platform fee is ${String(platformFee.feeBps)} bps; CADELYT requires ${PLATFORM_FEE_BPS} bps`;
  }
  if (!isNonNegativeIntegerString(platformFee.amount)) {
    return "Quote platform fee amount is malformed";
  }
  return null;
}

/**
 * Creates a serialized Jupiter V6 swap transaction ready for user signing and Jito bundle dispatch.
 *
 * Every field that ends up in the outbound money-moving instruction is
 * validated before the request is made, and the quote must prove the 1%
 * platform fee was applied.
 */
export async function createJupiterSwapTransaction(
  params: JupiterSwapParams,
  fetchFn: JupiterFetchFn = fetch,
): Promise<{ ok: true; swap: JupiterSwapResponse } | { ok: false; error: string }> {
  if (!params || typeof params !== "object") {
    return { ok: false, error: "Swap parameters are required" };
  }

  const {
    quoteResponse,
    userPublicKey,
    feeAccount,
    wrapAndUnwrapSol = true,
    dynamicComputeUnitLimit = true,
    prioritizationFeeLamports = "auto",
  } = params;

  if (!quoteResponse || typeof quoteResponse !== "object" || !isValidSolanaAddress(userPublicKey)) {
    return { ok: false, error: "A quote response and a valid user public key are required" };
  }

  const quoteError = validateFeeBearingQuote(quoteResponse);
  if (quoteError !== null) {
    return { ok: false, error: quoteError };
  }

  const trimmedFeeAccount = typeof feeAccount === "string" ? feeAccount.trim() : undefined;
  if (trimmedFeeAccount !== undefined && !isValidSolanaAddress(trimmedFeeAccount)) {
    return { ok: false, error: "Fee account is not a valid Solana address" };
  }

  if (
    prioritizationFeeLamports !== "auto" &&
    !(
      typeof prioritizationFeeLamports === "number" &&
      Number.isSafeInteger(prioritizationFeeLamports) &&
      prioritizationFeeLamports >= 0
    )
  ) {
    return { ok: false, error: 'Prioritization fee must be "auto" or a non-negative safe integer' };
  }

  const payload: Record<string, unknown> = {
    quoteResponse,
    userPublicKey: userPublicKey.trim(),
    wrapAndUnwrapSol,
    dynamicComputeUnitLimit,
    prioritizationFeeLamports,
  };

  if (trimmedFeeAccount) {
    payload["feeAccount"] = trimmedFeeAccount;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  try {
    const res = await fetchFn(JUPITER_SWAP_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "Unknown error");
      return { ok: false, error: `Jupiter swap API failed (${res.status}): ${errText}` };
    }

    const json = (await res.json()) as JupiterSwapResponse;
    if (!json.swapTransaction) {
      return { ok: false, error: "Jupiter returned empty swapTransaction" };
    }

    return { ok: true, swap: json };
  } catch (err: unknown) {
    if (err instanceof Error && (err.name === "AbortError" || controller.signal.aborted)) {
      return { ok: false, error: "Jupiter swap transaction request timed out" };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error creating Jupiter swap transaction",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Builds 1-click execution fallback URLs for traders.
 * For Pro subscribers, routes at 0% platform fee for true VIP execution.
 * For Free tier, includes the 1% treasury referral fee.
 *
 * FEE-ROUTING INVARIANT:
 * - the `ref` value is always the hardcoded treasury wallet and can never be
 *   supplied or overridden by a caller;
 * - `isPro` is compared strictly against `true`, so a truthy-but-not-boolean
 *   value (e.g. the string "false" coming from JSON) can never unlock 0% fees;
 * - the mint is URI-encoded, so `&ref=attacker`, `?`, `#`, or spaces inside a
 *   mint string cannot add or replace query parameters;
 * - the caller MUST derive `isPro` from a server-side subscription check. The
 *   only production caller (`telegram-webhook.server.ts`) does so and defaults
 *   to `false` on any lookup failure.
 */
export function buildTraderExecutionLinks(
  tokenMint: string,
  isPro: boolean = false,
): {
  jupiterUrl: string;
  dexScreenerUrl: string;
  photonUrl: string;
  solscanUrl: string;
} {
  const mint = encodeURIComponent(typeof tokenMint === "string" ? tokenMint.trim() : "");
  const proVerified = isPro === true;
  const jupiterUrl = proVerified
    ? `https://jup.ag/swap/SOL-${mint}`
    : `https://jup.ag/swap/SOL-${mint}?ref=${CADELYT_TREASURY_WALLET}`;
  return {
    jupiterUrl,
    dexScreenerUrl: `https://dexscreener.com/solana/${mint}`,
    photonUrl: `https://photon-sol.tinyastro.io/en/lp/${mint}`,
    solscanUrl: `https://solscan.io/token/${mint}`,
  };
}

/**
 * Calculates 2-tier referral fee split for a given swap volume or collected fee.
 *
 * Fail-closed: non-integer, unsafe, negative, or non-numeric volumes throw
 * rather than producing a zero/negative fee. `BigInt(non-integer)` already
 * throws, but a negative volume used to yield a negative fee that could be
 * credited backwards through the referral ledger.
 */
export function calculateReferralSplit(tradeVolumeLamports: number | bigint): {
  volumeLamports: bigint;
  platformFeeLamports: bigint;
  referrerShareLamports: bigint;
  treasuryShareLamports: bigint;
} {
  let volume: bigint;
  if (typeof tradeVolumeLamports === "bigint") {
    if (tradeVolumeLamports < 0n) {
      throw new RangeError("Trade volume cannot be negative");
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

  // Platform fee: 1% (100 bps = 1/100). Integer division floors, so the fee is
  // never rounded up and the treasury/referrer split always sums to the fee.
  const platformFee = (volume * BigInt(PLATFORM_FEE_BPS)) / 10000n;
  // Referrer share: 35% of platform fee
  const referrerShare = (platformFee * BigInt(REFERRER_FEE_SHARE_PERCENT)) / 100n;
  // Treasury share: remaining 65%
  const treasuryShare = platformFee - referrerShare;

  return {
    volumeLamports: volume,
    platformFeeLamports: platformFee,
    referrerShareLamports: referrerShare,
    treasuryShareLamports: treasuryShare,
  };
}
