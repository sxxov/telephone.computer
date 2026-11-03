---
name: add-test
description: Write a test of any kind: a Go unit or server test that fakes time, HTTP, SQLite or OpenAI or proves content does not leak, a codec golden, an analyzer or arch test, a Kotlin or Swift test. Use for every change that needs a test, and first for every bug fix.
---

# Add a test

Test the seam that breaks, with real data, in the one template for its kind. Tiers and budgets: RFC §9.

## Steps
1. A bug fix starts here: write the test (a replay for a protocol bug) and watch it fail.
2. Go in `core/`, `server/` or `shared/` (L1 beside the code, L4 beside the handler): a table of named cases, with
   `t.Parallel()` in the test and in each case. Then fake only what the case needs:
   - time: run the case in `synctest.Test`, whose clock starts at 2000-01-01 UTC and moves only when every goroutine
     in it waits; a `time.Sleep` there advances it at once;
   - SQLite: `sqlitetest.New(open)` in a package variable, over the product's opener; then `Open(t)` per test;
   - HTTP: hand `httpstub.New(t, exchanges...)` to the code as its client, with bodies from generated types;
   - OpenAI: `httpstub.Cassette(t, "testdata/<name>.json")`. Record it once with `-record` (paid, owner-authorized),
     read the cassette's diff, and commit it;
   - a race: start the racers in the bubble, wait on a `sync.WaitGroup`, and assert the one outcome;
   - a server boundary (C21): send `logtest.Sentinel` as the content, capture the `ErrorLog` or `slog` output in a
     `logtest.Writer`, and assert the sentinel reaches neither the response nor the log.
3. Codec: add `name value` lines to a golden in `tools/codegen/testdata/`. The Go test checks the encoding; the Swift
   and Kotlin tests decode the same lines.
4. Kotlin: JUnit 5 with `runTest`; a flow under Turbine's `test {}`, awaiting each item and the completion.
5. Swift: Swift Testing's `@Test` and `#expect`.
6. Analyzer: `analysistest` with `// want` marks in its `testdata/src/<package>`. For files the build leaves out,
   read their marks with `tools/driver/marks.go#ReadMarks`: analysistest reads those only for its own analyzers.
7. Arch test, a rule over the repository's files: a package under `tools/` holding only tests, each rule with table
   cases that prove it fails.
8. A tool's test that needs a file tree writes it with `tools/internal/fixture/fixture.go#Write` into `t.TempDir()`.
9. A helper two tests share goes in a harness package (`tools/internal/scope/scope.go#Harness`), not beside them.

## Reference
- `shared/testsamples/sample_test.go#TestSampleL1AStaleStateIsAskedForAgain`: L1, the clock and the strict stub.
- `shared/testsamples/sample_test.go#TestSampleL4RacingUploadsOfOneWindowAskTheModelOnce`: L4, a handler in process
  with the stub as its model, its uploads racing, the sentinel in neither answer nor log.
- `shared/migrate/migrate_test.go#TestUp`: a product table test on SQLite.
- The harness: `shared/sqlitetest/sqlitetest.go#Template` (`Empty` without an opener), `shared/httpstub/httpstub.go#New`,
  `shared/httpstub/httpstub.go#Cassette`, `shared/logtest/logtest.go#Writer` (with `Seen` to wait for a phrase).
- `tools/codegen/dispatch_test.go#wireHex` over `tools/codegen/testdata/wire.txt`, which
  `android/core-client/src/test/kotlin/WireTest.kt` and `ios/Packages/CoreClient/Tests/CoreClientTests/WireTests.swift`
  decode: the one way to test the codec.
- `android/core-client/src/test/kotlin/WireTest.kt#observedChangesApplyInOrder`: JUnit 5, `runTest`, Turbine.
- `ios/Packages/CoreClient/Tests/CoreClientTests/WireTests.swift#sendDecodesTheCoresAnswer`: Swift Testing.
- `tools/analyzers/nosleep/nosleep_test.go#TestNoSleep`; with build-excluded files,
  `tools/analyzers/newmc/newmc_test.go#TestFixtures`. `tools/storecheck`: the arch test.

## Done when
- The test fails without the change and passes with it.
- `mise run check` passes within 30 s, and `mise run audit` counts no new helper.
- Kotlin: `mise run test:core-client:android`. Swift: `mise run test:core-client:ios`.

## Anti-patterns
- A sleep: run the case in `synctest.Test`, or wait on a channel or a condition.
- A retry, or a longer timeout, for a flaky test: fix it or delete it within a day.
- Reading source or `docs/`: read the package's own `testdata/<file>`, or call the code.
- A hand-written protocol payload: a recorded cassette or replay, or bytes from generated types.
- Pinning an internal shape (a private struct, a call order, a dp value): assert behaviour at the seam.
- A review or task id in a test's name: name the behaviour.
