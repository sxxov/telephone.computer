# 0017 · Tickets live in a small CLI tracker, not in one plan file

**Status.** Accepted 2026-11-11 by the owner; V2-75 builds it. **Author.** The owner's session, for the delivery
lead and the agent efficiency consultant.

## Problem

In the sprint to 2026-11-10, the lead read `docs/plan.md` (128 KB) 526 times and edited it 387 times, mostly writing
round notes. It kept a 778-line resume ledger to survive 25 compactions, and `docs/scratch` reached 929 MB. Done
tickets are deleted, so "how far along is the sprint" took a script over the plan's git history.

## Proposal

`tools/cmd/tickets` (Go, tested by `add-tool-test`), run as `mise run t <verb>`:
- **Storage.** One Markdown file per ticket or owner step in `plan/tickets/<id>.md`. Frontmatter: id, title, kind
  (ticket, gate or owner), sprint, role, with, needs, gate, risk (high), status (todo, in-progress, review-me,
  blocked, done, dropped; an owner step is open or done), rank (the plan's order), branch, verdict path, opened,
  closed and the closing commit. The body is the Goal, Notes and Done when. A done ticket keeps its file, so progress
  and scope growth are one command. The tool refuses a file it cannot trust.
- **One writer.** The tool always writes the main checkout's `plan/`, even from a worktree. Each write replaces one
  file, so nothing conflicts. The lead commits `plan/` once per drive.
- **Verbs.** Every verb takes `-json`.
  - `t ready` lists tickets to do whose needs are closed, so a high-risk need's dependents wait for its review.
  - `t list`, `t show`, `t new`, `t set <id> key=value`, and `t start <id> -branch <b>`.
  - `t review-me <id>` is run by the author; `t verdict <id> <file>` by the lead; then `t done <id> <commit>`.
  - `t drive` gives the review queue, high-risk first, then what is in progress or blocked.
  - `t progress` counts by gate and by sprint, with the tickets opened after the sprint began.
- `docs/plan.md` keeps the how-to, duties and sprints. After a compaction, the lead resumes from `t drive`.
- Migration: a one-off script turned the table, the sections and the plan's history into files, in one commit.

## Alternatives

- **Beads (`bd`).** It is agent-native, with a ready queue and atomic claims. Its store is now Dolt (SQLite was
  dropped in v0.51, JSONL sync was removed in v0.53), and it syncs by pushing to a remote. That is a second database
  for a few hundred tickets, and pushing is the owner's.
- **Backlog.md.** It already has one Markdown file per task, dependencies, milestones and `--json`. It has no gate,
  risk or review state, and its ready list can't hold a high-risk change's dependents. It is a Node tool in a Go repo.
  It is the fallback if this is declined.

**Cost.** One tooling-engineer ticket (V2-75) and the migration commit. "Delete a done ticket" becomes "close it".
