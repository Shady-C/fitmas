// Fitmas storage. Touches storage only through the `storage` argument.
// Also the pure rules app.js applies around saving: cross-tab merge, backup reminder, import summary.

import { streak } from './progress.js';

export const KEY = 'fitmas.v1';
// The state as it was just before the last import, kept so the import can be undone.
export const BEFORE_IMPORT_KEY = `${KEY}.before-import`;
// Out-of-range day numbers (a fork lowered totalDays) are kept in storage, up to this cap.
const MAX_DAY_KEY = 1000;
const DAY_MS = 86400000;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const randomSeed = () => Math.floor(Math.random() * 2 ** 31);
const defaultStorage = () => {
  try { return globalThis.localStorage; } catch { return undefined; }
};

export function defaultState(program, seed = randomSeed()) {
  return {
    version: 1,
    seed,
    startDate: null,
    settings: { voice: program.defaultVoice, sound: true, vibrate: true },
    days: {},
    pendingSwaps: {},
    benchmarks: {},
    session: null,
    badgesSeen: [],
    updatedAt: null, // ISO time of the last save; set by every save
    resetAt: null, // ISO time of the last reset, import or undo: older copies are ignored
    lastExportAt: null, // ISO time of the last backup export
    backupSnoozeUntil: null, // ISO time until which the backup reminder stays hidden
    rev: null, // random per save: tells two saves with the same updatedAt apart
    lifetimeBest: 0, // best on-time streak of any earlier run: kept across resets
    cloudOwner: null, // the signed-in account id this progress belongs to, null if never synced
    planAt: null, // ISO time the seed and Day 1 were last chosen (reset, first sign-in): later wins
  };
}

// A fresh run after Reset: new seed and no days, but the lifetime best streak and the owning
// account carry over. planAt marks the new plan so it wins over copies saved later.
export function resetState(program, prev, now) {
  let seed = randomSeed();
  while (prev && seed === prev.seed) seed = randomSeed();
  const out = defaultState(program, seed);
  if (!isObj(prev)) return out;
  const best = isObj(prev.days) ? streak(program, prev, now).best : 0;
  out.lifetimeBest = Math.max(bestOf(prev), best);
  out.cloudOwner = typeof prev.cloudOwner === 'string' && prev.cloudOwner ? prev.cloudOwner : null;
  out.planAt = now.toISOString();
  return out;
}

const bestOf = (s) => (s && typeof s.lifetimeBest === 'number' && Number.isFinite(s.lifetimeBest) && s.lifetimeBest > 0
  ? Math.floor(s.lifetimeBest) : 0);

const stampOrNull = (v) => {
  if (typeof v !== 'string' || v === '') return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

const cleanSwaps = (v) => {
  const out = {};
  if (isObj(v)) for (const k of Object.keys(v)) if (v[k]) out[k] = 1;
  return out;
};

const realDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

const dayKey = (program, k, max = program.totalDays) => {
  const n = Number(k);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};

export function migrate(raw, program, seed) {
  const base = defaultState(program, seed);
  if (!isObj(raw)) return base;
  const out = { ...base };
  if (typeof raw.seed === 'number' && Number.isFinite(raw.seed)) out.seed = raw.seed;
  if (realDate(raw.startDate)) {
    out.startDate = raw.startDate;
  }
  if (isObj(raw.settings)) {
    const s = raw.settings;
    out.settings = {
      voice: typeof s.voice === 'string' && isObj(program.coach) && Object.prototype.hasOwnProperty.call(program.coach, s.voice)
        ? s.voice : base.settings.voice,
      sound: typeof s.sound === 'boolean' ? s.sound : true,
      vibrate: typeof s.vibrate === 'boolean' ? s.vibrate : true,
    };
  }
  if (isObj(raw.days)) {
    for (const k of Object.keys(raw.days)) {
      const n = dayKey(program, k, MAX_DAY_KEY);
      const r = raw.days[k];
      if (n === null || !isObj(r) || stampOrNull(r.completedAt) === null) continue;
      out.days[n] = {
        completedAt: r.completedAt,
        late: r.late === true,
        swaps: cleanSwaps(r.swaps),
        notes: typeof r.notes === 'string' ? r.notes : '',
      };
    }
  }
  if (isObj(raw.pendingSwaps)) {
    for (const k of Object.keys(raw.pendingSwaps)) {
      const n = dayKey(program, k);
      if (n === null || out.days[n]) continue;
      const sw = cleanSwaps(raw.pendingSwaps[k]);
      if (Object.keys(sw).length) out.pendingSwaps[n] = sw;
    }
  }
  if (isObj(raw.benchmarks)) {
    for (const k of Object.keys(raw.benchmarks)) {
      const n = dayKey(program, k, MAX_DAY_KEY);
      if (n === null || !isObj(raw.benchmarks[k])) continue;
      const row = {};
      for (const [id, v] of Object.entries(raw.benchmarks[k])) {
        // null is a cleared box: kept so the clear wins over an older copy when tabs merge
        if ((typeof v === 'number' && Number.isFinite(v)) || v === null) row[id] = v;
      }
      out.benchmarks[n] = row;
    }
  }
  const s = raw.session;
  if (isObj(s) && Number.isInteger(s.day) && s.day >= 1 && s.day <= program.totalDays
      && Number.isInteger(s.index) && s.index >= 0
      && (s.remaining === null || (typeof s.remaining === 'number' && Number.isFinite(s.remaining) && s.remaining >= 0))
      && realDate(s.startedOn) && typeof s.practice === 'boolean') {
    out.session = { day: s.day, index: s.index, remaining: s.remaining, startedOn: s.startedOn, practice: s.practice };
    if (typeof s.worked === 'number' && Number.isFinite(s.worked) && s.worked >= 0) out.session.worked = s.worked;
  }
  if (Array.isArray(raw.badgesSeen)) out.badgesSeen = raw.badgesSeen.filter((x) => typeof x === 'string');
  for (const k of ['updatedAt', 'resetAt', 'lastExportAt', 'backupSnoozeUntil', 'planAt']) out[k] = stampOrNull(raw[k]);
  out.rev = typeof raw.rev === 'string' && raw.rev.length <= 40 ? raw.rev : null;
  out.lifetimeBest = bestOf(raw);
  out.cloudOwner = typeof raw.cloudOwner === 'string' && raw.cloudOwner && raw.cloudOwner.length <= 64 ? raw.cloudOwner : null;
  return out;
}

export function load(program, storage = defaultStorage()) {
  try {
    const text = storage ? storage.getItem(KEY) : null;
    if (text) return migrate(JSON.parse(text), program);
  } catch { /* fall through to a fresh state */ }
  return defaultState(program);
}

// The saved state, or null when there is none or it cannot be read. Never invents a state.
export function peek(program, storage = defaultStorage()) {
  try {
    const text = storage ? storage.getItem(KEY) : null;
    if (!text) return null;
    const raw = JSON.parse(text);
    return isObj(raw) ? migrate(raw, program) : null;
  } catch {
    return null;
  }
}

export function save(state, storage = defaultStorage()) {
  try {
    if (!storage) return false;
    storage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function exportJSON(state) {
  return JSON.stringify({ app: 'fitmas', version: 1, exportedAt: new Date().toISOString(), state }, null, 2);
}

// A backup file's state plus the time it was exported (null if the file does not say).
export function readBackup(text, program) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Not a Fitmas backup'); }
  if (!isObj(data) || data.app !== 'fitmas' || !isObj(data.state)) throw new Error('Not a Fitmas backup');
  // The file's save stamps belong to another device's clock: drop them, the import stamps anew.
  return { state: withoutStamps(migrate(data.state, program)), exportedAt: stampOrNull(data.exportedAt) };
}

export function importJSON(text, program) {
  return readBackup(text, program).state;
}

// What a state holds, for the import confirmation: days completed, the last one, Day 1.
export function backupSummary(program, state) {
  const nums = Object.keys(state.days || {}).map(Number).filter((n) => n >= 1 && n <= program.totalDays);
  return {
    completed: nums.length,
    lastDay: nums.length ? Math.max(...nums) : null,
    startDate: state.startDate ?? program.startDate,
  };
}

const withoutStamps = (s) => ({ ...s, updatedAt: null, resetAt: null, rev: null });

// ---------- before-import copy ----------
// Stored as { state, importedDays }: the progress before the import, and which days the import
// brought, so Undo can be withdrawn as soon as a day is finished after the import.

export function stashBeforeImport(state, storage = defaultStorage(), imported = null) {
  try {
    if (!storage) return false;
    const importedDays = imported ? Object.keys(imported.days || {}) : null;
    storage.setItem(BEFORE_IMPORT_KEY, JSON.stringify({ kind: 'before-import', state, importedDays }));
    return true;
  } catch {
    return false;
  }
}

// { state, importedDays } or null. The state's save stamps are dropped (Undo stamps anew).
export function readBeforeImport(program, storage = defaultStorage()) {
  try {
    const text = storage ? storage.getItem(BEFORE_IMPORT_KEY) : null;
    if (!text) return null;
    const raw = JSON.parse(text);
    if (!isObj(raw)) return null;
    const wrapped = raw.kind === 'before-import' && isObj(raw.state);
    const importedDays = wrapped && Array.isArray(raw.importedDays) ? raw.importedDays.map(String) : null;
    return { state: withoutStamps(migrate(wrapped ? raw.state : raw, program)), importedDays };
  } catch {
    return null;
  }
}

// Undo import is offered only while every finished day came with the import: once a day is
// finished afterwards, undoing would silently throw that work away.
export function undoImportAvailable(stash, state) {
  if (!stash || !Array.isArray(stash.importedDays)) return false;
  return Object.keys((state && state.days) || {}).every((k) => stash.importedDays.includes(k));
}

export function hasBeforeImport(storage = defaultStorage()) {
  try { return !!(storage && storage.getItem(BEFORE_IMPORT_KEY)); } catch { return false; }
}

export function clearBeforeImport(storage = defaultStorage()) {
  try { if (storage && storage.removeItem) storage.removeItem(BEFORE_IMPORT_KEY); } catch { /* ignore */ }
}

// ---------- merging two copies of the state (two tabs, a restored page) ----------

const at = (s) => (s && s.updatedAt) || '';
const latest = (a, b) => ((a || '') >= (b || '') ? a || b || null : b);

const owned = (s) => typeof s.cloudOwner === 'string' && s.cloudOwner !== '';

// `mine` is this tab's copy, `theirs` the one in storage (or a device's copy and the server's).
// Completed days are never lost, and a reset or import (resetAt) wins over any copy that has not
// seen it. Exception: when exactly one copy belongs to an account (cloudOwner), the two are
// unioned and the owned copy's resetAt is kept: a never-synced copy cannot reset an account, and
// an account's reset does not erase what a device did before it first signed in. The seed, Day 1
// and running session come from the copy with the later planAt (newer copy when equal).
// Known narrow race: a tab that has not yet picked up its device's first sign-in (storage event)
// still holds an unowned copy; a reset made meanwhile in another tab is unioned with it, so the
// pre-reset days can come back. The storage listener closes this window almost at once.
// Pure: returns a new state.
export function mergeStates(mine, theirs) {
  if (!isObj(theirs)) return mine;
  if (!isObj(mine)) return theirs;
  // Two accounts' progress never mixes. Every caller passes storage (or the server copy of the
  // same account) as theirs, so theirs wins; syncTab sets this tab's copy aside first.
  if (owned(mine) && owned(theirs) && mine.cloudOwner !== theirs.cloudOwner) return theirs;
  const mineAt = at(mine);
  const theirsAt = at(theirs);
  const ownedSide = owned(mine) === owned(theirs) ? null : owned(mine) ? mine : theirs;
  // With exactly one owned side, neither reset stamp discards the other side's days.
  const mineReset = ownedSide ? '' : mine.resetAt || '';
  const theirsReset = ownedSide ? '' : theirs.resetAt || '';
  // A copy saved before the other side's reset/import loses. A copy that has not seen that reset
  // (older or no resetAt) but was saved after it, e.g. on an offline device, or one without any
  // stamp (an older version of the app), still contributes the days finished after the reset.
  // Either way the larger lifetime best is kept (the discarded copy may have reset earlier).
  if (mineReset > theirsReset) return theirsAt && theirsAt < mineReset ? withBest(mine, theirs) : withLaterDays(mine, theirs, mineReset);
  if (theirsReset > mineReset) return mineAt && mineAt < theirsReset ? withBest(theirs, mine) : withLaterDays(theirs, mine, theirsReset);
  const newer = theirsAt > mineAt ? theirs : mine;
  const theirsKnownNewer = mineAt !== '' && theirsAt !== '' && theirsAt > mineAt;

  const days = {};
  for (const k of new Set([...Object.keys(mine.days || {}), ...Object.keys(theirs.days || {})])) {
    const a = (mine.days || {})[k];
    const b = (theirs.days || {})[k];
    if (!a || !b) { days[k] = { ...(a || b) }; continue; }
    const first = b.completedAt < a.completedAt ? b : a;
    const fromNewer = (newer.days || {})[k] || first;
    days[k] = { ...first, notes: fromNewer.notes };
  }

  const benchmarks = {};
  for (const k of new Set([...Object.keys(mine.benchmarks || {}), ...Object.keys(theirs.benchmarks || {})])) {
    const a = (mine.benchmarks || {})[k] || {};
    const b = (theirs.benchmarks || {})[k] || {};
    benchmarks[k] = theirsKnownNewer ? { ...a, ...b } : { ...b, ...a };
  }

  const pendingSwaps = {};
  for (const k of new Set([...Object.keys(mine.pendingSwaps || {}), ...Object.keys(theirs.pendingSwaps || {})])) {
    if (days[k]) continue;
    pendingSwaps[k] = { ...((theirs.pendingSwaps || {})[k] || {}), ...((mine.pendingSwaps || {})[k] || {}) };
  }

  const minePlan = mine.planAt || '';
  const theirsPlan = theirs.planAt || '';
  const plan = minePlan === theirsPlan ? newer : theirsPlan > minePlan ? theirs : mine;
  const session = plan.session && !days[plan.session.day] ? plan.session : null;
  return {
    ...newer,
    seed: plan.seed,
    startDate: plan.startDate,
    days,
    benchmarks,
    pendingSwaps,
    session,
    badgesSeen: [...new Set([...(mine.badgesSeen || []), ...(theirs.badgesSeen || [])])],
    updatedAt: latest(mine.updatedAt, theirs.updatedAt),
    resetAt: ownedSide ? ownedSide.resetAt || null : latest(mine.resetAt, theirs.resetAt),
    cloudOwner: ownedSide ? ownedSide.cloudOwner : newer.cloudOwner ?? null,
    planAt: latest(mine.planAt, theirs.planAt),
    lastExportAt: latest(mine.lastExportAt, theirs.lastExportAt),
    backupSnoozeUntil: latest(mine.backupSnoozeUntil, theirs.backupSnoozeUntil),
    lifetimeBest: Math.max(bestOf(mine), bestOf(theirs)),
  };
}

// `winner` as is, unless `other` holds a larger lifetime best. mergeStates has no program or
// clock, so the discarded copy's own streak is not computed here: its lifetimeBest is used.
function withBest(winner, other) {
  const best = bestOf(other);
  return best > bestOf(winner) ? { ...winner, lifetimeBest: best } : winner;
}

function withLaterDays(base, other, since) {
  const days = { ...base.days };
  for (const [k, r] of Object.entries(other.days || {})) {
    if (!days[k] && r && r.completedAt > since) days[k] = { ...r };
  }
  const session = base.session && days[base.session.day] ? null : base.session;
  return { ...base, days, session, lifetimeBest: Math.max(bestOf(base), bestOf(other)) };
}

// ---------- set-aside copies: another account's progress, kept on this device ----------

export const SET_ASIDE_PREFIX = `${KEY}.set-aside.`;

export function readSetAside(program, owner, storage = defaultStorage()) {
  try {
    const text = storage ? storage.getItem(`${SET_ASIDE_PREFIX}${owner}`) : null;
    const raw = text ? JSON.parse(text) : null;
    return isObj(raw) ? migrate(raw, program) : null;
  } catch {
    return null;
  }
}

// Keeps `state` under its owner's set-aside key, merged with any copy already kept there.
export function setAside(program, state, storage = defaultStorage()) {
  try {
    if (!storage || !owned(state)) return false;
    const merged = mergeStates(state, readSetAside(program, state.cloudOwner, storage));
    storage.setItem(`${SET_ASIDE_PREFIX}${state.cloudOwner}`, JSON.stringify(merged));
    return true;
  } catch {
    return false;
  }
}

export function removeSetAside(owner, storage = defaultStorage()) {
  try { if (storage && owner) storage.removeItem(`${SET_ASIDE_PREFIX}${owner}`); } catch { /* ignore */ }
}

// Every set-aside copy on this device (signing out with "remove from this device").
export function clearAllSetAside(storage = defaultStorage()) {
  try {
    if (!storage || typeof storage.key !== 'function') return;
    const keys = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (typeof k === 'string' && k.startsWith(SET_ASIDE_PREFIX)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch { /* ignore */ }
}

// Identifies one saved copy: its stamp plus its random rev (two saves in the same ms differ).
export const syncToken = (s) => (isObj(s) ? `${s.updatedAt || ''}|${s.rev || ''}` : null);

// Before a save or after the page comes back: merge only if storage changed since this tab
// last read or wrote it (`lastSync` is that copy's syncToken).
export function reconcile(mine, theirs, lastSync) {
  if (!isObj(theirs) || syncToken(theirs) === lastSync) return { state: mine, changed: false };
  return { state: mergeStates(mine, theirs), changed: true };
}

// ---------- one tab's save cycle (app.js uses these; tests run two tabs on one storage) ----------
// tab = { state, lastSync }; syncTab (and so saveTab) sets tab.switched when it adopted another
// account's copy. `keep(prev, next)` lets the app keep a running workout's session.

export function syncTab(tab, program, storage = defaultStorage(), keep = (prev, next) => next) {
  const theirs = peek(program, storage);
  // Another tab switched this device to a different account: keep this tab's copy aside, adopt
  // storage. (If the copy cannot be kept, this tab still adopts storage: accounts never mix.)
  if (isObj(theirs) && owned(tab.state) && owned(theirs) && tab.state.cloudOwner !== theirs.cloudOwner) {
    setAside(program, tab.state, storage);
    tab.state = theirs;
    tab.lastSync = syncToken(theirs);
    tab.switched = true; // the app must stop anything still running on the old copy
    return true;
  }
  const r = reconcile(tab.state, theirs, tab.lastSync);
  if (!r.changed) return false;
  tab.state = keep(tab.state, r.state);
  tab.lastSync = syncToken(theirs);
  return true;
}

const stampAfter = (now, marks) => {
  const max = Math.max(0, ...marks.filter(Boolean).map((m) => Date.parse(m)).filter((t) => !Number.isNaN(t)));
  return new Date(now > max ? now : max + 1).toISOString();
};
const newRev = () => Math.random().toString(36).slice(2, 12);

// Save this tab's state. Normal saves merge in what other tabs wrote first. `replace` (reset,
// import, undo) saves `next` as is, stamped after every stamp this tab or storage has seen, so
// a fast clock earlier on, or a clock set back since, can never make an older copy look newer.
export function saveTab(tab, program, storage = defaultStorage(), {
  now = Date.now(), replace = false, next = null, keep, skipSync = false,
} = {}) {
  const prev = tab.state;
  if (replace) tab.state = withoutStamps(next || prev);
  else if (!skipSync) syncTab(tab, program, storage, keep);
  const stored = peek(program, storage);
  const at = stampAfter(now, [prev.updatedAt, prev.resetAt, tab.state.updatedAt, tab.state.resetAt,
    stored && stored.updatedAt, stored && stored.resetAt]);
  tab.state = { ...tab.state, updatedAt: at, rev: newRev(), ...(replace ? { resetAt: at } : {}) };
  const ok = save(tab.state, storage);
  if (ok) tab.lastSync = syncToken(tab.state);
  return ok;
}

// Benchmark entries for day n: a number sets a box, null clears it (kept as null so the clear
// survives a merge with an older copy), undefined leaves it alone. Pure.
export function setBenchmarks(state, n, values) {
  const row = { ...((state.benchmarks || {})[n] || {}) };
  for (const [id, v] of Object.entries(values)) {
    if (v === undefined) continue;
    row[id] = v === null ? null : v;
  }
  return { ...state, benchmarks: { ...(state.benchmarks || {}), [n]: row } };
}

// ---------- backup reminder ----------

export const BACKUP_RULE = { minDays: 3, everyDays: 7, snoozeDays: 3 };

// Show the reminder once there is something to lose, no export in the last week, not snoozed.
export function backupDue(state, now) {
  const t = now.getTime();
  if (Object.keys(state.days || {}).length < BACKUP_RULE.minDays) return false;
  if (state.backupSnoozeUntil && t < Date.parse(state.backupSnoozeUntil)) return false;
  return !state.lastExportAt || t - Date.parse(state.lastExportAt) >= BACKUP_RULE.everyDays * DAY_MS;
}

export const snoozeUntil = (now) => new Date(now.getTime() + BACKUP_RULE.snoozeDays * DAY_MS).toISOString();
