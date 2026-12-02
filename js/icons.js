// Fitmas icons: drawn for Fitmas on a 24px grid, 2px stroke, round caps and joins, 2px padding.
// No fills; the only filled marks are tiny dots. Pure strings, safe to render in Node.

// The tree mark: three stacked triangles in a 32x32 box. The header, the favicon (index.html) and
// assets/ornament.svg draw these same polygons, skewed -10deg about the base (y = 29) so the mark
// leans forward like the italic wordmark. tests/icons.test.js keeps the copies in step.
export const TREE_PATHS = ['16,3 23,12 9,12', '16,9 26,21 6,21', '16,16 29,29 3,29'];

const r2 = (v) => Math.round(v * 100) / 100;

// The streak flame: ONE drawing at ONE size (13.6 units tall, 9.35 wide, centred on (12, cy)) for every
// rung, with a wide inner lick so the notch stays open at 24px. Rungs grow by what is added round it.
const FS = 0.85;
function flame(cy) {
  const n = (v) => r2(v * FS);
  const X = (v) => r2(12 + v * FS); const Y = (v) => r2(cy + v * FS);
  return `<path d="M${X(0)} ${Y(-8)}c${n(0.8)} ${n(3.2)} ${n(5.5)} ${n(5.6)} ${n(5.5)} ${n(10.5)}a${n(5.5)} ${n(5.5)} 0 0 1 ${n(-11)} 0`
    + `c0 ${n(-2.4)} ${n(1.1)} ${n(-4.3)} ${n(2.6)} ${n(-5.6)}C${X(-2.8)} ${Y(-1)} ${X(-1.1)} ${Y(1.1)} ${X(0.2)} ${Y(1.6)}`
    + `C${X(0)} ${Y(-2)} ${X(-0.5)} ${Y(-5.6)} ${X(0)} ${Y(-8)}z"/>`;
}
const LOG_A = '<path d="M5.5 21.5l13-4"/>';
const LOG_B = '<path d="M5.5 17.5l13 4"/>';

const dot = (cx, cy) => `<circle cx="${cx}" cy="${cy}" r=".5"/>`;

const ICONS = {
  // First door: an empty doorway, its door swung open towards you on the frame's right edge.
  door: '<path d="M4 21V3h10v18"/><path d="M2.5 21h19"/><path d="M14 3l5.5 2.5v13.5L14 21"/>' + dot(17.5, 12.5),
  // Streaks: the same flame, fed as the streak grows: alone (3), on a log (7), a campfire on crossed
  // logs (14), inside an unbroken ring (30).
  flame: flame(12),
  'flame-log': flame(9.5) + LOG_A,
  campfire: flame(9.5) + LOG_A + LOG_B,
  'flame-ring': '<circle cx="12" cy="12" r="9.75"/>' + flame(12.3),
  // Stuck to the plan: a clipboard with a tick.
  plan: '<rect x="5" y="4" width="14" height="18" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/><path d="M8.5 13.5l2.5 2.5 4.5-5"/>',
  // Early bird: the sun coming up over the horizon.
  sunrise: '<path d="M2.5 18h19"/><path d="M7 18a5 5 0 0 1 10 0"/><path d="M12 6.5V9.5"/><path d="M5.3 11.3l1.8 1.8"/><path d="M18.7 11.3l-1.8 1.8"/><path d="M8 21.5h8"/>',
  // Comeback: a line that ran level, dropped, then climbed back past where it started.
  comeback: '<path d="M2.5 6.5H4c2.5 0 3.5 11.5 7.5 11.5 3 0 5-5 9-9.5"/><path d="M15.5 8.5h5v5"/>',
  // Light-day discipline: a feather: a split vane (one notch each side) on a quill that runs out below it.
  feather: '<path d="M7.74 16.26C5.62 12.72 7.25 9.4 7.25 9.4l3.32 1.77-1.27-3.54c4.1-2.69 7.99-3.04 9.9-2.83.92 1.91.42 4.95-1.42 6.65l-2.26-.85.64 2.33c-4.53 3.68-8.42 3.33-8.42 3.33z"/><path d="M3.5 20.5L15.5 8.5"/>',
  // Benchmark beaten: two bars, the second taller, an up caret over it.
  bars: '<path d="M3 21h18"/><path d="M6 21v-8h4v8"/><path d="M14 21V9h4v12"/><path d="M13.5 5L16 2.5 18.5 5"/>',
  // Halfway: a ring drawn solid to the half, the rest still dashed ahead.
  half: '<path d="M12 3a9 9 0 0 0 0 18"/><path d="M12 3v18"/><path d="M15.5 3.7a9 9 0 0 1 3.5 2.6"/><path d="M20.8 10a9 9 0 0 1 0 4"/><path d="M19 17.7a9 9 0 0 1-3.5 2.6"/>',
  // Ten hours: an hourglass, both bulbs pinched to a neck at the centre, a little sand run through.
  hourglass: '<path d="M6 2.5h12"/><path d="M6 21.5h12"/><path d="M7.5 2.5v1.8c0 3 4.5 4.7 4.5 7.7s-4.5 4.7-4.5 7.7v1.8"/><path d="M16.5 2.5v1.8c0 3-4.5 4.7-4.5 7.7s4.5 4.7 4.5 7.7v1.8"/><path d="M10 19h4"/>',
  // Finisher: a flag on its pole.
  flag: '<path d="M5 21.5V3"/><path d="M5 4h13l-3 4.5 3 4.5H5"/>',
  // Rank awards: three stacked chevrons.
  rank: '<path d="M4.5 9.5L12 4.5l7.5 5"/><path d="M4.5 15L12 10l7.5 5"/><path d="M4.5 20.5L12 15.5l7.5 5"/>',
  // Locked: a padlock (the CSS lock glyph is the same drawing).
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15v2"/>',
  // The phone tab bar (index.html draws these inline; tests/icons.test.js keeps them in step).
  // Today: the day's workout, a dumbbell.
  'nav-today': '<path d="M7.5 12h9"/><rect x="4.5" y="6" width="3" height="12" rx="1"/><rect x="16.5" y="6" width="3" height="12" rx="1"/><path d="M2.5 10v4"/><path d="M21.5 10v4"/>',
  // Calendar: a wall calendar, two rings, the days as dots.
  'nav-calendar': '<rect x="3.5" y="5" width="17" height="16" rx="2"/><path d="M3.5 10h17"/><path d="M8 3v4"/><path d="M16 3v4"/>' + dot(8, 14) + dot(12, 14) + dot(16, 14) + dot(8, 17.5) + dot(12, 17.5),
  // Progress: three bars climbing off a baseline.
  'nav-progress': '<path d="M3 21h18"/><path d="M6 17.5V14"/><path d="M12 17.5V9"/><path d="M18 17.5V4"/>',
  // Settings: two sliders, knobs set at different points.
  'nav-settings': '<path d="M4 7h8.5"/><path d="M17.5 7H20"/><circle cx="15" cy="7" r="2.5"/><path d="M4 17h2.5"/><path d="M11.5 17H20"/><circle cx="9" cy="17" r="2.5"/>',
};

export const NAV_ICON = { today: 'nav-today', calendar: 'nav-calendar', progress: 'nav-progress', settings: 'nav-settings' };

export const ICON_NAMES = Object.keys(ICONS);

// One icon per badge id that badges() can return (js/progress.js).
export const BADGE_ICON = {
  'first-door': 'door',
  'streak-3': 'flame',
  'streak-7': 'flame-log',
  'streak-14': 'campfire',
  'streak-30': 'flame-ring',
  'no-swap-5': 'plan',
  'early-bird': 'sunrise',
  comeback: 'comeback',
  'light-discipline': 'feather',
  'benchmark-beaten': 'bars',
  halfway: 'half',
  'ten-hours': 'hourglass',
  finisher: 'flag',
};

// An inline SVG icon, or '' for a name this file does not know.
export function icon(name, size = 24) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(ICONS, name)) return '';
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}
