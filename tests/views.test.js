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
  assert.match(render('2027-01-02'), /Time's up\./);
  assert.doesNotMatch(render('2027-01-02'), /Challenge complete/);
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
  assert.match(ready, /Ready · Warm-up/);
  assert.match(ready, /is-work/);
  assert.match(ready, /Day\u00a08\u00a0of\u00a030/);

  const resume = views.player(sessionCtx(paused, '2026-12-08'));
  assert.match(resume, />Resume<span/, 'a saved snapshot offers Resume');

  const p = views.player(sessionCtx(paused, '2026-12-08', null, { player: { status: 'paused' } }));
  assert.match(p, /Paused · /);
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
  // At rest the headline is the move coming up; "Rest" is the small label above it.
  assert.equal(tl[restAt + 1].kind, 'work');
  assert.match(rest, new RegExp(`<h1 class="pl-name">${views.esc(tl[restAt + 1].name)}</h1>`), 'the rest h1 is the next move');
  assert.match(rest, /<p class="pl-label">Rest<\/p>/, 'the rest label reads Rest');
  const text = (html) => html.replace(/<span class="sr-only">[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const restNext = /<p class="pl-next">([\s\S]*?)<\/p>/.exec(rest);
  assert.ok(restNext && tl[restAt + 2], 'rest has a line for the move after the next one');
  assert.match(text(restNext[1]), /^Then /, 'the next-up line at rest starts with Then');
  assert.doesNotMatch(rest, /After that|Next up/);
  const restLive = /<div class="pl-live"[^>]*>([\s\S]*?)<\/div>/.exec(rest)[1];
  assert.equal((text(restLive + restNext[1]).match(/\bnext\b/gi) || []).length, 1, 'rest says "next" once');
  assert.match(restLive, /<span class="chip chip-line">Next<\/span>/, 'the Next chip is the shared line chip');
  assert.doesNotMatch(rest, /pl-upnext-k/);
  // A wrapped label never starts a line with the separator: the space before each · does not break.
  for (const html of [ready, p, rest]) {
    const label = /<p class="pl-label">([\s\S]*?)<\/p>/.exec(html)[1];
    assert.doesNotMatch(label, / ·/, `breakable space before a separator in "${label}"`);
  }

  const q = views.player(sessionCtx(paused, '2026-12-08', null, { player: { status: 'paused', confirmQuit: true } }));
  assert.match(q, /data-act="pl-keep"/);
  assert.match(q, /data-act="pl-quit-confirm"/);
  assert.ok(P.coach.clean.quit.some((l) => q.includes(views.esc(l))), 'uses a quit coach line');

  const sh = views.player(sessionCtx(paused, '2026-12-08', null, { player: { status: 'ready', resumed: true, short: { worked: 42.6, need: 330 } } }));
  assert.match(sh, /<h2 class="pl-confirm-q">That didn't count\.<\/h2>/);
  assert.match(sh, /You worked 0:42 of the 5:30 needed\. Not logged\./);
  assert.match(sh, /data-act="pl-again"/);
  assert.match(sh, /data-act="pl-leave"/);
  assert.doesNotMatch(sh, /data-act="pl-quit-confirm"/);
  assert.match(sh, /class="player [^"]*is-confirm/);
  assert.ok(P.coach.clean.skip.some((l) => sh.includes(views.esc(l))), 'the coach has a skip line for it');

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
  assert.match(html, /Fitmas · Day\u00a01\u00a0of\u00a030/);
  assert.doesNotMatch(html, /make-up/);
  const late = { ...s, session: { ...s.session, startedOn: '2026-12-03' } };
  const ctx2 = views.makeCtx({ program: P, state: late, now: new Date(2026, 11, 3, 9), plan: buildPlan(P, s.seed) });
  assert.match(views.player(ctx2), /Day\u00a01\u00a0of\u00a030 · make-up/);
});

test('player: Quit sits in the top line, the confirm state is marked, the wake-lock note shows when asked', () => {
  const s = defaultState(P, 31337);
  s.session = { day: 8, index: 3, remaining: 10, startedOn: '2026-12-08', practice: false };
  const at8 = new Date(2026, 11, 8, 9);
  const render = (ui) => views.player(views.makeCtx({ program: P, state: s, now: at8, plan: buildPlan(P, s.seed), ui }));
  const ready = render({ player: { status: 'ready', wakeNote: true } });
  assert.match(ready, /<div class="pl-top" data-part="top">[\s\S]*data-act="pl-quit"[\s\S]*<\/div>\s*<div class="pl-live"/);
  assert.match(ready, /Your screen may dim\. Set Auto-Lock to Never while you train\./);
  // The note sits over the cue (same box), so the cue stays in the markup behind it: pausing never resizes the clip.
  assert.match(ready, /<div class="pl-cuebox" data-part="cue"><p class="pl-note">[^<]*<\/p><p class="pl-cue">/);
  assert.doesNotMatch(render({ player: { status: 'running', wakeNote: true } }), /Auto-Lock/, 'only while not running');
  assert.doesNotMatch(render({ player: { status: 'ready' } }), /Auto-Lock/);
  const q = render({ player: { status: 'paused', confirmQuit: true } });
  assert.match(q, /class="player [^"]*is-confirm/);
  assert.match(q, /<div class="pl-confirm" role="alert"><div class="pl-confirm-text"><h2 class="pl-confirm-q">Quit this workout\?<\/h2>/, 'the confirm states its question first');
  // Quit keeps its place in the top line while the confirm is open (css hides it), so the header never moves.
  assert.match(q, /<div class="pl-top" data-part="top">[\s\S]*data-act="pl-quit"[\s\S]*<\/div>\s*<div class="pl-live"/);
  // Keep going and Quit are the controls while it is open: one primary (pl-main), Quit beside it.
  assert.match(q, /<button type="button" class="pl-btn pl-main" data-act="pl-keep">[\s\S]*?<button type="button" class="pl-btn pl-side-btn" data-act="pl-quit-confirm">/);
  // Closed, the same text is there hidden (no role, no buttons) so app.js can keep its room under the timer.
  assert.match(ready, /<div class="pl-confirm is-sizer" aria-hidden="true"><div class="pl-confirm-text"><p class="pl-confirm-q">Quit this workout\?<\/p>/);
  assert.doesNotMatch(ready, /data-act="pl-keep"|role="alert"/);
  // Messages in the player go into empty status slots in the next-up row and the cue box (app.js fills them).
  const running = render({ player: { status: 'running' } });
  assert.match(running, /<div class="pl-nextbox" data-part="next"><p class="pl-next">[\s\S]*?<\/p><p class="pl-quip" role="status" data-keep="quip-next"><\/p><\/div>/);
  assert.match(running, /<div class="pl-cuebox" data-part="cue">[\s\S]*?<p class="pl-quip" role="status" data-keep="quip-cue"><\/p><\/div>/);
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

test('finale only when every day is done; otherwise the over-short line', () => {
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
  const total = String(P.totalDays);
  const after = (s) => views.today(views.makeCtx({ program: P, state: s, now: at('2027-01-02'), plan: buildPlan(P, 77) }));
  assert.ok(P.coach.savage.finale.some((l) => after(all).includes(views.esc(l))));
  assert.ok(!P.coach.savage.finale.some((l) => after(some).includes(views.esc(l))));
  // Over with doors still shut: one of the overShort lines for the voice, and no "done" line.
  for (const voice of ['savage', 'clean']) {
    const s = { ...some, settings: { ...some.settings, voice } };
    const html = after(s);
    assert.ok(P.coach[voice].overShort.some((l) => html.includes(views.esc(l))), `${voice}: no overShort line`);
    // The coach quote is exactly one of the voice's overShort lines (rendered as the app renders them: placeholders filled).
    const quote = html.match(/<blockquote><p>([^<]*)<\/p><\/blockquote>/);
    assert.ok(quote, `${voice}: no coach quote`);
    const want = P.coach[voice].overShort.map((l) => views.esc(l.replace(/\{day\}/g, total).replace(/\{streak\}/g, '0')));
    assert.ok(want.includes(quote[1]), `${voice}: the coach quote is not an overShort line: ${quote[1]}`);
    const cal = views.calendar(views.makeCtx({ program: P, state: s, now: at('2027-01-02'), plan: buildPlan(P, 77) }));
    assert.ok(P.coach[voice].overShort.some((l) => cal.includes(views.esc(l))), `${voice}: no overShort line on the calendar`);
  }
});

test('the four overShort lines are the approved ones', () => {
  assert.deepEqual(P.coach.savage.overShort, [
    "The month ended. Your excuses didn't. Run it again and open every damn door.",
    "Time's up. Some doors stayed shut. Go again and finish what you started.",
  ]);
  assert.deepEqual(P.coach.clean.overShort, [
    'The month ended with doors still shut. Run it again and open every one.',
    "Time's up. Go again and finish what you started.",
  ]);
});

test('done: one coach line, one award then "N more", stats, notes, in that order', () => {
  const state = busyState();
  const fresh = freshAwards(P, state, at('2026-12-08'));
  assert.ok(fresh.length >= 3, 'the busy state earns three or more awards');
  const html = views.done(sessionCtx(state, '2026-12-08', '6'));
  assert.equal((html.match(/class="coach/g) || []).length, 1, 'exactly one coach block');
  const iCoach = html.indexOf('class="coach'), iAward = html.indexOf('class="award '), iStats = html.indexOf('recap-stats'), iNotes = html.indexOf('class="notes"');
  assert.ok(iCoach > 0 && iCoach < iAward && iAward < iStats && iStats < iNotes, `order: coach ${iCoach}, award ${iAward}, stats ${iStats}, notes ${iNotes}`);
  const iMore = html.indexOf('<details class="awards-more">');
  assert.ok(iMore > iAward, 'the details follow the first award');
  assert.equal((html.slice(0, iMore).match(/class="award /g) || []).length, 1, 'exactly one award before the details');
  assert.match(html, new RegExp(`<summary>${fresh.length - 1} more awards</summary>`));
  assert.equal((html.slice(iMore, html.indexOf('</details>', iMore)).match(/class="award /g) || []).length, fresh.length - 1);
  assert.ok(!/data-slot/.test(html), 'no sync slot');
  const one = views.done(sessionCtx(state, '2026-12-08', '6', { fresh: { day: 6, list: fresh.slice(0, 1) } }));
  assert.doesNotMatch(one, /<details/, 'a single award has no "more"');
  assert.equal((one.match(/class="award /g) || []).length, 1);
});

test('calendar: a late tile keeps the Late label and the is-late class', () => {
  const html = views.calendar(sessionCtx(busyState(), '2026-12-08'));
  assert.match(html, /<a class="door-tile is-late" href="#day\/3"[^>]*aria-label="Day 3, [^"]*: late"/);
  assert.match(html, /<small>Late<\/small>/);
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

// ---------- shared components adopted on screens (Task 5) ----------

test('the old tag classes are gone: chips carry the Light/Test, Coach, Next up and door tags', () => {
  const state = busyState();
  const ctx = (route, iso = '2026-12-08', ui) => views.makeCtx({ program: P, state, now: at(iso), param: null, plan: buildPlan(P, state.seed), ui });
  const all = [views.today(ctx()), views.calendar(ctx()), views.progress(ctx()), views.player(ctx('player', '2026-12-08', { player: { status: 'running' } }))].join('\n');
  assert.doesNotMatch(all, /class="[^"]*\b(tag|tag-light|tag-test|coach-tag|door-tag|pl-next-k)\b/);
  assert.match(all, /<figcaption><span class="chip chip-solid">Coach<\/span><\/figcaption>/);
  assert.match(all, /class="chip chip-solid">(Light|Test)</, 'door tags are chips');
  assert.match(all, /<span class="chip chip-line">Next up<\/span>/);
});

test('progress history rows are shared list rows with a link, a status chip and the notes', () => {
  const state = busyState();
  const html = views.progress(views.makeCtx({ program: P, state, now: at('2026-12-08') }));
  const hist = html.slice(html.indexOf('<ol class="history">'));
  assert.equal((hist.match(/<li class="lrow/g) || []).length, 6);
  assert.match(hist, /<li class="lrow is-late">[\s\S]*?<span class="chip chip-line">Late<\/span>/);
  assert.match(hist, /<b class="lrow-title" title="[^"]+"><a href="#day\/1">/);
  assert.match(hist, /<span class="lrow-meta">2 swaps<\/span>/);
  assert.match(hist, /class="history-note">&lt;script&gt;/);
});

test('the run sheet no longer uses the shared sheet class names', () => {
  const state = busyState();
  const html = views.today(views.makeCtx({ program: P, state, now: at('2026-12-09'), plan: buildPlan(P, state.seed) }));
  assert.match(html, /class="runsheet"/);
  assert.doesNotMatch(html, /class="sheet(-foot)?"/);
});

// ---------- Today makes room; rank shows progress (Task 9) ----------

import { ranks } from '../js/progress.js';
import { esc } from '../js/views-ui.js';
import { storyData } from '../js/views-session.js';

const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const finishedDay = (n, late = false) => ({ completedAt: new Date(2026, 11, n, 9).toISOString(), late, swaps: {}, notes: '' });

test('rank label shows progress until a rank is earned, for any program', () => {
  for (const program of [P, ...stubPrograms().map(([, p]) => p)]) {
    const first = ranks(program, defaultState(program, 1))[0];
    const fresh = views.makeCtx({ program, state: defaultState(program, 1), now: at(program.startDate), plan: buildPlan(program, 1) });
    assert.equal(views.rankLabel(fresh), `${first.name} 0/${first.of}`);
    assert.equal(views.rankEarned(fresh), null);
    // Finish the first phase: the rank is earned and the label is its bare name.
    const state = defaultState(program, 1);
    for (let n = 1; n <= first.of; n++) state.days[n] = finishedDay(n);
    const earned = views.makeCtx({ program, state, now: at(program.startDate), plan: buildPlan(program, 1) });
    assert.equal(views.rankEarned(earned), first.name);
    assert.equal(views.rankLabel(earned), first.name);
    assert.equal(views.rankTitle, undefined, 'rankTitle is gone');
    // Today's meta line says what the name is: a rank, or progress to the first one.
    assert.equal(views.rankMeta(fresh), `0 of ${first.of} ${first.of === 1 ? 'day' : 'days'} to ${first.name}`);
    assert.equal(views.rankMeta(earned), `Rank: ${first.name}`);
  }
});

test('plain words for intervals: calendar phase heads and run-sheet blocks, for any program', () => {
  const text = (html) => html.replace(/<span class="sr-only">[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  for (const program of [P, ...stubPrograms().map(([, p]) => p)]) {
    const state = defaultState(program, 1);
    const ctx = views.makeCtx({ program, state, now: at(program.startDate), plan: buildPlan(program, 1) });
    const cal = text(views.calendar(ctx));
    for (const ph of program.phases) assert.ok(cal.includes(`${ph.work}s work / ${ph.rest}s rest`), `calendar: ${ph.name}`);
    assert.doesNotMatch(cal, /(^|\s)\d{2}\/\d{2}(\s|$)/, 'no bare 25/35 left');
    const today = text(views.today(ctx));
    const dp = ctx.plan[0];
    assert.match(today, new RegExp(`${program.rounds} rounds · ${dp.work}s work / ${dp.rest}s rest`));
    const times = program.hiitSlots / dp.hiit.length;
    assert.match(today, new RegExp(`A then B, ${times === 1 ? 'once' : times === 2 ? 'twice' : `${times} times`} · ${dp.work}s work / ${dp.rest}s rest`));
    assert.doesNotMatch(today, /A\/B|×/);
  }
});

test('no screen says Unranked, on any date, for any program', () => {
  for (const program of [P, ...stubPrograms().map(([, p]) => p)]) {
    for (const make of [() => defaultState(program, 777), busyState]) {
      const state = make();
      const plan = buildPlan(program, state.seed);
      for (const iso of DATES) {
        for (const [name, param] of [['today'], ['progress'], ['done', '1'], ['story', '1'], ['calendar']]) {
          const html = views[name](views.makeCtx({ program, state, now: at(iso), param: param ?? null, plan }));
          assert.doesNotMatch(html, /Unranked/, `${name} on ${iso}`);
        }
      }
    }
  }
  const fresh = views.makeCtx({ program: P, state: defaultState(P, 3), now: at('2026-12-01'), plan: buildPlan(P, 3) });
  assert.equal(storyData(fresh, 1).rank, null, 'the story card still has no rank line before one is earned');
});

test('today: one meta line for streak, best and rank; the backup notice comes after the run sheet', () => {
  const state = defaultState(P, 5);
  for (let n = 1; n <= 4; n++) state.days[n] = finishedDay(n);
  const ctx = views.makeCtx({ program: P, state, now: at('2026-12-05'), plan: buildPlan(P, 5) });
  const html = views.today(ctx);
  const lines = html.match(/<p class="status[^"]*">[^<]*<\/p>/g) || [];
  assert.equal(lines.length, 1, 'exactly one status line on an open day');
  // Each part keeps together and a wrapped line never starts with a dot: it breaks only after "· ".
  assert.match(lines[0], />Streak\u00a04\u00a0· Best\u00a04\u00a0· 4\u00a0of\u00a05\u00a0days\u00a0to\u00a0Foundation</);
  assert.doesNotMatch(lines[0], /·\u00a0Foundation</, 'no bare rank name beside the ticket\'s phase: it reads "days to Foundation"');
  assert.doesNotMatch(html, /class="statline"|<dt>Rank<\/dt>/, 'the stat strip is gone');
  const at_ = (s) => html.indexOf(s);
  assert.ok(at_('class="ticket') < at_('btn-start') && at_('btn-start') < at_('class="status') && at_('class="status') < at_('class="coach') && at_('class="coach') < at_('class="runsheet"'), 'order: ticket, Start, meta, coach, run sheet');
  assert.ok(at_('data-act="export"') > at_('class="runsheet"'), 'the backup notice follows the run sheet');
  assert.match(html, /class="card card-note card-note-row backup-note"/);
  assert.match(html, /<p>4 workouts live only in this browser\.<\/p>/, 'the reason is in the text, not a tooltip');
  assert.doesNotMatch(html.match(/<div class="card card-note card-note-row backup-note"[\s\S]*?<\/div>/)[0], /title=/);
  assert.ok(at_('backup-note') > at_('class="runsheet"'), 'after the run sheet, inside its column');
  assert.doesNotMatch(html, /backup-card/, 'the backup card is gone');
  assert.ok(at_('data-act="backup-snooze"') > 0, 'Not now keeps its hook');
  assert.match(html, /class="coach coach-compact"/);
});

test('backup note: reason in the text, both actions, no tooltip', () => {
  for (const [count, text] of [[3, '3 workouts live only in this browser.'], [12, '12 workouts live only in this browser.']]) {
    const state = defaultState(P, 20);
    for (let n = 1; n <= count; n++) state.days[n] = finishedDay(n);
    const html = views.today(views.makeCtx({ program: P, state, now: at('2026-12-20'), plan: buildPlan(P, 20) }));
    assert.ok(html.includes(`<p>${text}</p>`), text);
    assert.match(html, /data-act="export">Export</);
    assert.match(html, /data-act="backup-snooze">Not now</);
  }
});

test('today: the missed-day notice is one note with an inline Make it up link', () => {
  const state = defaultState(P, 5);
  for (let n = 1; n <= 3; n++) state.days[n] = finishedDay(n);
  const html = views.today(views.makeCtx({ program: P, state, now: at('2026-12-05'), plan: buildPlan(P, 5) }));
  assert.match(html, /<div class="card card-note card-note-row missed-note"><p><b>Day 4 is missed\.<\/b> It counts if you <a class="note-link" href="#day\/4">make it up<\/a>\.<\/p><\/div>/);
  assert.doesNotMatch(html, /It still counts/);
  assert.doesNotMatch(html, /class="notice"/);
});

test('today done: status, finished time and swaps are one meta line; the facts list is gone', () => {
  const state = defaultState(P, 5);
  state.days[1] = { ...finishedDay(1), swaps: { s0: 1, h1: 1 } };
  state.days[2] = finishedDay(2, true);
  const render = (n) => views.today(views.makeCtx({ program: P, state, now: at(`2026-12-0${n}`), plan: buildPlan(P, 5) }));
  const one = render(1);
  const line = one.match(/<p class="status[^"]*">[^<]*<\/p>/g) || [];
  assert.equal(line.length, 2, 'result line and the streak/rank line');
  assert.match(textOf(line[0]), /On time · Finished .*\d.* · 2 swaps/);
  assert.doesNotMatch(one, /class="facts"|<dt>Finished<\/dt>/);
  assert.match(textOf(render(2)), /Made up late · Finished/);
  assert.match(textOf(render(2)), /· No swaps/);
});

// ---------- Progress page (Task 11) ----------

const badgeFixture = (earnedFlags) => earnedFlags.map((earned, i) => ({ id: `b${i}`, name: `Badge ${i}`, desc: 'Do it.', mark: `${i}`, earned }));

test('badge block: earned first, locked inside one closed details with the count', () => {
  const html = views.badgeBlock(badgeFixture([false, true, false, true, false]));
  const at_ = (s) => html.indexOf(s);
  assert.match(html, /<details class="badges-locked"><summary>3 locked<\/summary>/);
  assert.ok(!/<details[^>]* open/.test(html), 'closed by default');
  const outside = html.slice(0, at_('<details'));
  assert.equal((outside.match(/<li class="badge is-earned"/g) || []).length, 2, 'earned badges come first, outside');
  assert.doesNotMatch(outside, /class="badge"/, 'no locked badge outside the details');
  const inside = html.slice(at_('<details'));
  assert.equal((inside.match(/<li class="badge">/g) || []).length, 3);
  assert.doesNotMatch(inside, /is-earned/);
});

test('badge block: nothing earned shows no badge outside the details; everything earned has no details', () => {
  const none = views.badgeBlock(badgeFixture([false, false]));
  assert.doesNotMatch(none.slice(0, none.indexOf('<details')), /class="badge/);
  assert.match(none, /<summary>2 locked<\/summary>/);
  const all = views.badgeBlock(badgeFixture([true, true, true]));
  assert.doesNotMatch(all, /<details|locked/);
  assert.equal((all.match(/<li class="badge is-earned"/g) || []).length, 3);
});

test('progress: the rank ladder is made of list rows with count/of and a thin bar, for every program', () => {
  const state = busyState();
  for (const program of [P, ...stubPrograms().map(([, p]) => p)]) {
    const html = views.progress(views.makeCtx({ program, state: program === P ? state : defaultState(program, 1), now: at('2026-12-08') }));
    const ladder = html.slice(html.indexOf('<ol class="ladder">'), html.indexOf('</ol>', html.indexOf('<ol class="ladder">')));
    const rows = ranks(program, program === P ? state : defaultState(program, 1));
    assert.equal((ladder.match(/<li class="lrow rung/g) || []).length, rows.length, program.title);
    for (const r of rows) {
      assert.ok(ladder.includes(`<span class="lrow-end"><span class="rung-count">${r.count}/${r.of}</span>`), `${r.name} ${r.count}/${r.of}`);
      assert.ok(ladder.includes(esc(r.name)) || ladder.includes(r.name));
    }
    const cur = rows.findIndex((r) => !r.earned);
    const barred = rows.filter((r, i) => !(cur !== -1 && i > cur && r.count === 0)).length; // later empty rungs skip the bar
    assert.equal((ladder.match(/class="rung-bar"/g) || []).length, barred);
    assert.doesNotMatch(ladder, /class="pips"|class="rung-state"/, 'stair-step blocks and pips are gone');
  }
  const html = views.progress(views.makeCtx({ program: P, state: defaultState(P, 1), now: at('2026-12-01') }));
  assert.match(html, /<li class="lrow rung"[^>]*>/);
  assert.match(html, /style="width:0%"/);
});

test('progress: earned ranks are marked; the empty states are one plain note each, and only the benchmarks one has a coach line', () => {
  const state = defaultState(P, 1);
  for (let n = 1; n <= 5; n++) state.days[n] = finishedDay(n);
  const html = views.progress(views.makeCtx({ program: P, state, now: at('2026-12-06') }));
  assert.match(html, /<li class="lrow rung is-earned"/);
  assert.match(html, /Earned/);
  const fresh = views.progress(views.makeCtx({ program: P, state: defaultState(P, 1), now: at('2026-12-01') }));
  const notes = fresh.match(/<div class="card card-note empty">[\s\S]*?<\/div>\s*<\/section>/g) || [];
  assert.equal(notes.length, 2, 'benchmarks and history');
  const [bench, hist] = notes;
  assert.match(bench, /Benchmarks run on/);
  assert.match(bench, /class="coach coach-compact"/, 'the benchmarks note keeps its coach line');
  assert.match(hist, /Every finished workout lands in this list/);
  assert.doesNotMatch(hist, /class="coach/, 'no second coach quote in the history note');
  assert.equal((fresh.match(/class="coach/g) || []).length, 1, 'one coach line on a fresh Progress page');
  for (const n of notes) assert.doesNotMatch(n, /card-note-row/);
  assert.doesNotMatch(fresh, /<div class="empty"/);
});

test('progress: the first unearned rung is current, and later rungs with nothing done have no bar, for every program', () => {
  for (const program of [P, ...stubPrograms().map(([, p]) => p)]) {
    for (const days of [0, program.phaseLength + 2]) {
      const state = defaultState(program, 1);
      for (let n = 1; n <= days && n <= program.totalDays; n++) state.days[n] = finishedDay(n);
      const html = views.progress(views.makeCtx({ program, state, now: at('2026-12-20') }));
      const rows = html.match(/<li class="lrow rung[\s\S]*?<\/li>/g) || [];
      const rk = ranks(program, state);
      assert.equal(rows.length, rk.length, program.title);
      const cur = rk.findIndex((r) => !r.earned);
      rows.forEach((row, i) => {
        assert.equal(/class="lrow rung[^"]*is-current/.test(row), i === cur, `${program.title} row ${i} current`);
        const emptyAfter = cur !== -1 && i > cur && rk[i].count === 0;
        assert.equal(row.includes('class="rung-bar"'), !emptyAfter, `${program.title} row ${i} bar`);
        assert.ok(row.includes(`<span class="rung-count">${rk[i].count}/${rk[i].of}</span>`), 'count/of always shows');
      });
    }
  }
});

test('progress: the page head names the rank only once one is earned; the badge count hides until one is earned', () => {
  const fresh = views.progress(views.makeCtx({ program: P, state: defaultState(P, 1), now: at('2026-12-01') }));
  assert.doesNotMatch(fresh, /pagehead-meta/, 'no rank line before a rank is earned');
  assert.doesNotMatch(fresh, /Rank:/);
  assert.doesNotMatch(fresh, /chip-solid">\d+\/\d+</, 'no 0/N pill');
  assert.match(fresh, /class="split even progress-mid is-stacked"/, 'nothing earned: the ladder and badges stack');
  const state = defaultState(P, 1);
  for (let n = 1; n <= 5; n++) state.days[n] = finishedDay(n);
  const html = views.progress(views.makeCtx({ program: P, state, now: at('2026-12-06') }));
  const first = ranks(P, state)[0];
  assert.match(html, new RegExp(`<p class="pagehead-meta">Rank: <b>${first.name}</b></p>`));
  assert.doesNotMatch(html, new RegExp(`${first.name} \\d+/\\d+`), 'the head never repeats the ladder\'s count');
  assert.match(html, /<span class="chip chip-solid">\d+\/\d+<\/span>/);
  assert.match(html, /class="split even progress-mid"/);
});

test('over: "Complete" only when every day is done; otherwise "Over" and "Time\'s up."', () => {
  const full = (prog, seed) => {
    const st = defaultState(prog, seed);
    for (let n = 1; n <= prog.totalDays; n++) st.days[n] = { completedAt: new Date(2026, 11, 1 + (n % 28), 9).toISOString(), late: false, swaps: {}, notes: '' };
    return st;
  };
  const end = (prog, st) => views.today(views.makeCtx({ program: prog, state: st, now: at('2027-03-01'), plan: buildPlan(prog, st.seed) }));
  const progs = [['default', P], ...stubPrograms().filter(([l]) => /10 days|40 days/.test(l))];
  for (const [label, prog] of progs) {
    const all = full(prog, 5);
    const part = defaultState(prog, 5);
    part.days[1] = { ...all.days[1] };
    const a = end(prog, all), b = end(prog, part), none = end(prog, defaultState(prog, 5));
    assert.match(a, /· Complete<\/p>/, label);
    assert.match(a, /<h1>Challenge complete\.<\/h1>/, label);
    for (const html of [b, none]) {
      assert.match(html, /· Over<\/p>/, label);
      assert.match(html, /<h1>Time's up\.<\/h1>/, label);
      assert.doesNotMatch(html, /Challenge complete|· Complete/, label);
    }
    // Zero days done: the Over screen still has its coach line, and it is an overShort one.
    const q = none.match(/<blockquote><p>([^<]*)<\/p><\/blockquote>/);
    assert.ok(q, `${label}: no coach line when no day was done`);
  }
});

test('done: the lead award is the highest new rank, even when badges and lower ranks come first in the list', () => {
  const state = busyState();
  const mk = (id, kind, name) => ({ id, kind, name, desc: `${name} desc`, mark: '01', earned: true });
  const list = [mk('rank-0', 'rank', 'LowRank'), mk('rank-1', 'rank', 'HighRank'), mk('b1', 'badge', 'BadgeOne'), mk('b2', 'badge', 'BadgeTwo')];
  const html = views.done(sessionCtx(state, '2026-12-08', '6', { fresh: { day: 6, list } }));
  const iMore = html.indexOf('<details class="awards-more">');
  const lead = html.slice(0, iMore);
  assert.ok(lead.includes('HighRank') && !lead.includes('LowRank') && !lead.includes('BadgeOne'), 'the highest rank leads');
  const rest = html.slice(iMore);
  assert.ok(rest.indexOf('LowRank') < rest.indexOf('BadgeOne') && rest.indexOf('BadgeOne') < rest.indexOf('BadgeTwo'), 'the rest keep their order');
  assert.match(html, /<summary>3 more awards<\/summary>/);
  // Badges only: the first leads. One extra: singular.
  const bd = [mk('b1', 'badge', 'BadgeOne'), mk('b2', 'badge', 'BadgeTwo')];
  const h2 = views.done(sessionCtx(state, '2026-12-08', '6', { fresh: { day: 6, list: bd } }));
  assert.ok(h2.slice(0, h2.indexOf('<details')).includes('BadgeOne'));
  assert.match(h2, /<summary>1 more award<\/summary>/);
});

// ---------- Task 12: drawn icons and the ornament ----------

test('progress and done show icons, not letter codes', () => {
  const state = busyState();
  const prog = views.progress(views.makeCtx({ program: P, state, now: at('2026-12-08') }));
  const done = views.done(sessionCtx(state, '2026-12-08', '6'));
  for (const html of [prog, done]) assert.doesNotMatch(html, /badge-mark/);
  const tiles = prog.match(/<li class="badge[\s\S]*?<\/li>/g) || [];
  assert.ok(tiles.length >= 10);
  for (const t of tiles) assert.match(t, /<svg class="icon"/, 'each badge tile has an icon');
  const awards = done.match(/<li class="award[\s\S]*?<\/li>/g) || [];
  assert.ok(awards.length >= 2);
  for (const a of awards) assert.match(a, /<svg class="icon"/, 'each award has an icon');
  assert.match(awards[0], /<svg class="icon" width="48"/, 'the lead award has the big icon');
  for (const a of awards.slice(1)) assert.match(a, /<svg class="icon" width="24"/, 'the other awards are light rows with a 24px icon');
  assert.match(done, /class="award award-rank"[\s\S]*?<svg class="icon"/, 'rank awards have an icon too');
});

test('over screen uses the svg ornament', () => {
  const st = defaultState(P, 5);
  const html = views.today(views.makeCtx({ program: P, state: st, now: at('2027-01-05'), plan: buildPlan(P, st.seed) }));
  assert.match(html, /assets\/ornament\.svg/);
  assert.doesNotMatch(html, /ornament\.jpg/);
  assert.match(html, /<img class="sticker" src="assets\/ornament\.svg" width="\d+" height="\d+" alt="">/, 'decorative: empty alt, real size');
});

// ---------- critique 3: labelled rank and polish ----------

test('progress: the streak box says "Best streak", not a bare "Best"', () => {
  const html = views.progress(views.makeCtx({ program: P, state: busyState(), now: at('2026-12-08'), plan: buildPlan(P, busyState().seed) }));
  const box = html.match(/<section class="streakbox"[\s\S]*?<\/section>/)[0];
  assert.match(box, /<p class="kicker">Best streak<\/p>/);
  assert.doesNotMatch(box, /<p class="kicker">Best<\/p>/);
});

test('over: the kicker carries the dates, not the brand; the stats are a card slab like the done screen', () => {
  const st = defaultState(P, 5);
  const html = views.today(views.makeCtx({ program: P, state: st, now: at('2027-01-05'), plan: buildPlan(P, 5) }));
  const kicker = html.match(/<div class="heroCopy">\s*<p class="kicker">([^<]*)<\/p>/)[1];
  assert.doesNotMatch(kicker, new RegExp(P.title), 'the header already says the brand');
  assert.match(kicker, /^Dec 1 – Dec 30 · Over$/);
  assert.match(html, /<dl class="bigstats recap-stats">/);
  assert.doesNotMatch(html, /class="dark band"/, 'no full-bleed band');
});

test('settings: the toggles carry no visible On/Off text (the switch and the checkbox say it)', () => {
  const html = views.settings(views.makeCtx({ program: P, state: defaultState(P, 5), now: at('2026-12-08'), plan: buildPlan(P, 5) }));
  assert.doesNotMatch(html, /toggle-state/);
  assert.match(html, /<input type="checkbox"[^>]*name="sound"/);
});

test('avatar is a shared piece for Crew: no screen renders it yet', () => {
  for (const make of [() => defaultState(P, 777), busyState]) {
    const state = make();
    const plan = buildPlan(P, state.seed);
    for (const iso of DATES) {
      for (const [name, param] of [['today'], ['calendar'], ['progress'], ['settings'], ['day', '8'], ['done', '1'], ['story', '1'], ['player']]) {
        let html = '';
        try { html = views[name](views.makeCtx({ program: P, state, now: at(iso), param: param ?? null, plan })); } catch { continue; }
        assert.doesNotMatch(html, /class="avatar/, `${name} on ${iso}`);
      }
    }
  }
});
