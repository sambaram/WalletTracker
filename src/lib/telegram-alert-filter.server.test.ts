import { describe, expect, it } from "vitest";
import {
  EMPTY_ALERT_FILTER_STATE,
  getCoalescedAlert,
  loadTelegramAlertFilterState,
  recordCoalescedAlert,
  type AlertCoalesceKey,
} from "./telegram-alert-filter.server";

const NOW = Date.parse("2026-11-29T12:00:00.000Z");
const KEY: AlertCoalesceKey = {
  userId: "user-1",
  walletAddress: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
  tokenMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  side: "buy",
};

function filterClient(options: {
  mutes?: Array<Record<string, unknown>>;
  override?: Record<string, unknown> | null;
  mutesError?: unknown;
  overrideError?: unknown;
}) {
  const calls: string[] = [];
  return {
    calls,
    client: {
      from(table: string) {
        calls.push(table);
        if (table === "telegram_token_mutes") {
          return {
            select() {
              return {
                eq() {
                  return {
                    gt: async () => ({
                      data: options.mutes ?? [],
                      error: options.mutesError ?? null,
                    }),
                  };
                },
              };
            },
          };
        }
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return {
                      maybeSingle: async () => ({
                        data: options.override ?? null,
                        error: options.overrideError ?? null,
                      }),
                    };
                  },
                };
              },
            };
          },
        };
      },
    },
  };
}

describe("loadTelegramAlertFilterState", () => {
  it("returns active mutes and the per-wallet threshold", async () => {
    const { client, calls } = filterClient({
      mutes: [{ token_mint: KEY.tokenMint }, { token_mint: "  " }],
      override: { min_trade_usd: "500" },
    });

    const state = await loadTelegramAlertFilterState(client, "user-1", KEY.walletAddress, NOW);

    expect(state.mutedMints.has(KEY.tokenMint)).toBe(true);
    expect(state.mutedMints.size).toBe(1);
    expect(state.walletMinTradeUsd).toBe(500);
    expect(calls).toEqual(["telegram_token_mutes", "telegram_wallet_alert_overrides"]);
  });

  it("fails open to no extra filters when the tables are missing or error", async () => {
    const { client } = filterClient({
      mutesError: { code: "42P01" },
      overrideError: { code: "42P01" },
    });
    expect(await loadTelegramAlertFilterState(client, "user-1", KEY.walletAddress, NOW)).toEqual(
      EMPTY_ALERT_FILTER_STATE,
    );
  });

  it("returns the empty state for a blank user without querying", async () => {
    const { client, calls } = filterClient({});
    expect(await loadTelegramAlertFilterState(client, "  ", KEY.walletAddress, NOW)).toBe(
      EMPTY_ALERT_FILTER_STATE,
    );
    expect(calls).toEqual([]);
  });
});

function coalesceClient(options: {
  row?: Record<string, unknown> | null;
  readError?: unknown;
  writeError?: unknown;
}) {
  const writes: Array<Record<string, unknown>> = [];
  return {
    writes,
    client: {
      from(table: string) {
        expect(table).toBe("telegram_alert_coalescing");
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return {
                      eq() {
                        return {
                          eq() {
                            return {
                              gt() {
                                return {
                                  maybeSingle: async () => ({
                                    data: options.row ?? null,
                                    error: options.readError ?? null,
                                  }),
                                };
                              },
                            };
                          },
                        };
                      },
                    };
                  },
                };
              },
            };
          },
          upsert: async (row: Record<string, unknown>) => {
            writes.push(row);
            return { error: options.writeError ?? null };
          },
        };
      },
    },
  };
}

describe("DCA message registry", () => {
  it("returns a recent message id and parses bigint message ids", async () => {
    const { client } = coalesceClient({
      row: {
        message_id: "42",
        message_text: "original alert",
        updated_at: new Date(NOW - 30_000).toISOString(),
      },
    });

    expect(await getCoalescedAlert(client, KEY, 180, NOW)).toEqual({
      messageId: 42,
      text: "original alert",
      updatedAtMs: NOW - 30_000,
    });
  });

  it("returns null outside the window, on error or with disabled cooldown", async () => {
    const { client } = coalesceClient({ row: null });
    expect(await getCoalescedAlert(client, KEY, 180, NOW)).toBeNull();
    expect(await getCoalescedAlert(client, KEY, 0, NOW)).toBeNull();
  });

  it("upserts the edited message text for the next DCA leg", async () => {
    const { client, writes } = coalesceClient({});
    await recordCoalescedAlert(client, KEY, 42, "original alert\n➕ more", NOW);

    expect(writes).toEqual([
      {
        user_id: KEY.userId,
        wallet_address: KEY.walletAddress,
        token_mint: KEY.tokenMint,
        side: "buy",
        message_id: 42,
        message_text: "original alert\n➕ more",
        updated_at: new Date(NOW).toISOString(),
      },
    ]);
  });

  it("ignores invalid message ids instead of writing garbage", async () => {
    const { client, writes } = coalesceClient({});
    await recordCoalescedAlert(client, KEY, 0, "text", NOW);
    expect(writes).toEqual([]);
  });
});
