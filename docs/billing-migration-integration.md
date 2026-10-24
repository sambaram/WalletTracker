# Billing migration integration — required corrections (NOT APPLIED)

**Status: nothing in this document has been executed.** No migration has been run
against any database (production, staging or local). This is the correction list
produced by the payment-verifier security pass.

## 1. `0006` is not wired into the migration workflow

| Check | Finding |
|---|---|
| `drizzle/migrations/meta/_journal.json` | Contains **one** entry (`0000_migration`). `0001`–`0007` are untracked. |
| `drizzle/schema.ts` | Intentionally blank ("auto-generated and left blank"), so `drizzle-kit generate` cannot produce `invoices` itself. |
| `docs/staging-migration-runbook.md` | Covers `0000`–`0005` only; explicitly says nothing has been applied. |
| `supabase/migrations/` | Does not exist. |
| `src/integrations/supabase/types.ts` | Has **no** `invoices` table type, so application code cannot query it through the typed client today. |

**Consequence:** `0006` (and `0007`) are hand-written SQL applied out-of-band, not
by `drizzle-kit migrate`. `drizzle-kit migrate` would ignore them silently. Do
**not** run `drizzle-kit push` (it would diff against the blank schema and is
unauthorized), and do not regenerate `0000`.

**Required corrections, in order:**

1. Decide the single source of truth for schema application (runbook-driven
   `psql -f` per file is what `0000`–`0005` assume; `drizzle-kit migrate` requires
   a snapshot chain that does not exist).
2. Add `invoices`, `billing_payment_signatures`, `telegram_link_tokens` and
   `telegram_links` to `src/integrations/supabase/types.ts` **after** the
   migrations are applied to some environment, by regenerating types from that
   environment — never hand-edited ahead of reality.
3. Extend the runbook to `0000`–`0007` with the same identity/state gates.

## 2. Defect in `0006` — undefined trigger function

`0006_billing_invoices_and_payments.sql:54-55` creates trigger `invoices_touch`
that calls `public.touch_updated_at()`. That function is **defined in
`0000_migration.sql:81`**, so `0006` is only runnable after `0000` — but the
file's own header does not state the dependency. Applying `0006` to a database
without `0000` fails with `function public.touch_updated_at() does not exist`.
`0007` documents its own dependency explicitly; `0006` should be annotated the
same way before it is applied anywhere.

## 3. What `0006` already gets right

- `payment_signature text unique` — one signature cannot be attached to two
  invoices through plain inserts.
- `payment_signature is null or ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'`.
- `recipient_address` / `amount_lamports > 0` / `status` CHECK constraints.
- RLS: owners may `select`; all client `insert`/`update`/`delete` are denied.
- `grant all ... to service_role` only.

## 4. What `0006` does **not** guarantee (fixed by `0007`)

| Gap | `0007` fix |
|---|---|
| Replay prevention lived in application memory (`isSignatureReused` default `false`) | `billing_payment_signatures` with `signature` as PRIMARY KEY |
| Invoice `paid` and subscription extension were separate statements → a crash could lose or duplicate entitlement | `public.billing_apply_invoice_payment(...)`: one transaction, row lock, idempotent |
| `status = 'paid'` without a signature/`paid_at` was representable | `invoices_paid_requires_signature` CHECK |
| No durable record of what was verified (slot, block time, amount, sender) | Columns on `billing_payment_signatures` |
| No durable Telegram link storage | `telegram_link_tokens` (hashed) + `telegram_links`, with an atomic single-statement consume |

## 5. Before any application code is wired to this

1. Apply `0000` → `0007` to a disposable/staging database per the runbook.
2. Verify, on staging only: a second invoice cannot claim a used signature
   (`23505` / `P0003`); a repeated `billing_apply_invoice_payment` returns
   `already_applied` and does not extend `current_period_end` twice; an invoice
   owned by another user raises `P0001`.
3. Confirm `anon` and `authenticated` cannot `EXECUTE`
   `billing_apply_invoice_payment` (expect `42501`).
4. Only then add the server function and the typed client surface.
