---
name: carry-an-outcome
description: Build or resume a bounded outcome across related tickets and layers through a demonstrated behaviour. Use on a fresh brief, after review, or after takeover or compaction.
---

# Carry an outcome

## Steps

1. Read `agents.md`, the manifesto, the team sections it names and `docs/proposals/0043-build-to-demonstrated-outcomes.md`.
2. Read the brief, named outcome and hand-off at the supplied path for acceptance, authority and the first gap.
3. Check `git status --short --branch`, `git rev-parse HEAD` and `git worktree list` against the hand-off.
4. Inspect retained edits, checks and verdicts before changing the tree. Ask the custodian about unknown work.
5. Run `mise run t outcome <name>` on a clean revision. With retained edits, preserve them and use the custodian's
   clean preflight receipt for the base.
6. Read the design, tickets, recipes and reference modules for the gap.
7. Confirm the gap with the smallest proof that reaches it. A bug fix starts with a failing test.
8. Reuse existing work and carry each reachable change through the commit order, checks and reviews in `agents.md`.
   Continue through the next gap in scope after a ticket closes.
9. Record a design mismatch under the feature's “What is wrong” and stop the affected work. Route decisions
   and external blockers to the custodian with evidence.
10. Run the assigned proof on a clean revision.
11. Update the hand-off in place with commands or actions, revision, environment, observed result and receipts.

## Reference

- `tools/cmd/tickets/outcome.go#outcomeBrief.formatBrief` gives the revision, acceptance, constraints and proof tasks to check against the brief.
- `plan/outcomes/messenger.json` gives acceptance, constraints and proof tasks. Read the brief's named outcome.
- `.claude/skills/coordinate-outcomes/references/brief-and-handoff.md` gives the prompt, resume fields and report format.

## Done when

- Each acceptance claim links to proof output at the recorded `git rev-parse HEAD` with a clean `git status --short`.
  For a stop, the hand-off identifies the stopping condition, output, retained diff location and next action.
  Pending checks and sign-offs are listed at the affected revision.
