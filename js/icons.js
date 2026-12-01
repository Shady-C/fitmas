// Fitmas icons: drawn for Fitmas on a 24px grid, 2px stroke, round caps and joins, 2px padding.
// No fills except tiny dots (and the half of Halfway). Pure strings, safe to render in Node.

// The tree mark: three stacked triangles in a 32x32 box. The header, the favicon (index.html) and
// assets/ornament.svg draw these same polygons, skewed -10deg about the base (y = 29) so the mark
// leans forward like the italic wordmark. tests/icons.test.js keeps the copies in step.
export const TREE_PATHS = ['16,3 23,12 9,12', '16,9 26,21 6,21', '16,16 29,29 3,29'];

const r2 = (v) => Math.round(v * 100) / 100;

// One flame, centred on (cx, cy), 16 units tall at s = 1: a tip, a round belly and an inner lick.
function flame(cx, cy, s = 1) {
  const n = (v) => r2(v * s);
  return `<path d="M${r2(cx)} ${r2(cy - 8 * s)}c${n(0.8)} ${n(3.2)} ${n(5.5)} ${n(5.6)} ${n(5.5)} ${n(10.5)}`
    + `a${n(5.5)} ${n(5.5)} 0 0 1 ${n(-11)} 0c0 ${n(-2.4)} ${n(1.1)} ${n(-4.3)} ${n(2.6)} ${n(-5.6)}`
    + `c${n(0.1)} ${n(2.1)} ${n(0.9)} ${n(3.4)} ${n(2.2)} ${n(3.9)}c${n(-0.2)} ${n(-3.6)} ${n(0.2)} ${n(-6.4)} ${n(0.7)} ${n(-8.8)}z"/>`;
}

const dot = (cx, cy) => `<circle cx="${cx}" cy="${cy}" r=".5"/>`;

const ICONS = {
  // First door: an empty doorway, its door swung open towards you on the frame's right edge.
  door: '<path d="M4 21V3h10v18"/><path d="M2.5 21h19"/><path d="M14 3l5.5 2.5v13.5L14 21"/>' + dot(17.5, 12.5),
  // Streaks: one flame; a flame on a shield; two flames; a flame inside an unbroken ring.
  flame: flame(12, 12, 1.12),
  'flame-shield': '<path d="M12 2.5l7.5 3v6.2c0 4.4-3.1 7.9-7.5 9.8-4.4-1.9-7.5-5.4-7.5-9.8V5.5z"/>' + flame(12, 12.6, 0.52),
  flames: flame(6.6, 12.5, 0.76) + flame(17.4, 12.5, 0.76),
  'flame-ring': '<circle cx="12" cy="12" r="9.5"/>' + flame(12, 12.4, 0.6),
  // Stuck to the plan: a clipboard with a tick.
  plan: '<rect x="5" y="4" width="14" height="18" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/><path d="M8.5 13.5l2.5 2.5 4.5-5"/>',
  // Early bird: the sun coming up over the horizon.
  sunrise: '<path d="M2.5 18h19"/><path d="M7 18a5 5 0 0 1 10 0"/><path d="M12 6.5V9.5"/><path d="M5.3 11.3l1.8 1.8"/><path d="M18.7 11.3l-1.8 1.8"/><path d="M8 21.5h8"/>',
  // Comeback: a U-turn arrow.
  uturn: '<path d="M9 15L4 10l5-5"/><path d="M4 10h11a5 5 0 0 1 0 10h-3"/>',
  // Light-day discipline: a feather.
  feather: '<path d="M20 4C13.5 4.5 8.5 9 8 16c7-.5 11.5-5.5 12-12z"/><path d="M4 20L15 9"/><path d="M12 15.5h3"/>',
  // Benchmark beaten: rising bars under a rising arrow.
  bars: '<path d="M3 21h18"/><path d="M7 21v-4"/><path d="M12 21v-6"/><path d="M17 21v-8"/><path d="M4 11l5-4 3 2 7-6"/><path d="M15 3h4v4"/>',
  // Halfway: a circle filled to the half.
  half: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  // Ten hours: an hourglass with the sand run through.
  hourglass: '<path d="M6 2.5h12"/><path d="M6 21.5h12"/><path d="M7.5 2.5c0 4.5 9 5 9 9.5s-9 5-9 9.5"/><path d="M16.5 2.5c0 4.5-9 5-9 9.5s9 5 9 9.5"/><path d="M10 18.5h4"/>',
  // Finisher: a flag on its pole.
  flag: '<path d="M5 21.5V3"/><path d="M5 4h13l-3 4.5 3 4.5H5"/>',
  // Rank awards: three stacked chevrons.
  rank: '<path d="M4.5 9.5L12 4.5l7.5 5"/><path d="M4.5 15L12 10l7.5 5"/><path d="M4.5 20.5L12 15.5l7.5 5"/>',
  // Locked: a padlock (the CSS lock glyph is the same drawing).
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15v2"/>',
};

export const ICON_NAMES = Object.keys(ICONS);

// One icon per badge id that badges() can return (js/progress.js).
export const BADGE_ICON = {
  'first-door': 'door',
  'streak-3': 'flame',
  'streak-7': 'flame-shield',
  'streak-14': 'flames',
  'streak-30': 'flame-ring',
  'no-swap-5': 'plan',
  'early-bird': 'sunrise',
  comeback: 'uturn',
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
