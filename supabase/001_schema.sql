create extension if not exists pgcrypto;

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null check (char_length(client_id) between 1 and 120),
  name text not null check (char_length(name) between 1 and 80),
  age smallint not null check (age between 1 and 120),
  sex text not null check (sex in ('femenino', 'masculino')),
  height_cm numeric(5,1) not null check (height_cm between 80 and 250),
  weight_kg numeric(5,1) not null check (weight_kg between 20 and 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, client_id)
);

create table if not exists public.day_logs (
  id uuid primary key default gen_random_uuid(),
  app_user_id uuid not null references public.app_users(id) on delete cascade,
  log_date date not null,
  steps integer not null default 0 check (steps >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (app_user_id, log_date)
);

create table if not exists public.meal_entries (
  id uuid primary key default gen_random_uuid(),
  day_log_id uuid not null references public.day_logs(id) on delete cascade,
  client_id text not null check (char_length(client_id) between 1 and 160),
  meal_type text not null check (meal_type in ('desayuno', 'colaciones', 'comida', 'cena')),
  name text not null check (char_length(name) between 1 and 160),
  calories integer not null check (calories between 1 and 20000),
  created_at timestamptz not null default now(),
  unique (day_log_id, client_id)
);

create table if not exists public.weight_entries (
  id uuid primary key default gen_random_uuid(),
  app_user_id uuid not null references public.app_users(id) on delete cascade,
  entry_date date not null,
  weight_kg numeric(5,1) not null check (weight_kg between 20 and 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (app_user_id, entry_date)
);

create index if not exists app_users_owner_idx on public.app_users(owner_id);
create index if not exists day_logs_user_date_idx on public.day_logs(app_user_id, log_date);
create index if not exists meal_entries_day_log_idx on public.meal_entries(day_log_id);
create index if not exists weight_entries_user_date_idx on public.weight_entries(app_user_id, entry_date);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists app_users_set_updated_at on public.app_users;
create trigger app_users_set_updated_at
before update on public.app_users
for each row execute function public.set_updated_at();

drop trigger if exists day_logs_set_updated_at on public.day_logs;
create trigger day_logs_set_updated_at
before update on public.day_logs
for each row execute function public.set_updated_at();

drop trigger if exists weight_entries_set_updated_at on public.weight_entries;
create trigger weight_entries_set_updated_at
before update on public.weight_entries
for each row execute function public.set_updated_at();

create or replace function public.upsert_day_log(
  p_app_user_id uuid,
  p_log_date date,
  p_steps integer
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.day_logs (app_user_id, log_date, steps)
  values (p_app_user_id, p_log_date, greatest(0, coalesce(p_steps, 0)))
  on conflict (app_user_id, log_date)
  do update set steps = excluded.steps
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.upsert_weight_entry(
  p_app_user_id uuid,
  p_entry_date date,
  p_weight_kg numeric
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.weight_entries (app_user_id, entry_date, weight_kg)
  values (p_app_user_id, p_entry_date, p_weight_kg)
  on conflict (app_user_id, entry_date)
  do update set weight_kg = excluded.weight_kg
  returning id into v_id;

  return v_id;
end;
$$;

alter table public.app_users enable row level security;
alter table public.day_logs enable row level security;
alter table public.meal_entries enable row level security;
alter table public.weight_entries enable row level security;

drop policy if exists app_users_manage_own on public.app_users;
create policy app_users_manage_own
on public.app_users
for all
to authenticated
using (auth.uid() = owner_id)
with check (auth.uid() = owner_id);

drop policy if exists day_logs_manage_own on public.day_logs;
create policy day_logs_manage_own
on public.day_logs
for all
to authenticated
using (
  exists (
    select 1 from public.app_users
    where app_users.id = day_logs.app_user_id
      and app_users.owner_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.app_users
    where app_users.id = day_logs.app_user_id
      and app_users.owner_id = auth.uid()
  )
);

drop policy if exists meal_entries_manage_own on public.meal_entries;
create policy meal_entries_manage_own
on public.meal_entries
for all
to authenticated
using (
  exists (
    select 1
    from public.day_logs
    join public.app_users on app_users.id = day_logs.app_user_id
    where day_logs.id = meal_entries.day_log_id
      and app_users.owner_id = auth.uid()
  )
)
with check (
  exists (
    select 1
    from public.day_logs
    join public.app_users on app_users.id = day_logs.app_user_id
    where day_logs.id = meal_entries.day_log_id
      and app_users.owner_id = auth.uid()
  )
);

drop policy if exists weight_entries_manage_own on public.weight_entries;
create policy weight_entries_manage_own
on public.weight_entries
for all
to authenticated
using (
  exists (
    select 1 from public.app_users
    where app_users.id = weight_entries.app_user_id
      and app_users.owner_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.app_users
    where app_users.id = weight_entries.app_user_id
      and app_users.owner_id = auth.uid()
  )
);
