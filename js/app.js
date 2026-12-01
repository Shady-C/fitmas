// Fitmas app shell: owns state, routing, events and the view context. Exports nothing.

import { PROGRAM } from './program.js';
import { buildPlan, newSeed, swapKeys, validateProgram } from './plan.js';
import {
  KEY, load, defaultState, exportJSON, readBackup, backupSummary, syncToken, syncTab, saveTab,
  stashBeforeImport, readBeforeImport, clearBeforeImport, undoImportAvailable, snoozeUntil, setBenchmarks,
  resetState, mergeStates,
} from './store.js';
import { createCloud, joinStart, validInvite, capName, NUDGED_KEY } from './cloud.js';
import { toISODate, dayStatus, completeDay, dateChangeNeedsConfirm } from './progress.js';
import { createSession, createCues, wakeLock, planStart, freshStartedOn, MAX_TICK_GAP_MS } from './player.js';
import { drawStory, storyBlob } from './story.js';
import * as views from './views.js';
import {
  sessionTimeline, sessionPosition, progressModel, mmss, freshAwards, resultDay, storyData,
} from './views-session.js';

const main = document.querySelector('main');
const toastEl = document.querySelector('#toast');
const ROUTES = ['today', 'calendar', 'day', 'player', 'done', 'story', 'progress', 'settings'];
const NAV_FOR = { day: 'calendar', done: 'today', story: 'today', player: 'today', privacy: 'settings', join: 'today' };

// ---------- "now", with ?debug&date=YYYY-MM-DD override ----------

const query = new URLSearchParams(location.search);
const debug = query.has('debug');
const ISO = /^\d{4}-\d{2}-\d{2}$/;
let fakeDate = debug && ISO.test(query.get('date') || '') ? query.get('date') : null;

function now() {
  const real = new Date();
  if (!fakeDate) return real;
  const [y, m, d] = fakeDate.split('-').map(Number);
  return new Date(y, m - 1, d, real.getHours(), real.getMinutes(), real.getSeconds());
}

// ---------- state ----------

function readStored() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

function initialState() {
  const raw = readStored();
  if (!raw) return defaultState(PROGRAM, newSeed());
  try {
    JSON.parse(raw);
  } catch {
    // Keep the unreadable copy instead of silently overwriting it.
    try { localStorage.setItem(`${KEY}.corrupt`, raw); } catch { /* ignore */ }
  }
  return load(PROGRAM);
}

let state = initialState();
let plan = null;
let planSeed = null;
let ui = {};
let toastTimer = null;

function currentPlan() {
  if (!plan || planSeed !== state.seed) {
    plan = buildPlan(PROGRAM, state.seed);
    planSeed = state.seed;
  }
  return plan;
}

// ---------- saving, and staying in step with other tabs ----------
// Every save first picks up anything another tab (or this page before a back/forward restore)
// wrote since this tab last read or saved, so a stale copy never overwrites newer progress.
// Reset, import and undo are deliberate replacements: they skip the merge and set resetAt,
// which makes every older copy lose (see mergeStates in store.js).

// The save cycle itself (sync, stamp, merge, replace) lives in store.js as syncTab/saveTab, so
// the tests run it with two simulated tabs; this file only keeps the tab's place.
let lastSync = syncToken(state);

// A workout running in this tab owns the saved session slot.
function keepLiveSession(prev, next) {
  if (!live || live.practice) return next;
  if (next.seed !== prev.seed) { dropLive(); return next; }
  return { ...next, session: prev.session };
}

// Re-read storage and merge it in. True if anything came in.
function syncFromStorage() {
  const tab = { state, lastSync };
  const changed = syncTab(tab, PROGRAM, undefined, keepLiveSession);
  adoptTab(tab);
  return changed;
}

// Every syncTab/saveTab result comes through here. If another tab switched this device to
// another account, this tab's copy was set aside (store.js): stop whatever still runs on it.
function adoptTab(tab) {
  state = tab.state;
  lastSync = tab.lastSync;
  if (tab.switched) leaveOldProgress();
}

// sync: false for the startup save, which only writes back what was loaded (and migrated): it
// must not push on every page load. The next real change marks the cloud copy dirty.
function persist({ replace = false, next = null, sync = true } = {}) {
  const tab = { state, lastSync };
  const ok = saveTab(tab, PROGRAM, undefined, { replace, next, keep: keepLiveSession });
  adoptTab(tab);
  if (!ok) toast('Could not save on this device. Export a backup from Settings.');
  if (sync) cloudDirty();
}

// One-shot Settings messages: shown after the change that set them, cleared by the next change.
const MSG_KEYS = ['dateMsg', 'importOk', 'importError', 'exportOk', 'cloudMsg'];

function commit(opts = {}) {
  if (!opts.keepMsg) MSG_KEYS.forEach((k) => { delete ui[k]; });
  persist();
  render(opts);
}

function toast(text, ms = 4500) {
  clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastTimer = setTimeout(() => { toastEl.textContent = ''; }, ms);
}

// ---------- routing and rendering ----------

function route() {
  const [name, param = null] = location.hash.replace(/^#\/?/, '').split('/');
  const known = ROUTES.includes(name) || ((name === 'privacy' || name === 'join') && cloud.status().mode !== 'off');
  return known ? { name, param } : { name: 'today', param: null };
}

const ctxFor = (param = null, extra = null, st = state) => views.makeCtx({
  program: PROGRAM, state: st, now: now(), param, plan: currentPlan(), ui: { ...ui, ...extra, cloud: cloudView(), cloudBusy, crew: crewView() },
});

// Remember which control had focus so a re-render does not throw keyboard users to the top.
function focusKey() {
  const el = document.activeElement;
  if (!el || !main.contains(el)) return null;
  if (el.dataset.act) return `[data-act="${el.dataset.act}"]${el.dataset.slot ? `[data-slot="${el.dataset.slot}"]` : ''}${el.dataset.user ? `[data-user="${CSS.escape(el.dataset.user)}"]` : ''}`;
  if (el.id) return `#${CSS.escape(el.id)}`;
  if (el.name) return `[name="${el.name}"]${el.type === 'radio' ? `[value="${el.value}"]` : ''}`;
  return el; // no stable selector: keep it if it survives the render, else fall back to main
}

function render({ focus = false, keepFocus = false } = {}) {
  const { name, param } = route();
  if ((name === 'done' || name === 'story') && !beforeResult(name, param)) return;
  let extra = null;
  if (name === 'player' && ensureLive()) {
    snapshotToState();
    const wakeNote = (!live.lock.supported || live.wakeRefused) && !wakeNoteDone;
    if (wakeNote && live.status !== 'running') live.wakeNoteShown = true;
    extra = { player: { status: live.status, confirmQuit: live.confirmQuit, flash: live.flash, resumed: live.resumed, wakeNote } };
    live.flash = false;
  }
  // The player is the whole screen: no site header, nav or footer (it has its own top line).
  document.body.classList.toggle('is-playing', name === 'player' && !!live);
  if (name === 'settings') extra = { undoImport: undoState() };
  if (name === 'join') extra = { invite: inviteFor(param) };
  if (name === 'today' && !crewFresh()) loadCrew();
  const key = keepFocus ? focusKey() : null;
  pendingRender = false;
  let html;
  try {
    html = views[name](ctxFor(param, extra, name === 'player' ? playerState() : state));
  } catch (err) {
    console.error(err); // eslint-disable-line no-console
    html = `<section class="wrap page"><div class="narrow stack"><p class="kicker">Something broke</p>
      <h1>Something went wrong.</h1><p>This screen failed to draw. Your progress is safe on this device.</p>
      <p class="fine">${views.esc(err && err.message)}</p><a class="btn" href="#today">Back to Today</a></div></section>`;
  }
  const oldPlayer = name === 'player' ? main.querySelector('[data-player]') : null;
  if (!oldPlayer || !patchPlayer(oldPlayer, html)) main.innerHTML = html;
  const tab = NAV_FOR[name] || name;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const h1 = main.querySelector('h1');
  document.title = `Fitmas · ${h1 ? h1.textContent.trim() : 'The Final Push'}`;
  if (key) {
    // If the control that had focus is gone, keep keyboard users inside the page.
    const el = typeof key === 'string' ? main.querySelector(key) : (key.isConnected ? key : null);
    if (el !== document.activeElement) (el || main).focus({ preventScroll: true });
  } else if (focus) {
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  if (name === 'player') afterPlayerRender();
  if (name === 'story') afterStoryRender(param);
}

// Segment changes re-render the player, but in place: each [data-part] is swapped only when
// its markup changed, so the aria-live label region keeps its identity and gets announced.
function patchPlayer(old, html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const fresh = tpl.content.querySelector('[data-player]');
  if (!fresh) return false;
  old.className = fresh.className;
  fresh.querySelectorAll('[data-part]').forEach((part) => {
    const mine = old.querySelector(`[data-part="${part.dataset.part}"]`);
    if (mine && mine.innerHTML !== part.innerHTML) mine.innerHTML = part.innerHTML;
  });
  return true;
}

// #done/N and #story/N need a finished day; otherwise go to #day/N. On the result screen,
// newly earned badges and ranks are captured once (for the callout) and marked seen.
function beforeResult(name, param) {
  const n = resultDay(ctxFor(param));
  if (!state.days[n]) {
    location.replace(`#day/${n}`);
    return false;
  }
  if (name === 'done' && !(ui.fresh && ui.fresh.day === n)) {
    ui.fresh = { day: n, list: [] };
    markFresh();
  }
  return true;
}

function markFresh() {
  const list = freshAwards(PROGRAM, state, now());
  if (!list.length) return;
  if (ui.fresh) ui.fresh.list = [...ui.fresh.list, ...list];
  state.badgesSeen = [...state.badgesSeen, ...list.map((a) => a.id)];
  persist();
}

function go(hash) {
  if (location.hash === `#${hash}`) render({ focus: true });
  else location.hash = hash;
}

// ---------- actions ----------

const todayISO = () => toISODate(now());

// Two session slots: the saved real session (state.session, persisted) and an in-memory practice
// run that never touches it. planStart decides which slot Start uses and when to ask first.
let practiceSession = null;
let playerSlot = 'real'; // which slot #player shows

function currentSession() {
  if (playerSlot === 'practice' && practiceSession) return practiceSession;
  playerSlot = 'real';
  return state.session;
}
function setCurrentSession(s) {
  if (playerSlot === 'practice') practiceSession = s; else state.session = s;
}
const playerState = () => (playerSlot === 'practice' && practiceSession ? { ...state, session: practiceSession } : state);

// A real workout resumes an existing session for the same day; a practice run always starts fresh.
function startSession(n, practice, confirmed = false) {
  const st = dayStatus(PROGRAM, state, n, now());
  if (practice ? n !== 1 : st !== 'today' && st !== 'missed') return;
  const d = planStart(state.session, n, { practice, startedOn: todayISO(), confirmed });
  if (d.action === 'confirm') {
    ui.replaceAsk = { day: n, other: d.other };
    render({ keepFocus: true });
    main.querySelector('[data-act="start-replace"]')?.focus();
    return;
  }
  ui.replaceAsk = null;
  if (d.action === 'resume' && d.session !== state.session) {
    state.session = d.session; // resumed days later: it now counts from today (freshStartedOn)
    persist();
  }
  if (d.slot === 'practice') {
    dropLive();
    practiceSession = d.session;
    playerSlot = 'practice';
  } else {
    playerSlot = 'real';
    if (d.action === 'new') {
      dropLive();
      state.session = d.session;
      persist();
    }
  }
  go('player');
}

// ---------- live player ----------
// `live` drives the session engine for state.session. The view describes a moment; this code
// ticks the clock, updates the timer/progress/time-left text in place, beeps, and saves.

let live = null;
let wakeNoteDone = false; // the "screen may dim" note is shown once per page load
const cueSettings = { get sound() { return state.settings.sound; }, get vibrate() { return state.settings.vibrate; } };
// Which workout the live engine is running. Not startedOn: resuming days later moves it to today.
const sessionKey = (s) => `${state.seed}|${s.day}|${s.practice}|${JSON.stringify(state.pendingSwaps[s.day] || {})}`;
const onPlayer = () => route().name === 'player';

function ensureLive() {
  const s = currentSession();
  if (!s || !Number.isInteger(s.day) || s.day < 1 || s.day > PROGRAM.totalDays) { dropLive(); return null; }
  if (live && live.key === sessionKey(s)) return live;
  dropLive();
  const timeline = sessionTimeline(ctxFor(), s.day);
  const pos = sessionPosition(timeline, s);
  live = {
    key: sessionKey(s), day: s.day, practice: s.practice, timeline,
    engine: createSession(timeline, { ...pos, maxGapMs: MAX_TICK_GAP_MS }),
    status: 'ready', confirmQuit: false, wasRunning: false, flash: false, wakeRefused: false, wakeNoteShown: false,
    resumed: pos.index > 0 || pos.remaining < timeline[0].seconds,
    cues: createCues(cueSettings), lock: wakeLock(), timer: null, savedAt: 0, els: null, shown: '',
  };
  return live;
}

function dropLive() {
  if (!live) return;
  // The page-wide AudioContext is shared and reused (see createCues), so nothing to close here.
  clearInterval(live.timer);
  clearTimeout(live.bannerTimer);
  live.lock.release();
  live = null;
}

// Writes the engine position into the active slot, but only once the player has actually been
// used (Go, Resume, Back or Skip), so opening the player alone never "starts" a session.
function snapshotToState() {
  const s = currentSession();
  if (!live || !s || live.key !== sessionKey(s) || !live.resumed) return;
  setCurrentSession({ ...s, ...live.engine.snapshot() });
}

function saveSnapshot() {
  snapshotToState();
  if (!live || !live.practice) persist();
  if (live) live.savedAt = Date.now();
}

function renderPlayer() { if (onPlayer()) render({ keepFocus: true }); }

function afterPlayerRender() {
  if (!live) return;
  const fills = {};
  main.querySelectorAll('[data-fill]').forEach((el) => { fills[el.dataset.fill] = el; });
  live.els = { timer: main.querySelector('[data-timer]'), left: main.querySelector('[data-left]'), bar: main.querySelector('[data-pbar]'), fills };
  live.shown = '';
  updateClock();
  clearInterval(live.timer);
  live.timer = live.status === 'running' ? setInterval(onTick, 200) : null;
}

// ---------- visual cues: they work with the sound off and on a silent iPhone ----------
// A full-player flash on every segment change and at the switch-sides point, the timer turned
// inside out for the last three seconds with a pulse each second, and a big Switch sides banner.
// With reduced motion the colour changes stay and the animation goes (css).

function restart(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth; // restart the animation
  el.classList.add(cls);
}

function flashPlayer() {
  const el = main.querySelector('.pl-flash');
  if (!el) return;
  restart(el, 'is-on');
  clearTimeout(flashPlayer.timer);
  flashPlayer.timer = setTimeout(() => el.classList.remove('is-on'), 800);
}

function updateClock() {
  if (!live || !live.els || !live.els.timer) return;
  const { engine, timeline, els } = live;
  const final = live.status === 'running' && engine.remaining > 0 && engine.remaining <= 3;
  els.timer.classList.toggle('is-final', final);
  const text = mmss(engine.remaining);
  const pm = progressModel(timeline, engine.index, engine.remaining, engine.done);
  if (text !== live.shown) {
    live.shown = text;
    els.timer.textContent = text;
    if (els.left) els.left.textContent = mmss(pm.left);
    if (els.bar) {
      els.bar.setAttribute('aria-valuenow', String(Math.round(pm.total - pm.left)));
      const v = els.bar.getAttribute('aria-valuetext') || '';
      els.bar.setAttribute('aria-valuetext', v.replace(/[\d:]+ left$/, `${mmss(pm.left)} left`));
    }
  }
  pm.blocks.forEach((b) => { if (els.fills[b.id]) els.fills[b.id].style.width = `${(b.fill * 100).toFixed(2)}%`; });
}

function onTick() {
  if (!live || live.status !== 'running') { if (live) clearInterval(live.timer); return; }
  handleEvents(live.engine.tick(Date.now()));
}

function handleEvents(evs) {
  if (!live) return;
  let changed = false;
  let segAt = null;
  let pulse = false;
  let half = false;
  for (const e of evs) {
    if (e.type === 'done') { finishLive(); return; }
    if (e.type === 'suspended') { suspendLive(); return; }
    if (e.type === 'countdown') { live.cues.beep('tick'); pulse = true; }
    if (e.type === 'half') { live.cues.beep('half'); live.flash = true; changed = true; half = true; }
    if (e.type === 'segment') { segAt = e.index; changed = true; }
  }
  if (segAt !== null && live.status === 'running') live.cues.beep(live.timeline[segAt].kind === 'work' ? 'work' : 'rest');
  if (changed) {
    saveSnapshot();
    renderPlayer();
    if (live && live.status === 'running') flashPlayer();
    if (half && live) {
      // The big banner shrinks back to the side chip after three seconds, without a redraw
      // (a redraw would announce the live region again).
      clearTimeout(live.bannerTimer);
      live.bannerTimer = setTimeout(() => main.querySelector('.pl-side.is-flash')?.classList.remove('is-flash'), 3000);
    }
  } else {
    if (pulse && live.els) restart(live.els.timer, 'is-pulse');
    updateClock();
    if (live.status === 'running' && Date.now() - live.savedAt >= 5000) saveSnapshot();
  }
}

// The page was frozen or asleep (no visibilitychange, e.g. a laptop lid): the engine paused at
// the last tick instead of spending the gap, so the workout never runs on unwatched.
function suspendLive() {
  if (!live) return;
  live.status = 'paused';
  clearInterval(live.timer);
  live.timer = null;
  live.lock.release();
  saveSnapshot();
  renderPlayer();
}

function pauseLive({ draw = true } = {}) {
  if (!live || live.status !== 'running') return;
  const evs = live.engine.pause(Date.now());
  if (evs.some((e) => e.type === 'done')) { finishLive(); return; }
  live.status = 'paused';
  clearInterval(live.timer);
  live.timer = null;
  live.lock.release();
  saveSnapshot();
  if (draw) renderPlayer();
}

function resumeLive() {
  if (!live) return;
  live.cues.unlock();
  if (live.engine.done) { finishLive(); return; }
  if (!live.practice && state.session) state.session = freshStartedOn(state.session, todayISO());
  live.engine.resume(Date.now());
  live.status = 'running';
  live.resumed = true;
  if (live.wakeNoteShown) wakeNoteDone = true;
  const mine = live;
  live.lock.request().then((ok) => { if (!ok && live === mine) live.wakeRefused = true; });
  // Beep only when a segment starts from its beginning, not on every unpause.
  const seg = live.engine.segment;
  if (live.engine.remaining >= seg.seconds) live.cues.beep(seg.kind === 'work' ? 'work' : 'rest');
  saveSnapshot();
  renderPlayer();
}

function stepLive(dir) {
  if (!live) return;
  live.cues.unlock();
  const evs = live.engine[dir](Date.now());
  if (evs.some((e) => e.type === 'done')) { finishLive(); return; }
  live.flash = false;
  live.resumed = true;
  if (dir === 'next') toast(ctxFor().coach('skip', { day: live.day }, `skip-${live.engine.index}`), 2500);
  handleEvents(evs);
}

function finishLive() {
  if (!live) return;
  const { day, practice } = live;
  live.cues.beep('finish');
  clearTimeout(toastTimer);
  toastEl.textContent = '';
  const startedOn = state.session ? state.session.startedOn : undefined;
  dropLive();
  if (practice) {
    practiceSession = null;
    playerSlot = 'real';
    toast('Practice run done. Not recorded. Day 1 will feel familiar.');
    go('today');
    return;
  }
  state = completeDay(PROGRAM, state, day, now(), startedOn);
  persist();
  go(`done/${day}`);
}

function quitLive() {
  if (!live) return;
  pauseLive({ draw: false });
  if (!live) return; // the pause tick crossed the end: finishLive already ran
  const { practice, day } = live;
  if (practice) {
    practiceSession = null;
    playerSlot = 'real';
  } else snapshotToState();
  dropLive();
  if (!practice) persist();
  const today = ctxFor().dayN === day;
  toast(practice ? 'Practice run ended.' : `Saved where you stopped. Resume it from ${today ? 'Today' : `Day ${day}`}.`);
  go(today || practice ? 'today' : `day/${day}`);
}

const PLAYER_ACTIONS = {
  'pl-toggle': () => {
    if (!live) return;
    live.cues.unlock();
    if (live.status === 'running') pauseLive(); else resumeLive();
  },
  'pl-back': (el) => { if (el.getAttribute('aria-disabled') !== 'true') stepLive('prev'); },
  'pl-skip': () => stepLive('next'),
  'pl-quit': () => {
    if (!live) return;
    live.wasRunning = live.status === 'running';
    pauseLive({ draw: false });
    if (!live) return; // finished during the pause tick
    live.confirmQuit = true;
    renderPlayer();
    main.querySelector('[data-act="pl-keep"]')?.focus();
  },
  'pl-keep': () => {
    if (!live) return;
    live.confirmQuit = false;
    if (live.wasRunning) resumeLive(); else renderPlayer();
    main.querySelector('[data-act="pl-toggle"]')?.focus();
  },
  'pl-quit-confirm': quitLive,
};

// ---------- result screen: notes and benchmarks ----------

function saveNotes(n, text, form) {
  const rec = state.days[n];
  if (!rec) return;
  const notes = String(text).slice(0, 2000);
  if (notes !== rec.notes) {
    state.days = { ...state.days, [n]: { ...rec, notes } };
    persist();
  }
  ui.notesOk = notes ? 'Notes saved.' : 'Notes cleared.';
  const msg = (form || main).querySelector('[data-notes-msg]');
  if (msg) msg.textContent = ui.notesOk;
  const field = form && form.elements.notes;
  if (field && field.value === text) field.defaultValue = text; // saved: no longer "edited"
}

// While typing: keep every valid number, leave invalid or half-typed boxes alone (no message,
// no redraw). The Save button still validates and reports.
function autosaveBench(n, form) {
  if (!state.days[n] || !PROGRAM.benchmarkDays.includes(n)) return;
  const values = {};
  const draft = {};
  const clean = [];
  for (const b of PROGRAM.benchmarks) {
    const input = form.elements[`bench-${b.id}`];
    if (!input) continue;
    const raw = input.value.trim();
    draft[b.id] = raw;
    if (input.validity && input.validity.badInput) continue;
    const had = typeof (state.benchmarks[n] || {})[b.id] === 'number';
    if (raw === '') { if (had) values[b.id] = null; clean.push(input); } else if (/^\d{1,3}$/.test(raw)) { values[b.id] = Number(raw); clean.push(input); }
  }
  ui.benchDraft = draft;
  const next = setBenchmarks(state, n, values);
  if (JSON.stringify(next.benchmarks[n]) !== JSON.stringify(state.benchmarks[n] || {})) {
    state.benchmarks = next.benchmarks;
    persist();
    markFresh();
  }
  clean.forEach((input) => { input.defaultValue = input.value; });
}

function saveBench(n, form) {
  if (!state.days[n] || !PROGRAM.benchmarkDays.includes(n)) return;
  const row = {};
  const draft = {};
  let bad = null;
  for (const b of PROGRAM.benchmarks) {
    const input = form.elements[`bench-${b.id}`];
    if (!input) continue;
    const raw = input.value.trim();
    draft[b.id] = raw;
    if ((input.validity && input.validity.badInput) || (raw !== '' && !/^\d{1,3}$/.test(raw))) bad = bad || b;
    else row[b.id] = raw === '' ? null : Number(raw); // empty clears (null, so the clear merges)
  }
  if (bad) { benchError(bad, draft); return; }
  ui.benchDraft = null;
  state.benchmarks = setBenchmarks(state, n, row).benchmarks;
  const kept = Object.values(row).filter((v) => typeof v === 'number').length;
  ui.benchError = null;
  ui.benchOk = kept ? `Saved ${kept} of ${PROGRAM.benchmarks.length} results.` : 'Results cleared.';
  persist();
  markFresh();
  render({ keepFocus: true });
}

function benchError(b, draft) {
  ui.benchOk = null;
  ui.benchDraft = draft;
  ui.benchError = `${b.name}: use a whole number from 0 to 999, or leave it empty. Nothing was saved.`;
  render({ keepFocus: true });
}

// ---------- story card ----------

let storyFile = null;

async function afterStoryRender(param) {
  const canvas = main.querySelector('canvas[data-story]');
  if (!canvas) return;
  const ctx = ctxFor(param);
  const n = resultDay(ctx);
  storyFile = null;
  try {
    await drawStory(canvas, storyData(ctx, n));
  } catch (err) {
    console.error(err); // eslint-disable-line no-console
    return;
  }
  const gone = () => !canvas.isConnected || route().name !== 'story';
  if (gone()) return; // the user moved on while the image loaded
  const share = main.querySelector('[data-act="story-share"]');
  if (!share || typeof File !== 'function' || !navigator.canShare) return;
  const blob = await storyBlob(canvas);
  if (!blob || gone()) return;
  const file = new File([blob], `fitmas-day-${String(n).padStart(2, '0')}.png`, { type: 'image/png' });
  try {
    if (navigator.canShare({ files: [file] })) { storyFile = file; share.hidden = false; }
  } catch { /* sharing files not supported */ }
}

async function downloadStory() {
  const canvas = main.querySelector('canvas[data-story]');
  if (!canvas) return;
  const blob = await storyBlob(canvas);
  if (!blob) { toast('Could not make the image on this browser.'); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `fitmas-day-${String(canvas.dataset.story).padStart(2, '0')}.png`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function shareStory() {
  if (!storyFile || !navigator.share) return;
  try {
    await navigator.share({ files: [storyFile], title: PROGRAM.title });
  } catch (err) {
    if (!err || err.name !== 'AbortError') toast('Sharing failed. Download the PNG instead.');
  }
}

function swap(n, slot) {
  if (!swapKeys(PROGRAM).includes(slot) || state.days[n]) return;
  const st = dayStatus(PROGRAM, state, n, now());
  if ((st !== 'today' && st !== 'missed') || views.swapsLocked(state, n)) return;
  const pending = state.pendingSwaps[n] || {};
  if (pending[slot]) return;
  state.pendingSwaps = { ...state.pendingSwaps, [n]: { ...pending, [slot]: 1 } };
  commit({ keepFocus: true });
  toast(ctxFor().coach('swap', { day: n }, `${n}-${slot}`));
}

function exportBackup() {
  state.lastExportAt = now().toISOString();
  persist();
  const blob = new Blob([exportJSON(state)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'fitmas-backup.json';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  clearBeforeImport(); // the new file is the safety copy now
  ui = { exportOk: 'Backup exported as fitmas-backup.json.' };
  render({ keepFocus: true });
  toast(ui.exportOk);
}

// Import is two steps: choosing a file shows what it holds next to what is here now;
// only "Replace my progress" replaces anything, and the old state is kept for Undo.
let pendingImport = null;

async function importBackup(input) {
  const file = input.files[0];
  ui = {};
  pendingImport = null;
  try {
    const b = readBackup(await file.text(), PROGRAM);
    pendingImport = b;
    ui.importAsk = {
      backup: { ...backupSummary(PROGRAM, b.state), exportedAt: b.exportedAt },
      current: backupSummary(PROGRAM, state),
    };
  } catch (err) {
    ui.importError = err && err.message ? err.message : 'Not a Fitmas backup';
  }
  input.value = ''; // choosing the same file again still fires change
  render({ keepFocus: true });
  main.querySelector('[data-act="import-confirm"]')?.focus();
}

function replaceState(next) {
  // Progress on this device belongs to whoever is signed in here, never to whoever exported a
  // backup: keeping the device's owner makes an import/undo replace (not merge) on sync.
  next = { ...next, cloudOwner: state.cloudOwner ?? null };
  dropLive();
  practiceSession = null;
  playerSlot = 'real';
  persist({ replace: true, next });
}

// Undo import: offered while no day has been finished since the import (store.undoImportAvailable).
// Once one has, the safety copy is dropped so it can never wipe that work. Returns the summary
// of what Undo would restore, or null.
function undoState() {
  const stash = readBeforeImport(PROGRAM);
  if (!stash) return null;
  if (!undoImportAvailable(stash, state)) { clearBeforeImport(); return null; }
  return { restore: backupSummary(PROGRAM, stash.state), asking: !!ui.undoAsk };
}

function confirmImport() {
  if (!pendingImport) return;
  if (!stashBeforeImport(state, undefined, pendingImport.state)) {
    ui = { importError: 'Could not keep a copy of your current progress on this device' };
    pendingImport = null;
    render({ keepFocus: true });
    return;
  }
  replaceState(pendingImport.state);
  pendingImport = null;
  ui = { importOk: 'Backup restored. Undo import puts your previous progress back.' };
  render({ keepFocus: true });
  main.querySelector('[data-act="import-undo"]')?.focus();
  toast('Backup restored.');
}

function undoImport() {
  const stash = readBeforeImport(PROGRAM);
  if (!stash || !undoImportAvailable(stash, state)) {
    clearBeforeImport();
    ui = { importError: 'There is no import to undo' };
    render({ keepFocus: true });
    return;
  }
  replaceState(stash.state);
  clearBeforeImport();
  ui = { importOk: 'Import undone. Your previous progress is back.' };
  render({ keepFocus: true });
  toast(ui.importOk);
}

// Moving Day 1 asks first once a day is finished or a workout is under way (inline confirm).
function setStartDate(value, confirmed = false) {
  if (!confirmed && dateChangeNeedsConfirm(PROGRAM, state)) {
    ui = { dateAsk: { value } };
    render({ keepFocus: true });
    main.querySelector('[data-act="date-confirm"]')?.focus();
    return;
  }
  if (state.session && !state.session.practice) dropLive();
  state.startDate = value;
  state.planAt = now().toISOString(); // a deliberate Day 1 move wins merges (see mergeStates)
  state.session = null; // a saved spot belongs to the old day-to-date mapping
  ui = { dateMsg: value ? `Day 1 is now ${views.shortDate(value)}.` : 'Back to the program default.' };
  commit({ keepFocus: true, keepMsg: true });
  toast(ui.dateMsg);
}

// Only an explicit submit sets a typed date: browsers fire `change` on every keystroke that
// forms a valid date (year 0002, 0020, ...), which must not be saved.
function submitStartDate(form) {
  const input = form.elements.startDate;
  const v = input ? input.value : '';
  const min = views.dateMin(PROGRAM);
  const max = views.dateMax(PROGRAM);
  if (ISO.test(v) && v >= min && v <= max) { setStartDate(v); return; }
  ui = { dateMsg: `Enter a date between ${min} and ${max}.` };
  render({ keepFocus: true });
  toast(ui.dateMsg);
}

// ---------- account (Settings): cloud calls are never awaited by anything else; errors show inline ----------

let cloudBusy = false; // one account call at a time: others are ignored until it settles

// form: the submitted form (its typed values are now sent, so they never hold back the redraw).
// then: a selector to focus after the redraw on success.
function cloudRun(fn, okMsg = '', extra = {}, { form = null, then = null } = {}) {
  if (cloudBusy) return;
  cloudBusy = true;
  const home = route().name; // Settings, or the Done screen's invite prompt
  const section = main.querySelector('#cloud-h')?.parentElement;
  if (section) {
    section.setAttribute('aria-busy', 'true');
    section.querySelectorAll('button').forEach((b) => b.setAttribute('aria-disabled', 'true'));
  }
  let ok = false;
  Promise.resolve().then(fn).then(() => {
    ok = true;
    if (route().name !== home) return;
    ui = { ...ui, ...extra, cloudMsg: null };
    if (okMsg) toast(okMsg);
  }, (err) => {
    if (route().name !== home) return;
    const text = String((err && err.message) || 'Something went wrong').replace(/\.+$/, '');
    ui = { ...ui, cloudMsg: { text: `${text}.`, error: true } };
  }).finally(() => {
    cloudBusy = false;
    if (route().name !== home) return;
    if (formBusy(form)) { pendingRender = true; return; }
    render({ keepFocus: true });
    if (ok && then) main.querySelector(then)?.focus();
  });
}

function copyInvite() {
  const link = cloud.inviteLink();
  const field = main.querySelector('input[name="inviteLink"]');
  const fallback = () => {
    if (!field) { toast('Could not copy. Your invite link is in Settings.'); return; }
    field.focus();
    field.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* not supported */ }
    toast(ok ? 'Invite link copied' : 'Link selected. Copy it from the box.');
  };
  if (!link) { toast('Your invite link is still loading. Try again in a moment.'); return; }
  try { navigator.clipboard.writeText(link).then(() => toast('Invite link copied'), fallback); } catch { fallback(); }
}

// ---------- invites (#join/<code>) ----------

let invite = null; // the #join page's invite: { code, loading } then { code, name, streak, daysDone } | { code, unknown } | { code, offline }

// Opening the page only previews (cloud.loadInvite); nothing is remembered until "I'm in".
function inviteFor(code) {
  if (!validInvite(code)) return { code: '', unknown: true };
  if (invite && invite.code === code) return invite.loading ? null : invite;
  invite = { code, loading: true };
  cloud.loadInvite(code).then((inv) => {
    invite = inv;
    const r = route();
    if (r.name === 'join' && r.param === code) refreshQuietly();
  });
  return null;
}

// An offline preview is tried again on coming back online, to the tab, or to the page.
function retryInvite() {
  if (!invite || !invite.offline) return;
  invite = null;
  if (route().name === 'join') refreshQuietly();
}

// The invite the #join page is showing, if the visitor can join it ("I'm in", or a sign-in code
// typed on that page): { code, name } or null.
function joinable() {
  const { name, param } = route();
  if (name !== 'join' || !validInvite(param)) return null;
  const inv = invite && invite.code === param && !invite.loading ? invite : null;
  return inv && inv.unknown ? null : { code: param, name: inv ? inv.name : null };
}

// "I'm in": a device with no progress starts today (joinStart). cloud.joinIn remembers the code
// and, signed in, accepts it in the background. Your own code: accept_invite says false, no toast.
function joinIn() {
  if (route().name !== 'join') return;
  const j = joinable();
  const next = joinStart(PROGRAM, state, now());
  if (next !== state) {
    state = next;
    persist();
  }
  if (j) cloud.joinIn(j.code, j.name).then((ok) => { if (ok) toast(`You’re on ${j.name || 'your friend'}’s board.`); }, () => {});
  go('today');
}

const CLOUD_FORMS = {
  'cloud-email': (f) => cloudRun(() => cloud.signInEmail(f.elements.email.value), '', { cloudSent: true },
    { form: f, then: 'input[name="token"]' }),
  'cloud-code': (f) => cloudRun(() => {
    const j = joinable(); // a code typed on the invite page counts as "I'm in"
    if (j) cloud.rememberInvite(j.code, j.name);
    return cloud.verifyEmailCode(f.elements.codeEmail.value, f.elements.token.value);
  }, 'Signed in.',
    { cloudSent: false }, { form: f }),
  'cloud-name': (f) => cloudRun(() => cloud.setDisplayName(capName(f.elements.displayName.value.trim())), 'Name saved.', {}, { form: f }),
};

// Arm/cancel steps share the same in-flight guard as the calls.
const idle = (fn) => (el) => { if (!cloudBusy) fn(el); };
const CLOUD_ACTIONS = Object.fromEntries(Object.entries({
  'cloud-google': () => cloudRun(() => cloud.signInGoogle()),
  'cloud-copy-invite': copyInvite,
  'cloud-regen-invite': () => cloudRun(() => cloud.regenerateInvite(), 'New invite link made. The old one no longer works.'),
  'cloud-signout': () => cloudRun(() => cloud.signOut(), 'Signed out. Your progress stays on this device.', { cloudDeleteArmed: false }),
  'cloud-signout-forget-arm': () => {
    ui = { cloudForgetArmed: true };
    render({ keepFocus: true });
    main.querySelector('[data-act="cloud-signout-forget"]')?.focus();
  },
  'cloud-signout-forget-cancel': () => {
    ui = {};
    render({ keepFocus: true });
    main.querySelector('[data-act="cloud-signout-forget-arm"]')?.focus();
  },
  'cloud-signout-forget': () => cloudRun(() => cloud.signOut({ forget: true }), 'Signed out. Progress removed from this device.',
    { cloudForgetArmed: false }),
  'cloud-set-aside': () => cloudRun(async () => {
    if (!(await cloud.resolveOwnerMismatch('set-aside'))) throw new Error('Could not load your account. Try again when you are online');
  }, 'The other progress is set aside on this device.'),
  'cloud-delete-arm': () => {
    ui = { cloudDeleteArmed: true };
    render({ keepFocus: true });
    main.querySelector('input[name="deleteConfirm"]')?.focus();
  },
  'cloud-delete-cancel': () => {
    ui = {};
    render({ keepFocus: true });
    main.querySelector('[data-act="cloud-delete-arm"]')?.focus();
  },
  'cloud-delete-confirm': () => {
    const typed = main.querySelector('input[name="deleteConfirm"]');
    if (!typed || typed.value.trim() !== 'DELETE') {
      ui = { ...ui, cloudMsg: { text: 'Type DELETE in the box to delete your account.', error: true } };
      render({ keepFocus: true });
      return;
    }
    cloudRun(() => cloud.deleteAccount(), 'Account deleted. Your progress stays on this device.', { cloudDeleteArmed: false });
  },
}).map(([k, fn]) => [k, k === 'cloud-copy-invite' ? fn : idle(fn)]));

// ---------- Crew card (Today): board and unseen nudges, never awaited by anything else ----------
// Cached per account; reloaded on entering Today, on coming back to the tab, and after a nudge or
// a removal. Nudges shown stay on screen until Today is left, and are marked seen once shown.

let crew = null; // { user, rows: rows|null (loading), nudges, failed }
let crewGen = 0;
let crewActing = false;
const crewSeen = new Set(); // nudge ids already marked seen by this tab
const crewUser = () => { const st = cloud.status(); return st.user && ['synced', 'pending', 'offline'].includes(st.mode) ? st.user.id : null; };
const crewFresh = () => !crewUser() || (crew && crew.user === crewUser());

function loadCrew({ keepNudges = true } = {}) {
  const uid = crewUser();
  if (!uid) { crew = null; return; }
  const gen = ++crewGen;
  const prev = crew && crew.user === uid ? crew : null;
  crew = { user: uid, rows: prev ? prev.rows : null, nudges: prev && keepNudges ? prev.nudges : [], failed: false };
  Promise.all([cloud.board(), cloud.unseenNudges().catch(() => [])]).then(([rows, nudges]) => {
    if (gen !== crewGen || crewUser() !== uid) return;
    const known = new Set(crew.nudges.map((x) => x.id));
    crew = { ...crew, rows: Array.isArray(rows) ? rows : [], nudges: [...crew.nudges, ...(nudges || []).filter((x) => !known.has(x.id))] };
    if (route().name !== 'today') return;
    refreshQuietly();
    const unseen = views.shownNudges(crew.nudges).filter((x) => !crewSeen.has(x.id)).map((x) => x.id);
    unseen.forEach((id) => crewSeen.add(id));
    if (unseen.length) cloud.markNudgesSeen(unseen).catch(() => unseen.forEach((id) => crewSeen.delete(id)));
  }, () => {
    if (gen !== crewGen) return;
    crew = { ...crew, failed: true };
    if (route().name === 'today') refreshQuietly();
  });
}

// Friends nudged today (this device, this account): reset at local midnight. NUDGED_KEY: cloud.js.
function nudgedToday() {
  try {
    const v = JSON.parse(localStorage.getItem(NUDGED_KEY) || 'null');
    return v && v.date === todayISO() && v.user === crewUser() && Array.isArray(v.ids) ? v.ids : [];
  } catch { return []; }
}
function addNudged(id) {
  try { localStorage.setItem(NUDGED_KEY, JSON.stringify({ date: todayISO(), user: crewUser(), ids: [...nudgedToday(), id] })); } catch { /* ignore */ }
}

function crewView() {
  if (!crew || crew.user !== crewUser()) return null;
  return { rows: crew.rows, nudges: crew.nudges, failed: crew.failed, nudgedToday: crew.rows ? nudgedToday() : [] };
}

// A crew call: one at a time; the Today screen redraws when it settles, keeping focus where asked.
function crewRun(fn, focus) {
  if (crewActing) return;
  crewActing = true;
  Promise.resolve().then(fn).catch(() => toast('Could not reach your crew. Try again when you are online.')).finally(() => {
    crewActing = false;
    loadCrew();
    if (route().name !== 'today') return;
    render({ keepFocus: true });
    (main.querySelector(focus) || main.querySelector('#crew-h'))?.focus?.();
  });
}

const sel = (act, id) => `[data-act="${act}"][data-user="${CSS.escape(id)}"]`;
const CREW_ACTIONS = {
  'crew-open': (el) => {
    const id = el.dataset.user;
    ui.crewOpen = ui.crewOpen === id ? null : id;
    ui.crewRemoveArmed = null;
    render({ keepFocus: true });
  },
  'crew-nudge': (el) => {
    const id = el.dataset.user;
    const voice = PROGRAM.coach[state.settings.voice] ? state.settings.voice : PROGRAM.defaultVoice;
    const n = (PROGRAM.coach[voice].nudge || []).length;
    crewRun(() => cloud.nudge(id, `${voice}:${Math.floor(Math.random() * Math.max(n, 1))}`).then((ok) => {
      addNudged(id);
      toast(ok === true ? 'Nudge sent' : 'Already nudged today');
    }), sel('crew-open', id));
  },
  'crew-remove-arm': (el) => {
    ui.crewRemoveArmed = el.dataset.user;
    render({ keepFocus: true });
    main.querySelector(sel('crew-remove-confirm', el.dataset.user))?.focus();
  },
  'crew-remove-cancel': (el) => {
    ui.crewRemoveArmed = null;
    render({ keepFocus: true });
    main.querySelector(sel('crew-remove-arm', el.dataset.user))?.focus();
  },
  'crew-remove-confirm': (el) => {
    const id = el.dataset.user;
    crewRun(() => cloud.removeFriend(id).then(() => {
      if (crew && crew.rows) crew = { ...crew, rows: crew.rows.filter((r) => r.user_id !== id) };
      ui.crewOpen = null;
      ui.crewRemoveArmed = null;
      toast('Friend removed');
    }), '#crew-h');
  },
  'crew-invite': () => {
    const link = cloud.inviteLink();
    if (link && navigator.share) {
      navigator.share({ title: PROGRAM.title, text: `Train with me: ${PROGRAM.title}`, url: link })
        .catch((err) => { if (!err || err.name !== 'AbortError') copyInvite(); });
    } else copyInvite();
  },
};

const ACTIONS = {
  ...PLAYER_ACTIONS,
  ...CREW_ACTIONS,
  'story-download': downloadStory,
  'story-share': shareStory,
  'join-in': joinIn,
  start: (el) => startSession(Number(el.dataset.day), false),
  'start-replace': (el) => startSession(Number(el.dataset.day), false, true),
  'start-cancel': () => {
    ui.replaceAsk = null;
    render({ keepFocus: true });
    main.querySelector('[data-act="start"]')?.focus();
  },
  practice: () => startSession(1, true),
  'start-today': () => setStartDate(todayISO()),
  'start-default': () => setStartDate(null),
  'date-confirm': () => { if (ui.dateAsk) setStartDate(ui.dateAsk.value, true); },
  'date-cancel': () => {
    ui = {};
    render({ keepFocus: true });
    main.querySelector('[data-act="start-today"]')?.focus();
  },
  swap: (el) => { if (el.getAttribute('aria-disabled') !== 'true') swap(Number(el.dataset.day), el.dataset.slot); },
  export: exportBackup,
  'backup-snooze': () => {
    state.backupSnoozeUntil = snoozeUntil(now());
    commit({ keepFocus: true });
    main.focus({ preventScroll: true });
  },
  'import-confirm': confirmImport,
  'import-cancel': () => {
    pendingImport = null;
    ui = {};
    render();
    main.querySelector('input[name="import"]')?.focus();
  },
  'import-undo': () => {
    ui = { undoAsk: true };
    render({ keepFocus: true });
    main.querySelector('[data-act="import-undo-confirm"]')?.focus();
  },
  'import-undo-confirm': undoImport,
  'import-undo-cancel': () => {
    ui = {};
    render({ keepFocus: true });
    main.querySelector('[data-act="import-undo"]')?.focus();
  },
  ...CLOUD_ACTIONS,
  'reset-arm': () => { ui = { resetArmed: true }; render({ keepFocus: true }); main.querySelector('[data-act="reset-cancel"]')?.focus(); },
  'reset-cancel': () => { ui = {}; render(); main.querySelector('[data-act="reset-arm"]')?.focus(); },
  'reset-confirm': () => {
    replaceState(resetState(PROGRAM, state, now()));
    clearBeforeImport();
    ui = {};
    toast('Progress erased. A new plan is ready.');
    go('today');
  },
};

// Every user action starts from the freshest saved copy (another tab may have written).
main.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || !main.contains(el) || !ACTIONS[el.dataset.act]) return;
  e.preventDefault();
  syncFromStorage();
  ACTIONS[el.dataset.act](el);
});

main.addEventListener('change', (e) => {
  const el = e.target;
  syncFromStorage();
  if (el.name === 'voice' && el.checked) {
    state.settings = { ...state.settings, voice: el.value };
    commit({ keepFocus: true });
  } else if (el.name === 'sound' || el.name === 'vibrate') {
    state.settings = { ...state.settings, [el.name]: el.checked };
    commit({ keepFocus: true });
  } else if (el.name === 'import' && el.files && el.files[0]) {
    importBackup(el);
  } else if (el.name === 'notes' && el.form && el.form.dataset.form === 'notes') {
    saveNotes(Number(el.form.dataset.day), el.value, el.form);
  }
});

main.addEventListener('submit', (e) => {
  const f = e.target;
  if (f.dataset && CLOUD_FORMS[f.dataset.act]) { e.preventDefault(); if (!cloudBusy) CLOUD_FORMS[f.dataset.act](f); return; }
  if (!f.dataset || !f.dataset.form) return;
  e.preventDefault();
  syncFromStorage();
  flushForm(f);
  if (f.dataset.form === 'startdate') { submitStartDate(f); return; }
  const n = Number(f.dataset.day);
  if (f.dataset.form === 'notes') saveNotes(n, f.elements.notes.value, f);
  else if (f.dataset.form === 'bench') saveBench(n, f);
});

// Space toggles pause in the player when focus is not on a control.
document.addEventListener('keydown', (e) => {
  if (e.key !== ' ' || !live || !onPlayer() || live.confirmQuit) return;
  if (e.target.closest && e.target.closest('button, a, input, textarea, select, label')) return;
  e.preventDefault();
  PLAYER_ACTIONS['pl-toggle']();
});

document.querySelector('.skip').addEventListener('click', (e) => {
  e.preventDefault();
  main.focus();
});

window.addEventListener('hashchange', () => {
  flushAllForms();
  if (!onPlayer()) pauseLive({ draw: false });
  ui = {};
  pendingImport = null;
  syncFromStorage();
  if (invite && invite.offline) invite = null;
  if (route().name === 'today') loadCrew({ keepNudges: false });
  render({ focus: true });
});

// ---------- forms on the result screen: save as you type, never wipe what is typed ----------

let pendingRender = false;
const formTimers = new Map();
const TEXT_FIELD = (f) => f.matches('input, textarea') && !['file', 'radio', 'checkbox', 'submit', 'button'].includes(f.type);

// A screen with a focused or edited text field is not redrawn from saved state
// (fields of `except`, a form whose values were just submitted, do not count).
function formBusy(except = null) {
  const mine = (f) => TEXT_FIELD(f) && !(except && f.form === except);
  const el = document.activeElement;
  if (el && main.contains(el) && mine(el)) return true;
  return [...main.querySelectorAll('input, textarea')].some((f) => mine(f) && f.value !== f.defaultValue);
}

// Re-render after something outside this tab changed, unless the user is typing.
function refreshQuietly() {
  if (formBusy()) { pendingRender = true; return; }
  render({ keepFocus: true });
}

main.addEventListener('input', (e) => {
  const form = e.target.form;
  if (!form || !form.dataset || (form.dataset.form !== 'notes' && form.dataset.form !== 'bench')) return;
  clearTimeout(formTimers.get(form));
  formTimers.set(form, setTimeout(() => flushForm(form), 600));
});

function flushForm(form) {
  if (!formTimers.has(form)) return;
  clearTimeout(formTimers.get(form));
  formTimers.delete(form);
  if (!form.isConnected) return;
  syncFromStorage();
  const n = Number(form.dataset.day);
  if (form.dataset.form === 'notes') saveNotes(n, form.elements.notes.value, form);
  else if (form.dataset.form === 'bench') autosaveBench(n, form);
}

function flushAllForms() { [...formTimers.keys()].forEach(flushForm); }

main.addEventListener('focusout', () => {
  setTimeout(() => { if (pendingRender && !formBusy()) render({ keepFocus: true }); }, 0);
});

// Hidden tab: pause the workout (the wake lock is re-requested by Resume) and save typed text.
// Visible again: pick up other tabs' saves and re-check the date, which may have rolled over.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { flushAllForms(); pauseLive(); return; }
  syncFromStorage();
  if (route().name === 'today' && crewUser()) loadCrew();
  refreshQuietly();
});

// Back/forward restores a frozen copy of the page that missed every storage event.
window.addEventListener('pageshow', (e) => {
  if (e.persisted && syncFromStorage()) refreshQuietly();
});

// Leaving or reloading mid-workout: save the exact spot (the loop only saves every 5 s).
// If the final tick ran past the end, the workout is complete: record it.
window.addEventListener('pagehide', () => {
  flushAllForms();
  if (!live || live.status !== 'running') return;
  if (live.engine.tick(Date.now()).some((e) => e.type === 'done')) { finishLive(); return; }
  saveSnapshot();
});

// Another tab saved: merge it in instead of overwriting it later.
window.addEventListener('storage', (e) => {
  // Only signing out with "remove from this device" deletes the progress key (cloud.js).
  if (e.key === KEY && e.newValue === null) applyCloudState(defaultState(PROGRAM, newSeed()), { mode: 'forget' });
  else if (e.key === KEY && syncFromStorage()) refreshQuietly();
});

// ---------- cloud sync and Crew (off unless PROGRAM.cloud is set; the logic lives in cloud.js) ----------
// The player never waits on the network: no sync runs, and no sync result is applied, while a real
// workout is running. Pausing, finishing or leaving it saves, which schedules the next sync.

const cloud = createCloud({
  program: PROGRAM, now, getState: () => state, setState: applyCloudState,
  busy: () => !!(live && !live.practice && live.status === 'running'),
});
let cloudTimer = null;

function cloudDirty() {
  if (cloud.status().mode === 'off') return;
  cloud.markDirty();
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => cloud.syncNow(), 3000);
}

function cloudView() {
  const st = cloud.status();
  return st.mode === 'off' ? null : { ...st, inviteLink: cloud.inviteLink(), pendingInvite: cloud.pendingInvite(),
    pendingInviteName: cloud.pendingInviteName() };
}

// 'merge': fold the synced copy into this tab's (edits made while the sync was out survive);
// 'set': another account's copy replaces this one (set aside, account deleted); 'forget': signed
// out and removed from this device (cloud.js clears storage).
function applyCloudState(next, { mode = 'merge' } = {}) {
  const hadLive = !!live;
  if (mode === 'forget') {
    leaveOldProgress();
    state = next;
    lastSync = null;
  } else if (mode === 'set') {
    leaveOldProgress();
    const tab = { state: next, lastSync };
    saveTab(tab, PROGRAM, undefined, { skipSync: true });
    adoptTab(tab);
  } else {
    syncFromStorage();
    // Skipped if another tab switched this device to another account while the sync was out.
    if (!state.cloudOwner || state.cloudOwner === next.cloudOwner) {
      const tab = { state: keepLiveSession(state, mergeStates(state, next)), lastSync };
      saveTab(tab, PROGRAM, undefined, { skipSync: true });
      adoptTab(tab);
    }
  }
  // A merged-in plan can end the paused workout: leave the player rather than show dead buttons.
  if (hadLive && !live && onPlayer()) location.replace('#today');
  else if (!onPlayer()) refreshQuietly();
}

// The progress this tab showed is gone (set aside, forgotten): nothing of it may keep running.
function leaveOldProgress() {
  dropLive();
  practiceSession = null;
  playerSlot = 'real';
  if (onPlayer()) location.replace('#today');
}

// A finished sync (a new lastSyncAt) refreshes the board on Today once: loading the board never
// changes the sync status, so this cannot loop.
let crewSyncAt = null;
cloud.onChange((st) => {
  if (onPlayer()) return;
  if (st && st.mode === 'synced' && st.at && st.at !== crewSyncAt) {
    const first = crewSyncAt === null;
    crewSyncAt = st.at;
    if (!first && route().name === 'today' && crewUser()) loadCrew();
  }
  refreshQuietly();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) { cloud.syncNow(); retryInvite(); } });
window.addEventListener('online', () => { cloud.syncNow(); retryInvite(); });

if (debug) {
  window.__fitmas = {
    get state() { return state; },
    setNow(date) {
      const iso = date instanceof Date ? toISODate(date) : date;
      fakeDate = ISO.test(iso || '') ? iso : null;
      render();
    },
  };
}

// A fork whose program.js cannot build a plan gets a readable list instead of a blank page.
const programProblems = validateProgram(PROGRAM);
if (programProblems.length) {
  main.innerHTML = `<section class="wrap page"><div class="narrow stack"><p class="kicker">js/program.js</p>
    <h1>The program needs fixing.</h1><ul>${programProblems.map((m) => `<li>${views.esc(m)}</li>`).join('')}</ul>
    <p>Saved progress on this device is untouched.</p></div></section>`;
} else {
  // Practice runs are never saved any more; drop one left in storage by an older version.
  if (state.session && state.session.practice) state.session = null;
  persist({ sync: false });
  render();
  cloud.syncNow();
}
