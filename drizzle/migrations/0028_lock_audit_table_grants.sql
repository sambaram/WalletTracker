-- 0028_lock_audit_table_grants.sql
--
-- The legacy Supabase project inherited broad default privileges for `anon`
-- and `authenticated` on audit tables. RLS still constrained visible rows, but
-- write and sequence privileges were broader than the application contract.
--
-- Final boundary:
--   wallet_activity:
--     * authenticated may SELECT and INSERT only; RLS remains authoritative
--     * anon has no table access
--     * no client role may UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER
--   invoices:
--     * client roles have no direct access; billing server functions use the
--       service role and atomic RPCs

revoke all on table public.wallet_activity from public, anon, authenticated;
grant select, insert on table public.wallet_activity to authenticated;

revoke all on table public.invoices from public, anon, authenticated;

comment on table public.wallet_activity is
  'Tenant-scoped wallet activity. Authenticated clients may read RLS-visible '
  'rows and insert through RLS policies; updates/deletes and anon access are denied.';

comment on table public.invoices is
  'Billing invoices. Direct client access is denied; billing server functions '
  'and atomic settlement RPCs use the service role.';
