import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import { KEY, defaultState, mergeStates, save, peek, readBeforeImport } from '../js/store.js';
import { createCloud, statusText, CLOUD_KEY, joinStart, validInvite } from '../js/cloud.js';
import { toISODate } from '../js/progress.js';

// A fork with sync off, whatever the shipped program.js has.
const LOCAL = { ...PROGRAM, cloud: { url: '', anonKey: '' } };
const CFG = { ...PROGRAM, cloud: { url: 'https://proj.supabase.test', anonKey: 'anon-key' } };
const NOW = new Date('2026-12-05T12:00:00.000Z');
const rec = (d) => ({ completedAt: `2026-12-0${d}T08:00:00.000Z`, late: false, swaps: {}, notes: '' });
const withDays = (seed, nums, over = {}) => {
  const days = {};
  for (const n of nums) days[n] = rec(n);
  return { ...defaultState(PROGRAM, seed), startDate: '2026-12-01', days, updatedAt: '2026-12-04T09:00:00.000Z', ...over };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

function memStorage() {
  const m = new Map();
  return {
    map: m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
  };
}

const user = (id = 'u1') => ({ id, email: `${id}@example.test`, user_metadata: { full_name: `Name ${id}` } });

// A stand-in for a Supabase client: auth, rpc and a tiny from() query builder over an in-memory db.
function stubClient({ session = null, progress = null, offline = false } = {}) {
  const db = {
    progress, // { state, rev } | null
    profiles: { u1: { display_name: 'Ann', invite_code: 'inviteAnn01' } },
    crew_stats: [],
    nudges: [],
    friendships: [],
  };
  const calls = [];
  const fail = { data: null, error: { message: 'Failed to fetch' } };
  let revN = 0;
  const client = {
    db,
    calls,
    offline,
    authCb: null,
    auth: {
      session,
      async getSession() { return { data: { session: client.auth.session }, error: null }; },
      onAuthStateChange(cb) { client.authCb = cb; return { data: { subscription: { unsubscribe() {} } } }; },
      async signInWithOtp(args) { calls.push(['otp', args]); return { data: {}, error: null }; },
      async signInWithOAuth(args) { calls.push(['oauth', args]); return { data: {}, error: null }; },
      async verifyOtp(args) {
        calls.push(['verifyOtp', args]);
        if (args.token !== '123456') return { data: { session: null }, error: { message: 'Token has expired or is invalid' } };
        client.auth.session = { user: user('u1') };
        if (client.authCb) client.authCb('SIGNED_IN', client.auth.session);
        return { data: { session: client.auth.session, user: client.auth.session.user }, error: null };
      },
      async signOut() { calls.push(['signOut']); client.auth.session = null; return { error: null }; },
    },
    async rpc(name, args) {
      calls.push(['rpc', name, args]);
      if (client.offline) return fail;
      if (name === 'save_progress') {
        const cur = db.progress;
        if ((cur ? cur.rev : null) !== args.expected_rev) {
          return { data: [{ ok: false, rev: cur ? cur.rev : null, state: cur ? cur.state : null }], error: null };
        }
        const rev = `r${++revN}`;
        db.progress = { state: JSON.parse(JSON.stringify(args.state)), rev };
        return { data: [{ ok: true, rev, state: null }], error: null };
      }
      if (name === 'accept_invite') return { data: true, error: null };
      if (name === 'crew_board') {
        return { data: [
          { user_id: 'u3', display_name: 'Cy', current_streak: 1, days_done: 1, finished: false, is_self: false },
          { user_id: 'u1', display_name: 'Ann', current_streak: 4, days_done: 4, finished: false, is_self: true },
        ], error: null };
      }
      if (name === 'regenerate_invite') return { data: 'newCode0001', error: null };
      if (name === 'unseen_nudges') return { data: [{ id: 7, from_name: 'Cy', line_key: 'coach:1', created_at: 'x' }], error: null };
      if (name === 'invite_preview') return { data: [{ display_name: 'Ann', current_streak: 3, days_done: 4 }], error: null };
      return { data: null, error: null };
    },
    from(table) {
      const q = { table, op: 'select', filters: [], cols: null, row: null, single: false };
      const b = {
        select(cols) { q.cols = cols; return b; },
        eq(c, v) { q.filters.push(['eq', c, v]); return b; },
        in(c, v) { q.filters.push(['in', c, v]); return b; },
        maybeSingle() { q.single = true; return b; },
        upsert(row) { q.op = 'upsert'; q.row = row; return b; },
        update(row) { q.op = 'update'; q.row = row; return b; },
        delete() { q.op = 'delete'; return b; },
        then(res, rej) { return Promise.resolve(run(q)).then(res, rej); },
      };
      return b;
    },
  };
  function run(q) {
    calls.push(['from', q.table, q.op, q.row, q.filters]);
    if (client.offline) return fail;
    const me = client.auth.session && client.auth.session.user.id;
    if (q.table === 'progress' && q.op === 'select') return { data: db.progress ? { ...db.progress } : null, error: null };
    if (q.table === 'crew_stats' && q.op === 'upsert') {
      if (q.row.tz === 'Mars/Olympus') return { data: null, error: { code: '23503', message: 'unknown zone' } };
      db.crew_stats.push(q.row);
      return { data: null, error: null };
    }
    if (q.table === 'profiles' && q.op === 'select') return { data: db.profiles[me] || null, error: null };
    if (q.table === 'profiles' && q.op === 'update') { db.profiles[me] = { ...db.profiles[me], ...q.row }; return { data: null, error: null }; }
    return { data: null, error: null };
  }
  return client;
}

// The app's side: one in-memory state, saved to storage like app.js does.
function harness({ nav, storage: givenStorage, tz = 'Europe/Berlin', program = CFG, local = withDays(1, [1], { cloudOwner: 'u1' }), client = stubClient(), loadClient, busy } = {}) {
  const storage = givenStorage || memStorage();
  const h = { state: local, storage, client, loads: 0, sets: [] };
  save(local, storage);
  h.cloud = createCloud({
    program,
    storage,
    now: () => NOW,
    tz,
    pageUrl: () => 'https://x.test/fitmas/',
    nav,
    getState: () => h.state,
    setState: (next, { mode = 'merge' } = {}) => {
      h.sets.push(mode);
      h.state = mode === 'merge' ? mergeStates(h.state, next) : next;
      if (mode !== 'forget') save(h.state, storage);
    },
    busy: busy || (() => false),
    loadClient: loadClient || (async () => { h.loads++; return client; }),
  });
  return h;
}
const signedIn = (opts = {}) => stubClient({ session: { user: user('u1') }, ...opts });
const meta = (h) => JSON.parse(h.storage.getItem(CLOUD_KEY) || 'null');
const rpcCalls = (h, name) => h.client.calls.filter((c) => c[0] === 'rpc' && c[1] === name);

test('config absent → mode off and no client load', async () => {
  let loads = 0;
  const h = harness({ program: LOCAL, loadClient: async () => { loads++; return stubClient(); } });
  assert.equal(h.cloud.status().mode, 'off');
  h.cloud.markDirty();
  await h.cloud.syncNow();
  assert.equal(loads, 0);
  assert.equal(h.cloud.status().mode, 'off');
  assert.equal(h.storage.getItem(CLOUD_KEY), null);
  const noCloud = harness({ program: { ...PROGRAM, cloud: undefined } });
  await noCloud.cloud.syncNow();
  assert.equal(noCloud.cloud.status().mode, 'off');
  assert.equal(noCloud.loads, 0);
});

test('client load failure leaves Fitmas local-only', async () => {
  let fails = true;
  let loads = 0;
  const client = signedIn({ progress: null });
  const h = harness({ client, loadClient: async () => { loads++; if (fails) throw new Error('CDN blocked'); return client; } });
  const before = JSON.stringify(h.state);
  h.cloud.markDirty();
  await assert.doesNotReject(h.cloud.syncNow());
  const st = h.cloud.status();
  assert.equal(st.mode, 'offline');
  assert.equal(statusText(st, NOW), 'Waiting for connection');
  assert.equal(meta(h).dirty, true);
  assert.equal(JSON.stringify(h.state), before);
  await h.cloud.syncNow(); // the next trigger tries again
  assert.equal(loads, 2);
  fails = false;
  await h.cloud.syncNow();
  assert.equal(loads, 3);
  assert.equal(h.cloud.status().mode, 'synced');
  assert.equal(meta(h).dirty, false);
});

test('signed-in sync pulls, merges, pushes, writes crew_stats', async () => {
  const server = withDays(1, [2], { cloudOwner: 'u1', updatedAt: '2026-12-04T10:00:00.000Z' });
  const client = signedIn({ progress: { state: server, rev: 'r0' } });
  const h = harness({ client });
  h.cloud.markDirty();
  await h.cloud.syncNow();
  assert.deepEqual(Object.keys(h.state.days).sort(), ['1', '2']);
  assert.equal(h.state.cloudOwner, 'u1');
  assert.deepEqual(Object.keys(peek(CFG, h.storage).days).sort(), ['1', '2']);
  assert.deepEqual(Object.keys(client.db.progress.state.days).sort(), ['1', '2']);
  assert.equal(client.db.progress.state.cloudOwner, 'u1');
  assert.equal(rpcCalls(h, 'save_progress')[0][2].expected_rev, 'r0');
  const m = meta(h);
  assert.equal(m.dirty, false);
  assert.equal(m.rev, client.db.progress.rev);
  assert.equal(m.lastSyncAt, NOW.toISOString());
  const st = h.cloud.status();
  assert.equal(st.mode, 'synced');
  assert.equal(st.at, NOW.toISOString());
  assert.deepEqual(st.user, { id: 'u1', email: 'u1@example.test', name: 'Ann' });
  assert.equal(statusText(st, NOW), 'Synced just now');
  assert.equal(client.db.crew_stats.length, 1);
  const row = client.db.crew_stats[0];
  assert.equal(row.user_id, 'u1');
  assert.equal(row.days_done, 2);
  assert.equal(row.tz, 'Europe/Berlin');
  // The device's local date (as progress.js counts days), whatever zone it publishes.
  assert.equal(row.today_date, toISODate(NOW));
});

test('push refused for a vanished row retries as a first write', async () => {
  const client = signedIn({ progress: null });
  const h = harness({ client });
  // The device remembers a rev but the server has no row (stale pull vs. push).
  const orig = client.from.bind(client);
  client.from = (t) => (t === 'progress' ? { select() { return this; }, eq() { return this; }, maybeSingle() { return this; },
    then(res) { return Promise.resolve({ data: { state: withDays(1, [3], { cloudOwner: 'u1' }), rev: 'gone' }, error: null }).then(res); } } : orig(t));
  await h.cloud.syncNow();
  const saves = rpcCalls(h, 'save_progress');
  assert.equal(saves.length, 2);
  assert.equal(saves[0][2].expected_rev, 'gone');
  assert.equal(saves[1][2].expected_rev, null);
  assert.equal(h.cloud.status().mode, 'synced');
  assert.ok(h.state.days[3] && h.state.days[1]);
});

test('offline sync keeps dirty and mode offline', async () => {
  const client = signedIn({ progress: null });
  const h = harness({ client });
  await h.cloud.syncNow();
  assert.equal(h.cloud.status().mode, 'synced');
  client.offline = true;
  h.state = { ...h.state, days: { ...h.state.days, 2: rec(2) } };
  h.cloud.markDirty();
  assert.equal(h.cloud.status().mode, 'pending');
  const before = JSON.stringify(h.state);
  await assert.doesNotReject(h.cloud.syncNow());
  assert.equal(h.cloud.status().mode, 'offline');
  assert.equal(meta(h).dirty, true);
  assert.equal(JSON.stringify(h.state), before);
  client.offline = false;
  await h.cloud.syncNow();
  assert.equal(h.cloud.status().mode, 'synced');
  assert.ok(client.db.progress.state.days[2]);
});

test('first sign-in on unowned progress uses firstMerge and sets cloudOwner', async () => {
  // Server empty: the local copy is pushed and becomes the account's.
  const empty = signedIn({ progress: null });
  const a = harness({ client: empty, local: withDays(5, [1, 2, 3]) });
  await a.cloud.syncNow();
  assert.equal(a.state.cloudOwner, 'u1');
  assert.equal(peek(CFG, a.storage).cloudOwner, 'u1');
  assert.equal(empty.db.progress.state.cloudOwner, 'u1');
  assert.equal(empty.db.progress.state.seed, 5);

  // Server has fewer days and an unowned copy (pushed before owners existed): the device's plan
  // wins, every day survives, and the result is owned by the signed-in account.
  const server = withDays(9, [4], { cloudOwner: null, resetAt: '2026-12-01T00:00:00.000Z' });
  const both = signedIn({ progress: { state: server, rev: 'r0' } });
  const b = harness({ client: both, local: withDays(5, [1, 2, 3], { resetAt: '2026-12-03T00:00:00.000Z' }) });
  await b.cloud.syncNow();
  assert.equal(b.state.cloudOwner, 'u1');
  assert.equal(b.state.seed, 5);
  assert.deepEqual(Object.keys(b.state.days).sort(), ['1', '2', '3', '4']);
  assert.equal(b.state.planAt, NOW.toISOString());
  assert.equal(both.db.progress.state.cloudOwner, 'u1');
  assert.deepEqual(Object.keys(both.db.progress.state.days).sort(), ['1', '2', '3', '4']);
});

test('other owner → owner-mismatch, nothing pushed', async () => {
  const server = withDays(9, [4], { cloudOwner: 'u1' });
  const client = signedIn({ progress: { state: server, rev: 'r0' } });
  const local = withDays(5, [1, 2], { cloudOwner: 'u2' });
  const h = harness({ client, local });
  const before = JSON.stringify(h.state);
  h.cloud.markDirty();
  await h.cloud.syncNow();
  const st = h.cloud.status();
  assert.equal(st.mode, 'owner-mismatch');
  assert.equal(st.otherOwner, 'u2');
  assert.equal(rpcCalls(h, 'save_progress').length, 0);
  assert.equal(client.db.crew_stats.length, 0);
  assert.equal(JSON.stringify(h.state), before);
  assert.equal(client.db.progress.rev, 'r0');
});

test('set-aside stores old progress and loads server copy', async () => {
  const server = withDays(9, [4], { cloudOwner: 'u1' });
  const client = signedIn({ progress: { state: server, rev: 'r0' } });
  const local = withDays(5, [1, 2], { cloudOwner: 'u2' });
  const h = harness({ client, local });
  await h.cloud.syncNow();
  assert.equal(h.cloud.status().mode, 'owner-mismatch');
  await h.cloud.resolveOwnerMismatch('set-aside');
  const aside = JSON.parse(h.storage.getItem(`${KEY}.set-aside.u2`));
  assert.deepEqual(Object.keys(aside.days).sort(), ['1', '2']);
  assert.equal(aside.cloudOwner, 'u2');
  assert.equal(h.state.cloudOwner, 'u1');
  assert.equal(h.state.seed, 9);
  assert.deepEqual(Object.keys(h.state.days), ['4']);
  assert.ok(h.sets.includes('set'));
  assert.notEqual(h.cloud.status().mode, 'owner-mismatch');
  assert.deepEqual(Object.keys(client.db.progress.state.days), ['4']); // u2's days never reach u1

  // No server copy: a fresh plan owned by the account.
  const none = signedIn({ progress: null });
  const g = harness({ client: none, local: withDays(5, [1, 2], { cloudOwner: 'u2' }) });
  await g.cloud.syncNow();
  await g.cloud.resolveOwnerMismatch('set-aside');
  assert.ok(g.storage.getItem(`${KEY}.set-aside.u2`));
  assert.equal(g.state.cloudOwner, 'u1');
  assert.deepEqual(g.state.days, {});
  assert.equal(none.db.progress.state.cloudOwner, 'u1');
  assert.deepEqual(none.db.progress.state.days, {});
});

test('signOut({forget:false}) keeps fitmas.v1', async () => {
  const h = harness({ client: signedIn() });
  await h.cloud.syncNow();
  await h.cloud.signOut({ forget: false });
  assert.ok(h.storage.getItem(KEY));
  assert.equal(h.state.days[1].completedAt, rec(1).completedAt);
  assert.equal(h.cloud.status().mode, 'signed-out');
  assert.equal(h.cloud.status().user, null);
  assert.ok(h.client.calls.some((c) => c[0] === 'signOut'));
});

test('signOut({forget:true}) clears it', async () => {
  const h = harness({ client: signedIn() });
  await h.cloud.syncNow();
  await h.cloud.signOut({ forget: true });
  assert.equal(h.storage.getItem(KEY), null);
  assert.equal(h.storage.getItem(CLOUD_KEY), null);
  assert.deepEqual(h.state.days, {});
  assert.equal(h.state.cloudOwner, null);
  assert.equal(h.sets.at(-1), 'forget');
  assert.equal(h.cloud.status().mode, 'signed-out');
});

test('signOut({forget:true}) removes everything Fitmas keeps on this device', async () => {
  const h = harness({ client: signedIn() });
  await h.cloud.syncNow();
  h.storage.setItem(`${KEY}.before-import`, JSON.stringify({ kind: 'before-import', state: withDays(3, [1]), importedDays: [] }));
  h.storage.setItem('fitmas.nudged.v1', JSON.stringify({ date: '2026-12-05', user: 'u1', ids: ['u3'] }));
  h.storage.setItem(`${KEY}.set-aside.u2`, JSON.stringify(withDays(5, [1], { cloudOwner: 'u2' })));
  h.storage.setItem(`${KEY}.set-aside.u9`, JSON.stringify(withDays(6, [2], { cloudOwner: 'u9' })));
  h.storage.setItem('other.app', 'kept');
  await h.cloud.signOut({ forget: true });
  assert.deepEqual([...h.storage.map.keys()], ['other.app']);
  assert.equal(readBeforeImport(CFG, h.storage), null, 'no undo-import after a forget');

  // Without forget, the safety copies stay.
  const k = harness({ client: signedIn() });
  await k.cloud.syncNow();
  k.storage.setItem(`${KEY}.set-aside.u2`, JSON.stringify(withDays(5, [1], { cloudOwner: 'u2' })));
  await k.cloud.signOut({ forget: false });
  assert.ok(k.storage.getItem(`${KEY}.set-aside.u2`));
});

test('a set-aside copy of the signed-in account is restored on its next sync, then removed', async () => {
  const server = withDays(1, [4], { cloudOwner: 'u1', updatedAt: '2026-12-04T10:00:00.000Z' });
  const client = signedIn({ progress: { state: server, rev: 'r0' } });
  const h = harness({ client });
  h.storage.setItem(`${KEY}.set-aside.u1`, JSON.stringify(withDays(1, [2, 3], { cloudOwner: 'u1' })));
  await h.cloud.syncNow(); // not marked dirty: the restored days still get pushed
  assert.deepEqual(Object.keys(h.state.days).sort(), ['1', '2', '3', '4']);
  assert.deepEqual(Object.keys(peek(CFG, h.storage).days).sort(), ['1', '2', '3', '4']);
  assert.deepEqual(Object.keys(client.db.progress.state.days).sort(), ['1', '2', '3', '4']);
  assert.equal(h.storage.getItem(`${KEY}.set-aside.u1`), null);
  assert.equal(h.cloud.status().mode, 'synced');

  // Offline: the copy stays until a sync succeeds and its result is saved here.
  const off = signedIn({ progress: null, offline: true });
  const o = harness({ client: off });
  o.storage.setItem(`${KEY}.set-aside.u1`, JSON.stringify(withDays(1, [2], { cloudOwner: 'u1' })));
  await o.cloud.syncNow();
  assert.ok(o.storage.getItem(`${KEY}.set-aside.u1`));
  assert.equal(meta(o).dirty, true);
  off.offline = false;
  await o.cloud.syncNow();
  assert.equal(o.storage.getItem(`${KEY}.set-aside.u1`), null);
  assert.ok(off.db.progress.state.days[2]);

  // A sync whose result lands mid-workout is not applied: the copy stays for the next one.
  let running = false;
  const bc = signedIn({ progress: null });
  const b = harness({ client: bc, busy: () => running });
  b.storage.setItem(`${KEY}.set-aside.u1`, JSON.stringify(withDays(1, [2], { cloudOwner: 'u1' })));
  const orig = bc.rpc.bind(bc);
  let flips = 1;
  bc.rpc = async (...a) => { const r = await orig(...a); if (a[0] === 'save_progress' && flips-- > 0) running = true; return r; };
  await b.cloud.syncNow();
  assert.ok(b.storage.getItem(`${KEY}.set-aside.u1`));
  running = false;
  await b.cloud.syncNow();
  assert.equal(b.storage.getItem(`${KEY}.set-aside.u1`), null);
  assert.ok(b.state.days[2]);
});

test('first sign-in folds in a set-aside copy of that account', async () => {
  const client = signedIn({ progress: null });
  const h = harness({ client, local: withDays(5, [1]) });
  h.storage.setItem(`${KEY}.set-aside.u1`, JSON.stringify(withDays(5, [2], { cloudOwner: 'u1' })));
  await h.cloud.syncNow();
  assert.equal(h.state.cloudOwner, 'u1');
  assert.deepEqual(Object.keys(h.state.days).sort(), ['1', '2']);
  assert.deepEqual(Object.keys(client.db.progress.state.days).sort(), ['1', '2']);
  assert.equal(h.storage.getItem(`${KEY}.set-aside.u1`), null);
});

test('pending invite accepted on sign-in then cleared', async () => {
  const client = stubClient({ session: null, progress: null });
  const h = harness({ client });
  h.cloud.rememberInvite('inviteBob01');
  assert.equal(h.cloud.pendingInvite(), 'inviteBob01');
  await h.cloud.syncNow();
  assert.equal(h.cloud.status().mode, 'signed-out');
  assert.equal(rpcCalls(h, 'accept_invite').length, 0);
  // The magic link lands: Supabase reports the new session.
  client.auth.session = { user: user('u1') };
  client.authCb('SIGNED_IN', client.auth.session);
  await tick();
  await h.cloud.syncNow();
  const acc = rpcCalls(h, 'accept_invite');
  assert.equal(acc.length, 1);
  assert.deepEqual(acc[0][2], { code: 'inviteBob01' });
  assert.equal(h.cloud.pendingInvite(), null);
  assert.equal(meta(h).pendingInvite, null);
  assert.equal(h.cloud.status().mode, 'synced');
});

test('pending invite survives a failed accept', async () => {
  const client = signedIn({ progress: null, offline: true });
  const h = harness({ client });
  h.cloud.rememberInvite('inviteBob01');
  await h.cloud.syncNow();
  assert.equal(h.cloud.pendingInvite(), 'inviteBob01');
});

test('sign-in redirect carries the invite code', async () => {
  const client = stubClient({ session: null });
  const h = harness({ client });
  await h.cloud.signInEmail('a@example.test', '#join/inviteBob01');
  const otp = client.calls.find((c) => c[0] === 'otp')[1];
  assert.equal(otp.email, 'a@example.test');
  assert.equal(otp.options.emailRedirectTo, 'https://x.test/fitmas/#join/inviteBob01');
  h.cloud.rememberInvite('inviteCy001');
  await h.cloud.signInGoogle();
  const oauth = client.calls.find((c) => c[0] === 'oauth')[1];
  assert.equal(oauth.provider, 'google');
  assert.equal(oauth.options.redirectTo, 'https://x.test/fitmas/#join/inviteCy001');
});

test('a running workout defers sync; edits made during a sync stay dirty', async () => {
  let running = true;
  const client = signedIn({ progress: null });
  const h = harness({ client, busy: () => running });
  h.cloud.markDirty();
  await h.cloud.syncNow();
  assert.equal(rpcCalls(h, 'save_progress').length, 0);
  assert.equal(h.sets.length, 0);
  assert.equal(meta(h).dirty, true);
  running = false;
  // An edit lands while the sync is in flight.
  const orig = client.rpc.bind(client);
  client.rpc = async (name, args) => {
    if (name === 'save_progress') { h.state = { ...h.state, days: { ...h.state.days, 2: rec(2) } }; h.cloud.markDirty(); }
    return orig(name, args);
  };
  await h.cloud.syncNow();
  assert.ok(h.state.days[2], 'the concurrent edit is kept');
  assert.equal(meta(h).dirty, true);
  assert.equal(h.cloud.status().mode, 'pending');
});

test('a sync result arriving mid-workout is not applied', async () => {
  let running = false;
  const client = signedIn({ progress: { state: withDays(1, [2], { cloudOwner: 'u1' }), rev: 'r0' } });
  const h = harness({ client, busy: () => running });
  const orig = client.rpc.bind(client);
  client.rpc = async (name, args) => { if (name === 'save_progress') running = true; return orig(name, args); };
  await h.cloud.syncNow();
  assert.equal(h.sets.length, 0);
  assert.equal(h.state.days[2], undefined);
  assert.equal(meta(h).dirty, true);
});

test('crew and account calls', async () => {
  const client = signedIn({ progress: null });
  const h = harness({ client });
  await h.cloud.syncNow();
  assert.equal(h.cloud.inviteLink(), 'https://x.test/fitmas/#join/inviteAnn01');
  assert.equal(await h.cloud.regenerateInvite(), 'newCode0001');
  assert.equal(h.cloud.inviteLink(), 'https://x.test/fitmas/#join/newCode0001');
  const board = await h.cloud.board();
  assert.deepEqual(board.map((r) => [r.display_name, r.rank]), [['Ann', 1], ['Cy', 2]]);
  assert.deepEqual(await h.cloud.invitePreview('inviteAnn01'), { display_name: 'Ann', current_streak: 3, days_done: 4 });
  await h.cloud.nudge('u3', 'coach:1');
  assert.deepEqual(rpcCalls(h, 'send_nudge')[0][2], { to_user: 'u3', line_key: 'coach:1' });
  assert.equal((await h.cloud.unseenNudges())[0].from_name, 'Cy');
  await h.cloud.markNudgesSeen([7]);
  const seen = client.calls.find((c) => c[0] === 'from' && c[1] === 'nudges');
  assert.equal(seen[2], 'update');
  assert.deepEqual(seen[4], [['in', 'id', [7]]]);
  await h.cloud.removeFriend('u0');
  const del = client.calls.find((c) => c[0] === 'from' && c[1] === 'friendships');
  assert.deepEqual(del[4], [['eq', 'user_a', 'u0'], ['eq', 'user_b', 'u1']]);
  await h.cloud.setDisplayName(`  ${'x'.repeat(40)}  `);
  assert.equal(client.db.profiles.u1.display_name, 'x'.repeat(30));
  assert.equal(h.cloud.status().user.name, 'x'.repeat(30));
  // Capped by code points (as SQL char_length counts), never splitting an emoji in half.
  await h.cloud.setDisplayName(`${'a'.repeat(29)}😀😀`);
  assert.equal(client.db.profiles.u1.display_name, `${'a'.repeat(29)}😀`);
  assert.equal(Array.from(client.db.profiles.u1.display_name).length, 30);
  await h.cloud.setDisplayName('\u202EAnn\u2066e\u2069\u200F');
  assert.equal(client.db.profiles.u1.display_name, 'Anne', 'bidi controls never stored');
  await h.cloud.deleteAccount();
  assert.equal(rpcCalls(h, 'delete_my_account').length, 1);
  assert.equal(h.cloud.status().mode, 'signed-out');
  assert.equal(h.state.cloudOwner, null);
  assert.ok(h.storage.getItem(KEY));
});

test('crew_stats falls back to UTC for a zone the server does not know', async () => {
  const client = signedIn({ progress: null });
  const h = harness({ client, tz: 'Mars/Olympus' });
  await h.cloud.syncNow();
  assert.equal(client.db.crew_stats.length, 1);
  assert.equal(client.db.crew_stats[0].tz, 'UTC');
  assert.equal(h.cloud.status().mode, 'synced');
});

// ---------- review fixes ----------

test('a running workout is checked before the client loads or invites are accepted', async () => {
  const client = signedIn({ progress: null });
  const h = harness({ client, busy: () => true });
  h.cloud.rememberInvite('inviteBob01');
  await h.cloud.syncNow();
  assert.equal(h.loads, 0);
  assert.equal(rpcCalls(h, 'accept_invite').length, 0);
});

test('a clean sync with nothing new pushes nothing and skips an unchanged crew_stats row', async () => {
  const client = signedIn({ progress: null });
  const h = harness({ client });
  await h.cloud.syncNow();
  assert.equal(rpcCalls(h, 'save_progress').length, 1);
  assert.equal(client.db.crew_stats.length, 1);
  await h.cloud.syncNow(); // nothing changed anywhere
  assert.equal(rpcCalls(h, 'save_progress').length, 1);
  assert.equal(client.db.crew_stats.length, 1);
  assert.equal(h.cloud.status().mode, 'synced');
  h.state = { ...h.state, days: { ...h.state.days, 2: rec(2) } };
  h.cloud.markDirty();
  await h.cloud.syncNow();
  assert.equal(rpcCalls(h, 'save_progress').length, 2);
  assert.equal(client.db.crew_stats.length, 2);
  assert.equal(client.db.crew_stats[1].days_done, 2);
});

test('set-aside merges with an earlier stash of the same account', async () => {
  const client = signedIn({ progress: { state: withDays(9, [4], { cloudOwner: 'u1' }), rev: 'r0' } });
  const h = harness({ client, local: withDays(5, [2], { cloudOwner: 'u2' }) });
  h.storage.setItem(`${KEY}.set-aside.u2`, JSON.stringify(withDays(5, [1], { cloudOwner: 'u2' })));
  await h.cloud.syncNow();
  await h.cloud.resolveOwnerMismatch('set-aside');
  const aside = JSON.parse(h.storage.getItem(`${KEY}.set-aside.u2`));
  assert.deepEqual(Object.keys(aside.days).sort(), ['1', '2']);
});

test('resolving a mismatch restores the new account\'s own set-aside copy', async () => {
  const client = signedIn({ progress: { state: withDays(9, [4], { cloudOwner: 'u1' }), rev: 'r0' } });
  const h = harness({ client, local: withDays(5, [1, 2], { cloudOwner: 'u2' }) });
  h.storage.setItem(`${KEY}.set-aside.u1`, JSON.stringify(withDays(9, [3], { cloudOwner: 'u1' })));
  await h.cloud.syncNow();
  assert.equal(h.cloud.status().mode, 'owner-mismatch');
  assert.ok(await h.cloud.resolveOwnerMismatch('set-aside'));
  assert.equal(h.state.cloudOwner, 'u1');
  assert.deepEqual(Object.keys(h.state.days).sort(), ['3', '4']);
  assert.deepEqual(Object.keys(client.db.progress.state.days).sort(), ['3', '4']);
  assert.equal(h.storage.getItem(`${KEY}.set-aside.u1`), null);
  assert.deepEqual(Object.keys(JSON.parse(h.storage.getItem(`${KEY}.set-aside.u2`)).days).sort(), ['1', '2']);
});

test('meta writes keep fields another tab changed', async () => {
  const storage = memStorage();
  const client = signedIn({ progress: null });
  const h = harness({ client, storage });
  await h.cloud.syncNow();
  // Another tab remembers an invite after this one loaded its meta.
  storage.setItem(CLOUD_KEY, JSON.stringify({ ...meta(h), pendingInvite: 'inviteOther' }));
  h.cloud.markDirty();
  await h.cloud.syncNow();
  assert.equal(meta(h).pendingInvite, null, 'accepted by this tab\'s sync');
  assert.equal(rpcCalls(h, 'accept_invite')[0][2].code, 'inviteOther');
  storage.setItem(CLOUD_KEY, JSON.stringify({ ...meta(h), pendingInvite: 'inviteTwo01' }));
  h.cloud.markDirty(); // a write of dirty only
  assert.equal(meta(h).pendingInvite, 'inviteTwo01');
  assert.equal(h.cloud.pendingInvite(), 'inviteTwo01');
});

test('email code sign-in: remembers the address and verifies the code', async () => {
  const client = stubClient({ session: null, progress: null });
  const h = harness({ client });
  await h.cloud.signInEmail(' a@example.test ', '');
  assert.equal(h.cloud.status().lastEmail, 'a@example.test');
  await assert.rejects(h.cloud.verifyEmailCode('a@example.test', '000000'));
  assert.equal(h.cloud.status().mode, 'signed-out');
  await h.cloud.verifyEmailCode('a@example.test', ' 123456 ');
  const v = client.calls.find((c) => c[0] === 'verifyOtp' && c[1].token === '123456')[1];
  assert.deepEqual(v, { email: 'a@example.test', token: '123456', type: 'email' });
  await tick();
  await h.cloud.syncNow();
  assert.equal(h.cloud.status().user.id, 'u1');
  assert.equal(h.cloud.status().mode, 'synced');
});

test('a sign-in link opened in another browser is flagged and its code stripped', async () => {
  const replaced = [];
  const nav = { href: () => 'https://x.test/fitmas/?code=abc-123&debug#join/inviteBob01', replace: (u) => replaced.push(u) };
  const h = harness({ client: stubClient({ session: null }), nav });
  await h.cloud.syncNow();
  assert.equal(h.cloud.status().linkElsewhere, true);
  assert.deepEqual(replaced, ['https://x.test/fitmas/?debug#join/inviteBob01']);

  const ok = [];
  const nav2 = { href: () => 'https://x.test/fitmas/?code=abc#today', replace: (u) => ok.push(u) };
  const g = harness({ client: signedIn({ progress: null }), nav: nav2 });
  await g.cloud.syncNow();
  assert.equal(g.cloud.status().linkElsewhere, false);
  assert.deepEqual(ok, ['https://x.test/fitmas/#today']);

  const none = [];
  const k = harness({ client: stubClient({ session: null }), nav: { href: () => 'https://x.test/fitmas/#today', replace: (u) => none.push(u) } });
  await k.cloud.syncNow();
  assert.equal(k.cloud.status().linkElsewhere, false);
  assert.deepEqual(none, []);
});

// ---------- invites (#join/<code>) ----------

test('join-in on a device with no progress makes today Day 1; progress or a chosen Day 1 keeps it', () => {
  const now = new Date(2026, 11, 9, 23, 30); // local late evening: the local date, not UTC's
  const fresh = defaultState(PROGRAM, 5);
  const joined = joinStart(PROGRAM, fresh, now);
  assert.equal(joined.startDate, '2026-12-09');
  assert.equal(joined.planAt, now.toISOString());
  assert.equal(fresh.startDate, null, 'the input is not changed');
  const done = withDays(5, [1], { startDate: null });
  assert.equal(joinStart(PROGRAM, done, now), done);
  const chosen = { ...defaultState(PROGRAM, 5), startDate: '2026-12-03' };
  assert.equal(joinStart(PROGRAM, chosen, now), chosen);
  const started = { ...defaultState(PROGRAM, 5), session: { day: 1, index: 2, remaining: 10, startedOn: '2026-12-01', practice: false } };
  assert.equal(joinStart(PROGRAM, started, now), started);
});

test('a remembered invite keeps the inviter name until it is accepted, replaced or forgotten', async () => {
  const client = stubClient({ session: null });
  const h = harness({ client });
  h.cloud.rememberInvite('inviteBob01');
  assert.equal(h.cloud.pendingInviteName(), null);
  h.cloud.rememberInvite('inviteBob01', `  Bob\u0007 ${'y'.repeat(40)}`);
  assert.equal(h.cloud.pendingInviteName(), `Bob ${'y'.repeat(26)}`);
  h.cloud.rememberInvite('inviteBob01', '\u202EBob\u200E');
  assert.equal(h.cloud.pendingInviteName(), 'Bob');
  h.cloud.rememberInvite('inviteBob01', `  Bob\u0007 ${'y'.repeat(40)}`);
  h.cloud.rememberInvite('inviteBob01'); // the page is opened again: the name stays
  assert.equal(meta(h).inviteName, `Bob ${'y'.repeat(26)}`);
  h.cloud.rememberInvite('inviteCy001'); // another invite: the old name goes
  assert.equal(h.cloud.pendingInviteName(), null);
  h.cloud.rememberInvite('inviteCy001', 'Cy');
  h.cloud.forgetInvite('inviteOther');
  assert.equal(h.cloud.pendingInvite(), 'inviteCy001');
  h.cloud.forgetInvite('inviteCy001');
  assert.equal(h.cloud.pendingInvite(), null);
  assert.equal(h.cloud.pendingInviteName(), null);
  const off = harness({ program: LOCAL });
  off.cloud.rememberInvite('inviteBob01', 'Bob');
  assert.equal(off.cloud.pendingInvite(), null);
  assert.equal(off.cloud.pendingInviteName(), null);
});

test('the stored invite is accepted on sign-in by code, and cleared with its name', async () => {
  const client = stubClient({ session: null, progress: null });
  const h = harness({ client });
  h.cloud.rememberInvite('inviteBob01', 'Bob');
  await h.cloud.syncNow();
  await h.cloud.verifyEmailCode('a@example.test', '123456');
  await tick();
  assert.deepEqual(rpcCalls(h, 'accept_invite').map((c) => c[2].code), ['inviteBob01']);
  assert.equal(h.cloud.pendingInvite(), null);
  assert.equal(h.cloud.pendingInviteName(), null);
});

test('redirect keeps the invite code', async () => {
  const client = stubClient({ session: null });
  const h = harness({ client });
  h.cloud.rememberInvite('inviteBob01', 'Bob');
  await h.cloud.signInEmail('a@example.test'); // the Done-screen and Settings forms pass no hash
  const otp = client.calls.filter((c) => c[0] === 'otp').at(-1)[1];
  assert.equal(otp.options.emailRedirectTo, 'https://x.test/fitmas/#join/inviteBob01');
  await h.cloud.signInEmail('a@example.test', '#join/inviteBob01');
  assert.equal(client.calls.filter((c) => c[0] === 'otp').at(-1)[1].options.emailRedirectTo, 'https://x.test/fitmas/#join/inviteBob01');
});

test('accepting your own invite returns false without throwing and clears it', async () => {
  const client = signedIn({ progress: null });
  const rpc = client.rpc.bind(client);
  client.rpc = async (name, args) => (name === 'accept_invite' ? (client.calls.push(['rpc', name, args]), { data: false, error: null }) : rpc(name, args));
  const h = harness({ client });
  await h.cloud.syncNow();
  h.cloud.rememberInvite('inviteAnn01', 'Ann');
  assert.equal(await h.cloud.acceptInvite('inviteAnn01'), false);
  assert.equal(h.cloud.pendingInvite(), null);
  assert.equal(h.cloud.pendingInviteName(), null);
});

test('an owned copy never gets its Day 1 moved by an invite', () => {
  const owned = { ...defaultState(PROGRAM, 5), cloudOwner: 'u1' };
  assert.equal(joinStart(PROGRAM, owned, new Date(2026, 11, 9, 10)), owned);
});

test('opening an invite page without I\'m in accepts nothing and remembers nothing', async () => {
  const client = signedIn({ progress: null });
  const h = harness({ client });
  await h.cloud.syncNow();
  assert.deepEqual(await h.cloud.loadInvite('inviteBob01'), { code: 'inviteBob01', name: 'Ann', streak: 3, daysDone: 4 });
  await h.cloud.syncNow();
  assert.equal(rpcCalls(h, 'accept_invite').length, 0);
  assert.equal(h.cloud.pendingInvite(), null);
  assert.equal(meta(h).pendingInvite, null);
});

test('opening a second link keeps the first confirmed code; previews update or drop only that code', async () => {
  const client = stubClient({ session: null });
  const rpc = client.rpc.bind(client);
  client.rpc = async (name, args) => (name === 'invite_preview' && args.code.startsWith('gone')
    ? { data: [], error: null } : rpc(name, args));
  const h = harness({ client });
  assert.equal(await h.cloud.joinIn('inviteBob01', 'Bob'), null); // signed out: remembered only
  assert.equal(rpcCalls(h, 'accept_invite').length, 0);
  await h.cloud.loadInvite('inviteCy001');
  assert.equal(h.cloud.pendingInvite(), 'inviteBob01');
  assert.equal(h.cloud.pendingInviteName(), 'Bob');
  assert.deepEqual(await h.cloud.loadInvite('goneCode001'), { code: 'goneCode001', unknown: true });
  assert.equal(h.cloud.pendingInvite(), 'inviteBob01');
  await h.cloud.loadInvite('inviteBob01'); // the preview's current name replaces the stored one
  assert.equal(h.cloud.pendingInviteName(), 'Ann');
  await h.cloud.joinIn('goneBob0001', null);
  await h.cloud.loadInvite('goneBob0001'); // the confirmed code turned out dead: dropped
  assert.equal(h.cloud.pendingInvite(), null);
  client.offline = true;
  await h.cloud.joinIn('inviteBob01', 'Bob');
  assert.deepEqual(await h.cloud.loadInvite('inviteBob01'), { code: 'inviteBob01', offline: true });
  assert.equal(h.cloud.pendingInvite(), 'inviteBob01');
});

test('signed-in join-in calls acceptInvite directly', async () => {
  const client = signedIn({ progress: null });
  const h = harness({ client });
  await h.cloud.syncNow();
  assert.equal(await h.cloud.joinIn('inviteBob01', 'Bob'), true);
  assert.deepEqual(rpcCalls(h, 'accept_invite').map((c) => c[2].code), ['inviteBob01']);
  assert.equal(h.cloud.pendingInvite(), null);
  // A failed accept keeps the code for the next sync.
  client.offline = true;
  await assert.rejects(h.cloud.joinIn('inviteCy001', 'Cy'));
  assert.equal(h.cloud.pendingInvite(), 'inviteCy001');
  const off = harness({ program: PROGRAM });
  assert.equal(await off.cloud.joinIn('inviteBob01', 'Bob'), null);
  assert.equal(off.loads, 0);
});

test('invite codes are checked before any network call', () => {
  for (const ok of ['inviteBob01', 'a_b-C'.repeat(2), 'x'.repeat(32)]) assert.ok(validInvite(ok), ok);
  for (const bad of ['abc', 'x'.repeat(33), 'has space00', 'emoji😀0000', '', null, undefined]) assert.ok(!validInvite(bad), String(bad));
});
