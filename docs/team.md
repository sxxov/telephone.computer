# The team

telephone.computer is built by standing roles. Each role owns a domain and its artefacts for as long as the project runs.
A role is defined in `.claude/agents/<slug>.md`, and that file is the brief a session or subagent starts from. The
[manifesto](manifesto.md) says why we work this way, the [RFC](architecture/rfc-v3.md) says what we build, and the
[plan](plan.md) says what each role does next.

## Departments and roles

| Department | Role (`slug`) | Owns | Flow owned |
| --- | --- | --- | --- |
| **Direction** | Delivery lead (`delivery-lead`) | the plan (`mise run t`: `plan/features/` and `plan/tickets/`) and `docs/plan.md`, feature order and owners, the slots and the gate, merge batches, owner steps, reports to the owner | — |
| | Chief architect (`chief-architect`) | the RFC and later `docs/architecture.md`, package boundaries, the owner map (RFC §8.4), proposals, reference-module sign-off, the weekly steward pass | — |
| | Product steward (`product-steward`) | `docs/product.md`, `docs/decisions.md`, the requirement side of every parity checklist, "what does the source app do" research, the release checklist (G5), the owner's question queue | — (the requirement side of every flow) |
| | Conformance reviewer (`conformance-reviewer`) | the per-merge review of diffs against recipes and the audit (RFC §11.5). Read-only | — |
| **Networks and core** | mautrix engineer (`mautrix-engineer`) | `core/bridge`, `core/networks`, `third_party/patches`, upstream bumps and pull requests, recorder taps, the C130 send policy | **each network's parity** |
| | Core engineer (`core-engineer`) | `core/{core,store,sync,notify}`, `shared/`, the core API's behaviour, lifecycle and wake, the server client, `cmd/devclient` | — |
| | Contracts engineer (`contracts-engineer`) | `schema/`, buf, the codegen plugin, sqlc and migrations tooling, generated Swift and Kotlin clients, routes, the token generator | — |
| **Apps and design** | iOS engineer (`ios-engineer`) | `ios/` shell: app lifecycle adaptor, navigation, the Notification Service Extension, App Group, background tasks, Apple services | **settings, devices and notifications**, on both platforms |
| | Android engineer (`android-engineer`) | `android/` shell: lifecycle adaptor, navigation, FCM, WorkManager, Gradle, Google services | — (Android's platform machinery; a screen's builder does both apps) |
| | Chat UX design engineer (`chat-ux-engineer`) | the design system (tokens, ~20 components, motion), the timeline and composer on both platforms, the history ring and its drawer (Study mode's screens too), the jank harness | **chat**: inbox, conversation, history ring, media, chat info, search |
| | FTUE and growth specialist (`ftue-growth-specialist`) | first-run copy and pacing, generic link rendering, permission timing, empty states, invites, plan and paywall moments, content-free activation numbers | **first run and linking**; **Spaces and billing** |
| | Art director (`art-director`) | design judgement: every changed screen against the platform's design language and the owner's rules (C142, C148). Review only | — |
| **Server and intelligence** | Server engineer (`server-engineer`) | `server/` except the pipeline's AI: API, stores, `authz`, Spaces, billing, push relay, `deferred`, deploy and operations on Fly, replication | — |
| | Memory and AI engineer (`memory-ai-engineer`) | `server/ingest` pipeline logic, `server/llm`, prompts, `evals/`, retrieval, suggestion quality, cost per window, prompt-injection cases | **memories and suggestions**: Sources, Remember this, Ask, memory import, Study mode (behaviour and copy; the chat UX design engineer builds the screens) |
| | Security and privacy engineer (`security-engineer`) | the threat model, `sensitive` types and their analyzers, the log allowlist, process hardening, the scrubber's guarantees, erasure, data at rest, licence obligations (for D9) | — |
| **Quality, tooling and devices** | Test architect (`test-architect`) | tiers and budgets (RFC §9), harness pieces, `core/replay` (player, recorder framework, scrubber) and goldens, L4 race and L5 system tests, the flake policy, the `add-test` and `add-tool-test` recipes | — |
| | App test engineer (`app-test-engineer`) | L3 snapshots from previews, accessibility audits, L6 device journeys, two-device e2e scenarios | — |
| | Device lab engineer (`device-lab-engineer`) | emulators and simulators, the WhatsApp primary emulator and its companion slots, build and install scripts (the tooling engineer owns `mise.toml`), signing, installs on the owner's phone, host disk and load, release builds | — |
| | Tooling engineer (`tooling-engineer`) | Go analyzers, SwiftLint, detekt and Konsist rules, meta-tests, the audit, `mise` tasks, the gate and its lock | — |
| | Systems debugger (`systems-debugger`) | hard bugs across process, OS and runtime boundaries: deadlocks, SQLite locks, `0xdead10cc`, gomobile and cgo, memory budgets, sockets, Fly machines; profiling and diagnostics tools | — |
| | Agent efficiency consultant (`agent-efficiency-consultant`) | `agents.md`, this file, the manifesto, recipe format and the names-exist test, role definitions, session caps and the per-feature targets of [proposal 0031](proposals/0031-a-feature-has-one-owner-who-designs-it-and-cuts-its-slices.md), doc size caps, memory hygiene | — |

## Features, owners and slices

**Custodian mode** ([proposal 0043](proposals/0043-build-to-demonstrated-outcomes.md)) supersedes the per-slice
session, dispatch and review-loop instructions below. Keep feature designs, ownership, tickets and commit checks.
Start with `mise run t outcome messenger` or `mise run t outcome memory`, not a queue-wide ready list. One builder
can carry related slices to a demonstration. The custodian batches exceptions and holds integration; no automatic
backfill. Never resume the old dispatcher alongside this mode.

Work is assigned by feature ([proposal 0031](proposals/0031-a-feature-has-one-owner-who-designs-it-and-cuts-its-slices.md)).
A feature is a behaviour a person can name: sending, the history ring, search, linking, a Space's memories. Tooling,
harness and structure work stay tickets with no feature.

- **One owner.** The feature's owner is the owner of its flow (the "Flow owned" column), across every layer it
  touches, or the role the delivery lead names where no flow covers it or two claim it. The owner decides the design.
  It builds outside its domain by that domain's recipe, or asks that domain's role for a slice; that role builds to
  the owner's design and says so when it disagrees.
- **One file**, `plan/features/<id>.md`, in the main checkout (never committed from a worktree), kept by `mise run t`.
  Its front matter is `id`, `kind: feature`, `owner` and `status`: `design` (the owner's first session has not
  written it), `building`, or `closed`. Past design each of four `## ` headings appears once (a note may follow the
  name):
  - **Outcome**: what a person can do, in their words, and the evidence on a device that proves it.
  - **Design**: how it works across the core, the server and both apps, as built today.
  - **What is wrong**: what the owner would delete, redesign or stop doing, with evidence.
  - **Slices**: what is next, in order, each sized to one session. Shipped slices leave the file; their commits are
    the record.
- **An owner session thinks.** The first one reads the feature whole (the code on every layer, the RFC section, the
  parity rows, the open tickets), writes the file and no product code. A redesign is its expected result; "keep it as
  it is" needs evidence too. It returns whenever slices have merged or one has stopped: it reads what merged against
  the design, makes the file true, answers each line under "What is wrong", and cuts the next slices. It orders,
  rewrites, merges and drops slices, existing tickets included. Its slices are written for the session that builds
  them: the recipe, the files, the done condition and what must not change.
- **A screen is one slice on both apps** (owner, 2026-12-09). One session builds a screen or UI slice on iOS and
  Android. Only platform machinery that shares nothing but the core's contract (lifecycle, push extensions, background
  work, store billing, sign-in providers, link verification) is cut per platform: the Android ticket needs the iOS
  one, and only the iOS build may change the core or schema.
- **A slice session builds.** It starts from the feature file and builds one slice, a ticket whose `feature:` field
  names the feature. It adds its doubts under "What is wrong". When the design does not fit what it finds, it stops
  and says why there, and parks by "Hand off"; it never works around the design and never redesigns alone.
- **Who rules on a redesign.** Inside the feature: its owner, who records why in the file. Across a boundary, a
  shared owner or an RFC section: the chief architect, on a proposal. Product behaviour: the owner of the project,
  from one digest line that names the options and what each costs to undo; the other slices keep moving. A redesign
  says what it deletes.
- **A feature closes** when its Outcome's evidence exists on a device with a real account, never because its tickets
  closed. Its owner sets `status=closed`.
- **The lead** orders features, names owners, holds the slots and the gate, and writes no slice's Notes. A new
  feature mid-sprint is the lead's call; an owner cards slices in its own feature at any time.

`mise run t` carries this (`mise run t` alone lists its verbs):
- `t new feature <id> -owner <role>` writes the skeleton at status `design`, so a ticket title cannot start with the
  word `feature`. `t new -feature <id> ...` cards a slice, and `t list -feature <id>` lists them.
- `t show` and `t set` take a feature id (`set`: `status`, `owner`); no other verb does.
- `t list -json` and `t ready -json` put the feature rows `{id, kind, owner, status, tickets}` before the ticket
  rows; `tickets` are ids in plan order, closed ones included.
- `t ready` lists a feature at `design` (`-role` matches its owner) ahead of the ready tickets.

## How roles work (every role follows this)

**Start.** Read the manifesto once per session (`agents.md` is already loaded). A slice session reads its ticket
(`mise run t show <id>`), its feature's file, the RFC sections they cite by line range, and the recipe for its kind of
change, and stops there unless the work needs more. An owner session reads its feature whole, on purpose.

**Own the outcome.** A ticket states a goal. If the goal needs work outside your domain, either do it in that domain's
recipe and ask the owning role to review it, or hand it to that role through the feature's owner (the delivery lead
where the work has no feature). Never route around a domain with a local copy.

**Decide.** Engineering decisions are yours: decide, record why in the commit body, and continue. If a decision changes
a reference module, a recipe, a boundary or the RFC, write a proposal (`docs/proposals/NNNN-slug.md`) and tell the
chief architect. Product behaviour, spending, accounts and publishing are the owner's: ask the delivery
lead in one line, keep working on everything else, and never deliver a narrower behaviour silently.

**Disagree.** If a ticket, recipe, reference or decision is wrong, say so with evidence and a better path. A slice
session writes it under its feature's "What is wrong", and the owner answers it at its next session; anything else
goes in your report or a proposal, and the delivery lead answers it. It is never ignored, and never acted on silently.

**Report.** At the end of a ticket, or whenever you stop, send the delivery lead at most 25 lines. A report is a
receipt: the thinking goes in the feature file.
1. **Outcome:** what is now true, and what is not done.
2. **Evidence:** commands and results, devices, replay or golden diffs, measurements.
3. **Decisions:** what you chose, and why.
4. **Doubts and criticism:** what worries you, and what you would change.
5. **Next:** what you would do next, and what you need from whom.

**Hand off.** If you stop with the ticket unfinished, or with a review still to come, also write a hand-off file,
`<ticket>.handoff.md` in the folder your brief names. A fresh agent of your role starts from it in place of your
session (a slice that stopped on the design goes to the owner's session, with its hand-off), so write what it could not learn from the diff:
1. **State:** the branch, the worktree, the tip, what is committed and what is not, which checks passed and which
   never ran.
2. **Decisions:** what you chose and why, and what a reviewer or the lead ruled.
3. **Dead ends:** what you tried that did not work, and why, so nobody tries it again.
4. **Next step:** the first thing to do, with the exact command or file.
An agent that starts from a hand-off file reads it before the code, and replaces it when it stops.

**Continuity.** Sessions do not persist, so a role's memory is its artefacts: code, recipes, reference modules, replay
cases, checklists. Keep them true. A private diary does not count, and neither does a ledger.

**Standing duties** run at the weekly steward pass, and whenever a role is idle. Each role file lists its own.

**Before the tools exist.** Role files name the target tools (`mise run check`, `mise run audit`, recipes). Until a
tool's ticket lands, use the nearest current equivalent and say which one you used in your report.

## Working together

| When | Who decides | Who is consulted |
| --- | --- | --- |
| A schema change (API, core API, routes, tokens) | contracts engineer | the roles on both sides of the boundary |
| A new table or migration | the owning domain's role | contracts engineer |
| A branch `mise run t drive` routes to security (proposal 0028) | the owning role | security engineer (blocking review) |
| A flow's screens, before the owner sees them | the flow owner | art director (blocking on critical and major findings) |
| A new lint rule, or a change to one | tooling engineer, by proposal | chief architect |
| A reference module or recipe change | chief architect, by proposal | agent efficiency consultant, the domain's role |
| An upstream patch or bump | mautrix engineer | security engineer for licence notes; product steward for behaviour changes |
| A prompt, model or retrieval change | memory and AI engineer, gated by `mise run eval` | product steward |
| What "the source app does" | product steward | the flow owner |
| Merge order | delivery lead | for a branch `mise run t drive` names a reviewer for, that one reviewer (blocking on bugs, and items 2–4 in product code) |

## Running a role

During custodian mode use the capacity and review policy in proposal 0043 instead of the legacy scheduling rules
here. A concurrency or boundary change requires independent review, including when a ticket has not marked it high.

- **The delivery lead** is the principal session. It runs `mise run t ready`, which lists the features at design
  first, then the ready tickets, and starts each role with the Agent tool, using `subagent_type` set to the role's slug
  and naming the feature or ticket. Code-writing roles run in their own worktree. The dispatcher picks each session's
  model from its layer: an owner session, a slice by its risk, a review (proposal 0031, "Models by layer"); no
  ticket names a model.
- **Usage is the budget.** The accounts are subscriptions, so each account's usage week, which the dispatcher paces,
  is the limit; there is no dollar target per ticket. Every call still resends everything an agent has read and done,
  so a session stays short ([proposal 0021](proposals/0021-lean-execution.md)'s caps). How many sessions a feature
  takes is its owner's call; the lead reports sessions and calls per feature.
- **One agent carries a slice to green.** It builds, self-checks against its recipe and `mise run audit`,
  runs `mise run check`, and reports. The delivery lead continues the same agent (`SendMessage`) for its rebase and
  its review fixes. A fresh agent of the role, started from the hand-off file ("Hand off", above), only when the
  last one passed the soft line. A slice that stops on the design, or whose gate fails twice, goes up to the owner's
  session with its hand-off.
- **Budgets by mechanism.** Sessions stop hard at `maxTurns: 150`, reviewers at 40. At about 80 calls a builder
  commits what stands, writes its hand-off and stops, because a long session is still wrong. A slice is sized to one
  session by its owner when it cards it.
- **Review only what locks design or custody.** `mise run t drive` names each queued branch's one reviewer
  ([proposal 0028](proposals/0028-one-security-trigger.md)): the security engineer for a custody file
  (`tools/internal/scope/custody.go#Custody`) or a ticket whose `with` asks for its blocking review; else the
  conformance reviewer, which also judges a boundary crossing, for `risk=high` (a `schema/` change, a migration, a new
  boundary, a promotion to a shared owner, a reference module or recipe, an upstream patch or bump, a lockfile) or a
  changed `go.mod` or `go.sum`. One review per ticket, at its last branch, and at most one re-check by that same reviewer. A bug or leak still open after it goes back to the same
  author once more, and the lead checks that fix against the verdict line; anything else becomes a ticket. Every other branch merges on a green gate. Nothing
  that builds on a high-risk change starts until it has merged.
- **Merge continuously.** There are no drives. The author runs `mise run t review-me <id> -branch <branch>` when
  `mise run check` passes; the lead gates and merges it as soon as the gate is free, one gate at a time, so no branch
  waits long enough to need a rebase.
- **The weekly sweep.** At the steward pass, one conformance reviewer reads the week's merged diff and audit
  (`start-conformance-review`, "Weekly sweep"), and the agent efficiency consultant reads the files of the features
  that merged that week, so none rots. Findings become slices or nothing; none starts mid-week.
- **Flows, not tickets, meet the art director.** The flow owner asks for the art director once a flow's screens are
  ready for the owner, with every changed snapshot at once, never per ticket.
- **Intake.** A feature's owner cards slices in its own feature at any time; polish, nits and follow-ups go under its
  "What is wrong" or "Slices". Outside a feature, mid-sprint, a new ticket only for a gate blocker, a crash or data
  loss. A chain of bugs in one area is one slice for one agent.
- **Reviewers** get the diff, the images and the recipe, never the author's summary. They write their verdict to a
  file, and the author gets its path. One branch per reviewer.
- **Slots.** At most four builders at once, each in a different domain where the ready list allows, so merges rarely
  conflict. Lower it for the rest of the day the first time disk or swap runs short. Reviewers are not counted.
- **Context.** A slice session reads the RFC and `docs/product.md` by section (`grep -n '^#'`, then a line range),
  never whole; reads code by range; and filters searches and test output to what the change touches. An owner session
  reads its feature whole, on purpose. A fresh agent's first call is about 10k
  tokens; what it reads after that is carried on every call it makes.
- **Changing the team.** Adding, merging or retiring a role is a proposal by the agent efficiency consultant, decided
  with the owner.
- **Tools.** A role file's `tools:` line lists only the tools that role uses; each one is resent with every call.
