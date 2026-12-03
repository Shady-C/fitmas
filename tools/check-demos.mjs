// Checks every exerciseapi.dev id that js/program.js maps (`demo: ...`) against the live API and
// prints which moves have a clip. Run it locally after editing the mapping:
//
//   EXERCISEAPI_KEY=exlib_... node tools/check-demos.mjs
//
// Exits with 1 if any id is not found. USE_CURL=1 sends the requests through curl instead of
// Node's fetch (it also falls back to curl by itself when fetch cannot reach the network).
// Not run in CI: there is no key there.
import { PROGRAM } from '../js/program.js';
import { curlFetch } from './curl-fetch.mjs';

const key = process.env.EXERCISEAPI_KEY;
if (!key) {
  console.error('Set EXERCISEAPI_KEY to your exerciseapi.dev key.');
  process.exit(2);
}
let transport = process.env.USE_CURL ? curlFetch : fetch;
async function get(id) {
  const url = `https://api.exerciseapi.dev/v1/exercises/${encodeURIComponent(id)}`;
  const init = { headers: { 'X-API-Key': key } };
  try {
    return await transport(url, init);
  } catch (err) {
    if (transport === curlFetch) throw err;
    transport = curlFetch; // e.g. behind a proxy Node's fetch does not use
    return transport(url, init);
  }
}

const moves = [
  ...PROGRAM.warmup.map((m) => ['warm-up', m]),
  ...PROGRAM.mobility.map((m) => ['mobility', m]),
  ...PROGRAM.exercises.map((e) => [e.pattern, e]),
];
const results = new Map();
const rows = [];
let missing = 0;
for (const [group, m] of moves) {
  if (!m.demo) { rows.push([group, m.name, '-', 'no demo', '', '']); continue; }
  if (!results.has(m.demo)) {
    const res = await get(m.demo);
    const body = await res.json().catch(() => null);
    const v = body && body.data && Array.isArray(body.data.videos) ? body.data.videos[0] : null;
    results.set(m.demo, { status: res.status, name: body && body.data ? body.data.name : '', clip: v ? v.aspectRatio || '?' : '' });
  }
  const r = results.get(m.demo);
  if (r.status !== 200) missing += 1;
  rows.push([group, m.name, m.demo, r.status === 200 ? 'found' : `HTTP ${r.status}`, r.clip ? `clip ${r.clip}` : 'no clip', r.name]);
}
const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
for (const r of rows) console.log(r.map((c, i) => String(c).padEnd(widths[i])).join('  '));
const mapped = rows.filter((r) => r[2] !== '-');
console.log(`\n${mapped.length} of ${rows.length} moves mapped (${results.size} ids), ${mapped.filter((r) => r[4].startsWith('clip')).length} with a clip, ${missing} not found.`);
process.exit(missing ? 1 : 0);
