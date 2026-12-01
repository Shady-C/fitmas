# Adaptive Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fixed 30-day pre-built plan with a rolling, history-weighted picker that adapts to your setup and feedback, freezes each day once shown, and has a "Your mix" analytics screen.

**Architecture:** Pure logic stays DOM-free: tags in `program.js`, the tuning contract in a new `js/tuning.js`, the picker in `plan.js`, stats in a new `js/mix.js`. State gains `planned`, `profile`, `tuning`, `moveFeedback` and per-day `rating`/`easyVersion`, each with a migrate and merge rule in `store.js`. UI wiring in `app.js`, `views.js`, `views-session.js`.

**Tech Stack:** HTML, CSS, ES modules, `node --test`. No dependencies.

**Spec:** `docs/superpowers/specs/2026-12-01-adaptive-picker-design.md` (read it first). Background: `docs/superpowers/specs/2026-11-28-fitmas-design.md`.

## Global Constraints

- No build step, no dependencies. Tests: `node --test tests/`.
- Every day still totals exactly 1200 seconds; day structure unchanged.
- Tag list, exactly: `jump`, `backpack`, `step`, `knees`, `wrists`, `shoulders`, `lowerBack`.
- `Tuning = { exclude: string[], avoidTags: string[], tierShift: -1|0|1, favour: string[] }`; `exclude` ≤ 20, `favour` ≤ 10.
- At most 3 `never` marks in `moveFeedback`.
- Weights: two-tier range higher tier ×2; used 2–3 days ago ×0.25; 4–6 days ago ×0.6; not done this run ×1.5; favoured ×1.5.
- Filter fallbacks: a filter step is skipped if it would leave < 2 candidates (< 3 for HIIT).
- Completed days must render exactly the exercises they had before this change.
- Colours and fonts only from `css/tokens.css`. No emoji in UI chrome. Buttons ≥ 44px.
- If sync has shipped (`js/cloud.js` exists), new fields must survive `mergeStates`.

## Review Focus

1. A user mid-run upgrades: completed Days 1–3 show the same moves as before; today's day may differ only if it was never shown. (Task 3 test `migration freezes completed days with v1 picks`)
2. A fork with untagged exercises and only 3 moves per pattern still builds 30 days. (Task 4 test `tiny untagged pool builds every day`)
3. Profile says no backpack, no jumping and easy on knees and wrists at once: pools shrink to near-empty; the day still builds and falls back rather than crashing. (Task 4 test `stacked avoid tags fall back`)
4. Two tabs freeze the same day differently (one offline): after merge both show the earlier freeze. (Task 3 test `merge keeps earliest frozen day`)
5. User taps Wrecked, then reloads, then taps Wrecked again: the light version is kept and the option is gone. (Task 6 test `readiness applies once`)

---

### Task 1: Exercise tags

**Files:**
- Modify: `js/program.js` (every `exercises` entry), `js/plan.js` (`validateProgram`)
- Test: `tests/plan.test.js`

**Interfaces:**
- Produces: `export const TAGS = ['jump','backpack','step','knees','wrists','shoulders','lowerBack']` in `js/program.js`; every exercise has `tags: string[]`. The `ex()` helper gains a 7th parameter `tags = []` (keep `perSide` as 6th).

- [ ] **Step 1: Write failing tests**

```js
test('every exercise has known tags', () => {
  for (const e of PROGRAM.exercises) {
    assert.ok(Array.isArray(e.tags), e.id);
    for (const t of e.tags) assert.ok(TAGS.includes(t), `${e.id}: ${t}`);
  }
});
test('tagging rules spot checks', () => {
  const tags = (id) => exerciseById(PROGRAM, id).tags;
  assert.ok(tags('jump-squat').includes('jump'));
  assert.ok(tags('backpack-row').includes('backpack'));
  assert.ok(tags('feet-up-pike-push-up').includes('step'));
  assert.ok(tags('push-up').includes('wrists'));
  assert.ok(tags('jumping-lunge').includes('knees'));
  assert.ok(tags('archer-push-up').includes('shoulders'));
  assert.ok(tags('backpack-good-morning').includes('lowerBack'));
  assert.deepEqual(tags('glute-bridge'), []);
});
test('validateProgram reports unknown tags', () => {
  const p = structuredClone(PROGRAM); p.exercises[0].tags = ['bogus'];
  assert.match(validateProgram(p).join(' '), /unknown tag "bogus"/);
});
```

- [ ] **Step 2: Run `node --test tests/plan.test.js`** — expect FAIL (`TAGS` not exported).
- [ ] **Step 3: Tag every exercise** by the rule table in spec §1; add the unknown-tag check to `validateProgram` (message: `Exercise "<id>" has unknown tag "<tag>".`). Missing `tags` is valid (treated as `[]`).
- [ ] **Step 4: Run `node --test tests/`** — expect PASS.
- [ ] **Step 5: Commit** `feat: tag exercises by equipment and joint load`

---

### Task 2: Tuning contract

**Files:**
- Create: `js/tuning.js`
- Test: `tests/tuning.test.js`

**Interfaces:**
- Consumes: `TAGS`, `PROGRAM.exercises[].tags` (Task 1).
- Produces:
  - `cleanTuning(raw: unknown, program) -> Tuning` (never throws; junk → empty tuning `{ exclude: [], avoidTags: [], tierShift: 0, favour: [] }`).
  - `effectiveTuning(program, state, n: number) -> Tuning` per spec §2.
  - `EMPTY_TUNING` (frozen object).
  - `MAX_NEVER = 3`.

- [ ] **Step 1: Write failing tests**

```js
test('cleanTuning drops junk', () => {
  const t = cleanTuning({ exclude: ['push-up', 'nope', 3], avoidTags: ['jump', 'x'], tierShift: 7, favour: 'v-up' }, PROGRAM);
  assert.deepEqual(t, { exclude: ['push-up'], avoidTags: ['jump'], tierShift: 0, favour: [] });
  assert.deepEqual(cleanTuning(null, PROGRAM), EMPTY_TUNING);
  assert.equal(cleanTuning({ exclude: PROGRAM.exercises.map((e) => e.id) }, PROGRAM).exclude.length, 20);
  assert.equal(cleanTuning({ tierShift: -1 }, PROGRAM).tierShift, -1);
});
test('effectiveTuning merges profile, coach entry and feedback', () => {
  const s = { ...defaultState(PROGRAM, 1),
    profile: { backpack: false, noJumping: true, easyOn: ['knees'] },
    tuning: [{ from: 1, source: 'coach', exclude: ['v-up'], avoidTags: [], tierShift: 1, favour: [] },
             { from: 9, source: 'coach', exclude: [], avoidTags: [], tierShift: -1, favour: [] }],
    moveFeedback: { 'burpees': 'never', 'push-up': 'loved' } };
  const t5 = effectiveTuning(PROGRAM, s, 5);
  assert.deepEqual(new Set(t5.avoidTags), new Set(['backpack', 'jump', 'knees']));
  assert.deepEqual(new Set(t5.exclude), new Set(['v-up', 'burpees']));
  assert.deepEqual(t5.favour, ['push-up']);
  assert.equal(t5.tierShift, 1);
  assert.equal(effectiveTuning(PROGRAM, s, 9).tierShift, -1);
});
test('ratings set tierShift when no coach entry applies', () => {
  const day = (rating) => ({ completedAt: '2026-12-01T10:00:00Z', late: false, swaps: {}, notes: '', rating });
  const s = { ...defaultState(PROGRAM, 1), days: { 1: day('hard'), 2: day('hard') } };
  assert.equal(effectiveTuning(PROGRAM, s, 3).tierShift, -1);
  s.days[2] = day('right');
  assert.equal(effectiveTuning(PROGRAM, s, 3).tierShift, 0);
  s.days = { 1: day('easy'), 3: day('easy') }; // last two rated before day 4, gaps allowed
  assert.equal(effectiveTuning(PROGRAM, s, 4).tierShift, 1);
});
```

- [ ] **Step 2: Run `node --test tests/tuning.test.js`** — expect FAIL (module missing).
- [ ] **Step 3: Implement `js/tuning.js`.** Missing `profile` means `{ backpack: true, noJumping: false, easyOn: [] }`. Only `'knees'|'wrists'|'shoulders'|'lowerBack'` are honoured in `easyOn`. Only the first `MAX_NEVER` `never` ids (by key order) count.
- [ ] **Step 4: Run `node --test tests/`** — expect PASS.
- [ ] **Step 5: Commit** `feat: tuning contract for the adaptive picker`

---

### Task 3: State fields, migration and merge

**Files:**
- Modify: `js/store.js` (`defaultState`, `migrate`, `mergeStates`, `withLaterDays`), `js/plan.js` (rename `buildPlan` → `buildPlanV1`, keep a `buildPlan` alias until Task 5 removes callers), `js/progress.js` (`completeDay`)
- Test: `tests/store.test.js`, `tests/store-merge.test.js`, `tests/progress.test.js`

**Interfaces:**
- Consumes: `cleanTuning` (Task 2), `buildPlanV1(program, seed)`.
- Produces: state fields `planned: { [n]: { strength: string[], hiit: string[], light: boolean, frozenAt: ISO, easy?: true, readiness?: 'fresh'|'normal'|'wrecked' } }` (migrate keeps `easy`/`readiness` only with those exact values; Task 6 writes them), `profile`, `tuning: Array<{from, source} & Tuning>`, `moveFeedback`, `days[n].rating?`, `days[n].easyVersion?`. `freezeDay(state, n, dayPlan, now) -> state` exported from `js/store.js` (no-op if already frozen). `completeDay` signature unchanged; it now also takes `dayPlan` as a 6th optional argument and freezes it.

- [ ] **Step 1: Write failing tests**

```js
test('migration freezes completed days with v1 picks', () => {
  const raw = { ...defaultState(PROGRAM, 42), days: { 1: rec(), 2: rec() } };
  delete raw.planned;
  const s = migrate(raw, PROGRAM, 7);
  const v1 = buildPlanV1(PROGRAM, 42);
  assert.deepEqual(s.planned[1].strength, v1[0].strength);
  assert.deepEqual(s.planned[2].hiit, v1[1].hiit);
  assert.equal(s.planned[3], undefined);
});
test('migrate cleans new fields', () => {
  const s = migrate({ ...defaultState(PROGRAM, 1), profile: { backpack: 'yes', easyOn: ['knees', 'elbows'] },
    tuning: [{ from: 'x' }, { from: 6, source: 'coach', exclude: ['v-up'] }],
    moveFeedback: { 'v-up': 'never', 'nope': 'loved', 'push-up': 'meh' } }, PROGRAM, 1);
  assert.deepEqual(s.profile, { backpack: true, noJumping: false, easyOn: ['knees'] });
  assert.equal(s.tuning.length, 1);
  assert.deepEqual(s.moveFeedback, { 'v-up': 'never' });
});
test('merge keeps earliest frozen day', () => {
  const a = { ...base, planned: { 4: frozen(['a'], '2026-12-04T08:00:00Z') } };
  const b = { ...base, planned: { 4: frozen(['b'], '2026-12-04T07:00:00Z') }, updatedAt: later };
  assert.deepEqual(mergeStates(a, b).planned[4].strength, ['b']);
});
test('merge: profile and feedback from newer copy, tuning entries unioned', () => { /* … */ });
test('completeDay freezes an unfrozen day and keeps rating fields', () => { /* … */ });
```

(`rec()`, `frozen()`, `base`, `later` are small helpers in the test file.)

- [ ] **Step 2: Run the three test files** — expect FAIL.
- [ ] **Step 3: Implement.** Merge rules from spec §4: `planned` per day, earlier `frozenAt` wins; `profile`, `moveFeedback` from the newer copy; `tuning` union keyed by `${from}|${source}` (newer copy wins a clash), sorted by `from`; `rating`/`easyVersion` travel with the day record chosen by the existing day rule. `withLaterDays` carries `planned` for the days it brings over.
- [ ] **Step 4: Run `node --test tests/`** — expect PASS (existing merge tests unchanged).
- [ ] **Step 5: Commit** `feat: state for frozen days, setup and feedback`

---

### Task 4: The rolling picker

**Files:**
- Modify: `js/plan.js`
- Test: `tests/plan.test.js`

**Interfaces:**
- Consumes: `effectiveTuning` (Task 2), `state.planned` (Task 3).
- Produces:
  - `planDay(program, seed, n, history: DayPlan[], tuning: Tuning, light?: boolean) -> DayPlan` (history = days 1..n-1, in order; `light` forces the light config, for readiness).
  - `planThrough(program, state, n) -> DayPlan[]` (days 1..n; frozen days used as-is, the rest generated in order).
  - `planFor(program, state, n) -> DayPlan`.
  - `applySwaps(program, seed, dayPlan, swaps, tuning = EMPTY_TUNING)` (new last parameter).
  - `DayPlan` keeps today's shape (`dayConfig` fields + `strength`, `hiit`), with `tiers` reflecting the shift.

- [ ] **Step 1: Write failing tests**

```js
test('planDay is deterministic and independent of earlier draw counts', () => {
  const h = planThrough(PROGRAM, st(5), 4);
  assert.deepEqual(planDay(PROGRAM, 5, 5, h, EMPTY_TUNING), planDay(PROGRAM, 5, 5, h, EMPTY_TUNING));
});
test('frozen days are returned untouched', () => {
  const s = { ...st(5), planned: { 3: { strength: ['wall-sit','good-morning','wall-push-up','prone-y-raise','dead-bug'], hiit: ['high-knees','butt-kicks'], light: false, frozenAt: 'x' } } };
  assert.deepEqual(planFor(PROGRAM, s, 3).strength[0], 'wall-sit');
});
test('no move repeats in its slot on consecutive days', () => { /* every seed in 1..50, all 30 days */ });
test('coverage: every tier-1 squat move appears in days 1-5 across 20 seeds at least once', () => { /* … */ });
test('recency: a move used 2 days ago is picked far less often than baseline', () => { /* count over 500 seeds */ });
test('avoidTags and exclude are honoured when the pool allows', () => {
  const t = { ...EMPTY_TUNING, avoidTags: ['jump'], exclude: ['high-knees'] };
  for (let seed = 1; seed <= 50; seed++) {
    const d = planDay(PROGRAM, seed, 20, [], t);
    for (const id of [...d.strength, ...d.hiit]) {
      assert.ok(!exerciseById(PROGRAM, id).tags.includes('jump'));
      assert.notEqual(id, 'high-knees');
    }
  }
});
test('stacked avoid tags fall back', () => {
  const t = { ...EMPTY_TUNING, avoidTags: ['backpack', 'jump', 'knees', 'wrists', 'shoulders', 'lowerBack'] };
  for (let n = 1; n <= 30; n++) assert.equal(planDay(PROGRAM, 9, n, [], t).strength.length, 5);
});
test('tierShift shifts and clamps; light days ignore it', () => {
  assert.deepEqual(planDay(PROGRAM, 1, 1, [], { ...EMPTY_TUNING, tierShift: -1 }).tiers, [1, 1]);
  assert.deepEqual(planDay(PROGRAM, 1, 7, [], { ...EMPTY_TUNING, tierShift: 1 }).tiers, [2, 3]);
  assert.deepEqual(planDay(PROGRAM, 1, 16, [], { ...EMPTY_TUNING, tierShift: 1 }).tiers, [2, 3]);
  assert.deepEqual(planDay(PROGRAM, 1, 6, [], { ...EMPTY_TUNING, tierShift: 1 }).tiers, [1, 1]);
});
test('tiny untagged pool builds every day', () => { /* fork stub from tests/fork-stubs.js with 3 moves per pattern */ });
test('swaps respect tuning', () => { /* applySwaps never returns an excluded id when another candidate exists */ });
test('daySeconds stays 1200 for every planned day', () => { /* … */ });
```

- [ ] **Step 2: Run `node --test tests/plan.test.js`** — expect FAIL.
- [ ] **Step 3: Implement.** Per-day rand: `mulberry32((seed ^ Math.imul(n, 2654435761)) >>> 0)`. Shifted tiers: add `tierShift` to both ends, then slide the range back inside 1–3 keeping its width (`[2,3]`+1 → `[2,3]`; `[1,1]`−1 → `[1,1]`). Filter order and fallbacks per spec §3; "not this run" uses `history`. Keep the existing HIIT pair rule. `dayConfig` stays as the unshifted base.
- [ ] **Step 4: Run `node --test tests/`** — expect PASS.
- [ ] **Step 5: Commit** `feat: rolling history-weighted picker`

---

### Task 5: Wire the app to frozen days

**Files:**
- Modify: `js/app.js` (drop the cached 30-day `plan`; freeze on render of today/missed and on Go; pass `dayPlan` to `completeDay`), `js/views.js` (`dayPlanFor`, `context`, preview labels, pre-start copy near line 305), `js/views-session.js` (`sessionTimeline` uses `dayPlanFor`), `js/plan.js` (remove the `buildPlan` alias)
- Test: `tests/views.test.js`, `tests/player.test.js`

**Interfaces:**
- Consumes: `planFor`, `applySwaps(..., tuning)`, `effectiveTuning`, `freezeDay`.
- Produces: `dayPlanFor(ctx, n)` returns `applySwaps(program, seed, planFor(program, state, n), swapsFor(state, n), effectiveTuning(program, state, n))`; `ctx.plan` removed (callers use `dayPlanFor`). `needsFreeze(program, state, n, now) -> boolean` in `js/views.js` (true for today/missed and unfrozen).

- [ ] **Step 1: Write failing tests**: `views: future day preview says "Preview: adapts as you train"`; `views: pre-start screen no longer says "exact workout"`; `views: completed day renders its frozen moves after profile changes`; `needsFreeze true for today unfrozen, false for future and frozen`; `player timeline for a frozen day is unchanged after a new tuning entry`.
- [ ] **Step 2: Run `node --test tests/`** — expect FAIL.
- [ ] **Step 3: Implement.** App: after each render, if `needsFreeze` for the current day, `save(freezeDay(...))` once (no render loop). Go also freezes. Pre-start copy: "This is a preview of Day 1. Fitmas fixes each day's workout when the day arrives, using how your training is going."
- [ ] **Step 4: Run `node --test tests/`** — expect PASS. Then serve (`python3 -m http.server 8000`) and check Today, a past completed day and a future day in the browser.
- [ ] **Step 5: Commit** `feat: freeze each day when it arrives`

---

### Task 6: Setup, feedback and readiness UI

**Files:**
- Modify: `js/views.js` (Settings "Your setup" section; Today readiness row), `js/views-session.js` (`done`: rating and move feedback), `js/app.js` (actions `setProfile`, `rate`, `moveMark`, `readiness`), `js/program.js` (coach contexts `never`, `wrecked` with ≥ 4 lines per voice), `css/styles.css`
- Test: `tests/views.test.js`, `tests/progress.test.js`

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces (pure, in `js/progress.js`): `setRating(state, n, rating) -> state`; `markMove(state, id, mark: 'loved'|'never'|null) -> state` (refuses a 4th `never`, returns state unchanged); `takeEasyVersion(program, state, n, now) -> state` (re-freezes day n with `planDay(..., light = true)`, sets `planned[n].easy = true`; no-op if started, light day, or already easy). `completeDay` copies `planned[n].easy` to `days[n].easyVersion`. `badges` counts `easyVersion` days as swapped for `no-swap-5`.

- [ ] **Step 1: Write failing tests**: `markMove caps never at 3`; `setRating on a completed day only`; `readiness applies once` (call twice, second is a no-op; also no-op after `session` started and on day 6); `no-swap-5 ignores easy-version days`; views: Done screen shows three rating buttons with `aria-pressed`, seven move rows with Loved it / Never again, Never again `aria-disabled` after 3; Settings shows backpack, no-jumping and four easy-on toggles; Today shows Fresh / Normal / Wrecked only before Go on non-light days.
- [ ] **Step 2: Run `node --test tests/`** — expect FAIL.
- [ ] **Step 3: Implement** the pure functions, then the views and actions. Fresh and Normal only hide the row for the day (stored as `planned[n].readiness`); only Wrecked changes the workout. Toasts use the coach lines.
- [ ] **Step 4: Run `node --test tests/`** — expect PASS; check the Done screen and Settings at 375px wide in the browser.
- [ ] **Step 5: Commit** `feat: setup, workout feedback and readiness`

---

### Task 7: Your mix screen

**Files:**
- Create: `js/mix.js`
- Modify: `js/views.js` (route `#mix`, link from Progress), `js/app.js` (route, un-bench action), `css/styles.css`
- Test: `tests/mix.test.js`, `tests/views.test.js`

**Interfaces:**
- Consumes: `planThrough`, `state.days`, `moveFeedback`, `effectiveTuning`.
- Produces: `mixStats(program, state, n) -> { patterns: [{ id, label, moves: [{ id, name, done, swappedAway, mark }], unmet: string[] }], ratings: Array<'easy'|'right'|'hard'|null> (index = day-1, completed days only, else null), tiers: [{ day, used: [lo,hi], base: [lo,hi] }], benched: string[], setup: profile }`.

- [ ] **Step 1: Write failing tests**: `done counts come from frozen completed days`; `swappedAway counts the original move of a swapped slot`; `unmet lists current-tier moves never done`; `ratings has nulls for uncompleted days`; `tiers shows used vs base when shifted`; views: `#mix renders a section per pattern and an un-bench button per benched move`.
- [ ] **Step 2: Run `node --test tests/mix.test.js`** — expect FAIL.
- [ ] **Step 3: Implement `mixStats`**, then the screen. Read the `dataviz` skill before writing the ratings strip and tier line; use tokens only.
- [ ] **Step 4: Run `node --test tests/`** — expect PASS; check `#mix` in the browser in light and dark if both exist.
- [ ] **Step 5: Commit** `feat: Your mix analytics screen`. Update README ("How workouts are picked") in this commit.
