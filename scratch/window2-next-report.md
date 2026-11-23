# Window 2 — Next Sprint: Adversarial Penetration Test & Security Certification

Date: 2026-11-23
Role: Claude Code (Window 2)
Source prompt: `prompts/WINDOW_2_CLAUDE_CODE_TESTING.md` (updated sprint)

## Tóm tắt (VI)

- **203/203 test PASS** trong đúng lệnh chứng minh (5 file), `npm run typecheck` sạch.
- **Routing Jupiter:** không thể inject `ref`, `isPro = "true"` (string), hay `platformFeeBps = 0`
  để hạ phí. Server luôn ép **100 bps (1%)** về Treasury
  `5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz` cho mọi người dùng Free.
- **Fuzz snipe:** Telegram và Drawer chặn đứng `-100`, `0`, `0.0000000001`,
  `999999999`, `NaN`, `Infinity`, unicode, SQLi và mint Base58 giả mạo.
- **RPC nghẽn:** 100 lỗi 429, 100 timeout, 100 mất kết nối đều xử lý gọn; không treo
  worker, không unhandled rejection, không rò rỉ listener/body.

## Evidence

| Command | Result |
|---|---|
| `npx vitest run solana-activity.test.ts phase-l1-accuracy.test.ts solana-rpc-resilience.test.ts jupiter-swap.server.test.ts window2-snipe-adversarial.test.tsx` | **203 / 203 passed** (5 files, ~4.5 s) |
| `npm run typecheck` | **clean (exit 0)** |
| Telegram parser consumer suites (`telegram-link-webhook.test.ts`, `telegram-final-sprint.test.ts`) | **23 / 23 passed** |
| Full unit suite (`npm test`) | 988 / 989 — one flaky test in `cron-lease-safety.test.ts`, which another window is actively editing (see "Concurrent worktree") |

## Task 1 — Play hacker against Jupiter routing

**Result: every attack fails closed.** Treasury address is immutable and the
1% fee is forced server-side.

| Attack | Observed result | Evidence |
|---|---|---|
| Inject a strange `ref` (`?ref=ATTACKER`, `&ref=ATTACKER`, `%26ref%3DATTACKER`, `#frag`, spaces, `<script>`) through the mint | Mint is URI-encoded; the parsed URL has **exactly one** `ref` param equal to `CADELYT_TREASURY_WALLET` (or none for literal Pro) | `jupiter-swap.server.test.ts:509-536` |
| `isPro = "true"` (string) | Treated as Free — treasury `ref` present, no 0% tier | `jupiter-swap.server.test.ts:538-575` |
| Other non-booleans: `"false"`, `"1"`, `0`, `1`, `-1`, `null`, `undefined`, `{}`, `[]`, `NaN` | All Free tier; only the literal boolean `true` removes the `ref` | same test, matrix |
| `platformFeeBps = 0` (also `1`, `50`, `-100`, `10_000`, `NaN`, `Infinity`, `0.5`) | **Ignored**; outbound quote always carries `platformFeeBps=100` | `jupiter-swap.server.test.ts:228-253` |
| Build a swap from a fee-less / 0-bps quote | Refused **before** contacting Jupiter (`platformFee.feeBps` must be exactly 100) | `jupiter-swap.server.test.ts:397-450` |
| Negative / fractional / unsafe volume to referral split | `RangeError`; no negative fee can be credited | `jupiter-swap.server.test.ts:591-607` |
| Free user tries 0% via Telegram | `isProUser` comes only from DB (`telegram_links` → `subscriptions` with active/trialing Pro and future `current_period_end`); any lookup error → `false` → 1% treasury link | `telegram-webhook.server.ts:58-97,196-218`; `src/test/telegram/telegram-final-sprint.test.ts` |

## Task 2 — Fuzz testing custom snipe inputs

Production change this sprint: `src/lib/telegram-link-webhook.ts:161` now parses
amounts into **exact lamports with BigInt**. The previous `Number(x) > 0` check
accepted sub-lamport dust like `0.0000000001` and unbounded callback amounts.

| Input | Telegram `/snipe` | Callback data | Drawer |
|---|---|---|---|
| `-100` | rejected | rejected | invalid (disabled) |
| `0` | rejected | rejected | invalid |
| `0.0000000001` (0.1 lamport) | **rejected** (sub-lamport) | **rejected** | invalid (< 0.01) |
| `0.000000001` (1 lamport) | accepted (preview only) | n/a | invalid (< 0.01) |
| `999999999` | rejected (> 1000) | **rejected** | invalid (> 1000) |
| `NaN`, `Infinity`, `-Infinity` | rejected | rejected | sanitized / invalid |
| `1e3`, `1e309`, `.5`, `5.`, `1.5.5`, `0x10` | rejected | rejected | sanitized / invalid |
| `1.5000000001` (sub-lamport precision) | rejected | rejected | sanitized |
| `1.5000000000` (trailing zeros) | accepted as 1.5 | n/a | accepted as 1.5 |
| Unicode (`١٢`, `1.5🥇`), SQLi (`1.5; DROP TABLE users;--`, `' OR 1=1--`) | rejected | rejected | sanitized / invalid |
| 400-digit amount | rejected (u64-scale bound) | rejected | invalid |
| Fake Base58 mint (`"1".repeat(32)`) | shape-valid → preview link only; no transaction is ever built or signed | same | n/a |
| Mint with wrong charset/length (`0`/`I` chars, 31/45 chars) | rejected | rejected | n/a |

Evidence: `src/test/window2-snipe-adversarial.test.tsx:73-160` (Telegram),
`:175-195` (callbacks), `:262-340` (Drawer). The Drawer test proves the Jupiter
links are byte-identical for every malformed entry, `aria-invalid="true"`, and
the Snipe button disabled; valid execution is limited to finite 0.01–1000 SOL.

## Task 3 — RPC congestion self-recovery

`src/lib/solana-rpc-resilience.test.ts:368-660`:

| Scenario | Result |
|---|---|
| 100 × HTTP 429, `Retry-After: 0` | 400 bounded fetches (1 + 3 retries); all reject `rate_limited`; metrics exact; **0 unhandled rejections**; limiter drained |
| 100 × RPC timeout (`timeoutMs: 5`, hanging fetch) | 100 fetches; all reject `timeout` in bounded time; **no hang**, limiter/queue 0, **0 unhandled rejections** |
| 10 × timeout with retry budget 2 | 30 fetches (1 + 2 retries each); all fail closed as `timeout`; `retriesCount=20` |
| 100 × connection failure (`TypeError`) | 300 bounded fetches; all `network`; **0 unhandled rejections** |
| 100 × JSON-RPC `-32005` inside HTTP 200 | all classify `rate_limited`; `rateLimitResponses=100` |
| 20 retried calls sharing one `AbortSignal` | add/remove listener counts equal — no listener leak |
| 401/429/503 responses | unread body `cancel()` called once each — no buffer accumulation |

Backoff/jitter: existing tests (50 iterations per bound) confirm
`random(0, min(MAX, BASE·2^(n-1)))` stays within bounds and that provider
`Retry-After` is honored and capped at 3 s. Production hardening in
`solana-rpc.server.ts:487` releases unread bodies on every error path.

## Hardening applied (files)

1. `src/lib/telegram-link-webhook.ts:141-178` — exact-lamport amount parser for
   both `/snipe` and callback data; sub-lamport, >1000 SOL, non-decimal, and
   unicode digits are refused. Callbacks are now also capped at 1000 SOL.
2. `src/lib/jupiter-swap.server.ts` — immutable 100-bps fee, strict amount /
   mint / key / slippage validation, quote fee-integrity check, strict
   `isPro === true`, fail-closed referral split.
3. `src/lib/solana-rpc.server.ts:487` — error-response body cancellation.

## Residual risks (informational)

- Base58 validation proves **shape only**; mint existence cannot be verified
  without an RPC lookup. This flow only emits preview links (no server-side
  transaction builder), so a fake mint grants nothing.
- The Drawer keeps a duplicate URL builder without `encodeURIComponent`; a
  hostile RPC could alter the client-side link (display-only, no funds path).
  Recommend reusing `buildTraderExecutionLinks`.
- Telegram accepts the 1-lamport minimum while the Drawer enforces 0.01 SOL;
  both are preview-only. Align if a single dust policy is desired.

## Concurrent worktree note

Multiple windows are editing this checkout. At report time
`src/lib/cron-lease-safety.test.ts` (another window's in-flight edit) fails its
10-worker single-flight assertion; it also fails standalone while that file is
being modified. It is unrelated to Window 2 files. All Window 2 suites are green.

## Reproduction

```bash
npx vitest run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts \
  src/lib/solana-rpc-resilience.test.ts src/lib/jupiter-swap.server.test.ts \
  src/test/window2-snipe-adversarial.test.tsx
npm run typecheck
```
