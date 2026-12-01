// Fitmas cloud client: sign-in, sync and Crew calls over Supabase. Off (and never loaded) unless
// PROGRAM.cloud has a url and anonKey. Never throws into the UI from sync triggers: failures show
// as mode 'offline' and the dirty flag stays set until a later sync succeeds.
// Everything outside (storage, clock, time zone, page URL, the client loader) is injected, so the
// tests run it with a stub client and no browser.

import {
  KEY, defaultState, migrate, mergeStates, setAside, readSetAside, removeSetAside, clearAllSetAside, clearBeforeImport,
} from './store.js';
import { ownerCheck, syncOnce, SyncConflict } from './sync.js';
import { crewStats, rankCrew } from './crew.js';
import { toISODate, dateChangeNeedsConfirm } from './progress.js';

export const CLOUD_KEY = 'fitmas.cloud.v1';
export const SUPABASE_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
export const NAME_MAX = 30;
// Friends nudged today on this device (app.js); removed with the progress on a forget.
export const NUDGED_KEY = 'fitmas.nudged.v1';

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
const defaultNav = {
  href: () => { try { return globalThis.location.href; } catch { return ''; } },
  replace: (url) => { try { globalThis.history.replaceState(globalThis.history.state, '', url); } catch { /* ignore */ } },
};

// The page URL without a `code` query parameter (a PKCE sign-in code), or null if it has none.
function withoutCode(href) {
  const m = /^([^?#]*)\?([^#]*)(#.*)?$/.exec(String(href || ''));
  if (!m) return null;
  const parts = m[2].split('&');
  const rest = parts.filter((p) => !/^code(=|$)/.test(p));
  if (rest.length === parts.length) return null;
  return `${m[1]}${rest.length ? `?${rest.join('&')}` : ''}${m[3] || ''}`;
}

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

// "I'm in" on an invite: a device with no progress (no finished day, no started workout, no Day 1
// picked, not an account's copy) starts today, so today is the visitor's own Day 1. Stamped like a
// Day 1 move so it wins merges. Anything else keeps its start date. Same object when unchanged.
export function joinStart(program, state, now) {
  if (state.startDate || state.cloudOwner || dateChangeNeedsConfirm(program, state)) return state;
  return { ...state, startDate: toISODate(now), planAt: now.toISOString(), session: null };
}

// Checked before any network call: a malformed code is an unknown invite.
export const validInvite = (code) => typeof code === 'string' && /^[A-Za-z0-9_-]{10,32}$/.test(code);

// Control and bidi override/isolate characters never reach the server or the screen.
export const NAME_JUNK = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
// Capped by code points, as the server's char_length counts: an emoji is never cut in half.
export const capName = (name) => Array.from(String(name ?? '')).slice(0, NAME_MAX).join('');
const cleanName = (name) => capName(String(name ?? '').replace(NAME_JUNK, '').trim()).trim();

const unwrap = ({ data, error }) => {
  if (error) throw Object.assign(new Error(error.message || 'Cloud request failed'), { cause: error });
  return data;
};

export function createCloud({
  program, getState, setState, storage = defaultStorage(), now = () => new Date(), tz = defaultTz(),
  loadClient = defaultLoadClient, pageUrl = defaultPageUrl, busy = () => false, nav = defaultNav,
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
  let linkElsewhere = false; // a sign-in link was opened in a browser that did not ask for it

  // ---------- local meta, shared by this device's tabs ----------
  // { rev, dirty, lastSyncAt, pendingInvite, inviteName, lastEmail, stats }. Always re-read before use, and
  // written field by field, so one tab never clobbers what another tab just stored.
  const blank = () => ({ rev: null, dirty: false, lastSyncAt: null, pendingInvite: null, inviteName: null, lastEmail: null, stats: null });
  const str = (v) => (typeof v === 'string' && v ? v : null);
  let memMeta = blank(); // used when storage is unavailable
  function readMeta() {
    if (!on || !storage) return memMeta;
    try {
      const text = storage.getItem(CLOUD_KEY);
      const raw = text ? JSON.parse(text) : null;
      memMeta = isObj(raw) ? {
        rev: str(raw.rev),
        dirty: raw.dirty === true,
        lastSyncAt: str(raw.lastSyncAt),
        pendingInvite: str(raw.pendingInvite),
        inviteName: str(raw.inviteName),
        lastEmail: str(raw.lastEmail),
        stats: str(raw.stats),
      } : blank();
    } catch { /* unreadable: keep the in-memory copy */ }
    return memMeta;
  }
  function setMeta(patch) {
    memMeta = { ...readMeta(), ...patch };
    try { if (storage) storage.setItem(CLOUD_KEY, JSON.stringify(memMeta)); } catch { /* ignore */ }
  }

  function status() {
    const m = readMeta();
    const s = {
      mode, at: m.lastSyncAt, user: user ? { ...user, name: profile ? profile.display_name : user.name } : null, ready,
      lastEmail: m.lastEmail, linkElsewhere,
    };
    if (mode === 'owner-mismatch') s.otherOwner = otherOwner;
    return s;
  }
  function emit() {
    const shown = JSON.stringify([status(), profile && profile.invite_code, readMeta().pendingInvite, readMeta().inviteName]);
    if (shown === lastShown) return;
    lastShown = shown;
    for (const fn of listeners) { try { fn(status()); } catch { /* a listener never breaks sync */ } }
  }
  const setMode = (m) => { mode = m; emit(); };
  const signedInMode = () => (readMeta().dirty ? 'pending' : 'synced');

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
        // A PKCE link only works in the browser that asked for it. Opened elsewhere, the code in
        // the URL yields no session: say so (the UI offers the emailed code) and drop the stale code.
        const href = nav.href();
        const clean = withoutCode(href);
        if (clean !== null) {
          linkElsewhere = !(data && data.session);
          nav.replace(clean);
        }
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
    linkElsewhere = false;
    const u = session.user;
    const meta0 = isObj(u.user_metadata) ? u.user_metadata : {};
    user = { id: u.id, email: u.email ?? null, name: meta0.full_name || meta0.name || null };
    if (mode === 'signed-out' || mode === 'off') mode = signedInMode();
    emit();
    await acceptPending();
    await loadProfile();
  }

  async function acceptPending() {
    const code = readMeta().pendingInvite;
    if (!code || !user) return;
    try {
      unwrap(await client.rpc('accept_invite', { code }));
      if (readMeta().pendingInvite === code) setMeta({ pendingInvite: null, inviteName: null });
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
      const key = JSON.stringify(row);
      if (readMeta().stats === key) return; // unchanged since the last write
      let res = await client.from('crew_stats').upsert(row);
      // A zone the server's allowlist does not know (foreign key 23503): publish in UTC instead.
      if (res.error && res.error.code === '23503' && row.tz !== 'UTC') res = await client.from('crew_stats').upsert({ ...row, tz: 'UTC' });
      unwrap(res);
      setMeta({ stats: key });
    } catch { /* the board catches up after the next sync */ }
  }

  async function runSync() {
    // A running workout comes first: no loading, no network, nothing applied until it pauses.
    if (busy()) { if (user && readMeta().dirty) setMode('pending'); return; }
    try { await ensureClient(); } catch { setMode('offline'); return; }
    if (!user) {
      try { await adopt((await client.auth.getSession()).data.session); } catch { /* keep signed-out */ }
      if (!user) { setMode('signed-out'); return; }
    }
    await acceptPending();
    if (busy()) { if (readMeta().dirty) setMode('pending'); return; }
    const local = getState();
    const check = ownerCheck(local, user.id);
    if (check === 'other') { otherOwner = local.cloudOwner; setMode('owner-mismatch'); return; }
    otherOwner = null;
    // Progress of this account set aside here earlier (another account used this device
    // meanwhile) is folded back in and pushed; its copy goes once the result is saved here.
    const aside = readSetAside(program, user.id, storage);
    if (aside) setMeta({ dirty: true });
    const gen = dirtyGen;
    let res;
    try {
      res = await syncOnce({
        program, local: aside ? mergeStates(local, { ...aside, cloudOwner: user.id }) : local, pull, push,
        first: check === 'unowned', now: now(), dirty: readMeta().dirty,
      });
    } catch (err) {
      setMode(err instanceof SyncConflict ? 'pending' : 'offline');
      return;
    }
    if (busy()) {
      // A workout started while this sync was out: apply it on the next sync, after the workout.
      setMeta({ rev: res.rev, dirty: true });
      setMode('pending');
      return;
    }
    setState({ ...res.state, cloudOwner: user.id }, { mode: 'merge' });
    if (aside && ownerCheck(getState(), user.id) === 'same') removeSetAside(user.id, storage);
    setMeta({ rev: res.rev, lastSyncAt: now().toISOString(), ...(dirtyGen === gen ? { dirty: false } : {}) });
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
    if (!readMeta().dirty) setMeta({ dirty: true });
    if (mode === 'synced') setMode('pending');
  }

  // ---------- owner mismatch ----------
  async function resolveOwnerMismatch(choice) {
    if (choice !== 'set-aside' || mode !== 'owner-mismatch' || !user) return false;
    const local = getState();
    const old = local.cloudOwner;
    let pulled;
    try { pulled = await pull(); } catch { setMode('offline'); return false; }
    if (!old || !setAside(program, local, storage)) return false;
    const server = pulled && isObj(pulled.state) ? migrate(pulled.state, program) : defaultState(program);
    setState({ ...server, cloudOwner: user.id }, { mode: 'set' });
    otherOwner = null;
    setMeta({ rev: pulled ? pulled.rev : null, dirty: !pulled, stats: null });
    setMode(signedInMode());
    await syncNow();
    return true;
  }

  // ---------- account ----------
  const redirect = (hash) => {
    const code = readMeta().pendingInvite;
    const h = typeof hash === 'string' && hash ? hash : code ? `#join/${code}` : '';
    return `${pageUrl()}${h}`;
  };

  async function signInEmail(email, redirectHash) {
    const c = await ensureClient();
    const addr = String(email ?? '').trim();
    unwrap(await c.auth.signInWithOtp({ email: addr, options: { emailRedirectTo: redirect(redirectHash) } }));
    setMeta({ lastEmail: addr });
    emit();
  }

  // The 6-digit code from the sign-in email: works in any browser (the link needs the same one).
  async function verifyEmailCode(email, token) {
    const c = await ensureClient();
    const data = unwrap(await c.auth.verifyOtp({ email: String(email ?? '').trim(), token: String(token ?? '').trim(), type: 'email' }));
    const session = data && data.session;
    if (session && session.user && (!user || user.id !== session.user.id)) {
      await adopt(session);
      await syncNow();
    }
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
      // Everything Fitmas keeps on this device goes: progress, sync meta, the undo-import copy,
      // set-aside copies of other accounts and today's nudge marks.
      setState(defaultState(program), { mode: 'forget' });
      memMeta = blank();
      try { storage.removeItem(KEY); storage.removeItem(CLOUD_KEY); storage.removeItem(NUDGED_KEY); } catch { /* ignore */ }
      clearBeforeImport(storage);
      clearAllSetAside(storage);
    } else {
      setMeta({ rev: null, stats: null });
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
    const { pendingInvite, inviteName } = readMeta();
    setMeta({ ...blank(), pendingInvite, inviteName });
    setMode('signed-out');
  }

  const signedInClient = async () => {
    const c = await ensureClient();
    if (!user) throw new Error('Not signed in');
    return c;
  };

  async function setDisplayName(name) {
    const clean = cleanName(name);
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
    if (readMeta().pendingInvite === code) { setMeta({ pendingInvite: null, inviteName: null }); emit(); }
    return ok === true;
  }

  // name: the inviter's display name from invite_preview, kept so the Done screen can say whose
  // board the visitor joins. Re-remembering the same code without a name keeps the stored one.
  function rememberInvite(code, name) {
    if (!on || typeof code !== 'string' || !code) return;
    const m = readMeta();
    const given = cleanName(name) || null;
    setMeta({ pendingInvite: code, inviteName: given || (m.pendingInvite === code ? m.inviteName : null) });
    emit();
  }

  // The #join page's preview. Opening a link never remembers its code (only "I'm in" does); a
  // preview only refreshes the stored name, or drops the stored code when it turns out unknown.
  async function loadInvite(code) {
    let row;
    try { row = await invitePreview(code); } catch { return { code, offline: true }; }
    if (!row) { forgetInvite(code); return { code, unknown: true }; }
    if (readMeta().pendingInvite === code) rememberInvite(code, row.display_name);
    return { code, name: row.display_name, streak: row.current_streak, daysDone: row.days_done };
  }

  // "I'm in": remember the code (accepted on sign-in); signed in, accept it now. Resolves to the
  // accept result (false for your own code), or null when not signed in. A failed accept rejects
  // and keeps the code for the next sync.
  async function joinIn(code, name) {
    if (!on || !validInvite(code)) return null;
    rememberInvite(code, name);
    if (!user) return null;
    return acceptInvite(code);
  }

  function forgetInvite(code) {
    if (!on || readMeta().pendingInvite !== code) return;
    setMeta({ pendingInvite: null, inviteName: null });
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
    verifyEmailCode,
    signOut,
    deleteAccount,
    setDisplayName,
    resolveOwnerMismatch,
    inviteLink,
    regenerateInvite,
    invitePreview,
    acceptInvite,
    rememberInvite,
    forgetInvite,
    loadInvite,
    joinIn,
    pendingInvite: () => (on ? readMeta().pendingInvite : null),
    pendingInviteName: () => (on ? readMeta().inviteName : null),
    board,
    nudge,
    removeFriend,
    unseenNudges,
    markNudgesSeen,
  };
}
