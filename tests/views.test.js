import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import { buildPlan, exerciseById } from '../js/plan.js';
import { defaultState } from '../js/store.js';
import * as views from '../js/views.js';

const P = PROGRAM;
const DATES = ['2026-11-28', '2026-12-01', '2026-12-08', '2026-12-30', '2027-01-02'];
const at = (iso, h = 9) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, h, 30); };

function busyState() {
  const s = defaultState(P, 12345);
  const rec = (iso, late = false, swaps = {}, notes = '') => ({ completedAt: new Date(`${iso}T07:15:00`).toISOString(), late, swaps, notes });
  s.days[1] = rec('2026-12-01');
  s.days[2] = rec('2026-12-02', false, { s0: 1 });
  s.days[3] = rec('2026-12-05', true);
  s.days[4] = rec('2026-12-04', false, {}, '<script>alert(1)</script> & "quotes"');
  s.days[5] = rec('2026-12-05', false, { h1: 1, s3: 1 });
  s.days[6] = rec('2026-12-06');
  s.pendingSwaps = { 8: { s1: 1, h0: 1 } };
  s.benchmarks = { 1: { pushups: 10, squats: 30, plank: 45, deepSquat: 30 }, 15: { pushups: 14, squats: 28, plank: 60 } };
  s.session = { day: 8, index: 3, remaining: 12, startedOn: '2026-12-08', practice: false };
  s.settings.voice = 'clean';
  return s;
}

const ROUTES = [
  ['today'], ['calendar'], ['progress'], ['settings'], ['player'], ['done'], ['story'], ['day', 'x'], ['day', '31'],
  ...Array.from({ length: 30 }, (_, i) => ['day', String(i + 1)]),
];
const BAD = /undefined|NaN|\[object Object\]/;

for (const [label, make] of [['fresh', () => defaultState(P, 777)], ['busy', busyState]]) {
  for (const iso of DATES) {
    test(`every view renders cleanly: ${label} state on ${iso}`, () => {
      const state = make();
      const plan = buildPlan(P, state.seed);
      for (const [name, param] of ROUTES) {
        for (const ui of [{}, { resetArmed: true, importError: 'Not a Fitmas backup', dateMsg: 'Saved' }]) {
          const ctx = views.makeCtx({ program: P, state, now: at(iso), param: param ?? null, plan, ui });
          const html = views[name](ctx);
          assert.equal(typeof html, 'string', `${name}/${param}`);
          assert.ok(html.length > 100, `${name}/${param} is too short`);
          const m = html.match(BAD);
          assert.equal(m, null, `${name}/${param} on ${iso} contains ${m && m[0]}`);
          assert.ok(!html.includes('<script'), `${name}/${param} leaked unescaped notes`);
        }
      }
    });
  }
}

test('locked days never reveal their exercises', () => {
  const state = defaultState(P, 4242);
  const plan = buildPlan(P, state.seed);
  const ctx = views.makeCtx({ program: P, state, now: at('2026-12-08'), param: '20', plan });
  const html = views.day(ctx);
  assert.match(html, /locked/i);
  for (const id of [...plan[19].strength, ...plan[19].hiit]) {
    assert.ok(!html.includes(exerciseById(P, id).name), `day 20 leaked ${id}`);
  }
});

test('today shows the date-appropriate state', () => {
  const state = busyState();
  const plan = buildPlan(P, state.seed);
  const render = (iso) => views.today(views.makeCtx({ program: P, state, now: at(iso), plan }));
  assert.match(render('2026-11-28'), /Starts in/);
  assert.match(render('2026-11-28'), /Practice run/);
  assert.match(render('2026-12-08'), /Resume workout/);
  assert.match(render('2026-12-08'), /Day 7 is missed/);
  assert.match(render('2026-12-06'), /Door 6 open/);
  assert.match(render('2027-01-02'), /Challenge complete/);
});

test('pending swaps show as used on the run sheet', () => {
  const state = busyState();
  state.session = { ...state.session, index: 0, remaining: null }; // created, Go not pressed yet
  const plan = buildPlan(P, state.seed);
  const html = views.today(views.makeCtx({ program: P, state, now: at('2026-12-08'), plan }));
  assert.equal((html.match(/aria-disabled="true"/g) || []).length, 2);
  assert.equal((html.match(/data-act="swap"/g) || []).length, 7);
});

test('swaps lock once a session for that day is past its first segment', () => {
  const state = busyState(); // session for day 8 at index 3
  const plan = buildPlan(P, state.seed);
  const html = views.today(views.makeCtx({ program: P, state, now: at('2026-12-08'), plan }));
  assert.equal((html.match(/aria-disabled="true"/g) || []).length, 7);
  assert.equal((html.match(/>Locked</g) || []).length, 5);
  assert.ok(views.swapsLocked(state, 8));
  assert.ok(!views.swapsLocked(state, 7));
  // Started but still in the first segment (Go pressed, then paused) is locked too.
  assert.ok(views.swapsLocked({ ...state, session: { ...state.session, index: 0, remaining: 21.5 } }, 8));
  assert.ok(!views.swapsLocked({ ...state, session: { ...state.session, index: 0, remaining: null } }, 8));
  assert.ok(!views.swapsLocked({ ...state, session: { ...state.session, practice: true } }, 8));
});

test('starting another day while one is in progress asks first, inline', () => {
  const state = busyState(); // day 8 session in progress
  const plan = buildPlan(P, state.seed);
  const html = views.day(views.makeCtx({ program: P, state, now: at('2026-12-08'), param: '7', plan, ui: { replaceAsk: { day: 7, other: 8 } } }));
  assert.match(html, /Day 8 is in progress/);
  assert.match(html, /data-act="start-replace" data-day="7"/);
  assert.match(html, /data-act="start-cancel"/);
  const plain = views.day(views.makeCtx({ program: P, state, now: at('2026-12-08'), param: '7', plan }));
  assert.doesNotMatch(plain, /start-replace/);
});

test('locked doors say their visible date in the aria-label', () => {
  const state = busyState();
  const html = views.calendar(views.makeCtx({ program: P, state, now: at('2026-12-08') }));
  for (const m of html.matchAll(/aria-label="([^"]+)"[^>]*>\s*<b>\d+<\/b><span class="door-info">(?:<i[^<]*<\/i>)?<small>(Dec \d+)<\/small>/g)) {
    assert.ok(m[1].includes(m[2]), `${m[1]} lacks ${m[2]}`);
  }
  assert.match(html, /aria-label="Day 9, Wed Dec 9: locked"/);
});

test('settings sets the start date with an explicit form and a bounded input', () => {
  const html = views.settings(views.makeCtx({ program: P, state: busyState(), now: at('2026-12-08') }));
  assert.match(html, /<form class="controls" data-form="startdate">/);
  assert.match(html, /min="2026-01-01" max="2030-12-31"/);
  assert.match(html, /type="submit"[^>]*>Set date</);
});

test('calendar has 30 labelled doors with visible status text', () => {
  const state = busyState();
  const html = views.calendar(views.makeCtx({ program: P, state, now: at('2026-12-08') }));
  assert.equal((html.match(/class="door-tile /g) || []).length, 30);
  assert.equal((html.match(/aria-label="Day \d+,/g) || []).length, 30);
  assert.match(html, /<small>Late<\/small>/);
  assert.match(html, /<small>Missed<\/small>/);
  assert.match(html, /<small>Today<\/small>/);
  assert.match(html, /<small>Dec 9<\/small>/);
});

test('coach lines are deterministic per day and context, and fill placeholders', () => {
  const state = busyState();
  const a = views.makeCtx({ program: P, state, now: at('2026-12-08') });
  const b = views.makeCtx({ program: P, state, now: at('2026-12-08', 20) });
  for (const k of Object.keys(P.coach.clean)) {
    assert.equal(a.coach(k), b.coach(k));
    assert.doesNotMatch(a.coach(k), /\{\w+\}/);
  }
  const filled = P.coach.clean.locked.map((l) => l.replace('{day}', '8'));
  assert.ok(filled.includes(a.coach('locked')), 'uses the selected (clean) voice');
});

// ---------- player, done, story (Task 4) ----------

import { sessionTimeline, progressModel, freshAwards, mmss } from '../js/views-session.js';

const sessionCtx = (state, iso, param = null, ui = {}) => views.makeCtx({ program: P, state, now: at(iso), param, plan: buildPlan(P, state.seed), ui });
const clean = (html, label) => {
  const m = html.match(BAD);
  assert.equal(m, null, `${label} contains ${m && m[0]}`);
  assert.ok(!html.includes('<script'), `${label} leaked unescaped notes`);
};

function scenarios() {
  const active = defaultState(P, 31337);
  active.session = { day: 8, index: 0, remaining: null, startedOn: '2026-12-08', practice: false };

  const paused = busyState();
  paused.session = { day: 8, index: 9, remaining: 7.3, startedOn: '2026-12-08', practice: false };

  const practice = defaultState(P, 99);
  practice.session = { day: 1, index: 2, remaining: 11, startedOn: '2026-11-28', practice: true };

  const makeup = busyState();
  makeup.session = { day: 7, index: 0, remaining: null, startedOn: '2026-12-08', practice: false };

  const bench = busyState();
  bench.days[15] = { completedAt: new Date('2026-12-15T18:00:00').toISOString(), late: false, swaps: { s2: 1, h0: 1 }, notes: '' };
  bench.session = null;

  return [
    ['active session', active, '2026-12-08'],
    ['paused snapshot', paused, '2026-12-08'],
    ['practice session', practice, '2026-11-28'],
    ['make-up session', makeup, '2026-12-08'],
    ['benchmark day done', bench, '2026-12-15'],
  ];
}

const PLAYER_UI = [{}, { player: { status: 'running' } }, { player: { status: 'paused' } },
  { player: { status: 'running', confirmQuit: true } }, { player: { status: 'running', flash: true } }];

test('player renders every segment of a session in every state without junk', () => {
  for (const [label, state, iso] of scenarios()) {
    if (!state.session) continue;
    const tl = sessionTimeline(sessionCtx(state, iso), state.session.day);
    assert.equal(tl.reduce((a, s) => a + s.seconds, 0), 1200);
    for (let index = 0; index < tl.length; index++) {
      for (const remaining of [null, tl[index].seconds / 2, 0.4]) {
        const st = { ...state, session: { ...state.session, index, remaining } };
        for (const ui of PLAYER_UI) {
          const html = views.player(sessionCtx(st, iso, null, ui));
          clean(html, `player ${label} #${index}`);
          assert.equal((html.match(/aria-live=/g) || []).length, 1, 'one live region');
          assert.match(html, /<div class="pl-live" data-part="live" aria-live="polite">/);
          assert.doesNotMatch(html, /class="timer"[^>]*aria-live/, 'the timer is not a live region');
          assert.match(html, /data-act="pl-toggle"/);
          assert.match(html, /data-act="pl-back"/);
          assert.match(html, /data-act="pl-skip"/);
        }
      }
    }
  }
});

test('player states read clearly: ready, running, paused, quit confirm, rest, practice, make-up', () => {
  const [[, active], [, paused], [, practice], [, makeup]] = scenarios();
  const ready = views.player(sessionCtx(active, '2026-12-08'));
  assert.match(ready, />Go<span/);
  assert.match(ready, /Ready · Warm-up/);
  assert.match(ready, /is-work/);
  assert.match(ready, /Day 8 of 30/);

  const resume = views.player(sessionCtx(paused, '2026-12-08'));
  assert.match(resume, />Resume<span/, 'a saved snapshot offers Resume');

  const p = views.player(sessionCtx(paused, '2026-12-08', null, { player: { status: 'paused' } }));
  assert.match(p, /Paused · /);
  assert.match(p, /class="pl-paused"/);
  assert.match(p, /is-paused/);
  const pauseLines = P.coach.clean.pause;
  assert.ok(pauseLines.some((l) => p.includes(views.esc(l))), 'uses a pause coach line');

  const run = views.player(sessionCtx(paused, '2026-12-08', null, { player: { status: 'running' } }));
  assert.match(run, />Pause<span/);
  const tl = sessionTimeline(sessionCtx(paused, '2026-12-08'), 8);
  const restAt = tl.findIndex((s) => s.kind === 'rest');
  const rest = views.player(sessionCtx({ ...paused, session: { ...paused.session, index: restAt, remaining: null } }, '2026-12-08', null, { player: { status: 'running' } }));
  assert.match(rest, /is-rest/);
  assert.match(rest, /<h1 class="pl-name">Rest<\/h1>/);
  assert.ok(rest.includes(views.esc(tl[restAt + 1].name)), 'rest shows the next exercise');

  const q = views.player(sessionCtx(paused, '2026-12-08', null, { player: { status: 'paused', confirmQuit: true } }));
  assert.match(q, /data-act="pl-keep"/);
  assert.match(q, /data-act="pl-quit-confirm"/);
  assert.ok(P.coach.clean.quit.some((l) => q.includes(views.esc(l))), 'uses a quit coach line');

  const pr = views.player(sessionCtx(practice, '2026-11-28'));
  assert.match(pr, /Practice run · Day 1 · not recorded/);

  const mk = views.player(sessionCtx(makeup, '2026-12-08'));
  assert.match(mk, /make-up/);
  assert.ok(P.coach.clean.makeup.some((l) => mk.includes(views.esc(l.replace('{day}', '7')))), 'make-up coach line');

  const none = views.player(sessionCtx(defaultState(P, 5), '2026-12-08'));
  assert.match(none, /No workout running/);
});

test('player coach line is stable per segment and changes between segments', () => {
  const [, [, paused]] = scenarios();
  const ui = { player: { status: 'running' } };
  const line = (index) => {
    const html = views.player(sessionCtx({ ...paused, session: { ...paused.session, index } }, '2026-12-08', null, ui));
    return html.match(/<blockquote><p>(.*?)<\/p>/)[1];
  };
  assert.equal(line(5), line(5));
  const seen = new Set([4, 6, 8, 10, 12, 14, 16, 18].map(line));
  assert.ok(seen.size > 1, 'lines vary across segments');
});

test('progress model covers the whole workout and the four blocks', () => {
  const [[, active]] = scenarios();
  const tl = sessionTimeline(sessionCtx(active, '2026-12-08'), 8);
  const start = progressModel(tl, 0, tl[0].seconds);
  assert.equal(start.total, 1200);
  assert.equal(start.left, 1200);
  assert.deepEqual(start.blocks.map((b) => [b.id, b.seconds]), [['warmup', 120], ['strength', 600], ['hiit', 240], ['mobility', 240]]);
  const mid = progressModel(tl, 4, tl[4].seconds);
  assert.equal(mid.left, 1080);
  assert.equal(mid.blocks[0].fill, 1);
  assert.equal(mid.blocks[1].fill, 0);
  assert.equal(progressModel(tl, tl.length - 1, 0, true).left, 0);
  assert.equal(mmss(1200), '20:00');
  assert.equal(mmss(24.2), '00:25');
  assert.equal(mmss(0), '00:00');
});

test('done and story render for finished, late and benchmark days, and refuse unfinished ones', () => {
  const [, , , , [, bench]] = scenarios();
  for (const [n, iso] of [[1, '2026-12-08'], [3, '2026-12-08'], [4, '2026-12-08'], [15, '2026-12-15'], [8, '2026-12-08'], [30, '2027-01-02']]) {
    for (const ui of [{}, { benchError: 'Bad', notesOk: 'Notes saved.', benchDraft: { pushups: '1234', squats: '"><script>x</script>' } }, { benchOk: 'Saved' }]) {
      for (const name of ['done', 'story']) {
        const html = views[name](sessionCtx(bench, iso, String(n), ui));
        clean(html, `${name}/${n}`);
        assert.ok(html.length > 100);
      }
    }
  }
  const unfinished = views.done(sessionCtx(bench, '2026-12-08', '8'));
  assert.match(unfinished, /Day 8 isn't finished/);
  assert.match(unfinished, /href="#day\/8"/);

  const late = views.done(sessionCtx(bench, '2026-12-08', '3'));
  assert.match(late, /Day 3, made up\./);
  assert.ok(P.coach.clean.makeup.some((l) => late.includes(views.esc(l.replace('{day}', '3')))), 'late days use the make-up line');
  assert.doesNotMatch(late, /data-form="bench"/, 'no benchmark form on a normal day');
  assert.match(late, /href="#story\/3"/);

  const notes = views.done(sessionCtx(bench, '2026-12-08', '4'));
  assert.match(notes, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;quotes&quot;<\/textarea>/);

  const b15 = views.done(sessionCtx(bench, '2026-12-15', '15'));
  assert.match(b15, /data-form="bench"/);
  for (const b of P.benchmarks) assert.ok(b15.includes(views.esc(b.how)), `shows how-to for ${b.id}`);
  assert.match(b15, /name="bench-pushups"[^>]*value="14"/, 'pre-filled from saved results');
  assert.match(b15, /name="bench-deepSquat"[^>]*value=""/);
  assert.match(b15, /min="0" max="999" step="1"/);
  assert.match(b15, /2 swaps: Push, Interval A/);

  const draft = views.done(sessionCtx(bench, '2026-12-15', '15', { benchError: 'Bad', benchDraft: { pushups: '1234', squats: '' } }));
  assert.match(draft, /name="bench-pushups"[^>]*value="1234"/, 'a rejected entry keeps what was typed');
  assert.match(draft, /name="bench-squats"[^>]*value=""/);

  const story = views.story(sessionCtx(bench, '2026-12-15', '15'));
  assert.match(story, /<canvas class="story" width="1080" height="1920"/);
  assert.match(story, /data-act="story-download"/);
  assert.match(story, /data-act="story-share" hidden/);
  assert.match(story, /fitmas-day-15\.png/);
});

test('done calls out newly earned badges and ranks until they are marked seen', () => {
  const state = busyState();
  const fresh = freshAwards(P, state, at('2026-12-08'));
  const ids = fresh.map((a) => a.id);
  assert.ok(ids.includes('first-door'));
  assert.ok(ids.includes('rank-0'), 'Foundation rank (days 1-5 done)');
  const html = views.done(sessionCtx(state, '2026-12-08', '6'));
  assert.match(html, /Just earned/);
  assert.match(html, /New rank/);
  assert.match(html, /New badge/);
  const seen = { ...state, badgesSeen: ids };
  assert.equal(freshAwards(P, seen, at('2026-12-08')).length, 0);
  assert.doesNotMatch(views.done(sessionCtx(seen, '2026-12-08', '6')), /Just earned/);
  const pinned = views.done(sessionCtx(seen, '2026-12-08', '6', { fresh: { day: 6, list: fresh } }));
  assert.match(pinned, /Just earned/, 'app-captured list survives re-renders after marking seen');
});

test('player: make-up only when the workout really started late, not after crossing midnight', () => {
  const s = defaultState(P, 31337);
  s.session = { day: 1, index: 4, remaining: 10, startedOn: '2026-12-01', practice: false };
  const midnight = new Date(2026, 11, 2, 0, 10);
  const ctx = views.makeCtx({ program: P, state: s, now: midnight, plan: buildPlan(P, s.seed), ui: { player: { status: 'running' } } });
  const html = views.player(ctx);
  assert.match(html, /Fitmas · Day 1 of 30/);
  assert.doesNotMatch(html, /make-up/);
  const late = { ...s, session: { ...s.session, startedOn: '2026-12-03' } };
  const ctx2 = views.makeCtx({ program: P, state: late, now: new Date(2026, 11, 3, 9), plan: buildPlan(P, s.seed) });
  assert.match(views.player(ctx2), /Day 1 of 30 · make-up/);
});

test('player: Quit sits in the top line, the confirm state is marked, the wake-lock note shows when asked', () => {
  const s = defaultState(P, 31337);
  s.session = { day: 8, index: 3, remaining: 10, startedOn: '2026-12-08', practice: false };
  const at8 = new Date(2026, 11, 8, 9);
  const render = (ui) => views.player(views.makeCtx({ program: P, state: s, now: at8, plan: buildPlan(P, s.seed), ui }));
  const ready = render({ player: { status: 'ready', wakeNote: true } });
  assert.match(ready, /<div class="pl-top" data-part="top">[\s\S]*data-act="pl-quit"[\s\S]*<\/div>\s*<div class="pl-live"/);
  assert.match(ready, /Your screen may dim\. Set Auto-Lock to Never while you train\./);
  assert.doesNotMatch(render({ player: { status: 'running', wakeNote: true } }), /Auto-Lock/, 'only while not running');
  assert.doesNotMatch(render({ player: { status: 'ready' } }), /Auto-Lock/);
  const q = render({ player: { status: 'paused', confirmQuit: true } });
  assert.match(q, /class="player [^"]*is-confirm/);
  assert.match(q, /class="pl-flash"/);
  const flash = render({ player: { status: 'running', flash: true } });
  s.session = { ...s.session, index: 0 };
  assert.ok(flash.length > 0);
});

test('player: the switch-sides banner is large while flashing', () => {
  const s = defaultState(P, 31337);
  const tl = sessionTimeline(sessionCtx(s, '2026-12-08'), 8);
  const k = tl.findIndex((x) => x.perSide);
  s.session = { day: 8, index: k, remaining: tl[k].seconds / 2 - 1, startedOn: '2026-12-08', practice: false };
  const html = views.player(sessionCtx(s, '2026-12-08', null, { player: { status: 'running', flash: true } }));
  assert.match(html, /class="pl-side is-second is-flash"[^>]*>Switch sides/);
});

// ---------- coach grammar ----------

const WRONG = /\b1 days\b|\b0 in a row|\b1 in a row|\b0-day\b|\b0 days straight|\b1 days straight|Streak at [01]\b|\{\w+\}/;

function streakState(k, today = 10) {
  // k on-time days ending yesterday (today, day `today`, still open), plus an older lone day.
  const s = defaultState(P, 2024);
  const rec = (n) => ({ completedAt: new Date(2026, 11, n, 9).toISOString(), late: false, swaps: {}, notes: '' });
  for (let n = today - k; n < today; n++) s.days[n] = rec(n);
  s.days[2] = rec(2);
  return s;
}

test('coach lines never say "1 days", "0 in a row" or "0-day" for streaks of 0, 1 and 2', () => {
  for (const voice of Object.keys(P.coach)) {
    for (const k of [0, 1, 2]) {
      const state = streakState(k);
      state.settings.voice = voice;
      const now = at('2026-12-10');
      const ctx = views.makeCtx({ program: P, state, now, plan: buildPlan(P, state.seed) });
      for (const context of Object.keys(P.coach[voice])) {
        for (let salt = 0; salt < 40; salt++) {
          for (const day of [1, 2, 9, 10, 29, 30]) {
            const line = ctx.coach(context, { day }, `s${salt}`);
            assert.doesNotMatch(line, WRONG, `${voice}.${context} streak ${k} day ${day}: ${line}`);
          }
        }
      }
      for (const [name, param] of [['today'], ['day', '2'], ['day', '9'], ['done', '2'], ['done', '9'], ['story', '9'], ['calendar']]) {
        for (let h = 5; h < 23; h += 3) {
          const c = views.makeCtx({ program: P, state, now: at('2026-12-10', h), param: param ?? null, plan: buildPlan(P, state.seed) });
          const html = views[name](c);
          assert.doesNotMatch(html.replace(/<[^>]+>/g, ' '), WRONG, `${voice} ${name}/${param} streak ${k}`);
        }
      }
    }
  }
});

test('streak lines appear once the streak is at least 2, with the number filled in', () => {
  const state = streakState(4);
  const ctx = views.makeCtx({ program: P, state, now: at('2026-12-10'), plan: buildPlan(P, state.seed) });
  const lines = new Set(Array.from({ length: 60 }, (_, i) => ctx.coach('streak', {}, `x${i}`)));
  assert.ok([...lines].every((l) => /\b4\b/.test(l)), [...lines].join(' | '));
  assert.equal(views.makeCtx({ program: P, state: streakState(1), now: at('2026-12-10'), plan: buildPlan(P, 2024) }).coach('streak'), '');
});

test('{left} counts the calendar days after the day shown, pluralised', () => {
  const state = streakState(0);
  const ctx = views.makeCtx({ program: P, state, now: at('2026-12-10'), plan: buildPlan(P, state.seed) });
  const lefts = new Set();
  for (let i = 0; i < 80; i++) {
    const l = ctx.coach('done', { day: 29 }, `l${i}`);
    if (/to go/.test(l)) lefts.add(l);
    assert.doesNotMatch(ctx.coach('done', { day: 30 }, `l${i}`), /\b0 days?\b.*to go|\bto go\b/, 'nothing left on day 30');
  }
  for (const l of lefts) assert.match(l, /\b1 day to go/);
});

test('finale only when every day is done; otherwise the plain done line', () => {
  const all = defaultState(P, 77);
  for (let n = 1; n <= 30; n++) all.days[n] = { completedAt: new Date(2026, 11, n, 9).toISOString(), late: false, swaps: {}, notes: '' };
  const some = defaultState(P, 77);
  for (const n of [1, 5, 30]) some.days[n] = { ...all.days[n] };
  const finale = (s, name, param = null) => {
    const html = views[name](views.makeCtx({ program: P, state: s, now: at('2026-12-30', 20), param, plan: buildPlan(P, 77) }));
    return P.coach[s.settings.voice].finale.some((l) => html.includes(views.esc(l)));
  };
  assert.equal(finale(all, 'done', '30'), true);
  assert.equal(finale(all, 'today'), true);
  assert.equal(finale(some, 'done', '30'), false);
  assert.equal(finale(some, 'today'), false);
  const after = (s) => views.today(views.makeCtx({ program: P, state: s, now: at('2027-01-02'), plan: buildPlan(P, 77) }));
  assert.ok(P.coach.savage.finale.some((l) => after(all).includes(views.esc(l))));
  assert.ok(!P.coach.savage.finale.some((l) => after(some).includes(views.esc(l))));
});

// ---------- forks ----------

import { stubPrograms } from './fork-stubs.js';

test('every view renders for fork stub programs, with no 30, 600 or fixed names leaking in', () => {
  for (const [label, prog] of stubPrograms()) {
    const states = [defaultState(prog, 5), (() => {
      const s = defaultState(prog, 5);
      for (let n = 1; n <= Math.min(prog.totalDays, 6); n++) s.days[n] = { completedAt: new Date(2026, 11, n, 9).toISOString(), late: n === 3, swaps: n === 2 ? { h1: 1 } : {}, notes: '' };
      s.session = { day: 7, index: 2, remaining: 4, startedOn: '2026-12-07', practice: false };
      s.benchmarks = { 1: { pushups: 3 } };
      s.days[45] = { completedAt: new Date(2026, 11, 20).toISOString(), late: false, swaps: {}, notes: '' };
      return s;
    })()];
    for (const state of states) {
      const plan = buildPlan(prog, state.seed);
      for (const iso of ['2026-11-28', '2026-12-07', '2027-02-01']) {
        const routes = [['today'], ['calendar'], ['progress'], ['settings'], ['player'], ['done', '1'], ['story', '1'],
          ...Array.from({ length: prog.totalDays }, (_, i) => ['day', String(i + 1)])];
        for (const [name, param] of routes) {
          const ctx = views.makeCtx({ program: prog, state, now: at(iso), param: param ?? null, plan });
          let html;
          assert.doesNotThrow(() => { html = views[name](ctx); }, `${label} ${name}/${param} ${iso}`);
          assert.doesNotMatch(html, BAD, `${label} ${name}/${param}`);
          if (prog.totalDays < 30) {
            const text = html.replace(/<[^>]+>/g, ' ');
            assert.doesNotMatch(text, /\b(of 30|30-day|Day 30|Thirty doors|Day \d+\/30|600)\b/i, `${label} ${name}/${param}: ${text.match(/.{30}(of 30|30-day|Day 30|Thirty doors|Day \d+\/30|600).{30}/i)?.[0]}`);
          }
        }
      }
      const cal = views.calendar(views.makeCtx({ program: prog, state, now: at('2026-12-07'), plan }));
      assert.equal((cal.match(/class="door-tile/g) || []).length, prog.totalDays, `${label}: one door per day`);
    }
  }
});

test('progress hides benchmarks when the program has none, and names the real test days', () => {
  const none = { ...P, benchmarkDays: [] };
  const html = views.progress(views.makeCtx({ program: none, state: defaultState(none, 1), now: at('2026-12-08') }));
  assert.doesNotMatch(html, /Benchmarks run on days/);
  const full = views.progress(views.makeCtx({ program: P, state: defaultState(P, 1), now: at('2026-12-08') }));
  assert.match(full, /days 1, 15 and 30/);
  assert.match(full, /max push-ups/i);
});

test('cleared benchmark boxes (null) render as empty, and Undo import asks first', () => {
  const s = defaultState(P, 3);
  s.days[1] = { completedAt: new Date(2026, 11, 1, 9).toISOString(), late: false, swaps: {}, notes: '' };
  s.benchmarks = { 1: { pushups: null, squats: 30 } };
  for (const [name, param] of [['done', '1'], ['day', '1'], ['progress'], ['story', '1']]) {
    const html = views[name](views.makeCtx({ program: P, state: s, now: at('2026-12-02'), param: param ?? null }));
    assert.doesNotMatch(html, /null|undefined|NaN/, name);
  }
  const done = views.done(views.makeCtx({ program: P, state: s, now: at('2026-12-02'), param: '1' }));
  assert.match(done, /name="bench-pushups"[^>]*value=""/);
  const restore = { completed: 3, lastDay: 3, startDate: '2026-12-01' };
  const plain = views.settings(views.makeCtx({ program: P, state: s, now: at('2026-12-02'), ui: { undoImport: { restore, asking: false } } }));
  assert.match(plain, /data-act="import-undo"/);
  assert.doesNotMatch(plain, /import-undo-confirm/);
  const ask = views.settings(views.makeCtx({ program: P, state: s, now: at('2026-12-02'), ui: { undoImport: { restore, asking: true } } }));
  assert.match(ask, /Undo the import\?/);
  assert.match(ask, /3 workouts done \(last: Day 3\)/);
  assert.match(ask, /data-act="import-undo-confirm"/);
  assert.doesNotMatch(views.settings(views.makeCtx({ program: P, state: s, now: at('2026-12-02'), ui: {} })), /import-undo/);
});

// ---------- sync and friends (cloud) ----------

const NOW_C = at('2026-12-08');
const cloudUi = (over = {}) => ({
  mode: 'synced', at: NOW_C.toISOString(), ready: true, lastEmail: null, linkElsewhere: false,
  user: { id: 'u1', email: 'ann@example.test', name: 'Ann' },
  inviteLink: 'https://fitmas.example/#join/abcDEF12345', pendingInvite: null, ...over,
});
const settingsWith = (ui) => views.settings(views.makeCtx({ program: P, state: defaultState(P, 9), now: NOW_C, ui }));

test('settings: no sync section when cloud is off, rendered exactly as before', () => {
  const before = settingsWith({});
  assert.equal(settingsWith({ cloud: null }), before);
  for (const s of ['cloud-email', 'cloud-google', 'Sync and friends', '#privacy']) assert.ok(!before.includes(s), s);
});

test('settings: signed out shows the email form, Google button, explanation and privacy link', () => {
  const html = settingsWith({ cloud: cloudUi({ mode: 'signed-out', user: null, at: null, inviteLink: '' }) });
  assert.match(html, /Sync and friends/);
  assert.match(html, /<form[^>]*data-act="cloud-email"[\s\S]*?name="email"/);
  assert.match(html, /data-act="cloud-google"/);
  assert.match(html, /Continue with Google/);
  assert.match(html, /Sign in to/);
  assert.match(html, /href="#privacy"/);
  for (const s of ['cloud-signout', 'cloud-delete-arm', 'cloud-code', 'Check your email']) assert.ok(!html.includes(s), s);
});

test('settings: after sending the link, a 6-digit code field; the link opened elsewhere says so', () => {
  const sent = settingsWith({ cloudSent: true, cloud: cloudUi({ mode: 'signed-out', user: null, inviteLink: '', lastEmail: 'a<b>@example.test' }) });
  assert.match(sent, /Check your email for a sign-in link\./);
  assert.match(sent, /<form[^>]*data-act="cloud-code"/);
  assert.match(sent, /name="token"[^>]*inputmode="numeric"[^>]*autocomplete="one-time-code"|autocomplete="one-time-code"[^>]*inputmode="numeric"/);
  assert.match(sent, /a&lt;b&gt;@example\.test/);
  assert.ok(!sent.includes('a<b>'));
  const elsewhere = settingsWith({ cloud: cloudUi({ mode: 'signed-out', user: null, inviteLink: '', linkElsewhere: true }) });
  assert.match(elsewhere, /That link was opened in a different browser\. Open it in the browser where you asked for it, or enter the code from the email\./);
  assert.match(elsewhere, /data-act="cloud-code"/);
  assert.match(elsewhere, /<form[^>]*data-act="cloud-code"[\s\S]*?name="codeEmail"/); // this browser does not know the address yet
});

test('settings: signed in shows name, sync status, invite link, sign out (two ways) and delete', () => {
  const html = settingsWith({ cloud: cloudUi() });
  assert.match(html, /Ann/);
  assert.match(html, /ann@example\.test/);
  assert.match(html, /Synced just now/);
  assert.match(html, /value="https:\/\/fitmas\.example\/#join\/abcDEF12345"/);
  for (const act of ['cloud-copy-invite', 'cloud-regen-invite', 'cloud-signout', 'cloud-signout-forget-arm', 'cloud-delete-arm']) {
    assert.match(html, new RegExp(`data-act="${act}"`), act);
  }
  assert.match(html, />Sign out</);
  assert.match(html, /Sign out and remove progress from this device/);
  assert.ok(!html.includes('cloud-email') && !html.includes('cloud-delete-confirm'));
  assert.match(html, /href="#privacy"/);
  assert.match(settingsWith({ cloud: cloudUi({ mode: 'offline' }) }), /Waiting for connection/);
});

test('settings: delete account asks for a typed DELETE', () => {
  const html = settingsWith({ cloudDeleteArmed: true, cloud: cloudUi() });
  assert.match(html, /Type DELETE/);
  assert.match(html, /name="deleteConfirm"/);
  assert.match(html, /data-act="cloud-delete-confirm"/);
  assert.match(html, /data-act="cloud-delete-cancel"/);
  assert.ok(!html.includes('data-act="cloud-delete-arm"'));
});

test('settings: owner mismatch says so and offers to set the progress aside', () => {
  const html = settingsWith({ cloud: cloudUi({ mode: 'owner-mismatch', otherOwner: 'u0' }) });
  assert.match(html, /This device has progress from another account\./);
  assert.match(html, /data-act="cloud-set-aside"/);
  assert.match(html, /kept on this device/i);
  assert.ok(!html.includes('cloud-copy-invite'));
  assert.ok(!html.includes('u0'));
});

test('settings: first sign-in (default name) asks for a display name; names are escaped and capped', () => {
  const first = settingsWith({ cloud: cloudUi({ user: { id: 'u1', email: 'a@x.test', name: 'Fitmas friend' } }) });
  assert.match(first, /Pick the name your friends see/);
  assert.match(first, /<form[^>]*data-act="cloud-name"[\s\S]*?name="displayName"[^>]*maxlength="30"/);
  const named = settingsWith({ cloud: cloudUi() });
  assert.ok(!named.includes('Pick the name your friends see'));
  assert.match(named, /data-act="cloud-name"/); // still editable
  const evil = settingsWith({ cloud: cloudUi({ user: { id: 'u1', email: '"><img src=x onerror=alert(1)>@x.test', name: '<img src=x onerror=alert(1)>' } }) });
  assert.ok(!evil.includes('<img'));
  const err = settingsWith({ cloudMsg: { text: 'Could not <reach> the server.', error: true }, cloud: cloudUi() });
  assert.match(err, /class="form-msg is-error"[^>]*>Could not &lt;reach&gt; the server\./);
  assert.ok(!settingsWith({ cloudMsg: { text: 'Name saved.' }, cloud: cloudUi() }).includes('Name saved.'), 'successes are toasts only');
  const loading = settingsWith({ cloud: cloudUi({ user: { id: 'u1', email: 'a@x.test', name: 'Fitmas friend' }, inviteLink: '' }) });
  assert.ok(!loading.includes('Pick the name your friends see'), 'no prompt before the profile loads');
});

test('settings: removing progress from this device asks first, and warns harder when not synced', () => {
  const plain = settingsWith({ cloud: cloudUi() });
  assert.ok(!plain.includes('data-act="cloud-signout-forget"'));
  const armed = settingsWith({ cloudForgetArmed: true, cloud: cloudUi() });
  assert.match(armed, /data-act="cloud-signout-forget"/);
  assert.match(armed, /data-act="cloud-signout-forget-cancel"/);
  assert.ok(!armed.includes('data-act="cloud-signout-forget-arm"'));
  assert.ok(!armed.includes('not synced yet'));
  const pending = settingsWith({ cloudForgetArmed: true, cloud: cloudUi({ mode: 'pending' }) });
  assert.match(pending, /Some changes are not synced yet and will be lost/);
});

test('settings: while a cloud call is out the section is busy and its buttons read as unavailable', () => {
  const html = settingsWith({ cloudBusy: true, cloud: cloudUi() });
  assert.match(html, /aria-labelledby="cloud-h" aria-busy="true"/);
  const section = html.slice(html.indexOf('cloud-h'), html.indexOf('backup-h'));
  assert.equal((section.match(/<button /g) || []).length, (section.match(/<button aria-disabled="true" /g) || []).length);
  assert.ok(!settingsWith({ cloud: cloudUi() }).includes('aria-busy'));
});

test('settings: "synced" wording only when signed in and not holding another account\'s progress', () => {
  assert.match(settingsWith({ cloud: cloudUi() }), /Synced to your account/);
  const mismatch = settingsWith({ cloud: cloudUi({ mode: 'owner-mismatch', otherOwner: 'u0' }) });
  assert.ok(!mismatch.includes('Synced to your account') && !mismatch.includes('syncs to your account'));
  assert.match(mismatch, /This device only/);
});

test('privacy page says what is stored, what friends see and never see, and how to delete', () => {
  const html = views.privacy(views.makeCtx({ program: P, state: defaultState(P, 9), now: NOW_C, ui: { cloud: cloudUi() } }));
  for (const s of ['email', 'display name', 'progress', 'notes', 'benchmarks', 'swaps', 'settings',
    'current streak', 'best streak', 'lifetime best', 'days done', 'total days', 'in progress', 'finish time', 'time zone',
    'local dates', 'friend list', 'nudges', 'when they were seen', 'profile picture', 'invite link', 'Resend', 'Google',
    'Delete account', 'GitHub Pages', 'Supabase']) {
    assert.match(html, new RegExp(s, 'i'), s);
  }
  assert.match(html, /never see/i);
  assert.match(html, /<h1/);
  assert.match(html, /href="#settings"/);
});

test('every view renders cleanly with cloud on, in each sign-in state', () => {
  const states = [
    null,
    cloudUi({ mode: 'signed-out', user: null, at: null, inviteLink: '' }),
    cloudUi({ mode: 'signed-out', user: null, inviteLink: '', linkElsewhere: true, lastEmail: 'a@x.test' }),
    cloudUi(), cloudUi({ mode: 'pending', at: null }), cloudUi({ mode: 'offline', inviteLink: '' }),
    cloudUi({ mode: 'owner-mismatch', otherOwner: 'u0' }),
    cloudUi({ user: { id: 'u1', email: null, name: null }, inviteLink: '' }),
  ];
  for (const make of [() => defaultState(P, 777), busyState]) {
    const state = make();
    const plan = buildPlan(P, state.seed);
    for (const cloud of states) {
      for (const [name, param] of [...ROUTES, ['privacy'], ['join', 'inviteAnn01']]) {
        for (const extra of [{}, { cloudSent: true, cloudDeleteArmed: true, cloudForgetArmed: true, cloudBusy: true, cloudMsg: { text: 'No.', error: true } }]) {
          const ctx = views.makeCtx({ program: P, state, now: NOW_C, param: param ?? null, plan, ui: { ...extra, cloud } });
          const html = views[name](ctx);
          assert.ok(html.length > 100, `${name}/${param}`);
          const m = html.match(BAD);
          assert.equal(m, null, `${name}/${param} (${cloud && cloud.mode}) contains ${m && m[0]}`);
          assert.ok(!html.includes('<script'), `${name}/${param} leaked`);
        }
      }
    }
  }
});

// ---------- invites ----------

const joinWith = (invite, cloud = cloudUi({ mode: 'signed-out', user: null, inviteLink: '' })) => views.join(views.makeCtx({
  program: P, state: defaultState(P, 9), now: NOW_C, param: 'inviteAnn01', ui: { invite, cloud },
}));

test('join page names the inviter and their streak, and offers I\'m in', () => {
  const html = joinWith({ code: 'inviteAnn01', name: 'Ann', streak: 3, daysDone: 4 });
  assert.match(html, /<h1[^>]*>Ann invited you to Fitmas/);
  assert.match(html, /Ann is on a 3-day streak/);
  assert.match(html, /<button[^>]*data-act="join-in"[^>]*>I&#39;m in<\/button>|<button[^>]*data-act="join-in"[^>]*>I’m in<\/button>/);
  assert.match(joinWith({ code: 'inviteAnn01', name: 'Ann', streak: 1, daysDone: 1 }), /Ann is on a 1-day streak/);
  const zero = joinWith({ code: 'inviteAnn01', name: 'Ann', streak: 0, daysDone: 0 });
  assert.ok(!/0-day|0 days? streak/.test(zero), zero);
  assert.match(zero, /Ann is just getting started/);
  const evil = joinWith({ code: 'inviteAnn01', name: '<img src=x onerror=alert(1)>', streak: 2, daysDone: 2 });
  assert.ok(!evil.includes('<img src=x'), 'name escaped');
  assert.match(evil, /&lt;img src=x onerror=alert\(1\)&gt; invited you/);
});

test('join page for an unknown code is friendly and still offers to start', () => {
  const html = joinWith({ code: 'inviteAnn01', unknown: true });
  assert.match(html, /<h1/);
  assert.match(html, /data-act="join-in"[^>]*>Start Fitmas</);
  assert.ok(!html.includes('invited you to'), html);
  assert.match(html, /no longer works|doesn&#39;t work|does not work/);
});

test('join page while loading or offline never claims the code is unknown, and still offers I\'m in', () => {
  for (const invite of [null, { code: 'inviteAnn01', offline: true }]) {
    const html = joinWith(invite);
    assert.match(html, /<h1/);
    assert.match(html, /data-act="join-in"/);
    assert.ok(!/no longer works|does not work/.test(html), html);
    assert.ok(!html.match(BAD), html);
  }
  assert.match(joinWith(null), /aria-busy="true"/);
});

test('done screen asks to sign in to show up on the inviter\'s board only when signed out with a pending invite', () => {
  const state = busyState();
  const doneWith = (cloud, extra = {}) => views.done(views.makeCtx({ program: P, state, now: at('2026-12-06'), param: '6', ui: { cloud, ...extra } }));
  const out = cloudUi({ mode: 'signed-out', user: null, at: null, inviteLink: '', pendingInvite: 'inviteBob01', pendingInviteName: 'Bob' });
  const html = doneWith(out);
  assert.match(html, /Sign in to show up on Bob(&#39;|’)s board/);
  assert.match(html, /<form[^>]*data-act="cloud-email"[\s\S]*?name="email"/);
  assert.match(html, /data-act="cloud-google"/);
  assert.match(doneWith(out, { cloudSent: true }), /data-act="cloud-code"/);
  const evil = doneWith({ ...out, pendingInviteName: '<b>x</b>' });
  assert.ok(!evil.includes('<b>x</b>'));
  assert.match(doneWith({ ...out, pendingInviteName: null }), /Sign in to show up on your friend(&#39;|’)s board/);
  for (const c of [null, { ...out, pendingInvite: null }, cloudUi({ pendingInvite: 'inviteBob01', pendingInviteName: 'Bob' }),
    { ...out, mode: 'offline' }, { ...out, ready: false }]) {
    const h = doneWith(c);
    assert.ok(!h.includes('show up on') && !h.includes('cloud-email'), JSON.stringify(c));
  }
});

test('join page: signed in says tap I\'m in; a link opened in another browser offers the code form', () => {
  const inv = { code: 'inviteAnn01', name: 'Ann', streak: 3, daysDone: 4 };
  const inHtml = joinWith(inv, cloudUi());
  assert.match(inHtml, /Tap I’m in to join Ann’s board/);
  assert.ok(!inHtml.includes('Sign in later'));
  assert.match(joinWith(inv), /Sign in later/);
  const elsewhere = joinWith(inv, cloudUi({ mode: 'signed-out', user: null, inviteLink: '', linkElsewhere: true }));
  assert.match(elsewhere, /opened in a different browser/);
  assert.match(elsewhere, /<form[^>]*data-act="cloud-code"/);
  assert.ok(!joinWith(inv).includes('cloud-code'));
});

test('done screen keeps the code form once an email was sent (a reload after checking mail)', () => {
  const state = busyState();
  const out = cloudUi({ mode: 'signed-out', user: null, at: null, inviteLink: '', pendingInvite: 'inviteBob01', pendingInviteName: 'Bob', lastEmail: 'a@x.test' });
  const html = views.done(views.makeCtx({ program: P, state, now: at('2026-12-06'), param: '6', ui: { cloud: out } }));
  assert.match(html, /<form[^>]*data-act="cloud-code"/);
});

// ---------- Crew card ----------

const crewRow = (o) => ({
  user_id: 'x', display_name: 'X', current_streak: 0, best_streak: 0, lifetime_best: 0, days_done: 0, total_days: 30,
  finished: false, today_status: 'not_yet', today_at: null, is_self: false, ...o,
});
const AT_702 = new Date(2026, 11, 8, 7, 2).toISOString();
const BOARD = [
  crewRow({ user_id: 'dee', display_name: 'Dee', today_status: 'not_started' }),
  crewRow({ user_id: 'cal', display_name: 'Cal Smith', current_streak: 3, best_streak: 4, lifetime_best: 11, days_done: 5, today_status: 'not_yet' }),
  crewRow({ user_id: 'u1', display_name: 'Ann', current_streak: 5, best_streak: 5, days_done: 7, today_status: 'done', today_at: AT_702, is_self: true }),
  crewRow({ user_id: 'bea', display_name: 'Bea', current_streak: 9, best_streak: 9, days_done: 9, today_status: 'in_progress', today_at: AT_702 }),
  crewRow({ user_id: 'eve', display_name: 'Eve', current_streak: 30, best_streak: 30, lifetime_best: 30, days_done: 30, finished: true, today_status: 'done' }),
];
const crewUi = (over = {}) => ({ rows: BOARD, nudgedToday: [], nudges: [], ...over });
const todayWith = (ui, { state = defaultState(P, 9), now = NOW_C } = {}) => views.today(views.makeCtx({
  program: P, state, now, ui: { cloud: cloudUi(), ...ui },
}));
const crewPart = (html) => {
  const i = html.indexOf('class="crew"');
  assert.ok(i >= 0, 'no crew card');
  return html.slice(i, html.indexOf('</section>', i));
};

// This device's progress matching BOARD's own row (your row always shows this device's figures):
// days 4-8 on time, today (Dec 8) finished at 7:02.
function selfState() {
  const s = defaultState(P, 9);
  for (let d = 4; d <= 8; d++) s.days[d] = { completedAt: new Date(2026, 11, d, 7, 2).toISOString(), late: false, swaps: {}, notes: '' };
  return s;
}

test('crew card lists rows in rank order with medals, You for self, and today\'s status', () => {
  const html = crewPart(todayWith({ crew: crewUi() }, { state: selfState() }));
  const order = ['Eve', 'Bea', 'You', 'Cal Smith', 'Dee'].map((n) => html.indexOf(`>${n}<`));
  assert.ok(order.every((i) => i >= 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'rank order');
  assert.ok(!html.includes('>Ann<'), 'self shows as You');
  for (const m of ['gold', 'silver', 'bronze']) assert.match(html, new RegExp(`is-${m}`));
  assert.equal((html.match(/is-(gold|silver|bronze)/g) || []).length, 3);
  assert.match(html, /<span class="sr-only">[^<]*gold/i);
  const time = new Date(AT_702).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  assert.ok(html.includes(`✓ ${time}`), 'done with local time');
  assert.match(html, />in progress</);
  assert.match(html, />not yet</);
  assert.match(html, />hasn(&#39;|'|’)t started</);
  assert.match(html, />Finished ✓ 30\/30</);
  assert.match(crewPart(todayWith({ crew: crewUi({ rows: [crewRow({ user_id: 'eve', finished: true, total_days: 21, days_done: 21 })] }) })), /Finished ✓ 21\/21/);
  // Friends open a sheet; you do not.
  assert.match(html, /<button[^>]*data-act="crew-open"[^>]*data-user="cal"[^>]*aria-expanded="false"/);
  assert.ok(!/data-act="crew-open"[^>]*data-user="u1"/.test(html), 'self is not a button');
  assert.match(html, /CS</, 'initials avatar');
  assert.ok(!html.includes('data-act="crew-invite"'), 'friends: no invite row');
});

test('crew card with no friends shows the Coach row and Invite', () => {
  const html = crewPart(todayWith({ crew: crewUi({ rows: [BOARD[2]] }) }));
  assert.match(html, />You</);
  assert.match(html, /The Coach/);
  assert.match(html, /✓ always/);
  assert.match(html, /<button[^>]*data-act="crew-invite"/);
  assert.ok(!html.includes('data-act="crew-open"'), 'the Coach has no sheet');
});

test('crew card signed out shows the one-line invitation; loading shows the card without rows', () => {
  const out = todayWith({ cloud: cloudUi({ mode: 'signed-out', user: null, at: null, inviteLink: '' }) });
  assert.match(out, /<a[^>]*href="#settings"[^>]*>Train with friends: sign in and share your link\.<\/a>/);
  assert.ok(!out.includes('crew-open') && !out.includes('crew-list'));
  const loading = crewPart(todayWith({ crew: null }));
  assert.match(loading, /aria-busy="true"/);
  assert.ok(!loading.includes('crew-row'));
  assert.ok(!todayWith({ crew: null, cloud: cloudUi({ mode: 'owner-mismatch', otherOwner: 'u0' }) }).includes('class="crew"'));
});

test('crew card escapes and caps names', () => {
  const rows = [
    BOARD[2],
    crewRow({ user_id: 'h1', display_name: '<img src=x onerror=alert(1)>', current_streak: 4 }),
    crewRow({ user_id: 'h2', display_name: 'A'.repeat(300), current_streak: 3 }),
    crewRow({ user_id: 'h3', display_name: '🏋️‍♀️ Zoë 💪', current_streak: 2 }),
    crewRow({ user_id: 'h4', display_name: '', current_streak: 1 }),
    crewRow({ user_id: '"><b>x', display_name: 'Q', current_streak: 0 }),
  ];
  const html = todayWith({ crew: crewUi({ rows, nudges: [{ id: 'n1', from_name: '<img src=x onerror=alert(2)>', line_key: 'savage:0' }] }) });
  assert.ok(!html.includes('<img src=x'), 'escaped');
  assert.ok(!html.includes('<b>x'), 'ids escaped');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.ok(!html.includes('A'.repeat(31)), 'capped at 30');
  assert.ok(html.includes('A'.repeat(30)));
  assert.ok(html.includes('Zoë'), 'emoji names kept');
  assert.ok(!html.match(BAD), html.match(BAD));
  assert.ok(!/�/.test(html), 'no broken surrogates');
  const avatars = [...html.matchAll(/class="crew-avatar[^"]*"[^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.ok(avatars.every((a) => a.length > 0), JSON.stringify(avatars));
  assert.ok(avatars.includes('?'), 'empty name gets a placeholder avatar');
});

test('friend sheet shows stats, Nudge only when canNudge, and Remove with a confirm', () => {
  const open = (id, over = {}) => crewPart(todayWith({ crew: crewUi(over), crewOpen: id, ...over.ui }));
  const cal = open('cal');
  assert.match(cal, /data-act="crew-open"[^>]*data-user="cal"[^>]*aria-expanded="true"[^>]*aria-controls="crew-sheet"/);
  assert.match(cal, /id="crew-sheet"/);
  for (const [k, v] of [['Streak', '3'], ['Best', '4'], ['Lifetime best', '11'], ['Days done', '5/30']]) {
    assert.match(cal, new RegExp(`<dt>${k}</dt><dd>${v.replace('/', '\\/')}</dd>`), k);
  }
  assert.match(cal, /<button[^>]*data-act="crew-nudge"[^>]*data-user="cal"/);
  assert.match(cal, /<button[^>]*data-act="crew-remove-arm"[^>]*data-user="cal"/);
  const nudged = open('cal', { nudgedToday: ['cal'] });
  assert.ok(!nudged.includes('crew-nudge'), 'already nudged today');
  assert.match(nudged, /Nudged today/);
  for (const id of ['bea', 'eve', 'dee']) assert.ok(!open(id).includes('crew-nudge'), id);
  const armed = crewPart(todayWith({ crew: crewUi(), crewOpen: 'cal', crewRemoveArmed: 'cal' }));
  assert.match(armed, /<button[^>]*data-act="crew-remove-confirm"[^>]*data-user="cal"/);
  assert.match(armed, /data-act="crew-remove-cancel"/);
  assert.ok(!armed.includes('data-act="crew-remove-arm"'));
  assert.ok(!crewPart(todayWith({ crew: crewUi() })).includes('crew-sheet'), 'closed by default');
});

test('an unseen nudge renders on Today as a coach line in the viewer\'s voice', () => {
  const state = defaultState(P, 9);
  state.settings.voice = 'clean';
  const nudges = [{ id: 'n1', from_name: 'Bo', line_key: 'savage:1' }];
  const html = todayWith({ crew: crewUi({ nudges }) }, { state });
  const line = P.coach.clean.nudge[1].replace('{name}', 'Ann');
  assert.ok(html.includes(`Bo says: ${views.esc(line)}`), 'receiver voice, same index, name filled');
  const wrap = todayWith({ crew: crewUi({ nudges: [{ id: 'n2', from_name: 'Bo', line_key: `savage:${P.coach.clean.nudge.length + 1}` }] }) }, { state });
  assert.ok(wrap.includes(`Bo says: ${views.esc(line)}`), 'index modulo length');
  const anon = todayWith({ crew: crewUi({ nudges }), cloud: cloudUi({ user: { id: 'u1', email: 'a@x.test', name: 'Fitmas friend' } }) }, { state });
  assert.ok(!anon.includes('{name}') && !anon.includes('Fitmas friend,'), 'unnamed viewer gets a fallback');
  const junk = todayWith({ crew: crewUi({ nudges: [{ id: 'n3', from_name: 'Bo', line_key: 'nope' }] }) }, { state });
  assert.match(junk, /Bo says: /);
  assert.ok(!junk.match(BAD));
});

test('crew card renders on every Today state, and is absent when cloud is off', () => {
  const state = busyState();
  for (const iso of ['2026-11-28', '2026-12-06', '2026-12-08', '2027-01-02']) {
    const html = todayWith({ crew: crewUi() }, { state, now: at(iso) });
    assert.match(html, /class="crew"/, iso);
    assert.ok(!html.match(BAD), iso);
    const off = views.today(views.makeCtx({ program: P, state, now: at(iso), ui: { cloud: null, crew: crewUi() } }));
    assert.equal(off, views.today(views.makeCtx({ program: P, state, now: at(iso) })), iso);
    assert.ok(!off.includes('crew') && !off.includes('Train with friends'), iso);
  }
});

test('crew card shows your own row from this device, so a workout just finished counts before the sync', () => {
  const state = defaultState(P, 9);
  for (let d = 1; d <= 8; d++) state.days[d] = { completedAt: new Date(2026, 11, d, 7, 2).toISOString(), late: false, swaps: {}, notes: '' };
  const stale = crewRow({ user_id: 'u1', display_name: 'Ann', current_streak: 7, best_streak: 7, days_done: 7, today_status: 'not_yet', is_self: true });
  const rows = [stale, crewRow({ user_id: 'bea', display_name: 'Bea', current_streak: 8, days_done: 8, today_status: 'done' })];
  const html = crewPart(todayWith({ crew: crewUi({ rows }) }, { state }));
  const self = html.slice(html.indexOf('>You<'), html.indexOf('>You<') + 400);
  assert.match(self, /<b>8<\/b>/, 'live streak');
  const time = new Date(2026, 11, 8, 7, 2).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  assert.ok(self.includes(`✓ ${time}`), 'live status');
  assert.ok(html.indexOf('>You<') < html.indexOf('>Bea<'), 'ranked with the live figures (tie on streak and days: name order)');
  assert.ok(!html.includes('>Ann<'));
});

test('only the nudges shown are the ones marked seen', () => {
  const list = Array.from({ length: 5 }, (_, i) => ({ id: `n${i}`, from_name: `F${i}`, line_key: 'savage:0' }));
  const shown = views.shownNudges(list);
  assert.deepEqual(shown.map((n) => n.id), ['n0', 'n1', 'n2']);
  const html = todayWith({ crew: crewUi({ nudges: list }) });
  for (const n of list) assert.equal(html.includes(`${n.from_name} says:`), shown.includes(n), n.id);
});

test('crew ranks read as "rank N" for screen readers, and names are isolated from bidi tricks', () => {
  const rows = Array.from({ length: 22 }, (_, i) => crewRow({ user_id: `f${i}`, display_name: `F${String(i).padStart(2, '0')}`, current_streak: 30 - i }));
  rows.push(crewRow({ user_id: 'evil', display_name: '‮evil⁦x⁩‏‎‪', current_streak: 0 }));
  const html = crewPart(todayWith({ crew: crewUi({ rows }) }));
  assert.ok(!/\d(st|nd|rd|th)[:,]/.test(html), 'no ordinals like 21th');
  assert.match(html, /<span class="sr-only">Rank 1, gold medal/);
  assert.match(html, /<span class="sr-only">Rank 21: /);
  assert.ok(!/[‎‏‪-‮⁦-⁩]/.test(html), 'bidi controls stripped');
  assert.match(html, /<bdi>evilx<\/bdi>/);
  assert.equal(views.crewName('‮ab⁧'), 'ab');
});
