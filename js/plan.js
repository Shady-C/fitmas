// Seeded, deterministic plan builder. No DOM access: runs in browsers and Node.

// Swap keys in slot order: one per strength pattern, then the two HIIT slots. The position is
// the slotIndex mixed into the swap seed.
export const swapKeys = (program) => [...program.patterns.map((_, i) => `s${i}`), 'h0', 'h1'];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function newSeed() {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function') {
    return c.getRandomValues(new Uint32Array(1))[0];
  }
  return Math.floor(Math.random() * 4294967296) >>> 0;
}

export function pick(lines, rand = Math.random) {
  return lines[Math.floor(rand() * lines.length)];
}

export function exerciseById(program, id) {
  return program.exercises.find((e) => e.id === id);
}

// A move's stable reference, used by the "How to" sheet: 'ex:<id>', 'warmup:<i>', 'mobility:<i>'.
export function moveByRef(program, ref) {
  const m = /^(ex|warmup|mobility):(.+)$/.exec(typeof ref === 'string' ? ref : '');
  if (!m) return null;
  if (m[1] === 'ex') return exerciseById(program, m[2]) || null;
  if (!/^\d+$/.test(m[2])) return null;
  return (program[m[1]] || [])[Number(m[2])] || null;
}

// Every exerciseapi.dev id the program maps, once each, in program order.
export function demoIds(program) {
  const all = [...(program.warmup || []), ...(program.mobility || []), ...(program.exercises || [])];
  return [...new Set(all.map((m) => m.demo).filter((d) => typeof d === 'string' && d))];
}

export function dayConfig(program, day) {
  const phaseIndex = Math.min(Math.floor((day - 1) / program.phaseLength), program.phases.length - 1);
  const phase = program.phases[phaseIndex];
  const light = program.lightDays.includes(day);
  const src = light ? program.light : phase;
  return { day, phaseIndex, phase: phase.name, light, work: src.work, rest: src.rest, tiers: [...src.tiers] };
}

const inTiers = (e, tiers) => e.tier >= tiers[0] && e.tier <= tiers[1];

// A pool with nothing in the day's tiers falls back to the whole pattern, so a fork with small
// pools still builds (validateProgram catches a pattern with no exercises at all).
function strengthPool(program, cfg, slot) {
  const pattern = program.patterns[slot].id;
  const all = program.exercises.filter((e) => e.pattern === pattern);
  const inRange = all.filter((e) => inTiers(e, cfg.tiers));
  return inRange.length ? inRange : all;
}

// Light days use the gentle pool; a fork without one (fewer than two) gets tier-1 HIIT instead.
function hiitPool(program, cfg) {
  const hiit = program.exercises.filter((e) => e.pattern === 'hiit');
  if (cfg.light) {
    const gentle = program.exercises.filter((e) => e.pattern === 'gentle');
    if (gentle.length >= 2) return gentle;
    const easy = hiit.filter((e) => e.tier === 1);
    return easy.length ? easy : hiit;
  }
  const inRange = hiit.filter((e) => inTiers(e, cfg.tiers));
  return inRange.length ? inRange : hiit;
}

// Problems that would stop a fork's program from building, in plain words. Empty when fine.
export function validateProgram(program) {
  const out = [];
  const p = program || {};
  if (!Number.isInteger(p.totalDays) || p.totalDays < 1) out.push('totalDays must be a whole number of at least 1.');
  if (!Number.isInteger(p.phaseLength) || p.phaseLength < 1) out.push('phaseLength must be a whole number of at least 1.');
  if (!Array.isArray(p.phases) || p.phases.length === 0) out.push('phases needs at least one phase.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.startDate || '')) out.push('startDate must look like 2026-12-01.');
  const ex = Array.isArray(p.exercises) ? p.exercises : [];
  for (const pat of p.patterns || []) {
    if (!ex.some((e) => e.pattern === pat.id)) out.push(`There are no exercises for the "${pat.id}" pattern.`);
  }
  if (!ex.some((e) => e.pattern === 'hiit')) out.push('There are no exercises for the "hiit" pattern.');
  if ((p.lightDays || []).length && !p.light) out.push('lightDays is set but light (work, rest, tiers) is missing.');
  if (!p.coach || !p.coach[p.defaultVoice]) out.push(`defaultVoice "${p.defaultVoice}" is not one of the voices in coach.`);
  // A nudge travels as '<voice>:<line index>' and the server accepts only that shape.
  for (const [name, v] of Object.entries(p.coach || {})) {
    if (!v || !Array.isArray(v.nudge) || !v.nudge.length) continue;
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(name)) {
      out.push(`Voice "${name}" has nudge lines, so its name must start with a lowercase letter and use only a-z, 0-9, _ or - (at most 32).`);
    }
    if (v.nudge.length > 1000) out.push(`Voice "${name}" has more than 1000 nudge lines.`);
  }
  if (p.cloud !== undefined && p.cloud !== null) {
    if (typeof p.cloud !== 'object' || Array.isArray(p.cloud)) out.push("cloud must look like { url: '', anonKey: '' }.");
    else {
      for (const k of ['url', 'anonKey']) {
        if (p.cloud[k] !== undefined && typeof p.cloud[k] !== 'string') out.push(`cloud.${k} must be text (leave it '' to keep sync off).`);
      }
    }
  }
  for (const m of [...(p.warmup || []), ...(p.mobility || []), ...ex]) {
    if ('demo' in m && (typeof m.demo !== 'string' || !m.demo)) out.push(`"${m.name}": demo must be an exerciseapi.dev id in quotes, like 'Glute_Bridge'.`);
    if ('demoNote' in m && typeof m.demoNote !== 'string') out.push(`"${m.name}": demoNote must be text in quotes.`);
  }
  if (p.demos !== undefined && (typeof p.demos !== 'object' || p.demos === null)) out.push("demos must look like { endpoint: '' }.");
  else if (p.demos && p.demos.endpoint !== undefined && typeof p.demos.endpoint !== 'string') out.push("demos.endpoint must be a web address in quotes, or '' to turn demos off.");
  return out;
}

// On non-light days with a two-tier range, the higher tier is twice as likely per exercise.
// `fallback` is used when the filtered list is empty (tiny pools in a fork).
function weightedPick(filtered, cfg, rand, fallback = filtered) {
  const candidates = filtered.length ? filtered : fallback;
  const [lo, hi] = cfg.tiers;
  const weigh = !cfg.light && hi > lo;
  const weights = candidates.map((e) => (weigh && e.tier === hi ? 2 : 1));
  let r = rand() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i];
    if (r < 0) return candidates[i].id;
  }
  return candidates[candidates.length - 1].id;
}

export function buildPlan(program, seed) {
  const rand = mulberry32(seed);
  const plan = [];
  let prev = null;
  for (let day = 1; day <= program.totalDays; day++) {
    const cfg = dayConfig(program, day);
    const strength = program.patterns.map((_, i) => {
      const all = strengthPool(program, cfg, i);
      return weightedPick(all.filter((e) => !prev || e.id !== prev.strength[i]), cfg, rand, all);
    });
    const pool = hiitPool(program, cfg);
    const first = weightedPick(pool, cfg, rand);
    // Exclude the first pick, and if it was in yesterday's pair, its old partner too,
    // so the pair can never equal yesterday's.
    const banned = new Set([first]);
    if (prev && prev.hiit.includes(first)) prev.hiit.forEach((id) => banned.add(id));
    const notFirst = pool.filter((e) => e.id !== first);
    const second = weightedPick(pool.filter((e) => !banned.has(e.id)), cfg, rand, notFirst.length ? notFirst : pool);
    const dayPlan = { ...cfg, strength, hiit: [first, second] };
    plan.push(dayPlan);
    prev = dayPlan;
  }
  return plan;
}

// Each slot's replacement depends only on the unswapped day, never on the other swaps, so
// swapping one slot can never change another slot's exercise. The two HIIT slots draw from the
// same list (the pool minus the day's originals): B steps past A's pick, so they never clash.
export function applySwaps(program, seed, dayPlan, swaps) {
  const strength = [...dayPlan.strength];
  const hiit = [...dayPlan.hiit];
  const originals = new Set([...dayPlan.strength, ...dayPlan.hiit]);
  const keys = swapKeys(program);
  const pickFor = (key) => {
    const slotIndex = keys.indexOf(key);
    const isHiit = key[0] === 'h';
    const i = Number(key.slice(1));
    const pool = isHiit ? hiitPool(program, dayPlan) : strengthPool(program, dayPlan, i);
    const candidates = pool.filter((e) => !originals.has(e.id));
    if (candidates.length === 0) return null;
    const rand = mulberry32((seed ^ (dayPlan.day * 1000) ^ slotIndex) >>> 0);
    const k = Math.floor(rand() * candidates.length);
    if (key !== 'h1') return candidates[k].id;
    if (candidates.length < 2) return null; // not enough to keep B apart from A
    const a = pickFor('h0');
    return candidates[k].id !== a ? candidates[k].id : candidates[(k + 1) % candidates.length].id;
  };
  keys.forEach((key) => {
    if (!swaps || !swaps[key]) return;
    const i = Number(key.slice(1));
    if (key[0] === 'h' && i >= hiit.length) return;
    if (key[0] === 's' && i >= strength.length) return;
    const id = pickFor(key);
    if (id === null) return;
    if (key[0] === 'h') hiit[i] = id; else strength[i] = id;
  });
  return { ...dayPlan, tiers: [...dayPlan.tiers], strength, hiit };
}

// Seconds per block for day n, from the program alone (same numbers as buildTimeline).
export function daySeconds(program, n) {
  const { work, rest } = dayConfig(program, n);
  const sum = (list) => list.reduce((a, m) => a + m.seconds, 0);
  const out = {
    warmup: sum(program.warmup),
    strength: program.rounds * program.patterns.length * (work + rest),
    hiit: program.hiitSlots * (work + rest),
    mobility: sum(program.mobility),
  };
  return { ...out, total: out.warmup + out.strength + out.hiit + out.mobility };
}

export function buildTimeline(program, dayPlan) {
  const segs = [];
  const { work, rest } = dayPlan;
  // ref/demo/demoNote feed the exercise demos (null on rests and on moves without a demo).
  const seg = (block, kind, m, seconds, round, rounds, slot, ref) => ({
    block, kind, name: m.name, cue: m.cue, seconds, perSide: !!m.perSide, round, rounds, slot,
    ref, demo: m.demo || null, demoNote: m.demoNote || null,
  });
  const REST = { name: 'Rest', cue: 'Breathe and get ready for the next move.' };
  const restSeg = (block, round, rounds, slot) => seg(block, 'rest', REST, rest, round, rounds, slot, null);

  program.warmup.forEach((m, i) => segs.push(seg('warmup', 'work', m, m.seconds, 1, 1, i, `warmup:${i}`)));

  for (let round = 1; round <= program.rounds; round++) {
    dayPlan.strength.forEach((id, i) => {
      const e = exerciseById(program, id);
      segs.push(seg('strength', 'work', e, work, round, program.rounds, i, `ex:${id}`));
      if (rest > 0) segs.push(restSeg('strength', round, program.rounds, i));
    });
  }

  const hiitRounds = program.hiitSlots / dayPlan.hiit.length;
  for (let k = 0; k < program.hiitSlots; k++) {
    const slot = k % dayPlan.hiit.length;
    const round = Math.floor(k / dayPlan.hiit.length) + 1;
    const e = exerciseById(program, dayPlan.hiit[slot]);
    segs.push(seg('hiit', 'work', e, work, round, hiitRounds, slot, `ex:${e.id}`));
    if (rest > 0) segs.push(restSeg('hiit', round, hiitRounds, slot));
  }

  program.mobility.forEach((m, i) => segs.push(seg('mobility', 'work', m, m.seconds, 1, 1, i, `mobility:${i}`)));
  return segs;
}
