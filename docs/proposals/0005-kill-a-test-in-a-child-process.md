# 0005 · A harness piece kills a test in a child process

**Status.** Accepted 2026-11-04, with changes, by the chief architect. **Author.** core engineer. The changes:
1. `arg` travels as arguments, not in the environment: `os.Args[0] -test.run=<pattern> -- killtest.child <name> <arg>`.
   A process is the child only when `flag.Args()` is exactly the marker, its own `t.Name()` and the arg.
2. The pattern anchors each level of the name, quoted (`^TestX$/^a\.b$`): `^<name>$` matches no subtest.
3. The parent fails unless the child died by SIGKILL, quoting the child's output: only that catches one that never ran.
4. The surface stays minimal: only `os.Args[0]`, Unix only, the one package the `processes` exemption names, in
   `scope.Harness`.
5. It is for a test that dies at a point it chooses: core.sqlite's kill -9 test now, and V2-06's reconcile at start.

## Problem

`core/store/durable_test.go#TestAWriteThatReturnedSurvivesKillMinus9` proves that a write that returned survives
`kill -9`, the core's rule for every durable state. It re-ran its own test binary with `os/exec`; the child wrote and
killed itself, and the parent reopened the file. Proposal 0001's `processes` rule forbids `os/exec` in core/, server/
and shared/, tests included, unless a proposal gives the need its own runner.

An in-process stand-in proves less. Dropping the `*sql.DB` without Close keeps the process's locks, and closing any
other descriptor on the file releases them all (POSIX). A real death tears down memory, descriptors and an open
transaction. Interrupted sends that reconcile at start (§5.6) and the NSE dying while it holds the file (§5.8) need
the same death.

## Proposal

- `shared/killtest`, in `scope.Harness` and the one package the `processes` rule exempts:
  `Killed(t, arg, child)`.
- In the parent, `Killed` re-runs only the calling test and passes `arg`. It waits under `t.Context()` and fails
  unless the child died by SIGKILL.
- In the child, `Killed` calls `child`, then sends itself SIGKILL. It runs nothing but the test binary itself.
- `durable_test.go` moves onto it.

## Cost

About 50 lines plus its own test, one depguard exemption, and a line in the add-test recipe.

## If declined

Delete the test. The kill -9 guarantee then rests on SQLite's WAL documentation, untested here.
