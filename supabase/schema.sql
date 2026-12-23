-- =====================================================================
-- Free 1-to-1 Call — Supabase schema
-- Run this in your Supabase project: SQL Editor -> New query -> paste -> Run.
--
-- What this does:
--   * profiles      — one row per signed-up host
--   * rooms         — call rooms created by a host (unguessable id, expiry)
--   * participants  — who joined which room (for records / future checks)
--
-- The live call itself runs over Supabase Realtime Broadcast + Presence
-- (signaling only) and peer-to-peer WebRTC (media). These tables are for
-- room bookkeeping, expiry lookup when joining by bare code, and as the
-- foundation for stricter server-side enforcement later.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.rooms (
  id text primary key,                       -- random unguessable room id
  host_id uuid not null references auth.users (id) on delete cascade,
  max_participants int not null default 2 check (max_participants = 2),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists public.participants (
  id uuid primary key default gen_random_uuid(),
  room_id text not null references public.rooms (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null, -- null = guest
  display_name text,
  is_host boolean not null default false,
  joined_at timestamptz not null default now(),
  left_at timestamptz
);

create index if not exists participants_room_idx
  on public.participants (room_id, left_at);

-- Auto-create a profile row when a host signs up (magic link).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, split_part(new.email, '@', 1))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.participants enable row level security;

-- profiles: a host can read/update only their own profile.
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- rooms:
--   * SELECT is open to anyone who knows the room id. This is deliberate:
--     guests join without login, and the id is a 144-bit random value, so
--     knowing the id IS the invitation. The trade-off: anyone with the
--     link can see the room's expiry/host id. Do not store anything
--     sensitive in this table.
--   * INSERT/UPDATE/DELETE only by the host who owns the room.
drop policy if exists "rooms_select_by_link" on public.rooms;
create policy "rooms_select_by_link"
  on public.rooms for select
  using (true);

drop policy if exists "rooms_insert_own" on public.rooms;
create policy "rooms_insert_own"
  on public.rooms for insert
  with check (auth.uid() = host_id);

drop policy if exists "rooms_update_own" on public.rooms;
create policy "rooms_update_own"
  on public.rooms for update
  using (auth.uid() = host_id)
  with check (auth.uid() = host_id);

drop policy if exists "rooms_delete_own" on public.rooms;
create policy "rooms_delete_own"
  on public.rooms for delete
  using (auth.uid() = host_id);

-- participants:
--   * INSERT allowed (including guests/anon) only into a room that exists
--     and has not expired, and only while fewer than 2 participants are
--     currently present (left_at is null).
--   * NOTE: this count check can race if two people join in the exact same
--     instant. The app also enforces the 2-person cap via Realtime
--     Presence. For a hard guarantee, move joining behind a Postgres
--     function with a row lock on the room, or a server-side check.
--   * SELECT open by room link (same trade-off as rooms).
--   * No UPDATE/DELETE for anon/authenticated by default; add policies if
--     you later record left_at from the client.
drop policy if exists "participants_select_by_link" on public.participants;
create policy "participants_select_by_link"
  on public.participants for select
  using (true);

drop policy if exists "participants_insert_if_room_open" on public.participants;
create policy "participants_insert_if_room_open"
  on public.participants for insert
  with check (
    exists (
      select 1 from public.rooms r
      where r.id = room_id
        and r.expires_at > now()
    )
    and (
      select count(*) from public.participants p
      where p.room_id = participants.room_id
        and p.left_at is null
    ) < 2
  );

-- ---------------------------------------------------------------------
-- Realtime notes
-- ---------------------------------------------------------------------
-- The app uses a public Realtime channel named "room:<roomId>" for
-- Broadcast (offer/answer/ICE) + Presence (who is in the room). No table
-- replication setup is needed for that.
--
-- Hardening option for later: switch to private Realtime channels and add
-- policies on realtime.messages so only the host and an invited guest can
-- subscribe. That requires guest auth tokens and is intentionally left out
-- of v1 to keep guest join login-free. Until then, the unguessable room id
-- + 2-hour expiry + 2-person presence cap are the access controls.
