# Exercise demos — implementation plan

Spec: `docs/superpowers/specs/2026-12-01-exercise-demos-design.md` (approved; not re-opened here).
Branch: `claude/exercise-demos`. Every task is test-first: write the failing test, see it fail,
make it pass, keep the whole suite (148 tests at start) green, commit.

Ground rules for every task

- Never touch `fitmas.v1` or anything that reads/writes it. Demo data lives in `fitmas.demos.v1`.
- Plain ES modules, no build, no new dependencies. Views stay pure (string in, string out).
- `PROGRAM.demos.endpoint` stays `''` in this branch: the feature is off until the owner deploys
  the Worker. Every test that needs it on passes its own endpoint.

## Task 1 — mapping data in `js/program.js` and checks in `js/plan.js`

1. Tests (`tests/demos-program.test.js`):
   - every `demo` is a non-empty string, every `demoNote` a short sentence, `demos.endpoint === ''`;
   - exercises without a `demo` keep exactly their old shape (no new keys);
   - `validateProgram` accepts the shipped program, flags a non-string `demo`, a non-string
     `demoNote` and a non-string `demos.endpoint`;
   - `buildTimeline` segments carry `ref`, `demo` and `demoNote` (null when absent, null on rest);
   - `moveByRef(program, ref)` resolves `ex:<id>`, `warmup:<i>`, `mobility:<i>`, else null.
2. Code: `ex()` takes a trailing `{ demo, demoNote }` (6th or 7th argument); `demo`/`demoNote`
   on the chosen entries; `demos: { endpoint: '' }`; validation lines; `ref/demo/demoNote` on
   segments; `moveByRef` and `demoIds` helpers.
3. Ids are chosen by reading candidates from the live API (builder's call). Exact match first;
   when no exact match has a clip, the nearest plain move with a clip plus a `demoNote` saying
   what differs; nothing when no candidate is the same movement.

## Task 2 — Worker (`worker/index.js`, `worker/wrangler.toml`)

1. Tests (`tests/worker.test.js`, real API fixtures in `tests/fixtures/exerciseapi/`):
   - allowlist ⊇ demo ids in `program.js` (message says: update `worker/` or blank the endpoint);
   - unknown id → 404 in the API envelope; no/foreign Origin → 403; non-GET → 405;
     OPTIONS from an allowed origin → 204 with CORS headers; `http://localhost:<port>` allowed by
     the `http://localhost:*` pattern;
   - allowed GET forwards to `https://api.exerciseapi.dev/v1/exercises/:id` with `X-API-Key`,
     `cache: 'no-store'`, and returns status + body as-is, passing `Retry-After` and
     `X-RateLimit-*` through, never `Access-Control-Allow-Origin: *`;
   - rate-limit binding refusing → 429 envelope with `Retry-After`; upstream throw → 502 envelope.
2. Code: `handle(request, env, fetchImpl)` + `export default { fetch }`; `ALLOWLIST` array.

## Task 3 — client module `js/demos.js`

1. Tests (`tests/demos.test.js`, fake storage/fetch/clock):
   - `trimDemo` keeps only the listed fields, `video: { url, aspectRatio }` or null, https only;
   - fresh cache hit makes no fetch; stale returns cached and refetches; failed refetch keeps
     stale; 404 caches "no demo"; 429 honours `Retry-After`; 5xx retried once; concurrent calls
     share one request; pruning of ids not in the program; quota error tolerated; storage key is
     `fitmas.demos.v1` and `fitmas.v1` is never touched; errors are `console.warn`ed with
     code, message, hint, docs_url;
   - `prefetch(ids)` de-duplicates and never runs more than 3 at once, then warms clips;
   - `demoView(data)`: clip → steps → cue selection for full, partial and missing data.
2. Code: `createDemos({ endpoint, ids, storage, fetch, now, sleep, warm, log })`.

## Task 4 — player band (`js/views-session.js`, `js/views-demo.js`)

1. Tests (`tests/views-demo.test.js`):
   - feature off (no `ctx.demos`): player markup is byte-identical to `main` for every segment;
   - work segment with a clip: `[data-part="demo"]` between live and cue, keyed `data-key`,
     `<video muted loop playsinline autoplay>`, sized from `aspectRatio`, "How to" button,
     `has-demo` on the player; rest shows the next move's clip; last rest / no clip → empty part;
   - the demo part's markup is identical across ticks of the same segment (remaining changes);
   - paused → no `autoplay`; `still` (reduced motion / Save-Data) → `preload="metadata"`,
     `#t=0.1`, play button; a clip in `ctx.demos.bad` is treated as missing.
2. Code: `demoBand()` in `views-demo.js`; player renders it when `ctx.demos` is set.

## Task 5 — "How to" sheet and run sheet buttons

1. Tests: `howToSheet()` renders every section in order, omits empty ones, shows "No demo for
   this move yet." with no data, shows the `demoNote` and the credit; run-sheet move names are
   `data-act="howto"` buttons only when the feature is on (swap buttons unchanged).
2. Code: `howToSheet()` in `views-demo.js`; `moveRow` gets a `ref`.

## Task 6 — wiring in `js/app.js`, styles in `css/styles.css`

- `demos` instance only when `PROGRAM.demos.endpoint` is set; `ctx.demos = { get, still, bad }`.
- `patchPlayer`: the demo part is replaced only when its `data-key` changes.
- After each player render: play/pause the clip with the workout; fit check that hides the clip
  (`.no-room`) when the clock box is shorter than the timer.
- Video `error` (capture listener) → id added to `bad`, part emptied, re-render.
- `<dialog>` outside `main`: opened by `data-act="howto"`, pauses a running workout, Esc / close
  / backdrop close it, focus returns to the opener, re-rendered when its data arrives.
- Prefetch on Today, Day and Player renders (`prefetch` of that day's demo ids).
- Styles: band, overlay tag and button, sheet, run-sheet name buttons, `.no-room` rule.

## Task 7 — `tools/check-demos.mjs`, local dev server, docs

- `tools/check-demos.mjs`: every mapped id, found / clip / aspect table, non-zero exit on 404.
  Uses fetch; falls back to `curl` when fetch cannot reach the network.
- `tools/dev-worker.mjs`: runs `worker/index.js` on `http://localhost:8787` for local testing.
- README: feature overview, deploy steps (wrangler, secret, var, rate-limit binding), switching
  on, forks, local testing. Update the 2026-11-28 spec's two superseded lines.

## Task 8 — verification

- `node --test` green.
- Playwright at 390×667 and 390×844: work with clip, rest with next clip, per-side move, no clip,
  sheet open from run sheet and from player; no scrolling, timer not smaller than today.
