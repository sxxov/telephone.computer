# 0028: One security trigger, in code, and one review per ticket

**Status:** decided in-session by the owner, 2026-11-23. It narrows proposal 0021's item 2; the rest of 0021 holds.

**Evidence** (`docs/scratch/review-2026-11-21` and `-22`, the 29 tickets closed 11-21…23):
- 27 security reviews against 4 conformance reviews; 13 of the 29 tickets have a verdict, so a ticket got several.
  V2-59 alone (the sensitive-analyzer rebuild) had about ten, one per branch.
- 10 blocked: 5 on a bug in the custody analyzers (`tools/analyzers/sensitive`, `tools/internal/given`), 4 on items
  2–4 only, 1 on a product-code custody bug (no cap on a device's push logins). Most custody lines read "no finding".
- The trigger was worded in six places and had grown from 0021's four kinds of path to seven, so "content paths" in
  prose covered far more than `scope.ContentPath`; a go.sum went to security although Go checks it against its
  checksum database.
- Replaying the new trigger over the reviewed branches' commit files: 19 of the 27 still go to security (the
  analyzer branches and the doorbell among them), 8 go to the conformance reviewer or merge on a green gate unless
  their ticket asks.

**Change.**
1. The trigger is code: `tools/internal/scope/custody.go#Custody` (the content, secret and identifier readers; the
   custody types, logging and hardening; the recorder and scrubber; the custody analyzers; files named for erasure;
   Gradle's verification metadata and `mise.lock`). `mise run t drive` names each queued branch's one reviewer from
   its diff: security for a custody file or a ticket whose `with` holds `security-engineer (blocking`, else the
   conformance reviewer for `risk=high`, else none. Every doc points at the drive instead of restating the list.
2. A ticket built in several branches is reviewed once. Each step branch's diff, commits and audit files are saved,
   and the step merges on a green gate; at the last branch its reviewer reads every step's files. The ticket stays
   open, so its dependents still wait. The cost: an unreviewed step sits on main until the last branch.
3. A plain `with: security-engineer` is a consult, never a review. Role files say "blocking for a branch the drive
   routes to you".

**Not done.** The weekly sweep still re-reads reviewed commits: nothing records a ticket's commit range, and the
narrower trigger shrinks the overlap. The security engineer's `maxTurns` stays: it is also the role's builder budget.
Hardening "at each gate" is per milestone gate, not per merge, and stays.

**Revert if** a custody leak merges through a branch the drive sent elsewhere: add its path to `Custody`.
