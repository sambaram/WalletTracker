# Window 4 Telegram Production Readiness Report

Date: 2026-11-24

## Status

PASS - The Telegram VIP terminal and public-signal path are ready for
configuration-gated deployment. Live sends still require the Telegram
environment variables and webhook registration listed below.

## Implemented Scope

### Public Telegram channel

- Added `telegram-public.server.ts` with evidence-backed signal classification.
- Publishes successful wallet token accumulation events and marks transactions
  above the strict `5 SOL` flow threshold as whale signals.
- Rejects failed transactions, malformed token mints, WSOL-only events, and
  events without a positive non-WSOL token delta.
- Escapes user-controlled labels before sending HTML.
- Dispatches automatically from the ingestion/outbox path so public signals do
  not require the wallet owner to have a linked private Telegram chat.
- Uses the exact first-row keyboard:
  `[Snipe 0.5 SOL] [Snipe 2 SOL] [Soi vi tren Cadelyt.com]`.

### `/snipe <mint> <amount>`

- Accepts custom SOL amounts through the Telegram command parser.
- Validates the Solana mint and requires a positive amount no greater than
  1,000 SOL.
- Parses decimal SOL with `BigInt` lamport arithmetic and rejects sub-lamport
  or malformed inputs.
- Resolves the linked CADELYT user from `telegram_links.chat_id`.
- Grants the 0% fee tier only for an active or trialing Pro subscription whose
  `current_period_end` is still in the future.
- Builds an exact Jupiter URL with WSOL input, target output mint, the requested
  amount, and the treasury referral only for Free users.

### `/points`

- Added `/points` and `/points@CADELYTbot` command parsing.
- Resolves the linked account from the calling private chat.
- Reads live tracked-wallet and ingested-activity counts for that account.
- Returns a Season 1 balance using 50 points per tracked wallet and 5 points per
  ingested activity event.
- Returns a safe connection prompt when the chat is not linked and a bounded
  error response when the point query is unavailable.

### Callback payload safety

- Every generated snipe callback is checked against Telegram's 64-byte limit.
- The `0.5 SOL` and `2 SOL` callbacks are verified by tests.
- The wallet-inspection button is a URL button and carries no callback payload.

### Outbox throughput and cooldown

- Claims batches of up to 50 alerts.
- Processes sends through a bounded worker pool with a default concurrency of 10.
- Applies a shared 25 sends/second global limiter and a 1 second per-chat pacing
  interval.
- Releases claimed alerts without consuming retry attempts when Telegram returns
  429.
- Applies Telegram `retry_after` as a per-chat cooldown and suppresses additional
  sends until it expires.
- Verified with a 50-alert concurrent dispatch test and a 429 cooldown regression
  test.

### Dashboard Telegram Settings

- Generates the `https://t.me/CADELYTbot?start=<token>` connection deep-link.
- Displays the live Connected status and masked linked-chat identity.
- Sends test alerts through the authenticated server function.

## Proof Results

Required command:

```bash
npx vitest run src/lib/telegram-alert.test.ts src/lib/telegram-link-webhook.test.ts src/lib/telegram-webhook.server.test.ts src/lib/telegram-outbox.server.test.ts src/test/telegram/telegram-final-sprint.test.ts
npm run typecheck
```

Results:

```text
Test Files: 5 passed
Tests:      71 passed
Typecheck:  passed
ESLint:     focused Window 4 source/test checks passed with zero errors
```

## Deployment Prerequisites

- Set `TELEGRAM_BOT_TOKEN`.
- Set a strong `TELEGRAM_WEBHOOK_SECRET` and register the same value with
  Telegram.
- Set `TELEGRAM_BOT_USERNAME=CADELYTbot`.
- Set `TELEGRAM_PUBLIC_CHANNEL_ID` to the numeric `-100...` channel ID and
  grant the bot permission to post there.
- Apply the Telegram linking and alert-delivery database migrations.
- Register the production webhook with Telegram.

No bot token, public-channel credential, or webhook secret is stored in this
report or in the verified application code paths.
