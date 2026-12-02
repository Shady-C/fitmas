# devteam plugin: design

Status: complete; awaiting the owner's approval. This file lives in the Fitmas repo only until the plugin's own repo exists; it moves there first.

## 1. Intent

The owner is one person building products alone, from idea to launch. A real product needs a team: product, design, architecture, security, infrastructure, engineering, review, release, operations and documentation. `devteam` is that team as a Claude plugin. It must work in any of the owner's projects, not only Fitmas.

The owner is the founder. The plugin does the jobs and brings the owner decisions. The owner checks each stage, can skip stages, and is told when skipping or a thin stage puts the work at risk.

### Why: what went wrong before

A review of 16 earlier sessions (Fitmas, audit-plugin, LOE, Risiti, House Mbezi) found the following.

1. **Compaction was not the main cause of agents missing things.** Six Fitmas sessions had one compaction between them, with no visible quality drop.
2. **Handoffs lost context.**
   - Spawned sessions lacked the plugins their brief relied on. One silently skipped all code review.
   - The owner carried context between sessions by pasting chat text.
   - Briefs and ledgers lived in scratchpads or git-ignored files.
   - Discovery happened in Cowork and architecture in Claude chat, so neither wrote to the repo.
3. **Stages ran late or never.**
   - UI was designed through post-build critique: five rounds took the score from 25 to 30 out of 40, against a target of 32, at a cost of about $179.
   - There was no threat model anywhere.
   - Infrastructure accounts did not exist when the build finished, so features shipped switched off.
   - Licences were never checked.
4. **Decisions were made without the owner.** Orchestrators made 21 or more "rulings" per build, reported only afterwards. Plans were approved in minutes with design decisions buried inside them.
5. **Nobody owned integration.** Fitmas has four unmerged branches, and two of them conflict in 9 files.
6. **Verification gaps.**
   - Fixes made after the final review were not re-reviewed.
   - Checks only asserted the literal finding rather than an invariant.
   - Reviewers ran on mixed models.
7. **Memory tooling (claude-mem) silently saved nothing for weeks.**

The review also found what worked, and the plugin keeps it:

- spec and plan files in git;
- a fresh implementer and an independent reviewer per task;
- a whole-branch final review;
- the cheapest capable model per job;
- honest closing reports.

## 2. Goals

- Run any project from idea to operating product through defined stages, each with a named job, a written output in the repo, and an independent check.
- Keep all state in the repo, so a new session, a child session, Cowork, or a future human picks up exactly where the work is.
- Let the owner skip any stage. Catch skips and thin stages that create real risk, at a readiness gate before build.
- Bring decisions to the owner before work depends on them, never as a closing report.
- Make every codebase understandable early enough that parts can be handed to human developers.
- Raise quality: UI that does not look AI-made, sound code, and security and infrastructure planned before build.
- Show where every project and feature stands, from the computer and the phone.

## 3. Non-goals

- Replacing the craft plugins already on the account (superpowers, impeccable, taste-skill, emil-kowalski-skills, security-review, c-level). devteam calls them.
- A general orchestration framework or runtime. devteam is skills, agents, hooks, templates and one board page.
- Cost and trace telemetry in v1. OpenTelemetry to Langfuse or Grafana is a later option.
- Mirroring state into Notion, Zoho Projects or Linear.
- Team or multi-user features. There is one owner, though the docs are written for a future team.

## 4. Anti-goals: failure even if it works

- Gates the owner learns to rubber-stamp, because each checkpoint is too long or too vague to judge on a phone.
- Ceremony on small work. A one-line fix must not go through eight stages.
- A process that silently degrades when a dependency is missing.
- State that exists in two places and drifts.
- Generated docs that look complete but are wrong, and that nobody checks.

## 5. Constraints

- **One plugin package for Claude Code and Cowork.** It is installed on the owner's claude.ai account, which makes it available in Cowork, Claude Code on the computer, cloud sessions and their children.
  - Declaring the plugin in a repo's `.claude/settings.json` does not reach cloud sessions, so it is a convenience only.
- **Cowork's limits:**
  - It writes only into folders the owner connects.
  - Its shell runs on Anthropic's servers, so git, builds and tests happen in Claude Code.
  - Hooks and agents run in Cowork.
  - Whether Cowork honours an agent's pinned model is unconfirmed (see §16).
- **The Workflow tool runs inside a Claude Code session and needs explicit opt-in.** A skill whose instructions call a workflow counts as opt-in, so devteam's skills may call its own saved workflows. Whether Cowork offers workflows at all is unconfirmed; there, stages fall back to subagents.
- **Project types vary:**
  - no-build static sites (Fitmas, House Mbezi);
  - web apps with Supabase or Cloudflare backends (Fitmas sync, Risiti);
  - Claude plugins (audit-plugin, LOE).
- **The owner's working style:**
  - Works on the computer, and on the phone when away.
  - Gives short go/no-go answers and usually takes the recommended option.
  - Nothing is pushed or merged without asking.

## 6. Approaches considered

- **A. A thin team layer over the existing plugins.** CHOSEN by the owner. devteam adds the lead, jobs, stage checks, gate, state files, board and system map, and calls existing skills for craft. Least to build, and it keeps upstream improvements. The cost is a dependency on plugins that change; the dependency check in §12 contains that.
- **B. Self-contained.** Copy or rewrite the needed skills into devteam. Full control, but three to four times the build, and the copies must be maintained by hand.
- **C. On an existing orchestration framework** (claude-flow, Taskmaster, Backlog.md). Rejected: these are local-only, have their own task formats separate from the repo state, and have no notion of stages or gates.

Decided by the owner during the brainstorm:

- A shared plugin across Cowork and Code, with Claude chat dropped from the workflow.
- The full team of jobs in §7, with "nothing missing".
- The system map and documenter jobs, starting at architecture (§10).
- Built-in tools for session status, plus devteam's own stage board (§11).
- Gate behaviour B: stop, the owner may override with a reason, and the override stays visible (§9).
- Approach A.

## 7. The team (jobs)

A job is not an agent. One agent may hold several jobs; §13 maps jobs to agents and models.

| Stage | Jobs | Main output |
|---|---|---|
| Lead (always) | Project lead: runs stages, keeps the ledger, routes work, brings decisions to the owner, owns integration | `ledger.md`, `open-questions.md`, board |
| Discover | Product: problem, users, scope, success measures. Researcher: competitors, prior art, APIs, licences, costs | `brief.md`, `research.md` |
| Define | UX designer: flows and the full state inventory. Visual designer: direction, design system, mockups. Writer: copy and voice | `design.md`, mockups, `DESIGN.md` (project) |
| System design | Architect: system design, data model, build vs buy, decision records. Security: threat model and privacy. Infra: hosting, accounts, environments, secrets, cost, CI/CD. Cartographer: intended system map | `architecture.md`, `docs/adr/*`, `threat-model.md`, `infra.md`, `ARCHITECTURE.md` (project) |
| Plan | Tech lead: tasks with named tests, branch and merge order | `plan.md` |
| Build | Engineers; test engineer (test strategy, real-device checks); documenter (part guides) | code, tests, `docs/parts/*` |
| Verify | Code reviewer, QA, design critic, accessibility, security reviewer, map drift check | `verify.md` |
| Release | Release manager: integrate, deploy, rollback plan, changelog | `release.md`, `CHANGELOG.md` |
| Operate | Ops: monitoring, errors, backups, incidents. Feedback: user input turned into new briefs | `ops.md`, new feature folders |
| Grow (optional) | Analytics, launch, marketing (via c-level-agents) | `grow.md` |

## 8. Stages and their checks

Every stage ends with an independent check by a different agent from the one that did the work. The check tests substance, not just whether a file exists. Each check is a short checklist in the plugin (`checks/<stage>.md`) that the builder writes. These are the minimums:

- **Discover:**
  - The problem is stated in the user's terms.
  - Success is measurable.
  - Non-goals are listed.
  - Every external API or asset has its licence and cost recorded.
- **Define:**
  - Every screen has its states listed: empty, loading, error, long content, smallest phone, landscape, keyboard, reduced motion.
  - Transient messages (toasts, confirms) have a designed home.
  - The owner has seen the mockup on a real screen.
  - The copy is true in every state.
  - The visual direction was reviewed against taste-skill or impeccable before build, not only after.
- **System design:**
  - Every external service has an account owner, a cost, a failure mode and how secrets are stored.
  - Every significant choice has a decision record with the alternatives and the reason.
  - If the feature touches accounts, user data, payments or a server, there is a threat model, and its abuse cases are listed for the plan to test.
  - The intended system map is updated.
- **Plan:**
  - Each task names its tests.
  - Each threat-model abuse case maps to a test.
  - Parallel branches have a merge order and an integration owner.
  - Owner decisions are resolved or listed as blocking.
- **Build:**
  - Each task gets an implementer, then a reviewer, then fixes, then a re-review of the fixes.
  - Docs for the part changed are updated in the same commit.
- **Verify:**
  - Whole-branch review.
  - Design critique with screenshots at defined viewports, run by a pinned model.
  - Checks are written as invariants (for example "nothing overlaps at any viewport"), not just against the literal finding.
  - Fixes made after the final review are re-reviewed.
  - Map drift check.
- **Release:**
  - Branches are integrated in the planned order.
  - The deploy is reproducible.
  - There is a rollback plan.
  - The owner accepts the result after seeing the real thing.
- **Operate:**
  - Errors are captured somewhere the owner sees.
  - Backups are confirmed for any stored data.

Each stage ends in one of these states:

- `done`
- `skipped: <reason>`
- `not needed` (from the project profile)
- `overridden: <reason>` (§9)

## 9. Readiness gate (before Build)

`/gate` runs every stage's check against the feature folder and lists what is missing.

Skips are free unless they hit a **risk trigger**. The built-in triggers are:

- UI changes without an owner-approved design and state inventory;
- accounts, user data, payments or a server without a threat model;
- an external service without a provisioned account and stored secret;
- parallel branches without a merge order;
- unresolved blocking owner decisions.

When a trigger fires, the gate stops and gives the owner a one-screen summary: what is missing, why it matters, and the recommended fix. The owner then either fills the gap, or overrides with a one-line reason.

An override is written to `ledger.md` and shown red on the board until the gap is filled. The final release report repeats every open override.

## 9a. Owner checkpoints (decided by the owner: option A)

Stages chain on their own once their independent check passes. The owner is stopped only at these points:

1. **After Discover:** approve the brief.
2. **After Define:** see the design on a real screen and approve it (UI work only).
3. **At the readiness gate:** covers architecture, security, infrastructure and the plan.
4. **At Release:** accept the real thing.
5. **Whenever an open question blocks work:** this includes a ruling that would change what gets built.

Each stop is one screen, readable on a phone, in this order:

- the weakest points and the risks first;
- then the recommendation;
- then what was done;
- links to the full files.

The owner can answer in a word ("go", "fix 2", "override: reason"). Skipped checkpoints follow the stage's state (a skipped Define has no design checkpoint).

Option B (wait after every stage) was rejected as slow while away and prone to rubber-stamping. Option C (gate and release only) was rejected because the brief and design would reach the owner too late.

## 10. Making the system understandable (cartographer and documenter)

These jobs start at System design, before code exists.

1. **The intended map.** The project's `ARCHITECTURE.md` holds one Mermaid diagram of the system's parts (clients, servers, databases, external APIs) and how they connect. Each part gets one line saying what it owns. Decision records live in `docs/adr/NNNN-title.md`.
2. **The actual map.** Graphify runs in code-only mode (`GRAPHIFY_BACKEND=none`, so there are no model calls and no data leaves the machine).
   - It is kept current by its git hook.
   - Agents query it rather than re-reading files.
   - `GRAPH_REPORT.md` is committed.
   - Graphify is skipped for projects under a size threshold, where the diagram is enough.
   - It must be installed by the project's setup, and its absence is reported like any missing dependency.
3. **The drift check.** At Verify, the intended map is compared with the actual one. A part that exists in code but not on the map, or a connection that is not on the map, is a finding.
4. **Part guides.** Each part has `docs/parts/<part>.md` covering:
   - what it does;
   - what it talks to;
   - how to run and test it;
   - known traps;
   - its decision records.

   This is the page handed to a new developer who will own that part.
5. **Docs are part of done.** A task that changes a part's behaviour updates its guide in the same commit, and the reviewer checks it.

## 11. Seeing what is happening

- **Session status:** use the built-in tools, not devteam.
  - Claude Projects and the session list show what is working, waiting on the owner, or ready for review, on the phone and the desktop.
  - The `claude agents` view covers local parallel sessions.
  - `/workflows` shows live progress inside a workflow run.
- **Stage board:** devteam's own page, published as a private Claude artifact.
  - It shows a matrix of projects and features against stages, with each stage's state, gate status, overrides (red) and what is waiting on the owner.
  - It links each stage's output file, session and PR.
  - It is generated only from the repo state files, so there is no second copy.
  - `/status` rebuilds and republishes it after every stage.
  - Approvals happen in the session, not on the board.
- A cross-project list of projects lives in the plugin's user data, so the board can show every project.

## 12. State files

**Per project (written by `/kickoff`):**

```
CLAUDE.md                 profile, stack, commands, read order, a short summary of the devteam rules
ARCHITECTURE.md           intended system map (§10)
DESIGN.md                 design system and visual direction (UI projects)
docs/adr/                 decision records
docs/parts/               part guides
docs/branches.md          branches in flight, owner of integration, merge order
docs/open-questions.md    decisions waiting on the owner, newest first, each with a recommendation
docs/features/<name>/
  ledger.md               stage states, checks, overrides, links to sessions and PRs, rulings
  brief.md  research.md  design.md  architecture.md  threat-model.md  infra.md
  plan.md  verify.md  release.md
```

Rules:

- State files are committed, never git-ignored.
- An agent reads files, not chat history. Every brief to a subagent names the files to read.
- **Rulings:** an agent's judgement call is recorded in the ledger at the time it is made, marked as a ruling.
  - A ruling that changes what gets built, or overrides the plan, becomes an open question and does not proceed.
  - Small rulings are listed at the next checkpoint.
- The SessionStart hook prints the current feature's ledger summary and any open questions.
- The Stop hook warns when work was done but the ledger was not updated.

## 13. Agents and models

These are plugin subagents with pinned models, chosen from the review's evidence. The exact roster (how many jobs each agent holds) is left to the builder; this is the policy.

| Work | Model |
|---|---|
| Lead, architecture, threat model, whole-branch final review | fable |
| Per-task review, design critique, security review, stage checks | opus |
| Implementation of well-specified tasks, docs, writing | sonnet |
| Research fetches, file and graph lookups | haiku |

The same check always uses the same model, so scores are comparable across rounds.

**Dependency check:** at session start, devteam verifies that the skills it relies on are present (superpowers, impeccable, taste-skill, security-review; Graphify where the profile needs it). If one is missing, it says so loudly in the session and marks the affected stages red on the board. It never silently skips a step.

## 14. Workflows

The Workflow tool runs a script that orchestrates many subagents in a fixed shape, with a live `/workflows` view. devteam ships saved workflows for the stages where the shape is fixed and skipping a step would be the failure:

- **verify:** parallel reviewers (code, security, design critique, accessibility, map drift), each finding independently verified before it is reported.
- **design-critique:** two critics (visual review and detector plus measurements) at fixed viewports, with a pinned model.
- **build-loop:** for each plan task, implement, then review, then fix, then re-review. The script guarantees every task is reviewed and every fix re-reviewed.
- **research:** a parallel fan-out for Discover (competitors, APIs, licences, costs).
- **gate:** stage checks run in parallel.

The lead runs everything else as subagents in its own session. Separate sessions are used only for genuinely parallel features; each gets the plugin through the account install, and its own ledger in its feature folder.

## 15. Commands (skills)

| Command | What it does |
|---|---|
| `/kickoff` | Set up a project: pick a profile, write `CLAUDE.md` and the state files, install Graphify if the profile needs it, register the project for the board |
| `/feature <name>` | Start a feature folder and ledger; ask the owner which stages apply |
| `/stage <name>` | Run one stage with its jobs, then its check, then update the ledger |
| `/gate` | Readiness gate (§9) |
| `/integrate` | Merge parallel branches in the planned order, resolve conflicts, run all tests |
| `/status` | Summarise in the session and republish the board |
| `/handover <part>` | Assemble the part guide, map excerpt and decision records for a new developer |
| `/retro` | After a feature: compare what happened with the ledger, and propose changes to devteam's checks and triggers |

**Project profiles** set which stages are required and which triggers apply. They are cumulative:

- `static-site`:
  - Discover (light: brief only);
  - Define;
  - System design (light: the map in `ARCHITECTURE.md` and decision records; no threat model unless a trigger fires);
  - Plan, Build, Verify, Release.
- `web-app`: everything in `static-site`, plus the full System design (threat model, infra) and Operate.
- `claude-plugin`: everything in `web-app`, plus two extra checks:
  - evals, a check inside Verify: the skills behave as intended on a set of test prompts;
  - an upgrade path, a check inside Release: existing installs and their data survive the new version.

The owner may add profiles.

## 15a. Builder-check answers (decisions made while writing this up; the owner should check them)

1. **Small work.**
   - Work done with no active feature is ad hoc. devteam stays out of it: no ledger, no gate, and the Stop hook stays quiet.
   - `/feature <name> --quick` creates a feature with only Build and Verify, for changes the owner wants tracked.
   - The lead suggests a full feature when a request touches UI design, user data, a new external service or more than one part. The owner decides.
   - Hooks only act when the session works inside an active feature's branch or folder.
2. **Superpowers process skills are wrapped, not replaced.**
   - devteam's stages call `brainstorming` (Discover and Define), `writing-plans` (Plan) and `subagent-driven-development` or the build-loop workflow (Build).
   - Each call is told to write into `docs/features/<name>/` instead of `docs/superpowers/`. The project's `CLAUDE.md` states this path rule, and user instructions take precedence over skills.
   - Existing `docs/superpowers/*` files stay where they are, and the adoption step links them from the ledger.
3. **Cowork.**
   - Cowork runs Discover, Define and System design against a connected local clone of the repo, writing the state files directly.
   - It cannot commit, so the next Claude Code session's SessionStart hook detects uncommitted state files and commits them locally on the feature branch. It never pushes without asking.
   - The board marks a stage "written, not committed" until then.
   - Plan, Build, Verify, Release and Operate run in Claude Code only.
4. **The board across projects.**
   - The board is a private artifact with its own small database, which holds:
     - the project registry;
     - one record per project and feature with its stage states, overrides and open questions.
   - Each project's `/status` parses that project's own state files and writes its record. The board renders all records.
   - The repo files remain the source of truth; the database is a cache rebuilt from them on every `/status`.
   - The board's address is stored in the plugin's user config and in each project's `CLAUDE.md`, so any session on any device can find it.
   - No cross-repo GitHub reads are needed.
5. **Profiles** are cumulative, as listed above. Every profile includes Discover and Plan, at least in a light form.
6. **Existing work.**
   - `/kickoff` on a project with work in flight runs an adoption step: one feature folder per open branch or recent feature.
   - Stage states are backfilled from the existing specs, plans and commits. A stage is marked `done` (with a link to the evidence) or `skipped: not done before devteam`.
   - The gate then runs on adopted features like any other, so on Fitmas, sync and Crew will be stopped for a threat model and a provisioned Supabase account.
7. **Owner checkpoints:** see §9a (the owner's answer).

## 16. Open items the builder must confirm early

1. Whether Cowork honours an agent's pinned `model`. If not, Cowork stages note the model actually used.
2. Whether the Workflow tool is available in Cowork. If not, Cowork stages use subagents and the verify and build workflows run only in Code.
3. Whether a plugin-defined saved workflow can be called by name from a skill, or must be shipped as a script path.
4. Whether account-installed plugins reach sessions spawned by another session. Test this on the first pilot.

## 17. Left to the builder

- The plugin's own repo name and layout, and the marketplace setup.
- The exact agent roster and prompts, within §13.
- The checklist wording in `checks/`, within the minimums in §8.
- The board's layout and the size threshold for Graphify.
- Hook implementation details.

## 18. Rollout

1. Create the plugin repo (owner approval needed) and build v1.
2. Install it on the owner's account.
3. **Pilot on Fitmas:**
   - `/kickoff` (profile `web-app`, since sync adds a server);
   - `/integrate` the four open branches;
   - take sync and Crew through the gate (threat model, Supabase account), then release.
4. **Second pilot** on a different profile (audit-plugin or Risiti).
5. `/retro` after each feature; devteam's checks improve from real misses.
