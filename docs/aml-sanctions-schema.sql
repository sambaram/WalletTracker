-- Optional AML / Sanctions Tables for CADELYT
-- Run in Supabase SQL Editor if you want DB-backed custom blacklists and persisted AML audit logs.
-- Layer 1 OFAC SDN screening & Layer 2 Scorechain screening also work in-memory with zero DB tables required.

create table if not exists public.sanctioned_addresses (
  address text primary key,
  list_source text not null default 'OFAC_SDN',
  entity_name text,
  program text,
  active boolean not null default true,
  added_at timestamptz not null default now()
);

create index if not exists sanctioned_addresses_active_idx
  on public.sanctioned_addresses (address)
  where active = true;

alter table public.sanctioned_addresses enable row level security;

revoke all on public.sanctioned_addresses from anon, authenticated;
grant all on public.sanctioned_addresses to service_role;

insert into public.sanctioned_addresses (address, list_source, entity_name, program)
values
  ('42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi', 'OFAC_SDN', 'SOKOLOVSKI, Rolan', 'ILLICIT-DRUGS-EO14059'),
  ('6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U', 'OFAC_SDN', 'SHPS SHELBIT (SHELBIT EXCHANGE)', 'SDGT'),
  ('Fc1EwQUZyTEagaDvA1utHXCcZNyG1x2PLt2DfNu1cJdH', 'OFAC_SDN', 'OFAC Designated Solana Wallet', 'OFAC-SDN-SOL'),
  ('FuCC7GoYwt5TsNTjWL23Xx9UKCvC18chjMEFPL3vJDCC', 'OFAC_SDN', 'OFAC Designated Solana Wallet', 'OFAC-SDN-SOL')
on conflict (address) do nothing;

create table if not exists public.aml_screening_events (
  id uuid primary key default gen_random_uuid(),
  address text not null,
  context text not null,
  allowed boolean not null,
  sanctioned boolean not null,
  risk_level text not null,
  match_layer text not null,
  entity_name text,
  program text,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists aml_screening_events_created_idx
  on public.aml_screening_events (created_at desc);

alter table public.aml_screening_events enable row level security;

revoke all on public.aml_screening_events from anon, authenticated;
grant all on public.aml_screening_events to service_role;
