# Fitmas UI refresh: combined findings and design

Status: decisions marked **Owner** were chosen by the owner on 2026-12-01. Everything else is a
builder's call the owner can veto when reviewing the plan.

Sources: two critiques saved in `.impeccable/critique/` (round 1 on `main`, 25/40; round 2 with
exercise demos merged, 27/40), a read of `claude/exercise-demos` (merged into this branch) and a
read of `claude/keen-babbage-u3x5t0` (sync and Crew, not merged, no UI built yet).

## 1. Goal

Make Fitmas look designed instead of assembled, without losing its identity, and leave a clean
base for the sync and Crew screens that will be built next.

- **Direction (Owner):** keep it loud, refine it. Same palette (pine, cream, cranberry, lime),
  same ticket / doors / run sheet / coach ideas, with restraint.
- **Order (Owner):** demos first (merged), then this refresh, then sync and Crew.
- **Scope (Owner):** all priority issues from both critiques.
- **Work order (Owner):** visible bugs first, then foundation, then screens, then drawings.

## 2. What is wrong (combined findings)

### 2.1 No system
- `tokens.css` defines `--space-*` and `--radius-card`; `styles.css` uses `--space-*` zero times.
- 59 distinct `font-size` declarations (46 rendered at phone width), 18 declared radii,
  17 letter-spacings, 22 dashed or dotted lines, 23 `2px solid` and 5 `3px solid` outlines.
- Text as small as 8.96px (`.door-tag`), 10.24px (`.pl-clip-tag`), 10.56px (`.brand small`,
  `.move-pattern`, `.badge-state`).
- The 6px left stripe means coach, toast, award and three How to callouts.
- Cranberry means late, locked handle, coach, error, row numbers and the How to underline.

### 2.2 Type
- `--display` starts with Impact. Impact has one weight and no italic; the browser fakes weight
  900 and the slant. Every platform shows a different display face. No font file is shipped.
- `h1`, `h2`, `h3`, numbers, buttons, stamps and quotes all use heavy italic caps, so nothing has
  rank. The How to sheet's `h3`s use a third, different style.

### 2.3 Visible bugs
| Bug | Where |
|---|---|
| Skip toast covers Quit (untappable for 2.5 s), the who-row and the progress bar | `css/styles.css:328`, `js/app.js:660` |
| Work clip says "NEXT MOVE · LOOPS" after a rest | `js/views-demo.js:28,37` (key omits `rest`) |
| DONE stamp overlaps "30s rest" on the ticket | `css/styles.css:101` |
| Desktop calendar: last column runs ~40px past the page, "FINAL FORM" wraps | `css/styles.css:565` |
| Ticket notch masks leave a dent at the bottom centre | `css/styles.css:88` |
| Pausing at 390x667 hides the clip (`.pl-paused` takes clock height) | `css/styles.css:377`, `js/app.js:272` |
| Desktop: wheel over the How to backdrop scrolls the page | no scroll lock |
| How to refocuses Close when data arrives | `js/app.js:208-226` |

### 2.4 Player with a clip
- Timer top moves 140px between a clip move and a no-clip move at 390x844 (range 383-576).
- Cold start: the clip appears 1.8 s in and pushes the layout mid-move.
- `.pl-howto` is 83x40, lime (the Pause colour), on moving footage.
- "DEMO · LOOPS" tag is 10px filler; hidden under 290px anyway.
- Rest screen says "next" three times and its largest word is "REST".
- Focus ring on the clip at rest is ~2:1 against the footage.

### 2.5 How to sheet and run sheet
- Centred, near-full-screen modal; Close top right; title scrolls away; ~1,830px of API prose.
- Tips, Common mistakes and Safety are three look-alike striped boxes. "Fitmas cue" is last and
  plainest.
- The loading / no-demo sheet is a small card that jumps to full height when data arrives.
- Dialog video autoplays and loops with no pause control.
- Run sheet: all 17 names get a dotted cranberry underline and "›"; hit area 27px tall; rows
  without a clip look the same and open a sheet that only repeats the cue.

### 2.6 Screens
- **Today:** coach, stats strip, backup card and (when done) a status list fill the first screen.
  The Crew card is specified to sit under the workout card and has no room.
- **Progress:** ~3,500px on a phone when fresh: 13 dashed badge boxes with letter codes, six
  empty rank rows, 30 empty bar cells.
- **Done:** a static stats page. "Unranked" shows for weeks (also on Today and Progress).
- **Over:** with 11 of 30 done the coach still says "That's how it's fucking done."
- **Calendar:** late (made-up) days are styled as errors; locked doors carry 16 red "handles".
- **Nav:** four items at the top of the phone screen, out of thumb reach.

### 2.7 Home-made drawings
- Tree logo and favicon: a 9-point `clip-path` polygon, jagged at 32px.
- Locked-door handle: a cranberry bar per tile, plus a dashed inset outline.
- Badges: letter codes ("RE", "4L", "PB", "08", "5×") in dashed boxes.
- `assets/ornament.jpg`: cropped edges, `mix-blend-mode:multiply` leaves a beige box.

### 2.8 What already works (keep)
- Player state language: pine for work, cream for rest, dashed cranberry edge for paused, timer
  inverting in the last three seconds, reduced-motion alternative.
- Palette contrast: every text pair passes AA (lowest 4.64:1).
- Coach copy and section names ("Thirty doors", "Run sheet", "The tally").
- Demo plumbing: "Demo shows: …", still mode, focus return, Esc, 190 passing tests.

## 3. Constraints that must hold

From the exercise-demos spec (owner-approved):
- Clip under the move name, cue under the clip, timer below. Not above the name, not a thumbnail.
- Coach line hidden while a clip shows.
- The player never scrolls. The timer never shrinks for the clip. The clip never restarts on a tick.
- How to is a modal `<dialog>`, not a route. Section order: clip, name, muscles, overview, steps,
  tips, mistakes, safety, demoNote, "Fitmas cue", credit. Empty sections are omitted.
- The exerciseapi.dev credit line stays.
- The run-sheet move name is the How to trigger. Swap buttons unchanged.
- With demos off (`demos.endpoint: ''`), the HTML of every screen equals the no-demos HTML.
- No error UI for demos.

From the sync and Crew spec (owner-approved, UI not built):
- Crew is a card on Today under the workout card, not a tab. Top-level nav stays at four items.
- Sign-in lives in Settings ("Sync and friends"); a prompt appears on the done screen.
- New pages `#join/<code>` and `#privacy`. A small friend sheet. A received-nudge coach line.
- Crew rows: rank/medal, initials avatar, name (≤ 30 chars), streak, today's status.
- "Exact Crew card styling within Fitmas's existing design tokens" — this refresh defines them.

Project rules:
- No build step, no runtime dependencies, plain ES modules. `npm test` is `node --test`.
- Templates are pure string functions that render in Node.
- `js/app.js` reads these hooks: `[data-player]`, `[data-part=*]`, `data-key`, `.pl-demo`,
  `.pl-clip`, `.pl-video`, `.pl-clock`, `has-demo`, `no-room`, `is-on`, `video[data-demo-clip]`,
  `[data-act=…]`, `[data-howto-close]`, `dialog.howto`, `.howto-inner` as the dialog's first child.

## 4. Design decisions

### 4.1 Type
- Display face: **Barlow Condensed** (SIL OFL), self-hosted WOFF2 in `assets/fonts/`, latin subset,
  two files: 800 italic and 700 normal. `font-display:swap`. Impact leaves the stack; the fallback
  chain is `"Arial Narrow","Roboto Condensed",sans-serif`.
- Body face stays the system stack (`--body`).
- Loud style (800 italic, uppercase) is reserved for: page `h1`, ticket number, timer, Start
  button, player move name, stamps. `h2` and `h3` are 700 upright uppercase. Coach quotes are body
  italic 600. Buttons are body 800.
- Eight text sizes, as tokens:

| Token | Value | Use |
|---|---|---|
| `--t-hero` | `clamp(3.1rem,8vw,7rem)` | `h1` |
| `--t-d1` | `clamp(1.7rem,3.6vw,3rem)` | `h2`, big numbers |
| `--t-d2` | `1.4rem` | `h3`, stamps, door numbers |
| `--t-title` | `1.0625rem` | row titles, buttons |
| `--t-body` | `1rem` | body |
| `--t-small` | `.875rem` | meta, fine print |
| `--t-label` | `.75rem` | caps labels, tracking `.12em`, weight 800 |
| `--t-micro` | `.6875rem` | caps tags, tracking `.12em`, weight 800 (11px floor) |

  Fluid one-offs that stay outside the scale: the timer, the ticket number, `.pagehead h1`, and
  player labels sized with `cqi`. Nothing renders under 11px.

### 4.2 Borders, radii, spacing
- Border widths: `--bw-hair:1px` (colour `--line`), `--bw:2px`, `--bw-strong:3px`.
- `--bw-strong` only on: Start button, today's door, the player card, the ticket stamp.
- `--bw` on controls (buttons, inputs, swap, choice). Everything else is hairline or no border.
- Radii: `--radius-chip:.25rem`, `--radius:.5rem`, `--radius-card:1rem`, plus `50%` and `0`.
- Spacing uses `--space-1…12` (add `--space-5:1.25rem`). Fluid `clamp()` page paddings may stay.
- Dashed or dotted lines mean only: missed day, locked badge, paused player. At most 6 uses.
- The 6px left stripe is the coach's only (`.coach`). Toast, award and callouts lose it.
- No box-shadow elevation is added; depth comes from fill contrast (pine / paper / cream-deep).

### 4.3 Shared pieces (Crew will reuse them)
| Class | What | Replaces / used by |
|---|---|---|
| `.chip` (+ `.chip-solid`, `.chip-lime`, `.chip-line`) | caps micro label, `--radius-chip` | `.tag`, `.pl-next-k`, `.coach-tag`, `.door-tag`, Demo label |
| `.card` (+ `.card-pine`, `.card-line`, `.card-note`) | padded surface, `--radius-card` | `.hours`, `.streakbox`, `.empty`, backup, awards |
| `.lrow` | list row: `.lrow-lead` (24-40px), `.lrow-main` (title + meta, `min-width:0`, ellipsis), `.lrow-end`; `min-height:3.5rem` | run-sheet rows, history rows; Crew rows later |
| `.avatar` | 2.25rem circle, initials, body 800 | Crew rows later |
| `.status` | one line: dot + small text; `.is-ok`, `.is-wait`, `.is-off` | backup line now; sync status later |
| `.sheet` | `<dialog>`: bottom sheet under 700px (`max-height:88dvh`, top corners `--radius-card`), centred card (40rem) from 700px; sticky header (kicker, title, Close); scrolling body; optional sticky footer | How to now; friend sheet later |

### 4.4 Player
- DOM order and all `data-part` hooks unchanged. Layout changes are CSS `order` and alignment.
- Timer, next-up and controls are bottom-anchored: `.pl-clock{justify-content:flex-end}`.
- The coach line moves to the slot under the move name (CSS `order`), where the clip sits when
  there is one. Clip shown → coach hidden (unchanged rule). Next-up no longer shifts.
- `.pl-paused` is absolutely positioned over the clock so pausing takes no height.
- Clip frame: `--bw` border in `currentColor`, `--radius`. Full colour (**Owner**).
- The `figcaption.pl-clip-tag` is removed (fixes the stale label and the announced caption).
- `.pl-howto`: 44px min height, cream fill, pine text, `--bw` pine border, bottom-right of the
  clip. Lime stays the Pause colour.
- Focus ring on anything over footage: 3px cream outline plus a 2px pine `box-shadow` ring.
- Rest screen: the label line reads "Rest"; the next move's name is the `h1`; the "Next" chip
  stays; "Next up … After that:" becomes "Then …".
- In the player the toast sits directly above the controls, `pointer-events:none`, never over
  Quit, the clip's How to button or the controls.

### 4.5 How to sheet and run sheet
- Uses `.sheet`. The header shows "How to" and the move name and stays pinned.
- "Fitmas cue" gets the coach treatment (`.coach` block). Position in the order is unchanged.
- Tips and Common mistakes are plain labelled lists. Safety is the single boxed block (`.card-note`).
- `.howto-note` loses its dashed border (hairline top rule).
- Loading / no-demo state keeps the sheet's minimum height (`min-height:50dvh` on phones).
- The dialog video has `controls` in every mode (pause available).
- Page scroll is locked while a dialog is open.
- Run sheet: the name stays the trigger with a 44px hit area and no underline or chevron. Rows
  whose clip is known get a `Demo` chip (**Owner**). Rows without one look plain.

### 4.6 Navigation
- Under 700px the four nav links become a fixed bottom tab bar (**Owner**): 56px plus the bottom
  safe area, text labels, active item marked with a `--bw-strong` pine top rule and pine text.
- Hidden during a workout (it lives inside `.top`, already hidden by `body.is-playing`).
- `main`, the footer and the toast clear the bar. Desktop keeps the top nav.

### 4.7 Today
- First screen at 390x844 (open state): header, date line, ticket, Start, then free space from
  y ≤ 400 for the Crew card.
- Streak / Best / Rank become one `.status`-style meta line under the ticket.
- Coach line moves below that line, compact.
- Backup card becomes a one-line notice with "Export" and "Not now", placed after the run sheet.
- Missed-day notice becomes one line with an inline "Make it up" link.
- Done state: the status list (status, finished, swaps) becomes one meta line.
- Rank text: when no rank is earned, show progress to the first unearned rank, e.g.
  "Foundation 4/5", never "Unranked".

### 4.8 Done, Over, Calendar, Progress
- **Done:** order is stamp + `h1`, one coach line, one award (the first; the rest in a
  `<details>` "N more"), the stats grid, notes, actions. One empty hook `data-slot="done-prompt"`
  is not added; the sync branch inserts its prompt after the coach line.
- **Over (not all done):** a new coach context `overShort` replaces the "done" line.
- **Calendar:** late days use a pine-tint fill with a pine `--bw` border (no cranberry). Locked
  doors: cream-deep fill, hairline border, a small lock glyph, no handle, no dashed inset.
  Desktop columns use `minmax(0,1fr)`.
- **Progress:** earned badges first; locked badges inside a closed `<details>` ("10 locked").
  Rank ladder rows are compact `.lrow`s with a thin progress bar. Empty states are one `.card-note`.

### 4.9 Drawings
- Tree mark: inline SVG, three stacked triangles skewed -10°, used in the header and the favicon.
- Lock glyph: CSS mask from an inline SVG data URI, `currentColor`.
- Badges: 24px stroke icons from a new `js/icons.js`, one per badge id. Letter codes leave the UI;
  `mark` stays in the data (the story card uses it).
- Ornament on the Over screen: `assets/ornament.svg` (bauble with the tree mark), transparent, no
  blend mode. `assets/ornament.jpg` stays for the story card canvas.

## 5. Out of scope
- Building any sync, sign-in or Crew UI (next branch). Settings copy that says "this device only"
  stays, because sync ships off; the sync branch changes it when cloud is on.
- The story card canvas (`js/story.js`).
- Exercise content: which moves have clips, the API prose, the footage itself.
- A dark theme.
- Auto-resume after closing How to (owner has not asked; the Paused stamp shows the state).

## 6. How we know it worked
- `npm test` passes, including a new CSS budget test.
- `node tools/ui-check.mjs` passes at 390x844, 390x667 and 1440x900.
- A third `/impeccable critique` scores at least 32/40 with no P0 or P1 issues.

## 7. As built

Deliberate differences from the text above:

- `.pl-name` and `.brand` are two more fluid type one-offs outside the eight-step scale, as are `.bignum small,.bigstats small` (`font-size:.5em`, relative to the number beside it) and the container-sized `.ticket-phase`.
- Two tokens the spec did not name: `--focus-w` (focus ring width, kept out of the border budget) and `--stripe` (the coach's stripe).
- `.card-note-row` is a modifier of `card-note` for Today's one-line notices; `status` has a fourth kind, `plain` (no dot).
- `lrow` takes three extra options: `href` (the title is a stretched link), `noteHtml` (a full-width note line) and `wrap` (two-line title).
- The backup notice states its reason ("N workouts live only in this browser") and its two actions drop to a second row when they do not fit beside it.
- The missed-day notice reads "It counts if you make it up."
- The Over screen says "Time's up." when the challenge ended short of every day, "Challenge complete." only when all were done.
- The history empty state has no coach line and no "Open today" button.
- The Progress page head shows the rank name only once a rank is earned.
- Run-sheet row numbers are muted and block times are pine.
- On phones the lock glyph sits in the locked tile's top-right corner.
- `refreshRunSheet` redraws the run sheet's move rows when clip data arrives, which adds the Demo labels. Today and day pages ask for the data of every row of the run sheet on screen (`prefetchRunSheet`: Day 1's preview before the start too; cache and 24h TTL respected, three at a time, at most once a minute per row, clips not warmed), so the same rows carry the label on every device; a row gets it only when its move really has a clip (no demo id, or API data without a video: no label).
- Intervals in plain words (critique 4): calendar phase heads read "25s work / 35s rest"; run-sheet block notes sit under the block title across the block ("2 rounds · 35s work / 25s rest", "A then B, twice · 35s work / 25s rest"), one line at 390, wrapping only after a " · " at 320; the seconds' "s" stays lower case inside the caps label.
- With the How to sheet open the page's reserved scrollbar gutter takes the backdrop's colour over cream (`html:has(dialog[open])`), so the dimming has no bright strip and nothing jumps sideways. On desktop Today's left column (ticket, Start, meta, coach) stays beside the run sheet (sticky) from 40rem tall.
- Focus rings are lime on every pine surface (one rule in `css/styles.css`) and pine on the lime rank award.
- Nothing in the player overlaps anything else (critique 4). There is no floating toast in the player: a message (the Skip quip, or any other toast such as the save warning) takes the next-up row's place for its time (`.pl-quip`, `role="status"`, a cranberry "Coach" or "Note" chip and italic text so the swap is noticed), always in full, never clamped or ellipsized (critique 5): `fitPlayer` keeps the row as tall as the longest message of the voice in use (`reserveBelow`), so the timer never moves for one; the next-up line comes back after. Under 560px tall, where the row is hidden, it sits over the cue in the cue's box instead, only when it fits there whole; a coach quip that does not, or that would cover the How to button standing in for a clip, is dropped, the save warning never is (it waits, or becomes a normal toast on leaving the player). The message slots are emitted empty by the template (also with demos off) and kept across patches (`data-keep`), so a message neither flickers nor is announced twice; `#toast` is hidden in the player.
- No blanket "hide the cue on short screens" rule: when the clock box is too short, `fitPlayer` gives way above the timer in the order clip (shrink, then hide), coach line (its slot shrinks, then it hides), the block / time-left line (`.no-meta`, added in critique 5 so the taller next-up row does not cost a small phone its How to button), the How to text button, cue last. Small or narrow screens (under 700px tall or 420px wide) take the clip down to 84px tall, so one-line-name moves show it at 320x568. When the clip is hidden, a 44px **How to** text button (same `data-act`/`data-ref` as the clip's) ends the cue; never both. The coach line shows wherever it fits (no viewport rule). Whatever room is left is shared out above the slot's first part and above the timer, so no single empty band opens under the cue.
- The clip's slot is a function of the viewport: 27dvh tall, at most 3:4 of the card's width; a wide clip on a narrow phone is cropped (object-fit:cover) to no squarer than 4:3. On screens 741px and taller a move without a clip gives the coach line the same slot (centred, a larger quote), the cue is `--t-title` and the player's gap is `--space-4`.
- The clip's frame (`--bw` currentColor) appears with its first frame of video (`.has-frame` on `loadeddata`); until then the box is a borderless pine-soft (pine-tint at rest) placeholder of the same size with the How to button.
- `.pl-paused` (the PAUSED stamp) is in flow above the timer at zero net height, lifted 30% of its height to straddle the digits' top edge, not absolutely positioned. The clock keeps a top padding for its rise in every state, so it never touches the screen-dim note or the cue and pausing resizes nothing.
- At rest the REST and NEXT chips share the first line (centred as a pair); under 560px tall the next move's name joins them when it fits. The quit confirm replaces the controls (critique 5): Keep going (the one primary) and Quit stand in the controls' grid where Back/Pause and Skip were (those, the next-up row and the header's Quit are hidden, Quit keeping its box), under a cranberry rule with the question in the display face and the saved-spot line, on the player's own surface; it lies over the bottom of the card and `reserveBelow` keeps room for its text under the timer in every state, so neither the timer nor the header moves when it opens or closes. Landscape phones have no room under the timer, so there it is one row in the controls' box (text left, buttons right); narrow screens under 560px tall keep an empty row under the timer for it. The coach's quit line takes the coach line's slot where that shows.
- Player keys: Space pauses and resumes (not on a focused control), ArrowRight skips and ArrowLeft goes back (not in a text field, not with a modifier, not behind the quit confirm), Esc cancels the quit confirm and returns focus to Quit.
- `js/story.js` changed its font stack and now calls `document.fonts.load` for the bundled 800 italic face, because Impact left the stack and the canvas needs the face fetched before it draws.
- Critique rounds: round 3 scored 29/40 (snapshot `.impeccable/critique/2026-12-01T22-42-07Z__index-html.md`) with one P1 (the player toast over the timer and next-up), fixed afterwards.
- The screen-dim note covers the cue (same box) instead of replacing it, so pausing never resizes the clip.
- The disabled Back button stays opaque (its label dims, its edge is pine-soft / `--line`), so its focus ring keeps full contrast.
- Today's meta line labels the rank part (`rankMeta` next to `rankLabel`): "Rank: Foundation" once earned, "4 of 5 days to Foundation" before (critique 4; it fits one line at 390 beside Streak and Best, so Best stays). Each part is kept together with no-break spaces, so a narrow phone wraps it only after a "· ". The Progress streak box says "Best streak".
- The Over screen's stats are the done screen's card slab (`bigstats recap-stats`) inside the page column, with the coach line on cream above it; its kicker is the date range plus "Over"/"Complete" instead of the brand.
- The Settings toggles have no visible On/Off text: the switch's fill and knob show the state, the checkbox (`role="switch"`) tells screen readers.
- On desktop every door tile shares one bottom line: number left, date right with the lock just before it, a Light/Test chip above the date.
- `avatar(name, { pine: true })` (`.avatar-pine`) and a status line inside `.card-pine`/`.dark` (cream text, lime "done" dot) exist for Crew; no screen renders an avatar yet.
