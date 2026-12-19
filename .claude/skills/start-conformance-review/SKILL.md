---
name: start-conformance-review
description: Route independent review before integration, including intermediate high-risk branches, delta re-checks, and the weekly sweep. Use as the delivery lead. To judge a branch, use the review-conformance recipe.
---

# Start a branch's review or the weekly sweep

## Steps

1. Read `docs/proposals/0043-build-to-demonstrated-outcomes.md`. Pick the branch that clears the next proof blocker.
   Use `mise run t drive` as a routing aid. Classify risks the paths cannot show and route custody to security.
   Check explicit requirements as well. A plain `with` entry can name a consult, and the design can require a pass.
   Identify required proofs and specialist passes from the design and Done when. Use step 5 if no code review applies.
2. Confirm `git -C <worktree> status --short` is empty and capture `git -C <worktree> rev-parse HEAD`. Write the
   review inputs in `<dir>`, excluding generated copies held by `mise run check:gen`:
   `git diff main...<branch> --output=<dir>/<branch>.diff -- . ':!third_party/gen'`,
   `mise -C <worktree> run audit > <dir>/<branch>.audit 2>&1` and
   `git log --reverse --format=%h --name-only main..<branch> --output=<dir>/<branch>.commits -- . ':!third_party/gen'`.
3. Send one independent code reviewer this prompt. For security add “Also judge custody: raw content, logs, secrets,
   deletion.” Keep the author's report out of it.
   > Run the review-conformance recipe. Revision: <SHA>. Diff: <file>. Commits: <file>. Audit: <file>.
   > Worktree: <path>. Kind of change: <recipe or RFC section>. In flight: <other diff paths, or none>.
   > Merge order: <branches, including this one>.
   > Verdict: <dir>/<branch>.verdict.
4. Record a BLOCK with `mise run t verdict <id> <verdict file>` and return the path to the same builder. Resolve small
   fixes together. Request one fresh independent delta verdict with the prior verdict, new revision and the fixes only
   (`git diff <reviewed tip>..<branch> --output=<dir>/<branch>.r<n>.diff -- . ':!third_party/gen'`). Prompt:
   “Run the review-conformance recipe. Re-check. Revision: <SHA>. Delta: <file>. Worktree: <path>. Prior verdict:
   <file>. Verdict: <new verdict file>.” When a blocker remains, resolve it with the reviewer or ruling authority
   and obtain the required disposition. Include the checked tip's audit and the affected commit list from step 2
   when either changed. Skip re-checks for advisory changes alone.
5. Verify the checks and any independent PASS, proof and specialist sign-off required for this branch's integration.
   Gate when the single gate is free. Close the ticket with `mise run t done <id> <commit>` only when its Done when
   holds. For an intermediate merge, keep the unfinished ticket in progress and return the landed revision,
   receipt and next proof to the builder as in the `coordinate-outcomes` recipe.

## Weekly sweep

With `<from>` the last sweep's commit, write `mise run audit > <dir>/sweep.audit 2>&1` and
`git log --reverse --format=%h --name-only <from>..main --output=<dir>/sweep.commits`. For each changed domain in
`core`, `server`, `shared`, `schema`, `tools`, `ios` and `android`, include its tests:
`git diff <from>..main --output=<dir>/sweep-<d>.diff -- <d> ':!**/gen/**' ':!**/testdata/**'`.
Use step 3's prompt with the main checkout, `In flight: none` and verdict `<dir>/sweep-<d>.verdict`. Bring the sweep
and outstanding PROPOSE and NIT lines to the steward pass for disposition.

## Reference

- `.claude/skills/review-conformance/SKILL.md` defines the reviewer inputs and outputs. Change them together.
- `tools/cmd/tickets/review.go#chooseReviewer` gives the route suggested by branch paths and ticket fields.
- `.claude/agents/conformance-reviewer.md` and `.claude/agents/security-engineer.md` define the reviewer roles.
- `docs/architecture/rfc-v3.md` §11.5 defines what to review.

## Done when

- Every gate admission has its required evidence and passes at the applicable revision. Every reviewed fix has
  its required delta disposition, and a remaining blocker stays open. The builder has the verdict path.
