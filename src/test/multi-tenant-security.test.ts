import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Mock @tanstack/react-start to capture and expose handler functions for server functions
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

import { updateWallet, removeWallet } from "@/lib/wallets.functions";
import { createSupabaseOutboxDb } from "@/lib/telegram-outbox.server";
import { createSupabaseTelegramDb } from "@/lib/telegram-link.server";

describe("P0 Multi-Tenant Security & Isolation Matrix", () => {
  const USER_A_ID = "c75a7616-b570-4a61-b15d-29306c9baa03";
  const USER_B_ID = "d86b1627-c76b-4e8f-b9f3-8f06079cba14";

  const WALLET_A_ID = "1ce3478e-9ecb-4b86-bfec-eb38830c886e";

  describe("1. Tracked Wallets Tenant Boundary", () => {
    it("ensures wallet updates strictly enforce user_id boundary", async () => {
      const updateFilterCalls: { col: string; val: unknown }[] = [];
      const mockSupabase = {
        from: (table: string) => {
          expect(table).toBe("tracked_wallets");
          return {
            update: (_patch: Record<string, unknown>) => ({
              eq: (col1: string, val1: unknown) => {
                updateFilterCalls.push({ col: col1, val: val1 });
                return {
                  eq: (col2: string, val2: unknown) => {
                    updateFilterCalls.push({ col: col2, val: val2 });
                    return Promise.resolve({ error: null });
                  },
                };
              },
            }),
          };
        },
      };

      const result = await (updateWallet as any)({
        data: { id: WALLET_A_ID, label: "Malicious Rename" },
        context: { supabase: mockSupabase, userId: USER_B_ID },
      });

      expect(result.ok).toBe(true);
      // Verify update was filtered by BOTH wallet id AND user_id = USER_B_ID
      expect(updateFilterCalls).toEqual([
        { col: "id", val: WALLET_A_ID },
        { col: "user_id", val: USER_B_ID },
      ]);
    });

    it("ensures wallet deletion strictly enforces user_id boundary", async () => {
      const deleteFilterCalls: { col: string; val: unknown }[] = [];
      const mockSupabase = {
        from: (table: string) => {
          expect(table).toBe("tracked_wallets");
          return {
            delete: () => ({
              eq: (col1: string, val1: unknown) => {
                deleteFilterCalls.push({ col: col1, val: val1 });
                return {
                  eq: (col2: string, val2: unknown) => {
                    deleteFilterCalls.push({ col: col2, val: val2 });
                    return Promise.resolve({ error: null });
                  },
                };
              },
            }),
          };
        },
      };

      const result = await (removeWallet as any)({
        data: { id: WALLET_A_ID },
        context: { supabase: mockSupabase, userId: USER_B_ID },
      });

      expect(result.ok).toBe(true);
      expect(deleteFilterCalls).toEqual([
        { col: "id", val: WALLET_A_ID },
        { col: "user_id", val: USER_B_ID },
      ]);
    });
  });

  describe("2. Telegram Link & Outbox Isolation", () => {
    it("ensures outbox getUserLinkedChat is strictly bounded by authenticated user_id", async () => {
      let queriedUserId: string | null = null;
      const mockSupabase = {
        from: (table: string) => {
          expect(table).toBe("telegram_links");
          return {
            select: (cols: string) => {
              expect(cols).toBe("chat_id");
              return {
                eq: (col: string, val: unknown) => {
                  expect(col).toBe("user_id");
                  queriedUserId = String(val);
                  return {
                    maybeSingle: async () => ({
                      data: val === USER_A_ID ? { chat_id: "987654321" } : null,
                      error: null,
                    }),
                  };
                },
              };
            },
          };
        },
      };

      const outboxDb = createSupabaseOutboxDb(mockSupabase);

      // User B queries outbox link
      const resB = await outboxDb.getUserLinkedChat(USER_B_ID);
      expect(queriedUserId).toBe(USER_B_ID);
      expect(resB.chatId).toBeNull();

      // User A queries outbox link
      const resA = await outboxDb.getUserLinkedChat(USER_A_ID);
      expect(queriedUserId).toBe(USER_A_ID);
      expect(resA.chatId).toBe("987654321");
    });

    it("ensures claimPendingAlerts passes the authenticated user_id to fenced RPC", async () => {
      let rpcParams: Record<string, unknown> | null = null;
      const mockSupabase = {
        rpc: async (fn: string, params: Record<string, unknown>) => {
          expect(fn).toBe("telegram_claim_fenced_alerts");
          rpcParams = params;
          return { data: [], error: null };
        },
        from: () => ({}),
      };

      const outboxDb = createSupabaseOutboxDb(mockSupabase);
      await outboxDb.claimPendingAlerts(USER_A_ID, WALLET_A_ID, 5, 120);

      expect(rpcParams).toEqual({
        _user_id: USER_A_ID,
        _wallet_id: WALLET_A_ID,
        _limit: 5,
        _lease_seconds: 120,
      });
    });

    it("ensures telegram link tokens cannot be consumed across different chats or users", async () => {
      let rpcName = "";
      let rpcArgs: Record<string, unknown> = {};
      const mockSupabase = {
        rpc: async (fn: string, args: Record<string, unknown>) => {
          rpcName = fn;
          rpcArgs = args;
          return {
            data: {
              ok: true,
              user_id: USER_A_ID,
              chat_id: "11223344",
              already_linked: false,
            },
            error: null,
          };
        },
        from: () => ({}),
      };

      const telegramDb = createSupabaseTelegramDb(mockSupabase as any);
      const res = await telegramDb.consumeAndLink({
        tokenHash: "abcde12345".padEnd(64, "0"),
        chatId: "11223344",
      });

      expect(rpcName).toBe("telegram_consume_and_link");
      expect(rpcArgs).toEqual({
        _token_hash: "abcde12345".padEnd(64, "0"),
        _chat_id: "11223344",
      });
      expect(res.data?.ok).toBe(true);
      expect(res.data?.user_id).toBe(USER_A_ID);
    });
  });

  describe("3. Client Bundle Security: Service Role Non-Exposure", () => {
    function getAllSourceFiles(dir: string): string[] {
      const files: string[] = [];
      const entries = readdirSync(dir);
      for (const entry of entries) {
        const fullPath = join(dir, entry);
        const st = statSync(fullPath);
        if (st.isDirectory()) {
          files.push(...getAllSourceFiles(fullPath));
        } else if (/\.(tsx|ts|jsx|js)$/.test(entry) && !entry.includes(".test.")) {
          files.push(fullPath);
        }
      }
      return files;
    }

    it("verifies that client routes and components NEVER import client.server.ts", () => {
      const clientDirs = [
        join(process.cwd(), "src/routes"),
        join(process.cwd(), "src/components"),
      ];

      for (const dir of clientDirs) {
        const files = getAllSourceFiles(dir);
        for (const file of files) {
          const content = readFileSync(file, "utf8");
          expect(content).not.toMatch(/client\.server/i);
          expect(content).not.toMatch(/supabaseAdmin/);
          expect(content).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
          expect(content).not.toMatch(/SUPABASE_SECRET_KEY/);
        }
      }
    });

    it("verifies that router.tsx and start.ts never reference server-only modules", () => {
      const routerFile = readFileSync(join(process.cwd(), "src/router.tsx"), "utf8");
      expect(routerFile).not.toContain("client.server");
      expect(routerFile).not.toContain("supabaseAdmin");
      expect(routerFile).not.toContain("SERVICE_ROLE");
      expect(routerFile).not.toContain("SECRET_KEY");

      const startFile = readFileSync(join(process.cwd(), "src/start.ts"), "utf8");
      expect(startFile).not.toContain("client.server");
      expect(startFile).not.toContain("supabaseAdmin");
      expect(startFile).not.toContain("SERVICE_ROLE");
      expect(startFile).not.toContain("SECRET_KEY");
    });
  });
});
