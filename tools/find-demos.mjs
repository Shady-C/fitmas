// Finds a demo for every Fitmas move that has none (no `demo` id) or whose demo has no clip.
// For each such move it searches by the move's simplest name, then checks the candidate is the
// same exercise by context: name words, the move's cue against the candidate's keywords and
// steps, the muscles its pattern trains, and the equipment. Results go to data/demo-matches.json.
//
//   EXERCISEAPI_KEY=exlib_... node tools/find-demos.mjs     (or put the key in worker/.dev.vars)
//
// Sources, in order of preference:
//   1. Clip: exerciseapi.dev search with hasVideo=true (needs the key).
//   2. Picture: the public-domain free-exercise-db (github.com/yuhonas/free-exercise-db,
//      Unlicense). exerciseapi.dev's own `images` paths are this dataset's files; their CDN
//      404s, but the dataset's raw GitHub URLs load. No key needed.
// Without a key the tool still runs: it reads clip status through the deployed Worker and
// fills in pictures only. A `decision` you write by hand on a move ("video", "picture" or
// "none") is kept on the next run. Development only; not run in CI.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { PROGRAM } from '../js/program.js';
import { curlFetch } from './curl-fetch.mjs';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('data/demo-matches.json', ROOT);
const API = 'https://api.exerciseapi.dev/v1/exercises';
const FEDB_JSON = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json';
const FEDB_IMG = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';

function readKey() {
  if (process.env.EXERCISEAPI_KEY) return process.env.EXERCISEAPI_KEY.trim();
  const vars = new URL('worker/.dev.vars', ROOT);
  if (!existsSync(vars)) return '';
  const m = readFileSync(vars, 'utf8').match(/^\s*EXERCISEAPI_KEY\s*=\s*"?([^"\s]+)"?/m);
  return m ? m[1] : '';
}
const KEY = readKey();

let transport = process.env.USE_CURL ? curlFetch : fetch;
async function get(url, headers = {}) {
  const init = { headers };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let res;
    try {
      res = await transport(url, init);
    } catch (err) {
      if (transport === curlFetch) throw err;
      transport = curlFetch;
      continue;
    }
    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After')) || 5;
      console.warn(`rate limited, waiting ${wait}s`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    return res;
  }
  throw new Error(`gave up on ${url}`);
}

// ---- Words --------------------------------------------------------------------------------

const STOP = new Set(('a an and or the to of in on at with your you each then one from while it its '
  + 'is are be as by for up down back into over this that them their both side keep without until '
  + 'every other let make sure start position repeat recommended amount times').split(' '));
// Words that change the load or the tempo, not the move: dropped for the "simplest name".
const MODIFIERS = new Set(['backpack', 'easy', 'fast', 'slow', 'tempo', 'pause', 'paused', 'loaded', 'weighted', 'tucked']);
const SYNONYMS = { pushup: 'push', pushups: 'push', 'push-up': 'push', 'push-ups': 'push', situp: 'sit', rdl: 'deadlift',
  plyo: 'explosive', plyometric: 'explosive', clap: 'explosive', toucher: 'tap', touchers: 'tap', touch: 'tap',
  heels: 'heel', hips: 'hip', jacks: 'jack', taps: 'tap', raises: 'raise', squats: 'squat', lunges: 'lunge',
  swimmers: 'swimmer', sprawls: 'sprawl', circles: 'circle', hinges: 'hinge', angels: 'angel', rocks: 'rock',
  crunches: 'crunch', bridges: 'bridge', pumps: 'pump', steps: 'step', reaches: 'reach', punches: 'punch',
  boxing: 'box', shadowboxing: 'shadowbox', shadow: 'shadowbox', marching: 'march', kneeling: 'knee', knees: 'knee' };

function words(text) {
  return String(text || '').toLowerCase()
    .replace(/push[- ]?ups?/g, 'push').replace(/sit[- ]?ups?/g, 'sit')
    .replace(/[^a-z0-9/]+/g, ' ').split(' ')
    .map((w) => SYNONYMS[w] || w)
    .filter((w) => w && !STOP.has(w) && w.length > 1);
}
const uniq = (a) => [...new Set(a)];

// "Backpack staggered RDL" -> ["Backpack staggered RDL", "staggered RDL", "RDL", ...]
export function simpleNames(name) {
  const out = [name];
  const parts = name.split(/\s+or\s+/i);
  for (const part of parts) {
    out.push(part);
    const bare = part.split(/\s+/).filter((w) => !MODIFIERS.has(w.toLowerCase())).join(' ');
    out.push(bare);
    // "Hip circles and hinges" -> "Hip circles", "Hip hinges"
    const and = bare.match(/^(\S+)\s+(.+?)\s+and\s+(.+)$/i);
    if (and) out.push(`${and[1]} ${and[2]}`, `${and[1]} ${and[3]}`, and[2]);
    const w = bare.split(/\s+/);
    if (w.length > 2) out.push(w.slice(1).join(' '));
  }
  return uniq(out.map((s) => s.trim()).filter((s) => s.length > 2));
}

// ---- Context check -------------------------------------------------------------------------

const PATTERN_MUSCLES = {
  squat: /quadri|vastus|rectus femoris|glute|adductor/,
  posterior: /glute|hamstring|biceps femoris|semiten|semimem|erector|lower back/,
  push: /pector|chest|deltoid anterior|anterior deltoid|triceps|shoulders/,
  pull: /latissimus|\blats\b|rhomboid|trapez|traps|middle back|deltoid posterior|posterior deltoid|teres|biceps brachii/,
  core: /abdomin|oblique|transvers|rectus abdominis|core/,
};
const LOADED = /barbell|machine|cable|smith|lever|sled|bench|e-z|ez bar|trap bar|landmine/;
const OK_LOAD = /body ?only|bodyweight|none|^$|mat|foam|wall|backpack|dumbbell|kettlebell|band/;

function candidateText(c) {
  return [c.name, ...(c.keywords || []), c.overview || '', ...(c.instructions || [])].join(' ');
}

export function score(move, group, c) {
  const moveName = new Set(words(simpleNames(move.name).slice(1).join(' ') || move.name));
  const fullName = new Set(words(move.name));
  const candName = new Set(words(c.name));
  const nameHits = [...candName].filter((w) => moveName.has(w) || fullName.has(w));
  const extra = [...candName].filter((w) => !moveName.has(w) && !fullName.has(w));
  const nameScore = candName.size ? nameHits.length / (nameHits.length + extra.length + Math.max(0, moveName.size - nameHits.length) * 0.5) : 0;

  const cue = new Set(words(move.cue));
  const text = new Set(words(candidateText(c)));
  const cueHits = [...cue].filter((w) => text.has(w));
  const cueScore = cue.size ? cueHits.length / cue.size : 0;

  const muscles = [...(c.primaryMuscles || []), ...(c.secondaryMuscles || [])].join(' ').toLowerCase();
  const want = PATTERN_MUSCLES[group];
  const muscleScore = want ? (want.test((c.primaryMuscles || []).join(' ').toLowerCase()) ? 1 : want.test(muscles) ? 0.5 : 0) : 0.5;

  const equip = String(c.equipment || '').toLowerCase();
  const equipScore = LOADED.test(equip) ? 0 : OK_LOAD.test(equip) ? 1 : 0.5;

  const total = 0.5 * nameScore + 0.25 * cueScore + 0.15 * muscleScore + 0.1 * equipScore;
  return {
    total: Math.round(total * 100) / 100,
    why: { nameWords: nameHits, extraWords: extra, cueWords: cueHits, muscles: muscleScore, equipment: c.equipment || null },
  };
}
const verdictFor = (s) => (s >= 0.55 ? 'likely' : s >= 0.4 ? 'review' : 'weak');

// ---- Sources -------------------------------------------------------------------------------

async function apiSearch(q) {
  const url = `${API}?q=${encodeURIComponent(q)}&hasVideo=true&limit=20`;
  const res = await get(url, { 'X-API-Key': KEY });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    console.warn(`search "${q}": HTTP ${res.status}`, body && body.error ? body.error.message : '');
    return [];
  }
  return Array.isArray(body && body.data) ? body.data : [];
}

async function clipStatus(id) {
  // With a key, ask the API directly; without one, ask the deployed Worker as a dev origin.
  const res = KEY
    ? await get(`${API}/${encodeURIComponent(id)}`, { 'X-API-Key': KEY })
    : await get(`${PROGRAM.demos.endpoint}/exercises/${encodeURIComponent(id)}`, { Origin: 'http://localhost:8000' });
  const body = await res.json().catch(() => null);
  const d = body && body.data;
  return { found: res.ok && !!d, hasClip: !!(d && Array.isArray(d.videos) && d.videos.length), name: d ? d.name : null };
}

async function loadFedb() {
  const local = process.env.FEDB_PATH;
  if (local) return JSON.parse(readFileSync(local, 'utf8'));
  const res = await get(FEDB_JSON);
  return res.json();
}

// ---- Run -----------------------------------------------------------------------------------

const moves = [
  ...PROGRAM.warmup.map((m) => ['warm-up', m]),
  ...PROGRAM.mobility.map((m) => ['mobility', m]),
  ...PROGRAM.exercises.map((e) => [e.pattern, e]),
];

const previous = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { moves: [] };
const keep = new Map(previous.moves.map((m) => [m.move.name, m]));

console.log(KEY ? 'Key found: searching exerciseapi.dev for clips.' : 'No key: pictures only (set EXERCISEAPI_KEY or worker/.dev.vars for clips).');
const fedb = await loadFedb();
const statusCache = new Map();
const searchCache = new Map();
const results = [];

for (const [group, m] of moves) {
  let current = null;
  if (m.demo) {
    if (!statusCache.has(m.demo)) statusCache.set(m.demo, await clipStatus(m.demo));
    current = { id: m.demo, ...statusCache.get(m.demo) };
    if (current.hasClip) continue; // already shows a clip
  }
  const queries = simpleNames(m.name);
  const row = {
    move: { id: m.id || null, name: m.name, group, cue: m.cue },
    reason: m.demo ? 'demo has no clip' : 'no demo',
    current: current ? { id: current.id, name: current.name } : null,
    queries,
    video: null,
    picture: null,
  };

  if (KEY) {
    const seen = new Map();
    for (const q of queries) {
      if (!searchCache.has(q)) searchCache.set(q, await apiSearch(q));
      for (const c of searchCache.get(q)) if (!seen.has(c.id)) seen.set(c.id, c);
    }
    const ranked = [...seen.values()].map((c) => ({ c, s: score(m, group, c) })).sort((a, b) => b.s.total - a.s.total);
    if (ranked.length) {
      const pick = ({ c, s }) => ({
        id: c.id, name: c.name, score: s.total, verdict: verdictFor(s.total), why: s.why,
        clip: (c.videos && c.videos[0] && c.videos[0].url) || null,
      });
      row.video = { best: pick(ranked[0]), others: ranked.slice(1, 4).map(pick) };
    }
  }

  const pics = fedb.filter((c) => Array.isArray(c.images) && c.images.length)
    .map((c) => ({ c, s: score(m, group, c) })).sort((a, b) => b.s.total - a.s.total).slice(0, 3);
  if (pics.length) {
    const pick = ({ c, s }) => ({
      id: c.id, name: c.name, score: s.total, verdict: verdictFor(s.total), why: s.why,
      images: c.images.map((p) => FEDB_IMG + p),
    });
    row.picture = { source: 'free-exercise-db (public domain)', best: pick(pics[0]), others: pics.slice(1).map(pick) };
  }

  const v = row.video && row.video.best.verdict !== 'weak';
  const p = row.picture && row.picture.best.verdict !== 'weak';
  row.suggestion = v ? 'video' : p ? 'picture' : 'none';
  const old = keep.get(m.name);
  row.decision = old && 'decision' in old ? old.decision : null;
  if (old && old.decisionNote) row.decisionNote = old.decisionNote;
  results.push(row);
  console.log(`${m.name.padEnd(30)} video: ${row.video ? `${row.video.best.name} (${row.video.best.score})` : '-'}  |  picture: ${row.picture ? `${row.picture.best.name} (${row.picture.best.score})` : '-'}`);
}

const out = {
  generated: new Date().toISOString(),
  about: 'Demo candidates for Fitmas moves that show no clip today. Written by tools/find-demos.mjs; '
    + 'set "decision" on a move ("video", "picture" or "none") after checking it by eye. Holds ids, '
    + 'names and links only, not exerciseapi.dev content.',
  sources: {
    video: KEY ? 'exerciseapi.dev search, hasVideo=true' : 'not searched (no key)',
    picture: 'free-exercise-db, github.com/yuhonas/free-exercise-db (Unlicense)',
  },
  summary: {
    movesWithoutClip: results.length,
    suggestedVideo: results.filter((r) => r.suggestion === 'video').length,
    suggestedPicture: results.filter((r) => r.suggestion === 'picture').length,
    nothing: results.filter((r) => r.suggestion === 'none').length,
  },
  moves: results,
};
mkdirSync(new URL('data/', ROOT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`);
console.log(`\n${JSON.stringify(out.summary)} -> data/demo-matches.json`);
