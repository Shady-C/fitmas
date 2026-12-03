// Shared UI templates (js/views-ui.js): pure strings, every text argument escaped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chip, initials, avatar, lrow, status, sheet } from '../js/views-ui.js';

test('initials', () => {
  assert.equal(initials('Sam Lee'), 'SL'); assert.equal(initials('coach'), 'C');
  assert.equal(initials('  '), '?'); assert.equal(initials('Ana María de la Cruz'), 'AC');
  assert.equal(initials('😀 Smith'), '😀S');
  assert.equal(initials('sam lee'), 'SL');
  assert.equal(initials(undefined), '?');
});
test('initials skip punctuation and zero-width characters, keep graphemes whole', () => {
  assert.equal(initials('(Sam) Lee'), 'SL'); assert.equal(initials('"Bob"'), 'B'); assert.equal(initials('<b>'), 'B');
  assert.equal(initials('\u200b'), '?'); assert.equal(initials('\u200b \u200b'), '?');
  assert.equal(initials('ßen ßo'), 'ßß');
  const lig = initials('ﬁona ﬂynn');
  assert.notEqual(lig, 'FIFL'); assert.equal([...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(lig)].length, 2);
  assert.equal(initials('van der Berg'), 'VB'); assert.equal(initials("O'Neil"), 'O');
  const fam = '👨‍👩‍👧'; assert.equal(initials(`${fam} Kid`), `${fam}K`);
  const flag = '🇳🇿'; assert.equal(initials(`${flag} Kiwi`), `${flag}K`);
});
test('initials works by code point when Intl.Segmenter is missing', () => {
  const seg = Intl.Segmenter;
  Intl.Segmenter = undefined;
  try {
    assert.equal(initials('😀 Smith'), '😀S');
    assert.equal(initials('Sam Lee'), 'SL');
  } finally { Intl.Segmenter = seg; }
});
test('every helper escapes its text', () => {
  const x = '<b>"x"&';
  for (const html of [chip(x), avatar(x), status(x), lrow({ title: x, meta: x }), sheet({ kicker: x, title: x, titleId: 't', bodyHtml: '', closeAttr: 'data-x' })]) assert.doesNotMatch(html, /<b>"x"/);
});
test('chip kinds', () => {
  assert.equal(chip('Light', 'lime'), '<span class="chip chip-lime">Light</span>');
  assert.equal(chip('Next up'), '<span class="chip">Next up</span>');
  assert.match(chip('x', 'line'), /chip chip-line/);
  assert.match(chip('x', 'solid'), /chip chip-solid/);
});
test('avatar and status', () => {
  assert.equal(avatar('Sam Lee'), '<span class="avatar" aria-hidden="true">SL</span>');
  assert.equal(avatar('Sam Lee', { pine: true }), '<span class="avatar avatar-pine" aria-hidden="true">SL</span>', 'the pine-surface variant');
  assert.equal(status('Saved'), '<p class="status is-ok">Saved</p>');
  assert.match(status('Waiting', 'wait'), /status is-wait/);
});
test('lrow keeps a 30-character title on one line and exposes it in full', () => {
  const name = 'Bartholomew Featherstonehaugh!';
  const html = lrow({ title: name, meta: '4 days' });
  assert.match(html, new RegExp(`class="lrow-title" title="${name}"`));
});
test('lrow omits empty slots; sheet has a labelled title and a close hook', () => {
  assert.doesNotMatch(lrow({ title: 'A' }), /lrow-lead|lrow-meta|lrow-end/);
  const s = sheet({ kicker: 'How to', title: 'Plank', titleId: 'howto-title', bodyHtml: '<p>x</p>', closeAttr: 'data-howto-close' });
  assert.match(s, /<h2 id="howto-title">Plank<\/h2>/); assert.match(s, /<button type="button" class="sheet-close" data-howto-close>/);
  assert.doesNotMatch(s, /sheet-foot/);
  assert.match(sheet({ kicker: 'k', title: 't', titleId: 'i', bodyHtml: '', footerHtml: '<p>f</p>', closeAttr: 'data-x' }), /<div class="sheet-foot"><p>f<\/p><\/div>/);
});
test('lrow escapes cls; only *Html slots and closeAttr are trusted', () => {
  const h = lrow({ title: 'A', cls: '"><img src=x onerror=alert(1)>' });
  assert.doesNotMatch(h, /<img/); assert.match(h, /^<li class="lrow &quot;&gt;&lt;img/);
});
test('lrow wrap option adds lrow-wrap, default does not', () => {
  assert.match(lrow({ title: 'A', wrap: true }), /^<li class="lrow lrow-wrap">/);
  assert.match(lrow({ title: 'A', wrap: true, cls: 'x' }), /^<li class="lrow lrow-wrap x">/);
  assert.doesNotMatch(lrow({ title: 'A' }), /lrow-wrap/);
});
test('late history rows carry is-late and the chip is a pine wash, not an error colour', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../js/views.js', import.meta.url), 'utf8');
  assert.match(src, /cls: `is-\$\{r\.late \? 'late' : 'done'\}`/);
  const css = (await import('node:fs')).readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.lrow\.is-late \.chip\{[^}]*background:var\(--pine-tint\);color:var\(--pine\)/);
  assert.doesNotMatch(css, /\.lrow\.is-late \.chip\{[^}]*cranberry/);
});
test('sheet defaults the body and refuses a missing close hook or title id', () => {
  assert.match(sheet({ title: 't', titleId: 'i', closeAttr: 'data-x' }), /<div class="sheet-body"><\/div>/);
  assert.throws(() => sheet({ title: 't', titleId: 'i', bodyHtml: '' }), /closeAttr/);
  assert.throws(() => sheet({ title: 't', closeAttr: 'data-x' }), /titleId/);
});
test('lrow with a link makes the title the link, trusted slots stay raw', () => {
  const h = lrow({ leadHtml: '<b>01</b>', title: 'Tue 1 Dec', href: '#day/1', endHtml: chip('Late', 'line'), cls: 'x', noteHtml: '<p>n</p>' });
  assert.match(h, /^<li class="lrow x">/);
  assert.match(h, /<b class="lrow-title" title="Tue 1 Dec"><a href="#day\/1">Tue 1 Dec<\/a><\/b>/);
  assert.match(h, /<span class="lrow-lead"><b>01<\/b><\/span>/);
  assert.match(h, /<div class="lrow-note"><p>n<\/p><\/div><\/li>$/);
});

test('status has a neutral kind without a dot meaning; unknown kinds fall back to ok', () => {
  assert.equal(status('Streak 4 · Best 4', 'plain'), '<p class="status is-plain">Streak 4 · Best 4</p>');
  assert.equal(status('x', 'nope'), '<p class="status is-ok">x</p>');
});
