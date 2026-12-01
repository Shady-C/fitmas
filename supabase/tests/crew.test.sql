-- pgTAP tests for supabase/migrations/20261201000000_sync_and_crew.sql
-- Run with: supabase test db
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(94);

-- ---------------------------------------------------------------------------
-- Fixtures. alice < bob < ... in uuid order, so friendships (user_a, user_b) read naturally.
--   alice  the viewer (tz Etc/GMT-14, i.e. UTC+14)
--   bob    alice's friend via invite
--   carol  a stranger
--   dave   alice's friend in Pacific/Auckland
--   erin   alice's friend who finished long ago
--   fay    alice's friend with a stale streak
--   gus    alice's friend in Etc/GMT+12 (UTC-12): his date always differs from alice's
--   hal    signed up with a 50-char Google name
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'alice@example.com', '{"full_name":"Alice"}'),
  ('00000000-0000-0000-0000-00000000000b', 'bob@example.com',   '{"full_name":"  Bob  "}'),
  ('00000000-0000-0000-0000-00000000000c', 'carol@example.com', '{}'),
  ('00000000-0000-0000-0000-00000000000d', 'dave@example.com',  '{"full_name":"Dave"}'),
  ('00000000-0000-0000-0000-00000000000e', 'erin@example.com',  '{"full_name":"Erin"}'),
  ('00000000-0000-0000-0000-00000000000f', 'fay@example.com',   '{"full_name":"Fay"}'),
  ('00000000-0000-0000-0000-000000000010', 'gus@example.com',   '{"full_name":"Gus"}'),
  ('00000000-0000-0000-0000-000000000011', 'hal@example.com',
   '{"full_name":"Hal Abcdefghijklmnopqrstuvwxyz Abcdefghijklmnopqrstu"}');

-- Friends of alice made directly (bob joins through accept_invite below).
insert into public.friendships (user_a, user_b) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000d'),
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000e'),
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000f'),
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000010');

insert into public.crew_stats
  (user_id, current_streak, best_streak, lifetime_best, days_done, total_days, finished,
   last_on_time_date, today_date, today_status, today_at, tz) values
  -- alice: on a 4-day run, done today in her zone
  ('00000000-0000-0000-0000-00000000000a', 4, 4, 9, 4, 30, false,
   local_today('Etc/GMT-14'), local_today('Etc/GMT-14'), 'done', now(), 'Etc/GMT-14'),
  -- dave: done today in Auckland
  ('00000000-0000-0000-0000-00000000000d', 3, 3, 3, 3, 30, false,
   local_today('Pacific/Auckland'), local_today('Pacific/Auckland'), 'done', now(), 'Pacific/Auckland'),
  -- erin: finished 30/30 months ago; never decays
  ('00000000-0000-0000-0000-00000000000e', 30, 30, 30, 30, 30, true,
   local_today('UTC') - 90, local_today('UTC') - 90, 'done', now() - interval '90 days', 'UTC'),
  -- fay: last on time two days ago in her zone -> stale
  ('00000000-0000-0000-0000-00000000000f', 5, 5, 5, 5, 30, false,
   local_today('America/New_York') - 2, local_today('America/New_York') - 2, 'done',
   now() - interval '2 days', 'America/New_York'),
  -- gus: done today in UTC-12
  ('00000000-0000-0000-0000-000000000010', 2, 2, 2, 2, 30, false,
   local_today('Etc/GMT+12'), local_today('Etc/GMT+12'), 'done', now(), 'Etc/GMT+12');

-- ---------------------------------------------------------------------------
-- Schema basics
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and c.relname in ('profiles', 'progress', 'crew_stats', 'friendships', 'nudges')
      and c.relrowsecurity),
  5, 'RLS is enabled on every table');

select ok(
  (select invite_code ~ '^[A-Za-z0-9_-]{12}$' from profiles where user_id = '00000000-0000-0000-0000-00000000000a'),
  'new user gets a 12-char URL-safe invite code');
select is(
  (select count(distinct invite_code)::int from profiles), 8, 'invite codes are distinct');
select is(
  (select display_name from profiles where user_id = '00000000-0000-0000-0000-00000000000a'), 'Alice',
  'display name comes from full_name');
select is(
  (select display_name from profiles where user_id = '00000000-0000-0000-0000-00000000000b'), 'Bob',
  'display name from the provider is trimmed');
select is(
  (select display_name from profiles where user_id = '00000000-0000-0000-0000-00000000000c'), 'Fitmas friend',
  'display name defaults to Fitmas friend');
select is(
  (select char_length(display_name) from profiles where user_id = '00000000-0000-0000-0000-000000000011'), 30,
  'a long provider name is capped at 30 so sign-up never fails');

select is(
  pg_get_function_result('public.crew_board()'::regprocedure),
  'TABLE(user_id uuid, display_name text, current_streak integer, best_streak integer, lifetime_best integer, days_done integer, total_days integer, finished boolean, today_status text, today_at timestamp with time zone, is_self boolean)',
  'friend sees only crew_board columns: no tz, raw dates, email or progress');
select is(
  pg_get_function_result('public.invite_preview(text)'::regprocedure),
  'TABLE(display_name text, current_streak integer, days_done integer)',
  'invite_preview returns no ids');

select ok(
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=public'])
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('invite_preview', 'accept_invite', 'save_progress', 'crew_board', 'send_nudge',
                        'unseen_nudges', 'regenerate_invite', 'delete_my_account', 'handle_new_user',
                        'delete_pair_nudges')),
  'every security definer RPC pins search_path');

select ok(
  exists (select 1 from public.time_zones where name = 'Pacific/Auckland')
  and exists (select 1 from public.time_zones where name = 'UTC')
  and exists (select 1 from public.time_zones where name = 'Etc/GMT+12'),
  'time_zones is seeded with IANA names and UTC');
select is(public.local_today('XYZ+5'), (now() at time zone 'UTC')::date,
  'local_today treats a zone outside the allowlist as UTC');

-- ---------------------------------------------------------------------------
-- Signed out (anon)
-- ---------------------------------------------------------------------------
set local role anon;
set local request.jwt.claims to '';

select throws_ok('select * from public.profiles', '42501', null, 'anon cannot read profiles');
select throws_ok('select * from public.progress', '42501', null, 'anon cannot read progress');
select throws_ok('select * from public.crew_stats', '42501', null, 'anon cannot read crew_stats');
select throws_ok('select * from public.friendships', '42501', null, 'anon cannot read friendships');
select throws_ok('select * from public.nudges', '42501', null, 'anon cannot read nudges');
select throws_ok('select * from public.time_zones', '42501', null, 'anon cannot read time_zones');
select throws_ok('select * from public.crew_board()', '42501', null, 'anon cannot call crew_board');
select throws_ok($$select public.save_progress('{}'::jsonb, null)$$, '42501', null, 'anon cannot call save_progress');
select throws_ok($$select public.accept_invite('abc')$$, '42501', null, 'anon cannot call accept_invite');
select throws_ok('select public.delete_my_account()', '42501', null, 'anon cannot call delete_my_account');

reset role;
create temporary table codes as select user_id, invite_code from public.profiles;
grant select on codes to anon, authenticated;
set local role anon;

select results_eq(
  $$select * from public.invite_preview((select invite_code from codes where user_id = '00000000-0000-0000-0000-00000000000a'))$$,
  $$values ('Alice'::text, 4, 4)$$,
  'signed-out visitor sees the inviter preview');
select results_eq(
  $$select * from public.invite_preview((select invite_code from codes where user_id = '00000000-0000-0000-0000-00000000000f'))$$,
  $$values ('Fay'::text, 0, 5)$$,
  'invite_preview applies the staleness rule');
select is_empty($$select * from public.invite_preview('nope-not-a-code')$$, 'unknown code previews nothing');

-- ---------------------------------------------------------------------------
-- Signed in as alice: saves her progress
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';

create temporary table alice_saves (step text, ok boolean, rev text, state jsonb);
insert into alice_saves select 'first', * from public.save_progress('{"days":{"1":{}}}'::jsonb, null);
select ok((select ok and rev is not null and state is null from alice_saves where step = 'first'),
  'save_progress with no row and a null rev writes');

insert into alice_saves select 'again-null', * from public.save_progress('{"days":{}}'::jsonb, null);
select ok(
  (select not s.ok and s.rev = f.rev and s.state = '{"days":{"1":{}}}'::jsonb
     from alice_saves s, alice_saves f where s.step = 'again-null' and f.step = 'first'),
  'save_progress with a null rev over an existing row returns the stored copy');

insert into alice_saves select 'stale', * from public.save_progress('{"days":{}}'::jsonb, 'stale-rev');
select ok(
  (select not s.ok and s.rev = f.rev and s.state = '{"days":{"1":{}}}'::jsonb
     from alice_saves s, alice_saves f where s.step = 'stale' and f.step = 'first'),
  'save_progress refuses a stale rev and returns the stored copy');

insert into alice_saves
  select 'match', * from public.save_progress('{"days":{"1":{},"2":{}}}'::jsonb,
                                              (select rev from alice_saves where step = 'first'));
select ok(
  (select m.ok and m.rev <> f.rev from alice_saves m, alice_saves f where m.step = 'match' and f.step = 'first'),
  'save_progress with the current rev writes and returns a new rev');
select is(
  (select state from public.progress where user_id = '00000000-0000-0000-0000-00000000000a'),
  '{"days":{"1":{},"2":{}}}'::jsonb, 'owner reads her own progress');

select throws_ok(
  $$select public.save_progress(jsonb_build_object('notes', repeat('x', 300000)), null)$$,
  '54000', null, 'save_progress rejects a state over 256 KB');
select throws_ok(
  $$select public.save_progress('[1,2]'::jsonb, null)$$,
  '22023', null, 'save_progress rejects a non-object state');

-- display name rules (owner may rename, within limits)
select lives_ok(
  $$update public.profiles set display_name = 'Alice the Unbreakable Machine!' where user_id = auth.uid()$$,
  '30-char display name is accepted');
select throws_ok(
  $$update public.profiles set display_name = 'Alice the Unbreakable Machine!!' where user_id = auth.uid()$$,
  '23514', null, 'display name over 30 chars is rejected');
select throws_ok(
  $$update public.profiles set display_name = '    ' where user_id = auth.uid()$$,
  '23514', null, 'blank display name is rejected');
select throws_ok(
  $$update public.profiles set invite_code = 'chosen-by-me' where user_id = auth.uid()$$,
  '42501', null, 'owner cannot pick her own invite code');
update public.profiles set display_name = 'Alice' where user_id = auth.uid();

select throws_ok(
  $$update public.crew_stats set tz = 'Mars/Olympus_Mons' where user_id = auth.uid()$$,
  '23503', null, 'crew_stats rejects an unknown time zone');
select throws_ok(
  $$update public.crew_stats set tz = 'XYZ+5' where user_id = auth.uid()$$,
  '23503', null, 'crew_stats rejects a POSIX tz string outside the allowlist');
select throws_ok('select * from public.time_zones', '42501', null, 'signed-in user cannot read time_zones');
select throws_ok(
  $$insert into public.time_zones (name) values ('XYZ+5')$$,
  '42501', null, 'signed-in user cannot add time zones');
select throws_ok(
  $$update public.crew_stats set today_status = 'crushing_it' where user_id = auth.uid()$$,
  '23514', null, 'crew_stats rejects an unknown today_status');
select throws_ok(
  $$insert into public.crew_stats (user_id) values ('00000000-0000-0000-0000-00000000000c')$$,
  '42501', null, 'cannot write crew_stats for someone else');

-- ---------------------------------------------------------------------------
-- accept_invite (as bob)
-- ---------------------------------------------------------------------------
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}';

select is(public.accept_invite((select invite_code from codes where user_id = '00000000-0000-0000-0000-00000000000a')),
  true, 'accept_invite with a friend''s code returns true');
select is(public.accept_invite((select invite_code from codes where user_id = '00000000-0000-0000-0000-00000000000a')),
  true, 'accept_invite is idempotent');
select is(public.accept_invite((select invite_code from codes where user_id = '00000000-0000-0000-0000-00000000000b')),
  false, 'accept_invite refuses your own code');
select is(public.accept_invite('no-such-code'), false, 'accept_invite refuses an unknown code');
select is(public.accept_invite(repeat('a', 500)), false, 'accept_invite refuses an oversized code');
select results_eq(
  $$select user_a::text, user_b::text from public.friendships$$,
  $$values ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b')$$,
  'the friendship is stored once with user_a < user_b and both sides can read it');

select throws_ok(
  $$insert into public.friendships (user_a, user_b) values ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c')$$,
  '42501', null, 'no direct friendship insert');

-- bob is alice's friend: he still cannot read her rows directly
select is_empty($$select * from public.progress where user_id = '00000000-0000-0000-0000-00000000000a'$$,
  'friend reads no progress of alice');
select is_empty($$select * from public.crew_stats where user_id = '00000000-0000-0000-0000-00000000000a'$$,
  'friend reads no crew_stats of alice');
select is_empty($$select * from public.profiles where user_id = '00000000-0000-0000-0000-00000000000a'$$,
  'friend reads no profile of alice');
select results_eq(
  $$select display_name, current_streak, today_status, is_self from public.crew_board() order by is_self desc$$,
  $$values ('Bob'::text, 0, 'not_started'::text, true), ('Alice'::text, 4, 'done'::text, false)$$,
  'friend sees alice through crew_board');

-- bob saves progress so delete_my_account has something to remove later
select ok((select ok from public.save_progress('{"days":{}}'::jsonb, null)), 'bob saves progress');

-- ---------------------------------------------------------------------------
-- Nudges
-- ---------------------------------------------------------------------------
-- alice -> bob
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select is(public.send_nudge('00000000-0000-0000-0000-00000000000b', 'savage:1'), true, 'first nudge to a friend is sent');
select is(public.send_nudge('00000000-0000-0000-0000-00000000000b', 'clean:2'), false,
  'second nudge on the same sender day is refused');
select is(
  (select sender_date from public.nudges where to_user = '00000000-0000-0000-0000-00000000000b'),
  (now() at time zone 'Etc/GMT-14')::date, 'nudge day is the sender''s local date');
select is(public.send_nudge('00000000-0000-0000-0000-00000000000c', 'savage:1'), false, 'cannot nudge a stranger');
select is(public.send_nudge('00000000-0000-0000-0000-00000000000a', 'savage:1'), false, 'cannot nudge yourself');
select throws_ok(
  $$select public.send_nudge('00000000-0000-0000-0000-00000000000d', '<img src=x>')$$,
  '22023', null, 'malformed line_key is rejected');
select throws_ok(
  $$select public.send_nudge('00000000-0000-0000-0000-00000000000d', 'savage:' || repeat('1', 50))$$,
  '22023', null, 'overlong line_key is rejected');
select throws_ok(
  $$insert into public.nudges (from_user, to_user, voice_line_key, sender_date) values (auth.uid(), '00000000-0000-0000-0000-00000000000b', 'savage:3', current_date + 1)$$,
  '42501', null, 'no direct nudge insert');

-- Flipping your own tz to a zone where the date differs must not buy a second nudge.
select is(public.send_nudge('00000000-0000-0000-0000-00000000000d', 'savage:2'), true, 'alice nudges dave');
update public.crew_stats set tz = 'Etc/GMT+12' where user_id = auth.uid();
select is(public.send_nudge('00000000-0000-0000-0000-00000000000d', 'savage:3'), false,
  'changing tz to a new local date does not allow a second nudge within 20 hours');
update public.crew_stats set tz = 'Etc/GMT-14' where user_id = auth.uid();
reset role;
-- A nudge to gus 21 hours ago, on alice's previous local day.
insert into public.nudges (from_user, to_user, voice_line_key, sender_date, created_at) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000010', 'savage:0',
   (now() at time zone 'Etc/GMT-14')::date - 1, now() - interval '21 hours');
set local role authenticated;
select is(public.send_nudge('00000000-0000-0000-0000-000000000010', 'savage:1'), true,
  'a nudge 21 hours after the last one on a new day is allowed');

-- bob -> alice, then bob reads his inbox
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}';
select is(public.send_nudge('00000000-0000-0000-0000-00000000000a', 'clean:0'), true, 'nudges go both ways');
select results_eq(
  $$select from_name, line_key from public.unseen_nudges()$$,
  $$values ('Alice'::text, 'savage:1'::text)$$,
  'receiver sees the sender''s name and line key');
select lives_ok(
  $$update public.nudges set seen_at = now() where to_user = auth.uid()$$, 'receiver marks a nudge seen');
select is_empty($$select * from public.unseen_nudges()$$, 'seen nudges are no longer unseen');
select throws_ok(
  $$update public.nudges set voice_line_key = 'savage:9' where to_user = auth.uid()$$,
  '42501', null, 'receiver may update seen_at only');

-- ---------------------------------------------------------------------------
-- Stranger (carol)
-- ---------------------------------------------------------------------------
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}';
select is_empty($$select * from public.progress$$, 'stranger reads no progress');
select is_empty($$select * from public.crew_stats$$, 'stranger reads no crew_stats');
select is_empty($$select * from public.profiles where user_id <> auth.uid()$$, 'stranger reads no other profiles');
select is_empty($$select * from public.nudges$$, 'stranger reads no nudges');
select is_empty($$select * from public.friendships$$, 'stranger reads no friendships');
select results_eq(
  $$select display_name, is_self from public.crew_board()$$,
  $$values ('Fitmas friend'::text, true)$$,
  'stranger''s board holds only herself');
update public.profiles set display_name = 'Hacked' where user_id = '00000000-0000-0000-0000-00000000000a';
delete from public.friendships;
select results_eq(
  $$select count(*)::int from public.crew_board()$$, $$values (1)$$,
  'stranger''s board did not grow');

-- ---------------------------------------------------------------------------
-- crew_board for alice: time zones, staleness, finished
-- ---------------------------------------------------------------------------
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select is((select display_name from public.crew_board() where is_self), 'Alice',
  'stranger''s rename and delete changed nothing');
select is((select count(*)::int from public.crew_board()), 6, 'alice''s board: herself and five friends');

select is((select today_status from public.crew_board() where display_name = 'Dave'), 'done',
  'crew_board uses each friend''s tz: Auckland friend done on his today');
select is((select today_status from public.crew_board() where display_name = 'Gus'), 'done',
  'crew_board uses each friend''s tz: UTC-12 friend done on his today, though alice''s date differs');

reset role;
-- Same rows read when it is the friend's tomorrow: their stored today_date is now yesterday.
update public.crew_stats set today_date = today_date - 1, last_on_time_date = last_on_time_date - 1
  where user_id in ('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-000000000010');
set local role authenticated;

select results_eq(
  $$select today_status, today_at, current_streak from public.crew_board() where display_name = 'Dave'$$,
  $$values ('not_yet'::text, null::timestamptz, 3)$$,
  'on the friend''s tomorrow: not_yet, no time, streak still counts (yesterday)');
select is((select current_streak from public.crew_board() where display_name = 'Fay'), 0,
  'stale streak shows 0');
select results_eq(
  $$select current_streak, finished from public.crew_board() where display_name = 'Erin'$$,
  $$values (30, true)$$,
  'finished never decays');

-- Removing a friend removes the pair's nudges (alice <-> dave), and only theirs.
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000d","role":"authenticated"}';
select is((select count(*)::int from public.nudges), 1, 'dave sees the nudge from alice while friends');
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
delete from public.friendships where user_b = '00000000-0000-0000-0000-00000000000d';
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000d","role":"authenticated"}';
select is_empty($$select * from public.nudges$$, 'after removal dave reads no nudges from alice');
select is_empty($$select * from public.crew_board() where not is_self$$, 'after removal dave''s board has no alice');
reset role;
select is(
  (select count(*)::int from public.nudges
    where '00000000-0000-0000-0000-00000000000d' in (from_user, to_user)), 0,
  'removing a friendship deletes the pair''s nudges');
select is(
  (select count(*)::int from public.nudges
    where from_user = '00000000-0000-0000-0000-00000000000a' and to_user = '00000000-0000-0000-0000-00000000000b'), 1,
  'other pairs keep their nudges');
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';

-- ---------------------------------------------------------------------------
-- regenerate_invite
-- ---------------------------------------------------------------------------
select isnt(public.regenerate_invite(),
  (select invite_code from codes where user_id = '00000000-0000-0000-0000-00000000000a'),
  'regenerate_invite returns a new code');
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}';
select is(public.accept_invite((select invite_code from codes where user_id = '00000000-0000-0000-0000-00000000000a')),
  false, 'the old invite code stops working');

-- ---------------------------------------------------------------------------
-- delete_my_account (bob)
-- ---------------------------------------------------------------------------
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}';
select lives_ok('select public.delete_my_account()', 'delete_my_account runs');
reset role;
select ok(
  not exists (select 1 from public.friendships where '00000000-0000-0000-0000-00000000000b' in (user_a, user_b))
  and not exists (select 1 from public.nudges where '00000000-0000-0000-0000-00000000000b' in (from_user, to_user))
  and not exists (select 1 from public.progress where user_id = '00000000-0000-0000-0000-00000000000b')
  and not exists (select 1 from public.profiles where user_id = '00000000-0000-0000-0000-00000000000b')
  and not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-00000000000b'),
  'delete_my_account removes friendships, nudges, progress, profile and the auth user');
select ok(exists (select 1 from auth.users where id = '00000000-0000-0000-0000-00000000000a'),
  'other accounts are untouched');

select * from finish();
rollback;
