/**
 * CADELYT — Burner-wallet freshness probe (server-only).
 *
 * The pure `burner-wallet.ts` extractor says "this tracked wallet sent N SOL to
 * address X". This module answers the only question that turns that into a
 * signal: has X ever transacted? One bounded `getSignaturesForAddress` call is
 * enough — zero signatures means a brand-new account, not a CEX deposit desk.
 *
 * Fail-open and cached: an unconfigured RPC, a cold node or an unknown venue
 * simply omits the alert line.
 */

import { getSignaturesForAddress, readRpcConfig, type RpcConfig } from "./solana-rpc.server";
import { isValidSolanaAddress } from "./solana";
import { resolveSolanaEntity } from "./wallet-intelligence-algo";
import {
  BURNER_MIN_SOL,
  LAMPORTS_PER_SOL,
  type BurnerRotationIntel,
  type BurnerTransferHint,
} from "./burner-wallet";

const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX_ENTRIES = 500;

type CacheEntry = { fresh: boolean; label: string | null; expiresAt: number };
const probeCache = new Map<string, CacheEntry>();

/** Test seam: clears the process-local freshness cache. */
export function resetBurnerProbeCache(): void {
  probeCache.clear();
}

function readLamports(value: string | null | undefined): number | null {
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export type BurnerProbeOptions = {
  nowMs?: number;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
};

/**
 * Returns the rotation intel for one outbound transfer. `destinationIsFresh`
 * is true only when the destination has zero transaction signatures and is not
 * a catalogue venue (CEX, bridge, mixer, sanctioned entity, known wallet).
 *
 * Returns null for invalid addresses, sub-threshold amounts, unconfigured RPC,
 * or a failed probe; the alert formatter then prints nothing.
 */
export async function probeBurnerRotation(
  sourceAddress: string,
  hint: BurnerTransferHint,
  options: BurnerProbeOptions = {},
): Promise<BurnerRotationIntel | null> {
  const source = typeof sourceAddress === "string" ? sourceAddress.trim() : "";
  const destination = typeof hint?.destination === "string" ? hint.destination.trim() : "";
  if (!isValidSolanaAddress(source) || !isValidSolanaAddress(destination)) return null;
  if (source === destination) return null;

  const lamports = readLamports(hint.lamports);
  if (lamports === null) return null;
  const sol = lamports / LAMPORTS_PER_SOL;
  if (sol < BURNER_MIN_SOL) return null;

  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
  // Unit tests must inject a fetch implementation; never hit the network.
  if (!options.fetchImpl && env["VITEST"] === "true") return null;

  const nowMs = options.nowMs ?? Date.now();
  const cached = probeCache.get(destination);
  if (cached && cached.expiresAt > nowMs) {
    return {
      destination,
      lamports: String(lamports),
      sourceAddress: source,
      sol,
      destinationIsFresh: cached.fresh,
      destinationLabel: cached.label,
    };
  }

  const entity = resolveSolanaEntity(destination);
  const knownLabel = typeof entity.label === "string" && entity.label.trim() ? entity.label : null;
  if (knownLabel) {
    writeCache(destination, { fresh: false, label: knownLabel, expiresAt: nowMs + CACHE_TTL_MS });
    return {
      destination,
      lamports: String(lamports),
      sourceAddress: source,
      sol,
      destinationIsFresh: false,
      destinationLabel: knownLabel,
    };
  }

  let config: RpcConfig | null = null;
  try {
    config = readRpcConfig(env);
  } catch {
    config = null;
  }
  if (!config) return null;

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const signatures = await getSignaturesForAddress(config, destination, 1, fetchImpl);
    const fresh = signatures.length === 0;
    writeCache(destination, { fresh, label: null, expiresAt: nowMs + CACHE_TTL_MS });
    return {
      destination,
      lamports: String(lamports),
      sourceAddress: source,
      sol,
      destinationIsFresh: fresh,
      destinationLabel: null,
    };
  } catch {
    return null;
  }
}

function writeCache(key: string, entry: CacheEntry): void {
  if (probeCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = probeCache.keys().next().value;
    if (oldest !== undefined) probeCache.delete(oldest);
  }
  probeCache.set(key, entry);
}
