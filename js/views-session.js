// Fitmas session screens: the guided player, the result (done) screen and the story card.
// Pure like views.js: every view is (ctx) => htmlString, no DOM access, renders in Node.
// The live timer, progress fill and time-left text are updated in place by app.js; these
// templates only describe a moment (segment, paused/running, confirm state).

import { buildTimeline } from './plan.js';
import { streak, ranks, totals, badges } from './progress.js';
import { demoBand } from './views-demo.js';
import { chip } from './views-ui.js';
import { icon, BADGE_ICON } from './icons.js';
import {
  esc, pad2, clock, plural, total, inRange, clampDay, dateOf, dayPlanFor, isTest,
  rankEarned, rankLabel, page, coachLine, shortDate, allDone, signInForms,
} from './views.js';

// ---------- shared model (also used by app.js for in-place updates) ----------

const BLOCKS = ['warmup', 'strength', 'hiit', 'mobility'];
const blockName = (id, light) => ({ warmup: 'Warm-up', strength: 'Strength', hiit: light ? 'Gentle cardio' : 'HIIT', mobility: 'Mobility' }[id]);

export function sessionTimeline(ctx, day) {
  return buildTimeline(ctx.program, dayPlanFor(ctx, day));
}

// Where a stored session snapshot points, clamped to the timeline.
export function sessionPosition(timeline, session) {
  const last = timeline.length - 1;
  const index = Number.isInteger(session.index) ? Math.min(Math.max(session.index, 0), last) : 0;
  const full = timeline[index].seconds;
  const r = session.remaining;
  const remaining = typeof r === 'number' && Number.isFinite(r) && r >= 0 ? Math.min(r, full) : full;
  return { index, remaining };
}

// Whole-workout progress: total, seconds left, and per-block fill fractions.
export function progressModel(timeline, index, remaining, done = false) {
  const blocks = BLOCKS.map((id) => ({ id, seconds: 0, elapsed: 0 }));
  const byId = Object.fromEntries(blocks.map((b) => [b.id, b]));
  let left = 0;
  timeline.forEach((seg, k) => {
    const b = byId[seg.block];
    b.seconds += seg.seconds;
    if (done || k < index) b.elapsed += seg.seconds;
    else if (k === index) { b.elapsed += seg.seconds - remaining; left += remaining; } else left += seg.seconds;
  });
  const sum = blocks.reduce((a, b) => a + b.seconds, 0);
  return {
    total: sum,
    left: done ? 0 : left,
    blocks: blocks.map((b) => ({ ...b, fill: b.seconds ? Math.min(1, Math.max(0, b.elapsed / b.seconds)) : 0 })),
  };
}

export const mmss = (sec) => {
  const s = Math.max(0, Math.ceil(sec - 1e-9));
  return `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
};

function slotsIn(timeline, block) {
  return new Set(timeline.filter((s) => s.block === block && s.kind === 'work').map((s) => s.slot)).size;
}

function segLabel(timeline, seg, light) {
  const parts = [blockName(seg.block, light)];
  if (seg.rounds > 1) parts.push(`Round ${seg.round} of ${seg.rounds}`);
  const slots = slotsIn(timeline, seg.block);
  if (slots > 1) parts.push(`${seg.slot + 1}/${slots}`);
  return parts.join(SEP);
}
// The player's label parts: the space before each dot never breaks, so a wrapped line never starts with one.
const SEP = '\u00a0· ';

// Badges and ranks earned but not yet in state.badgesSeen. Rank ids are 'rank-<phase index>'.
export function freshAwards(program, state, now) {
  const seen = new Set(state.badgesSeen || []);
  const all = ranks(program, state);
  const rk = all
    .map((r, k) => ({ id: `rank-${r.index}`, kind: 'rank', name: r.name, desc: `Rank ${k + 1} of ${all.length}: ${r.of === 1 ? 'the' : `all ${r.of}`} ${r.name} ${r.of === 1 ? 'door' : 'doors'} open.`, mark: pad2(k + 1), earned: r.earned }));
  const bd = badges(program, state, now)
    .map((b) => ({ id: b.id, kind: 'badge', name: b.name, desc: b.desc, mark: b.mark, earned: b.earned }));
  return [...rk, ...bd].filter((a) => a.earned && !seen.has(a.id));
}

// The day a #done/N or #story/N screen is about: N if valid, else the session's day, else today.
export function resultDay(ctx) {
  const n = Number(ctx.param);
  if (ctx.param !== null && ctx.param !== '' && inRange(ctx, n)) return n;
  const s = ctx.state.session;
  if (s && inRange(ctx, s.day)) return s.day;
  return clampDay(ctx, ctx.dayN);
}

function notFinished(ctx, n, what) {
  return page(`<div class="narrow stack"><p class="kicker">${esc(what)}</p><h1>Day ${n} isn't finished.</h1>
    <p>Finish the workout first. The ${esc(what.toLowerCase())} unlocks when the last stretch is done.</p>
    <div class="controls"><a class="btn" href="#day/${n}">Open day ${n}</a><a class="btn outline" href="#today">Back to Today</a></div></div>`);
}

// ---------- player ----------

// Where app.js writes a message while the player shows (a Skip quip, a save warning): in the coach line's
// place when that shows and the message fits it, else in the next-up row, or on short screens over the cue. Empty in the markup; app.js keeps the node across
// patches (data-keep), so a message neither flickers nor is announced twice.
const quipSlot = (where) => `<p class="pl-quip" role="status" data-keep="quip-${where}"></p>`;

export function player(ctx) {
  const s = ctx.state.session;
  if (!s || !inRange(ctx, s.day)) {
    return page(`<div class="narrow stack"><p class="kicker">Player</p><h1>No workout running.</h1>
      <p>Start today's workout from the Today screen and the timer takes it from there.</p>
      <a class="btn" href="#today">Back to Today</a></div>`);
  }
  const tl = sessionTimeline(ctx, s.day);
  const dp = ctx.plan[s.day - 1];
  const ui = (ctx.ui && ctx.ui.player) || {};
  const status = ui.status === 'running' || ui.status === 'paused' ? ui.status : 'ready';
  const { index, remaining } = sessionPosition(tl, s);
  const seg = tl[index];
  const next = tl[index + 1] || null;
  const resumed = typeof ui.resumed === 'boolean' ? ui.resumed : index > 0 || remaining < seg.seconds;
  // Late only if the workout was started after its own date (crossing midnight mid-workout is not).
  const late = !s.practice && typeof s.startedOn === 'string' && s.startedOn > dateOf(ctx, s.day);
  const isRest = seg.kind === 'rest';
  const vars = { day: s.day };

  // Top strip: whole-workout bar, current block, time left.
  const pm = progressModel(tl, index, remaining);
  const bar = pm.blocks.map((b) => `<span class="pbar-block${b.id === seg.block ? ' is-current' : ''}" style="flex-grow:${b.seconds}">`
    + `<i class="pbar-fill" data-fill="${b.id}" style="width:${(b.fill * 100).toFixed(2)}%"></i></span>`).join('');
  const who = s.practice ? `${ctx.program.title} · Practice run · Day ${s.day} · not recorded`
    : `${ctx.program.title} · Day\u00a0${s.day}\u00a0of\u00a0${total(ctx)}${late ? ' · make-up' : ''}`;
  // Quit keeps its place while the confirm is open (css hides it), so the header never moves.
  const quitBtn = '<button type="button" class="pl-quit" data-act="pl-quit">Quit<span class="sr-only"> workout</span></button>';
  const top = `<div class="pl-whorow"><p class="pl-who">${esc(who)}</p>${quitBtn}</div>
    <div class="pbar" data-pbar role="progressbar" aria-label="Whole workout" aria-valuemin="0" aria-valuemax="${pm.total}"
      aria-valuenow="${Math.round(pm.total - pm.left)}" aria-valuetext="${esc(blockName(seg.block, dp.light))}, ${mmss(pm.left)} left">${bar}</div>
    <p class="pl-meta"><span class="pl-block">${esc(blockName(seg.block, dp.light))}</span><span><b data-left>${mmss(pm.left)}</b> left</span></p>`;

  // Live region: what is happening now. Changes only on segment, pause and side switch.
  const target = isRest && next ? next : seg;
  // At rest the headline is the move coming up (its clip loops under it); "Rest" is the label.
  let kicker = isRest ? 'Rest' : segLabel(tl, seg, dp.light);
  // Paused: the stamp on the timer says it, so the label only tells screen readers (no PAUSED twice).
  if (status === 'paused') kicker = `<span class="sr-only">Paused${SEP}</span>${esc(kicker)}`;
  else if (status === 'ready') kicker = esc(`${resumed ? 'Ready to resume' : 'Ready'}${SEP}${kicker}`);
  else kicker = esc(kicker);
  let side = '';
  if (!isRest && seg.perSide) {
    const second = remaining <= seg.seconds / 2;
    side = second
      ? `<p class="pl-side is-second${ui.flash ? ' is-flash' : ''}">Switch sides<span class="pl-side-sub"> · side 2 of 2</span></p>`
      : `<p class="pl-side">Side 1 of 2<span class="pl-side-sub"> · switch at ${clock(Math.floor(seg.seconds / 2))}</span></p>`;
  }
  const upNextAt = isRest && next ? `<p class="pl-upnext">${chip('Next', 'line')} <span class="pl-upnext-at">${esc(segLabel(tl, next, dp.light))}</span></p>` : '';
  const live = `<p class="pl-label">${kicker}</p>${upNextAt}<h1 class="pl-name">${esc(isRest ? (next ? next.name : 'Rest') : seg.name)}</h1>${side}`;
  const paused = status === 'paused' ? '<p class="pl-paused" aria-hidden="true">Paused</p>' : '';

  const wakeNote = ui.wakeNote && status !== 'running'
    ? '<p class="pl-note">Your screen may dim. Set Auto-Lock to Never while you train.</p>' : '';
  // The note sits over the cue (css) rather than in its place, so pausing never resizes the clip.
  // With a clip, its How to text twin ends the cue (shown only when the clip has no room, css).
  const band = ctx.demos ? demoBand(ctx.demos, isRest ? next : seg, { status }) : null;
  const howtoText = band && band.has ? band.howto : '';
  const cue = `${wakeNote}${target.cue || howtoText ? `<p class="pl-cue">${esc(target.cue)}${howtoText ? ` ${howtoText}` : ''}</p>` : ''}`;
  // Work: "Next up" and what follows. Rest: the move after the one coming up, as "Then ...".
  let upNext = '';
  let upKey = 'Next up';
  if (!isRest) {
    if (!next) upNext = 'Last one. Then you are done.';
    else if (next.kind === 'rest') {
      const after = tl[index + 2];
      upNext = `Rest ${clock(next.seconds)}${after ? `, then ${after.name}` : ''}`;
    } else upNext = next.name;
  } else if (tl[index + 2]) {
    const after = tl[index + 2];
    upKey = 'Then';
    upNext = after.kind === 'rest' ? `Rest ${clock(after.seconds)}` : after.name;
  }
  const nextHtml = upNext ? `<p class="pl-next">${chip(upKey, 'line')} ${esc(upNext)}</p>` : '';

  let line;
  if (ui.short) line = ctx.coach('skip', vars, 'short');
  else if (ui.confirmQuit) line = ctx.coach('quit', vars, `quit-${index}`); // the coach has a word about quitting
  else if (status === 'paused') line = ctx.coach('pause', vars, `pause-${index}`);
  else if (status === 'ready') {
    if (late) line = ctx.coach('makeup', vars, 'player');
    else if (dp.light && !resumed) line = ctx.coach('lightDay', vars, 'player');
    else line = ctx.coach('start', vars, resumed ? `resume-${index}` : 'player');
  } else line = ctx.coach(isRest ? 'rest' : 'work', vars, `seg-${index}`);

  const mainLabel = status === 'running' ? 'Pause' : status === 'paused' ? 'Resume' : resumed ? 'Resume' : 'Go';
  // Each label sits in .pl-btn-t, sized against its button (--len: characters) so even a wide
  // fallback face never clips it.
  const controls = `<button type="button" class="pl-btn pl-side-btn" data-act="pl-back"${index === 0 ? ' aria-disabled="true"' : ''}>
      <span class="pl-btn-t"><span class="pl-chev" aria-hidden="true">&lsaquo; </span>Back<span class="sr-only"> to the previous move</span></span></button>
    <button type="button" class="pl-btn pl-main" data-act="pl-toggle"><span class="pl-btn-t" style="--len:${mainLabel.length}">${mainLabel}<span class="sr-only"> workout</span></span></button>
    <button type="button" class="pl-btn pl-side-btn" data-act="pl-skip"><span class="pl-btn-t">Skip<span class="sr-only"> to the next move</span><span class="pl-chev" aria-hidden="true"> &rsaquo;</span></span></button>`;
  // The quit confirm replaces the controls (css lays it over them and hides Back / Pause / Skip): Keep going
  // where Back and Pause were, Quit where Skip was, the question and the saved-spot line above. While it is
  // closed the same text sits there hidden (aria-hidden, no buttons), so app.js (reserveBelow) can keep its
  // room under the timer in every state and opening it moves nothing.
  const quitQ = s.practice ? 'Quit this practice run?' : 'Quit this workout?';
  const quitNote = s.practice ? 'Quitting ends this practice run.' : `Your spot is saved. ${s.day === ctx.dayN ? 'Today' : `Day ${s.day}`} will offer to resume.`;
  const quitText = (tag) => `<div class="pl-confirm-text"><${tag} class="pl-confirm-q">${quitQ}</${tag}><p class="pl-confirm-note">${quitNote}</p></div>`;
  // Skipped to the end: the same panel says the day was not logged, with Go again / Later.
  const short = ui.short && !s.practice
    ? `<div class="pl-confirm" role="alert"><div class="pl-confirm-text"><h2 class="pl-confirm-q">That didn't count.</h2>
        <p class="pl-confirm-note">You worked ${clock(Math.floor(ui.short.worked))} of the ${clock(Math.ceil(ui.short.need))} needed. Not logged.</p></div><div class="pl-confirm-btns">
        <button type="button" class="pl-btn pl-main" data-act="pl-again"><span class="pl-btn-t" style="--len:8">Go again</span></button>
        <button type="button" class="pl-btn pl-side-btn" data-act="pl-leave"><span class="pl-btn-t" style="--len:4.5">Later<span class="sr-only">: Day ${s.day} stays open</span></span></button></div></div>`
    : '';
  const quit = short || (ui.confirmQuit
    ? `<div class="pl-confirm" role="alert">${quitText('h2')}<div class="pl-confirm-btns">
        <button type="button" class="pl-btn pl-main" data-act="pl-keep"><span class="pl-btn-t" style="--len:10">Keep going</span></button>
        <button type="button" class="pl-btn pl-side-btn" data-act="pl-quit-confirm"><span class="pl-btn-t">Quit<span class="sr-only"> ${s.practice ? 'the practice run' : 'the workout'}</span></span></button></div></div>`
    : `<div class="pl-confirm is-sizer" aria-hidden="true">${quitText('p')}</div>`);

  // One screen, no scrolling: the controls sit at the bottom, the clock takes what is left, and
  // short screens drop the cue and coach line first (css). .pl-flash is the full-player flash on
  // a segment change; app.js toggles it, so it is not a [data-part].
  // Exercise demos (only when ctx.demos is set): the current move's clip at work, the next
  // move's at rest. data-key lets app.js keep the same <video> while the clip stays the same.
  const demoPart = band ? `<div class="pl-demo" data-part="demo" data-key="${band.key}">${band.html}</div>
    ` : '';
  const cls = ['player', isRest ? 'is-rest' : 'is-work', `is-${status}`, ui.confirmQuit || short ? 'is-confirm' : '', band && band.has ? 'has-demo' : ''].filter(Boolean).join(' ');
  return `<section class="wrap page playerpage"><div class="${cls}" data-player>
    <i class="pl-flash" aria-hidden="true"></i>
    <div class="pl-top" data-part="top">${top}</div>
    <div class="pl-live" data-part="live" aria-live="polite">${live}</div>
    ${demoPart}<div class="pl-cuebox" data-part="cue">${cue}${quipSlot('cue')}</div>
    <div class="pl-clock" data-part="clock">${paused}<p class="timer" role="timer" data-timer>${mmss(remaining)}</p></div>
    <div class="pl-nextbox" data-part="next">${nextHtml}${quipSlot('next')}</div>
    <div class="pl-coach" data-part="coach">${coachLine(line, 'coach-compact')}${quipSlot('coach')}</div>
    <div class="pl-quitbox" data-part="quit">${quit}</div>
    <div class="pl-controls" data-part="controls">${controls}</div>
  </div></section>`;
}

// ---------- done ----------

const SLOT_LABEL = (ctx, key, light) => {
  const i = Number(key.slice(1));
  if (key[0] === 's') return ctx.program.patterns[i] ? ctx.program.patterns[i].label : key;
  return light ? `Gentle cardio ${i === 0 ? 'A' : 'B'}` : `Interval ${i === 0 ? 'A' : 'B'}`;
};

// One award leads the screen (the highest new rank if any, else the first); the others wait in a closed "N more".
function awardsBlock(list) {
  if (!list.length) return '';
  // The lead award is a card with a 48px icon. The rest are light rows (24px icon, name, one line), their
  // kind kept for screen readers. Ranks have no badge id: they get the chevrons.
  const item = (a, lead) => `<li class="award award-${a.kind}">
      ${icon(a.kind === 'rank' ? 'rank' : BADGE_ICON[a.id], lead ? 48 : 24)}
      <div><p class="award-kind${lead ? '' : ' sr-only'}">${a.kind === 'rank' ? 'New rank' : 'New badge'}</p><h3>${esc(a.name)}</h3><p>${esc(a.desc)}</p></div></li>`;
  const k = list.map((a) => a.kind).lastIndexOf('rank');
  const lead = list[k < 0 ? 0 : k];
  const rest = list.filter((a) => a !== lead);
  const more = rest.length ? `<details class="awards-more"><summary>${rest.length} more ${rest.length === 1 ? 'award' : 'awards'}</summary><ul class="awardlist">${rest.map((a) => item(a, false)).join('')}</ul></details>` : '';
  return `<section class="awards" aria-labelledby="awards-h"><h2 class="section-title" id="awards-h">Just earned</h2><ul class="awardlist">${item(lead, true)}</ul>${more}</section>`;
}

function benchForm(ctx, n) {
  const saved = ctx.state.benchmarks[n] || {};
  const ui = ctx.ui || {};
  const draft = ui.benchDraft || null;
  const rows = ctx.program.benchmarks.map((b) => {
    const v = draft && typeof draft[b.id] === 'string' ? draft[b.id] : typeof saved[b.id] === 'number' ? String(saved[b.id]) : '';
    return `<div class="bench-row"><label for="bench-${b.id}"><strong>${esc(b.name)}</strong> <span class="muted">(${esc(b.unit)})</span></label>
      <p class="fine" id="bench-${b.id}-how">${esc(b.how)}</p>
      <input id="bench-${b.id}" name="bench-${b.id}" type="number" inputmode="numeric" min="0" max="999" step="1" value="${esc(v)}" aria-describedby="bench-${b.id}-how"></div>`;
  }).join('');
  const msg = ui.benchError
    ? `<p class="form-msg is-error" role="alert">${esc(ui.benchError)}</p>`
    : ui.benchOk ? `<p class="form-msg is-ok" role="status">${esc(ui.benchOk)}</p>` : '';
  return `<section class="section bench" aria-labelledby="bench-h"><h2 class="section-title" id="bench-h">Test day</h2>
    <p>Optional, about five minutes. Do each test once, then log the number. Leave a box empty to skip it.</p>
    <form class="bench-form" data-form="bench" data-day="${n}" novalidate>${rows}
      <button type="submit" class="btn">Save results</button>${msg}</form></section>`;
}

// An invited visitor who is signed out: the coach asks them to sign in to join the inviter's board.
function invitePrompt(ctx) {
  const c = ctx.ui && ctx.ui.cloud;
  if (!c || c.mode !== 'signed-out' || !c.ready || !c.pendingInvite) return '';
  const msg = ctx.ui.cloudMsg && ctx.ui.cloudMsg.error ? `<p class="form-msg is-error" role="alert">${esc(ctx.ui.cloudMsg.text)}</p>` : '';
  const body = `<h2 class="sr-only" id="cloud-h">Sign in</h2>
    ${coachLine(`Sign in to show up on ${c.pendingInviteName || 'your friend'}’s board.`, 'coach-compact')}
    ${signInForms(ctx, { keepCode: true })}${msg}`;
  return `<section class="invite-prompt stack" aria-labelledby="cloud-h"${ctx.ui.cloudBusy ? ' aria-busy="true"' : ''}>${
    ctx.ui.cloudBusy ? body.replace(/<button /g, '<button aria-disabled="true" ') : body}</section>`;
}

export function done(ctx) {
  const n = resultDay(ctx);
  const rec = ctx.state.days[n];
  if (!rec) return notFinished(ctx, n, 'Result');
  const p = ctx.program;
  const last = n === total(ctx);
  const dp = ctx.plan[n - 1];
  const t = totals(p, ctx.state);
  const cur = streak(p, ctx.state, ctx.now).current;
  // Streak lines only on the screen for today's door: an older day's result is not today's streak.
  const vars = n === ctx.dayN ? { day: n } : { day: n, streak: 0 };
  const title = rec.late ? `Day ${n}, made up.` : `Day ${n}. Done.`;
  const line = last && allDone(ctx) ? ctx.coach('finale', vars, 'done')
    : rec.late ? ctx.coach('makeup', vars, 'done') : ctx.coach('done', vars, 'done');
  const fresh = ctx.ui && ctx.ui.fresh && ctx.ui.fresh.day === n ? ctx.ui.fresh.list : freshAwards(p, ctx.state, ctx.now);
  const swapKeys = Object.keys(rec.swaps || {});
  const swaps = swapKeys.length
    ? `${plural(swapKeys.length, 'swap')}: ${swapKeys.map((k) => SLOT_LABEL(ctx, k, dp.light)).join(', ')}`
    : 'None. Stuck to the plan.';
  const ui = ctx.ui || {};
  const notesMsg = ui.notesOk ? esc(ui.notesOk) : '';
  return page(`<div class="narrow stack recapview">
    <p class="kicker">${esc(shortDate(dateOf(ctx, n)))} · ${esc(dp.light ? 'Light day' : dp.phase)} · ${rec.late ? 'Made up late' : 'On time'}</p>
    <h1>${title}</h1>
    ${coachLine(line)}
    ${awardsBlock(fresh)}
    <dl class="bigstats recap-stats">
      <div><dt>Day</dt><dd>${n}<small>/${total(ctx)}</small></dd></div>
      <div><dt>Streak</dt><dd>${cur}<small> ${cur === 1 ? 'day' : 'days'}</small></dd></div>
      <div><dt>Minutes</dt><dd>${t.minutes}<small>/${t.goal}</small></dd></div>
      <div><dt>Rank</dt><dd class="recap-rank">${esc(rankLabel(ctx))}</dd></div>
    </dl>
    ${invitePrompt(ctx)}
    <dl class="facts"><div class="facts-wide"><dt>Swaps used</dt><dd>${esc(swaps)}</dd></div></dl>
    <section class="notes" aria-labelledby="notes-h"><h2 class="section-title" id="notes-h">Notes</h2>
      <form data-form="notes" data-day="${n}" class="stack">
        <label class="sr-only" for="notes">Notes for day ${n}</label>
        <textarea id="notes" name="notes" rows="4" maxlength="2000" placeholder="How did it feel? Anything to remember for next time?">${esc(rec.notes)}</textarea>
        <div class="controls"><button type="submit" class="btn outline">Save notes</button>
        <p class="form-status" role="status" data-notes-msg>${notesMsg}</p></div>
      </form></section>
    ${isTest(ctx, n) ? benchForm(ctx, n) : ''}
    <div class="controls recap-actions"><a class="btn lime" href="#story/${n}">Story card</a><a class="btn outline" href="#today">Back to Today</a></div>
  </div>`, 'doneview');
}

// ---------- story ----------

export function storyData(ctx, n) {
  const dp = ctx.plan[n - 1];
  const title = rankEarned(ctx);
  const iso = dateOf(ctx, n);
  const cur = streak(ctx.program, ctx.state, ctx.now).current;
  const done = Object.keys(ctx.state.days).filter((k) => Number(k) <= total(ctx)).length;
  return {
    day: n,
    phase: dp.light ? 'Light day' : dp.phase,
    streak: cur,
    streakLabel: cur >= 1 ? `${cur}-day streak` : `${done} of ${total(ctx)} done`,
    rank: title,
    title: ctx.program.title,
    subtitle: ctx.program.subtitle,
    dateLabel: `${shortDate(iso)} ${iso.slice(0, 4)}`,
  };
}

export function story(ctx) {
  const n = resultDay(ctx);
  if (!ctx.state.days[n]) return notFinished(ctx, n, 'Story card');
  const d = storyData(ctx, n);
  const label = `${d.title} story card: day ${pad2(n)} done, ${d.phase}, ${d.streakLabel}${d.rank ? `, rank ${d.rank}` : ''}.`;
  return page(`<div class="narrow stack storyview">
    <a class="link back" href="#done/${n}"><span aria-hidden="true">&larr;</span> Result</a>
    <p class="kicker">Day ${n} · Share it or keep it</p>
    <h1>Story card.</h1>
    <canvas class="story" width="1080" height="1920" role="img" aria-label="${esc(label)}" data-story="${n}">${esc(label)}</canvas>
    <div class="controls story-actions">
      <button type="button" class="btn" data-act="story-download">Download PNG</button>
      <button type="button" class="btn outline" data-act="story-share" hidden>Share</button>
      <a class="btn outline" href="#today">Back to Today</a>
    </div>
    <p class="fine">1080 × 1920, sized for stories. Saves as fitmas-day-${pad2(n)}.png.</p>
  </div>`, 'storypage');
}
