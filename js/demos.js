// Exercise demos: fetches each move's exerciseapi.dev data through the Fitmas Worker and keeps a
// per-device copy for 24 hours. No DOM access (the clip warmer is passed in), so it runs in Node.
//
// It never throws to the UI and never touches progress: its own localStorage key, never part of
// Export/Import. Any failure leaves the last copy (or nothing) in place, so a move falls back to
// its steps or its cue, and the workout itself never waits on the network.

export const STORE_KEY = 'fitmas.demos.v1';
export const TTL_MS = 24 * 3600 * 1000;
const NET_PAUSE_MS = 5 * 60 * 1000; // after a network/CORS failure, stay quiet this long
const RETRY_MS = 1500; // backoff before the one retry of a 5xx
const PARALLEL = 3;

const strings = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()) : []);
const text = (v) => (typeof v === 'string' ? v : '');

// Only what the player and the "How to" sheet use.
export function trimDemo(d) {
  if (!d || typeof d !== 'object') return null;
  const clip = (Array.isArray(d.videos) ? d.videos : [])
    .find((v) => v && typeof v.url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(v.url));
  return {
    name: text(d.name),
    overview: text(d.overview),
    instructions: strings(d.instructions),
    exerciseTips: strings(d.exerciseTips),
    commonMistakes: strings(d.commonMistakes),
    safetyInfo: text(d.safetyInfo),
    primaryMuscles: strings(d.primaryMuscles),
    secondaryMuscles: strings(d.secondaryMuscles),
    video: clip ? { url: clip.url, aspectRatio: text(clip.aspectRatio) || '16:9' } : null,
  };
}

function ratioOf(s) {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(s || '');
  const r = m ? Number(m[1]) / Number(m[2]) : NaN;
  return r >= 0.3 && r <= 4 ? r : 16 / 9;
}

// What a move can show: a clip if there is one, else the API's steps, else only our cue.
export function demoView(data) {
  const clip = data && data.video && data.video.url ? { url: data.video.url, ratio: ratioOf(data.video.aspectRatio) } : null;
  const steps = data && Array.isArray(data.instructions) ? data.instructions : [];
  return { clip, steps, mode: clip ? 'clip' : steps.length ? 'steps' : 'cue' };
}

export function createDemos({
  endpoint, ids = [], storage = null, fetch: fetchImpl, now = Date.now,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), warm = () => {}, log = console, onChange = () => {},
} = {}) {
  const base = String(endpoint || '').replace(/\/+$/, '');
  const known = new Set(ids);
  const inflight = new Map();
  let pausedUntil = 0;
  let cache = {};

  try {
    const parsed = JSON.parse((storage && storage.getItem(STORE_KEY)) || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) cache = parsed;
  } catch { /* unreadable: start empty */ }
  const before = Object.keys(cache).length;
  cache = Object.fromEntries(Object.entries(cache).filter(([id, e]) => known.has(id) && e && typeof e.at === 'number'));
  if (Object.keys(cache).length !== before) save();

  function save() {
    try { if (storage) storage.setItem(STORE_KEY, JSON.stringify(cache)); } catch { /* quota or blocked: memory only */ }
  }

  function warn(status, body) {
    const e = (body && body.error) || {};
    log.warn('Fitmas demos:', status, e.code || 'ERROR', e.message || '', e.hint || '', e.docs_url || '');
  }

  const readJSON = async (res) => { try { return await res.json(); } catch { return null; } };

  async function load(id) {
    const url = `${base}/exercises/${encodeURIComponent(id)}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      let res;
      try {
        res = await fetchImpl(url, { credentials: 'omit' });
      } catch (err) {
        pausedUntil = now() + NET_PAUSE_MS;
        log.warn('Fitmas demos: could not reach', base, '(offline, or this origin is not allowed).', String(err && err.message));
        return undefined;
      }
      const body = await readJSON(res);
      if (res.ok) {
        const data = trimDemo(body && body.data);
        if (!data) { warn(res.status, body); return undefined; }
        return data;
      }
      if (res.status === 404) { warn(404, body); return null; }
      if (res.status === 429) {
        const secs = Number(res.headers.get('Retry-After'));
        pausedUntil = now() + (Number.isFinite(secs) && secs > 0 ? secs : 60) * 1000;
        warn(429, body);
        return undefined;
      }
      if (res.status >= 500 && attempt === 0) { await sleep(RETRY_MS); continue; }
      warn(res.status, body);
      return undefined;
    }
    return undefined;
  }

  // Cached data (fresh, or stale while a refetch runs), null for "no demo", undefined if unknown.
  function peek(id) {
    const e = cache[id];
    return e ? e.data : undefined;
  }

  async function getDemo(id) {
    if (!base || !known.has(id)) return null;
    const e = cache[id];
    if (e && now() - e.at < TTL_MS) return e.data;
    if (now() < pausedUntil) return e ? e.data : null;
    if (!inflight.has(id)) {
      inflight.set(id, (async () => {
        const data = await load(id);
        if (data !== undefined) {
          cache[id] = { at: now(), data };
          save();
          onChange(id);
        }
        return cache[id] ? cache[id].data : null;
      })().catch(() => (cache[id] ? cache[id].data : null)).finally(() => inflight.delete(id)));
    }
    return inflight.get(id);
  }

  // Fetch a day's demos, a few at a time, then (unless warm is false) warm their clips so the workout
  // does not wait.
  async function prefetch(list, { warm: warmClips = true } = {}) {
    if (!base) return;
    const queue = [...new Set((list || []).filter((id) => known.has(id)))];
    const worker = async () => {
      while (queue.length) await getDemo(queue.shift());
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
    const urls = [...new Set((list || []).map((id) => demoView(peek(id)).clip).filter(Boolean).map((c) => c.url))];
    if (warmClips && urls.length) { try { warm(urls); } catch { /* warming is best effort */ } }
  }

  return { peek, getDemo, prefetch, enabled: !!base };
}
