# Sync and Crew — design

Date: 2026-12-01 · Status: approved by the owner (builder's calls included)

## Intent

Fitmas keeps progress in one browser's localStorage. Lose the phone, clear the browser or
switch to a laptop and the streak is gone unless a backup was exported. The owner wants to
share Fitmas widely (today: the owner, a few friends, and anyone who stumbles on it), and
wants two things a server makes possible:

1. **Sync:** progress follows you across devices.
2. **Crew:** see friends' streaks, inspired by StepUp's invite link and ranked friends card.

Why it matters: the original goal is making Start more likely on a tired Day 17. A friend's
streak sitting next to yours, and a friend able to poke you, pull harder than badges alone.

## Goals

- Optional sign-in: emailed magic link and Google (owner's choice; Apple is not at launch). Without it, Fitmas works exactly as
  today; signing in turns on sync and Crew.
- Sync: the same progress (days, swaps, benchmarks, notes, settings, start date, plan seed)
  on every signed-in device, merged with the app's existing merge rules.
- Offline first: the phone is the source of truth during a workout; sync happens when online.
- Invite link `#join/<code>`: a friend opens it, sees who invited them, can train
  immediately, and is asked to sign in after their first workout to "show up on <name>'s
  board". Signing in makes the two of you friends both ways.
- Crew card on the Today screen: friends ranked by **current streak** (tie-break: days done,
  then name), medals for the top three, each row showing today's status
  (✓ time · in progress · not yet · hasn't started), plus an "Invite friends" row.
- Each friend runs **their own Day 1**; the board compares streaks only.
- With no friends yet, **the Coach** appears as a rival who never misses a day.
- **Nudge:** tap a friend who hasn't trained today to send a one-tap coach-voice poke, shown
  to them in-app on next open. At most one per sender→receiver per day.
- Friends can see only: display name, current streak, best streak, days done, today's status.

## Non-goals

- Groups, shared start dates, group leaderboards (possible later, on top of friends).
- "Run with a friend" (starting a run on a friend's Day 1 with their workouts): discussed
  and deferred by the owner.
- Chat, comments, reactions beyond nudges.
- Push notifications (nudges and reminders are in-app only for now).
- Profile photos (initials only), public profiles, global leaderboards, friend search by name.
- Server-rendered pages. The site stays static on GitHub Pages.
- Anti-cheat. Friends trust each other; numbers are published by the client.

## Anti-goals (failure even if it "works")

- A workout that waits on, or breaks without, the network.
- Forcing sign-up before someone can press Start, including via an invite link.
- Losing or silently overwriting local progress when signing in or syncing.
- A friend (or anyone) able to read benchmarks, notes, swaps, email or settings.
- A fork that breaks because it has no Supabase project.

## Constraints

- Plain HTML/CSS/ES modules, no build step. `supabase-js` is loaded from a pinned CDN URL,
  lazily, only when cloud is configured; if it fails to load, Fitmas runs local-only.
- `program.js` gets `cloud: { url, anonKey }`. The anon key is public by design; security
  comes from row-level security. Missing config turns sign-in, sync and Crew off.
- Tests stay `node --test` for client logic. Database schema and policies live in
  `supabase/migrations/` and are reproducible with the Supabase CLI.
- Supersedes parts of the 2026-11-28 design: "Accounts, servers, cross-device sync, squads
  or social features" are no longer non-goals (groups still are). Update that spec and the
  README ("Where your data lives", forking).
- Free Supabase projects pause after a week idle; the owner accepts extra infra cost and can
  move to a paid plan.

## Approaches considered

1. **Supabase (chosen by the owner):** hosted Postgres with built-in auth (magic link,
   Google) and row-level security; optional realtime. Fastest and safest: no
   hand-written auth. Costs a second platform next to the demos Worker.
2. **Cloudflare Workers + D1:** one platform, cheapest, but we would write sign-in
   (magic links, OAuth) ourselves. Slower and riskier.
3. **Firebase:** built-in offline sync, but a heavy SDK for a no-build site, Google lock-in,
   and its own conflict model competes with Fitmas's tested merge rules. Rejected.

Inspiration: StepUp (personal invite link → accept → mutual friends; ranked friends card
with last-update times and "no update yet"; bots filling an empty list). Fitmas replaces
bots with the Coach and chat with nudges, and ranks streaks instead of steps.

## Design

### 1. Data (Postgres, all tables with row-level security)

- `profiles(user_id pk → auth.users, display_name, invite_code unique, created_at)`.
  `invite_code`: random, ≥ 10 URL-safe chars, regenerable from Settings.
- `progress(user_id pk, state jsonb, updated_at, rev)`: the whole Fitmas state document
  (it is small). Readable and writable only by its owner.
- `crew_stats(user_id pk, current_streak, best_streak, days_done, last_on_time_date,
  today_date, today_status, today_at, tz, updated_at)`: the public summary, written by its
  owner's client after each sync; readable only by its owner. Friends read it through the
  RPC `crew_board()`, which returns per friend only: display name, current streak (after the
  staleness rule), best streak, days done, today's status and its time. Friends never see
  `tz` or raw dates. **(Builder's call.)**
- `friendships(user_a, user_b, created_at)` stored once per pair with `user_a < user_b`;
  either side can read or delete it.
- `nudges(id, from_user, to_user, voice_line_key, created_at, seen_at)`: insert only if the
  two are friends and no nudge from→to exists for the sender's current day; readable by
  sender and receiver; receiver marks seen.
- RPCs (security definer, narrow): `invite_preview(code)` → inviter's display name, current
  streak and days done (no ids); `accept_invite(code)` → creates the friendship (no-op for
  self or existing); `save_progress(state, expected_rev)` → writes only if the stored `rev`
  matches, else returns the stored copy; `delete_my_account()`.

### 2. Sync (`js/cloud.js`, using `mergeStates` from `js/store.js`)

- Triggers: app load, page becoming visible, and after each local save (debounced ~3 s).
- Cycle: pull the server copy → `mergeStates(local, server)` → save locally → push with
  `save_progress(merged, serverRev)`; on a rev conflict, repeat once from the returned copy.
- A dirty flag in localStorage means "local changes not yet pushed"; it survives reloads and
  offline periods.
- `resetAt` already makes reset/import/undo win over older copies, so those propagate.
- First sign-in on a device where both local and server copies have completed days: the
  copy with more completed days keeps its `seed` and `startDate` (so its plan stays stable);
  the other copy's days merge in as completed records. **(Builder's call, proposed.)**
- The running workout (`session`) syncs like the rest, so another device can offer to resume.
- Local progress remembers which account it belongs to (an owner id stored with it). If a
  different account signs in on the device, Fitmas never merges the two: it asks "This
  device has <other name>'s progress" and offers to set it aside (kept locally, restorable)
  and load the new account's progress. Progress with no owner yet (never signed in) merges
  as in the first-sign-in rule. **(Builder's call.)**
- Reset/import/undo across devices: `mergeStates` must make the newest `resetAt` win even
  when the other copy was saved later by an offline device; only days completed after that
  reset survive. Today's rule covers tabs but not this case; fix it with tests.
  **(Builder's call.)**
- After each successful sync, the client writes `crew_stats` from `progress.js`'s `streak()`,
  `completedDays()` and today's status, with its local date and IANA time zone.
- Export/import backups stay as they are.

### 3. Sign-in and account (Settings)

- "Sign in to sync" in Settings: email magic link and Continue with Google.
  On first sign-in, ask for a display name (prefilled from the provider when available).
- Signed in: show name, "Synced just now / waiting for connection", Invite link (copy/share),
  regenerate link, Sign out (keeps this device's progress; option to remove it from the
  device), Delete account (removes all server data after a typed confirmation).
- A short privacy note: what is stored (email, display name, progress) and what friends see.
  It is also a real page (`#privacy`), because Google's consent screen needs a privacy
  policy URL.
- Email links are sent through a custom SMTP provider (e.g. Resend) on a domain the owner
  controls; Supabase's built-in mailer allows too few emails for sharing widely. The README
  setup covers it.

### 4. Invite flow (`#join/<code>`)

- Shows "<Name> invited you to Fitmas · <Name> is on an N-day streak" from `invite_preview`,
  and "I'm in". Unknown or revoked code: friendly page that still offers to start Fitmas.
- "I'm in" stores the code locally and goes to Today; the visitor trains with no account.
  If the device has no progress yet, "I'm in" sets the visitor's `startDate` to today, so
  today is their Day 1 (the owner chose "their own Day 1"). A device with progress keeps
  its start date. Visitors arriving without an invite are unchanged (builder's call).
- After their first completed workout (on the Done screen) the coach asks them to sign in
  "to show up on <Name>'s board". On sign-in, the stored code is accepted automatically.
- Signed-in visitors accept on "I'm in" directly.

### 5. Crew card (Today screen, under the workout card)

- Rows: rank/medal, initials avatar, name ("You" for self), current streak, today's status.
- Finished runs: a friend who has completed every day shows "Finished ✓ 30/30" (with
  `totalDays`) and sorts above everyone still going; finishing never decays to 0. Starting
  a new run (reset) shows the new run's streak; the row also keeps a lifetime best streak,
  so `crew_stats`/`crew_board()` carry `lifetime_best` and a `finished` flag, and the client
  keeps lifetime best across resets (stored outside the per-run `days`).
- Staleness: a friend's published streak counts only if their `last_on_time_date` is their
  today or yesterday (in their `tz`); otherwise it shows 0. Today's status is relative to the
  friend's own day.
- Empty crew: the Coach row ("The Coach · N days · ✓ always", N = the viewer's day number).
- Identity: Supabase links sign-in methods that share a verified email (email link and
  Google with the same address land on one account). Different addresses mean different
  accounts; that
  is accepted for now (no manual account linking). **(Builder's call.)**
- Refresh on open and when the page becomes visible; realtime updates are the builder's call.
- Tap a friend: small sheet with their streak, best, days done, and Nudge (if they haven't
  trained today and no nudge sent today) and Remove friend.
- Signed out: the card shows one line, "Train with friends: sign in and share your link."

### 6. Nudges

- Lines live in `program.js` under each coach voice (`nudge` context, `{name}` placeholder),
  so they match the receiver's chosen voice. The nudge stores a line key, not text.
- Shown to the receiver on next open as a coach line on Today: "Sam says: …", then marked
  seen.

### 7. Forks and config

- No `cloud` in `program.js` → no sign-in, no Crew card, no `#join` route: today's Fitmas.
- README: create a Supabase project, run the migrations, enable email (custom SMTP) and Google
  providers, set the redirect URL to the Pages URL, paste URL + anon key into `program.js`.

### 8. Tests

- Client (`node --test`, Supabase client stubbed): sync cycle (pull/merge/push, rev
  conflict retry, offline dirty flag, first sign-in seed rule), crew ranking and tie-breaks,
  staleness across time zones, Coach row, nudge eligibility, config-absent behaviour.
- Database: policy tests (pgTAP via the Supabase CLI) proving a stranger can read nothing,
  a friend reads only `crew_stats`, and RPCs reject bad codes and duplicate nudges. Run
  locally; CI for them is the builder's call.

## Decided by the owner

- Build it as a backend behind the static site, not server-rendered pages.
- Sync across devices + see friends' streaks; StepUp-style invite link.
- Sign-in optional; prompted after the first workout via an invite.
- Each friend has their own Day 1; compare streaks only.
- Supabase.
- Ship exercise demos first; this project follows.

## Builder's calls (marked as such)

- First-sign-in seed/start-date rule (section 2).
- Debounce timings, realtime vs refresh, CDN for `supabase-js`, pgTAP in CI or not.
- Exact Crew card styling within Fitmas's existing design tokens.
