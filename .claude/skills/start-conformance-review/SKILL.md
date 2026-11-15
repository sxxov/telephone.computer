---
name: start-conformance-review
description: Start the conformance reviews of a review drive's `review-me` branches: which branches skip it, the diff, commits and audit files to write, the reviewer's only prompt, the re-check prompt, and where each verdict goes. Use as the delivery lead, in each review and integration drive. To run one: the `review-conformance` recipe.
---

# Start a review drive's conformance reviews

## Steps
1. Take the drive's `review-me` branches in the order `mise run t drive` gives: high-risk first, then the plan's.
   Skip a branch whose files (`git diff --name-only main...<branch>`) are all Markdown under `docs/` or `.claude/`.
2. Once `git -C <worktree> status --short` prints nothing, write the inputs, unread, to a folder `<dir>`, leaving out
   the generated copies, which `mise run check:gen` holds to upstream plus the patches the diff keeps:
   `git diff main...<branch> --output=<dir>/<branch>.diff -- . ':!third_party/gen'`,
   `mise -C <worktree> run audit --diff > <dir>/<branch>.audit` and
   `git log --reverse --format=%h --name-only main..<branch> --output=<dir>/<branch>.commits -- . ':!third_party/gen'`.
3. Start the role (Agent tool, `subagent_type` `conformance-reviewer`) with only this prompt: "Run the
   `review-conformance` recipe. Diff: <file>. Commits: <file>. Audit: <file>. Worktree: <path>. Kind of change: the
   <name> recipe (or RFC §<n> while it has none). Same drive: <the other branches' diff files, or none>, merging in
   this order: <the branches, this one included>. Verdict: <dir>/<branch>.verdict." Never add the author's report, the
   ticket's text or a commit message.
4. BLOCK: run `mise run t verdict <id> <verdict file>`, and send the author only that path. The author fixes in this
   drive. Then write the fixes alone, less the copies as in step 2
   (`git diff <reviewed tip>..<branch> --output=<dir>/<branch>.r<n>.diff -- . ':!third_party/gen'`), and continue
   the same reviewer with only: "Re-check. Delta: <file>. Verdict: <the verdict file>." Repeat until PASS.
5. Only a branch with a PASS, or skipped in step 1, joins the drive's gate batch. Close each merged one with
   `mise run t done <id> <commit>`. One still blocked when the drive ends goes back with `mise run t start <id>`.
6. PROPOSE lines, and NIT lines the author left, wait for the steward pass at the end of the drive. Never send them
   one at a time.

## Reference
- `.claude/skills/review-conformance/SKILL.md`: its steps 1, 6, 7 and 10 read step 3's and step 4's fields; change
  both in one commit.
- `.claude/agents/conformance-reviewer.md`: the role step 3 starts.
- `docs/team.md`: "Running a role" (the drives, high-risk changes).
- `docs/architecture/rfc-v3.md`: §11.5 (the reviewer's inputs).

## Done when
- The reviewer got step 3's prompt, or step 4's, with its fields filled in, and nothing else.
- Each branch in a gate batch has a PASS, or step 1 skipped it.
- Each author got a verdict file's path, never its findings retyped.
- The drive's PROPOSE and NIT lines reached the steward pass together.
