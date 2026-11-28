// Fitmas progress logic. Pure: no DOM, no storage. `now` is always a Date.
// All dates are the device's LOCAL calendar dates, 'YYYY-MM-DD'.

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

export function ranks(program, state) {
  const len = program.phaseLength;
  return program.phases.map((p, i) => {
    let count = 0;
    for (let k = 1; k <= len; k++) if (completed(state, i * len + k)) count++;
    return { name: p.name, earned: count === len, count, of: len };
  });
}

export function totals(program, state) {
  const workouts = Object.keys(state.days).length;
  return {
    workouts,
    minutes: workouts * 20,
    strength: workouts * 10,
    cardio: workouts * 4,
    mobility: workouts * 4,
    goal: 600,
  };
}

function benchmarkSeries(state, id) {
  return Object.keys(state.benchmarks)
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

export function badges(program, state, now) {
  const done = Object.entries(state.days);
  const count = done.length;
  const { best } = streak(program, state, now);
  const rows = [
    ['first-door', 'First door', 'Complete your first workout.', count >= 1],
    ['streak-3', 'Three in a row', '3-day on-time streak.', best >= 3],
    ['streak-7', 'Week warrior', '7-day on-time streak.', best >= 7],
    ['streak-14', 'Fortnight', '14-day on-time streak.', best >= 14],
    ['streak-30', 'Unbroken', '30-day on-time streak.', best >= 30],
    ['no-swap-5', 'Stuck to the plan', 'Five workouts with no swaps.',
      done.filter(([, r]) => !r.swaps || Object.keys(r.swaps).length === 0).length >= 5],
    ['early-bird', 'Early bird', 'Finish a workout before 08:00.',
      done.some(([, r]) => new Date(r.completedAt).getHours() < 8)],
    ['comeback', 'Comeback', 'Make up a missed day.', done.some(([, r]) => r.late)],
    ['light-discipline', 'Light-day discipline', 'Complete all four light days.',
      program.lightDays.length > 0 && program.lightDays.every((d) => completed(state, d))],
    ['benchmark-beaten', 'Benchmark beaten', 'Beat your first benchmark result.',
      program.benchmarks.some(({ id }) => {
        const s = benchmarkSeries(state, id);
        return s.length >= 2 && s[s.length - 1][1] > s[0][1];
      })],
    ['halfway', 'Halfway', 'Complete 15 workouts.', count >= 15],
    ['ten-hours', 'Ten hours', 'Complete 30 workouts.', count >= 30],
    ['finisher', 'Finisher', `Complete day ${program.totalDays}.`, completed(state, program.totalDays)],
  ];
  return rows.map(([id, name, desc, earned]) => ({ id, name, desc, earned }));
}
