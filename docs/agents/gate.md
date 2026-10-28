# The gate, done, and evidence

Linked from [AGENTS.md](../../AGENTS.md).

## The gate
**On each commit (C116, narrowed by C149):**
- the card's acceptance commands;
- the tests the change reaches: `bun run test:affected` picks them from the changed files through the import graph (the
  UI tests' string loads included) and runs each file alone; for Go, `go test` on the packages you changed;
- the static checks: `bun --no-env-file scripts/guard.ts`, `format:check`, `lint`, `typecheck`, `knip`, and
  `typecheck:mobile` when the app or contracts change.

**Once per merge (C149):** the full gate, every messenger, contracts and snapshot test file, each alone, plus the static
checks, on the tree rebased onto main (`bun run tc gate --full`; the orchestrator's merge runs it).

Do not run `bun run ci`, `bun run test` or a whole tier (`test:unit`, `test:db`, `test:e2e`, `test:go`); the full suite runs
only when the owner asks (C116: "stop running the entire suite of tests, especially tests which are unrelated").

The gate must pass. Do not commit a red gate. Do not disable, skip or loosen a check to make it pass. List the test files
you ran, with counts, in the ledger entry. After an edit, rerun the checks that cover the changed files. After committing,
show `git status --porcelain` is empty instead of rerunning an unchanged tree.

**Devices (C124, C139):** until the final UI lands, a card does not run the emulator, the Simulator or Maestro flows, and
does not rebuild an APK just to check its own work; the Maestro flows are rewritten once against the final UI and run once
per milestone. UI library (UL) cards are the exception: they use the device loop in [ui-loop.md](ui-loop.md).

## Definition of done
A change is done only when all of these hold:
- The gate above is green on exactly the committed tree.
- The capability is reachable from an app entrypoint and exercised by an integration or e2e test (for app UI, a unit test
  through the component or hook; device runs wait for the milestone, C124). A library card that lands before any consumer
  exists is done with its exports and unit evidence; the first card that consumes it supplies the entrypoint and the
  integration evidence.
- The phase's named scenario passes (`bun run test:scenario`) when the change affects it (plan064 phase **Exit** lines).
  Scenarios exercise realistic volume, for example 50,000 messages or 50 group members. A single manual run is not evidence.
- New behaviour emits allowlisted logs or metrics at its boundary.
- No banned pattern is introduced.
- UI: the art director has passed it (C142), with no open critical or major finding (C148).

## Evidence
Report evidence by type: CI, scenario, metrics, simulator, physical device, staging, production. Never let one type stand in
for another, and never claim a gate you did not run.
