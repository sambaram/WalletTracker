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
