import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import { KEY, defaultState, migrate, load, save, exportJSON, importJSON, resetState } from '../js/store.js';

const P = PROGRAM;
const mem = (initial) => {
  const data = new Map(initial === undefined ? [] : [[KEY, initial]]);
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), data };
};
const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };

test('KEY', () => assert.equal(KEY, 'fitmas.v1'));

test('defaultState shape', () => {
  const s = defaultState(P, 42);
  assert.deepEqual(s, {
    version: 1, seed: 42, startDate: null,
    settings: { voice: P.defaultVoice, sound: true, vibrate: true },
    days: {}, pendingSwaps: {}, benchmarks: {}, session: null, badgesSeen: [],
    updatedAt: null, resetAt: null, lastExportAt: null, backupSnoozeUntil: null, rev: null,
    lifetimeBest: 0, cloudOwner: null, planAt: null,
  });
});

test('resetState keeps lifetime best and owner', () => {
  const days = {};
  for (let n = 1; n <= 6; n++) days[n] = { completedAt: `2026-12-0${n}T08:00:00.000Z`, late: false, swaps: {}, notes: '' };
  const prev = { ...defaultState(P, 42), startDate: '2026-12-01', days, lifetimeBest: 4, cloudOwner: 'u1' };
  const s = resetState(P, prev, new Date(2026, 11, 7, 12));
  assert.deepEqual(s.days, {});
  assert.equal(s.lifetimeBest, 6);
  assert.equal(s.cloudOwner, 'u1');
  assert.notEqual(s.seed, prev.seed);
  assert.equal(resetState(P, { ...prev, lifetimeBest: 9 }, new Date(2026, 11, 7, 12)).lifetimeBest, 9);
});

test('resetState stamps planAt with the reset time', () => {
  const now = new Date(2026, 11, 7, 12);
  assert.equal(resetState(P, defaultState(P, 42), now).planAt, now.toISOString());
});

test('migrate keeps a valid planAt and drops junk', () => {
  assert.equal(migrate({ seed: 3 }, P, 1).planAt, null);
  assert.equal(migrate({ planAt: 'soon' }, P, 1).planAt, null);
  assert.equal(migrate({ planAt: 7 }, P, 1).planAt, null);
  assert.equal(migrate({ planAt: '2026-12-01T08:00:00.000Z' }, P, 1).planAt, '2026-12-01T08:00:00.000Z');
});

test('migrate defaults lifetimeBest and cloudOwner', () => {
  const old = migrate({ seed: 3, days: {} }, P, 1);
  assert.equal(old.lifetimeBest, 0);
  assert.equal(old.cloudOwner, null);
  assert.equal(migrate({ lifetimeBest: 'lots' }, P, 1).lifetimeBest, 0);
  const kept = migrate({ lifetimeBest: 12, cloudOwner: 'u1' }, P, 1);
  assert.equal(kept.lifetimeBest, 12);
  assert.equal(kept.cloudOwner, 'u1');
});

// The layout harness pins its first-visit state's plan with a stored seed and nothing else.
test('a stored seed alone is a first visit', () => {
  const store = mem(JSON.stringify({ version: 1, seed: 20261201 }));
  assert.deepEqual(load(P, store), defaultState(P, 20261201));
});

test('load survives bad storage and junk', () => {
  for (const storage of [throwing, null, { getItem: () => undefined }, mem(), mem('{'), mem('{"days":7}'), mem('[]'), mem('null')]) {
    const s = load(P, storage);
    assert.equal(s.version, 1);
    assert.deepEqual(s.days, {});
    assert.equal(typeof s.seed, 'number');
    assert.equal(s.settings.voice, P.defaultVoice);
  }
});

test('save returns false on failure and true on success', () => {
  assert.equal(save(defaultState(P, 1), throwing), false);
  assert.equal(save(defaultState(P, 1), null), false);
  const m = mem();
  assert.equal(save(defaultState(P, 1), m), true);
  assert.ok(m.data.has(KEY));
});

test('save then load round-trips', () => {
  const s = defaultState(P, 7);
  s.days[2] = { completedAt: '2026-12-02T08:00:00.000Z', late: true, swaps: { s0: 1 }, notes: 'ok' };
  s.benchmarks[1] = { pushups: 12 };
  s.startDate = '2026-12-05';
  const m = mem();
  save(s, m);
  assert.deepEqual(load(P, m), s);
});

test('migrate keeps valid parts and replaces invalid ones', () => {
  const s = migrate({
    seed: 'x', startDate: 'tomorrow', settings: { voice: 'weird', sound: false, vibrate: 'no' },
    days: { 1: { completedAt: '2026-12-01T00:00:00.000Z', late: false, swaps: { s0: 1 }, notes: 'hi' }, 99: { completedAt: 'z' }, 2: 'bad' },
    pendingSwaps: { 3: { h1: 1 }, foo: {} }, benchmarks: { 1: { pushups: 5, plank: 'x' } },
    session: { day: 1 }, badgesSeen: ['a', 4],
  }, P, 99);
  assert.equal(s.seed, 99);
  assert.equal(s.startDate, null);
  assert.deepEqual(s.settings, { voice: P.defaultVoice, sound: false, vibrate: true });
  assert.deepEqual(Object.keys(s.days), ['1']);
  assert.equal(s.days[1].notes, 'hi');
  assert.deepEqual(s.pendingSwaps, { 3: { h1: 1 } });
  assert.deepEqual(s.benchmarks, { 1: { pushups: 5 } });
  assert.equal(s.session, null);
  assert.deepEqual(s.badgesSeen, ['a']);
});

test('migrate keeps a valid session and non-plain days becomes {}', () => {
  const session = { day: 3, index: 4, remaining: 12, startedOn: '2026-12-03', practice: false };
  assert.deepEqual(migrate({ session }, P, 1).session, session);
  assert.deepEqual(migrate({ days: [1] }, P, 1).days, {});
  assert.equal(migrate(5, P, 3).seed, 3);
});

test('migrate validates startDate as a real date', () => {
  assert.equal(migrate({ startDate: '2026-99-99' }, P, 1).startDate, null);
  assert.equal(migrate({ startDate: '2026-02-30' }, P, 1).startDate, null);
  assert.equal(migrate({ startDate: '2026-12-05' }, P, 1).startDate, '2026-12-05');
});

test('migrate validates session fields', () => {
  const ok = { day: 3, index: 0, remaining: null, startedOn: '2026-12-03', practice: false };
  assert.deepEqual(migrate({ session: ok }, P, 1).session, ok);
  assert.deepEqual(migrate({ session: { ...ok, worked: 312.4 } }, P, 1).session, { ...ok, worked: 312.4 }, 'worked time is kept');
  for (const worked of [-1, NaN, '40', null]) {
    assert.deepEqual(migrate({ session: { ...ok, worked } }, P, 1).session, ok, `worked ${worked} is dropped, the session kept`);
  }
  for (const bad of [{ day: 0 }, { day: 31 }, { day: 1.5 }, { index: -1 }, { index: 1.5 }, { remaining: -1 },
    { remaining: NaN }, { remaining: '5' }, { startedOn: '2026-99-99' }, { startedOn: 'x' }]) {
    assert.equal(migrate({ session: { ...ok, ...bad } }, P, 1).session, null);
  }
});

test('migrate drops empty and completed-day pendingSwaps', () => {
  const s = migrate({
    days: { 2: { completedAt: '2026-12-02T08:00:00.000Z' } },
    pendingSwaps: { 2: { s0: 1 }, 3: {}, 4: { s1: 1 } },
  }, P, 1);
  assert.deepEqual(s.pendingSwaps, { 4: { s1: 1 } });
});

test('export/import round trip', () => {
  const s = defaultState(P, 5);
  s.days[1] = { completedAt: '2026-12-01T08:00:00.000Z', late: false, swaps: {}, notes: '' };
  s.session = { day: 2, index: 1, remaining: 5, startedOn: '2026-12-02', practice: true };
  s.badgesSeen = ['first-door'];
  const text = exportJSON(s);
  const parsed = JSON.parse(text);
  assert.equal(parsed.app, 'fitmas');
  assert.equal(parsed.version, 1);
  assert.equal(typeof parsed.exportedAt, 'string');
  assert.deepEqual(importJSON(text, P), s);
});

test('importJSON rejects non-backups', () => {
  for (const bad of ['nope', '{}', '{"app":"other"}', '{"app":"fitmas"}', '{"app":"fitmas","state":5}', 'null', '[]']) {
    assert.throws(() => importJSON(bad, P), { message: 'Not a Fitmas backup' });
  }
});

// ---------- two tabs sharing one storage (re-review scenarios) ----------
// Each Tab runs the same sequence app.js does: syncTab before acting, saveTab to save,
// saveTab({ replace: true }) for reset, import and undo. The clock is injected.

import {
  syncTab, saveTab, readBackup, stashBeforeImport, readBeforeImport, clearBeforeImport,
  undoImportAvailable, setBenchmarks, mergeStates, syncToken,
} from '../js/store.js';

function world(start = '2026-12-05T10:00:00Z') {
  const storage = mem();
  storage.removeItem = (k) => storage.data.delete(k);
  const w = { storage, now: Date.parse(start) };
  w.tab = () => {
    const t = { state: load(P, storage) };
    t.lastSync = syncToken(t.state);
    t.sync = () => syncTab(t, P, storage);
    t.save = (opts = {}) => saveTab(t, P, storage, { now: w.now, ...opts });
    t.replace = (next) => t.save({ replace: true, next });
    return t;
  };
  w.stored = () => JSON.parse(storage.getItem(KEY));
  return w;
}
const dayRec = (iso) => ({ completedAt: iso, late: false, swaps: {}, notes: '' });

test('two tabs: Undo of a future-stamped import is not reverted by the other tab', () => {
  const w = world();
  const A = w.tab(); A.save();
  A.state.days = { 1: dayRec('2026-12-01T08:00:00.000Z'), 2: dayRec('2026-12-02T08:00:00.000Z') }; A.save();
  const B = w.tab(); B.save(); A.sync();
  // backup from a device whose clock ran two hours fast
  const backup = { ...A.state, days: { ...A.state.days, 3: dayRec('2026-12-03T08:00:00.000Z') }, updatedAt: '2026-12-05T12:00:00.000Z', resetAt: '2026-12-05T12:00:00.000Z' };
  const imported = readBackup(JSON.stringify({ app: 'fitmas', version: 1, exportedAt: '2026-12-05T12:00:00.000Z', state: backup }), P).state;
  assert.equal(imported.updatedAt, null, 'imported stamps are dropped');
  assert.equal(imported.resetAt, null);
  stashBeforeImport(A.state, w.storage, imported);
  w.now += 1000; A.replace(imported);
  B.sync();
  assert.deepEqual(Object.keys(B.state.days).sort(), ['1', '2', '3']);
  w.now += 1000;
  A.replace(readBeforeImport(P, w.storage).state); clearBeforeImport(w.storage);
  B.sync();
  assert.deepEqual(Object.keys(B.state.days).sort(), ['1', '2'], 'B takes the undo');
  w.now += 1000; B.save(); A.sync();
  assert.deepEqual(Object.keys(w.stored().days).sort(), ['1', '2'], 'undo sticks after B saves');
  assert.deepEqual(Object.keys(A.state.days).sort(), ['1', '2']);
});

test('two tabs: Reset sticks after the device clock goes back', () => {
  const w = world('2026-12-10T10:00:00Z');
  const A = w.tab(); A.save();
  A.state.days = { 1: dayRec('2026-12-10T08:00:00.000Z') }; A.save();
  const B = w.tab(); B.save(); A.sync();
  w.now = Date.parse('2026-11-28T10:00:00Z'); // clock corrected
  A.replace(defaultState(P, 7));
  B.sync();
  assert.deepEqual(B.state.days, {});
  w.now += 1000; B.save();
  assert.deepEqual(w.stored().days, {});
  assert.equal(w.stored().seed, 7);
  // and a stale save from B without syncing first still loses
  const C = w.tab(); C.state = { ...C.state, seed: 1, days: { 9: dayRec('2026-11-01T00:00:00.000Z') }, updatedAt: '2026-12-01T00:00:00.000Z', resetAt: null };
  assert.equal(mergeStates(C.state, w.stored()).seed, 7);
});

test('two tabs: a cleared benchmark stays cleared after the other tab saves', () => {
  const w = world();
  const A = w.tab(); A.save();
  A.state.days = { 1: dayRec('2026-12-01T08:00:00.000Z') };
  A.state = setBenchmarks(A.state, 1, { pushups: 30 }); A.save();
  const B = w.tab(); B.save(); A.sync();
  w.now += 1000; A.sync(); A.state = setBenchmarks(A.state, 1, { pushups: null }); A.save();
  B.sync();
  assert.notEqual(typeof B.state.benchmarks[1]?.pushups, 'number');
  w.now += 1000; B.sync(); B.state.settings = { ...B.state.settings, sound: false }; B.save(); A.sync();
  assert.notEqual(typeof w.stored().benchmarks[1]?.pushups, 'number', 'clear sticks');
  assert.notEqual(typeof A.state.benchmarks[1]?.pushups, 'number');
  // and setting it again works
  A.state = setBenchmarks(A.state, 1, { pushups: 31 }); w.now += 1000; A.save(); B.sync();
  assert.equal(B.state.benchmarks[1].pushups, 31);
});

test('setBenchmarks records clears as null, ignores undefined, and migrate keeps nulls', () => {
  let s = setBenchmarks(defaultState(P, 1), 15, { pushups: 10, plank: 40 });
  s = setBenchmarks(s, 15, { pushups: null, squats: undefined });
  assert.deepEqual(s.benchmarks[15], { pushups: null, plank: 40 });
  assert.deepEqual(migrate(JSON.parse(JSON.stringify(s)), P, 1).benchmarks[15], { pushups: null, plank: 40 });
});

test('an old-version tab (no updatedAt) still gets its new day merged after a reset here', () => {
  const w = world();
  const A = w.tab(); A.replace(defaultState(P, 9));
  const old = w.stored(); delete old.updatedAt; delete old.resetAt; delete old.rev;
  old.days = { 1: dayRec(new Date(w.now + 5000).toISOString()), 2: dayRec('2026-11-01T08:00:00.000Z') };
  w.storage.setItem(KEY, JSON.stringify(old));
  w.now += 10000; A.save();
  assert.deepEqual(Object.keys(w.stored().days), ['1'], 'the day finished after the reset is kept, the pre-reset one is not');
});

test('two tabs saving in the same millisecond from the same base both get merged', () => {
  const w = world();
  const A = w.tab(); A.save(); const B = w.tab(); B.save(); A.sync(); w.now += 5;
  A.sync(); B.sync();
  A.state.days = { 4: dayRec('2026-12-04T08:00:00.000Z') };
  B.state.days = { 5: dayRec('2026-12-05T08:00:00.000Z') };
  // both read before either writes, then both write at the same ms
  saveTab(A, P, w.storage, { now: w.now, skipSync: true });
  saveTab(B, P, w.storage, { now: w.now, skipSync: true });
  A.sync(); B.sync(); w.now += 10; A.save(); B.save(); A.save();
  assert.deepEqual(Object.keys(w.stored().days).sort(), ['4', '5']);
});

test('undoImportAvailable: only until a day is completed after the import', () => {
  const m = mem(); m.removeItem = (k) => m.data.delete(k);
  const before = { ...defaultState(P, 1), days: { 1: dayRec('2026-12-01T08:00:00.000Z') } };
  const imported = { ...defaultState(P, 2), days: { 1: dayRec('2026-12-01T09:00:00.000Z'), 2: dayRec('2026-12-02T09:00:00.000Z') } };
  stashBeforeImport(before, m, imported);
  const stash = readBeforeImport(P, m);
  assert.deepEqual(stash.state.days, before.days);
  assert.equal(undoImportAvailable(stash, imported), true);
  assert.equal(undoImportAvailable(stash, { ...imported, days: { ...imported.days, 3: dayRec('2026-12-03T09:00:00.000Z') } }), false);
  assert.equal(undoImportAvailable(null, imported), false);
});
