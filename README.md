# Fitmas · The Final Push

A 30-day, 20-minute daily home workout challenge for December, with a blunt,
tough-love coach. Open the site, see today's workout, press Start, get guided.
Thirty doors on a calendar, a streak, ranks, badges, benchmarks and a 10-hour goal
show the days adding up.

Live: **https://shady-c.github.io/fitmas/**

- No accounts, no server, no keys, no build step. Plain HTML, CSS and ES modules.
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
assets/               artwork
tests/                node --test suites (tests/fork-stubs.js: sample fork programs)
```

## Licence

MIT. See [LICENSE](LICENSE).
