export const SEASON_ONE_POINTS_STORAGE_KEY = "cadelyt_season1_points_v1";
export const SEASON_ONE_POINTS_UPDATED_EVENT = "cadelyt:season-one-points-updated";

export const SEASON_ONE_POINT_RULES = {
  walletConnected: 100,
  walletTracked: 200,
  qualifiedSolSwap: 1_000,
  verifiedReferral: 500,
} as const;

export type SeasonOnePointBreakdown = {
  connectedWallets: number;
  trackedWallets: number;
  qualifiedSwaps: number;
  referrals: number;
  total: number;
};

export type SeasonOneLedger = {
  version: 1;
  connectedWallets: string[];
  trackedWallets: string[];
  qualifiedSwapSignatures: string[];
  referrals: string[];
};

export type SeasonOnePointEvent =
  | { kind: "wallet_connected"; identifier: string }
  | { kind: "wallet_tracked"; identifier: string }
  | { kind: "qualified_swap"; identifier: string; solAmount: number }
  | { kind: "verified_referral"; identifier: string };

function emptyLedger(): SeasonOneLedger {
  return {
    version: 1,
    connectedWallets: [],
    trackedWallets: [],
    qualifiedSwapSignatures: [],
    referrals: [],
  };
}

function normalizeList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .filter((entry): entry is string => typeof entry === "string")
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  );
}

function browserStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readSeasonOneLedger(storage: Storage | null = browserStorage()): SeasonOneLedger {
  if (!storage) return emptyLedger();

  try {
    const raw = storage.getItem(SEASON_ONE_POINTS_STORAGE_KEY);
    if (!raw) return emptyLedger();
    const parsed = JSON.parse(raw) as Partial<SeasonOneLedger>;
    return {
      version: 1,
      connectedWallets: normalizeList(parsed.connectedWallets),
      trackedWallets: normalizeList(parsed.trackedWallets),
      qualifiedSwapSignatures: normalizeList(parsed.qualifiedSwapSignatures),
      referrals: normalizeList(parsed.referrals),
    };
  } catch {
    return emptyLedger();
  }
}

export function calculateSeasonOnePoints(ledger: SeasonOneLedger): SeasonOnePointBreakdown {
  const connectedWallets = ledger.connectedWallets.length * SEASON_ONE_POINT_RULES.walletConnected;
  const trackedWallets = ledger.trackedWallets.length * SEASON_ONE_POINT_RULES.walletTracked;
  const qualifiedSwaps =
    ledger.qualifiedSwapSignatures.length * SEASON_ONE_POINT_RULES.qualifiedSolSwap;
  const referrals = ledger.referrals.length * SEASON_ONE_POINT_RULES.verifiedReferral;

  return {
    connectedWallets,
    trackedWallets,
    qualifiedSwaps,
    referrals,
    total: connectedWallets + trackedWallets + qualifiedSwaps + referrals,
  };
}

export function recordSeasonOnePointEvent(
  event: SeasonOnePointEvent,
  storage: Storage | null = browserStorage(),
): SeasonOnePointBreakdown {
  const ledger = readSeasonOneLedger(storage);
  const identifier = event.identifier.trim();
  if (!identifier) return calculateSeasonOnePoints(ledger);

  let changed = false;
  if (event.kind === "wallet_connected" && !ledger.connectedWallets.includes(identifier)) {
    ledger.connectedWallets = [...ledger.connectedWallets, identifier];
    changed = true;
  } else if (event.kind === "wallet_tracked" && !ledger.trackedWallets.includes(identifier)) {
    ledger.trackedWallets = [...ledger.trackedWallets, identifier];
    changed = true;
  } else if (
    event.kind === "qualified_swap" &&
    Number.isFinite(event.solAmount) &&
    event.solAmount >= 1 &&
    !ledger.qualifiedSwapSignatures.includes(identifier)
  ) {
    ledger.qualifiedSwapSignatures = [...ledger.qualifiedSwapSignatures, identifier];
    changed = true;
  } else if (event.kind === "verified_referral" && !ledger.referrals.includes(identifier)) {
    ledger.referrals = [...ledger.referrals, identifier];
    changed = true;
  }

  if (changed && storage) {
    try {
      storage.setItem(SEASON_ONE_POINTS_STORAGE_KEY, JSON.stringify(ledger));
      if (typeof window !== "undefined" && storage === window.localStorage) {
        window.dispatchEvent(new CustomEvent(SEASON_ONE_POINTS_UPDATED_EVENT));
      }
    } catch {
      // Private browsing or quota failures must not break the core wallet flow.
    }
  }

  return calculateSeasonOnePoints(ledger);
}

export function readTrackedWalletAddressesFromLocalStorage(
  storage: Storage | null = browserStorage(),
): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem("cadelyt_local_tracked_wallets");
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Array<{ address?: unknown }>;
    if (!Array.isArray(parsed)) return [];
    return normalizeList(
      parsed.map((wallet) => (wallet && typeof wallet === "object" ? wallet.address : undefined)),
    );
  } catch {
    return [];
  }
}
