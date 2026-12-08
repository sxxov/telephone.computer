# 0039 · An iOS test failure says where it is

**Status.** Decided by the chief architect, 2026-12-08 (V2-429, the maintenance break after GS): parts 1 and 2 to
build; part 3 is the test architect's to rule. The steward pass cards them. **Author.** Chief architect.

## Problem

An iOS failure costs a builder a dig through result bundles more often than a fix:

- A Swift Testing `#expect` message is invisible under `xcodebuild -quiet`: a failing Simulator test prints its name
  alone (V2-305, `mise.toml`'s `test:media:ios`).
- The accessibility audit's report names a finding's element frame and scroll position only for clipped text, so a
  flaky finding took an xcresult walk and the app's log to place on its screenful (V2-172); a finding with no element is
  counted once a page and never placed, which hid its view for a week until a probe wrote the page's accessibility tree
  and a screenshot beside it (V2-200, `docs/scratch/V2-200/probe.patch`, ten lines).
- `test:ios-l3` failed once at a shard and passed twice; its findings went only to a log the recipe tails (V2-227).
- Whether L3 is due on a branch is a `git diff` each builder re-derives (V2-144), and Swift package tests split between
  `check` and on-demand tasks nothing schedules (V2-305: `test:media:ios`, `test:core-binding:ios` outside L6).

## Decision

1. **Heavy prints what failed.** When an `xcodebuild test` it runs fails, heavy prints each failed test's name and
   message from the result bundle (`xcrun xcresulttool`), after xcodebuild's own output.
2. **The audit report places every finding.** For every rule, the iOS audit writes each finding's element frame, its
   screenful and the scroll percent to its shard's report file under `.build/ios-catalogue/audit`, kept on failure; a
   finding with no element writes the page's accessibility tree and a screenshot beside it (V2-200's probe).
3. **For the test architect to rule:** one rule for which tier a Swift package's unit tests run in (check when the
   package changed, else the nightly), and whether `t review-me` says if L3 is due from the last clean L3 base.

## What it costs

Part 1 is a tested Go change to heavy; part 2 a change to `AccessibilityAuditTests.swift` and
`tools/cmd/accessibility`, proven by one L3 run. Part 3 is a ruling.
