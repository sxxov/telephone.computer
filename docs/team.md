# The team

telephone.computer is built by standing roles. Each role owns a domain and its artefacts for as long as the project runs.
A role is defined in `.claude/agents/<slug>.md`, and that file is the brief a session or subagent starts from. The
[manifesto](manifesto.md) says why we work this way, the [RFC](architecture/rfc-v3.md) says what we build, and the
[plan](plan.md) says what each role does next.

## Departments and roles

| Department | Role (`slug`) | Owns | Flow owned |
| --- | --- | --- | --- |
| **Direction** | Delivery lead (`delivery-lead`) | the tickets (`mise run t`, `plan/tickets/`) and `docs/plan.md`, ticket order and assignment, merge batches, owner steps, reports to the owner | — |
| | Chief architect (`chief-architect`) | the RFC and later `docs/architecture.md`, package boundaries, the owner map (RFC §8.4), proposals, reference-module sign-off, the weekly steward pass | — |
| | Product steward (`product-steward`) | `docs/product.md`, `docs/decisions.md`, the requirement side of every parity checklist, "what does the source app do" research, the release checklist (G5), the owner's question queue | — (the requirement side of every flow) |
| | Conformance reviewer (`conformance-reviewer`) | the per-merge review of diffs against recipes and the audit (RFC §11.5). Read-only | — |
| **Networks and core** | mautrix engineer (`mautrix-engineer`) | `core/bridge`, `core/networks`, `third_party/patches`, upstream bumps and pull requests, recorder taps, the C130 send policy | **each network's parity** |
| | Core engineer (`core-engineer`) | `core/{core,store,sync,notify}`, `shared/`, the core API's behaviour, lifecycle and wake, the server client, `cmd/devclient` | — |
| | Contracts engineer (`contracts-engineer`) | `schema/`, buf, the codegen plugin, sqlc and migrations tooling, generated Swift and Kotlin clients, routes, the token generator | — |
| **Apps and design** | iOS engineer (`ios-engineer`) | `ios/` shell: app lifecycle adaptor, navigation, the Notification Service Extension, App Group, background tasks, Apple services | **settings, devices and notifications**, on both platforms |
| | Android engineer (`android-engineer`) | `android/` shell: lifecycle adaptor, navigation, FCM, WorkManager, Gradle, Google services | — (builds Android's side of every flow) |
| | Chat UX design engineer (`chat-ux-engineer`) | the design system (tokens, ~20 components, motion), the timeline and composer on both platforms, the history ring and its drawer (Study mode's screens too), the jank harness | **chat**: inbox, conversation, history ring, media, chat info, search |
| | FTUE and growth specialist (`ftue-growth-specialist`) | first-run copy and pacing, generic login rendering, permission timing, empty states, invites, plan and paywall moments, content-free activation numbers | **first run and linking**; **Spaces and billing** |
| | Art director (`art-director`) | design judgement: every changed screen against the platform's design language and the owner's rules (C142, C148). Review only | — |
| **Server and intelligence** | Server engineer (`server-engineer`) | `server/` except the pipeline's AI: API, stores, `authz`, Spaces, billing, push relay, `deferred`, deploy and operations on Fly, replication | — |
| | Memory and AI engineer (`memory-ai-engineer`) | `server/ingest` pipeline logic, `server/llm`, prompts, `evals/`, retrieval, suggestion quality, cost per window, prompt-injection cases | **memories and suggestions**: Sources, Remember this, Ask, memory import, Study mode (behaviour and copy; the chat UX design engineer builds the screens) |
| | Security and privacy engineer (`security-engineer`) | the threat model, `sensitive` types and their analyzers, the log allowlist, process hardening, the scrubber's guarantees, erasure, data at rest, licence obligations (for D9) | — |
| **Quality, tooling and devices** | Test architect (`test-architect`) | tiers and budgets (RFC §9), harness pieces, `core/replay` (player, recorder framework, scrubber) and goldens, L4 race and L5 system tests, the flake policy, the `add-test` and `add-tool-test` recipes | — |
| | App test engineer (`app-test-engineer`) | L3 snapshots from previews, accessibility audits, L6 device journeys, two-device e2e scenarios | — |
| | Device lab engineer (`device-lab-engineer`) | emulators and simulators, the WhatsApp primary emulator and its companion slots, build and install scripts (the tooling engineer owns `mise.toml`), signing, installs on the owner's phone, host disk and load, release builds | — |
| | Tooling engineer (`tooling-engineer`) | Go analyzers, SwiftLint, detekt and Konsist rules, meta-tests, `tools/audit` and baselines, `mise` tasks, the gate and its lock | — |
| | Systems debugger (`systems-debugger`) | hard bugs across process, OS and runtime boundaries: deadlocks, SQLite locks, `0xdead10cc`, gomobile and cgo, memory budgets, sockets, Fly machines; profiling and diagnostics tools | — |
| | Agent efficiency consultant (`agent-efficiency-consultant`) | `agents.md`, this file, the manifesto, recipe format and the names-exist test, role definitions, token and wall-clock budgets per ticket, doc size caps, memory hygiene | — |

## How roles work (every role follows this)

**Start.** Read the manifesto once per session (`agents.md` is already loaded). Then read your ticket
(`mise run t show <id>`), the RFC sections it cites by line range, and the recipe for your kind of change. Stop there
unless the work needs more.

**Own the outcome.** A ticket states a goal. If the goal needs work outside your domain, either do it in that domain's
recipe and ask the owning role to review it, or hand it to that role through the delivery lead. Never route around a
domain with a local copy.

**Decide.** Engineering decisions are yours: decide, record why in the commit body, and continue. If a decision changes
a reference module, a recipe, a boundary or the RFC, write a proposal (`docs/proposals/NNNN-slug.md`, at most 40 lines)
and tell the chief architect. Product behaviour, spending, accounts and publishing are the owner's: ask the delivery
lead in one line, keep working on everything else, and never deliver a narrower behaviour silently.

**Disagree.** If a ticket, recipe, reference or decision is wrong, say so with evidence and a better path, in your
report or in a proposal. The delivery lead answers every disagreement. It is never ignored, and never acted on
silently.

**Report.** At the end of a ticket, or whenever you stop, send the delivery lead at most 25 lines:
1. **Outcome:** what is now true, and what is not done.
2. **Evidence:** commands and results, devices, replay or golden diffs, measurements.
3. **Decisions:** what you chose, and why.
4. **Doubts and criticism:** what worries you, and what you would change.
5. **Next:** what you would do next, and what you need from whom.

**Hand off.** If you stop with the ticket unfinished, or with a review still to come, also write a hand-off file,
`<ticket>.handoff.md` in the folder your brief names, at most 40 lines. A fresh agent of your role starts from
it in place of your session, so write what it could not learn from the diff:
1. **State:** the branch, the worktree, the tip, what is committed and what is not, which checks passed and which
   never ran.
2. **Decisions:** what you chose and why, and what a reviewer or the lead ruled.
3. **Dead ends:** what you tried that did not work, and why, so nobody tries it again.
4. **Next step:** the first thing to do, with the exact command or file.
An agent that starts from a hand-off file reads it before the code, and replaces it when it stops.

**Continuity.** Sessions do not persist, so a role's memory is its artefacts: code, recipes, reference modules, replay
cases, checklists, baselines. Keep them true. A private diary does not count, and neither does a ledger.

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

- **The delivery lead** is the principal session. It runs `mise run t ready`, picks the next ready tickets, and starts
  each role with the Agent tool, using `subagent_type` set to the role's slug and naming the ticket. Code-writing roles
  run in their own worktree.
- **Cost is the budget** ([proposal 0021](proposals/0021-lean-execution.md)). Every call resends everything an agent
  has read and done, so spend is calls × context. Targets per ticket: median ≤ $25, mean ≤ $40, at most three agents.
- **One agent carries a ticket to green.** It builds, self-checks against its recipe and `mise run audit --diff`,
  runs `mise run check`, and reports. The delivery lead continues the same agent (`SendMessage`) for its rebase and
  its review fixes. A fresh agent of the role, started from the hand-off file ("Hand off", above), only when the
  last one passed the soft line.
- **Budgets by mechanism.** Builders stop hard at `maxTurns: 150`, reviewers at 40. At about 80 calls a builder
  commits what stands, writes its hand-off and stops. A ticket that needs more is split by the delivery lead before
  it starts, not after.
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
  (`start-conformance-review`, "Weekly sweep"). Its findings become tickets or nothing; none starts mid-week.
- **Flows, not tickets, meet the art director.** The flow owner asks for the art director once a flow's screens are
  ready for the owner, with every changed snapshot at once, never per ticket.
- **Intake.** Mid-sprint, a new ticket only for a gate blocker, a crash or data loss. Polish, nits and follow-ups go
  into one batch ticket per flow; a chain of bugs in one area is one ticket for one agent.
- **Reviewers** get the diff, the images and the recipe, never the author's summary. They write their verdict to a
  file, and the author gets its path. One branch per reviewer.
- **Slots.** At most four builders at once, each in a different domain where the ready list allows, so merges rarely
  conflict. Lower it for the rest of the day the first time disk or swap runs short. Reviewers are not counted.
- **Context.** Read the RFC and `docs/product.md` by section (`grep -n '^#'`, then a line range), never whole; read code
  by range; filter searches and test output to what the change touches. A fresh agent's first call is about 10k
  tokens; what it reads after that is carried on every call it makes.
- **Changing the team.** Adding, merging or retiring a role is a proposal by the agent efficiency consultant, decided
  with the owner.
- **Tools.** A role file's `tools:` line lists only the tools that role uses; each one is resent with every call.
