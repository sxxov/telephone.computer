# 0021: Lean execution, priced per ticket

**Status:** decided by the owner, 2026-11-20. It overrides RFC §11.5's "conformance review per merge" and the drive
model of 2026-11-11.

**Evidence** (session transcripts, list-price estimates at Opus rates; shares hold even if the rates are off):
- v3 has spent about $23.5k on 84 closed tickets and owner steps. The sprint of 11-03…10: $18.1k, median $208 and mean
  $296 a ticket; 33 agents past 300 calls made 64% of it, each call resending ~185k of context. Cache reads were 60% of
  spend.
- The 150-call rule (11-15) cut that to a median of $49 and a mean of $81 (11-14…16). What is left is the loop around a
  ticket: V2-73 took 14 agents ($275; first pass $45), V2-16 13, V4-03 11. Each round starts fresh agents that re-read
  at 50–100k (a 20-call re-check sat at 90k), runs two or three reviewers side by side, and waits for the review drive,
  so branches go stale and each rebase costs a ~$40 agent.
- Reviewers were 17–20% of spend; earlier, 58% of conformance blocks were in `tools/`, tests or comments.
- Sprint 2 grew from 30 to 94 tickets, 64 after its first day. The RFC (24k words) was read 306 times.

**Change.**
1. One agent carries a ticket to green. It self-checks against its recipe and `mise run audit --diff`, runs `mise run
   check`, and fixes its own review findings in the same session (`SendMessage`). A fresh agent only past the soft line
   (item 5).
2. Only high-risk branches (`risk=high`: schema, migration, boundary, shared owner, recipe or reference, upstream patch
   or bump, lockfile) and content paths get a review before merge: one reviewer, one lens, one review and at most one
   re-check by the same reviewer; a bug or leak still open goes back to the same author once more. The security engineer
   reviews instead of the conformance reviewer when the diff touches content, logs, secrets or deletion. The art
   director judges a flow before the owner sees it, not each ticket. Everything else merges on a green gate.
3. No drives. A branch merges as soon as its gate passes, one gate at a time, so nothing waits to go stale.
4. A weekly sweep of merged product code (`core/`, `server/`, `shared/`, `schema/`; ~8k lines in the busiest week), one
   reviewer per directory on Sonnet (per call); findings become tickets at the steward pass.
5. Budgets by mechanism: builders `maxTurns: 150`, the conformance reviewer and art director 40. At about 80 calls a
   builder commits, writes its hand-off and stops.
6. Context: role files read the RFC by section, never whole; no long doc is read end to end.
7. Intake: a new ticket mid-sprint only for a gate blocker, a crash or data loss. Polish, nits and follow-ups go to one
   batch ticket per flow; a chain of bugs in one area is one ticket.
8. Pre-merge reviews stay on Opus; only the sweep runs on Sonnet, as a trial: revert if the lead overrules 1 in 5.
9. At most four builders at once, in different domains, so merges rarely need a rebase.

**Targets**, checked by the agent efficiency consultant at each gate: median ≤ $25 and mean ≤ $40 a ticket; at most
three agents a ticket; review ≤ 8% of spend; no agent past 150 calls.

**In flight:** `review-me` branches without `risk=high` merge on a green gate; high-risk ones get item 2's review.
