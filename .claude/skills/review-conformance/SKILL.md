---
name: review-conformance
description: Review a branch before it merges for a bug, a second implementation, a guard outside a boundary, a hand-written type or a structure fault (names, files, comments, test placement, taste), from its diff and the audit and never its author's summary; then re-check its fixes once. Use as the conformance reviewer, on the delivery lead's prompt. To start a review: the `start-conformance-review` recipe.
---

# Review a branch's conformance

## Steps
1. Read the diff file, or each in order when a ticket built in steps names several: it is the change, less the
   copies in `third_party/gen/` that `mise run check:gen` holds to the patches. Never run git: a commit message is the
   author's summary. The branch's files, with their line numbers, are in the worktree. Read the audit file: each
   `file:line: message (rule)` line is a finding; a green branch has none. A "Re-check" prompt goes to step 10.
2. List what the diff adds: funcs, types, constants, patterns, SQL, test helpers and checks on values.
3. For each, look for an owner by what it computes, not its name: RFC §8.4's table, then `shared/`, then the packages
   the diff touches and the upstream modules it imports. The same derived value from the same inputs is a second
   implementation (item 2) under any name, digest domain or package. Search no wider.
4. Checks on values in `core/`, `server/`, `shared/` are item 3 outside `tools/internal/scope/scope.go#Boundaries`
   (RFC §8.3) and `tools/internal/scope/scope.go#Harness` (tests only). A tool's own flags and files are its boundary.
   App code under `ios/` and `android/` has no boundary of its own: the core's values reach it as generated types
   (RFC §8.3's Core ↔ UI row), so a clamp or re-check there is item 3 too.
5. Each type, enum, route, limit or row that `schema/`, a `gen` folder, sqlc or a Go constant owns: a copy in code
   anywhere but its declaration is item 4; fix: use or name it. A comment that restates one is item S (step 8). A limit (RFC §8.4) is any Go constant of ours, or bare literal in `core/`, `server/` or `shared/`,
   bounding a size, count, time or rate (a timeout, interval, window, backoff or cap); a literal's fix: a constant in
   its owning package. A limit a `mise.toml` task passes on its `run` line is the task's: a tool's copy is item 4;
   fix: the task passes it to the tool as a flag. An upstream default our code computes with gets one constant of ours.
6. With other in-flight diff files, look in each for a second copy of what this branch adds (item 2). The
   branch that merges later converts, so write it against this branch only when the prompt's order merges it later.
7. In the commits file (each hash, then its files, oldest first), each of these lands alone, before what needs it: a
   `schema/` change (RFC §8.1; its generated code, a new service's unserved mount, and each app's no-op answer to a
   new host method, since the generated host protocol has no default bodies), a new boundary's row and
   `tools/internal/scope/scope.go#Boundaries` entry (RFC §8.3), and a promotion to an owner (the rule of two). Each
   break is a PROPOSE line: its hashes and the reorder.
8. Item S, structure and taste, by `docs/proposals/0029-names-and-layout-decide-where-code-goes.md`. Read every
   name, file and comment the diff adds or touches, and ask of each:
   - Does the name alone say what the function does: a verb first, then its object (`parseChatRoomID`, not `chatOf`
     or `roomID`)? Is it the name a newcomer would search for?
   - Does each declaration carry its file's words? Is the package name one word, with its doc in `<pkg>.go`?
   - Does each comment say why (intent, a decision, a constraint the code can't show), never what the code does, a
     restated value or a ticket or status? A comment that explains what a name should say is a wrong name.
   - Is a test beside code a unit test of the file it names? Is a flow test under `<side>/flows/<flow>/`, and test
     support under a `<side>/harness/<stand-in>/` package named for it?
   - Would the owner have written it this way: the simplest shape, no one-call wrapper, no split to dodge a rule, no
     helper named for whatever moved?
   - Did the change leave a touched declaration still breaking a rule?
   Cite the binding rule and give the new name, place or deletion. A preference between two conforming choices
   is a NIT, not item S. Combine related findings; do not require a new review for advisory changes.
9. What blocks: a bug the diff brings (a wrong result, lost data, a race, a leak), as item C with the input that
   breaks it; item S anywhere, in product code, tools and tests alike; and items 2–4 in product code (`core/`, `server/`, `shared/`, `schema/`, `ios/`, `android/`). Items 2–4
   in `tools/`, tests and test helpers are NIT lines. Items 1 and 5, a branch on an owner's name outside that owner (a
   network's outside the network packages, a replica set's outside `server/replica`, a deferred job's kind outside
   `server/deferred`), and a workaround around upstream code are PROPOSE lines.
10. Write the verdict to the prompt's verdict file, at most 30 lines: `PASS` or `BLOCK`, then one line per finding, its
   line number from the worktree's file, never counted in a hunk:
   `<C|S|2|3|4|NIT|PROPOSE> <path>:<line>: <what>; owner <path>#<symbol> or boundary <name>; fix: <the move>`.
   Hand back one line: the verdict and the file's path.
11. Re-check: read the delta file and your verdict file. Mark each earlier finding fixed or not, and judge only code
    the delta adds (steps 3–9). Append `Re-check <n>`, then `PASS` or `BLOCK`, to the file; hand back as in step 10.

## Reference
- `docs/architecture/rfc-v3.md`: §11.5 (the items), §8.1 and §8.3 (commit order), §8.3 (boundaries), §8.4 (owners).
- `shared/canon/canon.go#FormatChatKey`: an owner as item 2 expects one, a derived value computed once for core and server.
- `tools/lint/reimpl/reimpl.go#Analyzer`: what the audit already counts against `shared/`; the review finds the rest.

## Done when
- The verdict file's first line is `PASS` or `BLOCK`, and each blocking finding names item C, S, 2, 3 or 4, a
  `path:line`, the owner, boundary or breaking input, and the fix. Each `path:line` shows the finding.
- A copy of `shared/canon/canon.go#FormatChatKey` under a new name in `server/` gets `BLOCK`, item 2; in a test, a NIT line.
- A commit that changes `schema/` and code together gets a PROPOSE line naming its hash.
- A new `func chatOf(room id.RoomID) (int64, bool)` with a comment saying what it parses gets `BLOCK`, item S; fix:
  `parseChatRoomID`, and the comment goes.
- A re-check answers every earlier finding and judges nothing the delta did not add.

## Anti-patterns
- Trusting a quiet audit or a green `mise run check`: both count known shapes. Search by behaviour, as in step 3.
- Letting a name, a file split or a comment through because the code works: item S blocks, in tests and tools too.
- Searching past step 3's bounds, or reviewing the whole branch again in a re-check.
- A prompt that carries the author's summary: say so in the verdict and judge the diff alone.
