#!/usr/bin/env node
// Fitmas browser layout checks. Dev-only: not part of `npm test`, nothing here ships to users.
//
//   node tools/ui-check.mjs                         run every check
//   node tools/ui-check.mjs --only a,b              run only the checks named a and b
//   node tools/ui-check.mjs --shots <dir>           also save PNGs, plus a screenshot pass (see SCENES)
//
// Exit codes: 0 every check passed, 1 at least one failed, 2 the harness itself could not run
// (Playwright or Chromium missing, bad flags). The last line is always `N checks, M failed`.
//
// Playwright is NOT a dependency of the repo. It is expected to be installed globally; this file
// loads it with createRequire so it works from any directory. No network is used: the app is served
// from a throwaway local server, every other host is blocked, and the exercise demos Worker is
// faked inside the browser (see `demos: true`).
//
// This file is large on purpose (one file, no build). Run one check with `--only name`, e.g.
// `node tools/ui-check.mjs --only timer-stable,tap-targets`; an unknown name lists every check.
// Nothing is exported: importing this file would run main(). The check groups, in file order
// (find each by its `// ----------` heading):
//   layout        no-h-overflow (+ -ends), player-no-scroll, font-blocked, today/progress page checks
//   player        quip (messages in the next-up row), nothing overlaps, How to on small phones, keys, balance,
//                 paused stamp, timer-stable*, clip, cue and coach room, rest chip, quit-confirm-focus-ring,
//                 player-quip-not-clipped, player-quit-confirm-stable
//   sheets        How to sheet position, height, close reach, run-sheet Demo chip
//   tab bar       tabbar-phone, -desk, -focus-clear, -clear, -hidden-in-player
//   done / over   done-*, calendar-late-not-error, over-not-complete, today-states
//   type          min-font-11 (no text under 11px, every page and the player)
//   components    lrow-*, brand-mark, lock-glyph
//   focus & taps  focus-visible-on-pine, focus-ring-per-pine-surface, tap-targets*
//   shots-*       screenshot scenes, run only with --shots <dir>
//
// HOW TO ADD A CHECK (near "CHECKS" at the bottom):
//
//   check('name', { viewports: ['phone', [320, 568]], state: 'busy', route: ['today'], demos: true },
//     async (page, vp) => { /* assert with node:assert; page is a Playwright Page */ });
//
//   viewports  names from VIEWPORTS or [width, height] pairs. Default ['phone'].
//   state      'fresh' (default) or 'busy', see STATES, or a list of both: the check then runs once per state.
//   route      one hash route or a list. The check runs once per route (and per viewport).
//              Omit it and the check starts on #today; use startWorkout(page) to get to the player.
//   demos      true turns exercise demos on in the page (faked, offline). Default off.
//   block      URL patterns (strings or RegExps) to abort, e.g. [/\.woff2$/] to test a blocked font.
//   demoDelay  ms to hold back every fake /exercises/<id> answer (needs demos: true), to test the loading state.
//   shots      'auto' (default) saves one full-page PNG when the run ends; 'own' means the check
//              calls shot(page, 'tag') itself when it wants pictures. Every shot first waits until the
//              player's segment flash is over and no toast is up (washed-out pictures otherwise).
//   toastShots true when the toast is the subject: shots then keep it (they still skip the flash).
//   only       'shots' makes it a screenshot-pass scene: it runs only when --shots is given.
//
// A run FAILS when the page throws, logs a console error, gets a >= 400 answer from the app's own server,
// or a same-origin request fails that the check did not `block` on purpose.
//
// Each run gets a fresh browser context (own localStorage, deviceScaleFactor 1), so checks cannot
// leak into each other. Failures print `FAIL <check> @<viewport>[ <route>]: <message>`.

import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { extname, join, normalize, resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KEY = 'fitmas.v1'; // localStorage key (js/store.js)
const FAKE_ENDPOINT = 'http://demos.test'; // what demos: true points program.js at
const FIXTURE = join(ROOT, 'tests/fixtures/exerciseapi/Glute_Bridge.json'); // answers every /exercises/<id>
let fixtureBody = ''; // read once in main()

// ---------- viewports and states ----------

const VIEWPORTS = { phone: [390, 844], short: [390, 667], desk: [1440, 900] };

// Both states seed `fitmas.v1` before the app loads and pin the date with ?debug&date=.
// 'fresh': a first visit on 1 Dec 2026 (Day 1 is today). The only thing stored is the plan seed, so the
//          plan and the coach lines are the same on every run; a stored seed alone loads as exactly the
//          state a first visit makes (tests/store.test.js: "a stored seed alone is a first visit").
// 'busy':  14 Dec 2026 (Day 14 is today). Days 1-4, 6-8 and 10-13 are done, Day 5 was done late,
//          Day 9 was missed. Fixed seed, so the plan is the same on every run.
const START = '2026-12-01'; // program.startDate
const dayDate = (n) => {
  const [y, m, d] = START.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n - 1)).toISOString().slice(0, 10);
};
const record = (n, late = false) => ({ completedAt: `${dayDate(n)}T18:00:00.000Z`, late, swaps: {}, notes: '' });
const STATES = {
  fresh: { date: '2026-12-01', storage: { version: 1, seed: 20261201 } },
  busy: {
    date: '2026-12-14',
    storage: {
      version: 1,
      seed: 20261201,
      days: Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13].map((n) => [n, record(n, n === 5)])),
    },
  },
  // 'long': 16 Dec 2026 (Day 16 is today, days 1-15 done). With the fixed seed Day 16's plan has the longest
  // next-up lines in the program ("Rest 0:20, then Slow backpack good morning"); no hand-made markup.
  long: {
    date: '2026-12-16',
    storage: {
      version: 1,
      seed: 20261201,
      days: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [i + 1, record(i + 1)])),
    },
  },
  // 'busy-done': the busy state with today (Day 14) finished at 18:00.
  'busy-done': {
    date: '2026-12-14',
    storage: {
      version: 1,
      seed: 20261201,
      days: Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14].map((n) => [n, record(n, n === 5)])),
    },
  },
  // 'missed': 10 Dec 2026 (Day 10 is today); Day 9 was missed, Days 1-8 are done (so the backup note shows too).
  missed: {
    date: '2026-12-10',
    storage: { version: 1, seed: 20261201, days: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, record(i + 1)])) },
  },
  // 'award-one': Day 1 just finished, so the done screen has exactly one award ("First door").
  'award-one': { date: '2026-12-01', storage: { version: 1, seed: 20261201, days: { 1: record(1) } } },
  // 'rank-long': Days 1-25 done on 25 Dec: the rank cell reads "Performance", the longest rank name before the last.
  'rank-long': {
    date: '2026-12-25',
    storage: { version: 1, seed: 20261201, days: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [i + 1, record(i + 1)])), badgesSeen: [] },
  },
  // 'before': the day before Day 1. 'over': after Day 30, with Days 1-11 done.
  before: { date: '2026-11-28', storage: null },
  // 'over-none': after Day 30 with no day done at all.
  'over-none': { date: '2027-01-05', storage: { version: 1, seed: 20261201, days: {} } },
  over: {
    date: '2027-01-05',
    storage: { version: 1, seed: 20261201, days: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [i + 1, record(i + 1)])) },
  },
};

// ---------- command line ----------

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i === -1) return null;
  const v = args[i + 1];
  if (!v || v.startsWith('--')) die(`${name} needs a value`);
  return v;
};
function die(msg) { console.error(`ui-check: ${msg}`); process.exit(2); }

const badFlag = args.find((a) => a.startsWith('--') && !['--only', '--shots'].includes(a));
if (badFlag) die(`unknown flag ${badFlag}`);
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--only' || args[i] === '--shots') i++; // its value
  else if (!args[i].startsWith('--')) die(`unexpected argument ${args[i]} (flags: --only a,b  --shots <dir>)`);
}
const only = flag('--only') ? flag('--only').split(',').map((s) => s.trim()).filter(Boolean) : null;
const shotsDir = flag('--shots') ? resolve(flag('--shots')) : null;

// ---------- Playwright (loaded from wherever it is installed globally) ----------

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch (err) {
  console.error('ui-check: cannot load Playwright. Install it outside the repo (it is not a dependency).');
  console.error(String(err && err.message).split('\n')[0]);
  process.exit(2);
}

// ---------- static server for the repo root ----------

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain',
};

function serve() {
  const server = createServer(async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = normalize(join(ROOT, p));
      if (file !== ROOT.replace(/[\\/]$/, '') && !file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep)) throw new Error('outside');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

// ---------- check registry ----------

const checks = [];
function check(name, opts, fn) {
  checks.push({ name, opts: { viewports: ['phone'], state: 'fresh', shots: 'auto', ...opts }, fn });
}

const vpOf = (v) => {
  if (Array.isArray(v)) return { name: `${v[0]}x${v[1]}`, w: v[0], h: v[1] };
  assert.ok(VIEWPORTS[v], `unknown viewport ${v}`);
  return { name: v, w: VIEWPORTS[v][0], h: VIEWPORTS[v][1] };
};
const slug = (s) => String(s).replace(/[^a-z0-9.-]+/gi, '-').replace(/^-+|-+$/g, '');

// ---------- helpers for checks ----------

const run = { shotsDir: null, label: '', n: 0, demo: { inflight: 0, answered: 0 } }; // the run in progress (one at a time)

// Two animation frames: whatever the app just changed has been laid out and painted.
const settle = (page) => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));

// With demos on: wait until the app has had its fixture answers (at least one, unless the page asks for
// none within `first` ms) and none is in flight, then settle, so a clip band exists before it is measured.
async function demosQuiet(page, first = 0) {
  if (!run.demoOn) return settle(page);
  const end = Date.now() + first;
  for (;;) {
    const d = run.demo;
    if (d.inflight === 0 && (d.answered > 0 || Date.now() >= end)) break;
    if (Date.now() > end + 8000) throw new Error('exercise demo requests never finished');
    await page.waitForTimeout(25);
  }
  await page.waitForTimeout(40); // the page handles the last answer
  await settle(page);
}

// Bounding box of the first visible match, or null when nothing matches or it is not rendered.
async function box(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el || el.getClientRects().length === 0) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }, selector);
}

// Wait until the player's segment-change flash has ended and (unless keepToast) no toast is showing.
async function quietForShot(page, keepToast) {
  await page.waitForFunction((keep) => {
    if (document.querySelector('.pl-flash.is-on')) return false;
    if (document.getAnimations().some((a) => a.playState === 'running' && a.effect?.target?.closest?.('.pl-flash, #toast'))) return false;
    const t = document.querySelector('#toast');
    return keep || !t || !t.textContent.trim();
  }, keepToast, { timeout: 7000 }).catch(() => {}); // a picture with the toast beats no picture
  await settle(page);
}

// Full-page PNG into the --shots folder, named after the run. Does nothing without --shots.
async function shot(page, tag = '') {
  if (!run.shotsDir) return;
  await quietForShot(page, run.toastShots);
  const file = join(run.shotsDir, `${run.label}${tag ? `__${slug(tag)}` : ''}.png`);
  await page.screenshot({ path: file, fullPage: true });
}

const player = (page) => page.locator('[data-player]');

// From Today, press Start and then Go: the workout is running on its first segment.
// { run: false } stops at the "Ready" screen instead.
async function startWorkout(page, { run: go = true } = {}) {
  if (!/^#\/?today$/.test(await page.evaluate(() => location.hash)) && !(await page.locator('[data-act="start"]').count())) {
    await page.evaluate(() => { location.hash = '#/today'; });
    await settle(page);
  }
  await page.locator('[data-act="start"]').first().click();
  await player(page).waitFor();
  if (go) await page.locator('[data-act="pl-toggle"]').click();
  await demosQuiet(page);
  if (run.shotsDir && run.segShots) await shot(page, 'seg00');
}

// Press Skip once. After the last segment the app leaves the player (to #done/N), or, when the workout
// was mostly skipped, shows the "That didn't count" panel; neither is an error, both end the walk.
async function skip(page) {
  const btn = page.locator('[data-act="pl-skip"]');
  if (!(await btn.count()) || (await page.locator('[data-act="pl-again"]').count())) return false;
  await btn.click();
  await demosQuiet(page);
  if (run.shotsDir && run.segShots && (await player(page).count())) await shot(page, `seg${String(++run.n).padStart(2, '0')}`);
  return true;
}

// Skip until the player shows a segment matching `want`: 'work' | 'rest' | 'clip' (a work segment
// with a demo clip) | 'noclip' (a work segment without one). Returns false (and stays put) after `max` skips.
async function skipTo(page, want, max = 40) {
  const sel = { work: '.player.is-work', rest: '.player.is-rest', clip: '.player.is-work.has-demo', noclip: '.player.is-work:not(.has-demo)' }[want];
  assert.ok(sel, `skipTo: unknown segment kind ${want}`);
  await demosQuiet(page);
  for (let i = 0; i <= max; i++) {
    if (await page.locator(sel).count()) return true;
    if (!(await skip(page))) return false;
  }
  return false;
}

// Press Pause (the main button) when the workout is running.
async function pause(page) {
  if (await page.locator('.player.is-running').count()) await page.locator('[data-act="pl-toggle"]').click();
  await page.waitForSelector('.player.is-paused');
  await settle(page);
}

// Skip to the end of the workout and wait for the done screen. Returns once the hash is #done/N.
// Skipping straight through no longer logs a day ("That didn't count"), so when the panel shows, this
// leaves, credits the work as done in the saved session, and runs the end again: the result screen is
// what is under test here, not the time spent.
async function skipToEnd(page, max) {
  for (let i = 0; i < max && (await player(page).count()); i++) if (!(await skip(page))) break;
}
async function finishWorkout(page, max = 80) {
  await skipToEnd(page, max);
  if (await page.locator('[data-act="pl-again"]').count()) {
    await page.locator('[data-act="pl-leave"]').click();
    await settle(page);
    await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.session.worked = 1e5; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
    await page.reload();
    await settle(page);
    await startWorkout(page);
    await skipToEnd(page, max);
  }
  await page.waitForFunction(() => /^#\/?done\//.test(location.hash));
  await settle(page);
}

// Open a move's "How to" sheet. fromPlayer: the player's How to button (waits for a move with a clip,
// skipping ahead if needed); otherwise the first move name on the current page. Needs demos: true.
async function openHowto(page, fromPlayer = false) {
  if (fromPlayer) {
    assert.ok(await skipTo(page, 'clip'), 'no segment with a How to button within reach');
    await page.locator('.pl-howto').first().click();
  } else {
    await page.locator('[data-act="howto"]').first().click();
  }
  await page.locator('dialog.howto[open] #howto-title').waitFor();
  await page.locator('dialog.howto[open] video').first().waitFor({ state: 'attached' }); // the fixture has loaded
  await settle(page);
}

// ---------- one run of one check ----------

const blockRes = (opts) => (opts.block || []).map((b) => (b instanceof RegExp ? b : new RegExp(String(b).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))));

function installRoutes(context, base, opts, errors) {
  const blocked = blockRes(opts);
  return context.route('**/*', async (route) => {
    try {
      await handle(route);
    } catch (err) {
      errors.push(`route handler: ${err.message}`);
      await route.abort().catch(() => {});
    }
  });

  async function handle(route) {
    const url = route.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    if (blocked.some((re) => re.test(url))) return route.abort();
    if (opts.demos && url.startsWith(`${FAKE_ENDPOINT}/exercises/`)) {
      const d = run.demo; // this run's counters, even if the answer lands after the next run has begun
      d.inflight++;
      try {
        if (opts.demoDelay) await new Promise((ok) => setTimeout(ok, opts.demoDelay));
        await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: fixtureBody });
        d.answered++;
      } finally {
        d.inflight--;
      }
      return undefined;
    }
    if (opts.demos && /\.mp4(\?|$)/.test(url)) return undefined; // never answered: the clip stays in its loading state
    if (!url.startsWith(base)) return route.abort(); // no other host is ever reached
    if (new URL(url).pathname === '/js/program.js') {
      // Whatever endpoint the repo ships, demos runs use the fake Worker and the rest run with demos off.
      const res = await route.fetch();
      const want = opts.demos ? FAKE_ENDPOINT : '';
      const DEMOS = /demos:\s*\{\s*endpoint:\s*'[^']*'\s*\}/;
      const src = await res.text();
      if (!DEMOS.test(src)) throw new Error("could not set demos.endpoint: js/program.js no longer contains `demos: { endpoint: '...' }`");
      return route.fulfill({ response: res, body: src.replace(DEMOS, `demos: { endpoint: '${want}' }`) });
    }
    return route.continue();
  }
}

async function runOne(browser, base, c, vp, routeName, stateName) {
  const state = STATES[stateName];
  assert.ok(state, `unknown state ${stateName}`);
  const context = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 1 });
  const errors = [];
  try {
    run.demo = { inflight: 0, answered: 0 };
    run.demoOn = !!c.opts.demos;
    await installRoutes(context, base, c.opts, errors);
    if (state.storage) {
      // Only when empty, so a reload inside a check keeps the progress the app saved.
      await context.addInitScript(([k, v]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, v); } catch { /* ignore */ } }, [KEY, JSON.stringify(state.storage)]);
    }
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const blocked = blockRes(c.opts);
    page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
    page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(base)) errors.push(`${r.status()} for ${r.url()}`); });
    page.on('requestfailed', (r) => {
      const u = r.url();
      if (u.startsWith(base) && !blocked.some((re) => re.test(u))) errors.push(`request failed: ${u} (${r.failure()?.errorText})`);
    });
    page.on('console', (m) => {
      // A failed load also logs "Failed to load resource": the two handlers above already say which one.
      if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(`console error: ${m.text()}`);
    });
    try {
      await page.goto(`${base}/?debug&date=${state.date}#/${routeName || 'today'}`);
      // The app has drawn once when it marks the current tab (the static page has no aria-current).
      await page.waitForSelector('[data-nav][aria-current="page"]', { state: 'attached' });
    } catch (err) {
      throw new Error(errors[0] || err.message); // the cause (a 404, a page error) beats "timed out"
    }
    await page.evaluate(() => document.fonts && document.fonts.ready);
    if (!c.opts.demoDelay) await demosQuiet(page, 1500); // a check that delays the answers wants to see them pending
    if (errors.length) throw new Error(errors[0]);
    const states = [].concat(c.opts.state);
    run.label = [slug(c.name), states.length > 1 ? stateName : '', slug(vp.name), routeName ? slug(routeName) : ''].filter(Boolean).join('__');
    run.toastShots = !!c.opts.toastShots;
    run.n = 0;
    run.segShots = c.opts.shots === 'auto' && !c.opts.only; // per-segment pictures for player checks
    try {
      await c.fn(page, { ...vp, route: routeName || null, state: stateName });
      if (errors.length) throw new Error(errors[0]);
    } finally {
      if (c.opts.shots === 'auto') await shot(page, 'end').catch(() => {});
    }
  } finally {
    await context.close();
  }
}

// ---------- CHECKS ----------
// Everything below is what later tasks extend. Keep each check small and name it for what it guards.

// Nothing may be wider than the screen on any page.
const OVERFLOW_ROUTES = ['today', 'day/8', 'progress', 'settings', 'calendar', 'done/13', 'story/13'];
async function noHOverflow(page) {
  const o = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth)); // scrollbar-gutter makes scrollWidth smaller than innerWidth
  assert.equal(o, 0, `page is ${o}px wider than the viewport`);
}
check('no-h-overflow', { viewports: ['phone', 'short', 'desk', [320, 568]], state: 'busy', route: OVERFLOW_ROUTES }, noHOverflow);
// The two ends of the programme: before Day 1 (pre-start) and after Day 30 (Over, some or no days done).
check('no-h-overflow-ends', { viewports: ['phone', [320, 568], 'desk'], state: ['before', 'over', 'over-none'], route: ['today', 'calendar', 'progress'] }, noHOverflow);

// The player is one screen: the page never scrolls and neither does the player, on every segment.
async function playerNoScroll(page) {
  await startWorkout(page);
  for (let i = 0; i < 6; i++) {
    const d = await page.evaluate(() => {
      const p = document.querySelector('[data-player]');
      return [document.documentElement.scrollHeight - innerHeight, p.scrollHeight - p.clientHeight];
    });
    assert.deepEqual(d, [0, 0], `segment ${i}: [page overflow, player overflow] is ${JSON.stringify(d)}`);
    // Nothing breaks before the clip gives way: the move name fits across, and the timer (which
    // overflows upward when its box is too short) never runs into the parts above or below it.
    const bad = await page.evaluate(() => {
      const out = [];
      const p = document.querySelector('[data-player]').getBoundingClientRect();
      const name = document.querySelector('.pl-name');
      if (name.scrollWidth > name.clientWidth + 1 || name.getBoundingClientRect().right > p.right) out.push(`the move name overflows (${name.scrollWidth} > ${name.clientWidth})`);
      const t = document.querySelector('[data-timer]').getBoundingClientRect();
      for (const sel of ['.pl-live', '.pl-clip', '.pl-cuebox', '.pl-coach', '.pl-nextbox', '.pl-controls']) {
        const el = document.querySelector(sel);
        if (!el || !el.getClientRects().length) continue;
        const b = el.getBoundingClientRect();
        if (!b.height) continue;
        if (b.top < t.bottom - 1 && t.top < b.bottom - 1) out.push(`the timer overlaps ${sel} (${Math.round(t.top)}-${Math.round(t.bottom)} vs ${Math.round(b.top)}-${Math.round(b.bottom)})`);
      }
      return out;
    });
    assert.deepEqual(bad, [], `segment ${i}: ${bad.join(' ; ')}`);
    // At rest "Rest" must be on screen somewhere, in a visible element (the headline is the next move).
    const restSeen = await page.evaluate(() => {
      if (!document.querySelector('.player.is-rest')) return null;
      return [...document.querySelectorAll('[data-player] *')].some((el) => el.children.length === 0 && /\bRest\b/.test(el.textContent) && el.getClientRects().length > 0
        && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().width > 0);
    });
    if (restSeen !== null) assert.ok(restSeen, `segment ${i}: a rest segment shows no visible "Rest"`);
    await skip(page);
  }
}
check('player-no-scroll', { viewports: ['phone', 'short', 'desk', [320, 568], [390, 560], [844, 390]], state: 'busy', demos: true }, playerNoScroll);

// ---------- Task 2: visible bugs ----------

const hit = (a, b) => a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Every visible part of the player, as boxes, and every pair of them that overlaps. Nothing in the player may
// sit on anything else, with deliberate exceptions: the clip's own How to button on the clip, the How to text
// button at the end of the cue (inline, part of it), and the PAUSED stamp on the timer. Hidden parts (display:none, visibility:hidden, zero size) do not count.
const PLAYER_PARTS = {
  top: '.pl-top', label: '.pl-label', 'next-chip': '.pl-upnext .chip', 'next-at': '.pl-upnext-at', name: '.pl-name', side: '.pl-side', clip: '.pl-clip',
  'clip-howto': '.pl-clip .pl-howto', howto: '.pl-howto-text', coach: '.pl-coach .coach', cue: '.pl-cue', note: '.pl-note',
  stamp: '.pl-paused', timer: '[data-timer]', next: '.pl-next', quip: '.pl-quip', confirm: '.pl-confirm', controls: '.pl-controls', toast: '#toast',
};
const playerParts = (page) => page.evaluate((parts) => {
  const boxes = {};
  for (const [k, sel] of Object.entries(parts)) {
    const el = [...document.querySelectorAll(sel)].find((e) => e.checkVisibility({ visibilityProperty: true }) && (e.textContent.trim() !== '' || e.matches('.pl-clip')));
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    boxes[k] = { x: r.x, y: r.y, w: r.width, h: r.height };
  }
  return boxes;
}, PLAYER_PARTS);
// Containment, not overlap: the clip's How to on the clip, the How to text twin inside the cue's last line.
const ALLOWED_OVERLAP = new Set(['clip|clip-howto', 'cue|howto', 'stamp|timer']);
function overlaps(boxes) {
  const ks = Object.keys(boxes); const out = [];
  for (let i = 0; i < ks.length; i++) {
    for (let j = i + 1; j < ks.length; j++) {
      const pair = [ks[i], ks[j]].sort().join('|');
      if (ALLOWED_OVERLAP.has(pair)) continue;
      const a = boxes[ks[i]]; const b = boxes[ks[j]];
      const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ix > 0.5 && iy > 0.5) out.push(`${pair} (${Math.round(ix)}x${Math.round(iy)}px)`);
    }
  }
  return out;
}
async function assertNoOverlap(page, where) {
  const o = overlaps(await playerParts(page));
  assert.deepEqual(o, [], `${where}: player parts overlap: ${o.join(' ; ')}`);
}

// The longest line a message can carry inside the player: the coach's Skip lines (every voice) and the
// one storage warning that can fire mid-workout (js/app.js persist()).
const { PROGRAM: PROG } = await import(new URL('../js/program.js', import.meta.url));
const PLAYER_TOASTS = [...Object.values(PROG.coach).flatMap((v) => v.skip), 'Could not save on this device. Export a backup from Settings.'];
const LONGEST_TOAST = PLAYER_TOASTS.reduce((a, b) => (b.length > a.length ? b : a));

// In the player a message (the Skip quip, a save warning) is never a floating box: it takes the next-up row's
// place for its time (or, where short screens hide that row, the cue's), so it overlaps nothing, the timer
// never moves, #toast stays hidden, and the next-up line comes back after. Checked on a move with a clip, one
// without and a rest: after a real Skip (Back, then Skip lands on the same segment), then with the longest line.
check('player-quip-no-overlap', { viewports: [[320, 568], 'short', 'phone', [844, 390], 'desk'], state: 'busy', demos: true, toastShots: true, shots: 'own' },
  async (page) => {
    await startWorkout(page);
    const quip = () => page.evaluate(() => {
      const q = [...document.querySelectorAll('.pl-quip')].find((e) => e.textContent.trim() && e.checkVisibility({ visibilityProperty: true }));
      const t = document.querySelector('#toast');
      const live = [...document.querySelectorAll('[role="status"]')].filter((e) => e.textContent.trim() && e.checkVisibility()).map((e) => e.className || e.id);
      if (!q) return { shown: false, toast: !!(t && t.checkVisibility() && t.textContent.trim()), live };
      const cs = getComputedStyle(q);
      return {
        shown: true, text: q.textContent, role: q.getAttribute('role'), clamp: cs.webkitLineClamp,
        cut: q.scrollHeight > q.clientHeight + 1, toast: !!(t && t.checkVisibility() && t.textContent.trim()), live,
        where: q.parentElement.className,
      };
    });
    const timer = () => box(page, '[data-timer]');
    for (const want of ['clip', 'noclip', 'rest']) {
      assert.ok(await skipTo(page, want), `no ${want} segment reached`);
      const at = await page.evaluate(() => document.querySelector('[data-player]').className);
      await page.evaluate(() => document.querySelector('[data-act="pl-back"]').click());
      await demosQuiet(page);
      const before = await timer();
      await page.locator('[data-act="pl-skip"]').click();
      await demosQuiet(page);
      assert.equal(await page.evaluate(() => document.querySelector('[data-player]').className), at, 'Back then Skip did not land on the same segment');
      for (const text of [null, LONGEST_TOAST]) {
        const label = `${want}${text ? ' (longest line)' : ' after Skip'}`;
        // The longest line goes in as a message that must be shown (like the save warning).
        if (text) await page.evaluate((t) => window.__fitmas.toast(t, 1200, { must: true }), text);
        await settle(page);
        const q = await quip();
        // Under 560px tall the row is hidden and a coach quip never covers the How to button that stands in
        // for the clip: there it is dropped (nothing shows, nothing overlaps).
        const dropped = !text && !q.shown && await page.evaluate(() => !document.querySelector('.pl-nextbox').checkVisibility()
          && !!document.querySelector('.pl-howto-text')?.checkVisibility());
        if (dropped) { assert.ok(!q.toast, `${label}: #toast is visible in the player`); await assertNoOverlap(page, label); continue; }
        assert.ok(q.shown, `${label}: no message is showing in the player`);
        assert.ok(!q.toast, `${label}: #toast is visible in the player`);
        assert.equal(q.role, 'status', `${label}: the message is not a status`);
        assert.deepEqual(q.live, ['pl-quip'], `${label}: the status regions speaking are ${q.live.join(', ')} (want the message alone)`);
        // Critique 5: never cut, never clamped (player-quip-not-clipped checks every voice in detail).
        assert.ok(!q.cut && (!q.clamp || q.clamp === 'none'), `${label}: the message is cut or clamped: "${q.text}"`);
        if (text) assert.ok(q.text.endsWith(text), `${label}: the message is not the whole line: "${q.text}"`);
        await assertNoOverlap(page, label);
        assert.deepEqual(await timer(), before, `${label}: the timer moved or resized`);
        if (text) await shot(page, `${want}-longest`);
      }
      await page.waitForFunction(() => ![...document.querySelectorAll('.pl-quip')].some((e) => e.textContent.trim()), null, { timeout: 5000 });
      await settle(page);
      assert.deepEqual(await timer(), before, `${want}: the timer moved after the message went`);
      const back = await page.evaluate(() => {
        const box = document.querySelector('.pl-nextbox');
        if (!box.checkVisibility()) return 'hidden row';
        const n = box.querySelector('.pl-next');
        return n && n.checkVisibility({ visibilityProperty: true }) && n.textContent.trim() ? 'ok' : 'next-up missing';
      });
      assert.ok(back === 'ok' || back === 'hidden row', `${want}: after the message the next-up line is not back (${back})`);
    }
  });

// The DONE / LATE stamp sits clear of the ticket's text.
check('stamp-clear-of-text', { viewports: ['phone', 'desk'], state: 'busy', route: 'day/8' },
  async (page) => {
    const r = await page.evaluate(() => {
      const st = document.querySelector('.stamp');
      if (!st) return { none: true };
      const s = st.getBoundingClientRect();
      const body = document.querySelector('.ticket-body');
      const hits = [];
      for (const el of body.querySelectorAll('*')) {
        if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
        const b = el.getBoundingClientRect();
        if (b.width && b.height && s.left < b.right && b.left < s.right && s.top < b.bottom && b.top < s.bottom) hits.push(`${el.tagName}.${el.className}: ${el.textContent.trim().slice(0, 24)}`);
      }
      return { hits };
    });
    assert.ok(!r.none, 'no .stamp on day/8');
    assert.deepEqual(r.hits, [], `stamp overlaps text: ${r.hits.join(' ; ')}`);
  });

// Phone calendar: no door's date, state or tag text wraps inside its tile.
check('doors-no-wrap', { viewports: ['phone', [320, 568]], state: ['busy', 'fresh'], route: 'calendar' },
  async (page) => {
    const r = await page.evaluate(() => {
      const bad = [];
      for (const t of document.querySelectorAll('.door-tile')) {
        for (const el of t.querySelectorAll('b, small, .chip')) {
          const cs = getComputedStyle(el);
          const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
          const h = el.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
          if (h > lh * 1.6) bad.push(`${t.getAttribute('aria-label')}: "${el.textContent.trim()}" wraps (${Math.round(h)}px > ${Math.round(lh * 1.6)}px)`);
        }
      }
      return bad;
    });
    assert.deepEqual(r, [], r.slice(0, 4).join(' ; '));
  });

// Every calendar tile ends inside the page wrapper, and no phase heading spills out of its column.
check('calendar-inside-wrap', { viewports: ['desk', [1024, 768]], state: 'busy', route: 'calendar' },
  async (page) => {
    const r = await page.evaluate(() => {
      const w = document.querySelector('main .wrap, .wrap').getBoundingClientRect().right;
      let max = 0;
      for (const t of document.querySelectorAll('.door-tile')) max = Math.max(max, t.getBoundingClientRect().right);
      const heads = [...document.querySelectorAll('.phase-head')];
      const cut = heads.map((h) => h.querySelector('h2')).filter((h) => h.scrollWidth > h.clientWidth + 1).map((h) => `${h.textContent.trim()} (${h.scrollWidth} > ${h.clientWidth})`);
      const spill = [];
      heads.forEach((h, i) => {
        const hr = h.getBoundingClientRect();
        for (const el of h.children) if (el.getBoundingClientRect().right > hr.right + 1) spill.push(`${el.textContent.trim()} ends past its column`);
        const next = heads[i + 1];
        if (next && next.getBoundingClientRect().top < hr.bottom && h.querySelector('h2').getBoundingClientRect().right > next.getBoundingClientRect().left) spill.push(`${h.textContent.trim()} runs into the next column`);
      });
      return { w, max, cut, spill };
    });
    assert.ok(r.max <= r.w + 1, `a tile ends at ${r.max}px, the wrapper at ${r.w}px`);
    assert.deepEqual(r.cut, [], `phase heading cut off: ${r.cut.join(' ; ')}`);
    assert.deepEqual(r.spill, [], `phase heading overlaps: ${r.spill.join(' ; ')}`);
  });

// Pausing a work segment does not take the clip's room.
check('pause-keeps-clip', { viewports: ['phone', 'short'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    assert.ok(await skipTo(page, 'clip'), 'no clip segment reached');
    const before = await box(page, '.pl-clip');
    const cueBefore = (await box(page, '.pl-cuebox'))?.h ?? 0;
    assert.ok(before, 'clip not visible while running');
    await pause(page);
    const after = await box(page, '.pl-clip');
    assert.ok(after, 'clip hidden after Pause');
    // The cue box may grow (the screen-dim note replaces the cue while paused); the PAUSED stamp must cost nothing.
    const cueGrew = Math.max(0, ((await box(page, '.pl-cuebox'))?.h ?? 0) - cueBefore);
    assert.ok(after.h >= before.h - cueGrew - 1, `Pause shrank the clip from ${Math.round(before.h)}px to ${Math.round(after.h)}px (cue grew ${Math.round(cueGrew)}px)`);
    assert.equal(await page.locator('[data-player].no-room').count(), 0, 'player got no-room after Pause');
  });

// The PAUSED stamp sits on the timer, in front of it, at every size.
check('paused-stamp-on-timer', { viewports: ['phone', 'short', 'desk'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    assert.ok(await skipTo(page, 'work'), 'no work segment reached');
    await pause(page);
    const stamp = await box(page, '.pl-paused');
    const timer = await box(page, '[data-timer]');
    assert.ok(stamp && timer, 'no PAUSED stamp or timer');
    assert.ok(hit(stamp, timer), `stamp ${JSON.stringify(stamp)} does not touch the timer ${JSON.stringify(timer)}`);
    const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [stamp.x + stamp.w / 2, stamp.y + stamp.h / 2]);
    assert.equal(top, 'pl-paused', `the element at the stamp's centre is ${top}, not the stamp`);
  });

// Opening How to while the clip is still loading, then the data arriving, must not throw focus away.
check('howto-keeps-focus', { viewports: ['desk'], state: 'busy', demos: true, demoDelay: 1200, route: 'today' },
  async (page) => {
    await page.locator('[data-act="howto"]').first().click();
    await page.locator('dialog.howto[open] #howto-title').waitFor();
    assert.equal(await page.locator('dialog.howto[open] video').count(), 0, 'data arrived before the check could start');
    const focusable = await page.evaluate(() => document.querySelectorAll('dialog.howto a[href], dialog.howto button, dialog.howto [tabindex]:not([tabindex="-1"])').length);
    if (focusable > 1) await page.keyboard.press('Tab'); // off Close, onto the next control
    const scrollBefore = await page.evaluate(() => scrollY);
    const where = () => page.evaluate(() => ({ inside: !!document.activeElement?.closest('dialog.howto'), close: !!document.activeElement?.matches('[data-howto-close]') }));
    const before = await where();
    assert.ok(before.inside, 'focus was not in the sheet before the data arrived');
    if (focusable > 1) assert.ok(!before.close, 'could not move focus off Close');
    await page.locator('dialog.howto[open] video').first().waitFor({ state: 'attached' });
    await settle(page);
    const after = await where();
    assert.ok(after.inside, 'focus left the sheet when the data arrived');
    if (focusable > 1) assert.ok(!after.close, 'focus was thrown back to Close when the data arrived');
    assert.equal(await page.evaluate(() => scrollY), scrollBefore, 'the page scrolled when the data arrived');
    // With only Close to focus while loading, "stays inside" and "does not scroll" is all there is to prove.
  });

// Wheeling over the How to backdrop does not scroll the page behind it.
check('dialog-locks-scroll', { viewports: ['desk'], state: 'busy', demos: true, route: 'today' },
  async (page) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight), 'Today does not scroll here, so the check proves nothing');
    await openHowto(page, false);
    await page.mouse.move(40, 450);
    await page.mouse.wheel(0, 600);
    await settle(page);
    assert.equal(await page.evaluate(() => scrollY), 0, 'page scrolled behind the dialog');
  });

// ---------- Task 7: How to sheet and run-sheet Demo label ----------

// Phone: the sheet is a bottom sheet, flush with the screen's left and bottom edge.
check('sheet-bottom-on-phone', { viewports: ['phone', 'short'], state: 'busy', demos: true, route: 'today' },
  async (page, vp) => {
    // The emulated browser reserves a classic scrollbar gutter (scrollbar-gutter: stable) that real phones
    // with overlay scrollbars do not have. Fixed boxes (the sheet too) fill the column without it: measure it with a probe.
    const gutter = await page.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;visibility:hidden'; document.body.append(d); const w = d.getBoundingClientRect().width; d.remove(); return innerWidth - w; });
    await openHowto(page, false);
    const r = await page.evaluate((g) => { const b = document.querySelector('dialog.howto[open]').getBoundingClientRect(); return { l: b.left, r: b.right, bottom: b.bottom, cw: innerWidth - g }; }, gutter);
    assert.ok(Math.abs(r.bottom - vp.h) <= 1, `bottom edge ${r.bottom}, viewport ${vp.h}`);
    assert.ok(Math.abs(r.l) <= 1 && Math.abs(r.r - r.cw) <= 1, `sheet spans ${r.l}..${r.r} of ${r.cw}`);
  });

// Desk: a centred 640px card.
check('sheet-centred-on-desk', { viewports: ['desk'], state: 'busy', demos: true, route: 'today' },
  async (page) => {
    const gutter = await page.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;visibility:hidden'; document.body.append(d); const w = d.getBoundingClientRect().width; d.remove(); return innerWidth - w; }); // see the phone check
    await openHowto(page, false);
    const r = await page.evaluate((g) => { const b = document.querySelector('dialog.howto[open]').getBoundingClientRect(); return { l: b.left, r: b.right, w: b.width, cw: innerWidth - g }; }, gutter);
    assert.ok(Math.abs(r.w - 640) <= 1, `sheet is ${r.w}px wide`);
    assert.ok(Math.abs((r.l + r.r) / 2 - r.cw / 2) <= 1, `sheet centre ${(r.l + r.r) / 2}, page centre ${r.cw / 2}`);
  });

// The header (move name and Close) stays on screen while the body scrolls to the end.
check('sheet-title-pinned', { viewports: ['phone'], state: 'busy', demos: true, route: 'today' },
  async (page, vp) => {
    await openHowto(page, false);
    const r = await page.evaluate(() => {
      const inner = document.querySelector('dialog.howto[open] .howto-inner');
      const room = inner.scrollHeight - inner.clientHeight;
      inner.scrollTop = inner.scrollHeight;
      const t = document.querySelector('#howto-title').getBoundingClientRect();
      const c = document.querySelector('.sheet-close').getBoundingClientRect();
      return { room, top: inner.scrollTop, t: [t.top, t.bottom], c: [c.top, c.bottom] };
    });
    assert.ok(r.room > 200 && r.top > 100, `the sheet does not scroll (room ${r.room}), so the check proves nothing`);
    assert.ok(r.t[0] >= 0 && r.t[1] <= vp.h, `title left the screen: ${r.t}`);
    assert.ok(r.c[0] >= 0 && r.c[1] <= vp.h, `Close left the screen: ${r.c}`);
  });

// While the demo is still loading the sheet is already tall, so it does not jump when data arrives.
check('sheet-height-steady', { viewports: ['phone'], state: 'busy', demos: true, demoDelay: 1500, route: 'today' },
  async (page, vp) => {
    await page.locator('[data-act="howto"]').first().click();
    await page.locator('dialog.howto[open] #howto-title').waitFor();
    assert.equal(await page.locator('dialog.howto[open] video').count(), 0, 'data arrived before the check could start');
    const h = (await box(page, 'dialog.howto[open]')).h;
    assert.ok(h >= vp.h * 0.5 - 1, `loading sheet is ${h}px tall, under half of ${vp.h}`);
    await shot(page, 'loading');
  });

// Every run-sheet row whose move has a demo id shows the Demo chip once the answers are in, on a first visit
// (fresh storage), a busy one and before Day 1 (the preview), on the phone and the desk: the fixture gives every exercise a clip, so a
// row without the chip means its data was never asked for or never drawn (row 01 included).
const DEMO_IDS = (() => {
  const ids = new Map();
  PROG.warmup.forEach((m) => ids.set(m.name, m.demo || null));
  PROG.mobility.forEach((m) => ids.set(m.name, m.demo || null));
  Object.values(PROG.exercises).flat().forEach((e) => ids.set(e.name, e.demo || null));
  return ids;
})();
check('demo-chips-all-rows', { viewports: ['phone', 'desk'], state: ['fresh', 'busy', 'before'], demos: true, route: 'today' },
  async (page, vp) => {
    // Busy: today and a done day. Before: Today previews Day 1 (a day that cannot be played yet).
    for (const where of vp.state === 'busy' ? ['today', 'day/8'] : ['today']) {
      if (where !== 'today') { await page.evaluate((h) => { location.hash = `#/${h}`; }, where); await page.waitForSelector('.runsheet'); }
      await chipsOnEveryRow(page, where);
    }
  });
async function chipsOnEveryRow(page, where) {
    await demosQuiet(page, 1500);
    await page.waitForTimeout(300); // the run sheet redraws its rows a moment after the last answer
    const rows = await page.evaluate(() => [...document.querySelectorAll('.runsheet .move')].map((li) => ({
      n: li.querySelector('.move-idx')?.textContent.trim(), name: (li.querySelector('.move-howto-t') || li.querySelector('.move-name'))?.textContent.trim(),
      chip: !!li.querySelector('.move-main .chip'),
    })));
    assert.ok(rows.length >= 10, `${where}: only ${rows.length} run-sheet rows`);
    assert.ok(rows.filter((r) => DEMO_IDS.get(r.name)).length >= 8, `the row names do not match js/program.js: ${rows.map((r) => r.name).join(', ')}`);
    const missing = rows.filter((r) => DEMO_IDS.get(r.name) && !r.chip).map((r) => `${r.n} ${r.name}`);
    const wrong = rows.filter((r) => !DEMO_IDS.get(r.name) && r.chip).map((r) => `${r.n} ${r.name}`);
    assert.deepEqual(missing, [], `${where}: rows with a demo id but no Demo chip: ${missing.join(', ')}`);
    assert.deepEqual(wrong, [], `${where}: rows without a demo id but a Demo chip: ${wrong.join(', ')}`);
}

// Phone: the run sheet's name is a 44px target with no underline, and rows with a clip carry a Demo chip.
check('runsheet-hit-44', { viewports: ['phone'], state: 'busy', demos: true, route: 'today' },
  async (page) => {
    await page.waitForSelector('.runsheet .move-howto .move-demo'); // the data lands after the first draw
    const r = await page.evaluate(() => [...document.querySelectorAll('button.move-howto')].map((b) => {
      const cs = getComputedStyle(b);
      return { h: b.getBoundingClientRect().height, deco: cs.textDecorationLine, after: getComputedStyle(b, '::after').content, chip: !!b.querySelector('.move-demo') };
    }));
    assert.ok(r.length >= 10, `only ${r.length} name buttons`);
    assert.ok(r.every((x) => x.h >= 44), `a name button is under 44px tall: ${r.map((x) => x.h).join(',')}`);
    assert.ok(r.every((x) => x.deco === 'none'), 'a name is still underlined');
    assert.ok(r.every((x) => /^(none|normal)$/.test(x.after)), 'a name still has a chevron');
    assert.ok(r.some((x) => x.chip), 'no row carries a Demo chip although the fixture answers for every move');
  });

check('sheet-close-reach', { viewports: ['phone'], state: 'busy', demos: true, route: 'today' },
  async (page) => {
    await openHowto(page, false);
    const c = await box(page, '.sheet-close');
    assert.ok(c.w >= 44 && c.h >= 44, `Close is ${c.w}x${c.h}`);
  });

// The Demo label (inside the name's button) sits beside the name's FIRST line (from 360px up) or, on the narrowest phones, on its own line
// directly under the name with the same left edge; names are never shredded and no row grows tall.
check('demo-chip-beside-name', { viewports: ['phone', [360, 640], [320, 568]], state: 'busy', demos: true, route: 'today' },
  async (page, vp) => {
    await page.waitForSelector('.runsheet .move-howto .move-demo');
    const rows = await page.evaluate(() => [...document.querySelectorAll('.runsheet .move')].map((li) => {
      const b = li.querySelector('button.move-howto');
      const c = li.querySelector('.move-demo');
      const t = li.querySelector('.move-howto-t');
      const lines = []; // the visible name's line boxes (the screen-reader tail is out of the flow)
      if (b) {
        const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          if (n.parentElement.closest('.sr-only, .move-demo') || !n.textContent.trim()) continue;
          const rg = document.createRange(); rg.selectNodeContents(n);
          lines.push(...[...rg.getClientRects()].filter((r) => r.width > 0));
        }
      }
      const tops = [...new Set(lines.map((r) => Math.round(r.top)))];
      const rb = t?.getBoundingClientRect(); // the name itself: the Demo label is inside the button now
      const rc = c?.getBoundingClientRect();
      const text = t?.textContent.trim();
      return { name: text, len: text?.length, h: li.getBoundingClientRect().height, bh: rb?.height, nameTop: lines[0]?.top, lh: lines[0]?.height, nlines: tops.length, bb: lines.length ? Math.max(...lines.map((r) => r.bottom)) : rb?.bottom, br: rb?.right, bl: rb?.left, ct: rc?.top, cl: rc?.left, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
    }));
    const withChip = rows.filter((r) => r.ct !== undefined);
    assert.ok(withChip.length >= 10, `only ${withChip.length} rows carry a chip`);
    for (const r of withChip) {
      const beside = r.ct < r.nameTop + r.lh && r.cl >= r.br - 1;
      if (vp.w >= 360) assert.ok(beside, `${r.name}: the chip (top ${r.ct}, left ${r.cl}) is not beside the first line (top ${r.nameTop}, line ${r.lh}, name right edge ${r.br})`);
      else assert.ok(beside || (Math.abs(r.cl - r.bl) <= 1 && r.ct >= r.bb - 4 && r.ct <= r.bb + 14), `${r.name}: the chip is neither beside the name nor directly under it with the same left edge (chip ${r.cl},${r.ct}; name ${r.bl}, bottom ${r.bb})`);
    }
    for (const r of rows) {
      assert.ok(r.h <= 7 * r.rem, `${r.name}: row is ${r.h}px tall`);
      // A name that fits one line at 390 must not be broken mid-word into a stack; any name stays within two lines (three for a very long one).
      assert.ok(r.nlines <= (r.len > 20 ? 3 : 2), `${r.name}: the name runs over ${r.nlines} lines`);
    }
    if (vp.w <= 360) for (const r of rows) assert.ok(!(r.len <= 12) || r.nlines === 1 || / /.test(r.name), `${r.name}: a short single word is broken across lines`);
    const lefts = new Set(rows.filter((r) => r.bl !== undefined).map((r) => Math.round(r.bl)));
    assert.equal(lefts.size, 1, `names do not share a left edge: ${[...lefts]}`);
  });

// Landscape phone: the clip with its controls fits in the sheet's visible body.
check('sheet-clip-fits-landscape', { viewports: [[844, 390]], state: 'busy', demos: true, route: 'today' },
  async (page) => {
    await openHowto(page, false);
    const r = await page.evaluate(() => {
      const d = document.querySelector('dialog.howto[open]').getBoundingClientRect();
      const v = document.querySelector('dialog.howto[open] video').getBoundingClientRect();
      return { vb: v.bottom, db: d.bottom, vt: v.top, dt: d.top };
    });
    assert.ok(r.vt >= r.dt && r.vb <= r.db + 0.5, `video ${r.vt}..${r.vb} is not inside the dialog ${r.dt}..${r.db}`);
  });

// A stale cached answer is shown at once and redrawn when fresh data lands; focus on the credit link stays on it.
// The stale entry has NO clip, so the fresh sheet gains a <video> BEFORE the credit link: the credit link's position among
// the focusable controls changes, and only a restore by identity (not by index, not "always Close") keeps focus on it.
// The fresh answer is held at a gate that opens only once focus is on the credit link, so nothing here depends on timing.
check('howto-keeps-focus-loaded', { viewports: ['desk'], state: 'busy', demos: true, route: 'today' }, async (page) => {
  const cache = JSON.parse(await page.evaluate(() => localStorage.getItem('fitmas.demos.v1')));
  assert.ok(cache.Jumping_Jacks && cache.Jumping_Jacks.data.video, 'the fixture has no clip for the first move');
  cache.Jumping_Jacks = { at: 0, data: { ...cache.Jumping_Jacks.data, video: null, overview: 'Stale overview.' } };
  await page.evaluate((c) => localStorage.setItem('fitmas.demos.v1', JSON.stringify(c)), cache);
  let release;
  const gate = new Promise((ok) => { release = ok; });
  await page.route(`${FAKE_ENDPOINT}/exercises/*`, async (r) => { await gate; await r.fallback(); });
  try {
    await page.reload(); await page.waitForSelector('[data-nav][aria-current="page"]', { state: 'attached' });
    await page.locator('[data-act="howto"]').first().click();
    await page.locator('dialog.howto[open] .howto-overview').waitFor();
    assert.match(await page.locator('.howto-overview').textContent(), /Stale/);
    assert.equal(await page.locator('dialog.howto[open] video').count(), 0, 'the stale sheet already has a clip');
    for (let i = 0; i < 6 && !(await page.evaluate(() => document.activeElement?.matches('.howto-credit a'))); i++) await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => document.activeElement?.matches('.howto-credit a')), 'could not tab to the credit');
    const idxBefore = await page.evaluate(() => [...document.querySelectorAll('dialog.howto a[href],dialog.howto button,dialog.howto video[controls]')].indexOf(document.activeElement));
    release();
    await page.locator('dialog.howto[open] video').first().waitFor({ state: 'attached' }); // the fresh data has redrawn the sheet
    await settle(page);
    const after = await page.evaluate(() => ({ credit: !!document.activeElement?.matches('.howto-credit a'), idx: [...document.querySelectorAll('dialog.howto a[href],dialog.howto button,dialog.howto video[controls]')].indexOf(document.activeElement), tag: document.activeElement?.tagName }));
    assert.ok(after.credit, `focus moved to ${after.tag} when fresh data redrew the sheet`);
    assert.notEqual(after.idx, idxBefore, 'the credit link kept its position: this check no longer tells identity from index restore');
  } finally {
    release();
  }
});

// ---------- Task 8: bottom tab bar on phones ----------

// Phone: the four links are a bar fixed to the bottom edge, one quarter of the width each; desk keeps the top nav.
check('tabbar-phone', { viewports: ['short', 'phone', [320, 568], [360, 640], [699, 800]], state: 'busy', route: 'today' },
  async (page, vp) => {
    const r = await page.evaluate(() => {
      const n = document.querySelector('.top nav').getBoundingClientRect();
      const links = [...document.querySelectorAll('.top nav a')].map((a) => { const b = a.getBoundingClientRect(); return { w: b.width, h: b.height, cur: a.getAttribute('aria-current'), clipped: a.scrollWidth > a.clientWidth }; });
      const brand = document.querySelector('.top .brand').getBoundingClientRect();
      const g = document.createElement('div'); g.style.cssText = 'position:fixed;inset:0;visibility:hidden'; document.body.append(g);
      const cw = g.getBoundingClientRect().width; g.remove();
      return { n: { t: n.top, b: n.bottom, l: n.left, w: n.width }, links, cw, brandBottom: brand.bottom, tabbar: getComputedStyle(document.documentElement).getPropertyValue('--tabbar-h').trim() };
    });
    assert.ok(Math.abs(r.n.b - vp.h) <= 1, `nav bottom ${r.n.b}, viewport ${vp.h}`);
    assert.equal(r.links.length, 4);
    for (const l of r.links) {
      assert.ok(l.h >= 48, `a tab is ${l.h}px tall`);
      assert.ok(Math.abs(l.w - r.cw / 4) <= 1, `a tab is ${l.w}px wide, a quarter is ${r.cw / 4}`);
    }
    assert.equal(r.links.filter((l) => l.cur === 'page').length, 1, 'exactly one tab is the current page');
    assert.ok(r.n.t > r.brandBottom, 'the bar overlaps the brand row');
    assert.ok(r.links.every((l) => !l.clipped), `a tab label is wider than its tab: ${JSON.stringify(r.links)}`);
    // The label's own text (a Range around it) lies inside the link's content box: scrollWidth alone misses text that overflows visibly.
    const text = await page.evaluate(() => [...document.querySelectorAll('.top nav a')].map((a) => {
      const rg = document.createRange(); rg.selectNodeContents(a);
      const t = rg.getBoundingClientRect(); const b = a.getBoundingClientRect(); const cs = getComputedStyle(a);
      return { label: a.textContent.trim(), tl: t.left, tr: t.right, tt: t.top, tb: t.bottom, l: b.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), r: b.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth), t: b.top + parseFloat(cs.borderTopWidth), bt: b.bottom - parseFloat(cs.borderBottomWidth) };
    }));
    for (const x of text) assert.ok(x.tl >= x.l - 0.5 && x.tr <= x.r + 0.5 && x.tt >= x.t - 0.5 && x.tb <= x.bt + 0.5, `the label ${x.label} sticks out of its tab: ${JSON.stringify(x)}`);
    // A tab focused from the keyboard draws its ring inside the tab: it would be clipped by the screen edge and cross the bar's hairline otherwise.
    await page.locator('.top nav a').first().focus();
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); // arrive by keyboard so :focus-visible matches
    const ring = await page.evaluate(() => { const a = document.activeElement; return { on: a.matches('nav a:focus-visible'), off: parseFloat(getComputedStyle(a).outlineOffset) }; });
    assert.ok(ring.on, 'could not focus a tab from the keyboard');
    assert.ok(ring.off < 0, `the tab's focus ring offset is ${ring.off}px, it should sit inside the tab`);
  });

// Keyboard focus never leaves a control hidden under the fixed bar: Tab through everything in main.
check('tabbar-focus-clear', { viewports: ['phone', [320, 568]], state: 'busy', route: 'today' },
  async (page) => {
    await page.evaluate(() => document.activeElement?.blur());
    let seen = 0;
    for (let i = 0; i < 120; i++) {
      await page.keyboard.press('Tab');
      await settle(page);
      const r = await page.evaluate(() => {
        const a = document.activeElement;
        if (!a || !a.closest('main')) return { out: true };
        const b = a.getBoundingClientRect();
        return { top: b.top, bottom: b.bottom, nav: document.querySelector('.top nav').getBoundingClientRect().top, vh: innerHeight, name: (a.textContent || a.className || a.tagName).trim().slice(0, 30) };
      });
      if (r.out) { if (seen) break; continue; }
      seen++;
      if (r.bottom > 0 && r.top < r.vh) assert.ok(r.bottom <= r.nav + 0.5, `focused ${r.name} ends at ${r.bottom}, under the bar (top ${r.nav})`);
    }
    assert.ok(seen >= 10, `only ${seen} controls in main took focus`);
  });

check('tabbar-desk', { viewports: ['desk', [700, 800], [844, 390]], state: 'busy', route: 'today' },
  async (page) => {
    const n = await box(page, '.top nav');
    assert.ok(n && n.y < 100, `top nav is at y ${n && n.y}`);
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tabbar-h').trim()), '0px');
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).paddingBottom), '0px');
  });

// Every page: scrolled to the end, the footer ends above the bar; so does a toast.
check('tabbar-clear', { viewports: ['phone', [320, 568]], state: 'busy', route: ['today', 'calendar', 'day/8', 'progress', 'settings'] },
  async (page, vp) => {
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await settle(page);
    const r = await page.evaluate(() => ({ f: document.querySelector('footer').getBoundingClientRect().bottom, n: document.querySelector('.top nav').getBoundingClientRect().top, y: scrollY, max: document.documentElement.scrollHeight - innerHeight }));
    assert.ok(Math.abs(r.y - r.max) <= 1, 'did not reach the end of the page');
    assert.ok(r.f <= r.n + 1, `footer bottom ${r.f} is under the bar (top ${r.n})`);
    if (vp.route === 'today') {
      await page.locator('button.swap:not([aria-disabled="true"])').first().click();
      await page.waitForFunction(() => document.querySelector('#toast')?.textContent.trim());
      await settle(page);
      const t = await page.evaluate(() => ({ b: document.querySelector('#toast').getBoundingClientRect().bottom, n: document.querySelector('.top nav').getBoundingClientRect().top }));
      assert.ok(t.b <= t.n + 1, `toast bottom ${t.b} is under the bar (top ${t.n})`);
    }
  });

// The workout hides the bar (the header is hidden with it), and the in-player toast rule still wins.
check('tabbar-hidden-in-player', { viewports: ['phone', 'short'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    assert.equal(await box(page, '.top nav'), null, 'the tab bar is visible in the player');
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).paddingBottom), '0px', 'the body still reserves room for the bar');
  });

// ---------- Task 10: Done, Over and Calendar states ----------

// Done with several awards: coach line, ONE award, "N more" (a 44px bar with a drawn chevron and a ring on its surface),
// the stats grid, notes; nothing is wider than the screen and the rank cell holds its text.
check('done-order-and-more', { viewports: ['phone', [320, 568], 'desk'], state: 'busy', route: 'done/13', shots: 'own' },
  async (page) => {
    const r = await page.evaluate(() => {
      const top = (sel) => document.querySelector(sel)?.getBoundingClientRect().top ?? null;
      const sum = document.querySelector('.awards-more summary');
      const sb = sum.getBoundingClientRect();
      return {
        coach: top('.coach'), award: top('.award'), more: top('.awards-more'), stats: top('.recap-stats'), notes: top('.notes'),
        coaches: document.querySelectorAll('.coach').length, awards: document.querySelectorAll('.award').length,
        shown: [...document.querySelectorAll('.award')].filter((a) => a.checkVisibility()).length,
        w: sb.width, h: sb.height, label: sum.textContent.trim(), open: sum.parentElement.open,
        chevron: getComputedStyle(sum, '::after').content, marker: getComputedStyle(sum).listStyleType,
      };
    });
    assert.equal(r.coaches, 1, `the done screen shows ${r.coaches} coach blocks`);
    assert.ok(r.coach < r.award && r.award < r.more && r.more < r.stats && r.stats < r.notes, `order: ${JSON.stringify(r)}`);
    assert.equal(r.shown, 1, 'only the first award shows while "more" is closed');
    assert.match(r.label, /^\d+ more awards?$/);
    assert.ok(r.h >= 44 && r.w >= 44, `the summary is ${r.w}x${r.h}`);
    assert.notEqual(r.chevron, 'none', 'no chevron on the summary');
    assert.equal(r.marker, 'none', 'the native marker is still showing next to the drawn chevron');
    await shot(page, 'closed');
    // Keyboard: focus lands on the summary with a ring drawn on its own surface (a negative offset), Space opens it.
    await page.locator('.awards-more summary').focus();
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
    const ring = await page.evaluate(() => { const a = document.activeElement; return { on: a.matches('summary:focus-visible'), off: parseFloat(getComputedStyle(a).outlineOffset), w: parseFloat(getComputedStyle(a).outlineWidth) }; });
    assert.ok(ring.on && ring.w >= 3 && ring.off < 0, `focus ring on the summary: ${JSON.stringify(ring)}`);
    await page.keyboard.press('Space');
    assert.ok(await page.evaluate(() => document.querySelector('.awards-more').open), 'Space did not open "more"');
    await settle(page);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.award')].filter((a) => a.checkVisibility()).length), r.awards, 'not every award shows when open');
    await noHOverflow(page);
    await shot(page, 'open');
  });

// One award: no "more" at all.
check('done-one-award', { viewports: ['phone', [320, 568], 'desk'], state: 'award-one', route: 'done/1', shots: 'own' },
  async (page) => {
    assert.equal(await page.locator('.award').count(), 1);
    assert.equal(await page.locator('details').count(), 0, 'a single award has no "more"');
    await noHOverflow(page);
    await shot(page, 'one');
  });

// The Rank cell fits its cell (no clipped or overflowing text) with the real rank names, short and long.
check('done-rank-cell-fits', { viewports: ['phone', [320, 568], 'desk'], state: ['award-one', 'rank-long'], route: 'done/1' },
  async (page, vp) => {
    if (vp.state === 'rank-long') await page.evaluate(() => { location.hash = '#/done/25'; });
    await settle(page);
    const r = await page.evaluate(() => {
      const dd = document.querySelector('.recap-rank');
      const cell = dd.parentElement.getBoundingClientRect();
      const rg = document.createRange(); rg.selectNodeContents(dd);
      const t = rg.getBoundingClientRect(); const cs = getComputedStyle(dd.parentElement);
      const lh = parseFloat(getComputedStyle(dd).lineHeight);
      return { text: dd.textContent, tl: t.left, tr: t.right, cl: cell.left + parseFloat(cs.paddingLeft), cr: cell.right - parseFloat(cs.paddingRight), lines: Math.round(t.height / lh), sw: dd.scrollWidth, cw: dd.clientWidth };
    });
    assert.ok(r.tl >= r.cl - 0.5 && r.tr <= r.cr + 0.5 && r.sw <= r.cw, `"${r.text}" runs out of its cell: ${JSON.stringify(r)}`);
    assert.ok(r.lines <= 2, `"${r.text}" takes ${r.lines} lines`);
  });

// Late days are not errors: a pale pine wash with a pine border (Done is solid pine, Today is lime with a strong border);
// shut doors and the next-door card carry no handle; missed numbers are not struck through.
check('calendar-late-not-error', { viewports: ['phone', 'desk'], state: 'busy', route: 'calendar', shots: 'own' },
  async (page) => {
    const r = await page.evaluate(() => {
      const css = (el, p, pseudo) => getComputedStyle(el, pseudo).getPropertyValue(p);
      const tile = (c) => document.querySelector(`.door-tile.is-${c}`);
      const root = getComputedStyle(document.documentElement);
      const tok = (n) => { const d = document.createElement('i'); d.style.color = `var(${n})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
      const late = tile('late'), key = document.querySelector('.key.is-late');
      return {
        late: { bg: css(late, 'background-color'), bc: css(late, 'border-top-color'), c: css(late, 'color'), bw: css(late, 'border-top-width'), label: late.querySelector('small').textContent },
        key: { bg: css(key, 'background-color'), bc: css(key, 'border-top-color') },
        done: css(tile('done'), 'background-color'), today: { bg: css(tile('today'), 'background-color'), bw: css(tile('today'), 'border-top-width') },
        lockedAfter: css(tile('locked'), 'content', '::after'),
        missed: css(tile('missed').querySelector('b'), 'text-decoration-line'),
        pine: tok('--pine'), tint: tok('--pine-tint'), bwv: parseFloat(root.getPropertyValue('--bw')),
      };
    });
    assert.equal(r.late.bg, r.tint, 'late fill is not --pine-tint');
    assert.equal(r.late.bc, r.pine, 'late border is not pine');
    assert.equal(r.late.c, r.pine, 'late text is not pine');
    assert.equal(parseFloat(r.late.bw), r.bwv, 'late border is not --bw');
    assert.equal(r.late.label, 'Late');
    assert.equal(r.key.bg, r.tint); assert.equal(r.key.bc, r.pine);
    assert.notEqual(r.late.bg, r.done, 'late looks like done');
    assert.notEqual(r.late.bg, r.today.bg, 'late looks like today');
    assert.ok(['none', 'normal', ''].includes(r.lockedAfter), `the locked tile still has an ::after (${r.lockedAfter})`);
    assert.equal(r.missed, 'none', 'missed numbers are struck through');
    await shot(page, 'calendar');
  });

// The next-door card on a finished Today has no ::after arrow (it only exists on Today, not the calendar).
check('nextdoor-no-after', { viewports: ['phone', 'desk'], state: 'busy-done', route: 'today' },
  async (page) => {
    const r = await page.evaluate(() => {
      const el = document.querySelector('a.nextdoor');
      return el ? getComputedStyle(el, '::after').getPropertyValue('content') : null;
    });
    assert.notEqual(r, null, 'no a.nextdoor on a finished Today');
    assert.ok(['none', 'normal', ''].includes(r), `the next-door card still has an ::after (${r})`);
  });

// A late day's page stamps it LATE in the same pale pine as the calendar tile, never the error colour.
check('day-late-stamp-not-error', { viewports: ['phone', 'desk'], state: 'busy', route: 'day/5', shots: 'own' },
  async (page) => {
    const r = await page.evaluate(() => {
      const tok = (n) => { const d = document.createElement('i'); d.style.color = `var(${n})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
      const st = document.querySelector('.stamp-late');
      if (!st) return { none: true };
      const cs = getComputedStyle(st);
      return { text: st.textContent, bg: cs.backgroundColor, color: cs.color, border: cs.borderTopColor, pine: tok('--pine'), tint: tok('--pine-tint'), cran: tok('--cranberry') };
    });
    assert.ok(!r.none, 'no .stamp-late on day/5');
    assert.equal(r.text, 'Late');
    assert.notEqual(r.bg, r.cran, 'the late stamp is cranberry');
    assert.equal(r.bg, r.tint, 'late stamp fill is not --pine-tint');
    assert.equal(r.color, r.pine, 'late stamp text is not pine');
    assert.equal(r.border, r.pine, 'late stamp border is not pine');
    await shot(page, 'day-late');
  });

// A challenge that ended with days undone says so ("Over", "Time's up.") and still has an honest coach line.
check('over-not-complete', { viewports: ['phone', 'desk'], state: ['over', 'over-none'], route: 'today', shots: 'own' },
  async (page) => {
    const r = await page.evaluate(() => ({ kicker: document.querySelector('.over .kicker').textContent, h1: document.querySelector('.over h1').textContent, coach: !!document.querySelector('.over ~ * .coach blockquote p, .coach blockquote p') }));
    assert.match(r.kicker, /· Over$/);
    assert.equal(r.h1, "Time's up.");
    assert.ok(r.coach, 'no coach line on the Over screen');
    await shot(page, 'over');
  });

// ---------- Task 3: display font and type scale ----------

// No rendered text is smaller than 11px: every element with its own visible text, and every ::before
// or ::after that renders text (content other than none or an empty string), on every page in both
// states, in the player (work, rest, paused), in the open How to sheet and on the done screen.
async function smallText(page, where) {
  const small = await page.evaluate(() => {
    const out = [];
    const name = (el) => `${el.tagName.toLowerCase()}.${String(el.className).trim().replace(/\s+/g, '.')}`;
    for (const el of document.querySelectorAll('body *')) {
      if (!el.checkVisibility || !el.checkVisibility({ visibilityProperty: true })) continue;
      if (el.closest('.sr-only')) continue;
      for (const pseudo of ['::before', '::after']) {
        const cs = getComputedStyle(el, pseudo);
        if (cs.display === 'none' || /^(none|normal|""|'')$/.test(cs.content.trim())) continue;
        const fs = parseFloat(cs.fontSize);
        if (fs < 11) out.push(`${name(el)}${pseudo} ${fs}px ${cs.content.slice(0, 20)}`);
      }
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 11) out.push(`${name(el)} ${fs}px "${el.textContent.trim().slice(0, 20)}"`);
    }
    return out;
  });
  assert.deepEqual(small, [], `${where}: text under 11px: ${small.slice(0, 5).join(' ; ')}`);
}
check('min-font-11', { viewports: ['phone'], state: ['busy', 'fresh'], demos: true, route: ['today', 'calendar', 'day/8', 'day/9', 'day/20', 'progress', 'settings', 'done/13', 'story/13'] },
  async (page, vp) => {
    await smallText(page, `${vp.state} ${vp.route}`);
    if (vp.route !== 'today') return;
    await openHowto(page, false);
    await smallText(page, 'How to (run sheet)');
    await page.keyboard.press('Escape');
    await startWorkout(page);
    await smallText(page, 'player, first segment');
    assert.ok(await skipTo(page, 'clip'), 'no clip segment reached');
    await smallText(page, 'player, work with clip');
    assert.ok(await skipTo(page, 'rest'), 'no rest segment reached');
    await smallText(page, 'player, rest');
    await pause(page);
    await smallText(page, 'player, paused');
    await finishWorkout(page);
    await smallText(page, `${vp.state} done screen`);
  });

// With the display font blocked (offline first visit, slow network), the wider fallback face
// must not push anything off the side or make the player scroll.
check('font-blocked', { viewports: ['phone', 'short'], state: 'busy', demos: true, block: [/\.woff2(\?|$)/], route: OVERFLOW_ROUTES },
  async (page, vp) => {
    const barlow = await page.evaluate(() => [...document.fonts].some((f) => /Barlow/.test(f.family) && f.status === 'loaded'));
    assert.ok(!barlow, 'Barlow Condensed loaded although .woff2 is blocked');
    await noHOverflow(page);
    if (vp.route === 'today') await playerNoScroll(page);
  });

// ---------- Task 5: shared components ----------

// A list row with a 30-character title (the longest future Crew display name) and a trailing chip
// truncates with an ellipsis and never makes the row wider than its list. The worst case enters through
// the real template: the page imports js/views-ui.js and builds the row, no markup is edited in the repo.
// Placed at the top of the History list, plus one with an unbroken 60-character title.
check('lrow-truncates', { viewports: ['phone', [320, 568]], state: 'busy', route: 'progress', shots: 'own' },
  async (page, vp) => {
    const rows = await page.evaluate(async () => {
      const { lrow, chip, avatar } = await import('/js/views-ui.js');
      const list = document.querySelector('.history');
      const make = (title) => lrow({ leadHtml: avatar(title), title, meta: '4 days on the rota', endHtml: chip('On time', 'line'), href: '#day/1', cls: 'fixture' });
      const withButton = lrow({ leadHtml: avatar('Btn'), title: 'Row with a nudge button', meta: 'Crew', endHtml: '<button type="button" class="fx-btn" style="min-width:44px;min-height:44px">Nudge</button>', href: '#day/1', cls: 'fixture fx-btn-row' });
      const withChip = lrow({ title: 'Row with a plain chip', endHtml: chip('Late', 'line'), href: '#day/1', cls: 'fixture fx-chip-row' });
      const wrapped = lrow({ leadHtml: avatar('Wrap'), title: 'Bartholomew Featherstonehaugh!', meta: '4 days on the rota', endHtml: chip('On time', 'line'), href: '#day/1', cls: 'fixture fx-wrap', wrap: true });
      list.insertAdjacentHTML('afterbegin', make('Bartholomew Featherstonehaugh!') + make('W'.repeat(60)) + withButton + withChip + wrapped);
      return [...list.querySelectorAll('.lrow.fixture')].length;
    });
    assert.equal(rows, 5);
    await settle(page);
    const m = await page.evaluate(() => [...document.querySelectorAll('.history .lrow')].map((r) => {
      const list = r.parentElement.getBoundingClientRect();
      const b = r.getBoundingClientRect();
      const t = r.querySelector('.lrow-title');
      const end = r.querySelector('.lrow-end')?.getBoundingClientRect();
      return {
        fixture: r.classList.contains('fixture'), wide: Math.max(0, b.right - list.right, list.left - b.left),
        ellipsis: getComputedStyle(t).textOverflow === 'ellipsis', clipped: t.scrollWidth > t.clientWidth,
        endOut: end ? Math.max(0, end.right - b.right) : 0, height: b.height,
      };
    }));
    const fx = m.filter((r) => r.fixture).slice(0, 2); // the two single-line fixtures (inserted first, in this order)
    assert.equal(fx.length, 2);
    for (const r of m) {
      assert.equal(r.wide, 0, `a row is ${r.wide}px wider than its list`);
      assert.ok(r.ellipsis, 'title has no text-overflow: ellipsis');
      assert.equal(r.endOut, 0, 'the trailing chip is pushed out of the row');
      assert.ok(r.height >= 56 - 0.5, `row is ${r.height}px tall (min 3.5rem)`);
    }
    assert.ok(fx.every((r) => r.clipped), `a long title is not truncated at ${vp.name}: ${JSON.stringify(fx)}`);
    // Taps: a control in the end slot is the target at its centre; a plain chip lets the tap reach the row link.
    const taps = await page.evaluate(() => {
      const at = (el) => { const r = el.getBoundingClientRect(); el.scrollIntoView({ block: 'center' }); const r2 = el.getBoundingClientRect(); return document.elementFromPoint(r2.left + r2.width / 2, r2.top + r2.height / 2) || r; };
      const btn = document.querySelector('.fx-btn');
      const chipEl = document.querySelector('.fx-chip-row .lrow-end .chip');
      return { btnHit: at(btn) === btn, chipHitsLink: !!at(chipEl).closest('.lrow-title a') || at(chipEl).matches('.lrow-title a') };
    });
    assert.ok(taps.btnHit, 'a button in the end slot cannot be tapped (the row link covers it)');
    assert.ok(taps.chipHitsLink, 'a tap on a plain end chip does not reach the row link');
    // Wrapped row: at most two lines, nothing overflows its row or the list.
    const w = await page.evaluate(() => {
      const r = document.querySelector('.fx-wrap'); const t = r.querySelector('.lrow-title'); const list = r.parentElement.getBoundingClientRect(); const b = r.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(t).lineHeight);
      return { lines: Math.round(t.getBoundingClientRect().height / lh), wide: Math.max(0, b.right - list.right, list.left - b.left), clip: t.scrollWidth > t.clientWidth + 1, align: getComputedStyle(r).alignItems };
    });
    assert.ok(w.lines >= 1 && w.lines <= 2, `wrapped title is ${w.lines} lines`);
    assert.equal(w.wide, 0, 'wrapped row is wider than its list');
    assert.ok(!w.clip, 'wrapped title overflows sideways');
    assert.match(w.align, /^(flex-|flow-)?start$/);
    assert.ok(!m.filter((r) => !r.fixture).some((r) => r.clipped), 'a normal history title was truncated');
    await noHOverflow(page);
    await shot(page, 'long-rows');
  });

// Keyboard focus on a row link is visible: the ring is drawn on the stretched ::after because the
// title (overflow: hidden) would clip an outline on the link itself.
check('lrow-focus-visible', { viewports: ['phone', [320, 568]], state: 'busy', route: 'progress' },
  async (page) => {
    let hit = false;
    for (let i = 0; i < 80 && !hit; i++) {
      await page.keyboard.press('Tab');
      hit = await page.evaluate(() => document.activeElement?.matches('.history .lrow-title a') && document.activeElement === document.querySelector('.history .lrow-title a'));
    }
    assert.ok(hit, 'could not Tab onto the first history row link');
    const o = await page.evaluate(() => {
      const a = document.activeElement;
      const cs = getComputedStyle(a, '::after');
      return { focusVisible: a.matches(':focus-visible'), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), own: getComputedStyle(a).outlineStyle };
    });
    assert.ok(o.focusVisible, ':focus-visible does not match after keyboard focus');
    assert.notEqual(o.style, 'none', 'the row link shows no focus ring (::after outline-style is none)');
    assert.ok(o.width >= 2, `focus ring is ${o.width}px wide`);
  });

// ---------- Task 6: player layout with the clip ----------

// Where the timer and the next-up line sit, and the timer's size. Rounded to 0.1px.
const anchors = (page) => page.evaluate(() => {
  const t = document.querySelector('[data-timer]');
  const n = document.querySelector('.pl-nextbox');
  const r = (v) => Math.round(v * 10) / 10;
  return {
    timerBottom: r(t.getBoundingClientRect().bottom), font: getComputedStyle(t).fontSize,
    nextTop: n && n.getClientRects().length ? r(n.getBoundingClientRect().top) : null,
    seg: `${document.querySelector('[data-player]').className.match(/is-(work|rest)/)[1]}${document.querySelector('.player.has-demo:not(.no-room)') ? '+clip' : ''}`,
  };
});
const spread = (xs) => Math.max(...xs) - Math.min(...xs);
function assertStill(seen) {
  const fonts = new Set(seen.map((s) => s.font));
  assert.equal(fonts.size, 1, `the timer's font-size changed: ${[...fonts].join(', ')}`);
  const tb = seen.map((s) => s.timerBottom);
  assert.ok(spread(tb) <= 2, `the timer's bottom edge moved ${spread(tb).toFixed(1)}px: ${seen.map((s) => `${s.seg}@${s.timerBottom}`).join(' ')}`);
  const nt = seen.map((s) => s.nextTop).filter((v) => v !== null);
  if (nt.length) assert.ok(spread(nt) <= 2, `the next-up line moved ${spread(nt).toFixed(1)}px: ${seen.map((s) => `${s.seg}@${s.nextTop}`).join(' ')}`);
}

// The timer and the next-up line stay put across clip and no-clip moves, work and rest: the clock is
// bottom-anchored, so whatever sits above it (clip, coach line, cue) never moves them.
check('timer-stable', { viewports: ['phone', 'short', 'desk', [320, 568], [360, 640]], state: 'busy', demos: true },
  async (page, vp) => {
    await startWorkout(page);
    const seen = [await anchors(page)];
    for (let i = 0; i < 10; i++) {
      assert.ok(await skip(page), `the workout ended after ${i} skips`);
      seen.push(await anchors(page));
    }
    const kinds = new Set(seen.map((s) => s.seg));
    // Short screens have no room for the clip band at all, so only taller ones must show clips.
    if (vp.h >= 667) assert.ok(kinds.has('work+clip') && kinds.has('rest+clip'), `segments seen: ${[...kinds].join(', ')}`);
    assert.ok(kinds.has('work') || kinds.has('rest'), `no segment without a clip was seen (it would prove nothing about the no-clip layout): ${[...kinds].join(', ')}`);
    assertStill(seen);
  });

// The longest real next-up lines ("Rest 0:20, then Slow backpack good morning") fit the two lines kept for
// them on narrow phones, so the timer never moves. Runs the whole Day 16 and requires that line to have shown.
check('timer-stable-long-next', { viewports: ['phone', [320, 568], [360, 640]], state: 'long', demos: true },
  async (page) => {
    await startWorkout(page);
    const seen = [];
    let longest = '';
    for (let i = 0; i < 80 && (await page.locator('[data-player]').count()); i++) {
      seen.push(await anchors(page));
      const n = await page.evaluate(() => {
        const el = document.querySelector('.pl-next');
        if (!el) return null;
        const lh = parseFloat(getComputedStyle(el).lineHeight);
        return { text: el.textContent.trim(), lines: Math.round(el.getBoundingClientRect().height / lh), clipped: el.scrollHeight > el.clientHeight + 1 };
      });
      if (n) {
        if (n.text.length > longest.length) longest = n.text;
        assert.ok(n.lines <= 2, `next-up "${n.text}" takes ${n.lines} lines`);
        assert.ok(!n.clipped, `next-up "${n.text}" is clipped`);
      }
      if (!(await skip(page))) break;
    }
    assert.match(longest, /then (Slow backpack good morning|Backpack single-leg bridge)/, `the longest next-up seen was "${longest}"`);
    assertStill(seen);
  });

// Luminance contrast of two [r,g,b] colours.
const lum = (c) => { const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const rgb = (css) => css.match(/[\d.]+/g).slice(0, 3).map(Number);

// Rest screens: "Rest" is a small solid chip (cream on cranberry-deep, AA), "Day N of M" never breaks, and
// the dimmed timer at rest (paused or ready) keeps 3:1 (large text) on the cream card.
check('rest-chip-and-dim', { viewports: ['phone', [320, 568]], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    const who = await page.evaluate(() => {
      const el = document.querySelector('.pl-who');
      const node = [...el.childNodes].find((n) => n.nodeType === 3);
      const at = node.textContent.indexOf('Day');
      const r = document.createRange(); r.setStart(node, at); r.setEnd(node, node.textContent.length - (/make-up/.test(node.textContent) ? ' · make-up'.length : 0));
      const tops = new Set([...r.getClientRects()].map((q) => Math.round(q.top)));
      return { lines: tops.size, text: r.toString() };
    });
    assert.equal(who.lines, 1, `"${who.text}" wraps inside the top line`);
    assert.ok(await skipTo(page, 'rest'), 'no rest segment reached');
    // The Rest chip and the Next chip share one line, centred as a pair (critique 4).
    const chipInfo = () => page.evaluate(() => {
      const l = document.querySelector('.pl-label'); const cs = getComputedStyle(l); const b = l.getBoundingClientRect(); const p = document.querySelector('[data-player]').getBoundingClientRect();
      const n = document.querySelector('.pl-upnext .chip').getBoundingClientRect();
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
      return { bg: cs.backgroundColor, fg: cs.color, radius: cs.borderRadius, pad: cs.padding, lines: Math.round((b.height - parseFloat(cs.paddingTop) * 2) / lh), centred: Math.abs((Math.min(b.left, n.left) + Math.max(b.right, n.right)) / 2 - (p.left + p.right) / 2) <= 2, text: l.textContent };
    });
    let c = await chipInfo();
    assert.ok(ratio(rgb(c.fg), rgb(c.bg)) >= 4.5, `the Rest chip contrast is ${ratio(rgb(c.fg), rgb(c.bg)).toFixed(2)}`);
    assert.equal(c.radius, '4px');
    assert.ok(c.centred && c.lines === 1, `the Rest chip is ${c.lines} lines, centred ${c.centred}`);
    await page.locator('[data-act="pl-toggle"]').click(); // pause
    await page.waitForSelector('.player.is-rest.is-paused');
    await settle(page);
    c = await chipInfo();
    assert.equal(c.text.replace(/\s/g, ' '), 'Paused · Rest');
    assert.ok(c.lines === 1, `"Paused · Rest" is ${c.lines} lines`);
    const t = await page.evaluate(() => {
      const el = document.querySelector('[data-timer]');
      const cs = getComputedStyle(el); let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity);
      return { fg: cs.color, bg: getComputedStyle(document.querySelector('[data-player]')).backgroundColor, o };
    });
    const f = rgb(t.fg); const b = rgb(t.bg); const mix = f.map((v, i) => v * t.o + b[i] * (1 - t.o));
    assert.ok(ratio(mix, b) >= 3, `the dimmed rest timer is ${ratio(mix, b).toFixed(2)}:1 on cream (opacity ${t.o})`);
  });

// The focus ring over the footage reads pine, cream, pine: the pine shadow reaches past the cream outline.
check('clip-focus-ring', { viewports: ['phone'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    assert.ok(await skipTo(page, 'clip'), 'no clip segment reached');
    await page.locator('.pl-howto').first().focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const ring = await page.evaluate(() => {
      const el = document.activeElement; const cs = getComputedStyle(el);
      return { match: el.matches('.pl-clip :focus-visible'), outline: parseFloat(cs.outlineWidth), offset: parseFloat(cs.outlineOffset), colour: cs.outlineColor, shadow: cs.boxShadow };
    });
    assert.ok(ring.match, 'the How to button is not :focus-visible after keyboard focus');
    const spread = parseFloat(ring.shadow.match(/\d+(\.\d+)?px(?=\s*$|\s*,)/)?.[0] || ring.shadow.split(/\s+/).filter((x) => /px/.test(x)).pop());
    assert.ok(spread > ring.outline + ring.offset, `the pine shadow (${spread}px) does not extend past the cream outline (${ring.offset + ring.outline}px): ${ring.shadow}`);
    await shot(page, 'focus');
  });

// The quit confirm is on the player's own surface (pine at work, cream at rest). The control that
// takes focus when it opens ("Keep going") and the others must show a ring of >= 3:1 against that panel.
check('quit-confirm-focus-ring', { viewports: ['phone', [320, 568]], state: 'busy', demos: true },
  async (page) => {
    const probe = async (where) => {
      await page.locator('.pl-quit').focus();
      await page.keyboard.press('Enter'); // keyboard modality, so :focus-visible applies to the auto-focused button
      await page.locator('.pl-confirm[role="alert"]').waitFor();
      await settle(page);
      for (let i = 0; i < 2; i++) {
        const r = await page.evaluate(() => {
          const el = document.activeElement;
          const cs = getComputedStyle(el);
          return { inPanel: !!el.closest('.pl-confirm'), name: el.textContent.trim(), vis: el.matches(':focus-visible'), style: cs.outlineStyle, ring: cs.outlineColor, bg: getComputedStyle(document.querySelector('.pl-confirm')).backgroundColor };
        });
        assert.ok(r.inPanel, `${where}: focus is not in the confirm panel`);
        assert.ok(r.vis && r.style !== 'none', `${where}: "${r.name}" shows no focus ring`);
        const c = ringContrast(r.ring, r.bg);
        assert.ok(c >= 3, `${where}: "${r.name}" ring ${r.ring} on the panel ${r.bg} is ${c.toFixed(2)}:1`);
        await page.keyboard.press('Tab');
      }
      await page.locator('[data-act="pl-keep"]').click();
      await page.locator('.pl-confirm[role="alert"]').waitFor({ state: 'detached' });
    };
    await startWorkout(page);
    assert.ok(await skipTo(page, 'work'), 'no work segment');
    await probe('work');
    assert.ok(await skipTo(page, 'rest'), 'no rest segment');
    await probe('rest');
  });

// Cold start: the demo data arrives a while after the move began, the band appears mid-move, and
// nothing below it moves (the timer, its size, the next-up line).
check('timer-stable-cold', { viewports: ['phone', 'short'], state: 'busy', demos: true, demoDelay: 2500 },
  async (page) => {
    await page.locator('[data-act="start"]').first().click();
    await page.locator('[data-player]').waitFor();
    await page.locator('[data-act="pl-toggle"]').click();
    await settle(page);
    assert.equal(await page.locator('.pl-clip').count(), 0, 'the band was there before the data arrived; the check proves nothing');
    const before = await anchors(page);
    await page.locator('.pl-clip').waitFor({ timeout: 8000 });
    await settle(page);
    const after = await anchors(page);
    assert.match(after.seg, /\+clip/, 'the band arrived but the clip is hidden (no-room)');
    assertStill([before, after]);
  });

// The clip's How to button is a real tap target, sits on the clip, and is not the Pause colour.
check('howto-btn-44', { viewports: ['phone', 'short'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    assert.ok(await skipTo(page, 'clip'), 'no clip segment reached');
    const r = await page.evaluate(() => {
      const b = document.querySelector('.pl-howto');
      const c = document.querySelector('.pl-clip').getBoundingClientRect();
      const h = b.getBoundingClientRect();
      return { w: h.width, h: h.height, inside: h.left >= c.left && h.right <= c.right && h.top >= c.top && h.bottom <= c.bottom, bg: getComputedStyle(b).backgroundColor };
    });
    assert.ok(r.w >= 44 && r.h >= 44, `How to is ${r.w}x${r.h}`);
    assert.ok(r.inside, 'How to is not inside the clip');
    assert.notEqual(r.bg, 'rgb(217, 245, 100)', 'How to is lime, the Pause colour');
  });

// Layout A, top to bottom: name, clip, cue, timer. On a move with no clip, the coach line takes the
// clip's slot (between the name and the cue) when the screen is tall enough to show it.
check('clip-under-name', { viewports: ['phone'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    assert.ok(await skipTo(page, 'clip'), 'no clip segment reached');
    const tops = async (sels) => Promise.all(sels.map(async (s) => (await box(page, s))?.y ?? null));
    const t = await tops(['.pl-name', '.pl-clip', '.pl-cue', '[data-timer]']);
    assert.ok(t.every((v) => v !== null), `missing part: ${JSON.stringify(t)}`);
    assert.ok(t[0] < t[1] && t[1] < t[2] && t[2] < t[3], `tops of name, clip, cue, timer: ${t.join(', ')}`);
    let found = false;
    for (let i = 0; i < 40 && !found; i++) {
      found = (await page.locator('.player.is-work:not(.has-demo)').count()) > 0;
      if (!found && !(await skip(page))) break;
    }
    assert.ok(found, 'no work segment without a clip within reach');
    const c = await tops(['.pl-name', '.pl-coach', '.pl-cue']);
    assert.ok(c[1] !== null, 'the coach line is hidden on a no-clip move at 844px tall'); // 740px and under hide it
    assert.ok(c[0] < c[1] && c[1] < c[2], `tops of name, coach, cue: ${c.join(', ')}`);
  });

// ---------- critique 3: room for the cue and the clip ----------

// Wait until no message (.pl-quip) is showing in the player.
const quipGone = (page) => page.waitForFunction(() => ![...document.querySelectorAll('.pl-quip')].some((e) => e.textContent.trim()), null, { timeout: 6000 }).then(() => settle(page));

// Shown and on screen: a box with height, not hidden, inside the player.
const shown = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el || !el.getClientRects().length) return false;
  const b = el.getBoundingClientRect(); const p = document.querySelector('[data-player]').getBoundingClientRect();
  return b.height > 0 && getComputedStyle(el).visibility !== 'hidden' && b.top >= p.top - 1 && b.bottom <= p.bottom + 1;
}, sel);

// The cue is an instruction: it is the last thing a short screen gives up. A move without a clip shows
// its cue at every size; on screens 667px and taller a move with a clip shows both the clip and the cue.
check('player-cue-visible', { viewports: [[320, 568], [390, 560], 'short', 'phone', 'desk'], state: 'busy', demos: true },
  async (page, vp) => {
    await startWorkout(page);
    assert.ok(await skipTo(page, 'noclip'), 'no work segment without a clip reached');
    await quipGone(page); // under 560px tall the Skip message sits over the cue for its time
    assert.ok(await shown(page, '.pl-cue'), 'the cue is hidden on a move without a clip');
    assert.ok(await skipTo(page, 'clip'), 'no work segment with a clip reached');
    await quipGone(page);
    if (vp.h >= 667) {
      assert.ok(await shown(page, '.pl-clip'), 'the clip is hidden on a clip move');
      assert.ok(await shown(page, '.pl-cue'), 'the cue is hidden under a clip');
    } else {
      assert.ok(await shown(page, '.pl-cue'), 'the cue is hidden on a clip move');
    }
  });

// Tall phones use their height: on a clip move no empty band taller than 96px is left between the parts
// above the timer (top strip, label and name, clip, cue, timer).
check('player-no-dead-band', { viewports: ['phone'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    for (const want of ['clip', 'rest']) {
      assert.ok(await skipTo(page, want), `no ${want} segment reached`);
      const r = await page.evaluate(() => {
        const parts = ['.pl-top', '.pl-live', '.pl-clip', '.pl-coach', '.pl-cuebox', '[data-timer]'].map((s) => {
          const el = document.querySelector(s);
          if (!el || !el.getClientRects().length) return null;
          const b = el.getBoundingClientRect();
          return b.height ? { s, top: b.top, bottom: b.bottom } : null;
        }).filter(Boolean).sort((a, b) => a.top - b.top);
        const gaps = parts.slice(1).map((p, i) => ({ between: `${parts[i].s} / ${p.s}`, gap: Math.round(p.top - parts[i].bottom) }));
        return { gaps, clip: !!document.querySelector('.player.has-demo:not(.no-room)') };
      });
      if (want === 'rest' && !r.clip) continue; // a rest before a move without a clip: nothing to fill with
      const worst = r.gaps.reduce((a, b) => (b.gap > a.gap ? b : a));
      assert.ok(worst.gap <= 96, `${want}: ${worst.gap}px empty between ${worst.between} (${r.gaps.map((g) => `${g.between} ${g.gap}`).join(', ')})`);
    }
  });

// Pausing never resizes the clip (the screen-dim note sits over the cue instead of taking room).
check('pause-keeps-clip-size', { viewports: ['short', 'phone'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    for (const want of ['clip', 'rest']) {
      assert.ok(await skipTo(page, want), `no ${want} segment reached`);
      if (!(await page.locator('.player.has-demo').count())) continue;
      const before = await box(page, '.pl-clip');
      assert.ok(before, `${want}: the clip is hidden while running`);
      await pause(page);
      const after = await box(page, '.pl-clip');
      assert.ok(after, `${want}: the clip is hidden after Pause`);
      assert.ok(Math.abs(after.w - before.w) < 0.5 && Math.abs(after.h - before.h) < 0.5 && Math.abs(after.y - before.y) < 0.5,
        `${want}: Pause moved or resized the clip from ${JSON.stringify(before)} to ${JSON.stringify(after)}`);
      await page.locator('[data-act="pl-toggle"]').click(); // resume
      await page.waitForSelector('.player.is-running');
      await settle(page);
      const again = await box(page, '.pl-clip');
      assert.ok(again && Math.abs(again.h - before.h) < 0.5, `${want}: Resume resized the clip from ${before.h} to ${again && again.h}`);
    }
  });

// No empty framed box while a clip loads: before its first frame the clip is a quiet, borderless
// placeholder of the same size (How to still there); the frame appears with the first frame and
// nothing moves. (The harness's mp4 never loads, so the first frame is simulated with loadeddata.)
check('clip-frame-on-load', { viewports: ['phone', 'short'], state: 'busy', demos: true, shots: 'own' },
  async (page) => {
    await startWorkout(page, { run: false });
    assert.ok(await page.locator('.player.has-demo').count(), 'the first move has no clip');
    const look = () => page.evaluate(() => {
      const c = document.querySelector('.pl-clip'); const cs = getComputedStyle(c); const b = c.getBoundingClientRect();
      const a = (cs.borderTopColor.match(/[\d.]+/g) || [])[3];
      return { w: b.width, h: b.height, y: b.top, border: parseFloat(cs.borderTopWidth) > 0 && (a === undefined || parseFloat(a) > 0), howto: !!document.querySelector('.pl-howto')?.getClientRects().length };
    });
    const cold = await look();
    assert.ok(!cold.border, 'the clip shows its frame before it has a frame of video (an empty framed box)');
    assert.ok(cold.howto, 'How to is not available while the clip loads');
    await shot(page, 'cold');
    await page.evaluate(() => document.querySelector('.pl-video').dispatchEvent(new Event('loadeddata')));
    await settle(page);
    const warm = await look();
    assert.ok(warm.border, 'the frame does not appear with the first frame');
    assert.ok(Math.abs(warm.w - cold.w) < 0.5 && Math.abs(warm.h - cold.h) < 0.5 && Math.abs(warm.y - cold.y) < 0.5, `the clip moved when its first frame came: ${JSON.stringify(cold)} -> ${JSON.stringify(warm)}`);
    await page.locator('[data-act="pl-toggle"]').click(); // Go: the same clip, still framed
    await settle(page);
    assert.ok((await look()).border, 'the frame went away on Go (the clip was rebuilt)');
  });

// P3: the work screen's lime coach stripe stays out of the quit confirm (cranberry-tint panel), and the
// disabled Back button's focus ring keeps 3:1 against the player.
check('player-p3', { viewports: ['phone'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page, { run: false });
    await page.locator('[data-act="pl-toggle"]').focus();
    await page.keyboard.press('Shift+Tab');
    const ring = await page.evaluate(() => {
      const el = document.activeElement; const cs = getComputedStyle(el);
      let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity);
      return { act: el.dataset.act, disabled: el.getAttribute('aria-disabled'), fv: el.matches(':focus-visible'), colour: cs.outlineColor, style: cs.outlineStyle, o, bg: getComputedStyle(document.querySelector('[data-player]')).backgroundColor };
    });
    assert.equal(ring.act, 'pl-back', 'Shift+Tab from Go did not reach Back');
    assert.equal(ring.disabled, 'true', 'Back is not disabled on the first move');
    assert.ok(ring.fv && ring.style !== 'none', 'the disabled Back shows no focus ring');
    const f = rgb(ring.colour); const b = rgb(ring.bg); const mix = f.map((v, i) => v * ring.o + b[i] * (1 - ring.o));
    assert.ok(ratio(mix, b) >= 3, `the disabled Back's focus ring is ${ratio(mix, b).toFixed(2)}:1 (opacity ${ring.o})`);
    await page.locator('[data-act="pl-toggle"]').click(); // Go
    // Critique 5: the confirm itself carries no coach line (it replaces the controls); the coach's word on
    // quitting takes the coach line's slot, where that shows (a move without a clip at 844px tall).
    assert.ok(await skipTo(page, 'noclip'), 'no move without a clip');
    await page.locator('[data-act="pl-quit"]').click();
    await page.locator('.pl-confirm[role="alert"]').waitFor();
    const coach = await page.evaluate(() => {
      const c = document.querySelector('.pl-coach .coach p');
      return { slot: c && c.checkVisibility() ? c.textContent : null, inConfirm: !!document.querySelector('.pl-confirm .coach') };
    });
    assert.ok(!coach.inConfirm, 'a coach line (with its stripe) sits inside the quit confirm');
    assert.ok(coach.slot && PROG.coach[PROG.defaultVoice].quit.includes(coach.slot), `the coach slot does not say a quit line (${coach.slot})`);
  });

// ---------- critique 4: nothing overlaps; How to on small phones; keys; balance ----------

// Nothing in the player sits on anything else: clip, no-clip and rest moves, running and paused, and the quit
// confirm, from the smallest phone to the desk.
check('player-no-overlap', { viewports: [[320, 568], [390, 560], 'short', 'phone', [844, 390], 'desk'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    for (const want of ['clip', 'noclip', 'rest']) {
      assert.ok(await skipTo(page, want), `no ${want} segment reached`);
      await assertNoOverlap(page, `${want} running`);
      await pause(page);
      await assertNoOverlap(page, `${want} paused`);
      await page.locator('[data-act="pl-quit"]').click();
      await page.locator('.pl-confirm[role="alert"]').waitFor();
      await settle(page);
      await assertNoOverlap(page, `${want} quit confirm`);
      await page.locator('[data-act="pl-keep"]').click();
      await page.locator('.pl-confirm[role="alert"]').waitFor({ state: 'detached' });
      await page.locator('[data-act="pl-toggle"]').click(); // resume
      await page.waitForSelector('.player.is-running');
      await settle(page);
    }
  });

// Small phones keep a way to the demo: on a move with a clip, either the clip shows with its How to button, or a
// How to text button (44px, overlapping nothing) does, and it opens the sheet; never both. At 320x568 the clip
// itself shows on at least one move of the day (one-line names leave room for a small clip).
check('player-howto-reachable', { viewports: [[320, 568], [390, 560], [844, 390]], state: 'busy', demos: true },
  async (page, vp) => {
    await startWorkout(page);
    let clips = 0; let texts = 0; let opened = false;
    for (let i = 0; i < 60 && (await player(page).count()); i++) {
      if (await page.locator('.player.is-work.has-demo').count()) {
        const r = await page.evaluate(() => {
          const vis = (e) => !!e && e.checkVisibility({ visibilityProperty: true });
          const clip = document.querySelector('.pl-clip');
          const all = [...document.querySelectorAll('[data-player] [data-act="howto"]')].filter(vis);
          const b = all[0] && all[0].getBoundingClientRect();
          return { clip: vis(clip), clipBtn: vis(clip && clip.querySelector('.pl-howto')), n: all.length, text: all.length === 1 && all[0].matches('.pl-howto-text'), w: b ? b.width : 0, h: b ? b.height : 0 };
        });
        if (r.n !== 1) {
          const parts = await playerParts(page);
          assert.fail(`segment ${i} (${await page.evaluate(() => document.querySelector('[data-player]').className)}): ${r.n} visible How to buttons; parts ${Object.entries(parts).map(([k, b]) => `${k} ${Math.round(b.y)}-${Math.round(b.y + b.h)}`).join(', ')}`);
        }
        if (r.clip) { assert.ok(r.clipBtn, `segment ${i}: the clip shows without its How to button`); clips++; } else {
          assert.ok(r.text, `segment ${i}: the clip is hidden and there is no How to text button`);
          assert.ok(r.w >= 44 && r.h >= 44, `segment ${i}: the How to text button is ${r.w}x${r.h}`);
          await assertNoOverlap(page, `segment ${i}`);
          texts++;
          if (!opened) {
            opened = true;
            await quipGone(page); // under 560px tall the Skip message covers the cue (and this button) for its time
            // The one-off screen-dim note covers the cue (and this button) on the first pause where the wake lock
            // failed; pause and resume once so it has been seen, as it would have been by then.
            await pause(page);
            await page.locator('[data-act="pl-toggle"]').click();
            await page.waitForSelector('.player.is-running');
            await settle(page);
            await page.locator('.pl-howto-text').focus();
            await page.keyboard.press('Enter');
            await page.locator('dialog.howto[open] #howto-title').waitFor();
            await page.keyboard.press('Escape');
            await page.locator('dialog.howto[open]').waitFor({ state: 'detached' }).catch(() => {});
            await settle(page);
            const back = await page.evaluate(() => { const a = document.activeElement; return a && a.matches('[data-act="howto"]') && a.checkVisibility() ? 'ok' : `${a && a.outerHTML.slice(0, 80)} in ${document.querySelector('[data-player]').className}`; });
            assert.equal(back, 'ok', 'closing the sheet did not return focus to the How to button');
            await page.locator('[data-act="pl-toggle"]').click(); // How to paused the workout
            await page.waitForSelector('.player.is-running');
          }
        }
      }
      if (!(await skip(page))) break;
    }
    if (vp.w === 320) assert.ok(clips >= 1, `no move of the day shows its clip at 320x568 (${texts} show the text button)`);
    assert.ok(clips + texts > 0, 'no move with a clip was seen');
  });

// Keys in the player: Space pauses (unchanged), ArrowRight skips, ArrowLeft goes back (not with a modifier,
// not in the quit confirm); Esc cancels the quit confirm and puts focus back on Quit.
check('player-keys', { viewports: ['phone'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    const where = () => page.evaluate(() => `${document.querySelector('.pl-label').textContent}|${document.querySelector('.pl-name').textContent}|${document.querySelector('[data-player]').className.match(/is-(work|rest)/)[0]}`);
    await page.locator('.pl-name').click(); // focus on nothing in particular
    const a = await where();
    await page.keyboard.press('ArrowRight');
    await demosQuiet(page);
    const b = await where();
    assert.notEqual(b, a, 'ArrowRight did not skip');
    await page.keyboard.press('Alt+ArrowLeft');
    await demosQuiet(page);
    assert.equal(await where(), b, 'Alt+ArrowLeft moved the workout');
    await page.keyboard.press('ArrowLeft');
    await demosQuiet(page);
    assert.equal(await where(), a, 'ArrowLeft did not go back');
    await page.locator('[data-act="pl-quit"]').click();
    await page.locator('.pl-confirm[role="alert"]').waitFor();
    const c = await where();
    await page.keyboard.press('ArrowRight');
    await settle(page);
    assert.equal(await where(), c, 'ArrowRight moved the workout behind the quit confirm');
    assert.ok(await page.locator('.pl-confirm[role="alert"]').count(), 'ArrowRight closed the quit confirm');
    await page.keyboard.press('Escape');
    await page.locator('.pl-confirm[role="alert"]').waitFor({ state: 'detached' });
    const focus = await page.evaluate(() => document.activeElement && document.activeElement.dataset.act);
    assert.equal(focus, 'pl-quit', 'Esc did not put focus back on Quit');
    await page.locator('.pl-name').click();
    const running = await page.locator('.player.is-running').count();
    await page.keyboard.press(' ');
    await settle(page);
    assert.notEqual(await page.locator('.player.is-running').count(), running, 'Space did not toggle pause');
  });

// No dead hole: between the move name and the timer the empty space is shared out, not left as one band under the
// cue (a move without a clip at 390x667, a hidden clip at 320x568).
check('player-balanced', { viewports: ['short', [320, 568]], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    for (let i = 0; i < 12 && (await player(page).count()); i++) {
      const r = await page.evaluate(() => {
        // A message in the coach line's slot stands in for the quote (it is content, not a hole).
        const parts = ['.pl-live', '.pl-clip', '.pl-coach .coach', '.pl-coach > .pl-quip', '.pl-cuebox', '.pl-howto-text', '[data-timer]'].map((s) => {
          const el = document.querySelector(s);
          if (!el || !el.checkVisibility({ visibilityProperty: true })) return null;
          const b = el.getBoundingClientRect();
          return b.height ? { s, top: b.top, bottom: b.bottom } : null;
        }).filter(Boolean).sort((a, b) => a.top - b.top);
        const gaps = parts.slice(1).map((p, k) => ({ between: `${parts[k].s} / ${p.s}`, gap: Math.round(p.top - parts[k].bottom) }));
        return { gaps, cls: document.querySelector('[data-player]').className };
      });
      const worst = r.gaps.reduce((a, b) => (b.gap > a.gap ? b : a));
      assert.ok(worst.gap <= 60, `segment ${i} (${r.cls}): ${worst.gap}px empty between ${worst.between} (${r.gaps.map((g) => `${g.between} ${g.gap}`).join(', ')})`);
      if (!(await skip(page))) break;
    }
  });

// P3: at rest the REST and NEXT chips share one centred line; the PAUSED stamp keeps clear of the screen-dim
// note and the cue; the quit confirm states its question at every size.
check('player-p3-round4', { viewports: [[320, 568], 'short', 'phone'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    assert.ok(await skipTo(page, 'rest'), 'no rest segment');
    const chips = await page.evaluate(() => {
      const a = document.querySelector('.pl-label').getBoundingClientRect(); const b = document.querySelector('.pl-upnext .chip').getBoundingClientRect();
      const p = document.querySelector('[data-player]').getBoundingClientRect();
      return { dy: Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2), mid: Math.abs((Math.min(a.left, b.left) + Math.max(a.right, b.right)) / 2 - (p.left + p.right) / 2) };
    });
    assert.ok(chips.dy <= 2, `REST and NEXT are not on one line (${chips.dy}px apart)`);
    assert.ok(chips.mid <= 2, `REST and NEXT are not centred (${chips.mid}px off)`);
    assert.ok(await skipTo(page, 'clip'), 'no clip segment');
    await pause(page);
    const gap = await page.evaluate(() => {
      const s = document.querySelector('.pl-paused').getBoundingClientRect();
      const above = ['.pl-note', '.pl-cue', '.pl-clip', '.pl-howto-text'].map((q) => document.querySelector(q)).filter((e) => e && e.checkVisibility({ visibilityProperty: true }));
      return Math.min(...above.map((e) => s.top - e.getBoundingClientRect().bottom));
    });
    assert.ok(gap >= 4, `the PAUSED stamp is ${gap.toFixed(1)}px from the part above it`);
    await page.locator('[data-act="pl-quit"]').click();
    await page.locator('.pl-confirm[role="alert"]').waitFor();
    const q = await page.evaluate(() => {
      const el = document.querySelector('.pl-confirm-q');
      return el && el.checkVisibility() ? el.textContent.trim() : null;
    });
    assert.ok(q && q.endsWith('?'), `the quit confirm asks no visible question (${q})`);
  });

// ---------- critique 5: quips are never cut; the quit confirm replaces the controls ----------

// Pick a coach voice the way a person does (Settings), then come back to Today.
async function setVoice(page, voice) {
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.locator(`input[name="voice"][value="${voice}"]`).check();
  await settle(page);
  await page.evaluate(() => { location.hash = '#/today'; });
  await page.locator('[data-act="start"]').first().waitFor();
  await settle(page);
}

// A message in the next-up row is never ellipsized or clamped: the longest Skip quip of each voice shows in
// full (no clamp, nothing hidden by overflow), inside the player, clear of the timer and the controls, and
// the timer keeps its box. On a move with a clip, one without and a rest; all four viewports keep the row.
const longestOf = (lines) => lines.reduce((a, b) => (b.length > a.length ? b : a));
check('player-quip-not-clipped', { viewports: [[320, 568], 'short', 'phone', 'desk'], state: 'busy', demos: true, toastShots: true, shots: 'own' },
  async (page) => {
    for (const voice of Object.keys(PROG.coach)) {
      const text = longestOf(PROG.coach[voice].skip);
      await setVoice(page, voice);
      await startWorkout(page);
      for (const want of ['clip', 'noclip', 'rest']) {
        assert.ok(await skipTo(page, want), `${voice}: no ${want} segment reached`);
        await quipGone(page); // the real Skip's quip has had its time
        const before = await box(page, '[data-timer]');
        await page.evaluate((t) => window.__fitmas.toast(t, 1500, { coach: true }), text);
        await settle(page);
        const label = `${voice} ${want}`;
        const q = await page.evaluate(() => {
          const el = [...document.querySelectorAll('.pl-quip')].find((e) => e.textContent.trim() && e.checkVisibility({ visibilityProperty: true }));
          if (!el) return null;
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          const p = document.querySelector('[data-player]').getBoundingClientRect();
          const rect = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; };
          return {
            text: el.textContent, where: el.parentElement.className, sh: el.scrollHeight, ch: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth,
            overflow: cs.textOverflow, clamp: cs.webkitLineClamp, lines: Math.round(r.height / parseFloat(cs.lineHeight)),
            inside: r.left >= p.left - 0.5 && r.right <= p.right + 0.5 && r.top >= p.top - 0.5 && r.bottom <= p.bottom + 0.5,
            top: r.top, bottom: r.bottom, timer: rect('[data-timer]'), controls: rect('.pl-controls'),
          };
        });
        assert.ok(q, `${label}: the longest quip is not showing`);
        assert.ok(q.text.endsWith(text), `${label}: the quip reads "${q.text}"`);
        // In the coach line's slot (above the timer) when that shows and holds it whole, else the next-up row (below).
        assert.ok(['pl-nextbox', 'pl-coach'].includes(q.where), `${label}: the quip is in ${q.where}, not the coach slot or the next-up row`);
        const below = q.where === 'pl-nextbox';
        assert.ok(q.sh <= q.ch && q.sw <= q.cw, `${label}: the quip is cut (scroll ${q.sw}x${q.sh} > client ${q.cw}x${q.ch})`);
        assert.notEqual(q.overflow, 'ellipsis', `${label}: text-overflow is ellipsis`);
        assert.ok(!q.clamp || q.clamp === 'none', `${label}: a line clamp (${q.clamp}) is in effect`);
        assert.ok(q.inside, `${label}: the quip leaves the player`);
        if (below) {
          assert.ok(q.top >= q.timer.bottom - 0.5, `${label}: the quip (top ${q.top}) runs into the timer (bottom ${q.timer.bottom})`);
          assert.ok(q.bottom <= q.controls.top + 0.5, `${label}: the quip (bottom ${q.bottom}) runs into the controls (top ${q.controls.top})`);
        } else assert.ok(q.bottom <= q.timer.top + 0.5, `${label}: the quip (bottom ${q.bottom}) runs into the timer (top ${q.timer.top})`);
        await assertNoOverlap(page, label);
        assert.deepEqual(await box(page, '[data-timer]'), before, `${label}: the timer moved or resized for a ${q.lines}-line quip`);
        await shot(page, `${voice}-${want}`);
        await quipGone(page);
        assert.deepEqual(await box(page, '[data-timer]'), before, `${label}: the timer moved after the quip went`);
      }
      await page.locator('[data-act="pl-quit"]').click();
      await page.locator('[data-act="pl-quit-confirm"]').click();
      await page.waitForFunction(() => !document.querySelector('[data-player]'));
    }
  });

// The quit confirm replaces the controls: Keep going and Quit stand where Back / Pause / Skip were (those are
// hidden: not visible, not focusable, not tappable), with the question and the saved-spot line above them.
// Opening and closing it moves nothing: the timer, the header and Quit's own box stay put. One primary
// button (Keep going). Esc closes it and the controls come back. At work and at rest.
check('player-quit-confirm-stable', { viewports: [[320, 568], 'short', 'phone', [844, 390], 'desk'], state: 'busy', demos: true, shots: 'own' },
  async (page) => {
    const boxes = () => page.evaluate(() => {
      const r = (s) => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
      return { timer: r('[data-timer]'), top: r('.pl-top'), quit: r('.pl-quit') };
    });
    await startWorkout(page);
    for (const want of ['work', 'rest']) {
      assert.ok(await skipTo(page, want), `no ${want} segment reached`);
      await quipGone(page);
      await pause(page);
      const before = await boxes();
      await page.locator('[data-act="pl-quit"]').click();
      await page.locator('.pl-confirm[role="alert"]').waitFor();
      await settle(page);
      const open = await boxes();
      assert.deepEqual(open.timer, before.timer, `${want}: the timer moved when the confirm opened`);
      assert.deepEqual(open.top, before.top, `${want}: the header moved when the confirm opened`);
      assert.deepEqual(open.quit, before.quit, `${want}: Quit's box moved when the confirm opened`);
      const s = await page.evaluate(() => {
        const p = document.querySelector('[data-player]');
        const vis = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
        const ctl = [...document.querySelectorAll('[data-act="pl-back"], [data-act="pl-toggle"], [data-act="pl-skip"], [data-act="pl-quit"]')];
        const rest = p.classList.contains('is-rest');
        const fill = getComputedStyle(document.documentElement).getPropertyValue(rest ? '--pine' : '--lime').trim();
        const hex = (c) => { const m = c.match(/\d+/g).map(Number); return `#${m.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`; };
        const primaries = [...p.querySelectorAll('button')].filter((b) => vis(b) && getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)' && hex(getComputedStyle(b).backgroundColor) === fill).map((b) => b.dataset.act);
        const c = document.querySelector('.pl-confirm').getBoundingClientRect();
        const t = document.querySelector('[data-timer]').getBoundingClientRect();
        const btns = [...document.querySelectorAll('.pl-confirm button')].map((b) => { const r = b.getBoundingClientRect(); return { act: b.dataset.act, w: r.width, h: r.height }; });
        const q = document.querySelector('.pl-confirm-q');
        return {
          shown: ctl.filter((b) => vis(b)).map((b) => b.dataset.act),
          tabbable: ctl.filter((b) => { b.focus(); return document.activeElement === b; }).map((b) => b.dataset.act),
          hitBy: ctl.filter((b) => { const r = b.getBoundingClientRect(); const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return at && b.contains(at); }).map((b) => b.dataset.act),
          primaries, inView: c.top >= 0 && c.left >= 0 && c.right <= innerWidth && c.bottom <= innerHeight, overlapTimer: c.top < t.bottom - 0.5 && t.top < c.bottom - 0.5,
          btns, heading: q && vis(q) ? { text: q.textContent.trim(), font: getComputedStyle(q).fontFamily } : null,
          scroll: [document.documentElement.scrollHeight - innerHeight, p.scrollHeight - p.clientHeight],
        };
      });
      assert.deepEqual(s.shown, [], `${want}: ${s.shown.join(', ')} still visible behind the confirm`);
      assert.deepEqual(s.tabbable, [], `${want}: ${s.tabbable.join(', ')} still focusable behind the confirm`);
      assert.deepEqual(s.hitBy, [], `${want}: ${s.hitBy.join(', ')} still tappable behind the confirm`);
      assert.deepEqual(s.primaries, ['pl-keep'], `${want}: the primary buttons on screen are [${s.primaries.join(', ')}] (want Keep going alone)`);
      assert.ok(s.inView, `${want}: the confirm is not inside the viewport`);
      assert.ok(!s.overlapTimer, `${want}: the confirm overlaps the timer`);
      for (const b of s.btns) assert.ok(b.w >= 44 && b.h >= 44, `${want}: ${b.act} is ${Math.round(b.w)}x${Math.round(b.h)}`);
      assert.ok(s.heading && s.heading.text.endsWith('?') && /Barlow Condensed/.test(s.heading.font), `${want}: no display-type question (${JSON.stringify(s.heading)})`);
      assert.deepEqual(s.scroll, [0, 0], `${want}: the player scrolls with the confirm open`);
      await assertNoOverlap(page, `${want} quit confirm`);
      await shot(page, `${want}-confirm`);
      await page.keyboard.press('Escape');
      await page.locator('.pl-confirm[role="alert"]').waitFor({ state: 'detached' });
      await settle(page);
      const after = await boxes();
      assert.deepEqual(after, before, `${want}: something moved after Esc closed the confirm`);
      const back = await page.evaluate(() => [...document.querySelectorAll('[data-act="pl-back"], [data-act="pl-toggle"], [data-act="pl-skip"]')].filter((b) => b.checkVisibility({ visibilityProperty: true })).length);
      assert.equal(back, 3, `${want}: the controls did not come back after Esc`);
      await page.locator('[data-act="pl-toggle"]').click(); // resume
      await page.waitForSelector('.player.is-running');
    }
  });

// ---------- SCREENSHOT PASS (only with --shots) ----------
// Pictures for reviewing screens by eye. They assert nothing except that the screen could be reached.

const SHOT_VPS = ['phone', 'desk'];
const scene = (name, opts, fn) => check(name, { viewports: SHOT_VPS, shots: 'own', only: 'shots', ...opts }, fn);

for (const state of ['fresh', 'busy']) {
  scene(`shots-screens-${state}`, { state, route: ['today', 'calendar', 'day/8', 'progress', 'settings'], shots: 'auto' }, async () => {});
}

for (const demos of [true, false]) {
  scene(`shots-player-demos-${demos ? 'on' : 'off'}`, { state: 'busy', demos }, async (page) => {
    await startWorkout(page);
    if (demos) await skipTo(page, 'clip'); // a work segment with a clip band
    await settle(page);
    await shot(page, 'work');
    assert.ok(await skipTo(page, 'rest'), 'no rest segment reached');
    await shot(page, 'rest');
    await pause(page);
    await shot(page, 'paused-rest');
    await page.locator('[data-act="pl-toggle"]').click(); // resume
    assert.ok(await skipTo(page, 'work'), 'no work segment reached');
    await pause(page);
    await shot(page, 'paused-work');
  });
}

scene('shots-howto-today', { state: 'busy', demos: true, route: 'today' }, async (page) => {
  await openHowto(page, false);
  await shot(page, 'open');
});

scene('shots-howto-end', { state: 'busy', demos: true, route: 'today' }, async (page) => {
  await openHowto(page, false);
  await page.evaluate(() => { const i = document.querySelector('dialog.howto[open] .howto-inner'); i.scrollTop = i.scrollHeight; });
  await settle(page);
  await shot(page, 'end');
});

scene('shots-howto-loading', { state: 'busy', demos: true, demoDelay: 3000, route: 'today' }, async (page) => {
  await page.locator('[data-act="howto"]').first().click();
  await page.locator('dialog.howto[open] #howto-title').waitFor();
  await shot(page, 'loading');
});

scene('shots-howto-player', { state: 'busy', demos: true }, async (page) => {
  await startWorkout(page);
  await openHowto(page, true);
  await shot(page, 'open');
});

scene('shots-done', { state: 'busy' }, async (page) => {
  await startWorkout(page);
  await finishWorkout(page);
  await shot(page, 'done');
});

// ---------- Task 9: Today makes room; rank shows progress ----------

// The space under Start is kept for the Crew card: the meta line ends high, the notices stay slim.
check('today-room-for-crew', { viewports: ['phone'], state: ['fresh', 'busy-done', 'missed'], route: 'today' },
  async (page, vp) => {
    const r = await page.evaluate(() => {
      const bottom = (sel, last) => { const all = [...document.querySelectorAll(sel)]; const el = last ? all[all.length - 1] : all[0]; return el ? el.getBoundingClientRect().bottom + scrollY : null; };
      const note = document.querySelector('.missed-note');
      return {
        start: bottom('.btn-start'), meta: bottom('.split-aside > .status'), result: bottom('.metalines > .status', true),
        note: note ? note.getBoundingClientRect().height : null, startsFirst: !!document.querySelector('.btn-start'),
      };
    });
    if (vp.state === 'fresh') assert.ok(r.meta !== null && r.meta <= 400, `fresh: the Start meta line ends at ${r.meta}, limit 400`);
    if (vp.state === 'busy-done') assert.ok(r.result !== null && r.result <= 470, `done: the result meta line ends at ${r.result}, limit 470`);
    if (vp.state === 'missed') {
      assert.ok(r.note !== null && r.note <= 56, `the missed notice is ${r.note}px tall, limit 56`);
      assert.ok(r.meta !== null && r.meta < (await box(page, '.missed-note')).y, 'the meta line comes before the missed notice');
    }
  });

// The meta line and notices: one line on a phone (the backup note is two rows: its reason, then its actions), never wider than the screen at 320; links keep 44px hit areas.
check('today-meta-and-notes', { viewports: ['phone', [320, 568], 'desk'], state: ['fresh', 'busy', 'busy-done', 'missed', 'rank-long'], route: 'today' },
  async (page, vp) => {
    const r = await page.evaluate(() => {
      const over = Math.max(0, document.documentElement.scrollWidth - innerWidth);
      const lines = [...document.querySelectorAll('.status')].map((el) => { const b = el.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(el).lineHeight) || 20; return { text: el.textContent.trim(), h: b.height, lh, right: b.right, sw: el.scrollWidth, cw: el.clientWidth }; });
      const links = [...document.querySelectorAll('.note-link')].map((el) => { const b = el.getBoundingClientRect(); return { text: el.textContent.trim(), h: b.height, w: b.width, tag: el.tagName }; });
      const notes = [...document.querySelectorAll('.card-note')].map((el) => ({ cls: el.className, h: el.getBoundingClientRect().height, sw: el.scrollWidth, cw: el.clientWidth }));
      const dots = [...document.querySelectorAll('.status.is-plain')].map((el) => getComputedStyle(el, '::before').display);
      return { over, lines, links, notes, dots };
    });
    assert.equal(r.over, 0, `page is ${r.over}px wider than the screen`);
    assert.ok(r.lines.length >= 1, 'no status line');
    for (const l of r.lines) {
      assert.ok(l.sw <= l.cw + 1, `status line overflows: ${l.text}`);
      if (vp.w >= 390) assert.ok(l.h < l.lh * 1.5, `status line wraps at ${vp.w}: ${l.text} (${l.h}px)`);
    }
    assert.ok(r.dots.every((d) => d === 'none'), 'the plain meta line has no dot');
    // The meta line labels its rank part and wraps cleanly: a part never splits, a line never starts with a dot.
    const meta = await page.evaluate(() => {
      const el = [...document.querySelectorAll('.status.is-plain')].find((e) => /Streak/.test(e.textContent));
      if (!el) return null;
      const node = el.firstChild; const text = node.textContent; const tops = [];
      for (let i = 0; i < text.length; i++) { const rg = document.createRange(); rg.setStart(node, i); rg.setEnd(node, i + 1); const q = rg.getClientRects()[0]; tops.push(q ? Math.round(q.top) : null); }
      const parts = []; let at = 0;
      for (const p of text.split('\u00a0· ')) { parts.push({ p, tops: new Set(tops.slice(at, at + p.length + 2).filter((t) => t !== null)) }); at += p.length + 3; }
      return { text, split: parts.filter((x) => x.tops.size > 1).map((x) => x.p) };
    });
    assert.ok(meta, 'no streak meta line');
    assert.match(meta.text, /(Rank:\s|\d+\sof\s\d+\sdays?\sto\s)/, `the rank part is not labelled: ${meta.text}`);
    assert.doesNotMatch(meta.text, /Unranked/);
    assert.deepEqual(meta.split, [], `the meta line splits inside a part: ${meta.split.join(' ; ')}`);
    for (const l of r.links) assert.ok(l.h >= 44 && l.w >= 44, `${l.text}: link hit area ${l.w}x${l.h}`);
    for (const n of r.notes) assert.ok(n.sw <= n.cw + 1, `${n.cls} overflows`);
    if (vp.w >= 390 && vp.w < 700 && vp.state !== 'fresh') for (const n of r.notes) assert.ok(n.h <= (n.cls.includes('backup') ? 68 : 56), `${n.cls} is ${n.h}px tall`); // the backup note is two rows on a phone (text, then actions)
  });

// The Safety box in the How to sheet is a plain note box: heading above its text, body size.
check('safety-box-stacked', { viewports: ['phone'], state: 'busy', demos: true, route: 'today', shots: 'own' },
  async (page) => {
    await openHowto(page, false);
    await page.locator('dialog.howto[open] .howto-safety').scrollIntoViewIfNeeded();
    await shot(page, 'safety');
    const r = await page.evaluate(() => {
      const box = document.querySelector('dialog.howto[open] .howto-safety');
      if (!box) return null;
      const h = box.querySelector('h3').getBoundingClientRect(); const p = box.querySelector('p');
      const pb = p.getBoundingClientRect();
      return { hBottom: h.bottom, pTop: pb.top, hLeft: h.left, pLeft: pb.left, size: getComputedStyle(p).fontSize, pad: getComputedStyle(box).paddingLeft };
    });
    assert.ok(r, 'the fixture has no Safety box');
    assert.ok(r.hBottom <= r.pTop + 0.5, `heading bottom ${r.hBottom} is below paragraph top ${r.pTop}`);
    assert.ok(Math.abs(r.hLeft - r.pLeft) <= 1, `heading left ${r.hLeft}, paragraph left ${r.pLeft}`);
    assert.equal(r.size, '16px');
    assert.equal(r.pad, '20px', 'normal card padding');
  });

// Every Today state renders on a phone and on the desk without overflow or a rank of "Unranked".
check('min-font-and-taps-ends', { viewports: ['phone', [320, 568]], state: ['before', 'over'], route: 'today', demos: true },
  async (page, vp) => {
    await smallText(page, `${vp.state} today`);
    const bad = await tapTargets(page);
    assert.deepEqual(bad, [], `${vp.state} today: under 44x44: ${bad.map((b) => `${b.sel} "${b.name}" ${b.w}x${b.h}`).join('; ')}`);
  });

check('today-states', { viewports: ['phone', [320, 568], 'desk'], state: ['before', 'over'], route: 'today' },
  async (page) => {
    const o = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth));
    assert.equal(o, 0, `page is ${o}px wider than the viewport`);
    assert.doesNotMatch(await page.locator('body').innerText(), /Unranked/);
  });

// Screenshot pass for Today.
for (const state of ['fresh', 'busy', 'busy-done', 'missed', 'before', 'over']) {
  scene(`shots-today-${state}`, { state, route: 'today', viewports: ['phone', [320, 568], 'desk'], shots: 'auto' }, async () => {});
}

// ---------- Task 11: Progress ----------

// A fresh Progress page is short on a phone, also at 320, and everything that matters is still there.
check('progress-height', { viewports: ['phone', [320, 568]], state: 'fresh', route: 'progress' },
  async (page) => {
    const r = await page.evaluate(() => ({
      h: document.documentElement.scrollHeight,
      has: ['.hours .segbar i', '.streakbox', '.ladder .rung', '.badges-locked', '#bench-h', '#hist-h'].map((s) => [s, document.querySelectorAll(s).length]),
      segs: document.querySelectorAll('.segbar i').length,
      open: document.querySelector('.badges-locked')?.open,
    }));
    assert.ok(r.h <= 2200, `fresh Progress is ${r.h}px tall, limit 2200`);
    assert.equal(r.segs, 30, 'the 30-segment hours bar');
    for (const [sel, n] of r.has) assert.ok(n >= 1, `${sel} is missing`);
    assert.equal(r.open, false, 'locked badges start closed');
  });

// The ladder rows and locked badges at the extremes: nothing wider than the screen, rows stay one tidy line + bar.
check('progress-ladder-fits', { viewports: ['phone', [320, 568], 'desk'], state: ['fresh', 'busy', 'rank-long'], route: 'progress', shots: 'own' },
  async (page, vp) => {
    await page.locator('.badges-locked summary').click();
    await settle(page);
    const r = await page.evaluate(() => {
      const over = Math.max(0, document.documentElement.scrollWidth - innerWidth);
      const rows = [...document.querySelectorAll('.ladder .rung')].map((el) => {
        const b = el.getBoundingClientRect(); const l = el.parentElement.getBoundingClientRect();
        const end = el.querySelector('.lrow-end').getBoundingClientRect();
        const bar = el.querySelector('.rung-bar');
        return {
          h: b.height, out: Math.max(0, b.right - l.right, l.left - b.left), endOut: Math.max(0, end.right - b.right),
          bar: !!bar && bar.getClientRects().length > 0, current: el.classList.contains('is-current'),
          earned: el.classList.contains('is-earned'), count: el.querySelector('.rung-count').textContent.trim(),
        };
      });
      // The hours card's three labels: the ink of each word, not its column box.
      const labels = [...document.querySelectorAll('.split3 dt')].map((el) => {
        const rg = document.createRange(); rg.selectNodeContents(el); const b = rg.getBoundingClientRect();
        return { text: el.textContent.trim(), left: b.left, right: b.right };
      });
      const sum = document.querySelector('.badges-locked summary')?.getBoundingClientRect();
      return { over, rows, labels, sumH: sum ? sum.height : null };
    });
    assert.equal(r.over, 0, `page is ${r.over}px wider than the screen`);
    assert.ok(r.rows.length >= 1);
    const cur = r.rows.findIndex((w) => w.current);
    const firstOpen = r.rows.findIndex((w) => !w.earned);
    assert.equal(cur, firstOpen, `the current rung is row ${cur}, the first unearned is row ${firstOpen}`);
    assert.equal(r.rows.filter((w) => w.current).length, firstOpen === -1 ? 0 : 1, 'one current rung at most');
    r.rows.forEach((w, i) => {
      assert.equal(w.out, 0, 'a ladder row overflows its list'); assert.equal(w.endOut, 0); assert.ok(w.h <= 90, `ladder row is ${w.h}px tall`);
      const empty = firstOpen !== -1 && i > firstOpen && /^0\//.test(w.count);
      assert.equal(w.bar, !empty, empty ? `row ${i} (${w.count}) after the current rung shows an empty bar` : `row ${i} has no bar`);
    });
    assert.equal(r.labels.length, 3, 'three hours labels');
    for (let i = 1; i < r.labels.length; i++) {
      const gap = r.labels[i].left - r.labels[i - 1].right;
      assert.ok(gap >= 4, `"${r.labels[i - 1].text}" and "${r.labels[i].text}" are ${gap.toFixed(1)}px apart`);
    }
    assert.ok(r.sumH === null || r.sumH >= 44, `the locked summary is ${r.sumH}px tall`);
    await shot(page, 'open');
  });

for (const state of ['fresh', 'busy', 'rank-long']) {
  scene(`shots-progress-${state}`, { state, route: 'progress', viewports: ['phone', [320, 568], 'desk'], shots: 'auto' }, async () => {});
}

// ---------- Task 12: drawn marks ----------

// The tree mark is an inline SVG at least 24px square, its trunk-less base standing on the wordmark's baseline
// (within 1.5px), and nothing on the page is cut out with clip-path. The baseline is measured with a
// zero-height inline-block probe set in the wordmark's own line (the text is wrapped for the measurement only).
check('brand-mark', { viewports: ['phone', 'desk', [320, 568]], route: ['today', 'progress'] },
  async (page) => {
    const r = await page.evaluate(() => {
      const brand = document.querySelector('.brand');
      const t = brand.querySelector('svg.tree');
      const b = t && t.getBoundingClientRect();
      const text = [...brand.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      const wrap = document.createElement('span'); const probe = document.createElement('span');
      probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      text.replaceWith(wrap); wrap.append(text, probe);
      const baseline = probe.getBoundingClientRect().bottom;
      wrap.replaceWith(text);
      const polys = t ? [...t.querySelectorAll('polygon')].map((p) => p.getBoundingClientRect().bottom) : [];
      const clipped = [...document.querySelectorAll('*')].filter((el) => getComputedStyle(el).clipPath !== 'none').map((el) => el.className || el.tagName);
      return { has: !!t, w: b && b.width, h: b && b.height, treeBottom: Math.max(...polys), baseline, clipped };
    });
    assert.ok(r.has, 'no svg.tree in the brand');
    assert.ok(r.w >= 24 && r.h >= 24, `tree is ${r.w}x${r.h}`);
    assert.ok(Number.isFinite(r.baseline), 'no baseline measured');
    assert.ok(Math.abs(r.treeBottom - r.baseline) <= 1.5, `the tree's base is at ${r.treeBottom.toFixed(1)}px, the wordmark's baseline at ${r.baseline.toFixed(1)}px`);
    assert.deepEqual(r.clipped, [], `computed clip-path on ${r.clipped.join(', ')}`);
  });

// The lock glyph: a 14px currentColor mask on locked doors and locked badges, never on open ones. Badge locks
// are full strength; door locks are quiet (45%), stand clear of the door number, and the legend's Locked
// swatch carries the same glyph.
check('lock-glyph', { viewports: ['phone', [320, 568]], state: ['busy', 'fresh'], route: ['calendar', 'progress'] },
  async (page, vp) => {
    if (vp.route === 'progress') { await page.locator('.badges-locked summary').click(); await settle(page); }
    const r = await page.evaluate((route) => {
      const pick = route === 'calendar'
        ? [['.door-tile.is-locked .door-info', '::after'], ['.door-tile.is-done .door-info', '::after'], ['.key.is-locked', '::after']]
        : [['.badge:not(.is-earned) .badge-state', '::before'], ['.badge.is-earned .badge-state', '::before']];
      const out = pick.map(([sel, pseudo]) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = getComputedStyle(el, pseudo);
        return { sel, content: cs.content, mask: cs.maskImage || cs.webkitMaskImage, w: cs.width, h: cs.height, bg: cs.backgroundColor, color: getComputedStyle(el).color, opacity: Number(cs.opacity) };
      });
      // The gap between each locked door's number and its lock (the lock is the ::after, top-right).
      const gaps = route !== 'calendar' ? [] : [...document.querySelectorAll('.door-tile.is-locked')].map((t) => {
        const rg = document.createRange(); rg.selectNodeContents(t.querySelector('b')); const num = rg.getBoundingClientRect(); // the digits, not the block
        const tile = t.getBoundingClientRect(); const cs = getComputedStyle(t.querySelector('.door-info'), '::after');
        const lockLeft = cs.position === 'absolute' ? tile.right - parseFloat(cs.right) - parseFloat(cs.width) : null;
        return lockLeft === null ? null : Math.round(lockLeft - num.right);
      }).filter((g) => g !== null);
      return { out, gaps };
    }, vp.route);
    const [locked, open, key] = r.out;
    assert.ok(locked, 'no locked element');
    assert.match(locked.mask, /^url\("data:image\/svg\+xml/, `${locked.sel} has no mask`);
    assert.equal(locked.w, '14px'); assert.equal(locked.h, '14px');
    assert.equal(locked.bg, locked.color, 'the glyph is drawn in currentColor');
    assert.ok(!open || open.content === 'none' || open.mask === 'none', `${open && open.sel} shows a lock`);
    if (vp.route === 'calendar') {
      assert.ok(Math.abs(locked.opacity - 0.45) < 0.01, `door locks are quiet, not ${locked.opacity}`);
      assert.ok(key && /^url\("data:image\/svg\+xml/.test(key.mask), 'the legend\'s Locked swatch has no lock');
      const tight = r.gaps.filter((g) => g < 8);
      assert.deepEqual(tight, [], `a door lock sits ${Math.min(...r.gaps)}px from its number`);
    } else {
      assert.equal(locked.opacity, 1, 'badge locks stay full strength');
    }
  });

// ---------- Task 13: focus rings and tap targets ----------

// Tab through the page. For every control that takes focus, find what is painted behind its ring and
// require 3:1 between the ring colour and that surface. Pine and lime surfaces are where a cranberry or
// lime ring used to vanish. `pine` routes must also put at least one focused control on a pine surface.
async function tabAll(page, max = 140) {
  const seen = [];
  await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return null;
      window.__tabbed = window.__tabbed || new WeakSet();
      if (window.__tabbed.has(el)) return { chrome: true }; // a second stop inside the same control (the parts of a date input)
      window.__tabbed.add(el);
      if (el.closest('.top')) return { chrome: true }; // the header and tab bar are not what is under test
      const num = (s) => s.match(/[\d.]+/g).map(Number);
      const opaque = (c) => { const n = num(c); return n.length === 3 || n[3] > 0.95; };
      // Which box carries the ring: the element, its stretched ::after (list rows), or the wrapper that
      // draws it for a visually hidden input (choice, toggle, file).
      let owner = el; let pseudo = null; let cs = getComputedStyle(el);
      if (el.matches('.toggle input')) { owner = el.parentElement.querySelector('.toggle-track'); cs = getComputedStyle(owner); }
      else if (el.matches('.file input')) { owner = el.closest('.file'); cs = getComputedStyle(owner); }
      else if (cs.outlineStyle === 'none') {
        const a = getComputedStyle(el, '::after');
        if (a.outlineStyle !== 'none') { pseudo = '::after'; cs = a; } else {
          const w = el.closest('.choice,.file,.toggle');
          if (w) { owner = w; cs = getComputedStyle(w); const t = w.querySelector('.toggle-track'); if (cs.outlineStyle === 'none' && t) { owner = t; cs = getComputedStyle(t); } }
        }
      }
      const rect = (pseudo ? el : owner).getBoundingClientRect();
      const off = parseFloat(cs.outlineOffset) || 0;
      const w = parseFloat(cs.outlineWidth) || 0;
      const d = off + w / 2; // distance from the edge to the middle of the ring (negative: inside the box)
      const spots = [[rect.left - d, rect.top + rect.height / 2], [rect.right + d, rect.top + rect.height / 2], [rect.left + rect.width / 2, rect.top - d], [rect.left + rect.width / 2, rect.bottom + d]];
      const behind = spots.filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight).map(([x, y]) => {
        let e = document.elementsFromPoint(x, y).find((n) => !n.matches('.top, .top *')) || document.body;
        for (; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (opaque(bg)) return { bg, cls: String(e.className || e.tagName).slice(0, 30) }; }
        return { bg: 'rgb(255, 250, 241)', cls: 'canvas' };
      });
      return {
        name: (el.getAttribute('aria-label') || el.textContent || el.className || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 30),
        ring: cs.outlineColor, style: cs.outlineStyle, width: w, behind,
        pine: behind.some((b) => b.bg === 'rgb(18, 61, 50)' || b.bg === 'rgb(30, 81, 67)'), // the ring is drawn on pine / pine-soft
      };
    });
    if (r === null) break; // focus left the page: the loop is done
    if (!r.chrome) seen.push(r);
  }
  return seen;
}
const lumStr = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ringContrast = (a, b) => { const [x, y] = [lumStr(a), lumStr(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const CRANBERRY_FOCUS = 'rgb(150, 49, 66)';

check('focus-visible-on-pine', { viewports: ['phone'], state: 'busy', route: ['today', 'calendar', 'progress', 'settings', 'done/13'] },
  async (page, vp) => {
    const seen = await tabAll(page);
    assert.ok(seen.length >= 3, `only ${seen.length} controls took focus`);
    const bad = [];
    for (const s of seen) {
      assert.notEqual(s.style, 'none', `"${s.name}" shows no focus ring`);
      assert.ok(s.width >= 3, `"${s.name}" ring is ${s.width}px wide`);
      if (s.pine) assert.notEqual(s.ring, CRANBERRY_FOCUS, `"${s.name}" is on a pine surface and its ring is cranberry`);
      for (const b of s.behind) {
        const c = ringContrast(s.ring, b.bg);
        if (c < 3) bad.push(`"${s.name}" ring ${s.ring} on ${b.cls} ${b.bg} is ${c.toFixed(2)}:1`);
      }
    }
    assert.deepEqual([...new Set(bad)], [], 'rings that do not stand out from what is behind them');
    // The surfaces this guards are only guarded if a control on one was really visited. Only Settings has
    // one today (the About card's link). Progress (hours card, earned badges) and the done screen (awards,
    // stats slab) hold no focusable control on pine, so they only get the contrast pass above; the
    // next check puts a control on every pine surface to cover them.
    if (vp.route === 'settings') {
      const onPine = seen.filter((s) => s.pine);
      assert.ok(onPine.length >= 1, `no focusable control on a pine surface was visited on ${vp.route}`);
    }
  });

// Each pine-filled surface on a page gets a probe button; tabbing onto it must draw a lime ring, and a
// probe on the lime award must get pine. Needed because no real control sits on most of these surfaces yet.
const PINE_SURFACES = { today: ['.ticket'], progress: ['.hours', '.badge.is-earned', '.about'], settings: ['.about'], 'done/13': ['.awards>.awardlist .award:not(.award-rank)', '.awards>.awardlist .award-rank', '.bigstats', '.ticket'] };
check('focus-ring-per-pine-surface', { viewports: ['phone'], state: 'busy', route: Object.keys(PINE_SURFACES) },
  async (page, vp) => {
    let probed = 0;
    for (const sel of PINE_SURFACES[vp.route]) {
      const got = await page.evaluate((q) => {
        document.querySelectorAll('details').forEach((d) => { d.open = true; });
        const host = [...document.querySelectorAll(q)].find((e) => e.getClientRects().length);
        if (!host) return null;
        host.scrollIntoView({ block: 'center' });
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = 'probe'; b.dataset.probe = '1';
        host.appendChild(b);
        return true;
      }, sel);
      if (!got) continue;
      await page.keyboard.press('Tab'); // so the next focus() counts as keyboard focus
      await page.evaluate(() => document.querySelector('[data-probe]').focus());
      const r = await page.evaluate(() => {
        const b = document.querySelector('[data-probe]');
        const cs = getComputedStyle(b);
        const out = { visible: b.matches(':focus-visible'), ring: cs.outlineColor, style: cs.outlineStyle, w: parseFloat(cs.outlineWidth), host: b.parentElement.className };
        b.remove();
        return out;
      });
      assert.ok(r.visible && r.style !== 'none' && r.w >= 3, `${sel}: probe shows no focus ring`);
      const want = sel.endsWith('.award-rank') ? 'rgb(18, 61, 50)' : 'rgb(217, 245, 100)';
      assert.equal(r.ring, want, `${sel}: ring is ${r.ring}, want ${want}`);
      probed++;
    }
    assert.ok(probed >= 1, `no pine surface found on ${vp.route}`);
  });

// Every tappable control is at least 44x44, measured as the hit area: the element's own box, or its
// stretched ::after when that is what takes the tap. Exemptions, each with its reason:
//   - links inside running text (the sentence sets the target, WCAG 2.5.8 inline exception), but not .note-link
//   - the skip link: visually hidden until focused
//   - inputs inside a switch/choice/file label: the label is the target and is measured instead
const TAP_SEL = 'a, button, input, select, textarea, summary, label.choice, label.toggle, label.file';
async function tapTargets(page) {
  return page.evaluate((sel) => {
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (el.matches('.skip')) continue; // visually hidden until focused
      if (el.matches('input') && el.closest('label.toggle, label.choice, label.file')) continue; // the label is the target
      if (el.matches('input[type=hidden]')) continue;
      if (el.closest('[hidden], [inert]')) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      if (el.closest('details:not([open])') && !el.matches('summary')) continue; // closed details content is not rendered
      let r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const after = getComputedStyle(el, '::after');
      if (el.matches('.lrow-title a') && after.position === 'absolute') r = el.closest('.lrow').getBoundingClientRect(); // the stretched link covers the row
      // Inline text link inside a paragraph or sentence: exempt unless it is a padded .note-link.
      if (el.matches('a') && !el.matches('.note-link') && el.closest('p, dd, .fine, small') && !el.closest('.lrow') && cs.display === 'inline') continue;
      if (r.width < 43.5 || r.height < 43.5) out.push({ name: (el.getAttribute('aria-label') || el.textContent || el.className || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 30), sel: `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).trim().split(/\s+/).join('.') : ''}`, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 });
    }
    return out;
  }, TAP_SEL);
}
const TAP_ROUTES = ['today', 'calendar', 'day/8', 'progress', 'settings', 'done/13', 'story/13'];
check('tap-targets', { viewports: ['phone', 'short'], state: ['busy', 'fresh'], route: TAP_ROUTES, demos: true },
  async (page) => {
    // Open every disclosure so what is inside is measured too.
    await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
    await settle(page);
    const bad = await tapTargets(page);
    assert.deepEqual(bad, [], `under 44x44: ${bad.map((b) => `${b.sel} "${b.name}" ${b.w}x${b.h}`).join('; ')}`);
  });
check('tap-targets-player', { viewports: ['phone', 'short'], state: 'busy', demos: true },
  async (page) => {
    await startWorkout(page);
    const run = await tapTargets(page);
    assert.deepEqual(run, [], `player: under 44x44: ${run.map((b) => `${b.sel} "${b.name}" ${b.w}x${b.h}`).join('; ')}`);
    await pause(page);
    const paused = await tapTargets(page);
    assert.deepEqual(paused, [], `paused player: under 44x44: ${paused.map((b) => `${b.sel} "${b.name}" ${b.w}x${b.h}`).join('; ')}`);
    assert.ok(await skipTo(page, 'clip'), 'no segment with a How to button reached');
    await page.locator('.pl-howto').first().click();
    await page.locator('dialog.howto[open] #howto-title').waitFor();
    await settle(page);
    const sheet = await tapTargets(page);
    assert.deepEqual(sheet, [], `How to sheet: under 44x44: ${sheet.map((b) => `${b.sel} "${b.name}" ${b.w}x${b.h}`).join('; ')}`);
  });
// Skipped straight through: the player says it didn't count, with Go again and Later in reach, nothing
// overlapping and no tiny text; Later keeps the day open (not logged) and the worked time saved.
check('skip-through-not-logged', { viewports: ['phone', [320, 568], [844, 390]], state: 'busy', demos: true },
  async (page, vp) => {
    await startWorkout(page);
    await skipToEnd(page, 80);
    await page.locator('[data-act="pl-again"]').waitFor();
    await settle(page);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.act), 'pl-again', 'focus is not on Go again');
    await assertNoOverlap(page, 'didn\'t-count panel');
    await smallText(page, 'didn\'t-count panel');
    const bad = await tapTargets(page);
    assert.deepEqual(bad, [], `didn't-count panel: under 44x44: ${bad.map((b) => `${b.sel} "${b.name}" ${b.w}x${b.h}`).join('; ')}`);
    const clipped = await page.evaluate(() => [...document.querySelectorAll('.pl-confirm[role=alert] .pl-btn-t')].filter((t) => t.scrollWidth > t.parentElement.clientWidth + 1).map((t) => t.textContent));
    assert.deepEqual(clipped, [], 'a panel button label is clipped');
    const day = await page.evaluate(() => window.__fitmas.state.session.day);
    await page.locator('[data-act="pl-leave"]').click();
    await settle(page);
    const st = await page.evaluate(() => window.__fitmas.state);
    assert.ok(!st.days[day], `day ${day} was logged although it was skipped through`);
    assert.equal(st.session && st.session.day, day, 'the session is not kept for later');
    assert.ok(typeof st.session.worked === 'number', 'worked time is not saved');
  });
check('tap-targets-sheet-today', { viewports: ['phone', 'short'], state: 'busy', demos: true, route: 'today' },
  async (page) => {
    await page.locator('[data-act="howto"]').first().click();
    await page.locator('dialog.howto[open] #howto-title').waitFor();
    await settle(page);
    const bad = await tapTargets(page);
    assert.deepEqual(bad, [], `How to sheet: under 44x44: ${bad.map((b) => `${b.sel} "${b.name}" ${b.w}x${b.h}`).join('; ')}`);
  });

// ---------- runner ----------

async function main() {
  const names = new Set(checks.map((c) => c.name));
  if (only) for (const n of only) if (!names.has(n)) die(`no check named ${n}. Checks: ${[...names].join(', ')}`);
  const selected = checks.filter((c) => (only ? only.includes(c.name) : !c.opts.only || shotsDir));
  if (shotsDir) { await mkdir(shotsDir, { recursive: true }); run.shotsDir = shotsDir; }

  try {
    fixtureBody = await readFile(FIXTURE, 'utf8');
  } catch {
    die(`cannot read the demos fixture ${FIXTURE}`);
  }

  let browser;
  let served;
  try {
    served = await serve();
    browser = await chromium.launch();
  } catch (err) {
    console.error(`ui-check: cannot start Chromium: ${String(err && err.message).split('\n')[0]}`);
    served?.server.close();
    process.exit(2);
  }

  let total = 0;
  let failed = 0;
  try {
    for (const c of selected) {
      total++;
      let bad = false;
      const routes = c.opts.route === undefined ? [null] : [].concat(c.opts.route);
      const states = [].concat(c.opts.state);
      for (const st of states) {
        for (const v of c.opts.viewports) {
          const vp = vpOf(v);
          for (const r of routes) {
            try {
              await runOne(browser, served.base, c, vp, r, st);
            } catch (err) {
              bad = true;
              const msg = String((err && err.message) || err).split('\n').filter(Boolean).slice(0, 3).join(' | ');
              console.log(`FAIL ${c.name}${states.length > 1 ? ` [${st}]` : ''} @${vp.name}${r ? ` ${r}` : ''}: ${msg}`);
            }
          }
        }
      }
      if (bad) failed++;
      else console.log(`ok   ${c.name}`);
    }
  } finally {
    await browser.close();
    served.server.close();
  }
  console.log(`${total} checks, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => { console.error(`ui-check: ${err && err.stack || err}`); process.exit(2); });
