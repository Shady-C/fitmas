import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import { defaultState } from '../js/store.js';
import { crewStats, rankCrew, coachRow, canNudge } from '../js/crew.js';

const P = PROGRAM; // startDate 2026-12-01, 30 days
const TZ = 'Europe/Berlin';
const at = (m, d, h = 12, min = 0) => new Date(2026, m - 1, d, h, min);
const rec = (late = false, iso = '2026-12-01T12:00:00.000Z') => ({ completedAt: iso, late, swaps: {}, notes: '' });
const withDays = (onTime, late = [], over = {}) => {
  const s = defaultState(P, 1);
  for (const n of onTime) s.days[n] = rec(false);
  for (const n of late) s.days[n] = rec(true);
  return { ...s, ...over };
};
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test('crewStats: fresh state on Day 1 is not_started', () => {
  const s = crewStats(P, defaultState(P, 1), at(12, 1), TZ);
  assert.deepEqual(s, {
    current_streak: 0, best_streak: 0, lifetime_best: 0, days_done: 0, total_days: 30,
    finished: false, last_on_time_date: null, today_date: '2026-12-01',
    today_status: 'not_started', today_at: null, tz: TZ,
  });
});

test('crewStats: mid-run, today not trained yet', () => {
  const s = crewStats(P, withDays([1, 2, 3, 4], [6]), at(12, 6, 9), TZ);
  // today (Day 6) done but flagged late: it counts as done, not toward the streak
  assert.equal(s.days_done, 5);
  assert.equal(s.today_status, 'done');
  const t = crewStats(P, withDays([1, 2, 3, 4, 5]), at(12, 6, 9), TZ);
  assert.equal(t.current_streak, 5);
  assert.equal(t.best_streak, 5);
  assert.equal(t.days_done, 5);
  assert.equal(t.today_date, '2026-12-06');
  assert.equal(t.last_on_time_date, '2026-12-05');
  assert.equal(t.today_status, 'not_yet');
  assert.equal(t.today_at, null);
  assert.equal(t.finished, false);
});

test('crewStats: today done carries its completion time', () => {
  const s = withDays([1, 2]);
  s.days[3] = rec(false, '2026-12-03T07:15:00.000Z');
  const t = crewStats(P, s, at(12, 3, 20), TZ);
  assert.equal(t.today_status, 'done');
  assert.equal(t.today_at, '2026-12-03T07:15:00.000Z');
  assert.equal(t.current_streak, 3);
  assert.equal(t.last_on_time_date, '2026-12-03');
});

test('crewStats: last_on_time_date is the latest on-time day, even when the streak is broken', () => {
  const t = crewStats(P, withDays([1, 2], [5]), at(12, 6), TZ);
  assert.equal(t.current_streak, 0);
  assert.equal(t.last_on_time_date, '2026-12-02');
});

test('crewStats: a started session for today is in_progress', () => {
  const now = at(12, 4, 18, 30);
  const s = withDays([1, 2, 3], [], { session: { day: 4, index: 3, remaining: 20, startedOn: '2026-12-04', practice: false } });
  const t = crewStats(P, s, now, TZ);
  assert.equal(t.today_status, 'in_progress');
  assert.equal(t.today_at, now.toISOString());
  // first ever session, nothing completed yet
  const f = crewStats(P, { ...defaultState(P, 1), session: { day: 1, index: 1, remaining: null, startedOn: '2026-12-01', practice: false } }, at(12, 1), TZ);
  assert.equal(f.today_status, 'in_progress');
  // a practice run or an unstarted session does not count
  const p = crewStats(P, { ...defaultState(P, 1), session: { day: 1, index: 0, remaining: null, startedOn: '2026-12-01', practice: false } }, at(12, 1), TZ);
  assert.equal(p.today_status, 'not_started');
});

test('crewStats: before Day 1 is not_started with no dates', () => {
  const t = crewStats(P, defaultState(P, 1), at(11, 28), TZ);
  assert.equal(t.today_status, 'not_started');
  assert.equal(t.current_streak, 0);
  assert.equal(t.last_on_time_date, null);
  assert.equal(t.today_date, '2026-11-28');
});

test('crewStats: finished counts late days, keeps the streak after the run', () => {
  const s = withDays(range(1, 27), [28, 29, 30]);
  const t = crewStats(P, s, at(12, 30, 20), TZ);
  assert.equal(t.finished, true);
  assert.equal(t.days_done, 30);
  assert.equal(t.total_days, 30);
  const all = withDays(range(1, 30));
  const after = crewStats(P, all, new Date(2027, 0, 20), TZ);
  assert.equal(after.finished, true);
  assert.equal(after.current_streak, 30);
  assert.equal(after.best_streak, 30);
  assert.equal(after.last_on_time_date, '2026-12-30');
  assert.equal(after.today_status, 'done');
  const missing = crewStats(P, withDays(range(1, 29)), new Date(2027, 0, 2), TZ);
  assert.equal(missing.finished, false);
});

test('crewStats: lifetime best survives a reset', () => {
  const s = withDays([1, 2], [], { lifetimeBest: 12 });
  const t = crewStats(P, s, at(12, 3), TZ);
  assert.equal(t.best_streak, 2);
  assert.equal(t.lifetime_best, 12);
  const u = crewStats(P, withDays(range(1, 5), [], { lifetimeBest: 3 }), at(12, 6), TZ);
  assert.equal(u.lifetime_best, 5);
});

const row = (name, over = {}) => ({ display_name: name, current_streak: 0, days_done: 0, finished: false, ...over });

test('rankCrew: finished above a longer streak', () => {
  const out = rankCrew([row('A', { current_streak: 20, days_done: 20 }), row('B', { finished: true, current_streak: 3, days_done: 30 })]);
  assert.deepEqual(out.map((r) => r.display_name), ['B', 'A']);
});

test('rankCrew: days_done breaks a streak tie', () => {
  const out = rankCrew([row('A', { current_streak: 4, days_done: 5 }), row('B', { current_streak: 4, days_done: 9 })]);
  assert.deepEqual(out.map((r) => r.display_name), ['B', 'A']);
});

test('rankCrew: names break the rest', () => {
  const out = rankCrew([row('zoe'), row('Émile'), row('adam')]);
  assert.deepEqual(out.map((r) => r.display_name), ['adam', 'Émile', 'zoe']);
});

test('rankCrew: ranks are 1-based, medals only for the top 3, input untouched', () => {
  const input = [row('A', { current_streak: 1 }), row('B', { current_streak: 5 }), row('C', { current_streak: 3 }), row('D', { current_streak: 2 }), row('E')];
  const copy = structuredClone(input);
  const out = rankCrew(input);
  assert.deepEqual(out.map((r) => [r.display_name, r.rank, r.medal]), [
    ['B', 1, 'gold'], ['C', 2, 'silver'], ['D', 3, 'bronze'], ['A', 4, null], ['E', 5, null],
  ]);
  assert.deepEqual(input, copy);
  assert.deepEqual(rankCrew([]), []);
});

test('coachRow: day number, 0 before Day 1, totalDays after the run', () => {
  const s = defaultState(P, 1);
  const mid = coachRow(P, s, at(12, 7));
  assert.equal(mid.display_name, 'The Coach');
  assert.equal(mid.current_streak, 7);
  assert.equal(mid.today_status, 'done');
  assert.equal(mid.is_coach, true);
  assert.equal(mid.is_self, false);
  assert.equal(mid.user_id, null);
  assert.equal(mid.finished, false);
  assert.equal(mid.total_days, 30);
  assert.equal(coachRow(P, s, at(11, 20)).current_streak, 0);
  assert.equal(coachRow(P, s, new Date(2027, 1, 1)).current_streak, 30);
  // follows the user's own Day 1
  assert.equal(coachRow(P, { ...s, startDate: '2026-12-05' }, at(12, 7)).current_streak, 3);
});

test('canNudge: only a friend who has not trained today and was not nudged', () => {
  const f = { user_id: 'u2', display_name: 'Sam', today_status: 'not_yet', is_self: false };
  assert.equal(canNudge(f, new Set()), true);
  assert.equal(canNudge(f, new Set(['u2'])), false);
  assert.equal(canNudge({ ...f, finished: true }, new Set()), false); // board decays a finished 'done' to not_yet
  assert.equal(canNudge({ ...f, is_self: true }, new Set()), false);
  assert.equal(canNudge({ ...f, user_id: null, is_coach: true }, new Set()), false);
  for (const st of ['done', 'in_progress', 'not_started']) assert.equal(canNudge({ ...f, today_status: st }, new Set()), false);
  assert.equal(canNudge(f, undefined), true);
});
