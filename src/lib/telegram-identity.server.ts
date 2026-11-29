/**
 * CADELYT — Telegram-native identity, wallet onboarding and web login tokens.
 *
 * The bot is the product surface for zero-friction users:
 *  - `/start` or a pasted wallet address provisions a real Supabase user whose
 *    `auth.users.id` is deterministically derived from the Telegram chat id;
 *  - the same user_id owns the tracked wallets shown on the web dashboard;
 *  - "Open Web Dashboard" / "Upgrade" mints a single-use 64-hex token whose
 *    SHA-256 hash is stored in `telegram_login_tokens`. The web route consumes
 *    it and exchanges a Supabase magic link for the same account.
 *
 * Server-only: imports node:crypto and must never reach the client bundle.
 */

import { createHash, randomBytes } from "node:crypto";

export const TELEGRAM_LOGIN_TOKEN_BYTES = 32;
export const TELEGRAM_LOGIN_TOKEN_TTL_MS = 10 * 60 * 1000;
const TELEGRAM_LOGIN_TOKEN_RE = /^[a-f0-9]{64}$/;
const TELEGRAM_CHAT_ID_RE = /^-?\d{1,20}$/;
export const DEFAULT_WEB_ORIGIN = "https://cadelyt.com";

/** Paths the bot may ask the browser to open after a magic login. */
export const TELEGRAM_LOGIN_NEXT_PATHS = [
  "/dashboard",
  "/dashboard#billing-checkout",
  "/pricing",
] as const;
export type TelegramLoginNextPath = (typeof TELEGRAM_LOGIN_NEXT_PATHS)[number];

export function normalizeTelegramLoginNextPath(value: unknown): TelegramLoginNextPath {
  const clean = typeof value === "string" ? value.trim() : "";
  return (TELEGRAM_LOGIN_NEXT_PATHS as readonly string[]).includes(clean)
    ? (clean as TelegramLoginNextPath)
    : "/dashboard";
}

/** Public web origin; never reflects an untrusted request host. */
export function resolveTelegramWebOrigin(
  env: Record<string, string | undefined> = process.env,
): string {
  const raw =
    env["APP_URL"]?.trim() ||
    env["SITE_URL"]?.trim() ||
    env["PUBLIC_APP_URL"]?.trim() ||
    env["VITE_APP_URL"]?.trim() ||
    DEFAULT_WEB_ORIGIN;
  try {
    const url = new URL(raw);
    const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol === "https:" || isLocal) return url.origin;
  } catch {
    // fall through
  }
  return DEFAULT_WEB_ORIGIN;
}

/**
 * Deterministic UUID-shaped auth user id for one private Telegram chat.
 * Uses a different namespace from wallet ids so the two identities can never
 * collide.
 */
export function formatTelegramUserUuid(chatId: string): string {
  const clean = chatId.trim();
  const hash = createHash("sha256").update(`cadelyt-telegram:${clean}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export function telegramSyntheticEmail(chatId: string): string {
  const digits = chatId.replace(/[^0-9]/g, "") || "0";
  return `telegram-${digits}@telegram.cadelyt.com`;
}

export function hashTelegramLoginToken(token: string): string {
  return createHash("sha256").update(token.trim(), "utf8").digest("hex");
}

type LinkQuery = PromiseLike<{
  data: { user_id?: string } | null;
  error: unknown;
}>;

type TelegramIdentityClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        maybeSingle: () => LinkQuery;
      };
    };
    upsert: (
      row: Record<string, unknown>,
      options: { onConflict: string },
    ) => PromiseLike<{ error: unknown }>;
  };
  auth: {
    admin: {
      createUser: (payload: Record<string, unknown>) => PromiseLike<{
        data: { user?: { id?: string } | null } | null;
        error: unknown;
      }>;
    };
  };
};

function asClient(client: unknown): TelegramIdentityClient {
  return client as TelegramIdentityClient;
}

export type EnsureTelegramUserResult =
  | { ok: true; userId: string; created: boolean }
  | { ok: false; error: "invalid_chat_id" | "db_error"; message: string };

/**
 * Returns the Supabase user linked to this private chat, creating a Free
 * Telegram-native account on first contact. Safe to call repeatedly: the
 * deterministic id/email make it idempotent, and the durable chat lookup wins
 * over any stale local state.
 */
export async function ensureTelegramUser(
  rawChatId: string | number,
  client: unknown,
  now: Date = new Date(),
): Promise<EnsureTelegramUserResult> {
  const chatId = typeof rawChatId === "number" ? String(rawChatId) : rawChatId.trim();
  if (!TELEGRAM_CHAT_ID_RE.test(chatId)) {
    return { ok: false, error: "invalid_chat_id", message: "Invalid Telegram chat." };
  }

  const db = asClient(client);
  try {
    const existing = await db
      .from("telegram_links")
      .select("user_id")
      .eq("chat_id", chatId)
      .maybeSingle();
    if (!existing.error && existing.data?.user_id) {
      return { ok: true, userId: existing.data.user_id, created: false };
    }

    const userId = formatTelegramUserUuid(chatId);
    const email = telegramSyntheticEmail(chatId);

    // Explicit id keeps the mapping deterministic. An "already registered"
    // error is expected on later calls and is harmless.
    await db.auth.admin.createUser({
      id: userId,
      email,
      email_confirm: true,
      user_metadata: {
        telegram_chat_id: chatId,
        auth_provider: "telegram",
        telegram_registered_at: now.toISOString(),
      },
    });

    const linkedAt = now.toISOString();
    const { error: linkError } = await db.from("telegram_links").upsert(
      {
        user_id: userId,
        chat_id: chatId,
        linked_at: linkedAt,
        updated_at: linkedAt,
      },
      { onConflict: "user_id" },
    );
    if (linkError) {
      // A concurrent /start may have created the chat link between the SELECT
      // and the upsert. Re-read the chat before declaring failure.
      const retry = await db
        .from("telegram_links")
        .select("user_id")
        .eq("chat_id", chatId)
        .maybeSingle();
      if (!retry.error && retry.data?.user_id) {
        return { ok: true, userId: retry.data.user_id, created: false };
      }
      return {
        ok: false,
        error: "db_error",
        message: "Could not create the Telegram account.",
      };
    }

    return { ok: true, userId, created: true };
  } catch {
    return {
      ok: false,
      error: "db_error",
      message: "Could not create the Telegram account.",
    };
  }
}

/** Sanitizes a pasted wallet nickname before it is stored or echoed. */
export function normalizeTelegramWalletLabel(value: unknown, fallback = "Wallet"): string {
  if (typeof value !== "string") return fallback;
  const clean = value
    .replace(/\p{Cc}/gu, " ")
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return fallback;
  return clean.length > 64 ? `${clean.slice(0, 63)}…` : clean;
}

export type AddTelegramWalletResult =
  | { ok: true; walletId: string | null; already: boolean; label: string }
  | {
      ok: false;
      code: "invalid_address" | "token_mint" | "wallet_limit" | "db_error";
      message: string;
    };

type WalletClient = {
  from: (table: "tracked_wallets") => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        eq: (
          column: string,
          value: unknown,
        ) => {
          maybeSingle: () => PromiseLike<{
            data: { id?: string } | null;
            error: unknown;
          }>;
        };
      };
    };
    insert: (row: Record<string, unknown>) => PromiseLike<{
      error: { code?: string; message?: string } | null;
    }>;
  };
};

/**
 * Adds one wallet to the Telegram account's private list.
 *
 * Static validation and the on-chain token-mint guard are injectable so the
 * bot path and the unit tests use the exact same flow as `/watch`.
 */
export async function addTelegramTrackedWallet(input: {
  userId: string;
  walletAddress: string;
  label?: string | null;
  client: unknown;
  verifyAddress?: (address: string) => Promise<{ ok: boolean; error?: string }>;
}): Promise<AddTelegramWalletResult> {
  const address = typeof input.walletAddress === "string" ? input.walletAddress.trim() : "";
  const label = normalizeTelegramWalletLabel(input.label);

  const { validateTrackableWallet } = await import("./wallets.functions");
  const staticCheck = validateTrackableWallet(address);
  if (!staticCheck.ok) {
    return {
      ok: false,
      code: "invalid_address",
      message: staticCheck.error ?? "That is not a valid Solana wallet address.",
    };
  }

  const verify =
    input.verifyAddress ??
    (async (candidate: string) => {
      const { assertTrackableWalletAddress } = await import("./token-address-guard.server");
      return assertTrackableWalletAddress(candidate);
    });
  const onChain = await verify(address);
  if (!onChain.ok) {
    return {
      ok: false,
      code: "token_mint",
      message: onChain.error ?? "That address is a token mint, not a wallet.",
    };
  }

  const db = input.client as WalletClient;
  try {
    const existing = await db
      .from("tracked_wallets")
      .select("id")
      .eq("user_id", input.userId)
      .eq("address", address)
      .maybeSingle();
    if (!existing.error && existing.data?.id) {
      return { ok: true, walletId: existing.data.id, already: true, label };
    }

    // Baseline the checkpoint at add time: only trades that happen AFTER the
    // wallet is added may alert. Without this, the first sync treats the whole
    // signature history as new and floods the chat with old trades.
    let checkpointSignature: string | null = null;
    try {
      const { readRpcConfig, getSignaturesForAddress } = await import("./solana-rpc.server");
      const rpcConfig = readRpcConfig();
      if (rpcConfig) {
        const page = await getSignaturesForAddress(rpcConfig, address, 1);
        const latest = Array.isArray(page) ? page[0]?.signature : null;
        if (typeof latest === "string" && latest.length > 0) checkpointSignature = latest;
      }
    } catch {
      // RPC unavailable right now: keep going, the first sync re-baselines.
    }

    const { error } = await db.from("tracked_wallets").insert({
      user_id: input.userId,
      address,
      label,
      tags: ["telegram"],
      ...(checkpointSignature ? { checkpoint_signature: checkpointSignature } : {}),
    });
    if (error) {
      if (/WALLET_LIMIT_REACHED/i.test(error.message ?? "")) {
        return {
          ok: false,
          code: "wallet_limit",
          message: "Watchlist limit reached. Upgrade your plan or remove a wallet.",
        };
      }
      return { ok: false, code: "db_error", message: "Could not add that wallet." };
    }

    return { ok: true, walletId: null, already: false, label };
  } catch {
    return { ok: false, code: "db_error", message: "Could not add that wallet." };
  }
}

export type TelegramLoginToken = {
  token: string;
  tokenHash: string;
  expiresAt: string;
  nextPath: TelegramLoginNextPath;
};

type LoginTokenClient = {
  from: (table: "telegram_login_tokens") => {
    insert: (
      row: Record<string, unknown>,
    ) => PromiseLike<{ error: { code?: string; message?: string } | null }>;
    update: (patch: Record<string, unknown>) => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        is: (
          column: string,
          value: unknown,
        ) => {
          gt: (
            column: string,
            value: unknown,
          ) => {
            select: (columns: string) => {
              maybeSingle: () => PromiseLike<{
                data: { user_id?: string; next_path?: string } | null;
                error: unknown;
              }>;
            };
          };
        };
      };
    };
  };
};

export async function createTelegramLoginToken(input: {
  userId: string;
  nextPath?: unknown;
  client: unknown;
  now?: Date;
  ttlMs?: number;
}): Promise<TelegramLoginToken | null> {
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  if (!userId) return null;
  const now = input.now ?? new Date();
  const ttl = Math.max(
    60_000,
    Math.min(input.ttlMs ?? TELEGRAM_LOGIN_TOKEN_TTL_MS, 60 * 60 * 1000),
  );
  const token = randomBytes(TELEGRAM_LOGIN_TOKEN_BYTES).toString("hex");
  const tokenHash = hashTelegramLoginToken(token);
  const nextPath = normalizeTelegramLoginNextPath(input.nextPath);
  const expiresAt = new Date(now.getTime() + ttl).toISOString();

  try {
    const db = input.client as LoginTokenClient;
    const { error } = await db.from("telegram_login_tokens").insert({
      token_hash: tokenHash,
      user_id: userId,
      next_path: nextPath,
      expires_at: expiresAt,
    });
    if (error) return null;
    return { token, tokenHash, expiresAt, nextPath };
  } catch {
    return null;
  }
}

export type ConsumedTelegramLoginToken = {
  userId: string;
  nextPath: TelegramLoginNextPath;
};

/**
 * Atomically consumes a login token. The UPDATE only matches an unconsumed,
 * unexpired row, so concurrent clicks can never mint two sessions.
 */
export async function consumeTelegramLoginToken(
  rawToken: string,
  client: unknown,
  now: Date = new Date(),
): Promise<ConsumedTelegramLoginToken | null> {
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!TELEGRAM_LOGIN_TOKEN_RE.test(token)) return null;
  const tokenHash = hashTelegramLoginToken(token);

  try {
    const db = client as LoginTokenClient;
    const { data, error } = await db
      .from("telegram_login_tokens")
      .update({ consumed_at: now.toISOString() })
      .eq("token_hash", tokenHash)
      .is("consumed_at", null)
      .gt("expires_at", now.toISOString())
      .select("user_id, next_path")
      .maybeSingle();
    if (error || !data?.user_id) return null;
    return {
      userId: data.user_id,
      nextPath: normalizeTelegramLoginNextPath(data.next_path),
    };
  } catch {
    return null;
  }
}

type MagicLinkClient = {
  auth: {
    admin: {
      getUserById: (userId: string) => PromiseLike<{
        data: { user?: { email?: string | null } | null } | null;
        error: unknown;
      }>;
      generateLink: (payload: Record<string, unknown>) => PromiseLike<{
        data?: { properties?: { hashed_token?: string; action_link?: string } } | null;
        error?: unknown;
      }>;
    };
  };
};

/**
 * Mints a Supabase magic link for an existing Telegram-native user and wraps
 * it in a same-origin `/auth/callback` URL. The callback verifies the
 * `token_hash` with `verifyOtp`, which works with the client's PKCE config.
 */
export async function createTelegramMagicLoginUrl(input: {
  userId: string;
  nextPath?: unknown;
  client: unknown;
  webOrigin?: string;
}): Promise<string | null> {
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  if (!userId) return null;
  const origin = input.webOrigin ?? resolveTelegramWebOrigin();
  const nextPath = normalizeTelegramLoginNextPath(input.nextPath);

  try {
    const db = input.client as MagicLinkClient;
    const { data: userData, error: userError } = await db.auth.admin.getUserById(userId);
    const email = userData?.user?.email;
    if (userError || !email) return null;

    const { data, error } = await db.auth.admin.generateLink({
      type: "magiclink",
      email,
    });
    if (error) return null;

    const hashedToken = data?.properties?.hashed_token;
    if (hashedToken) {
      return `${origin}/auth/callback?token_hash=${encodeURIComponent(hashedToken)}&type=magiclink&next=${encodeURIComponent(nextPath)}`;
    }
    // Some deployments return only the action link. It still lands on the
    // configured Supabase redirect target.
    return data?.properties?.action_link ?? null;
  } catch {
    return null;
  }
}

export function buildTelegramLoginUrl(rawToken: string, webOrigin?: string): string {
  const origin = webOrigin ?? resolveTelegramWebOrigin();
  return `${origin}/api/telegram-login?t=${encodeURIComponent(rawToken)}`;
}
