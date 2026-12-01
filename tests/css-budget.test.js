// Budgets for the stylesheets: the type scale, the bundled display font and (later) borders and radii.
// The CSS is read as text; these tests guard against the system quietly drifting back to one-offs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';

// Every stylesheet the budgets scan. Later tasks append theirs (Task 5: css/ui.css).
export const CSS = ['css/tokens.css', 'css/ui.css', 'css/styles.css'];

const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const read = (f) => strip(readFileSync(f, 'utf8'));
const tokens = read('css/tokens.css');

// Every declaration of `prop` (not custom properties, not longer names such as `font-size-adjust`),
// as { file, value } with the value trimmed and `!important` dropped.
export function declarations(prop) {
  const re = new RegExp(`(?<![-\\w])${prop}\\s*:\\s*([^;}]+)`, 'g');
  const out = [];
  for (const file of CSS) {
    for (const m of read(file).matchAll(re)) out.push({ file, value: m[1].replace(/!important/, '').trim() });
  }
  return out;
}

// Split on whitespace that is not inside parentheses.
function words(value) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of value) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

// The size part of every `font:` shorthand, as { file, value }. `font:inherit` and friends have none.
export function fontShorthandSizes() {
  const KEYWORD = /^(normal|italic|oblique|bold|bolder|lighter|small-caps|\d{3})$/;
  const out = [];
  for (const d of declarations('font')) {
    if (/^(inherit|initial|unset|revert)$/.test(d.value)) continue;
    const size = words(d.value).find((w) => !KEYWORD.test(w));
    if (size) out.push({ file: d.file, value: size.split('/')[0] });
  }
  return out;
}

test('display font is bundled and Impact is gone', () => {
  assert.doesNotMatch(tokens, /Impact|Haettenschweiler/);
  assert.equal((tokens.match(/@font-face/g) || []).length, 2);
  for (const f of ['barlow-condensed-800-italic.woff2', 'barlow-condensed-700.woff2']) assert.ok(statSync(`assets/fonts/${f}`).size < 30000);
});

test('font sizes come from the scale', () => {
  // Only a bare token counts as "from the scale"; a value that merely contains one is a one-off.
  const raw = [...declarations('font-size'), ...fontShorthandSizes()].filter((d) => !/^var\(--t-[a-z0-9]+\)$/.test(d.value));
  // The allowed one-offs (9): .pagehead h1, .ticket .number, .pl-name, .timer (twice: a vh fallback,
  // then a cqi cap) are fluid clamps; .brand and .ticket-phase cap --t-d1 with min(); .pl-btn-t fits
  // its label with cqi; `.bignum small, .bigstats small` is a relative .5em unit.
  assert.ok(raw.length <= 9, raw.map((d) => d.value).join(' | '));
  for (const d of raw) assert.match(d.value, /clamp|min\(|cqi|\dem$/, `${d.file}: ${d.value}`);
});

test('letter-spacing uses at most three values', () => {
  assert.ok(new Set(declarations('letter-spacing').map((d) => d.value)).size <= 3);
});

// ---------- Task 4: borders, radii, spacing, dashes, stripes ----------

const allCss = CSS.map(read).join('\n');
const count = (re) => (allCss.match(re) || []).length;
// Every rule whose declarations match `re`, as { selector, body }. Rules nested in @media count too.
function rulesMatching(re) {
  const out = [];
  for (const m of allCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (re.test(m[2])) out.push({ selector: m[1].trim(), body: m[2] });
  }
  return out;
}

test('radii come from three tokens', () => {
  for (const d of declarations('border-radius')) assert.match(d.value, /^(var\(--radius(-chip|-card)?\)|50%|0|inherit)( (var\(--radius(-chip|-card)?\)|0))*$/, `${d.file}: ${d.value}`);
});
test('border widths come from tokens', () => {
  assert.doesNotMatch(allCss, /\b\d+px (solid|dashed|dotted)\b/);
});
// Spec 4.2: Start, today's door, the player card, the ticket stamp, plus the pagehead rule and the
// current-tab marker (plan, Task 4). Focus rings have their own width token (--focus-w).
test('strong borders are rare', () => {
  const n = count(/var\(--bw-strong\)/g);
  assert.ok(n >= 1 && n <= 8, `${n} uses`);
  const owners = /\.btn-start|\.door-tile\.is-today|\.player|\.stamp|\.pagehead|^nav a$/;
  for (const r of rulesMatching(/var\(--bw-strong\)/)) assert.match(r.selector, owners, `--bw-strong on ${r.selector}`);
});
test('dashed and dotted lines are rare', () => assert.ok(count(/\b(dashed|dotted)\b/g) <= 6, `${count(/\b(dashed|dotted)\b/g)} uses`));
test('the left stripe belongs to the coach', () => {
  const stripes = rulesMatching(/border-left:\s*6px|border-left:[^;]*var\(--stripe\)/);
  assert.deepEqual(stripes.map((r) => r.selector), ['.coach']);
});
test('spacing uses the scale', () => assert.ok(count(/var\(--space-/g) >= 60, `${count(/var\(--space-/g)} uses`));
