# The Right-of-Way Read Plane

**Deadline-first RPC scheduling for a product with many simultaneous humans**

> A human never waits behind a robot.

## 1. The failure the Observation Mesh does not fix

The [Observation Mesh](observation-mesh.md) answers *"how do we pay for fewer
reads?"* It does not answer *"what happens when ten thousand people read at
once and the node can only serve ten at a time?"*

Every common client — including this project before this change — gates calls
with a **FIFO semaphore**:

```
capacity = 10
queue    = first-come-first-served, bounded by depth

user opens dashboard ──► queued behind 100 cron getTransaction calls ──► waits 25s
                      ──► HTTP timeout at 12s ──► error toast
```

Three structural problems:

1. **The queue is bounded by depth, not by time.** A request can be admitted to
   the queue even though it cannot possibly finish before the caller gives up.
   It then occupies a promise, a timer, and eventually a slot's worth of
   attention to produce nothing.
2. **Humans and machines are indistinguishable.** A cron backfill enqueued a
   millisecond earlier beats a person's dashboard permanently.
3. **Concurrency is a hard-coded constant.** When the provider lowers a limit
   or the plan changes, the constant is wrong in both directions: too high
   during a 429 storm, too low when the node has headroom.

The Observation Mesh makes each read *cheaper*. The Right-of-Way read plane
makes each read *schedulable*. They multiply: fewer reads, and the reads that
remain go to whoever is actually waiting.

## 2. The principle: two clocks

Every read runs on one of two clocks.

| Clock | Lanes | Deadline | Who waits |
| :--- | :--- | ---: | :--- |
| **Human clock** | `interactive` | 1.5 s | A person is looking at the screen |
| | `refresh` | 5 s | A visible feed should stay current |
| **Chain clock** | `bulk` | 30 s | Cron, backfill, reconciliation |
| | `speculative` | 60 s | Prewarm / bet, idle capacity only |

A human-facing server function is wrapped once:

```ts
withHumanRead("sync-wallet-activity", () => runSync(...), { entityKey: address })
```

From that point on, **every nested `callRpc`** — however deep, across promises,
across retries — inherits the lane and the absolute deadline via
`AsyncLocalStorage`. No call site has to remember to pass a priority. Work that
never opts in defaults to `bulk`, so a machine job can never accidentally
masquerade as human traffic.

The transport enforces the inherited deadline twice more:

- the HTTP timeout becomes `min(providerTimeout, timeLeftOnHumanClock)`, so a
  12-second provider timeout cannot defeat a 1.5-second scheduling guarantee;
- retry backoff is clipped to the remaining time; if the next retry would land
  after the deadline, the call fails immediately as `deadline_exceeded`
  instead of sleeping into irrelevance.

## 3. Admission before promise

This is the mechanism that removes queue pile-up entirely.

Before enqueueing, the plane estimates the wait:

```
share  = capacity × laneWeight / Σ weights of backlogged lanes
rounds = ceil((activeTotal + queuedInLane + 1) / share)
wait   ≈ rounds × serviceTimeEwma
```

If `wait > deadline − 150ms`, the read is **refused at the gate**:

```
SolanaRpcError("deadline_exceeded", "… Refused before occupying a slot.")
```

Nothing is sent to the node. Nothing is billed. No slot is held. The caller
serves the last known truth — for the dashboard, the activity already rendered
from Postgres; for portfolio, the values already on screen. The person sees
stable data, not a spinner, and never a 25-second hang.

The queue is therefore self-cleaning: **it can only contain work that still has
a chance to finish on time.** A per-ticket timer enforces the same rule once a
read is waiting. A request is never both "still queued" and "already past its
deadline."

## 4. Weighted lanes, not strict priority

Strict priority would starve the backfill; pure EDF would let an endless
interactive stream starve bulk forever. The plane dispatches the lane with the
smallest **recent service mass** per unit of weight. The mass is decayed on
every dispatch (~100-dispatch memory), so fairness reflects the current
contention regime: a lane that served millions of reads during a quiet hour
cannot be punished for it later.

| Lane | Weight | Share under full contention |
| :--- | ---: | ---: |
| interactive | 8 | ~53% |
| refresh | 4 | ~27% |
| bulk | 2 | ~13% |
| speculative | 0 | only when everything else is idle |

Consequences:

- **Bulk always makes progress.** Even during a sustained interactive storm, a
  backfill completes at roughly one slot in seven, so checkpoints keep moving.
- **Speculative work never competes.** It is dispatched only when no real work
  is queued, and it is the first thing dropped on a 429.
- **Idle lanes donate their share.** A single lane with work gets the entire
  capacity; fairness only divides capacity among lanes that actually have work.
- **Within a lane, earliest effective deadline wins.** When many people open the
  same wallet at once (detected as an in-process attention window), reads for
  that hot entity get a bounded earlier effective deadline — the shared read
  that will serve the most humans is dispatched first.

## 5. AIMD capacity

The provider's 429s are the only ground truth about how much concurrency is
actually available. The plane adapts like TCP:

- every successful call: `capacity += 0.5` (up to a ceiling);
- every 429: `capacity = max(1, capacity / 2)` and speculative work is purged.

No operator has to guess a constant that is correct for one plan and wrong for
the next. `RPC_MAX_CONCURRENCY` sets the hard ceiling; `RPC_INITIAL_CONCURRENCY`
sets the starting point.

## 6. What changed in the code

| File | Role |
| :--- | :--- |
| `src/lib/rpc-right-of-way.ts` | Pure scheduler: lanes, admission math, AIMD, attention window. No `node:` imports. |
| `src/lib/rpc-read-context.server.ts` | AsyncLocalStorage deadline inheritance (`withHumanRead`, `withLiveRead`, `withBulkRead`, `withSpeculativeRead`). |
| `src/lib/rpc-errors.ts` | Shared typed errors, including non-retryable `deadline_exceeded`. |
| `src/lib/solana-rpc.server.ts` | `defaultReadPlane` replaces the FIFO default gate; inherited HTTP timeout and retry clipping; AIMD feedback. Legacy `RpcConcurrencyLimiter` remains for tests and explicit injection. |
| `src/lib/activity.functions.ts` | Wallet sync runs on the human clock. |
| `src/lib/portfolio.functions.ts` | Portfolio snapshot runs on the human clock. |
| `src/lib/live-activity.server.ts` | Live-feed hydration runs on the refresh clock. |
| `src/lib/rpc-economy-endpoint.server.ts` | `GET /api/rpc-economy` now exposes aggregate `read_plane` counters. |

## 7. Observability

`GET /api/rpc-economy` adds a `read_plane` object:

```json
{
  "read_plane": {
    "capacity": 10,
    "capacity_exact": 10.5,
    "active": 3,
    "queued": 4,
    "service_time_ms": 212,
    "average_wait_ms": 18,
    "lanes": {
      "interactive": { "active": 1, "queued": 0, "weight": 8, "deadline_ms": 1500, "dispatch_mass": 41.2 },
      "refresh":     { "active": 2, "queued": 1, "weight": 4, "deadline_ms": 5000, "dispatch_mass": 12.8 },
      "bulk":        { "active": 0, "queued": 3, "weight": 2, "deadline_ms": 30000, "dispatch_mass": 9.4 },
      "speculative": { "active": 0, "queued": 0, "weight": 0, "deadline_ms": 60000, "dispatch_mass": 0.1 }
    },
    "counters": {
      "admitted": 10459,
      "admission_rejections": 17,
      "deadline_rejections": 0,
      "queue_full_rejections": 0,
      "rate_limit_events": 2,
      "rate_limit_drops": 4
    }
  }
}
```

`admission_rejections` is the number of promises the system refused to make.
Those are the reads that would previously have become 12-second timeouts.

## 8. Why this is different

Most Solana data platforms optimize *what* they read (caching, webhooks,
shared polling). That is necessary but not sufficient: a cache miss under a
traffic spike still lands in the same FIFO queue as a cron job. The read plane
changes *who gets served, and when*:

1. **Priority is a property of the request, not the caller's luck.** It is
   inherited from the human whose page triggered it, automatically.
2. **The queue is bounded in time, not just depth.** Work that cannot finish on
   time is never started, so it never becomes a timeout, a retry, or a bill.
3. **Provider pushback is a first-class control signal.** Capacity adapts
   automatically; a 429 makes the system smaller and calmer, not louder.
4. **Human attention is a scheduling input.** Reads for wallets many people are
   opening right now get ordered first within their lane.
5. **Every refusal is counted.** The system can prove how many hangs it
   prevented at `GET /api/rpc-economy`.

### The investor sentence

> CADELYT is the first Solana intelligence platform that schedules RPC reads on
> a human clock: a person's dashboard has guaranteed right of way over
> background backfills, reads that cannot meet their deadline are refused
> before they touch the node, and capacity adapts to the provider in real time.
> Under load, our product does not degrade into a queue — it degrades into the
> last known truth, instantly, while the machine work waits its turn.

## 9. Honest boundaries

- The read plane is **process-local**, like the semaphore it replaces. In
  serverless deployments each instance ships its own plane. AIMD reacts to
  shared provider 429s, which is the strongest signal available without adding
  a network round-trip to every call. A future distributed capacity lease
  (leasing blocks of the global budget from the existing ledger) is the natural
  next step; it is not claimed here.
- Attention is a **per-process rolling window**, not cross-instance accounting.
  It is a tie-breaker inside a lane, never a correctness mechanism.
- `deadline_exceeded` means the caller must have a degraded path. The three
  wired entry points do: the dashboard keeps its last saved activity, portfolio
  keeps its last rendered values, and the live feed's transport retries on the
  next notification.
- A refused read saves **latency and a promise**, not a credit (nothing was
  sent). The credit ledger therefore does not count it as a saved credit — the
  honesty rules in `rpc-economy.ts` forbid that. It is counted separately as an
  admission rejection.
