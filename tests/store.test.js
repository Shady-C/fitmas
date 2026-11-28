import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import { KEY, defaultState, migrate, load, save, exportJSON, importJSON } from '../js/store.js';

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
    updatedAt: null, resetAt: null, lastExportAt: null, backupSnoozeUntil: null,
  });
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
