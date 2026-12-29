-- Apex — training plan, journal, readiness and nutrition schema.
-- (rides is from the earlier ride log; the app no longer reads it.)
-- Run once in the Supabase SQL editor (or `supabase db push`).
-- Every table is private to its owner via row level security.

create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text,
  ftp_watts   integer check (ftp_watts between 0 and 1000),
  weight_kg   numeric(5, 1) check (weight_kg between 0 and 300),
  max_hr      integer check (max_hr between 0 and 250),
  goal_event  text,
  goal_date   date,
  updated_at  timestamptz not null default now()
);

create table if not exists public.rides (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  ride_date     date not null,
  title         text,
  ride_type     text not null default 'endurance'
                check (ride_type in ('endurance','recovery','tempo','sweet_spot','threshold','vo2max','sprint','long','race','other')),
  status        text not null default 'completed'
                check (status in ('planned','completed','skipped')),
  duration_min  integer check (duration_min between 0 and 1440),
  distance_km   numeric(7, 2) check (distance_km >= 0),
  elevation_m   integer check (elevation_m >= 0),
  avg_power_w   integer check (avg_power_w >= 0),
  avg_hr        integer check (avg_hr between 0 and 250),
  rpe           smallint check (rpe between 1 and 10),
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists rides_user_date_idx on public.rides (user_id, ride_date);

create table if not exists public.readiness (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  check_date  date not null,
  sleep       smallint check (sleep between 1 and 5),
  energy      smallint check (energy between 1 and 5),
  soreness    smallint check (soreness between 1 and 5),
  primary key (user_id, check_date)
);

-- The training plan: the CSV as uploaded, one per rider. The app parses it.
create table if not exists public.training_plans (
  user_id      uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  file_name    text,
  csv          text not null check (length(csv) <= 5000000),
  uploaded_at  timestamptz not null default now()
);

-- Daily journal: how the workout(s) felt and headspace for the next race (1 to 5), plus notes.
create table if not exists public.journal (
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  entry_date      date not null,
  workout_feel    smallint check (workout_feel between 1 and 5),
  workout_note    text,
  sessions        jsonb,
  headspace       smallint check (headspace between 1 and 5),
  headspace_note  text,
  note            text,
  updated_at      timestamptz not null default now(),
  primary key (user_id, entry_date)
);

-- Days with more than one session: feel (1 to 5) and notes per session,
-- { "s1": { "feel": 4, "note": "...", "title": "HIT", "label": "Ride" }, ... }.
-- workout_feel is then the day's average and workout_note every note together.
alter table public.journal add column if not exists sessions jsonb;

-- Fuel: the nutrition plan CSV as uploaded (meals, groceries, targets), one per
-- rider, plus what's been ticked off: meals eaten and groceries in the cart,
-- { "m:2026-11-02:0": true, "g:2026-11-01:3": true }. Loading a new plan clears it.
create table if not exists public.nutrition_plans (
  user_id      uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  file_name    text,
  csv          text not null check (length(csv) <= 5000000),
  checks       jsonb not null default '{}'::jsonb,
  uploaded_at  timestamptz not null default now()
);

-- Apex keeps a copy of the plans on the phone and downloads a CSV again only
-- when its hash changes. Generated, so every write keeps it right.
alter table public.training_plans add column if not exists csv_hash text generated always as (md5(csv)) stored;
alter table public.nutrition_plans add column if not exists csv_hash text generated always as (md5(csv)) stored;

alter table public.profiles  enable row level security;
alter table public.rides     enable row level security;
alter table public.readiness enable row level security;
alter table public.training_plans enable row level security;
alter table public.journal   enable row level security;
alter table public.nutrition_plans enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "own rides" on public.rides;
create policy "own rides" on public.rides
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own readiness" on public.readiness;
create policy "own readiness" on public.readiness
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own plan" on public.training_plans;
create policy "own plan" on public.training_plans
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own journal" on public.journal;
create policy "own journal" on public.journal
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own nutrition plan" on public.nutrition_plans;
create policy "own nutrition plan" on public.nutrition_plans
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Intervals.icu link: planned rides go to the rider's Intervals.icu calendar,
-- which sends the next 7 days to MyWhoosh, Zwift and Garmin. Only the
-- intervals-sync Edge Function (service role) writes here or reads api_key;
-- the app reads the other columns to show the connection.
create table if not exists public.intervals_links (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  athlete_id    text not null,
  athlete_name  text,
  api_key       text not null,
  auto_push     boolean not null default true,
  pushed_ids    text[] not null default '{}',   -- external_ids Apex has sent, e.g. apex-2026-12-16-s1
  last_pushed   timestamptz,
  last_result   jsonb,                           -- { sent, removed, from } or { error }
  updated_at    timestamptz not null default now()
);

alter table public.intervals_links enable row level security;

drop policy if exists "read own intervals link" on public.intervals_links;
create policy "read own intervals link" on public.intervals_links
  for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.intervals_links from anon, authenticated;
grant select (user_id, athlete_id, athlete_name, auto_push, last_pushed, last_result, updated_at)
  on public.intervals_links to authenticated;
