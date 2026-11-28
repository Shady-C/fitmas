// Fitmas app shell: owns state, routing, events and the view context. Exports nothing.

import { PROGRAM } from './program.js';
import { buildPlan, newSeed } from './plan.js';
import { KEY, load, save, defaultState, exportJSON, importJSON } from './store.js';
import { toISODate, dayStatus } from './progress.js';
import * as views from './views.js';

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

function commit(opts) {
  persist();
  render(opts);
}

function toast(text) {
  clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastTimer = setTimeout(() => { toastEl.textContent = ''; }, 4500);
}

// ---------- routing and rendering ----------

function route() {
  const [name, param = null] = location.hash.replace(/^#\/?/, '').split('/');
  return ROUTES.includes(name) ? { name, param } : { name: 'today', param: null };
}

const ctxFor = (param = null) => views.makeCtx({ program: PROGRAM, state, now: now(), param, plan: currentPlan(), ui });

// Remember which control had focus so a re-render does not throw keyboard users to the top.
function focusKey() {
  const el = document.activeElement;
  if (!el || !main.contains(el)) return null;
  if (el.dataset.act) return `[data-act="${el.dataset.act}"]${el.dataset.slot ? `[data-slot="${el.dataset.slot}"]` : ''}`;
  if (el.name) return `[name="${el.name}"]${el.type === 'radio' ? `[value="${el.value}"]` : ''}`;
  return null;
}

function render({ focus = false, keepFocus = false } = {}) {
  const { name, param } = route();
  const key = keepFocus ? focusKey() : null;
  let html;
  try {
    html = views[name](ctxFor(param));
  } catch (err) {
    console.error(err); // eslint-disable-line no-console
    html = `<section class="wrap page"><div class="narrow stack"><p class="kicker">Something broke</p>
      <h1>Not your fault.</h1><p>This screen failed to draw. Your progress is safe on this device.</p>
      <p class="fine">${views.esc(err && err.message)}</p><a class="btn" href="#today">Back to Today</a></div></section>`;
  }
  main.innerHTML = html;
  const tab = NAV_FOR[name] || name;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const h1 = main.querySelector('h1');
  document.title = `Fitmas · ${h1 ? h1.textContent.trim() : 'The Final Push'}`;
  if (key) {
    const el = main.querySelector(key);
    if (el) el.focus({ preventScroll: true });
  } else if (focus) {
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

function go(hash) {
  if (location.hash === `#${hash}`) render({ focus: true });
  else location.hash = hash;
}

// ---------- actions ----------

const todayISO = () => toISODate(now());

// A real workout resumes an existing session for the same day; a practice run always starts fresh.
function startSession(n, practice) {
  const s = state.session;
  if (practice || !(s && s.day === n && !s.practice)) {
    state.session = { day: n, index: 0, remaining: null, startedOn: todayISO(), practice };
  }
  persist();
  go('player');
}

function swap(n, slot) {
  if (!/^(s[0-4]|h[01])$/.test(slot) || state.days[n]) return;
  const st = dayStatus(PROGRAM, state, n, now());
  if (st !== 'today' && st !== 'missed') return;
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
    commit({ keepFocus: true });
  } catch (err) {
    ui.importError = err && err.message ? err.message : 'Not a Fitmas backup';
    render({ keepFocus: true });
  }
}

function setStartDate(value) {
  state.startDate = value;
  ui = { dateMsg: value ? `Day 1 is now ${views.shortDate(value)}.` : 'Back to the program default.' };
  commit({ keepFocus: true });
}

const ACTIONS = {
  start: (el) => startSession(Number(el.dataset.day), false),
  practice: () => startSession(1, true),
  'start-today': () => setStartDate(todayISO()),
  'start-default': () => setStartDate(null),
  swap: (el) => { if (el.getAttribute('aria-disabled') !== 'true') swap(Number(el.dataset.day), el.dataset.slot); },
  export: exportBackup,
  'reset-arm': () => { ui = { resetArmed: true }; render({ keepFocus: true }); main.querySelector('[data-act="reset-cancel"]')?.focus(); },
  'reset-cancel': () => { ui = {}; render(); main.querySelector('[data-act="reset-arm"]')?.focus(); },
  'reset-confirm': () => {
    state = defaultState(PROGRAM, newSeed());
    ui = {};
    persist();
    toast('Progress erased. Fresh plan, fresh start.');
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
  } else if (el.name === 'startDate') {
    if (ISO.test(el.value)) setStartDate(el.value);
  } else if (el.name === 'import' && el.files && el.files[0]) {
    importBackup(el.files[0]);
  }
});

document.querySelector('.skip').addEventListener('click', (e) => {
  e.preventDefault();
  main.focus();
});

window.addEventListener('hashchange', () => {
  if (route().name !== 'settings') ui = {};
  render({ focus: true });
});

// The date may roll over while the tab sits in the background.
document.addEventListener('visibilitychange', () => { if (!document.hidden) render({ keepFocus: true }); });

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

persist();
render();
