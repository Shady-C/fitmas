// Fitmas storage. Touches storage only through the `storage` argument.
// Also the pure rules app.js applies around saving: cross-tab merge, backup reminder, import summary.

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
  };
}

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
        if (typeof v === 'number' && Number.isFinite(v)) row[id] = v;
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
  }
  if (Array.isArray(raw.badgesSeen)) out.badgesSeen = raw.badgesSeen.filter((x) => typeof x === 'string');
  for (const k of ['updatedAt', 'resetAt', 'lastExportAt', 'backupSnoozeUntil']) out[k] = stampOrNull(raw[k]);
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
  return { state: migrate(data.state, program), exportedAt: stampOrNull(data.exportedAt) };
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

// ---------- before-import copy ----------

export function stashBeforeImport(state, storage = defaultStorage()) {
  try {
    if (!storage) return false;
    storage.setItem(BEFORE_IMPORT_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function readBeforeImport(program, storage = defaultStorage()) {
  try {
    const text = storage ? storage.getItem(BEFORE_IMPORT_KEY) : null;
    if (!text) return null;
    const raw = JSON.parse(text);
    return isObj(raw) ? migrate(raw, program) : null;
  } catch {
    return null;
  }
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

// `mine` is this tab's copy, `theirs` the one in storage. Completed days are never lost, and a
// reset or import (resetAt) wins over any copy saved before it. Pure: returns a new state.
export function mergeStates(mine, theirs) {
  if (!isObj(theirs)) return mine;
  if (!isObj(mine)) return theirs;
  const mineAt = at(mine);
  const theirsAt = at(theirs);
  if (mine.resetAt && theirsAt < mine.resetAt) return mine;
  if (theirs.resetAt && mineAt < theirs.resetAt) return theirs;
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

  const session = newer.session && !days[newer.session.day] ? newer.session : null;
  return {
    ...newer,
    days,
    benchmarks,
    pendingSwaps,
    session,
    badgesSeen: [...new Set([...(mine.badgesSeen || []), ...(theirs.badgesSeen || [])])],
    updatedAt: latest(mine.updatedAt, theirs.updatedAt),
    resetAt: latest(mine.resetAt, theirs.resetAt),
    lastExportAt: latest(mine.lastExportAt, theirs.lastExportAt),
    backupSnoozeUntil: latest(mine.backupSnoozeUntil, theirs.backupSnoozeUntil),
  };
}

// Before a save or after the page comes back: merge only if storage changed since this tab
// last read or wrote it (`lastSyncAt` is that copy's updatedAt).
export function reconcile(mine, theirs, lastSyncAt) {
  if (!isObj(theirs) || (theirs.updatedAt ?? null) === (lastSyncAt ?? null)) return { state: mine, changed: false };
  return { state: mergeStates(mine, theirs), changed: true };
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
