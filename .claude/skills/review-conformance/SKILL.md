---
name: review-conformance
description: Judge an independent branch review or delta for correctness and binding conformance rules from the diff and audit. Use on the delivery lead's prompt, or in the weekly sweep. The `start-conformance-review` recipe prepares the inputs.
---

# Review a branch's conformance

## Steps
1. Read `docs/proposals/0043-build-to-demonstrated-outcomes.md` (“Review by risk”). For a re-check, go to step 11.
   Read the supplied diff and audit. The diff excludes the copies in `third_party/gen/` held to their patches
   by `mise run check:gen`. Never run git, since commit messages carry the author's summary. Use line numbers
   from the worktree. Each audit line of the form `file:line: message (rule)` is a finding.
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
   break gets a PROPOSE line naming the hashes, ordering rule and required reorder.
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
9. Classify each finding under RFC §11.5. Only C, S and in-scope items 2–4 block.
   - C applies to a defect the diff introduces anywhere, such as a wrong result, data loss, race or leak.
     Give the breaking input and observed or predicted result.
   - S applies everywhere, including tools and tests. Cite the structure rule from step 8.
   - Items 2–4 block only in product code under `core/`, `server/`, `shared/`, `schema/`, `ios/` or `android/`.
     Cite the rule. In `tools/`, tests and test helpers, even inside those product directories, use NIT.
   - Keep NIT and PROPOSE advisory. Use NIT for taste. Use PROPOSE for items 1 and 5, commit order (step 7),
     an upstream workaround, a suggested recipe, boundary or design change, or branching on an owner's name
     outside its owner (network outside its packages, replica set outside `server/replica`, deferred job kind
     outside `server/deferred`).
10. Write the verdict file named in the prompt, at most 30 lines. Line one is `BLOCK` if any blocking finding
    remains, otherwise `PASS`. Line two is the reviewed revision. Give one line per finding using worktree lines.
    `<C|S|2|3|4|NIT|PROPOSE> <path>:<line>: <finding>; owner <path>#<symbol> or boundary <name>; fix: <the move>`.
    Hand back the verdict and file path on one line.
11. Re-check the delta against the prior verdict and any updated audit and commit list. Account for each earlier
    block as fixed or still open. Judge only changes in the delta using steps 3–9. Leave prior advisory findings
    to the steward pass. Write a new verdict at the new revision as in step 10.

## Reference
- `docs/architecture/rfc-v3.md`: §11.5 (the items), §8.1 and §8.3 (commit order), §8.3 (boundaries), §8.4 (owners).
- `shared/canon/canon.go#FormatChatKey`: an owner as item 2 expects one, a derived value computed once for core and server.
- `tools/lint/reimpl/reimpl.go#Analyzer`: what the audit already counts against `shared/`; the review finds the rest.

## Done when
- The verdict file starts with `PASS` or `BLOCK` and the revision on separate lines. Each block names C, S, 2, 3 or 4,
  a `path:line` showing the finding, the breaking input or binding rule, the owner or boundary and the fix.
- A copy of `shared/canon/canon.go#FormatChatKey` under a new name in `server/` gets `BLOCK`, item 2; in a test, a NIT line.
- A commit that mixes `schema/` with its consuming change gets PROPOSE with the hash, ordering rule and reorder.
- A new `func chatOf(room id.RoomID) (int64, bool)` with a comment saying what it parses gets `BLOCK`, item S; fix:
  `parseChatRoomID`, and the comment goes.
- A re-check accounts for every prior block and judges only the delta. Any unresolved block keeps `BLOCK`.

## Anti-patterns
- Trusting a quiet audit or a green `mise run check`: both count known shapes. Search by behaviour, as in step 3.
- Blocking on a preferred name without a named rule. Use NIT for a conforming choice.
- Searching past step 3's bounds, or reviewing the whole branch again in a re-check.
- A prompt that carries the author's summary: say so in the verdict and judge the diff alone.
