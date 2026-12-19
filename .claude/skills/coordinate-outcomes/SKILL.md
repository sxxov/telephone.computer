---
name: coordinate-outcomes
description: Take over, resume or run delivery as custodian. Recover builders, worktrees, gates and evidence, brief the next demonstrable behaviour, and report progress and pacing to the owner.
---

# Coordinate outcomes

## Steps

1. Read `agents.md`, the manifesto, the team sections it names and `docs/proposals/0043-build-to-demonstrated-outcomes.md`.
2. Reconcile branch and worktree state, active and finished agents, review and gate results, hand-offs, receipts and
   plan changes against the actual revision. Use the recovery example below before acting on a stale status.
3. Run `mise run t outcome` and each relevant `mise run t outcome <name>` from a clean code revision. Resolve
   unclaimed inputs and use the first missing proof to select work, using the priority example below.
4. Read live pacing under 0043 before each start. Continue the responsible builder where possible. For a new build,
   use the reference prompt and give the builder the exact branch, commands and scope. Name the behaviour in the
   assignment. Before sending, check that a builder finishing the first ticket knows which proof to pursue next.
5. Route blockers and reviews from their receipts. Use the `start-conformance-review` recipe and verify required
   specialist evidence and sign-offs on the revision before admitting a branch to the gate.
6. After an intermediate merge, check the landed SHA and `git worktree list`. The gate can remove the merged
   checkout or cherry-pick its commits. Continue the builder from the integrated revision in a usable worktree.
   If the session cannot resume, transfer the same proof and hand-off. Never replay already integrated work.
7. Update the existing outcome hand-off and report against the assigned behaviour with the pacing table. Batch
   plan-only changes as specified in 0043.

## Reference

- `tools/cmd/tickets/outcome.go#Plan.reportOutcome` defines what named preflight reads. `docs/plan.md` gives plan commands.
- `tools/cmd/gate/gate.go#Gate.removeMerged` defines which checkouts survive a merge.
- `.claude/skills/coordinate-outcomes/references/brief-and-handoff.md` gives the prompt and recovery and report examples.
- `.claude/skills/coordinate-outcomes/references/next-proof.md` gives the refreshable priority example.

## Done when

- Each active builder has a bounded proof, current evidence and next gap. The owner can see what ran, what blocks
  which proof, who owns the next action and which decisions require the owner.
