// Fitmas screen templates. Pure: every view is (ctx) => htmlString.
// No DOM access at import time or render time, so the views can be rendered in Node.
// ctx = { program, state, plan, now, dayN, param, ui, coach(context, vars, salt) }

import { mulberry32, pick, applySwaps, exerciseById, buildPlan } from './plan.js';
import { sessionStarted } from './player.js';
import {
  dayStatus, dateOfDay, startDateOf, dayNumber, streak, ranks, totals, badges, benchmarkDeltas,
} from './progress.js';

// ---------- helpers ----------

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
export const pad2 = (n) => String(n).padStart(2, '0');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function parts(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}
// Accepted range for a custom start date (Settings).
export const DATE_MIN = '2026-01-01';
export const DATE_MAX = '2030-12-31';
export const shortDate = (iso) => { const p = parts(iso); return `${MON[p.m - 1]} ${p.d}`; };
const dayDate = (iso) => { const p = parts(iso); return `${WD[p.wd]} ${MON[p.m - 1]} ${p.d}`; };
export const longDate = (iso) => { const p = parts(iso); return `${WEEKDAY[p.wd]} ${MONTH[p.m - 1]} ${p.d}`; };
export const clock = (sec) => `${Math.floor(sec / 60)}:${pad2(sec % 60)}`;
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Local date and time a workout finished, e.g. 'Dec 8, 07:42'. Empty if unparseable.
function finishedAt(isoStamp) {
  const t = new Date(isoStamp);
  if (Number.isNaN(t.getTime())) return '';
  return `${MON[t.getMonth()]} ${t.getDate()}, ${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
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
const doneCount = (state) => Object.keys(state.days).length;

export function rankTitle(ctx) {
  const earned = ranks(ctx.program, ctx.state).filter((r) => r.earned);
  return earned.length ? earned[earned.length - 1].name : 'Unranked';
}

// ---------- context ----------

export function makeCoach(ctx) {
  return (context, vars = {}, salt = '') => {
    const { program, state } = ctx;
    const voice = program.coach[state.settings.voice] ? state.settings.voice : program.defaultVoice;
    const lines = (program.coach[voice] || {})[context] || [];
    if (!lines.length) return '';
    const day = vars.day ?? clampDay(ctx, ctx.dayN);
    const rand = mulberry32((state.seed ^ hash(`${context}|${salt}`) ^ Math.imul(day, 2654435761)) >>> 0);
    const fill = {
      day,
      streak: streak(program, state, ctx.now).current,
      phase: ctx.plan[day - 1].phase,
      left: program.totalDays - doneCount(state),
      ...vars,
    };
    return pick(lines, rand).replace(/\{(\w+)\}/g, (m, k) => (fill[k] ?? m));
  };
}

export function makeCtx({ program, state, now, param = null, plan = null, ui = {} }) {
  const ctx = {
    program, state, now, param, ui,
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
  return `<figure class="coach ${cls}"><figcaption class="coach-tag">Coach</figcaption>`
    + `<blockquote><p>${esc(text)}</p></blockquote></figure>`;
}

const STATUS_LABEL = { done: 'Done', late: 'Late', missed: 'Missed', today: 'Today', locked: 'Locked' };

function tags(ctx, n) {
  const out = [];
  if (ctx.plan[n - 1].light) out.push('<span class="tag tag-light">Light day</span>');
  if (isTest(ctx, n)) out.push('<span class="tag tag-test">Test day</span>');
  return out.length ? `<p class="tags">${out.join('')}</p>` : '';
}

function ticket(ctx, n, { stamp = '', title = 'h2', kicker = '' } = {}) {
  const dp = ctx.plan[n - 1];
  const stampHtml = stamp ? `<span class="stamp stamp-${stamp}">${STATUS_LABEL[stamp]}</span>` : '';
  return `<article class="ticket ticket-day${dp.light ? ' is-light' : ''}">${stampHtml}
    <span class="number" aria-hidden="true">${pad2(n)}</span>
    <div class="ticket-body">
      <p class="kicker">${esc(kicker || `Day ${n}/${total(ctx)} · ${shortDate(dateOf(ctx, n))}`)}</p>
      <${title} class="ticket-phase"><span class="sr-only">Day ${n}, </span>${esc(dp.phase)}</${title}>
      <p class="intervals"><b>${dp.work}s</b> work <span aria-hidden="true">/</span><span class="sr-only">and</span> <b>${dp.rest}s</b> rest</p>
      ${tags(ctx, n)}
    </div>
  </article>`;
}

function statline(ctx) {
  const s = streak(ctx.program, ctx.state, ctx.now);
  return `<dl class="statline">
    <div><dt>Streak</dt><dd>${s.current}</dd></div>
    <div><dt>Best</dt><dd>${s.best}</dd></div>
    <div><dt>Rank</dt><dd class="statline-rank">${esc(rankTitle(ctx))}</dd></div>
  </dl>`;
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

function moveRow(idx, { pattern = '', name, meta = '', right = '' }) {
  return `<li class="move"><span class="move-idx" aria-hidden="true">${pad2(idx)}</span>
    <div class="move-main">${pattern ? `<span class="move-pattern">${esc(pattern)}</span>` : ''}
      <span class="move-name">${esc(name)}</span>${meta ? `<span class="move-meta">${esc(meta)}</span>` : ''}</div>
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
  return used ? '<span class="swap-note">Swapped</span>' : '';
}

// mode: 'swap' (swap buttons), 'record' (shows which were swapped), 'plain'
function runSheet(ctx, n, mode = 'plain') {
  const p = ctx.program;
  const dp = dayPlanFor(ctx, n);
  const sec = blockSeconds(ctx, dp);
  const head = (title, seconds, note) => `<header class="block-head"><h3>${title}</h3>`
    + `<span class="block-note">${esc(note)}</span><span class="block-time">${clock(seconds)}</span></header>`;
  const secs = (s) => `<span class="move-secs">${clock(s)}</span>`;
  let i = 0;
  const warm = p.warmup.map((m) => moveRow(++i, { name: m.name, right: secs(m.seconds) })).join('');
  const strength = dp.strength.map((id, k) => {
    const e = exerciseById(p, id);
    return moveRow(++i, {
      pattern: p.patterns[k].label, name: e.name, meta: e.perSide ? 'Switch sides halfway' : '',
      right: swapControl(ctx, n, `s${k}`, e.name, mode),
    });
  }).join('');
  const hiit = dp.hiit.map((id, k) => {
    const e = exerciseById(p, id);
    return moveRow(++i, {
      pattern: dp.light ? 'Gentle cardio' : `Interval ${k === 0 ? 'A' : 'B'}`, name: e.name,
      meta: e.perSide ? 'Switch sides halfway' : '', right: swapControl(ctx, n, `h${k}`, e.name, mode),
    });
  }).join('');
  const mob = p.mobility.map((m) => moveRow(++i, {
    name: m.name, meta: m.perSide ? 'Switch sides halfway' : '', right: secs(m.seconds),
  })).join('');
  const hiitRounds = p.hiitSlots / dp.hiit.length;
  return `<div class="sheet">
    <section class="block">${head('Warm-up', sec.warmup, 'No rest')}<ol class="moves">${warm}</ol></section>
    <section class="block">${head('Strength', sec.strength, `${p.rounds} rounds · ${dp.work}/${dp.rest}`)}<ol class="moves" start="${p.warmup.length + 1}">${strength}</ol></section>
    <section class="block">${head(dp.light ? 'Gentle cardio' : 'HIIT', sec.hiit, `A/B ×${hiitRounds} · ${dp.work}/${dp.rest}`)}<ol class="moves">${hiit}</ol></section>
    <section class="block">${head('Mobility', sec.mobility, 'Slow and deep')}<ol class="moves">${mob}</ol></section>
    ${mode === 'swap' ? `<p class="sheet-foot">${swapsLocked(ctx.state, n) ? 'Swaps are locked: this workout is already under way.' : 'One swap per slot per day. Each swap gives a fixed replacement.'}</p>` : ''}
  </div>`;
}

function startButton(ctx, n, label = 'Start workout') {
  const s = ctx.state.session;
  const resume = s && s.day === n && !s.practice;
  const ask = ctx.ui && ctx.ui.replaceAsk;
  const confirm = ask && ask.day === n && s && s.day === ask.other
    ? `<div class="confirm" role="alert"><p><b>Day ${ask.other} is in progress.</b> Starting Day ${n} drops Day ${ask.other}'s saved spot.</p>
       <div class="controls"><button type="button" class="btn danger" data-act="start-replace" data-day="${n}">Start Day ${n}</button>
       <button type="button" class="btn outline" data-act="start-cancel">Keep Day ${ask.other}</button></div></div>` : '';
  return `<button type="button" class="btn lime btn-start" data-act="start" data-day="${n}">
    <span>${resume ? 'Resume workout' : esc(label)}</span><span class="btn-start-time" aria-hidden="true">20:00</span></button>${confirm}`;
}

function resultFacts(ctx, n) {
  const r = ctx.state.days[n];
  if (!r) return '';
  const swapped = Object.keys(r.swaps || {}).length;
  const when = finishedAt(r.completedAt);
  const bench = ctx.state.benchmarks[n];
  const benchRows = bench ? ctx.program.benchmarks.filter((b) => typeof bench[b.id] === 'number')
    .map((b) => `<div><dt>${esc(b.name)}</dt><dd>${bench[b.id]} ${esc(b.unit)}</dd></div>`).join('') : '';
  return `<dl class="facts">
    <div><dt>Status</dt><dd>${r.late ? 'Made up late' : 'On time'}</dd></div>
    ${when ? `<div><dt>Finished</dt><dd>${when}</dd></div>` : ''}
    <div><dt>Swaps</dt><dd>${swapped ? plural(swapped, 'swap') : 'None'}</dd></div>
    ${r.notes ? `<div class="facts-wide"><dt>Notes</dt><dd>${esc(r.notes)}</dd></div>` : ''}
    ${benchRows}
  </dl>`;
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
      <p>Day 1 opens ${esc(longDate(start))}. Thirty doors, twenty minutes each, intensity up every five days.</p>
      <div class="controls">
        <button type="button" class="btn" data-act="practice">Practice run</button>
        <button type="button" class="btn outline" data-act="start-today">Start today instead</button>
      </div>
      <p class="fine">The practice run is the full Day 1 workout. It is not recorded.</p>
    </div>
    <img class="heroArt" src="assets/campaign.jpg" width="1000" height="746" alt="Runner lifting her knee in front of a December race bib">
  </div>
  <section class="dark band"><div class="wrap">${coachLine(ctx.coach('preStart', { day: 1 }))}</div></section>
  ${page(`<div class="split">
    <div class="split-aside stack"><p class="kicker">Preview</p><h2 class="section-title">Day 1 preview.</h2>
      ${ticket(ctx, 1, { title: 'h3' })}
      <p class="muted">This is the exact workout waiting for you on ${esc(shortDate(start))}. Your plan is seeded on this device, so it will not change on reload.</p></div>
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
    ? `<div class="notice"><p><b>Day ${n - 1} is missed.</b> It still counts if you make it up.</p>
       <a class="btn outline" href="#day/${n - 1}">Make it up</a></div>` : '';
  return page(`<h1 class="sr-only">Today: Day ${n}</h1>
    <div class="split">
      <div class="split-aside stack">
        <p class="kicker">${esc(longDate(dateOf(ctx, n)))} · Today</p>
        ${ticket(ctx, n, { title: 'h2' })}
        ${startButton(ctx, n)}
        ${notice}
        ${coachLine(line)}
        ${statline(ctx)}
      </div>
      <div><h2 class="section-title">Run sheet</h2>${runSheet(ctx, n, 'swap')}</div>
    </div>`, 'today');
}

function todayDone(ctx, n, st) {
  const last = n === total(ctx);
  const line = last ? ctx.coach('finale') : ctx.coach('idleDone');
  const next = last
    ? `<div class="nextdoor"><p class="kicker">Last day</p><h3>Day 30 done.</h3>
       <a class="btn" href="#progress">See the full tally</a></div>`
    : `<a class="nextdoor" href="#day/${n + 1}"><p class="kicker">Tomorrow · ${esc(dayDate(dateOf(ctx, n + 1)))}</p>
       <h3>Day ${n + 1} · ${esc(ctx.plan[n].light ? 'Light day' : ctx.plan[n].phase)}</h3>
       <p>${ctx.plan[n].work}s work / ${ctx.plan[n].rest}s rest. Opens tomorrow.</p></a>`;
  return page(`<h1 class="sr-only">Today: Day ${n} done</h1>
    <div class="split">
      <div class="split-aside stack">
        <p class="kicker">${esc(longDate(dateOf(ctx, n)))} · Door ${n} open</p>
        ${ticket(ctx, n, { stamp: st, title: 'h2' })}
        ${coachLine(line)}
        <div class="controls"><a class="btn" href="#done/${n}">See result</a><a class="btn outline" href="#story/${n}">Story card</a></div>
        ${resultFacts(ctx, n)}
        ${statline(ctx)}
      </div>
      <div class="stack">${next}<h2 class="section-title">What you did</h2>${runSheet(ctx, n, 'record')}</div>
    </div>`, 'today');
}

function over(ctx) {
  const t = totals(ctx.program, ctx.state);
  const s = streak(ctx.program, ctx.state, ctx.now);
  const earned = ranks(ctx.program, ctx.state).filter((r) => r.earned).length;
  const shut = total(ctx) - t.workouts;
  return `<div class="wrap hero over">
    <div class="heroCopy">
      <p class="kicker">${esc(ctx.program.title)} · ${esc(ctx.program.subtitle)} · Complete</p>
      <h1>Challenge complete.</h1>
      <p>${t.workouts === total(ctx) ? `All ${total(ctx)} workouts done.` : `${plural(t.workouts, 'door')} opened. ${plural(shut, 'door')} stayed shut.`}</p>
      <div class="controls"><a class="btn" href="#progress">Full progress</a><a class="btn outline" href="#calendar">Calendar</a></div>
    </div>
    <img class="sticker" src="assets/ornament.jpg" width="302" height="296" alt="Kettlebell ornament">
  </div>
  <section class="dark band"><div class="wrap stack">
    ${coachLine(ctx.coach('finale', { day: total(ctx) }))}
    <dl class="bigstats">
      <div><dt>Workouts</dt><dd>${t.workouts}<small>/${total(ctx)}</small></dd></div>
      <div><dt>Trained</dt><dd>${Math.floor(t.minutes / 60)}<small>h</small> ${pad2(t.minutes % 60)}<small>m</small></dd></div>
      <div><dt>Best streak</dt><dd>${s.best}</dd></div>
      <div><dt>Ranks</dt><dd>${earned}<small>/${ctx.program.phases.length}</small></dd></div>
    </dl>
  </div></section>`;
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
    <b>${pad2(n)}</b><span class="door-info">${tag ? `<i class="door-tag">${tag}</i>` : ''}<small>${esc(label)}</small></span></a></li>`;
}

export function calendar(ctx) {
  const p = ctx.program;
  const t = totals(p, ctx.state);
  const s = streak(p, ctx.state, ctx.now);
  const n = ctx.dayN;
  let line;
  if (n < 1) line = ctx.coach('preStart', { day: 1 }, 'cal');
  else if (n > total(ctx)) line = ctx.coach('finale', { day: total(ctx) }, 'cal');
  else line = ctx.state.days[n] ? ctx.coach('idleDone', {}, 'cal') : ctx.coach('idle', {}, 'cal');
  const phases = p.phases.map((ph, i) => {
    const days = Array.from({ length: p.phaseLength }, (_, k) => i * p.phaseLength + k + 1).filter((d) => d <= total(ctx));
    return `<section class="phase" aria-labelledby="ph-${i}">
      <header class="phase-head"><span class="phase-no">${pad2(i + 1)}</span><h2 id="ph-${i}">${esc(ph.name)}</h2>
      <span class="phase-int">${ph.work}/${ph.rest}<span class="sr-only"> seconds work and rest</span></span></header>
      <ol class="doorgrid">${days.map((d) => doorTile(ctx, d)).join('')}</ol></section>`;
  }).join('');
  const legend = [['done', 'Done'], ['late', 'Late'], ['missed', 'Missed'], ['today', 'Today'], ['locked', 'Locked']]
    .map(([k, v]) => `<li><span class="key is-${k}" aria-hidden="true"></span>${v}</li>`).join('');
  return page(`<div class="pagehead">
      <div><p class="kicker">${shortDate(startOf(ctx))} – ${shortDate(dateOf(ctx, total(ctx)))} · ${parts(startOf(ctx)).y}</p><h1>Thirty doors.</h1></div>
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
  const head = `${back}<p class="kicker">${esc(longDate(iso))} · <span class="status status-${st}">${STATUS_LABEL[st]}</span></p>`;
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
    line = ctx.coach('done', { day: n }, 'day');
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

export const BADGE_MARK = {
  'first-door': '01', 'streak-3': '3', 'streak-7': '7', 'streak-14': '14', 'streak-30': '30',
  'no-swap-5': '5×', 'early-bird': '08', comeback: 'RE', 'light-discipline': '4L',
  'benchmark-beaten': 'PB', halfway: '15', 'ten-hours': '10H', finisher: '30',
};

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
  const segs = Array.from({ length: total(ctx) }, (_, i) => `<i${i < t.workouts ? ' class="on"' : ''}></i>`).join('');
  const lateCount = Object.values(st.days).filter((r) => r.late).length;

  const hours = `<section class="hours" aria-labelledby="hours-h">
    <p class="kicker" id="hours-h">Trained so far</p>
    <p class="bignum">${hrs}<small>h</small> ${pad2(t.minutes % 60)}<small>m</small></p>
    <p class="hours-goal">of the ${goalHrs}-hour goal · ${Math.round((t.minutes / t.goal) * 100)}%</p>
    <div class="segbar" role="progressbar" aria-labelledby="hours-h" aria-valuemin="0" aria-valuemax="${t.goal}" aria-valuenow="${t.minutes}"
      aria-valuetext="${t.minutes} of ${t.goal} minutes, ${t.workouts} workouts">${segs}</div>
    <dl class="split3"><div><dt>Strength</dt><dd>${t.strength}m</dd></div><div><dt>Cardio</dt><dd>${t.cardio}m</dd></div><div><dt>Mobility</dt><dd>${t.mobility}m</dd></div></dl>
  </section>`;

  const streakBox = `<section class="streakbox" aria-labelledby="streak-h">
    <h2 class="sr-only" id="streak-h">Streak</h2>
    <div><p class="kicker">Streak</p><p class="bignum">${s.current}</p><p>${s.current === 1 ? 'day' : 'days'} on time, in a row</p></div>
    <div><p class="kicker">Best</p><p class="bignum">${s.best}</p><p>${plural(t.workouts, 'workout')} done${lateCount ? `, ${lateCount} late` : ''}</p></div>
  </section>`;

  const ladder = rk.map((r, i) => `<li class="rung${r.earned ? ' is-earned' : ''}">
      <span class="rung-no">${pad2(i + 1)}</span><h3>${esc(r.name)}</h3>
      <span class="pips" aria-hidden="true">${Array.from({ length: r.of }, (_, k) => `<i${k < r.count ? ' class="on"' : ''}></i>`).join('')}</span>
      <span class="rung-state">${r.earned ? 'Earned' : `${r.count} of ${r.of}`}</span></li>`).join('');

  const badgeList = bd.map((b) => `<li class="badge${b.earned ? ' is-earned' : ''}">
      <span class="badge-mark" aria-hidden="true">${esc(BADGE_MARK[b.id] || b.name.slice(0, 2).toUpperCase())}</span>
      <h3>${esc(b.name)}</h3><p>${esc(b.desc)}</p><span class="badge-state">${b.earned ? 'Earned' : 'Locked'}</span></li>`).join('');

  const fmt = (v, u) => (v === null ? '<span class="muted">—</span>' : `${v} <small>${esc(u)}</small>`);
  const anyBench = bm.some((b) => b.first !== null);
  const benchDays = p.benchmarkDays.join(', ');
  const bench = anyBench
    ? `<table class="table"><caption class="sr-only">Benchmarks, first versus latest</caption>
      <thead><tr><th scope="col">Test</th><th scope="col">First</th><th scope="col">Latest</th><th scope="col">Change</th></tr></thead>
      <tbody>${bm.map((b) => `<tr><th scope="row">${esc(b.name)}</th><td>${fmt(b.first, b.unit)}</td><td>${fmt(b.latest, b.unit)}</td>
        <td>${b.delta === null ? '<span class="muted">—</span>' : `<span class="delta ${b.delta > 0 ? 'up' : b.delta < 0 ? 'down' : ''}">${b.delta > 0 ? '+' : ''}${b.delta}</span> ${b.delta > 0 ? 'better' : b.delta < 0 ? 'worse' : 'same'}`}</td></tr>`).join('')}</tbody></table>
      <p class="fine">Tests run on days ${benchDays}. Enter results after the workout.</p>`
    : `<div class="empty"><p class="empty-title">No tests logged yet.</p>
      <p>Benchmarks run on days ${benchDays}: max push-ups, squats in 60 seconds, plank hold, deep squat hold.</p>
      ${coachLine(ctx.coach('start', {}, 'bench'), 'coach-compact')}</div>`;

  const hist = Object.keys(st.days).map(Number).sort((a, b) => a - b);
  const history = hist.length
    ? `<ol class="history">${hist.map((n) => {
      const r = st.days[n];
      const sw = Object.keys(r.swaps || {}).length;
      return `<li><a href="#day/${n}"><b class="history-day">${pad2(n)}</b>
        <span class="history-date">${esc(dayDate(dateOf(ctx, n)))}</span>
        <span class="status status-${r.late ? 'late' : 'done'}">${r.late ? 'Late' : 'On time'}</span>
        <span class="history-swaps">${sw ? plural(sw, 'swap') : 'No swaps'}</span></a>
        ${r.notes ? `<p class="history-note">${esc(r.notes)}</p>` : ''}</li>`;
    }).join('')}</ol>`
    : `<div class="empty"><p class="empty-title">Nothing here yet.</p><p>Every finished workout lands in this list.</p>
      ${coachLine(ctx.coach('idle', {}, 'history'), 'coach-compact')}
      <a class="btn" href="#today">Open today</a></div>`;

  return page(`<div class="pagehead"><div><p class="kicker">The tally</p><h1>Progress.</h1></div>
      <p class="pagehead-meta">Rank: <b>${esc(rankTitle(ctx))}</b></p></div>
    <div class="progress-top">${hours}${streakBox}</div>
    <section class="section" aria-labelledby="ranks-h"><h2 class="section-title" id="ranks-h">Rank ladder</h2>
      <p class="muted">One rank per phase. Open all five of its doors, on time or late.</p><ol class="ladder">${ladder}</ol></section>
    <section class="section" aria-labelledby="badges-h"><h2 class="section-title" id="badges-h">Badges <span class="count-pill">${bd.filter((b) => b.earned).length}/${bd.length}</span></h2>
      <ul class="badges">${badgeList}</ul></section>
    <div class="split even">
      <section class="section" aria-labelledby="bench-h"><h2 class="section-title" id="bench-h">Benchmarks</h2>${bench}</section>
      <section class="section" aria-labelledby="hist-h"><h2 class="section-title" id="hist-h">History</h2>${history}</section>
    </div>`, 'progress');
}

// ---------- settings ----------

export function settings(ctx) {
  const p = ctx.program;
  const st = ctx.state;
  const ui = ctx.ui || {};
  const voices = [['savage', 'Savage', 'Profane tough love. The default.'], ['clean', 'Clean radio', 'Same bite, no swearing.']];
  const sample = (v) => (p.coach[v] && p.coach[v].idle ? p.coach[v].idle[0].replace('{day}', String(clampDay(ctx, ctx.dayN))) : '');
  const voiceHtml = voices.map(([v, name, desc]) => `<label class="choice">
      <input type="radio" name="voice" value="${v}"${st.settings.voice === v ? ' checked' : ''}>
      <span class="choice-body"><strong>${name}</strong> <span class="muted">${desc}</span><q>${esc(sample(v))}</q></span></label>`).join('');
  const toggle = (name, label, hint) => `<label class="toggle">
      <input type="checkbox" role="switch" name="${name}"${st.settings[name] ? ' checked' : ''}>
      <span class="toggle-track" aria-hidden="true"></span>
      <span class="toggle-label">${label}<small>${hint}</small></span>
      <span class="toggle-state" aria-hidden="true">${st.settings[name] ? 'On' : 'Off'}</span></label>`;
  const start = startOf(ctx);
  const reset = ui.resetArmed
    ? `<div class="confirm" role="alert"><p><b>Sure?</b> This erases every door, streak, benchmark and note on this device and rolls a new plan. Export a backup first if you want to keep it.</p>
       <div class="controls"><button type="button" class="btn danger" data-act="reset-confirm">Erase everything</button>
       <button type="button" class="btn outline" data-act="reset-cancel">Keep my progress</button></div></div>`
    : '<button type="button" class="btn outline" data-act="reset-arm">Reset progress</button>';
  const msg = ui.importError
    ? `<p class="form-msg is-error" role="alert">${esc(String(ui.importError).replace(/\.+$/, ''))}. Nothing was changed.</p>`
    : ui.importOk ? `<p class="form-msg is-ok" role="status">${esc(ui.importOk)}</p>` : '';
  const dateMsg = ui.dateMsg ? `<p class="form-msg is-ok" role="status">${esc(ui.dateMsg)}</p>` : '';
  return page(`<div class="pagehead"><div><p class="kicker">This device only</p><h1>Settings.</h1></div></div>
    <div class="settings">
      <div class="settings-col">
        <section class="setting" aria-labelledby="voice-h"><h2 id="voice-h">Coach voice</h2>
          <fieldset><legend class="sr-only">Coach voice</legend><div class="choices">${voiceHtml}</div></fieldset></section>
        <section class="setting" aria-labelledby="cues-h"><h2 id="cues-h">Cues</h2>
          ${toggle('sound', 'Sound', 'Beeps on the last three seconds and transitions.')}
          ${toggle('vibrate', 'Vibration', 'Buzz on transitions, where the phone supports it.')}</section>
        <section class="setting" aria-labelledby="date-h"><h2 id="date-h">Start date</h2>
          <p>Day 1 is <b>${esc(longDate(start))}</b>${st.startDate ? '' : ' (the program default)'}. Day N is always Day 1 plus N − 1.</p>
          <form class="controls" data-form="startdate"><label class="field"><span>Day 1</span><input type="date" name="startDate" value="${esc(start)}" min="${DATE_MIN}" max="${DATE_MAX}" required></label>
            <button type="submit" class="btn" name="setDate">Set date</button>
            <button type="button" class="btn outline" data-act="start-today">Start today</button>
            ${st.startDate ? '<button type="button" class="btn outline" data-act="start-default">Use default</button>' : ''}</form>
          ${dateMsg}
          <p class="fine">Pick a date between ${shortDate(DATE_MIN)}, ${DATE_MIN.slice(0, 4)} and ${shortDate(DATE_MAX)}, ${DATE_MAX.slice(0, 4)}. Moving the start date re-maps which date each day falls on. Finished days stay finished.</p></section>
      </div>
      <div class="settings-col">
        <section class="setting" aria-labelledby="backup-h"><h2 id="backup-h">Backup</h2>
          <p>Progress lives in this browser only. Export a file now and then; import it on a new phone.</p>
          <div class="controls"><button type="button" class="btn" data-act="export">Export backup</button>
            <label class="btn outline file">Import backup<input type="file" name="import" accept="application/json,.json"></label></div>
          ${msg}</section>
        <section class="setting" aria-labelledby="reset-h"><h2 id="reset-h">Reset</h2>${reset}</section>
        <section class="setting about" aria-labelledby="about-h"><h2 id="about-h">About · fork this</h2>
          <p>${esc(p.title)} is a free, no-account, 30-day home workout challenge. Fork the repo, edit <code>js/program.js</code>, switch on GitHub Pages, and run your own December.</p>
          <a class="btn outline" href="https://github.com/Shady-C/fitmas" rel="noopener">Fork on GitHub</a></section>
      </div>
    </div>`, 'settingsview');
}

// ---------- player, done, story ----------
// They live in views-session.js to keep this file a manageable size.

export { player, done, story } from './views-session.js';
