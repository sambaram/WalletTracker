import { useEffect, useState } from "react";
import {
  SEASON_ONE_POINTS_UPDATED_EVENT,
  calculateSeasonOnePoints,
  readSeasonOneLedger,
  readTrackedWalletAddressesFromLocalStorage,
  recordSeasonOnePointEvent,
  type SeasonOnePointBreakdown,
} from "@/lib/season-one-points";

const EMPTY_SNAPSHOT = calculateSeasonOnePoints(readSeasonOneLedger(null));

export function useSeasonOnePoints(): SeasonOnePointBreakdown {
  const [snapshot, setSnapshot] = useState<SeasonOnePointBreakdown>(EMPTY_SNAPSHOT);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let active = true;

    const refresh = () => {
      if (active) setSnapshot(calculateSeasonOnePoints(readSeasonOneLedger()));
    };

    const syncKnownActivity = () => {
      try {
        const walletAddress = window.localStorage.getItem("cadelyt_wallet_address");
        if (walletAddress) {
          recordSeasonOnePointEvent({
            kind: "wallet_connected",
            identifier: walletAddress,
          });
        }

        for (const address of readTrackedWalletAddressesFromLocalStorage()) {
          recordSeasonOnePointEvent({ kind: "wallet_tracked", identifier: address });
        }
      } catch {
        // Storage can be unavailable in privacy modes; the UI still renders.
      }
      refresh();
    };

    syncKnownActivity();
    window.addEventListener(SEASON_ONE_POINTS_UPDATED_EVENT, refresh);
    window.addEventListener("storage", syncKnownActivity);
    window.addEventListener("cadelyt:wallet-connected", syncKnownActivity);

    return () => {
      active = false;
      window.removeEventListener(SEASON_ONE_POINTS_UPDATED_EVENT, refresh);
      window.removeEventListener("storage", syncKnownActivity);
      window.removeEventListener("cadelyt:wallet-connected", syncKnownActivity);
    };
  }, []);

  return snapshot;
}
