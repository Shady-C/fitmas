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

// Every declaration inside every rule, as { selector, prop, value }. Nested @media rules count too.
function ruleDecls() {
  const out = [];
  for (const m of allCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const d of m[2].split(';')) {
      const k = d.match(/^\s*([a-z-]+)\s*:\s*([\s\S]*)$/);
      if (k) out.push({ selector: m[1].trim(), prop: k[1], value: k[2].replace(/!important/, '').trim() });
    }
  }
  return out;
}
const decls = ruleDecls();

test('radii come from three tokens', () => {
  const ok = /^(var\(--radius(-chip|-card)?\)|50%|0|inherit)( (var\(--radius(-chip|-card)?\)|0))*$/;
  const radii = decls.filter((d) => /^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/.test(d.prop));
  assert.ok(radii.length > 0);
  for (const d of radii) assert.match(d.value, ok, `${d.selector}: ${d.prop}: ${d.value}`);
});
test('border widths come from tokens', () => {
  // Any border*/outline* declaration, whatever the shorthand order: no literal width anywhere in it.
  const literal = /(^|[\s,(])(\d*\.?\d+(px|rem|em|pt|vh|vw)|thin|medium|thick)(?![\w-])/;
  const hits = decls.filter((d) => /^(border|outline)(-[a-z-]+)?$/.test(d.prop) && !/radius|style|color|image|collapse|spacing|offset/.test(d.prop) && literal.test(d.value));
  assert.deepEqual(hits.map((d) => `${d.selector}: ${d.prop}: ${d.value}`), []);
});
// Spec 4.2: Start, today's door, the player card, the ticket stamp, plus the pagehead rule and the
// current-tab marker (plan, Task 4). Focus rings have their own width token (--focus-w).
test('strong borders are rare', () => {
  const n = count(/var\(--bw-strong\)/g);
  assert.ok(n >= 1 && n <= 8, `${n} uses`);
  const owners = /^(\.btn-start|\.door-tile\.is-today|\.player|\.stamp|\.pagehead|nav a)$/;
  for (const r of rulesMatching(/var\(--bw-strong\)/)) {
    for (const sel of r.selector.split(',').map((x) => x.trim())) assert.match(sel, owners, `--bw-strong on ${sel}`);
  }
});
test('dashed and dotted lines are rare and only where meant', () => {
  assert.ok(count(/\b(dashed|dotted)\b/g) <= 6, `${count(/\b(dashed|dotted)\b/g)} uses`);
  // Missed door, missed key, locked badge, paused player.
  const owners = /^(\.door-tile\.is-missed|\.key\.is-missed|\.badge|\.player\.is-paused)$/;
  for (const r of rulesMatching(/\b(dashed|dotted)\b/)) {
    for (const sel of r.selector.split(',').map((x) => x.trim())) assert.match(sel, owners, `dashed on ${sel}`);
  }
});
test('the stripe belongs to the coach', () => {
  const stripes = decls.filter((d) => /^border-(left|right|inline-start|inline-end)(-width)?$/.test(d.prop) && /var\(--(stripe|bw-strong)\)/.test(d.value));
  assert.deepEqual(stripes.map((d) => d.selector), ['.coach']);
  assert.ok(decls.every((d) => !/^border-(left|right|inline-start|inline-end)/.test(d.prop) || !/\b6px\b/.test(d.value)));
});
test('spacing uses the scale', () => assert.ok(count(/var\(--space-/g) >= 60, `${count(/var\(--space-/g)} uses`));
test('no bare length in padding, margin or gap', () => {
  // Genuine optical exceptions, by selector: em-relative nudges that follow the glyph size, a
  // negative pull for the "next door" arrow, and the visually-hidden clip technique.
  const optical = new Set(['code', '.sr-only', '.hero .count', 'a.nextdoor::after', '.bignum small', '.pl-side.is-flash', '.timer']);
  const bad = [];
  for (const d of decls) {
    if (!/^(padding|margin)(-[a-z-]+)?$|^(row-|column-)?gap$/.test(d.prop) || optical.has(d.selector)) continue;
    let v = d.value;
    for (let i = 0; i < 4; i++) v = v.replace(/(clamp|calc|max|min|env|var)\([^()]*\)/g, '');
    if (/\d(\.\d+)?(rem|px|em)/.test(v)) bad.push(`${d.selector}: ${d.prop}: ${d.value}`);
  }
  assert.deepEqual(bad, []);
});

// ---------- Task 5 review: no literal colours outside tokens.css ----------

const NAMED = 'aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blanchedalmond|blue|blueviolet|brown|burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|crimson|cyan|darkblue|darkcyan|darkgoldenrod|darkgray|darkgreen|darkgrey|darkkhaki|darkmagenta|darkolivegreen|darkorange|darkorchid|darkred|darksalmon|darkseagreen|darkslateblue|darkslategray|darkturquoise|darkviolet|deeppink|deepskyblue|dimgray|dimgrey|dodgerblue|firebrick|floralwhite|forestgreen|fuchsia|gainsboro|ghostwhite|gold|goldenrod|gray|green|greenyellow|grey|honeydew|hotpink|indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|lightblue|lightcoral|lightcyan|lightgoldenrodyellow|lightgray|lightgreen|lightgrey|lightpink|lightsalmon|lightseagreen|lightskyblue|lightslategray|lightslategrey|lightsteelblue|lightyellow|lime|limegreen|linen|magenta|maroon|mediumaquamarine|mediumblue|mediumorchid|mediumpurple|mediumseagreen|mediumslateblue|mediumspringgreen|mediumturquoise|mediumvioletred|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|olive|olivedrab|orange|orangered|orchid|palegoldenrod|palegreen|paleturquoise|palevioletred|papayawhip|peachpuff|peru|pink|plum|powderblue|purple|rebeccapurple|red|rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen|seashell|sienna|silver|skyblue|slateblue|slategray|slategrey|snow|springgreen|steelblue|tan|teal|thistle|tomato|turquoise|violet|wheat|white|whitesmoke|yellow|yellowgreen';
test('no literal colours in ui.css or styles.css (tokens live in tokens.css)', () => {
  const bad = [];
  for (const file of ['css/ui.css', 'css/styles.css']) {
    for (const m of read(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const d of m[2].split(';')) {
        const k = d.match(/^\s*([a-z-]+)\s*:\s*([\s\S]*)$/);
        if (!k) continue;
        const [, prop, rawValue] = k;
        let v = rawValue.replace(/url\([^)]*\)/g, '').replace(/"[^"]*"|'[^']*'/g, '');
        if (/^(-webkit-)?mask(-image)?$/.test(prop)) v = v.replace(/#0{3,4}\b|#000\b/g, '');
        if (/^--/.test(prop)) continue;
        const hits = [...v.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/g)].map((x) => x[0]);
        // Named colours only count in colour-bearing properties, so `font-style:normal` etc. are never scanned.
        if (/(^|-)(color|background|border|outline|fill|stroke|shadow)($|-)|^(background|border|outline|box-shadow|text-shadow|filter|accent-color|caret-color)$/.test(prop)) {
          hits.push(...(v.match(new RegExp(`(?<![\\w-])(?:${NAMED})(?![\\w-])`, 'gi')) || []));
        }
        if (hits.length) bad.push(`${file}: ${m[1].trim()} { ${prop}: ${hits.join(', ')} }`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

// ---------- Task 10 review: every :hover sits inside (hover:hover) and (pointer:fine) ----------

// Selectors of every rule containing `:hover`, with the at-rule preludes it is nested in. A small
// brace-depth scanner: each `{` opens either a rule (prelude is a selector) or an at-rule (starts with @).
export function ungatedHovers(css) {
  const out = [];
  const stack = [];
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === '{') {
      stack.push(css.slice(start, i).trim());
      start = i + 1;
    } else if (ch === '}' || ch === ';') {
      if (ch === '}') stack.pop();
      start = i + 1;
    }
    if (ch === '{') {
      const sel = stack[stack.length - 1];
      if (!sel.startsWith('@') && /:hover/.test(sel)) {
        const gated = stack.some((s) => /^@media\b/.test(s) && /\(\s*hover\s*:\s*hover\s*\)/.test(s) && /\(\s*pointer\s*:\s*fine\s*\)/.test(s));
        if (!gated) out.push(sel);
      }
    }
  }
  return out;
}

test('the scanner finds a planted ungated :hover and accepts gated ones, nested or not', () => {
  assert.deepEqual(ungatedHovers('.a{color:red}.b:hover{color:blue}'), ['.b:hover']);
  assert.deepEqual(ungatedHovers('@media (prefers-reduced-motion:no-preference){.c:hover{x:y}}'), ['.c:hover']);
  assert.deepEqual(ungatedHovers('@media (hover:hover) and (pointer:fine){.d:hover{x:y}}'), []);
  assert.deepEqual(ungatedHovers('@media (prefers-reduced-motion:no-preference){@media (hover:hover) and (pointer:fine){.e:hover{x:y}}}'), []);
});

test('every :hover rule is gated by (hover:hover) and (pointer:fine)', () => {
  const bad = [];
  for (const file of CSS) for (const sel of ungatedHovers(read(file))) bad.push(`${file}: ${sel}`);
  assert.deepEqual(bad, []);
});

// Box shadows: no elevation anywhere. The only three declarations are the two segment-flash insets (a still
// colour frame, not depth) and the focus ring on the clip's controls (a pine halo so the cream ring reads on footage).
const SHADOW_OK = {
  'css/styles.css': ['.is-work .pl-flash', '.is-rest .pl-flash', '.player .pl-clip :focus-visible'],
};
export function shadowSelectors(css) {
  const out = [];
  for (const m of strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/(^|[;\s])box-shadow\s*:/.test(m[2])) out.push(m[1].trim());
  }
  return out;
}

test('the shadow scanner flags a planted box-shadow, in a rule or inside a media query', () => {
  assert.deepEqual(shadowSelectors('.a{color:red}.card{box-shadow:0 2px 4px #000}'), ['.card']);
  assert.deepEqual(shadowSelectors('@media (min-width:700px){.b{border:0;box-shadow:none}}'), ['.b']);
  assert.deepEqual(shadowSelectors('.c{color:red} /* .d{box-shadow:0 0 1px} */'), []);
});

test('box-shadow appears only on the allow-listed selectors', () => {
  const found = {};
  for (const file of CSS) found[file] = shadowSelectors(readFileSync(file, 'utf8')).filter(Boolean);
  for (const file of CSS) assert.deepEqual(found[file], SHADOW_OK[file] || [], `${file}: unexpected box-shadow`);
});
