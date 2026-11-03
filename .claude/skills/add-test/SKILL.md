---
name: add-test
description: Write a test: a Go unit or server test that fakes time, HTTP, SQLite or OpenAI or proves content does not leak, a codec golden, an analyzer, Kotlin rule or arch test, a Kotlin or Swift unit test, an Android snapshot (L3). Use for every change that needs a test, and first for every bug fix. Replay, iOS snapshot, system and journey tests have no template yet.
---

# Add a test

## Steps
1. A bug fix starts here: write the test (a replay for a protocol bug) and watch it fail.
2. Go in `core/`, `server/` or `shared/` (L1 beside the code, L4 beside the handler; tiers and budgets: RFC §9): a
   table of named cases, with `t.Parallel()` in the test and in each case. Then fake only what the case needs:
   - time: run the case in `synctest.Test`, whose clock starts at 2000-01-01 UTC and moves only when every goroutine
     in it waits; a `time.Sleep` there advances it at once. A fake it calls talks over `net.Pipe`, never a socket;
   - SQLite: a package variable `sqlitetest.New(open)` of the product's opener; `Open(t)` per test, in its bubble;
   - HTTP: hand `httpstub.New(t, exchanges...)` to the code as its client, with bodies from generated types;
   - OpenAI: `httpstub.Cassette(t, "testdata/<name>.json")`, its inputs synthetic (the test's own literals or stamped
     replay fixtures), never a real chat. Record it once with `-record` (paid, owner-authorized), read its diff, and
     commit it once the security engineer has reviewed it, as a T8 recording;
   - a race: start the racers in the bubble, wait on a `sync.WaitGroup`, and assert the one outcome;
   - kill -9: `killtest.Killed(t, path, child)` re-runs the test and kills it after `child`; one death per test;
   - C21: send `logtest.Sentinel` as the content; log to `logtest.New(t)`, made before the server, so it is checked
     again once the server closes. Check each answer with `logtest.Holds`, the log with `logtest.Clean(t, w, line)`.
3. Codec: add `name value` lines to a golden in `tools/codegen/testdata/`; the Go, Swift and Kotlin tests read them.
4. Kotlin: JUnit 5 (JUnit 4 under Robolectric); `runTest`'s dispatcher replaces the code's; flows: Turbine's `test {}`.
5. Swift: Swift Testing's `@Test` and `#expect`. Code that waits takes a `Clock`; its test passes a test clock.
6. Analyzer: `analysistest`, `// want` marks in `testdata/src/<pkg>`; build-excluded files: `tools/driver/marks.go`.
7. Arch test, a rule over the repository's files: a `tools/` package of tests only, each rule with cases that fail.
8. A tool's own test: files by `tools/internal/fixture/fixture.go#Write`, a repository by `fixture.Repo`, a linter's
   fixture by `tools/internal/fixture/lint.go#Lint`, generated code from a go.work testdata (`tools/analyzers/content`).
9. A helper that fakes time, HTTP, a database or the LLM, or that a second package's tests need, goes in a harness
   package (`tools/internal/scope/scope.go#Harness`); a store's in `<store>/<store>test`. Only tests import one; its
   own test uses `logtest.T`. Setup that one package's tests share stays beside them, takes no `testing.TB` and
   returns an error, so `mise run audit` counts no helper.

## Not built yet
- L2 replay (V2-27); iOS L3 snapshots and accessibility audits (V2-24); L5 system tests (V4-09); L6 journeys (V3-09).

## Reference
- `shared/testsamples/sample_test.go#TestSampleL1AStaleStateIsAskedForAgain`: L1, the clock and the strict stub.
- `shared/testsamples/sample_test.go#TestSampleL4RacingUploadsOfOneWindowAskTheModelOnce`: L4, racing uploads, C21.
- The harness: `shared/sqlitetest/sqlitetest.go#Template` (over `store.OpenControl`), `shared/logtest/logtest.go#Clean`
  (and `Holds`), `shared/httpstub/httpstub.go#Cassette`; `shared/migrate/migrate_test.go#TestUp` on SQLite.
- `android/core-client/src/test/kotlin/computer/telephone/coreclient/WireTest.kt#observedChangesApplyInOrder` (JUnit 5,
  Turbine) and `ios/Packages/CoreClient/Tests/CoreClientTests/WireTests.swift#sendDecodesTheCoresAnswer` (Swift Testing)
  decode `tools/codegen/testdata/wire.txt`, which `tools/codegen/dispatch_test.go#wireHex` encodes: the one codec test.
- `tools/analyzers/nosleep/nosleep_test.go#TestNoSleep`; with build-excluded files,
  `tools/analyzers/newmc/newmc_test.go#TestFixtures`. `tools/storecheck`: the arch test.
- Kotlin rules: `android/lint/findings` and `tools/kotlinrules_test.go#TestKotlinRulesFindTheMarks`. Android L3:
  `android/build-logic/src/main/kotlin/FeatureConvention.kt`, Roborazzi under Robolectric; `mise run test:android-l3`.

## Done when
- The test fails without the change and passes with it, and `mise run check` passes within 30 s.
- Kotlin: `mise run test:core-client:android`, a rule `mise run check:android`. Swift: `mise run test:core-client:ios`.

## Anti-patterns
- A retry, or a longer timeout, for a flaky test: fix it or delete it within a day.
- Reading source or `docs/`: read the package's own `testdata/<file>`, or call the code.
- A hand-written protocol payload: a recorded cassette or replay, or bytes from generated types.
- Pinning an internal shape (a private struct, a call order, a dp value): assert behaviour at the seam.
- A review or task id in a test's name: name the behaviour.
