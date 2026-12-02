# Exercise demos — design

Date: 2026-12-01 · Status: approved by the owner

## Intent

Fitmas lists every move and gives it a one-line cue, but never shows how a move is done.
Someone on Day 3 who has never done a Cossack squat or a pike push-up has to guess, or
leave the app to look it up. This feature adds demonstrations from exerciseapi.dev: a short
looping clip in the workout player, and a "How to" sheet with written steps, tips, common
mistakes and safety notes that can be opened before or during the workout.

The challenge is already running (Day 1 is 2026-12-01), so the feature must land without
disturbing anyone's progress, and must never make a workout worse than it is today.

## What the API actually gives us (checked 2026-12-01 against all 101 Fitmas moves)

- About 85 moves have a sensible API match, with instructions, tips, mistakes, safety and
  overview text.
- About 45 have a demo clip on that match. Every clip checked is 16:9 landscape, 4–5 s,
  silent, served publicly from `cdn.exerciseapi.dev` (no key needed to play).
- `images` paths return 404 at every base URL tried: treat images as unavailable.
- About 10 moves have nothing usable (shadowboxing, sprawls, prone swimmers, heel taps,
  reverse snow angel, kneeling shoulder taps, frog pump, bridge march, staggered RDL…).
- The API's name search is unreliable for our names ("Push-up" returns "T Push-Up" first,
  "Single-leg RDL" returns "Single Leg Hop"). Backpack moves only match their plain version.
- CORS allows any origin. The owner's key is on a 10,000 requests/day plan.
- The key is saved on this project's cloud environment (injected by its network proxy), so
  the builder can call the API while building: choose ids, capture fixtures, run the check.
- Response shape (from `https://exerciseapi.dev/llms.txt`, confirmed on live responses):
  `GET /v1/exercises/:id` → `{ data: { id, name, keywords[], primaryMuscles[],
  secondaryMuscles[], equipment, force, level, mechanic, category, instructions[],
  exerciseTips[], commonMistakes[], safetyInfo, overview, variations[], images[],
  videos: [{ url, format, resolution, aspectRatio, durationSeconds, … }] } }`.
  Errors → `{ error: { code, message, hint, docs_url, details } }`. Test fixtures should be
  saved real responses (e.g. `Glute_Bridge`, `Mountain_Climbers`, one with `videos: []`).

## Goals

- During a work interval, the current move's clip loops under its name (layout A).
- During rest, the next move's clip loops under "Next".
- Any move can be previewed before the workout: tapping it in the run sheet opens a
  "How to" sheet (clip, overview, numbered steps, tips, common mistakes, safety, muscles).
- The same sheet opens from a "How to" button on the clip in the player.
- Every move always shows something: clip if there is one, else API steps, else our cue.
- Today's demos are fetched and clips warmed when the Today screen opens, so the network
  matters before the workout, not mid-set.

## Non-goals

- A browsable 2,200-exercise library, search screen or filters.
- Replacing Fitmas's own cues, names or program with API content.
- Shipping API data or clips inside the repository (needs exerciseapi.dev's permission;
  revisit only if that is granted).
- Images (unavailable), audio, or our own recorded clips (possible later).
- Upgrade/paywall prompts: Fitmas users are not exerciseapi.dev customers.

## Anti-goals (failure even if it "works")

- A timer that stutters, a clip that restarts every second, or a player that needs scrolling.
- A workout that breaks or blanks when offline, rate-limited or the Worker is down.
- The API key visible in the site, the repo, or usable by others as a free proxy.
- Fitmas users' progress touched in any way (demo data lives apart from `fitmas.v1`).
- A fork that stops working because it has no Worker.

## Constraints

- The site stays static on GitHub Pages: plain HTML/CSS/ES modules, no build step, no new
  dependencies. Tests run with `node --test` in the existing CI workflow.
- The key lives only in the Worker as a secret. The site only knows the Worker's URL.
- No shared caching of API data between users (API terms as given in their integration
  prompt): the Worker forwards; each device caches its own copy for 24 hours.
- Supersedes two lines of the 2026-11-28 design: "Exercise videos or photos per move" is no
  longer a non-goal, and "no keys" now means "no keys in the site". Update that spec and
  the README accordingly.

## Approaches considered

1. **Curated mapping + layered fallback + small Worker proxy (chosen).** Each Fitmas move
   names its API exercise by hand; the Worker holds the key. Reliable matches, key safe,
   site stays static. Costs one Worker the owner deploys, and a mapping to maintain.
2. **Search by name at runtime.** No mapping work, but wrong matches (see above). Rejected.
3. **Bring-your-own-key in Settings.** No server, but every user would need to sign up.
   Rejected by the owner in favour of 1.
4. **Snapshot data into the repo.** Best offline story; blocked on permission. Deferred.

Player layout (mockups: `2026-12-01-exercise-demos-layout-a.png` work, `…-layout-a-rest.png` rest; the coach line at their top is a screenshot leftover): the owner picked **A · clip band** over "clip first" (clip above the name)
and "small clip, tap to enlarge". Mockups: clip band under the name, cue under the clip,
timer below, coach line hidden while a clip shows; during rest the next move's clip sits
under "Next".

## Design

### 1. Mapping in `js/program.js`

- Each entry in `exercises`, `warmup` and `mobility` may carry `demo: '<API id>'`
  (e.g. `demo: 'Glute_Bridge'`). `ex()` gains an optional trailing options object for it.
  No `demo` means "cue only".
- Backpack and tempo/pause variants point at their plain move; the sheet shows one line:
  "Same move as the demo; the backpack adds load." (or "…done slower", per variant) — the
  builder writes these as a short optional `demoNote` per entry where needed.
- Top-level `demos: { endpoint: 'https://…workers.dev' }`. Missing or empty endpoint turns
  the whole feature off (forks keep working exactly as today).
- The builder chooses each id by reading the candidates, not by taking the first search
  hit, and prefers a match that has a clip when two are equally correct.

### 2. Worker (`worker/` in the repo, deployed by the owner to Cloudflare)

- One route: `GET /exercises/:id`. Forwards to `https://api.exerciseapi.dev/v1/exercises/:id`
  with the `X-API-Key` secret, returns the API's status and JSON body as-is.
- Only ids in its allowlist are served (others → 404 in the API's error envelope).
  The allowlist is a plain array in the Worker file; a unit test asserts it equals the set
  of `demo` ids in `program.js`, so they cannot drift.
- CORS: `Access-Control-Allow-Origin` is the configured site origin(s)
  (`https://shady-c.github.io` plus `http://localhost:*` for development), GET/OPTIONS only.
- No shared cache. Passes `Retry-After` and rate-limit headers through.
- Abuse guards (owner: few users now, wants to share widely later): refuse requests with
  no `Origin` or an origin not in `ALLOWED_ORIGINS`, and a per-IP limit via Cloudflare's
  rate-limiting binding (builder picks a limit well above one person's ~25/day, e.g.
  60/minute). The README deploy steps include the binding.
- README section: deploy with `wrangler` (secret `EXERCISEAPI_KEY`, `ALLOWED_ORIGINS`
  var), then paste the URL into `program.js`.
- Forks (builder's call): the owner's URL ships in `program.js`. A fork that keeps it gets
  CORS refusals, which the client treats like any failure: cue only, a console note, no
  broken UI. The README tells forks to blank `demos.endpoint` or deploy their own Worker.
  The allowlist test asserts every `demo` id in `program.js` is in the Worker allowlist
  (subset, not equality), and its failure message says to update `worker/` or blank the
  endpoint.

### 3. Client module `js/demos.js`

- `getDemo(id)`: returns cached data immediately if present; refetches through the Worker
  when older than 24 h; on any failure keeps returning the stale copy. Never throws to UI.
- Storage: its own localStorage key `fitmas.demos.v1` — `{ [id]: { at, data } }` — never
  included in Export/Import backups. Only the fields used are stored: `name, overview,
  instructions, exerciseTips, commonMistakes, safetyInfo, primaryMuscles,
  secondaryMuscles, video: { url, aspectRatio }`. Entries for ids no longer in the program
  are pruned. Quota errors are swallowed (feature degrades to cue only).
- `prefetchDay(n)`: when Today (or a day page) renders, fetch that day's demo ids,
  de-duplicated, at most 3 at a time, then warm each clip (e.g. a detached
  `<video preload="auto">`). Builder picks the exact warming technique.
- Errors: parse the API envelope and `console.warn` code, message, hint and docs_url.
  429 honours `Retry-After` (no refetch before it). 5xx retries once with backoff.
  The UI never shows an error; it just falls back.

### 4. Player (`js/views-session.js`, `js/app.js`, `css/styles.css`)

- New `[data-part="demo"]` between `pl-live` and `pl-cuebox`. Work: current move's clip.
  Rest: next move's clip (nothing if the next segment has no clip or is the end).
- Keyed by demo id: the part is replaced only when the id changes, never on the 1 s tick,
  so the clip doesn't restart. (Today's in-place swap of `[data-part]` must compare a key,
  not the whole markup, for this part.)
- `<video muted loop playsinline autoplay>`, sized from `aspectRatio`, rounded like the
  mockup, with a "How to" button overlaid bottom-right. On `error`, the part empties.
- Paused player → clip paused. `prefers-reduced-motion` or `navigator.connection.saveData`
  → no autoplay; show the first frame (`#t=0.1`, `preload="metadata"`) with a play button.
- When a clip shows during work, the coach line is hidden; the cue stays under the clip.
- Short screens: the existing rules drop cue and coach first; add a rule that hides the
  clip before the timer gets smaller than it is on a 667 px-tall phone today. The player
  must stay one screen with no scrolling at 390×667 and up. Measured on the real player
  with a mocked band (2026-12-01): at 390×667 the 16:9 band is about 180 px tall, the
  timer keeps today's size (~96 px font) and nothing scrolls. So the clip shows on a
  667 px phone; the hide rule only bites on shorter screens or with extra lines (side
  indicator, notes). Verify with a per-side move at 390×667.
- Moves without a clip render exactly as today.

### 5. "How to" sheet

- A modal `<dialog>` over the current screen (not a route, so the player is never left).
- Order: clip (if any), name, muscles (primary, then secondary), overview, numbered steps,
  tips (callout), common mistakes (warning callout), safety (safety callout), optional
  `demoNote`, our own cue as "Fitmas cue", and a small credit "Exercise info and clips:
  exerciseapi.dev". Sections with no data are omitted; with no API data at all it shows the
  name, the cue and "No demo for this move yet."
- Opened from: each move name in the run sheet (becomes a button; swap buttons unchanged),
  and the "How to" button on the player clip.
- Opening it from the player pauses the workout; closing returns to the paused player
  (the user presses Resume). Esc / close button / backdrop tap close it; focus returns to
  the opener.

### 6. Checking the mapping

- `tools/check-demos.mjs` (run locally: `EXERCISEAPI_KEY=… node tools/check-demos.mjs`)
  fetches every mapped id directly from the API and prints a table: found, has clip,
  clip aspect. Exits non-zero on any 404. Not run in CI (no key there).

### 7. Tests (no network; existing `node --test`)

- Cache: fresh hit makes no fetch; stale returns cached and refetches; failed refetch keeps
  stale; 429 respects Retry-After; pruning; quota error tolerated.
- Fallback: clip → steps → cue selection for full, partial and missing data.
- Worker allowlist equals `program.js` demo ids; Worker rejects unknown ids and bad origins.
- Player: the demo part is not re-created across ticks of the same segment; rest shows the
  next move's clip; endpoint unset renders exactly today's markup.
- Sheet renders every section, omits empty ones, and handles no data.
- Program validation (existing broken-program page) accepts `demo`/`demoNote`/`demos` and
  flags a non-string `demo`.

## Decided by the owner

- Option 1 (Worker proxy) over bring-your-own-key and repo snapshot.
- Clips show during the workout, and moves can be previewed before it starts.
- Player layout A (clip band).

## Builder's calls (marked as such)

- Exact API id per move and the short `demoNote` lines.
- Clip-warming technique and prefetch trigger points beyond Today.
- Exact CSS breakpoints for hiding the clip on short screens, within the constraint above.
- Pausing the workout when the sheet opens from the player (proposed above; owner may veto).

## Superseded by the UI refresh

The UI refresh (`2026-12-01-ui-refresh-design.md`) changed these parts of this design; where they differ, the refresh wins.

- The clip tag is removed.
- The move name sits in the How to sheet's pinned header, above the clip, not below it.
- In the player the coach line takes the clip's slot (under the move name) on moves without a clip, so the timer and "next up" do not jump.
- The rest headline is the next move's name, with "Rest" as the small label and "Then …" for what follows.
- Run-sheet rows whose move has a clip carry a "Demo" label.
- The How to dialog's video always has controls.
