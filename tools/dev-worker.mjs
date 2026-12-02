// Runs the demos Worker (worker/index.js) locally on http://localhost:8787, so the whole
// feature can be tried without deploying anything:
//
//   EXERCISEAPI_KEY=exlib_... node tools/dev-worker.mjs
//   # then, in js/program.js:  demos: { endpoint: 'http://localhost:8787' }
//   python3 -m http.server 8000   (and open http://localhost:8000/)
//
// Set USE_CURL=1 to reach the API through curl instead of Node's fetch. PORT changes the port.
// Do not commit the endpoint change: it is for your machine only.
import { createServer } from 'node:http';
import { handle } from '../worker/index.js';
import { curlFetch } from './curl-fetch.mjs';

const port = Number(process.env.PORT) || 8787;
const env = {
  EXERCISEAPI_KEY: process.env.EXERCISEAPI_KEY || '',
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || 'http://localhost:*,http://127.0.0.1:*',
};
if (!env.EXERCISEAPI_KEY) console.warn('EXERCISEAPI_KEY is not set: every request will answer 500 WORKER_MISCONFIGURED.');
const upstream = process.env.USE_CURL ? curlFetch : fetch;

createServer(async (req, res) => {
  const request = new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: req.headers });
  const out = await handle(request, env, upstream);
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
  console.log(req.method, req.url, req.headers.origin || '-', out.status);
}).listen(port, () => console.log(`Fitmas demos Worker (local) on http://localhost:${port}`));
