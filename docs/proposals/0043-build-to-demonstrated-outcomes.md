# Build to demonstrated outcomes

Owner requested the custodian takeover on 2026-12-13. This changes how we assign work, not the locked RFC,
product decisions, source parity, commit order or checks. The legacy dispatcher stays paused by its local STOP
file. Preserve its leases, handoffs, verdicts and branches. A suspended gate is not evidence of a product failure.

## One queue, two proofs

Keep the existing plan as the dependency graph and design reference, not a queue of agent launches. The custodian
owns integration and the next observed failure. Work from a clean worktree with `mise run t outcome messenger`
or `mise run t outcome memory` (also `-json`). Each report joins the main plan to the current checkout. It lists
the relevant open frontier, parked branches, prior handoffs, proof inputs, constraints and tests. A symbol probe
is only a locator, not a build or a result. A ready ticket is not proof that the product path exists.

1. Choose the first missing input on the path to a demonstration. Reuse parked work. Confirm the relevant design,
   prior verdict, implementation and build configuration before starting a builder. If the proof is unreachable,
   implement the prerequisite instead. No fake success and no unrelated backfill.
2. One builder owns the behavior across layers through fixes. At most two builders including the custodian;
   a second must remove an independent blocker. Keep schema, boundary and shared-owner commits separate.
   Stop on a design mismatch; send one batch of exceptions with evidence, choices and cost to undo. An owner-only
   decision, deployment, account operation or spend still waits for the owner.
3. Keep independent review for custody, privacy, concurrency, migrations, boundaries and other high-risk work.
   Mark semantic risks high before review even if the paths cannot reveal them. Security wins when both apply.
   Block defects and violations of binding rules; name the rule. Preference alone is advisory. Review the delta
   once; a remaining blocker stays open. Never merge past a missing review, check or gate.
4. Prove replay on both installed apps, separate from bindings, previews and live staging. Keep G1, G2a and G3
   evidence separate. Converge on the G4 owner walkthrough, then expand to remaining features and cutover in RFC
   order. Never close an outcome from ticket counts. A missing nightly tier is not implemented and fails the run;
   a changed checkout earns no evidence. Keep the command output with its revision, not a second progress ledger.

## Capacity

Use at most 80% of either observed provider window for fresh builds, paced through the week. Reserve the rest
for fixes, review and verification. Unknown, stale or exhausted capacity means no new delegation. Use completion
events, not model turns to poll. A limit leaves the work in place; do not switch providers or relaunch blindly.

For the first week compare calls, uncached input, output, observed provider windows, blocked launches, review
rounds and elapsed time per demonstrated behavior. Use only numeric telemetry from the selected sessions; mark
missing readings unknown, report unfinished attempts separately and never infer quota cost from tokens. Review
the reserve against those observations at the weekly sweep, not after each task.
