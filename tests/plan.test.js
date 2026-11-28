import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import {
  mulberry32, newSeed, dayConfig, buildPlan, applySwaps, buildTimeline, exerciseById, pick,
} from '../js/plan.js';

const SEEDS = Array.from({ length: 50 }, (_, i) => i + 1);
const SWAP_KEYS = ['s0', 's1', 's2', 's3', 's4', 'h0', 'h1'];
const CONTEXTS = [
  'idle', 'idleDone', 'start', 'work', 'rest', 'pause', 'skip', 'swap', 'quit', 'done',
  'missedYesterday', 'streak', 'locked', 'lightDay', 'preStart', 'finale', 'makeup',
];

const inTiers = (ex, tiers) => ex.tier >= tiers[0] && ex.tier <= tiers[1];
const sum = (segs) => segs.reduce((t, s) => t + s.seconds, 0);

test('mulberry32 is deterministic and in [0,1)', () => {
  const a = mulberry32(42), b = mulberry32(42);
  for (let i = 0; i < 100; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

test('newSeed returns a uint32', () => {
  const s = newSeed();
  assert.ok(Number.isInteger(s) && s >= 0 && s <= 0xffffffff);
});

test('pick returns an element chosen by rand', () => {
  assert.equal(pick(['a', 'b', 'c'], () => 0), 'a');
  assert.equal(pick(['a', 'b', 'c'], () => 0.99), 'c');
});

test('buildPlan returns 30 days; same seed equal; different seeds differ', () => {
  const plan = buildPlan(PROGRAM, 7);
  assert.equal(plan.length, 30);
  assert.deepEqual(plan.map((d) => d.day), Array.from({ length: 30 }, (_, i) => i + 1));
  assert.deepEqual(buildPlan(PROGRAM, 7), plan);
  assert.notDeepEqual(buildPlan(PROGRAM, 8), plan);
});

test('for seeds 1..50 every plan obeys timing, pool and repeat rules', () => {
  for (const seed of SEEDS) {
    const plan = buildPlan(PROGRAM, seed);
    plan.forEach((d, idx) => {
      assert.equal(sum(buildTimeline(PROGRAM, d)), 1200, `seed ${seed} day ${d.day} total`);
      assert.equal(d.strength.length, 5);
      assert.equal(d.hiit.length, 2);
      d.strength.forEach((id, i) => {
        const ex = exerciseById(PROGRAM, id);
        assert.equal(ex.pattern, PROGRAM.patterns[i].id, `seed ${seed} day ${d.day} slot ${i}`);
        assert.ok(inTiers(ex, d.tiers), `seed ${seed} day ${d.day} ${id} tier`);
      });
      d.hiit.forEach((id) => {
        const ex = exerciseById(PROGRAM, id);
        assert.equal(ex.pattern, d.light ? 'gentle' : 'hiit');
        if (!d.light) assert.ok(inTiers(ex, d.tiers));
      });
      assert.notEqual(d.hiit[0], d.hiit[1]);
      if (idx > 0) {
        const prev = plan[idx - 1];
        d.strength.forEach((id, i) => assert.notEqual(id, prev.strength[i], `seed ${seed} day ${d.day} slot ${i} repeat`));
        assert.notDeepEqual([...d.hiit].sort(), [...prev.hiit].sort(), `seed ${seed} day ${d.day} hiit pair repeat`);
      }
    });
  }
});

test('higher tier is favoured on two-tier days', () => {
  let high = 0, low = 0;
  for (const seed of SEEDS) {
    for (const d of buildPlan(PROGRAM, seed)) {
      if (d.light || d.tiers[0] === d.tiers[1]) continue;
      for (const id of d.strength) {
        if (exerciseById(PROGRAM, id).tier === d.tiers[1]) high++; else low++;
      }
    }
  }
  assert.ok(high > low * 1.5, `high ${high} vs low ${low}`);
});

test('dayConfig phases and light days', () => {
  const c1 = dayConfig(PROGRAM, 1);
  assert.deepEqual([c1.work, c1.rest, c1.phase, c1.phaseIndex, c1.light], [25, 35, 'Foundation', 0, false]);
  assert.deepEqual(c1.tiers, [1, 1]);
  assert.equal(dayConfig(PROGRAM, 5).phase, 'Foundation');
  assert.deepEqual([dayConfig(PROGRAM, 7).work, dayConfig(PROGRAM, 7).rest], [30, 30]);
  assert.deepEqual(dayConfig(PROGRAM, 7).tiers, [1, 2]);
  assert.deepEqual([dayConfig(PROGRAM, 16).work, dayConfig(PROGRAM, 16).rest], [40, 20]);
  const c30 = dayConfig(PROGRAM, 30);
  assert.deepEqual([c30.work, c30.rest, c30.phase, c30.day], [50, 10, 'Final form', 30]);
  const plan = buildPlan(PROGRAM, 3);
  for (const n of [6, 12, 18, 24]) {
    const c = dayConfig(PROGRAM, n);
    assert.equal(c.light, true);
    assert.deepEqual([c.work, c.rest], [25, 35]);
    assert.deepEqual(c.tiers, [1, 1]);
    assert.equal(c.phaseIndex, Math.floor((n - 1) / 5));
    assert.equal(c.phase, PROGRAM.phases[c.phaseIndex].name);
    assert.ok(plan[n - 1].hiit.every((id) => exerciseById(PROGRAM, id).pattern === 'gentle'));
  }
});

test('applySwaps {s2:1} changes only strength[2], in pool, deterministic', () => {
  for (const seed of SEEDS) {
    const plan = buildPlan(PROGRAM, seed);
    for (const d of plan) {
      const swapped = applySwaps(PROGRAM, seed, d, { s2: 1 });
      assert.deepEqual(applySwaps(PROGRAM, seed, d, { s2: 1 }), swapped);
      assert.notEqual(swapped.strength[2], d.strength[2]);
      [0, 1, 3, 4].forEach((i) => assert.equal(swapped.strength[i], d.strength[i]));
      assert.deepEqual(swapped.hiit, d.hiit);
      const ex = exerciseById(PROGRAM, swapped.strength[2]);
      assert.equal(ex.pattern, PROGRAM.patterns[2].id);
      assert.ok(inTiers(ex, d.tiers));
      const ids = [...swapped.strength, ...swapped.hiit];
      assert.equal(new Set(ids).size, ids.length);
    }
  }
});

test('applySwaps on every slot never duplicates and stays in pool', () => {
  for (const seed of SEEDS) {
    for (const d of buildPlan(PROGRAM, seed)) {
      const all = Object.fromEntries(SWAP_KEYS.map((k) => [k, 1]));
      const s = applySwaps(PROGRAM, seed, d, all);
      const ids = [...s.strength, ...s.hiit];
      assert.equal(new Set(ids).size, 7);
      s.strength.forEach((id, i) => assert.notEqual(id, d.strength[i]));
      s.hiit.forEach((id, i) => {
        assert.notEqual(id, d.hiit[i]);
        assert.equal(exerciseById(PROGRAM, id).pattern, d.light ? 'gentle' : 'hiit');
      });
    }
  }
});

test('applySwaps with no swaps returns an equal plan', () => {
  const d = buildPlan(PROGRAM, 9)[10];
  assert.deepEqual(applySwaps(PROGRAM, 9, d, {}), d);
  assert.deepEqual(applySwaps(PROGRAM, 9, d, undefined), d);
});

test('buildTimeline order and segment shape', () => {
  const d = buildPlan(PROGRAM, 5)[0];
  const tl = buildTimeline(PROGRAM, d);
  const blocks = tl.map((s) => s.block);
  assert.deepEqual(blocks.slice(0, 4), ['warmup', 'warmup', 'warmup', 'warmup']);
  assert.ok(tl.slice(0, 4).every((s) => s.kind === 'work' && s.seconds === 30));
  const strength = tl.filter((s) => s.block === 'strength');
  assert.equal(strength.length, 20);
  assert.deepEqual(strength.filter((s) => s.kind === 'work').map((s) => s.round), [1, 1, 1, 1, 1, 2, 2, 2, 2, 2]);
  assert.ok(strength.every((s) => s.rounds === 2));
  assert.deepEqual(strength.slice(0, 2).map((s) => [s.kind, s.seconds]), [['work', 25], ['rest', 35]]);
  assert.ok(strength.filter((s) => s.kind === 'rest').every((s) => s.name === 'Rest'));
  const hiitWork = tl.filter((s) => s.block === 'hiit' && s.kind === 'work');
  const names = d.hiit.map((id) => exerciseById(PROGRAM, id).name);
  assert.deepEqual(hiitWork.map((s) => s.name), [names[0], names[1], names[0], names[1]]);
  const mob = tl.filter((s) => s.block === 'mobility');
  assert.equal(mob.length, 6);
  assert.ok(mob.every((s) => s.kind === 'work'));
  assert.equal(blocks.lastIndexOf('warmup') < blocks.indexOf('strength'), true);
  assert.equal(blocks.lastIndexOf('strength') < blocks.indexOf('hiit'), true);
  assert.equal(blocks.lastIndexOf('hiit') < blocks.indexOf('mobility'), true);
  for (const s of tl) {
    for (const k of ['block', 'kind', 'name', 'cue', 'seconds', 'perSide', 'round', 'rounds', 'slot']) {
      assert.ok(k in s, `segment missing ${k}`);
    }
  }
});

test('buildTimeline omits rest segments when rest is 0', () => {
  const d = { ...buildPlan(PROGRAM, 5)[29], work: 60, rest: 0 };
  const tl = buildTimeline(PROGRAM, d);
  assert.ok(tl.every((s) => s.kind === 'work'));
  assert.equal(sum(tl), 1200);
});

test('program data: pools, ids, fixed blocks', () => {
  const ex = PROGRAM.exercises;
  const count = (pattern, tier) => ex.filter((e) => e.pattern === pattern && (tier == null || e.tier === tier)).length;
  for (const p of PROGRAM.patterns) {
    for (const t of [1, 2, 3]) assert.ok(count(p.id, t) >= 4, `${p.id} tier ${t}`);
  }
  for (const t of [1, 2, 3]) assert.ok(count('hiit', t) >= 4, `hiit tier ${t}`);
  assert.ok(count('gentle', 1) >= 5);
  assert.equal(count('gentle'), count('gentle', 1));
  assert.deepEqual(PROGRAM.patterns.map((p) => p.id), ['squat', 'posterior', 'push', 'pull', 'core']);
  const ids = ex.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(ex.map((e) => e.name)).size, ex.length);
  for (const e of ex) assert.match(e.cue, /^[A-Z][^.!?]*\.$/, `cue for ${e.id}`);
  assert.equal(PROGRAM.warmup.length, 4);
  assert.equal(sum(PROGRAM.warmup), 120);
  assert.equal(PROGRAM.mobility.length, 6);
  assert.equal(sum(PROGRAM.mobility), 240);
  assert.equal(PROGRAM.phases.length, 6);
  assert.deepEqual(PROGRAM.benchmarks.map((b) => b.id), ['pushups', 'squats', 'plank', 'deepSquat']);
  assert.ok(['savage', 'clean'].includes(PROGRAM.defaultVoice));
});

test('coach lines: every context in both voices, short, known placeholders, no emoji', () => {
  for (const voice of ['savage', 'clean']) {
    for (const ctx of CONTEXTS) {
      const lines = PROGRAM.coach[voice][ctx];
      assert.ok(Array.isArray(lines) && lines.length >= 4, `${voice}.${ctx}`);
      for (const line of lines) {
        assert.ok(line.length <= 90, `${voice}.${ctx} too long: ${line}`);
        assert.doesNotMatch(line, /\p{Extended_Pictographic}/u);
        for (const m of line.matchAll(/\{(\w+)\}/g)) {
          assert.ok(['day', 'streak', 'phase', 'left'].includes(m[1]), `${voice}.${ctx} placeholder ${m[1]}`);
        }
      }
    }
  }
});

test('clean coach lines contain no profanity', () => {
  const banned = /\b(damn|hell|bitch|shit|fuck|piss|bullshit|crap)|\bass\b/i;
  for (const [ctx, lines] of Object.entries(PROGRAM.coach.clean)) {
    for (const line of lines) assert.doesNotMatch(line, banned, `clean.${ctx}: ${line}`);
  }
});
