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

// First sign-in on a device: both copies are the same person's. The copy with more completed
// days keeps its seed and Day 1 (tie: the server's), and every completed day of both survives.
// A reset stamp on either side must not discard the other side's days here, so the two are
// merged as if neither had been reset; the later reset stamp is kept afterwards.
export function firstMerge(program, local, server) {
  if (!isObj(server)) return local;
  if (!isObj(local)) return server;
  const keep = completedDays(program, local).length > completedDays(program, server).length ? local : server;
  const other = keep === local ? server : local;
  const merged = mergeStates({ ...keep, resetAt: null }, { ...other, resetAt: null });
  return {
    ...merged,
    seed: keep.seed,
    startDate: keep.startDate,
    resetAt: latest(local.resetAt, server.resetAt),
    cloudOwner: server.cloudOwner || local.cloudOwner || null,
  };
}

// One sync cycle: pull, merge, push with the pulled rev. If the server copy changed meanwhile,
// merge the copy it returns and push once more; a second refusal throws SyncConflict.
// pull: () => Promise<{ state, rev } | null>
// push: (state, expectedRev) => Promise<{ ok: true, rev } | { ok: false, state, rev }>
export async function syncOnce({ program, local, pull, push, first = false }) {
  const pulled = await pull();
  const server = pulled && isObj(pulled.state) ? migrate(pulled.state, program) : null;
  const firstTime = first && server === null;
  let state = first ? firstMerge(program, local, server) : mergeStates(local, server);
  let rev = server ? pulled.rev ?? null : null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await push(state, rev);
    if (res && res.ok) return { state, rev: res.rev };
    if (attempt === 1) break;
    const theirs = res && isObj(res.state) ? migrate(res.state, program) : null;
    // A server copy that appeared after an empty first pull is still this account's first merge.
    state = firstTime ? firstMerge(program, state, theirs) : mergeStates(state, theirs);
    rev = res ? res.rev ?? null : null;
  }
  throw new SyncConflict();
}
