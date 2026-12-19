# Brief, recovery and report

## A brief you can send

Use this example only if the live plan and receipts show the import prerequisites have landed and the recorder
rehearsal is the first missing proof. Supply the verified revision, worktree, hand-off path and ownership.

> Own the common recorder through one complete fake-phone rehearsal of the 0045 recording script. This unblocks
> the installed messenger journey and the separate live G1 path. Follow proposal 0043, `plan/outcomes/messenger.json`
> and the `carry-an-outcome` recipe. Continue across related recorder and import work within this brief until the
> proof or a stopping condition in 0043. Escalate design mismatches and consult the security engineer for custody.
>
> Base `<SHA>` in `<worktree>` on `<branch>`. Use `<outcome hand-off path>` in the main checkout throughout.
>
> 1. Check `git status --short --branch` and `git rev-parse HEAD` in the existing V2-107 worktree. Read
>    the earlier `docs/scratch/dispatch/handoff/V2-107.handoff.md` in the main checkout, `mise run t show V2-553`
>    and the 0045 ruling. Confirm the parked branch and reviewed tip against the hand-off. If the work is still unmerged,
>    confirm no active author or unclaimed edits before `git rebase main`. Reuse the reviewed changes.
> 2. Find the missing driver steps at `core/cmd/dev/client/driver.go`. Build to V2-553 and use the core's existing
>    import signal. Run `mise exec -- go test -v -tags=recorder ./core/cmd/dev/client` and cite the named test that
>    exercises the full script.
>    Use fake inputs only. Keep the tap, scrubber, stamp and output guarantees. Leave real pairing and staging to
>    the authorized owner steps.
> 3. Run `mise run check` before each commit. Hand the checked tip to the custodian for independent security review
>    and gate. Carry fixes through the required delta review.
> 4. Update the recorder hand-off named in this brief in the main checkout. Report the rehearsal result, SHA,
>    exact commands and receipts, remaining gap and responsible builder, review status and the owner action that
>    becomes possible after integration.

## Recovery examples

- **Clean code, newer plan notes.** `git -C <main-checkout> status --short --branch`,
  `git -C <main-checkout> diff HEAD -- plan` and `git -C <clean-worktree> status --short --branch` show which state
  the preflight can read. `mise run t outcome messenger` in a clean worktree uses its code and main's working plan,
  which can differ from committed status. If a ticket says blocked in the commit and done locally, verify the
  edit's author and check `git merge-base --is-ancestor <fix> main`. Match the actual acceptance to the later
  journey receipts. For example, [V2-529](../../../../plan/tickets/V2-529.md) needed a real row tap and edge pan
  beyond a synthetic route test. Coordinate any correction in the plan batch or earlier to unblock a dependency.
- **Missing specialist proof.** [V2-571](../../../../plan/tickets/V2-571.md) requires an iOS recording and
  an Android recording showing the pinned chip changing day and fading when scrolling stops, plus an art-director
  pass. Frames, metrics, the custodian's approval and a promise to record later leave that requirement open. If
  integrated before the pass, report the missing evidence and SHA, have the builder record both apps on the
  applicable revision, and get the independent verdict. Preserve the original gate record and keep the behaviour
  open until its proof exists. Route any blocking result through the normal fix, check and review path.

## Update the hand-off in place

Name the hand-off path explicitly in the brief. Reuse the existing file across tickets. For a new assignment,
use `docs/scratch/dispatch/handoff/outcome-<behaviour>.handoff.md` in the main checkout, for example
`docs/scratch/dispatch/handoff/outcome-recorder.handoff.md` for the messenger recorder rehearsal. Preflight
lists only ticket hand-offs. Link existing logs, verdicts and recordings. Share the path at each material change, takeover or stop.

```text
Behaviour and bounds | <acceptance, constraints, proof command>
Builder and state | <role/thread, branch, worktree, base, tip, committed and dirty paths>
Evidence | <exact command/actions, revision, environment, observed result, receipt paths>
Integration | <checks, latest verdict and SHA, specialist proof, gate or plan state>
Resume | <first missing proof, first command/file, blocker, who can resolve it, owner-only action>
Decisions | <rulings and failed approaches a successor cannot recover from the diff>
```

## Report to the owner

```text
Demonstrated | <behaviour, revision, command/actions, environment and receipt>
Next | <observable gap, blocker if any, responsible builder and next command>
Owner only | <action with readiness, or none>
Pacing | <current table from pacing.py, including both windows per account, headroom and builder cap>
Cost for this behaviour | <calls, uncached input, output, account windows, blocked starts, review rounds, waiting, elapsed>
Unfinished attempts | <evidence and known measurements separately, unknown for missing readings>
References | <outcome, hand-off and ticket IDs as needed>
```
