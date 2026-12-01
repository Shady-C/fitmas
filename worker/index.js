// Fitmas demos proxy: a Cloudflare Worker that forwards GET /exercises/:id to exerciseapi.dev
// with the owner's key, so the key never reaches the site, the repo or the browser.
//
// - Only ids in ALLOWLIST are served; anything else is a 404 in the API's error envelope.
// - Only the origins in ALLOWED_ORIGINS (comma-separated; "http://localhost:*" allows any
//   localhost port) may call it: no Origin or another origin is refused with a 403.
// - An optional per-IP limit through Cloudflare's rate-limiting binding (RATE_LIMITER).
// - Nothing is cached here (API terms: no shared caching); each device caches its own copy.
// Deploy steps: README, "Exercise demos". Plain module, no dependencies; tests/worker.test.js
// runs handle() in Node.

const API = 'https://api.exerciseapi.dev/v1/exercises/';
const DOCS = 'https://github.com/Shady-C/fitmas#exercise-demos';

// Every `demo` id in js/program.js must be here (tests/worker.test.js checks it).
export const ALLOWLIST = [
  '90-90_Hip_Stretch_Transition', 'Alternate_Heel_Touchers', 'Alternating_Jump_Lunge',
  'Archer_Push-Up', 'Arm_Circles', 'Barbell_Curl', 'Bear_Crawl', 'Bent_Over_Barbell_Row',
  'Bicycle_Crunch', 'Bird_Dog', 'Bodyweight_Squat', 'Bodyweight_Walking_Lunge', 'Burpee',
  'Butt_Kickers', 'Cat-Cow_Pose', 'Cossack_Squat', 'Dead_Bug', 'Diamond_Push-Up',
  'Downward_Facing_Dog', 'Dumbbell_Floor_Press', 'Dumbbell_Reverse_Fly', 'Dumbbell_Split_Squat',
  'Garland_Pose', 'Glute_Bridge', 'Glute_Kickback', 'Good_Morning', 'High_Knees',
  'Hollow_Body_Hold', 'Jackknife_Sit-Up', 'Jump_Squat', 'Jumping_Jacks',
  'Kettlebell_Bent_Over_Row', 'Kettlebell_Goblet_Squat', 'Kettlebell_Single_Leg_Deadlift',
  'Lateral_Lunge', 'Marching_In_Place', 'Modified_Plank', 'Mountain_Climbers', 'Pendlay_Row',
  'Pike_Push-Up', 'Plank', 'Plank_Jack', 'Plie_Dumbbell_Squat', 'Plyo_Push-up', 'Prone_W_Raise',
  'Prone_Y_Raise', 'Pushups', 'Reverse_Crunch', 'Reverse_Lunge', 'Side_Plank',
  'Single-Leg_Glute_Bridge', 'Skater_Jump', 'Star_Jump', 'Straight-Arm_Dumbbell_Pullover',
  'Superman', 'Tuck_Jumps', 'Wall_Angels', 'Wall_Push_Up', 'Wall_Sit', 'Wide_Grip_Push-Up',
  'Worlds_Greatest_Stretch',
];
const ALLOWED = new Set(ALLOWLIST);

const PASS_HEADERS = ['Retry-After', 'X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'];

// "https://shady-c.github.io,http://localhost:*" -> exact origins, plus "<scheme>://<host>:*"
// patterns that match that host on any numeric port.
export function originAllowed(origin, list) {
  if (typeof origin !== 'string' || !origin) return false;
  return String(list || '').split(',').map((s) => s.trim()).filter(Boolean).some((rule) => {
    if (!rule.endsWith(':*')) return origin === rule;
    const base = rule.slice(0, -2);
    return origin.startsWith(`${base}:`) && /^\d{1,5}$/.test(origin.slice(base.length + 1));
  });
}

function cors(origin) {
  return origin ? {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Expose-Headers': PASS_HEADERS.join(', '),
    Vary: 'Origin',
  } : { Vary: 'Origin' };
}

function fail(status, code, message, hint, origin, extra = {}) {
  const body = JSON.stringify({ error: { code, message, hint, docs_url: DOCS, details: null } });
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(origin), ...extra },
  });
}

export async function handle(request, env = {}, fetchImpl = fetch) {
  const origin = request.headers.get('Origin');
  if (!originAllowed(origin, env.ALLOWED_ORIGINS)) {
    return fail(403, 'FORBIDDEN_ORIGIN', 'This origin may not use the Fitmas demos proxy.',
      'Deploy your own Worker for your copy of Fitmas, or blank demos.endpoint in js/program.js.', null);
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { ...cors(origin), 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400' },
    });
  }
  if (request.method !== 'GET') {
    return fail(405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.', 'Use GET /exercises/:id.', origin, { Allow: 'GET, OPTIONS' });
  }
  const m = /^\/exercises\/([^/]+)$/.exec(new URL(request.url).pathname);
  if (!m || !ALLOWED.has(m[1])) {
    return fail(404, 'NOT_FOUND', 'No demo for that exercise here.', 'Only ids listed in worker/index.js are served.', origin);
  }
  if (env.RATE_LIMITER) {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const { success } = await env.RATE_LIMITER.limit({ key: ip });
    if (!success) {
      return fail(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests from this device.', 'Wait a minute and try again.', origin, { 'Retry-After': '60' });
    }
  }
  if (!env.EXERCISEAPI_KEY) {
    return fail(500, 'WORKER_MISCONFIGURED', 'The Worker has no API key.', 'Run: wrangler secret put EXERCISEAPI_KEY', origin);
  }
  let res;
  try {
    res = await fetchImpl(API + m[1], { headers: { 'X-API-Key': env.EXERCISEAPI_KEY, Accept: 'application/json' }, cache: 'no-store' });
  } catch {
    return fail(502, 'UPSTREAM_UNREACHABLE', 'exerciseapi.dev could not be reached.', 'Try again later.', origin);
  }
  const headers = { 'Content-Type': res.headers.get('Content-Type') || 'application/json', 'Cache-Control': 'private, max-age=3600', ...cors(origin) };
  for (const h of PASS_HEADERS) {
    const v = res.headers.get(h);
    if (v !== null) headers[h] = v;
  }
  return new Response(await res.text(), { status: res.status, headers });
}

export default { fetch: (request, env) => handle(request, env) };
