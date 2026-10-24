import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  createTelegramLinkToken,
  DEFAULT_LINK_TOKEN_TTL_MS,
  getActiveTelegramLinkTokenForUser,
  revokeTelegramLinkTokensForUser,
} from "./telegram-link";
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
 * Honors existing backend constraints:
 * - Checks if server environment has TELEGRAM_BOT_TOKEN set.
 * - Extracts bot username safely without leaking tokens.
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
        // In real deployments, bot username can be parsed from bot token or configured
        botUsername = process.env["TELEGRAM_BOT_USERNAME"]?.trim() || "CadelytBot";
      }
    } catch {
      isConfigured = false;
    }

    const activeTokenEntry = getActiveTelegramLinkTokenForUser(context.userId);

    return {
      isConfigured,
      isLinked: false, // Set to true once public.telegram_links is deployed and queried
      botUsername,
      activeToken: activeTokenEntry ? activeTokenEntry.token : null,
      tokenExpiresAt: activeTokenEntry ? activeTokenEntry.expiresAt : null,
      chatIdMasked: null,
    };
  });

/**
 * Generates an ephemeral single-use Telegram linking token for the caller.
 */
export const generateTelegramLinkToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const entry = createTelegramLinkToken(context.userId, DEFAULT_LINK_TOKEN_TTL_MS);
    const botUsername = process.env["TELEGRAM_BOT_USERNAME"]?.trim() || "CadelytBot";
    const linkUrl = `https://t.me/${botUsername}?start=${entry.token}`;

    return {
      ok: true as const,
      token: entry.token,
      expiresAt: entry.expiresAt,
      linkUrl,
    };
  });

/**
 * Revokes active tokens for the caller.
 */
export const revokeTelegramLinkTokens = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    revokeTelegramLinkTokensForUser(context.userId);
    return { ok: true as const };
  });
