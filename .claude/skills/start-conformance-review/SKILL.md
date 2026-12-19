---
name: start-conformance-review
description: Route independent review before integration, including intermediate high-risk branches, delta re-checks, and the weekly sweep. Use as the delivery lead. To judge a branch, use the `review-conformance` recipe.
---

# Start a branch's review or the weekly sweep

## Steps

1. Pick the branch that clears the next proof blocker under `docs/proposals/0043-build-to-demonstrated-outcomes.md`.
2. Identify the proofs and specialist passes required by the design and Done when. A `with` entry can mean a consult.
3. Use `mise run t drive` to route review. Account for risks hidden from the paths. Custody goes to security.
4. Verify a clean `git -C <worktree> status --short` and record `git -C <worktree> rev-parse HEAD`.
   If no code review applies, go to step 10.
5. Write the review inputs in `<dir>`, excluding generated copies held by `mise run check:gen`.
   `git diff main...<branch> --output=<dir>/<branch>.diff -- . ':!third_party/gen'`,
   `mise -C <worktree> run audit > <dir>/<branch>.audit 2>&1` and
   `git log --reverse --format=%h --name-only main..<branch> --output=<dir>/<branch>.commits -- . ':!third_party/gen'`.
6. Send one independent code reviewer this prompt. For security add “Also judge custody: raw content, logs, secrets,
   deletion.” Keep the author's report out of it.
   > Run the `review-conformance` recipe. Revision: <SHA>. Diff: <file>. Commits: <file>. Audit: <file>.
   > Worktree: <path>. Kind of change: <recipe or RFC section>. In flight: <other diff paths, or none>.
   > Merge order: <branches, including this one>.
   > Verdict: <dir>/<branch>.verdict.
7. On BLOCK, return the verdict path to the same builder for grouped fixes. Record it with
   `mise run t verdict <id> <verdict file>` for a ticket. Skip re-checks for advisory changes alone.
8. For blocking fixes request one fresh independent re-check of
   `git diff <reviewed tip>..<branch> --output=<dir>/<branch>.r<n>.diff -- . ':!third_party/gen'`.
   Include the new audit and affected commit list from step 5 when either changed.
   > Run the `review-conformance` recipe. Re-check. Revision: <SHA>. Delta: <file>. Worktree: <path>.
   > Prior verdict: <file>. Verdict: <new verdict file>.
9. Take any remaining blocker to the reviewer or ruling authority. Keep the branch out of the gate until resolved.
10. Verify the checks and each required independent PASS, proof and specialist sign-off on the applicable revision.
11. Gate when the single gate is free.
12. Close a completed ticket with `mise run t done <id> <commit>` only when its Done when holds.
    Keep unfinished tickets in progress.
13. Return the landed revision, receipt and next proof to the builder after an intermediate merge
    as in the `coordinate-outcomes` recipe.

## Weekly sweep

With `<from>` the last sweep's commit, write `mise run audit > <dir>/sweep.audit 2>&1` and
`git log --reverse --format=%h --name-only <from>..main --output=<dir>/sweep.commits`. For each changed domain in
`core`, `server`, `shared`, `schema`, `tools`, `ios` and `android`, include its tests:
`git diff <from>..main --output=<dir>/sweep-<d>.diff -- <d> ':!**/gen/**' ':!**/testdata/**'`.
Use step 6's prompt with the main checkout, `In flight: none` and verdict `<dir>/sweep-<d>.verdict`. Bring the sweep
and outstanding PROPOSE and NIT lines to the steward pass for disposition.

## Reference

- `.claude/skills/review-conformance/SKILL.md` defines the reviewer inputs and outputs. Change them together.
- `tools/cmd/tickets/review.go#chooseReviewer` gives the route suggested by branch paths and ticket fields.
- `.claude/agents/conformance-reviewer.md` and `.claude/agents/security-engineer.md` define the reviewer roles.
- `docs/architecture/rfc-v3.md` §11.5 defines what to review.

## Done when

- For each required review, the verdict file starts with `PASS` and the reviewed revision on separate lines.
  An open block or missing required receipt keeps the branch out of the gate.
- After an intermediate merge the builder can find the landed revision and next proof in the hand-off.
