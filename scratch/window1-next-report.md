# Window 1 — Báo cáo Database, Whale Seeds & Data Pipeline (Sprint Tối Hậu)

Ngày: 2026-11-24
Phạm vi: `prompts/WINDOW_1_CLAUDE_CODE_DATABASE.md`
Trạng thái: **Hoàn thành — 0 lỗi TypeScript, toàn bộ test thuộc phạm vi Window 1 pass,
5 ví cá voi đã được seed + tự động sync mỗi 5 phút.**

## TL;DR

- **Whale seeds (task 1 — MỚI):** migration `0019_curated_whale_wallets.sql` tạo
  catalog `public.curated_wallets`, seed **5 ví Solana thật** (đã verify sống trên
  mainnet), materialize thành 5 `tracked_wallets` thuộc một **system owner UUID**
  cố định, và mở **RPC public read-only** `list_curated_wallet_activity()` để bất
  kỳ khách anon nào cũng đọc được luồng giao dịch mới nhất mà không cần tìm ví.
- **Auto-sync (task 1):** cron worker thêm **curated priority phase** — 5 ví catalog
  được sync trên **mọi run** (mỗi 5 phút), trước batch fair của user wallets, nên
  không bị hàng nghìn ví người dùng làm đói dữ liệu demo. Checkpoint do `runSync`
  quản lý như mọi ví khác; dedupe bảo đảm không sync 2 lần/run.
- **Indexing (task 2):** giữ nguyên kết quả sprint trước — **7/7 query shape dùng
  index, không Seq Scan**, latency 0.207–0.643 ms trên fixture 10k event. Shape
  mới của curated feed cũng được chứng minh dùng `wallet_activity_wallet_time_idx`
  (EXPLAIN với seq/bitmap/sort disabled). Không thêm index mới.
- **Cron safety (task 3):** không thay đổi cơ chế lease; curated phase chạy **bên
  trong cùng lease**, bounded 5 ví, không lock mới. Test 10-worker đồng thời của
  sprint trước vẫn pass nguyên vẹn.
- **Bằng chứng DB thật:** áp **toàn bộ 20 migration** lên PostgreSQL engine thật
  (PGlite/WASM) và chạy 18 assertion — **18/18 PASS**. File
  `scratch/verify-curated-wallets-e2e.sql` chạy sạch trên DB đã apply 0000–0019.

---

## 1. Whale Seeds — Curated Smart Money Wallets (task 1)

### 1.1 Vì sao cần system owner

`tracked_wallets` là per-user (`user_id NOT NULL`, RLS `auth.uid() = user_id`), và
`wallet_activity` thừa hưởng cùng boundary qua trigger
`wallet_activity_set_owner()`. Khách mới chưa add ví thì không có gì để xem.

Migration 0019 giải quyết bằng một **synthetic owner UUID** cố định:

```
cade1700-0000-4000-8000-00000000cade
```

- UUID này không thể bị chiếm: `sub` của JWT do Supabase Auth cấp, không có user
  thật nào mang UUID này. RLS insert vẫn pin `user_id = auth.uid()` cho client.
- Owner cần entitlement Pro (limit 25) để trigger `enforce_wallet_limit` cho phép
  5 ví. `ensure_curated_tracked_wallets()` upsert subscription Pro với
  `current_period_end = now() + 100 years` (0016 yêu cầu period còn hạn), tự phục
  hồi nếu subscription bị expire/downgrade.

### 1.2 Nguồn 5 địa chỉ & verify

Nguồn: Dune dashboard công khai **"Smart Money Accumulation — Solana"** (query
7631254, repeat-winner set). Tiêu chí tuyển documented: ≥ $1,000 realized profit
sau bán trên ≥ 3 token khác nhau, < 4,000 lifetime trades, net-positive, loại
cluster bot phối hợp.

| # | Address | Label |
|---|---|---|
| 1 | `2MxsByU3X5gMaqwaNZYUZnHFTpB6yCMfUxxCoeWvWQ8J` | Smart Money 01 |
| 2 | `FZU5bqYanpBuBzGDHshQL9rZb8PYS45tyP9q44eQpGsK` | Smart Money 02 |
| 3 | `28pryh85shDtwFWoU2PyWSdaTveKkDSr2AkRxQGEarBW` | Smart Money 03 |
| 4 | `CxLqd89BRrFBSvfxiFmTDgx3yRCoWvxbKLFvoeiBLwU1` | Smart Money 04 |
| 5 | `Bdrs3hKcEe4PpM91risoYm5YKceQ7tsaovs4otog6HBz` | Smart Money 05 |

**Verify sống (2026-11-24):** gọi `getSignaturesForAddress` trên
`https://api.mainnet-beta.solana.com` — cả 5 ví đều trả về signature gần nhất
(slot ~473.2M, blockTime ~1795504xxx), tức là ví thật, đang hoạt động.

**Không lưu PnL / balance / win-rate vào DB.** Số liệu hiệu suất thay đổi mỗi
ngày; đóng băng vào label sẽ biến thành claim sai. Label/tagline chỉ mô tả
phương pháp tuyển chọn. UI muốn hiển thị PnL phải tính live từ `wallet_activity`.

### 1.3 Những gì được tạo

| Object | Vai trò |
|---|---|
| `public.curated_wallets` | Catalog public: `address` PK, `label`, `tagline`, `display_rank`, `is_active`. RLS bật; anon/authenticated chỉ SELECT active rows; mọi quyền ghi thuộc `service_role`. |
| `public.ensure_curated_tracked_wallets()` | SECURITY DEFINER, **chỉ service_role**: upsert subscription Pro cho system owner + upsert 5 `tracked_wallets` với `tags = {curated, whale}`, `is_paused = false`, `checkpoint_at = now()`, `last_synced_at = NULL`. Idempotent. |
| `public.list_curated_wallet_activity(p_address text, p_limit int)` | SECURITY DEFINER, **anon + authenticated**: trả activity mới nhất **chỉ** của 5 ví curated; clamp limit 1..200; không trả `user_id`/`wallet_id`. |
| Index `curated_wallets_display_rank_idx` | `(display_rank, address) WHERE is_active` — đọc catalog có thứ tự. |

Seed `tracked_wallets` cố ý để `last_synced_at = NULL` (ưu tiên đầu hàng đợi
fairness) và `checkpoint_signature = NULL` (lần sync đầu lấy 1 page; sau đó
`runSync` tự lưu checkpoint).

### 1.4 Curated priority phase trong cron

`src/lib/cron-worker.server.ts`:

- `CronWorkerDb.getCuratedTrackedWallets?()` (optional để tương thích test cũ)
  query `user_id = system AND is_paused = false AND tags @> {curated}`.
  Dùng index unique `(user_id, address)` qua leading-column equality — chỉ đọc
  vài dòng của system owner, không scan toàn bộ `tracked_wallets`. User không thể
  tự gắn tag `curated` để giành ưu tiên vì `user_id` bị RLS pin.
- `executeScheduledMonitoringRun()` fetch song song curated + fair batch, dedupe
  theo `id`, xử lý **curated trước**, rồi batch fair đầy đủ như cũ.
- Tổng thêm tối đa 5 ví/run (bounded bởi `CURATED_WALLET_MAX = 25` = Pro limit).
- Lỗi query curated **không chặn** batch user; lỗi batch fair **không chặn**
  curated. Cả hai được surface qua `summary.errors` và console.
- Summary mới: `curatedWalletsAttempted`, `curatedWalletsSucceeded`; log cron có
  thêm `curated=X/Y`.

### 1.5 Hợp đồng tích hợp cho Window 3 / Window 5

```ts
// 5 card ví (public, không cần JWT — anon key)
const { data: whales } = await supabase
  .from("curated_wallets")
  .select("address,label,tagline,display_rank")
  .eq("is_active", true)
  .order("display_rank", { ascending: true });

// Luồng giao dịch mới nhất (public, anon/authenticated đều gọi được)
const { data: feed } = await supabase.rpc("list_curated_wallet_activity", {
  p_address: null,      // hoặc một address cụ thể
  p_limit: 50,          // clamp 1..200
});
```

**Giới hạn cần biết:** SSE live stream hiện chỉ mint ticket cho ví thuộc sở hữu
của caller (`issueLiveActivityTicket` + `live-activity-stream.server.ts` kiểm tra
`wallet.user_id === binding.userId`). Vì vậy 5 ví system-owned **chưa** stream
SSE trực tiếp được; card curated nên poll RPC trên (dữ liệu đã được cron làm mới
mỗi 5 phút), hoặc phải mở rộng stream auth cho tập curated trong một sprint sau
(thay đổi auth path — nằm ngoài phạm vi UI của Window 1).

---

## 2. Indexing & Query Shape (task 2)

### 2.1 Kết quả sprint trước (giữ nguyên, vẫn đúng)

Fixture 10.000 `wallet_activity` + 500 repair + 2.000 `tracked_wallets` + 200
subscriptions, chạy `scratch/verify-window1-db-perf.sql`:

| Query shape thật | Index | Kết quả |
|---|---|---|
| `wallet_id = ? ORDER BY block_time DESC NULLS LAST LIMIT 26` | `wallet_activity_wallet_time_idx` | PASS |
| `address = ? ORDER BY block_time DESC NULLS LAST LIMIT 26` | `wallet_activity_address_time_idx` (0018) | PASS |
| repair: `status='unknown' AND fee_lamports IS NULL AND attempts<3` | `wallet_activity_repair_candidates_idx` | PASS |
| `ON CONFLICT (wallet_id, signature) DO NOTHING` | `wallet_activity_unique_tx` | PASS (replay 0 rows) |
| `tracked_wallets user_id = ?` | `tracked_wallets_user_id_address_key` | PASS |
| `tracked_wallets address = ?` | `tracked_wallets_address_idx` | PASS |
| `is_paused=false ORDER BY last_synced_at ASC NULLS FIRST LIMIT 10` | `tracked_wallets_cron_fairness_idx` | PASS |
| `subscriptions user_id = ?` | `subscriptions_pkey` | PASS |

Latency đo được: address feed **0.207 ms**, wallet feed **0.643 ms**,
tracked_wallets user list **0.347 ms**, subscription lookup **0.244 ms**. Insert
10k rows: **231.54 ms** với `wal_buffers=64MB` (target 400 ms), replay 0 rows.

**Về `classification`:** không có query SQL nào filter/order theo
`classification` — filter type/status của UI là client-side sau khi đã lấy 26
rows. Vì vậy **không thêm index `(classification, block_time)`**: sẽ chỉ tăng
write amplification mà không phục vụ shape nào. Repair predicate đã có partial
index riêng.

### 2.2 Curated feed — shape mới, index-backed

RPC dùng **LATERAL per-wallet**, không sort toàn bảng:

```sql
from curated_wallets c
join tracked_wallets w
  on w.user_id = '<system>'::uuid and w.address = c.address
cross join lateral (
  select wa.* from wallet_activity wa
   where wa.wallet_id = w.id
   order by wa.block_time desc nulls last
   limit :n
) a
order by a.block_time desc nulls last
limit :n;
```

- Join `(user_id, address)` dùng unique index.
- Mỗi ví lấy `n` dòng mới nhất bằng `wallet_activity_wallet_time_idx`
  (`wallet_id, block_time DESC NULLS LAST`) — index đã được benchmark ở §2.1.
- Outer sort chỉ nhìn ≤ `n × 5` dòng. Tránh hoàn toàn global `ORDER BY block_time`
  trên toàn bộ `wallet_activity` (sẽ phải scan/sort cả bảng khi có nhiều user).

**Bằng chứng:** EXPLAIN với `enable_seqscan=off`, `enable_bitmapscan=off`,
`enable_sort=off` trên DB thật (20 migrations) → plan chứa
`wallet_activity_wallet_time_idx`, **không có Seq Scan**. Assertion này nằm trong
`scratch/verify-curated-wallets-e2e.sql` §6.

---

## 3. Cron Deadlock & Single-Flight (task 3)

Không thay đổi cơ chế lease (0015) — curated phase chạy **bên trong** lease đã
acquire, cùng `abortSignal` / `isLeaseStale` fencing:

- 1 worker thắng lease; các worker khác `contended` → HTTP **409**
  `run_in_progress`, không RPC, không ghi DB.
- Lease unavailable → HTTP **503** `lease_unavailable`, fail closed.
- TTL 120 s, heartbeat 30 s, cadence 5 phút.
- Test 10-worker đồng thời + crashed-worker takeover trong
  `src/lib/cron-lease-safety.test.ts` **không bị sửa** và vẫn pass.
- Curated phase thêm tối đa 5 lần `runSync` tuần tự, không tạo lock mới, không
  chạy song song trong một worker; không thể deadlock với batch fair.

---

## 4. Kết quả lệnh chứng minh

### 4.1 Lệnh bắt buộc của brief

```bash
npx vitest run src/lib/solana-checkpoint.test.ts \
  src/lib/billing-quota-sql.test.ts \
  src/lib/cron-lease-sql.test.ts \
  src/lib/database-schema-contracts.test.ts
# 4 files, 50 tests passed

npm run typecheck
# tsc --noEmit — 0 lỗi
```

### 4.2 Test mới cho sprint này

```bash
npx vitest run src/lib/curated-wallets-sql.test.ts \
  src/lib/cron-curated-wallets.test.ts \
  src/lib/cron-worker.server.test.ts \
  src/lib/cron-fairness.test.ts \
  src/lib/safe-migration-runner.test.ts \
  src/lib/migration-manifest.test.ts
# 6 files, 111 tests passed
```

- `curated-wallets-sql.test.ts`: khóa catalog read-only, seed khớp
  `src/lib/curated-wallets.ts`, materialiser Pro/idempotent, RPC chỉ trả curated
  + clamp limit, không lộ `user_id`/`wallet_id`.
- `cron-curated-wallets.test.ts`: query scoped owner+tag, curated chạy trước,
  không sync trùng, lỗi curated không chặn user batch, lỗi fair batch không chặn
  curated, backward-compat khi DB không có method curated.

### 4.3 Toàn bộ suite

```bash
npm test
# 76 files: 75 passed, 1 failed — 1027 tests passed, 1 failed
```

**Failure duy nhất KHÔNG thuộc Window 1:**
`src/test/theme-contract.test.ts` báo `WhaleRadar.tsx matches /\bbg-white\b/`.
`src/components/site/WhaleRadar.tsx` là file **untracked của Window 3** (tạo
14:16 trong lúc sprint đang chạy); pattern bắt nhầm utility
`bg-white/[0.025]` (nền trong suốt, không phải light-mode). Window 1 không sửa
file UI/test của window khác. Cần Window 2 (test owner) thêm file vào allowlist
hoặc Window 3 đổi sang utility không khớp `\bbg-white\b`.

### 4.4 Bằng chứng PostgreSQL thật (PGlite)

Môi trường này **không có** `postgres.exe` (chỉ có data/include/lib/share), nên
`npm run test:integration` bị chặn:
`BLOCKED: required PostgreSQL binary missing: postgres` — lỗi môi trường, không
phải lỗi migration. Thay vào đó, đã dùng **PGlite (PostgreSQL engine thật, WASM)**
trong thư mục tạm biệt lập:

```
applied 20 migrations in order (0000–0019)
PASS  curated_wallets seeded with 5 active rows
PASS  5 system-owned tracked_wallets materialised
PASS  system wallets: unpaused, tagged curated+whale, no checkpoint signature
PASS  synthetic owner has an active, unexpired Pro entitlement
PASS  RLS enabled; exactly one SELECT policy for anon+authenticated
PASS  client roles: catalog SELECT yes, writes no, public RPC yes, materialiser no
PASS  anon sees only 5 active catalog rows (inactive row hidden)
PASS  feed returns only curated rows; user-private wallet never leaks
PASS  p_limit 0 → 1 row; p_limit 10000 → clamped
PASS  anon can execute the feed RPC
PASS  both functions SECURITY DEFINER; feed STABLE
PASS  ensure_curated_tracked_wallets idempotent (5 → still 5)
PASS  feed shape uses wallet_activity_wallet_time_idx (no Seq Scan)
ALL CHECKS PASSED (18/18)
```

File SQL bền vững để chạy lại trên staging/production:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f scratch/verify-curated-wallets-e2e.sql
# transaction tự ROLLBACK — không ghi gì vào DB
```

---

## 5. File thay đổi

**Mới:**
- `drizzle/migrations/0019_curated_whale_wallets.sql` — catalog, seed, system
  owner, 2 RPC, RLS/grants, index.
- `src/lib/curated-wallets.ts` — 5 địa chỉ + label/rank dùng chung cho app/UI/test,
  `CURATED_WALLET_OWNER_ID`, `CURATED_WALLET_TAG`, `CURATED_WALLET_MAX`.
- `src/lib/curated-wallets-sql.test.ts` — static SQL invariants.
- `src/lib/cron-curated-wallets.test.ts` — query + priority-phase behavior.
- `scratch/verify-curated-wallets-e2e.sql` — 6 nhóm assertion, tự rollback.

**Sửa:**
- `src/lib/cron-worker.server.ts` — optional `getCuratedTrackedWallets`, curated
  priority phase, dedupe, 2 counter mới.
- `src/lib/cron-endpoint.server.ts` — log thêm `curated=X/Y` (không đổi status).
- `src/lib/safe-migration-runner.ts` — đăng ký `curated_wallets` trong expected
  tables / audit-write restrictions / RLS policy / trigger / security functions /
  index definitions để post-migration verification kiểm tra được 0019.
- `src/lib/migration-manifest.ts` — thêm sequence 19 (SHA-256 normalized LF).
- `src/lib/migration-manifest.test.ts` — 19 → 20.
- `src/lib/safe-migration-runner.test.ts` — manifest count 20 + fixture index 0019.
- `src/integrations/supabase/types.ts` — thêm type `curated_wallets` + 2 RPC
  (additive; lần regenerate Supabase types tới sẽ tạo lại tương đương).

**Không sửa:** UI components, Telegram bot, billing card, stream auth.

---

## 6. Việc cần làm khi deploy

1. Apply migration qua safe runner (staging trước, production theo quy trình
   attestation hiện có):
   ```bash
   npx tsx scripts/run-safe-migrations.ts --dry-run --environment=staging ...
   npx tsx scripts/run-safe-migrations.ts --apply  --environment=staging ...
   ```
   0019 idempotent; chạy lại không nhân đôi dữ liệu.
2. Chạy `scratch/verify-curated-wallets-e2e.sql` trên staging.
3. Window 3/5 đọc `curated_wallets` + `list_curated_wallet_activity` như §1.5.
4. Nếu muốn SSE live cho curated: mở rộng `issueLiveActivityTicket` /
   `authenticateRequestAndWallet` để chấp nhận address curated (thay đổi auth
   path — cần review riêng).
5. Theo dõi log cron `curated=X/Y`; nếu `Y` tụt về 0, kiểm tra
   `ensure_curated_tracked_wallets()` / tags.
