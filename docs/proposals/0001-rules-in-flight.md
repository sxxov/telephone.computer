# 0001: The lint and audit rules in flight

The tooling engineer proposes these; the chief architect accepts, amends or declines each. Per rule: what it forbids,
why, its escape, the verdict.

## tooling/v1-25
1. **depguard `commands`.** Forbids `os/exec` and `x/sys/execabs`, tests included, outside `tools/internal/command`,
   which strips git's repository variables and keeps stderr (a test's `git init` under `rebase --exec` once made a
   worktree bare). Product code starts no process, by intent: the core runs in a phone sandbox, shared is both sides'
   library, and the server keeps content in memory and parses no media (§2.1 T5, §7.4). Escape: none; a server need
   comes by proposal with its own runner. Verdict: accept, saying so: split into `commands` (tools/) and `processes`
   (core/, server/, shared/), each with its reason, and forbidigo adds `os.StartProcess` and `syscall.Exec`/`ForkExec`.
2. **content analyzer.** In hand-written server/ and shared/ code, forbids any use (read, set, literal) of an API
   message's content field or getter; anywhere in the product, forbids passing one, or a message holding one, to fmt,
   log, slog, errors, Sentry, panic or print, and calling such a message's String(). Content is the predicate codegen
   shares (`tools/internal/privacy`): declares CONTENT, or is string or bytes and declares nothing. Why: content reaches
   the server only as `shared/sensitive` values and never a log (C21); String() prints every field. Escape: generated
   code, tests, and the core's own requests. Verdict: accept.
3. **layers, serving.** In the product, tests included, forbids a generated `…connect` package's `New…Handler` and
   `connect.WithCodec` outside generated files of a `…server` package, and connect's own `New…Handler` outside the
   generated `…connect` packages. Why: the generated codecs quote nothing and handlers get content as sensitive types;
   a direct mount skips both, and an added codec reopened the leak in the security probe. Escape: tools/. Verdict:
   accept.
## V1-07 (test harness)
4. **nosleep** now allows `time.Sleep` and a bare timer receive inside the literal passed to `synctest.Test`. Why: its
   clock is fake, so a sleep advances it once every goroutine blocks, guessing nothing. Escape: that literal only; a
   named helper is still reported. Verdict: accept.
5. **validateonce** now exempts `scope.Harness` (shared/sqlitetest, httpstub, logtest), which decode their own
   cassettes and fixtures: a decoding boundary §8.3 lacks. Verdict: accept if the exemption covers JSON decoding only
   (protovalidate stays reported), a depguard list keeps the harness out of non-test files outside it, so no input
   routes through it, and §8.3 or the decision log gains the row "fixture files → harness, tests only".
6. **helpers audit** counts, against the shrink-only baseline, product-test functions that call Helper and now non-test
   product files that import testing; the harness and generated files are exempt. Why: tests fake the world one way,
   the harness's, and testing in a non-test file ships a helper. Escape: the harness; tools are not counted, so
   `fixture.Repo` stays in tools/internal. Verdict: accept.
## V1-22 (core binding)
7. **mappers audit** no longer counts a method as a hand mapper when its receiver implements an interface of an
   imported generated package that declares it, such as a generated service or a `…Server`. It fixes a false positive
   and loosens nothing: the schema gave that method its request and response, and a look-alike method on a type that
   does not implement the whole interface still counts. Verdict: accept.
