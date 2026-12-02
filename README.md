# Fitmas · The Final Push

A 30-day, 20-minute daily home workout challenge for December, with a blunt,
tough-love coach. Open the site, see today's workout, press Start, get guided.
Thirty doors on a calendar, a streak, ranks, badges, benchmarks and a 10-hour goal
show the days adding up.

Live: **https://shady-c.github.io/fitmas/**

- No accounts, no keys in the site, no build step. Plain HTML, CSS and ES modules.
- Optional exercise demos: a looping clip in the player and a "How to" sheet for every move,
  from [exerciseapi.dev](https://exerciseapi.dev), through a small Cloudflare Worker that holds
  the API key. Off until a Worker is deployed (see [Exercise demos](#exercise-demos)).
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
`#progress`, `#settings`), so it works from any sub-path.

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
- `demos.endpoint`, and `demo` / `demoNote` on moves — exercise demos (see below).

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
that one device only. Use **Settings → Export backup** to download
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

Keys in the player: Space pauses and resumes, → skips, ← goes back, Esc cancels the quit question.

## Exercise demos

Every move can show how it is done, using data and clips from
[exerciseapi.dev](https://exerciseapi.dev):

- **In the player**, the current move's clip loops under its name (at rest, the next move's
  clip sits under the next move's name). It plays only while the workout runs, never restarts on the timer's
  tick, and shrinks or steps aside on short screens so the timer keeps its size (then a **How to**
  button at the end of the move's cue opens the sheet instead). With reduced
  motion or Data Saver on, it shows the first frame and a Play button instead of autoplaying.
- **"How to" sheet**: tap a move's name in the run sheet, or **How to** on the player's clip, for
  the clip, the muscles worked, an overview, numbered steps, tips, common mistakes, safety notes
  and the Fitmas cue. Opening it from the player pauses the workout; close it and press Resume.
- Every move always shows something: the clip if there is one, else the API's steps, else the
  Fitmas cue. With no network, a rate limit or the Worker down, moves simply show less.
- Today's demos are fetched, and their clips warmed, when Today (or a day page) opens, so the
  network matters before the workout, not mid-set.

### How it works

- Each move in `js/program.js` names its exerciseapi.dev exercise by hand, e.g.
  `demo: 'Glute_Bridge'`, plus an optional one-line `demoNote` when the Fitmas version differs
  from the demo (backpack, slower tempo, from the knees...). 88 of the 101 moves have one; the
  rest show their cue only. `node tools/check-demos.mjs` checks the mapping against the API.
- The site never sees the API key. It asks a Cloudflare Worker (`worker/`) for
  `GET /exercises/:id`; the Worker adds the key and forwards the request. It only serves the
  ids listed in `worker/index.js`, only to the origins you allow, with a per-IP rate limit, and
  caches nothing (each device keeps its own copy).
- `demos.endpoint` in `js/program.js` is the Worker's URL. **Empty means off**: every screen
  looks exactly as it did before demos existed.
- Demo data is cached per device for 24 hours under its own `localStorage` key,
  `fitmas.demos.v1`. It is never part of your progress (`fitmas.v1`) or of backups.

### Deploy the Worker and switch demos on

You need a free Cloudflare account, an exerciseapi.dev API key, and Node 22 or newer.

1. In a terminal, go to the Worker's folder:
   ```sh
   cd worker
   ```
2. Check `ALLOWED_ORIGINS` in `worker/wrangler.toml`. It ships as
   `https://shady-c.github.io,http://localhost:*` (the live site plus any localhost port for
   testing). A fork changes the first entry to its own `https://<user>.github.io`. The origin is
   scheme and host only, no path.
3. Log in to Cloudflare (opens a browser):
   ```sh
   npx wrangler login
   ```
4. Store the API key as a secret (paste it when asked; it is never written to a file):
   ```sh
   npx wrangler secret put EXERCISEAPI_KEY
   ```
   The first time, wrangler may offer to create the Worker `fitmas-demos`; say yes.
5. Deploy:
   ```sh
   npx wrangler deploy
   ```
   It prints the Worker's URL, like `https://fitmas-demos.<your-subdomain>.workers.dev`.
   `wrangler.toml` includes the per-IP rate limit (`[[ratelimits]]`, 60 requests a minute). If
   your wrangler version rejects that block, update wrangler (`npx wrangler@latest deploy`); as a
   last resort you can delete the block, and the Worker runs without the per-IP limit.
6. Check it (replace the URL):
   ```sh
   curl -H "Origin: https://shady-c.github.io" https://fitmas-demos.<your-subdomain>.workers.dev/exercises/Glute_Bridge
   # -> JSON with "name": "Glute Bridge"
   curl -i https://fitmas-demos.<your-subdomain>.workers.dev/exercises/Glute_Bridge
   # -> 403 (no Origin): the Worker is not an open proxy
   ```
7. Switch the feature on: in `js/program.js`, set
   ```js
   demos: { endpoint: 'https://fitmas-demos.<your-subdomain>.workers.dev' },
   ```
   then commit and push to `main`. GitHub Pages redeploys in a minute or two.

To switch demos off again, set `endpoint: ''`. To rotate the key, run step 4 again (no redeploy
needed). To change a move's demo, edit its `demo` in `js/program.js`, add any new id to
`ALLOWLIST` in `worker/index.js` (the tests fail until you do), run
`EXERCISEAPI_KEY=... node tools/check-demos.mjs`, then `npx wrangler deploy` again.

**Forks:** a copy that keeps someone else's endpoint gets refused by their Worker (wrong
origin) and quietly shows cues only, with a note in the browser console. Either set
`demos.endpoint` to `''`, or deploy your own Worker with your origin in `ALLOWED_ORIGINS`.

### Try it locally first

```sh
EXERCISEAPI_KEY=exlib_... node tools/dev-worker.mjs   # the Worker's code on http://localhost:8787
python3 -m http.server 8000                           # in another terminal
```

Then set `demos: { endpoint: 'http://localhost:8787' }` in `js/program.js` (do not commit that)
and open `http://localhost:8000/`.

Exercise info and clips come from exerciseapi.dev; the "How to" sheet credits them.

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

The pure logic (plan building, progress, storage and tab merging, the workout engine),
the screen templates, the demos cache and the demos Worker are tested with Node's built-in
runner, including a set of smaller and differently shaped fork programs. The demo tests use
real exerciseapi.dev responses saved in `tests/fixtures/` and make no network calls. Node 22 or
newer, no install needed:

```sh
npm test        # or: node --test
```

GitHub Actions runs the same tests on every push and pull request.

### Layout checks in a real browser (for people changing the UI)

`tools/ui-check.mjs` opens the app in headless Chromium and asserts layout geometry that the Node
tests cannot see: no sideways scrolling, a player that never scrolls, tap-target sizes and so on.
It needs [Playwright](https://playwright.dev) with Chromium installed outside this repo (it is not
a dependency and is not part of `npm test`; CI does not run it). It serves the repo from a local
port and uses no network. Run `node tools/ui-check.mjs` (exit 0 = pass, 1 = a check failed, 2 = it
could not start), `--only a,b` for named checks, and `--shots <dir>` to also save screenshots of
every screen, the player and the How to sheet. Add a check with `check(...)` in that file.

## Design system

- **Tokens** (`css/tokens.css`): colours, the display and body faces, a spacing scale
  (`--space-1` to `--space-12`), an eight-step type scale (`--t-hero` down to `--t-micro`, nothing
  under 11px), border widths (`--bw-hair`, `--bw`, `--bw-strong`), three radii and the focus ring
  width. Screens use these; they do not invent sizes or colours.
- **Shared pieces** (`css/ui.css` and `js/views-ui.js`): `chip`, `card` (with `card-note` and the
  one-line `card-note-row`), `lrow` (the list row), `avatar`, `status` and `sheet` (the bottom
  sheet / dialog). Screens place them and do not restyle them. On pine surfaces, `avatar(name, { pine: true })`
  gives a pine-soft disc with cream initials and a `status` line inside `.card-pine` or `.dark` turns
  cream with a lime "done" dot; both are ready for Crew and not rendered anywhere yet. Drawn icons and
  the tree mark are in `js/icons.js`.
- **Two guards.** `tests/css-budget.test.js` (part of `npm test`) fails when the stylesheets drift:
  off-scale font sizes, new colours, borders or radii outside the tokens, box shadows.
  `tools/ui-check.mjs` (a real browser, see above) checks layout, 44px tap targets and focus rings
  on pine and lime surfaces.

## Files

```
index.html            app shell
css/tokens.css        design tokens: colours, fonts, type scale, borders, radii, spacing
css/ui.css            shared pieces: chip, card, list row, avatar, status line, sheet
css/styles.css        screen styles, mobile first
js/program.js         the editable program
js/plan.js            seeded plan builder, swaps, timeline, program checks
js/progress.js        day status, streak, ranks, badges, totals, start-date rule
js/store.js           localStorage, migrate, export/import, tab merge, backup reminder
js/player.js          workout engine (timer), audio, vibration, wake lock, start/resume rules
js/views.js           screen templates (pure functions returning HTML)
js/views-ui.js        shared piece templates: chip, lrow, avatar, status, sheet
js/icons.js           drawn icons and the tree mark
js/views-session.js   player, result and story card templates
js/views-demo.js      exercise demo templates: player clip band, "How to" sheet
js/demos.js           exercise demo data: fetch through the Worker, 24 h cache, prefetch
js/story.js           story card drawing (canvas)
js/app.js             routing, events, state, saving
assets/               artwork and the bundled display font (assets/fonts/)
worker/               Cloudflare Worker for exercise demos (index.js, wrangler.toml)
tools/                check-demos.mjs (mapping check), dev-worker.mjs (Worker on localhost),
                      ui-check.mjs (browser layout checks, dev only)
tests/                node --test suites (tests/css-budget.test.js: the stylesheet guard,
                      tests/icons.test.js: the drawn marks, tests/views-ui.test.js: the shared UI pieces,
                      tests/fork-stubs.js: sample fork programs,
                      tests/fixtures/: saved exerciseapi.dev responses)
```

## Licence

MIT. See [LICENSE](LICENSE).
