// Seeded, deterministic plan builder. No DOM access: runs in browsers and Node.

// Swap keys in slot order; the index is the slotIndex mixed into the swap seed.
const SWAP_KEYS = ['s0', 's1', 's2', 's3', 's4', 'h0', 'h1'];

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

export function dayConfig(program, day) {
  const phaseIndex = Math.min(Math.floor((day - 1) / program.phaseLength), program.phases.length - 1);
  const phase = program.phases[phaseIndex];
  const light = program.lightDays.includes(day);
  const src = light ? program.light : phase;
  return { day, phaseIndex, phase: phase.name, light, work: src.work, rest: src.rest, tiers: [...src.tiers] };
}

const inTiers = (e, tiers) => e.tier >= tiers[0] && e.tier <= tiers[1];

function strengthPool(program, cfg, slot) {
  const pattern = program.patterns[slot].id;
  return program.exercises.filter((e) => e.pattern === pattern && inTiers(e, cfg.tiers));
}

function hiitPool(program, cfg) {
  if (cfg.light) return program.exercises.filter((e) => e.pattern === 'gentle');
  return program.exercises.filter((e) => e.pattern === 'hiit' && inTiers(e, cfg.tiers));
}

// On non-light days with a two-tier range, the higher tier is twice as likely per exercise.
function weightedPick(candidates, cfg, rand) {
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
      const pool = strengthPool(program, cfg, i).filter((e) => !prev || e.id !== prev.strength[i]);
      return weightedPick(pool, cfg, rand);
    });
    const pool = hiitPool(program, cfg);
    const first = weightedPick(pool, cfg, rand);
    // Exclude the first pick, and if it was in yesterday's pair, its old partner too,
    // so the pair can never equal yesterday's.
    const banned = new Set([first]);
    if (prev && prev.hiit.includes(first)) prev.hiit.forEach((id) => banned.add(id));
    const second = weightedPick(pool.filter((e) => !banned.has(e.id)), cfg, rand);
    const dayPlan = { ...cfg, strength, hiit: [first, second] };
    plan.push(dayPlan);
    prev = dayPlan;
  }
  return plan;
}

export function applySwaps(program, seed, dayPlan, swaps) {
  const strength = [...dayPlan.strength];
  const hiit = [...dayPlan.hiit];
  SWAP_KEYS.forEach((key, slotIndex) => {
    if (!swaps || !swaps[key]) return;
    const isHiit = key[0] === 'h';
    const i = Number(key.slice(1));
    const pool = isHiit ? hiitPool(program, dayPlan) : strengthPool(program, dayPlan, i);
    const used = new Set([...strength, ...hiit]);
    const candidates = pool.filter((e) => !used.has(e.id));
    if (candidates.length === 0) return;
    const rand = mulberry32((seed ^ (dayPlan.day * 1000) ^ slotIndex) >>> 0);
    const id = candidates[Math.floor(rand() * candidates.length)].id;
    if (isHiit) hiit[i] = id; else strength[i] = id;
  });
  return { ...dayPlan, tiers: [...dayPlan.tiers], strength, hiit };
}

export function buildTimeline(program, dayPlan) {
  const segs = [];
  const { work, rest } = dayPlan;
  const seg = (block, kind, name, cue, seconds, perSide, round, rounds, slot) =>
    ({ block, kind, name, cue, seconds, perSide: !!perSide, round, rounds, slot });
  const restSeg = (block, round, rounds, slot) =>
    seg(block, 'rest', 'Rest', 'Breathe and get ready for the next move.', rest, false, round, rounds, slot);

  program.warmup.forEach((m, i) => segs.push(seg('warmup', 'work', m.name, m.cue, m.seconds, m.perSide, 1, 1, i)));

  for (let round = 1; round <= program.rounds; round++) {
    dayPlan.strength.forEach((id, i) => {
      const e = exerciseById(program, id);
      segs.push(seg('strength', 'work', e.name, e.cue, work, e.perSide, round, program.rounds, i));
      if (rest > 0) segs.push(restSeg('strength', round, program.rounds, i));
    });
  }

  const hiitRounds = program.hiitSlots / dayPlan.hiit.length;
  for (let k = 0; k < program.hiitSlots; k++) {
    const slot = k % dayPlan.hiit.length;
    const round = Math.floor(k / dayPlan.hiit.length) + 1;
    const e = exerciseById(program, dayPlan.hiit[slot]);
    segs.push(seg('hiit', 'work', e.name, e.cue, work, e.perSide, round, hiitRounds, slot));
    if (rest > 0) segs.push(restSeg('hiit', round, hiitRounds, slot));
  }

  program.mobility.forEach((m, i) => segs.push(seg('mobility', 'work', m.name, m.cue, m.seconds, m.perSide, 1, 1, i)));
  return segs;
}
