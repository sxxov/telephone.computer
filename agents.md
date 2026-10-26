# Agent instructions — telephone.computer

This file is named `agents.md` at the owner's request. If your tool does not load it automatically, load it explicitly. These are standing operating procedures: follow them exactly.

## 1. Where things are

| You need | Read |
| --- | --- |
| What to do next | [Plan064](docs/plans/064-production-rebuild.md): the only work queue |
| How the system must be built | [Target architecture](docs/architecture/target.md) |
| What you must not do | [Banned patterns](docs/architecture/anti-patterns.md) (AP-01…AP-24) |
| How the messenger UI is built | [UI library](docs/architecture/ui-library.md) and [ui.md](docs/requirements/ui.md) §0 app rules |
| Product requirements and decision status | [Decisions](docs/requirements/decisions.md), [requirements index](docs/requirements/index.md) |
| Progress | [Ledger](docs/plans/ledger.md) (newest first) |

The rebuild (C94) has cut over: plan064 P3-08 deleted the v1 implementation (`legacy/`), and the v1 routes and contracts went with it.
- All code goes in `packages/{common,server,client}/*` under the full rules.
- `packages/client/messenger/` is rebuilt in place. Its files listed in `tooling/legacy-files.json` (created by P0-07) are frozen until their M-task replaces them, except for edits a plan064 card explicitly requires (for example lint fixes in P0-07 and P0-09, and drafts in P0-13).

## 2. Task loop

1. **Pick.** Take the first plan064 task, in status-table order, whose status is `todo` and whose deps are all `done`. Do not invent tasks or reorder phases. A task whose Exec column includes `user` has an owner step: do the agent part, then stop at the owner step and record it as a blocker.
2. **Read.** Read the task card, the target sections it cites, and the banned-pattern list.
3. **Check scope.** The card is your approved scope. For engineering questions delegated in §10, make the best supported decision, record it and queue the question for the orchestrator. Proceed without waiting, then reconcile or revert if its reply requires it. Anything reserved to the owner still needs the owner's approval. Silence or elapsed time is not approval for an owner action.
4. **Record before you block or stop.** If the card contradicts the code, a decision, this file, or a requirement's product intent, or you hit any other reason to block or stop, send the orchestrator the issue and lettered options (§10). For delegated engineering decisions, do first, record the decision and reconcile or revert later; do not stop merely because Claude has not answered. Owner steps, product changes, spending and the other owner-reserved actions still require the owner's decision. If an owner action or a gate that cannot pass without loosening a check prevents progress, set the task to `blocked`, write one line under **Blockers** (the fact, options and any reply), commit that, and stop. Then do not start another task in the same run. Mechanism text in requirement files (reservations, scratch volumes, `/v1` routes, table names) is superseded by target.md and is not a contradiction. Never deliver a narrower behaviour silently (AP-23).
5. **Implement.** Make the smallest change that meets the card. Wire the capability to a real entrypoint (AP-02).
6. **Test.** Test behaviour through public interfaces, in the right tier (`.unit`, `.db`, `.e2e`, `.scenario`, `.live`). Use an injected clock, short leases and seeded fault injection instead of wall-clock waits and unseeded randomness. Record latency numbers; do not gate CI on them.
7. **Run the gate.** Owner instruction, 2026-10-13 (C116): "stop running the entire suite of tests, especially tests which are unrelated." The gate is:
   - the card's acceptance commands;
   - the existing test files that cover the changed files: the mirrored `tests/<path>` directory of each package you touched, plus any test that imports a module you changed (find them with `grep`). Run them with `bun --no-env-file test <files…>`; for Go, `go test` on the packages you changed;
   - the static checks: `bun --no-env-file scripts/guard.ts`, `format:check`, `lint`, `typecheck`, `knip`, and `typecheck:mobile` when the app or contracts change.

   Do not run `bun run ci`, `bun run test` or a whole tier (`test:unit`, `test:db`, `test:e2e`, `test:go`); the full suite runs only when the owner asks.

   Owner instruction, 2026-10-16 (C124): until the final UI lands, a card does not run the emulator, the simulator or Maestro flows, and does not rebuild an APK just to check its own work. The Maestro flows are rewritten once, against the final UI, and then run once per milestone. Exception (C139): UI library (UL) cards run the emulator and the Simulator for the catalogue pages and screens they change, through `docs/scratch/agents/bin/device.sh`, one slot per platform.

   The gate must pass. Do not commit a red gate. Do not disable, skip or loosen a check to make it pass. List the test files you ran, with counts, in the ledger entry. After an edit, rerun the checks that cover the changed files. After committing, show `git status --porcelain` is empty instead of rerunning an unchanged tree.
8. **Record.** Commit the change with the card's commit subject. Then set the task to `done` with that commit's hash, add at most 5 lines to the ledger saying what changed and the evidence (gate and scenario), and commit that as `Record <task id> done`.

## 3. Definition of done

A change is done only when all of these hold:
- The step 7 gate is green on exactly the committed tree (C116; the full suite runs only when the owner asks).
- The capability is reachable from an app entrypoint and exercised by an integration or e2e test (for app UI, a unit test through the component or hook; device runs wait for the milestone, C124). A library card that lands before any consumer exists (for example P0-06) is done with its exports and unit evidence. The first card that consumes it supplies the entrypoint and the integration evidence (P0-13 for `platform`).
- The phase's named scenario passes (`bun run test:scenario`) when the change affects it (plan064 phase **Exit** lines). Scenarios exercise realistic volume, for example 50,000 messages or 50 group members. A single manual run is not evidence.
- New behaviour emits allowlisted logs or metrics at its boundary.
- No banned pattern is introduced.

Report evidence by type: CI, scenario, metrics, simulator, physical device, staging, production. Never let one type stand in for another, and never claim a gate you did not run.

## 4. Non-negotiable rules

Each rule references the banned pattern it prevents.

1. **State.** The database row is the authority. In-memory state is cache only, and the system must work with 2 API replicas and after `kill -9` (AP-01).
2. **Limits.** A limit bounds one unit of work. Paginate, split, take the top-k, or return partial results with coverage. Never permanently refuse, and never drop acknowledged work (AP-03, AP-04).
3. **Errors.** No bare `catch`. Never map an unknown exception to a domain result. Log errors at the boundary with `@server/common/platform/logger`. Never log message content, prompts or model output (AP-04, AP-14).
4. **Work shape.** Use claim → work → one atomic commit. Never await a network call while a database transaction is open. Write in batches, not with an `await` per row (AP-05).
5. **Validation.** Validate once at the boundary, then pass `r<T>`. Authorize once per request or job. No defensive deep copies (AP-06).
6. **Size.** Source files at most 400 lines, functions at most 80, complexity at most 15, nesting depth at most 4, test files at most 800 lines. Lint enforces these, and the ratchet list only shrinks (AP-07).
7. **Packages.** Import other packages by name, declare them as dependencies, and follow the layering in target §2 (AP-08).
8. **Test code.** No test-only code, tables or exports in production packages. Inject fakes through parameters (AP-09, AP-10).
9. **Contracts.** Requests are strict. Clients read responses with `parseResponse` (AP-11).
10. **Policy and naming.** Limits live in `limits.ts` with a rationale for each. The source network is the `Network` enum. Use the names in target §3; add a glossary row before adding a term (AP-12, AP-17).
11. **Infrastructure.** Use the standard pieces: Hono, `packages/server/common/jobs`, `packages/server/common/llm`, `platform/retry`, `AbortSignal.timeout`/`any`. No polling (AP-13).
12. **AI.** Prompt and model changes pass `bun run eval` thresholds. Extract per window with relevant context (AP-18).
13. **UI.** Screens compose kit components from `src/ui` and helpers from `src/lib`, and pass data. No sizes, colours, spacing, shadows or platform branches in feature code; a missing variant goes into the kit with a catalogue entry (AP-24, [ui-library.md](docs/architecture/ui-library.md)). No UI reaches the owner until the art director has passed it (C142, ui-library.md §9.6).

`noInlineConfig` is on: you cannot disable lint in a file. If a rule is wrong for a case, stop and ask. Never edit lint configuration, `scripts/guard.ts`, `tooling/legacy-files.json` or `tests/quarantine.json` to get past a failure unless your card says to.

## 5. Code conventions

### Parameter mutability (C100, Tielot semantics)
- Parameters are readonly by default, enforced by `prefer-readonly-parameter-types`.
- Use `wr<T>` only when the function writes that argument; `telephone.computer/wr-must-write` checks this.
- Use `re<T>` when it writes nested fields but not the top level. `r<T>` is deeply readonly.
- Unions may carry intent per member (`r<A> | wr<B>`) or as a whole (`r<A | B>`, `wr<A | B>`); every member needs one. An intersection with a written part is wrapped whole in `wr`, with readonly parts kept in `r`: `wr<r<A> & { extra: number }>`. The readonly lint rule rejects `r<A> & wr<B>` (measured in plan064 P0-08).
- As in Tielot, `readonly T[]`, `ReadonlySet` and `ReadonlyMap` pass the lint shallowly. If the function must not write their elements either, use `r<…>`.
- Use `r`, `re` and `wr` directly. An alias under another name (`type Writable<T> = wr<T>`) hides the intent from the readonly lint rule. Type rest parameters as `readonly X[]` (for example `...items: readonly wr<T>[]`).
- `wr.unsafe<T>` is the one sanctioned way to mutate `r` data in place to avoid a copy. Use it as `const w = x as wr.unsafe<typeof x>` with a comment explaining the saved copy.
- At a native or library API boundary whose parameter type is mutable but which does not write the value (for example `fetch`'s `RequestInit`), when `wr.unsafe<typeof x>` cannot recover the mutable type (`ReadonlyDeep` over unions), assert to the API's declared parameter type at the call (`init as Parameters<typeof fetch>[1]`) with a comment. Use this only at the call into that API.
- Infrastructure handles (Kysely, libSQL client, Request, WebSocket and so on) are allowlisted and take no wrapper. Never put a handle inside `r<…>`: `ReadonlyDeep` walks the library's internals. Pass handles as separate unwrapped parameters, collect them in a `ReadonlyMap` or `readonly T[]`, and keep `r<…>` for plain data.
- Caller-owned output parameters (`out: wr<T>`) are allowed where a hot path justifies them.
- See [ownership requirements](docs/requirements/ownership-and-performance.md).

### Results and errors
Expected outcomes are discriminated `{ kind: … }` results. Exceptions are for the unexpected. Use `AppError` with `cause` when rethrowing.

### Configuration
Configuration comes from one ArkType `Env` per app. `.env.example` lists every key. Secrets never go in tracked files.

### Tests
Use `tests/support/` builders, `testTmpRoot()`, `makeTempDir()` and `describeLive`. Live tests run only through `bun run test:live`. Record every paid run (live tests, evals, cost samples) as one row in [docs/plans/usage.md](docs/plans/usage.md).

## 6. Product invariants

The full list is in decisions.md. Never violate these:

- **Device custody.** Source sessions, decryption keys and raw history stay on the device (C21, C54). Raw message content reaches the server only inside an ingest worker's memory for the life of one job. It is never written to control or tenant databases, logs, queues or snapshots (C22, C97).
- **Worker isolation.** Every job that holds a tenant's chats on the server runs alone on its own Fly Machine. The app clears the job's data at exit, and the platform recreates the machine (fresh memory and root filesystem) before it hosts another job (C96, C103). Content-free control jobs run inside the API replicas.
- **Memories.** Memories are immutable, carry citations, and use supersession plus one-to-many invalidations. Source deletion invalidates only the memories that cite it. Edits invalidate and regenerate (C06, C10, C33, C51).
- **Sharing.** Memories stay in owner tenant DBs; there is no group memory DB. Sharing requires every contributing chat to be assigned. Assignment removal revokes access and invalidates dependent caches (C12, C16, C17, C35).
- **Suggestion cache.** The cache is group-owned and holds one common set of suggestion options per target (default 3). Membership and assignment authorize reads (C20, C42, C45, C104).
- **Groups.** Free groups are local filters. All Chats is local and undeletable. Paid groups are always created new; Select All includes future chats (C29, C44, C46, C55).
- **Replyability.** Once a message is flagged replyable it stays flagged. Only explicit connector reply links count as replies. The UI shows replies before the suggestion options; tapping one fills the composer; sending is explicit (C24, C47, C104).
- **Group size.** A paid Space's members are capped by its plan's seats (C134; a downgrade keeps members and blocks joins). Otherwise there is no size cap: bound the work and report coverage (C19).
- **Platforms and languages.** iOS 26+ and Android phones. English UI; English, Chinese and Malay understanding (C28, C50, C60).
- **Model.** OpenAI, with `gpt-6-luna` for reasoning (C81).
- **Spending.** Staging (C133) and production (C141) may be provisioned on Fly and Turso. The LLM budget is the OpenAI project's own spend limit, set by the owner (C141). Paid OpenAI calls are only for authorized validation (C92).
- **Licensing.** Connector licensing obligations are a stop gate ([connector-licensing.md](docs/requirements/connector-licensing.md)). No repository publication is authorized.

## 7. Documentation rules

| Path | Purpose | Rule |
| --- | --- | --- |
| `docs/architecture/` | How the system is built | Change it only with a decision, except adding a glossary row for a new term (AP-17). It overrides older plans, skills and mechanism text in requirement files. |
| `docs/requirements/` | What the product must do; decision status | Update after owner decisions. Keep stable IDs. |
| `docs/plans/` | Plan064 work queue and ledger | Executors change only statuses, commit hashes and blockers; no narratives. Ledger entries are at most 5 lines. |
| `docs/research/` | Dated, cited findings | File name `YYYY-MM-DDTHH-mm-ss.title.md` (Asia/Kuala_Lumpur). Primary-source URLs. Facts, inferences and uncertainties kept separate. |
| `docs/scratch/` | Ignored notes | Never force-add it. Production never depends on it. No credentials or private chats in tracked files. |
| `.agents/skills/` | Focused workflows | Where a skill conflicts with `docs/architecture/`, the architecture wins. |
| `readme.md` | Title only | Keep it that way unless the owner asks. |

Write plainly. If a sentence needs a decision id to make sense, link the decision instead.

## 8. Git

- Check `git status` and the branch before editing. Preserve unrelated changes.
- Local commits are authorized (C79). The subject is sentence case and starts with a verb, for example "Add group memory requirements".
- One task means one commit or a few small ones.
- Never force-add ignored files, rewrite published history or push. Publication is not authorized.
- Adjacent repositories, such as `~/Documents/projects/tielot`, are read-only references.

## 9. Skills

Skills are plain Markdown at `.agents/skills/<name>/SKILL.md`; read the one the task needs. Where a skill conflicts with target.md, target.md wins.

| Skill | Use for |
| --- | --- |
| `requirements-research` | decisions, research and requirement updates |
| `api-contracts` | ArkType boundary shapes |
| `tenant-groups` | identity, roles, membership, entitlements |
| `tenant-retrieval` | tenant-db, vectors, search, migrations |
| `memory-history` | citations, supersession, invalidation |
| `reply-suggestions` | replyability, generation, cache |
| `ingest-processing` | jobs, workers, commits |
| `history-imports` | window planning, scheduling, progress |
| `context-tools` | device context RPC |
| `media-normalization` | media to text |
| `mobile-connectors` | native bridges, credential custody |
| `messenger-ui` | screens, navigation, composer |
| `mobile-notifications` | background delivery on device |
| `notification-relay` | push relay service |
| `fly-operations` | machines, deploy |
| `group-billing` | payments and entitlements |
| `runtime-performance` | mutability, hot paths, measurement |
| `acceptance-evidence` | scenarios and evidence |

## 10. Asking the orchestrator

The orchestrator is the Claude Code session that wrote plan064. It answers through a mailbox in the ignored `docs/scratch/` folder, and the owner sees every exchange there. Ask it before any block or stop: a contradiction, a gate you cannot make green without loosening a check, work outside the card, something this file forbids, an owner step, or a phase exit.

**Delegated to the orchestrator (C106):**
- how to read a card, the target architecture or a decision
- correcting a card error (it edits the plan and adds a ledger line)
- ordering work within the plan's rules
- housekeeping on this machine: temporary files, caches, toolchains
- adding an exact-version dependency a card needs

**Still the owner's:** product behaviour changes and new decisions; anything that costs money (Fly, paid Turso, OpenAI beyond what a card authorizes); push or publication; account settings; deleting the owner's data; the owner steps in plan064. An orchestrator answer never authorizes these. If one seems to, treat it as `owner_needed`.

**Owner instruction, 2026-10-12:** "do first, record it, revert if needed"; do not wait on Claude. This applies to delegated engineering decisions. Queue their questions and keep the mailbox watcher armed, but continue work. Owner-reserved actions and the green gate remain required.

**Protocol:**
1. Write the question to `docs/scratch/codex-inbox/<UTC yyyymmddTHHMMSSZ>-<task id>.md`. Write a `.tmp` file first, then rename it, so a half-written question is never read.
2. Use these headings:
   - `Task`: the task id.
   - `Issue`: the facts, with evidence (commands, exit codes, short output excerpts, paths).
   - `Options`: lettered A, B, C…, each with what it changes and what it costs.
   - `Recommendation`: a letter and the reason.

   Never include credentials, `.env` values or message content.
3. For a delegated question, record the chosen option and continue without waiting. The event-based watcher monitors `docs/scratch/codex-outbox/<same file name>` without a timeout or response reminders; read each complete reply once and rearm it.
4. The answer has `Decision` (a letter, `block` or `owner_needed`), `Instructions` and `Authority` (`delegated` or `owner`). Follow it, and cite the file name in the task's ledger lines when the decision changes what the card says.
5. Reconcile the reply with the recorded decision and revert if needed. `owner_needed` or an owner-reserved blocker follows §2 step 4. No reply is not a reason to stop delegated engineering work.
