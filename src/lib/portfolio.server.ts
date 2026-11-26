/**
 * Algorithmic, 100% pure Solana wallet portfolio snapshot engine.
 *
 * Direct RPC calls:
 * 1. getBalance: Native SOL balance.
 * 2. getTokenAccountsByOwner: SPL Token & Token-2022 parsed account balances.
 * 3. DexScreener batch pricing & SPL Mint binary rug auditor from token-intelligence.server.ts.
 *
 * NO AI, NO hallucinated balances or fabricated prices.
 */

import {
  callRpc,
  readRpcConfig,
  type RpcConfig,
} from "./solana-rpc.server";
import {
  scanTokenSecurityAndMarket,
  type TokenSecurityIntelligence,
  type TokenRiskSignal,
  type DecodedSplMintSecurity,
} from "./token-intelligence.server";

const SPL_TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";
const LAMPORTS_PER_SOL = 1_000_000_000;

export type PortfolioTokenHolding = {
  mint: string;
  symbol: string | null;
  name: string | null;
  logoUrl: string | null;
  decimals: number;
  amountRaw: string;
  uiAmount: number;
  priceUsd: number | null;
  valueUsd: number | null;
  isSpamDust: boolean;
  riskScore: number;
  riskLevel: string;
  signals: TokenRiskSignal[];
  onChain: DecodedSplMintSecurity | null;
};

export type WalletPortfolioSnapshot = {
  address: string;
  fetchedAt: string;
  solBalance: number;
  solPriceUsd: number | null;
  solValueUsd: number | null;
  totalValueUsd: number | null;
  holdings: PortfolioTokenHolding[];
  tokensCount: number;
  spamTokensCount: number;
};

export type FetchPortfolioOptions = {
  rpcConfig?: RpcConfig | null | undefined;
  isPro?: boolean | undefined;
  fetchImpl?: typeof fetch | undefined;
  env?: Record<string, string | undefined> | undefined;
  cacheTtlMs?: number | undefined;
};

type CachedPortfolio = {
  snapshot: WalletPortfolioSnapshot;
  expiresAt: number;
};

const portfolioMemoryCache = new Map<string, CachedPortfolio>();

/** Clears memory cache (useful in tests). */
export function clearPortfolioCache(): void {
  portfolioMemoryCache.clear();
}

type ParsedTokenAccount = {
  pubkey: string;
  account: {
    data: {
      program: string;
      parsed: {
        info: {
          mint: string;
          owner: string;
          tokenAmount: {
            amount: string;
            decimals: number;
            uiAmount: number | null;
            uiAmountString?: string;
          };
        };
        type: string;
      };
    };
  };
};

/**
 * Parses raw JSON-RPC result from `getTokenAccountsByOwner`.
 */
function extractTokenBalances(result: unknown): Array<{
  mint: string;
  decimals: number;
  amountRaw: string;
  uiAmount: number;
}> {
  if (!result || typeof result !== "object") return [];
  const value = (result as any).value;
  if (!Array.isArray(value)) return [];

  const holdings: Array<{
    mint: string;
    decimals: number;
    amountRaw: string;
    uiAmount: number;
  }> = [];

  for (const item of value as ParsedTokenAccount[]) {
    try {
      const info = item?.account?.data?.parsed?.info;
      if (!info) continue;
      const mint = info.mint;
      const tokenAmount = info.tokenAmount;
      if (!mint || !tokenAmount) continue;

      const raw = String(tokenAmount.amount || "0");
      if (raw === "0") continue;

      const decimals = Number(tokenAmount.decimals ?? 0);
      const uiAmount =
        typeof tokenAmount.uiAmount === "number"
          ? tokenAmount.uiAmount
          : Number(tokenAmount.uiAmountString || "0");

      if (uiAmount > 0) {
        holdings.push({
          mint,
          decimals,
          amountRaw: raw,
          uiAmount,
        });
      }
    } catch {
      // Ignore unparseable accounts
    }
  }

  return holdings;
}

/**
 * Fetches real-time portfolio snapshot for a Solana address.
 * Combines native SOL balance with SPL & Token-2022 parsed accounts,
 * priced with DexScreener market rates and audited with SPL Mint binary security flags.
 */
export async function fetchWalletPortfolioSnapshot(
  address: string,
  options: FetchPortfolioOptions = {},
): Promise<WalletPortfolioSnapshot> {
  const cleanAddress = address.trim();
  const now = Date.now();
  const ttl = options.cacheTtlMs ?? 15_000;

  // Check in-memory cache first
  const cached = portfolioMemoryCache.get(cleanAddress);
  if (cached && cached.expiresAt > now) {
    return cached.snapshot;
  }

  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = options.rpcConfig ?? readRpcConfig(env, { isPro: options.isPro });

  if (!config) {
    throw new Error("Solana RPC endpoint is not configured in environment.");
  }

  // 1. Fetch native SOL balance & SPL Token accounts in parallel
  const [solBalanceResult, splResult, token2022Result] = await Promise.allSettled([
    callRpc(config, "getBalance", [cleanAddress, { commitment: "confirmed" }], fetchImpl),
    callRpc(
      config,
      "getTokenAccountsByOwner",
      [cleanAddress, { programId: SPL_TOKEN_PROGRAM_ID }, { encoding: "jsonParsed", commitment: "confirmed" }],
      fetchImpl,
    ),
    callRpc(
      config,
      "getTokenAccountsByOwner",
      [cleanAddress, { programId: TOKEN_2022_PROGRAM_ID }, { encoding: "jsonParsed", commitment: "confirmed" }],
      fetchImpl,
    ),
  ]);

  // Fail honestly if every upstream RPC account query failed rather than rendering $0 balances
  if (
    solBalanceResult.status === "rejected" &&
    splResult.status === "rejected" &&
    token2022Result.status === "rejected"
  ) {
    throw new Error("Solana RPC failed to respond for wallet balances. Please try again.");
  }

  // Extract SOL balance
  let solLamports = 0;
  if (solBalanceResult.status === "fulfilled") {
    const res = solBalanceResult.value as any;
    if (res && typeof res.value === "number") {
      solLamports = res.value;
    }
  }
  const solBalance = solLamports / LAMPORTS_PER_SOL;

  // Extract SPL holdings
  const rawHoldings: Array<{
    mint: string;
    decimals: number;
    amountRaw: string;
    uiAmount: number;
  }> = [];

  if (splResult.status === "fulfilled") {
    rawHoldings.push(...extractTokenBalances(splResult.value));
  }
  if (token2022Result.status === "fulfilled") {
    rawHoldings.push(...extractTokenBalances(token2022Result.value));
  }

  // Deduplicate by mint (sum up balances if multiple accounts exist for same mint)
  const aggregatedByMint = new Map<
    string,
    { mint: string; decimals: number; amountRaw: string; uiAmount: number }
  >();

  for (const h of rawHoldings) {
    const existing = aggregatedByMint.get(h.mint);
    if (!existing) {
      aggregatedByMint.set(h.mint, { ...h });
    } else {
      existing.uiAmount += h.uiAmount;
      try {
        existing.amountRaw = (BigInt(existing.amountRaw) + BigInt(h.amountRaw)).toString();
      } catch {
        // Fallback to numeric
        existing.amountRaw = String(existing.uiAmount);
      }
    }
  }

  const holdingsList = Array.from(aggregatedByMint.values());

  // 2. Query market intelligence & security flags for top 25 tokens + Wrapped SOL (for SOL price)
  const mintsToAudit = Array.from(
    new Set([WRAPPED_SOL_MINT, ...holdingsList.map((h) => h.mint)]),
  ).slice(0, 30);

  let tokenSecurityMap: Record<string, TokenSecurityIntelligence> = {};
  try {
    tokenSecurityMap = await scanTokenSecurityAndMarket(mintsToAudit, {
      rpcConfig: config,
      isPro: options.isPro,
      fetchImpl,
      env,
    });
  } catch {
    // Graceful degradation if DexScreener/RPC audit fails
    tokenSecurityMap = {};
  }

  // SOL price in USD
  const solIntel = tokenSecurityMap[WRAPPED_SOL_MINT];
  const solPriceUsd = typeof solIntel?.priceUsd === "number" && solIntel.priceUsd > 0 ? solIntel.priceUsd : null;
  const solValueUsd = solPriceUsd !== null ? solBalance * solPriceUsd : null;

  // Assemble token holdings
  let totalTokenValueUsd = 0;
  let hasAnyPricedToken = false;
  let spamCount = 0;

  const holdings: PortfolioTokenHolding[] = holdingsList.map((token) => {
    const intel = tokenSecurityMap[token.mint];
    const priceUsd = typeof intel?.priceUsd === "number" && intel.priceUsd > 0 ? intel.priceUsd : null;
    const valueUsd = priceUsd !== null ? token.uiAmount * priceUsd : null;

    if (valueUsd !== null) {
      totalTokenValueUsd += valueUsd;
      hasAnyPricedToken = true;
    }

    // Algorithmic spam/dust classification
    // A token is considered spam/dust if:
    // - value is known and < $0.05
    // - OR token is flagged with high rug risk (score >= 60)
    // - OR has zero market liquidity / unverified unknown token
    // - OR NFT with 0 decimals
    const hasSpamKeywords = Boolean(
      (intel?.name && /(claim|airdrop|reward|\.com|\.io|\.org|\.xyz|t\.me|telegram|gift|winner|free|bonus|voucher)/i.test(intel.name)) ||
      (intel?.symbol && /(claim|airdrop|\.com|\.io|\.org|\.xyz|t\.me|gift|free)/i.test(intel.symbol))
    );

    const isUnverifiedUnknown =
      priceUsd === null &&
      (!intel?.symbol ||
        intel.symbol.trim() === "" ||
        intel.symbol.toLowerCase() === "unknown" ||
        intel.symbol.toLowerCase() === "unknown token" ||
        hasSpamKeywords);
    const isSpamDust =
      (valueUsd !== null && valueUsd < 0.05) ||
      (intel !== undefined && intel.riskScore >= 60) ||
      (priceUsd === null && token.uiAmount === 1 && token.decimals === 0) ||
      isUnverifiedUnknown;

    if (isSpamDust) {
      spamCount++;
    }

    return {
      mint: token.mint,
      symbol: intel?.symbol ?? null,
      name: intel?.name ?? null,
      logoUrl: intel?.logoUrl ?? null,
      decimals: token.decimals,
      amountRaw: token.amountRaw,
      uiAmount: token.uiAmount,
      priceUsd,
      valueUsd,
      isSpamDust,
      riskScore: intel?.riskScore ?? 0,
      riskLevel: intel?.riskLevel ?? "low",
      signals: intel?.signals ?? [],
      onChain: intel?.onChain ?? null,
    };
  });

  // Sort holdings: high USD value first, then non-dust, then unpriced
  holdings.sort((a, b) => {
    if (a.valueUsd !== null && b.valueUsd !== null) return b.valueUsd - a.valueUsd;
    if (a.valueUsd !== null) return -1;
    if (b.valueUsd !== null) return 1;
    if (!a.isSpamDust && b.isSpamDust) return -1;
    if (a.isSpamDust && !b.isSpamDust) return 1;
    return b.uiAmount - a.uiAmount;
  });

  const totalValueUsd =
    solValueUsd !== null || hasAnyPricedToken
      ? (solValueUsd ?? 0) + totalTokenValueUsd
      : null;

  const snapshot: WalletPortfolioSnapshot = {
    address: cleanAddress,
    fetchedAt: new Date(now).toISOString(),
    solBalance,
    solPriceUsd,
    solValueUsd,
    totalValueUsd,
    holdings,
    tokensCount: holdings.length,
    spamTokensCount: spamCount,
  };

  portfolioMemoryCache.set(cleanAddress, {
    snapshot,
    expiresAt: now + ttl,
  });

  return snapshot;
}
