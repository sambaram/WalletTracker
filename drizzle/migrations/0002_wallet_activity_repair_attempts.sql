-- Migration 0002: wallet_activity.attempts
--
-- Adds a bounded retry counter for metadata recovery.
--
-- WHY: a row written while the RPC was transiently unavailable keeps
-- status='unknown' / fee_lamports=NULL forever, because ingestion uses
-- `ignoreDuplicates` and the checkpoint skips already-processed signatures.
-- `attempts` lets a repair pass retry a small number of times and then stop,
-- so recovery is possible without unbounded RPC load.
--
-- This migration ONLY adds the column. It deliberately does NOT alter the
-- security model: 0001 grants `select, insert` to authenticated and defines no
-- UPDATE policy. A repair pass that writes to this column therefore needs an
-- accompanying UPDATE policy, which is a security-model decision that must be
-- reviewed separately. See the note at the bottom of this file.
--
-- Review before applying. Do NOT run against production without review.
--
-- Rollback:
--   alter table public.wallet_activity drop column if exists attempts;

-- Existing rows keep all their data; they simply start at 0 attempts.
alter table public.wallet_activity
  add column attempts smallint not null default 0;

-- Retries must never be negative. A CHECK (not a type choice) is used so the
-- bound is explicit and greppable, matching the style of 0001.
alter table public.wallet_activity
  add constraint wallet_activity_attempts_non_negative check (attempts >= 0);

-- Partial index for the repair candidate query:
--   status='unknown' AND fee_lamports IS NULL AND attempts < 3
-- Partial, so it stays small: only degraded rows are indexed.
create index wallet_activity_repair_candidates_idx
  on public.wallet_activity (wallet_id, block_time desc nulls last)
  where status = 'unknown' and fee_lamports is null and attempts < 3;

-- ---------------------------------------------------------------------------
-- BLOCKER NOTE — NOT APPLIED BY THIS MIGRATION
-- ---------------------------------------------------------------------------
-- The repair pass must UPDATE two things on an existing row:
--   1. attempts = attempts + 1   (on every repair attempt, success or not)
--   2. status / fee_lamports / classification / token_deltas (only on recovery)
--
-- 0001 grants `select, insert` to `authenticated` and creates no UPDATE policy,
-- with the explicit comment "activity rows are append-only for users".
-- The server functions use the RLS-scoped client (SUPABASE_PUBLISHABLE_KEY),
-- NOT the service-role client, so an UPDATE is currently denied.
--
-- Unblocking requires a deliberate security-model decision, e.g.:
--
--   grant update (attempts, status, fee_lamports, classification, token_deltas)
--     on public.wallet_activity to authenticated;
--
--   create policy "own activity repair update" on public.wallet_activity
--     for update to authenticated
--     using (auth.uid() = user_id)
--     with check (auth.uid() = user_id);
--
-- A column-scoped GRANT keeps signature/address/slot/block_time immutable, and
-- the existing wallet_activity_set_owner trigger still force-derives user_id.
-- This is intentionally NOT included above: widening write access on an
-- append-only table is a security decision for the reviewer, not a side effect
-- of adding a counter column.
