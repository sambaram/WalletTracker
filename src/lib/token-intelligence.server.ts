/**
 * CADELYT — Algorithmic On-Chain SPL Token Security & Market Intelligence.
 *
 * 100% deterministic, zero-AI pipeline combining:
 *   1. Binary Solana RPC `getMultipleAccounts` SPL Mint (82-byte) + Token-2022 TLV
 *      extension decoding (MintAuthority, FreezeAuthority, PermanentDelegate,
 *      TransferFeeConfig, TransferHook, DefaultAccountState).
 *   2. Live DexScreener Solana batch market endpoint (`/tokens/v1/solana/{mints}`)
 *      for verified Symbol, Name, Logo, Price USD, Liquidity USD, FDV & Volume.
 *   3. Deterministic anti-scam / anti-honeypot / phishing metadata rule scorer.
 *
 * SECURITY: server-only (`.server.ts`). Never import directly from browser bundles.
 */

import { classifyRiskLevel, type AmlRiskLevel } from "./aml-sanctions";
import { isValidSolanaAddress } from "./solana";
import { callRpcWithRetry, readRpcConfig, type RpcConfig } from "./solana-rpc.server";

export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

const REGULATED_STABLECOIN_MINTS: ReadonlyMap<string, { name: string; symbol: string }> = new Map([
  [USDC_MINT, { name: "USD Coin", symbol: "USDC" }],
  [USDT_MINT, { name: "Tether USD", symbol: "USDT" }],
]);

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let num = 0n;
  for (const b of bytes) {
    num = (num << 8n) | BigInt(b);
  }
  let out = "";
  while (num > 0n) {
    const rem = Number(num % 58n);
    out = (BASE58_ALPHABET[rem] ?? "") + out;
    num /= 58n;
  }
  for (const b of bytes) {
    if (b === 0) out = "1" + out;
    else break;
  }
  return out || "1";
}

export interface DecodedSplMintSecurity {
  program: "spl-token" | "token-2022" | "unknown";
  decimals: number | null;
  supplyRaw: string | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  isMintable: boolean;
  isFreezable: boolean;
  hasPermanentDelegate: boolean;
  hasTransferFee: boolean;
  hasTransferHook: boolean;
  defaultFrozen: boolean;
  extensions: string[];
}

/**
 * Deterministically decodes a base64-encoded Solana SPL Token or Token-2022 Mint
 * account buffer (standard 82-byte Mint header + Token-2022 TLV extensions at offset 166).
 */
export function decodeSplMintBinary(
  base64Data: string,
  ownerProgram: string = TOKEN_PROGRAM_ID,
): DecodedSplMintSecurity {
  const buf = Buffer.from(base64Data, "base64");
  const isToken2022 = ownerProgram === TOKEN_2022_PROGRAM_ID;
  const program: DecodedSplMintSecurity["program"] = isToken2022
    ? "token-2022"
    : ownerProgram === TOKEN_PROGRAM_ID
      ? "spl-token"
      : "unknown";

  if (buf.length < 82) {
    return {
      program,
      decimals: null,
      supplyRaw: null,
      mintAuthority: null,
      freezeAuthority: null,
      isMintable: false,
      isFreezable: false,
      hasPermanentDelegate: false,
      hasTransferFee: false,
      hasTransferHook: false,
      defaultFrozen: false,
      extensions: [],
    };
  }

  const mintAuthOpt = buf.readUInt32LE(0);
  const mintAuthority = mintAuthOpt === 1 ? encodeBase58(buf.subarray(4, 36)) : null;

  const supplyRaw = buf.readBigUInt64LE(36).toString();
  const decimals = buf.readUInt8(44);

  const freezeAuthOpt = buf.readUInt32LE(46);
  const freezeAuthority = freezeAuthOpt === 1 ? encodeBase58(buf.subarray(50, 82)) : null;

  const extensions: string[] = [];
  let hasPermanentDelegate = false;
  let hasTransferFee = false;
  let hasTransferHook = false;
  let defaultFrozen = false;

  // Token-2022 extension TLV block begins at byte 166 (byte 165 = AccountType::Mint = 1)
  if (isToken2022 && buf.length > 166 && buf.readUInt8(165) === 1) {
    let offset = 166;
    while (offset + 4 <= buf.length) {
      const extType = buf.readUInt16LE(offset);
      const extLen = buf.readUInt16LE(offset + 2);
      offset += 4;

      if (extType === 0) break; // Uninitialized terminator
      if (offset + extLen > buf.length) break;

      if (extType === 1) {
        hasTransferFee = true;
        extensions.push("TransferFeeConfig");
      } else if (extType === 9) {
        extensions.push("DefaultAccountState");
        if (extLen >= 1 && buf.readUInt8(offset) === 2) {
          defaultFrozen = true;
        }
      } else if (extType === 14) {
        hasPermanentDelegate = true;
        extensions.push("PermanentDelegate");
      } else if (extType === 16) {
        hasTransferHook = true;
        extensions.push("TransferHook");
      } else {
        extensions.push(`Ext#${extType}`);
      }

      offset += extLen;
    }
  }

  return {
    program,
    decimals,
    supplyRaw,
    mintAuthority,
    freezeAuthority,
    isMintable: mintAuthority !== null,
    isFreezable: freezeAuthority !== null,
    hasPermanentDelegate,
    hasTransferFee,
    hasTransferHook,
    defaultFrozen,
    extensions,
  };
}

export interface TokenRiskSignal {
  code:
    | "PHISHING_METADATA"
    | "PERMANENT_DELEGATE"
    | "FREEZE_AUTHORITY_ACTIVE"
    | "MINT_AUTHORITY_ACTIVE"
    | "DEFAULT_FROZEN_STATE"
    | "TRANSFER_HOOK_OR_FEE"
    | "THIN_LIQUIDITY"
    | "FDV_LIQUIDITY_SKEW"
    | "NO_DEX_LIQUIDITY";
  severity: AmlRiskLevel;
  weight: number;
  label: string;
  detail: string;
}

export interface TokenSecurityIntelligence {
  mint: string;
  name: string | null;
  symbol: string | null;
  logoUrl: string | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  fdvUsd: number | null;
  /** Reported circulating market cap (falls back to FDV when the DEX omits it). */
  marketCapUsd?: number | null;
  volume24hUsd: number | null;
  dexId: string | null;
  pairAddress: string | null;
  isRegulatedStablecoin: boolean;
  onChain: DecodedSplMintSecurity | null;
  riskScore: number;
  riskLevel: AmlRiskLevel;
  signals: TokenRiskSignal[];
  checkedAt: string;
}

const PHISHING_TEXT_PATTERN =
  /(https?:\/\/|t\.me\/|discord\.gg|\.com\b|\.xyz\b|\.io\b|\.org\b|\.net\b|claim\s+airdrop|free\s+voucher|reward\s+box)/i;

/**
 * Deterministic scoring function evaluating decoded on-chain SPL Mint state + market liquidity.
 */
export function evaluateTokenSecurityRisk(input: {
  mint: string;
  name: string | null;
  symbol: string | null;
  liquidityUsd: number | null;
  fdvUsd: number | null;
  onChain: DecodedSplMintSecurity | null;
}): {
  riskScore: number;
  riskLevel: AmlRiskLevel;
  isRegulatedStablecoin: boolean;
  signals: TokenRiskSignal[];
} {
  const isRegulatedStablecoin = REGULATED_STABLECOIN_MINTS.has(input.mint);
  const isWsol = input.mint === WSOL_MINT;
  const signals: TokenRiskSignal[] = [];

  const combinedText = `${input.name ?? ""} ${input.symbol ?? ""}`.trim();
  if (combinedText && PHISHING_TEXT_PATTERN.test(combinedText)) {
    signals.push({
      code: "PHISHING_METADATA",
      severity: "critical",
      weight: 65,
      label: "Phishing / URL Scam Metadata",
      detail: `Token metadata contains suspicious URL or airdrop-claim lure ("${combinedText.slice(0, 60)}").`,
    });
  }

  const oc = input.onChain;
  if (oc && !isRegulatedStablecoin && !isWsol) {
    if (oc.hasPermanentDelegate) {
      signals.push({
        code: "PERMANENT_DELEGATE",
        severity: "critical",
        weight: 55,
        label: "Token-2022 Permanent Delegate",
        detail:
          "Issuer retains Permanent Delegate extension and can burn/transfer tokens from any holder wallet.",
      });
    }
    if (oc.defaultFrozen) {
      signals.push({
        code: "DEFAULT_FROZEN_STATE",
        severity: "critical",
        weight: 50,
        label: "Default Frozen Accounts",
        detail: "New token accounts start frozen by default, blocking transfers/sells.",
      });
    }
    if (oc.isFreezable) {
      signals.push({
        code: "FREEZE_AUTHORITY_ACTIVE",
        severity: "high",
        weight: 45,
        label: "Freeze Authority Active",
        detail: `Authority ${oc.freezeAuthority?.slice(0, 8)}... can freeze holder token accounts (honeypot vector).`,
      });
    }
    if (oc.isMintable) {
      signals.push({
        code: "MINT_AUTHORITY_ACTIVE",
        severity: "medium",
        weight: 35,
        label: "Mint Authority Not Revoked",
        detail: `Authority ${oc.mintAuthority?.slice(0, 8)}... can mint unlimited additional supply.`,
      });
    }
    if (oc.hasTransferHook || oc.hasTransferFee) {
      signals.push({
        code: "TRANSFER_HOOK_OR_FEE",
        severity: "medium",
        weight: 25,
        label: oc.hasTransferHook ? "Token-2022 Transfer Hook" : "Token-2022 Transfer Fee",
        detail: "Token invokes transfer-fee tax or external TransferHook logic on swaps/transfers.",
      });
    }
  }

  if (!isRegulatedStablecoin && !isWsol) {
    if (input.liquidityUsd !== null && input.liquidityUsd > 0 && input.liquidityUsd < 2000) {
      signals.push({
        code: "THIN_LIQUIDITY",
        severity: "medium",
        weight: 25,
        label: `Thin Liquidity ($${Math.round(input.liquidityUsd).toLocaleString()})`,
        detail:
          "Active DEX pool liquidity is under $2,000, creating severe slippage or rug-pull risk.",
      });
    } else if (input.liquidityUsd === null && oc !== null) {
      signals.push({
        code: "NO_DEX_LIQUIDITY",
        severity: "low",
        weight: 15,
        label: "No Indexed DEX Liquidity",
        detail: "Token mint exists on-chain without an active indexed DEX liquidity pool.",
      });
    }

    if (
      input.fdvUsd !== null &&
      input.liquidityUsd !== null &&
      input.liquidityUsd > 0 &&
      input.fdvUsd / input.liquidityUsd > 120
    ) {
      signals.push({
        code: "FDV_LIQUIDITY_SKEW",
        severity: "low",
        weight: 15,
        label: "Extreme FDV / Liquidity Skew",
        detail: `FDV is ${Math.round(input.fdvUsd / input.liquidityUsd)}x pool liquidity (unlock/dump imbalance).`,
      });
    }
  }

  const score = Math.min(
    100,
    signals.reduce((acc, s) => acc + s.weight, 0),
  );
  return {
    riskScore: score,
    riskLevel: classifyRiskLevel(score),
    isRegulatedStablecoin,
    signals,
  };
}

interface CacheItem {
  value: TokenSecurityIntelligence;
  expiresAt: number;
}

const TOKEN_CACHE_TTL_MS = 5 * 60 * 1000;
const TOKEN_CACHE_MAX = 500;
const tokenCache = new Map<string, CacheItem>();

export function _resetTokenIntelligenceCache(): void {
  tokenCache.clear();
}

interface DexPairRaw {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  fdv?: number;
  marketCap?: number;
  volume?: { h24?: number };
  info?: { imageUrl?: string };
}

async function fetchDexScreenerBatch(
  mints: string[],
  fetchImpl: typeof fetch,
): Promise<Map<string, DexPairRaw>> {
  const bestPairByMint = new Map<string, DexPairRaw>();
  if (mints.length === 0) return bestPairByMint;

  // DexScreener batch endpoint allows up to 30 comma-separated mints
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    const url = `https://api.dexscreener.com/tokens/v1/solana/${chunk.join(",")}`;
    try {
      const res = await fetchImpl(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;
      const payload = (await res.json()) as unknown;
      if (!Array.isArray(payload)) continue;

      for (const item of payload as DexPairRaw[]) {
        if (!item || item.chainId !== "solana") continue;
        const mint = item.baseToken?.address;
        if (!mint) continue;
        const prev = bestPairByMint.get(mint);
        const curLiq = typeof item.liquidity?.usd === "number" ? item.liquidity.usd : 0;
        const prevLiq = typeof prev?.liquidity?.usd === "number" ? prev.liquidity.usd : -1;
        if (!prev || curLiq > prevLiq) {
          bestPairByMint.set(mint, item);
        }
      }
    } catch {
      // Non-fatal: continue with on-chain RPC state
    }
  }

  return bestPairByMint;
}

async function fetchOnChainMintsBatch(
  mints: string[],
  rpcConfig: RpcConfig | null,
  fetchImpl: typeof fetch,
): Promise<Map<string, DecodedSplMintSecurity>> {
  const decoded = new Map<string, DecodedSplMintSecurity>();
  if (!rpcConfig || mints.length === 0) return decoded;

  for (let i = 0; i < mints.length; i += 20) {
    const chunk = mints.slice(i, i + 20);
    try {
      const result = (await callRpcWithRetry(
        rpcConfig,
        "getMultipleAccounts",
        [chunk, { encoding: "base64" }],
        fetchImpl,
      )) as { value?: Array<{ data?: [string, string]; owner?: string } | null> } | null;

      const values = Array.isArray(result?.value) ? result.value : [];
      for (let j = 0; j < chunk.length; j++) {
        const mint = chunk[j];
        const acc = values[j];
        if (!mint || !acc || !Array.isArray(acc.data) || typeof acc.data[0] !== "string") continue;
        decoded.set(mint, decodeSplMintBinary(acc.data[0], acc.owner ?? TOKEN_PROGRAM_ID));
      }
    } catch {
      // Non-fatal fallback
    }
  }

  return decoded;
}

/**
 * Scans up to 20 Solana SPL token mints concurrently using:
 *   1. On-chain `getMultipleAccounts` binary SPL/Token-2022 mint layout decoding
 *   2. DexScreener batch pricing, symbol, logo & liquidity verification
 *   3. Deterministic scam/honeypot/rug scoring
 */
export async function scanTokenSecurityAndMarket(
  rawMints: readonly string[],
  options: {
    rpcConfig?: RpcConfig | null | undefined;
    isPro?: boolean | undefined;
    fetchImpl?: typeof fetch | undefined;
    env?: Record<string, string | undefined> | undefined;
  } = {},
): Promise<Record<string, TokenSecurityIntelligence>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
  const isVitest = typeof process !== "undefined" && Boolean(process.env["VITEST"]);
  const now = Date.now();
  const checkedAt = new Date(now).toISOString();

  const uniqueMints = Array.from(
    new Set(rawMints.map((m) => m.trim()).filter((m) => isValidSolanaAddress(m))),
  ).slice(0, 20);

  const output: Record<string, TokenSecurityIntelligence> = {};
  const toFetch: string[] = [];

  for (const mint of uniqueMints) {
    const cached = tokenCache.get(mint);
    if (cached && cached.expiresAt > now) {
      output[mint] = cached.value;
    } else {
      toFetch.push(mint);
    }
  }

  if (toFetch.length === 0) return output;

  let rpcConfig: RpcConfig | null = null;
  if (options.rpcConfig !== undefined) {
    rpcConfig = options.rpcConfig;
  } else if (!isVitest) {
    try {
      rpcConfig = readRpcConfig(env, { isPro: Boolean(options.isPro) });
    } catch {
      rpcConfig = null;
    }
  }

  const [dexMap, onChainMap] = await Promise.all([
    fetchDexScreenerBatch(toFetch, fetchImpl),
    fetchOnChainMintsBatch(toFetch, rpcConfig, fetchImpl),
  ]);

  for (const mint of toFetch) {
    const pair = dexMap.get(mint);
    const onChain = onChainMap.get(mint) ?? null;
    const stableMeta = REGULATED_STABLECOIN_MINTS.get(mint);

    const name =
      (mint === WSOL_MINT ? "Solana" : undefined) ??
      stableMeta?.name ??
      pair?.baseToken?.name ??
      null;
    const symbol =
      (mint === WSOL_MINT ? "SOL" : undefined) ??
      stableMeta?.symbol ??
      pair?.baseToken?.symbol ??
      null;

    const rawPrice = pair?.priceUsd ? Number(pair.priceUsd) : null;
    const priceUsd =
      rawPrice !== null && Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : null;

    const rawLiq = pair?.liquidity?.usd ?? null;
    const liquidityUsd = rawLiq !== null && Number.isFinite(rawLiq) && rawLiq >= 0 ? rawLiq : null;

    const rawFdv = pair?.fdv ?? null;
    const fdvUsd = rawFdv !== null && Number.isFinite(rawFdv) && rawFdv >= 0 ? rawFdv : null;

    // DexScreener reports both values; market cap is preferred and FDV is the
    // documented fallback (below) so the UI/alert can always show one number.
    const rawMarketCap = pair?.marketCap ?? rawFdv;
    const marketCapUsd =
      rawMarketCap !== null && Number.isFinite(rawMarketCap) && rawMarketCap >= 0
        ? rawMarketCap
        : null;

    const rawVol = pair?.volume?.h24 ?? null;
    const volume24hUsd = rawVol !== null && Number.isFinite(rawVol) && rawVol >= 0 ? rawVol : null;

    const risk = evaluateTokenSecurityRisk({
      mint,
      name,
      symbol,
      liquidityUsd,
      fdvUsd,
      onChain,
    });

    const entry: TokenSecurityIntelligence = {
      mint,
      name,
      symbol,
      logoUrl: pair?.info?.imageUrl ?? null,
      priceUsd,
      liquidityUsd,
      fdvUsd,
      marketCapUsd,
      volume24hUsd,
      dexId: pair?.dexId ?? null,
      pairAddress: pair?.pairAddress ?? null,
      isRegulatedStablecoin: risk.isRegulatedStablecoin,
      onChain,
      riskScore: risk.riskScore,
      riskLevel: risk.riskLevel,
      signals: risk.signals,
      checkedAt,
    };

    if (tokenCache.size >= TOKEN_CACHE_MAX) {
      const oldestKey = tokenCache.keys().next().value;
      if (oldestKey) tokenCache.delete(oldestKey);
    }
    tokenCache.set(mint, { value: entry, expiresAt: now + TOKEN_CACHE_TTL_MS });
    output[mint] = entry;
  }

  return output;
}

export interface TokenSafetySnapshot {
  /** Mint authority revoked: supply can never be inflated. */
  mintAuthorityDisabled: boolean;
  /** Freeze authority revoked: accounts can never be frozen (honeypot vector). */
  freezeAuthorityDisabled: boolean;
  permanentDelegate: boolean;
  transferFee: boolean;
  transferHook: boolean;
  defaultFrozen: boolean;
}

const SAFETY_CACHE_TTL_MS = 10 * 60 * 1000;
const SAFETY_CACHE_MAX = 500;
const safetyCache = new Map<string, { value: TokenSafetySnapshot; expiresAt: number }>();

export function _resetTokenSafetyCache(): void {
  safetyCache.clear();
}

/**
 * On-chain-only token safety for alert cards. Unlike `scanTokenSecurityAndMarket`
 * this never calls DexScreener: it only decodes the 82-byte mint account, so an
 * alert can print "No Mint / No Freeze" when that is provably true and omit the
 * line entirely when the account could not be read. Cached for 10 minutes.
 */
export async function resolveTokenSafetySnapshots(
  rawMints: readonly string[],
  options: {
    rpcConfig?: RpcConfig | null | undefined;
    fetchImpl?: typeof fetch | undefined;
    env?: Record<string, string | undefined> | undefined;
    now?: number | undefined;
  } = {},
): Promise<Record<string, TokenSafetySnapshot>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now();
  const uniqueMints = Array.from(
    new Set(rawMints.map((m) => m.trim()).filter((m) => isValidSolanaAddress(m))),
  ).slice(0, 20);
  const output: Record<string, TokenSafetySnapshot> = {};
  const toFetch: string[] = [];

  for (const mint of uniqueMints) {
    const cached = safetyCache.get(mint);
    if (cached && cached.expiresAt > now) output[mint] = cached.value;
    else toFetch.push(mint);
  }
  if (toFetch.length === 0) return output;

  let rpcConfig: RpcConfig | null = options.rpcConfig ?? null;
  if (options.rpcConfig === undefined) {
    const isVitest = typeof process !== "undefined" && Boolean(process.env["VITEST"]);
    if (!isVitest) {
      try {
        rpcConfig = readRpcConfig(options.env ?? process.env);
      } catch {
        rpcConfig = null;
      }
    }
  }
  if (!rpcConfig) return output;

  const decoded = await fetchOnChainMintsBatch(toFetch, rpcConfig, fetchImpl);
  for (const [mint, onChain] of decoded) {
    const value: TokenSafetySnapshot = {
      mintAuthorityDisabled: !onChain.isMintable,
      freezeAuthorityDisabled: !onChain.isFreezable,
      permanentDelegate: onChain.hasPermanentDelegate,
      transferFee: onChain.hasTransferFee,
      transferHook: onChain.hasTransferHook,
      defaultFrozen: onChain.defaultFrozen,
    };
    if (safetyCache.size >= SAFETY_CACHE_MAX) {
      const oldestKey = safetyCache.keys().next().value;
      if (oldestKey) safetyCache.delete(oldestKey);
    }
    safetyCache.set(mint, { value, expiresAt: now + SAFETY_CACHE_TTL_MS });
    output[mint] = value;
  }
  return output;
}

export interface TokenMarketSnapshot {
  symbol: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
}

const MARKET_SNAPSHOT_TTL_MS = 5 * 60 * 1000;
const MARKET_SNAPSHOT_MAX = 500;
const marketSnapshotCache = new Map<string, { value: TokenMarketSnapshot; expiresAt: number }>();

export function _resetTokenMarketSnapshotCache(): void {
  marketSnapshotCache.clear();
}

/**
 * Cheap DexScreener-only lookup (symbol + USD price) used by alert delivery so a
 * Telegram alert names the same token and shows the same USD estimate as the
 * dashboard, without paying for full mint-account decoding on every send.
 *
 * Never throws: a failed or unconfigured lookup simply yields no metadata, and
 * callers keep their existing fallbacks.
 */
export async function resolveTokenMarketSnapshots(
  rawMints: readonly string[],
  options: { fetchImpl?: typeof fetch | undefined; now?: number | undefined } = {},
): Promise<Record<string, TokenMarketSnapshot>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now();
  const output: Record<string, TokenMarketSnapshot> = {};

  const uniqueMints = Array.from(
    new Set(rawMints.map((m) => m.trim()).filter((m) => isValidSolanaAddress(m))),
  ).slice(0, 30);

  const toFetch: string[] = [];
  for (const mint of uniqueMints) {
    const cached = marketSnapshotCache.get(mint);
    if (cached && cached.expiresAt > now) {
      output[mint] = cached.value;
    } else {
      toFetch.push(mint);
    }
  }

  if (toFetch.length === 0) return output;

  let dexMap: Map<string, DexPairRaw>;
  try {
    dexMap = await fetchDexScreenerBatch(toFetch, fetchImpl);
  } catch {
    return output;
  }

  for (const mint of toFetch) {
    const pair = dexMap.get(mint);
    const stableMeta = REGULATED_STABLECOIN_MINTS.get(mint);
    const symbol =
      (mint === WSOL_MINT ? "SOL" : undefined) ??
      stableMeta?.symbol ??
      pair?.baseToken?.symbol ??
      null;
    const rawPrice = pair?.priceUsd ? Number(pair.priceUsd) : null;
    const priceUsd =
      rawPrice !== null && Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : null;

    const rawMarketCap = pair?.marketCap ?? pair?.fdv ?? null;
    const marketCapUsd =
      rawMarketCap !== null && Number.isFinite(rawMarketCap) && rawMarketCap >= 0
        ? rawMarketCap
        : null;

    const value: TokenMarketSnapshot = {
      symbol: symbol ? symbol.slice(0, 24) : null,
      priceUsd,
      marketCapUsd,
    };

    // Never cache or return an empty snapshot: a transient DEX failure should be
    // retried on the next alert instead of muting enrichment for the whole TTL.
    if (value.symbol === null && value.priceUsd === null && value.marketCapUsd === null) continue;

    if (marketSnapshotCache.size >= MARKET_SNAPSHOT_MAX) {
      const oldestKey = marketSnapshotCache.keys().next().value;
      if (oldestKey) marketSnapshotCache.delete(oldestKey);
    }
    marketSnapshotCache.set(mint, { value, expiresAt: now + MARKET_SNAPSHOT_TTL_MS });
    output[mint] = value;
  }

  return output;
}
