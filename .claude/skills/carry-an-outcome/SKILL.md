---
name: carry-an-outcome
description: Build or resume a bounded outcome across related tickets and layers through a demonstrated behaviour. Use on a fresh brief, after review, or after takeover or compaction.
---

# Carry an outcome

## Steps

1. Read `agents.md`, the manifesto, the team sections it names and `docs/proposals/0043-build-to-demonstrated-outcomes.md`.
2. Read the brief, named outcome and its hand-off. Find its bounded acceptance, proof, authority and first observed gap.
3. Check `git status --short --branch`, `git rev-parse HEAD` and `git worktree list`. Inspect retained edits, checks
   and verdicts before changing the tree or resuming an input. Ask the custodian about unknown edits or evidence.
4. On a clean revision run `mise run t outcome <name>` for the assigned outcome. If resuming with edits, preserve
   them and use the custodian's clean preflight receipt for the base. Confirm the gap against the current code.
5. Read the design, named tickets, recipes and reference modules for the gap. Run the smallest proof that reaches
   it. Start a bug fix with a failing test. Reuse the existing work and follow the commit order in `agents.md`.
6. Carry each reachable step inside the brief through its prescribed check and review. Keep working on the next
   observable gap in scope. Escalate a design mismatch under the feature's “What is wrong” and route real decisions
   and external blockers to the custodian with evidence.
7. Run the assigned proof on a clean revision. Record the exact command or actions, revision, device or environment,
   observed result and receipts. Update the outcome hand-off and report using the reference below.

## Reference

- `plan/outcomes/messenger.json` gives acceptance, constraints and proof tasks. Read the brief's named outcome.
- `.claude/skills/coordinate-outcomes/references/brief-and-handoff.md` gives the prompt, resume fields and report format.

## Done when

- Provide the demonstrated acceptance and its evidence, or the precise stopping condition, command output, retained
  diff location and next action. Report any pending checks and sign-offs at the affected revision.
