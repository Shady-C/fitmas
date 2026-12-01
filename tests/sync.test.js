import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import { defaultState } from '../js/store.js';
import { completedDays } from '../js/progress.js';
import { ownerCheck, firstMerge, syncOnce, SyncConflict } from '../js/sync.js';

const P = PROGRAM;
const rec = (completedAt, notes = '') => ({ completedAt, late: false, swaps: {}, notes });
const T = (d, h = 8) => `2026-12-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`;
const withDays = (seed, nums, over = {}) => {
  const days = {};
  for (const n of nums) days[n] = rec(T(n + 1));
  return { ...defaultState(P, seed), days, ...over };
};
const clone = (s) => JSON.parse(JSON.stringify(s));

// ---------- ownerCheck ----------

test('ownerCheck: same account', () => {
  assert.equal(ownerCheck({ ...defaultState(P, 1), cloudOwner: 'u1' }, 'u1'), 'same');
});

test('ownerCheck: progress never synced is unowned', () => {
  assert.equal(ownerCheck(defaultState(P, 1), 'u1'), 'unowned');
});

test('ownerCheck: another account', () => {
  assert.equal(ownerCheck({ ...defaultState(P, 1), cloudOwner: 'u2' }, 'u1'), 'other');
});

// ---------- firstMerge ----------

test('firstMerge with no server copy keeps local', () => {
  const local = withDays(1, [1, 2], { startDate: '2026-12-02' });
  assert.deepEqual(firstMerge(P, local, null), local);
});

test('firstMerge keeps the seed of the copy with more days', () => {
  const local = withDays(1, [1, 2, 3], { startDate: '2026-12-01', updatedAt: T(5) });
  const server = withDays(2, [4, 5, 6, 7, 8], { startDate: '2026-12-03', updatedAt: T(9), cloudOwner: 'u1' });
  const out = firstMerge(P, local, server);
  assert.equal(out.seed, 2);
  assert.equal(out.startDate, '2026-12-03');
  assert.deepEqual(completedDays(P, out), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(out.cloudOwner, 'u1');
});

test('firstMerge keeps the local seed when local has more days', () => {
  const local = withDays(1, [1, 2, 3, 4], { startDate: '2026-12-01', updatedAt: T(5) });
  const server = withDays(2, [5, 6], { startDate: '2026-12-03', updatedAt: T(9) });
  const out = firstMerge(P, local, server);
  assert.equal(out.seed, 1);
  assert.equal(out.startDate, '2026-12-01');
  assert.deepEqual(completedDays(P, out), [1, 2, 3, 4, 5, 6]);
});

test('firstMerge tie keeps the server seed', () => {
  const local = withDays(1, [1, 2], { startDate: '2026-12-01', updatedAt: T(9) });
  const server = withDays(2, [3, 4], { startDate: '2026-12-03', updatedAt: T(5) });
  const out = firstMerge(P, local, server);
  assert.equal(out.seed, 2);
  assert.equal(out.startDate, '2026-12-03');
  assert.deepEqual(completedDays(P, out), [1, 2, 3, 4]);
});

test('firstMerge loses neither side to a reset stamp and keeps the larger lifetime best', () => {
  // The server copy was reset after every local save: mergeStates alone would drop local days.
  const local = withDays(1, [1, 2, 3], { updatedAt: T(4), lifetimeBest: 7 });
  const server = withDays(2, [10, 11], { updatedAt: T(12), resetAt: T(9), lifetimeBest: 2 });
  for (const [a, b] of [[local, server], [server, local]]) {
    const out = firstMerge(P, clone(a), clone(b));
    assert.deepEqual(completedDays(P, out), [1, 2, 3, 10, 11]);
    assert.equal(out.lifetimeBest, 7);
    assert.equal(out.resetAt, T(9));
  }
});

// ---------- syncOnce ----------

function fakeServer(replies) {
  const pushes = [];
  return {
    pushes,
    push: async (state, rev) => {
      pushes.push({ state: clone(state), rev });
      return replies.shift();
    },
  };
}

test('syncOnce pushes the merged state with the pulled rev', async () => {
  const local = withDays(1, [1, 2], { updatedAt: T(5) });
  const server = withDays(1, [3], { updatedAt: T(6) });
  const s = fakeServer([{ ok: true, rev: 'r2' }]);
  const out = await syncOnce({ program: P, local, pull: async () => ({ state: clone(server), rev: 'r1' }), push: s.push, first: false });
  assert.equal(s.pushes.length, 1);
  assert.equal(s.pushes[0].rev, 'r1');
  assert.deepEqual(completedDays(P, s.pushes[0].state), [1, 2, 3]);
  assert.equal(out.rev, 'r2');
  assert.deepEqual(completedDays(P, out.state), [1, 2, 3]);
});

test('syncOnce on first sign-in uses firstMerge', async () => {
  const local = withDays(1, [1, 2, 3], { updatedAt: T(4) });
  const server = withDays(2, [10], { updatedAt: T(12), resetAt: T(9) });
  const s = fakeServer([{ ok: true, rev: 'r2' }]);
  const out = await syncOnce({ program: P, local, pull: async () => ({ state: clone(server), rev: 'r1' }), push: s.push, first: true });
  assert.equal(out.state.seed, 1);
  assert.deepEqual(completedDays(P, out.state), [1, 2, 3, 10]);
});

test('conflict retry keeps both devices\' days', async () => {
  const base = withDays(1, [1, 2, 3, 4, 5], { updatedAt: T(6) });
  const local = { ...clone(base), days: { ...clone(base.days), 6: rec(T(7, 7)) }, updatedAt: T(7, 7) };
  const other = { ...clone(base), days: { ...clone(base.days), 7: rec(T(7, 9)) }, updatedAt: T(7, 9) };
  const s = fakeServer([{ ok: false, state: clone(other), rev: 'r2' }, { ok: true, rev: 'r3' }]);
  const out = await syncOnce({ program: P, local, pull: async () => ({ state: clone(base), rev: 'r1' }), push: s.push, first: false });
  assert.equal(s.pushes.length, 2);
  assert.equal(s.pushes[0].rev, 'r1');
  assert.equal(s.pushes[1].rev, 'r2');
  assert.deepEqual(completedDays(P, s.pushes[1].state), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(out.rev, 'r3');
  assert.deepEqual(completedDays(P, out.state), [1, 2, 3, 4, 5, 6, 7]);
});

test('two refusals throw SyncConflict', async () => {
  const local = withDays(1, [1], { updatedAt: T(5) });
  const other = withDays(1, [2], { updatedAt: T(6) });
  const s = fakeServer([{ ok: false, state: clone(other), rev: 'r2' }, { ok: false, state: clone(other), rev: 'r3' }]);
  await assert.rejects(
    syncOnce({ program: P, local, pull: async () => null, push: s.push, first: false }),
    (e) => e instanceof SyncConflict && e instanceof Error,
  );
  assert.equal(s.pushes.length, 2);
});

test('null pull pushes local with rev null', async () => {
  const local = withDays(1, [1, 2], { updatedAt: T(5) });
  const s = fakeServer([{ ok: true, rev: 'r1' }]);
  const out = await syncOnce({ program: P, local, pull: async () => null, push: s.push, first: true });
  assert.equal(s.pushes.length, 1);
  assert.equal(s.pushes[0].rev, null);
  assert.deepEqual(s.pushes[0].state, clone(local));
  assert.deepEqual(out, { state: local, rev: 'r1' });
});
