-- CADELYT Staging Wallet Synchronization Scheduler
-- Migration 0013: Staging pg_cron + pg_net + Vault Scheduler Setup
-- Target Environment: Staging only (zafbemoqtnhtbccubfgu)

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- 1. Operational telemetry table for scheduler executions
CREATE TABLE IF NOT EXISTS public.cron_sync_executions (
  id BIGSERIAL PRIMARY KEY,
  request_id BIGINT,
  target_url TEXT NOT NULL,
  triggered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  headers_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'dispatched',
  response_status_code INT,
  response_body_preview TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.cron_sync_executions ENABLE ROW LEVEL SECURITY;

-- 2. Dispatcher function invoking Vercel Preview endpoint dynamically
CREATE OR REPLACE FUNCTION public.invoke_preview_wallet_sync_cron()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault, net
AS $$
DECLARE
  v_preview_url text;
  v_cron_secret text;
  v_bypass_secret text;
  v_endpoint text;
  v_headers jsonb := '{"Content-Type": "application/json"}'::jsonb;
  v_request_id bigint;
  v_headers_meta jsonb;
BEGIN
  -- Sync any previous dispatched executions with responses recorded in net._http_response
  UPDATE public.cron_sync_executions e
  SET 
    response_status_code = r.status_code,
    response_body_preview = substring(r.content from 1 for 500),
    status = CASE 
      WHEN r.status_code = 200 THEN 'completed'
      WHEN r.status_code = 302 THEN 'deployment_protection_blocked'
      WHEN r.status_code = 401 AND r.content ILIKE '%Protected by Vercel%' THEN 'deployment_protection_blocked'
      WHEN r.status_code = 401 THEN 'unauthorized'
      WHEN r.status_code >= 500 THEN 'server_error'
      ELSE 'completed_non_200'
    END
  FROM net._http_response r
  WHERE e.request_id = r.id AND e.status = 'dispatched';

  -- Read preview URL from vault
  SELECT decrypted_secret INTO v_preview_url
  FROM vault.decrypted_secrets
  WHERE name = 'cadelyt_preview_cron_url'
  LIMIT 1;

  IF v_preview_url IS NULL OR length(trim(v_preview_url)) = 0 THEN
    RAISE EXCEPTION 'cadelyt_preview_cron_url is not configured in vault.decrypted_secrets';
  END IF;

  -- Safety check: strictly forbid targeting production domain
  IF v_preview_url ILIKE '%cadelyt.com%' THEN
    RAISE EXCEPTION 'CRITICAL: targeting production domain cadelyt.com is strictly prohibited';
  END IF;

  IF NOT (v_preview_url ILIKE 'https://%.vercel.app%') THEN
    RAISE EXCEPTION 'Target URL must be a valid https://*.vercel.app URL, got: %', v_preview_url;
  END IF;

  -- Retrieve optional application cron secret
  SELECT decrypted_secret INTO v_cron_secret
  FROM vault.decrypted_secrets
  WHERE name = 'cadelyt_cron_secret'
  LIMIT 1;

  IF v_cron_secret IS NOT NULL AND length(trim(v_cron_secret)) > 0 THEN
    v_headers := v_headers || jsonb_build_object('Authorization', 'Bearer ' || v_cron_secret);
  END IF;

  -- Retrieve optional Vercel deployment protection bypass secret
  SELECT decrypted_secret INTO v_bypass_secret
  FROM vault.decrypted_secrets
  WHERE name = 'vercel_protection_bypass_secret'
  LIMIT 1;

  IF v_bypass_secret IS NOT NULL AND length(trim(v_bypass_secret)) > 0 THEN
    v_headers := v_headers || jsonb_build_object('x-vercel-protection-bypass', v_bypass_secret);
  END IF;

  -- Construct full endpoint URL
  v_endpoint := rtrim(v_preview_url, '/') || '/api/cron/sync-wallets?limit=10';

  -- Dispatch HTTP POST via pg_net
  v_request_id := net.http_post(
    url := v_endpoint,
    body := '{}'::jsonb,
    params := '{}'::jsonb,
    headers := v_headers,
    timeout_milliseconds := 15000
  );

  -- Record execution in public.cron_sync_executions (NEVER log secrets!)
  v_headers_meta := jsonb_build_object(
    'has_auth_bearer', (v_cron_secret IS NOT NULL AND length(trim(v_cron_secret)) > 0),
    'has_protection_bypass', (v_bypass_secret IS NOT NULL AND length(trim(v_bypass_secret)) > 0)
  );

  INSERT INTO public.cron_sync_executions (
    request_id,
    target_url,
    triggered_at,
    headers_metadata,
    status
  ) VALUES (
    v_request_id,
    v_endpoint,
    now(),
    v_headers_meta,
    'dispatched'
  );

  RETURN v_request_id;
END;
$$;

-- 3. Register recurring 5-minute schedule with pg_cron
SELECT cron.schedule('cadelyt-preview-sync-wallets', '*/5 * * * *', 'SELECT public.invoke_preview_wallet_sync_cron();');
