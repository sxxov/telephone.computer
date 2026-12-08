# 0038 · A loaded host fails a check as the host, not as the branch

**Status.** Decided by the chief architect, 2026-12-08 (V2-429, the maintenance break after GS): parts 1 and 2 to
build; part 3 waits on its measurement. The steward pass cards them for the tooling engineer. **Author.** Chief
architect.

## Problem

Builders reported, through GS, red checks and gates that were the host's and not their branch's:

- The iPhone 17 Simulator every iOS task names (`mise.toml`'s `ios_simulator`) vanished for a while, and every
  `check:design-system-ios` failed with "Unable to find a device" until a builder recreated it by hand
  (V2-276, V2-251; `docs/scratch/dispatch/gates/V2-251-d1.log:128`).
- `tools/cmd/heavy`'s three slots let three `xcodebuild test` runs, across worktrees, share that one Simulator; a launch
  beside another run dies with Mach error -308 or "signal term before establishing connection" (V2-329, V3-01).
  `test:ios-l3` already clones a Simulator per shard; nothing else does.
- A gate that ran out of disk mid-run failed twenty unrelated steps on ENOSPC and named the disk nowhere first
  (V2-240, `gates/V2-240-d1.log:2249`); a check at 100% disk reported one build error per package (V2-334). Heavy reads
  the floor only when a job takes its slot, and the gate's steps run in the slot it already holds.
- Swap sat at 18.5 to 18.9 of 19.5 GB with 152 MB of free memory while six packages timed out in one check (V2-275).

The 2-minute stop that read load as a hang is already 10 minutes ("Go tests stop a hung package after 10 minutes, not
2", this break).

## Decision

1. **Each heavy slot tests on a Simulator of its own.** Heavy gives the job it runs the name of its slot's Simulator
   (`iPhone 17 slot <n>`), cloned from the runtime's iPhone 17 when missing, and the iOS tasks name that device instead
   of the shared one. Two runs never share a device, and a deleted device is made again, not a red check. Tested as
   heavy is: a fake `simctl` runner (`tools/internal/fixture/runner.go#FakeRunner`).
2. **The gate names the disk first.** The gate refuses to start under `lock.SlotsFloor`, saying so in one line, and
   when a run ends red its first line gives the free disk at its start and its end, so a red gate on disk reads as
   disk. `mise run check` does the same through heavy's floor.
3. **A memory floor waits on a number.** Before heavy waits on memory, measure `kern.memorystatus_level` and swap
   beside a week of gates' check:test times with the 10-minute stop. A floor lands only if timeouts recur, at the level
   the measurement shows; a floor sized by guess would hold every job on a host whose swap never shrinks.

## What it costs

Part 1 is a change to heavy and the iOS tasks' destination, and a clone per slot (three devices, about 1 GiB each).
Part 2 is a few lines in the gate. Part 3 is a measurement only.
