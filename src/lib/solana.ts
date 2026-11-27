const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * Decodes base58; returns null on invalid characters.
 *
 * Start with an empty little-endian buffer, NOT `[0]`: each leading `1` is a
 * separate zero byte appended below, so seeding a zero would add a phantom byte
 * to every value whose encoding starts with `1` (e.g. the all-ones System
 * Program id decoded to 33 bytes and was rejected as a wallet address).
 */
export function base58Decode(input: string): Uint8Array | null {
  const bytes: number[] = [];
  for (const ch of input) {
    const val = ALPHABET.indexOf(ch);
    if (val < 0) return null;
    let carry = val;
    for (let j = 0; j < bytes.length; j++) {
      carry += (bytes[j] ?? 0) * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of input) {
    if (ch !== "1") break;
    bytes.push(0);
  }
  return new Uint8Array(bytes.reverse());
}

/** A Solana public address is base58 that decodes to exactly 32 bytes. */
export function isValidSolanaAddress(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 32 || s.length > 44) return false;
  const decoded = base58Decode(s);
  return decoded !== null && decoded.length === 32;
}

export function shortAddress(a: string, n = 4) {
  return a.length > n * 2 + 3 ? `${a.slice(0, n)}…${a.slice(-n)}` : a;
}

export const explorerAccountUrl = (a: string) => `https://solscan.io/account/${a}`;
export const explorerTxUrl = (sig: string) => `https://solscan.io/tx/${sig}`;

/**
 * Exact lamports to SOL string conversion with zero floating-point arithmetic.
 * Examples:
 *   50_000_000n -> "0.050"
 *   1_000_000_000n -> "1.000"
 */
export function formatLamportsToSol(lamports: bigint | string | number): string {
  const str = typeof lamports === "bigint" ? lamports.toString() : String(lamports).trim();
  if (!/^\d+$/.test(str)) return "0.000";
  const padded = str.padStart(10, "0");
  const whole = padded.slice(0, -9).replace(/^0+(?=\d)/, "");
  const fraction = padded.slice(-9);
  const first3 = fraction.slice(0, 3);
  const remaining = fraction.slice(3).replace(/0+$/, "");
  return remaining.length > 0 ? `${whole}.${first3}${remaining}` : `${whole}.${first3}`;
}

/**
 * System programs, liquidity pool routers, and spam bot addresses that are
 * strictly blocked from tracking. Tracking these would flood users with thousands
 * of notifications per minute and exhaust node resources.
 */
export const BLOCKED_SYSTEM_AND_DEX_PROGRAMS: Readonly<Record<string, string>> = {
  // Solana System & Token Programs
  "11111111111111111111111111111111": "Solana System Program",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA": "SPL Token Program",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb": "Token-2022 Program",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL": "Associated Token Program",
  "ComputeBudget111111111111111111111111111111": "Compute Budget Program",
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr": "Memo Program",
  "Stake11111111111111111111111111111111111111": "Stake Program",
  "Vote111111111111111111111111111111111111111": "Vote Program",
  "Config1111111111111111111111111111111111111": "Config Program",
  "SysvarRent111111111111111111111111111111111": "Sysvar Rent",
  "SysvarC1ock11111111111111111111111111111111": "Sysvar Clock",

  // Core DEX Programs & Liquidity Routers
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4": "Jupiter v6 Router",
  "JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB": "Jupiter v4 Router",
  "JUP2jxvXaqu7NQY1GmNF4m1vodw12LVXYxbFL2uEJUr": "Jupiter v2",
  "JUP3c2Uh3WA4Ng34tw6kPd2G4C5BB21Pd7uar2YNTij": "Jupiter v3",
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "Raydium AMM v4",
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C": "Raydium CPMM",
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaWDAeGnUi5Yn": "Raydium CLMM",
  "5quBtoiQq8rwRtFsSyWvWPG2KgpT7HGLocR14ceRxPnM": "Raydium Route",
  "routeUGWgMrbtMSNmqStKuAcR2T513RuthdKD29BXgnq": "Raydium Router",
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": "Pump.fun Program",
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA": "PumpSwap",
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo": "Meteora DLMM",
  "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB": "Meteora Dynamic Pools",
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc": "Orca Whirlpool",
  "9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP": "Orca Swap v2",
  "DjVE6JNiYqPL2QXyCUUh8rNjHrbz9hXHNYt99MQ59qw1": "Orca Swap v1",
  "srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX": "OpenBook DEX",
  "PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY": "Phoenix DEX",
  "MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagNT3uznWduMm": "Moonshot Program",

  // Jito MEV Tip Accounts
  "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5": "Jito Tip Account 1",
  "HFqU5x63VTxvQssQn138i2NN7MQBecAr5FVLMEjCJxx3": "Jito Tip Account 2",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY": "Jito Tip Account 3",
  "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49": "Jito Tip Account 4",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh": "Jito Tip Account 5",
  "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt": "Jito Tip Account 6",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL": "Jito Tip Account 7",
  "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT": "Jito Tip Account 8",
};

/**
 * Validates whether an address is suitable for tracking.
 * Rejects invalid Base58 addresses as well as known DEX liquidity pools,
 * routers, system programs, and MEV searcher accounts.
 */
export function validateTrackableWallet(address: string): { ok: boolean; error?: string } {
  const clean = address.trim();
  if (!isValidSolanaAddress(clean)) {
    return { ok: false, error: "Not a valid Solana public address (must be valid Base58, 32-44 characters)." };
  }
  const blockedEntity = BLOCKED_SYSTEM_AND_DEX_PROGRAMS[clean];
  if (blockedEntity) {
    return {
      ok: false,
      error: `Cannot track ${blockedEntity} (${clean.slice(0, 4)}…${clean.slice(-4)}). System programs and DEX liquidity pools emit thousands of transactions per minute and flood notification channels. Please monitor a smart money or individual trader wallet instead.`,
    };
  }
  return { ok: true };
}
