# Sprint 000 — Requirements, research, and implementation planning

Status: reviewable documentation draft delivered; requirement clarification continues. Started: 2026-09-27, Asia/Kuala_Lumpur. See the ledger for evidence and unresolved implementation gates.

## Outcome

Prepare a reviewable implementation plan for `telephone.computer`: a React Native unified messenger with inline AI reply suggestions, private per-user memory storage, and group access to memories. This sprint produces documentation and agent guidance, not production application code.

## Work sequence

| ID | Work | Done when | Dependencies |
| --- | --- | --- | --- |
| D01 | Inspect workspace and reference experiment | Existing files, conventions, and conflicts are recorded | None |
| D02 | Clarify product and privacy requirements | Material choices are answered or explicitly marked open | D01 |
| D03 | Research connector and mobile feasibility | Primary sources establish execution, credentials, background delivery, and notification constraints | D01 |
| D04 | Research backend, data, AI, and deployment | Sources and feasibility gates cover Bun, parameter mutability/lint, ArkType, Kysely, Turso, Fly.io, retention, and multimodal processing | D01 |
| D05 | Define core requirements | Requirements have stable IDs, boundaries, and verifiable acceptance criteria | D02–D04 |
| D06 | Write implementation sprint | Ordered stories include dependencies, file layout, contract sketches, risks, and checks | D05 |
| D07 | Scaffold agent workflow | Requested folders, ignore rules, root instructions, title-only README, and lean modular skills exist | D05 |
| D08 | Audit deliverables | Links, sources, question status, skill metadata, and scope agree | D06–D07 |

## Rules

- Update [the ledger](ledger.md) as work changes state; record evidence and blockers.
- Ask about contradictions before selecting a workaround. An unanswered question is not approval.
- Preserve the supplied experiment under `docs/scratch/2026-09-27T19-00.chat-memory-backend` as reference material only.
- Research current primary sources; record retrieval date, exact URLs, observed facts, inferences, and uncertainties.
- Do not copy the experiment's architecture into the implementation plan without checking it against current requirements.
- No application implementation, dependency installation, deployment, external account setup, or Git commit is part of this sprint. Git initialization was later explicitly requested and completed; subsequent product revisions are tracked as D09–D12 in the ledger.

## Initial questions

- First-release platforms and connector priorities.
- Which memories group membership authorizes other members to read.
- Whether temporary raw server storage is allowed, with what retention and deletion rules.
- Connector credential custody versus mobile background sync and notifications.
- Release scope, scale, budget, identity, roles, billing, provider policy, and latency targets.

## Exit criteria

All requested planning artifacts exist and have been audited. Open decisions remain visible and block only dependent implementation stories. Implementation begins only after the user reviews the concrete plan under the project's specification-driven workflow.
