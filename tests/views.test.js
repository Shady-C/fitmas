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
  assert.match(render('2027-01-02'), /That's a wrap/);
});

test('pending swaps show as used on the run sheet', () => {
  const state = busyState();
  const plan = buildPlan(P, state.seed);
  const html = views.today(views.makeCtx({ program: P, state, now: at('2026-12-08'), plan }));
  assert.equal((html.match(/aria-disabled="true"/g) || []).length, 2);
  assert.equal((html.match(/data-act="swap"/g) || []).length, 7);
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
