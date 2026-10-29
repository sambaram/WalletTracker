-- Migration 0008: Atomic Telegram token consumption and chat linking
--
-- STATUS: PREPARED, NOT APPLIED. Do not run against production, staging, or any
-- remote database without review.
--
-- Depends on: 0007_billing_payment_hardening.sql (telegram_link_tokens, telegram_links).
--
-- Why this migration exists:
--   Phase 2 identified a failure scenario in the two-step application workflow:
--   if `telegram_consume_link_token` succeeded, but `telegram_links` upsert failed
--   (e.g., chat_id is already claimed by another user via telegram_links_chat_unique,
--   or a database disconnect), the token was marked consumed without linking the chat.
--   The user was stranded with a burned token.
--
--   This function performs token validation, token consumption, and chat association
--   within ONE atomic database transaction. If the chat ID belongs to another account,
--   or if anything fails, the entire transaction rolls back and the token remains unconsumed.
--
-- Rollback:
--   drop function if exists public.telegram_consume_and_link(text, text);

create or replace function public.telegram_consume_and_link(
  _token_hash text,
  _chat_id text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user_id uuid;
  v_existing_chat_owner uuid;
  v_previous_chat text;
begin
  -- Validate chat_id format
  if _chat_id is null or _chat_id !~ '^-?[0-9]{1,20}$' then
    return jsonb_build_object(
      'ok', false,
      'code', 'invalid_chat_id',
      'error', 'Invalid Telegram chat ID format.'
    );
  end if;

  -- Validate token_hash format (64 hex characters)
  if _token_hash is null or _token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object(
      'ok', false,
      'code', 'token_not_found_or_consumed',
      'error', 'Token is invalid, expired, or already consumed.'
    );
  end if;

  -- 1. Atomically consume token (if valid, unconsumed, and unexpired)
  update public.telegram_link_tokens
     set consumed_at = now()
   where token_hash = _token_hash
     and consumed_at is null
     and expires_at > now()
  returning user_id into v_user_id;

  if v_user_id is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'token_not_found_or_consumed',
      'error', 'Token is invalid, expired, or already consumed.'
    );
  end if;

  -- 2. Check if this chat_id is already claimed by a different user
  select user_id
    into v_existing_chat_owner
    from public.telegram_links
   where chat_id = _chat_id;

  if v_existing_chat_owner is not null and v_existing_chat_owner <> v_user_id then
    -- Another account already owns this Telegram chat.
    -- Raise an exception to abort and roll back the token consumption.
    raise exception 'chat_already_claimed' using errcode = 'P0005';
  end if;

  -- Check if user already had a previous chat linked
  select chat_id
    into v_previous_chat
    from public.telegram_links
   where user_id = v_user_id;

  -- 3. Associate the verified user with the Telegram chat
  insert into public.telegram_links (user_id, chat_id, linked_at, updated_at)
  values (v_user_id, _chat_id, now(), now())
  on conflict (user_id) do update
     set chat_id = excluded.chat_id,
         updated_at = now();

  return jsonb_build_object(
    'ok', true,
    'user_id', v_user_id,
    'chat_id', _chat_id,
    'already_linked', (v_previous_chat = _chat_id)
  );

exception
  when sqlstate 'P0005' then
    -- Chat belongs to another CADELYT account. Token consumption rolled back.
    return jsonb_build_object(
      'ok', false,
      'code', 'chat_already_claimed',
      'error', 'This Telegram chat is already linked to another account.'
    );
  when unique_violation then
    -- Concurrent race condition on telegram_links_chat_unique
    return jsonb_build_object(
      'ok', false,
      'code', 'chat_already_claimed',
      'error', 'This Telegram chat is already linked to another account.'
    );
end;
$$;

comment on function public.telegram_consume_and_link(text, text) is
  'Atomically consumes a single-use Telegram link token hash and associates the verified user '
  'with the Telegram chat ID. Rolls back if chat is owned by another user. SECURITY DEFINER; '
  'EXECUTE restricted to service_role.';

revoke all on function public.telegram_consume_and_link(text, text) from public, anon, authenticated;
grant execute on function public.telegram_consume_and_link(text, text) to service_role;
