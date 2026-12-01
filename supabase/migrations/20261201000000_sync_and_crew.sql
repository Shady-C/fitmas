-- Sync and Crew: profiles, progress, crew stats, friendships, nudges.
-- Spec: docs/superpowers/specs/2026-12-01-sync-and-crew-design.md (sections 1, 5, 6).
--
-- The anon key is public, so row-level security and these grants are the only guard:
-- every table has RLS on, anon gets nothing on any table, and friends read each other
-- only through crew_board() / invite_preview(), which return a fixed set of columns.

-- ---------------------------------------------------------------------------
-- Helpers (not callable by clients unless noted)
-- ---------------------------------------------------------------------------

-- Known time zones. crew_stats.tz must be one of these: arbitrary POSIX strings
-- ('XYZ+5') would each be parsed and cached per backend forever, so a client could
-- pin a lot of memory by writing many distinct ones. Not readable by clients.
create table public.time_zones (
  name text primary key
);
insert into public.time_zones (name)
select distinct name from pg_catalog.pg_timezone_names
union
select 'UTC';
alter table public.time_zones enable row level security;
revoke all on public.time_zones from public, anon, authenticated;

-- Today's date in a known time zone; UTC when the zone is missing or not in time_zones.
-- Only allowlisted names ever reach `at time zone`.
create function public.local_today(tz text)
returns date
language sql
stable
set search_path = ''
as $$
  select (pg_catalog.now() at time zone
          coalesce((select z.name from public.time_zones z where z.name = local_today.tz), 'UTC'))::date
$$;

-- Random 12-char URL-safe code (72 random bits taken from the random parts of two v4 UUIDs).
create function public.new_invite_code()
returns text
language sql
volatile
set search_path = ''
as $$
  select left(
    pg_catalog.translate(
      pg_catalog.encode(
        pg_catalog.decode(
          left(pg_catalog.replace(a::text, '-', ''), 12) || left(pg_catalog.replace(b::text, '-', ''), 12),
          'hex'),
        'base64'),
      '+/', '-_'),
    12)
  from (select pg_catalog.gen_random_uuid() as a, pg_catalog.gen_random_uuid() as b) s
$$;

create function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Fitmas friend'
    check (char_length(btrim(display_name)) between 1 and 30 and char_length(display_name) <= 30),
  invite_code text not null unique check (invite_code ~ '^[A-Za-z0-9_-]{10,32}$'),
  created_at timestamptz not null default now()
);

create table public.progress (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- The whole Fitmas state document. It is small; 256 KB is far above any real copy.
  state jsonb not null check (jsonb_typeof(state) = 'object' and octet_length(state::text) <= 262144),
  rev text not null default gen_random_uuid()::text check (char_length(rev) <= 64),
  updated_at timestamptz not null default now()
);

-- The public summary, written by its owner's client after each sync. Owner-only;
-- friends read it through crew_board(), never directly (no tz or raw dates leak).
create table public.crew_stats (
  user_id uuid primary key references auth.users (id) on delete cascade,
  current_streak int not null default 0 check (current_streak between 0 and 10000),
  best_streak int not null default 0 check (best_streak between 0 and 10000),
  lifetime_best int not null default 0 check (lifetime_best between 0 and 10000),
  days_done int not null default 0 check (days_done between 0 and 10000),
  total_days int not null default 0 check (total_days between 0 and 10000),
  finished boolean not null default false,
  last_on_time_date date,          -- client's local ISO date
  today_date date,                 -- client's local ISO date
  today_status text not null default 'not_started'
    check (today_status in ('done', 'in_progress', 'not_yet', 'not_started')),
  today_at timestamptz,
  tz text not null default 'UTC' references public.time_zones (name),  -- IANA zone
  updated_at timestamptz not null default now()
);

create trigger crew_stats_touch
  before insert or update on public.crew_stats
  for each row execute function public.touch_updated_at();

-- One row per pair, user_a < user_b.
create table public.friendships (
  user_a uuid not null references auth.users (id) on delete cascade,
  user_b uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);
create index friendships_user_b_idx on public.friendships (user_b);

create table public.nudges (
  id bigint generated always as identity primary key,
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  voice_line_key text not null check (voice_line_key ~ '^[a-z][a-z0-9_-]{0,31}:[0-9]{1,3}$'),
  sender_date date not null,       -- the sender's local date when sent
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  check (from_user <> to_user),
  constraint nudges_one_per_sender_day unique (from_user, to_user, sender_date)
);
create index nudges_to_user_idx on public.nudges (to_user) where seen_at is null;

-- ---------------------------------------------------------------------------
-- Row-level security and grants
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.progress enable row level security;
alter table public.crew_stats enable row level security;
alter table public.friendships enable row level security;
alter table public.nudges enable row level security;

-- Supabase's default privileges give anon/authenticated everything on new tables;
-- start from nothing and grant back only what each table needs.
revoke all on public.profiles, public.progress, public.crew_stats, public.friendships, public.nudges
  from public, anon, authenticated;

-- profiles: owner reads and renames; the trigger creates, regenerate_invite() rotates the code.
grant select, update (display_name) on public.profiles to authenticated;
create policy profiles_owner_select on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));
create policy profiles_owner_update on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- progress: owner only (writes normally go through save_progress()).
grant select, insert, update, delete on public.progress to authenticated;
create policy progress_owner on public.progress
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- crew_stats: owner only; the client upserts its own row.
grant select, insert, update, delete on public.crew_stats to authenticated;
create policy crew_stats_owner on public.crew_stats
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- friendships: either side reads or deletes; created only by accept_invite().
grant select, delete on public.friendships to authenticated;
create policy friendships_member_select on public.friendships
  for select to authenticated using ((select auth.uid()) in (user_a, user_b));
create policy friendships_member_delete on public.friendships
  for delete to authenticated using ((select auth.uid()) in (user_a, user_b));

-- nudges: sender and receiver read; the receiver may set seen_at only; created only by send_nudge().
grant select, update (seen_at) on public.nudges to authenticated;
create policy nudges_party_select on public.nudges
  for select to authenticated using ((select auth.uid()) in (from_user, to_user));
create policy nudges_receiver_update on public.nudges
  for update to authenticated
  using (to_user = (select auth.uid())) with check (to_user = (select auth.uid()));

-- Removing a friendship removes the pair's nudges, so neither side keeps
-- reading the other's nudge history (to_user, seen_at) afterwards.
create function public.delete_pair_nudges()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.nudges n
  where (n.from_user = old.user_a and n.to_user = old.user_b)
     or (n.from_user = old.user_b and n.to_user = old.user_a);
  return null;
end;
$$;

create trigger friendships_delete_nudges
  after delete on public.friendships
  for each row execute function public.delete_pair_nudges();

-- ---------------------------------------------------------------------------
-- New user -> profile
-- ---------------------------------------------------------------------------

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  name text := btrim(regexp_replace(coalesce(new.raw_user_meta_data ->> 'full_name', ''), '[[:cntrl:]]', '', 'g'));
begin
  name := btrim(left(name, 30));
  if name = '' then
    name := 'Fitmas friend';
  end if;
  loop
    begin
      insert into public.profiles (user_id, display_name, invite_code)
      values (new.id, name, public.new_invite_code());
      exit;
    exception when unique_violation then
      -- invite_code collision (vanishingly rare): try another code.
      if exists (select 1 from public.profiles p where p.user_id = new.id) then
        exit;
      end if;
    end;
  end loop;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

-- Who invited me? Callable signed out so the join page works before an account exists.
-- Returns no ids; the streak has the staleness rule applied.
create function public.invite_preview(code text)
returns table (display_name text, current_streak int, days_done int)
language sql
stable
security definer
set search_path = public
as $$
  select p.display_name,
         case
           when s.finished or s.last_on_time_date >= public.local_today(s.tz) - 1 then s.current_streak
           else 0
         end::int,
         coalesce(s.days_done, 0)::int
  from public.profiles p
  left join public.crew_stats s on s.user_id = p.user_id
  where char_length(invite_preview.code) <= 64
    and p.invite_code = invite_preview.code
$$;

-- Become friends with the code's owner. True when a friendship now exists
-- (including when it already did); false for an unknown code or your own.
create function public.accept_invite(code text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  inviter uuid;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if code is null or char_length(code) > 64 then
    return false;
  end if;
  select p.user_id into inviter from public.profiles p where p.invite_code = accept_invite.code;
  if inviter is null or inviter = me then
    return false;
  end if;
  insert into public.friendships (user_a, user_b)
  values (least(me, inviter), greatest(me, inviter))
  on conflict do nothing;
  return true;
end;
$$;

-- Result row of save_progress(). A composite type (not RETURNS TABLE) because the
-- output column `state` would otherwise clash with the input parameter `state`.
create type public.save_progress_result as (ok boolean, rev text, state jsonb);

-- Compare-and-swap write of the caller's progress. Writes with a new random rev only
-- if the stored rev equals expected_rev (or there is no row and expected_rev is null);
-- otherwise returns ok = false with the stored rev and state (both null if no row).
-- On success, state is null (the caller already has it).
create function public.save_progress(state jsonb, expected_rev text)
returns setof public.save_progress_result
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  cur public.progress%rowtype;
  next_rev text := gen_random_uuid()::text;
  result public.save_progress_result;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if save_progress.state is null or jsonb_typeof(save_progress.state) <> 'object' then
    raise exception 'state must be a JSON object' using errcode = '22023';
  end if;
  if octet_length(save_progress.state::text) > 262144 then
    raise exception 'state is too large' using errcode = '54000';
  end if;

  select * into cur from public.progress p where p.user_id = me for update;

  if not found then
    if save_progress.expected_rev is null then
      insert into public.progress (user_id, state, rev, updated_at)
      values (me, save_progress.state, next_rev, now())
      on conflict (user_id) do nothing;
      if found then
        result := (true, next_rev, null);
        return next result;
        return;
      end if;
      -- Another device inserted first: report its copy.
      select * into cur from public.progress p where p.user_id = me;
    end if;
    result := (false, cur.rev, cur.state);
    return next result;
    return;
  end if;

  if cur.rev is distinct from save_progress.expected_rev then
    result := (false, cur.rev, cur.state);
    return next result;
    return;
  end if;

  update public.progress p
     set state = save_progress.state, rev = next_rev, updated_at = now()
   where p.user_id = me;
  result := (true, next_rev, null);
  return next result;
end;
$$;

-- The caller and their friends, with only what friends may see. Staleness and
-- today's status are computed in each person's own time zone; tz and raw dates stay hidden.
create function public.crew_board()
returns table (
  user_id uuid,
  display_name text,
  current_streak int,
  best_streak int,
  lifetime_best int,
  days_done int,
  total_days int,
  finished boolean,
  today_status text,
  today_at timestamptz,
  is_self boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select auth.uid() as id
  ),
  crew as (
    select me.id as uid, true as is_self from me where me.id is not null
    union
    select case when f.user_a = me.id then f.user_b else f.user_a end, false
    from public.friendships f
    join me on me.id in (f.user_a, f.user_b)
  )
  select c.uid,
         p.display_name,
         case
           when s.finished or s.last_on_time_date >= t.today - 1 then s.current_streak
           else 0
         end::int,
         coalesce(s.best_streak, 0),
         coalesce(s.lifetime_best, 0),
         coalesce(s.days_done, 0),
         coalesce(s.total_days, 0),
         coalesce(s.finished, false),
         case
           when s.user_id is null then 'not_started'
           when s.today_status in ('done', 'in_progress') and s.today_date is distinct from t.today then 'not_yet'
           else s.today_status
         end,
         case
           when s.today_status in ('done', 'in_progress') and s.today_date is distinct from t.today then null
           else s.today_at
         end,
         c.is_self
  from crew c
  join public.profiles p on p.user_id = c.uid
  left join public.crew_stats s on s.user_id = c.uid
  cross join lateral (select public.local_today(s.tz) as today) t
  order by c.is_self desc, p.display_name
$$;

-- Poke a friend. At most one per sender -> receiver per sender's local date,
-- and never within 20 hours of the previous one.
-- True when sent; false when not friends or already nudged today.
create function public.send_nudge(to_user uuid, line_key text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  my_tz text;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if line_key is null or char_length(line_key) > 40
     or line_key !~ '^[a-z][a-z0-9_-]{0,31}:[0-9]{1,3}$' then
    raise exception 'invalid line_key' using errcode = '22023';
  end if;
  if send_nudge.to_user is null or send_nudge.to_user = me then
    return false;
  end if;
  if not exists (
    select 1 from public.friendships f
    where f.user_a = least(me, send_nudge.to_user) and f.user_b = greatest(me, send_nudge.to_user)
  ) then
    return false;
  end if;
  -- Serialise sends for this pair so the checks below cannot race.
  perform pg_advisory_xact_lock(hashtextextended(me::text || '>' || send_nudge.to_user::text, 0));
  -- Changing your tz must not buy a second nudge: also refuse within 20 hours of the last one.
  if exists (
    select 1 from public.nudges n
    where n.from_user = me and n.to_user = send_nudge.to_user
      and n.created_at > now() - interval '20 hours'
  ) then
    return false;
  end if;
  select s.tz into my_tz from public.crew_stats s where s.user_id = me;
  insert into public.nudges (from_user, to_user, voice_line_key, sender_date)
  values (me, send_nudge.to_user, send_nudge.line_key, public.local_today(my_tz))
  on conflict on constraint nudges_one_per_sender_day do nothing;
  return found;
end;
$$;

-- Unseen nudges for the caller, with the sender's display name (profiles are not
-- readable directly). Only from people who are still friends.
create function public.unseen_nudges()
returns table (id bigint, from_name text, line_key text, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select n.id, p.display_name, n.voice_line_key, n.created_at
  from public.nudges n
  join public.profiles p on p.user_id = n.from_user
  join public.friendships f
    on f.user_a = least(n.from_user, n.to_user) and f.user_b = greatest(n.from_user, n.to_user)
  where n.to_user = auth.uid()
    and n.seen_at is null
  order by n.created_at
$$;

-- New invite code; the old one stops working.
create function public.regenerate_invite()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  next_code text;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  loop
    next_code := public.new_invite_code();
    begin
      update public.profiles p set invite_code = next_code where p.user_id = me;
      exit;
    exception when unique_violation then
      -- collision: try another code
    end;
  end loop;
  return next_code;
end;
$$;

-- Remove everything the caller has on the server, including the auth user.
create function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from public.nudges n where n.from_user = me or n.to_user = me;
  delete from public.friendships f where f.user_a = me or f.user_b = me;
  delete from public.crew_stats s where s.user_id = me;
  delete from public.progress p where p.user_id = me;
  delete from public.profiles p where p.user_id = me;
  delete from auth.users u where u.id = me;
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges (functions are executable by PUBLIC by default, and
-- Supabase also grants anon/authenticated; narrow them).
-- ---------------------------------------------------------------------------

revoke all on function
  public.local_today(text),
  public.delete_pair_nudges(),
  public.new_invite_code(),
  public.touch_updated_at(),
  public.handle_new_user(),
  public.invite_preview(text),
  public.accept_invite(text),
  public.save_progress(jsonb, text),
  public.crew_board(),
  public.send_nudge(uuid, text),
  public.unseen_nudges(),
  public.regenerate_invite(),
  public.delete_my_account()
  from public, anon, authenticated;

grant execute on function public.invite_preview(text) to anon, authenticated;

grant execute on function
  public.accept_invite(text),
  public.save_progress(jsonb, text),
  public.crew_board(),
  public.send_nudge(uuid, text),
  public.unseen_nudges(),
  public.regenerate_invite(),
  public.delete_my_account()
  to authenticated;
