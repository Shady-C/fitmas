import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROGRAM } from '../js/program.js';
import { demoIds } from '../js/plan.js';
import { ALLOWLIST, handle, originAllowed } from '../worker/index.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/exerciseapi/${name}.json`, import.meta.url), 'utf8');
const SITE = 'https://shady-c.github.io';
const ENV = { EXERCISEAPI_KEY: 'exlib_testkeytestkeytestkeytestkeyte', ALLOWED_ORIGINS: `${SITE},http://localhost:*` };

// A fake upstream: records calls and answers from the fixtures.
function upstream(status = 200, body = fixture('Glute_Bridge'), headers = {}) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } });
  };
  fn.calls = calls;
  return fn;
}

const req = (path, { origin = SITE, method = 'GET', ip = '203.0.113.7' } = {}) => {
  const headers = { 'CF-Connecting-IP': ip };
  if (origin) headers.Origin = origin;
  return new Request(`https://fitmas-demos.example.workers.dev${path}`, { method, headers });
};

const envelope = async (res) => {
  const body = await res.json();
  assert.equal(typeof body.error, 'object', 'error envelope');
  for (const k of ['code', 'message', 'hint', 'docs_url']) assert.ok(k in body.error, `envelope has ${k}`);
  return body.error;
};

test('every demo id in program.js is in the Worker allowlist', () => {
  const missing = demoIds(PROGRAM).filter((id) => !ALLOWLIST.includes(id));
  assert.deepEqual(missing, [],
    `program.js names demo ids the Worker would refuse: ${missing.join(', ')}. Add them to ALLOWLIST in worker/index.js `
    + "(and redeploy the Worker), or set demos.endpoint to '' in program.js.");
  assert.equal(new Set(ALLOWLIST).size, ALLOWLIST.length, 'no duplicates in the allowlist');
});

test('origins: exact matches and localhost ports only', () => {
  const list = ENV.ALLOWED_ORIGINS;
  assert.ok(originAllowed(SITE, list));
  assert.ok(originAllowed('http://localhost:8000', list));
  assert.ok(originAllowed('http://localhost:5173', list));
  for (const bad of ['https://evil.example', 'https://shady-c.github.io.evil.example', 'http://localhost',
    'http://localhost:80x', 'http://localhost:8000.evil.example', 'https://localhost:8000', 'null', '', null, undefined]) {
    assert.ok(!originAllowed(bad, list), String(bad));
  }
  assert.ok(!originAllowed(SITE, ''), 'nothing is allowed when ALLOWED_ORIGINS is unset');
});

test('an allowed GET is forwarded with the key, uncached, and returned as-is', async () => {
  const up = upstream(200, fixture('Glute_Bridge'), {
    'X-RateLimit-Limit': '10000', 'X-RateLimit-Remaining': '9886', 'X-RateLimit-Reset': '1796169600',
    'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*', 'Set-Cookie': 'a=b',
  });
  const res = await handle(req('/exercises/Glute_Bridge'), ENV, up);
  assert.equal(res.status, 200);
  assert.equal(up.calls.length, 1);
  assert.equal(up.calls[0].url, 'https://api.exerciseapi.dev/v1/exercises/Glute_Bridge');
  assert.equal(new Headers(up.calls[0].init.headers).get('X-API-Key'), ENV.EXERCISEAPI_KEY);
  assert.equal(up.calls[0].init.cache, 'no-store', 'no shared caching of API data');
  assert.equal(await res.text(), fixture('Glute_Bridge'));
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), SITE);
  assert.match(res.headers.get('Vary') || '', /Origin/);
  assert.equal(res.headers.get('X-RateLimit-Remaining'), '9886');
  assert.match(res.headers.get('Cache-Control'), /private/);
  assert.equal(res.headers.get('Set-Cookie'), null);
  assert.equal(res.headers.get('Content-Type'), 'application/json');
});

test('API errors and 429s pass through with Retry-After', async () => {
  const nf = await handle(req('/exercises/Glute_Bridge'), ENV, upstream(404, fixture('not-found')));
  assert.equal(nf.status, 404);
  assert.equal((await envelope(nf)).code, 'NOT_FOUND');
  const limited = upstream(429, JSON.stringify({ error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Slow down', hint: 'Wait', docs_url: 'https://exerciseapi.dev/docs/errors' } }),
    { 'Retry-After': '32', 'X-RateLimit-Limit': '300', 'X-RateLimit-Remaining': '0' });
  const res = await handle(req('/exercises/Glute_Bridge'), ENV, limited);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('Retry-After'), '32');
  assert.equal(res.headers.get('X-RateLimit-Remaining'), '0');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), SITE);
  assert.match(res.headers.get('Access-Control-Expose-Headers'), /Retry-After/);
});

test('ids outside the allowlist get a 404 envelope and never reach the API', async () => {
  for (const path of ['/exercises/Barbell_Bench_Press_-_Medium_Grip', '/exercises/', '/exercises', '/exercises/Glute_Bridge/x',
    '/exercises/..%2Fexercises', '/v1/exercises/Glute_Bridge', '/', '/exercises/glute_bridge']) {
    const up = upstream();
    const res = await handle(req(path), ENV, up);
    assert.equal(res.status, 404, path);
    assert.equal((await envelope(res)).code, 'NOT_FOUND');
    assert.equal(up.calls.length, 0, path);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), SITE, 'the site can read the 404');
  }
});

test('requests with no Origin or a foreign one are refused', async () => {
  for (const origin of [null, 'https://evil.example', 'http://localhost']) {
    const up = upstream();
    const res = await handle(req('/exercises/Glute_Bridge', { origin }), ENV, up);
    assert.equal(res.status, 403, String(origin));
    assert.equal((await envelope(res)).code, 'FORBIDDEN_ORIGIN');
    assert.equal(up.calls.length, 0);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  }
});

test('only GET and OPTIONS', async () => {
  const pre = await handle(req('/exercises/Glute_Bridge', { method: 'OPTIONS' }), ENV, upstream());
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), SITE);
  assert.match(pre.headers.get('Access-Control-Allow-Methods'), /GET/);
  assert.doesNotMatch(pre.headers.get('Access-Control-Allow-Methods'), /POST/);
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const up = upstream();
    const res = await handle(req('/exercises/Glute_Bridge', { method }), ENV, up);
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get('Allow'), 'GET, OPTIONS');
    assert.equal(up.calls.length, 0);
  }
});

test('the per-IP rate limit answers 429 before calling the API', async () => {
  const seen = [];
  const env = { ...ENV, RATE_LIMITER: { limit: async ({ key }) => { seen.push(key); return { success: false }; } } };
  const up = upstream();
  const res = await handle(req('/exercises/Glute_Bridge', { ip: '198.51.100.9' }), env, up);
  assert.equal(res.status, 429);
  assert.deepEqual(seen, ['198.51.100.9']);
  assert.equal(res.headers.get('Retry-After'), '60');
  assert.equal((await envelope(res)).code, 'RATE_LIMIT_EXCEEDED');
  assert.equal(up.calls.length, 0);
  const ok = { ...ENV, RATE_LIMITER: { limit: async () => ({ success: true }) } };
  assert.equal((await handle(req('/exercises/Glute_Bridge'), ok, upstream())).status, 200);
});

test('a missing key or an unreachable API gives a 5xx envelope, never a crash', async () => {
  const noKey = await handle(req('/exercises/Glute_Bridge'), { ...ENV, EXERCISEAPI_KEY: '' }, upstream());
  assert.equal(noKey.status, 500);
  assert.equal((await envelope(noKey)).code, 'WORKER_MISCONFIGURED');
  const down = await handle(req('/exercises/Glute_Bridge'), ENV, async () => { throw new TypeError('fetch failed'); });
  assert.equal(down.status, 502);
  assert.equal((await envelope(down)).code, 'UPSTREAM_UNREACHABLE');
  assert.equal(down.headers.get('Access-Control-Allow-Origin'), SITE);
});
