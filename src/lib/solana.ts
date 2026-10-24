const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Decodes base58; returns null on invalid characters. */
export function base58Decode(input: string): Uint8Array | null {
  const bytes: number[] = [0];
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
