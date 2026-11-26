import { describe, expect, it } from "vitest";
import {
  deduplicateWallets,
  mergeSyncedWallets,
  removeLocalWallet,
  upsertLocalWallet,
  type SyncableWallet,
} from "./wallet-sync";

function makeWallet(overrides: Partial<SyncableWallet> & { id: string; address: string }): SyncableWallet {
  return {
    label: null,
    tags: [],
    is_paused: false,
    last_synced_at: null,
    ...overrides,
  };
}

describe("wallet-sync helpers", () => {
  it("deduplicates wallets by address, keeping the newest entry and dropping the old one", () => {
    const older = makeWallet({
      id: "old-id",
      address: "Addr1111111111111111111111111111111111111111",
      label: "Old Label",
      created_at: "2026-01-01T00:00:00.000Z",
    });
    const newer = makeWallet({
      id: "new-id",
      address: "Addr1111111111111111111111111111111111111111",
      label: "New Label",
      created_at: "2026-01-02T00:00:00.000Z",
    });
    const other = makeWallet({
      id: "other-id",
      address: "Addr2222222222222222222222222222222222222222",
      label: "Other",
      created_at: "2026-01-01T12:00:00.000Z",
    });

    const result = deduplicateWallets([older, other, newer]);
    expect(result).toHaveLength(2);
    expect(result.find((w) => w.address === older.address)?.id).toBe("new-id");
    expect(result.find((w) => w.address === older.address)?.label).toBe("New Label");
  });

  it("prunes deleted wallets from localStorage when server list is authoritative", () => {
    const serverWallets: SyncableWallet[] = [];
    const staleLocal = makeWallet({
      id: "deleted-id",
      address: "AddrDeleted11111111111111111111111111111111",
      label: "Stale",
    });
    const fallbackLocal = makeWallet({
      id: "fallback-id",
      address: "AddrFallback1111111111111111111111111111111",
      label: "Local Fallback",
      localFallback: true,
    });

    const merged = mergeSyncedWallets(serverWallets, [staleLocal, fallbackLocal], true);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe("fallback-id");
  });

  it("upserts by replacing any duplicate address or id and placing new item first", () => {
    const w1 = makeWallet({ id: "id-1", address: "AddrA", label: "Old A" });
    const w2 = makeWallet({ id: "id-2", address: "AddrB", label: "B" });
    const replacement = makeWallet({ id: "id-3", address: "AddrA", label: "New A" });

    const updated = upsertLocalWallet([w1, w2], replacement);
    expect(updated.map((w) => w.id)).toEqual(["id-3", "id-2"]);
    expect(updated[0]?.label).toBe("New A");
  });

  it("removes wallet by both id and address so no duplicate remnants survive", () => {
    const w1 = makeWallet({ id: "id-1", address: "AddrA" });
    const w1Dup = makeWallet({ id: "id-1-dup", address: "AddrA" });
    const w2 = makeWallet({ id: "id-2", address: "AddrB" });

    const remaining = removeLocalWallet([w1, w1Dup, w2], "id-1", "AddrA");
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.id).toBe("id-2");
  });
});
