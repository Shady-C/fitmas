import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, totalRemaining, createCues, wakeLock, planStart, sessionStarted, countsAsDone, workSeconds, workBefore, WORK_SHARE } from '../js/player.js';

// [10 s work perSide, 5 s rest, 10 s work]
const TL = [
  { block: 'strength', kind: 'work', name: 'Split squat', cue: '', seconds: 10, perSide: true, round: 1, rounds: 2, slot: 0 },
  { block: 'strength', kind: 'rest', name: 'Rest', cue: '', seconds: 5, perSide: false, round: 1, rounds: 2, slot: 0 },
  { block: 'strength', kind: 'work', name: 'Push-up', cue: '', seconds: 10, perSide: false, round: 1, rounds: 2, slot: 1 },
];

const types = (evs) => evs.map((e) => e.type);
const has = (evs, type) => evs.some((e) => e.type === type);

test('a new session waits at the start, paused, with the full first segment', () => {
  const s = createSession(TL);
  assert.equal(s.index, 0);
  assert.equal(s.remaining, 10);
  assert.equal(s.paused, true);
  assert.equal(s.done, false);
  assert.deepEqual(s.tick(5000), [], 'ticking while paused does nothing');
  assert.equal(s.remaining, 10);
});

test('ticking advances by wall-clock milliseconds, not by call count', () => {
  const a = createSession(TL);
  a.resume(0);
  a.tick(2500);
  const b = createSession(TL);
  b.resume(0);
  for (let t = 10; t <= 2500; t += 10) b.tick(t);
  assert.equal(a.remaining, 7.5);
  assert.equal(b.remaining, 7.5);
  a.tick(2500);
  a.tick(2500);
  assert.equal(a.remaining, 7.5, 'repeated ticks at the same time change nothing');
});

test('emits second events as the displayed second changes', () => {
  const s = createSession(TL);
  s.resume(0);
  assert.ok(has(s.tick(1000), 'second'));
  assert.ok(!has(s.tick(1400), 'second'), 'still showing 9');
  assert.ok(has(s.tick(2001), 'second'));
});

test('emits countdown at 3, 2 and 1 seconds left, then segment on change', () => {
  const s = createSession(TL);
  s.resume(0);
  const counts = [];
  const segs = [];
  for (let t = 100; t <= 10000; t += 100) {
    for (const e of s.tick(t)) {
      if (e.type === 'countdown') counts.push([e.left, t]);
      if (e.type === 'segment') segs.push([e.index, t]);
    }
  }
  assert.deepEqual(counts, [[3, 7000], [2, 8000], [1, 9000]]);
  assert.deepEqual(segs, [[1, 10000]]);
  assert.equal(s.index, 1);
  assert.equal(s.remaining, 5);
});

test('emits half exactly once at the perSide midpoint, never on other segments', () => {
  const s = createSession(TL);
  s.resume(0);
  const halves = [];
  for (let t = 250; t <= 25000; t += 250) {
    for (const e of s.tick(t)) if (e.type === 'half') halves.push([e.index, t]);
  }
  assert.deepEqual(halves, [[0, 5000]]);
});

test('emits done after the last segment and stops', () => {
  const s = createSession(TL);
  s.resume(0);
  s.tick(15000);
  assert.equal(s.index, 2);
  const evs = s.tick(25000);
  assert.ok(has(evs, 'done'));
  assert.equal(s.done, true);
  assert.equal(s.index, 2);
  assert.equal(s.remaining, 0);
  assert.deepEqual(s.tick(40000), [], 'a finished session emits nothing more');
  assert.equal(totalRemaining(TL, s), 0);
});

test('pause, a 60 s gap, then resume keeps remaining unchanged', () => {
  const s = createSession(TL);
  s.resume(1000);
  s.tick(4000);
  s.pause(4500);
  assert.equal(s.paused, true);
  assert.equal(s.remaining, 6.5);
  assert.deepEqual(s.tick(30000), []);
  s.resume(64500);
  assert.equal(s.remaining, 6.5);
  s.tick(65500);
  assert.equal(s.remaining, 5.5);
});

test('next and prev move whole segments and clamp at the ends', () => {
  const s = createSession(TL);
  s.prev(0);
  assert.equal(s.index, 0);
  assert.equal(s.remaining, 10);
  assert.ok(has(s.next(0), 'segment'));
  assert.equal(s.index, 1);
  assert.equal(s.remaining, 5);
  s.next(0);
  assert.equal(s.index, 2);
  s.prev(0);
  assert.equal(s.index, 1);
  assert.equal(s.remaining, 5, 'prev starts the previous segment from the top');
  s.next(0);
  const end = s.next(0);
  assert.ok(has(end, 'done'), 'next on the last segment finishes the workout');
  assert.equal(s.done, true);
  assert.equal(s.index, 2);
  assert.deepEqual(s.next(0), [], 'and stays clamped there');
  assert.equal(s.index, 2);
});

test('next while running keeps the clock running from the new segment', () => {
  const s = createSession(TL);
  s.resume(0);
  s.tick(3000);
  s.next(3000);
  s.tick(4000);
  assert.equal(s.index, 1);
  assert.equal(s.remaining, 4);
});

test('a single late tick spanning two segments lands on the right segment and remaining', () => {
  const s = createSession(TL);
  s.resume(0);
  s.tick(2000);
  const evs = s.tick(18000); // 16 s later: 8 s left of seg 0, 5 s of rest, 3 s into seg 2
  assert.equal(s.index, 2);
  assert.equal(s.remaining, 7);
  assert.deepEqual(types(evs).filter((t) => t === 'segment'), ['segment', 'segment']);
  assert.ok(!has(evs, 'half'), 'stale cues for skipped-past segments are dropped');
  assert.ok(!has(evs, 'countdown'));
  assert.equal(evs.filter((e) => e.type === 'segment').pop().index, 2);
});

test('one late tick across several countdown seconds yields a single countdown event', () => {
  const s = createSession(TL);
  s.resume(0);
  s.tick(6500); // 3.5 s left
  const evs = s.tick(9200); // crosses 3, 2 and 1 in one go: 0.8 s left
  const counts = evs.filter((e) => e.type === 'countdown');
  assert.equal(counts.length, 1);
  assert.equal(counts[0].left, 1);
});

test('snapshot restores into an identical session', () => {
  const s = createSession(TL);
  s.resume(0);
  s.tick(12300);
  const snap = s.snapshot();
  assert.deepEqual(Object.keys(snap).sort(), ['index', 'remaining', 'worked']);
  const r = createSession(TL, snap);
  assert.equal(r.index, s.index);
  assert.equal(r.remaining, s.remaining);
  assert.equal(r.paused, true);
  assert.equal(totalRemaining(TL, r), totalRemaining(TL, s));
  r.resume(0);
  s.tick(13300);
  r.tick(1000);
  assert.equal(r.remaining, s.remaining);
});

test('createSession tolerates null remaining and out-of-range snapshots', () => {
  assert.equal(createSession(TL, { index: 1, remaining: null }).remaining, 5);
  const far = createSession(TL, { index: 99, remaining: 3 });
  assert.equal(far.index, 2);
  const big = createSession(TL, { index: 0, remaining: 500 });
  assert.equal(big.remaining, 10);
  assert.equal(createSession(TL, { index: -4, remaining: -1 }).index, 0);
});

test('totalRemaining counts the current segment plus everything after it', () => {
  const s = createSession(TL);
  assert.equal(totalRemaining(TL, s), 25);
  s.resume(0);
  s.tick(12000);
  assert.equal(totalRemaining(TL, s), 13);
});

test('cues and wake lock are safe no-ops in Node', async () => {
  const cues = createCues({ sound: true, vibrate: true });
  assert.doesNotThrow(() => cues.unlock());
  for (const k of ['tick', 'work', 'rest', 'half', 'finish', 'nonsense']) assert.doesNotThrow(() => cues.beep(k));
  const lock = wakeLock();
  await assert.doesNotReject(async () => lock.request());
  await assert.doesNotReject(async () => lock.release());
});

// ---------- which session slot Start uses ----------

const real = (day, index = 0, remaining = null) => ({ day, index, remaining, startedOn: '2026-12-08', practice: false });

test('practice never takes the saved real-session slot', () => {
  const saved = real(8, 5, 12);
  const d = planStart(saved, 1, { practice: true, startedOn: '2026-11-28' });
  assert.equal(d.slot, 'practice');
  assert.deepEqual(d.session, { day: 1, index: 0, remaining: null, startedOn: '2026-11-28', practice: true });
  assert.deepEqual(saved, real(8, 5, 12), 'saved session untouched');
});

test('a real start resumes the same day, asks before replacing another started day, else starts fresh', () => {
  assert.equal(planStart(real(8, 5, 12), 8, { startedOn: '2026-12-08' }).action, 'resume');
  assert.deepEqual(planStart(real(8, 5, 12), 7, { startedOn: '2026-12-08' }), { slot: 'real', action: 'confirm', other: 8 });
  assert.deepEqual(planStart(real(8, 0, 21), 7, { startedOn: '2026-12-08' }).action, 'confirm', 'paused in the first segment still counts');
  const replaced = planStart(real(8, 5, 12), 7, { startedOn: '2026-12-08', confirmed: true });
  assert.equal(replaced.action, 'new');
  assert.equal(replaced.session.day, 7);
  assert.equal(planStart(real(8), 7, { startedOn: '2026-12-08' }).action, 'new', 'an unstarted session is not worth asking about');
  assert.equal(planStart(null, 7, { startedOn: '2026-12-08' }).action, 'new');
  const legacy = { ...real(1, 3, 4), practice: true };
  assert.equal(planStart(legacy, 8, { startedOn: '2026-12-08' }).action, 'new', 'an old persisted practice session never blocks');
});

test('sessionStarted means Go was pressed or the position moved', () => {
  assert.equal(sessionStarted(null), false);
  assert.equal(sessionStarted(real(8)), false);
  assert.equal(sessionStarted(real(8, 0, 30)), true);
  assert.equal(sessionStarted(real(8, 2, null)), true);
  assert.equal(sessionStarted({ ...real(8, 2, 3), practice: true }), false);
});

// ---------- suspended page: a late tick never fast-forwards ----------

test('a tick more than the max gap after the last one pauses at the last position instead of spending it', async () => {
  const { MAX_TICK_GAP_MS } = await import('../js/player.js');
  assert.equal(MAX_TICK_GAP_MS, 3000);
  const s = createSession(TL, { maxGapMs: MAX_TICK_GAP_MS });
  s.resume(0);
  s.tick(1000);
  assert.equal(s.remaining, 9);
  const evs = s.tick(1000 + 3 * 60 * 60 * 1000); // three hours later, e.g. a laptop lid closed
  assert.deepEqual(types(evs), ['suspended']);
  assert.equal(s.paused, true);
  assert.equal(s.done, false);
  assert.equal(s.index, 0);
  assert.equal(s.remaining, 9, 'nothing of the gap was spent');
  assert.deepEqual(s.tick(20000000), [], 'paused: later ticks do nothing');
  s.resume(50000);
  s.tick(51000);
  assert.equal(s.remaining, 8, 'resume carries on from the saved spot');
});

test('a gap up to the max is spent normally; pause after a long gap does not advance', () => {
  const s = createSession(TL, { maxGapMs: 3000 });
  s.resume(0);
  s.tick(3000);
  assert.equal(s.remaining, 7);
  s.tick(6000);
  assert.equal(s.remaining, 4);
  const evs = s.pause(60000);
  assert.deepEqual(types(evs), ['suspended']);
  assert.equal(s.remaining, 4);
  assert.equal(s.paused, true);
  const step = createSession(TL, { maxGapMs: 3000 });
  step.resume(0);
  const nx = step.next(10000);
  assert.ok(has(nx, 'suspended'));
  assert.equal(step.index, 1, 'skip still moves on, without spending the gap');
  assert.equal(step.paused, true);
});

test('without maxGapMs the engine keeps spending the whole gap (tests and replays)', () => {
  const s = createSession(TL);
  s.resume(0);
  s.tick(18000);
  assert.equal(s.index, 2);
});

// ---------- a saved workout resumed days later ----------

test('freshStartedOn keeps the start date for a next-day finish, moves it to today after that', async () => {
  const { freshStartedOn } = await import('../js/player.js');
  const s = real(8, 5, 12); // startedOn 2026-12-08
  assert.equal(freshStartedOn(s, '2026-12-08'), s);
  assert.equal(freshStartedOn(s, '2026-12-09'), s, 'finishing the next morning still counts for the day');
  assert.deepEqual(freshStartedOn(s, '2026-12-10'), { ...s, startedOn: '2026-12-10' });
  assert.deepEqual(freshStartedOn(s, '2027-01-02'), { ...s, startedOn: '2027-01-02' });
  assert.equal(freshStartedOn(null, '2026-12-10'), null);
  const p = { ...s, practice: true };
  assert.equal(freshStartedOn(p, '2026-12-20'), p);
});

test('planStart resumes a stale session with today as its start date', () => {
  const d = planStart(real(8, 5, 12), 8, { startedOn: '2026-12-11' });
  assert.equal(d.action, 'resume');
  assert.equal(d.session.startedOn, '2026-12-11');
  assert.equal(d.session.index, 5, 'the spot is kept');
  assert.equal(planStart(real(8, 5, 12), 8, { startedOn: '2026-12-09' }).session.startedOn, '2026-12-08');
});

test('wakeLock.request reports whether the screen is kept awake', async () => {
  assert.equal(wakeLock().supported, false);
  assert.equal(await wakeLock().request(), false, 'no API in Node');
  const nav = globalThis.navigator;
  const set = (v) => Object.defineProperty(nav, 'wakeLock', { value: v, configurable: true, writable: true });
  try {
    set({ request: async () => { throw new Error('NotAllowedError'); } });
    const refused = wakeLock();
    assert.equal(refused.supported, true);
    assert.equal(await refused.request(), false);
    set({ request: async () => ({ released: false, release: async () => {} }) });
    assert.equal(await wakeLock().request(), true);
  } finally {
    delete nav.wakeLock;
  }
});

test('worked counts only clock time in work segments; Skip and rest add nothing', () => {
  const s = createSession(TL);
  s.resume(0);
  s.tick(4000); // 4 s of work
  assert.equal(s.worked, 4);
  s.next(4000); // skip the rest of the work: nothing
  assert.equal(s.index, 1);
  s.tick(9000); // the 5 s rest runs out exactly: rest is not work
  assert.equal(s.index, 2);
  assert.equal(s.worked, 4);
  s.tick(12000); // 3 s into the push-ups
  assert.equal(s.worked, 7);
  s.next(12000);
  assert.equal(s.done, true);
  assert.equal(s.worked, 7, 'the skip at the end adds nothing');
  assert.equal(createSession(TL, s.snapshot()).worked, 7, 'the snapshot carries it');
  assert.equal(createSession(TL, { worked: -3 }).worked, 0);
  assert.equal(createSession(TL, { worked: NaN }).worked, 0);
});

test('skipping straight through never counts as done; half the work does', () => {
  const s = createSession(TL);
  s.resume(0);
  for (let k = 0; k < 3; k++) s.next(100 * k);
  assert.equal(s.done, true);
  assert.equal(countsAsDone(TL, s.worked), false, 'skipped to the end');
  assert.equal(workSeconds(TL), 20);
  assert.equal(WORK_SHARE, 0.5);
  assert.equal(countsAsDone(TL, 9.9), false);
  assert.equal(countsAsDone(TL, 10), true);
  assert.equal(countsAsDone(TL, undefined), false);
  const full = createSession(TL);
  full.resume(0);
  full.tick(25000);
  assert.equal(full.done, true);
  assert.equal(countsAsDone(TL, full.worked), true, 'a workout run to the end counts');
  assert.equal(workBefore(TL, 0), 0);
  assert.equal(workBefore(TL, 2), 10, 'a spot saved before worked was stored keeps the work behind it');
});
