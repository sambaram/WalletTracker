export interface SyncableWallet {
  id: string;
  address: string;
  label: string | null;
  tags: string[];
  is_paused: boolean;
  last_synced_at: string | null;
  created_at?: string | undefined;
  localFallback?: boolean | undefined;
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Deduplicates wallets by Solana address, keeping the newest entry
 * (by `created_at`, or the first occurrence when timestamps are equal/absent)
 * and discarding older duplicates.
 */
export function deduplicateWallets<T extends Pick<SyncableWallet, "id" | "address" | "created_at">>(
  wallets: readonly T[],
): T[] {
  const byAddress = new Map<string, T>();
  for (const wallet of wallets) {
    const addr = wallet.address?.trim();
    if (!addr) continue;
    const existing = byAddress.get(addr);
    if (!existing) {
      byAddress.set(addr, wallet);
      continue;
    }
    const existingTs = parseTimestampMs(existing.created_at);
    const candidateTs = parseTimestampMs(wallet.created_at);
    if (candidateTs > existingTs) {
      byAddress.set(addr, wallet);
    }
  }
  return Array.from(byAddress.values());
}

/**
 * Merges remote server wallets with local fallback cache.
 * When `remoteAuthoritative` is true (server list succeeded), stale local entries
 * that were deleted on the server are pruned; only explicit `localFallback` items
 * not yet present on the server are retained.
 */
export function mergeSyncedWallets<T extends SyncableWallet>(
  remoteWallets: readonly T[],
  localWallets: readonly T[],
  remoteAuthoritative: boolean,
): T[] {
  const dedupedRemote = deduplicateWallets(remoteWallets);
  if (remoteAuthoritative) {
    const remoteAddresses = new Set(dedupedRemote.map((w) => w.address));
    const fallbackOnly = localWallets.filter(
      (lw) => lw.localFallback === true && !remoteAddresses.has(lw.address),
    );
    return deduplicateWallets([...dedupedRemote, ...fallbackOnly]);
  }
  return deduplicateWallets([...dedupedRemote, ...localWallets]);
}

/**
 * Inserts or replaces a wallet in a list: removes any older entry with the same
 * address or id and places the new item at the front.
 */
export function upsertLocalWallet<T extends Pick<SyncableWallet, "id" | "address">>(
  list: readonly T[],
  item: T,
): T[] {
  const filtered = list.filter((w) => w.address !== item.address && w.id !== item.id);
  return [item, ...filtered];
}

/**
 * Removes a wallet from a list by id and (optionally) by address so that
 * any duplicate or mismatched local entry is also cleaned up.
 */
export function removeLocalWallet<T extends Pick<SyncableWallet, "id" | "address">>(
  list: readonly T[],
  id: string,
  address?: string | null,
): T[] {
  return list.filter((w) => w.id !== id && (!address || w.address !== address));
}
