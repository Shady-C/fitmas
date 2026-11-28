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
- `phases` — six phases of five days: name, work/rest seconds, allowed exercise tiers.
- `lightDays` and `light` — which days are light and their intervals.
- `exercises` — the pools, each with a pattern, a tier (1–3) and a one-line cue.
- `warmup`, `mobility` — the fixed blocks.
- `benchmarks` and `benchmarkDays` — the optional tests on days 1, 15 and 30.
- `coach` — every coach line, grouped by voice and context.

### The coach voice

There are two voices: `savage` (profane, the default) and `clean` (same bite, no
swearing). Anyone can switch in **Settings → Coach voice**. To change the default
for your fork, set `defaultVoice` in `js/program.js`. Lines can use the placeholders
`{day}`, `{streak}`, `{phase}` and `{left}`. The line shown for a given day and
screen is picked from your seed, so it stays put instead of changing on every visit.

## Where your data lives

Progress is stored in your browser's `localStorage` under the key `fitmas.v1`, on
that one device only. Use **Settings → Export backup** to download
`fitmas-backup.json` and **Import backup** to restore it, for example on a new
phone. A file that is not a Fitmas backup is rejected and your current data is kept.
**Reset progress** erases everything after a second confirmation.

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

The pure logic (plan building, progress, storage) and the screen templates are
tested with Node's built-in runner. Node 22 or newer, no install needed:

```sh
npm test        # or: node --test
```

GitHub Actions runs the same tests on every push and pull request.

## Files

```
index.html          app shell
css/tokens.css      colours, fonts, spacing
css/styles.css      all styles, mobile first
js/program.js       the editable program
js/plan.js          seeded plan builder, swaps, timeline
js/progress.js      day status, streak, ranks, badges, totals
js/store.js         localStorage, export and import
js/views.js         screen templates (pure functions returning HTML)
js/app.js           routing, events, state
assets/             artwork
tests/              node --test suites
```

## Licence

MIT. See [LICENSE](LICENSE).
