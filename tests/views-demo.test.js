import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROGRAM } from '../js/program.js';
import { buildPlan, moveByRef } from '../js/plan.js';
import { defaultState } from '../js/store.js';
import { trimDemo } from '../js/demos.js';
import * as views from '../js/views.js';
import { sessionTimeline } from '../js/views-session.js';
import { howToSheet, demoBand } from '../js/views-demo.js';

const P = PROGRAM;
const at = (iso, h = 9) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, h, 30); };
const fx = (name) => trimDemo(JSON.parse(readFileSync(new URL(`./fixtures/exerciseapi/${name}.json`, import.meta.url), 'utf8')).data);
const GLUTE = fx('Glute_Bridge');
const CLIMB = fx('Mountain_Climbers');
const COSSACK = fx('Cossack_Squat');

// Every mapped id answers with a clip (Glute Bridge's), except the ones listed in `noClip`.
const demosFor = ({ still = false, bad = [], noClip = [], missing = [] } = {}) => ({
  still,
  bad: new Set(bad),
  get: (id) => (missing.includes(id) ? undefined : noClip.includes(id) ? COSSACK : { ...GLUTE, video: { url: `https://cdn.exerciseapi.dev/v1/${id}.mp4`, aspectRatio: '16:9' } }),
});

function stateAt(index, remaining = null, seed = 31337) {
  const s = defaultState(P, seed);
  s.session = { day: 8, index, remaining, startedOn: '2026-12-08', practice: false };
  return s;
}
const ctxFor = (state, { demos = null, ui = { player: { status: 'running' } }, param = null } = {}) => views.makeCtx({
  program: P, state, now: at('2026-12-08'), param, plan: buildPlan(P, state.seed), ui, demos,
});
const part = (html) => {
  const m = /<div class="pl-demo" data-part="demo" data-key="([^"]*)">([\s\S]*?)<\/div><div class="pl-cuebox"/.exec(html.replace(/>\s+</g, '><'));
  return m ? { key: m[1], inner: m[2] } : null;
};
const timeline = (state) => sessionTimeline(ctxFor(state), 8);

test('feature off: the player has no demo part, class or key', () => {
  const tl = timeline(stateAt(0));
  for (let i = 0; i < tl.length; i++) {
    const html = views.player(ctxFor(stateAt(i)));
    assert.doesNotMatch(html, /pl-demo|data-key|has-demo|pl-clip|howto/, `segment ${i}`);
  }
});

test('work with a clip: band between live and cue, keyed, looping, muted, with How to', () => {
  const tl = timeline(stateAt(0));
  const i = tl.findIndex((s) => s.block === 'strength' && s.kind === 'work');
  const seg = tl[i];
  const html = views.player(ctxFor(stateAt(i), { demos: demosFor() }));
  const p = part(html);
  assert.ok(p, 'demo part sits right before the cue box');
  assert.ok(html.indexOf('data-part="live"') < html.indexOf('data-part="demo"'));
  assert.equal(p.key, `${seg.demo}|play`);
  assert.match(p.inner, new RegExp(`<video[^>]* src="https://cdn\\.exerciseapi\\.dev/v1/${seg.demo}\\.mp4"`));
  for (const attr of ['muted', 'loop', 'playsinline', 'autoplay']) assert.match(p.inner, new RegExp(`<video[^>]*\\s${attr}[\\s>]`), attr);
  assert.match(p.inner, /style="--ar:1\.7778"/);
  assert.match(p.inner, new RegExp(`data-act="howto" data-ref="ex:${seg.ref.slice(3)}"`));
  assert.match(p.inner, /How to/);
  assert.doesNotMatch(p.inner, /figcaption|loops/);
  assert.match(html, /class="player [^"]*has-demo/);
});

test('rest shows the next move\'s clip; the last segment and clip-less moves show nothing', () => {
  const tl = timeline(stateAt(0));
  const r = tl.findIndex((s, k) => s.kind === 'rest' && tl[k + 1] && tl[k + 1].demo);
  const html = views.player(ctxFor(stateAt(r), { demos: demosFor() }));
  const p = part(html);
  assert.equal(p.key, `${tl[r + 1].demo}|play`);
  assert.doesNotMatch(p.inner, /figcaption|loops/);
  assert.match(p.inner, new RegExp(`data-ref="${tl[r + 1].ref}"`));

  const last = tl.length - 1;
  const end = views.player(ctxFor(stateAt(last), { demos: demosFor({ noClip: [tl[last].demo] }) }));
  assert.deepEqual(part(end), { key: '', inner: '' });
  assert.doesNotMatch(end, /has-demo/);

  const none = tl.findIndex((s) => s.kind === 'work' && !s.demo);
  assert.ok(none >= 0, 'day 8 has a move with no demo (hip circles)');
  assert.deepEqual(part(views.player(ctxFor(stateAt(none), { demos: demosFor() }))), { key: '', inner: '' });
  const unknown = tl.findIndex((s) => s.kind === 'work' && s.demo);
  assert.deepEqual(part(views.player(ctxFor(stateAt(unknown), { demos: demosFor({ missing: [tl[unknown].demo] }) }))), { key: '', inner: '' }, 'not fetched yet');
  assert.deepEqual(part(views.player(ctxFor(stateAt(unknown), { demos: demosFor({ bad: [tl[unknown].demo] }) }))), { key: '', inner: '' }, 'clip failed to play');
});

test('moves without a clip render the rest of the player exactly as with the feature off', () => {
  const tl = timeline(stateAt(0));
  const none = tl.findIndex((s) => s.kind === 'work' && !s.demo);
  const off = views.player(ctxFor(stateAt(none)));
  const on = views.player(ctxFor(stateAt(none), { demos: demosFor() }));
  assert.equal(on.replace(/<div class="pl-demo" data-part="demo" data-key=""><\/div>\s*/, ''), off);
});

test('the demo part does not change between ticks of one segment', () => {
  const tl = timeline(stateAt(0));
  const i = tl.findIndex((s) => s.kind === 'work' && s.demo && s.perSide);
  assert.ok(i >= 0, 'a per-side move with a demo');
  const marks = [tl[i].seconds, tl[i].seconds - 1, tl[i].seconds / 2 + 0.2, tl[i].seconds / 2 - 0.2, 3, 0.4];
  const parts = marks.map((rem) => part(views.player(ctxFor(stateAt(i, rem), { demos: demosFor() }))));
  for (const p of parts) assert.deepEqual(p, parts[0]);
});

test('paused: no autoplay; still mode: first frame, metadata only, a play button', () => {
  const tl = timeline(stateAt(0));
  const i = tl.findIndex((s) => s.kind === 'work' && s.demo);
  const paused = part(views.player(ctxFor(stateAt(i), { demos: demosFor(), ui: { player: { status: 'paused' } } })));
  assert.doesNotMatch(paused.inner, /autoplay/);
  assert.equal(paused.key, `${tl[i].demo}|play`, 'pausing does not recreate the clip');
  const still = part(views.player(ctxFor(stateAt(i), { demos: demosFor({ still: true }) })));
  assert.doesNotMatch(still.inner, /autoplay/);
  assert.match(still.inner, /preload="metadata"/);
  assert.match(still.inner, /\.mp4#t=0\.1"/);
  assert.match(still.inner, /data-act="clip-play"/);
  assert.equal(still.key, `${tl[i].demo}|still`);
});

test('a clip move ends its cue with a How to text twin (shown only when the clip has no room); none without a clip', () => {
  const tl = timeline(stateAt(0));
  const i = tl.findIndex((s) => s.kind === 'work' && s.demo);
  const html = views.player(ctxFor(stateAt(i), { demos: demosFor() })).replace(/>\s+</g, '><');
  const cue = /<p class="pl-cue">([\s\S]*?)<\/p>/.exec(html)[1];
  assert.match(cue, new RegExp(`<button type="button" class="pl-howto-text" data-act="howto" data-ref="${tl[i].ref}">How to<span class="sr-only"> do `));
  assert.equal((html.match(/data-act="howto"/g) || []).length, 2, 'the clip\'s button and its text twin');
  const none = tl.findIndex((s) => s.kind === 'work' && !s.demo);
  assert.doesNotMatch(views.player(ctxFor(stateAt(none), { demos: demosFor() })), /pl-howto-text/);
});

test('demoBand escapes what it is given', () => {
  const seg = { kind: 'work', name: '<b>x</b>', demo: 'X"Y', ref: 'ex:a"b' };
  const html = demoBand({ get: () => ({ video: { url: 'https://cdn.exerciseapi.dev/v1/a"b.mp4', aspectRatio: '16:9' } }), bad: new Set(), still: false }, seg, { status: 'running' }).html;
  assert.doesNotMatch(html, /a"b|X"Y|<b>/);
});

test('How to sheet: every section, in order, with the credit', () => {
  const move = moveByRef(P, 'ex:glute-bridge');
  const html = howToSheet(move, GLUTE, { still: false });
  const order = ['<video', 'Works', 'Gluteus maximus', GLUTE.overview.slice(0, 30), '<ol', 'Tips', 'Common mistakes', 'Safety', 'Fitmas cue', move.cue, 'exerciseapi.dev'];
  let last = -1;
  for (const bit of order) {
    const at2 = html.indexOf(bit, last + 1);
    assert.ok(at2 > last, `${bit} in order`);
    last = at2;
  }
  assert.equal((html.match(/<li/g) || []).length >= GLUTE.instructions.length + GLUTE.exerciseTips.length, true);
  assert.match(html, /id="howto-title"/);
  assert.match(html, /data-howto-close/);
  assert.match(html, /<video[^>]* muted[^>]* loop[^>]* playsinline/);
});

test('How to sheet: demoNote and the demo\'s own name when it differs', () => {
  const move = moveByRef(P, 'ex:backpack-glute-bridge');
  const html = howToSheet(move, GLUTE, {});
  assert.match(html, new RegExp(move.demoNote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, '&#39;')));
  assert.match(html, /Demo shows: Glute Bridge/);
  assert.doesNotMatch(howToSheet(moveByRef(P, 'ex:glute-bridge'), GLUTE, {}), /Demo shows/);
});

test('How to sheet: empty sections are left out; no clip falls back to steps', () => {
  const move = moveByRef(P, 'ex:cossack-squat');
  const html = howToSheet(move, { ...COSSACK, exerciseTips: [], safetyInfo: '', secondaryMuscles: [] }, {});
  assert.doesNotMatch(html, /<video|Tips|Safety/);
  assert.match(html, /<ol/);
  assert.match(html, /Common mistakes/);
});

test('How to sheet: no data at all shows the name, the cue and a plain line', () => {
  const move = moveByRef(P, 'warmup:2');
  for (const data of [null, undefined]) {
    const html = howToSheet(move, data, { loading: data === undefined });
    assert.match(html, /Hip circles and hinges/);
    assert.match(html, /Draw big circles with your hips/);
    if (data === null) assert.match(html, /No demo for this move yet\./);
    else assert.match(html, /Loading the demo/);
    assert.doesNotMatch(html, /<video|<ol|undefined|null/);
    // The status line comes before the cue, so the cue does not jump when the data lands.
    assert.ok(html.indexOf('role="status"') > 0 && html.indexOf('role="status"') < html.indexOf('Fitmas cue'), 'status before the cue');
  }
  assert.match(howToSheet(moveByRef(P, 'ex:shadowboxing'), null, {}), /No demo for this move yet\./);
});

const sheetOf = (still) => howToSheet(moveByRef(P, 'ex:glute-bridge'), GLUTE, { still });

test('How to sheet: the title sits once in the pinned bar, with the close button', () => {
  const html = sheetOf(false);
  assert.match(html, /<div class="sheet-bar">.*<h2 id="howto-title">Glute bridge<\/h2>.*data-howto-close/s);
  assert.equal((html.match(/id="howto-title"/g) || []).length, 1);
  assert.equal((html.match(/Glute bridge/g) || []).length, 1, 'the move name appears only in the header');
  for (const data of [null, undefined]) {
    const bare = howToSheet(moveByRef(P, 'warmup:2'), data, {});
    assert.equal((bare.match(/id="howto-title"/g) || []).length, 1);
    assert.match(bare, /<div class="sheet-bar">/);
  }
});

test('How to sheet: body order, one boxed note, cue in a coach block', () => {
  const html = sheetOf(false);
  const body = html.slice(html.indexOf('<div class="sheet-body">'));
  const order = ['<video', 'Works', GLUTE.overview.slice(0, 30), 'Steps', 'Tips', 'Common mistakes', 'Safety', 'Fitmas cue', 'exerciseapi.dev'];
  let last = -1;
  for (const bit of order) {
    const i = body.indexOf(bit, last + 1);
    assert.ok(i > last, `${bit} in order`);
    last = i;
  }
  assert.equal((html.match(/card-note/g) || []).length, 1);
  assert.match(html, /<section class="[^"]*card-note[^"]*"[^>]*><h3>Safety</);
  for (const h of ['Tips', 'Common mistakes']) {
    const sec = new RegExp(`<section class="([^"]*)"[^>]*><h3>${h}<`).exec(html);
    assert.ok(sec, h);
    assert.doesNotMatch(sec[1], /\bcard\b/);
  }
  assert.match(html, /<figure class="coach[^"]*">(?:(?!<\/figure>).)*Fitmas cue(?:(?!<\/figure>).)*<\/figure>/s);
  assert.match(html, /<h3 class="sr-only">Fitmas cue<\/h3><span class="chip chip-solid" aria-hidden="true">Fitmas cue<\/span>/);
});

test('How to sheet: the clip has controls in every mode, autoplay only in normal mode', () => {
  assert.match(sheetOf(false), /<video[^>]* controls/);
  assert.match(sheetOf(false), /<video[^>]* autoplay/);
  assert.match(sheetOf(true), /<video[^>]* controls/);
  assert.doesNotMatch(sheetOf(true), /autoplay/);
});

test('How to sheet: still mode shows controls instead of autoplay', () => {
  const html = howToSheet(moveByRef(P, 'ex:glute-bridge'), GLUTE, { still: true });
  assert.doesNotMatch(html, /autoplay/);
  assert.match(html, /<video[^>]* controls/);
});

test('run sheet: move names become How to buttons only with the feature on', () => {
  const s = defaultState(P, 4242);
  const off = views.today(ctxFor(s, { ui: {} }));
  assert.doesNotMatch(off, /data-act="howto"/);
  const on = views.today(ctxFor(s, { ui: {}, demos: demosFor() }));
  const refs = [...on.matchAll(/data-act="howto" data-ref="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(refs.length, P.warmup.length + P.patterns.length + 2 + P.mobility.length);
  for (const r of refs) assert.ok(moveByRef(P, r), r);
  assert.equal(refs[0], 'warmup:0');
  assert.equal(refs[refs.length - 1], `mobility:${P.mobility.length - 1}`);
  assert.equal((on.match(/data-act="swap"/g) || []).length, (off.match(/data-act="swap"/g) || []).length, 'swap buttons unchanged');
  assert.equal(on.replace(/<button type="button" class="move-name move-howto" data-act="howto" data-ref="[^"]+"><span class="move-howto-in"><span class="move-howto-t">([^<]*)<\/span><span class="sr-only">: how to<\/span>(<span class="chip chip-solid move-demo" aria-hidden="true">Demo<\/span>)?<\/span><\/button>/g, '<span class="move-name">$1</span>'), off);
});

test('run sheet: a Demo label sits in the name button only where the clip is known', () => {
  const s = defaultState(P, 4242);
  const chips = (html) => (html.match(/move-demo" aria-hidden="true">Demo</g) || []).length;
  const withClip = views.today(ctxFor(s, { ui: {}, demos: demosFor() }));
  assert.ok(chips(withClip) > 0, 'rows with a clip get the chip');
  assert.match(withClip, /<span class="sr-only">: how to<\/span><span class="chip chip-solid move-demo" aria-hidden="true">Demo<\/span><\/span><\/button>/, 'the label is inside the name button, filled');
  assert.doesNotMatch(withClip, /chip-line">Demo</, 'no outlined Demo chip outside the button');
  assert.equal(chips(views.today(ctxFor(s, { ui: {}, demos: null }))), 0, 'demos off: no chip');
  for (const get of [() => null, () => undefined]) {
    assert.equal(chips(views.today(ctxFor(s, { ui: {}, demos: { still: false, bad: new Set(), get } }))), 0, 'no data: no chip');
  }
  assert.equal(chips(views.today(ctxFor(s, { ui: {}, demos: { still: false, bad: new Set(), get: () => COSSACK } }))), 0, 'data without a clip: no chip');
  const badAll = { still: false, get: demosFor().get, bad: { has: () => true } };
  assert.equal(chips(views.today(ctxFor(s, { ui: {}, demos: badAll }))), 0, 'clip failed on this device: no chip');
});
