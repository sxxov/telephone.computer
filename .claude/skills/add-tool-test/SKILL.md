---
name: add-tool-test
description: Write a test of our tooling: a Go analyzer, a Kotlin rule, an arch test over the repository's files, or a tool's own test (the audit, the recipes check, a generator's staleness). Use when a change to tools/ or to a lint rule needs a test. A test of product code: the `add-test` recipe.
---

# Test our tooling

## Steps
1. A bug fix or a new rule starts here: mark what the test must find, and watch it fail.
2. A new rule: run it over the repository and fix every finding it reports in the branch that adds it. A finding fails
   the check (`tools/internal/rules/check.go#Check.Run`); no list keeps an old one to pass later.
3. Analyzer: `analysistest`, `// want` marks in `testdata/src/<pkg>`; build-excluded files:
   `tools/internal/driver/marks.go`, whose line holds a mark for each finding there: `// want "a" // want "b"`. A run
   that must fail: `analysistest.Run` with a recording `analysistest.Testing` (`shared/harness/sink#T`), over a second
   root (`testdata/<case>/src`), asserting the error it records. Some fixtures are unformatted on purpose (a
   suppression or a bypass the rule must find), so format only the files you wrote: `gofmt -w tools` rewrites them.
4. A test that hands go list a folder of its testdata (`analysistest.Run`,
   `tools/internal/workspace/package.go#ListPackages`, `tools/internal/driver/driver.go#Run`): name the folder through
   `tools/internal/fixture/listed.go#PrepareListed`, which `tools/lint/listed` enforces.
5. Arch test, a rule over the repository's files: a `tools/` package of tests only, each rule with cases that fail.
6. A tool's own test: files by `tools/internal/fixture/fixture.go#Write`, a repository by `fixture.Repo`, a linter's
   fixture by `tools/internal/fixture/lint.go#Lint`, generated code from a go.work testdata (`tools/lint/content`).
   A file outside `tools/` by `tools/internal/fixture/outside.go#FindOutside`; only the gate rechecks a folder it walks.
   Packages it loads through go/packages: call `packages.Load` in its test files, where
   `tools/cmd/uncached/uncached.go#ListLoading` finds the test for `mise run check:test-loaded` to rerun uncached.
   A command it can't run, such as a remote `fly deploy`: the tool takes a `tools/internal/command/command.go#Runner`,
   and the test gives it `tools/internal/fixture/runner.go#FakeRunner`, which records each command and runs none.
   A tool that parses a command's output: wrap that FakeRunner in a func that, once a command is recorded, writes its
   answer to `spec.Stdout`: the real tool's, run offline, as `tools/cmd/drill/build_test.go#showCommands` does, or else
   a canned one, as `tools/cmd/drill/crash_test.go#fakeStopped` does.

## Reference
- `tools/lint/sleep/sleep_test.go#TestNoSleep`; with build-excluded files,
  `tools/lint/tap/tap_test.go#TestTap`. `tools/lint/migrations`: the arch test.
- `tools/lint/logging/core_test.go#TestTheCoreRuleFailsWhenSharedLoggingHasNoErr`: a run that must fail.
- Kotlin rules: `android/lint/findings` and `tools/lint/kotlin/kotlin_test.go#TestKotlinRulesFindTheMarks`.
- `tools/cmd/drill/build_test.go#TestADrillRehearsesHEADsCommitThroughout`: a tool's own test against the real tool,
  flyctl at its pin, run offline; the remote commands go to `fixture.FakeRunner`.

## Done when
- The test fails without the change and passes with it, and `mise run check` passes within 30 s.
- A new rule: `mise run check` passes with it switched on, every finding it reports fixed in the same branch.
- A Kotlin rule: `mise run check:android`.

## Anti-patterns
- A list of what a new rule finds today, to pass it until later: fix each finding in the branch. A fix too large for
  one branch splits the rule, or narrows it by proposal; a deliberate exception is the owner's keep in `lint.yml`.
- A test of a test runner, a shell script, a deploy wizard or a linter's built-in rule (RFC §9.4): test what we wrote.
- A runner of ours in `tools/` (`tools/cmd/uncached`) is a tool: test what it selects and the commands it builds,
  through `fixture.FakeRunner`, never by running the tests it runs.
