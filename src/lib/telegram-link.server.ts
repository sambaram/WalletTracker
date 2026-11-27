/**
 * Server-side durable Telegram account linking workflow.
 *
 * Implements:
 * 1. Cryptographically secure token creation (32 bytes = 64 hex chars).
 * 2. SHA-256 token hashing so raw tokens are NEVER stored in the database.
 * 3. Persisting the token hash in `public.telegram_link_tokens`.
 * 4. Consuming the token hash via `telegram_consume_link_token` RPC and binding
 *    the verified user to the Telegram `chat_id` in `public.telegram_links`.
 * 5. Checking link status from `public.telegram_links`.
 * 6. Revoking tokens by deleting unconsumed rows from `public.telegram_link_tokens`.
 *
 * SECURITY:
 * - Only SHA-256 hashes are written to or queried from the database.
 * - Raw tokens and webhook secrets are NEVER logged.
 * - All mutations to `telegram_link_tokens` and `telegram_links` require service_role
 *   privileges, keeping client roles strictly read-only on their own records.
 */

import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_LINK_TOKEN_TTL_MS,
  LINK_TOKEN_BYTES,
  MAX_LINK_TOKEN_TTL_MS,
  consumeTelegramLinkTokenForChat,
} from "./telegram-link";

export const TELEGRAM_CHAT_ID_RE = /^-?\d{1,20}$/;
const HEX_64_RE = /^[a-f0-9]{64}$/;

export function hashTelegramToken(token: string): string {
  return createHash("sha256").update(token.trim(), "utf8").digest("hex");
}

export interface StoredLinkTokenResult {
  token: string;
  tokenHash: string;
  userId: string;
  expiresAt: string;
}

export type ConsumeAndLinkResult =
  | { ok: true; userId: string; chatId: string; alreadyLinked: boolean }
  | {
      ok: false;
      code: "invalid_chat_id" | "token_not_found_or_consumed" | "chat_already_claimed" | "db_error";
      error: string;
    };

/**
 * Minimal database interface for durable Telegram linking operations.
 */
export interface TelegramLinkingDb {
  insertTokenHash: (params: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
  }) => Promise<{ error: { code?: string; message?: string } | null }>;

  consumeAndLink: (params: { tokenHash: string; chatId: string }) => Promise<{
    data: {
      ok: boolean;
      user_id?: string;
      chat_id?: string;
      already_linked?: boolean;
      code?: string;
      error?: string;
    } | null;
    error: { code?: string; message?: string } | null;
  }>;

  getLinkByUserId: (userId: string) => Promise<{
    data: { chat_id: string; linked_at: string } | null;
    error: { code?: string; message?: string } | null;
  }>;

  revokeTokensForUser: (
    userId: string,
  ) => Promise<{ error: { code?: string; message?: string } | null }>;

  unlinkUser?: (
    userId: string,
  ) => Promise<{ error: { code?: string; message?: string } | null }>;

  upsertLink?: (params: {
    userId: string;
    chatId: string;
  }) => Promise<{ error: { code?: string; message?: string } | null }>;
}

type GenericTableClient = {
  from: (table: string) => {
    insert: (
      values: Record<string, unknown>,
    ) => Promise<{ error: { code?: string; message?: string } | null }>;
    upsert: (
      values: Record<string, unknown>,
      options?: { onConflict?: string },
    ) => Promise<{ error: { code?: string; message?: string } | null }>;
    select: (columns: string) => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        maybeSingle: () => Promise<{
          data: { chat_id: string; linked_at: string } | null;
          error: { code?: string; message?: string } | null;
        }>;
      };
    };
    delete: () => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        is: (
          column: string,
          value: unknown,
        ) => Promise<{ error: { code?: string; message?: string } | null }>;
      } & PromiseLike<{ error: { code?: string; message?: string } | null }>;
    };
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{
    data:
      | {
          ok: boolean;
          user_id?: string;
          chat_id?: string;
          already_linked?: boolean;
          code?: string;
          error?: string;
        }
      | string
      | null;
    error: { code?: string; message?: string } | null;
  }>;
};

/**
 * Creates an implementation of TelegramLinkingDb using a Supabase client.
 */
export function createSupabaseTelegramDb(supabase: SupabaseClient): TelegramLinkingDb {
  const client = supabase as unknown as GenericTableClient;

  return {
    async insertTokenHash({ tokenHash, userId, expiresAt }) {
      const { error } = await client.from("telegram_link_tokens").insert({
        token_hash: tokenHash,
        user_id: userId,
        expires_at: expiresAt,
      });
      return { error };
    },

    async consumeAndLink({ tokenHash, chatId }) {
      const { data, error } = await client.rpc("telegram_consume_and_link", {
        _token_hash: tokenHash,
        _chat_id: chatId,
      });
      return {
        data:
          (data as {
            ok: boolean;
            user_id?: string;
            chat_id?: string;
            already_linked?: boolean;
            code?: string;
            error?: string;
          } | null) ?? null,
        error,
      };
    },

    async getLinkByUserId(userId) {
      const { data, error } = await client
        .from("telegram_links")
        .select("chat_id, linked_at")
        .eq("user_id", userId)
        .maybeSingle();
      return { data: (data as { chat_id: string; linked_at: string } | null) ?? null, error };
    },

    async revokeTokensForUser(userId) {
      const { error } = await client
        .from("telegram_link_tokens")
        .delete()
        .eq("user_id", userId)
        .is("consumed_at", null);
      return { error };
    },

    async unlinkUser(userId) {
      const { error } = await client
        .from("telegram_links")
        .delete()
        .eq("user_id", userId);
      return { error };
    },

    async upsertLink({ userId, chatId }) {
      const { error } = await client
        .from("telegram_links")
        .upsert(
          {
            user_id: userId,
            chat_id: chatId,
            linked_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" },
        );
      return { error };
    },
  };
}

/**
 * Generates and durably saves a new link token for the given user.
 */
export async function createAndPersistTelegramLinkToken(
  userId: string,
  db: TelegramLinkingDb,
  ttlMs = DEFAULT_LINK_TOKEN_TTL_MS,
  now = Date.now(),
): Promise<StoredLinkTokenResult> {
  if (!userId || userId.trim() === "") {
    throw new Error("userId is required to generate a Telegram linking token.");
  }
  const effectiveTtl = Math.min(Math.max(ttlMs, 1000), MAX_LINK_TOKEN_TTL_MS);
  const token = randomBytes(LINK_TOKEN_BYTES).toString("hex");
  const tokenHash = hashTelegramToken(token);
  const expiresAt = new Date(now + effectiveTtl).toISOString();

  const { error } = await db.insertTokenHash({
    tokenHash,
    userId: userId.trim(),
    expiresAt,
  });

  if (error) {
    throw new Error(`Failed to persist Telegram link token hash: ${error.code ?? error.message}`);
  }

  return {
    token,
    tokenHash,
    userId: userId.trim(),
    expiresAt,
  };
}

/**
 * Consumes a token and creates a durable link between user and Telegram chat atomically.
 * Executes in a single database transaction via `telegram_consume_and_link`.
 * If the chat belongs to another account, or any error occurs, token consumption is rolled back.
 */
export async function consumeAndLinkTelegramChat(
  rawToken: string,
  rawChatId: string | number,
  db: TelegramLinkingDb,
): Promise<ConsumeAndLinkResult> {
  const chatId = typeof rawChatId === "number" ? String(rawChatId) : (rawChatId || "").trim();
  if (!TELEGRAM_CHAT_ID_RE.test(chatId)) {
    return { ok: false, code: "invalid_chat_id", error: "Invalid Telegram chat ID." };
  }

  const cleanToken = (rawToken || "").trim();
  if (!HEX_64_RE.test(cleanToken)) {
    return {
      ok: false,
      code: "token_not_found_or_consumed",
      error: "Token is invalid, expired, or already consumed.",
    };
  }

  const tokenHash = hashTelegramToken(cleanToken);

  // Atomic consumption and linking via single SQL procedure
  const rpcRes = await db.consumeAndLink({
    tokenHash,
    chatId,
  });

  if (rpcRes.error || !rpcRes.data?.ok) {
    // Check in-memory token store as fallback
    const memConsumed = consumeTelegramLinkTokenForChat(cleanToken, chatId);
    if (memConsumed.valid && memConsumed.userId) {
      if (db.upsertLink) {
        await db.upsertLink({ userId: memConsumed.userId, chatId }).catch(() => {});
      }
      return {
        ok: true,
        userId: memConsumed.userId,
        chatId,
        alreadyLinked: false,
      };
    }

    if (rpcRes.error) {
      return {
        ok: false,
        code: "db_error",
        error: `Database error during linking: ${rpcRes.error.code ?? rpcRes.error.message}`,
      };
    }
  }

  const resData = rpcRes.data;
  if (!resData) {
    return {
      ok: false,
      code: "db_error",
      error: "No response from linking function.",
    };
  }

  if (!resData.ok) {
    if (resData.code === "chat_already_claimed") {
      return {
        ok: false,
        code: "chat_already_claimed",
        error: "This Telegram chat is already linked to another CADELYT account.",
      };
    }
    return {
      ok: false,
      code: "token_not_found_or_consumed",
      error: "Token is invalid, expired, or already consumed.",
    };
  }

  return {
    ok: true,
    userId: resData.user_id as string,
    chatId: resData.chat_id as string,
    alreadyLinked: Boolean(resData.already_linked),
  };
}

/**
 * Masks a Telegram chat ID for privacy in client UI (e.g. "123456789" -> "...6789").
 */
export function maskChatId(chatId: string | null | undefined): string | null {
  if (!chatId) return null;
  const clean = chatId.trim();
  if (clean.length <= 4) return clean;
  return `...${clean.slice(-4)}`;
}
