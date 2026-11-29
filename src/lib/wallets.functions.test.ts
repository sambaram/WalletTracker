import { describe, it, expect, vi, beforeEach } from "vitest";

// Hoist interception registry for createServerFn so we can execute the actual
// handlers and inputValidators registered by wallets.functions.ts in unit tests.
const serverFnRegistry = vi.hoisted(() => {
  const fns: Array<{
    validator?: ((d: unknown) => unknown) | undefined;
    handler?: ((args: { data: unknown; context: unknown }) => Promise<unknown>) | undefined;
  }> = [];

  function createServerFnMock() {
    let validatorFn: ((d: unknown) => unknown) | undefined;
    const builder = {
      middleware: () => builder,
      inputValidator: (v: (d: unknown) => unknown) => {
        validatorFn = v;
        return builder;
      },
      validator: (v: (d: unknown) => unknown) => {
        validatorFn = v;
        return builder;
      },
      handler: (fn: (args: { data: unknown; context: unknown }) => Promise<unknown>) => {
        const entry = { validator: validatorFn, handler: fn };
        fns.push(entry);
        const invoker = async (opts: { data?: unknown; context?: unknown }) => {
          const validated = entry.validator ? entry.validator(opts.data) : opts.data;
          return entry.handler({ data: validated, context: opts.context });
        };
        (invoker as unknown as Record<string, unknown>)["_entry"] = entry;
        return invoker;
      },
    };
    return builder;
  }

  return { fns, createServerFnMock };
});

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-start")>();
  return {
    ...actual,
    createServerFn: serverFnRegistry.createServerFnMock,
  };
});

// The on-chain mint guard is covered in token-address-guard.test.ts; stub it
// here so addWallet tests never hit the network.
const addressGuardMock = vi.hoisted(() => ({
  assertTrackableWalletAddress: vi.fn(
    async (_address: string): Promise<{ ok: true } | { ok: false; error: string }> => ({
      ok: true,
    }),
  ),
}));

vi.mock("./token-address-guard.server", () => addressGuardMock);

// Import the server functions under test (production code remains 100% untouched)
import {
  addWallet,
  normalizeWalletTags,
  removeWallet,
  suggestWalletGroup,
  updateWallet,
  WALLET_GROUP_SUGGESTIONS,
} from "./wallets.functions";

describe("wallets.functions unit tests", () => {
  const USER_ID = "11111111-2222-3333-4444-555555555555";
  const WALLET_ID = "99999999-8888-7777-6666-555555555555";
  const VALID_SOLANA_ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
  const INVALID_SOLANA_ADDRESS = "0xInvalidSolanaAddressNotBase58";

  function createMockSupabase(overrides: {
    existingRow?: { id: string } | null;
    insertResult?: {
      data: { id: string } | null;
      error: { message: string; code?: string } | null;
    };
    updateResult?: { error: { message: string; code?: string } | null };
    deleteResult?: { error: { message: string; code?: string } | null };
    onInsert?: (row: unknown) => void;
    onUpdate?: (patch: unknown, filters: Record<string, unknown>) => void;
    onDelete?: (filters: Record<string, unknown>) => void;
  }) {
    return {
      from: vi.fn((table: string) => {
        if (table !== "tracked_wallets") {
          throw new Error(`Unexpected table ${table}`);
        }
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({
                  data: overrides.existingRow ?? null,
                  error: null,
                })),
              })),
            })),
          })),
          insert: vi.fn((row: unknown) => {
            overrides.onInsert?.(row);
            return {
              select: vi.fn(() => ({
                single: vi.fn(async () => {
                  return (
                    overrides.insertResult ?? {
                      data: { id: WALLET_ID },
                      error: null,
                    }
                  );
                }),
              })),
            };
          }),
          update: vi.fn((patch: unknown) => {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq: vi.fn((col: string, val: unknown) => {
                filters[col] = val;
                return chain;
              }),
              then: (resolve: (v: unknown) => unknown) => {
                overrides.onUpdate?.(patch, filters);
                return Promise.resolve(overrides.updateResult ?? { error: null }).then(resolve);
              },
            };
            return chain;
          }),
          delete: vi.fn(() => {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq: vi.fn((col: string, val: unknown) => {
                filters[col] = val;
                return chain;
              }),
              then: (resolve: (v: unknown) => unknown) => {
                overrides.onDelete?.(filters);
                return Promise.resolve(overrides.deleteResult ?? { error: null }).then(resolve);
              },
            };
            return chain;
          }),
        };
      }),
    };
  }

  describe("addWallet", () => {
    it("rejects an invalid Solana address at schema validation before database call", async () => {
      const mockSupabase = createMockSupabase({});
      await expect(
        (addWallet as any)({
          data: { address: INVALID_SOLANA_ADDRESS },
          context: { userId: USER_ID, supabase: mockSupabase },
        }),
      ).rejects.toThrow(/Not a valid Solana public address/);

      expect(mockSupabase.from).not.toHaveBeenCalled();
    });

    it("rejects an SPL token mint before any database write", async () => {
      addressGuardMock.assertTrackableWalletAddress.mockResolvedValueOnce({
        ok: false,
        error: "This address is an SPL token mint, not a wallet.",
      });
      const mockSupabase = createMockSupabase({});

      const res = await (addWallet as any)({
        data: { address: VALID_SOLANA_ADDRESS },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({
        ok: false,
        error: "This address is an SPL token mint, not a wallet.",
      });
      expect(addressGuardMock.assertTrackableWalletAddress).toHaveBeenLastCalledWith(
        VALID_SOLANA_ADDRESS,
      );
      expect(mockSupabase.from).not.toHaveBeenCalled();
    });

    it("successfully inserts a valid Solana address and returns id", async () => {
      let insertedRow: any = null;
      const mockSupabase = createMockSupabase({
        insertResult: { data: { id: "new-wallet-uuid" }, error: null },
        onInsert: (row) => {
          insertedRow = row;
        },
      });

      const res = await (addWallet as any)({
        data: {
          address: `  ${VALID_SOLANA_ADDRESS}  `,
          label: "Whale alpha",
          tags: ["smart", "dex"],
          notes: "Tracks high volume swaps",
        },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({ ok: true, id: "new-wallet-uuid" });
      expect(insertedRow).toMatchObject({
        user_id: USER_ID,
        address: VALID_SOLANA_ADDRESS,
        label: "Whale alpha",
        tags: ["smart", "dex", "whale"],
        notes: "Tracks high volume swaps",
      });
      expect(typeof insertedRow.checkpoint_at).toBe("string");
    });

    it("normalizes selected wallet groups into a canonical tag and suggested label", async () => {
      let insertedRow: any = null;
      const mockSupabase = createMockSupabase({
        insertResult: { data: { id: "grouped-wallet" }, error: null },
        onInsert: (row) => {
          insertedRow = row;
        },
      });

      const res = await (addWallet as any)({
        data: {
          address: VALID_SOLANA_ADDRESS,
          tags: ["Whale", "whale", "DeFi Research"],
          group: "Smart Money",
        },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({ ok: true, id: "grouped-wallet" });
      expect(insertedRow).toMatchObject({
        label: "Smart Money",
        tags: ["whale", "defi-research", "smart-money"],
      });
    });

    it("returns the existing watchlist id before insert when the address already exists", async () => {
      const onInsert = vi.fn();
      const mockSupabase = createMockSupabase({
        existingRow: { id: "existing-wallet-id" },
        onInsert,
      });

      const res = await (addWallet as any)({
        data: { address: VALID_SOLANA_ADDRESS },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({ ok: true, id: "existing-wallet-id" });
      expect(onInsert).not.toHaveBeenCalled();
    });

    it("resolves the existing id after a duplicate-key race for authenticated users", async () => {
      const mockSupabase = createMockSupabase({
        existingRow: { id: "raced-wallet-id" },
        insertResult: {
          data: null,
          error: { code: "23505", message: "duplicate key value violates unique constraint" },
        },
      });
      // The preflight duplicate read must not find the row; the post-race lookup must.
      let selectCalls = 0;
      const originalFrom = mockSupabase.from;
      mockSupabase.from = vi.fn((table: string) => {
        const result = originalFrom(table);
        const originalSelect = result.select;
        result.select = vi.fn(() => {
          selectCalls++;
          const chain = originalSelect();
          if (selectCalls === 1) {
            chain.eq().eq().maybeSingle = vi.fn(async () => ({
              data: null,
              error: null,
            }));
          }
          return chain;
        });
        return result;
      }) as typeof mockSupabase.from;

      const res = await (addWallet as any)({
        data: { address: VALID_SOLANA_ADDRESS },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({ ok: true, id: "raced-wallet-id" });
    });

    it("maps duplicate-wallet database error 23505 to user-facing error message", async () => {
      const mockSupabase = createMockSupabase({
        insertResult: {
          data: null,
          error: { code: "23505", message: "duplicate key value violates unique constraint" },
        },
      });

      const res = await (addWallet as any)({
        data: { address: VALID_SOLANA_ADDRESS },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({
        ok: false,
        error: "This wallet is already on your watchlist.",
      });
    });

    it("maps WALLET_LIMIT_REACHED database trigger exception to plan limit upgrade message", async () => {
      const mockSupabase = createMockSupabase({
        insertResult: {
          data: null,
          error: { code: "P0001", message: "WALLET_LIMIT_REACHED" },
        },
      });

      const res = await (addWallet as any)({
        data: { address: VALID_SOLANA_ADDRESS },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({
        ok: false,
        error: "You've reached your plan's wallet limit. Upgrade to track more.",
      });
    });

    it("allows Pro wallet users to add up to 100 wallets without being blocked by free 3-wallet limit", async () => {
      const mockSupabase = createMockSupabase({
        insertResult: {
          data: null,
          error: { code: "P0001", message: "WALLET_LIMIT_REACHED" },
        },
      });

      const res = await (addWallet as any)({
        data: { address: VALID_SOLANA_ADDRESS, isPro: true },
        context: {
          userId: `wallet-${VALID_SOLANA_ADDRESS}`,
          walletAddress: VALID_SOLANA_ADDRESS,
          isWalletAuth: true,
          supabase: mockSupabase,
        },
      });

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.id).toBeDefined();
      }
    });

    it("enforces 100-wallet maximum cap for Pro tier when capacity is genuinely exhausted", async () => {
      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === "tracked_wallets") {
            return {
              select: vi.fn((col?: string, opts?: any) => {
                if (opts?.count === "exact" && opts?.head === true) {
                  return {
                    eq: vi.fn().mockResolvedValue({ count: 100, error: null }),
                  };
                }
                return {
                  eq: vi.fn().mockReturnValue({
                    eq: vi.fn().mockReturnValue({
                      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
                    }),
                  }),
                };
              }),
              insert: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: null,
                    error: { code: "P0001", message: "WALLET_LIMIT_REACHED" },
                  }),
                }),
              }),
            };
          }
          return {
            update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
            upsert: vi.fn().mockResolvedValue({ error: null }),
          };
        }),
      };

      const res = await (addWallet as any)({
        data: { address: VALID_SOLANA_ADDRESS, isPro: true },
        context: {
          userId: `wallet-${VALID_SOLANA_ADDRESS}`,
          walletAddress: VALID_SOLANA_ADDRESS,
          isWalletAuth: true,
          supabase: mockSupabase,
        },
      });

      expect(res).toEqual({
        ok: false,
        error: "You've reached your Pro plan limit of 100 tracked wallets.",
      });
    });

    it("handles unexpected database error codes safely without leaking internals", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const mockSupabase = createMockSupabase({
        insertResult: {
          data: null,
          error: { code: "42P01", message: "relation does not exist" },
        },
      });

      const res = await (addWallet as any)({
        data: { address: VALID_SOLANA_ADDRESS },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({
        ok: false,
        error: "Could not add wallet. Please try again.",
      });
      expect(consoleSpy).toHaveBeenCalledWith("addWallet", "42P01");
      consoleSpy.mockRestore();
    });
  });

  describe("updateWallet", () => {
    it("rejects non-UUID wallet id at schema validation", async () => {
      const mockSupabase = createMockSupabase({});
      await expect(
        (updateWallet as any)({
          data: { id: "not-a-uuid", label: "Updated" },
          context: { userId: USER_ID, supabase: mockSupabase },
        }),
      ).rejects.toThrow();

      expect(mockSupabase.from).not.toHaveBeenCalled();
    });

    it("successfully updates wallet attributes filtered strictly by user_id and id", async () => {
      let updatedPatch: any = null;
      let appliedFilters: any = null;
      const mockSupabase = createMockSupabase({
        updateResult: { error: null },
        onUpdate: (patch, filters) => {
          updatedPatch = patch;
          appliedFilters = filters;
        },
      });

      const res = await (updateWallet as any)({
        data: {
          id: WALLET_ID,
          label: "Renamed",
          tags: ["alpha"],
          is_paused: true,
        },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({ ok: true });
      expect(updatedPatch).toEqual({
        label: "Renamed",
        tags: ["alpha"],
        is_paused: true,
      });
      expect(appliedFilters).toEqual({
        id: WALLET_ID,
        user_id: USER_ID,
      });
    });

    it("returns error message when database update fails", async () => {
      const mockSupabase = createMockSupabase({
        updateResult: { error: { message: "Database connection lost", code: "08006" } },
      });

      const res = await (updateWallet as any)({
        data: { id: WALLET_ID, label: "Renamed" },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({
        ok: false,
        error: "Could not update wallet.",
      });
    });
  });

  describe("removeWallet", () => {
    it("rejects non-UUID wallet id at schema validation", async () => {
      const mockSupabase = createMockSupabase({});
      await expect(
        (removeWallet as any)({
          data: { id: "invalid-id" },
          context: { userId: USER_ID, supabase: mockSupabase },
        }),
      ).rejects.toThrow();

      expect(mockSupabase.from).not.toHaveBeenCalled();
    });

    it("successfully deletes wallet filtered strictly by id and caller user_id", async () => {
      let appliedFilters: any = null;
      const mockSupabase = createMockSupabase({
        deleteResult: { error: null },
        onDelete: (filters) => {
          appliedFilters = filters;
        },
      });

      const res = await (removeWallet as any)({
        data: { id: WALLET_ID },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({ ok: true });
      expect(appliedFilters).toEqual({
        id: WALLET_ID,
        user_id: USER_ID,
      });
    });

    it("returns error message when database delete fails", async () => {
      const mockSupabase = createMockSupabase({
        deleteResult: { error: { message: "Foreign key violation", code: "23503" } },
      });

      const res = await (removeWallet as any)({
        data: { id: WALLET_ID },
        context: { userId: USER_ID, supabase: mockSupabase },
      });

      expect(res).toEqual({
        ok: false,
        error: "Could not remove wallet.",
      });
    });
  });

  describe("wallet tag and group helpers", () => {
    it("deduplicates tags case-insensitively and normalizes whitespace", () => {
      expect(
        normalizeWalletTags([" Smart  Money ", "smart_money", "Research", "research"]),
      ).toEqual(["smart-money", "research"]);
    });

    it("suggests one of the supported watchlist groups from labels and tags", () => {
      expect(suggestWalletGroup({ label: "Cá voi alpha" })).toBe("Whale");
      expect(suggestWalletGroup({ tags: ["cá voi"] })).toBe("Whale");
      expect(suggestWalletGroup({ tags: ["smart_money"] })).toBe("Smart Money");
      expect(suggestWalletGroup({ label: "Research desk" })).toBe("Research");
      expect(suggestWalletGroup({ label: "Personal wallet" })).toBeNull();
      expect(WALLET_GROUP_SUGGESTIONS).toEqual(["Whale", "Smart Money", "Research"]);
    });
  });
});
