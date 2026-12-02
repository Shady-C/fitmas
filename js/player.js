// Fitmas session engine plus audio, vibration and wake-lock helpers.
// The engine is DOM-free and never reads a clock: every call takes `nowMs`, so it
// steps by wall-clock time (not tick count) and is fully testable in Node.
// createCues and wakeLock are safe no-ops where WebAudio, vibrate or Wake Lock are missing.

// Events returned by tick/next/prev/pause:
//   { type: 'second', index }            the displayed whole second changed
//   { type: 'countdown', index, left }   3, 2 or 1 seconds left in the segment
//   { type: 'half', index }              midpoint of a perSide segment ("switch sides")
//   { type: 'segment', index }           a new segment started (index is the new one)
//   { type: 'done' }                     the last segment ended
//   { type: 'suspended' }                the gap since the last tick was over maxGapMs: the
//                                        session paused where that last tick left it
// `worked` counts the seconds the clock actually ran through work segments (Skip and Back spend
// none), so a workout skipped to the end can be told from one that was done (see countsAsDone).
// `maxGapMs` caps how much wall-clock time one tick may spend. A page that was frozen or
// suspended (lid closed, tab frozen) wakes up paused instead of fast-forwarding the workout.
export const MAX_TICK_GAP_MS = 3000;

export function createSession(timeline, { index = 0, remaining, worked = 0, maxGapMs = Infinity } = {}) {
  const last = Math.max(timeline.length - 1, 0);
  const full = (i) => Math.round(((timeline[i] && timeline[i].seconds) || 0) * 1000);
  let i = Number.isInteger(index) ? Math.min(Math.max(index, 0), last) : 0;
  let left = typeof remaining === 'number' && Number.isFinite(remaining) && remaining >= 0
    ? Math.min(Math.round(remaining * 1000), full(i)) : full(i);
  let paused = true;
  let done = timeline.length === 0;
  let since = null; // ms timestamp the running clock was last read at
  let workMs = typeof worked === 'number' && Number.isFinite(worked) && worked > 0 ? Math.round(worked * 1000) : 0;

  const secs = (ms) => Math.ceil(ms / 1000);

  // Spend `ms` of wall-clock time, crossing segment boundaries as needed.
  function spend(ms) {
    const events = [];
    let cues = []; // second/countdown/half for the segment we end up in only
    while (ms > 0 && !done) {
      const before = left;
      const used = Math.min(ms, left);
      left -= used;
      ms -= used;
      const seg = timeline[i];
      if (seg.kind === 'work') workMs += used;
      if (secs(before) !== secs(left)) cues.push({ type: 'second', index: i });
      for (const k of [3, 2, 1]) {
        if (before > k * 1000 && left <= k * 1000 && left > 0) cues.push({ type: 'countdown', index: i, left: k });
      }
      const half = full(i) / 2;
      if (seg.perSide && before > half && left <= half && left > 0) cues.push({ type: 'half', index: i });
      if (left > 0) break;
      cues = [];
      if (i >= last) {
        done = true;
        paused = true;
        since = null;
        events.push({ type: 'done' });
      } else {
        i += 1;
        left = full(i);
        events.push({ type: 'segment', index: i });
      }
    }
    // A late tick can cross several countdown seconds at once: keep only the latest one.
    const lastCount = cues.filter((e) => e.type === 'countdown').pop();
    cues = cues.filter((e) => e.type !== 'countdown' || e === lastCount);
    return [...events, ...cues];
  }

  function advance(nowMs) {
    if (paused || done || since === null) return [];
    const ms = Math.max(0, nowMs - since);
    if (ms > maxGapMs) {
      paused = true;
      since = null;
      return [{ type: 'suspended' }];
    }
    since = nowMs;
    return spend(ms);
  }

  function jump(to, nowMs) {
    const events = advance(nowMs);
    if (done) return events;
    i = to;
    left = full(i);
    if (!paused) since = nowMs;
    return [...events, { type: 'segment', index: i }];
  }

  return {
    get index() { return i; },
    get remaining() { return left / 1000; },
    get paused() { return paused; },
    get done() { return done; },
    get segment() { return timeline[i]; },
    get worked() { return workMs / 1000; },
    tick: (nowMs) => advance(nowMs),
    pause(nowMs) {
      const events = advance(nowMs);
      paused = true;
      since = null;
      return events;
    },
    resume(nowMs) {
      if (done) return [];
      paused = false;
      since = nowMs;
      return [];
    },
    next(nowMs) {
      if (done) return [];
      if (i >= last) {
        advance(nowMs);
        if (done) return [];
        left = 0;
        done = true;
        paused = true;
        since = null;
        return [{ type: 'done' }];
      }
      return jump(i + 1, nowMs);
    },
    prev(nowMs) {
      if (done) return [];
      return jump(Math.max(i - 1, 0), nowMs);
    },
    snapshot: () => ({ index: i, remaining: left / 1000, worked: workMs / 1000 }),
  };
}

// ---------- did it count ----------

// A finished workout logs the day only if at least this share of its work time was actually
// worked. Rest and skipped time don't count towards it; time worked after Back or on a second go does.
export const WORK_SHARE = 0.5;

export const workSeconds = (timeline) => timeline.reduce((a, seg) => a + (seg.kind === 'work' ? seg.seconds : 0), 0);

// Work seconds before segment `index`: the credit for a session saved before `worked` was stored.
export const workBefore = (timeline, index) => workSeconds(timeline.slice(0, Math.max(0, index)));

export function countsAsDone(timeline, worked) {
  const need = workSeconds(timeline) * WORK_SHARE;
  return (Number(worked) || 0) + 1e-9 >= need;
}

// ---------- which session slot ----------

// A saved real session that the player has actually run (Go pressed, or moved past the start).
export const sessionStarted = (s) => !!s && !s.practice
  && (s.index > 0 || (s.remaining !== null && s.remaining !== undefined));

// What pressing Start does. `saved` is state.session (the one persisted real-session slot).
// Practice runs never touch that slot; replacing another day's started session needs a confirm.
//   { slot: 'practice', action: 'new', session }
//   { slot: 'real', action: 'resume', session } | { slot: 'real', action: 'confirm', other }
//   { slot: 'real', action: 'new', session }
export function planStart(saved, n, { practice = false, startedOn, confirmed = false } = {}) {
  const fresh = (day, p) => ({ day, index: 0, remaining: null, startedOn, practice: p });
  if (practice) return { slot: 'practice', action: 'new', session: fresh(1, true) };
  const real = saved && !saved.practice ? saved : null;
  if (real && real.day === n) return { slot: 'real', action: 'resume', session: freshStartedOn(real, startedOn) };
  if (real && sessionStarted(real) && !confirmed) return { slot: 'real', action: 'confirm', other: real.day };
  return { slot: 'real', action: 'new', session: fresh(n, false) };
}

// A saved workout keeps its start date (and so its on-time credit) if it is finished by the end
// of the next calendar day: that covers a workout auto-paused late at night. Resumed later than
// that, it counts from today, so a day started on time and finished days later is a make-up.
const epochDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function freshStartedOn(session, todayISO) {
  if (!session || session.practice || !ISO_DAY.test(session.startedOn || '') || !ISO_DAY.test(todayISO || '')) return session;
  return epochDay(todayISO) - epochDay(session.startedOn) > 1 ? { ...session, startedOn: todayISO } : session;
}

export function totalRemaining(timeline, session) {
  if (session.done) return 0;
  let s = session.remaining;
  for (let k = session.index + 1; k < timeline.length; k++) s += timeline[k].seconds;
  return s;
}

// ---------- audio and vibration ----------

// [frequency Hz, duration s, start offset s]
const TONES = {
  tick: [[880, 0.09, 0]],
  work: [[1320, 0.45, 0]],
  rest: [[520, 0.45, 0]],
  half: [[990, 0.12, 0], [990, 0.12, 0.2]],
  finish: [[784, 0.14, 0], [988, 0.14, 0.16], [1175, 0.14, 0.32], [1568, 0.5, 0.48]],
};
const BUZZ = { tick: 40, work: [180], rest: [90, 60, 90], half: [70, 70, 70], finish: [200, 100, 200, 100, 400] };

// `opts.sound` / `opts.vibrate` are read on every call, so a getter-backed object follows Settings live.
// One AudioContext for the whole page, created on the first unlock and reused by every session
// (browsers cap how many may exist).
let sharedAudio = null;

export function createCues(opts = {}) {
  let ctx = null;
  let unlocked = false; // set by the first user gesture in the player
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  const on = (k) => opts[k] !== false;

  function unlock() {
    unlocked = true;
    if (!on('sound') || !AC) return;
    try {
      if (!sharedAudio) sharedAudio = new AC();
      ctx = sharedAudio;
      // iOS leaves the context 'interrupted' after a lock or a call, not only 'suspended'.
      if (ctx.state !== 'running' && ctx.resume) ctx.resume().catch(() => {});
    } catch { ctx = null; }
  }

  function tone(freq, dur, offset) {
    const t = ctx.currentTime + offset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.18, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  function beep(kind) {
    if (!TONES[kind]) return;
    if (on('sound') && ctx) {
      try { TONES[kind].forEach(([f, d, o]) => tone(f, d, o)); } catch { /* audio is best effort */ }
    }
    const nav = globalThis.navigator;
    // Only after the player's first user gesture (the same moment audio unlocks), and only if the
    // browser agrees the page has had one: Chrome logs an error for vibrate() before that.
    const ua = nav && nav.userActivation;
    const activated = unlocked && (!ua || ua.hasBeenActive);
    if (on('vibrate') && activated && nav && typeof nav.vibrate === 'function') {
      try { nav.vibrate(BUZZ[kind]); } catch { /* ignore */ }
    }
  }

  return { beep, unlock };
}

// ---------- screen wake lock ----------

export function wakeLock() {
  let sentinel = null;
  let wanted = false;
  const api = () => {
    const nav = globalThis.navigator;
    return nav && nav.wakeLock && typeof nav.wakeLock.request === 'function' ? nav.wakeLock : null;
  };
  return {
    // Whether the browser offers the Wake Lock API at all.
    get supported() { return !!api(); },
    // Resolves true if the screen is being kept awake, false if the API is missing or refused.
    async request() {
      wanted = true;
      const wl = api();
      if (!wl) return false;
      if (sentinel && !sentinel.released) return true;
      try {
        const s = await wl.request('screen');
        if (wanted) sentinel = s; else s.release().catch(() => {});
        return true;
      } catch {
        sentinel = null;
        return false;
      }
    },
    async release() {
      wanted = false;
      const s = sentinel;
      sentinel = null;
      if (s && !s.released) {
        try { await s.release(); } catch { /* ignore */ }
      }
    },
  };
}
