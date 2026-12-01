# Adaptive picker — design

Date: 2026-12-01 · Status: draft for the owner's review (written for later work; builder's calls marked)

## Intent

The workout picker feels static. Today one seed builds all 30 days the moment the app first
opens, and nothing that happens afterwards changes them. The only variety rule is "not the
same move as yesterday in that slot"; the app never learns which moves you have done, which
you swap away, which hurt, or whether the days feel too easy or too hard.

The owner wants Fitmas to set you up with "the perfect workout for you": one that knows
where you are now, what you can and can't do, how long you've been training, and what you
want by Day 30. This project is the part that needs no AI: a picker that adapts to your
history, your setup and your feedback, and gives the "randomization analytics" a screen.
It also defines the **tuning** contract that the later AI coach
(`2026-12-01-ai-coach-design.md`) writes into. The AI never picks moves itself.

## Goals

- Every day is drawn from your history: moves you have not met yet come up more, moves
  from the last few days come up less, and the whole pool gets covered over a run.
- Your setup shapes the pool: no backpack, no jumping (neighbours, knees), and joints to
  go easy on (knees, wrists, shoulders, lower back).
- One-tap feedback after each workout (Too easy / About right / Too hard) nudges difficulty
  for the coming days, within the phase's range.
- Per-move feedback on the Done screen: "Loved it" (comes up more) and "Never again"
  (removed for good, at most 3 moves per run).
- A readiness check before Go: "Wrecked" turns today into its light version, once, logged.
- A "Your mix" screen: what came up and how often, what you have not met yet, what you swap
  away, ratings over time, and how difficulty moved.
- Today's workout never changes once you have seen it.

## Non-goals

- AI anything (that is the AI coach project).
- Changing the day's shape: still 1200 s, warm-up, 2 rounds of 5 patterns, 4 HIIT slots,
  mobility. Workout length stays fixed.
- Progression chains between specific moves (knee push-up → push-up → diamond). Possible
  later; tiers already carry difficulty.
- New exercises. Tagging the existing ones is in scope.

## Anti-goals

- A day's workout that changes on reload, or after it was shown (the original anti-goal).
- Feedback that works as a reroll: "Never again" and "Wrecked" must stay deliberate and
  capped, not a way to dodge every hard move.
- Rewriting history: completed days must show exactly what was done.
- A fork with no tags, or a tiny pool, that fails to build a day.

## Constraints

- Same stack: no build, ES modules, `node --test`, pure logic with no DOM.
- Deterministic: the same state gives the same plan on every device (needed for sync).
- Must work with the sync and Crew merge rules (`2026-12-01-sync-and-crew-design.md`, on
  branch `claude/keen-babbage-u3x5t0`): every new state field gets a merge rule.
- Users are mid-run (Day 1 is 2026-12-01). Days already completed keep the exercises the
  old picker gave them.

## Approaches

1. **Rolling, history-weighted picker with frozen days (picked).** Day n is generated from
   the seed, your setup, feedback and the days before it, and is frozen into state the
   first time it is shown or started. Adapts every day and keeps the reload rule.
2. **Keep the 30-day pre-build, re-roll the future at phase boundaries.** Simpler, but
   adapts only every 5 days and still feels static inside a phase.
3. **Fully random each day, no seed.** Most variety, but breaks the reload rule and
   cross-device agreement. Rejected.

## Design

### 1. Exercise tags (`js/program.js`)

Each exercise gets `tags: string[]` from this fixed list (builder tags every move by these
rules):

| Tag | Rule |
|---|---|
| `jump` | Feet leave the floor (jump squat, jumping lunge, skaters, burpees, jacks…) |
| `backpack` | Needs the loaded backpack |
| `step` | Needs a step, sofa edge or wall to put feet on |
| `knees` | Deep knee bend under load, lunges, or jump landings |
| `wrists` | Body weight on the hands (push-ups, planks on hands, bear hold) |
| `shoulders` | Overhead or end-range shoulder load (pike, archer, pullover, explosive push-up) |
| `lowerBack` | Loaded hinge or long-lever back extension (backpack good mornings, RDLs, superman) |

Untagged exercises (forks) are treated as `[]`. Warm-up and mobility are not tagged.

### 2. Tuning (`js/tuning.js`) — the shared contract

```
Tuning = { exclude: string[], avoidTags: string[], tierShift: -1 | 0 | 1, favour: string[] }
```

- `state.profile = { backpack: true, noJumping: false, easyOn: [] }` (setup from Settings;
  `easyOn` ⊆ knees, wrists, shoulders, lowerBack).
- `state.tuning = [{ from: dayNumber, source: 'coach', ...Tuning }]`: a list of entries, each
  applying from its day onward. Empty in this project; the AI coach appends to it.
- `state.moveFeedback = { [exerciseId]: 'loved' | 'never' }`; at most 3 `never`.
- `state.days[n].rating = 'easy' | 'right' | 'hard'` (optional).

`effectiveTuning(program, state, n)` merges, for day n:
- profile: no backpack → avoid `backpack`; noJumping → avoid `jump`; `easyOn` tags → avoided.
- the latest `state.tuning` entry with `from ≤ n`;
- `never` moves → `exclude`; `loved` → `favour`;
- `tierShift`: the tuning entry's value if one applies, else from ratings: the last two
  rated days before n both `hard` → −1, both `easy` → +1, otherwise 0.

`cleanTuning(raw, program)` is the only way a tuning enters state: drops unknown ids and
tags, caps `exclude` at 20 and `favour` at 10, coerces `tierShift` to −1/0/1.

### 3. The picker (`js/plan.js`)

- Day randomness: `mulberry32(hash(seed, n))`, so a day's draws do not depend on how many
  draws earlier days made.
- Tiers: the phase range shifted by `tierShift`, clamped to 1–3, keeping its width. Light
  days ignore the shift.
- Pool filtering, in order, each step skipped if it would leave fewer than 2 candidates
  (fewer than 3 for HIIT): `exclude`, then `avoidTags`, then tier range, then "not
  yesterday".
- Weights on what is left (multiplied): higher tier of a two-tier range ×2 (as today); used
  2–3 days ago ×0.25, 4–6 days ago ×0.6; never done in this run ×1.5; favoured or loved ×1.5.
- HIIT pair: keeps today's rule (never the same pair as yesterday; two different moves).
- `planFor(program, state, n)` returns `state.planned[n]` if frozen, else generates days in
  order up to n, using frozen days where they exist.
- Swaps: unchanged mechanics (one fixed replacement per slot), candidates filtered by the
  day's tuning first, falling back as above.

### 4. Freezing and history (`js/store.js`, `js/progress.js`)

- `state.planned = { [n]: { strength, hiit, light?, frozenAt } }`.
- A day is frozen when it is shown as today or as a missed day, when Go is pressed, or when
  it is completed. Future days (calendar previews, the pre-start screen) are shown unfrozen,
  marked "Preview: adapts as you train". The pre-start copy "This is the exact workout
  waiting for you" changes to match.
- `completeDay` freezes the day if it isn't frozen yet.
- Migration: for every completed day without a `planned` entry, freeze what the old
  picker gave it (`buildPlanV1`, the current `buildPlan` renamed), so history does not move.
- Merge (cross-tab now, cross-device after sync): for a day frozen on both sides, the
  earlier `frozenAt` wins; `profile` and `moveFeedback` come from the newer copy;
  `tuning` entries are unioned by `from` + `source` (newer copy wins a clash); `rating`
  travels with its day record.

### 5. Readiness ("How are you feeling?")

On Today, before Go, one optional row: Fresh / Normal / Wrecked. Wrecked on a not-yet-started
day re-freezes it once as the light version (light work/rest/tiers, moves re-drawn from the
light pools with today's tuning) and records `state.days[n].easyVersion = true` on completion.
At most once per day; not offered on light days or after Go. Counts as a swap for the
"Stuck to the plan" badge. **(Builder's call.)**

### 6. Feedback on the Done screen

- "How was it?" Too easy / About right / Too hard (one tap, changeable that day).
- "Any moves to remember?" today's 7 moves, each with Loved it / Never again toggles.
  Never again is disabled with a note once 3 are used ("You've benched 3 moves. Un-bench one
  in Your mix to bench another."). The coach line on Never again stays in voice.

### 7. Your mix (`#mix`, linked from Progress)

Pure numbers from `mixStats(program, state, n)` (`js/mix.js`):
- per pattern: each move with times done, times swapped away, Loved/Never marks; moves in
  your current tiers you have not met yet;
- ratings strip: one tile per completed day (easy / right / hard / not rated);
- difficulty line: the tier range actually used per day, against the phase's default;
- setup and benched moves, with an un-bench button.
Chart styling follows the `dataviz` skill and `css/tokens.css`.

### 8. Tests

`node --test`: tags valid; `cleanTuning` rejects junk; `effectiveTuning` combinations;
picker determinism, coverage (every move in a pattern's tier range appears within a run
on a fixed seed), recency, fallbacks on tiny pools, tier shift clamping; freezing and
migration keep completed days unchanged; merge rules; readiness once only; `mixStats`.

## Decided by the owner

- Rethink randomization as its own project, ahead of the AI work; AI comes later.
- "Perfect workout" means it knows where you are now, what you can and can't do, how long
  you've been training, and your Day-30 goal (the last two arrive with the AI coach intake).

## Builder's calls (marked as such)

- Weights and the recency windows; the 3-move cap on Never again; readiness rules.
- Tag list and tagging rules; tuning field names and caps.
- Freeze points (shown as today/missed, Go, completion).
