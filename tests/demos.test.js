import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDemos, trimDemo, demoView, STORE_KEY, TTL_MS } from '../js/demos.js';

const raw = (name) => readFileSync(new URL(`./fixtures/exerciseapi/${name}.json`, import.meta.url), 'utf8');
const json = (name) => JSON.parse(raw(name));
const ENDPOINT = 'https://fitmas-demos.example.workers.dev';
const IDS = ['Glute_Bridge', 'Mountain_Climbers', 'Cossack_Squat', 'Pushups', 'Plank'];
const H = 3600 * 1000;

function memStorage(init = {}, { quota = false } = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { if (quota) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } m.set(k, String(v)); },
    removeItem: (k) => m.delete(k),
    map: m,
  };
}

// Fake Worker: answers from a table of id -> [status, body, headers] (or a function).
function fakeFetch(table = {}) {
  const calls = [];
  let active = 0;
  const fn = async (url) => {
    calls.push(String(url));
    active += 1;
    fn.maxActive = Math.max(fn.maxActive, active);
    await new Promise((r) => setTimeout(r, 1));
    active -= 1;
    const id = decodeURIComponent(String(url).split('/').pop());
    let row = table[id];
    if (typeof row === 'function') row = row(calls.length);
    if (!row) row = [200, raw(id)];
    if (row === 'throw') throw new TypeError('Failed to fetch');
    const [status, body, headers = {}] = row;
    return new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } });
  };
  fn.calls = calls;
  fn.maxActive = 0;
  return fn;
}

function setup({ table, storage = memStorage(), at = Date.UTC(2026, 11, 1, 8) } = {}) {
  const clock = { t: at };
  const warnings = [];
  const warmed = [];
  const changed = [];
  const fetch = fakeFetch(table);
  const demos = createDemos({
    endpoint: ENDPOINT, ids: IDS, storage, fetch, now: () => clock.t, sleep: async () => {},
    warm: (urls) => warmed.push(...urls), log: { warn: (...a) => warnings.push(a.join(' ')) },
    onChange: (id) => changed.push(id),
  });
  return { demos, fetch, storage, clock, warnings, warmed, changed };
}

const stored = (storage) => JSON.parse(storage.getItem(STORE_KEY));

test('trimDemo keeps only the fields the app uses', () => {
  const d = trimDemo(json('Glute_Bridge').data);
  assert.deepEqual(Object.keys(d).sort(), ['commonMistakes', 'exerciseTips', 'instructions', 'name', 'overview',
    'primaryMuscles', 'safetyInfo', 'secondaryMuscles', 'video'].sort());
  assert.equal(d.name, 'Glute Bridge');
  assert.deepEqual(d.video, { url: 'https://cdn.exerciseapi.dev/v1/Glute_Bridge.mp4', aspectRatio: '16:9' });
  assert.ok(d.instructions.length >= 3 && d.instructions.every((s) => typeof s === 'string'));
  assert.equal(trimDemo(json('Cossack_Squat').data).video, null);
  const odd = trimDemo({ name: 'X', instructions: 'nope', exerciseTips: [1, 'ok', null], safetyInfo: 5,
    videos: [{ url: 'javascript:alert(1)' }, { url: 'http://cdn.example/x.mp4' }] });
  assert.deepEqual(odd.instructions, []);
  assert.deepEqual(odd.exerciseTips, ['ok']);
  assert.equal(odd.safetyInfo, '');
  assert.equal(odd.video, null, 'only https clips');
  assert.equal(trimDemo(null), null);
});

test('demoView picks clip, then steps, then the cue', () => {
  const full = demoView(trimDemo(json('Mountain_Climbers').data));
  assert.equal(full.mode, 'clip');
  assert.equal(full.clip.url, 'https://cdn.exerciseapi.dev/v1/Mountain_Climbers.mp4');
  assert.ok(Math.abs(full.clip.ratio - 16 / 9) < 1e-9);
  const steps = demoView(trimDemo(json('Cossack_Squat').data));
  assert.equal(steps.mode, 'steps');
  assert.equal(steps.clip, null);
  assert.ok(steps.steps.length > 0);
  assert.equal(demoView({ name: 'X', instructions: [], video: null }).mode, 'cue');
  assert.equal(demoView(null).mode, 'cue');
  assert.equal(demoView(undefined).mode, 'cue');
  assert.ok(Math.abs(demoView({ video: { url: 'https://x/y.mp4', aspectRatio: '47:35' } }).clip.ratio - 47 / 35) < 1e-9);
  assert.ok(Math.abs(demoView({ video: { url: 'https://x/y.mp4', aspectRatio: 'wide' } }).clip.ratio - 16 / 9) < 1e-9, 'bad ratio falls back to 16:9');
});

test('a fresh cache hit returns without fetching', async () => {
  const s = setup();
  const first = await s.demos.getDemo('Glute_Bridge');
  assert.equal(first.name, 'Glute Bridge');
  assert.equal(s.fetch.calls.length, 1);
  assert.equal(s.fetch.calls[0], `${ENDPOINT}/exercises/Glute_Bridge`);
  assert.deepEqual(s.changed, ['Glute_Bridge']);
  s.clock.t += 23 * H;
  assert.deepEqual(await s.demos.getDemo('Glute_Bridge'), first);
  assert.equal(s.fetch.calls.length, 1);
  assert.deepEqual(s.demos.peek('Glute_Bridge'), first);
  assert.equal(s.demos.peek('Pushups'), undefined, 'unknown until fetched');
});

test('stale data is returned while a refetch replaces it; a failed refetch keeps it', async () => {
  const at = Date.UTC(2026, 11, 1, 8);
  const old = { Glute_Bridge: { at: at - TTL_MS - 1, data: { name: 'Old bridge', instructions: ['a'], video: null } } };
  const s = setup({ storage: memStorage({ [STORE_KEY]: JSON.stringify(old) }), table: { Glute_Bridge: (n) => (n === 1 ? 'throw' : [200, raw('Glute_Bridge')]) } });
  assert.equal(s.demos.peek('Glute_Bridge').name, 'Old bridge', 'stale copy is shown at once');
  assert.equal((await s.demos.getDemo('Glute_Bridge')).name, 'Old bridge', 'failed refetch keeps the stale copy');
  assert.equal(stored(s.storage).Glute_Bridge.data.name, 'Old bridge');
  s.clock.t += 6 * 60 * 1000; // past the network-failure pause
  assert.equal((await s.demos.getDemo('Glute_Bridge')).name, 'Glute Bridge');
  assert.equal(stored(s.storage).Glute_Bridge.at, s.clock.t);
  assert.ok(s.warnings.length >= 1);
});

test('a 404 is remembered as "no demo" for a day', async () => {
  const s = setup({ table: { Plank: [404, raw('not-found')] } });
  assert.equal(await s.demos.getDemo('Plank'), null);
  assert.equal(s.demos.peek('Plank'), null);
  assert.equal(await s.demos.getDemo('Plank'), null);
  assert.equal(s.fetch.calls.length, 1);
  assert.match(s.warnings[0], /NOT_FOUND/);
  assert.match(s.warnings[0], /Exercise not found/);
  assert.match(s.warnings[0], /exerciseapi\.dev\/docs\/errors/, 'docs_url is logged');
  assert.match(s.warnings[0], /Check the exercise ID/, 'hint is logged');
});

test('a 429 honours Retry-After: nothing is fetched before it', async () => {
  const limited = JSON.stringify({ error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Slow down', hint: 'Wait', docs_url: 'https://exerciseapi.dev/docs/rate-limits' } });
  const s = setup({ table: { Glute_Bridge: (n) => (n === 1 ? [429, limited, { 'Retry-After': '120' }] : [200, raw('Glute_Bridge')]) } });
  assert.equal(await s.demos.getDemo('Glute_Bridge'), null);
  assert.match(s.warnings[0], /RATE_LIMIT_EXCEEDED/);
  s.clock.t += 119 * 1000;
  assert.equal(await s.demos.getDemo('Glute_Bridge'), null);
  assert.equal(await s.demos.getDemo('Mountain_Climbers'), null, 'the pause covers every id');
  assert.equal(s.fetch.calls.length, 1);
  s.clock.t += 2 * 1000;
  assert.equal((await s.demos.getDemo('Glute_Bridge')).name, 'Glute Bridge');
  assert.equal(s.fetch.calls.length, 2);
});

test('a 5xx is retried once with a pause, then gives up quietly', async () => {
  const boom = JSON.stringify({ error: { code: 'INTERNAL', message: 'Oops', hint: '', docs_url: '' } });
  const slept = [];
  const once = setup({ table: { Glute_Bridge: (n) => (n === 1 ? [503, boom] : [200, raw('Glute_Bridge')]) } });
  assert.equal((await once.demos.getDemo('Glute_Bridge')).name, 'Glute Bridge');
  assert.equal(once.fetch.calls.length, 2);
  const twice = setup({ table: { Glute_Bridge: [500, boom] } });
  twice.demos = createDemos({ endpoint: ENDPOINT, ids: IDS, storage: memStorage(), fetch: twice.fetch, now: () => twice.clock.t,
    sleep: async (ms) => { slept.push(ms); }, warm: () => {}, log: { warn: (...a) => twice.warnings.push(a.join(' ')) } });
  assert.equal(await twice.demos.getDemo('Glute_Bridge'), null);
  assert.equal(twice.fetch.calls.length, 2, 'exactly one retry');
  assert.ok(slept.length === 1 && slept[0] >= 500, 'backs off before the retry');
  assert.match(twice.warnings.join('\n'), /INTERNAL/);
});

test('concurrent calls for one id share a single request', async () => {
  const s = setup();
  const [a, b] = await Promise.all([s.demos.getDemo('Glute_Bridge'), s.demos.getDemo('Glute_Bridge')]);
  assert.deepEqual(a, b);
  assert.equal(s.fetch.calls.length, 1);
});

test('ids outside the program are never fetched; old entries are pruned on start', async () => {
  const at = Date.UTC(2026, 11, 1, 8);
  const old = { Gone_Move: { at, data: { name: 'Gone' } }, Glute_Bridge: { at, data: { name: 'Kept', video: null } } };
  const storage = memStorage({ [STORE_KEY]: JSON.stringify(old), 'fitmas.v1': '{"seed":1}' });
  const s = setup({ storage });
  assert.deepEqual(Object.keys(stored(storage)), ['Glute_Bridge']);
  assert.equal(await s.demos.getDemo('Gone_Move'), null);
  assert.equal(await s.demos.getDemo('../../v1/exercises?q=x'), null);
  assert.equal(s.fetch.calls.length, 0);
  assert.equal(storage.getItem('fitmas.v1'), '{"seed":1}', 'progress is never touched');
});

test('unreadable storage and quota errors only turn caching off', async () => {
  const bad = setup({ storage: memStorage({ [STORE_KEY]: '{not json' }) });
  assert.equal((await bad.demos.getDemo('Glute_Bridge')).name, 'Glute Bridge');
  const full = setup({ storage: memStorage({}, { quota: true }) });
  assert.equal((await full.demos.getDemo('Glute_Bridge')).name, 'Glute Bridge');
  assert.equal(full.demos.peek('Glute_Bridge').name, 'Glute Bridge', 'still held in memory');
  const none = createDemos({ endpoint: ENDPOINT, ids: IDS, storage: null, fetch: fakeFetch(), now: Date.now, sleep: async () => {}, warm: () => {}, log: { warn() {} } });
  assert.equal((await none.getDemo('Glute_Bridge')).name, 'Glute Bridge');
});

test('stored copies hold only the trimmed fields, under their own key', async () => {
  const s = setup();
  await s.demos.getDemo('Mountain_Climbers');
  assert.deepEqual([...s.storage.map.keys()], [STORE_KEY]);
  const rec = stored(s.storage).Mountain_Climbers;
  assert.deepEqual(Object.keys(rec).sort(), ['at', 'data']);
  assert.deepEqual(rec.data, trimDemo(json('Mountain_Climbers').data));
  assert.ok(!('images' in rec.data) && !('keywords' in rec.data) && !('videos' in rec.data));
});

test('prefetch de-duplicates, runs at most 3 at a time, then warms the clips', async () => {
  const s = setup({ table: { Pushups: [200, raw('Glute_Bridge').replace(/Glute_Bridge/g, 'Pushups')], Plank: [200, raw('Cossack_Squat')] } });
  await s.demos.prefetch(['Glute_Bridge', 'Mountain_Climbers', 'Glute_Bridge', 'Cossack_Squat', 'Pushups', 'Plank', null, 'Nope']);
  assert.equal(s.fetch.calls.length, 5);
  assert.ok(s.fetch.maxActive <= 3, `max ${s.fetch.maxActive} at once`);
  assert.deepEqual(s.warmed.sort(), ['https://cdn.exerciseapi.dev/v1/Glute_Bridge.mp4', 'https://cdn.exerciseapi.dev/v1/Mountain_Climbers.mp4',
    'https://cdn.exerciseapi.dev/v1/Pushups.mp4'].sort());
  await s.demos.prefetch(['Glute_Bridge']);
  assert.equal(s.fetch.calls.length, 5, 'cached ids are not fetched again');
});

test('prefetch can skip warming (a run sheet of a day that cannot be played yet only needs the data)', async () => {
  const s = setup();
  await s.demos.prefetch(['Glute_Bridge', 'Mountain_Climbers'], { warm: false });
  assert.equal(s.fetch.calls.length, 2);
  assert.deepEqual(s.warmed, []);
});

test('no endpoint means no requests at all', async () => {
  const f = fakeFetch();
  const d = createDemos({ endpoint: '', ids: IDS, storage: memStorage(), fetch: f, now: Date.now, sleep: async () => {}, warm: () => {}, log: { warn() {} } });
  assert.equal(await d.getDemo('Glute_Bridge'), null);
  await d.prefetch(IDS);
  assert.equal(f.calls.length, 0);
});

test('the endpoint may end with a slash', async () => {
  const f = fakeFetch();
  const d = createDemos({ endpoint: `${ENDPOINT}/`, ids: IDS, storage: memStorage(), fetch: f, now: Date.now, sleep: async () => {}, warm: () => {}, log: { warn() {} } });
  await d.getDemo('Glute_Bridge');
  assert.equal(f.calls[0], `${ENDPOINT}/exercises/Glute_Bridge`);
});
