---
name: review-conformance
description: Review a branch before it merges for a second implementation, a guard outside a boundary or a hand-written type, from its diff and the audit and never its author's summary. Use on every branch with code or config, before the gate.
---

# Review a branch's conformance

The delivery lead prepares the inputs once per branch; the `conformance-reviewer` role judges them without git.

## Starting it (the delivery lead)
1. Skip a branch whose files (`git diff --name-only main...<branch>`) are all Markdown under `docs/` or `.claude/`: a
   docs-only diff cannot hold items 2–4. A branch with any code or config file gets the review.
2. Check the author's worktree is committed: `git -C <worktree> status --short` prints nothing.
3. Write the inputs to your scratchpad without reading them: `git diff main...<branch> > <scratchpad>/<branch>.diff`
   and `mise -C <worktree> run audit --diff > <scratchpad>/<branch>.audit`.
4. Start the role (Agent tool, `subagent_type` `conformance-reviewer`) with only this prompt: "Run the
   `review-conformance` recipe. Diff: <file>. Audit: <file>. Worktree: <path>. Kind of change: the <name> recipe (or
   RFC §<n> while it has none). Same gate: <the other branches' diff files, or none>, merging in this order: <the
   branches, this one included>." Never add the author's report, the ticket's text or a commit message.
5. Review before `mise run gate`: only a branch with a PASS, or skipped in step 1, joins a gate batch.
6. BLOCK: send the findings to the author word for word, and review again once the diff changes. PROPOSE lines go to
   the chief architect, who decides them within a day.

## Steps
1. Read the diff file: it is the change. Never run git: a commit message is the author's summary. The branch's files,
   with their line numbers, are in the worktree.
2. Read the audit file. Each `+` line is a finding at its key.
3. List what the diff adds: funcs, types, constants, patterns, SQL, test helpers and checks on values.
4. For each, look for an owner by what it computes, not its name, in the worktree and the pinned upstream modules and
   tools (`mise.toml`): RFC §8.4's table, then a search for the same inputs or output, `shared/` first. The same derived
   value from the same inputs is a second implementation (item 2) under any name, digest domain or package.
5. Checks on values in `core/`, `server/`, `shared/` are item 3 outside `tools/internal/scope/scope.go#Boundaries`
   (RFC §8.3) and `tools/internal/scope/scope.go#Harness` (tests only). A tool's own flags and files are its boundary.
6. Each type, enum, route, limit or row that `schema/`, a `gen` folder, sqlc or a Go constant owns (RFC §8.4's limits):
   a copy anywhere but its declaration is item 4, a value restated in a message or comment too; fix: use or name it.
7. With other diff files for the same gate, look in each for a second copy of what this branch adds (item 2). The
   branch that merges later converts, so write it against this branch only when the prompt's order merges it later.
8. Items 1 and 5, a branch on a network's name outside the network packages, and a workaround around upstream code
   never block (the analyzers block the known shapes): write them as PROPOSE lines.
9. Take each line number from the worktree's file, never by counting lines in a hunk.
10. Reply in at most 30 lines: `PASS` or `BLOCK`, then one line per finding,
    `<item> <path>:<line>: <what>; owner <path>#<symbol> or boundary <name>; fix: <the move>`.

## Reference
- `.claude/agents/conformance-reviewer.md`: the five questions of RFC §11.5.
- `docs/architecture/rfc-v3.md`: §8.3 (the boundaries) and §8.4 (the owners) are what items 2–4 are judged against.
- `shared/chatkey/chatkey.go#Of`: an owner as item 2 expects one, a derived value computed once for core and server.
- `tools/audit/reimpl/reimpl.go#Analyzer`: what the audit already counts against `shared/`; the review finds the rest.
- `tools/cmd/audit/main.go#main`: `--diff` counts the worktree's files against its merge base with main.

## Done when
- The first line is `PASS` or `BLOCK`, and each blocking finding names item 2, 3 or 4, a `path:line`, the owner or
  boundary, and the fix.
- Each `path:line` shows the finding: the worktree's file has it at that line.
- A copy of `shared/chatkey/chatkey.go#Of` under a new name and domain gets `BLOCK`, item 2, at its `path:line`.

## Anti-patterns
- Trusting a quiet audit or a green `mise run check`: both count known shapes. Search by behaviour, as in step 4.
- Blocking on taste, naming or style: only items 2–4 block, and the rest is a PROPOSE line or nothing.
- A prompt that carries the author's summary: say so in the verdict and judge the diff alone.
