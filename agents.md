# Agent instructions — telephone.computer

This file is named `agents.md` at the owner's request. If your tool does not load it automatically, load it explicitly. These are standing operating procedures: follow them exactly.

## 1. Where things are

| You need | Read |
| --- | --- |
| What to do next | [Plan064](docs/plans/064-production-rebuild.md): the only work queue |
| How the system must be built | [Target architecture](docs/architecture/target.md) |
| What you must not do | [Banned patterns](docs/architecture/anti-patterns.md) (AP-01…AP-23) |
| Product requirements and decision status | [Decisions](docs/requirements/decisions.md), [requirements index](docs/requirements/index.md) |
| Progress | [Ledger](docs/plans/ledger.md) (newest first) |

The repository is mid-rebuild (C94).
- `legacy/` is the frozen v1 implementation. Never add code there; only plan064-listed fixes and deletions are allowed.
- New code goes in `packages/*` and `apps/*` under the full rules.
- `messenger/` is rebuilt in place. Its files listed in `tooling/legacy-files.json` are frozen until their M-task replaces them.

## 2. Task loop

1. **Pick.** Take the first plan064 task whose status is `todo` and whose deps are all `done`. Do not invent tasks or reorder phases.
2. **Read.** Read the task card, the target sections it cites, and the banned-pattern list.
3. **Check scope.** The card is your approved scope. Work outside it needs the owner's approval, which you get by asking in chat. Silence or elapsed time is not approval.
4. **Stop on a contradiction.** If the card contradicts the code, the requirements or this file, set the task to `blocked`, write one line under **Blockers** (the fact plus the options), and stop. Never deliver a narrower behaviour silently (AP-23).
5. **Implement.** Make the smallest change that meets the card. Wire the capability to a real entrypoint (AP-02).
6. **Test.** Test behaviour through public interfaces, in the right tier (`.unit`, `.db`, `.e2e`, `.live`).
7. **Run the gate.** Run the card's acceptance commands, then `bun run ci`. Both must pass. Do not commit a red gate. Do not disable, skip or loosen a check to make it pass.
8. **Record.** Set the task to `done` with the commit hash. Add at most 5 lines to the ledger saying what changed and the evidence (gate and scenario). Then commit.

## 3. Definition of done

A change is done only when all of these hold:
- `bun run ci` is green on a clean checkout.
- The capability is reachable from an app entrypoint and exercised by an integration or e2e test.
- The phase's named scenario passes when the change affects it (plan064 phase **Exit** lines). Scenarios exercise realistic volume, for example 50,000 messages or 50 group members. A single manual run is not evidence.
- New behaviour emits allowlisted logs or metrics at its boundary.
- No banned pattern is introduced.

Report evidence by type: CI, scenario, metrics, simulator, physical device, staging, production. Never let one type stand in for another, and never claim a gate you did not run.

## 4. Non-negotiable rules

Each rule references the banned pattern it prevents.

1. **State.** The database row is the authority. In-memory state is cache only, and the system must work with 2 API replicas and after `kill -9` (AP-01).
2. **Limits.** A limit bounds one unit of work. Paginate, split, take the top-k, or return partial results with coverage. Never permanently refuse, and never drop acknowledged work (AP-03, AP-04).
3. **Errors.** No bare `catch`. Never map an unknown exception to a domain result. Log errors at the boundary with `@telephone/platform/logger`. Never log message content, prompts or model output (AP-04, AP-14).
4. **Work shape.** Use claim → work → one atomic commit. Never await a network call while a database transaction is open. Write in batches, not with an `await` per row (AP-05).
5. **Validation.** Validate once at the boundary, then pass `r<T>`. Authorize once per request or job. No defensive deep copies (AP-06).
6. **Size.** Source files at most 400 lines, functions at most 80, complexity at most 15, nesting depth at most 4, test files at most 800 lines. Lint enforces these, and the ratchet list only shrinks (AP-07).
7. **Packages.** Import other packages by name, declare them as dependencies, and follow the layering in target §2. Never import from `legacy/` (AP-08).
8. **Test code.** No test-only code, tables or exports in production packages. Inject fakes through parameters (AP-09, AP-10).
9. **Contracts.** Requests are strict. Clients read responses with `parseResponse` (AP-11).
10. **Policy and naming.** Limits live in `limits.ts` with a rationale for each. The source network is the `Network` enum. Use the names in target §3; add a glossary row before adding a term (AP-12, AP-17).
11. **Infrastructure.** Use the standard pieces: Hono, `packages/jobs`, `packages/llm`, `platform/retry`, `AbortSignal.timeout`/`any`. No polling (AP-13).
12. **AI.** Prompt and model changes pass `bun run eval` thresholds. Extract per window with relevant context (AP-18).

`noInlineConfig` is on: you cannot disable lint in a file. If a rule is wrong for a case, stop and ask. Never edit lint configuration, `scripts/guard.ts`, `tooling/legacy-files.json` or `tests/quarantine.json` to get past a failure unless your card says to.

## 5. Code conventions

### Parameter mutability (C100, Tielot semantics)
- Parameters are readonly by default, enforced by `prefer-readonly-parameter-types`.
- Use `wr<T>` only when the function writes that argument; `telephone/wr-must-write` checks this.
- Use `re<T>` when it writes nested fields but not the top level. `r<T>` is deeply readonly.
- `wr.unsafe<T>` is the one sanctioned way to mutate `r` data in place to avoid a copy. Use it as `const w = x as wr.unsafe<typeof x>` with a comment explaining the saved copy.
- Infrastructure handles (Kysely, libSQL client, Request, WebSocket and so on) are allowlisted and take no wrapper.
- Caller-owned output parameters (`out: wr<T>`) are allowed where a hot path justifies them.
- See [ownership requirements](docs/requirements/ownership-and-performance.md).

### Results and errors
Expected outcomes are discriminated `{ kind: … }` results. Exceptions are for the unexpected. Use `AppError` with `cause` when rethrowing.

### Configuration
Configuration comes from one ArkType `Env` per app. `.env.example` lists every key. Secrets never go in tracked files.

### Tests
Use `tests/support/` builders, `testTmpRoot()` and `describeLive`. Live tests run only through `bun run test:live`, with paid usage tracked in the usage ledger.

## 6. Product invariants

The full list is in decisions.md. Never violate these:

- **Device custody.** Source sessions, decryption keys and raw history stay on the device (C21, C54). Raw message content reaches the server only inside an ingest worker's memory for the life of one job. It is never written to control or tenant databases, logs, queues or snapshots (C22, C97).
- **Worker isolation.** Every job that holds a tenant's chats on the server runs alone on its own Fly Machine. The app clears the job's data at exit, and the platform recreates the machine (fresh memory and root filesystem) before it hosts another job (C96, C103). Content-free control jobs run inside the API replicas.
- **Memories.** Memories are immutable, carry citations, and use supersession plus one-to-many invalidations. Source deletion invalidates only the memories that cite it. Edits invalidate and regenerate (C06, C10, C33, C51).
- **Sharing.** Memories stay in owner tenant DBs; there is no group memory DB. Sharing requires every contributing chat to be assigned. Assignment removal revokes access and invalidates dependent caches (C12, C16, C17, C35).
- **Suggestion cache.** The cache is group-owned and holds one common set of suggestion options per target (default 3). Membership and assignment authorize reads (C20, C42, C45, C104).
- **Groups.** Free groups are local filters. All Chats is local and undeletable. Paid groups are always created new; Select All includes future chats (C29, C44, C46, C55).
- **Replyability.** Once a message is flagged replyable it stays flagged. Only explicit connector reply links count as replies. The UI shows replies before the suggestion options; tapping one fills the composer; sending is explicit (C24, C47, C104).
- **Group size.** There is no group size cap. Bound the work and report coverage (C19).
- **Platforms and languages.** iOS 26+ and Android phones. English UI; English, Chinese and Malay understanding (C28, C50, C60).
- **Model.** OpenAI, with `gpt-6-luna` for reasoning (C81).
- **Spending.** No infrastructure money may be spent, and Fly provisioning is deferred, until the owner lifts C70/C71/C73/C80. Paid OpenAI calls are only for authorized validation (C92).
- **Licensing.** Connector licensing obligations are a stop gate ([connector-licensing.md](docs/requirements/connector-licensing.md)). No repository publication is authorized.

## 7. Documentation rules

| Path | Purpose | Rule |
| --- | --- | --- |
| `docs/architecture/` | How the system is built | Change it only with a decision. It overrides older plans and skills. |
| `docs/requirements/` | What the product must do; decision status | Update after owner decisions. Keep stable IDs. |
| `docs/plans/` | Plan064 work queue and ledger | Status changes and blockers only; no narratives. Ledger entries are at most 5 lines. |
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

Load only the skill the task needs. A skill whose description mentions reservations, scratch volumes, continuations or sagas describes `legacy/`; target.md wins.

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
