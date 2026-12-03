# Fitmas UI Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix every issue from the two UI/UX critiques (bugs, type, borders/radii/spacing, player with clips, How to sheet, phone nav, Today, done screen, Progress, home-made drawings) and leave shared pieces the sync and Crew screens will reuse.

**Architecture:** Still plain HTML, CSS and ES modules with pure string templates. Design tokens grow in `css/tokens.css`; shared components get their own stylesheet (`css/ui.css`) and template module (`js/views-ui.js`); screen CSS in `css/styles.css` is swept to use them. Two new guards make CSS testable: a Node test that budgets the stylesheets, and a dev-only Playwright script that asserts layout geometry in a real browser.

**Tech Stack:** HTML, CSS, ES modules, `node --test`. Dev-only: Playwright (already installed globally in the cloud environment; never added to `package.json`).

**Spec:** `docs/superpowers/specs/2026-12-01-ui-refresh-design.md` (read it first). Also binding: `docs/superpowers/specs/2026-12-01-exercise-demos-design.md`.

## Global Constraints

- Branch: `claude/gracious-galileo-ppxzws`. Commit after every task and push with `git push -u origin claude/gracious-galileo-ppxzws`. No pull request.
- No build step, no runtime dependencies, nothing added to `package.json`.
- `npm test` must pass at the end of every task. Tests that pin old markup or copy are updated in the same task that changes it, never deleted without a replacement assertion.
- With `demos.endpoint: ''` the HTML of every view must equal the HTML produced with `ctx.demos = null` today (tests `feature off…` and `moves without a clip…` in `tests/views-demo.test.js` stay green).
- Player: never scrolls; the timer's font size never changes for the clip; the clip never restarts on a tick; clip under the move name, cue under the clip, timer below; coach hidden while a clip shows.
- How to: modal `<dialog>`; section order clip, muscles, overview, steps, tips, mistakes, safety, demoNote, "Fitmas cue", credit; the exerciseapi.dev credit stays.
- Hooks `js/app.js` reads must keep working: `[data-player]`, `[data-part=*]`, `data-key`, `.pl-demo`, `.pl-clip`, `.pl-video`, `.pl-clock`, `has-demo`, `no-room`, `is-on`, `video[data-demo-clip]`, every `data-act`, `[data-howto-close]`, `dialog.howto`, `.howto-inner` as the dialog's first child, `id="howto-title"`.
- Colours only from tokens. No new colours. No box-shadow elevation.
- No rendered text under 11px. Every tappable control is at least 44x44 CSS px.
- Top-level nav stays at four items. Do not build any sign-in, sync or Crew UI.
- Do not commit a non-empty `demos.endpoint`.

## Decisions for the owner to confirm before execution

1. **How to title position.** The move name moves into the sheet's pinned header, so it sits above the clip instead of below it. The rest of the approved order is unchanged.
2. **Coach line position in the player.** On moves without a clip the coach line moves up into the space under the move name (where the clip sits on other moves), instead of below "next up". This is what stops the timer and "next up" from jumping.
3. **Rest screen headline.** The big word becomes the next move's name; "Rest" becomes the small label.
4. **Display font:** Barlow Condensed, bundled in the repo (about 40 KB total).

## Review Focus

1. **The display font fails to load** (blocked, slow, offline first visit): layouts must hold with a wider fallback face. Test in Task 3 (`font-blocked` run of `no-h-overflow` and `player-no-scroll`).
2. **Long names** (30-character display names later, long move names now, on a 320px-wide phone): text truncates or wraps, never overflows. Tests in Task 5 (`lrow` with a 30-character title) and Task 6 (`player-no-scroll` at 320x568).
3. **Very short and landscape viewports** (390x560, 844x390): the player still fits one screen and the clip hides before anything else breaks. Test in Task 6.
4. **Forked programs** (10-day and 40-day stubs in `tests/fork-stubs.js`, different phase names and counts): the rank label and calendar grid work without "Foundation" or 6 phases hard-coded. Test in Task 9.
5. **Demos off or a move without a clip:** no Demo chip, no band, HTML identical to today. Test in Task 7.

---

## File Structure

| File | Responsibility | Tasks |
|---|---|---|
| `tools/ui-check.mjs` (new) | Dev-only Playwright geometry checks | 1, then every UI task adds checks |
| `tests/css-budget.test.js` (new) | Budgets for fonts, sizes, radii, borders, dashes | 3, 4 |
| `css/tokens.css` | All tokens: type, border, radius, spacing, `@font-face` | 3, 4 |
| `css/ui.css` (new) | Shared components: chip, card, lrow, avatar, status, sheet | 5 |
| `css/styles.css` | Screen styles, swept to tokens | 2-12 |
| `js/views-ui.js` (new) | Templates for the shared components | 5 |
| `js/icons.js` (new) | Inline SVG icons and the badge-to-icon map | 12 |
| `assets/fonts/*.woff2`, `assets/fonts/OFL.txt` (new) | Barlow Condensed | 3 |
| `assets/ornament.svg` (new) | Over-screen art | 12 |
| `js/views.js`, `js/views-session.js`, `js/views-demo.js`, `js/app.js`, `js/program.js`, `index.html` | Template and wiring changes per task | 2, 6-12 |

---

### Task 1: Browser layout check harness

**Files:**
- Create: `tools/ui-check.mjs`
- Modify: `README.md` (one paragraph under the local testing section)

**Interfaces:**
- Produces: `node tools/ui-check.mjs [--only <name>[,<name>]] [--shots <dir>]`. Exit 0 when every check passes, 1 when any fails (prints `FAIL <check> @<viewport>: <message>`), 2 when Playwright cannot be loaded.
- Produces for later tasks, inside the file: `check(name, { viewports, state, route, demos }, async (page, vp) => {})`; helpers `box(page, selector)` → `{x,y,w,h}` or `null`, `startWorkout(page)`, `skip(page)`, `openHowto(page, fromPlayer)`; `VIEWPORTS = { phone:[390,844], short:[390,667], desk:[1440,900] }`; states `'fresh'` (no storage, date 2026-12-01) and `'busy'` (days 1-4, 6-8, 10-13 done with day 5 late and day 9 missed, date 2026-12-14).

- [ ] **Step 1: Write the harness.** It starts its own static server on a free port for the repo root, launches Chromium via `createRequire(import.meta.url)('playwright')`, and for each check opens a fresh context at `deviceScaleFactor: 1`. Dates use the app's `?debug&date=YYYY-MM-DD` parameter. State is seeded by writing `fitmas.v1` in `localStorage` before load (shape from `js/store.js` `defaultState`). When `demos: true`, use `page.route` to (a) rewrite the `js/program.js` response so `demos: { endpoint: '' }` becomes `demos: { endpoint: 'http://demos.test' }`, (b) answer `http://demos.test/exercises/*` with `tests/fixtures/exerciseapi/Glute_Bridge.json`, (c) leave `**/*.mp4` requests pending, so the band stays in its placeholder state without network access.

- [ ] **Step 2: Add two checks that must pass on today's code.**

```js
check('no-h-overflow', { viewports: ['phone', 'short', 'desk'], state: 'busy', route: ['today', 'day/8', 'progress', 'settings'] },
  async (page) => { const o = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert.equal(o, 0); });
check('player-no-scroll', { viewports: ['phone', 'short', 'desk'], state: 'busy', demos: true },
  async (page) => { await startWorkout(page); for (let i = 0; i < 6; i++) { const d = await page.evaluate(() => { const p = document.querySelector('[data-player]'); return [document.documentElement.scrollHeight - innerHeight, p.scrollHeight - p.clientHeight]; }); assert.deepEqual(d, [0, 0]); await skip(page); } });
```

(`calendar` is left out of `no-h-overflow` here because it overflows today; Task 2 adds it.)

- [ ] **Step 3: Run it.** `node tools/ui-check.mjs` → Expected: `2 checks, 0 failed`, exit 0.

- [ ] **Step 4: Document it** in `README.md`: what it is, that it needs Playwright installed outside the repo, and that it is not part of `npm test`.

- [ ] **Step 5: Commit** `test: browser layout check harness`.

---

### Task 2: Visible bugs

**Files:**
- Modify: `css/styles.css` (lines 88, 101, 328, 377, 565 and the How to block), `js/views-demo.js:24-39`, `js/app.js` (`drawHowto`, `fitPlayer`), `tests/views-demo.test.js`, `tools/ui-check.mjs`

**Interfaces:**
- Produces: CSS custom property `--pl-ctl-h` on `:root` (height of the player's control row: `4.75rem`, and `4rem` under `@media (max-height:700px)`), used by the toast now and available to later tasks.
- Changes: `demoBand()` no longer emits `<figcaption class="pl-clip-tag">`; its return shape `{ html, key, has }` is unchanged.

- [ ] **Step 1: Write failing browser checks** in `tools/ui-check.mjs`:
  - `toast-clear-of-quit` (phone, short, desk; demos on): start, press Skip, then the `#toast` box must not intersect `[data-act="pl-quit"]`, `.pl-top`, `.pl-howto` or `.pl-controls`, and `document.elementFromPoint` at Quit's centre must be the Quit button.
  - `stamp-clear-of-text` (phone, desk; busy, route `day/8`): `.stamp` box does not intersect the box of any text-bearing child of `.ticket-body`.
  - `calendar-inside-wrap` (desk; busy, route `calendar`): every `.door-tile` right edge ≤ the `.wrap` right edge + 1; also add `calendar` to `no-h-overflow`'s routes.
  - `pause-keeps-clip` (short; demos on): on a work segment whose band is visible while running, pressing Pause leaves `.pl-clip` visible and `[data-player]` without `no-room`.
  - `dialog-locks-scroll` (desk; busy, demos on): open How to from the run sheet, wheel 600px over the backdrop at (40, 450), `scrollY` stays 0.
- [ ] **Step 2: Write failing unit tests** in `tests/views-demo.test.js`: replace the assertions on `"Demo · loops"` and `"Next move · loops"` with `assert.doesNotMatch(html, /figcaption|loops/)` for work and rest bands.
- [ ] **Step 3: Run both.** `npm test` and `node tools/ui-check.mjs --only toast-clear-of-quit,stamp-clear-of-text,calendar-inside-wrap,pause-keeps-clip,dialog-locks-scroll` → Expected: all new ones FAIL.
- [ ] **Step 4: Fix.**
  - Toast in the player (`styles.css:328`): `body.is-playing .toast{top:auto;bottom:calc(var(--pl-ctl-h) + 1.6rem + env(safe-area-inset-bottom));pointer-events:none}`.
  - Stamp (`:101`): move it out of the text. `.stamp{top:.8rem;right:1.6rem;bottom:auto}` and give `.ticket-body` `padding-top` equal to the stamp's height only when it has a stamp (`.ticket:has(.stamp) .ticket-body{padding-top:1.6rem}`).
  - Calendar (`:565`): `repeat(6,minmax(0,1fr))`; phase headings get `min-width:0` and a smaller size at this breakpoint so "FINAL FORM" fits one line.
  - Ticket notches (`:88`): replace the two 51% radial masks with two side notches composited with `mask-composite:intersect` (`-webkit-mask-composite:source-in`): `radial-gradient(circle at 0 50%,#0000 .7rem,#000 calc(.7rem + .5px))` and the same at `100% 50%`.
  - Clip caption: delete the `figcaption` line and the `tag` const in `demoBand`; delete `.pl-clip-tag` rules and the `@container (max-width:290px)` rule.
  - Pause: `.pl-clock{position:relative}` already; make `.pl-paused{position:absolute;top:0;left:50%;translate:-50% 0;margin:0}`. In `fitPlayer`, skip clock children whose computed `position` is `absolute` when summing `need`.
  - Scroll lock: `html:has(dialog[open]){overflow:hidden}`.
  - Refocus: `drawHowto` focuses Close only when `document.activeElement` is not inside the dialog.
- [ ] **Step 5: Run everything.** `npm test` → all pass. `node tools/ui-check.mjs` → 0 failed.
- [ ] **Step 6: Commit** `fix: skip toast, stale clip label, stamp, calendar overflow, ticket notches, pause, dialog scroll`.

---

### Task 3: Display font and type scale

**Files:**
- Create: `assets/fonts/barlow-condensed-800-italic.woff2`, `assets/fonts/barlow-condensed-700.woff2`, `assets/fonts/OFL.txt`, `tests/css-budget.test.js`
- Modify: `css/tokens.css`, `css/styles.css` (every `font-size`, `font:` and `letter-spacing`), `index.html` (two `<link rel="preload" as="font" type="font/woff2" crossorigin>`), `tools/ui-check.mjs`

**Interfaces:**
- Produces tokens: `--display:"Barlow Condensed","Arial Narrow","Roboto Condensed",sans-serif`; `--t-hero`, `--t-d1`, `--t-d2`, `--t-title`, `--t-body`, `--t-small`, `--t-label`, `--t-micro` with the values in spec §4.1; `--track:.12em`.
- Produces classes: `.t-label` and `.t-micro` (caps, weight 800, `--track`).
- Produces in `tests/css-budget.test.js`: `const CSS = [...]` (the list of stylesheets scanned; Task 5 appends `css/ui.css`) and `declarations(prop)` → array of `{ file, value }`.

- [ ] **Step 1: Get the font files.** In a scratch directory outside the repo: `npm pack @fontsource/barlow-condensed@5` and extract `files/barlow-condensed-latin-800-italic.woff2` and `files/barlow-condensed-latin-700-normal.woff2` plus the package's `LICENSE` (copy as `OFL.txt`). Verify each `.woff2` is under 30 KB.
- [ ] **Step 2: Write the failing budget test.**

```js
test('display font is bundled and Impact is gone', () => {
  assert.doesNotMatch(tokens, /Impact|Haettenschweiler/);
  assert.equal((tokens.match(/@font-face/g) || []).length, 2);
  for (const f of ['barlow-condensed-800-italic.woff2', 'barlow-condensed-700.woff2']) assert.ok(statSync(`assets/fonts/${f}`).size < 30000);
});
test('font sizes come from the scale', () => {
  const raw = [...declarations('font-size'), ...fontShorthandSizes()].filter((d) => !/var\(--t-/.test(d.value));
  assert.ok(raw.length <= 8, raw.map((d) => d.value).join(' | '));   // fluid one-offs only (timer, ticket number, pagehead h1, cqi labels)
  for (const d of raw) assert.match(d.value, /clamp|min\(|cqi|em$/);
});
test('letter-spacing uses at most three values', () => {
  assert.ok(new Set(declarations('letter-spacing').map((d) => d.value)).size <= 3);
});
```

- [ ] **Step 3: Write failing browser checks.** `min-font-11` (phone; busy; every route, the player with demos on, and the open How to dialog): the computed `font-size` of every element with its own visible text node is ≥ 11. `font-blocked` (phone, short): abort `**/*.woff2`, then run the bodies of `no-h-overflow` and `player-no-scroll`.
- [ ] **Step 4: Run.** `npm test` → the three budget tests FAIL. `node tools/ui-check.mjs --only min-font-11` → FAIL (8.96px door tags).
- [ ] **Step 5: Implement.** Add the two `@font-face` rules (`font-display:swap`, relative `url(../assets/fonts/…)`) and the tokens. Then sweep `styles.css`:
  - Base rule: `h1` is `italic 800 var(--t-hero)`; `h2` is `700 var(--t-d1)` upright; `h3` is `700 var(--t-d2)` upright; all three uppercase. Remove `font-stretch:condensed` and weight 900 everywhere.
  - Loud style (800 italic uppercase) stays only on: `h1`, `.ticket .number`, `.timer`, `.btn-start`, `.pl-name`, `.stamp`, `.pl-paused`, door numbers.
  - `.coach blockquote p` becomes `italic 600` in `--body`.
  - Buttons use `--body` 800 at `--t-title` or `--t-label`.
  - Every caps micro-label maps to `--t-label` or `--t-micro` with `--track`.
- [ ] **Step 6: Run everything.** `npm test` → pass. `node tools/ui-check.mjs` → 0 failed.
- [ ] **Step 7: Look at it.** `node tools/ui-check.mjs --shots <scratch dir>`; open the Today, calendar, player and done screenshots at phone and desktop size and confirm headings no longer all shout and nothing wraps badly. Fix what you see before committing.
- [ ] **Step 8: Commit** `feat: bundled display font and an eight-step type scale`.

---

### Task 4: Borders, radii, spacing, dashes, stripes

**Files:**
- Modify: `css/tokens.css`, `css/styles.css`, `tests/css-budget.test.js`

**Interfaces:**
- Produces tokens: `--bw-hair:1px`, `--bw:2px`, `--bw-strong:3px`, `--radius-chip:.25rem`, `--radius:.5rem`, `--radius-card:1rem`, `--space-5:1.25rem`.

- [ ] **Step 1: Write the failing budget tests.**

```js
test('radii come from three tokens', () => {
  for (const d of declarations('border-radius')) assert.match(d.value, /^(var\(--radius(-chip|-card)?\)|50%|0|inherit)( (var\(--radius(-chip|-card)?\)|0))*$/, `${d.file}: ${d.value}`);
});
test('border widths come from tokens', () => {
  assert.doesNotMatch(allCss, /\b\d+px (solid|dashed|dotted)\b/);
});
test('strong borders are rare', () => assert.ok(count(/var\(--bw-strong\)/g) <= 8));
test('dashed and dotted lines are rare', () => assert.ok(count(/\b(dashed|dotted)\b/g) <= 6));
test('the left stripe belongs to the coach', () => {
  const stripes = rulesMatching(/border-left:\s*6px|border-left:[^;]*var\(--stripe\)/);
  assert.deepEqual(stripes.map((r) => r.selector), ['.coach']);
});
test('spacing uses the scale', () => assert.ok(count(/var\(--space-/g) >= 60));
```

(Add `--stripe:6px` to tokens for the coach stripe so the border-width test stays strict.)

- [ ] **Step 2: Run.** `npm test` → all six FAIL.
- [ ] **Step 3: Sweep `styles.css`** following spec §4.2:
  - `--bw-strong` only on `.btn-start`, `.door-tile.is-today`, `.player`, `.stamp`, `.pagehead` rule, the active tab/nav marker.
  - `--bw` on buttons, inputs, `.swap`, `.choice`.
  - Everything else: hairline `var(--bw-hair) solid var(--line)` or no border, with fill contrast instead (`--paper`, `--cream-deep`, `--pine-tint`).
  - Dashed stays only on: `.door-tile.is-missed`, `.key.is-missed`, `.badge` locked state, `.player.is-paused`. Replace the rest (statline dividers, block separators, backup card, empty state, streakbox, `.btn-start-time`, `.swap-note`, `.pl-note`, `.nextdoor` and locked-door inset outlines) with hairlines or spacing.
  - Remove the 6px stripe from `.toast` and `.award` (toast: solid pine with a lime `--t-label` kicker is not needed; plain pine fill).
  - Replace literal paddings, margins and gaps with `--space-*` where the value is within 2px of a step; keep `clamp()` page paddings.
- [ ] **Step 4: Run everything.** `npm test` → pass. `node tools/ui-check.mjs` → 0 failed.
- [ ] **Step 5: Look at it** (screenshots as in Task 3, all routes, phone and desktop). The page should read as filled surfaces with a few strong outlines, not a grid of boxes.
- [ ] **Step 6: Commit** `refactor: border, radius and spacing tokens; dashes and stripes get one meaning each`.

---

### Task 5: Shared components

**Files:**
- Create: `css/ui.css`, `js/views-ui.js`, `tests/views-ui.test.js`
- Modify: `index.html` (link `css/ui.css` after `tokens.css`), `tests/css-budget.test.js` (append `css/ui.css` to `CSS`), `css/styles.css` and `js/views.js` (replace `.tag`, `.coach-tag`, `.pl-next-k`, `.door-tag` usage with `.chip`; history rows with `lrow`)

**Interfaces:**
- Produces in `js/views-ui.js` (all pure, all escape their text arguments; `html`-suffixed arguments are trusted markup):
  - `chip(text, kind = '')` → `<span class="chip chip-KIND">…</span>`; kinds `'solid' | 'lime' | 'line' | ''`.
  - `initials(name)` → 1-2 uppercase letters from the first and last word, by code point; `'?'` for an empty name.
  - `avatar(name)` → `<span class="avatar" aria-hidden="true">SL</span>`.
  - `lrow({ leadHtml = '', title, meta = '', endHtml = '', cls = '' })` → `<li class="lrow …"><span class="lrow-lead">…</span><span class="lrow-main"><b class="lrow-title" title="…">…</b><span class="lrow-meta">…</span></span><span class="lrow-end">…</span></li>`; empty lead, meta or end spans are omitted.
  - `status(text, kind = 'ok')` → `<p class="status is-KIND">…</p>`; kinds `'ok' | 'wait' | 'off'`.
  - `sheet({ kicker, title, titleId, bodyHtml, footerHtml = '', closeAttr, closeLabel = 'Close' })` → `<div class="sheet-bar"><div><p class="kicker">…</p><h2 id="…">…</h2></div><button type="button" class="sheet-close" CLOSEATTR>…</button></div><div class="sheet-body">…</div>` plus `<div class="sheet-foot">…</div>` when a footer is given.
- Produces CSS classes in `css/ui.css` per spec §4.3: `.chip*`, `.card*`, `.lrow*`, `.avatar`, `.status*`, `.sheet`, `.sheet-inner`, `.sheet-bar`, `.sheet-close`, `.sheet-body`, `.sheet-foot`.

- [ ] **Step 1: Write failing tests** in `tests/views-ui.test.js`:

```js
test('initials', () => {
  assert.equal(initials('Sam Lee'), 'SL'); assert.equal(initials('coach'), 'C');
  assert.equal(initials('  '), '?'); assert.equal(initials('Ana María de la Cruz'), 'AC');
  assert.equal(initials('😀 Smith'), '😀S');
});
test('every helper escapes its text', () => {
  const x = '<b>"x"&';
  for (const html of [chip(x), avatar(x), status(x), lrow({ title: x, meta: x }), sheet({ kicker: x, title: x, titleId: 't', bodyHtml: '', closeAttr: 'data-x' })]) assert.doesNotMatch(html, /<b>"x"/);
});
test('lrow keeps a 30-character title on one line and exposes it in full', () => {
  const name = 'Bartholomew Featherstonehaugh!';
  const html = lrow({ title: name, meta: '4 days' });
  assert.match(html, new RegExp(`class="lrow-title" title="${name}"`));
});
test('lrow omits empty slots; sheet has a labelled title and a close hook', () => {
  assert.doesNotMatch(lrow({ title: 'A' }), /lrow-lead|lrow-meta|lrow-end/);
  const s = sheet({ kicker: 'How to', title: 'Plank', titleId: 'howto-title', bodyHtml: '<p>x</p>', closeAttr: 'data-howto-close' });
  assert.match(s, /<h2 id="howto-title">Plank<\/h2>/); assert.match(s, /<button type="button" class="sheet-close" data-howto-close>/);
});
```

- [ ] **Step 2: Write a failing browser check** `lrow-truncates` (phone at 320 wide too; busy, route `progress`): no `.lrow` is wider than its list, and `.lrow-title` has `text-overflow: ellipsis`.
- [ ] **Step 3: Run.** `npm test` → FAIL (module not found).
- [ ] **Step 4: Implement** `js/views-ui.js` and `css/ui.css`. `.lrow{min-height:3.5rem}`; `.lrow-main{min-width:0}`; `.lrow-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`; `.avatar` is 2.25rem, `50%`, pine-tint fill; `.status::before` is a .5rem dot (pine for ok, muted for wait, cranberry-deep for off); `.sheet` is a bottom sheet under 700px (`max-height:88dvh`, top corners `--radius-card`, no side or bottom margin, bottom padding includes the safe area) and a 40rem centred card from 700px; `.sheet-bar` is sticky.
- [ ] **Step 5: Adopt.** Replace existing tag-like spans with `chip()` and the Progress history list with `lrow()`. Do not change run-sheet row markup (tests pin it).
- [ ] **Step 6: Run everything.** `npm test` → pass. `node tools/ui-check.mjs` → 0 failed.
- [ ] **Step 7: Commit** `feat: shared chip, card, list row, avatar, status and sheet`.

---

### Task 6: Player layout with the clip

**Files:**
- Modify: `css/styles.css` (player block), `js/views-session.js:150-200`, `js/app.js` (`fitPlayer` only if the clock's measured children change), `tests/views.test.js`, `tests/views-demo.test.js`, `tools/ui-check.mjs`

**Interfaces:**
- Consumes: `--pl-ctl-h` (Task 2), tokens (Tasks 3-4), `chip()` (Task 5).
- Changes copy: at rest, `h1.pl-name` holds the next move's name (falls back to `Rest` when there is no next work segment) and the label line reads `Rest`; the next-up line starts with `Then` instead of `Next up` / `After that:`.

- [ ] **Step 1: Write failing browser checks** (demos on, busy):
  - `timer-stable` (phone, short, desk): start; over 10 segments reached with Skip, the bottom edge of `[data-timer]` varies by ≤ 2px and its computed `font-size` never changes; the top of `.pl-nextbox` varies by ≤ 2px.
  - `howto-btn-44` (phone, short): `.pl-howto` is ≥ 44 tall and ≥ 44 wide, lies inside `.pl-clip`, and its background is not lime (`rgb(217, 245, 100)`).
  - `clip-under-name` (phone): order of tops is `.pl-name` < `.pl-clip` < `.pl-cue` < `[data-timer]`; on a no-clip move `.pl-coach` sits between `.pl-name` and `.pl-cue` when visible.
  - Extend `player-no-scroll` with viewports `[320,568]`, `[390,560]` and `[844,390]`.
  - Extend `pause-keeps-clip` to `phone`.
- [ ] **Step 2: Update unit tests first** (they should fail): in `tests/views.test.js`, the rest-state assertion `<h1 class="pl-name">Rest</h1>` becomes "the rest `h1` is the next work segment's name"; add an assertion that the rest label contains `Rest` and the next line starts with `Then`.
- [ ] **Step 3: Run.** New checks and updated tests FAIL.
- [ ] **Step 4: Implement.**
  - `.pl-clock{justify-content:flex-end}`.
  - Flex `order`: top 1, live 2, demo 3, coach 3, cue 4, clock 5, next 6, quit 7, controls 8 (DOM order unchanged).
  - Clip frame: `.pl-clip{border:var(--bw) solid currentColor;border-radius:var(--radius)}`.
  - `.pl-howto{min-height:var(--tap);min-width:var(--tap);background:var(--cream);color:var(--pine);border:var(--bw) solid var(--pine);border-radius:var(--radius-chip)}`; same recipe for `.pl-clip-play`, which also drops the `.55` opacity state (use the label change only).
  - Focus over footage: `.pl-clip :focus-visible{outline:3px solid var(--cream);outline-offset:2px;box-shadow:0 0 0 5px var(--pine)}` (this is the one allowed non-flash `box-shadow`).
  - Rest copy in `views-session.js` as described under Interfaces.
- [ ] **Step 5: Run everything.** `npm test` → pass. `node tools/ui-check.mjs` → 0 failed.
- [ ] **Step 6: Look at it** with real clips. Serve a scratch copy with `demos.endpoint` pointed at `node tools/dev-worker.mjs` (see README "Try it locally first"; do not commit the endpoint) and review work/rest/paused with and without a clip at 390x844, 390x667 and 1440x900.
- [ ] **Step 7: Commit** `feat: player keeps the timer still, frames the clip, and names the next move at rest`.

---

### Task 7: How to sheet and run-sheet Demo label

**Files:**
- Modify: `js/views-demo.js` (`howToSheet`), `js/views.js:171-225` (`moveRow`, `runSheet`), `js/app.js:202-258` (dialog class), `css/styles.css` (How to block, `.move-howto`), `tests/views-demo.test.js`, `tools/ui-check.mjs`

**Interfaces:**
- Consumes: `sheet()`, `chip()` from `js/views-ui.js`; `.sheet*`, `.card-note`, `.coach` styles.
- Changes: `howToSheet(move, data, opts)` keeps its signature; its output is `sheet({ kicker: 'How to', title: move.name, titleId: 'howto-title', closeAttr: 'data-howto-close', bodyHtml })`. The dialog element gets `class="sheet howto"` and its first child keeps class `howto-inner` (add `sheet-inner`).
- Changes: `moveRow(idx, { …, ref, demo = false })`; when `ref` is set and `demo` is true it appends `chip('Demo', 'line')` after the name button. `runSheet` passes `demo: !!(ctx.demos && demoView(ctx.demos.get(id)).clip && !ctx.demos.bad.has(id))`.

- [ ] **Step 1: Write failing unit tests** in `tests/views-demo.test.js`:
  - The title sits in the bar: `/<div class="sheet-bar">.*<h2 id="howto-title">Glute bridge<\/h2>.*data-howto-close/s`, and `id="howto-title"` appears exactly once.
  - Body order by first index: clip, `Works`, overview, `Steps`, `Tips`, `Common mistakes`, `Safety`, `Fitmas cue`, `exerciseapi.dev`.
  - `Safety` is the only `card-note`; `Tips` and `Common mistakes` contain no `card` class; `Fitmas cue` is inside a `coach` block.
  - The video has `controls` in both normal and still mode; `autoplay` only in normal mode.
  - Run sheet: a row whose move has a known clip contains `chip-line">Demo<`; a row whose data is `null` or `undefined`, and every row when `ctx.demos` is null, contains no `Demo` chip. Update the existing off/on equality helper so it strips `<span class="chip chip-line">Demo</span>` as well as swapping the button.
- [ ] **Step 2: Write failing browser checks** (busy, demos on):
  - `sheet-bottom-on-phone` (phone, short): the open dialog's bottom edge equals the viewport height and its left edge is 0. (desk): it is horizontally centred and 640 wide.
  - `sheet-title-pinned` (phone): after scrolling `.sheet-body`'s scroll container to the end, `#howto-title` is still inside the viewport.
  - `sheet-height-steady` (phone): the dialog's height when opened for a move with no data is ≥ 50% of the viewport.
  - `runsheet-hit-44` (phone; route `today`): every `button.move-howto` is ≥ 44 tall; computed `text-decoration-line` is `none`.
  - `sheet-close-reach` (phone): `.sheet-close` is ≥ 44x44.
- [ ] **Step 3: Run.** All new ones FAIL.
- [ ] **Step 4: Implement** per spec §4.5. `.move-howto{min-height:var(--tap);display:inline-flex;align-items:center;text-decoration:none}` and remove its `::after`. Delete the `.howto-callout`, `.howto-bar`, `.howto-close`, `.howto-note` dashed and `.howto-cue` top-rule styles that `.sheet`, lists and `.coach` replace. `.sheet.howto .sheet-inner{min-height:50dvh}` under 700px.
- [ ] **Step 5: Run everything.** `npm test` → pass (including `feature off…` and `moves without a clip…`). `node tools/ui-check.mjs` → 0 failed.
- [ ] **Step 6: Commit** `feat: How to as a shared sheet with a pinned title; Demo label on run-sheet rows that have a clip`.

---

### Task 8: Bottom tab bar on phones

**Files:**
- Modify: `css/styles.css` (header/nav block, footer, toast), `tools/ui-check.mjs`

**Interfaces:**
- Produces: `--tabbar-h` on `:root` (`calc(3.5rem + env(safe-area-inset-bottom))` under 700px, `0px` from 700px), consumed by `main`, `footer` and `.toast`.

- [ ] **Step 1: Write failing browser checks** (busy):
  - `tabbar-phone` (phone, short): `nav` bottom edge equals the viewport height; each of the four links is ≥ 48 tall and a quarter of the width; the current page's link has `aria-current="page"`. (desk): `nav` top is < 100.
  - `tabbar-clear` (phone; every route): after scrolling to the end, the footer's bottom edge is ≤ the `nav` top edge; a toast (trigger with a swap on Today) has its bottom edge ≤ the `nav` top edge.
  - `tabbar-hidden-in-player` (phone): after Start, `nav` is not visible.
- [ ] **Step 2: Run.** FAIL.
- [ ] **Step 3: Implement** under `@media (max-width:699px)`: `.top nav{position:fixed;inset:auto 0 0 0;z-index:10;background:var(--cream);border-top:var(--bw-hair) solid var(--pine);padding-bottom:env(safe-area-inset-bottom)}`; links 3.5rem tall, `--t-label` caps; the active marker is a `--bw-strong` pine top border. `body{padding-bottom:var(--tabbar-h)}`; `.toast{bottom:calc(var(--tabbar-h) + var(--space-4))}`. The brand row stays at the top.
- [ ] **Step 4: Run everything.** Both commands pass.
- [ ] **Step 5: Commit** `feat: bottom tab bar on phones`.

---

### Task 9: Today makes room; rank shows progress

**Files:**
- Modify: `js/views.js` (`rankTitle` → `rankLabel`, `statline`, `backupCard`, `todayOpen`, `todayDone`, `preStart`, the missed notice), `js/views-session.js:271,301`, `css/styles.css`, `tests/views.test.js`, `tools/ui-check.mjs`

**Interfaces:**
- Produces in `js/views.js`: `rankEarned(ctx)` → the last earned rank's name or `null`; `rankLabel(ctx)` → `rankEarned(ctx)` or, when none is earned, `` `${next.name} ${next.count}/${next.of}` `` for the first unearned rank from `ranks()`. `rankTitle` is removed; every caller moves to one of the two (`storyData` uses `rankEarned`).
- Consumes: `status()` from `js/views-ui.js`.

- [ ] **Step 1: Write failing unit tests** in `tests/views.test.js`:

```js
test('rank label shows progress until a rank is earned, for any program', () => {
  for (const program of [P, ...forkStubs]) {
    const first = ranks(program, defaultState(program, 1))[0];
    const fresh = views.makeCtx({ program, state: defaultState(program, 1), now: at(program.startDate), plan: buildPlan(program, 1) });
    assert.equal(views.rankLabel(fresh), `${first.name} 0/${first.of}`);
    assert.equal(views.rankEarned(fresh), null);
  }
});
test('no screen says Unranked', () => { /* loop the existing ROUTES x DATES x states sweep and assert.doesNotMatch(html, /Unranked/) */ });
test('today: one meta line for streak, best and rank; the backup notice comes after the run sheet', () => {
  /* todayOpen html: exactly one .status line containing "Streak", "Best" and rankLabel; index of 'data-act="backup-export"' > index of 'Run sheet' */
});
```

- [ ] **Step 2: Write a failing browser check** `today-room-for-crew` (phone): fresh state on 2026-12-01, the bottom edge of the Start button's meta line is ≤ 400; busy state with today done, the bottom edge of the result meta line is ≤ 470; busy state with a missed day, the missed notice is ≤ 56 tall.
- [ ] **Step 3: Run.** FAIL.
- [ ] **Step 4: Implement** per spec §4.7. Order in `todayOpen`: ticket, Start, meta line (`status()`), coach (compact), run sheet, backup notice. The missed notice and the backup notice are single-line `.card-note` rows with their existing `data-act` buttons as text links. `todayDone`: status, finished time and swaps collapse into one `status()` line.
- [ ] **Step 5: Run everything.** Both commands pass.
- [ ] **Step 6: Commit** `feat: Today leaves the first screen free under the workout card; rank shows progress`.

---

### Task 10: Done, Over and Calendar states

**Files:**
- Modify: `js/views-session.js` (`awardsBlock`, `done`), `js/views.js` (`endLine`, `doorTile`, `.nextdoor` markup if it carries the handle), `js/program.js` (coach contexts), `tests/fork-stubs.js` (if stubs list contexts), `css/styles.css`, `tests/views.test.js`

**Interfaces:**
- Produces: coach context `overShort` in every voice in `js/program.js`:
  - savage: `"The month ended. Your excuses didn't. Run it again and open every damn door."`, `"Time's up. Some doors stayed shut. Go again and finish what you started."`
  - clean: `"The month ended with doors still shut. Run it again and open every one."`, `"Time's up. Go again and finish what you started."`
- Changes: `awardsBlock(list)` renders the first award as today and the rest inside `<details class="awards-more"><summary>N more</summary>…</details>`.

- [ ] **Step 1: Write failing unit tests:**
  - Over, not all done (busy state on 2027-01-02): the coach line is one of the `overShort` lines for the state's voice, and the HTML does not contain any `done`-context line. Update `finale only when every day is done; otherwise the plain done line` to expect `overShort`.
  - Done with three fresh awards: exactly one `.award` before `<details`, and the summary reads `2 more`. With one award there is no `<details`.
  - Done order: index of the coach block < index of the first award < index of the stats grid < index of the notes field.
  - Calendar: a late tile's class list has `is-late` and its HTML has no error wording changes (label stays `Late`).
- [ ] **Step 2: Run.** FAIL.
- [ ] **Step 3: Implement.** `endLine` uses `overShort` when the challenge is over and not all days are done. Done screen order per spec §4.8. CSS: `.door-tile.is-late` and `.key.is-late` use `--pine-tint` fill with a `--bw` pine border; `.door-tile.is-locked` loses `::after` and the dashed outline (hairline border on `--cream-deep`); `.nextdoor` loses its `::after` handle and dashed outline; missed-day numbers lose the strikethrough (the dashed border and "Missed" label carry it).
- [ ] **Step 4: Run everything.** Both commands pass.
- [ ] **Step 5: Commit** `feat: done screen leads with one award; honest end line; late days stop looking like errors`.

---

### Task 11: Progress page

**Files:**
- Modify: `js/views.js:495-590` (`progress`), `css/styles.css`, `tests/views.test.js`, `tools/ui-check.mjs`

**Interfaces:**
- Consumes: `lrow()`, `chip()`, `.card*`.

- [ ] **Step 1: Write failing tests.** Unit: earned badges render before a `<details class="badges-locked">` whose summary reads `` `${locked} locked` ``; with nothing earned there is no badge outside the details; with everything earned there is no details element. Rank ladder items are `lrow` items with `count/of` in `lrow-end`. Browser check `progress-height` (phone; fresh): `document.documentElement.scrollHeight` ≤ 2200.
- [ ] **Step 2: Run.** FAIL.
- [ ] **Step 3: Implement** per spec §4.8. The benchmarks and history empty states become one `.card-note` each with their coach line kept.
- [ ] **Step 4: Run everything.** Both commands pass.
- [ ] **Step 5: Commit** `feat: shorter Progress page with locked badges tucked away`.

---

### Task 12: Logo, lock, badge icons, ornament

**Files:**
- Create: `js/icons.js`, `assets/ornament.svg`, `tests/icons.test.js`
- Modify: `index.html` (brand mark and favicon), `css/styles.css` (`.tree`, lock glyph, `.badge-mark` removal, `.sticker`), `js/views.js` (badge tiles, over screen image), `js/views-session.js` (`awardsBlock` icon), `tests/views.test.js`

**Interfaces:**
- Produces in `js/icons.js`: `icon(name, size = 24)` → an inline `<svg class="icon" width height viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">…</svg>`, or `''` for an unknown name; `BADGE_ICON` → `{ [badgeId]: iconName }` with one entry per id that `badges(PROGRAM, state, now)` can return; `TREE_PATHS` → the three polygons of the tree mark (shared by the header SVG and `assets/ornament.svg`).
- Tree mark geometry (viewBox `0 0 32 32`, wrapped in `transform="skewX(-10)"` with origin at the base): `16,3 23,12 9,12`, `16,9 26,21 6,21`, `16,16 29,29 3,29`.

- [ ] **Step 1: Write failing tests.**

```js
test('every badge has an icon', () => {
  for (const b of badges(PROGRAM, busyState(), at('2026-12-14'))) {
    assert.ok(BADGE_ICON[b.id], b.id); assert.match(icon(BADGE_ICON[b.id]), /^<svg class="icon"[^>]*aria-hidden="true"/);
  }
});
test('unknown icons render nothing', () => assert.equal(icon('nope'), ''));
test('progress and done show icons, not letter codes', () => { /* html has no "badge-mark" and contains '<svg class="icon"' in each .badge and .award */ });
test('over screen uses the svg ornament', () => { /* html contains 'assets/ornament.svg' and not 'ornament.jpg' */ });
```

Browser check `brand-mark` (phone, desk): `.brand svg.tree` exists and is ≥ 24x24; no element has a computed `clip-path` other than `none`.
- [ ] **Step 2: Run.** FAIL.
- [ ] **Step 3: Implement.** Header: `<svg class="tree" viewBox="0 0 32 32" aria-hidden="true">` with the three polygons, `fill="currentColor"`. Favicon: the same polygons in lime on a pine rounded square. Lock glyph: `.door-tile.is-locked .door-info::after` and `.badge:not(.is-earned) .badge-state::before` use a `mask` from an inline lock SVG data URI with `background:currentColor`, 14px. `assets/ornament.svg`: a cranberry bauble with a pine cap and loop and the tree mark in cream, transparent background; `.sticker` loses `mix-blend-mode`. Story card code is not touched.
- [ ] **Step 4: Run everything.** Both commands pass.
- [ ] **Step 5: Look at it.** Zoom screenshots of the header at 1x and 2x, a locked door, an earned and a locked badge, and the Over screen.
- [ ] **Step 6: Commit** `feat: redrawn tree mark, lock glyph, badge icons and a clean ornament`.

---

### Task 13: Focus, final checks, documents

**Files:**
- Modify: `css/styles.css` (focus rules), `README.md`, `docs/superpowers/specs/2026-12-01-exercise-demos-design.md` (a short "Superseded by the UI refresh" note listing: clip tag removed, title in the sheet header, coach line position, rest headline), `tools/ui-check.mjs`

- [ ] **Step 1: Write a failing browser check** `focus-visible-on-pine` (phone; busy; routes `progress`, `settings`, and the done screen): tab to each focusable element inside `.card-pine`, `.about`, `.award` and `.ticket`; the computed `outline-color` is lime or cream, never `rgb(150, 49, 66)`.
- [ ] **Step 2: Run.** FAIL.
- [ ] **Step 3: Implement.** One rule lists every pine surface for the lime ring; remove the scattered overrides it replaces.
- [ ] **Step 4: Add `tap-targets`** (phone, short; every route, player, open sheet): every visible `a, button, input, select, summary, label.choice` is ≥ 44x44, except inline text links inside paragraphs and the visually hidden skip link and switch inputs. Fix anything it finds.
- [ ] **Step 5: Run the full suite.** `npm test` → all pass. `node tools/ui-check.mjs` → 0 failed at all viewports.
- [ ] **Step 6: Update `README.md`:** a short "Design system" section (tokens, `css/ui.css` pieces, the two guards) and the file list.
- [ ] **Step 7: Run `/impeccable critique`** on the branch with demos switched on in a scratch copy. Target: at least 32/40 and no P0 or P1 issues. Fix P0/P1 findings in this task; list anything smaller in the final report.
- [ ] **Step 8: Commit** `feat: visible focus on pine surfaces; tap-target guard; docs` and push.
