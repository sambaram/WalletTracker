import { describe, expect, it, vi } from "vitest";
import { loadCuratedSmartMoneyFeed } from "./smart-money-feed";

const WALLET_A = "2MxsByU3X5gMaqwaNZYUZnHFTpB6yCMfUxxCoeWvWQ8J";
const WALLET_B = "FZU5bqYanpBuBzGDHshQL9rZb8PYS45tyP9q44eQpGsK";

function compactRow(address: string, signature: string) {
  return {
    address,
    signature,
    block_time: "2026-11-28T00:00:00.000Z",
    status: "success",
    classification: "swap",
    sol_delta_lamports: "-1000000000",
    token_deltas: [],
    created_at: "2026-11-28T00:00:00.000Z",
  };
}

describe("loadCuratedSmartMoneyFeed", () => {
  it("uses the compact feed when available", async () => {
    const rpc = vi.fn(async (_name: string, args?: Record<string, unknown>) => ({
      data: [
        compactRow(String(args?.["p_address"]), `sig-${String(args?.["p_address"]).slice(0, 4)}`),
      ],
      error: null,
    }));

    const result = await loadCuratedSmartMoneyFeed({ rpc }, [WALLET_A, WALLET_B]);

    expect(result.source).toBe("compact");
    expect(result.rowsRead).toBe(2);
    expect(result.partialAddresses.size).toBe(0);
    expect(result.activityByAddress.get(WALLET_A)?.[0]?.signature).toBe("sig-2Mxs");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("falls back to one bounded legacy request per curated wallet", async () => {
    const rpc = vi.fn(async (name: string, args?: Record<string, unknown>) => {
      if (name === "list_curated_smart_money_activity") {
        return {
          data: null,
          error: {
            code: "PGRST202",
            message: "Could not find the function public.list_curated_smart_money_activity",
          },
        };
      }
      const address = String(args?.["p_address"]);
      return {
        data: [
          {
            ...compactRow(address, `sig-${address.slice(0, 4)}`),
            id: `row-${address.slice(0, 4)}`,
            label: "Smart Money",
            tagline: null,
            display_rank: 1,
            slot: null,
            fee_lamports: null,
          },
        ],
        error: null,
      };
    });

    const result = await loadCuratedSmartMoneyFeed({ rpc }, [WALLET_A, WALLET_B]);

    expect(result.source).toBe("legacy");
    expect(result.rowsRead).toBe(2);
    expect(result.partialAddresses.size).toBe(2);
    expect(result.activityByAddress.size).toBe(2);
    expect(rpc).toHaveBeenCalledTimes(4);
  });

  it("does not hide non-schema feed failures", async () => {
    const rpc = vi.fn(async () => ({
      data: null,
      error: { code: "XX000", message: "database unavailable" },
    }));

    await expect(loadCuratedSmartMoneyFeed({ rpc }, [WALLET_A])).rejects.toThrow(
      "database unavailable",
    );
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
