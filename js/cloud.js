// Fitmas cloud client: sign-in, sync and Crew calls over Supabase. Off (and never loaded) unless
// PROGRAM.cloud has a url and anonKey. Never throws into the UI from sync triggers: failures show
// as mode 'offline' and the dirty flag stays set until a later sync succeeds.
// Everything outside (storage, clock, time zone, page URL, the client loader) is injected, so the
// tests run it with a stub client and no browser.

import { KEY, defaultState, migrate } from './store.js';
import { ownerCheck, syncOnce, SyncConflict } from './sync.js';
import { crewStats, rankCrew } from './crew.js';

export const CLOUD_KEY = 'fitmas.cloud.v1';
export const SUPABASE_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
export const NAME_MAX = 30;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const configured = (program) => !!(program && isObj(program.cloud)
  && typeof program.cloud.url === 'string' && program.cloud.url
  && typeof program.cloud.anonKey === 'string' && program.cloud.anonKey);

async function defaultLoadClient(url, key) {
  const { createClient } = await import(SUPABASE_URL);
  return createClient(url, key, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' } });
}

const defaultStorage = () => { try { return globalThis.localStorage; } catch { return undefined; } };
const defaultTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
const defaultPageUrl = () => {
  try { return `${globalThis.location.origin}${globalThis.location.pathname}`; } catch { return ''; }
};

// The one-line sync status for views.
export function statusText(status, now = new Date()) {
  switch (status && status.mode) {
    case 'synced': {
      const t = status.at ? Date.parse(status.at) : NaN;
      if (Number.isNaN(t) || now.getTime() - t < 120000) return 'Synced just now';
      const d = new Date(t);
      return `Synced at ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    case 'pending': return 'Syncing…';
    case 'offline': return 'Waiting for connection';
    case 'owner-mismatch': return "This device has another account's progress";
    case 'signed-out': return 'Not signed in';
    default: return '';
  }
}

const unwrap = ({ data, error }) => {
  if (error) throw Object.assign(new Error(error.message || 'Cloud request failed'), { cause: error });
  return data;
};

export function createCloud({
  program, getState, setState, storage = defaultStorage(), now = () => new Date(), tz = defaultTz(),
  loadClient = defaultLoadClient, pageUrl = defaultPageUrl, busy = () => false,
} = {}) {
  const on = configured(program);
  const listeners = new Set();
  let client = null;
  let loading = null;
  let user = null; // { id, email, name }
  let profile = null; // { display_name, invite_code }
  let mode = on ? 'signed-out' : 'off';
  let ready = false; // the client has loaded and reported its session
  let otherOwner = null;
  let inFlight = null;
  let rerun = false;
  let dirtyGen = 0; // bumped by markDirty: a sync only clears dirty if nothing changed meanwhile
  let lastShown = '';

  // ---------- local meta: { rev, dirty, lastSyncAt, pendingInvite } ----------
  const blank = () => ({ rev: null, dirty: false, lastSyncAt: null, pendingInvite: null });
  let meta = blank();
  try {
    const raw = on && storage ? JSON.parse(storage.getItem(CLOUD_KEY) || 'null') : null;
    if (isObj(raw)) {
      meta = {
        rev: typeof raw.rev === 'string' ? raw.rev : null,
        dirty: raw.dirty === true,
        lastSyncAt: typeof raw.lastSyncAt === 'string' ? raw.lastSyncAt : null,
        pendingInvite: typeof raw.pendingInvite === 'string' ? raw.pendingInvite : null,
      };
    }
  } catch { /* fresh meta */ }
  const saveMeta = () => {
    try { if (storage) storage.setItem(CLOUD_KEY, JSON.stringify(meta)); } catch { /* ignore */ }
  };

  function status() {
    const s = { mode, at: meta.lastSyncAt, user: user ? { ...user, name: profile ? profile.display_name : user.name } : null, ready };
    if (mode === 'owner-mismatch') s.otherOwner = otherOwner;
    return s;
  }
  function emit() {
    const shown = JSON.stringify([status(), profile && profile.invite_code, meta.pendingInvite]);
    if (shown === lastShown) return;
    lastShown = shown;
    for (const fn of listeners) { try { fn(status()); } catch { /* a listener never breaks sync */ } }
  }
  const setMode = (m) => { mode = m; emit(); };
  const signedInMode = () => (meta.dirty ? 'pending' : 'synced');

  // ---------- client and session ----------
  function ensureClient() {
    if (client) return Promise.resolve(client);
    if (!loading) {
      loading = (async () => {
        const c = await loadClient(program.cloud.url, program.cloud.anonKey);
        // Supabase runs this callback under its auth lock: never call the client from inside it.
        c.auth.onAuthStateChange((event, session) => {
          setTimeout(() => { onAuth(session).catch(() => {}); }, 0);
        });
        const { data } = await c.auth.getSession();
        client = c;
        ready = true;
        await adopt(data && data.session);
        return c;
      })().catch((err) => { loading = null; throw err; });
    }
    return loading;
  }

  async function onAuth(session) {
    if (!client) return;
    const id = session && session.user ? session.user.id : null;
    if (id === (user && user.id)) return;
    await adopt(session);
    if (user) await syncNow();
  }

  async function adopt(session) {
    if (!session || !session.user) {
      user = null;
      profile = null;
      otherOwner = null;
      setMode('signed-out');
      return;
    }
    const u = session.user;
    const meta0 = isObj(u.user_metadata) ? u.user_metadata : {};
    user = { id: u.id, email: u.email ?? null, name: meta0.full_name || meta0.name || null };
    if (mode === 'signed-out' || mode === 'off') mode = signedInMode();
    emit();
    await acceptPending();
    await loadProfile();
  }

  async function acceptPending() {
    const code = meta.pendingInvite;
    if (!code || !user) return;
    try {
      unwrap(await client.rpc('accept_invite', { code }));
      meta.pendingInvite = null;
      saveMeta();
      emit();
    } catch { /* kept for the next sign-in or sync */ }
  }

  async function loadProfile() {
    try {
      const data = unwrap(await client.from('profiles').select('display_name, invite_code').eq('user_id', user.id).maybeSingle());
      if (isObj(data)) { profile = { display_name: data.display_name, invite_code: data.invite_code }; emit(); }
    } catch { /* shown without a profile until the next sync */ }
  }

  // ---------- sync ----------
  const pull = async () => {
    const data = unwrap(await client.from('progress').select('state, rev').eq('user_id', user.id).maybeSingle());
    return isObj(data) ? { state: data.state, rev: data.rev ?? null } : null;
  };
  // A row that vanished (expected_rev set, no row) comes back as ok=false with no state and no rev:
  // syncOnce then retries as a first write (rev null).
  const push = async (state, rev) => {
    const data = unwrap(await client.rpc('save_progress', { state: { ...state, cloudOwner: user.id }, expected_rev: rev ?? null }));
    const row = Array.isArray(data) ? data[0] : data;
    if (!isObj(row)) throw new Error('save_progress returned nothing');
    return row.ok ? { ok: true, rev: row.rev } : { ok: false, state: row.state ?? null, rev: row.rev ?? null };
  };

  async function writeStats() {
    try {
      const row = { user_id: user.id, ...crewStats(program, getState(), now(), tz) };
      let res = await client.from('crew_stats').upsert(row);
      // A zone the server's allowlist does not know (foreign key 23503): publish in UTC instead.
      if (res.error && res.error.code === '23503' && row.tz !== 'UTC') res = await client.from('crew_stats').upsert({ ...row, tz: 'UTC' });
      unwrap(res);
    } catch { /* the board catches up after the next sync */ }
  }

  async function runSync() {
    try { await ensureClient(); } catch { setMode('offline'); return; }
    if (!user) {
      try { await adopt((await client.auth.getSession()).data.session); } catch { /* keep signed-out */ }
      if (!user) { setMode('signed-out'); return; }
    }
    await acceptPending();
    if (busy()) { if (meta.dirty) setMode('pending'); return; }
    const local = getState();
    const check = ownerCheck(local, user.id);
    if (check === 'other') { otherOwner = local.cloudOwner; setMode('owner-mismatch'); return; }
    otherOwner = null;
    const gen = dirtyGen;
    let res;
    try {
      res = await syncOnce({ program, local, pull, push, first: check === 'unowned', now: now() });
    } catch (err) {
      setMode(err instanceof SyncConflict ? 'pending' : 'offline');
      return;
    }
    meta.rev = res.rev;
    if (busy()) {
      // A workout started while this sync was out: apply it on the next sync, after the workout.
      meta.dirty = true;
      saveMeta();
      setMode('pending');
      return;
    }
    setState({ ...res.state, cloudOwner: user.id }, { mode: 'merge' });
    if (dirtyGen === gen) meta.dirty = false;
    meta.lastSyncAt = now().toISOString();
    saveMeta();
    setMode(signedInMode());
    await writeStats();
    if (!profile) await loadProfile();
  }

  function syncNow() {
    if (!on) return Promise.resolve();
    if (inFlight) { rerun = true; return inFlight; }
    inFlight = (async () => {
      try {
        do { rerun = false; await runSync(); } while (rerun);
      } catch { setMode('offline'); } finally { inFlight = null; }
    })();
    return inFlight;
  }

  function markDirty() {
    if (!on) return;
    dirtyGen++;
    if (!meta.dirty) { meta.dirty = true; saveMeta(); }
    if (mode === 'synced') setMode('pending');
  }

  // ---------- owner mismatch ----------
  async function resolveOwnerMismatch(choice) {
    if (choice !== 'set-aside' || mode !== 'owner-mismatch' || !user) return false;
    const local = getState();
    const old = local.cloudOwner;
    let pulled;
    try { pulled = await pull(); } catch { setMode('offline'); return false; }
    try { storage.setItem(`${KEY}.set-aside.${old}`, JSON.stringify(local)); } catch { return false; }
    const server = pulled && isObj(pulled.state) ? migrate(pulled.state, program) : defaultState(program);
    setState({ ...server, cloudOwner: user.id }, { mode: 'set' });
    otherOwner = null;
    meta = { ...meta, rev: pulled ? pulled.rev : null, dirty: !pulled };
    saveMeta();
    setMode(signedInMode());
    await syncNow();
    return true;
  }

  // ---------- account ----------
  const redirect = (hash) => {
    const h = typeof hash === 'string' && hash ? hash : meta.pendingInvite ? `#join/${meta.pendingInvite}` : '';
    return `${pageUrl()}${h}`;
  };

  async function signInEmail(email, redirectHash) {
    const c = await ensureClient();
    unwrap(await c.auth.signInWithOtp({ email: String(email).trim(), options: { emailRedirectTo: redirect(redirectHash) } }));
  }

  async function signInGoogle(redirectHash) {
    const c = await ensureClient();
    unwrap(await c.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirect(redirectHash) } }));
  }

  async function dropSession() {
    try { if (client) await client.auth.signOut(); } catch { /* the local session goes either way */ }
    user = null;
    profile = null;
    otherOwner = null;
  }

  async function signOut({ forget = false } = {}) {
    await dropSession();
    if (forget) {
      setState(defaultState(program), { mode: 'forget' });
      meta = blank();
      try { storage.removeItem(KEY); storage.removeItem(CLOUD_KEY); } catch { /* ignore */ }
    } else {
      meta = { ...meta, rev: null };
      saveMeta();
    }
    setMode(on ? 'signed-out' : 'off');
  }

  async function deleteAccount() {
    const c = await ensureClient();
    if (!user) throw new Error('Not signed in');
    unwrap(await c.rpc('delete_my_account'));
    await dropSession();
    // The progress stays on this device, no longer tied to the deleted account.
    setState({ ...getState(), cloudOwner: null }, { mode: 'set' });
    meta = { ...blank(), pendingInvite: meta.pendingInvite };
    saveMeta();
    setMode('signed-out');
  }

  const signedInClient = async () => {
    const c = await ensureClient();
    if (!user) throw new Error('Not signed in');
    return c;
  };

  async function setDisplayName(name) {
    const clean = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NAME_MAX).trim();
    if (!clean) throw new Error('Enter a name');
    const c = await signedInClient();
    unwrap(await c.from('profiles').update({ display_name: clean }).eq('user_id', user.id));
    profile = { ...(profile || {}), display_name: clean };
    emit();
    return clean;
  }

  // ---------- invites ----------
  const inviteLink = () => (profile && profile.invite_code ? `${pageUrl()}#join/${profile.invite_code}` : '');

  async function regenerateInvite() {
    const c = await signedInClient();
    const code = unwrap(await c.rpc('regenerate_invite'));
    profile = { ...(profile || {}), invite_code: code };
    emit();
    return code;
  }

  async function invitePreview(code) {
    const c = await ensureClient();
    const data = unwrap(await c.rpc('invite_preview', { code }));
    const row = Array.isArray(data) ? data[0] : data;
    return isObj(row) ? row : null;
  }

  async function acceptInvite(code) {
    const c = await signedInClient();
    const ok = unwrap(await c.rpc('accept_invite', { code }));
    if (meta.pendingInvite === code) { meta.pendingInvite = null; saveMeta(); emit(); }
    return ok === true;
  }

  function rememberInvite(code) {
    if (!on || typeof code !== 'string' || !code) return;
    meta.pendingInvite = code;
    saveMeta();
    emit();
  }

  // ---------- crew ----------
  async function board() {
    const c = await signedInClient();
    return rankCrew(unwrap(await c.rpc('crew_board')) || []);
  }

  async function nudge(userId, lineKey) {
    const c = await signedInClient();
    return unwrap(await c.rpc('send_nudge', { to_user: userId, line_key: lineKey }));
  }

  async function removeFriend(userId) {
    const c = await signedInClient();
    // Stored once per pair with user_a < user_b (uuid order equals lowercase text order).
    const [a, b] = [String(userId).toLowerCase(), String(user.id).toLowerCase()].sort();
    unwrap(await c.from('friendships').delete().eq('user_a', a).eq('user_b', b));
  }

  async function unseenNudges() {
    const c = await signedInClient();
    return unwrap(await c.rpc('unseen_nudges')) || [];
  }

  async function markNudgesSeen(ids) {
    if (!Array.isArray(ids) || !ids.length) return;
    const c = await signedInClient();
    unwrap(await c.from('nudges').update({ seen_at: now().toISOString() }).in('id', ids));
  }

  return {
    status,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    syncNow,
    markDirty,
    signInEmail,
    signInGoogle,
    signOut,
    deleteAccount,
    setDisplayName,
    resolveOwnerMismatch,
    inviteLink,
    regenerateInvite,
    invitePreview,
    acceptInvite,
    rememberInvite,
    pendingInvite: () => (on ? meta.pendingInvite : null),
    board,
    nudge,
    removeFriend,
    unseenNudges,
    markNudgesSeen,
  };
}
