create table public.plans (
  id text primary key,
  name text not null,
  price_cents integer not null default 0,
  currency text not null default 'usd',
  wallet_limit integer not null,
  alert_history_days integer not null,
  features jsonb not null default '[]'::jsonb,
  sort_order integer not null default 0
);
grant select on public.plans to anon, authenticated;
grant all on public.plans to service_role;
alter table public.plans enable row level security;
create policy "plans readable" on public.plans for select to anon, authenticated using (true);

insert into public.plans (id,name,price_cents,wallet_limit,alert_history_days,features,sort_order) values
('free','Free',0,3,7,'["Up to 3 tracked wallets","Standard monitoring","Basic wallet activity","Limited alert history"]',0),
('pro','Pro',999,25,90,'["Up to 25 tracked wallets","Faster monitoring where supported","Advanced wallet analytics","Smart money discovery","Configurable alerts","Telegram notifications","Extended history"]',1);

create table public.subscriptions (
  user_id uuid primary key,
  plan_id text not null default 'free' references public.plans(id),
  status text not null default 'active',
  provider text,
  provider_subscription_id text,
  current_period_end timestamptz,
  environment text not null default 'sandbox',
  updated_at timestamptz not null default now()
);
grant select on public.subscriptions to authenticated;
grant all on public.subscriptions to service_role;
alter table public.subscriptions enable row level security;
create policy "own subscription" on public.subscriptions for select to authenticated using (auth.uid() = user_id);

create table public.tracked_wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  address text not null,
  label text,
  tags text[] not null default '{}',
  notes text,
  is_paused boolean not null default false,
  checkpoint_signature text,
  checkpoint_at timestamptz,
  last_synced_at timestamptz,
  sync_status text not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint address_format check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  constraint label_len check (label is null or char_length(label) <= 60),
  constraint notes_len check (notes is null or char_length(notes) <= 1000),
  unique (user_id, address)
);
create index on public.tracked_wallets(address);
grant select, insert, update, delete on public.tracked_wallets to authenticated;
grant all on public.tracked_wallets to service_role;
alter table public.tracked_wallets enable row level security;
create policy "own wallets select" on public.tracked_wallets for select to authenticated using (auth.uid() = user_id);
create policy "own wallets insert" on public.tracked_wallets for insert to authenticated with check (auth.uid() = user_id);
create policy "own wallets update" on public.tracked_wallets for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own wallets delete" on public.tracked_wallets for delete to authenticated using (auth.uid() = user_id);

create or replace function public.user_wallet_limit(_user uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select p.wallet_limit from subscriptions s join plans p on p.id = s.plan_id
    where s.user_id = _user and s.status in ('active','trialing')),
    (select wallet_limit from plans where id='free'));
$$;

create or replace function public.enforce_wallet_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from tracked_wallets where user_id = new.user_id) >= user_wallet_limit(new.user_id) then
    raise exception 'WALLET_LIMIT_REACHED' using errcode = 'P0001';
  end if;
  return new;
end; $$;
create trigger tracked_wallets_limit before insert on public.tracked_wallets
for each row execute function public.enforce_wallet_limit();

create or replace function public.touch_updated_at() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end; $$;
create trigger tracked_wallets_touch before update on public.tracked_wallets
for each row execute function public.touch_updated_at();