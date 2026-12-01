// Fitmas cloud sync rules. Pure: no network, no storage. cloud.js supplies pull and push.

import { mergeStates, migrate } from './store.js';
import { completedDays } from './progress.js';

export class SyncConflict extends Error {
  constructor(message = 'The server copy kept changing during sync') {
    super(message);
    this.name = 'SyncConflict';
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const latest = (a, b) => ((a || '') >= (b || '') ? a || b || null : b);

// Whose progress this device holds, compared with the signed-in account.
export function ownerCheck(local, userId) {
  const owner = isObj(local) && typeof local.cloudOwner === 'string' && local.cloudOwner ? local.cloudOwner : null;
  if (owner === null) return 'unowned';
  return owner === userId ? 'same' : 'other';
}

// First sign-in on a device: both copies are the same person's.
// - The copy with more completed days (tie: the server's) keeps its seed, Day 1 and running
//   session, and planAt is set to `now` so later merges keep that plan even against copies
//   saved later (mergeStates follows the later planAt).
// - Every completed day of both copies survives: neither reset stamp may discard the other side,
//   so the two are merged as if neither had been reset.
// - The result keeps the server's resetAt (the account's reset history): a reset made on this
//   device before it ever signed in must not erase days other devices on the account have not
//   pushed yet. Other tabs here still hold the unowned local copy with its own resetAt; once the
//   result is owned, mergeStates unions owned and unowned copies, so those tabs cannot win either.
// - cloudOwner: the server's, else local's. The larger lifetimeBest is kept.
export function firstMerge(program, local, server, now = new Date()) {
  if (!isObj(server)) return local;
  if (!isObj(local)) return server;
  const keep = completedDays(program, local).length > completedDays(program, server).length ? local : server;
  const other = keep === local ? server : local;
  const merged = mergeStates({ ...keep, resetAt: null, planAt: null }, { ...other, resetAt: null, planAt: null });
  const session = keep.session && !merged.days[keep.session.day] ? keep.session : null;
  return {
    ...merged,
    seed: keep.seed,
    startDate: keep.startDate,
    session,
    resetAt: server.resetAt || null,
    cloudOwner: server.cloudOwner || local.cloudOwner || null,
    planAt: now.toISOString(),
  };
}

// Stable JSON (sorted keys) without the per-save stamps.
const canon = (v) => {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
};
const STAMPS = ['updatedAt', 'rev'];
const sameContent = (a, b) => {
  const strip = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !STAMPS.includes(k)));
  return canon(strip(a)) === canon(strip(b));
};

// One sync cycle: pull, merge (firstMerge on the account's first sync from this device, else
// mergeStates), push with the pulled rev (null when the server has no copy). If the server copy
// changed meanwhile, merge the copy it returns and push once more with its rev; a second refusal
// throws SyncConflict. Every server copy goes through migrate before merging. On a first sync
// whose pull was empty, a copy that appeared since is merged with firstMerge too.
// pull: () => Promise<{ state, rev } | null>
// push: (state, expectedRev) => Promise<{ ok: true, rev } | { ok: false, state, rev }>
// With dirty false (nothing changed here since the last sync), not first, and a merge that equals
// the server copy apart from save stamps, nothing is pushed: { state, rev: the pulled rev }.
export async function syncOnce({ program, local, pull, push, first = false, now = new Date(), dirty = true }) {
  const pulled = await pull();
  const server = pulled && isObj(pulled.state) ? migrate(pulled.state, program) : null;
  const firstTime = first && server === null;
  let state = first ? firstMerge(program, local, server, now) : mergeStates(local, server);
  let rev = server ? pulled.rev ?? null : null;
  if (!dirty && !first && server && sameContent(state, server)) return { state, rev };
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await push(state, rev);
    if (res && res.ok) return { state, rev: res.rev };
    if (attempt === 1) break;
    const theirs = res && isObj(res.state) ? migrate(res.state, program) : null;
    state = firstTime ? firstMerge(program, state, theirs, now) : mergeStates(state, theirs);
    rev = res ? res.rev ?? null : null;
  }
  throw new SyncConflict();
}
