import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import {
  toISODate, startDateOf, dateOfDay, dayNumber, dayStatus, completeDay,
  streak, ranks, totals, badges, benchmarkDeltas,
} from '../js/progress.js';
import { defaultState } from '../js/store.js';
import { buildPlan, buildTimeline, daySeconds } from '../js/plan.js';
import { stubPrograms } from './fork-stubs.js';

const P = PROGRAM;
const S = '2026-12-01';
const at = (m, d, h = 12, min = 0) => new Date(2026, m - 1, d, h, min);
const fresh = () => defaultState(P, 1);
const rec = (late = false, swaps = {}, iso = '2026-12-01T12:00:00.000Z') => ({ completedAt: iso, late, swaps, notes: '' });
const withDays = (nums, over = {}) => {
  const s = fresh();
  for (const n of nums) s.days[n] = rec(false);
  return { ...s, ...over };
};
const badge = (s, id, now = at(12, 31)) => badges(P, s, now).find((b) => b.id === id).earned;

test('toISODate uses local parts', () => {
  assert.equal(toISODate(new Date(2026, 11, 1, 23, 59)), '2026-12-01');
  assert.equal(toISODate(new Date(2026, 11, 2, 0, 1)), '2026-12-02');
});

test('dayNumber and dateOfDay', () => {
  assert.equal(dayNumber(S, at(11, 28)), -2);
  assert.equal(dayNumber(S, at(12, 1)), 1);
  assert.equal(dayNumber(S, at(12, 30)), 30);
  assert.equal(dayNumber(S, at(12, 31)), 31);
  assert.equal(dayNumber(S, at(12, 1, 23, 59)), 1);
  assert.equal(dayNumber(S, at(12, 2, 0, 1)), 2);
  assert.equal(dateOfDay(S, 1), '2026-12-01');
  assert.equal(dateOfDay(S, 30), '2026-12-30');
  assert.equal(dateOfDay('2026-03-01', 30), '2026-03-30');
  assert.equal(dateOfDay('2026-12-20', 15), '2027-01-03');
});

test('dayNumber is DST-safe across a spring change', () => {
  assert.equal(dayNumber('2026-03-01', new Date(2026, 2, 31, 12)), 31);
});

test('startDateOf prefers state override', () => {
  assert.equal(startDateOf(P, fresh()), S);
  assert.equal(startDateOf(P, { ...fresh(), startDate: '2027-01-05' }), '2027-01-05');
});

test('dayStatus covers all statuses', () => {
  const s = fresh();
  s.days[1] = rec(false);
  s.days[2] = rec(true);
  const now = at(12, 5);
  assert.equal(dayStatus(P, s, 1, now), 'done');
  assert.equal(dayStatus(P, s, 2, now), 'late');
  assert.equal(dayStatus(P, s, 3, now), 'missed');
  assert.equal(dayStatus(P, s, 5, now), 'today');
  assert.equal(dayStatus(P, s, 6, now), 'locked');
  assert.equal(dayStatus(P, s, 0, now), 'locked');
  assert.equal(dayStatus(P, s, 31, at(12, 31)), 'locked');
  assert.equal(dayStatus(P, s, 1, at(11, 28)), 'done');
});

test('completeDay on the day itself is not late even after midnight', () => {
  const s = { ...fresh(), pendingSwaps: { 3: { s1: 1 }, 4: { h0: 1 } },
    session: { day: 3, index: 2, remaining: 10, startedOn: '2026-12-03', practice: false } };
  const now = at(12, 4, 0, 20);
  const next = completeDay(P, s, 3, now, '2026-12-03');
  assert.equal(next.days[3].late, false);
  assert.equal(next.days[3].completedAt, now.toISOString());
  assert.deepEqual(next.days[3].swaps, { s1: 1 });
  assert.equal(next.days[3].notes, '');
  assert.equal(next.session, null);
  assert.deepEqual(next.pendingSwaps, { 4: { h0: 1 } });
  assert.deepEqual(s.pendingSwaps[3], { s1: 1 }); // input untouched
  assert.equal(s.days[3], undefined);
});

test('completeDay later start is late; default startedOn is today', () => {
  assert.equal(completeDay(P, fresh(), 3, at(12, 5), '2026-12-05').days[3].late, true);
  assert.equal(completeDay(P, fresh(), 3, at(12, 5)).days[3].late, true);
  assert.equal(completeDay(P, fresh(), 3, at(12, 3)).days[3].late, false);
  assert.deepEqual(completeDay(P, fresh(), 3, at(12, 3)).days[3].swaps, {});
});

test('completeDay on an already completed day keeps the record', () => {
  const s = withDays([2]);
  assert.equal(completeDay(P, s, 2, at(12, 9), '2026-12-09').days[2], s.days[2]);
});

test('completeDay on an already completed day still clears the session', () => {
  const s = { ...withDays([2]), session: { day: 2, index: 0, remaining: null, startedOn: '2026-12-02', practice: false } };
  const next = completeDay(P, s, 2, at(12, 2), '2026-12-02');
  assert.equal(next.session, null);
  assert.equal(next.days[2], s.days[2]);
  assert.notEqual(next, s);
});

test('light-discipline is not offered with no light days', () => {
  assert.equal(badge(withDays([6, 12, 18, 24]), 'light-discipline'), true);
  assert.equal(badges({ ...P, lightDays: [] }, withDays([6]), at(12, 31)).find((b) => b.id === 'light-discipline'), undefined);
});

test('changing startDate keeps stored late flags and does not throw', () => {
  const s = completeDay(P, fresh(), 1, at(12, 3), '2026-12-03');
  assert.equal(s.days[1].late, true);
  const moved = { ...s, startDate: '2027-02-01' };
  assert.doesNotThrow(() => { for (let n = 0; n <= 31; n++) dayStatus(P, moved, n, at(12, 3)); });
  assert.equal(dayStatus(P, moved, 1, at(12, 3)), 'late');
  assert.equal(dayStatus(P, moved, 2, at(12, 3)), 'locked');
});

test('streak: today open continues from yesterday', () => {
  assert.deepEqual(streak(P, withDays([1, 2, 3]), at(12, 4)), { current: 3, best: 3 });
});

test('streak: today done is included', () => {
  assert.equal(streak(P, withDays([1, 2, 3, 4]), at(12, 4)).current, 4);
});

test('streak: a missed yesterday resets to 0', () => {
  assert.deepEqual(streak(P, withDays([1, 2, 3]), at(12, 5)), { current: 0, best: 3 });
});

test('streak: late completions do not extend', () => {
  const s = withDays([1, 2, 4]);
  s.days[3] = rec(true);
  assert.deepEqual(streak(P, s, at(12, 5)), { current: 1, best: 2 });
});

test('streak: best is the longest run; before start is 0; after end counts run ending day 30', () => {
  const s = withDays([1, 2, 5, 6, 7, 8]);
  assert.equal(streak(P, s, at(12, 10)).best, 4);
  assert.equal(streak(P, withDays([1]), at(11, 28)).current, 0);
  const all = withDays(Array.from({ length: 30 }, (_, i) => i + 1));
  assert.equal(streak(P, all, at(12, 31)).current, 30);
  assert.equal(streak(P, withDays([1, 2]), at(12, 31)).current, 0);
});

test('ranks count completed days per phase', () => {
  const s = withDays([1, 2, 3, 4, 5, 6, 7]);
  s.days[7].late = true;
  const r = ranks(P, s);
  assert.equal(r.length, 6);
  assert.deepEqual(r[0], { index: 0, name: 'Foundation', earned: true, count: 5, of: 5 });
  assert.deepEqual(r[1], { index: 1, name: 'Activation', earned: false, count: 2, of: 5 });
  assert.equal(r[5].count, 0);
});

test('totals', () => {
  assert.deepEqual(totals(P, fresh()), { workouts: 0, minutes: 0, strength: 0, cardio: 0, mobility: 0, goal: 600 });
  assert.deepEqual(totals(P, withDays([1, 2, 3])), { workouts: 3, minutes: 60, strength: 30, cardio: 12, mobility: 12, goal: 600 });
});

test('badges: first-door, halfway, ten-hours, finisher', () => {
  assert.equal(badge(fresh(), 'first-door'), false);
  assert.equal(badge(withDays([4]), 'first-door'), true);
  const n = (k) => Array.from({ length: k }, (_, i) => i + 1);
  assert.equal(badge(withDays(n(14)), 'halfway'), false);
  assert.equal(badge(withDays(n(15)), 'halfway'), true);
  assert.equal(badge(withDays(n(29)), 'ten-hours'), false);
  assert.equal(badge(withDays(n(30)), 'ten-hours'), true);
  assert.equal(badge(withDays(n(29)), 'finisher'), false);
  assert.equal(badge(withDays([30]), 'finisher'), true);
});

test('badges: streak thresholds', () => {
  const n = (k) => Array.from({ length: k }, (_, i) => i + 1);
  assert.equal(badge(withDays(n(2)), 'streak-3'), false);
  assert.equal(badge(withDays(n(3)), 'streak-3'), true);
  assert.equal(badge(withDays(n(6)), 'streak-7'), false);
  assert.equal(badge(withDays(n(7)), 'streak-7'), true);
  assert.equal(badge(withDays(n(13)), 'streak-14'), false);
  assert.equal(badge(withDays(n(14)), 'streak-14'), true);
  assert.equal(badge(withDays(n(29)), 'streak-30'), false);
  assert.equal(badge(withDays(n(30)), 'streak-30'), true);
});

test('badges: no-swap-5', () => {
  const s = withDays([1, 2, 3, 4]);
  s.days[5] = rec(false, { s0: 1 });
  assert.equal(badge(s, 'no-swap-5'), false);
  s.days[6] = rec(false, {});
  assert.equal(badge(s, 'no-swap-5'), true);
});

test('badges: early-bird uses local hour', () => {
  const s = fresh();
  s.days[1] = { ...rec(), completedAt: new Date(2026, 11, 1, 8, 0).toISOString() };
  assert.equal(badge(s, 'early-bird'), false);
  s.days[3] = { ...rec(), completedAt: new Date(2026, 11, 3, 0, 10).toISOString() };
  assert.equal(badge(s, 'early-bird'), false, 'ten past midnight is a late night, not an early bird');
  s.days[4] = { ...rec(), completedAt: new Date(2026, 11, 4, 3, 59).toISOString() };
  assert.equal(badge(s, 'early-bird'), false);
  s.days[5] = { ...rec(), completedAt: new Date(2026, 11, 5, 4, 0).toISOString() };
  assert.equal(badge(s, 'early-bird'), true);
  delete s.days[5];
  s.days[2] = { ...rec(), completedAt: new Date(2026, 11, 2, 7, 59).toISOString() };
  assert.equal(badge(s, 'early-bird'), true);
});

test('badges: comeback', () => {
  assert.equal(badge(withDays([1, 2]), 'comeback'), false);
  const s = withDays([1]);
  s.days[2] = rec(true);
  assert.equal(badge(s, 'comeback'), true);
});

test('badges: light-discipline', () => {
  assert.equal(badge(withDays([6, 12, 18]), 'light-discipline'), false);
  assert.equal(badge(withDays([6, 12, 18, 24]), 'light-discipline'), true);
});

test('badges: benchmark-beaten needs two days and an improvement', () => {
  const s = fresh();
  s.benchmarks = { 1: { pushups: 10 } };
  assert.equal(badge(s, 'benchmark-beaten'), false);
  s.benchmarks = { 1: { pushups: 10 }, 15: { pushups: 10 } };
  assert.equal(badge(s, 'benchmark-beaten'), false);
  s.benchmarks = { 1: { pushups: 10 }, 15: { pushups: 12 } };
  assert.equal(badge(s, 'benchmark-beaten'), true);
});

test('badges returns the 13 documented ids with name and desc', () => {
  const b = badges(P, fresh(), at(12, 1));
  assert.equal(b.length, 13);
  assert.ok(b.every((x) => x.id && x.name && x.desc && x.earned === false));
});

test('benchmarkDeltas', () => {
  const s = fresh();
  const none = benchmarkDeltas(P, s);
  assert.equal(none.length, P.benchmarks.length);
  assert.deepEqual([none[0].first, none[0].latest, none[0].delta], [null, null, null]);
  const id = P.benchmarks[0].id;
  s.benchmarks = { 1: { [id]: 10 } };
  let row = benchmarkDeltas(P, s)[0];
  assert.deepEqual([row.first, row.latest, row.delta], [10, 10, null]);
  s.benchmarks = { 30: { [id]: 25 }, 1: { [id]: 10 }, 15: { [id]: 18 } };
  row = benchmarkDeltas(P, s)[0];
  assert.deepEqual([row.first, row.latest, row.delta], [10, 25, 15]);
  assert.equal(row.name, P.benchmarks[0].name);
  assert.equal(row.unit, P.benchmarks[0].unit);
});

test('dateChangeNeedsConfirm: only once a day is finished or a real workout is under way', async () => {
  const { dateChangeNeedsConfirm } = await import('../js/progress.js');
  assert.equal(dateChangeNeedsConfirm(P, fresh()), false);
  assert.equal(dateChangeNeedsConfirm(P, withDays([2])), true);
  const started = { ...fresh(), session: { day: 2, index: 3, remaining: 5, startedOn: '2026-12-02', practice: false } };
  assert.equal(dateChangeNeedsConfirm(P, started), true);
  const opened = { ...fresh(), session: { day: 2, index: 0, remaining: null, startedOn: '2026-12-02', practice: false } };
  assert.equal(dateChangeNeedsConfirm(P, opened), false, 'a session never started is not worth asking about');
  assert.equal(dateChangeNeedsConfirm(P, withDays([40])), false, 'out-of-range days do not count');
});

test('daySeconds matches the timeline of every day, block by block', () => {
  const plan = buildPlan(P, 5);
  for (const d of plan) {
    const tl = buildTimeline(P, d);
    const by = (b) => tl.filter((x) => x.block === b).reduce((a, x) => a + x.seconds, 0);
    const s = daySeconds(P, d.day);
    assert.deepEqual(s, { warmup: by('warmup'), strength: by('strength'), hiit: by('hiit'), mobility: by('mobility'), total: 1200 });
  }
});

test('totals come from the program timeline, not fixed numbers', () => {
  const longer = { ...P, rounds: 3 };
  const t = totals(longer, withDays([1]));
  assert.equal(t.minutes, 25, 'three rounds of five 60 s strength slots add five minutes');
  assert.equal(t.strength, 15);
  assert.equal(t.goal, 750);
  const ten = { ...P, totalDays: 10, phases: P.phases.slice(0, 2) };
  assert.equal(totals(ten, fresh()).goal, 200);
  assert.equal(totals(ten, withDays([1, 2, 25])).workouts, 2, 'days beyond the program are not counted');
});

test('fork stubs: progress functions never throw and badges stay earnable', () => {
  for (const [label, prog] of stubPrograms()) {
    const all = Array.from({ length: prog.totalDays }, (_, i) => i + 1);
    const s = withDays(all);
    s.benchmarks = { 1: { pushups: 1 }, [prog.totalDays]: { pushups: 5 } };
    const end = new Date(2026, 11, prog.totalDays + 1, 12);
    assert.doesNotThrow(() => { for (let n = 0; n <= prog.totalDays + 1; n++) dayStatus(prog, s, n, end); }, label);
    const r = ranks(prog, s);
    assert.ok(r.length >= 1 && r.every((x) => x.of > 0 && x.earned), `${label}: every rank earnable`);
    assert.equal(r.reduce((a, x) => a + x.of, 0), prog.totalDays, `${label}: every day sits in one rank`);
    const t = totals(prog, s);
    assert.equal(t.workouts, prog.totalDays);
    assert.equal(t.minutes, t.goal);
    const b = badges(prog, s, end);
    for (const x of b) {
      assert.ok(x.id && x.name && x.desc && x.mark, `${label}: ${x.id}`);
      assert.doesNotMatch(`${x.name} ${x.desc}`, /undefined|NaN/);
      if (!['early-bird', 'comeback'].includes(x.id)) assert.equal(x.earned, true, `${label}: ${x.id} earned by doing every day`);
    }
    assert.equal(b.some((x) => x.id === 'light-discipline'), prog.lightDays.length > 0, label);
  }
});

test('badge names and marks follow the program length', () => {
  const ten = { ...P, totalDays: 10, phases: P.phases.slice(0, 2), lightDays: [6] };
  const b = Object.fromEntries(badges(ten, fresh(), at(12, 1)).map((x) => [x.id, x]));
  assert.equal(b['streak-14'], undefined, 'no 14-day streak in a 10-day program');
  assert.match(b['streak-30'].desc, /10-day/);
  assert.equal(b['streak-30'].mark, '10');
  assert.match(b.halfway.desc, /5 workouts/);
  assert.match(b['light-discipline'].desc, /the light day/);
  const full = Object.fromEntries(badges(P, fresh(), at(12, 1)).map((x) => [x.id, x]));
  assert.equal(full['ten-hours'].name, 'Ten hours');
  assert.equal(full['ten-hours'].mark, '10H');
  assert.equal(full.finisher.mark, '30');
  assert.match(full['light-discipline'].desc, /all four light days/);
});

test('countWord spells small numbers and keeps big ones as digits', async () => {
  const { countWord } = await import('../js/progress.js');
  assert.equal(countWord(30), 'thirty');
  assert.equal(countWord(5), 'five');
  assert.equal(countWord(21), 'twenty-one');
  assert.equal(countWord(100), '100');
});
