-- Migration: 0020_update_pro_plan_wallet_limit_100.sql
-- Elevate Pro plan wallet limit from 25 to 100 to align backend quota with UI Pro specification

update public.plans
   set wallet_limit = 100
 where id = 'pro';
