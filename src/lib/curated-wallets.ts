/**
 * Curated smart-money whale catalog (Window 1).
 *
 * Single application-facing source of truth for the five wallets seeded by
 * `drizzle/migrations/0019_curated_whale_wallets.sql`. The SQL file is the
 * database source of truth; `curated-wallets-sql.test.ts` pins the two
 * together so they cannot drift.
 *
 * The addresses come from the public Dune dashboard "Smart Money Accumulation
 * — Solana" (repeat-winner set): >= $1,000 realized profit on 3+ distinct
 * tokens, fewer than 4,000 lifetime trades, net-positive, flagged bot clusters
 * excluded. They were re-verified against Solana mainnet RPC on 2026-11-24.
 *
 * Deliberately NO PnL / balance / win-rate numbers here: those are live,
 * drifting facts and must be computed from `wallet_activity`, never frozen into
 * a label. Labels are stable, descriptive, and used by the public catalog.
 *
 * This module is client-safe (no Node imports) so landing-page cards, hero
 * chips, and server code can share the exact same list.
 */

/**
 * Reserved, non-login owner UUID for system-owned catalog rows.
 *
 * Must match the literal in migration 0019 (`ensure_curated_tracked_wallets`,
 * `list_curated_wallet_activity`) and in `cron-worker.server.ts`. No real
 * Supabase Auth user can be issued this `sub`, so clients can never claim the
 * catalog wallets as their own.
 */
export const CURATED_WALLET_OWNER_ID = "cade1700-0000-4000-8000-00000000cade" as const;

/**
 * Tag applied to every catalog-backed `tracked_wallets` row. The cron worker
 * uses `(user_id = CURATED_WALLET_OWNER_ID) AND tags @> {curated}` to refresh
 * the public feed before the fair per-user batch.
 */
export const CURATED_WALLET_TAG = "curated" as const;

export interface CuratedWhaleWallet {
  readonly address: string;
  readonly label: string;
  readonly tagline: string;
  /** 1-based presentation order; matches `curated_wallets.display_rank`. */
  readonly displayRank: number;
}

export const CURATED_WHALE_WALLETS: readonly CuratedWhaleWallet[] = [
  {
    address: "2MxsByU3X5gMaqwaNZYUZnHFTpB6yCMfUxxCoeWvWQ8J",
    label: "Smart Money 01",
    tagline:
      "Repeat-winner wallet · realized profit on 3+ tokens · curated from the Dune smart-money set",
    displayRank: 1,
  },
  {
    address: "FZU5bqYanpBuBzGDHshQL9rZb8PYS45tyP9q44eQpGsK",
    label: "Smart Money 02",
    tagline:
      "Repeat-winner wallet · realized profit on 3+ tokens · curated from the Dune smart-money set",
    displayRank: 2,
  },
  {
    address: "28pryh85shDtwFWoU2PyWSdaTveKkDSr2AkRxQGEarBW",
    label: "Smart Money 03",
    tagline:
      "Repeat-winner wallet · realized profit on 3+ tokens · curated from the Dune smart-money set",
    displayRank: 3,
  },
  {
    address: "CxLqd89BRrFBSvfxiFmTDgx3yRCoWvxbKLFvoeiBLwU1",
    label: "Smart Money 04",
    tagline:
      "Repeat-winner wallet · realized profit on 3+ tokens · curated from the Dune smart-money set",
    displayRank: 4,
  },
  {
    address: "Bdrs3hKcEe4PpM91risoYm5YKceQ7tsaovs4otog6HBz",
    label: "Smart Money 05",
    tagline:
      "Repeat-winner wallet · realized profit on 3+ tokens · curated from the Dune smart-money set",
    displayRank: 5,
  },
] as const;

/** Maximum catalog size that fits the synthetic owner's Pro (25-wallet) limit. */
export const CURATED_WALLET_MAX = 25 as const;
