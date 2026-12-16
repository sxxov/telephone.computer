# 0055 · A check reuses a pass of the same inputs, and the slow checks run less

**Status.** Proposed by the custodian at the owner's request (2026-12-16: "optimise the long-running commands that
agents have been repeatedly running ... how the agents can be more efficient, how to optimise down the code & make it
faster, mayhap even a shared server that accepts jobs/queues"). Phase 0 is in force from this commit; phases 1 to 3 go
to the tooling engineer, under the `engineering` outcome ("a cold check stays within budget"). **Author.** Custodian.

## Problem
Measured over the 7 days to 2026-12-16 from every Claude Code transcript on this Mac (both accounts; runs that spanned
a sleep left out), and from 142 saved check logs (`docs/scratch/evidence/**/check-*.txt`):

| Command | Runs | Median | p90 | Hours a week |
| --- | --- | --- | --- | --- |
| `mise run check` | 475 | 79 s | 268 s | 17.1 |
| `mise run test:ios-l3` | 16 | 30 min | 37 min | 6.6 |
| `mise run gate` | 25 | 5.3 min | 8.5 min | 2.2 |
| `xcodebuild` by hand | 41 | 94 s | 382 s | 1.6 |

- **The check runs about 70 times a day, and most of it reruns unchanged work.** 21% of checks ran with no edit,
  commit or history rewrite since the session's previous check. A ticket's close, one plan file, costs a full check
  (150 to 1,000 s this week). A builder that rewrites ten commits checks each one in a fresh checkout, and most of
  those commits share every input of the slow tasks.
- **Four simulator and Gradle tasks are the critical path.** Medians: `check:design-system-ios` 43 s,
  `check:features-ios` 33 s, `check:media-ios` 27 s, `check:android` 28 s (p90s 61 to 111 s). They run on every check,
  including a Go-only or plan-only commit. Each iOS task builds into its own derived-data folder in its own worktree, so
  a new worktree compiles DesignSystem twice from cold (maxima 346 s and 456 s).
- **22% of checks fail, and most failures are cheap rules.** Of the failures whose output survives, 28 of 34 were
  static (analyzers, golangci-lint, ktlint, SwiftLint, swift-format, fmt, tidy, audit, binaries), and only 6 a
  simulator, Gradle or test task. mise runs eight tasks at a time and stops scheduling at the first failure, in no
  chosen order, so a failing commit often pays for a simulator run first.
- **iOS L3 takes half an hour, and nothing narrows it.** Builders run the full catalogue to judge one screen, and the
  custodian's briefs asked for two full runs in a row to show determinism.
- **The host is the shared bottleneck.** The same check runs at median 73 s, p90 171 s and maximum 1,385 s. That spread
  is contention: 15-minute load averages of 78 to 280 on 12 cores, swap at 21 of 21.5 GB, and 3 to 9 GB of free disk,
  under heavy's floor. Every unneeded simulator run slows every other builder's check.

## Proposal
### Phase 0, in force now: how agents run checks (agents.md "Every change", briefs)
- After a failing check, run the failing `check:<task>` alone until it passes, then the full check once. Never rerun
  the full check with nothing changed since it last ran.
- iOS L3 while iterating runs only the boards and screens a change touches (`-only-testing`), and the full catalogue
  once at the branch's head. Determinism is shown by running the changed images twice, not the whole catalogue.

### Phase 1: a shared store of passes (tooling engineer)
- Each `check:*` task declares its inputs in `mise.toml` as globs (mise's `sources`), conservatively: an iOS task
  names `ios/`, `schema/`, the generators and `mise.toml`; a Go task names `go.work`'s modules.
- A new `tools/cmd/reuse` wraps a task. The key is a SHA-256 over the task's name and run line, the toolchain versions
  it reads (Go, Xcode, the JDK), and the bytes of every file its globs match, tracked or not, ignored files left out.
  - A key with a recorded pass prints "reused the pass of <key> from <time>" and exits 0.
  - Otherwise it runs the task and records a pass only.
  - Passes live in one machine-wide folder (`~/Library/Caches/telephone/passes/`), so every worktree shares them,
    and two runs of one key take an flock, so the second waits for the first's answer instead of running again.
    That is the job server's one useful property, joining identical runs, without a server.
- **The gate never reuses** (it runs `check` with reuse off), and the nightly neither. A wrong input list can then cost
  a builder a late failure, never a broken main.
- A tool test holds each task's inputs to what it reads. For Go tasks it compares the globs with `go list -deps`. For
  Xcode and Gradle tasks it names the package and module folders they build.
- Expected: a plan-only commit checks in seconds; a Go-only commit skips the four simulator and Gradle tasks
  (about 130 s of the critical path and all of their host load); the 21% of unchanged reruns become reuses.
- As built, a Go-only commit skips the three iOS tasks wherever it lands, but `check:android` only when it lands
  outside `core/`, `shared/` and `third_party/`: Android Lint and the app's unit tests read the bound core, so the
  bind's sources are `check:android`'s inputs. A commit in `server/`, `tools/` or `evals/` skips all four.
- As built, the store is `passes/` in the repository's shared git folder, beside heavy's slots, rather than
  `~/Library/Caches`: every worktree shares it, and the keys mean something only to this repository.

### Phase 1, with it: cheap rules first
`check` runs the static tasks first and starts the simulator, Gradle and Go test tasks only once those pass. A failing
commit then answers in about 30 s and starts no simulator. A passing commit pays about the static tasks' 20 s more
than today, and phase 1's reuse more than repays that.

### Phase 2: one iOS build a check (tooling engineer with the iOS engineer)
- One `xcodebuild test` runs DesignSystem's, Features' and Media's tests through one test plan, into one derived-data
  folder, instead of three builds, three folders and three Simulator launches.
- Xcode 27's compilation caching (`COMPILATION_CACHE_ENABLE_CACHING`, its content-addressed store in one machine-wide
  folder) lets a new worktree reuse another's compiled modules instead of building cold.
- Measure each change cold and warm in a fresh worktree on a quiet host, and keep only what wins.
- As built, `check:packages-ios` runs one `xcodebuild test` over `ios/package-tests.yml`'s scheme, and each package is
  a part with a pass of its own (`tools/cmd/reuse -part`): a check adds `-only-testing` for the parts that missed. On a
  quiet host, a check missing on all three took 13 s and now 10 s, with one Simulator launch instead of three, and a
  fresh worktree's first run 34 s and now 16 s. Missing on one costs a little more: 4.5 s against 4.9 s warm, and 11 s
  against 14 s in a fresh worktree, since `-only-testing` chooses the tests, not what the scheme builds.
- As built, compilation caching is off, because no setting we could pass bounds its store. With prefix mapping it works across
  worktrees: a fresh worktree's build hit on all 286 compiles another worktree had stored, its run fell from 17 to 20 s
  to 12 to 14 s, filling the store cost nothing, and its tests passed with the other worktree's derived data deleted.
  But one configuration's store is 220 MB and grows with every edit, on a disk with 7 GB free and heavy's floor at 3 GB.
  Through `xcodebuild`, Xcode 27.3 reads no limit: `COMPILATION_CACHE_LIMIT_SIZE` (1G, 1M, a byte count, even
  "bogus") and `COMPILATION_CACHE_LIMIT_PERCENT` changed nothing, and no store rotated after a build that wrote to it.
  Xcode also names a user default, `CompilationCachingDiskSizeLimit`, not yet tried. It waits for a bound: that
  default, a later Xcode honouring the limit, or a reclaim that can never remove a store a running build reads.

### Phase 3: iOS L3 by what changed (app-test engineer), after `t3/057e5ec2` merges
That branch rewrote the audit's paging, so this phase starts after it merges.
- Read per-test times from an `.xcresult` to find where the half hour goes: building, snapshots or the accessibility
  audit.
- `test:ios-l3 -- -changed` maps a diff to its boards and screens and runs only those, snapshots and audit both. The
  full run stays for the nightly and the branch's head.

## Not proposed: a job server
`heavy` already is the machine's queue: three slots, a disk floor, and every simulator and Gradle job waiting its turn.
A server would add three things: joining identical runs, priorities, and warm simulators.
- Joining is phase 1's flock on a key.
- Priority matters only with more than four waiting jobs, which the builder cap of one to four now bounds.
- Warm simulators and a Gradle daemon would hold memory on a host whose swap is full.
Revisit after phases 1 and 2, if the measured waits for a heavy slot still exceed the work done in it.

## Cost
- **Phase 1:** about 400 to 600 lines in `tools/`, with tests, and an input list for each of 25 tasks.
- **Phase 2:** a test plan and build settings.
- **Phase 3:** a diff-to-preview map in the catalogue's test runner.
- **The risk** is an input list that misses a file, giving a stale pass in a builder's loop. The gate's full run and
  the inputs test bound that.

## Considered
- **mise's own `sources` and `outputs` skipping:** refused. It compares modification times in one checkout, so a fresh
  worktree reruns everything, and `git checkout` makes times lie.
  A task with `sources` and no `outputs` gets this skipping by default, so each check task sets `outputs = []`.
- **mise's experimental artifact cache (a task's `cache` table, `--task-cache`):** refused. It is experimental, needs
  `experimental = true`, and with it enabled a probe still skipped by modification times; it joins no identical runs,
  and the gate would need it switched off as well as `--force`.
- **Running the check only at a branch's head:** refused. AGENTS.md holds every commit to the check because the gate
  cherry-picks each one. Reuse makes the per-commit check cheap instead.
- **More heavy slots:** refused. Memory, not cores, is the limit (`tools/internal/lock/slots.go`).
- **Bazel or another build system:** refused. Too large a change for this payoff.
