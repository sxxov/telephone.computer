---
name: review-conformance
description: Review a branch before it merges for a second implementation, a guard outside a boundary or a hand-written type, from its diff and the audit and never its author's summary. Use on every branch with code or config, before the gate.
---

# Review a branch's conformance

## Starting it (the delivery lead)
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

## Steps
1. Read the diff file: it is the change. Never run git: a commit message is the author's summary. The branch's files,
   with their line numbers, are in the worktree. Read the audit file: each `+` line is a finding at its key.
2. List what the diff adds: funcs, types, constants, patterns, SQL, test helpers and checks on values.
3. For each, look for an owner by what it computes, not its name, in the worktree and the pinned upstream modules and
   tools (`mise.toml`): RFC §8.4's table, then a search for the same inputs or output, `shared/` first. The same
   derived value from the same inputs is a second implementation (item 2) under any name, digest domain or package.
4. Checks on values in `core/`, `server/`, `shared/` are item 3 outside `tools/internal/scope/scope.go#Boundaries`
   (RFC §8.3) and `tools/internal/scope/scope.go#Harness` (tests only). A tool's own flags and files are its boundary.
5. Each type, enum, route, limit or row that `schema/`, a `gen` folder, sqlc or a Go constant owns: a copy anywhere
   but its declaration is item 4, restated in a message or comment too; fix: use or name it. A limit (RFC §8.4) is any
   Go constant of ours bounding a size, count, time or rate (a timeout, interval, window, backoff or cap). An upstream
   default prose only describes is none; one our code computes with gets one constant of ours. An upstream export is
   named where the copying package imports or links it, else in its comment (`tools/binaries/main.go#sqliteMagic`).
6. With other diff files for the same gate, look in each for a second copy of what this branch adds (item 2). The
   branch that merges later converts, so write it against this branch only when the prompt's order merges it later.
7. In the commits file (each hash, then its files, oldest first), each of these lands alone, before what needs it: a
   `schema/` change (RFC §8.1), a new boundary's row and `tools/internal/scope/scope.go#Boundaries` entry (RFC §8.3),
   and a promotion to an owner (the rule of two). Each break is a PROPOSE line: its hashes and the reorder.
8. Items 1 and 5, a branch on an owner's name outside that owner (a network's outside the network packages, a replica
   set's outside `server/replica`, a deferred job's kind outside `server/deferred`), and a workaround around upstream
   code never block (the analyzers block the known shapes): write them as PROPOSE lines.
9. Reply in at most 30 lines: `PASS` or `BLOCK`, then one line per finding, its line number from the worktree's file,
   never counted in a hunk: `<item> <path>:<line>: <what>; owner <path>#<symbol> or boundary <name>; fix: <the move>`.

## Reference
- `docs/architecture/rfc-v3.md`: §11.5 (the items), §8.1 and §8.3 (commit order), §8.3 (boundaries), §8.4 (owners).
- `shared/chatkey/chatkey.go#Of`: an owner as item 2 expects one, a derived value computed once for core and server.
- `tools/audit/reimpl/reimpl.go#Analyzer`: what the audit already counts against `shared/`; the review finds the rest.

## Done when
- The first line is `PASS` or `BLOCK`, and each blocking finding names item 2, 3 or 4, a `path:line`, the owner or
  boundary, and the fix. Each `path:line` shows the finding: the worktree's file has it at that line.
- A copy of `shared/chatkey/chatkey.go#Of` under a new name and domain gets `BLOCK`, item 2, at its `path:line`.
- A commit that changes `schema/` and code together gets a PROPOSE line naming its hash.

## Anti-patterns
- Trusting a quiet audit or a green `mise run check`: both count known shapes. Search by behaviour, as in step 3.
- Blocking on taste, naming or style: only items 2–4 block, and the rest is a PROPOSE line or nothing.
- A prompt that carries the author's summary: say so in the verdict and judge the diff alone.
