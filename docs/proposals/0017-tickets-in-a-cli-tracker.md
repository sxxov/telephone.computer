# 0017 · Tickets live in a small CLI tracker, not in one plan file

**Status.** Accepted 2026-11-11 by the owner; V2-75 builds it. **Author.** The owner's session, for the delivery
lead and the agent efficiency consultant.

## Problem

In the sprint to 2026-11-10, the lead read `docs/plan.md` (128 KB) 526 times and edited it 387 times, mostly writing
round notes. It kept a 778-line resume ledger to survive 25 compactions, and `docs/scratch` reached 929 MB. Done
tickets are deleted, so "how far along is the sprint" took a script over the plan's git history.

## Proposal

`tools/tickets` (Go, ~400 lines, tested by `add-tool-test`), run as `mise run t <verb>`:
- **Storage.** One Markdown file per ticket in `plan/tickets/<id>.md`, and one per owner step in `plan/owner/`.
  Frontmatter: id, title, role, with, needs, gate, risk (high or normal), status (todo, in-progress, review-me,
  blocked, done), branch, verdict path, closing commit. The body is today's Goal, Notes and Done when.
- **History.** A done ticket keeps its file with its closing commit, so progress and scope growth are one command.
- **One writer.** The tool always writes the main checkout's `plan/`, even from a worktree. Each write replaces one
  file, so nothing conflicts. The lead commits `plan/` once per drive.
- **Verbs.** Every verb takes `--json`.
  - `t ready` lists tickets whose needs are met and whose high-risk needs have passed review.
  - `t show`, `t new`, and `t start <id> <branch>`.
  - `t review-me <id>` is run by the author; `t verdict <id> <file>` by the lead; then `t done <id> <commit>`.
  - `t drive` gives the review queue, high-risk first, and the drive ratio so far.
  - `t progress [gate]` gives progress by gate.
- `docs/plan.md` keeps only "How to use this file". After a compaction, the lead resumes from `t drive` and `t ready`.
- Migration: a one-off script turns the table and the `### <id>` sections into files, in one commit.

## Alternatives

- **Beads (`bd`).** It is agent-native, with a ready queue and atomic claims. Its store is now Dolt (SQLite was
  dropped in v0.51, JSONL sync was removed in v0.53), and it syncs by pushing to a remote. That is a second database
  for a few hundred tickets, and pushing is the owner's.
- **Backlog.md.** It already has one Markdown file per task, dependencies, milestones and `--json`. It has no gate,
  risk or review state, and its ready list can't hold a high-risk change's dependents. It is a Node tool in a Go repo.
  It is the fallback if this is declined.

**Cost.** One tooling-engineer ticket of about one impl drive, plus the migration commit. "Delete a done ticket"
becomes "close it".
