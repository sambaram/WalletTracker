/**
 * CADELYT — server-side alert filter state (mutes, per-wallet threshold and
 * the DCA message registry).
 *
 * Every lookup is best-effort: a deployment that has not applied migration
 * 0031 yet, a transient database error or a deleted row all degrade to "no
 * extra filter", never to a failed delivery. Security alerts are unaffected.
 */

import { appendCoalescedAlertLine } from "./alert-noise";

export type TelegramAlertFilterState = {
  mutedMints: ReadonlySet<string>;
  /** One-wallet "$500+" shortcut. Null when the user has not set one. */
  walletMinTradeUsd: number | null;
};

export const EMPTY_ALERT_FILTER_STATE: TelegramAlertFilterState = {
  mutedMints: new Set<string>(),
  walletMinTradeUsd: null,
};

export type AlertCoalesceKey = {
  userId: string;
  walletAddress: string;
  tokenMint: string;
  side: "buy" | "sell" | "swap";
};

export type CoalescedAlert = {
  messageId: number;
  text: string;
  updatedAtMs: number;
};

type MuteQuery = PromiseLike<{
  data: Array<Record<string, unknown>> | null;
  error: unknown;
}>;

type OverrideQuery = PromiseLike<{
  data: Record<string, unknown> | null;
  error: unknown;
}>;

type CoalesceQuery = PromiseLike<{
  data: Record<string, unknown> | null;
  error: unknown;
}>;

type FilterStateClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        gt: (column: string, value: unknown) => MuteQuery;
        eq: (
          column: string,
          value: unknown,
        ) => {
          maybeSingle: () => OverrideQuery;
        };
      };
    };
  };
};

type CoalesceClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        eq: (
          column: string,
          value: unknown,
        ) => {
          eq: (
            column: string,
            value: unknown,
          ) => {
            eq: (
              column: string,
              value: unknown,
            ) => {
              gt: (
                column: string,
                value: unknown,
              ) => {
                maybeSingle: () => CoalesceQuery;
              };
            };
          };
        };
      };
    };
    upsert: (
      row: Record<string, unknown>,
      options: { onConflict: string },
    ) => PromiseLike<{ error: unknown }>;
  };
};

function parsePositiveNumber(value: unknown): number | null {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Loads the two per-user filter overrides in parallel. `walletAddress` scopes
 * the one-tap threshold to the wallet whose alert the user tapped.
 */
export async function loadTelegramAlertFilterState(
  client: unknown,
  userId: string,
  walletAddress: string,
  nowMs: number = Date.now(),
): Promise<TelegramAlertFilterState> {
  const cleanUser = typeof userId === "string" ? userId.trim() : "";
  const cleanWallet = typeof walletAddress === "string" ? walletAddress.trim() : "";
  if (!cleanUser) return EMPTY_ALERT_FILTER_STATE;

  try {
    const db = client as FilterStateClient;
    const nowIso = new Date(nowMs).toISOString();

    const [mutes, override] = await Promise.all([
      db
        .from("telegram_token_mutes")
        .select("token_mint")
        .eq("user_id", cleanUser)
        .gt("muted_until", nowIso),
      cleanWallet
        ? db
            .from("telegram_wallet_alert_overrides")
            .select("min_trade_usd")
            .eq("user_id", cleanUser)
            .eq("wallet_address", cleanWallet)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    const mutedMints = new Set<string>();
    if (!mutes.error && Array.isArray(mutes.data)) {
      for (const row of mutes.data) {
        const mint = typeof row["token_mint"] === "string" ? row["token_mint"].trim() : "";
        if (mint) mutedMints.add(mint);
      }
    }

    const walletMinTradeUsd =
      !override.error && override.data ? parsePositiveNumber(override.data["min_trade_usd"]) : null;

    return { mutedMints, walletMinTradeUsd };
  } catch {
    return EMPTY_ALERT_FILTER_STATE;
  }
}

function parseMessageId(value: unknown): number | null {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/.test(value.trim())
        ? Number(value)
        : Number.NaN;
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Returns the previous alert message for this wallet+token+side when it is
 * still inside the DCA window. A missing table degrades to null (new message).
 */
export async function getCoalescedAlert(
  client: unknown,
  key: AlertCoalesceKey,
  windowSeconds: number,
  nowMs: number = Date.now(),
): Promise<CoalescedAlert | null> {
  if (!Number.isFinite(windowSeconds) || windowSeconds <= 0) return null;
  try {
    const db = client as CoalesceClient;
    const sinceIso = new Date(nowMs - windowSeconds * 1000).toISOString();
    const { data, error } = await db
      .from("telegram_alert_coalescing")
      .select("message_id, message_text, updated_at")
      .eq("user_id", key.userId)
      .eq("wallet_address", key.walletAddress)
      .eq("token_mint", key.tokenMint)
      .eq("side", key.side)
      .gt("updated_at", sinceIso)
      .maybeSingle();
    if (error || !data) return null;

    const messageId = parseMessageId(data["message_id"]);
    const text = typeof data["message_text"] === "string" ? data["message_text"] : "";
    if (messageId === null || !text) return null;
    const updatedAtMs =
      typeof data["updated_at"] === "string" ? Date.parse(data["updated_at"]) : Number.NaN;

    return {
      messageId,
      text,
      updatedAtMs: Number.isFinite(updatedAtMs) ? updatedAtMs : nowMs,
    };
  } catch {
    return null;
  }
}

/** Remembers the last alert message so the next DCA leg can edit it in place. */
export async function recordCoalescedAlert(
  client: unknown,
  key: AlertCoalesceKey,
  messageId: number,
  text: string,
  nowMs: number = Date.now(),
): Promise<void> {
  if (!Number.isSafeInteger(messageId) || messageId <= 0) return;
  const cleanText = typeof text === "string" ? text.slice(0, 4_000).trim() : "";
  if (!cleanText) return;
  try {
    const db = client as CoalesceClient;
    await db.from("telegram_alert_coalescing").upsert(
      {
        user_id: key.userId,
        wallet_address: key.walletAddress,
        token_mint: key.tokenMint,
        side: key.side,
        message_id: messageId,
        message_text: cleanText,
        updated_at: new Date(nowMs).toISOString(),
      },
      { onConflict: "user_id,wallet_address,token_mint,side" },
    );
  } catch {
    // The next DCA leg simply sends a new message.
  }
}

/** Builds the edited text; null means "too long, send a fresh message". */
export function buildCoalescedAlertText(
  previous: CoalescedAlert,
  addendum: string | null,
): string | null {
  if (!addendum) return null;
  return appendCoalescedAlertLine(previous.text, addendum);
}
