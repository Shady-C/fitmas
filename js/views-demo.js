// Exercise demo templates: the clip band in the player and the "How to" sheet.
// Pure like views.js: strings in, HTML out, no DOM access, renders in Node.
//
// demos (ctx.demos) = { get(id) -> data | null | undefined, still: bool, bad: Set<id> }
//   data      trimmed API data (js/demos.js), null = no demo, undefined = not fetched yet
//   still     reduced motion or Save-Data: no autoplay, first frame and a play button
//   bad       ids whose clip failed to play on this device (treated as no clip)

import { demoView } from './demos.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

function clipOf(demos, id) {
  if (!demos || !id || demos.bad.has(id)) return null;
  return demoView(demos.get(id)).clip;
}

// The player's clip band for `seg` (the current move at work, the next move at rest).
// key changes only when another clip (or still mode) is needed, so app.js keeps the same
// <video> across the 1 s ticks and pauses instead of rebuilding it.
export function demoBand(demos, seg, { rest = false, status = 'ready' } = {}) {
  const clip = seg && seg.kind === 'work' ? clipOf(demos, seg.demo) : null;
  if (!clip) return { html: '', key: '', has: false };
  const still = !!demos.still;
  const auto = status === 'running' && !still;
  const src = still ? `${clip.url}#t=0.1` : clip.url;
  const tag = rest ? 'Next move · loops' : 'Demo · loops';
  const html = `<figure class="pl-clip" style="--ar:${clip.ratio.toFixed(4)}">`
    + `<video class="pl-video" data-demo-clip="${esc(seg.demo)}" src="${esc(src)}" muted loop playsinline${auto ? ' autoplay' : ''}`
    + ` preload="${still ? 'metadata' : 'auto'}" disablepictureinpicture disableremoteplayback aria-hidden="true"></video>`
    + `<figcaption class="pl-clip-tag">${tag}</figcaption>`
    + (still ? `<button type="button" class="pl-clip-play" data-act="clip-play">Play<span class="sr-only"> the demo of ${esc(seg.name)}</span></button>` : '')
    + `<button type="button" class="pl-howto" data-act="howto" data-ref="${esc(seg.ref)}">How to<span class="sr-only"> do ${esc(seg.name)}</span></button>`
    + '</figure>';
  return { html, key: `${seg.demo}|${still ? 'still' : 'play'}`, has: true };
}

const list = (items, tag = 'ul') => `<${tag}>${items.map((s) => `<li>${esc(s)}</li>`).join('')}</${tag}>`;
const callout = (kind, title, body) => `<section class="howto-callout is-${kind}"><h3>${title}</h3>${body}</section>`;

// The "How to" sheet's content for a move (program entry) and its API data.
// data: object, null (no demo), or undefined (still loading).
export function howToSheet(move, data, { still = false, loading = false } = {}) {
  const close = '<div class="howto-bar"><button type="button" class="howto-close" data-howto-close>Close<span class="sr-only"> how to</span></button></div>';
  const title = `<p class="kicker howto-kicker">How to</p><h2 id="howto-title">${esc(move.name)}</h2>`;
  const cue = `<section class="howto-cue"><h3>Fitmas cue</h3><p>${esc(move.cue)}</p></section>`;
  const credit = '<p class="howto-credit">Exercise info and clips: <a href="https://exerciseapi.dev" rel="noopener" target="_blank">exerciseapi.dev</a></p>';
  if (!data) {
    const msg = loading && data === undefined ? 'Loading the demo…' : 'No demo for this move yet.';
    return `${close}<div class="howto-body">${title}${cue}<p class="howto-none" role="status">${msg}</p></div>`;
  }
  const v = demoView(data);
  const out = [];
  if (v.clip) {
    out.push(`<figure class="howto-clip" style="--ar:${v.clip.ratio.toFixed(4)}"><video src="${esc(still ? `${v.clip.url}#t=0.1` : v.clip.url)}" muted loop playsinline`
      + `${still ? ' controls preload="metadata"' : ' autoplay preload="auto"'} disablepictureinpicture aria-label="Demo clip: ${esc(data.name || move.name)}"></video></figure>`);
  }
  out.push(title);
  if (data.name && data.name.toLowerCase() !== String(move.name).toLowerCase()) out.push(`<p class="howto-shows">Demo shows: ${esc(data.name)}</p>`);
  const muscles = [...data.primaryMuscles, ...data.secondaryMuscles];
  if (muscles.length) {
    const prim = data.primaryMuscles.map(cap).join(', ');
    const sec = data.secondaryMuscles.map(cap).join(', ');
    out.push(`<p class="howto-muscles"><b>Works</b> ${esc(prim || sec)}${prim && sec ? `<span class="muted"> · also ${esc(sec)}</span>` : ''}</p>`);
  }
  if (data.overview) out.push(`<p class="howto-overview">${esc(data.overview)}</p>`);
  if (v.steps.length) out.push(`<section class="howto-steps"><h3>Steps</h3>${list(v.steps, 'ol')}</section>`);
  if (data.exerciseTips.length) out.push(callout('tip', 'Tips', list(data.exerciseTips)));
  if (data.commonMistakes.length) out.push(callout('warn', 'Common mistakes', list(data.commonMistakes)));
  if (data.safetyInfo) out.push(callout('safety', 'Safety', `<p>${esc(data.safetyInfo)}</p>`));
  if (move.demoNote) out.push(`<p class="howto-note"><b>Fitmas version</b> ${esc(move.demoNote)}</p>`);
  return `${close}<div class="howto-body">${out.join('')}${cue}${credit}</div>`;
}
