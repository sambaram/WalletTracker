import { describe, expect, it } from "vitest";
import {
  addTelegramTrackedWallet,
  buildTelegramLoginUrl,
  consumeTelegramLoginToken,
  createTelegramLoginToken,
  createTelegramMagicLoginUrl,
  ensureTelegramUser,
  formatTelegramUserUuid,
  hashTelegramLoginToken,
  normalizeTelegramLoginNextPath,
  normalizeTelegramWalletLabel,
  resolveTelegramWebOrigin,
  telegramSyntheticEmail,
} from "./telegram-identity.server";

const CHAT_ID = "778899";
const WALLET = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";

function identityClient(options: {
  linkedUserId?: string | null;
  upsertError?: unknown;
  createError?: unknown;
}) {
  const calls: { createUser?: Record<string, unknown>; upsert?: Record<string, unknown> } = {};
  return {
    calls,
    client: {
      from(table: string) {
        expect(table).toBe("telegram_links");
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => ({
                    data: options.linkedUserId ? { user_id: options.linkedUserId } : null,
                    error: null,
                  }),
                };
              },
            };
          },
          upsert: async (row: Record<string, unknown>) => {
            calls.upsert = row;
            return { error: options.upsertError ?? null };
          },
        };
      },
      auth: {
        admin: {
          createUser: async (payload: Record<string, unknown>) => {
            calls.createUser = payload;
            return {
              data: { user: { id: String(payload["id"] ?? "") } },
              error: options.createError ?? null,
            };
          },
        },
      },
    },
  };
}

function walletClient(options: { existingId?: string | null; insertError?: unknown }) {
  const inserts: Array<Record<string, unknown>> = [];
  return {
    inserts,
    client: {
      from(table: string) {
        expect(table).toBe("tracked_wallets");
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return {
                      maybeSingle: async () => ({
                        data: options.existingId ? { id: options.existingId } : null,
                        error: null,
                      }),
                    };
                  },
                };
              },
            };
          },
          insert: async (row: Record<string, unknown>) => {
            inserts.push(row);
            return { error: options.insertError ?? null };
          },
        };
      },
    },
  };
}

describe("Telegram-native identity", () => {
  it("derives a stable UUID-shaped user id and synthetic email", () => {
    const first = formatTelegramUserUuid(CHAT_ID);
    expect(first).toBe(formatTelegramUserUuid(CHAT_ID));
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(formatTelegramUserUuid("123")).not.toBe(first);
    expect(telegramSyntheticEmail(CHAT_ID)).toBe("telegram-778899@telegram.cadelyt.com");
  });

  it("returns an existing chat link without creating a second account", async () => {
    const { client, calls } = identityClient({ linkedUserId: "existing-user" });
    const result = await ensureTelegramUser(CHAT_ID, client);
    expect(result).toEqual({ ok: true, userId: "existing-user", created: false });
    expect(calls.createUser).toBeUndefined();
    expect(calls.upsert).toBeUndefined();
  });

  it("creates the auth user and telegram_links row on first /start", async () => {
    const { client, calls } = identityClient({});
    const now = new Date("2026-11-29T12:00:00.000Z");
    const result = await ensureTelegramUser(CHAT_ID, client, now);

    expect(result).toEqual({
      ok: true,
      userId: formatTelegramUserUuid(CHAT_ID),
      created: true,
    });
    expect(calls.createUser).toMatchObject({
      id: formatTelegramUserUuid(CHAT_ID),
      email: telegramSyntheticEmail(CHAT_ID),
      email_confirm: true,
      user_metadata: {
        telegram_chat_id: CHAT_ID,
        auth_provider: "telegram",
      },
    });
    expect(calls.upsert).toMatchObject({
      user_id: formatTelegramUserUuid(CHAT_ID),
      chat_id: CHAT_ID,
      linked_at: now.toISOString(),
    });
  });

  it("rejects a malformed chat id", async () => {
    const { client } = identityClient({});
    expect(await ensureTelegramUser("not-a-chat", client)).toMatchObject({
      ok: false,
      error: "invalid_chat_id",
    });
  });
});

describe("Telegram wallet onboarding", () => {
  it("sanitizes nicknames and keeps a safe default", () => {
    expect(normalizeTelegramWalletLabel("  Cá   voi <b>1</b> ")).toBe("Cá voi b 1 /b");
    expect(normalizeTelegramWalletLabel("   ")).toBe("Wallet");
    expect(normalizeTelegramWalletLabel("x".repeat(80))).toHaveLength(64);
  });

  it("adds a valid wallet with the pasted label", async () => {
    const { client, inserts } = walletClient({});
    const result = await addTelegramTrackedWallet({
      userId: "user-1",
      walletAddress: WALLET,
      label: "Cá voi 1",
      client,
      verifyAddress: async () => ({ ok: true }),
    });

    expect(result).toMatchObject({ ok: true, already: false, label: "Cá voi 1" });
    expect(inserts).toEqual([
      { user_id: "user-1", address: WALLET, label: "Cá voi 1", tags: ["telegram"] },
    ]);
  });

  it("returns already=true instead of inserting a duplicate", async () => {
    const { client, inserts } = walletClient({ existingId: "wallet-1" });
    const result = await addTelegramTrackedWallet({
      userId: "user-1",
      walletAddress: WALLET,
      client,
      verifyAddress: async () => ({ ok: true }),
    });
    expect(result).toMatchObject({ ok: true, already: true, walletId: "wallet-1" });
    expect(inserts).toEqual([]);
  });

  it("maps a plan-limit trigger to a friendly error", async () => {
    const { client } = walletClient({
      insertError: { message: "WALLET_LIMIT_REACHED" },
    });
    expect(
      await addTelegramTrackedWallet({
        userId: "user-1",
        walletAddress: WALLET,
        client,
        verifyAddress: async () => ({ ok: true }),
      }),
    ).toMatchObject({ ok: false, code: "wallet_limit" });
  });

  it("rejects token mints and invalid addresses", async () => {
    const { client } = walletClient({});
    expect(
      await addTelegramTrackedWallet({
        userId: "user-1",
        walletAddress: WALLET,
        client,
        verifyAddress: async () => ({ ok: false, error: "token mint" }),
      }),
    ).toMatchObject({ ok: false, code: "token_mint" });

    expect(
      await addTelegramTrackedWallet({
        userId: "user-1",
        walletAddress: "not-a-wallet",
        client,
        verifyAddress: async () => ({ ok: true }),
      }),
    ).toMatchObject({ ok: false, code: "invalid_address" });
  });
});

function loginTokenClient(options: {
  insertError?: unknown;
  consumedRow?: { user_id?: string; next_path?: string } | null;
}) {
  const inserts: Array<Record<string, unknown>> = [];
  const patches: Array<Record<string, unknown>> = [];
  return {
    inserts,
    patches,
    client: {
      from(table: string) {
        expect(table).toBe("telegram_login_tokens");
        return {
          insert: async (row: Record<string, unknown>) => {
            inserts.push(row);
            return { error: options.insertError ?? null };
          },
          update(patch: Record<string, unknown>) {
            patches.push(patch);
            return {
              eq() {
                return {
                  is() {
                    return {
                      gt() {
                        return {
                          select() {
                            return {
                              maybeSingle: async () => ({
                                data: options.consumedRow ?? null,
                                error: null,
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
    },
  };
}

describe("Telegram web login tokens", () => {
  it("stores only a hash and a whitelisted next path", async () => {
    const { client, inserts } = loginTokenClient({});
    const now = new Date("2026-11-29T12:00:00.000Z");
    const token = await createTelegramLoginToken({
      userId: "user-1",
      nextPath: "/dashboard#billing-checkout",
      client,
      now,
    });

    expect(token?.token).toMatch(/^[a-f0-9]{64}$/);
    expect(token?.tokenHash).toBe(hashTelegramLoginToken(token!.token));
    expect(token?.expiresAt).toBe("2026-11-29T12:10:00.000Z");
    expect(inserts[0]).toMatchObject({
      token_hash: token?.tokenHash,
      user_id: "user-1",
      next_path: "/dashboard#billing-checkout",
    });

    const fallback = await createTelegramLoginToken({
      userId: "user-1",
      nextPath: "https://evil.example",
      client,
      now,
    });
    expect(fallback?.nextPath).toBe("/dashboard");
  });

  it("consumes a valid token atomically and maps its next path", async () => {
    const { client, patches } = loginTokenClient({
      consumedRow: { user_id: "user-1", next_path: "/pricing" },
    });
    const result = await consumeTelegramLoginToken("a".repeat(64), client);
    expect(result).toEqual({ userId: "user-1", nextPath: "/pricing" });
    expect(patches[0]?.["consumed_at"]).toBeTypeOf("string");
  });

  it("rejects malformed or previously used tokens without querying", async () => {
    const { client } = loginTokenClient({ consumedRow: null });
    expect(await consumeTelegramLoginToken("short", client)).toBeNull();
    expect(await consumeTelegramLoginToken("b".repeat(64), client)).toBeNull();
  });

  it("builds a same-origin login URL and validates origins", () => {
    expect(buildTelegramLoginUrl("c".repeat(64), "https://cadelyt.com")).toBe(
      `https://cadelyt.com/api/telegram-login?t=${"c".repeat(64)}`,
    );
    expect(resolveTelegramWebOrigin({ APP_URL: "https://cadelyt.com/path" })).toBe(
      "https://cadelyt.com",
    );
    expect(resolveTelegramWebOrigin({ APP_URL: "http://evil.example" })).toBe(
      "https://cadelyt.com",
    );
    expect(normalizeTelegramLoginNextPath("/pricing")).toBe("/pricing");
  });

  it("wraps a Supabase hashed token in the auth callback URL", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const client = {
      auth: {
        admin: {
          getUserById: async () => ({
            data: { user: { email: "telegram-778899@telegram.cadelyt.com" } },
            error: null,
          }),
          generateLink: async (payload: Record<string, unknown>) => {
            calls.push(payload);
            return {
              data: { properties: { hashed_token: "hashed-token" } },
              error: null,
            };
          },
        },
      },
    };

    const url = await createTelegramMagicLoginUrl({
      userId: "user-1",
      nextPath: "/dashboard#billing-checkout",
      client,
      webOrigin: "https://cadelyt.com",
    });

    expect(calls).toEqual([{ type: "magiclink", email: "telegram-778899@telegram.cadelyt.com" }]);
    expect(url).toBe(
      "https://cadelyt.com/auth/callback?token_hash=hashed-token&type=magiclink&next=%2Fdashboard%23billing-checkout",
    );
  });
});
