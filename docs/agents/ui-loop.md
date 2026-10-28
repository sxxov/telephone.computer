# The UI loop (UL cards: C139, C142, C148, C149)

Linked from [AGENTS.md](../../AGENTS.md). The loop between changing the app and seeing the effect takes seconds; only the
art director's check and the gate take longer, and they run once per item, not per edit.

## Set up once
- `bun tc up <your worktree>` starts Metro for it with the e2e flags and prints `export REC_METRO=<port>`: run that line.
  `bun tc down <your worktree>` stops it when you finish. Never stop main's Metro (8086).
- The devices are shared: one Android emulator (`emulator-5554`) and one iPhone Simulator. `bun tc rec`/`look` book a
  device for each capture and first point its dev client at your Metro (`REC_METRO`), so another agent's bundle never
  shows in your frames.
- The fake backend is the e2e stack on 8797-8799 (`bun tc stack status`). It seeds "Falcon team" (every fake chat but Mum)
  and "Lunch plans" (Aisha Rahman, Badminton Club) with fixed ids, printed in its ready line. If a device shows the sign-in
  screen, use the build's fake sign-in (Continue with Google): it is a local test token, never a real account.

## The loop
1. Edit and save; fast refresh updates the app.
2. Look: `bun tc look ios light <route> --expect '<words on that screen>'` is a still in 2-3 s. For motion,
   `bun tc rec ios light <name> <route> --secs N --tap X,Y@T --expect '…'` records 10 fps frames and a contact sheet in
   6-7 s; `--tap 'text:REGEX@T'` taps by label, `--type TEXT@T` types into the focused field, `--swipe` scrolls; all four
   platform/look runs at once: `bun tc rec-all <name> <route> …`. Coordinates are iOS points (402x874), Android pixels
   (1080x2400) or fractions; start taps at least 1 s after the link. `bun tc rec --help` lists every option.
3. Look at the still or the contact sheet yourself, then the frames round the action. `--expect` fails a run whose screen
   doesn't draw those words (`.WRONG-SCREEN.mp4`).
4. Repeat until it is right. Shared code with no platform branch needs one platform until the request; platform code, that
   platform.

## When an item is right
1. Commit, then gate: `bun tc gate` (the tests the change reaches plus the static checks, [gate.md](gate.md)).
2. Write the art director's request, `docs/scratch/design-review/checks/<CARD>-<NAME>-<n>/request.md` (write `.tmp`, then
   rename), at most 30 lines: the finding ids it answers; the committed tree's hash with each run's `rec: bundle …` line
   (also in `<name>.meta` beside the frames: your worktree at that hash, no `+uncommitted`, or say why); at most 12 frame
   paths with one line each; for motion the transition's frame range, for a surface tone samples in light and dark.
3. The art director judges only critical and major faults; minors go to the owner's backlog (C148). A missing capture fails
   only when it could hide a major fault. Shared code: one platform's frames, the other named as owed for the batch's end.

## Don'ts
- No Maestro, except a step `bun tc rec` cannot do. No one-off capture scripts: extend `scripts/tc/` instead.
- No device held while you code. No investigation longer than 15 minutes without a line in your progress file.
- No native build unless your card says so. No single run over 5 minutes.
- On devices: `-s emulator-5554` on every adb command; never touch `192.168.1.22:5555`; never wipe `telephone-android-36`;
  never kill a process by `pgrep -f` pattern; never restart the e2e stack or Metro 8086.
