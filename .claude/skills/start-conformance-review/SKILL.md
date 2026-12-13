---
name: start-conformance-review
description: Start the one review a `review-me` ticket gets before its gate when `mise run t drive` names its reviewer, and the weekly sweep of merged work: which branches are reviewed, the diff, commits and audit files to write, the reviewer's only prompt, the one re-check, and where each verdict goes. Use as the delivery lead. To run one: the `review-conformance` recipe.
---

# Start a branch's review, or the weekly sweep

## Steps
In custodian mode apply `docs/proposals/0043-build-to-demonstrated-outcomes.md` first: review a risky change before
integration even if it is an intermediate step. Classify concurrency, privacy and boundary changes explicitly.
Use a fresh independent reviewer for the delta with the prior verdict, and keep unresolved blockers open.

1. Take `review-me` branches in the order `mise run t drive` gives, each to the reviewer its Review column names
   (`tools/cmd/tickets/review.go#chooseReviewer`); one it names none for goes straight to step 5. A branch its author
   reports as a step of its ticket (the ticket's Done when does not yet hold): write step 2's files and the drive's
   Review cell to `<dir>/<branch>.reviewer`, start no reviewer, gate it (step 5, but `mise run t set <id>
   status=in-progress`, never `done`). At the ticket's last branch, its reviewer is the strongest any step's or its own
   cell names (security, then conformance), and step 3's fields name every step's file, oldest first.
2. Once `git -C <worktree> status --short` prints nothing, write the inputs, unread, to a folder `<dir>`, leaving out
   the generated copies, which `mise run check:gen` holds to upstream plus the patches the diff keeps:
   `git diff main...<branch> --output=<dir>/<branch>.diff -- . ':!third_party/gen'`,
   `mise -C <worktree> run audit > <dir>/<branch>.audit 2>&1` and
   `git log --reverse --format=%h --name-only main..<branch> --output=<dir>/<branch>.commits -- . ':!third_party/gen'`.
3. Start step 1's reviewer (Agent tool, `subagent_type` `conformance-reviewer` or `security-engineer`) with only
   this prompt (the security engineer's adds: "Also judge custody: raw content, logs, secrets, deletion."): "Run the
   `review-conformance` recipe. Diff: <file>. Commits: <file>. Audit: <file>. Worktree: <path>. Kind of change: the
   <name> recipe (or RFC §<n> while it has none). In flight: <the other queued branches' diff files, or none>,
   merging in this order: <the branches, this one included>. Verdict: <dir>/<branch>.verdict." Never add the author's
   report, the ticket's text or a commit message. One reviewer per branch, never two side by side.
4. BLOCK: run `mise run t verdict <id> <verdict file>`, and send the author (the same agent, continued) only that
   path. Then write the fixes alone, less the copies as in step 2
   (`git diff <reviewed tip>..<branch> --output=<dir>/<branch>.r<n>.diff -- . ':!third_party/gen'`), and continue
   the same reviewer once with only: "Re-check. Delta: <file>. Verdict: <the verdict file>." There is no second
   re-check: a bug or leak still open goes back to the author once more, and you check that fix against its verdict
   line; anything else becomes a ticket.
5. Gate and merge the branch as soon as the gate is free. Close it with `mise run t done <id> <commit>`.
6. PROPOSE lines, and NIT lines the author left, wait for the weekly steward pass. Never send them one at a time.

## Weekly sweep
At the steward pass, with `<from>` the last sweep's commit, write `mise run audit > <dir>/sweep.audit 2>&1`, then
for each of `core`, `server`, `shared`, `schema`, `tools`, `ios` and `android` that changed, tests included:
`git diff <from>..main --output=<dir>/sweep-<d>.diff -- <d> ':!**/gen/**' ':!**/testdata/**'`.
Start one conformance reviewer per file (`model: "sonnet"` on the call) with step 3's prompt, `In flight: none`, the
worktree the main checkout, and verdict `<dir>/sweep-<d>.verdict`. Each finding becomes a ticket, a proposal or
nothing at the steward pass; none blocks. An item S finding becomes a ticket.

## Reference
- `.claude/skills/review-conformance/SKILL.md`: its steps 1, 6, 7 and 11 read step 3's and step 4's fields; change
  both in one commit.
- `tools/cmd/tickets/review.go#chooseReviewer`: who step 1 starts, from the branch's files and its ticket.
- `.claude/agents/conformance-reviewer.md`: the role step 3 starts.
- `docs/team.md`: "Running a role" (what is reviewed, merging, the sweep); proposals 0021 and 0028 (why).
- `docs/architecture/rfc-v3.md`: §11.5 (the reviewer's inputs).

## Done when
- The reviewer got step 3's prompt, or step 4's, with its fields filled in, and nothing else.
- Each merged branch had a PASS, or step 1 sent it straight to the gate; no ticket had a second review or re-check.
- Each author got a verdict file's path, never its findings retyped.
- The week's PROPOSE and NIT lines, and the sweep's verdict, reached the steward pass together.
