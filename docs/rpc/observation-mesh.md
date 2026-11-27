# The Observation Mesh

**CADELYT's negative-marginal-cost data plane for Solana wallet intelligence**

> One chain fact. Every watcher. Zero redundant reads.

## 1. The problem every wallet tracker has

RPC credits are the cost of goods sold for on-chain intelligence. The naive
architecture — and the one most trackers ship — is:

```
for every user:
  for every wallet they track:
    every few minutes:
      getSignaturesForAddress(wallet)      # 1 credit
      for each new transaction:
        getTransaction(signature)          # 1 credit
```

Cost scales with **users × wallets × cycles**, even when those users are watching
the same public wallet. A thousand people tracking one whale means a thousand
identical reads. Growth makes the unit economics worse, not better.

CADELYT already had tier routing, retries, a concurrency semaphore and
process-local caches. Those reduce failures, not structural cost. The
Observation Mesh changes *what a read is*.

## 2. The three mechanisms

### 2.1 Observe-Once — a tenant-neutral fact store

A normalized activity row is not user data. It is a fact about a public chain,
keyed by `(address, signature)`. `public.chain_observations` (migration 0021) is
a service-role-only store of those facts:

- The first tenant to observe `(address, signature)` pays the RPC credit.
- Every later tenant — another user, another serverless instance, a future
  backfill — is served from Postgres at zero RPC cost.
- The fact is written from the **normalized** row (classification, token deltas,
  wallet-role intelligence), so no re-parsing and no re-pricing is needed.
- It is deliberately separate from `wallet_activity` because authenticated users
  may insert their own activity rows. Sharing those across tenants would let one
  tenant fabricate another tenant's intelligence. Only server code writes facts.

Effect: **detail-fetch cost grows with the number of distinct transactions
observed, not with the number of users watching them.**

### 2.2 Proof-of-Attention — spend reads where activity is likely

A fair round-robin cron still spends one signature credit on every wallet every
cycle, active or dormant. `tracked_wallets.next_sync_at` adds exponential
backoff:

| Consecutive idle observations | Next check |
| :--- | :--- |
| 0–1 | 5 min (base cadence) |
| 2 | 10 min |
| 3 | 20 min |
| 4 | 40 min |
| 5+ | 60 min (cap) |

- New activity (including a fact reused from the mesh) resets the streak to 0.
- A failed observation does **not** escalate backoff: an outage proves nothing
  about the wallet.
- Curated catalog wallets bypass backoff so the public feed stays current.
- ±15% jitter prevents a thundering herd of dormant wallets becoming due
  simultaneously.

Effect: **the long tail of quiet wallets stops consuming a signature credit every
five minutes.** Alerts are still driven in real time by QuickNode Streams and the
WebSocket listener; the cron is the safety net, not the primary alert path.

### 2.3 Credit Treasury — auditable, capped, measurable

Every outbound JSON-RPC attempt is counted (`rpc-economy.ts`), and every avoided
call is counted at the exact point it is avoided:

| Counter | Meaning |
| :--- | :--- |
| `spent` | outbound call (retries counted individually) |
| `cache` | process-local cache hit |
| `coalesced` | joined an in-flight identical request |
| `observation` | shared fact replaced a `getTransaction` |
| `deferred` | wallet not polled because attention backoff has not expired |

Deltas are flushed atomically into `public.rpc_economy_ledger` (one batched SQL
call per run) and survive serverless restarts. Optional guards:

- `RPC_DAILY_CREDIT_BUDGET` — the cron refuses to start a run once today's
  durable spend reaches the cap (fail-open if accounting is unavailable).
- `RPC_RUN_CREDIT_BUDGET` — a per-run ceiling on detail fetching.
- `RPC_CREDIT_USD` — the only way a USD figure is ever reported; otherwise the
  platform reports credits, never an invented price.

## 3. Why this is different

Most "RPC optimization" is a cache with a TTL. That helps within one process for
a few seconds. The Observation Mesh makes three stronger claims:

1. **The unit of reuse is the fact, not the HTTP response.** A transaction is
   immutable; once normalized, it never needs to be read again by anyone.
2. **Reuse crosses tenants.** The cache is the product's shared intelligence
   layer, not a per-user memoization trick.
3. **The cost curve has the right sign.** Adding a user who watches an
   already-observed wallet adds ~0 RPC cost. Adding a user who watches a new
   wallet adds cost once, not once per cycle forever.

### Illustrative economics

Assumptions (replace with your provider's prices and your own traffic):

- 1,000 tracked wallets, 5-minute cron → 288 cycles/day.
- 20 new transactions/day per active wallet.
- 80% of wallets are dormant most of the day.
- Average wallet is watched by 3 users.

| Scenario | Signature calls/day | Detail calls/day | Total |
| :--- | ---: | ---: | ---: |
| Naive per-user polling | 288,000 | 20,000 | **308,000** |
| Attention backoff only | ~96,000 | 20,000 | 116,000 |
| Backoff + shared facts | ~96,000 | ~6,700 | **~103,000** |
| Reduction vs naive | | | **~66%** |

The second row is structural: dormant wallets are polled 6× less often. The third
row compounds: each transaction is fetched once for the first of its three
watchers.

### The investor sentence

> CADELYT runs the first Solana intelligence platform whose RPC cost grows with
> new chain facts rather than with users. Every observation is normalized once,
> reused across every tenant and every serverless instance, and every avoided
> credit is counted in a durable ledger. Our marginal cost per added user trends
> toward zero, and the savings are independently auditable at
> `GET /api/rpc-economy`.

That is a venture-scale infrastructure story: **gross margin improves with
scale**, instead of degrading.

## 4. Verify it

### Live metrics

```
GET /api/rpc-economy?days=7
```

Returns aggregate only — no host, URL, key, wallet address or signature:

```json
{
  "ok": true,
  "live": {
    "spent_credits": 1200,
    "saved_credits": 8400,
    "saved_ratio": 0.875,
    "observations_reused": 5300,
    "cache_hits": 2100,
    "coalesced_calls": 1000,
    "by_method": {
      "getTransaction": { "spent": 900, "saved": 7000 },
      "getSignaturesForAddress": { "spent": 300, "saved": 1400 }
    }
  },
  "ledger": { "available": true, "totals": { "savedCredits": 125000 } },
  "treasury": { "daily_budget_credits": 500000, "spent_today_credits": 12000 },
  "pricing": { "usd_per_credit": 0.0002, "estimated_usd_saved": 25.0 }
}
```

### Cron log line

Every scheduled run logs:

```
[cron-sync] Scheduled run completed ... inserted=..., reused=..., deferred=..., scheduling=true
```

### Database

- `public.chain_observations` — one row per `(address, signature)` fact.
- `public.rpc_economy_ledger` — additive spend/savings counters by UTC day,
  kind, provider class and method.

## 5. Configuration

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `RPC_DAILY_CREDIT_BUDGET` | unset (disabled) | Hard daily cap; cron returns `rpc_budget_exhausted` when reached |
| `RPC_RUN_CREDIT_BUDGET` | unset (disabled) | Per-request ceiling on detail fetches |
| `RPC_CREDIT_USD` | unset | USD per credit; enables `estimated_usd_saved` |
| `RPC_CREDIT_WEIGHTS_JSON` | all methods = 1 | Provider-specific method weights |

## 6. Rollout and failure behaviour

The migration is additive and idempotent. The code is written to ship **before**
the migration:

- Missing `chain_observations` → lookups return empty, writes are no-ops; every
  signature follows the original RPC path.
- Missing scheduler columns → `getActiveTrackedWallets` detects the error and
  falls back to the exact legacy query; monitoring is unchanged.
- Missing `rpc_economy_ledger` → `/api/rpc-economy` reports
  `ledger.available: false` and still returns live counters; the daily budget
  guard fails open.
- A mesh write failure never fails a sync. A ledger write failure never fails a
  run.
- A reused fact that fails validation (no intelligence, invalid status) is
  ignored and the RPC path is used.

Apply with the normal project runner:

```
npm run test:integration   # applies migrations in the PGlite harness
# or
supabase db push           # linked project
```

## 7. Honest limitations

- **The first observer pays.** Shared facts cannot remove the cost of the first
  read of a transaction; they remove every subsequent one.
- **Process-local caches are not shared.** The L1 cache is per serverless
  instance; the cross-instance reuse is the Postgres fact store and ledger.
- **Backoff trades latency for cost.** A wallet that is dormant and then becomes
  active can wait up to 60 minutes for the next cron check. Real-time swap alerts
  still arrive through Streams/WebSocket; raise the cap or lower the base cadence
  if detection latency matters more than spend.
- **Confirmed transactions can reorg.** Facts are first-wins and stored from
  confirmed reads. Payment verification continues to require finalized
  commitment and is untouched by this layer.
- **Provider prices vary.** The default weight is 1 credit per call. Set
  `RPC_CREDIT_WEIGHTS_JSON` and `RPC_CREDIT_USD` for exact provider economics;
  without them the platform reports credits, not dollars.
