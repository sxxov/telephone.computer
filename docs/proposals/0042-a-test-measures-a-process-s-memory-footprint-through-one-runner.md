# 0042 · A test measures a process's memory footprint through one runner

**Status.** Decided in-session by the core engineer under AGENTS.md's rule 2 (the runner is under 100 lines and changes
one lint file list); the chief architect may revert it. **Author.** Core engineer (V2-327).

## Problem

iOS kills a notification extension on its physical footprint: the Go runtime, stacks, SQLite's cache, the binary's
pages and the live heap. A Go test cannot read that of its own process, and `budget.MeasureHeap` reads cumulative
allocations, which is neither. `/usr/bin/time -l` prints it (`peak memory footprint`) for a process it starts, so the
test must start its own binary as a child. `.golangci.yml`'s `processes` rule refuses `os/exec` in every file outside
`tools/` but two runners, each added by proposal.

## Decision

`core/harness/footprint` is the third runner. `Run` re-runs the calling test binary, filtered to one child test, under
`/usr/bin/time -l` with the arguments and the `GOMEMLIMIT` the caller names, and returns the peak footprint; it skips
the test off macOS. `ListHeapOwners` lists a heap profile with `go tool pprof`. The child's environment is `GOMEMLIMIT`
alone, so no code reads the environment (the `boundary` analyzer). The `processes` rule's file list gains
`core/harness/footprint/*.go` and nothing else. Like the killer, it starts only the test's own binary, plus `go tool
pprof`, and never anything a test names by a string it reads.

## What it costs

One package and one line in `.golangci.yml`. The first user is `core/flows/notify/memory_test.go`; the extension's
later memory tests (a doorbell Wake, a photo fetch) call the same two functions.
