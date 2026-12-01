// Fitmas crew rules. Pure: no DOM, no network. `now` is always a Date.
// crewStats builds the row this device publishes to crew_stats (column names match the table).

import { streak, completedDays, dayNumber, startDateOf, toISODate, dateOfDay } from './progress.js';
import { sessionStarted } from './player.js';

const onTime = (state, n) => !!(state.days && state.days[n] && !state.days[n].late);

export function crewStats(program, state, now, tz) {
  const total = program.totalDays;
  const start = startDateOf(program, state);
  const today = dayNumber(start, now);
  const { current, best } = streak(program, state, now);
  const done = completedDays(program, state);
  const finished = done.length === total;

  // The latest day, up to today, that counts on time: the end of the current streak when there
  // is one, so the server's staleness rule (today or yesterday in `tz`) agrees with streak().
  let last = null;
  for (let n = Math.min(today, total); n >= 1; n--) {
    if (onTime(state, n)) { last = dateOfDay(start, n); break; }
  }

  const rec = today >= 1 && today <= total ? state.days[today] : null;
  const s = state.session;
  let status;
  let at = null;
  if (today < 1) status = 'not_started';
  else if (rec) { status = 'done'; at = rec.completedAt ?? null; }
  else if (finished) status = 'done';
  else if (sessionStarted(s) && s.day === today) { status = 'in_progress'; at = now.toISOString(); }
  else if (done.length === 0 && !sessionStarted(s)) status = 'not_started';
  else status = 'not_yet';

  return {
    current_streak: current,
    best_streak: best,
    lifetime_best: Math.max(typeof state.lifetimeBest === 'number' ? state.lifetimeBest : 0, best),
    days_done: done.length,
    total_days: total,
    finished,
    last_on_time_date: last,
    today_date: toISODate(now),
    today_status: status,
    today_at: at,
    tz,
  };
}

const MEDALS = ['gold', 'silver', 'bronze'];

export function rankCrew(rows) {
  return [...rows]
    .sort((a, b) => (Number(!!b.finished) - Number(!!a.finished))
      || ((b.current_streak || 0) - (a.current_streak || 0))
      || ((b.days_done || 0) - (a.days_done || 0))
      || String(a.display_name ?? '').localeCompare(String(b.display_name ?? '')))
    .map((r, i) => ({ ...r, rank: i + 1, medal: MEDALS[i] ?? null }));
}

// The board's stand-in when the crew is empty: always trained, streak = the viewer's day number.
export function coachRow(program, state, now) {
  const total = program.totalDays;
  const n = Math.max(0, Math.min(dayNumber(startDateOf(program, state), now), total));
  return {
    user_id: null,
    display_name: 'The Coach',
    current_streak: n,
    best_streak: n,
    days_done: n,
    total_days: total,
    finished: false,
    today_status: 'done',
    today_at: null,
    is_self: false,
    is_coach: true,
  };
}

export function canNudge(row, nudgedToday) {
  if (!row || row.is_self || row.is_coach || !row.user_id) return false;
  if (row.finished) return false; // nothing left to train
  if (row.today_status !== 'not_yet') return false;
  return !(nudgedToday && nudgedToday.has(row.user_id));
}
