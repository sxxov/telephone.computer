# 0012 · A feature module's tests may write numbers

**Status.** Proposed 2026-11-08. **Author.** chat UX engineer, for the tooling engineer, who owns detekt's rules.
**Ticket.** V2-22 (the Android timeline spike's motion test).

## Problem

`RawNumber` holds every Kotlin file under `**/feature/**`, test sources included. A feature's code takes its numbers
from designsystem's tokens or from the core, but a test's numbers are neither: how many rows a fixture holds, how many
frames a motion test steps, which index it scrolls to. No token or limit owns them, so a feature's tests can write
them only through tricks (rows named `'a'..'z'`, counts derived from unrelated values) that hide the test's intent.
The first feature test, `TimelineTest`, steps 120 frames over 30 rows and meets this at once.

## Proposal

`RawNumber` excludes `**/feature/*/src/test/**` and `**/feature/*/src/androidTest/**` in
`android/lint/detekt/detekt.yml`. A fixture at `feature/sample/src/test/` writes numbers with no mark, and
`tools/kotlinrules_test.go` holds that it is found clean, while `feature/sample/Numbers.kt` keeps every finding.
The other feature rules (colours, dimensions, fonts, motion, platform checks) keep holding tests: a test has no reason
to write those.

## Cost

Two exclude lines and one fixture. A test still asserts no padding, colour or dp value (RFC 9.3), which `add-test`
and review hold, as today.

## Alternatives

- Keep the rule over tests: every feature test hides its counts, which costs every later test.
- Move motion tests out of the feature: the timeline is internal to its module, so the test would need it public.
