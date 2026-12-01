# Sync and Crew Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Optional sign-in (email link, Google) that syncs Fitmas progress across devices and shows a Crew card of friends' streaks, with invite links and nudges.

**Architecture:** The site stays static. A Supabase project (Postgres + Auth + row-level security + a few SQL RPCs) sits behind it. Pure logic lives in small modules tested with `node --test` (`js/sync.js`, `js/crew.js`); `js/cloud.js` wraps the Supabase client and is tested with a stub client; views render from plain data.

**Tech Stack:** Plain ES modules, `@supabase/supabase-js` v2 loaded lazily from a pinned jsDelivr `+esm` URL, Postgres SQL migrations, pgTAP via the Supabase CLI.

**Spec:** `docs/superpowers/specs/2026-12-01-sync-and-crew-design.md`

## Global Constraints

- No build step, no npm dependencies in the site. `supabase-js` is imported only when `PROGRAM.cloud.url` and `PROGRAM.cloud.anonKey` are non-empty strings; an import failure means local-only, silently.
- `PROGRAM.cloud` absent or empty → no sign-in, no Crew card, no `#join` / `#privacy` routes; every existing test passes unchanged.
- Never block or break a workout on the network. Nothing in the player awaits cloud calls.
- Never merge one account's progress into another's.
- Friends see only: display name, current streak, best streak, lifetime best, days done, total days, finished, today's status and its time. Never email, `tz`, raw dates, benchmarks, notes, swaps, settings.
- All user-supplied text (display names) goes through `esc()`; display names are trimmed and capped at 30 characters (client and SQL `check`).
- The challenge is live: `fitmas.v1` keeps loading for every existing user. New state fields get defaults in `migrate()`.
- Start from the latest `main`. The exercise-demos feature is being built in parallel on `claude/exercise-demos`; if it has merged, rebase onto it. Expect overlap in `js/program.js`, `js/views.js`, `js/app.js`, `css/styles.css`; keep both features.
- Commits end with the session's attribution lines. Work on branch `claude/keen-babbage-u3x5t0` (where this plan lives); push with `git push -u origin claude/keen-babbage-u3x5t0`. Do not push to main or open a pull request.

## Review Focus

1. **Magic link opened in a different browser** (e.g. Gmail's in-app browser): the pending invite code must survive, so `redirectTo` carries it as `#join/<code>`; sign-in completes there and the invite is accepted. → Task 7 test `redirect keeps the invite code`.
2. **Two devices saving the same day at once:** the rev conflict retry must end with both days present and no duplicate. → Task 4 test `conflict retry keeps both devices' days`.
3. **Friends near midnight in other time zones:** today's status and staleness use the friend's own zone. → Task 3 pgTAP `crew_board uses each friend's tz`.
4. **Hostile or huge display names** (`<img onerror>`, 300 chars, emoji): escaped and capped. → Task 8 test `crew card escapes and caps names`; Task 3 check constraint.
5. **Supabase unreachable / CDN blocked mid-session:** status shows "waiting for connection", the dirty flag stays set, nothing throws into the UI. → Task 5 test `client load failure leaves Fitmas local-only`.

---

### Task 1: Program config, nudge lines, lifetime best and cross-device reset

**Files:**
- Modify: `js/program.js` (add `cloud`, coach `nudge` lines for `savage` and `clean`)
- Modify: `js/plan.js:67-82` (`validateProgram`)
- Modify: `js/store.js` (`defaultState`, `migrate`, `mergeStates`, new `resetState`)
- Modify: `js/app.js:830-831` (reset uses `resetState`)
- Test: `tests/store-merge.test.js`, `tests/store.test.js`, `tests/plan.test.js`

**Interfaces:**
- Produces: `PROGRAM.cloud = { url: '', anonKey: '' }`; `PROGRAM.coach.<voice>.nudge: string[]` (placeholder `{name}`); state field `lifetimeBest: number` (default 0); `resetState(program, prev, now: Date) -> state` with a new seed, `lifetimeBest = max(prev.lifetimeBest, streak(program, prev, now).best)`, and `cloudOwner` carried over.
- Produces: state field `cloudOwner: string|null` (default null), the Supabase user id the progress belongs to.

- [ ] **Step 1: Write failing tests**
  - `tests/store-merge.test.js` `reset wins over a later save from an offline device`: A has days 1–5; B = reset copy (`resetAt` T, days {}); then A saves at T+1h without having seen B (its `resetAt` null). `mergeStates(A', B)` and `mergeStates(B, A')` both have no days 1–5; a day A completed after T survives.
  - `tests/store.test.js` `resetState keeps lifetime best and owner`: prev with an on-time run of 6 and `lifetimeBest: 4`, `cloudOwner: 'u1'` → result `days` empty, `lifetimeBest === 6`, `cloudOwner === 'u1'`, `seed !== prev.seed`.
  - `tests/store.test.js` `migrate defaults lifetimeBest and cloudOwner`: old state without them → `0` and `null`; a non-number `lifetimeBest` → `0`.
  - `tests/plan.test.js` `validateProgram flags a malformed cloud block`: `cloud: { url: 5 }` → one message naming `cloud.url`; `cloud` absent → no message.
- [ ] **Step 2: Run** `node --test` — the four new tests FAIL.
- [ ] **Step 3: Implement.** In `mergeStates`, treat a copy whose stamps are later than the other's `resetAt` but whose own `resetAt` is older than that reset as pre-reset for days completed before the reset (use `withLaterDays`). Add `resetState` next to `defaultState`; `app.js` `'reset-confirm'` calls `replaceState(resetState(PROGRAM, state, now()))`. Add 3+ nudge lines per voice, matching each voice's tone (savage profane, clean not).
- [ ] **Step 4: Run** `node --test` — all PASS (existing tests included).
- [ ] **Step 5: Commit** `feat: cloud config, nudge lines, lifetime best, cross-device reset`

### Task 2: Pure sync rules (`js/sync.js`)

**Files:**
- Create: `js/sync.js`
- Test: `tests/sync.test.js`

**Interfaces:**
- Consumes: `mergeStates`, `migrate` from `js/store.js`; `completedDays` from `js/progress.js`.
- Produces:
  - `ownerCheck(local: state, userId: string) -> 'same'|'unowned'|'other'`
  - `firstMerge(program, local: state, server: state|null) -> state` — if `server` is null → local; else the copy with more completed days keeps `seed` and `startDate` (tie: server), the other's days merge in via `mergeStates`.
  - `async syncOnce({ program, local, pull, push, first }) -> { state, rev }` where `pull: () => Promise<{ state, rev }|null>` and `push: (state, expectedRev) => Promise<{ ok: true, rev } | { ok: false, state, rev }>`. Merges (`firstMerge` when `first`, else `mergeStates`), pushes, on `ok:false` merges the returned copy and pushes once more; a second refusal throws `SyncConflict`.
  - `class SyncConflict extends Error`.

- [ ] **Step 1: Write failing tests** in `tests/sync.test.js`: `ownerCheck` three cases; `firstMerge keeps the seed of the copy with more days` (local 3 days seed 1, server 5 days seed 2 → seed 2, all 8 distinct days present); `firstMerge tie keeps the server seed`; `syncOnce pushes the merged state with the pulled rev`; `conflict retry keeps both devices' days` (first push refused with a copy containing day 7 → second push contains local day 6 and day 7); `two refusals throw SyncConflict`; `null pull pushes local with rev null`.
- [ ] **Step 2: Run** `node --test tests/sync.test.js` — FAIL (module missing).
- [ ] **Step 3: Implement** the three functions; no I/O in this module.
- [ ] **Step 4: Run** `node --test` — PASS.
- [ ] **Step 5: Commit** `feat: pure sync rules`

### Task 3: Database schema, policies and RPCs

**Files:**
- Create: `supabase/config.toml` (from `supabase init`), `supabase/migrations/20261201000000_sync_and_crew.sql`, `supabase/tests/crew.test.sql`

**Interfaces (SQL, all `security definer` RPCs set `search_path = public`):**
- Tables exactly as the spec §1, plus: `profiles.display_name text check (char_length(btrim(display_name)) between 1 and 30)`; `progress.rev text`; `crew_stats` adds `lifetime_best int, total_days int, finished boolean`.
- RLS: `progress`, `crew_stats` — owner only (all operations). `profiles` — owner read/write; no one else reads it directly. `friendships` — read/delete if `auth.uid()` is either side; no direct insert. `nudges` — sender and receiver read; receiver may update `seen_at` only; no direct insert.
- `invite_preview(code text) -> table(display_name text, current_streak int, days_done int)` (no ids; staleness applied).
- `accept_invite(code text) -> boolean` (true when a friendship now exists; false for unknown code or self).
- `save_progress(state jsonb, expected_rev text) -> table(ok boolean, rev text, state jsonb)`: writes with a new random `rev` only if the stored rev equals `expected_rev` (or no row and `expected_rev` is null); otherwise returns `ok=false` with the stored row.
- `crew_board() -> table(user_id uuid, display_name text, current_streak int, best_streak int, lifetime_best int, days_done int, total_days int, finished boolean, today_status text, today_at timestamptz, is_self boolean)` for the caller and their friends. Staleness: `current_streak` is 0 unless `finished` or `last_on_time_date >= ((now() at time zone tz)::date - 1)`; `today_status` becomes `'not_yet'` when `today_date <> (now() at time zone tz)::date` and it was `'done'` or `'in_progress'`.
- `send_nudge(to_user uuid, line_key text) -> boolean`: only friends; at most one per sender→receiver per sender's local date (sender's `crew_stats.tz`, UTC if none).
- `regenerate_invite() -> text`; `delete_my_account() -> void` (deletes all the caller's rows and the auth user).
- Trigger on `auth.users` insert creates `profiles` with a random 12-char URL-safe `invite_code` and `display_name` from `raw_user_meta_data->>'full_name'` or `'Fitmas friend'`.

- [ ] **Step 1: Write pgTAP tests** in `supabase/tests/crew.test.sql`: `stranger reads no progress, crew_stats, profiles or nudges`; `friend sees only crew_board columns`; `accept_invite is idempotent and refuses self`; `save_progress refuses a stale rev and returns the stored copy`; `second nudge on the same sender day is refused`; `crew_board uses each friend's tz` (friend in `Pacific/Auckland` with today_date = their today shows `done`; same row read when it is their tomorrow shows `not_yet`); `stale streak shows 0, finished never decays`; `display name over 30 chars is rejected`; `delete_my_account removes friendships and nudges`.
- [ ] **Step 2: Run** `supabase start && supabase test db` — FAIL (no schema). If Docker is unavailable in your environment, say so in your report and continue; the owner runs this step.
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run** `supabase db reset && supabase test db` — all PASS (or reported as not runnable).
- [ ] **Step 5: Commit** `feat: Supabase schema, policies and RPCs for sync and Crew`

### Task 4: Crew stats and board rules (`js/crew.js`)

**Files:**
- Create: `js/crew.js`
- Test: `tests/crew.test.js`

**Interfaces:**
- Consumes: `streak`, `completedDays`, `dayNumber`, `startDateOf`, `toISODate` from `js/progress.js`; `sessionStarted(session)` from `js/player.js`.
- Produces:
  - `crewStats(program, state, now: Date, tz: string) -> { current_streak, best_streak, lifetime_best, days_done, total_days, finished, last_on_time_date, today_date, today_status, today_at, tz }` — `today_status` ∈ `'done'|'in_progress'|'not_yet'|'not_started'` (`not_started` when day number < 1 or no completed days and no started session); `finished` when every day 1..totalDays is completed; `lifetime_best = max(state.lifetimeBest, best)`.
  - `rankCrew(rows) -> rows` sorted: finished first, then `current_streak` desc, `days_done` desc, `display_name` asc (locale compare); adds `rank` (1-based) and `medal` (`'gold'|'silver'|'bronze'|null` for ranks 1–3).
  - `coachRow(program, state, now) -> row` with `display_name: 'The Coach'`, `current_streak = max(0, min(dayNumber, totalDays))`, `today_status: 'done'`, `is_coach: true`.
  - `canNudge(row, nudgedToday: Set<string>) -> boolean` — not self, not coach, `today_status` is `'not_yet'`, not already nudged.

- [ ] **Step 1: Write failing tests**: stats for fresh, mid-run, today done, session in progress, before Day 1, finished (30/30 incl. late days), lifetime best after reset; ranking ties (`finished above a longer streak`, `days_done breaks a streak tie`, `names break the rest`); medals only for top 3; `coachRow` before Day 1 is 0 and after the run is `totalDays`; `canNudge` cases.
- [ ] **Step 2: Run** `node --test tests/crew.test.js` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test` — PASS.
- [ ] **Step 5: Commit** `feat: crew stats and board rules`

### Task 5: Cloud client (`js/cloud.js`) and app wiring

**Files:**
- Create: `js/cloud.js`
- Modify: `js/app.js` (create the cloud after state loads; sync triggers; `ui.cloud` snapshot for views)
- Test: `tests/cloud.test.js` (stub Supabase client: an object with `auth` and `rpc`/`from` methods returning canned results)

**Interfaces:**
- Consumes: `syncOnce`, `ownerCheck`, `SyncConflict` (Task 2); `crewStats` (Task 4); `PROGRAM.cloud` (Task 1); RPC names from Task 3.
- Produces `createCloud({ program, getState, setState, storage, now, tz, loadClient }) -> cloud` where `loadClient: (url, key) => Promise<SupabaseClient>` (default: dynamic import of the pinned `+esm` URL), and `cloud` has:
  - `status() -> { mode: 'off'|'signed-out'|'synced'|'pending'|'offline'|'owner-mismatch', at: string|null, user: { id, email, name }|null }`
  - `onChange(fn)`; `syncNow() -> Promise<void>`; `markDirty()`
  - `signInEmail(email, redirectHash)`, `signInGoogle(redirectHash)`, `signOut({ forget: boolean })`, `deleteAccount()`, `setDisplayName(name)`
  - `resolveOwnerMismatch('set-aside')` — stores local progress under `fitmas.v1.set-aside.<oldOwner>` and loads the account's server copy (fresh default if none).
  - `inviteLink() -> string`, `regenerateInvite()`, `invitePreview(code)`, `acceptInvite(code)`, `rememberInvite(code)`, `pendingInvite() -> string|null`
  - `board() -> Promise<rows>` (from `crew_board`, passed through `rankCrew`), `nudge(userId, lineKey)`, `removeFriend(userId)`, `unseenNudges() -> Promise<[{ id, from_name, line_key }]>`, `markNudgesSeen(ids)`
- Local key `fitmas.cloud.v1`: `{ rev, dirty, lastSyncAt, pendingInvite }`.
- App wiring: after `persist()` call `cloud.markDirty()` and debounce `syncNow()` by 3 s; `syncNow()` on load, on `visibilitychange` to visible, and on `online`. After each successful sync, upsert `crew_stats` from `crewStats(PROGRAM, state, now(), tz)`. Never during a running player segment: defer until the player is paused, done, or left (the player keeps working on local state).

- [ ] **Step 1: Write failing tests**: `config absent → mode off and no client load`; `client load failure leaves Fitmas local-only` (loadClient rejects → mode `offline`, shown as "Waiting for connection", no throw, dirty kept, retried on the next trigger); `signed-in sync pulls, merges, pushes, writes crew_stats`; `offline sync keeps dirty and mode offline`; `first sign-in on unowned progress uses firstMerge and sets cloudOwner`; `other owner → owner-mismatch, nothing pushed`; `set-aside stores old progress and loads server copy`; `signOut({forget:false}) keeps fitmas.v1`, `signOut({forget:true}) clears it`; `pending invite accepted on sign-in then cleared`.
- [ ] **Step 2: Run** `node --test tests/cloud.test.js` — FAIL.
- [ ] **Step 3: Implement `js/cloud.js` and the app wiring.**
- [ ] **Step 4: Run** `node --test` — PASS; serve with `python3 -m http.server` and confirm in Playwright that with `cloud` empty the app behaves as before (no network requests to supabase/jsdelivr).
- [ ] **Step 5: Commit** `feat: cloud client with sync and app wiring`

### Task 6: Sign-in, account settings and privacy page

**Files:**
- Modify: `js/views.js` (`settings`: new "Sync and friends" section; new `privacy(ctx)`), `js/app.js` (actions, `privacy` route when cloud is configured), `css/styles.css`
- Test: `tests/views.test.js`

**Interfaces:**
- Consumes: `ctx.ui.cloud` = `cloud.status()` plus `{ inviteLink }`; cloud methods from Task 5.
- Produces: `data-act` values `cloud-email` (form with `name="email"`), `cloud-google`, `cloud-name` (form, `name="displayName"`), `cloud-copy-invite`, `cloud-regen-invite`, `cloud-signout`, `cloud-signout-forget`, `cloud-delete-arm`, `cloud-delete-confirm` (typed `DELETE`), `cloud-set-aside`.

- [ ] **Step 1: Write failing tests**: settings renders the signed-out panel (email form + Google button + one-line explanation) when cloud is configured and nothing when it is not; signed-in panel shows name, "Synced just now"/"Waiting for connection", invite link, sign out, delete; owner-mismatch panel names the other account and offers set-aside; first sign-in with no display name shows the name form; `#privacy` lists what is stored (email, display name, progress) and what friends see; all routes still pass the existing "every view renders cleanly" sweep with cloud on and off.
- [ ] **Step 2: Run** `node --test tests/views.test.js` — FAIL.
- [ ] **Step 3: Implement**, matching existing `.setting` sections and button classes. Email form shows "Check your email for a sign-in link." after sending.
- [ ] **Step 4: Run** `node --test` — PASS.
- [ ] **Step 5: Commit** `feat: sign-in, account settings and privacy page`

### Task 7: Invite flow (`#join/<code>`)

**Files:**
- Modify: `js/app.js` (`join` route when cloud configured), `js/views.js` (`join(ctx)`), `js/views-session.js` (`done`: sign-in prompt), `css/styles.css`
- Test: `tests/views.test.js`, `tests/cloud.test.js`

**Interfaces:**
- Consumes: `invitePreview`, `acceptInvite`, `rememberInvite`, `pendingInvite`, `signInEmail(email, redirectHash)` (Task 5).
- Produces: `data-act="join-in"`; `ctx.ui.invite = { code, name, streak, daysDone } | { code, unknown: true }`.

- [ ] **Step 1: Write failing tests**: join page shows "<Name> invited you to Fitmas" and the streak; unknown code shows a friendly page with Start; `join-in` on a device with no progress sets `startDate` to today's local date and remembers the code; on a device with progress it keeps `startDate`; signed-in `join-in` calls `acceptInvite` directly; Done screen shows the "show up on <Name>'s board" sign-in prompt only when a pending invite exists and the user is signed out; `redirect keeps the invite code` (`signInEmail` called with `#join/<code>` while a code is pending).
- [ ] **Step 2: Run** `node --test` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test` — PASS.
- [ ] **Step 5: Commit** `feat: invite links`

### Task 8: Crew card, friend sheet and nudges

**Files:**
- Modify: `js/views.js` (`crewCard(ctx)` rendered in `todayOpen`, `todayDone`, `preStart`, `over`; friend sheet), `js/app.js` (load board on Today render and on visible; actions), `js/program.js` (nothing new: uses Task 1 lines), `css/styles.css`
- Test: `tests/views.test.js`

**Interfaces:**
- Consumes: `ctx.ui.crew = { rows, nudgedToday: string[], nudges: [{ id, from_name, line_key }] } | null`; `rankCrew`, `coachRow`, `canNudge` (Task 4); `board`, `nudge`, `removeFriend`, `unseenNudges`, `markNudgesSeen` (Task 5).
- Produces: `data-act` values `crew-open` (`data-user`), `crew-nudge`, `crew-remove-arm`, `crew-remove-confirm`, `crew-invite`.

- [ ] **Step 1: Write failing tests**: card lists rows in rank order with medals, "You" for self, status text `✓ 7:02 AM` / `in progress` / `not yet` / `hasn't started`, finished rows `Finished ✓ 30/30` (uses `totalDays`); with no friends shows the Coach row and Invite; signed out shows the one-line invitation; `crew card escapes and caps names`; friend sheet shows Nudge only when `canNudge`; an unseen nudge renders on Today as a coach line `<from_name> says: <line with {name} = viewer's name>` in the viewer's voice; card absent when cloud is off.
- [ ] **Step 2: Run** `node --test` — FAIL.
- [ ] **Step 3: Implement.** Times shown in the viewer's locale; nudge line chosen by `line_key` = `<voice>:<index>` from the sender's pick, rendered with the receiver's voice at the same index modulo length.
- [ ] **Step 4: Run** `node --test` — PASS. Visual check with Playwright at 390×844 and 1280×800 with stubbed board data (6 rows incl. a long name), screenshots to the scratchpad.
- [ ] **Step 5: Commit** `feat: Crew card, friend sheet and nudges`

### Task 9: Setup docs, spec updates and end-to-end check

**Files:**
- Modify: `README.md` ("Where your data lives", new "Sync and friends (optional)" setup, forking), `docs/superpowers/specs/2026-11-28-fitmas-design.md` (non-goals now superseded: point to the new spec)

- [ ] **Step 1: Write README setup**: create a Supabase project; `supabase link` + `supabase db push`; Auth → URL configuration: site URL and redirect `https://<user>.github.io/<repo>/`; Email provider with custom SMTP (Resend: domain verification, SMTP host/user/key); Google provider (Google Cloud OAuth client, consent screen with the `#privacy` URL, authorised redirect = Supabase callback URL); paste project URL + anon key into `PROGRAM.cloud`; free-plan pause note.
- [ ] **Step 2: End-to-end** (needs the owner's Supabase project; if unavailable, write it as the owner's checklist in your report): two browsers, two accounts → invite → accept → both on each other's board → finish a workout on A → B sees ✓ after refresh → nudge → A sees it → sign out/forget → delete account removes A from B's board.
- [ ] **Step 3: Run** `node --test` — PASS.
- [ ] **Step 4: Commit** `docs: sync and Crew setup and spec updates`
