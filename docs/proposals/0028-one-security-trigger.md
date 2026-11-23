# 0028: One security trigger, in code, and one review per ticket

**Status:** proposed, 2026-11-23, for the owner to decide in-session. It narrows proposal 0021's item 2 only.

**Evidence** (`docs/scratch/review-2026-11-21` and `-22`, the 29 tickets closed 11-21…23):
- 27 security reviews against 4 conformance reviews; 13 of the 29 tickets have a verdict, so a ticket got several.
  V2-59 alone (the sensitive-analyzer rebuild) had about ten, one per branch.
- 10 blocked: 5 on a bug in the custody analyzers (`tools/analyzers/sensitive`, `tools/internal/given`), 4 on items
  2–4 only, 1 on a product-code custody bug (no cap on a device's push logins). Most custody lines read "no finding".
- The trigger was worded in six places and had grown from 0021's four kinds of path to seven.
- Replaying the new rule over the 27 (26 from their commit files, one from its branch): 20 still go to security,
  the analyzer, doorbell, push-login, erasure and both bump branches among them (19 by path, V4-06 by its
  `(blocking)` marker). 4 go to the conformance reviewer by `risk=high`, three of them the item 2–4 blocks. 3 merge
  on a green gate; all 3 passed. So the trigger alone saves 7 of 27; one review per ticket saves the rest.

**Change.**
1. The trigger is code: `tools/internal/scope/custody.go#Custody` (the content, secret and identifier readers; the
   custody types, logging and hardening; the recorder and scrubber; the custody analyzers; files named for erasure;
   Gradle's verification metadata and `mise.lock`). `mise run t drive` names each queued branch's one reviewer from
   its diff: security for a custody file or a ticket whose `with` holds `security-engineer (blocking`; else the
   conformance reviewer for `risk=high` or a changed `go.mod` or `go.sum` (Go checks a sum against its checksum
   database, so a bump needs no custody lens); else none. Every doc points at the drive instead of a list.
2. A ticket built in several branches is reviewed once. Each step branch's files and Review cell are saved, it merges
   on a green gate, and the ticket goes back to in progress, so its dependents still wait. The last branch gets the
   strongest reviewer any step got, with every step's files. The cost: an unreviewed step sits on main until then.
3. A plain `with: security-engineer` is a consult, never a review.

**Not done.** The weekly sweep still re-reads reviewed commits: nothing records a ticket's commit range. The security
engineer's `maxTurns` stays: it is also the role's builder budget. Hardening "at each gate" is per milestone gate.
A deletion outside a file named for erasure (`core/sync`, `server/deferred`) needs the ticket's `(blocking)` marker.

**Revert if** a custody leak merges through a branch the drive sent elsewhere: add its path to `Custody`.
