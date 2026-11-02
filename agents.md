# Agent instructions — telephone.computer

This file is named `agents.md` at the owner's request. If your tool does not load it automatically, load it explicitly.

> **Since 2026-11-02 the v3 rewrite governs (C152).** Read [the manifesto](docs/manifesto.md) first, then
> [the plan](docs/plan.md) for your ticket and [the team](docs/team.md) for your role, whose definition is in
> `.claude/agents/`. [The RFC](docs/architecture/rfc-v3.md) is locked. plan064 is closed: do not pick its cards.
> v1 code (`packages/`) is frozen to crash and data-loss fixes, plus the v3 tickets that touch it (V1-13, V1-16).
> For v1 edits, only "Non-negotiable rules" and "Git" below still apply. The task loop, ledger lines, "Record" commits
> and the worker-isolation invariant are void (D2). Ticket V0-01 replaces this page.

These are standing operating procedures for v1 code. Read this page, then only what your task needs.

## What to read

| Your task | Read |
| --- | --- |
| Any plan064 card | its card (`grep -n '^### <ID> ' docs/plans/064-production-rebuild.md`) and the [target](docs/architecture/target.md) sections it cites |
| Server, data, jobs, contracts | the cited [target](docs/architecture/target.md) sections; [banned patterns](docs/architecture/anti-patterns.md) (AP-01…AP-24) |
| App screens or the UI kit (UL cards) | [the UI loop](docs/agents/ui-loop.md); [ui.md](docs/requirements/ui.md) §0; the [UI library](docs/architecture/ui-library.md) section you touch |
| The gate, done, evidence | [gate.md](docs/agents/gate.md) |
| Code style | [conventions.md](docs/agents/conventions.md) |
| A decision or requirement | [decisions](docs/requirements/decisions.md) (grep the id), [requirements index](docs/requirements/index.md) |
| Blocked, a contradiction, an owner step | [orchestrator.md](docs/agents/orchestrator.md) |
| Where a document goes; which skill | [docs-and-skills.md](docs/agents/docs-and-skills.md) |
| What happened so far | [ledger](docs/plans/ledger.md) (newest first) |

The rebuild (C94) has cut over: plan064 P3-08 deleted the v1 implementation (`legacy/`). All code goes in
`packages/{common,server,client}/*` under the full rules. `packages/client/messenger/` is rebuilt in place; its files in
`tooling/legacy-files.json` are frozen until their M-task replaces them, except for edits a plan064 card requires.

## Task loop
1. **Pick** the first plan064 task, in status-table order, whose status is `todo` and whose deps are `done`. Do not invent
   tasks or reorder phases. A task whose Exec column includes `user`: do the agent part, stop at the owner step, record it
   as a blocker.
2. **Read** the card, the target sections it cites, and the banned-pattern list. The card is your approved scope.
3. **Decide** engineering questions yourself: record the decision and continue; reconcile or revert later if needed. Stop
   only for what is the owner's ([orchestrator.md](docs/agents/orchestrator.md)). Never deliver a narrower behaviour
   silently (AP-23).
4. **Implement** the smallest change that meets the card, wired to a real entrypoint (AP-02).
5. **Test** behaviour through public interfaces, in the right tier (`.unit`, `.db`, `.e2e`, `.scenario`, `.live`).
6. **Gate** each commit: the card's acceptance commands, `bun run test:affected`, and the static checks; the full gate runs
   once per merge ([gate.md](docs/agents/gate.md), C116, C149). Never commit a red gate or loosen a check to pass it.
7. **Record**: commit with the card's subject; set the task `done` with that hash; add at most 5 ledger lines (what changed,
   the evidence by type, the test files run with counts); commit that as `Record <task id> done`.

## Non-negotiable rules
1. **State.** The database row is the authority; memory is cache only; it works with 2 API replicas and after `kill -9` (AP-01).
2. **Limits.** A limit bounds one unit of work: paginate, split, take the top-k or return partial results with coverage.
   Never permanently refuse; never drop acknowledged work (AP-03, AP-04).
3. **Errors.** No bare `catch`; never map an unknown exception to a domain result; log at the boundary with
   `@server/common/platform/logger`; never log message content, prompts or model output (AP-04, AP-14).
4. **Work shape.** Claim → work → one atomic commit. No network call while a transaction is open. Batch writes (AP-05).
5. **Validation.** Validate once at the boundary, then pass `r<T>`. Authorize once per request or job. No defensive copies (AP-06).
6. **Size.** Files ≤ 400 lines, functions ≤ 80, complexity ≤ 15, nesting ≤ 4, test files ≤ 800; the ratchet only shrinks (AP-07).
7. **Packages.** Import other packages by name, declare them, follow target §2's layering (AP-08).
8. **Test code.** No test-only code, tables or exports in production packages; inject fakes through parameters (AP-09, AP-10).
9. **Contracts.** Requests are strict; clients read responses with `parseResponse` (AP-11).
10. **Policy and naming.** Limits live in `limits.ts` with a rationale each; the source network is the `Network` enum; use
    target §3's names and add a glossary row before a new term (AP-12, AP-17).
11. **Infrastructure.** Hono, `packages/server/common/jobs`, `packages/server/common/llm`, `platform/retry`,
    `AbortSignal.timeout`/`any`. No polling (AP-13).
12. **AI.** Prompt and model changes pass `bun run eval` thresholds; extract per window with relevant context (AP-18).
13. **UI.** Screens compose kit components from `src/ui` and helpers from `src/lib`, and pass data: no sizes, colours,
    spacing, shadows or platform branches in feature code; a missing variant goes into the kit with a catalogue entry
    (AP-24). No UI reaches the owner until the art director has passed it (C142); only critical and major findings block,
    minors go to the owner's backlog (C148).

`noInlineConfig` is on. If a lint rule is wrong for a case, stop and ask. Never edit lint configuration, `scripts/guard.ts`,
`tooling/legacy-files.json` or `tests/quarantine.json` to get past a failure unless your card says to.

## Product invariants (full list in decisions.md)
- **Device custody.** Source sessions, keys and raw history stay on the device; raw content reaches the server only in an
  ingest worker's memory for one job, never in databases, logs, queues or snapshots (C21, C22, C54, C97).
- **Worker isolation.** A job holding a tenant's chats runs alone on its own Fly Machine, cleared at exit and recreated
  before the next (C96, C103); content-free control jobs run in the API replicas.
- **Memories** are immutable with citations, supersession and one-to-many invalidations; deleting a source invalidates
  only memories that cite it; edits invalidate and regenerate (C06, C10, C33, C51).
- **Sharing.** Memories stay in owner tenant DBs (no group memory DB); sharing needs every contributing chat assigned;
  unassigning revokes access and invalidates dependent caches (C12, C16, C17, C35).
- **Suggestion cache** is group-owned: one common set of options per target (default 3); membership and assignment
  authorize reads (C20, C42, C45, C104).
- **Groups.** Free groups are local filters; All Chats is local and undeletable; paid groups are always created new;
  Select All includes future chats (C29, C44, C46, C55).
- **Replyability.** Once flagged replyable, always replyable; only explicit connector reply links count; replies show
  before the options; tapping one fills the composer; sending is explicit (C24, C47, C104).
- **Group size.** A paid Space is capped by its plan's seats (a downgrade keeps members, blocks joins); otherwise no cap:
  bound the work and report coverage (C19, C134).
- **Platforms and languages.** iOS 26+ and Android phones; English UI; English, Chinese and Malay understanding (C28, C50, C60).
- **Model.** OpenAI, `gpt-6-luna` for reasoning (C81). **Spending.** Staging and production may be provisioned on Fly and
  Turso (C133, C141); the LLM budget is the OpenAI project's own limit (C141); paid calls only for authorized validation (C92).
- **Licensing.** Connector licensing obligations are a stop gate ([connector-licensing.md](docs/requirements/connector-licensing.md)).
  No repository publication is authorized.

## Git
Check `git status` and the branch before editing; preserve unrelated changes. Local commits are authorized (C79): subject in
sentence case starting with a verb. One task, one commit or a few small ones. Never force-add ignored files, rewrite
published history or push. Adjacent repositories (such as `~/Documents/projects/tielot`) are read-only references.
