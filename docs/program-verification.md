# Program verification (Solana Verified Builds)

How CADELYT answers "is this deployed program a verified build, and does its bytecode match
public source?", and how a program team produces a verified build in the first place.

Live surface: [`/program-verification`](../src/routes/program-verification.tsx) (public, read-only).
Implementation: [`src/lib/program-verification.ts`](../src/lib/program-verification.ts) (model + rules),
[`src/lib/program-verification.server.ts`](../src/lib/program-verification.server.ts) (upstream client),
[`src/lib/program-verification.functions.ts`](../src/lib/program-verification.functions.ts) (server functions).

---

## 1. What a verified build proves

A verified build re-runs the program's build inside a pinned container and compares the resulting
`sha256` of the `.so` with the executable currently deployed on chain.

- **Proves:** the deployed bytecode matches the source at the pinned commit, reproducibly.
- **Does not prove:** that the source is safe, audited, or matches what the uploader claims to have
  written. The `repo_url` and `commit` fields are **self-reported** by whoever uploaded the build
  metadata.

Treat "verified" as "the bytecode is the one this repository produces", not as an audit result.

---

## 2. Producing a verified build

Prerequisites: Docker, Rust/Cargo, and the CLI (`cargo install solana-verify --locked`; prefer a
tagged release in production).

Pin the Agave/Solana version so the verifier picks the right build image. In the workspace root
`Cargo.toml`:

```toml
[workspace.metadata.cli]
solana = "4.2.0"
```

Build, deploy, then verify from the repository the program was built from:

```bash
solana-verify build
solana program deploy -u $NETWORK_URL target/deploy/$PROGRAM_LIB_NAME.so --program-id $PROGRAM_ID

# Build runs on the verifier, not on this machine:
solana-verify verify-from-repo \
  --remote -um \
  --program-id <PROGRAM_ID> \
  <REPOSITORY_URL>
```

`--remote` selects the verification server from the genesis hash of `-u`
(`https://verify.osec.io` on mainnet, `https://verify-devnet.osec.io` on devnet). `--remote-url`
overrides it for other clusters.

> Upstream note: recent `solana-verify` releases mark the legacy `--remote` flag on
> `verify-from-repo` as deprecated. The supported flow uploads the build PDA with the program's
> upgrade authority and then queues the job:
>
> ```bash
> solana-verify verify-from-repo -u $NETWORK_URL --program-id $PROGRAM_ID https://github.com/$REPO_PATH
> solana-verify remote submit-job -u $NETWORK_URL --program-id $PROGRAM_ID --uploader $THE_PUBKEY_THAT_UPLOADED_YOUR_BUILD_DATA
> ```
>
> `remote submit-job` returns a **job id (UUID)** — that is the value the `/program-verification`
> job lookup accepts.


---

## 3. Checking a program (API contract)

All endpoints are unauthenticated `GET` JSON on `https://verify.osec.io`. Verified against the live
service on **2026-11-29**.

### `GET /status/<PROGRAM_ID>`

```json
{
  "is_verified": true,
  "message": "On chain program verified",
  "on_chain_hash": "435df1e70f1ca6258eb01a4507701688c7f1a22656e3e4ef361db473bf478075",
  "executable_hash": "435df1e70f1ca6258eb01a4507701688c7f1a22656e3e4ef361db473bf478075",
  "repo_url": "https://github.com/solana-program/token/tree/a94dd19750dc3b2409f73e15bb74754935b2a489",
  "commit": "a94dd19750dc3b2409f73e15bb74754935b2a489",
  "last_verified_at": "2026-06-04T03:10:01.260080",
  "is_frozen": true,
  "is_closed": false
}
```

Observed quirks that the normaliser handles:

| Quirk | Wire evidence | Rule applied |
| --- | --- | --- |
| "Absent" is not one value | `executable_hash: ""`, `last_verified_at: null`, `commit: "None"` | `""`, `null`, `"None"`, `"null"`, `"undefined"` all read as "not reported" |
| A repository can exist without a verification | `whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc` returns a repo and `commit: "None"` with `is_verified: false` | A repository alone never implies "verified" |
| `last_verified_at` can be set while the hashes disagree | `metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s` returns different `on_chain_hash` / `executable_hash` | Hash comparison outranks the timestamp |
| Timestamps are naive | `2026-06-04T03:10:01.260080` (no offset) | Rendered as `YYYY-MM-DD HH:MM:SS UTC`, no local-time conversion |
| Unknown or invalid ids | `GET /status/not-a-program` → HTTP 400 | Program ids are validated (base58, 32 bytes) **before** the request |

### `GET /job/<JOB_ID>`

```json
{ "status": "unknown", "message": "Job not found", "on_chain_hash": "", "executable_hash": "", "repo_url": "" }
```

- Non-UUID input returns HTTP 200 with `"Invalid job id (expected UUID)"`, so the id is validated on
  both sides instead of trusting the response.
- Job states collapse into `pending` / `completed` / `failed` / `unknown`; the raw `status` string is
  always displayed, and anything unrecognised stays `unknown` (never optimistically "completed").

### `GET /verified-programs`

```json
{
  "meta": {
    "total": 712, "page": 1, "total_pages": 36, "items_per_page": 20,
    "has_next_page": true, "has_prev_page": false
  },
  "verified_programs": ["12b3t1cNiAUoYLiWFEnFa4w6qYxVAiqCWU7KZuzLPYtH"],
  "error": null
}
```

- **Pagination is not usable upstream today:** `?page=2`, `?page=36`, `?offset=20` and
  `?items_per_page=5` all return `meta.page: 1` with the same 20 ids. The UI therefore states the
  served page honestly, keeps `page` support in the server function for when the service starts
  honouring it, and points users at the single-program checker for anything not listed.
- Entries that are not base58 32-byte addresses are dropped and duplicates de-duplicated before
  rendering.

Across all three endpoints the server client applies: an 8s timeout, at most one upstream request per
lookup, no automatic retries (a retry would double the queue cost of a remote build job), and errors
that carry only a coarse reason plus a status code — never the upstream URL or body.

---

## 4. Verification verdict rules

`describeProgramVerification()` is the single source of truth for the badge, evaluated in order:

| Order | Condition | Verdict |
| --- | --- | --- |
| 1 | `is_closed` | **Program account closed** — nothing left to compare |
| 2 | `on_chain_hash` empty | **No on-chain program found** — bad id or wrong cluster |
| 3 | `on_chain_hash !== executable_hash` | **Hashes differ** — treat as unverified, even with an old `last_verified_at` |
| 4 | `is_verified` and hashes match | **Verified build** |
| 5 | `is_verified`, no executable hash | **Verified build** (no side-by-side possible) |
| 6 | otherwise | **Not verified** |

`compareBuildHashes()` returns `unavailable` when either side is missing — never `match` — so a
truncated upstream payload can only downgrade a verdict, never upgrade it.

---

## 5. Failure modes

| Condition | Response to the browser |
| --- | --- |
| Non-base58 / wrong-length program id | `400` + "Enter a valid Solana program address (base58, 32 bytes)." (no upstream call) |
| Non-UUID job id | `400` + expected-UUID message (no upstream call) |
| Upstream 404 | `404` + "The verification service has no record for that request." |
| Upstream 4xx/5xx (other) | `502` + "The verification service rejected the request right now." |
| Upstream timeout (8s) | `504` + "The verification service did not answer in time." |
| Unreachable host | `502` + "Could not reach the verification service." |
| Unparseable JSON | `502` + "The verification service returned an unreadable response." |

Failures are returned as data (`{ ok: false, status, error }`), so the UI never renders a failed
lookup as "not verified": "we could not check" and "it is not verified" stay distinct.

---

## 6. Tests

```bash
npx vitest run \
  src/lib/program-verification.test.ts \
  src/lib/program-verification.server.test.ts \
  src/components/site/ProgramVerificationPanel.test.tsx
```

- `program-verification.test.ts` — `"None"`/empty/null handling, hash comparison (case-insensitive,
  `unavailable` on either side missing), verdict ordering, job-state classification, index
  normalisation (invalid ids dropped, duplicates removed), safe hrefs, timestamp formatting.
- `program-verification.server.test.ts` — validation happens before `fetch`, URL building, 404/500
  mapping, timeout → 504, unreadable JSON → 502, and that `?page` is only appended above page 1.
- `ProgramVerificationPanel.test.tsx` — a malformed id never reaches the server, a verified result
  renders both hashes plus the repository, a mismatch is never shown as verified, a failed lookup is
  rendered as an error rather than "not verified", and an index row prefills the checker.
