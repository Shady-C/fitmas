// Fitmas app shell: owns state, routing, events and the view context. Exports nothing.

import { PROGRAM } from './program.js';
import { buildPlan, newSeed } from './plan.js';
import { KEY, load, save, defaultState, exportJSON, importJSON } from './store.js';
import { toISODate, dayStatus, completeDay } from './progress.js';
import { createSession, createCues, wakeLock, planStart } from './player.js';
import { drawStory, storyBlob } from './story.js';
import * as views from './views.js';
import {
  sessionTimeline, sessionPosition, progressModel, mmss, freshAwards, resultDay, storyData,
} from './views-session.js';

const main = document.querySelector('main');
const toastEl = document.querySelector('#toast');
const ROUTES = ['today', 'calendar', 'day', 'player', 'done', 'story', 'progress', 'settings'];
const NAV_FOR = { day: 'calendar', done: 'today', story: 'today', player: 'today' };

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

function persist() {
  if (!save(state)) toast('Could not save on this device. Export a backup from Settings.');
}

// One-shot Settings messages: shown after the change that set them, cleared by the next change.
const MSG_KEYS = ['dateMsg', 'importOk', 'importError'];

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
  return ROUTES.includes(name) ? { name, param } : { name: 'today', param: null };
}

const ctxFor = (param = null, extra = null, st = state) => views.makeCtx({
  program: PROGRAM, state: st, now: now(), param, plan: currentPlan(), ui: extra ? { ...ui, ...extra } : ui,
});

// Remember which control had focus so a re-render does not throw keyboard users to the top.
function focusKey() {
  const el = document.activeElement;
  if (!el || !main.contains(el)) return null;
  if (el.dataset.act) return `[data-act="${el.dataset.act}"]${el.dataset.slot ? `[data-slot="${el.dataset.slot}"]` : ''}`;
  if (el.name) return `[name="${el.name}"]${el.type === 'radio' ? `[value="${el.value}"]` : ''}`;
  return el; // no stable selector: keep it if it survives the render, else fall back to main
}

function render({ focus = false, keepFocus = false } = {}) {
  const { name, param } = route();
  if ((name === 'done' || name === 'story') && !beforeResult(name, param)) return;
  let extra = null;
  if (name === 'player' && ensureLive()) {
    snapshotToState();
    extra = { player: { status: live.status, confirmQuit: live.confirmQuit, flash: live.flash, resumed: live.resumed } };
    live.flash = false;
  }
  const key = keepFocus ? focusKey() : null;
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
const cueSettings = { get sound() { return state.settings.sound; }, get vibrate() { return state.settings.vibrate; } };
const sessionKey = (s) => `${s.day}|${s.practice}|${s.startedOn}|${JSON.stringify(state.pendingSwaps[s.day] || {})}`;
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
    engine: createSession(timeline, pos),
    status: 'ready', confirmQuit: false, wasRunning: false, flash: false,
    resumed: pos.index > 0 || pos.remaining < timeline[0].seconds,
    cues: createCues(cueSettings), lock: wakeLock(), timer: null, savedAt: 0, els: null, shown: '',
  };
  return live;
}

function dropLive() {
  if (!live) return;
  // The page-wide AudioContext is shared and reused (see createCues), so nothing to close here.
  clearInterval(live.timer);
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

function updateClock() {
  if (!live || !live.els || !live.els.timer) return;
  const { engine, timeline, els } = live;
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
  for (const e of evs) {
    if (e.type === 'done') { finishLive(); return; }
    if (e.type === 'countdown') live.cues.beep('tick');
    if (e.type === 'half') { live.cues.beep('half'); live.flash = true; changed = true; }
    if (e.type === 'segment') { segAt = e.index; changed = true; }
  }
  if (segAt !== null && live.status === 'running') live.cues.beep(live.timeline[segAt].kind === 'work' ? 'work' : 'rest');
  if (changed) {
    saveSnapshot();
    renderPlayer();
  } else {
    updateClock();
    if (live.status === 'running' && Date.now() - live.savedAt >= 5000) saveSnapshot();
  }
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
  live.engine.resume(Date.now());
  live.status = 'running';
  live.resumed = true;
  live.lock.request();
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
    else if (raw !== '') row[b.id] = Number(raw);
  }
  if (bad) { benchError(bad, draft); return; }
  ui.benchDraft = null;
  const benchmarks = { ...state.benchmarks };
  if (Object.keys(row).length) benchmarks[n] = row; else delete benchmarks[n];
  state.benchmarks = benchmarks;
  ui.benchError = null;
  ui.benchOk = Object.keys(row).length ? `Saved ${Object.keys(row).length} of ${PROGRAM.benchmarks.length} results.` : 'Results cleared.';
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
  if (!/^(s[0-4]|h[01])$/.test(slot) || state.days[n]) return;
  const st = dayStatus(PROGRAM, state, n, now());
  if ((st !== 'today' && st !== 'missed') || views.swapsLocked(state, n)) return;
  const pending = state.pendingSwaps[n] || {};
  if (pending[slot]) return;
  state.pendingSwaps = { ...state.pendingSwaps, [n]: { ...pending, [slot]: 1 } };
  commit({ keepFocus: true });
  toast(ctxFor().coach('swap', { day: n }, `${n}-${slot}`));
}

function exportBackup() {
  const blob = new Blob([exportJSON(state)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'fitmas-backup.json';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importBackup(file) {
  ui = {};
  try {
    const next = importJSON(await file.text(), PROGRAM);
    state = next;
    ui.importOk = 'Backup restored.';
    commit({ keepFocus: true, keepMsg: true });
    toast(ui.importOk);
  } catch (err) {
    ui.importError = err && err.message ? err.message : 'Not a Fitmas backup';
    render({ keepFocus: true });
  }
}

function setStartDate(value) {
  state.startDate = value;
  ui = { dateMsg: value ? `Day 1 is now ${views.shortDate(value)}.` : 'Back to the program default.' };
  commit({ keepFocus: true, keepMsg: true });
  toast(ui.dateMsg);
}

// Only an explicit submit sets a typed date: browsers fire `change` on every keystroke that
// forms a valid date (year 0002, 0020, ...), which must not be saved.
function submitStartDate(form) {
  const input = form.elements.startDate;
  const v = input ? input.value : '';
  if (ISO.test(v) && v >= views.DATE_MIN && v <= views.DATE_MAX) { setStartDate(v); return; }
  ui = { dateMsg: `Enter a date between ${views.DATE_MIN} and ${views.DATE_MAX}.` };
  render({ keepFocus: true });
  toast(ui.dateMsg);
}

const ACTIONS = {
  ...PLAYER_ACTIONS,
  'story-download': downloadStory,
  'story-share': shareStory,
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
  swap: (el) => { if (el.getAttribute('aria-disabled') !== 'true') swap(Number(el.dataset.day), el.dataset.slot); },
  export: exportBackup,
  'reset-arm': () => { ui = { resetArmed: true }; render({ keepFocus: true }); main.querySelector('[data-act="reset-cancel"]')?.focus(); },
  'reset-cancel': () => { ui = {}; render(); main.querySelector('[data-act="reset-arm"]')?.focus(); },
  'reset-confirm': () => {
    dropLive();
    practiceSession = null;
    playerSlot = 'real';
    state = defaultState(PROGRAM, newSeed());
    ui = {};
    persist();
    toast('Progress erased. A new plan is ready.');
    go('today');
  },
};

main.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || !main.contains(el) || !ACTIONS[el.dataset.act]) return;
  e.preventDefault();
  ACTIONS[el.dataset.act](el);
});

main.addEventListener('change', (e) => {
  const el = e.target;
  if (el.name === 'voice' && el.checked) {
    state.settings = { ...state.settings, voice: el.value };
    commit({ keepFocus: true });
  } else if (el.name === 'sound' || el.name === 'vibrate') {
    state.settings = { ...state.settings, [el.name]: el.checked };
    commit({ keepFocus: true });
  } else if (el.name === 'import' && el.files && el.files[0]) {
    importBackup(el.files[0]);
  } else if (el.name === 'notes' && el.form && el.form.dataset.form === 'notes') {
    saveNotes(Number(el.form.dataset.day), el.value, el.form);
  }
});

main.addEventListener('submit', (e) => {
  const f = e.target;
  if (!f.dataset || !f.dataset.form) return;
  e.preventDefault();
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
  if (!onPlayer()) pauseLive({ draw: false });
  ui = {};
  render({ focus: true });
});

// Hidden tab: pause the workout (the wake lock is re-requested by Resume).
// Visible again: re-check the date, which may have rolled over in the background.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { pauseLive(); return; }
  render({ keepFocus: true });
});

// Leaving or reloading mid-workout: save the exact spot (the loop only saves every 5 s).
// If the final tick ran past the end, the workout is complete: record it.
window.addEventListener('pagehide', () => {
  if (!live || live.status !== 'running') return;
  if (live.engine.tick(Date.now()).some((e) => e.type === 'done')) { finishLive(); return; }
  saveSnapshot();
});

// Another tab changed the data: pick it up instead of overwriting it later.
window.addEventListener('storage', (e) => {
  if (e.key === KEY) { state = load(PROGRAM); render({ keepFocus: true }); }
});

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

// Practice runs are never saved any more; drop one left in storage by an older version.
if (state.session && state.session.practice) state.session = null;
persist();
render();
