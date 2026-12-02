import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM } from '../js/program.js';
import { buildPlan, buildTimeline, validateProgram, moveByRef, demoIds } from '../js/plan.js';

const P = PROGRAM;
const allMoves = () => [...P.warmup, ...P.mobility, ...P.exercises];

test('demo mapping: ids are strings, notes are short sentences, the endpoint is off or an https origin', () => {
  assert.equal(typeof P.demos, 'object');
  assert.match(P.demos.endpoint, /^(|https:\/\/[a-z0-9.-]+)$/, "endpoint is '' (off) or a bare https origin, no path or trailing slash");
  let mapped = 0;
  for (const m of allMoves()) {
    if ('demo' in m) {
      mapped += 1;
      assert.match(m.demo, /^[A-Za-z0-9][A-Za-z0-9_-]*$/, `${m.name}: demo id`);
    }
    if ('demoNote' in m) {
      assert.ok(m.demo, `${m.name}: a demoNote needs a demo`);
      assert.match(m.demoNote, /^[A-Z].{10,110}\.$/, `${m.name}: demoNote is one short sentence`);
    }
  }
  assert.ok(mapped >= 80, `most moves have a demo (got ${mapped})`);
});

test('demo mapping: moves without a demo keep their old shape', () => {
  for (const e of P.exercises) {
    const keys = Object.keys(e).filter((k) => k !== 'demo' && k !== 'demoNote');
    const base = ['id', 'name', 'pattern', 'tier', 'cue'];
    assert.deepEqual(keys, e.perSide ? [...base, 'perSide'] : base, e.id);
    if (!e.perSide) assert.ok(!('perSide' in e), `${e.id}: no perSide key when false`);
  }
});

test('demoIds lists every mapped id once', () => {
  const ids = demoIds(P);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of allMoves()) if (m.demo) assert.ok(ids.includes(m.demo), m.demo);
  assert.deepEqual(demoIds({ ...P, warmup: [], mobility: [], exercises: [] }), []);
});

test('validateProgram accepts demo fields and flags wrong types', () => {
  assert.deepEqual(validateProgram(P), []);
  const withEndpoint = { ...P, demos: { endpoint: 'https://demo.example.workers.dev' } };
  assert.deepEqual(validateProgram(withEndpoint), []);
  assert.deepEqual(validateProgram({ ...P, demos: undefined }), [], 'demos is optional');
  const badDemo = { ...P, exercises: P.exercises.map((e, i) => (i === 0 ? { ...e, demo: 42 } : e)) };
  assert.ok(validateProgram(badDemo).some((m) => /demo/.test(m) && /Bodyweight squat/.test(m)));
  const badNote = { ...P, mobility: P.mobility.map((m, i) => (i === 0 ? { ...m, demoNote: ['x'] } : m)) };
  assert.ok(validateProgram(badNote).some((m) => /demoNote/.test(m)));
  assert.ok(validateProgram({ ...P, demos: { endpoint: 7 } }).some((m) => /demos\.endpoint/.test(m)));
  assert.ok(validateProgram({ ...P, demos: 'yes' }).some((m) => /demos/.test(m)));
});

test('timeline segments carry ref, demo and demoNote', () => {
  const d = buildPlan(P, 5)[0];
  const tl = buildTimeline(P, d);
  for (const s of tl) {
    for (const k of ['ref', 'demo', 'demoNote']) assert.ok(k in s, `segment missing ${k}`);
    if (s.kind === 'rest') assert.deepEqual([s.ref, s.demo, s.demoNote], [null, null, null]);
    else {
      const m = moveByRef(P, s.ref);
      assert.ok(m, s.ref);
      assert.equal(m.name, s.name);
      assert.equal(s.demo, m.demo || null);
      assert.equal(s.demoNote, m.demoNote || null);
    }
  }
  assert.equal(tl[0].ref, 'warmup:0');
  assert.equal(tl.find((s) => s.block === 'strength').ref, `ex:${d.strength[0]}`);
  assert.equal(tl[tl.length - 1].ref, `mobility:${P.mobility.length - 1}`);
});

test('moveByRef resolves exercise, warm-up and mobility refs, else null', () => {
  assert.equal(moveByRef(P, 'ex:glute-bridge').name, 'Glute bridge');
  assert.equal(moveByRef(P, 'warmup:1').name, P.warmup[1].name);
  assert.equal(moveByRef(P, 'mobility:5').name, P.mobility[5].name);
  for (const bad of ['ex:nope', 'warmup:9', 'mobility:-1', 'mobility:1.5', 'other:1', '', null, undefined, 'warmup:']) {
    assert.equal(moveByRef(P, bad), null, String(bad));
  }
});
