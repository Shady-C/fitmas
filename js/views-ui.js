// Shared UI pieces as pure string templates (chip, avatar, list row, status line, sheet).
// Every text argument is escaped (title, meta, href, cls, kicker, closeLabel, ...). The ONLY trusted
// arguments, inserted as raw markup, are those ending in `Html` (leadHtml, endHtml, noteHtml, bodyHtml,
// footerHtml) and `closeAttr`. Callers must never pass user text to those.
// No DOM access, so they render in Node. Styles live in css/ui.css.
// On pine surfaces: avatar(name, { pine: true }) is the pine variant (.avatar-pine), and a status line
// inside .card-pine or .dark turns cream with a lime "done" dot. Both are for Crew; no screen renders
// an avatar yet.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const pick = (kind, allowed, dflt) => (allowed.includes(kind) ? kind : dflt);

// Caps micro label. kind: 'solid' (pine on cream), 'lime', 'line' (outline in the text colour) or '' (cream).
export function chip(text, kind = '') {
  const k = pick(kind, ['solid', 'lime', 'line'], '');
  return `<span class="chip${k ? ` chip-${k}` : ''}">${esc(text)}</span>`;
}

// Graphemes of a string: whole emoji and combined letters stay in one piece.
const segmenter = () => (typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null);
const graphemes = (word) => {
  const seg = segmenter();
  return seg ? [...seg.segment(word)].map((s) => s.segment) : Array.from(word);
};
const COUNTS = /[\p{L}\p{N}\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
// The first grapheme worth showing: skips leading punctuation and zero-width characters.
// Upper-cased only while it stays one grapheme ('ß' -> 'SS' stays 'ß', a ligature stays whole).
function firstChar(word) {
  const g = graphemes(word).find((x) => COUNTS.test(x));
  if (!g) return '';
  const up = g.toUpperCase();
  return graphemes(up).length === 1 ? up : g;
}

// One or two capitals from the first and last word; '?' when nothing qualifies.
export function initials(name) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  const pickWords = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return pickWords.map(firstChar).join('') || '?';
}

export const avatar = (name, { pine = false } = {}) => `<span class="avatar${pine ? ' avatar-pine' : ''}" aria-hidden="true">${esc(initials(name))}</span>`;

// List row. With `href` the title is the link and its ::after stretches over the whole row.
// `noteHtml` is a full-width line under the row. `wrap: true` lets the title take two lines
// (class `lrow-wrap`) instead of truncating; Crew can choose either per list. Default is one line.
export function lrow({ leadHtml = '', title, meta = '', endHtml = '', cls = '', href = '', noteHtml = '', wrap = false }) {
  const t = esc(title);
  const text = href ? `<a href="${esc(href)}">${t}</a>` : t;
  return `<li class="lrow${wrap ? ' lrow-wrap' : ''}${cls ? ` ${esc(cls)}` : ''}">`
    + (leadHtml ? `<span class="lrow-lead">${leadHtml}</span>` : '')
    + `<span class="lrow-main"><b class="lrow-title" title="${t}">${text}</b>${meta ? `<span class="lrow-meta">${esc(meta)}</span>` : ''}</span>`
    + (endHtml ? `<span class="lrow-end">${endHtml}</span>` : '')
    + (noteHtml ? `<div class="lrow-note">${noteHtml}</div>` : '')
    + '</li>';
}

// One line: dot + small text. kind: 'ok' | 'wait' | 'off', or 'plain' for a neutral line with no dot
// (the dot says ok/wait/off; a line of plain numbers has none of those to say).
export const status = (text, kind = 'ok') => `<p class="status is-${pick(kind, ['ok', 'wait', 'off', 'plain'], 'ok')}">${esc(text)}</p>`;

// Contents of a `<dialog class="sheet"><div class="sheet-inner">…</div></dialog>`.
export function sheet({ kicker, title, titleId, bodyHtml = '', footerHtml = '', closeAttr, closeLabel = 'Close' }) {
  if (!closeAttr) throw new Error('sheet(): closeAttr is required (the attribute the close handler looks for)');
  if (!titleId) throw new Error('sheet(): titleId is required (the dialog is labelled by it)');
  return `<div class="sheet-bar"><div>${kicker ? `<p class="kicker">${esc(kicker)}</p>` : ''}<h2 id="${esc(titleId)}">${esc(title)}</h2></div>`
    + `<button type="button" class="sheet-close" ${closeAttr}>${esc(closeLabel)}</button></div>`
    + `<div class="sheet-body">${bodyHtml}</div>`
    + (footerHtml ? `<div class="sheet-foot">${footerHtml}</div>` : '');
}
