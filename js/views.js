// Fitmas screen templates. Pure: every view is (ctx) => htmlString.
// No DOM access at import time or render time, so the views can be rendered in Node.
// ctx = { program, state, plan, now, dayN, param, ui, coach(context, vars, salt) }

import { mulberry32, pick, applySwaps, exerciseById, buildPlan, daySeconds, dayConfig } from './plan.js';
import { sessionStarted } from './player.js';
import {
  dayStatus, dateOfDay, startDateOf, dayNumber, streak, ranks, totals, badges, benchmarkDeltas,
  completedDays, countWord,
} from './progress.js';
import { backupDue } from './store.js';
import { statusText, NAME_MAX, NAME_JUNK } from './cloud.js';
import { rankCrew, coachRow, canNudge, crewStats } from './crew.js';
import { esc, chip, lrow, status } from './views-ui.js';
import { demoView } from './demos.js';
import { icon, BADGE_ICON } from './icons.js';

// ---------- helpers ----------

export { esc };
export const pad2 = (n) => String(n).padStart(2, '0');
// Calendar dates ('YYYY-MM-DD') are formatted in UTC so the device's zone never shifts them;
// timestamps (completedAt, exportedAt) are shown in local time.
const names = (opts, utc = true) => new Intl.DateTimeFormat('en-US', utc ? { ...opts, timeZone: 'UTC' } : opts);
const F = {
  mon: names({ month: 'short' }), month: names({ month: 'long' }),
  wd: names({ weekday: 'short' }), weekday: names({ weekday: 'long' }), monLocal: names({ month: 'short' }, false),
};
const utcDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const yearOf = (iso) => Number(iso.slice(0, 4));

// Accepted range for a custom start date (Settings): around the program's own year.
export const dateMin = (program) => `${yearOf(program.startDate)}-01-01`;
export const dateMax = (program) => `${yearOf(program.startDate) + 4}-12-31`;
export const shortDate = (iso) => { const t = utcDate(iso); return `${F.mon.format(t)} ${t.getUTCDate()}`; };
const dayDate = (iso) => { const t = utcDate(iso); return `${F.wd.format(t)} ${F.mon.format(t)} ${t.getUTCDate()}`; };
export const longDate = (iso) => { const t = utcDate(iso); return `${F.weekday.format(t)} ${F.month.format(t)} ${t.getUTCDate()}`; };
export const clock = (sec) => `${Math.floor(sec / 60)}:${pad2(sec % 60)}`;
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const Cap = (w) => String(w).charAt(0).toUpperCase() + String(w).slice(1);
// 'days 1, 15 and 30' / 'day 1'
export const dayList = (nums) => (nums.length === 1 ? `day ${nums[0]}`
  : `days ${nums.slice(0, -1).join(', ')} and ${nums[nums.length - 1]}`);

// Local date and time a workout finished, e.g. 'Dec 8, 07:42'. Empty if unparseable.
function finishedAt(isoStamp) {
  const t = new Date(isoStamp);
  if (Number.isNaN(t.getTime())) return '';
  return `${F.monLocal.format(t)} ${t.getDate()}, ${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
}

// Local calendar date of a timestamp, e.g. 'Dec 10, 2026'. Empty if unparseable.
function stampDate(isoStamp) {
  const t = new Date(isoStamp || '');
  if (Number.isNaN(t.getTime())) return '';
  return `${F.monLocal.format(t)} ${t.getDate()}, ${t.getFullYear()}`;
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

export const total = (ctx) => ctx.program.totalDays;
export const inRange = (ctx, n) => Number.isInteger(n) && n >= 1 && n <= total(ctx);
export const clampDay = (ctx, n) => Math.min(Math.max(n, 1), total(ctx));
const startOf = (ctx) => startDateOf(ctx.program, ctx.state);
export const dateOf = (ctx, n) => dateOfDay(startOf(ctx), n);
export const statusOf = (ctx, n) => dayStatus(ctx.program, ctx.state, n, ctx.now);
const swapsFor = (state, n) => (state.days[n] ? state.days[n].swaps : (state.pendingSwaps || {})[n]) || {};
export const dayPlanFor = (ctx, n) => applySwaps(ctx.program, ctx.state.seed, ctx.plan[n - 1], swapsFor(ctx.state, n));
export const isTest = (ctx, n) => ctx.program.benchmarkDays.includes(n);
const doneCount = (ctx) => completedDays(ctx.program, ctx.state).length;
export const allDone = (ctx) => doneCount(ctx) === total(ctx);

// The last rank earned, or null. Names and counts come from the program, never from fixed text.
export function rankEarned(ctx) {
  const earned = ranks(ctx.program, ctx.state).filter((r) => r.earned);
  return earned.length ? earned[earned.length - 1].name : null;
}

// What a screen says about rank: the earned rank, or progress to the first one not earned yet
// ('Foundation 4/5'). Never 'Unranked'.
export function rankLabel(ctx) {
  const earned = rankEarned(ctx);
  if (earned) return earned;
  const all = ranks(ctx.program, ctx.state);
  const next = all.find((r) => !r.earned) || all[0];
  return next ? `${next.name} ${next.count}/${next.of}` : '';
}

// Today's meta line names what the rank part is, so it never reads like a phase name beside the
// ticket's phase: 'Rank: Foundation' once earned, '4 of 5 days to Foundation' before. Never 'Unranked'.
export function rankMeta(ctx) {
  const earned = rankEarned(ctx);
  if (earned) return `Rank: ${earned}`;
  const first = ranks(ctx.program, ctx.state)[0];
  return first ? `${first.count} of ${first.of} ${first.of === 1 ? 'day' : 'days'} to ${first.name}` : '';
}

// Work and rest in plain words, e.g. '35s work / 25s rest'. html: the seconds' "s" stays lower case
// inside caps labels.
export function intervals(work, rest, { html = false } = {}) {
  const s = html ? '<span class="unit">s</span>' : 's';
  return `${work}${s} work / ${rest}${s} rest`;
}

// ---------- context ----------

// Placeholders: {day}, {total}, {phase}, {streak} (a number) and {left} (calendar days after
// {day}, already pluralised: '1 day', '5 days'). A line that would read wrong is never picked:
// {streak} lines need a streak of at least 2, {left} lines at least one day left. Callers can
// pass streak: 0 to keep streak lines off a screen about an older day.
// {name} (nudge lines) needs vars.name.
export function makeCoach(ctx) {
  return (context, vars = {}, salt = '') => {
    const { program, state } = ctx;
    const voice = program.coach[state.settings.voice] ? state.settings.voice : program.defaultVoice;
    const day = vars.day ?? clampDay(ctx, ctx.dayN);
    const streakNow = vars.streak ?? streak(program, state, ctx.now).current;
    const leftN = Math.max(0, total(ctx) - day);
    const usable = (line) => (!line.includes('{streak}') || streakNow >= 2) && (!line.includes('{left}') || leftN >= 1)
      && (!line.includes('{name}') || !!vars.name);
    const lines = ((program.coach[voice] || {})[context] || []).filter(usable);
    if (!lines.length) return '';
    const rand = mulberry32((state.seed ^ hash(`${context}|${salt}`) ^ Math.imul(day, 2654435761)) >>> 0);
    const fill = {
      phase: ctx.plan[clampDay(ctx, day) - 1].phase,
      total: total(ctx),
      ...vars,
      day,
      streak: streakNow,
      left: plural(leftN, 'day'),
    };
    return pick(lines, rand).replace(/\{(\w+)\}/g, (m, k) => (fill[k] ?? m));
  };
}

// demos: null (feature off) or { get, still, bad } for exercise demos (see views-demo.js).
export function makeCtx({ program, state, now, param = null, plan = null, ui = {}, demos = null }) {
  const ctx = {
    program, state, now, param, ui, demos,
    plan: plan || buildPlan(program, state.seed),
    dayN: dayNumber(startDateOf(program, state), now),
  };
  ctx.coach = makeCoach(ctx);
  return ctx;
}

// ---------- shared pieces ----------

export const page = (html, cls = '') => `<section class="wrap page ${cls}">${html}</section>`;

export function coachLine(text, cls = '') {
  if (!text) return '';
  return `<figure class="coach ${cls}"><figcaption>${chip('Coach', 'solid')}</figcaption>`
    + `<blockquote><p>${esc(text)}</p></blockquote></figure>`;
}

const STATUS_LABEL = { done: 'Done', late: 'Late', missed: 'Missed', today: 'Today', locked: 'Locked' };

function tags(ctx, n) {
  const out = [];
  if (ctx.plan[n - 1].light) out.push(chip('Light day', 'lime'));
  if (isTest(ctx, n)) out.push(chip('Test day'));
  return out.length ? `<p class="tags">${out.join('')}</p>` : '';
}

function ticket(ctx, n, { stamp = '', title = 'h2', kicker = '' } = {}) {
  const dp = ctx.plan[n - 1];
  const stampHtml = stamp ? `<span class="stamp stamp-${stamp}">${STATUS_LABEL[stamp]}</span>` : '';
  return `<article class="ticket ticket-day${dp.light ? ' is-light' : ''}">${stampHtml}
    <span class="number" aria-hidden="true">${pad2(n)}</span>
    <div class="ticket-body">
      <p class="kicker">${esc(kicker || `Day ${n}/${total(ctx)} · ${shortDate(dateOf(ctx, n))}`)}</p>
      <${title} class="ticket-phase" style="--chars:${Math.max(6, ...dp.phase.split(/\s+/).map((w) => w.length))}"><span class="sr-only">Day ${n}, </span>${esc(dp.phase)}</${title}>
      <p class="intervals"><b>${dp.work}s</b> work <span aria-hidden="true">/</span><span class="sr-only">and</span> <b>${dp.rest}s</b> rest</p>
      ${tags(ctx, n)}
    </div>
  </article>`;
}

// One quiet line under the Start button. A neutral status: the dot means ok/wait/off, and none of those apply.
// Each part keeps together (no-break spaces inside it and before each dot), so a narrow phone wraps
// it only after a "· " and a line never starts with a dot.
function metaLine(ctx) {
  const c = streak(ctx.program, ctx.state, ctx.now);
  const keep = (t) => t.replace(/ /g, '\u00a0');
  return status([`Streak ${c.current}`, `Best ${c.best}`, rankMeta(ctx)].filter(Boolean).map(keep).join('\u00a0· '), 'plain');
}

function blockSeconds(ctx, dp) {
  const p = ctx.program;
  return {
    warmup: p.warmup.reduce((a, m) => a + m.seconds, 0),
    strength: p.rounds * p.patterns.length * (dp.work + dp.rest),
    hiit: p.hiitSlots * (dp.work + dp.rest),
    mobility: p.mobility.reduce((a, m) => a + m.seconds, 0),
  };
}

// With exercise demos on, the name opens the move's "How to" sheet (ref: see plan.moveByRef). A move
// with a clip carries a filled Demo label inside that same button, so the label is the control too.
function moveRow(idx, { pattern = '', name, meta = '', right = '', ref = null, demo = false }) {
  const label = ref
    ? `<button type="button" class="move-name move-howto" data-act="howto" data-ref="${esc(ref)}"><span class="move-howto-in"><span class="move-howto-t">${esc(name)}</span><span class="sr-only">: how to</span>${demo ? '<span class="chip chip-solid move-demo" aria-hidden="true">Demo</span>' : ''}</span></button>`
    : `<span class="move-name">${esc(name)}</span>`;
  return `<li class="move"><span class="move-idx" aria-hidden="true">${pad2(idx)}</span>
    <div class="move-main">${pattern ? `<span class="move-pattern">${esc(pattern)}</span>` : ''}
      ${label}${meta ? `<span class="move-meta">${esc(meta)}</span>` : ''}</div>
    ${right}</li>`;
}

// Once a real workout for day n has been started (Go pressed, saved spot exists), its swaps are
// frozen, so the saved position never points at a different exercise.
export const swapsLocked = (state, n) => !!(state.session && state.session.day === n && sessionStarted(state.session));

function swapControl(ctx, n, slot, name, mode) {
  const used = !!swapsFor(ctx.state, n)[slot];
  if (mode === 'swap') {
    if (!used && swapsLocked(ctx.state, n)) {
      return `<button type="button" class="swap" data-act="swap" data-day="${n}" data-slot="${slot}" aria-disabled="true" aria-label="${esc(name)}: swaps are locked once the workout has started">Locked</button>`;
    }
    return used
      ? `<button type="button" class="swap" data-act="swap" data-day="${n}" data-slot="${slot}" aria-disabled="true" aria-label="${esc(name)}: already swapped today">Swapped</button>`
      : `<button type="button" class="swap" data-act="swap" data-day="${n}" data-slot="${slot}" aria-label="Swap ${esc(name)} (one swap per slot)">Swap</button>`;
  }
  return used ? chip('Swapped') : '';
}

// mode: 'swap' (swap buttons), 'record' (shows which were swapped), 'plain'
function runSheet(ctx, n, mode = 'plain') {
  const p = ctx.program;
  const dp = dayPlanFor(ctx, n);
  const sec = blockSeconds(ctx, dp);
  // noteHtml is built here from numbers and fixed words only. Its parts keep together (no-break spaces),
  // so a narrow phone wraps it only after a ' · '.
  const keep = (t) => t.replace(/ (?![^<]*>)/g, '\u00a0'); // spaces in the text, not inside a tag
  const head = (title, seconds, parts) => `<header class="block-head"><h3>${title}</h3>`
    + `<span class="block-note">${parts.map(keep).join('\u00a0· ')}</span><span class="block-time">${clock(seconds)}</span></header>`;
  const pace = intervals(dp.work, dp.rest, { html: true });
  const secs = (s) => `<span class="move-secs">${clock(s)}</span>`;
  const ref = (r) => (ctx.demos ? r : null);
  // A clip is known (fetched, has a video, did not fail on this device): the row says so with a Demo chip.
  const clip = (m) => !!(ctx.demos && m && m.demo && demoView(ctx.demos.get(m.demo)).clip && !ctx.demos.bad.has(m.demo));
  let i = 0;
  const warm = p.warmup.map((m, k) => moveRow(++i, { name: m.name, right: secs(m.seconds), ref: ref(`warmup:${k}`), demo: clip(m) })).join('');
  const strength = dp.strength.map((id, k) => {
    const e = exerciseById(p, id);
    return moveRow(++i, {
      pattern: p.patterns[k].label, name: e.name, meta: e.perSide ? 'Switch sides halfway' : '',
      right: swapControl(ctx, n, `s${k}`, e.name, mode), ref: ref(`ex:${id}`), demo: clip(e),
    });
  }).join('');
  const hiit = dp.hiit.map((id, k) => {
    const e = exerciseById(p, id);
    return moveRow(++i, {
      pattern: dp.light ? 'Gentle cardio' : `Interval ${k === 0 ? 'A' : 'B'}`, name: e.name,
      meta: e.perSide ? 'Switch sides halfway' : '', right: swapControl(ctx, n, `h${k}`, e.name, mode), ref: ref(`ex:${id}`), demo: clip(e),
    });
  }).join('');
  const mob = p.mobility.map((m, k) => moveRow(++i, {
    name: m.name, meta: m.perSide ? 'Switch sides halfway' : '', right: secs(m.seconds), ref: ref(`mobility:${k}`), demo: clip(m),
  })).join('');
  const hiitRounds = p.hiitSlots / dp.hiit.length;
  const times = hiitRounds === 1 ? 'once' : hiitRounds === 2 ? 'twice' : `${hiitRounds} times`;
  const hiitParts = dp.hiit.length > 1 ? [`A then B, ${times}`] : [`${times}`];
  return `<div class="runsheet">
    <section class="block">${head('Warm-up', sec.warmup, ['No rest'])}<ol class="moves">${warm}</ol></section>
    <section class="block">${head('Strength', sec.strength, [`${p.rounds} rounds`, pace])}<ol class="moves" start="${p.warmup.length + 1}">${strength}</ol></section>
    <section class="block">${head(dp.light ? 'Gentle cardio' : 'HIIT', sec.hiit, [...hiitParts, pace])}<ol class="moves">${hiit}</ol></section>
    <section class="block">${head('Mobility', sec.mobility, ['Slow and deep'])}<ol class="moves">${mob}</ol></section>
    ${mode === 'swap' ? `<p class="runsheet-foot">${swapsLocked(ctx.state, n) ? 'Swaps are locked: this workout is already under way.' : 'One swap per slot per day. Each swap gives a fixed replacement.'}</p>` : ''}
  </div>`;
}

// The day's whole workout length, e.g. '20:00'.
const workoutClock = (ctx, n) => clock(daySeconds(ctx.program, n).total);

function startButton(ctx, n, label = 'Start workout') {
  const s = ctx.state.session;
  const resume = s && s.day === n && !s.practice;
  const ask = ctx.ui && ctx.ui.replaceAsk;
  const confirm = ask && ask.day === n && s && s.day === ask.other
    ? `<div class="confirm" role="alert"><p><b>Day ${ask.other} is in progress.</b> Starting Day ${n} drops Day ${ask.other}'s saved spot.</p>
       <div class="controls"><button type="button" class="btn danger" data-act="start-replace" data-day="${n}">Start Day ${n}</button>
       <button type="button" class="btn outline" data-act="start-cancel">Keep Day ${ask.other}</button></div></div>` : '';
  return `<button type="button" class="btn lime btn-start" data-act="start" data-day="${n}">
    <span>${resume ? 'Resume workout' : esc(label)}</span><span class="btn-start-time" aria-hidden="true">${workoutClock(ctx, n)}</span></button>${confirm}`;
}

// One status line for a finished day: how it was done, when, and how many swaps.
function resultLine(ctx, n) {
  const r = ctx.state.days[n];
  if (!r) return '';
  const swapped = Object.keys(r.swaps || {}).length;
  const when = finishedAt(r.completedAt);
  return status([r.late ? 'Made up late' : 'On time', when ? `Finished ${when}` : '', swapped ? plural(swapped, 'swap') : 'No swaps'].filter(Boolean).join(' · '), 'ok');
}

// brief: only what the one-line result does not carry (notes and test results).
function resultFacts(ctx, n, { brief = false } = {}) {
  const r = ctx.state.days[n];
  if (!r) return '';
  const swapped = Object.keys(r.swaps || {}).length;
  const when = finishedAt(r.completedAt);
  const bench = ctx.state.benchmarks[n];
  const benchRows = bench ? ctx.program.benchmarks.filter((b) => typeof bench[b.id] === 'number')
    .map((b) => `<div><dt>${esc(b.name)}</dt><dd>${bench[b.id]} ${esc(b.unit)}</dd></div>`).join('') : '';
  if (brief && !r.notes && !benchRows) return '';
  return `<dl class="facts">
    ${brief ? '' : `<div><dt>Status</dt><dd>${r.late ? 'Made up late' : 'On time'}</dd></div>
    ${when ? `<div><dt>Finished</dt><dd>${when}</dd></div>` : ''}
    <div><dt>Swaps</dt><dd>${swapped ? plural(swapped, 'swap') : 'None'}</dd></div>`}
    ${r.notes ? `<div class="facts-wide"><dt>Notes</dt><dd>${esc(r.notes)}</dd></div>` : ''}
    ${benchRows}
  </dl>`;
}

// Quiet reminder on Today and Progress once there is progress worth keeping (store.backupDue): the reason, then two actions.
function backupNote(ctx) {
  if (!backupDue(ctx.state, ctx.now)) return '';
  const n = Object.keys(ctx.state.days).length;
  return `<div class="card card-note card-note-row backup-note" role="note"><p>${plural(n, 'workout')} ${n === 1 ? 'lives' : 'live'} only in this browser.</p>
    <span class="note-actions"><button type="button" class="note-link" data-act="export">Export</button>
    <button type="button" class="note-link" data-act="backup-snooze">Not now</button></span></div>`;
}

// ---------- crew (Today, signed in; ui.crew = { rows, nudgedToday, nudges } | null while loading) ----------

const graphemes = (s) => {
  try { return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].map((g) => g.segment); } catch { return Array.from(s); }
};
// Display names are trimmed and capped (the server caps too; never trust it for layout).
export function crewName(name) {
  const g = graphemes(String(name ?? '').replace(NAME_JUNK, '').trim());
  if (!g.length) return DEFAULT_NAME;
  return g.length > NAME_MAX ? `${g.slice(0, NAME_MAX).join('').trim()}…` : g.join('');
}
const initials = (name) => String(name ?? '').replace(NAME_JUNK, '').trim().split(/\s+/).filter(Boolean).slice(0, 2)
  .map((w) => graphemes(w)[0]).join('').toUpperCase() || '?';

function crewStatus(ctx, r) {
  if (r.is_coach) return ['done', '✓ always'];
  if (r.finished) return ['done', `Finished ✓ ${r.total_days || total(ctx)}/${r.total_days || total(ctx)}`];
  if (r.today_status === 'done') {
    const t = new Date(r.today_at || '');
    return ['done', Number.isNaN(t.getTime()) ? '✓ done' : `✓ ${t.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`];
  }
  if (r.today_status === 'in_progress') return ['going', 'in progress'];
  if (r.today_status === 'not_yet') return ['open', 'not yet'];
  return ['open', "hasn't started"];
}

function crewSheet(ctx, r, nudged) {
  const name = esc(crewName(r.display_name));
  const total_ = r.total_days || total(ctx);
  const armed = ctx.ui.crewRemoveArmed === r.user_id;
  const id = esc(r.user_id);
  const nudge = canNudge(r, nudged)
    ? `<button type="button" class="btn" data-act="crew-nudge" data-user="${id}">Send a nudge</button>` : '';
  const remove = armed
    ? `<div class="confirm" role="alert"><p><b>Remove ${name}?</b> You leave each other's boards. An invite link adds you back.</p>
      <div class="controls"><button type="button" class="btn danger" data-act="crew-remove-confirm" data-user="${id}">Remove friend</button>
      <button type="button" class="btn outline" data-act="crew-remove-cancel" data-user="${id}">Keep friend</button></div></div>`
    : `<button type="button" class="btn outline" data-act="crew-remove-arm" data-user="${id}">Remove friend</button>`;
  return `<div class="crew-sheet" id="crew-sheet" role="group" aria-label="${name}">
    <dl class="crew-facts"><div><dt>Streak</dt><dd>${Number(r.current_streak) || 0}</dd></div><div><dt>Best</dt><dd>${Number(r.best_streak) || 0}</dd></div><div><dt>Lifetime best</dt><dd>${Number(r.lifetime_best) || 0}</dd></div><div><dt>Days done</dt><dd>${Number(r.days_done) || 0}/${total_}</dd></div></dl>
    ${nudge || armed ? '' : nudged.has(r.user_id) ? '<p class="fine">Nudged today.</p>' : ''}
    <div class="controls">${nudge}${armed ? '' : remove}</div>${armed ? remove : ''}</div>`;
}

function crewItem(ctx, r, nudged) {
  const name = r.is_self ? 'You' : crewName(r.display_name);
  const [kind, text] = crewStatus(ctx, r);
  const rank = r.medal
    ? `<span class="crew-rank is-${r.medal}"><span class="sr-only">Rank ${r.rank}, ${r.medal} medal: </span><span aria-hidden="true">${r.rank}</span></span>`
    : `<span class="crew-rank"><span class="sr-only">Rank ${r.rank}: </span><span aria-hidden="true">${r.rank}</span></span>`;
  const n = Number(r.current_streak) || 0;
  const inner = `${rank}<span class="crew-avatar${r.is_self ? ' is-self' : r.is_coach ? ' is-coach' : ''}" aria-hidden="true">${esc(initials(r.display_name))}</span>
    <span class="crew-who"><span class="crew-name"><bdi>${esc(name)}</bdi></span><span class="crew-status is-${kind}">${esc(text)}</span></span>
    <span class="crew-streak"><b>${n}</b><small>${n === 1 ? 'day' : 'days'}<span class="sr-only"> streak</span></small></span>`;
  if (r.is_self || r.is_coach || !r.user_id) return `<li class="crew-item${r.is_self ? ' is-self' : ''}"><div class="crew-row">${inner}</div></li>`;
  const open = ctx.ui.crewOpen === r.user_id;
  return `<li class="crew-item${open ? ' is-open' : ''}"><button type="button" class="crew-row" data-act="crew-open" data-user="${esc(r.user_id)}" aria-expanded="${open}"${open ? ' aria-controls="crew-sheet"' : ''}>${inner}</button>
    ${open ? crewSheet(ctx, r, nudged) : ''}</li>`;
}

const SELF_KEYS = ['current_streak', 'best_streak', 'lifetime_best', 'days_done', 'total_days', 'finished', 'today_status', 'today_at'];

export function crewCard(ctx) {
  const c = ctx.ui.cloud;
  if (!c || c.mode === 'owner-mismatch') return '';
  if (!c.user) return c.ready ? '<p class="crew-line"><a href="#settings">Train with friends: sign in and share your link.</a></p>' : '';
  const crew = ctx.ui.crew;
  const head = '<h2 class="crew-title" id="crew-h" tabindex="-1">Crew</h2>';
  if (!crew || !Array.isArray(crew.rows)) {
    return `<section class="crew" aria-labelledby="crew-h" aria-busy="true">${head}<p class="crew-loading" role="status">${crew && crew.failed ? 'Your crew could not load right now.' : 'Loading your crew…'}</p></section>`;
  }
  // Your own row uses this device's progress: the board can lag the debounced sync.
  const live = crewStats(ctx.program, ctx.state, ctx.now, 'UTC');
  const mine = crew.rows.map((r) => (r.is_self ? { ...r, ...Object.fromEntries(SELF_KEYS.map((k) => [k, live[k]])) } : r));
  const alone = !mine.some((r) => !r.is_self);
  const rows = rankCrew(alone ? [...mine, coachRow(ctx.program, ctx.state, ctx.now)] : mine);
  const nudged = new Set(crew.nudgedToday || []);
  const invite = alone ? `<div class="crew-invite"><p>Training alone? Send a friend your link: you'll see each other's streaks here.</p>
    <button type="button" class="btn" data-act="crew-invite">Invite friends</button></div>` : '';
  return `<section class="crew" aria-labelledby="crew-h">${head}<ol class="crew-list">${rows.map((r) => crewItem(ctx, r, nudged)).join('')}</ol>${invite}</section>`;
}

// The nudges Today shows at once; app.js marks only these seen (the rest show next time).
export const shownNudges = (list) => (Array.isArray(list) ? list.slice(0, 3) : []);

// Unseen nudges as coach lines: the sender's pick (line_key '<voice>:<index>') in the viewer's voice.
export function nudgeLines(ctx) {
  const c = ctx.ui.cloud;
  const list = c && c.user && ctx.ui.crew && Array.isArray(ctx.ui.crew.nudges) ? ctx.ui.crew.nudges : [];
  if (!list.length) return '';
  const p = ctx.program;
  const voice = p.coach[ctx.state.settings.voice] ? ctx.state.settings.voice : p.defaultVoice;
  const lines = (p.coach[voice] && p.coach[voice].nudge) || [];
  const own = String(c.user.name || '').trim();
  const me = own && own !== DEFAULT_NAME ? crewName(own) : 'friend';
  return shownNudges(list).map((n) => {
    const i = Number.parseInt(String(n.line_key || '').split(':').pop(), 10) || 0;
    const line = lines.length ? Cap(lines[((i % lines.length) + lines.length) % lines.length].replace(/\{name\}/g, me)) : 'Time to train.';
    return coachLine(`${crewName(n.from_name)} says: ${line}`, 'coach-compact coach-nudge');
  }).join('');
}

// ---------- today ----------

export function today(ctx) {
  const n = ctx.dayN;
  if (n < 1) return preStart(ctx);
  if (n > total(ctx)) return over(ctx);
  const st = statusOf(ctx, n);
  return st === 'done' || st === 'late' ? todayDone(ctx, n, st) : todayOpen(ctx, n);
}

function preStart(ctx) {
  const left = 1 - ctx.dayN;
  const start = startOf(ctx);
  const end = dateOf(ctx, total(ctx));
  return `<div class="wrap hero prestart">
    <div class="heroCopy">
      <p class="kicker">${esc(ctx.program.title)} · ${esc(ctx.program.subtitle)} · ${shortDate(start)} – ${shortDate(end)}</p>
      <h1>Starts in <span class="count">${left}</span> ${left === 1 ? 'day' : 'days'}.</h1>
      <p>Day 1 opens ${esc(longDate(start))}. ${esc(Cap(countWord(total(ctx))))} doors, ${esc(countWord(Math.round(daySeconds(ctx.program, 1).total / 60)))} minutes each${ctx.program.phases.length > 1 ? `, intensity up every ${esc(countWord(ctx.program.phaseLength))} days` : ''}.</p>
      <div class="controls">
        <button type="button" class="btn" data-act="practice">Practice run</button>
        <button type="button" class="btn outline" data-act="start-today">Start today instead</button>
      </div>
      ${dateAsk(ctx)}
      <p class="fine">The practice run is the full Day 1 workout. It is not recorded.</p>
    </div>
    <img class="heroArt" src="assets/campaign.jpg" width="1000" height="746" alt="Runner lifting her knee in front of a December race bib">
  </div>
  <section class="dark band"><div class="wrap">${coachLine(ctx.coach('preStart', { day: 1 }))}</div></section>
  ${page(`<div class="split">
    <div class="split-aside stack"><p class="kicker">Preview</p><h2 class="section-title">Day 1 preview.</h2>
      ${ticket(ctx, 1, { title: 'h3' })}
      <p class="muted">This is the exact workout waiting for you on ${esc(shortDate(start))}. Your plan is seeded on this device, so it will not change on reload.</p>
      ${nudgeLines(ctx)}${crewCard(ctx)}</div>
    <div>${runSheet(ctx, 1, 'plain')}</div>
  </div>`)}`;
}

function todayOpen(ctx, n) {
  const dp = ctx.plan[n - 1];
  const yesterdayMissed = n >= 2 && statusOf(ctx, n - 1) === 'missed';
  const cur = streak(ctx.program, ctx.state, ctx.now).current;
  let line;
  if (yesterdayMissed) line = ctx.coach('missedYesterday');
  else if (dp.light) line = ctx.coach('lightDay');
  else if (cur >= 3) line = ctx.coach('streak');
  else line = ctx.coach('idle');
  const notice = yesterdayMissed
    ? `<div class="card card-note card-note-row missed-note"><p><b>Day ${n - 1} is missed.</b> It counts if you <a class="note-link" href="#day/${n - 1}">make it up</a>.</p></div>` : '';
  return page(`<h1 class="sr-only">Today: Day ${n}</h1>
    <div class="split">
      <div class="split-aside stack">
        <p class="kicker">${esc(longDate(dateOf(ctx, n)))} · Today</p>
        ${ticket(ctx, n, { title: 'h2' })}
        ${startButton(ctx, n)}
        ${metaLine(ctx)}
        ${notice}
        ${coachLine(line, 'coach-compact')}${nudgeLines(ctx)}
        ${crewCard(ctx)}
      </div>
      <div><h2 class="section-title">Run sheet</h2>${runSheet(ctx, n, 'swap')}${backupNote(ctx)}</div>
    </div>`, 'today');
}

function todayDone(ctx, n, st) {
  const last = n === total(ctx);
  const line = last && allDone(ctx) ? ctx.coach('finale') : ctx.coach('idleDone');
  const next = last
    ? `<div class="nextdoor"><p class="kicker">Last day</p><h3>Day ${n} done.</h3>
       <a class="btn" href="#progress">See the full tally</a></div>`
    : `<a class="nextdoor" href="#day/${n + 1}"><p class="kicker">Tomorrow · ${esc(dayDate(dateOf(ctx, n + 1)))}</p>
       <h3>Day ${n + 1} · ${esc(ctx.plan[n].light ? 'Light day' : ctx.plan[n].phase)}</h3>
       <p>${ctx.plan[n].work}s work / ${ctx.plan[n].rest}s rest. Opens tomorrow.</p></a>`;
  return page(`<h1 class="sr-only">Today: Day ${n} done</h1>
    <div class="split">
      <div class="split-aside stack">
        <p class="kicker">${esc(longDate(dateOf(ctx, n)))} · Door ${n} open</p>
        ${ticket(ctx, n, { stamp: st, title: 'h2' })}
        <div class="controls"><a class="btn" href="#done/${n}">See result</a><a class="btn outline" href="#story/${n}">Story card</a></div>
        <div class="metalines">${resultLine(ctx, n)}${metaLine(ctx)}</div>
        ${resultFacts(ctx, n, { brief: true })}
        ${coachLine(line, 'coach-compact')}${nudgeLines(ctx)}
        ${crewCard(ctx)}
      </div>
      <div class="stack">${next}<h2 class="section-title">What you did</h2>${runSheet(ctx, n, 'record')}${backupNote(ctx)}</div>
    </div>`, 'today');
}

// After the last day: the finale line only if every day was done; with doors still shut, the
// honest overShort line (not a "done" line, which would praise a day that was not finished).
function endLine(ctx, salt) {
  if (allDone(ctx)) return ctx.coach('finale', { day: total(ctx) }, salt);
  return ctx.coach('overShort', { day: total(ctx), streak: 0 }, salt);
}

function over(ctx) {
  const t = totals(ctx.program, ctx.state);
  const s = streak(ctx.program, ctx.state, ctx.now);
  const earned = ranks(ctx.program, ctx.state).filter((r) => r.earned).length;
  const shut = total(ctx) - t.workouts;
  const crew = nudgeLines(ctx) + crewCard(ctx);
  const every = allDone(ctx);
  return `<div class="wrap hero over">
    <div class="heroCopy">
      <p class="kicker">${shortDate(startOf(ctx))} – ${shortDate(dateOf(ctx, total(ctx)))} · ${every ? 'Complete' : 'Over'}</p>
      <h1>${every ? 'Challenge complete.' : "Time's up."}</h1>
      <p>${t.workouts === total(ctx) ? `All ${total(ctx)} workouts done.` : `${plural(t.workouts, 'door')} opened. ${plural(shut, 'door')} stayed shut.`}</p>
      <div class="controls"><a class="btn" href="#progress">Full progress</a><a class="btn outline" href="#calendar">Calendar</a></div>
    </div>
    <img class="sticker" src="assets/ornament.svg" width="200" height="240" alt="">
  </div>
  <section class="wrap stack over-stats">
    ${coachLine(endLine(ctx, 'over'))}
    <dl class="bigstats recap-stats">
      <div><dt>Workouts</dt><dd>${t.workouts}<small>/${total(ctx)}</small></dd></div>
      <div><dt>Trained</dt><dd>${Math.floor(t.minutes / 60)}<small>h</small> ${pad2(t.minutes % 60)}<small>m</small></dd></div>
      <div><dt>Best streak</dt><dd>${s.best}</dd></div>
      <div><dt>Ranks</dt><dd>${earned}<small>/${ctx.program.phases.length}</small></dd></div>
    </dl>
  </section>${crew ? page(`<div class="narrow stack">${crew}</div>`) : ''}`;
}

// ---------- calendar ----------

function doorTile(ctx, n) {
  const st = statusOf(ctx, n);
  const iso = dateOf(ctx, n);
  const dp = ctx.plan[n - 1];
  const label = st === 'locked' ? shortDate(iso) : STATUS_LABEL[st];
  const tag = dp.light ? 'Light' : isTest(ctx, n) ? 'Test' : '';
  const aria = `Day ${n}, ${dayDate(iso)}: ${STATUS_LABEL[st].toLowerCase()}${dp.light ? ', light day' : ''}${isTest(ctx, n) ? ', test day' : ''}`;
  return `<li><a class="door-tile is-${st}" href="#day/${n}" aria-label="${esc(aria)}"${st === 'today' ? ' aria-current="date"' : ''}>
    <b>${pad2(n)}</b><span class="door-info">${tag ? chip(tag, 'solid') : ''}<small>${esc(label)}</small></span></a></li>`;
}

export function calendar(ctx) {
  const p = ctx.program;
  const t = totals(p, ctx.state);
  const s = streak(p, ctx.state, ctx.now);
  const n = ctx.dayN;
  let line;
  if (n < 1) line = ctx.coach('preStart', { day: 1 }, 'cal');
  else if (n > total(ctx)) line = endLine(ctx, 'cal');
  else line = ctx.state.days[n] ? ctx.coach('idleDone', {}, 'cal') : ctx.coach('idle', {}, 'cal');
  const byPhase = p.phases.map(() => []);
  for (let d = 1; d <= total(ctx); d++) byPhase[dayConfig(p, d).phaseIndex].push(d);
  const phases = p.phases.map((ph, i) => {
    const days = byPhase[i];
    if (!days.length) return '';
    return `<section class="phase" aria-labelledby="ph-${i}">
      <header class="phase-head"><span class="phase-no">${pad2(i + 1)}</span><h2 id="ph-${i}">${esc(ph.name)}</h2>
      <span class="phase-int">${intervals(ph.work, ph.rest)}</span></header>
      <ol class="doorgrid">${days.map((d) => doorTile(ctx, d)).join('')}</ol></section>`;
  }).join('');
  const legend = [['done', 'Done'], ['late', 'Late'], ['missed', 'Missed'], ['today', 'Today'], ['locked', 'Locked']]
    .map(([k, v]) => `<li><span class="key is-${k}" aria-hidden="true"></span>${v}</li>`).join('');
  return page(`<div class="pagehead">
      <div><p class="kicker">${shortDate(startOf(ctx))} – ${shortDate(dateOf(ctx, total(ctx)))} · ${yearOf(startOf(ctx))}</p><h1>${esc(Cap(countWord(total(ctx))))} doors.</h1></div>
      <p class="pagehead-meta"><b>${t.workouts}</b> of ${total(ctx)} open · <b>${s.current}</b> day streak</p>
    </div>
    ${coachLine(line, 'coach-compact')}
    <ul class="legend" aria-label="Door states">${legend}</ul>
    <div class="phases">${phases}</div>`, 'calendar');
}

// ---------- day/N ----------

export function day(ctx) {
  const n = Number(ctx.param);
  if (!inRange(ctx, n)) {
    return page(`<div class="narrow stack"><p class="kicker">Calendar</p><h1>No such door.</h1>
      <p>There are ${total(ctx)} days in this challenge.</p><a class="btn" href="#calendar">Back to the calendar</a></div>`);
  }
  const st = statusOf(ctx, n);
  const iso = dateOf(ctx, n);
  const dp = ctx.plan[n - 1];
  const back = '<a class="link back" href="#calendar"><span aria-hidden="true">←</span> Calendar</a>';
  const head = `${back}<p class="kicker">${esc(longDate(iso))} · <span class="daystate status-${st}">${STATUS_LABEL[st]}</span></p>`;
  if (st === 'locked') {
    const phase = ctx.program.phases[dp.phaseIndex];
    const pre = n === 1 && ctx.dayN < 1 ? '<a class="btn outline" href="#today">See the Day 1 preview</a>' : '';
    return page(`<div class="narrow stack">${head}<h1>Day ${n} is locked.</h1>
      ${ticket(ctx, n, { title: 'h2' })}
      <div class="shut"><p class="kicker">Opens</p><p class="shut-date">${esc(dayDate(iso))}</p>
        <p>Phase ${dp.phaseIndex + 1}: ${esc(phase.name)}. ${esc(phase.blurb)}${dp.light ? ' This one is a light day.' : ''}</p>
        <p class="muted">The exercises stay behind the door until it opens.</p></div>
      ${coachLine(ctx.coach('locked', { day: n }))}${pre}</div>`, 'dayview');
  }
  let action = '';
  let line = '';
  if (st === 'today') {
    action = startButton(ctx, n);
    line = ctx.coach(dp.light ? 'lightDay' : 'idle');
  } else if (st === 'missed') {
    action = startButton(ctx, n, 'Make it up');
    line = ctx.coach('makeup', { day: n });
  } else {
    action = `<div class="controls"><a class="btn" href="#done/${n}">See result</a><a class="btn outline" href="#story/${n}">Story card</a></div>`;
    line = ctx.coach('done', { day: n, streak: n === ctx.dayN ? undefined : 0 }, 'day');
  }
  const title = { today: `Day ${n} is open.`, missed: `Day ${n} was missed.`, done: `Day ${n}, done.`, late: `Day ${n}, made up.` }[st];
  const missedNote = st === 'missed'
    ? '<p class="muted">Made-up days count for totals and ranks, not for your streak.</p>' : '';
  return page(`${head}<h1>${title}</h1>
    <div class="split">
      <div class="split-aside stack">
        ${ticket(ctx, n, { stamp: st === 'done' || st === 'late' ? st : '', title: 'h2' })}
        ${action}${missedNote}
        ${coachLine(line)}
        ${resultFacts(ctx, n)}
      </div>
      <div><h2 class="section-title">Run sheet</h2>${runSheet(ctx, n, st === 'today' || st === 'missed' ? 'swap' : 'record')}</div>
    </div>`, 'dayview');
}

// ---------- progress ----------

// Badge tiles: earned ones first, locked ones tucked inside a closed <details> ("N locked").
// Nothing earned: no tile outside the details. Everything earned: no details at all.
// Each tile leads with its drawn icon (js/icons.js); `mark` stays in the data for the story card.
export function badgeBlock(bd) {
  const tile = (b) => `<li class="badge${b.earned ? ' is-earned' : ''}">
      ${icon(BADGE_ICON[b.id], 32)}
      <h3>${esc(b.name)}</h3><p>${esc(b.desc)}</p><span class="badge-state">${b.earned ? 'Earned' : 'Locked'}</span></li>`;
  const earned = bd.filter((b) => b.earned);
  const locked = bd.filter((b) => !b.earned);
  return (earned.length ? `<ul class="badges">${earned.map(tile).join('')}</ul>` : '')
    + (locked.length ? `<details class="badges-locked"><summary>${locked.length} locked</summary><ul class="badges">${locked.map(tile).join('')}</ul></details>` : '');
}

export function progress(ctx) {
  const p = ctx.program;
  const st = ctx.state;
  const t = totals(p, st);
  const s = streak(p, st, ctx.now);
  const rk = ranks(p, st);
  const bd = badges(p, st, ctx.now);
  const bm = benchmarkDeltas(p, st);
  const hrs = Math.floor(t.minutes / 60);
  const goalHrs = t.goal / 60;
  // One segment per day, with a gap after each phase's worth of days.
  const segs = Array.from({ length: total(ctx) }, (_, i) => {
    const cls = [i < t.workouts ? 'on' : '', (i + 1) % p.phaseLength === 0 && i + 1 < total(ctx) ? 'gap' : ''].filter(Boolean).join(' ');
    return `<i${cls ? ` class="${cls}"` : ''}></i>`;
  }).join('');
  const lateCount = completedDays(p, st).filter((n) => st.days[n].late).length;

  const hours = `<section class="hours" aria-labelledby="hours-h">
    <p class="kicker" id="hours-h">Trained so far</p>
    <p class="bignum">${hrs}<small>h</small> ${pad2(t.minutes % 60)}<small>m</small></p>
    <p class="hours-goal">of the ${goalHrs}-hour goal · ${Math.round((t.minutes / t.goal) * 100)}%</p>
    <div class="segbar" role="progressbar" aria-labelledby="hours-h" aria-valuemin="0" aria-valuemax="${t.goal}" aria-valuenow="${t.minutes}"
      aria-valuetext="${t.minutes} of ${t.goal} minutes, ${t.workouts} workouts" style="--days:${total(ctx)}">${segs}</div>
    <dl class="split3"><div><dt>Strength</dt><dd>${t.strength}m</dd></div><div><dt>Cardio</dt><dd>${t.cardio}m</dd></div><div><dt>Mobility</dt><dd>${t.mobility}m</dd></div></dl>
  </section>`;

  const streakBox = `<section class="streakbox" aria-labelledby="streak-h">
    <h2 class="sr-only" id="streak-h">Streak</h2>
    <div><p class="kicker">Streak</p><p class="bignum">${s.current}</p><p>${s.current === 1 ? 'day' : 'days'} on time, in a row</p></div>
    <div><p class="kicker">Best streak</p><p class="bignum">${s.best}</p><p>${plural(t.workouts, 'workout')} done${lateCount ? `, ${lateCount} late` : ''}</p></div>
  </section>`;

  // One list row per rank: number, name, phase days; count/of at the end; a hairline bar under it.
  // The first rank not earned yet is the current rung. Rungs after it with nothing done yet skip
  // the empty bar (their count/of still shows), so a fresh ladder is not six identical rows.
  let first = 1;
  const cur = rk.findIndex((r) => !r.earned);
  const ladder = rk.map((r, i) => {
    const days = r.of === 1 ? `Day ${first}` : `Days ${first}–${first + r.of - 1}`;
    first += r.of;
    const bar = cur !== -1 && i > cur && r.count === 0
      ? '' : `<span class="rung-bar" aria-hidden="true"><i style="width:${Math.round((r.count / r.of) * 100)}%"></i></span>`;
    return lrow({
      leadHtml: `<b class="rung-no">${pad2(r.index + 1)}</b>`, title: r.name, meta: r.earned ? `Earned · ${days}` : days,
      endHtml: `<span class="rung-count">${r.count}/${r.of}</span>`, cls: `rung${r.earned ? ' is-earned' : ''}${i === cur ? ' is-current' : ''}`,
      noteHtml: bar,
    });
  }).join('');

  const fmt = (v, u) => (v === null ? '<span class="muted">—</span>' : `${v} <small>${esc(u)}</small>`);
  const anyBench = bm.some((b) => b.first !== null);
  const benchDays = dayList((p.benchmarkDays || []).filter((d) => d >= 1 && d <= total(ctx)));
  const benchNames = (p.benchmarks || []).map((b) => b.name.toLowerCase()).join(', ');
  const hasBench = (p.benchmarks || []).length > 0 && (p.benchmarkDays || []).some((d) => d >= 1 && d <= total(ctx));
  const bench = anyBench
    ? `<table class="table"><caption class="sr-only">Benchmarks, first versus latest</caption>
      <thead><tr><th scope="col">Test</th><th scope="col">First</th><th scope="col">Latest</th><th scope="col">Change</th></tr></thead>
      <tbody>${bm.map((b) => `<tr><th scope="row">${esc(b.name)}</th><td>${fmt(b.first, b.unit)}</td><td>${fmt(b.latest, b.unit)}</td>
        <td>${b.delta === null ? '<span class="muted">—</span>' : `<span class="delta ${b.delta > 0 ? 'up' : b.delta < 0 ? 'down' : ''}">${b.delta > 0 ? '+' : ''}${b.delta}</span> ${b.delta > 0 ? 'better' : b.delta < 0 ? 'worse' : 'same'}`}</td></tr>`).join('')}</tbody></table>
      <p class="fine">Tests run on ${benchDays}. Enter results after the workout.</p>`
    : `<div class="card card-note empty"><p class="empty-title">No tests logged yet.</p>
      <p>Benchmarks run on ${benchDays}: ${esc(benchNames)}.</p>
      ${coachLine(ctx.coach('start', {}, 'bench'), 'coach-compact')}</div>`;

  const hist = completedDays(p, st);
  const history = hist.length
    ? `<ol class="history">${hist.map((n) => {
      const r = st.days[n];
      const sw = Object.keys(r.swaps || {}).length;
      return lrow({
        leadHtml: `<b class="history-day">${pad2(n)}</b>`, title: dayDate(dateOf(ctx, n)), href: `#day/${n}`,
        meta: sw ? plural(sw, 'swap') : 'No swaps', endHtml: chip(r.late ? 'Late' : 'On time', 'line'),
        cls: `is-${r.late ? 'late' : 'done'}`, noteHtml: r.notes ? `<p class="history-note">${esc(r.notes)}</p>` : '',
      });
    }).join('')}</ol>`
    : '<div class="card card-note empty"><p class="empty-title">Nothing here yet.</p><p>Every finished workout lands in this list.</p></div>';

  // The head names the rank once one is earned; before that the ladder says it all.
  const rankNow = rankEarned(ctx);
  const nBadges = bd.filter((b) => b.earned).length;
  return page(`<div class="pagehead"><div><p class="kicker">The tally</p><h1>Progress.</h1></div>
      ${rankNow ? `<p class="pagehead-meta">Rank: <b>${esc(rankNow)}</b></p>` : ''}</div>
    ${backupNote(ctx)}
    <div class="progress-top">${hours}${streakBox}</div>
    <div class="split even progress-mid${nBadges ? '' : ' is-stacked'}">
      <section class="section" aria-labelledby="ranks-h"><h2 class="section-title" id="ranks-h">Rank ladder</h2>
        <p class="muted">One rank per phase. Open every door in it, on time or late.</p><ol class="ladder">${ladder}</ol></section>
      <section class="section" aria-labelledby="badges-h"><h2 class="section-title" id="badges-h">Badges${nBadges ? ` ${chip(`${nBadges}/${bd.length}`, 'solid')}` : ''}</h2>
        ${badgeBlock(bd)}</section>
    </div>
    <div class="split even">
      ${hasBench ? `<section class="section" aria-labelledby="bench-h"><h2 class="section-title" id="bench-h">Benchmarks</h2>${bench}</section>` : ''}
      <section class="section" aria-labelledby="hist-h"><h2 class="section-title" id="hist-h">History</h2>${history}</section>
    </div>`, 'progress');
}

// ---------- settings ----------

// Who a voice is, for Settings: from program.voices, else the key itself.
const voiceInfo = (p, v) => {
  const meta = (p.voices && p.voices[v]) || {};
  return { name: meta.name || v.charAt(0).toUpperCase() + v.slice(1), desc: meta.desc || '' };
};

function summaryLine(sum) {
  const done = sum.completed ? `${plural(sum.completed, 'workout')} done (last: Day ${sum.lastDay})` : 'no workouts done';
  return `${done}, Day 1 on ${longDate(sum.startDate)}`;
}

function importAsk(ask) {
  const when = stampDate(ask.backup.exportedAt);
  return `<div class="confirm" role="alert"><p><b>Replace your progress with this backup?</b></p>
    <dl class="facts">
      <div class="facts-wide"><dt>In the backup${when ? `, exported ${esc(when)}` : ''}</dt><dd>${esc(summaryLine(ask.backup))}</dd></div>
      <div class="facts-wide"><dt>On this device now</dt><dd>${esc(summaryLine(ask.current))}</dd></div>
    </dl>
    <p>Your current progress is kept on this device so you can undo this, until you finish another workout or export a backup.</p>
    <div class="controls"><button type="button" class="btn danger" data-act="import-confirm">Replace my progress</button>
    <button type="button" class="btn outline" data-act="import-cancel">Cancel</button></div></div>`;
}

// Inline confirm before moving Day 1 once days are finished (app sets ui.dateAsk).
export function dateAsk(ctx) {
  const ask = ctx.ui && ctx.ui.dateAsk;
  if (!ask) return '';
  const n = Object.keys(ctx.state.days).length;
  const to = ask.value ? longDate(ask.value) : `${longDate(ctx.program.startDate)} (the default)`;
  return `<div class="confirm" role="alert"><p><b>Move Day 1 to ${esc(to)}?</b> Day 1 is ${esc(longDate(startOf(ctx)))} now.
    Your ${plural(n, 'finished day')} keep their day numbers, so their dates move with them.${ctx.state.session && !ctx.state.session.practice ? ' The saved spot in your unfinished workout is dropped.' : ''}</p>
    <div class="controls"><button type="button" class="btn danger" data-act="date-confirm">Move Day 1</button>
    <button type="button" class="btn outline" data-act="date-cancel">Keep ${esc(shortDate(startOf(ctx)))}</button></div></div>`;
}

// "Sync and friends" (only when PROGRAM.cloud is set: app passes ui.cloud = cloud status + inviteLink).
const DEFAULT_NAME = 'Fitmas friend';
const privacyLink = '<p class="fine"><a href="#privacy">Privacy: what is stored and what friends see</a></p>';

function codeForm(c) {
  const email = c.lastEmail
    ? `<input type="hidden" name="codeEmail" value="${esc(c.lastEmail)}"><p class="fine">Sent to <b>${esc(c.lastEmail)}</b>.</p>`
    : '<label class="field"><span>Email</span><input type="email" name="codeEmail" autocomplete="email" required></label>';
  return `<form class="controls" data-act="cloud-code">${email}
    <label class="field"><span>6-digit code</span><input type="text" name="token" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
    <button type="submit" class="btn">Sign in with code</button></form>`;
}

// Email link (then the 6-digit code), and Google. Also on the Done screen for invited visitors.
// keepCode: also show the code form once an email was sent (a reload after checking mail).
export function signInForms(ctx, { keepCode = false } = {}) {
  const c = ctx.ui.cloud;
  const sent = ctx.ui.cloudSent ? '<p class="form-msg is-ok" role="status">Check your email for a sign-in link.</p>' : '';
  const elsewhere = c.linkElsewhere
    ? '<p class="form-msg is-error" role="alert">That link was opened in a different browser. Open it in the browser where you asked for it, or enter the code from the email.</p>' : '';
  return `<form class="controls" data-act="cloud-email"><label class="field grow"><span>Email</span><input type="email" name="email" autocomplete="email" value="${esc(c.lastEmail || '')}" required></label>
        <button type="submit" class="btn">Email me a link</button></form>
      ${sent}${elsewhere}${ctx.ui.cloudSent || c.linkElsewhere || (keepCode && c.lastEmail) ? codeForm(c) : ''}
      <div class="controls"><button type="button" class="btn outline" data-act="cloud-google">Continue with Google</button></div>`;
}

function cloudSection(ctx) {
  const c = ctx.ui.cloud;
  const ui = ctx.ui;
  // Successes are announced by the toast; only errors stay inline.
  const msg = ui.cloudMsg && ui.cloudMsg.error ? `<p class="form-msg is-error" role="alert">${esc(ui.cloudMsg.text)}</p>` : '';
  let body;
  if (c.mode === 'owner-mismatch') {
    body = `<div class="confirm" role="alert"><p><b>This device has progress from another account.</b> Fitmas never mixes two accounts' progress.</p>
      <p>Set it aside to load your account's progress here. The other progress is kept on this device and comes back when that account signs in here again.</p>
      <div class="controls"><button type="button" class="btn" data-act="cloud-set-aside">Set it aside and load mine</button>
      <button type="button" class="btn outline" data-act="cloud-signout">Sign out</button></div></div>`;
  } else if (!c.user) {
    body = `<p>Sign in to keep your progress on all your devices and see your friends' streaks. Optional: Fitmas works without an account.</p>
      ${signInForms(ctx)}`;
  } else {
    const u = c.user;
    const name = String(u.name || '').trim();
    const unnamed = !name || name === DEFAULT_NAME;
    const first = unnamed && !!c.inviteLink; // the invite link arrives with the profile: ask only once it has loaded
    const invite = c.inviteLink
      ? `<label class="field grow"><span>Invite link</span><input type="text" name="inviteLink" value="${esc(c.inviteLink)}" readonly></label>
        <div class="controls"><button type="button" class="btn" data-act="cloud-copy-invite">Copy invite link</button>
        <button type="button" class="btn outline" data-act="cloud-regen-invite">New link</button></div>
        <p class="fine">Anyone with the link can add you as a friend. A new link stops the old one working.</p>` : '';
    const del = ui.cloudDeleteArmed
      ? `<div class="confirm" role="alert"><p><b>Delete your account?</b> This removes your progress, name, friends and invite link from the server. Progress on this device stays.</p>
        <label class="field"><span>Type DELETE to confirm</span><input type="text" name="deleteConfirm" autocomplete="off" autocapitalize="characters"></label>
        <div class="controls"><button type="button" class="btn danger" data-act="cloud-delete-confirm">Delete my account</button>
        <button type="button" class="btn outline" data-act="cloud-delete-cancel">Keep it</button></div></div>`
      : '<button type="button" class="btn outline" data-act="cloud-delete-arm">Delete account</button>';
    body = `<p>Signed in as <b>${esc(unnamed ? (u.email || 'you') : name)}</b>${u.email && !unnamed ? ` <span class="muted">(${esc(u.email)})</span>` : ''}. <span class="sync-state">${esc(statusText(c, ctx.now))}</span></p>
      ${first ? '<p><b>Pick the name your friends see.</b></p>' : ''}
      <form class="controls" data-act="cloud-name"><label class="field grow"><span>Display name</span><input type="text" name="displayName" maxlength="${NAME_MAX}" value="${esc(unnamed ? '' : name)}" autocomplete="nickname" required></label>
        <button type="submit" class="btn${first ? '' : ' outline'}">Save name</button></form>
      ${invite}
      <div class="controls"><button type="button" class="btn outline" data-act="cloud-signout">Sign out</button>
        ${ui.cloudForgetArmed ? '' : '<button type="button" class="btn outline" data-act="cloud-signout-forget-arm">Sign out and remove progress from this device</button>'}</div>
      <p class="fine">Signing out keeps your progress on this device. Removing it leaves the copy in your account.</p>
      ${ui.cloudForgetArmed ? `<div class="confirm" role="alert"><p><b>Remove your progress from this device?</b> ${c.mode === 'synced'
    ? 'It is all in your account; sign in again to get it back.'
    : "<b>Some changes are not synced yet and will be lost.</b> Stay signed in until it says Synced, or export a backup first."}
        Everything Fitmas keeps on this device goes too: progress set aside from another account and the copy kept to undo an import.</p>
        <div class="controls"><button type="button" class="btn danger" data-act="cloud-signout-forget">Sign out and remove</button>
        <button type="button" class="btn outline" data-act="cloud-signout-forget-cancel">Keep it here</button></div></div>` : ''}
      ${del}`;
  }
  // While a cloud call is out, every control here reads as unavailable (app ignores the clicks).
  if (ui.cloudBusy) body = body.replace(/<button /g, '<button aria-disabled="true" ');
  return `<section class="setting" aria-labelledby="cloud-h"${ui.cloudBusy ? ' aria-busy="true"' : ''}><h2 id="cloud-h">Sync and friends</h2>${body}${msg}${privacyLink}</section>`;
}

export function settings(ctx) {
  const p = ctx.program;
  const st = ctx.state;
  const ui = ctx.ui || {};
  const voices = Object.keys(p.coach || {});
  const sample = (v) => (p.coach[v] && p.coach[v].idle && p.coach[v].idle[0]
    ? p.coach[v].idle[0].replace('{day}', String(clampDay(ctx, ctx.dayN))).replace('{total}', String(total(ctx))) : '');
  const voiceHtml = voices.map((v) => {
    const { name, desc } = voiceInfo(p, v);
    const full = `${desc}${v === p.defaultVoice ? `${desc ? ' ' : ''}The default.` : ''}`;
    return `<label class="choice">
      <input type="radio" name="voice" value="${esc(v)}"${st.settings.voice === v ? ' checked' : ''}>
      <span class="choice-body"><strong>${esc(name)}</strong> <span class="muted">${esc(full)}</span><q>${esc(sample(v))}</q></span></label>`;
  }).join('');
  const toggle = (name, label, hint) => `<label class="toggle">
      <input type="checkbox" role="switch" name="${name}"${st.settings[name] ? ' checked' : ''}>
      <span class="toggle-track" aria-hidden="true"></span>
      <span class="toggle-label">${label}<small>${hint}</small></span></label>`;
  const start = startOf(ctx);
  const min = dateMin(p);
  const max = dateMax(p);
  const reset = ui.resetArmed
    ? `<div class="confirm" role="alert"><p><b>Sure?</b> This erases every door, streak, benchmark and note on this device and rolls a new plan. Export a backup first if you want to keep it.</p>
       <div class="controls"><button type="button" class="btn danger" data-act="reset-confirm">Erase everything</button>
       <button type="button" class="btn outline" data-act="reset-cancel">Keep my progress</button></div></div>`
    : '<button type="button" class="btn outline" data-act="reset-arm">Reset progress</button>';
  const msg = ui.importError
    ? `<p class="form-msg is-error" role="alert">${esc(String(ui.importError).replace(/\.+$/, ''))}. Nothing was changed.</p>`
    : ui.importOk || ui.exportOk ? `<p class="form-msg is-ok" role="status">${esc(ui.importOk || ui.exportOk)}</p>` : '';
  // ui.undoImport (from app.js): { restore: summary of the pre-import progress, asking } or null.
  const undo = ui.undoImport
    ? '<button type="button" class="btn outline" data-act="import-undo">Undo import</button>' : '';
  const undoAsk = ui.undoImport && ui.undoImport.asking
    ? `<div class="confirm" role="alert"><p><b>Undo the import?</b> This puts back your progress from before it:
       ${esc(summaryLine(ui.undoImport.restore))}. Everything from the imported backup is replaced.</p>
       <div class="controls"><button type="button" class="btn danger" data-act="import-undo-confirm">Put it back</button>
       <button type="button" class="btn outline" data-act="import-undo-cancel">Keep the import</button></div></div>` : '';
  const lastExport = st.lastExportAt ? `Last export: ${esc(stampDate(st.lastExportAt))}.` : 'No backup exported yet.';
  const synced = !!(ui.cloud && ui.cloud.user && ui.cloud.mode !== 'owner-mismatch');
  const dateMsg = ui.dateMsg ? `<p class="form-msg is-ok" role="status">${esc(ui.dateMsg)}</p>` : '';
  return page(`<div class="pagehead"><div><p class="kicker">${synced ? 'Synced to your account' : 'This device only'}</p><h1>Settings.</h1></div></div>
    <div class="settings">
      <div class="settings-col">
        <section class="setting" aria-labelledby="voice-h"><h2 id="voice-h">Coach voice</h2>
          <fieldset><legend class="sr-only">Coach voice</legend><div class="choices">${voiceHtml}</div></fieldset></section>
        <section class="setting" aria-labelledby="cues-h"><h2 id="cues-h">Cues</h2>
          ${toggle('sound', 'Sound', 'Beeps on the last three seconds and transitions.')}
          <p class="fine">iPhone on silent mode mutes the beeps. The screen cues still work.</p>
          ${toggle('vibrate', 'Vibration', 'Buzz on transitions, where the phone supports it.')}</section>
        <section class="setting" aria-labelledby="date-h"><h2 id="date-h">Start date</h2>
          <p>Day 1 is <b>${esc(longDate(start))}</b>${st.startDate ? '' : ' (the program default)'}. Day N is always Day 1 plus N − 1.</p>
          <form class="controls" data-form="startdate"><label class="field"><span>Day 1</span><input type="date" name="startDate" value="${esc(start)}" min="${min}" max="${max}" required></label>
            <button type="submit" class="btn" name="setDate">Set date</button>
            <button type="button" class="btn outline" data-act="start-today">Start today</button>
            ${st.startDate ? '<button type="button" class="btn outline" data-act="start-default">Use default</button>' : ''}</form>
          ${dateAsk(ctx)}
          ${dateMsg}
          <p class="fine">Pick a date between ${shortDate(min)}, ${min.slice(0, 4)} and ${shortDate(max)}, ${max.slice(0, 4)}. Moving the start date re-maps which date each day falls on. Finished days stay finished.</p></section>
      </div>
      <div class="settings-col">
        ${ui.cloud ? cloudSection(ctx) : ''}
        <section class="setting" aria-labelledby="backup-h"><h2 id="backup-h">Backup</h2>
          <p>${synced ? 'Your progress syncs to your account. A backup file is still a good idea: export one now and then.' : 'Progress lives in this browser only. Export a file now and then; import it on a new phone.'}</p>
          <div class="controls"><button type="button" class="btn" data-act="export">Export backup</button>
            <label class="btn outline file">Import backup<input type="file" name="import" accept="application/json,.json"></label>${undo}</div>
          ${ui.importAsk ? importAsk(ui.importAsk) : ''}
          ${undoAsk}
          ${msg}
          <p class="fine">${lastExport}</p></section>
        <section class="setting" aria-labelledby="safe-h"><h2 id="safe-h">Keep your progress safe</h2>
          <p>On iPhone, add Fitmas to your Home Screen (Share, then Add to Home Screen) and open it from there. Safari can clear the data of a website you have not opened for seven days; a Home Screen app is not cleared that way.</p>
          <p>Export a backup once a week and keep the file somewhere other than this phone.</p></section>
        <section class="setting" aria-labelledby="reset-h"><h2 id="reset-h">Reset</h2>${reset}</section>
        <section class="setting about" aria-labelledby="about-h"><h2 id="about-h">About · fork this</h2>
          <p>${esc(p.title)} is a free, no-account, ${total(ctx)}-day home workout challenge. Fork the repo, edit <code>js/program.js</code>, switch on GitHub Pages, and run your own challenge.</p>
          <a class="btn outline" href="https://github.com/Shady-C/fitmas" rel="noopener">Fork on GitHub</a></section>
      </div>
    </div>`, 'settingsview');
}

// ---------- privacy (route only when PROGRAM.cloud is set) ----------

export function privacy(ctx) {
  const t = esc(ctx.program.title);
  return page(`<div class="pagehead"><div><p class="kicker">${t}</p><h1>Privacy.</h1></div></div>
    <div class="narrow prose">
      <p>Fitmas works without an account. Signing in is optional: it syncs your progress between devices and lets friends you invite see how you are doing.</p>
      <h2>What is stored when you sign in</h2>
      <ul><li>Your email address, to sign you in.</li>
        <li>Your display name and your invite link.</li>
        <li>Your progress: finished days, notes, benchmarks, exercise swaps and settings, your plan (the number your workouts are drawn from) and Day 1 date, where you are in a workout you have started, the badges you have seen, and your backup reminder dates.</li>
        <li>A daily summary for your friends: streak counts, days done, today's status and finish time, your local dates and your time zone.</li>
        <li>Your friend list.</li>
        <li>Nudges you send and receive: who sent them, to whom, when, and when they were seen.</li>
        <li>If you sign in with Google: the name and profile picture address Google shares, kept by the sign-in service. Your Google name becomes your first display name, which friends see; change it any time in Settings.</li></ul>
      <h2>What friends see</h2>
      <p>Anyone with your invite link sees your display name, current streak and days done. Friends also see your best streak, lifetime best, total days, and today's status (done, in progress or not yet) with your finish time, and your name on nudges you send.</p>
      <p>Friends never see your email, notes, benchmarks, swaps, settings or time zone.</p>
      <h2>Deleting your data</h2>
      <p>Go to Settings → Delete account. It removes everything stored about you on the server. Progress on your device stays until you clear it.</p>
      <h2>Who handles it</h2>
      <ul><li>Supabase: the database and sign-in.</li>
        <li>The email sender (a custom mail service such as Resend) delivers sign-in emails.</li>
        <li>Google, if you choose Continue with Google.</li>
        <li>GitHub Pages hosts ${t}, a static website.</li></ul>
      <p><a class="btn outline" href="#settings">Back to Settings</a></p>
    </div>`, 'privacyview');
}

// ---------- invite (#join/<code>, route only when PROGRAM.cloud is set) ----------
// ui.invite: null while loading, { code, name, streak, daysDone }, { code, unknown: true } or
// { code, offline: true } (the preview could not be fetched: say nothing about the code).

export function join(ctx) {
  const inv = ctx.ui.invite || null;
  const t = esc(ctx.program.title);
  const btn = (label) => `<button type="button" class="btn" data-act="join-in">${label}</button>`;
  const pitch = `<p>${esc(Cap(countWord(total(ctx))))} days of home workouts, ${esc(countWord(Math.round(daySeconds(ctx.program, 1).total / 60)))} minutes each. No account needed: your progress stays on this device unless you sign in.</p>`;
  let body;
  if (inv && inv.unknown) {
    body = `<p class="kicker">${t} · Invite</p><h1>This invite link no longer works.</h1>
      <p>It may have been replaced by a newer link. Ask your friend for a fresh one, or start on your own now.</p>
      ${pitch}<div class="controls">${btn(`Start ${t}`)}</div>`;
  } else if (inv && inv.name) {
    const name = esc(inv.name);
    const s = Number(inv.streak) || 0;
    const line = s >= 1 ? `${name} is on a ${s}-day streak.` : `${name} is just getting started.`;
    const done = Number(inv.daysDone) || 0;
    body = `<p class="kicker">${t} · Invite</p><h1>${name} invited you to ${t}.</h1>
      <p class="join-streak"><b>${line}</b>${done ? ` <span class="muted">${plural(done, 'day')} done.</span>` : ''}</p>
      ${pitch}<div class="controls">${btn('I’m in')}</div>
      <p class="fine">${ctx.ui.cloud && ctx.ui.cloud.user ? `Tap I’m in to join ${name}’s board.`
    : `Today is your Day 1, unless you already started. Sign in later to show up on ${name}’s board.`}</p>`;
  } else {
    const loading = !inv;
    body = `<p class="kicker">${t} · Invite</p><h1>You’re invited to ${t}.</h1>
      <p${loading ? ' role="status"' : ''}>${loading ? 'Opening your invite…' : 'The invite details could not load right now. You can still join.'}</p>
      ${pitch}<div class="controls">${btn('I’m in')}</div>`;
  }
  // The sign-in link came back in a browser that did not ask for it: finish with the emailed code.
  const c = ctx.ui.cloud;
  if (c && !c.user && c.linkElsewhere && !(inv && inv.unknown)) {
    body += `<p class="form-msg is-error" role="alert">That sign-in link was opened in a different browser. Enter the code from the email to sign in here.</p>
      ${codeForm(c)}${ctx.ui.cloudMsg && ctx.ui.cloudMsg.error ? `<p class="form-msg is-error" role="alert">${esc(ctx.ui.cloudMsg.text)}</p>` : ''}`;
  }
  return page(`<div class="narrow stack joinview"${!inv ? ' aria-busy="true"' : ''}>${body}</div>`, 'joinpage');
}

// ---------- player, done, story ----------
// They live in views-session.js to keep this file a manageable size.

export { player, done, story } from './views-session.js';
