# Brief, recovery and report

## A brief you can send

Refresh the revision, paths, ownership and first gap before sending. This example assumes the import prerequisites
have landed and the next missing proof is the recorder rehearsal.

> Own the common recorder through one complete fake-phone rehearsal of the 0045 recording script. This unblocks
> the installed messenger journey and the separate live G1 path. Follow proposal 0043, `plan/outcomes/messenger.json`
> and the `carry-an-outcome` recipe. Continue across related recorder and import work within this brief until the
> proof or a stopping condition in 0043. Escalate design mismatches and consult the security engineer for custody.
>
> 1. Check `git status --short --branch` and `git rev-parse HEAD` in the existing V2-107 worktree. Read
>    `docs/scratch/dispatch/handoff/V2-107.handoff.md` in the main checkout, `mise run t show V2-553` and the 0045
>    ruling. Reuse `t3/v2-107-record-one-case-with-devclient-s-first-v` (parked at `5dc91a3df` in this example).
>    Confirm no active author or unclaimed edits, then run `git rebase main`. Reuse its reviewed changes.
> 2. Find the missing driver steps at `core/cmd/dev/client/driver.go`. Build to V2-553 and use the core's existing
>    import signal. Run `mise exec -- go test -v -tags=recorder ./core/cmd/dev/client` and cite the named test that
>    exercises the full script.
>    Use fake inputs only. Keep the tap, scrubber, stamp and output guarantees. Leave real pairing and staging to
>    the authorized owner steps.
> 3. Run `mise run check` before each commit. Hand the checked tip to the custodian for independent security review
>    and gate. Carry fixes through the required delta review.
> 4. Update the existing recorder outcome hand-off, or use `docs/scratch/dispatch/handoff/recorder.handoff.md` if
>    there is none. Report rehearsal result, SHA, exact commands and receipts, remaining gap and responsible builder,
>    review status and the owner action that becomes possible after integration.

## Recovery examples

- **Clean code, newer plan notes.** `git -C <main-checkout> status --short --branch`,
  `git -C <main-checkout> diff HEAD -- plan` and `git -C <clean-worktree> status --short --branch` show which state
  the preflight can read. `mise run t outcome messenger` in a clean worktree uses its code and main's working plan,
  which can differ from a clean snapshot of main. At the example revision main already contains `272468cbe`, the
  V2-529 route fix. `git merge-base --is-ancestor 272468cbe main` and `git show 272468cbe -- ios/App/RouteStack.swift`
  verify this. Committed V2-529 says blocked while main's uncommitted edit says done, so a clean snapshot of the
  committed plan can falsely block V3-09. Confirm the plan edit's author and the landed evidence, coordinate the
  correction in the normal plan batch or earlier if it unblocks a dependency, and keep testing the reachable path.
- **Already integrated, missing proof.** [V2-571](../../../../plan/tickets/V2-571.md) requires an iOS recording and
  an Android recording showing the pinned chip changing day and fading when scrolling stops, plus an art-director
  pass. Frames, metrics, the custodian's approval and a promise to record later leave that requirement open. If
  integrated before the pass, report the missing evidence and SHA, have the builder record both apps on the
  applicable revision, and get the independent verdict. Preserve the original gate record and keep the behaviour
  open until its proof exists. Route any blocking result through the normal fix, check and review path.

## Update the hand-off in place

Copy these fields into the hand-off named in the brief. Link existing logs, verdicts and recordings rather than
transcribing them. Share the path at a material state change, takeover or stop.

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
