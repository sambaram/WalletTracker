# Telegram account linking — status and durable storage proposal

**Status: implemented end to end.**
Two entry points share one handler (`handleTrustedTelegramUpdate` in
`src/lib/telegram-webhook.server.ts`):

- HTTP webhook: `src/routes/api/telegram-webhook.ts`.
- Fly.io daemon: `scripts/telegram-bot-runner.ts` long-polls Telegram and calls
  the same handler directly.

Persistence: `public.telegram_links` (migration 0007), Telegram-native accounts
and login tokens (0032), and group/checkout sessions (0033). The historical
proposal sections below are kept for context and may be out of date.

## What actually exists

| Piece | File | Verified behaviour |
|---|---|---|
| Token generation | `src/lib/telegram-link.ts` | `randomBytes(32)` → 64 lowercase hex chars; bound to `userId`; TTL default 15 min, capped at 1 h; returns a copy |
| Token consumption | `src/lib/telegram-link.ts` | Shape gate → lookup → used check → expiry check → mark used, with **no `await`** in between (atomic within one process) |
| Chat-bound consumption | `consumeTelegramLinkTokenForChat` | Validates the numeric chat id *before* burning the token |
| Webhook payload parsing | `src/lib/telegram-link-webhook.ts` | `/start <token>` in a **private** chat only; rejects bots, groups, malformed tokens, non-object payloads; constant-time secret header check |
| Outbound messaging | `src/lib/telegram.server.ts` | Existing, unchanged: sends to a single operator `TELEGRAM_CHAT_ID` |
| Persistence | — | **None.** `public.telegram_links` is proposed in `0007`, unused |

## What is missing (blocks "linking works")

1. A server route handler that reads `X-Telegram-Bot-Api-Secret-Token`, calls
   `verifyWebhookSecret`, then `parseTelegramLinkUpdate`.
2. An authenticated server function that mints a token for the caller's own
   `userId` (never a client-supplied id) and shows `https://t.me/<bot>?start=<token>`.
3. Persisting the verified `{ userId, chatId }` association.
4. Registering the webhook with Telegram and rotating `TELEGRAM_WEBHOOK_SECRET`.
5. An account-settings UI. **No such UI exists today.**

## Deployment model — why process memory is not sufficient

The production bundle is a **Cloudflare Worker** (`.output/server/wrangler.json`,
with `nodejs_compat`). Workers are serverless: multiple isolates run behind the
edge, and isolates are created/destroyed freely (cold starts, evictions,
deploys). Therefore:

| Scenario | In-memory store outcome |
|---|---|
| Restart / redeploy / redeploy scale-to-zero | Every outstanding token is lost; users must re-request. Fails **closed** (safe, but broken UX). |
| Two isolates, request lands on the one that did not mint | `not_found` for a perfectly valid token. Fails **closed**. |
| Concurrent requests inside one isolate | Safe: JS is single-threaded and consumption has no `await`. |
| Concurrent requests across isolates | No shared state; both could consume a *different* copy — only relevant once tokens are shared, which memory cannot do. |

So memory never *grants* an unauthorized link; it only makes linking unreliable.
That is acceptable for a demo on a single pinned instance and **unacceptable for
production**, which is why the schema below is proposed.

## Smallest durable change

Already prepared (not applied) in `drizzle/migrations/0007_billing_payment_hardening.sql`:

```sql
create table public.telegram_link_tokens (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz
);

create table public.telegram_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  chat_id text not null check (chat_id ~ '^-?\d{1,20}$'),
  linked_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint telegram_links_chat_unique unique (chat_id)
);

-- Single statement = atomic across instances.
create or replace function public.telegram_consume_link_token(_token_hash text)
returns uuid language sql security definer set search_path = pg_catalog, pg_temp as $$
  update public.telegram_link_tokens
     set consumed_at = now()
   where token_hash = _token_hash and consumed_at is null and expires_at > now()
  returning user_id;
$$;
```

Design notes:

- Store **SHA-256(token)**, never the token, so a leaked table cannot be replayed.
- `UPDATE … WHERE consumed_at IS NULL … RETURNING user_id` is the whole atomicity
  argument: two concurrent callers cannot both get a row back.
- `telegram_links.user_id` PRIMARY KEY plus `chat_id` UNIQUE prevents one chat
  from claiming two accounts and one account from holding two chats.
- Application code keeps `src/lib/telegram-link.ts` as the offline-tested
  reference implementation; only the storage layer would be swapped, and the
  injected-client test pattern in `billing-settlement.server.test.ts` shows how.
