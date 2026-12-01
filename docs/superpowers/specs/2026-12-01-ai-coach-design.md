# AI coach — design

Date: 2026-12-01 · Status: draft for the owner's review (written for later work; builder's calls marked)

## Intent

"The perfect workout for you" means Fitmas knows **where you are now, what you can and
can't do, how long you've been training, and what you want by Day 30**, and keeps
adjusting as the month goes. The adaptive picker (`2026-12-01-adaptive-picker-design.md`)
already adapts to history, setup and taps. Generative AI adds what plain rules can't:

1. **Understanding you in your own words** at setup: goals, history, injuries, "my left
   knee clicks on lunges".
2. **Reading your notes** ("shoulder felt pinchy on pike push-ups") and acting on them.
3. **Explaining your numbers** in the coach's voice: a phase report instead of a table.
4. **Setting and tracking a real Day-30 goal**, tied to the benchmark tests.

The AI never picks moves and never sits between you and Start. It writes a small,
validated **tuning** (exclude, avoidTags, tierShift, favour) plus words, and you accept or
decline each change.

## Goals

- **Setup ("Get set up")**, about 3 minutes, on first run or from Settings:
  - Where you are now: the Day-1 benchmark tests (max push-ups, squats in 60 s, plank,
    deep squat hold), offered right in setup, and a "Can you do this?" checklist (a full
    push-up, a pike push-up, a 30 s forearm plank, a jump squat without pain, a single-leg
    RDL without losing balance).
  - Training history: how long you've been training (never / under 3 months / 3–12 months /
    1 year+), and how many days a week lately.
  - Goal for Day 30: pick a focus (build the habit / get stronger / more endurance /
    move better / lose some weight) plus, in your own words, what you want. The coach turns
    it into one measurable target tied to a benchmark ("20 push-ups by Day 30, up from 12").
  - Things it should know that are easy to forget:
    - **Injuries and pain**: where (knees, wrists, shoulders, lower back, other) and free text.
    - **Health check**: a short yes/no screen (heart condition, chest pain on exertion,
      fainting or dizziness, pregnant or recently postpartum, surgery in the last 6 months,
      a doctor told you to limit exercise). Any yes: Fitmas suggests checking with a doctor,
      the coach never raises difficulty, and setup still works.
    - **Equipment**: backpack yes/no and roughly how heavy you can load it.
    - **Space and noise**: downstairs neighbours or a small room (→ no jumping).
    - **Age band** (under 18 asks for a parent's OK; 50+ starts gentler).
    - **Sleep and stress lately**, and the days you're likely to miss (shapes the coach's
      tone and the check-ins, not the plan).
    - **Moves you already love or hate**.
  - Setup works without AI: every structured answer maps to the profile and a tuning by
    rule. The AI adds the free-text reading, the goal and a welcome message.
- **Phase check-in** after days 5, 10, 15, 20 and 25 (shown on next open): a short report
  in your chosen voice (what went well, what to watch, progress toward the goal) and a
  proposed tuning for the next phase, with "Use these changes" or "Keep my plan".
- **Notes that matter**: pain words in notes or setup lead to excluded moves for that joint
  and a "stop if it hurts; see a professional if it keeps up" line, never a diagnosis.
- **Your mix, explained**: the latest check-in's summary sits on top of the Your mix screen.
- **Finale** after Day 30: benchmarks Day 1 → 15 → 30 against the goal, what changed, and
  a suggested setup for the next run that you can carry into a reset.

## Non-goals

- Free chat with the coach (possible later).
- AI-generated exercises, cues, timings or day structure.
- Medical advice, diagnosis, nutrition or diet plans, weight targets in kilograms.
- AI on every workout or every open. Calls happen at setup, five check-ins and the finale:
  at most about 8 per user per run.
- Wearables, heart rate, photos.

## Anti-goals

- A workout that waits on, or breaks without, the AI.
- A change to your plan that you didn't accept.
- The coach raising difficulty for someone who flagged a health concern or pain.
- Health answers visible to friends, or sent anywhere without consent.
- The API key in the site, or the function usable as a free Claude proxy.
- A savage line about someone's body, weight, age or injury (the existing voice rule).

## Constraints

- Builds on **sync and Crew** (Supabase auth, `progress` table; branch
  `claude/keen-babbage-u3x5t0`) and on the **adaptive picker** (tuning contract, tags,
  ratings, `mixStats`). Both ship first.
- AI runs in a Supabase Edge Function (`coach`) holding `ANTHROPIC_API_KEY` as a secret;
  only signed-in users can call it. Signed-out users get the rule-based setup only.
- Claude API via `@anthropic-ai/sdk` (TypeScript, Deno `npm:` import), model `claude-opus-5-5`
  (the current default) at effort `low`, with structured outputs
  (`output_config.format`) and server-side refusal fallbacks (`fallbacks: "default"`, beta
  `server-side-fallback-2026-07-01`). Model and effort are function env settings so the
  owner can change cost/quality later.
- Costs: per-user limits (setup 3 a day, each check-in 2 tries, finale 2 tries) and a
  monthly global cap; over the cap, the AI features hide and the rules keep working.
- No build step on the site; the function is TypeScript under `supabase/functions/`.

## Approaches

1. **Supabase Edge Function + structured outputs, user accepts proposals (picked).** One
   platform with sync, auth for free, rate limits in Postgres, outputs are schema-checked
   JSON the client validates again with `cleanTuning`.
2. **Cloudflare Worker next to the demos Worker.** Also fine, but needs its own auth check
   against Supabase tokens and its own rate-limit store. More moving parts.
3. **Managed agent / agent loop with tools.** Overkill: each moment is one request with one
   answer. Rejected.
4. **Bring your own API key.** No server cost, but nobody will paste a key. Rejected.

## Design

### 1. Data (client state, synced in `progress`)

- `state.intake = { answers, completedAt }` (structured answers + free text).
- `state.goal = { focus, statement, benchmarkId, target, setAt }`.
- `state.health = { flagged: boolean }` (answers stay in `intake`; `flagged` is derived).
- `state.coach = { consentAt, proposals: { [key]: Proposal } }`, key `setup`, `checkin-5`,
  …, `finale`. `Proposal = { createdAt, message, summary, tuning, goal?, status:
  'new' | 'accepted' | 'declined' }`.
- Accepting a proposal appends a `state.tuning` entry `{ from: next day, source: 'coach', … }`.
- None of this enters `crew_stats`; friends never see it.
- Merge: proposals by key, newer `createdAt` wins, but a decided status beats `new`.

### 2. Server (`supabase/functions/coach`)

- `POST { kind: 'setup' | 'checkin' | 'finale', payload }` with the user's Supabase JWT.
- Checks: valid user; consent flag in payload; per-user limits and global cap in
  `ai_usage(user_id, day, kind, calls, input_tokens, output_tokens)` (RLS: owner read-only;
  writes by the function's service role); `COACH_ENABLED` kill switch.
- Builds the request: a fixed system prompt per kind (cached), the payload as one user
  message, `output_config.format` with the kind's JSON schema, effort `low`,
  `max_tokens` 4000.
- Server rules after the model answers: if `payload.health.flagged` or pain is reported,
  `tierShift` is clamped to ≤ 0; exercise ids not in the payload's catalogue are dropped;
  `stop_reason: 'refusal'` → a polite "couldn't do that one" response, never an error page.
- Logs only token counts, kind and status. No payload content.

### 3. Payloads (built on the client, minimised)

- Setup: structured answers, free text, benchmark values, the exercise catalogue (id, name,
  pattern, tier, tags), the voice.
- Check-in: profile, goal, health flag, last 5 days (rating, swaps, notes, readiness,
  late/missed), move feedback, benchmarks so far, `mixStats` summary, current tuning.
- Finale: the above for the whole run.
- No email, name, dates of birth or friends.

### 4. Model output (one schema per kind, all share these fields)

`{ message (≤ 120 words, in the voice), summary (≤ 60 words, plain), tuning: Tuning,
goal?: { focus, statement, benchmarkId, target }, safety?: 'see-doctor' | 'stop-if-pain' }`

The system prompt covers: the voice rules (savage swears at effort, never at body, age,
weight, gender or injury; clean never swears), the fixed program (it can only steer by
tuning), safety (no diagnosis, no diet, conservative with pain and health flags, never raise
difficulty then), and goal-setting (one measurable benchmark target that is realistic for
30 days from the given baseline and training age).

### 5. Client (`js/coach-ai.js`, views)

- Consent sheet before the first call: what is sent (answers, notes, workout history),
  where (Anthropic, via Fitmas's server), what friends see (nothing new), "Not now" keeps
  rule-based setup.
- Setup screen `#setup` (works offline and signed out); AI step runs after it if allowed.
- Check-in card on Today (new proposals), with Use these changes / Keep my plan.
- Finale screen after Day 30, with "Start a new run with this setup".
- Every call has a timeout (20 s) and failure leaves everything as it was.

### 6. Evals

`tools/eval-coach.mjs` (run by the owner with a key): 12 fixture users (beginner, returning
athlete, knee pain, health flag, no backpack + neighbours, clean voice, teenager, 60+, all
easy ratings, all hard ratings, pain note mid-run, unrealistic goal). For each it checks the
response against hard rules (schema valid; health/pain → `tierShift ≤ 0`; pain joint tag
avoided; clean voice contains no word from the profanity list; goal target within a
realistic band of the baseline) and prints a table. The prompt may only change when this
passes.

## Decided by the owner

- AI is an experiment for later, after sync and the adaptive picker.
- "Perfect workout": knows where you are now, what you can and can't do, how long you've
  trained, and your Day-30 goal; "add things I may have forgotten" (listed under Setup).

## Builder's calls (marked as such)

- Supabase Edge Function over a Worker; accept/decline instead of auto-apply.
- The forgotten-things list, the health screen questions and the age rules.
- Moments (setup, 5 check-ins, finale), limits, timeouts, model and effort defaults.
- Proposal and goal field names.
