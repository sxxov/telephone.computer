# Documentation rules and skills

Linked from [AGENTS.md](../../AGENTS.md).

## Where documents go

| Path | Purpose | Rule |
| --- | --- | --- |
| `docs/architecture/` | How the system is built | Change it only with a decision, except adding a glossary row for a new term (AP-17). It overrides older plans, skills and mechanism text in requirement files. |
| `docs/requirements/` | What the product must do; decision status | Update after owner decisions. Keep stable IDs. |
| `docs/plans/` | Plan064 work queue and ledger | Executors change only statuses, commit hashes and blockers; no narratives. Ledger entries are at most 5 lines. |
| `docs/agents/` | How agents work here | The task loop's details, conventions, the UI device loop, the gate. Keep each page short. |
| `docs/research/` | Dated, cited findings | File name `YYYY-MM-DDTHH-mm-ss.title.md` (Asia/Kuala_Lumpur). Primary-source URLs. Facts, inferences and uncertainties kept separate. |
| `docs/scratch/` | Ignored notes | Never force-add it. Production never depends on it. No credentials or private chats in tracked files. |
| `.agents/skills/` | Focused workflows | Where a skill conflicts with `docs/architecture/`, the architecture wins. |
| `readme.md` | Title only | Keep it that way unless the owner asks. |

Write plainly. If a sentence needs a decision id to make sense, link the decision instead.

## Skills

Skills are plain Markdown at `.agents/skills/<name>/SKILL.md`; read the one the task needs. Where a skill conflicts with
target.md, target.md wins.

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
