import { beforeEach, describe, expect, it } from "vitest";
import {
  getBuyerConsensusForActivity,
  getTokenBuyerConsensus,
  resetTokenBuyerConsensusCache,
  TOKEN_BUYER_WINDOW_HOURS,
} from "./token-buyer-consensus.server";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // BONK
const QUOTE_MINT = "So11111111111111111111111111111111111111112"; // WSOL

function makeClient(
  options: {
    data?: unknown;
    error?: { code?: string; message?: string } | null;
  } = {},
) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const client = {
    async rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      return { data: options.data ?? [], error: options.error ?? null };
    },
  };
  return { client: client as never, calls };
}

describe("token-buyer-consensus: counts", () => {
  beforeEach(() => resetTokenBuyerConsensusCache());

  it("parses numeric and string counts into a bounded consensus", async () => {
    const { client, calls } = makeClient({
      data: [{ kol_bought: 7, wallets_bought: "12" }],
    });

    const result = await getTokenBuyerConsensus(MINT, { client });

    expect(result).toEqual({ kolBuyers: 7, walletBuyers: 12, windowHours: 24 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.fn).toBe("token_buyer_consensus");
    expect(calls[0]?.args["p_mint"]).toBe(MINT);
    expect(typeof calls[0]?.args["p_since"]).toBe("string");
  });

  it("caches per token so an alert burst costs one query", async () => {
    const { client, calls } = makeClient({ data: [{ kol_bought: 3, wallets_bought: 5 }] });

    await getTokenBuyerConsensus(MINT, { client });
    await getTokenBuyerConsensus(MINT, { client });

    expect(calls).toHaveLength(1);
  });

  it("never queries quote assets or invalid mints", async () => {
    const { client, calls } = makeClient({ data: [{ kol_bought: 1, wallets_bought: 1 }] });

    await expect(getTokenBuyerConsensus(QUOTE_MINT, { client })).resolves.toBeNull();
    await expect(getTokenBuyerConsensus("not-a-mint", { client })).resolves.toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("returns null (and caches it) when the migration/function is missing", async () => {
    const { client, calls } = makeClient({
      error: { code: "PGRST202", message: "Could not find the function" },
    });

    await expect(getTokenBuyerConsensus(MINT, { client })).resolves.toBeNull();
    await expect(getTokenBuyerConsensus(MINT, { client })).resolves.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("clamps the window to a sane bound", async () => {
    const { client, calls } = makeClient({ data: [{ kol_bought: 0, wallets_bought: 0 }] });

    const result = await getTokenBuyerConsensus(MINT, { client, hours: 999 });

    expect(result).toEqual({ kolBuyers: 0, walletBuyers: 0, windowHours: 168 });
    const since = Date.parse(String(calls[0]?.args["p_since"]));
    const expected = Date.now() - 168 * 60 * 60 * 1000;
    expect(Math.abs(since - expected)).toBeLessThan(5_000);
  });

  it("exposes the default 24h window", () => {
    expect(TOKEN_BUYER_WINDOW_HOURS).toBe(24);
  });
});

describe("token-buyer-consensus: activity gate", () => {
  beforeEach(() => resetTokenBuyerConsensusCache());

  it("does not query for SELL, non-swap, or missing-mint activity", async () => {
    const { client, calls } = makeClient({ data: [{ kol_bought: 1, wallets_bought: 1 }] });

    await expect(
      getBuyerConsensusForActivity({
        token_mint: MINT,
        classification: "swap",
        swap_direction: "sell",
      }),
    ).resolves.toBeNull();
    await expect(
      getBuyerConsensusForActivity({
        token_mint: MINT,
        classification: "transfer",
        swap_direction: null,
      }),
    ).resolves.toBeNull();
    await expect(
      getBuyerConsensusForActivity({
        token_mint: "",
        classification: "swap",
        swap_direction: "buy",
      }),
    ).resolves.toBeNull();

    expect(calls).toHaveLength(0);
    expect(client).toBeDefined();
  });
});
