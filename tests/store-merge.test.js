import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import {
  KEY, BEFORE_IMPORT_KEY, defaultState, migrate, mergeStates, reconcile, peek, save,
  readBackup, exportJSON, backupSummary, stashBeforeImport, readBeforeImport, clearBeforeImport,
  hasBeforeImport, backupDue, snoozeUntil, syncToken,
} from '../js/store.js';

const P = PROGRAM;
const mem = () => {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k), data };
};
const rec = (completedAt, notes = '', extra = {}) => ({ completedAt, late: false, swaps: {}, notes, ...extra });
const T = (h) => `2026-12-10T${String(h).padStart(2, '0')}:00:00.000Z`;
const st = (over = {}) => ({ ...defaultState(P, 42), ...over });

test('migrate accepts an old saved state without the new fields and loses nothing', () => {
  const old = {
    version: 1, seed: 9, startDate: '2026-12-02', settings: { voice: 'clean', sound: false, vibrate: true },
    days: { 1: rec('2026-12-02T08:00:00.000Z', 'n') }, pendingSwaps: { 2: { s1: 1 } },
    benchmarks: { 1: { pushups: 3 } }, session: null, badgesSeen: ['first-door'],
  };
  const s = migrate(old, P, 1);
  for (const k of Object.keys(old)) assert.deepEqual(s[k], old[k], k);
  assert.equal(s.updatedAt, null);
  assert.equal(s.resetAt, null);
  assert.equal(s.lastExportAt, null);
  assert.equal(s.backupSnoozeUntil, null);
});

test('migrate keeps valid timestamps and drops junk ones', () => {
  const s = migrate({ updatedAt: T(1), resetAt: T(2), lastExportAt: T(3), backupSnoozeUntil: T(4) }, P, 1);
  assert.deepEqual([s.updatedAt, s.resetAt, s.lastExportAt, s.backupSnoozeUntil], [T(1), T(2), T(3), T(4)]);
  const bad = migrate({ updatedAt: 'soon', resetAt: 5, lastExportAt: {}, backupSnoozeUntil: '' }, P, 1);
  assert.deepEqual([bad.updatedAt, bad.resetAt, bad.lastExportAt, bad.backupSnoozeUntil], [null, null, null, null]);
});

test('migrate keeps completed days above totalDays instead of dropping them', () => {
  const small = { ...P, totalDays: 10 };
  const s = migrate({ days: { 3: rec(T(1)), 25: rec(T(2)) }, benchmarks: { 30: { pushups: 4 } } }, small, 1);
  assert.deepEqual(Object.keys(s.days).sort(), ['25', '3']);
  assert.deepEqual(s.benchmarks[30], { pushups: 4 });
});

test('migrate accepts any voice the program defines', () => {
  const prog = { ...P, coach: { ...P.coach, gentle: P.coach.clean } };
  assert.equal(migrate({ settings: { voice: 'gentle' } }, prog, 1).settings.voice, 'gentle');
  assert.equal(migrate({ settings: { voice: 'gentle' } }, P, 1).settings.voice, P.defaultVoice);
});

test('mergeStates: a completed day is never removed, and the earlier completedAt wins', () => {
  const mine = st({ updatedAt: T(5), days: { 1: rec(T(3), 'mine') } });
  const theirs = st({ updatedAt: T(4), days: { 1: rec(T(2), 'theirs'), 2: rec(T(4)) } });
  const m = mergeStates(mine, theirs);
  assert.deepEqual(Object.keys(m.days).sort(), ['1', '2']);
  assert.equal(m.days[1].completedAt, T(2));
  assert.equal(m.days[1].notes, 'mine', 'notes follow the side saved most recently');
  const back = mergeStates(theirs, mine);
  assert.deepEqual(Object.keys(back.days).sort(), ['1', '2']);
  assert.equal(back.days[1].completedAt, T(2));
});

test('mergeStates: scalars come from the side saved most recently', () => {
  const mine = st({ updatedAt: T(2), seed: 1, startDate: null, settings: { voice: 'savage', sound: true, vibrate: true } });
  const theirs = st({ updatedAt: T(3), seed: 1, startDate: '2026-12-03', settings: { voice: 'clean', sound: false, vibrate: true } });
  const m = mergeStates(mine, theirs);
  assert.equal(m.startDate, '2026-12-03');
  assert.equal(m.settings.voice, 'clean');
  assert.equal(m.updatedAt, T(3));
  const m2 = mergeStates(theirs, mine);
  assert.equal(m2.settings.voice, 'clean', 'same answer from either side');
});

test('mergeStates: benchmarks union per field, newer side wins a clash, unknown keeps mine', () => {
  const mine = st({ updatedAt: T(2), benchmarks: { 1: { pushups: 10, plank: 30 } } });
  const theirs = st({ updatedAt: T(3), benchmarks: { 1: { pushups: 12, squats: 40 }, 15: { plank: 60 } } });
  assert.deepEqual(mergeStates(mine, theirs).benchmarks, { 1: { pushups: 12, plank: 30, squats: 40 }, 15: { plank: 60 } });
  const unknown = mergeStates({ ...mine, updatedAt: null }, { ...theirs, updatedAt: null });
  assert.equal(unknown.benchmarks[1].pushups, 10);
});

test('mergeStates: badgesSeen union; export and snooze keep the latest', () => {
  const mine = st({ updatedAt: T(2), badgesSeen: ['a'], lastExportAt: T(1), backupSnoozeUntil: T(9) });
  const theirs = st({ updatedAt: T(1), badgesSeen: ['b', 'a'], lastExportAt: T(4), backupSnoozeUntil: null });
  const m = mergeStates(mine, theirs);
  assert.deepEqual(m.badgesSeen, ['a', 'b']);
  assert.equal(m.lastExportAt, T(4));
  assert.equal(m.backupSnoozeUntil, T(9));
});

test('mergeStates: session from the newer side, dropped when its day is completed', () => {
  const session = { day: 3, index: 2, remaining: 5, startedOn: '2026-12-03', practice: false };
  const mine = st({ updatedAt: T(2), session });
  const theirs = st({ updatedAt: T(3), session: null });
  assert.equal(mergeStates(mine, theirs).session, null);
  assert.deepEqual(mergeStates({ ...mine, updatedAt: T(4) }, theirs).session, session);
  const done = st({ updatedAt: T(1), days: { 3: rec(T(1)) } });
  assert.equal(mergeStates({ ...mine, updatedAt: T(4) }, done).session, null);
});

test('mergeStates: pendingSwaps union, dropped for completed days', () => {
  const mine = st({ updatedAt: T(2), pendingSwaps: { 4: { s0: 1 }, 5: { h0: 1 } } });
  const theirs = st({ updatedAt: T(3), pendingSwaps: { 4: { s1: 1 } }, days: { 5: rec(T(3)) } });
  assert.deepEqual(mergeStates(mine, theirs).pendingSwaps, { 4: { s0: 1, s1: 1 } });
});

test('mergeStates: a reset is not undone by a stale side', () => {
  const stale = st({ seed: 1, updatedAt: T(2), days: { 1: rec(T(1)), 2: rec(T(2)) } });
  const reset = st({ seed: 2, updatedAt: T(5), resetAt: T(5) });
  assert.deepEqual(mergeStates(stale, reset), reset, 'the stale tab takes the reset state');
  assert.deepEqual(mergeStates(reset, stale), reset, 'the reset tab ignores the stale copy');
  const after = st({ seed: 2, updatedAt: T(6), resetAt: T(5), days: { 1: rec(T(6)) } });
  assert.deepEqual(Object.keys(mergeStates(after, reset).days), ['1'], 'post-reset saves still merge');
  const old = { ...stale, updatedAt: null };
  assert.deepEqual(mergeStates(old, reset), reset, 'an old state without updatedAt is older than any reset');
});

test('reset wins over a later save from an offline device', () => {
  const t = '2026-12-10T05:00:00.000Z'; // the reset on device B
  const A = st({ seed: 1, updatedAt: T(4), days: { 1: rec(T(1)), 2: rec(T(1)), 3: rec(T(2)), 4: rec(T(3)), 5: rec(T(4)) } });
  const B = st({ seed: 2, updatedAt: t, resetAt: t, days: {} });
  // A, offline, finishes another day after the reset and saves at T+1h without seeing B
  const A2 = { ...A, updatedAt: T(6), days: { ...A.days, 6: rec('2026-12-10T05:30:00.000Z') } };
  for (const m of [mergeStates(A2, B), mergeStates(B, A2)]) {
    assert.deepEqual(Object.keys(m.days), ['6'], 'only the day finished after the reset survives');
    assert.equal(m.seed, 2, 'the reset copy keeps its run');
    assert.equal(m.resetAt, t);
  }
});

test('mergeStates: when both sides reset, the later reset wins and keeps the other side\'s later days', () => {
  const r0 = T(2);
  const r1 = T(5);
  const C = st({ seed: 1, resetAt: r0, updatedAt: T(7), days: { 1: rec(T(3)), 2: rec(T(6)) } });
  const B = st({ seed: 2, resetAt: r1, updatedAt: r1, days: {} });
  for (const m of [mergeStates(C, B), mergeStates(B, C)]) {
    assert.equal(m.seed, 2);
    assert.equal(m.resetAt, r1);
    assert.deepEqual(Object.keys(m.days), ['2'], 'only the day finished after the later reset survives');
  }
});

test('mergeStates keeps the larger lifetimeBest in every branch', () => {
  // full merge
  const a = st({ updatedAt: T(3), lifetimeBest: 7 });
  const b = st({ updatedAt: T(4), lifetimeBest: 2 });
  assert.equal(mergeStates(a, b).lifetimeBest, 7);
  assert.equal(mergeStates(b, a).lifetimeBest, 7);
  // withLaterDays: the reset side wins but the offline side's best is kept
  const reset = st({ seed: 2, resetAt: T(5), updatedAt: T(5), lifetimeBest: 3 });
  const offline = st({ seed: 1, updatedAt: T(6), lifetimeBest: 8, days: { 1: rec(T(6)) } });
  assert.equal(mergeStates(reset, offline).lifetimeBest, 8);
  assert.equal(mergeStates(offline, reset).lifetimeBest, 8);
  // early return: C reset at R0 with best 9 and went offline; B reset later at R1 with best 3
  const C = st({ seed: 1, resetAt: T(1), updatedAt: T(2), lifetimeBest: 9 });
  const B = st({ seed: 2, resetAt: T(5), updatedAt: T(5), lifetimeBest: 3 });
  for (const m of [mergeStates(C, B), mergeStates(B, C)]) {
    assert.equal(m.seed, 2, 'the later reset wins');
    assert.equal(m.lifetimeBest, 9, 'the discarded copy\'s best is kept');
  }
});

test('mergeStates tolerates a missing other side', () => {
  const s = st({ updatedAt: T(1) });
  assert.equal(mergeStates(s, null), s);
});

test('reconcile merges only when storage changed since the last sync', () => {
  const mine = st({ updatedAt: T(2), days: { 1: rec(T(1)) } });
  const same = st({ updatedAt: T(2) });
  assert.deepEqual(reconcile(mine, same, syncToken(same)), { state: mine, changed: false });
  assert.deepEqual(reconcile(mine, null, syncToken(same)), { state: mine, changed: false });
  assert.equal(reconcile(mine, { ...same, rev: 'other' }, syncToken(same)).changed, true, 'same stamp, different save');
  const theirs = st({ updatedAt: T(3), days: { 2: rec(T(3)) } });
  const r = reconcile(mine, theirs, syncToken(same));
  assert.equal(r.changed, true);
  assert.deepEqual(Object.keys(r.state.days).sort(), ['1', '2']);
});

test('peek returns null for missing or unreadable storage, a migrated state otherwise', () => {
  const m = mem();
  assert.equal(peek(P, m), null);
  assert.equal(peek(P, null), null);
  m.setItem(KEY, '{');
  assert.equal(peek(P, m), null);
  save(st({ updatedAt: T(1) }), m);
  assert.equal(peek(P, m).updatedAt, T(1));
});

test('readBackup returns the state and the export date; backupSummary describes it', () => {
  const s = st({ startDate: '2026-12-02', days: { 1: rec(T(1)), 4: rec(T(2)) } });
  const { state, exportedAt } = readBackup(exportJSON(s), P);
  assert.equal(typeof exportedAt, 'string');
  assert.deepEqual(state.days, s.days);
  assert.deepEqual(backupSummary(P, state), { completed: 2, lastDay: 4, startDate: '2026-12-02' });
  assert.deepEqual(backupSummary(P, defaultState(P, 1)), { completed: 0, lastDay: null, startDate: P.startDate });
  assert.equal(readBackup(JSON.stringify({ app: 'fitmas', state: {} }), P).exportedAt, null);
  assert.throws(() => readBackup('nope', P), { message: 'Not a Fitmas backup' });
});

test('before-import copy: stash, read, clear', () => {
  const m = mem();
  assert.equal(hasBeforeImport(m), false);
  assert.equal(readBeforeImport(P, m), null);
  const s = st({ days: { 2: rec(T(1)) } });
  assert.equal(stashBeforeImport(s, m), true);
  assert.ok(m.data.has(BEFORE_IMPORT_KEY));
  assert.equal(BEFORE_IMPORT_KEY, 'fitmas.v1.before-import');
  assert.equal(hasBeforeImport(m), true);
  assert.deepEqual(readBeforeImport(P, m).state.days, s.days);
  clearBeforeImport(m);
  assert.equal(hasBeforeImport(m), false);
  assert.equal(hasBeforeImport(null), false);
});

test('backupDue: at least 3 completed days, no export in 7 days, not snoozed', () => {
  const now = new Date('2026-12-10T12:00:00.000Z');
  const days = { 1: rec(T(1)), 2: rec(T(1)), 3: rec(T(1)) };
  assert.equal(backupDue(st({ days: { 1: rec(T(1)), 2: rec(T(1)) } }), now), false, 'two days is too early');
  assert.equal(backupDue(st({ days }), now), true, 'never exported');
  assert.equal(backupDue(st({ days, lastExportAt: '2026-12-05T12:00:00.000Z' }), now), false, 'exported 5 days ago');
  assert.equal(backupDue(st({ days, lastExportAt: '2026-12-03T11:00:00.000Z' }), now), true, 'exported over 7 days ago');
  assert.equal(backupDue(st({ days, backupSnoozeUntil: snoozeUntil(new Date('2026-12-08T12:00:00.000Z')) }), now), false, 'snoozed');
  assert.equal(backupDue(st({ days, backupSnoozeUntil: snoozeUntil(new Date('2026-12-07T11:00:00.000Z')) }), now), true, 'snooze over');
  assert.equal(snoozeUntil(new Date('2026-12-07T11:00:00.000Z')), '2026-12-10T11:00:00.000Z');
});

// ---------- an unowned copy cannot reset an account; the plan follows planAt ----------

test('an unowned copy\'s later reset does not discard an owned copy\'s days (both orders)', () => {
  const owned = st({ seed: 1, cloudOwner: 'u1', resetAt: T(1), updatedAt: T(3), days: { 1: rec(T(2)), 2: rec(T(3)) } });
  const unowned = st({ seed: 2, resetAt: T(5), updatedAt: T(6), days: { 3: rec(T(6)) } });
  for (const m of [mergeStates(owned, unowned), mergeStates(unowned, owned)]) {
    assert.deepEqual(Object.keys(m.days).sort(), ['1', '2', '3']);
    assert.equal(m.resetAt, T(1), 'the owned side\'s reset history wins');
    assert.equal(m.cloudOwner, 'u1');
  }
});

test('an owned copy\'s later reset does not discard an unowned copy\'s days either (both orders)', () => {
  const owned = st({ seed: 1, cloudOwner: 'u1', resetAt: T(5), updatedAt: T(6), days: { 3: rec(T(6)) } });
  const unowned = st({ seed: 2, updatedAt: T(3), days: { 1: rec(T(2)), 2: rec(T(3)) } });
  for (const m of [mergeStates(owned, unowned), mergeStates(unowned, owned)]) {
    assert.deepEqual(Object.keys(m.days).sort(), ['1', '2', '3']);
    assert.equal(m.resetAt, T(5));
    assert.equal(m.cloudOwner, 'u1');
  }
});

test('mergeStates takes seed, startDate and session from the later planAt', () => {
  const planned = st({ seed: 1, startDate: '2026-12-01', planAt: T(2), updatedAt: T(2), cloudOwner: 'u1',
    session: { day: 4, index: 1, remaining: 10, startedOn: '2026-12-04', practice: false } });
  const newerSave = st({ seed: 2, startDate: '2026-12-03', planAt: null, updatedAt: T(8), cloudOwner: 'u1',
    days: { 1: rec(T(8)) }, session: null });
  for (const m of [mergeStates(planned, newerSave), mergeStates(newerSave, planned)]) {
    assert.equal(m.seed, 1);
    assert.equal(m.startDate, '2026-12-01');
    assert.equal(m.session && m.session.day, 4);
    assert.equal(m.planAt, T(2));
    assert.equal(m.updatedAt, T(8));
    assert.deepEqual(Object.keys(m.days), ['1']);
  }
});

test('mergeStates with equal planAt keeps the newer copy\'s plan', () => {
  const a = st({ seed: 1, startDate: '2026-12-01', updatedAt: T(2) });
  const b = st({ seed: 2, startDate: '2026-12-03', updatedAt: T(8) });
  for (const m of [mergeStates(a, b), mergeStates(b, a)]) {
    assert.equal(m.seed, 2);
    assert.equal(m.startDate, '2026-12-03');
  }
});

test('an import on a signed-in device (owner kept) replaces progress on merge', () => {
  // app.js replaceState stamps the device's owner on the imported state, so both copies are owned
  // and the import's resetAt wins over the older signed-in copy.
  const signedIn = st({ cloudOwner: 'u1', updatedAt: T(8), days: { 1: rec(T(1)), 2: rec(T(2)), 3: rec(T(3)), 4: rec(T(4)) } });
  const imported = st({ cloudOwner: 'u1', updatedAt: T(9), resetAt: T(9), days: { 1: rec(T(1)) } });
  for (const out of [mergeStates(imported, signedIn), mergeStates(signedIn, imported)]) {
    assert.deepEqual(Object.keys(out.days), ['1']);
    assert.equal(out.cloudOwner, 'u1');
  }
});

// ---------- two accounts never mix ----------

test('mergeStates never unions copies owned by different accounts: theirs wins', () => {
  const a = st({ seed: 1, cloudOwner: 'u1', updatedAt: T(9), days: { 1: rec(T(1)) } });
  const b = st({ seed: 2, cloudOwner: 'u2', updatedAt: T(2), days: { 2: rec(T(2)) } });
  assert.deepEqual(mergeStates(a, b), b);
  assert.deepEqual(mergeStates(b, a), a);
});

test('a tab holding another account\'s copy sets it aside and adopts storage', async () => {
  const { syncTab, saveTab, SET_ASIDE_PREFIX, readSetAside } = await import('../js/store.js');
  const storage = mem();
  const u1 = st({ seed: 1, cloudOwner: 'u1', updatedAt: T(3), days: { 1: rec(T(1)), 2: rec(T(2)) } });
  save(u1, storage);
  const A = { state: u1, lastSync: syncToken(u1) };
  const B = { state: { ...u1, days: { ...u1.days, 3: rec(T(3)) } }, lastSync: syncToken(u1) }; // B has an unsaved day
  // Tab A sets u1's progress aside (stash) and loads u2's.
  storage.setItem(`${SET_ASIDE_PREFIX}u1`, JSON.stringify(u1));
  const u2 = st({ seed: 9, cloudOwner: 'u2', updatedAt: T(4), days: { 7: rec(T(4)) } });
  A.state = u2;
  saveTab(A, P, storage, { now: Date.parse(T(5)), skipSync: true });
  // Tab B saves next.
  assert.equal(syncTab(B, P, storage), true);
  assert.equal(B.state.cloudOwner, 'u2');
  assert.deepEqual(Object.keys(B.state.days), ['7']);
  saveTab(B, P, storage, { now: Date.parse(T(6)) });
  const stored = peek(P, storage);
  assert.equal(stored.cloudOwner, 'u2');
  assert.deepEqual(Object.keys(stored.days), ['7']);
  const aside = readSetAside(P, 'u1', storage);
  assert.deepEqual(Object.keys(aside.days).sort(), ['1', '2', '3'], 'B\'s unsaved day joins the stash');
  assert.equal(aside.cloudOwner, 'u1');
});

test('syncTab and saveTab report an account switch so the app can stop the old workout', async () => {
  const { syncTab, saveTab, readSetAside } = await import('../js/store.js');
  const storage = mem();
  const live = { day: 3, index: 2, remaining: 10, startedOn: '2026-12-03', practice: false };
  const u1 = st({ seed: 1, cloudOwner: 'u1', updatedAt: T(3), days: { 1: rec(T(1)) }, session: live });
  save(st({ seed: 9, cloudOwner: 'u2', updatedAt: T(4), days: { 7: rec(T(4)) } }), storage);
  const keepCalls = [];
  const keep = (prev, next) => { keepCalls.push(next.cloudOwner); return { ...next, session: prev.session }; };

  const viaSync = { state: u1, lastSync: syncToken(u1) };
  assert.equal(syncTab(viaSync, P, storage, keep), true);
  assert.equal(viaSync.switched, true);
  assert.equal(viaSync.state.session, null, 'the old account\'s workout is not carried over');

  const viaSave = { state: { ...u1, days: { ...u1.days, 3: rec(T(5)) } }, lastSync: syncToken(u1) };
  saveTab(viaSave, P, storage, { now: Date.parse(T(6)), keep });
  assert.equal(viaSave.switched, true);
  assert.equal(viaSave.state.cloudOwner, 'u2');
  assert.deepEqual(Object.keys(peek(P, storage).days), ['7']);
  assert.ok(readSetAside(P, 'u1', storage).days[3], 'the day finished in the old tab is kept aside');
  assert.deepEqual(keepCalls, [], 'keep never moves a session across accounts');

  const same = { state: peek(P, storage), lastSync: null };
  syncTab(same, P, storage, keep);
  assert.equal(same.switched, undefined);
});
