# Fitmas · The Final Push

A 30-day, 20-minute daily home workout challenge for December, with a blunt,
tough-love coach. Open the site, see today's workout, press Start, get guided.
Thirty doors on a calendar, a streak, ranks, badges, benchmarks and a 10-hour goal
show the days adding up.

Live: **https://shady-c.github.io/fitmas/**

- No accounts needed, no build step. Plain HTML, CSS and ES modules. Sign-in, sync
  and a friends board are optional and only exist once the owner connects a Supabase
  project (see [Sync and friends](#sync-and-friends-optional)).
- Every day is exactly 20 minutes: warm-up, strength (5 patterns x 2 rounds),
  HIIT, mobility. Intensity climbs every five days; days 6, 12, 18 and 24 are light.
- Your plan is randomized once, from a seed stored on your device, and never
  changes on reload. Each strength and HIIT slot can be swapped once per day.

## Run your own copy

1. Fork this repository on GitHub.
2. In your fork, open **Settings → Pages**, set the source to **Deploy from a
   branch**, branch `main`, folder `/ (root)`, and save.
3. After a minute your copy is live at `https://<your-user>.github.io/<repo>/`.

Everything uses relative URLs and hash routes (`#today`, `#calendar`, `#day/8`,
`#progress`, `#settings`, and with sync on `#privacy` and `#join/<code>`), so it works
from any sub-path.

A fork starts fully local: with `cloud` left empty in `js/program.js` there is no
sign-in, no Crew card, no `#join` or `#privacy` route and no network calls. To add
sync and friends, follow [Sync and friends](#sync-and-friends-optional).

To run it locally, serve the folder with any static server, for example:

```sh
python3 -m http.server 8000
# then open http://localhost:8000/
```

## Make it yours: `js/program.js`

All the program data lives in one file you can edit in the GitHub web editor:

- `startDate` — Day 1 (default `2026-12-01`). Users can also change it in Settings.
- `totalDays`, `phaseLength` and `phases` — how long the challenge runs and its phases
  (name, work/rest seconds, allowed exercise tiers). Day N belongs to phase
  `floor((N - 1) / phaseLength)`; days past the last phase stay in the last phase.
- `lightDays` and `light` — which days are light and their intervals (`lightDays: []` for none).
- `exercises` — the pools, each with a pattern, a tier (1–3) and a one-line cue.
- `warmup`, `mobility`, `rounds`, `hiitSlots` — the fixed blocks and how the day is built.
- `benchmarks` and `benchmarkDays` — the optional tests (`benchmarkDays: []` hides them).
- `coach` and `voices` — every coach line, grouped by voice and context, and the names
  Settings shows for each voice.

Day counts, minutes, the hours goal, badge thresholds, the calendar and all dates are worked
out from these values, so a 10-day or 40-day fork needs no other change.

Limits when editing `program.js`:

- Every strength pattern needs at least one exercise, and so does `hiit`. If a pattern has
  nothing in a phase's tiers, the plan uses that pattern's other exercises; two or more per
  tier keep days from repeating. Swaps need at least one spare exercise in the pool, and the
  second HIIT slot needs two.
- Light days use the `gentle` pool; with fewer than two gentle exercises they use tier-1 HIIT.
- A broken program shows a page listing what to fix instead of a blank screen.
- The page title and description in `index.html` are plain text: edit them there.

### The coach voice

There are two voices: `savage` (profane, the default) and `clean` (same bite, no
swearing). Anyone can switch in **Settings → Coach voice**. To change the default
for your fork, set `defaultVoice` in `js/program.js`; to add a voice, add another key
under `coach` (and a name under `voices`), with lines for every context. Lines can use
the placeholders `{day}`, `{total}` (days in the challenge), `{phase}`, `{streak}` (a
number; such lines are only used once the streak is at least 2) and `{left}` (days left
after `{day}`, written out: "1 day", "5 days"; never used when none are left). The line
shown for a given day and screen is picked from your seed, so it stays put instead of
changing on every visit.

## Where your data lives

Progress is stored in your browser's `localStorage` under the key `fitmas.v1`, on
that device. That is all Fitmas does unless you sign in.

**Signing in is optional** (only offered when the site's owner has set up sync). It
copies your progress (days, notes, benchmarks, swaps, settings, start date) to the
owner's Supabase project and keeps every signed-in device in step, using the same merge
rules as two tabs. Your phone stays in charge during a workout; sync catches up when you
are online. Friends you invite see only your display name, streaks, days done and
today's status (with your finish time), never your email, notes, benchmarks, swaps or
settings. The in-app **Privacy** page (`#privacy`) lists exactly what is stored and who
handles it; **Settings → Delete account** removes everything on the server.

Without sync, use **Settings → Export backup** to download
`fitmas-backup.json` and **Import backup** to restore it, for example on a new
phone. Import first shows what the file holds next to what is on the device and only
replaces your progress after **Replace my progress**; the previous progress is kept
(under `fitmas.v1.before-import`) so **Undo import** can put it back, after a second
confirmation, until you finish another workout or export a backup. A file that is not a Fitmas backup is rejected and your current data is kept.
**Reset progress** erases everything after a second confirmation.

Two tabs, or a page restored with the Back button, never overwrite each other: before
every save Fitmas re-reads storage and merges, so a finished day is never lost. Reset
and import are deliberate replacements and win over older copies.

### Keep your progress safe

- **On iPhone, add Fitmas to the Home Screen** (Share, then Add to Home Screen) and open
  it from there. Safari deletes the stored data of a website you have not opened for
  seven days of browsing; a Home Screen app is not subject to that rule.
- **Export a backup once a week.** After three finished workouts, Today and Progress show
  a small reminder when there has been no export for a week ("Not now" hides it for
  three days).

### Sound, silent mode and the screen

The beeps use Web Audio. **An iPhone on silent mode mutes them**, and iPhones cannot
vibrate from a web page, so the player also cues with the screen: the whole card flashes
when a move changes, the timer turns inside out and pulses for the last three seconds,
and a large SWITCH SIDES banner appears halfway through one-sided moves. With reduced
motion turned on, the colours still change but nothing animates.

The player asks the browser to keep the screen awake. Where it cannot (older iOS, some
in-app browsers, battery saver), the player says so once: set Auto-Lock to Never while
you train. Locking the phone or switching apps pauses the workout, and a page that was
frozen or asleep comes back paused rather than skipping ahead.

## Sync and friends (optional)

Sign-in, cross-device sync, invite links and the Crew card on Today run on a
[Supabase](https://supabase.com) project that you, the owner, create. Your friends need
nothing but the link. Below, `<user>/<repo>` is your GitHub Pages path and `<ref>` is the
Supabase project ref (the `<ref>` in `https://<ref>.supabase.co`).

1. **Create a Supabase project** at supabase.com. Free projects pause after a week with
   no activity (sign-in and sync stop until you restore it); a paid plan avoids that.
2. **Apply the schema** (tables, row-level security, functions) from
   `supabase/migrations/`, using the Supabase CLI through `npx`:

   ```sh
   npx supabase login
   npx supabase link --project-ref <ref>
   npx supabase db push
   ```

   Optional, to run the database policy tests (pgTAP, in `supabase/tests/`) locally;
   needs Docker:

   ```sh
   npx supabase start
   npx supabase test db
   ```

3. **Auth → URL Configuration:** set **Site URL** to `https://<user>.github.io/<repo>/`
   and add to **Redirect URLs** both `https://<user>.github.io/<repo>/` and
   `https://<user>.github.io/<repo>/**` (sign-in links can come back to `#join/<code>`).
   For local testing also add `http://localhost:8000/` and `http://localhost:8000/**`.
4. **Email sign-in:** in **Auth → Providers**, keep **Email** enabled. Supabase's
   built-in mailer sends only a handful of emails an hour, so set up custom SMTP, for
   example with [Resend](https://resend.com):
   - In Resend, add a sending domain you control and add its DNS records (SPF and
     DKIM) until it shows as verified; then create an API key.
   - In Supabase, **Auth → Emails → SMTP Settings**: enable custom SMTP with host
     `smtp.resend.com`, port `465` (or `587`), username `resend`, password = the
     Resend API key, and a sender address on the verified domain (for example
     `fitmas@your-domain.com`).
   - Then raise the email limit in **Auth → Rate Limits**.
   - In **Auth → Emails → Templates**, edit **both** the **Confirm signup** and the
     **Magic Link** templates so each carries the link and the 6-digit code. Supabase
     sends Confirm signup to an address that has never signed in before, and Magic
     Link after that, so both need the code. People who open the link in a different
     browser (Gmail's in-app browser, for one) type the code into Fitmas instead. Use
     the same body for both, for example:

     ```html
     <h2>Sign in to Fitmas</h2>
     <p><a href="{{ .ConfirmationURL }}">Tap here to sign in</a></p>
     <p>Or type this code in Fitmas: <b>{{ .Token }}</b></p>
     <p>If you did not ask for this, ignore this email.</p>
     ```

5. **Google sign-in:** in the [Google Cloud console](https://console.cloud.google.com):
   - **OAuth consent screen:** app name, support email, authorised domain
     `<user>.github.io`, privacy policy URL `https://<user>.github.io/<repo>/#privacy`.
   - **Credentials → Create OAuth client ID → Web application:** authorised JavaScript
     origin `https://<user>.github.io`, authorised redirect URI
     `https://<ref>.supabase.co/auth/v1/callback`.
   - Paste the client ID and client secret into Supabase **Auth → Providers → Google**
     and enable it.
6. **Connect the site:** from Supabase **Project Settings → API**, copy the Project URL
   and the `anon` (public) key into `js/program.js`:

   ```js
   cloud: { url: 'https://<ref>.supabase.co', anonKey: '<anon key>' },
   ```

   The anon key is public by design: it ships to every browser, and the row-level
   security policies decide what each signed-in person may read or write. **Never put
   the `service_role` key** in `program.js` or anywhere in the repository.
7. **Commit and push**, wait for Pages to deploy, then check: sign in by email (link and
   code) and with Google in **Settings → Sync and friends**, copy your invite link and
   open it in another browser, sign in there as a second person, and see each other on
   the Crew card on Today.

Leaving `cloud: { url: '', anonKey: '' }` keeps Fitmas fully local: no sign-in, no Crew
card, no `#join` or `#privacy` route, and no network calls.

## Checking a specific date

Add `?debug&date=YYYY-MM-DD` before the hash to pretend it is another day, for
example:

```
http://localhost:8000/?debug&date=2026-12-08#today
http://localhost:8000/?debug&date=2027-01-02#calendar
```

With `?debug`, the browser console also gets `window.__fitmas` with the live
`state` and `setNow('2026-12-15')`. Without `?debug`, nothing is exposed. Note that
debug mode still reads and writes your real saved progress.

## Tests

The pure logic (plan building, progress, storage and tab merging, the workout engine)
and the screen templates are tested with Node's built-in runner, including a set of
smaller and differently shaped fork programs. Node 22 or newer, no install needed:

```sh
npm test        # or: node --test
```

GitHub Actions runs the same tests on every push and pull request.

The database policies have their own pgTAP tests in `supabase/tests/`, run with the
Supabase CLI (see [Sync and friends](#sync-and-friends-optional)).

## Files

```
index.html            app shell
css/tokens.css        colours, fonts, spacing
css/styles.css        all styles, mobile first
js/program.js         the editable program
js/plan.js            seeded plan builder, swaps, timeline, program checks
js/progress.js        day status, streak, ranks, badges, totals, start-date rule
js/store.js           localStorage, migrate, export/import, tab merge, backup reminder
js/player.js          workout engine (timer), audio, vibration, wake lock, start/resume rules
js/views.js           screen templates (pure functions returning HTML)
js/views-session.js   player, result and story card templates
js/story.js           story card drawing (canvas)
js/app.js             routing, events, state, saving
js/sync.js            sync rules (pull, merge, push), pure
js/crew.js            Crew rules (published stats, ranking, nudges), pure; streak staleness is applied in SQL (crew_board, invite_preview)
js/cloud.js           optional sign-in, sync and Crew calls (Supabase, loaded lazily)
assets/               artwork
tests/                node --test suites (tests/fork-stubs.js: sample fork programs)
supabase/             database schema (migrations/) and policy tests (tests/)
```

## Licence

MIT. See [LICENSE](LICENSE).
