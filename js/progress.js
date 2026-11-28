// Fitmas progress logic. Pure: no DOM, no storage. `now` is always a Date.
// All dates are the device's LOCAL calendar dates, 'YYYY-MM-DD'.

import { sessionStarted } from './player.js';
import { dayConfig, daySeconds } from './plan.js';

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

// 30 -> 'thirty', 21 -> 'twenty-one'; 100 and up stay digits. Lower case.
export function countWord(n) {
  if (!Number.isInteger(n) || n < 0 || n > 99) return String(n);
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
}
const Cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);

const pad = (n) => String(n).padStart(2, '0');

export function toISODate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Days since the Unix epoch for a 'YYYY-MM-DD' string. UTC math keeps it DST-safe.
function epochDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

export function startDateOf(program, state) {
  return (state && state.startDate) ?? program.startDate;
}

export function dateOfDay(startDate, n) {
  const [y, m, d] = startDate.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n - 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function dayNumber(startDate, now) {
  return epochDay(toISODate(now)) - epochDay(startDate) + 1;
}

export function dayStatus(program, state, n, now) {
  if (!Number.isInteger(n) || n < 1 || n > program.totalDays) return 'locked';
  const rec = state.days && state.days[n];
  if (rec) return rec.late ? 'late' : 'done';
  const today = dayNumber(startDateOf(program, state), now);
  if (n > today) return 'locked';
  return n === today ? 'today' : 'missed';
}

export function completeDay(program, state, n, now, startedOn) {
  if (state.days && state.days[n]) return { ...state, session: null };
  const started = startedOn ?? toISODate(now);
  const late = started > dateOfDay(startDateOf(program, state), n);
  const pending = { ...(state.pendingSwaps || {}) };
  const swaps = { ...(pending[n] || {}) };
  delete pending[n];
  return {
    ...state,
    days: {
      ...state.days,
      [n]: { completedAt: now.toISOString(), late, swaps, notes: '' },
    },
    pendingSwaps: pending,
    session: null,
  };
}

const onTime = (state, n) => !!(state.days[n] && !state.days[n].late);

export function streak(program, state, now) {
  const total = program.totalDays;
  let best = 0;
  let run = 0;
  for (let n = 1; n <= total; n++) {
    run = onTime(state, n) ? run + 1 : 0;
    if (run > best) best = run;
  }
  const today = dayNumber(startDateOf(program, state), now);
  let current = 0;
  if (today >= 1) {
    let n = today > total ? total : (onTime(state, today) ? today : today - 1);
    while (n >= 1 && onTime(state, n)) {
      current++;
      n--;
    }
  }
  return { current, best };
}

const completed = (state, n) => !!state.days[n];

// One rank per phase that has days in it. `index` is the phase index (rank ids are rank-<index>).
// Which phase a day belongs to comes from dayConfig, so a program longer than
// phases x phaseLength puts the extra days in the last phase.
export function ranks(program, state) {
  const rows = program.phases.map((p, index) => ({ index, name: p.name, earned: false, count: 0, of: 0 }));
  for (let n = 1; n <= program.totalDays; n++) {
    const r = rows[dayConfig(program, n).phaseIndex];
    r.of += 1;
    if (completed(state, n)) r.count += 1;
  }
  return rows.filter((r) => r.of > 0).map((r) => ({ ...r, earned: r.count === r.of }));
}

// Minutes trained, from each finished day's own timeline; the goal is every day of the program.
export function totals(program, state) {
  const sec = { total: 0, strength: 0, hiit: 0, mobility: 0 };
  for (const n of completedDays(program, state)) {
    const d = daySeconds(program, n);
    for (const k of Object.keys(sec)) sec[k] += d[k];
  }
  let goal = 0;
  for (let n = 1; n <= program.totalDays; n++) goal += daySeconds(program, n).total;
  const min = (s) => Math.round(s / 60);
  return {
    workouts: completedDays(program, state).length,
    minutes: min(sec.total),
    strength: min(sec.strength),
    cardio: min(sec.hiit),
    mobility: min(sec.mobility),
    goal: min(goal),
  };
}

function benchmarkSeries(state, id) {
  return Object.keys(state.benchmarks || {})
    .map((d) => [Number(d), state.benchmarks[d] && state.benchmarks[d][id]])
    .filter(([, v]) => typeof v === 'number')
    .sort((a, b) => a[0] - b[0]);
}

export function benchmarkDeltas(program, state) {
  return program.benchmarks.map(({ id, name, unit }) => {
    const s = benchmarkSeries(state, id);
    const first = s.length ? s[0][1] : null;
    const latest = s.length ? s[s.length - 1][1] : null;
    return { id, name, unit, first, latest, delta: s.length >= 2 ? latest - first : null };
  });
}

// The badge list scales with the program: thresholds come from totalDays, light days and
// benchmark days, and a badge that cannot be earned in this program is left out. Ids stay fixed
// (they are stored in badgesSeen). `mark` is the short label on the badge tile.
export function badges(program, state, now) {
  const total = program.totalDays;
  const done = completedDays(program, state).map((n) => [n, state.days[n]]);
  const count = done.length;
  const { best } = streak(program, state, now);
  const pad = (n) => String(n).padStart(2, '0');
  const half = Math.ceil(total / 2);
  const noSwap = Math.min(5, total);
  const light = (program.lightDays || []).filter((d) => d >= 1 && d <= total);
  const goal = totals(program, state).goal;
  const hours = goal / 60;
  const hoursName = Number.isInteger(hours) && hours <= 99 ? `${Cap(countWord(hours))} hours` : `${goal} minutes`;
  const lightDesc = light.length === 1 ? 'Complete the light day.' : `Complete all ${countWord(light.length)} light days.`;
  const rows = [
    ['first-door', 'First door', 'Complete your first workout.', '01', count >= 1],
    ...[[3, 'Three in a row'], [7, 'Week warrior'], [14, 'Fortnight']]
      .filter(([k]) => k < total)
      .map(([k, name]) => [`streak-${k}`, name, `${k}-day on-time streak.`, String(k), best >= k]),
    ['streak-30', 'Unbroken', `${total}-day on-time streak.`, String(total), best >= total],
    ['no-swap-5', 'Stuck to the plan', `${Cap(countWord(noSwap))} ${noSwap === 1 ? 'workout' : 'workouts'} with no swaps.`, `${noSwap}×`,
      done.filter(([, r]) => !r.swaps || Object.keys(r.swaps).length === 0).length >= noSwap],
    // From 04:00, so a workout finished just after midnight is not an early bird.
    ['early-bird', 'Early bird', 'Finish a workout between 04:00 and 08:00.', '08',
      done.some(([, r]) => { const h = new Date(r.completedAt).getHours(); return h >= 4 && h < 8; })],
    ['comeback', 'Comeback', 'Make up a missed day.', 'RE', done.some(([, r]) => r.late)],
    light.length ? ['light-discipline', 'Light-day discipline', lightDesc, `${light.length}L`,
      light.every((d) => completed(state, d))] : null,
    (program.benchmarkDays || []).length >= 2 && (program.benchmarks || []).length
      ? ['benchmark-beaten', 'Benchmark beaten', 'Beat your first benchmark result.', 'PB',
        program.benchmarks.some(({ id }) => {
          const s = benchmarkSeries(state, id);
          return s.length >= 2 && s[s.length - 1][1] > s[0][1];
        })] : null,
    half < total ? ['halfway', 'Halfway', `Complete ${half} workouts.`, String(half), count >= half] : null,
    ['ten-hours', hoursName, `Complete all ${total} workouts.`, Number.isInteger(hours) ? `${hours}H` : `${goal}M`, count >= total],
    ['finisher', 'Finisher', `Complete day ${total}.`, pad(total), completed(state, total)],
  ];
  return rows.filter(Boolean).map(([id, name, desc, mark, earned]) => ({ id, name, desc, mark, earned }));
}

// Completed day numbers inside the program, ascending. Days above totalDays (kept in storage
// after a fork shortened the program) are ignored everywhere.
export function completedDays(program, state) {
  return Object.keys(state.days || {}).map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= program.totalDays)
    .sort((a, b) => a - b);
}

// Moving Day 1 asks first once there is something it moves: a finished day or a started workout.
export function dateChangeNeedsConfirm(program, state) {
  return completedDays(program, state).length > 0 || sessionStarted(state.session);
}
