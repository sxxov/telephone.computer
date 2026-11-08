---
name: start-conformance-review
description: Start the conformance review of a branch before it merges: which branches skip it, the diff, commits and audit files to write, the reviewer's only prompt, and where its verdict goes. Use as the delivery lead, on every branch before the gate. To run one: the `review-conformance` recipe.
---

# Start a branch's conformance review

## Steps
1. Skip a branch whose files (`git diff --name-only main...<branch>`) are all Markdown under `docs/` or `.claude/`.
2. Once `git -C <worktree> status --short` prints nothing, write the inputs, unread, to a folder `<dir>`:
   `git diff main...<branch> --output=<dir>/<branch>.diff`, `mise -C <worktree> run audit --diff > <dir>/<branch>.audit`
   and `git log --reverse --format=%h --name-only main..<branch> --output=<dir>/<branch>.commits`.
3. Start the role (Agent tool, `subagent_type` `conformance-reviewer`) with only this prompt: "Run the
   `review-conformance` recipe. Diff: <file>. Commits: <file>. Audit: <file>. Worktree: <path>. Kind of change: the
   <name> recipe (or RFC §<n> while it has none). Same gate: <the other branches' diff files, or none>, merging in this
   order: <the branches, this one included>." Never add the author's report, the ticket's text or a commit message.
4. Review before `mise run gate`: only a branch with a PASS, or skipped in step 1, joins a gate batch.
5. BLOCK: send the findings to the author word for word, and review again once the diff changes. PROPOSE lines go to
   the chief architect, who decides them within a day.

## Reference
- `.claude/skills/review-conformance/SKILL.md`: its steps 1, 6 and 7 read step 3's fields; change both in one commit.
- `.claude/agents/conformance-reviewer.md`: the role step 3 starts.
- `docs/architecture/rfc-v3.md`: §11.5 (the reviewer's inputs).

## Done when
- The reviewer got step 3's prompt with its fields filled in, and nothing else.
- Each branch in a gate batch has a PASS, or step 1 skipped it.
- A BLOCK's findings reached the author word for word, and every PROPOSE line the chief architect.
