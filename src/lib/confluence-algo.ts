/**
 * 100% Deterministic Smart Money Confluence & Consensus Accumulation Engine.
 *
 * Scans activity across multiple tracked wallets in the user's watchlist.
 * Detects when >= 2 distinct wallets accumulate the SAME token mint within the window.
 *
 * ZERO AI, pure set-intersection and volume math.
 */

const NATIVE_SOL_MINTS = new Set([
  "So11111111111111111111111111111111111111112",
  "11111111111111111111111111111111",
]);

const STABLECOIN_MINTS = new Set([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "USDH1SM1ojwWUga67PGrgFWUHibbjqMvuMaDkRJTgkX", // USDH
]);

export type ConfluenceWalletParticipant = {
  walletId?: string | undefined;
  address: string;
  label?: string | undefined;
  accumulatedUiAmount: number;
  inflowCount: number;
  latestActivityTime: string | null;
  signature?: string | undefined;
};

export type ConfluenceConsensusTier = "STRONG_CONSENSUS" | "DUAL_ACCUMULATION";

export type ConfluenceSignal = {
  mint: string;
  consensusTier: ConfluenceConsensusTier;
  walletCount: number;
  confluenceScore: number; // 0 - 100
  totalUiInflow: number;
  firstAccumulatedAt: string | null;
  latestAccumulatedAt: string | null;
  timeSpreadMinutes: number | null;
  participants: ConfluenceWalletParticipant[];
};

export type WalletActivityDeltaSource = {
  walletId?: string | undefined;
  address: string;
  label?: string | undefined;
  activities: Array<{
    signature: string;
    blockTime?: string | number | null | undefined;
    block_time?: string | number | null | undefined;
    classification?: string | null | undefined;
    involvement?: string | null | undefined;
    status?: string | null | undefined;
    tokenDeltas?: Array<{
      mint: string;
      uiAmountDelta?: number | null | undefined;
      amountDelta?: string | number | null | undefined;
    }> | null | undefined;
    token_deltas?: Array<{
      mint: string;
      uiAmountDelta?: number | null | undefined;
      amountDelta?: string | number | null | undefined;
    }> | null | undefined;
  }>;
};

/**
 * Deterministically scans tracked wallets' activities and finds tokens being accumulated
 * by 2 or more distinct wallets.
 */
export function detectSmartMoneyConfluence(
  wallets: readonly WalletActivityDeltaSource[],
  options: {
    minWallets?: number | undefined;
    includeStablecoins?: boolean | undefined;
  } = {},
): ConfluenceSignal[] {
  const minWallets = options.minWallets ?? 2;
  const includeStables = options.includeStablecoins ?? false;

  // Map: mint -> Map<walletAddress, ConfluenceWalletParticipant>
  const mintToWallets = new Map<string, Map<string, ConfluenceWalletParticipant>>();

  for (const wallet of wallets) {
    const cleanAddress = wallet.address.trim();
    if (!cleanAddress) continue;

    for (const act of wallet.activities) {
      if (act.status === "failed") continue;
      if (act.involvement === "OBSERVED_ONLY") continue;

      const deltas = act.token_deltas ?? act.tokenDeltas ?? [];
      const timeIso =
        typeof act.block_time === "string"
          ? act.block_time
          : typeof act.block_time === "number"
            ? new Date(act.block_time * 1000).toISOString()
            : typeof act.blockTime === "string"
              ? act.blockTime
              : typeof act.blockTime === "number"
                ? new Date(act.blockTime * 1000).toISOString()
                : null;

      for (const delta of deltas) {
        const mint = delta.mint?.trim();
        if (!mint) continue;
        if (NATIVE_SOL_MINTS.has(mint)) continue;
        if (!includeStables && STABLECOIN_MINTS.has(mint)) continue;

        const uiAmount = Number(delta.uiAmountDelta ?? delta.amountDelta ?? 0);
        // We only detect positive accumulation (inflow)
        if (!Number.isFinite(uiAmount) || uiAmount <= 0) continue;

        let walletMap = mintToWallets.get(mint);
        if (!walletMap) {
          walletMap = new Map();
          mintToWallets.set(mint, walletMap);
        }

        const existing = walletMap.get(cleanAddress);
        if (!existing) {
          walletMap.set(cleanAddress, {
            walletId: wallet.walletId,
            address: cleanAddress,
            label: wallet.label,
            accumulatedUiAmount: uiAmount,
            inflowCount: 1,
            latestActivityTime: timeIso,
            signature: act.signature,
          });
        } else {
          existing.accumulatedUiAmount += uiAmount;
          existing.inflowCount += 1;
          if (timeIso && (!existing.latestActivityTime || timeIso > existing.latestActivityTime)) {
            existing.latestActivityTime = timeIso;
            existing.signature = act.signature;
          }
        }
      }
    }
  }

  const signals: ConfluenceSignal[] = [];

  for (const [mint, walletMap] of mintToWallets.entries()) {
    const participants = Array.from(walletMap.values());
    if (participants.length < minWallets) continue;

    // Sort participants by accumulated amount descending
    participants.sort((a, b) => b.accumulatedUiAmount - a.accumulatedUiAmount);

    const totalUiInflow = participants.reduce((sum, p) => sum + p.accumulatedUiAmount, 0);

    // Compute time spread
    const times = participants
      .map((p) => (p.latestActivityTime ? new Date(p.latestActivityTime).getTime() : null))
      .filter((t): t is number => typeof t === "number" && !Number.isNaN(t))
      .sort((a, b) => a - b);

    const firstTime = times.length > 0 ? new Date(times[0]!).toISOString() : null;
    const latestTime = times.length > 0 ? new Date(times[times.length - 1]!).toISOString() : null;
    const timeSpreadMinutes =
      times.length >= 2 ? Math.round((times[times.length - 1]! - times[0]!) / 60_000) : null;

    // Deterministic Confluence Scoring
    const isStrong = participants.length >= 3;
    const consensusTier: ConfluenceConsensusTier = isStrong ? "STRONG_CONSENSUS" : "DUAL_ACCUMULATION";

    // Scoring math:
    // Base: 70 for 2 wallets, 85 for 3+ wallets
    // Rapid consensus bonus: if bought within 120 minutes of each other (+10)
    // Wallet count scale: +3 per wallet above 2
    let score = isStrong ? 85 : 70;
    if (participants.length > 3) {
      score += Math.min(10, (participants.length - 3) * 3);
    }
    if (timeSpreadMinutes !== null && timeSpreadMinutes <= 120) {
      score += 10;
    } else if (timeSpreadMinutes !== null && timeSpreadMinutes <= 360) {
      score += 5;
    }

    signals.push({
      mint,
      consensusTier,
      walletCount: participants.length,
      confluenceScore: Math.min(99, score),
      totalUiInflow,
      firstAccumulatedAt: firstTime,
      latestAccumulatedAt: latestTime,
      timeSpreadMinutes,
      participants,
    });
  }

  // Sort signals: highest score first, then most wallets, then total inflow
  signals.sort((a, b) => {
    if (b.confluenceScore !== a.confluenceScore) return b.confluenceScore - a.confluenceScore;
    if (b.walletCount !== a.walletCount) return b.walletCount - a.walletCount;
    return b.totalUiInflow - a.totalUiInflow;
  });

  return signals;
}
