import { createHash } from "node:crypto";

/**
 * Deterministically maps a Solana address or wallet-session identifier to the
 * UUID-shaped key used by tracked_wallets and subscriptions.
 *
 * Server-only: this module imports node:crypto and must never be pulled into a
 * client route module. Call it through a dynamic import from server-function
 * handlers.
 */
export function formatWalletUuid(input: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input)) {
    return input;
  }
  const clean = input
    .replace(/^wallet-/, "")
    .trim()
    .toLowerCase();
  const hash = createHash("sha256").update(`cadelyt-wallet:${clean}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
