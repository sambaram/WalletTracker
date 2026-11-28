/**
 * Token Radar server function — "paste a mint, see the wallets holding it".
 *
 * Authenticated only: this spends RPC credits on user-typed input, so it must
 * never be callable anonymously. The read runs inside the interactive lane
 * (`withHumanRead`) so it is scheduled ahead of cron/backfill traffic and refuses
 * fast instead of hanging the page.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { withHumanRead } from "./rpc-read-context.server";
import { fetchTokenTopHolders, type TokenHoldersSnapshot } from "./token-holders.server";

const tokenHoldersSchema = z.object({
  mint: z
    .string()
    .trim()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "Not a valid Solana token mint address"),
});

export type TokenMarketInfo = {
  symbol: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
};

export type TokenRadarResponse =
  | { ok: true; snapshot: TokenHoldersSnapshot; market: TokenMarketInfo | null }
  | { ok: false; error: string };

export const getTokenHolders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => tokenHoldersSchema.parse(data))
  .handler(async ({ data }): Promise<TokenRadarResponse> => {
    let result: Awaited<ReturnType<typeof fetchTokenTopHolders>>;
    try {
      result = await withHumanRead(
        "token-holders",
        () => fetchTokenTopHolders(data.mint, { limit: 10 }),
        { entityKey: data.mint },
      );
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error && /deadline|capacity|queue/i.test(error.message)
            ? "The RPC read plane is busy right now. Try again in a second."
            : "Could not resolve this token right now.",
      };
    }

    if (!result.ok) {
      return { ok: false, error: result.message };
    }

    // Market decoration is best-effort: holder data must render even if the price
    // feed is down.
    let market: TokenMarketInfo | null = null;
    try {
      const { resolveTokenMarketSnapshots } = await import("./token-intelligence.server");
      const snapshots = await resolveTokenMarketSnapshots([data.mint]);
      const entry = snapshots[data.mint];
      if (entry) {
        market = {
          symbol: entry.symbol ?? null,
          priceUsd: entry.priceUsd ?? null,
          marketCapUsd: entry.marketCapUsd ?? null,
        };
      }
    } catch {
      market = null;
    }

    return { ok: true, snapshot: result.snapshot, market };
  });
