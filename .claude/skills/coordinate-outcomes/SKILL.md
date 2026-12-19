---
name: coordinate-outcomes
description: Take over, resume or run delivery as custodian. Recover builders, worktrees, gates and evidence, brief the next demonstrable behaviour, and report progress and pacing to the owner.
---

# Coordinate outcomes

## Steps

1. Read `agents.md`, the manifesto, the team sections it names and `docs/proposals/0043-build-to-demonstrated-outcomes.md`.
2. Reconcile active and finished builders, branches, worktrees, receipts, reviews, gates and plan edits against
   the actual revision. Use the recovery examples in the brief reference for conflicting status.
3. Find the hand-off named in each brief. If a brief is missing, inspect the main checkout's
   `docs/scratch/dispatch/handoff/<name>.handoff.md` files for the branch and proof. Confirm ownership before reuse.
4. Run `mise run t outcome` and each relevant `mise run t outcome <name>` from a clean code revision.
5. Select the first missing proof in the live outcome order. Resolve unclaimed inputs against the proof they serve.
6. Read live pacing under 0043 before each start.
7. Continue the responsible builder when possible. For a new build, use the reference prompt with the behaviour,
   branch, hand-off path, commands and scope. Check that the builder knows what to prove after the first ticket.
8. Route reviews through the `start-conformance-review` recipe, including required specialist passes before the gate.
9. After an intermediate merge, check the landed SHA and `git worktree list`. The gate can remove the checkout
   or cherry-pick its commits.
10. Continue the builder from the integrated revision in a usable worktree. If the session cannot resume,
    transfer the same proof and hand-off. Never replay already integrated work.
11. Update the hand-off in place and report the behaviour and pacing table using the reference format.
12. Batch plan-only changes as specified in 0043.

## Reference

- `tools/cmd/tickets/outcome.go#Plan.reportOutcome` defines what named preflight reads. `docs/plan.md` gives plan commands.
- `tools/cmd/tickets/outcome.go#Plan.describeDependency` looks up ticket hand-offs only. Read the assignment's hand-off separately.
- `tools/cmd/gate/gate.go#Gate.removeMerged` defines which checkouts survive a merge.
- `.claude/skills/coordinate-outcomes/references/brief-and-handoff.md` gives the prompt and recovery and report examples.
- `.claude/skills/coordinate-outcomes/references/next-proof.md` illustrates how to distinguish proofs.

## Done when

- From each active brief, a successor can open the hand-off, locate the revision and evidence and name the next
  command and responsible builder. The owner report identifies the demonstrated behaviour, gaps and owner actions.
