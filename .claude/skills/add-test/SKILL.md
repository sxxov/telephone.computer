---
name: add-test
description: Write a test of product code, named for the behaviour and placed by proposal 0029: a Go unit or server test that fakes time, HTTP, SQLite or OpenAI or proves content does not leak, a golden the apps read, a Kotlin or Swift unit test. Use for every change that needs a test, and first for every bug fix. A snapshot of a component or screen (L3): the `add-snapshot-test` recipe. A test of our tooling (an analyzer, a Kotlin rule, an arch test, a tool's own): the `add-tool-test` recipe. An accessibility audit: the `add-snapshot-test` recipe. Replay (V2-27), system (V4-09) and journey (V3-09) tests have no template yet.
---

# Add a test

## Steps
1. A bug fix starts here: write the test (a replay for a protocol bug) and watch it fail.
2. Go in `core/`, `server/` or `shared/`. L1 sits beside the one file it tests (`core/bridge/outbox_kill_test.go`
   tests `core/bridge/outbox.go`); a kill, bench or race test adds its kind to the stem, as that one does, and a
   package's tests read its internals from inside it, never through an export file. A test that crosses product packages,
   drives a flow or replays a recording is a behaviour test, in a test-only package named for the user-visible flow.
   It calls only the public API, and imports beyond it and the harness only what the API takes or answers: the
   network `core.New` is given, read and driven as the network itself does; a recording's reader; an error a
   refusal is compared to. `core/flows/<flow>/` runs over `core.New`'s `Services` (`core/flows/linking`).
   `server/flows/<flow>/` runs over the server `server.Run` boots, called through its Connect clients
   (`server/flows/restore`, booted by `server/harness/host`). Tiers and budgets: RFC §9. Run one by hand with
   `mise exec -- go test ./<pkg>`, whose GOFLAGS carry `-tags=sqlite_fts5`: a bare `go test` of a package that opens
   core.sqlite fails its migration with "no such module: fts5". Write a table of named cases, with `t.Parallel()` in
   the test and in each case. Then fake only what the case needs:
   - time: run the case in `synctest.Test`, whose clock starts at 2000-01-01 UTC and moves only when every goroutine
     in it waits; a `time.Sleep` there advances it at once. A fake it calls talks over `net.Pipe`, never a socket. A
     package whose tests sign or parse a JWT runs every test in a bubble: Go's `WaitGroup.Wait` crashes outside one on
     a group a bubble made, and go-jose's encoder cache makes one (`server/push/apns/apns_test.go`). A rule on age
     takes its times from the bubble's clock, never a replay's recorded dates
     (`core/networks/whatsapp/history_test.go#TestAnOldWhatsAppChatKeepsItsUnreadCountAtPairing`);
   - SQLite: a package variable `templates.New(open)` of the product's opener; `Open(t)` per test, in its bubble.
     bridgev2's own file is `core/harness/network/database.go#Database`, opened as the app opens it, foreign keys on:
     a chat a case makes names its members, the user too, whose rows bridgev2's reactions reference;
   - HTTP: hand `stub.New(t, exchanges...)` to the code as its client, with bodies from generated types, or
     `Expect` for a body that differs on every send. A server in the bubble runs on `httptest.NewTestServer`;
   - OpenAI: `stub.ReplayCassette(t, "testdata/<name>.json")` on synthetic inputs, never a real chat, recorded once with
     `-record` (paid, owner-authorized) and committed with the security engineer's dated stamp for its exact bytes
     (T8). An answer the case picks wraps its text in a recorded envelope; a bare status or header is HTTP's, so a
     case may write it;
   - a race: start the racers in the bubble, wait on a `sync.WaitGroup`, and assert the one outcome. An interleaving
     the bubble cannot force is closed by construction, and the commit body shows it failing with its window widened;
   - kill -9: `killer.Crash(t, path, child)` re-runs the test and kills it after `child`; one death per test. Make
     its folders with `shared/harness/killer/killer.go#MakeParentDir`, never `t.TempDir()`, whose copy in the killed
     child no cleanup removes;
   - a bench: seed the content its path reads or deletes, at the size its budget names: an erase over empty rows
     measures nothing (`core/store/store_bench_test.go#BenchmarkADeleteForEveryone` seeds what it deletes);
   - C21: send `sink.Sentinel` as the content; log to `sink.New(t)`, made before the server, so it is checked
     again once the server closes. Check each answer with `sink.FindSentinel`, the log with `sink.Clean(t, w, line)`.
     Wait for any other line with `sink.Await(t, w, line)`, never a bare `<-w.Watch(line)`: a line that never comes
     then fails the test, naming it, where the `-timeout` alarm would hang the package and name none.
3. Go output the apps consume: a Go test writes it to `tools/cmd/codegen/testdata/<name>.txt` with `-update` (a case per
   line, its values in `EncodeHex`) and fails on drift; the apps' tests apply each case with their own code, never a Go
   copy of it. A vector only the apps check gets `name value` lines added by hand
   (`tools/cmd/codegen/testdata/deeplinks.txt`).
   A generator's output is no golden: `mise run gen` writes its fixture's, and `mise run check:gen` holds it.
4. Kotlin: JUnit 5 (4 under Robolectric); code `delay`s on a given dispatcher, `runTest`'s in tests; flows: Turbine.
5. Swift: Swift Testing's `@Test` and `#expect`. Code that waits takes a `Clock`; its test passes a test clock.
   Use XCTest for pure audit logic beside its source in the CatalogueAudit UI-test bundle.
6. A helper that fakes time, HTTP, a database or the LLM, or that a second package's tests need, goes in a package
   of its side's harness tree, `core/harness/`, `server/harness/` or `shared/harness/` for both
   (`tools/internal/scope/scope.go#Harness`), named in one word for the stand-in it plays, never a product or imported
   package's name nor `<pkg>test` (proposal 0029). Only tests import one; its own test uses `sink.T`. Setup that
   one package's tests share stays beside them; it may take the test's `*testing.T` and fail it, but never calls
   `t.Helper()`, which marks a harness helper, so `mise run audit` counts none; nor does a closure in a test, such as
   a table's step.
7. The audit reads tests too. Its literals rule takes a number of 64 or more that equals a shared or generated bound
   for that bound: use the bound's constant where the number is the bound, and name it where it is not
   (`const pageChats, grownChats = 500, 1200`).

## Reference
- `core/sync/state_test.go#TestANewStateForgetsWhatItNoLongerAssigns`: L1, a table of cases, the clock and the strict
  stub.
- Flows: `core/flows/linking/linking_test.go#TestTheCoreLinksWhatsAppByPairingCodeThroughTheGenericSteps` over
  `Services` and the fake phone; `server/flows/restore/restore_test.go#TestRemovedAccessStaysRemovedWhenTheHostIsLost`
  over the booted server and its Connect clients.
- `server/chats/chats_race_test.go#TestRacingWindowsOfOneChat`: L4, racing uploads. C21:
  `server/chats/chats_test.go#TestASpendLimitKeepsTheWindow`.
- Code that drives bridgev2, at L1: bridgev2's own Bridge in a test, `core/harness/network/network.go#Start`. A flag
  no network's connector emits yet is sent as bridgev2's event content, parsed and raw:
  `core/bridge/intent_test.go#TestAMessageRedactionLeavesWhatItsContentCallsFor`.
- A typed refusal, its detail read as a client decodes it:
  `server/flows/signin/signin_test.go#TestOnlyALostSessionAnswersSignedOut` (`shared/refusal/refusal.go#FindSignedOut`).
- The harness: `shared/harness/templates/templates.go#Template` (over `store.OpenControl`),
  `shared/harness/sink/sink.go#Clean` (and `FindSentinel`), `shared/harness/stub/stub.go#ReplayCassette` (and `Expect`),
  `core/harness/golden/golden.go#Check` (and `EncodeHex`), `server/harness/disk` and `server/harness/endpoint`;
  `shared/database/migrate_test.go#TestMigrate` on SQLite.
- A handler's L4 test: `server/harness/endpoint/endpoint.go#Admit`, `server/harness/handler`,
  `server/harness/bucket`.
- `android/core-client/src/test/kotlin/computer/telephone/core/client/WireTest.kt#observedChangesApplyInOrder` (JUnit 5,
  Turbine) and `ios/Packages/CoreClient/Tests/CoreClientTests/WireTests.swift#sendDecodesTheCoresAnswer` (Swift Testing)
  read what `tools/cmd/codegen/dispatch_test.go#TestWireBytesTheAppsDecode` and
  `core/store/diff_test.go#TestTheGoldenHoldsEachDiffTheAppsApply` write.
- `ios/Packages/DesignSystem/Catalogue/Audit/PagingTests.swift#PagingTests`: pure logic in the catalogue audit bundle.

## Done when
- The test fails without the change and passes with it, and `mise run check` (client tests too) passes within 30 s.

## Anti-patterns
- A retry, or a longer timeout, for a flaky test: fix it or delete it within a day.
- Waiting for a line only one outcome of a race logs: a call its client's deadline ends goes on in the server, so
  after the test's next step it may end either way. Wait for a line every outcome writes.
- Reading source or `docs/`: read the package's own `testdata/<file>`, or call the code.
- A hand-written protocol payload: a recorded cassette or replay, or bytes from generated types.
- Pinning an internal shape (a private struct, a call order, a dp value): assert behaviour at the seam.
- A test hook in product code, or an interface added only so a test can fake our own code: fake at a harness boundary.
- A review or task id in a test's name: name the behaviour.
