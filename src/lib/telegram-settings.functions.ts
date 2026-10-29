import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  createTelegramLinkToken,
  DEFAULT_LINK_TOKEN_TTL_MS,
  getActiveTelegramLinkTokenForUser,
  revokeTelegramLinkTokensForUser,
} from "./telegram-link";
import {
  createAndPersistTelegramLinkToken,
  createSupabaseTelegramDb,
  maskChatId,
} from "./telegram-link.server";
import { readTelegramConfig } from "./telegram.server";

export type TelegramLinkStatus = {
  isConfigured: boolean;
  isLinked: boolean;
  botUsername: string | null;
  activeToken: string | null;
  tokenExpiresAt: number | null;
  chatIdMasked: string | null;
};

/**
 * Reads current Telegram integration status for the authenticated user.
 *
 * Checks:
 * - Server environment has TELEGRAM_BOT_TOKEN set.
 * - Extracts bot username safely without leaking tokens.
 * - Queries public.telegram_links via caller's authenticated RLS client.
 * - Resolves active linking token from memory manager if one exists.
 */
export const getTelegramLinkStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TelegramLinkStatus> => {
    let isConfigured = false;
    let botUsername: string | null = null;

    try {
      const cfg = readTelegramConfig();
      if (cfg) {
        isConfigured = true;
        botUsername = process.env["TELEGRAM_BOT_USERNAME"]?.trim() || "CadelytBot";
      }
    } catch {
      isConfigured = false;
    }

    let isLinked = false;
    let chatIdMasked: string | null = null;

    try {
      // Query caller's own link via RLS-scoped client
      type LinkClient = {
        from: (t: string) => {
          select: (c: string) => {
            eq: (
              col: string,
              val: string,
            ) => {
              maybeSingle: () => Promise<{
                data: { chat_id?: string } | null;
              }>;
            };
          };
        };
      };
      const linkClient = context.supabase as unknown as LinkClient;
      const { data: linkRow } = await linkClient
        .from("telegram_links")
        .select("chat_id")
        .eq("user_id", context.userId)
        .maybeSingle();

      if (linkRow?.chat_id) {
        isLinked = true;
        chatIdMasked = maskChatId(linkRow.chat_id);
      }
    } catch {
      // Fail closed / gracefully: if table not migrated yet, remains unlinked
      isLinked = false;
    }

    const activeTokenEntry = getActiveTelegramLinkTokenForUser(context.userId);

    return {
      isConfigured,
      isLinked,
      botUsername,
      activeToken: activeTokenEntry ? activeTokenEntry.token : null,
      tokenExpiresAt: activeTokenEntry ? activeTokenEntry.expiresAt : null,
      chatIdMasked,
    };
  });

/**
 * Generates a single-use Telegram linking token for the caller.
 * The token's SHA-256 hash must be successfully persisted in PostgreSQL before
 * the raw token is returned to the client. Never falls back to memory-only issuance.
 */
export const generateTelegramLinkToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    let supabaseAdminClient;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      supabaseAdminClient = supabaseAdmin;
    } catch {
      throw new Error("Telegram linking is currently unavailable. Please try again later.");
    }

    const db = createSupabaseTelegramDb(supabaseAdminClient);
    let linkResult;
    try {
      linkResult = await createAndPersistTelegramLinkToken(
        context.userId,
        db,
        DEFAULT_LINK_TOKEN_TTL_MS,
      );
    } catch (err: unknown) {
      console.error(
        "generateTelegramLinkToken:persistence_failed",
        err instanceof Error ? err.message : "unknown",
      );
      throw new Error("Could not initialize Telegram linking token. Please try again later.");
    }

    const botUsername = process.env["TELEGRAM_BOT_USERNAME"]?.trim() || "CadelytBot";
    const linkUrl = `https://t.me/${botUsername}?start=${linkResult.token}`;

    return {
      ok: true as const,
      token: linkResult.token,
      expiresAt: new Date(linkResult.expiresAt).getTime(),
      linkUrl,
    };
  });

/**
 * Revokes active tokens for the caller in memory and in the database.
 */
export const revokeTelegramLinkTokens = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    revokeTelegramLinkTokensForUser(context.userId);

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const db = createSupabaseTelegramDb(supabaseAdmin);
      await db.revokeTokensForUser(context.userId);
    } catch {
      // Best-effort database cleanup
    }

    return { ok: true as const };
  });

/**
 * Unlinks the caller's Telegram chat association and revokes active link tokens.
 * Scoped strictly to the authenticated user from server context.
 * After unlinking, pending/claimed alerts for this user will fail gracefully and
 * not be dispatched to the unlinked chat.
 */
export const unlinkTelegram = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    revokeTelegramLinkTokensForUser(context.userId);

    let supabaseAdminClient;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      supabaseAdminClient = supabaseAdmin;
    } catch {
      throw new Error("Telegram service is currently unavailable. Please try again later.");
    }

    const db = createSupabaseTelegramDb(supabaseAdminClient);
    try {
      await db.revokeTokensForUser(context.userId);
      if (typeof db.unlinkUser === "function") {
        const { error } = await db.unlinkUser(context.userId);
        if (error) {
          console.error("unlinkTelegram:db_error", error.code ?? error.message);
          throw new Error("Could not unlink Telegram account. Please try again.");
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.message.includes("Could not unlink")) {
        throw err;
      }
      console.error("unlinkTelegram:failure", err instanceof Error ? err.message : "unknown");
      throw new Error("Could not unlink Telegram account. Please try again.");
    }

    return { ok: true as const };
  });
