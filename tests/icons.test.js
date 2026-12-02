import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROGRAM } from '../js/program.js';
import { badges } from '../js/progress.js';
import { defaultState } from '../js/store.js';
import { icon, ICON_NAMES, BADGE_ICON, TREE_PATHS, NAV_ICON } from '../js/icons.js';
import { stubPrograms } from './fork-stubs.js';

const P = PROGRAM;
const at = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 9, 30); };
function busyState() {
  const s = defaultState(P, 12345);
  for (let n = 1; n <= 13; n++) s.days[n] = { completedAt: new Date(2026, 11, n, 7).toISOString(), late: n === 9, swaps: {}, notes: '' };
  s.benchmarks = { 1: { pushups: 10 }, 15: { pushups: 14 } };
  return s;
}
// Every id badges() can return, over the real program and the fork stubs.
const allIds = () => {
  const ids = new Set();
  for (const program of [P, ...stubPrograms().map(([, p]) => p)]) {
    for (const b of badges(program, defaultState(program, 1), at('2026-12-14'))) ids.add(b.id);
  }
  return [...ids];
};

test('every badge has an icon', () => {
  for (const b of badges(PROGRAM, busyState(), at('2026-12-14'))) {
    assert.ok(BADGE_ICON[b.id], b.id); assert.match(icon(BADGE_ICON[b.id]), /^<svg class="icon"[^>]*aria-hidden="true"/);
  }
  for (const id of allIds()) assert.ok(BADGE_ICON[id], `${id} (any program) has an icon`);
  assert.deepEqual(Object.keys(BADGE_ICON).sort(), allIds().sort(), 'no icon for a badge that does not exist');
});

test('unknown icons render nothing', () => {
  assert.equal(icon('nope'), '');
  assert.equal(icon(undefined), '');
  assert.equal(icon('constructor'), '', 'no prototype keys');
});

test('every badge icon is a name icon() knows, and no two badges share one', () => {
  const vals = Object.values(BADGE_ICON);
  for (const v of vals) assert.ok(ICON_NAMES.includes(v), v);
  assert.equal(new Set(vals).size, vals.length, 'each badge has its own icon');
  assert.ok(ICON_NAMES.includes('rank'), 'rank awards have an icon too');
  assert.ok(!vals.includes('rank'), 'the rank icon is not a badge icon');
});

test('icon() wraps the drawing in the shared stroke attributes and takes a size', () => {
  const svg = icon('rank', 40);
  assert.match(svg, /^<svg class="icon" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">/);
  assert.match(icon('rank'), /width="24" height="24"/);
  assert.match(svg, /<\/svg>$/);
});

// Element names, balanced tags, numbers on the 24px grid.
const ALLOWED = new Set(['svg', 'path', 'line', 'circle', 'polyline', 'rect']);
function wellFormed(svg) {
  const stack = [];
  for (const m of svg.matchAll(/<(\/?)([a-z]+)([^>]*?)(\/?)>/g)) {
    const [, close, name, , self] = m;
    assert.ok(ALLOWED.has(name), `element <${name}>`);
    if (close) assert.equal(stack.pop(), name, `</${name}> closes the wrong tag`);
    else if (!self) stack.push(name);
  }
  assert.equal(stack.length, 0, `unclosed ${stack.join(',')}`);
  assert.equal(svg.replace(/<[^>]*>/g, '').trim(), '', 'no text content');
}
// Absolute coordinates of a path (M/L/H/V/C/S/Q/A with absolute or relative commands), tracked pen position.
function pathPoints(d) {
  const toks = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g);
  const pts = [];
  let x = 0; let y = 0; let sx = 0; let sy = 0; let cmd = ''; let i = 0;
  const n = () => Number(toks[i++]);
  const ARGS = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase(); const c = cmd.toLowerCase();
    assert.ok(c in ARGS, `path command ${cmd}`);
    if (c === 'z') { x = sx; y = sy; continue; }
    const a = Array.from({ length: ARGS[c] }, n);
    const P2 = (px, py) => [rel ? x + px : px, rel ? y + py : py];
    if (c === 'h') { x = rel ? x + a[0] : a[0]; } else if (c === 'v') { y = rel ? y + a[0] : a[0]; } else {
      if (c !== 'a') { // an arc's other numbers are radii, rotation and flags
        for (let k = 0; k + 1 < a.length; k += 2) pts.push(P2(a[k], a[k + 1]));
      }
      [x, y] = P2(a[a.length - 2], a[a.length - 1]);
    }
    pts.push([x, y]);
    if (c === 'm') { sx = x; sy = y; cmd = rel ? 'l' : 'L'; }
  }
  return pts;
}
const inGrid = ([px, py], name) => assert.ok(px >= 0 && px <= 24 && py >= 0 && py <= 24, `${name}: ${px},${py} outside 0-24`);

test('each icon is well-formed SVG with only path/line/circle/polyline/rect, inside the 24px grid', () => {
  assert.ok(ICON_NAMES.length >= 15);
  for (const name of ICON_NAMES) {
    const svg = icon(name);
    wellFormed(svg);
    const inner = svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'));
    assert.ok(inner.length > 0, `${name} draws something`);
    for (const m of inner.matchAll(/\b(x1|x2|y1|y2|cx|cy|x|y|width|height)="([^"]+)"/g)) inGrid(m[1].startsWith('x') || m[1] === 'cx' || m[1] === 'width' ? [Number(m[2]), 0] : [0, Number(m[2])], name);
    for (const m of inner.matchAll(/\bpoints="([^"]+)"/g)) {
      const nums = m[1].trim().split(/[\s,]+/).map(Number);
      for (let k = 0; k < nums.length; k += 2) inGrid([nums[k], nums[k + 1]], name);
    }
    for (const m of inner.matchAll(/\bd="([^"]+)"/g)) for (const pt of pathPoints(m[1])) inGrid(pt, name);
  }
});

test('the tree mark: three polygons, shared by the header and the ornament', () => {
  assert.deepEqual(TREE_PATHS, ['16,3 23,12 9,12', '16,9 26,21 6,21', '16,16 29,29 3,29']);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const header = html.slice(html.indexOf('<svg class="tree"'), html.indexOf('</svg>', html.indexOf('<svg class="tree"')));
  assert.match(header, /viewBox="0 0 32 32"/);
  assert.match(header, /aria-hidden="true"/);
  assert.match(header, /fill="currentColor"/);
  assert.match(header, /skewX\(-10\)/);
  for (const pts of TREE_PATHS) assert.ok(header.includes(`points="${pts}"`), `header has ${pts}`);
  const orn = readFileSync(new URL('../assets/ornament.svg', import.meta.url), 'utf8');
  for (const pts of TREE_PATHS) assert.ok(orn.includes(`points="${pts}"`), `ornament has ${pts}`);
  // The favicon is the same mark: its polygons are URL-encoded in the data URI.
  const fav = decodeURIComponent(html.match(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/)[1]);
  for (const pts of TREE_PATHS) assert.ok(fav.includes(`points='${pts}'`), `favicon has ${pts}`);
  assert.doesNotMatch(html, /<i class="tree"/, 'the clip-path tree is gone');
});

test('the ornament uses palette colours only, on a transparent background', () => {
  const orn = readFileSync(new URL('../assets/ornament.svg', import.meta.url), 'utf8');
  const tokens = readFileSync(new URL('../css/tokens.css', import.meta.url), 'utf8');
  const palette = new Set([...tokens.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toLowerCase()));
  const used = [...orn.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0].toLowerCase());
  assert.ok(used.length >= 3);
  for (const c of used) assert.ok(palette.has(c), `${c} is not a token colour`);
  assert.match(orn, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(orn, /<rect[^>]*width="100%"/, 'no background fill');
});

test('the phone tab bar draws the nav icons, in step with icons.js', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const inner = (svg) => svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'));
  for (const [tab, name] of Object.entries(NAV_ICON)) {
    const link = html.match(new RegExp(`<a href="#${tab}" data-nav="${tab}">([\\s\\S]*?)</a>`));
    assert.ok(link, `nav link for ${tab}`);
    assert.match(link[1], /^<svg class="icon nav-icon"[^>]*aria-hidden="true"/, `${tab} icon is decorative`);
    assert.ok(link[1].includes(inner(icon(name))), `${tab} draws ${name}`);
    assert.match(link[1], /<span>[A-Z][a-z]+<\/span>$/, `${tab} keeps its text label`);
  }
});
