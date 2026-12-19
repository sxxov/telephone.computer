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

Use [proposal 0043](proposals/0043-build-to-demonstrated-outcomes.md) for outcome ownership, assignment and review.
The delivery lead follows the [custodian recipe](../.claude/skills/coordinate-outcomes/SKILL.md).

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
  - **Slices**: what is next, in order, sized for focused changes. Shipped slices leave the file; their commits are
    the record.
- **An owner session thinks.** The first one reads the feature whole (the code on every layer, the RFC section, the
  parity rows, the open tickets), writes the file and no product code. A redesign is its expected result; "keep it as
  it is" needs evidence too. It returns when a design decision is needed, and reconciles merged work with the design
  at the steward pass. It answers "What is wrong" and orders, rewrites, merges and drops slices, existing tickets
  included. Name the recipe, done condition and constraints for each slice.
- **A screen is one slice on both apps** (owner, 2026-12-09). One builder carries a screen or UI slice on iOS and
  Android. Only platform machinery that shares nothing but the core's contract (lifecycle, push extensions, background
  work, store billing, sign-in providers, link verification) is cut per platform: the Android ticket needs the iOS
  one, and only the iOS build may change the core or schema.
- **A builder follows the design.** The ticket's `feature:` field names its feature. A bounded outcome may carry
  several slices. Write design mismatches under "What is wrong" and route them to the feature owner.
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

**Start.** Follow `agents.md` on initial start and after takeover or compaction. Builders read the
[outcome builder recipe](../.claude/skills/carry-an-outcome/SKILL.md) and its brief and hand-off, then the feature
design, RFC sections and change recipes the next gap needs. Feature owners read their feature whole. Reviewers use
the review recipe with their role's required inputs.

**Work across domains.** If the assigned behaviour needs work outside your domain, either do it in that domain's
recipe and ask the owning role to review it, or hand it to that role through the feature's owner (the delivery lead
where the work has no feature). Never route around a domain with a local copy.

**Decide.** Engineering decisions are yours: decide, record why in the commit body, and continue. If a decision changes
a reference module, a recipe, a boundary or the RFC, write a proposal (`docs/proposals/NNNN-slug.md`) and tell the
chief architect. Product behaviour, spending, accounts and publishing are the owner's: ask the delivery
lead in one line, keep working on everything else, and never deliver a narrower behaviour silently.

**Disagree.** If a ticket, recipe, reference or decision is wrong, say so with evidence and a better path. A builder
writes a design mismatch under its feature's "What is wrong", and the owner answers it; anything else
goes in your report or a proposal, and the delivery lead answers it. It is never ignored, and never acted on silently.

**Report and hand off.** Use the [outcome hand-off and report](../.claude/skills/coordinate-outcomes/references/brief-and-handoff.md).
Keep design decisions in the feature or proposal, and evidence in the receipts. When resuming, read the hand-off
and confirm it against the worktree before editing.

**Standing duties** run at the weekly steward pass, and whenever a role is idle. Each role file lists its own.

**Before the tools exist.** Role files name the target tools (`mise run check`, `mise run audit`, recipes). Until a
tool's ticket lands, use the nearest current equivalent and say which one you used in your report.

## Working together

| When | Who decides | Who is consulted |
| --- | --- | --- |
| A schema change (API, core API, routes, tokens) | contracts engineer | the roles on both sides of the boundary |
| A new table or migration | the owning domain's role | contracts engineer |
| Work requiring custody review under 0043 | the owning role | security engineer (blocking review) |
| A flow's screens, before the owner sees them | the flow owner | art director (blocking on critical and major findings) |
| A new lint rule, or a change to one | tooling engineer, by proposal | chief architect |
| A reference module or recipe change | chief architect, by proposal | agent efficiency consultant, the domain's role |
| An upstream patch or bump | mautrix engineer | security engineer for licence notes; product steward for behaviour changes |
| A prompt, model or retrieval change | memory and AI engineer, gated by `mise run eval` | product steward |
| What "the source app does" | product steward | the flow owner |
| Merge order | delivery lead | reviewers and specialists required by 0043 and the feature design |

## Running a role

- **Delivery.** The lead owns integration. Code-writing roles work in their own worktrees. Use
  [0043](proposals/0043-build-to-demonstrated-outcomes.md) for capacity, continuity, review and gate admission.
  Use the [review-start recipe](../.claude/skills/start-conformance-review/SKILL.md) for reviewer inputs and verdicts.
- **The weekly sweep.** At the steward pass, one conformance reviewer reads the week's merged diff and audit
  (`start-conformance-review`, "Weekly sweep"), and the agent efficiency consultant reads the files of the features
  that merged that week, so none rots. Findings become slices or nothing; none starts mid-week.
- **Art direction.** The flow owner submits the changed evidence together for flow review. A design or brief that
  requires an earlier specialist pass brings that evidence to the art director before the affected branch's gate.
- **Intake.** A feature's owner cards slices in its own feature at any time; polish, nits and follow-ups go under its
  "What is wrong" or "Slices". Outside a feature, mid-sprint, a new ticket only for a gate blocker, a crash or data
  loss. A chain of bugs in one area is one slice for one agent.
- **Context.** A builder reads the RFC and `docs/product.md` by section (`rg -n '^#'`, then a line range),
  never whole; reads code by range; and filters searches and test output to what the change touches. An owner session
  reads its feature whole, on purpose. A fresh agent's first call is about 10k
  tokens; what it reads after that is carried on every call it makes.
- **Changing the team.** Adding, merging or retiring a role is a proposal by the agent efficiency consultant, decided
  with the owner.
- **Tools.** A role file's `tools:` line lists only the tools that role uses; each one is resent with every call.
