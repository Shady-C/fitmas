// Shared UI pieces as pure string templates (chip, avatar, list row, status line, sheet).
// Every text argument is escaped; arguments ending in `Html` (and `closeAttr`) are trusted markup.
// No DOM access, so they render in Node. Styles live in css/ui.css.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const pick = (kind, allowed, dflt) => (allowed.includes(kind) ? kind : dflt);

// Caps micro label. kind: 'solid' (pine on cream), 'lime', 'line' (outline in the text colour) or '' (cream).
export function chip(text, kind = '') {
  const k = pick(kind, ['solid', 'lime', 'line'], '');
  return `<span class="chip${k ? ` chip-${k}` : ''}">${esc(text)}</span>`;
}

// First grapheme of a string: whole emoji and combined letters stay in one piece.
const segmenter = () => (typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null);
function firstChar(word) {
  const seg = segmenter();
  if (seg) { for (const s of seg.segment(word)) return s.segment; return ''; }
  return String.fromCodePoint(word.codePointAt(0)); // fallback: one code point
}

// One or two capitals from the first and last word; '?' when there is no name.
export function initials(name) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const pickWords = words.length === 1 ? [words[0]] : [words[0], words[words.length - 1]];
  return pickWords.map((w) => firstChar(w).toUpperCase()).join('');
}

export const avatar = (name) => `<span class="avatar" aria-hidden="true">${esc(initials(name))}</span>`;

// List row. With `href` the title is the link and its ::after stretches over the whole row.
// `noteHtml` is a full-width line under the row.
export function lrow({ leadHtml = '', title, meta = '', endHtml = '', cls = '', href = '', noteHtml = '' }) {
  const t = esc(title);
  const text = href ? `<a href="${esc(href)}">${t}</a>` : t;
  return `<li class="lrow${cls ? ` ${cls}` : ''}">`
    + (leadHtml ? `<span class="lrow-lead">${leadHtml}</span>` : '')
    + `<span class="lrow-main"><b class="lrow-title" title="${t}">${text}</b>${meta ? `<span class="lrow-meta">${esc(meta)}</span>` : ''}</span>`
    + (endHtml ? `<span class="lrow-end">${endHtml}</span>` : '')
    + (noteHtml ? `<div class="lrow-note">${noteHtml}</div>` : '')
    + '</li>';
}

// One line: dot + small text. kind: 'ok' | 'wait' | 'off'.
export const status = (text, kind = 'ok') => `<p class="status is-${pick(kind, ['ok', 'wait', 'off'], 'ok')}">${esc(text)}</p>`;

// Contents of a `<dialog class="sheet"><div class="sheet-inner">…</div></dialog>`.
export function sheet({ kicker, title, titleId, bodyHtml, footerHtml = '', closeAttr, closeLabel = 'Close' }) {
  return `<div class="sheet-bar"><div>${kicker ? `<p class="kicker">${esc(kicker)}</p>` : ''}<h2 id="${esc(titleId)}">${esc(title)}</h2></div>`
    + `<button type="button" class="sheet-close" ${closeAttr}>${esc(closeLabel)}</button></div>`
    + `<div class="sheet-body">${bodyHtml}</div>`
    + (footerHtml ? `<div class="sheet-foot">${footerHtml}</div>` : '');
}
