# 0014 · A recording enters at core/replay, a boundary row of its own

**Status.** Accepted 2026-11-08 by the chief architect. **Author.** Test architect, for the chief architect, who
owns RFC §8.3. **Ticket.** V2-27 (its round-3 conformance review).

## Problem

A recording (RFC §9.2) is input: lines of JSON that core/replay decodes into whatsmeow's own types for a player, and
that the review command (`core/replay/cmd/review`) checks value by value. V2-27 lists `scope.Replay` in
`scope.Boundaries`, so its decoder is let through validateonce, but §8.3 has no row for it.

The nearest row, "Fixture files → tests", covers the harness's decoders, which only tests import. core/replay's are
also imported by the review command, which is a main package, and by the recorder build. So that row does not cover
them.

## Proposal

§8.3 gains one row, landed by the steward:

| Boundary | Validator | After it |
| --- | --- | --- |
| Recording → replay | `core/replay`'s `ReadRecording`: the format's version and its listed types, then each line decoded into the protocol library's own type. A line that does not decode fails the whole recording, named by its number, quoting nothing. The review command also checks every value against what the scrubber's rules write. A recording is committed only with the security engineer's stamp for its bytes | Players and tests get the protocol library's typed events, and trust them. Only tests and the `recorder` and `replay` builds (item 28) import `core/replay`, so no release build decodes a recording. |

- `scope.Boundaries` gains `scope.Replay` in its own commit, before the code that validates, as §8.3 requires.
- Only tests, and files that only the `recorder` or `replay` build compiles, may import core/replay (the layers
  analyzer). So no release build decodes a recording.

## Cost

One table row. The Boundaries entry and the layers rule are already built in V2-27.

## If declined

- `ReadRecording` and the decoder move to `core/replay/replaytest`, under the fixture row.
- The review command becomes a test run with arguments, because only tests may import the harness.
- core/replay leaves `scope.Boundaries`.
