import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import { defaultState, mergeStates } from '../js/store.js';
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
  const server = withDays(2, [10, 11], { updatedAt: T(12), resetAt: T(9), lifetimeBest: 2, cloudOwner: 'u1' });
  const out = firstMerge(P, clone(local), clone(server));
  assert.deepEqual(completedDays(P, out), [1, 2, 3, 10, 11]);
  assert.equal(out.lifetimeBest, 7);
  assert.equal(out.resetAt, T(9));
  // and the other way round: a local reset never discards the account's days
  const out2 = firstMerge(P, clone({ ...server, cloudOwner: null }), clone({ ...local, cloudOwner: 'u1' }));
  assert.deepEqual(completedDays(P, out2), [1, 2, 3, 10, 11]);
  assert.equal(out2.lifetimeBest, 7);
});

test('firstMerge keeps the account\'s reset history, not a later local reset', () => {
  // A never-signed-in laptop reset at L; the phone on the account still has an unpushed day 5.
  const local = withDays(1, [1, 2, 3], { updatedAt: T(12), resetAt: T(10) });
  const server = withDays(2, [1, 2], { updatedAt: T(5), resetAt: T(1), cloudOwner: 'u1' });
  const out = firstMerge(P, local, server, new Date(T(20)));
  assert.equal(out.resetAt, T(1));
  const phone = { ...clone(server), days: { ...clone(server.days), 5: rec(T(6)) }, updatedAt: T(6) };
  assert.deepEqual(completedDays(P, mergeStates(phone, out)), [1, 2, 3, 5]);
  // another tab on the laptop still holds the unowned local copy with resetAt L
  const tab = { ...clone(local), updatedAt: T(13) };
  for (const m of [mergeStates(tab, out), mergeStates(out, tab)]) {
    assert.deepEqual(completedDays(P, m), [1, 2, 3]);
    assert.equal(m.seed, 1);
  }
});

test('firstMerge plan stays stable when an already-synced phone saves next', () => {
  const local = withDays(1, [1, 2, 3], { startDate: '2026-12-01', updatedAt: T(4) });
  const server = withDays(2, [4], { startDate: '2026-12-03', updatedAt: T(5), cloudOwner: 'u1' });
  const now = new Date(T(10));
  const merged = firstMerge(P, local, server, now);
  assert.equal(merged.seed, 1);
  assert.equal(merged.planAt, now.toISOString());
  const phone = { ...clone(server), days: { ...clone(server.days), 5: rec(T(11)) }, updatedAt: T(11) };
  for (const m of [mergeStates(phone, merged), mergeStates(merged, phone)]) {
    assert.equal(m.seed, 1);
    assert.equal(m.startDate, '2026-12-01');
    assert.deepEqual(completedDays(P, m), [1, 2, 3, 4, 5]);
  }
});

test('firstMerge takes the running session from the copy that keeps the plan', () => {
  const session = { day: 4, index: 2, remaining: 20, startedOn: '2026-12-04', practice: false };
  const local = withDays(1, [1, 2, 3], { updatedAt: T(4), session });
  const server = withDays(2, [5], { updatedAt: T(9), cloudOwner: 'u1',
    session: { day: 6, index: 0, remaining: null, startedOn: '2026-12-09', practice: false } });
  assert.deepEqual(firstMerge(P, local, server).session, session);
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

test('first sync retry after an empty pull uses firstMerge with the copy that appeared', async () => {
  const local = withDays(1, [1, 2], { updatedAt: T(5) });
  const server = withDays(2, [3, 4, 5], { updatedAt: T(4), resetAt: T(4), cloudOwner: 'u1' });
  const s = fakeServer([{ ok: false, state: clone(server), rev: 'r2' }, { ok: true, rev: 'r3' }]);
  const out = await syncOnce({ program: P, local, pull: async () => null, push: s.push, first: true, now: new Date(T(20)) });
  assert.equal(s.pushes[1].rev, 'r2');
  assert.equal(out.state.seed, 2);
  assert.deepEqual(completedDays(P, out.state), [1, 2, 3, 4, 5]);
  assert.equal(out.state.planAt, new Date(T(20)).toISOString());
});

test('a refused push\'s returned copy is passed through migrate', async () => {
  const local = withDays(1, [1], { updatedAt: T(5) });
  const raw = { ...clone(withDays(1, [2], { updatedAt: T(6) })), days: { 2: rec(T(3)), 3: { completedAt: 'junk' }, x: rec(T(3)) }, lifetimeBest: 'lots' };
  const s = fakeServer([{ ok: false, state: raw, rev: 'r2' }, { ok: true, rev: 'r3' }]);
  const out = await syncOnce({ program: P, local, pull: async () => null, push: s.push, first: false });
  assert.deepEqual(Object.keys(out.state.days).sort(), ['1', '2']);
  assert.equal(out.state.lifetimeBest, 0);
});

// ---------- nothing to push ----------

test('a clean sync whose merge equals the server copy does not push', async () => {
  const server = withDays(1, [1, 2], { updatedAt: T(5), rev: 'aaa', cloudOwner: 'u1' });
  const local = { ...clone(server), updatedAt: T(6), rev: 'bbb' }; // same content, other save stamps
  const s = fakeServer([{ ok: true, rev: 'r2' }]);
  const out = await syncOnce({ program: P, local, pull: async () => ({ state: clone(server), rev: 'r1' }), push: s.push, dirty: false });
  assert.equal(s.pushes.length, 0);
  assert.equal(out.rev, 'r1');
  assert.deepEqual(completedDays(P, out.state), [1, 2]);
});

test('a clean sync still pushes when the merge differs, when dirty, or on the first sync', async () => {
  const server = withDays(1, [1], { updatedAt: T(5), cloudOwner: 'u1' });
  const pull = async () => ({ state: clone(server), rev: 'r1' });
  const differs = fakeServer([{ ok: true, rev: 'r2' }]);
  await syncOnce({ program: P, local: withDays(1, [1, 2], { updatedAt: T(6), cloudOwner: 'u1' }), pull, push: differs.push, dirty: false });
  assert.equal(differs.pushes.length, 1);
  const dirty = fakeServer([{ ok: true, rev: 'r2' }]);
  await syncOnce({ program: P, local: clone(server), pull, push: dirty.push, dirty: true });
  assert.equal(dirty.pushes.length, 1);
  const first = fakeServer([{ ok: true, rev: 'r2' }]);
  await syncOnce({ program: P, local: clone(server), pull, push: first.push, first: true, dirty: false });
  assert.equal(first.pushes.length, 1);
  const empty = fakeServer([{ ok: true, rev: 'r2' }]);
  await syncOnce({ program: P, local: clone(server), pull: async () => null, push: empty.push, dirty: false });
  assert.equal(empty.pushes.length, 1);
});
