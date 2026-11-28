import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { normalizeSupabaseClientConfig } from "../src/integrations/supabase/client";
import { CURATED_WHALE_WALLETS } from "../src/lib/curated-wallets";
import { loadCuratedSmartMoneyFeed, type SmartMoneyRpcClient } from "../src/lib/smart-money-feed";
import { calculateWallet7DayMetrics } from "../src/lib/wallet-leaderboard-algo";

type Env = Record<string, string>;

function readPublicEnv(): Env {
  for (const filename of [".env", ".env.local", ".env.production.local"]) {
    try {
      const values: Env = {};
      for (const line of readFileSync(filename, "utf8").split(/\r?\n/)) {
        const match = line.match(/^\s*([^#=\s][^=]*)\s*=\s*(.*)$/);
        if (!match) continue;
        values[match[1]!.trim()] = match[2]!.trim().replace(/^["']|["']$/g, "");
      }
      if (values["VITE_SUPABASE_URL"] && values["VITE_SUPABASE_PUBLISHABLE_KEY"]) {
        return values;
      }
    } catch {
      // Try the next local environment file.
    }
  }
  return {};
}

async function main(): Promise<void> {
  const env = { ...readPublicEnv(), ...process.env };
  const configuredUrl =
    env["NEXT_PUBLIC_SUPABASE_URL"] || env["VITE_SUPABASE_URL"] || env["SUPABASE_URL"];
  const configuredKey =
    env["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"] ||
    env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] ||
    env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    env["SUPABASE_PUBLISHABLE_KEY"] ||
    env["SUPABASE_ANON_KEY"];

  if (!configuredUrl || !configuredKey) {
    throw new Error(
      "Missing public Supabase configuration. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.",
    );
  }
  const { url, key } = normalizeSupabaseClientConfig(configuredUrl, configuredKey);

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const addresses = CURATED_WHALE_WALLETS.map((wallet) => wallet.address);
  const feed = await loadCuratedSmartMoneyFeed(
    supabase as unknown as SmartMoneyRpcClient,
    addresses,
  );

  const wallets = CURATED_WHALE_WALLETS.map((wallet) => {
    const metrics = calculateWallet7DayMetrics(
      feed.activityByAddress.get(wallet.address) ?? [],
      wallet.address,
      wallet.label,
    );
    return {
      label: wallet.label,
      address: wallet.address,
      activityRows: metrics.activityCount,
      closedTrades: metrics.totalTrades,
      winRate: metrics.totalTrades > 0 ? metrics.winRate : null,
      realizedPnlSol: metrics.totalTrades > 0 ? metrics.totalProfitSol : null,
      unpricedSellsExcluded: metrics.unpricedSellCount ?? 0,
    };
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        source: feed.source,
        rowsRead: feed.rowsRead,
        wallets,
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  console.error(
    `[smart-money verification failed] ${error instanceof Error ? error.message : error}`,
  );
  console.error(
    "Apply migrations 0019_curated_whale_wallets.sql and 0027_smart_money_compact_feed.sql, then retry.",
  );
  process.exitCode = 1;
});
