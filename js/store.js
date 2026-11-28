// Fitmas storage. Touches storage only through the `storage` argument.

export const KEY = 'fitmas.v1';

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
  };
}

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

const dayKey = (program, k) => {
  const n = Number(k);
  return Number.isInteger(n) && n >= 1 && n <= program.totalDays ? n : null;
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
      voice: s.voice === 'savage' || s.voice === 'clean' ? s.voice : base.settings.voice,
      sound: typeof s.sound === 'boolean' ? s.sound : true,
      vibrate: typeof s.vibrate === 'boolean' ? s.vibrate : true,
    };
  }
  if (isObj(raw.days)) {
    for (const k of Object.keys(raw.days)) {
      const n = dayKey(program, k);
      const r = raw.days[k];
      if (n === null || !isObj(r) || typeof r.completedAt !== 'string') continue;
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
      const n = dayKey(program, k);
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
  return out;
}

export function load(program, storage = defaultStorage()) {
  try {
    const text = storage ? storage.getItem(KEY) : null;
    if (text) return migrate(JSON.parse(text), program);
  } catch { /* fall through to a fresh state */ }
  return defaultState(program);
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

export function importJSON(text, program) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Not a Fitmas backup'); }
  if (!isObj(data) || data.app !== 'fitmas' || !isObj(data.state)) throw new Error('Not a Fitmas backup');
  return migrate(data.state, program);
}
