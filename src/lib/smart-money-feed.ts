import type { ActivityRow } from "./activity.types";
import {
  groupCuratedFeedActivity,
  groupCuratedSmartMoneyActivity,
  type CuratedFeedRow,
  type CuratedSmartMoneyActivityRow,
} from "./wallet-leaderboard-algo";

type RpcError = {
  code?: string | null;
  message?: string | null;
};

type RpcResult<T> = {
  data: T[] | null;
  error: RpcError | null;
};

export type SmartMoneyRpcClient = {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<RpcResult<unknown>>;
};

export type SmartMoneyFeedSource = "compact" | "legacy";

export type SmartMoneyFeedResult = {
  activityByAddress: Map<string, ActivityRow[]>;
  source: SmartMoneyFeedSource;
  rowsRead: number;
  /** Wallets that hit the per-wallet cap and therefore have a partial window. */
  partialAddresses: Set<string>;
};

export const SMART_MONEY_COMPACT_LIMIT = 1000;
export const SMART_MONEY_LEGACY_LIMIT = 200;

function isMissingRpc(error: RpcError | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    /could not find (the )?function/i.test(error.message ?? "")
  );
}

function failure(error: RpcError | null, fallback: string): Error {
  return new Error(error?.message?.trim() || fallback);
}

/**
 * Loads curated-wallet activity with the compact 7-day RPC when migration 0027
 * is available. Older deployments fall back to one bounded request per wallet,
 * which is explicitly surfaced as a limited preview by the page.
 */
export async function loadCuratedSmartMoneyFeed(
  client: SmartMoneyRpcClient,
  addresses: readonly string[],
): Promise<SmartMoneyFeedResult> {
  const curatedAddresses = addresses.map((address) => address.trim()).filter(Boolean);

  const compactResults = await Promise.all(
    curatedAddresses.map((address) =>
      client.rpc("list_curated_smart_money_activity", {
        p_address: address,
        p_limit: SMART_MONEY_COMPACT_LIMIT,
      }),
    ),
  );
  const compactError = compactResults.find((result) => result.error)?.error ?? null;

  if (!compactError) {
    const rows = compactResults.flatMap(
      (result) => (result.data ?? []) as CuratedSmartMoneyActivityRow[],
    );
    const activityByAddress = groupCuratedSmartMoneyActivity(rows, curatedAddresses);
    return {
      activityByAddress,
      source: "compact",
      rowsRead: rows.length,
      partialAddresses: new Set(
        [...activityByAddress.entries()]
          .filter(([, activity]) => activity.length >= SMART_MONEY_COMPACT_LIMIT)
          .map(([address]) => address),
      ),
    };
  }

  if (!isMissingRpc(compactError)) {
    throw failure(compactError, "Could not load the curated smart-money feed.");
  }

  const legacyResults = await Promise.all(
    curatedAddresses.map((address) =>
      client.rpc("list_curated_wallet_activity", {
        p_address: address,
        p_limit: SMART_MONEY_LEGACY_LIMIT,
      }),
    ),
  );

  const legacyError = legacyResults.find((result) => result.error)?.error ?? null;
  if (legacyError) {
    throw failure(legacyError, "Could not load the curated smart-money feed.");
  }

  const rows = legacyResults.flatMap((result) => (result.data ?? []) as CuratedFeedRow[]);
  return {
    activityByAddress: groupCuratedFeedActivity(rows, curatedAddresses),
    source: "legacy",
    rowsRead: rows.length,
    partialAddresses: new Set(curatedAddresses),
  };
}
