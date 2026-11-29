import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  _resetTelegramGroupAdminCache,
  formatTelegramGroupDenied,
  formatTelegramGroupStatus,
  formatTelegramGroupWelcome,
  isTelegramGroupAdmin,
  isTelegramGroupChatId,
  mirrorTelegramAlertToGroups,
  registerTelegramGroup,
  sanitizeGroupReplyMarkup,
  type TelegramGroupRow,
} from "./telegram-groups.server";
import { extractTelegramUpdateContext, parseTelegramActionUpdate } from "./telegram-link-webhook";

vi.mock("./telegram.server", () => ({
  sendTelegramMessage: vi.fn(async () => ({ ok: true })),
  answerTelegramCallbackQuery: vi.fn(async () => ({ ok: true })),
}));

import { sendTelegramMessage } from "./telegram.server";

const GROUP_ID = "-1001234567890";
const OWNER_TG = "777000111";

function group(overrides: Partial<TelegramGroupRow> = {}): TelegramGroupRow {
  return {
    chat_id: GROUP_ID,
    title: "Whale Desk",
    owner_user_id: "user-1",
    owner_telegram_user_id: OWNER_TG,
    is_active: true,
    min_trade_usd: 0,
    ...overrides,
  };
}

function clientWith(rows: TelegramGroupRow[]) {
  return {
    from: () => ({
      select: () => ({
        eq: async () => ({ data: rows, error: null }),
      }),
    }),
  };
}

beforeEach(() => {
  _resetTelegramGroupAdminCache();
  vi.mocked(sendTelegramMessage).mockClear();
  vi.mocked(sendTelegramMessage).mockResolvedValue({ ok: true } as never);
});

describe("group ids and copy", () => {
  it("accepts only negative Telegram chat ids", () => {
    expect(isTelegramGroupChatId(GROUP_ID)).toBe(true);
    expect(isTelegramGroupChatId("-42")).toBe(true);
    expect(isTelegramGroupChatId("777000111")).toBe(false);
    expect(isTelegramGroupChatId("-abc")).toBe(false);
  });

  it("shows the admin's plan limit and admin-only controls", () => {
    const text = formatTelegramGroupWelcome({
      title: "Whale Desk",
      planLabel: "Pro",
      walletCount: 24,
      walletLimit: 100,
      minTradeUsd: 0,
      botUsername: "cadelyt_bot",
    });
    expect(text).toContain("CADELYT Group Mode is on");
    expect(text).toContain("<b>Pro</b>");
    expect(text).toContain("(24/100 wallets)");
    expect(text).toContain("/group min 500");
    expect(text).toContain("Only group admins can change these settings");
    expect(text).toContain("https://t.me/cadelyt_bot");
  });

  it("escapes a hostile group title", () => {
    const text = formatTelegramGroupWelcome({
      title: "<script>alert(1)</script>",
      planLabel: "Free",
      walletCount: 0,
      walletLimit: 5,
      minTradeUsd: 0,
    });
    // The title is sanitized to plain text (angle brackets stripped) before it
    // is escaped, so Telegram can never parse an injected tag.
    expect(text).not.toContain("<script>");
    expect(text).not.toContain("&lt;script&gt;");
    expect(text).toContain("script alert(1) /script");
  });

  it("renders live/paused state and the noise floor", () => {
    const live = formatTelegramGroupStatus({
      title: "Whale Desk",
      planLabel: "Starter",
      walletCount: 3,
      walletLimit: 25,
      minTradeUsd: 500,
      isActive: true,
      canManage: true,
    });
    expect(live).toContain("🟢 live");
    expect(live).toContain("$500");
    expect(live).toContain("/group off");

    const paused = formatTelegramGroupStatus({
      title: "Whale Desk",
      planLabel: "Free",
      walletCount: 0,
      walletLimit: 5,
      minTradeUsd: 0,
      isActive: false,
      canManage: false,
    });
    expect(paused).toContain("⏸ paused");
    expect(paused).toContain("Only group admins");
  });

  it("has a dedicated denial message", () => {
    expect(formatTelegramGroupDenied()).toContain("Admins only");
  });
});

describe("group registration ownership", () => {
  it("never lets a second admin replace an active group's owner", async () => {
    const rows: TelegramGroupRow[] = [group()];
    const client = {
      from: () => ({
        select: () => {
          const query = {
            eq: () => query,
            maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
          };
          return query;
        },
        update: (patch: Partial<TelegramGroupRow>) => ({
          async eq() {
            Object.assign(rows[0]!, patch);
            return { error: null };
          },
        }),
        upsert: async (row: TelegramGroupRow) => {
          rows[0] = row;
          return { error: null };
        },
      }),
    };
    const result = await registerTelegramGroup({
      chatId: GROUP_ID,
      title: "Renamed Desk",
      ownerUserId: "user-2",
      ownerTelegramUserId: "999000111",
      client,
    });
    expect(result?.owner_user_id).toBe("user-1");
    expect(result?.owner_telegram_user_id).toBe(OWNER_TG);
    expect(result?.title).toBe("Renamed Desk");
  });
});

describe("Telegram admin proof", () => {
  it("accepts creator and administrator only", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ ok: true, result: { status: "administrator" } }),
    );
    await expect(
      isTelegramGroupAdmin({
        botToken: "123:abc",
        chatId: GROUP_ID,
        telegramUserId: "42",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toBe(true);

    _resetTelegramGroupAdminCache();
    const memberFetch = vi.fn(async () =>
      Response.json({ ok: true, result: { status: "member" } }),
    );
    await expect(
      isTelegramGroupAdmin({
        botToken: "123:abc",
        chatId: GROUP_ID,
        telegramUserId: "43",
        fetchImpl: memberFetch as unknown as typeof fetch,
      }),
    ).resolves.toBe(false);
  });

  it("fails closed when Telegram cannot answer", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(
      isTelegramGroupAdmin({
        botToken: "123:abc",
        chatId: GROUP_ID,
        telegramUserId: "44",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toBe(false);
  });

  it("caches an answer for the same chat and user", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ ok: true, result: { status: "creator" } }));
    const args = {
      botToken: "123:abc",
      chatId: GROUP_ID,
      telegramUserId: "45",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    };
    await isTelegramGroupAdmin(args);
    await isTelegramGroupAdmin(args);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("group-safe alert markup", () => {
  it("drops callback buttons but keeps chart, copy and trade links", () => {
    const markup = {
      inline_keyboard: [
        [
          { text: "Solscan Tx", url: "https://solscan.io/tx/abc" },
          { text: "Fast Buy", url: "https://jup.ag/swap/SOL-mint" },
        ],
        [{ text: "Copy CA", copy_text: { text: "mint" } }],
        [{ text: "Mute 24h", callback_data: "mute:mint" }],
        [{ text: "Bad", url: "javascript:alert(1)" }],
      ],
    };
    expect(sanitizeGroupReplyMarkup(markup)).toEqual({
      inline_keyboard: [
        [
          { text: "Solscan Tx", url: "https://solscan.io/tx/abc" },
          { text: "Fast Buy", url: "https://jup.ag/swap/SOL-mint" },
        ],
        [{ text: "Copy CA", copy_text: { text: "mint" } }],
      ],
    });
  });

  it("returns undefined when nothing is safe", () => {
    expect(
      sanitizeGroupReplyMarkup({ inline_keyboard: [[{ text: "x", callback_data: "mute:m" }]] }),
    ).toBeUndefined();
  });
});

describe("group alert mirror", () => {
  it("sends to every active group owned by the user", async () => {
    const result = await mirrorTelegramAlertToGroups({
      userId: "user-1",
      text: "🛰 test alert",
      valueUsd: 1200,
      replyMarkup: {
        inline_keyboard: [[{ text: "Mute", callback_data: "mute:m" }]],
      },
      botToken: "123:abc",
      client: clientWith([group(), group({ chat_id: "-1009999999999", title: "Second" })]),
    });
    expect(result).toEqual({ sent: 2, skipped: 0 });
    expect(sendTelegramMessage).toHaveBeenCalledTimes(2);
    const [, config, , options] = vi.mocked(sendTelegramMessage).mock.calls[0]!;
    expect(config).toMatchObject({ chatId: GROUP_ID });
    expect(JSON.stringify(options?.reply_markup ?? {})).not.toContain("callback_data");
  });

  it("respects the group noise floor, including unknown values", async () => {
    const result = await mirrorTelegramAlertToGroups({
      userId: "user-1",
      text: "alert",
      valueUsd: 200,
      botToken: "123:abc",
      client: clientWith([group({ min_trade_usd: 500 })]),
    });
    expect(result).toEqual({ sent: 0, skipped: 1 });

    const unknown = await mirrorTelegramAlertToGroups({
      userId: "user-1",
      text: "alert",
      valueUsd: null,
      botToken: "123:abc",
      client: clientWith([group({ min_trade_usd: 500 })]),
    });
    expect(unknown).toEqual({ sent: 0, skipped: 1 });
  });

  it("does nothing without a bot token or groups", async () => {
    expect(await mirrorTelegramAlertToGroups({ userId: "u", text: "t", botToken: "" })).toEqual({
      sent: 0,
      skipped: 0,
    });
    expect(
      await mirrorTelegramAlertToGroups({
        userId: "u",
        text: "t",
        botToken: "123:abc",
        client: clientWith([]),
      }),
    ).toEqual({ sent: 0, skipped: 0 });
  });
});

describe("group update parsing", () => {
  it("reads chat type, title and sender from a group message", () => {
    const ctx = extractTelegramUpdateContext({
      message: {
        text: "/group",
        chat: { id: -1001234567890, type: "supergroup", title: "Whale Desk" },
        from: { id: 777000111, is_bot: false },
      },
    });
    expect(ctx).toEqual({
      chatId: GROUP_ID,
      chatType: "supergroup",
      chatTitle: "Whale Desk",
      fromId: OWNER_TG,
      isBotSender: false,
      botMembershipStatus: null,
    });
  });

  it("reads chat type and sender from a callback query", () => {
    const ctx = extractTelegramUpdateContext({
      callback_query: {
        id: "cb-1",
        data: "menu:upgrade",
        message: { chat: { id: 777000111, type: "private" } },
        from: { id: 777000111, is_bot: false },
      },
    });
    expect(ctx.chatType).toBe("private");
    expect(ctx.fromId).toBe("777000111");
  });

  it("reads the bot membership change and actor", () => {
    const ctx = extractTelegramUpdateContext({
      my_chat_member: {
        chat: { id: -1001234567890, type: "group", title: "Desk" },
        from: { id: 555000111, is_bot: false },
        new_chat_member: { status: "administrator" },
      },
    });
    expect(ctx.chatId).toBe(GROUP_ID);
    expect(ctx.fromId).toBe("555000111");
    expect(ctx.botMembershipStatus).toBe("administrator");
  });

  it("parses /group status, min, on and off", () => {
    const parse = (text: string) =>
      parseTelegramActionUpdate({
        message: {
          text,
          chat: { id: -1001234567890, type: "supergroup" },
          from: { id: 1 },
        },
      });

    expect(parse("/group")).toMatchObject({ kind: "group_command", action: "status" });
    expect(parse("/group min 500")).toMatchObject({
      kind: "group_command",
      action: "min",
      minTradeUsd: 500,
    });
    expect(parse("/group min 0")).toMatchObject({
      kind: "group_command",
      action: "min",
      minTradeUsd: 0,
    });
    expect(parse("/group on")).toMatchObject({ kind: "group_command", action: "on" });
    expect(parse("/group off")).toMatchObject({ kind: "group_command", action: "off" });
    // Out-of-range minimum degrades to status instead of storing a wild value.
    expect(parse("/group min 9999")).toMatchObject({
      kind: "group_command",
      action: "status",
    });
  });
});
