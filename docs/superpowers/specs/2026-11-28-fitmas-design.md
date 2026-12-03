# Fitmas — design

Date: 2026-11-28 · Status: approved (owner delegated approval to the builder)

## Intent

A personal site for a 30-day December training challenge ("Fitmas · The Final
Push"). Every day it shows a 20-minute full-body workout, guides the owner
through it with a timer, and tracks what they did in a gamified way with a
blunt, tough-love coach voice ("keep going, don't be a bitch"). It is hosted
free on GitHub Pages. Anyone can fork the repo and run their own copy.

Why: the owner wants a daily habit through December and wants to *see* the 30
days add up. The site has to make pressing Start on a tired Day 17 more likely.

## Goals

- Open the site, see today's workout, press one button, get guided for 20 minutes.
- Workouts differ day to day (randomized) while intensity climbs every 5 days.
- See progress: calendar doors, streak, ranks, badges, totals, benchmarks.
- Works on a phone propped on the floor: big timer, sound cues, screen stays on.
- Fork-friendly: one program file to edit, no build step, no accounts, no keys in the site.
  (Superseded 2026-12-01: "no keys" now means no keys in the site; the optional exercise demos
  use a key held only by a Cloudflare Worker. See 2026-12-01-exercise-demos-design.md.)

## Non-goals

- Accounts, servers, cross-device sync, squads or social features. *Superseded for
  optional accounts, sync and friends by
  [2026-12-01-sync-and-crew-design.md](2026-12-01-sync-and-crew-design.md); groups and
  squads remain non-goals.*
- ~~Exercise videos or photos per move (text cues only).~~ Superseded 2026-12-01: demo clips and
  "How to" sheets from exerciseapi.dev, see 2026-12-01-exercise-demos-design.md.
- Native apps, app-store builds, notifications.

## Anti-goals

- A day's workout that changes on reload (lets the user reroll away hard moves).
- Losing progress silently (storage must be exportable and versioned).
- A coach voice forkers cannot turn down.
- Any build tooling needed to edit or deploy.

## Constraints

- GitHub Pages: static files only, served from a sub-path (`/fitmas/`), so all
  URLs are relative and routing is hash-based.
- Data lives in `localStorage` on one device. Export/import a JSON backup.
- Day 1 is 2026-12-01; the site must be live before then.
- Existing design (`Fitmas-UI/`, kept locally as reference, not in the repo):
  pine/cream/lime/cranberry tokens, Impact-style display type, ticket, calendar
  tiles, player, recap, story export. Build on it.

## Approaches

1. **Vanilla HTML/CSS/ES modules, no build (picked).** Matches the existing
   prototype, deploys to Pages by pushing, and a forker can edit `program.js`
   in the GitHub web editor. Pure logic is testable with `node --test`.
2. React/Vite SPA. Nicer component model, but adds a build, an Actions deploy
   and a toolchain forkers must learn. Not worth it at this size.
3. Static generator that pre-renders 30 day pages. Workouts are per-user
   random and state is local, so pre-rendering buys nothing.

## The program (source: owner's 20-minute plan)

Each day is exactly 1200 seconds:

| Block | Length | Shape |
| --- | --- | --- |
| Warm-up | 2 min | 4 fixed moves × 30s, no rest |
| Strength | 10 min | 5 patterns (squat/lunge, posterior chain, push, pull, core) × 2 rounds, each slot 60s = work + rest |
| HIIT | 4 min | 2 exercises alternating, 4 slots × 60s = work + rest |
| Mobility | 4 min | fixed: world's greatest stretch 60, 90/90 switches 30, deep squat hold 30, cat-cow 30, wall angels 30, downward dog 60 |

Phases (5 days each), work/rest seconds: Foundation 25/35, Activation 30/30,
Endurance 35/25, Strength 40/20, Performance 45/15, Final form 50/10.

Light days 6, 12, 18, 24: same 20 minutes, tier-1 variations, 25/35, "gentle
cardio" pool instead of HIIT.

### Randomization (builder's call, owner approved the idea)

- Every exercise has a pattern and a tier 1–3. Each phase allows a tier range:
  phases 1→6: [1,1], [1,2], [1,2], [2,3], [2,3], [2,3]; light days [1,1].
- A random seed is created on first visit and stored. `buildPlan(program, seed)`
  deterministically produces all 30 days. Same seed → same plan, forever.
- No exercise repeats in the same slot on consecutive days; the HIIT pair is
  never identical to yesterday's.
- One swap per slot per day: replaces the exercise with another from the same
  pool (deterministic from seed + day + slot). Swaps are recorded.
- Warm-up, mobility and benchmarks are never randomized.
- Unilateral moves are flagged `perSide`; the player cues "switch sides" at half.

### Benchmarks (builder's call)

Days 1, 15, 30 offer an optional ~5-minute test after the workout: max push-ups
(reps), squats in 60s (reps), plank hold (seconds), deep squat hold (seconds).
Entered by hand. Progress screen compares first vs latest.

## Dates and day status

- `startDate` defaults to `2026-12-01` in `program.js`; Settings can override it
  (so forkers and late starters can run their own 30 days).
- Day N is the local calendar date `startDate + N − 1`.
- Before start: countdown screen with the campaign art and a practice run
  (full Day 1 workout, not recorded).
- A day completed on its own date is **done**. Completed later is **late**:
  counts for totals, not for streak. Past and not completed is **missed**.
  Future days are **locked** (door shut; shows phase and open date only).
- After Day 30: final recap screen.
- Streak = consecutive on-time days ending today (or yesterday if today is
  still open).

## Gamification

- **Doors**: 30-door calendar; done doors open (pine), late (cranberry outline),
  missed (dashed), today (lime), locked (muted).
- **Streak** and best streak.
- **Ranks**: one per phase, earned when all 5 of its days are completed (on time
  or late). Rank title shown in header of Today.
- **Badges** (about a dozen): first door, 3/7/14/30-day streaks, no-swap day
  ×5, early bird (finished before 08:00), comeback (made up a missed day),
  light-day discipline (all four), benchmark beaten, halfway, 10 hours, finisher.
- **Totals**: workouts, minutes trained vs the 10-hour goal, strength / cardio /
  mobility minutes.
- **Coach voice**: line pools keyed by context (today idle, start, mid-work,
  rest, pause, skip, swap, quit, done, missed yesterday, streak milestones,
  locked door, light day). Two intensities, `savage` (default, profane) and
  `clean`; default set in `program.js`, switchable in Settings.
- **Story card**: 1080×1920 PNG — day number, phase, streak, rank.

## Screens (hash routes)

- `#today` (default): day ticket, exercise list with swap buttons, coach line,
  Start. States: pre-start countdown, today open, today done, challenge over.
- `#calendar`: 30 doors; tapping a door opens `#day/N`.
- `#day/N`: that day's plan and result; missed days offer "Make it up".
- `#player`: guided session. Big tabular timer, block and round label, exercise
  name, cue, next-up, whole-workout progress bar, pause/resume, back/next,
  quit. Beeps on last 3 seconds and transitions, optional vibration, screen
  wake lock. Leaving pauses. Progress position is saved so a reload can resume.
- `#done`: recap, new badges/rank, optional notes, benchmark entry on test days,
  link to story.
- `#story`: canvas preview + download.
- `#progress`: totals, 10-hour bar, ranks, badges, benchmark table, history.
- `#settings`: coach voice, sound, vibration, start date, export, import, reset.

## Architecture

No build. ES modules. Pure logic has no DOM access and is unit-tested in Node.

```
index.html
css/tokens.css  css/styles.css
js/program.js   editable program: dates, phases, exercises, coach lines
js/plan.js      seeded RNG, buildPlan, swap, timeline (pure)
js/progress.js  day status, streak, ranks, badges, totals (pure)
js/store.js     localStorage load/save/migrate, export/import
js/player.js    session engine: timeline stepping, clock, audio, wake lock
js/story.js     canvas story card
js/views.js     screen templates
js/app.js       router, events, wiring
assets/         campaign.jpg, ornament.jpg, squat.jpg
tests/          node --test for plan.js, progress.js, store migrate
.github/workflows/test.yml   run tests on push/PR
```

State (`localStorage` key `fitmas.v1`): `{version, seed, startDate|null,
settings:{voice,sound,vibrate}, days:{[n]:{completedAt, late, swaps:{slot:count},
notes}}, benchmarks:{[day]:{pushups,squats,plank,deepSquat}}, session:{day,
index}|null, badgesSeen:[]}`.

## Delivery

Public repo `Shady-C/fitmas`, Pages served from `main` root. Work lands via pull
requests that the builder merges once tests and a browser check pass. README
covers what it is, how to fork and customize, and how data is stored.

## Left to the builder

Exact exercise lists and cues, coach line copy, badge art (text/emoji-free
typographic treatment in the existing style), layout details within the
existing design language.
