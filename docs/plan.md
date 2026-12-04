# Plan: the v3 rewrite

What happens next, and who does it. The [RFC](architecture/rfc-v3.md) is locked (C152). Roles are defined in
[team.md](team.md), and the [manifesto](manifesto.md) explains why we work this way.

**How to use the plan.**
- Features live one file each in `plan/features/` (their owners and files: [team.md](team.md),
  "Features, owners and slices"). Tickets and owner steps live one file each in [`plan/tickets/`](../plan/tickets), and
  `mise run t` reads and changes them (proposals [0017](proposals/0017-tickets-in-a-cli-tracker.md) and
  [0031](proposals/0031-a-feature-has-one-owner-who-designs-it-and-cuts-its-slices.md)). It always works on the main
  checkout's files, even from a worktree. `mise run t` alone lists its verbs.
  - `mise run t ready` lists the features at design, then what can start; `mise run t list` lists every open ticket,
    in the plan's order, under its feature (`-feature <id>` for one).
  - `mise run t show <id>` prints one ticket (its Goal, Notes and Done when) or one feature.
  - `mise run t drive` gives the review queue and what is in progress; `mise run t progress` counts each gate.
- The delivery lead takes features in the plan's order, and starts each owner's design session; the owner cards the
  slices. A ticket outside a feature is taken in the plan's order (ids are names, not order) once its **needs** are
  closed, and started with its **role**. Work in different domains runs in parallel.
- Work merges continuously, within a session's caps ([team.md](team.md), "Running a role"; proposal
  [0021](proposals/0021-lean-execution.md)). An author whose branch is green runs `mise run t review-me <id> -branch
  <branch>`; only a branch `mise run t drive` names a reviewer for is reviewed before its gate. Its dependents start once it merges.
- A feature's owner cards slices in its feature at any time. Elsewhere, new tickets mid-sprint only for a gate
  blocker, a crash or data loss.
- **A ticket is a goal, not a fence.** If the right fix lies outside it, do it through the owning role. If the ticket
  is wrong, say so in your report; if the design is, in the feature's "What is wrong".
- A finished ticket is closed with `mise run t done <id> <commit>`, never deleted. Its commit subject is the ticket's
  title, and its commit body (Why / Change / Evidence) is the record.
- Sprints end at **gates** (RFC [§13](architecture/rfc-v3.md#13-migration-plan)), not dates.
- Owner steps (`mise run t list -owner`) come first. An agent blocked on one does everything else and reports the
  block in one line.

The WhatsApp primary (O-1, done 2026-11-03) is `emulator-5584`: `mise run wa-primary:start` and `wa-primary:stop`. WhatsApp's four companion slots are kept in [`tools/devices/README.md`](../tools/devices/README.md).

## Standing duties (every week, and at every gate)

| Duty | Role |
| --- | --- |
| Steward pass: audit trend, open proposals, churn hotspots → tickets | chief-architect, with delivery-lead |
| Weekly sweep of the week's merged diff | conformance-reviewer |
| Upstream releases: changelog, bump, replays, carried-patch count | mautrix-engineer |
| Eval regression and AI cost per 1,000 messages | memory-ai-engineer |
| Gate p90, check time, flaky tests | test-architect, tooling-engineer |
| Sessions, calls and usage per closed feature and per layer, against proposal 0031's targets; doc and recipe sizes | agent-efficiency-consultant |
| The WhatsApp primary emulator online at least every 10 days; host disk | device-lab-engineer |
| Restore drill and staging hardening at each gate | server-engineer, security-engineer |
| `mise run nightly` once a day | delivery-lead |

## Sprints

| Sprint | Name and exit |
| --- | --- |
| 1 | foundations (exit: check and gate run, seed cases recorded, restore drill passed) |
| 2 | the tracks (exits: G1, G2a, G3) |
| 3 | the iOS slice (exit: G4), then Android |
| 4 | the remaining flows (exit: G5) |
| 5 | cutover and deletion |
| 6 | more networks |
