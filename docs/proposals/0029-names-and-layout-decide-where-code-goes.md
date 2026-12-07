# 0029: names and layout decide where code goes, not line counts

**Decided by the owner, 2026-11-23.** Every ticket is held until gate GS closes (V2-122 to V2-140).

**Why.** The caps measured lines, not cohesion. At least 36 commits split or trimmed code to fit 400 lines or 80. No
rule covered names, file contents, test placement or prose, and reviewers were told to ignore all four. Hence
`logindrive.go` beside `login.go`, `chatOf` explained by its comment, a 124-line manual in `core/replay/doc.go`, and
flow tests beside the code they drive.

**The rules.** Each one blocks: no list of old findings holds one back ([proposal 0036](0036-no-check-keeps-a-list-of-old-findings.md)).
1. **Verb names.** A function's first word is a verb from `tools/lint/verbs.txt`. `get`, `handle`, `process`, `do` and
   `manage` are banned. `is`, `has` and `can` return a bool. There is no bare `xOf`.
   - Exempt: generated code, `New`/`NewT` returning `T`, a method an interface declares, and a zero-argument accessor
     of one field.
   - Only the owner adds a kept name, pinned to its file.
2. **Files.** A file holds what carries its words, in any order, less the package's own. A method carries its
   receiver's. A split is asked for by a name that doesn't fit, never by a count.
3. **Packages.** A package name is one word, and a compound is a missing directory level. A package has a main file
   `<pkg>.go` that holds its doc. There are no `doc.go` files.
4. **Comments say why.** A comment states intent, a decision and its reason, or a constraint the code can't show.
   - Never: what the code does, a restated value or limit, a ticket id or a status ("not built yet").
   - A comment that explains what a name should say means the name is wrong.
   - A bare citation of a locked decision (`C12`, `RFC §9.2`) may stay.
   - Nothing requires a doc comment.
5. **Tests.** Beside the code sit only unit tests of one subject: `outbox_kill_test.go` names `outbox.go`.
   - Behaviour tests live in `core/flows/<flow>/` and `server/flows/<flow>/`, through the public API.
   - Test support lives in `core/harness/`, `server/harness/` and `shared/harness/`. A harness package is named, in
     one word, for the stand-in it plays (`phone`, `stub`), never a product or imported package's name.
   - There are no `<pkg>test` packages.
6. **Services.** Each core API service is served from its own package, named for it (V2-127, V2-129). `shared/` holds
   only what both `core` and `server` import.
7. **Words.** A network is linked; our account is signed in to (V2-137).
8. **No size caps.** The 400/800/80 code caps and the 60-line recipe and `agents.md` caps are gone. A recipe's depth
   goes in its `references/` folder.

**Review.** Structure, names, comments and taste are item S of `review-conformance`. Item S blocks in product code,
tools and tests alike. Every GS ticket is `risk: high`.

**Leave it better.** A change that touches a declaration breaking a rule fixes it in the same change.
