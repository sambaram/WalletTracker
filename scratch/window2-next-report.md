# Window 2 — Final Sprint: QA, Security, Anti-Fee-Bypass & RPC Resilience

Date: 2026-11-24
Role: Claude Code (Window 2)
Source prompt: `prompts/WINDOW_2_CLAUDE_CODE_TESTING.md` (final-sprint revision, commit `a9eb61a`)
Scope: security, robustness, testing — no product-surface changes.

## Tóm tắt (VI)

- **207/207 test PASS** trong đúng lệnh chứng minh bắt buộc (5 file); **224/224** khi
  cộng thêm 2 suite bổ trợ; `npm run typecheck` **sạch (0 lỗi)**.
- **Phí 1%:** với mọi giá trị `platformFeeBps` do client gửi — kể cả `0`, `null`,
  `undefined`, `"0"`, `"100"`, `true`, `{}`, `[]` — server vẫn luôn gửi
  `platformFeeBps=100` lên Jupiter. Quote thiếu khối `platformFee` hoặc `feeBps ≠ 100`
  bị từ chối trước khi dựng giao dịch. `ref` luôn là ví Treasury và không thể bị chèn.
- **Fuzz tìm kiếm địa chỉ ví:** chuỗi rỗng, 500 ký tự, Base58 giả, Unicode lạ, SQL
  injection, script tag đều bị chặn với thông báo thân thiện; không mở Drawer, không
  gọi server, không lộ stack trace.
- **Phát hiện + sửa lỗi thật:** bộ giải mã Base58 thêm 1 byte ảo cho mọi địa chỉ bắt
  đầu bằng `1`, khiến địa chỉ hợp lệ System Program (`111...111`, 32 ký tự) bị từ
  chối. Đã sửa trong `src/lib/solana.ts` kèm test hồi quy.
- **RPC quá tải:** 100 × HTTP 429, 100 × timeout, 100 × mất kết nối đều fail-closed
  trong thời gian hữu hạn, không unhandled rejection, không rò rỉ listener/body.
  Khi stream SSE chết quá ngân sách retry, hook tự chuyển sang **HTTP polling 12 s**,
  tạm dừng khi tab ẩn và tự nối lại SSE khi tab hiện lại.

## Evidence

| Command | Result |
|---|---|
| `npx vitest run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts src/lib/solana-rpc-resilience.test.ts src/lib/jupiter-swap.server.test.ts src/test/window2-snipe-adversarial.test.tsx` | **207 / 207 passed** (5 files) |
| `npx vitest run src/lib/solana.test.ts src/hooks/useLiveActivity.test.ts` | **17 / 17 passed** (11 + 6) |
| `npm run typecheck` | **clean (exit 0)** |
| Telegram regression (`telegram-webhook.server.test.ts`, `src/test/telegram/*`, `telegram-link-webhook.test.ts`) | **39 / 39 passed** |
| Wallet / billing / activity regression (`src/lib/wallet/*`, `billing.functions.test.ts`, `activity.functions.test.ts`, `solana-payment.server.test.ts`) | **164 / 164 passed** |

Per-file counts for the mandated command: `solana-activity` 87, `phase-l1-accuracy`
49, `solana-rpc-resilience` 27, `jupiter-swap.server` 29,
`window2-snipe-adversarial` 15.

## Task 1 — 1% fee bypass on every Jupiter swap route

**Result: every attack fails closed.** Treasury
`5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz` and the 100-bps fee are server
constants; no caller input reaches either value.

| Attack | Observed result | Evidence |
|---|---|---|
| `platformFeeBps = 0` (also `1`, `50`, `-100`, `10_000`, `NaN`, `Infinity`, `0.5`, **`null`**, `undefined`, `"0"`, `"100"`, `true`, `{}`, `[]`) | **Ignored**; outbound quote always `platformFeeBps=100` | `src/lib/jupiter-swap.server.test.ts:229-269` |
| Build a swap from a fee-less quote or `feeBps ≠ 100` | Refused **before** contacting Jupiter | `jupiter-swap.server.test.ts:397-450` |
| Inject `ref` (`?ref=ATTACKER`, `&ref=ATTACKER`, `%26ref%3DATTACKER`, `#frag`, spaces, `<script>`) via the mint | Mint is URI-encoded; parsed URL has exactly one `ref` = Treasury, or none for literal Pro | `jupiter-swap.server.test.ts:509-568` |
| `isPro = "true"` (string) and every other non-boolean (`"false"`, `"1"`, `0`, `1`, `-1`, `null`, `undefined`, `{}`, `[]`, `NaN`) | Treated as Free — treasury `ref` present | `jupiter-swap.server.test.ts:538-568` |
| Free user tries 0% via Telegram | `isProUser` is DB-derived only (`telegram_links` → active/trialing Pro with future `current_period_end`); lookup error → `false` | `src/lib/telegram-webhook.server.ts` (referral/snipe branches); `src/test/telegram/telegram-final-sprint.test.ts` |
| Malformed amount / mint / key / slippage | Rejected before any network call; u64-bounded BigInt only | `jupiter-swap.server.test.ts:251-365` |
| Negative / fractional / unsafe referral volume | `RangeError`; no backwards fee credit | `jupiter-swap.server.test.ts:570-625` |

Route inventory: `getJupiterQuote`, `createJupiterSwapTransaction` and
`buildTraderExecutionLinks` are the only production swap paths; the only production
caller of the link builder (`telegram-webhook.server.ts`) derives `isPro` server-side
and defaults to `false` on failure. `ReferralEarningsView` imports only display
constants.

## Task 2 — Broad wallet-address search fuzz

Two user-facing search surfaces plus the shared validator are exercised with the
same hostile corpus.

| Input | Hero search (`HeroWalletSearch`) | Dashboard tracker (`WalletTrackerForm`) | Validator |
|---|---|---|---|
| empty / whitespace-only | “Please paste or type a Solana wallet address.” | toast “Please enter a Solana public address”; no server call | rejected |
| fake Base58 (`0OIl…`, wrong length, 31/33/45 chars) | “Invalid Solana public address format (must be 32-44 base58 characters).” | `aria-invalid="true"`, “Invalid Solana Address”, submit disabled | rejected |
| 500 × `1` / 500 × `a` | friendly error, no crash | friendly error, no server call | rejected |
| Unicode full-width (`＄ｗａｌｌｅｔ…`), emoji ×40 | friendly error | friendly error | rejected |
| SQL injection (`'; DROP TABLE tracked_wallets; --`, `…; DROP TABLE users`) | friendly error | friendly error | rejected |
| script tag (`<script>alert("xss")</script>`), `javascript:` | friendly error; no `<script>`/`javascript:` element rendered | friendly error | rejected |
| NUL byte appended | friendly error | friendly error | rejected |
| **System Program id** `11111111111111111111111111111111` | drawer opens (valid) | “Valid Base58”, submit enabled, trimmed address sent | **accepted (after fix)** |

Evidence: `src/test/window2-snipe-adversarial.test.tsx:383-481` (4 tests, Hero +
Dashboard + valid-path regression); `src/lib/solana.test.ts:22-62` (pure-validator
fuzz, 17 hostile inputs). Every hostile submission asserts the user-facing copy, no
dialog, no server invocation, no injected element, and no `TypeError`/stack-trace
text in the DOM or toast payloads.

### Defect found and fixed — base58 leading-zero off-by-one

`base58Decode` seeded its little-endian buffer with `[0]` **and** appended one zero
byte per leading `1`, so any value whose encoding starts with `1` gained a phantom
byte. Consequences:

- the legitimate all-ones System Program address decoded to 33 bytes and was
  rejected by `isValidSolanaAddress` (false negative);
- `base58Encode → base58Decode` round-trips were broken for payloads with a leading
  zero byte, including Ed25519 signatures that begin with `0x00`;
- `crypto.test.ts`’s random-key round-trip was latently flaky (~1/256).

Fix: start with an empty buffer (`src/lib/solana.ts:3-12`). No fail-open behavior is
possible — malformed input still returns `null`/fails shape checks. Regression tests:
`solana.test.ts:22-33`; UI acceptance: `window2-snipe-adversarial.test.tsx:443-481`.

## Task 3 — RPC congestion, connection loss and HTTP polling fallback

### 3a. RPC 429 / timeout / connection-loss storms

`src/lib/solana-rpc-resilience.test.ts:368-660`:

| Scenario | Result |
|---|---|
| 100 × HTTP 429 (`Retry-After: 0`) | 400 bounded fetches (1 + 3 retries); all reject `rate_limited`; metrics exact; **0 unhandled rejections**; limiter drained |
| 100 × RPC timeout (hanging fetch) | 100 fetches; all reject `timeout` in bounded time; **no hang**, queues 0, **0 unhandled rejections** |
| 10 × timeout with retry budget 2 | 30 fetches; fail closed as `timeout`; `retriesCount=20` |
| 100 × connection failure (`TypeError`) | 300 bounded fetches; all `network`; **0 unhandled rejections** |
| 100 × JSON-RPC `-32005` inside HTTP 200 | all classify `rate_limited`; `rateLimitResponses=100` |
| 20 retried calls sharing one `AbortSignal` | add/remove listener counts equal — no listener leak |
| 401/429/503 responses | unread body `cancel()` called once each — no buffer accumulation |

Exponential backoff with full jitter stays within bounds (50 iterations per bound);
provider `Retry-After` / reset headers are honoured and capped at 3 s.

### 3b. Automatic switch to HTTP polling

`src/hooks/useLiveActivity.test.ts:196-325` (3 new tests):

| Scenario | Result |
|---|---|
| 4 consecutive SSE failures (budget = 3 retries) | status `reconnecting` during retries, then **`polling`**; no frozen socket |
| Tab visible while polling | `onGapRecovery` (HTTP fetch of missed rows) fires every **12 s** |
| Tab hidden while polling | **zero** polls for 36 s; resumes on the next 12 s tick after becoming visible |
| Stream ticket cannot be issued (server/RPC unavailable) | **immediate** `polling`, zero `EventSource` opened |
| Returning to the tab after a fallback | SSE re-established and status returns to **`live`** |

Implementation: `src/hooks/useLiveActivity.ts:142-205` (retry budget → `polling`,
visibility-gated 12 s interval). This is the “HTTP polling dự phòng” path — the UI
keeps receiving rows through authenticated HTTP when the WebSocket/SSE path is down.

## Hardening applied (files)

1. `src/lib/solana.ts:3-12` — correct base58 decoder (empty initial buffer), fixing
   leading-zero false negatives and broken round-trips.
2. `src/lib/telegram-webhook.server.ts:480-488` — union narrowing so the new
   `points_command` branch compiles without an unsafe `reason` access (typecheck
   gate; behavior-neutral for ignored/invalid responses).
3. Pre-existing hardening retained: exact-lamport Telegram amount parser
   (`telegram-link-webhook.ts`), immutable 100-bps Jupiter fee and fee-bearing quote
   check (`jupiter-swap.server.ts`), error-response body cancellation
   (`solana-rpc.server.ts`).

## Residual risks (informational)

- Base58 validation proves **shape only**; token existence cannot be verified
  without an RPC lookup. Wallet search and Telegram snipe build preview links only —
  no server-side transaction is signed from an unverified mint.
- `TransactionForensicsDrawer` keeps a duplicate client-side URL builder without
  `encodeURIComponent`; a hostile RPC could alter the displayed link (no funds path).
  Recommend reusing `buildTraderExecutionLinks`.
- Telegram accepts a 1-lamport minimum while the Drawer enforces 0.01 SOL; both are
  preview-only. Align if a single dust policy is desired.
- Rate limiting is process-local (semaphore + metrics); multi-instance deployments
  rely on the provider’s own quota. Queue pressure is observable via
  `getRpcMetrics().queueFullRejections`.

## Concurrent worktree note

Multiple windows edit this checkout. During this sprint another session transiently
overwrote `src/lib/solana.ts`, `src/lib/solana.test.ts` and
`src/lib/jupiter-swap.server.test.ts`; the Window 2 edits were re-applied and
re-verified (the mandated command above is the post-restore run). Files for the
Season One / Whale Radar feature are owned by other windows and were only touched
where the typecheck gate required it.

## Reproduction

```bash
# Mandated proof (5 files) — 207/207
npx vitest run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts \
  src/lib/solana-rpc-resilience.test.ts src/lib/jupiter-swap.server.test.ts \
  src/test/window2-snipe-adversarial.test.tsx

# Supplementary hardening proof — 17/17
npx vitest run src/lib/solana.test.ts src/hooks/useLiveActivity.test.ts

# TypeScript gate — 0 errors
npm run typecheck
```

## Certification

Window 2 certifies, on the evidence above: (1) the 1% platform fee cannot be
suppressed or redirected through any production Jupiter swap route; (2) hostile
wallet-address search input cannot crash the UI, reach the server, inject markup, or
leak stack traces; (3) RPC rate-limit/timeout storms fail closed without leaks, and
the live view degrades smoothly to authenticated HTTP polling then recovers. All
Window 2 suites are green and TypeScript is clean as of 2026-11-24.
