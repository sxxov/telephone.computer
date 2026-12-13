# 0046 · An invalidation holds the suggestion cache shut until its tenant write ends

**Status.** Proposed 2026-12-13, for the chief architect (RFC §7.6). The security engineer reviews concurrency and
custody (C10, C21). **Author.** Server engineer, as the memory outcome's builder (proposal 0043), ruling inside
`suggestions` for its owner. **Tickets.** V2-379 (slice 6 of `plan/features/suggestions.md`); the memory outcome's
first acceptance line.

## Problem

RFC §7.6 bumps `chat_epoch(T, C)` in control.db before the tenant transaction and makes a cache write conditional on
the epochs its search read. That closes a search that reads before the bump. It does not close one that reads after
the bump and before the tenant commit:

1. A delete bumps the chat's epoch in control.db, and the bump commits.
2. Space search (`server/search/search.go#grantChats`) reads the new epoch, then reads the tenant file, which still
   holds the memory: the tenant write has not committed.
3. The tenant delete commits, and the cleanup finds no row to delete.
4. The generation's `suggest.Put` checks the epochs it read. They still hold, so it writes a row citing the deleted
   memory, and that row stays valid.

This is reproduced on real SQLite with the shipped `Searcher`, `BumpChat` and `Put`: the custodian's test
(`docs/scratch/dispatch/handoff/V2-379-search-race-custodian.go.txt` in the main checkout, saved as
`server/search/search_race_test.go`) asserts that search returned the memory, then fails at "Put accepted a memory
deleted after search read the bumped epoch" on main at `0a94106e1`. WAL readers run during the tenant write, so
starting that write sooner still leaves the gap.

Two more holes sit beside it:

- **No crash cleanup.** `suggest.Expire` runs at boot only after a restore (`server/server.go`), so an ordinary
  restart cleans nothing up after a crash.
- **No failure rule.** §7.6 does not say what happens when the tenant write fails after the bump.

## Proposal

Each epoch row also counts the invalidations in flight on it. A write is refused while any count is not zero, and an
epoch moves again once the tenant outcome is known.

1. **Schema (control.db).** `chat_epochs` and `target_revs` each gain `pending INTEGER NOT NULL DEFAULT 0`. This is
   the number of invalidations of that chat or target that have begun and not ended.
2. **Begin**, in the control transaction before the tenant transaction (where §7.6 bumps today). For each chat and
   target the change touches, add one to `epoch` (or `rev`) and one to `pending`. Rows that recorded the old epoch are
   stale at once, as today.
3. **The tenant transaction** runs, and either commits or fails.
4. **Finish**, in one control transaction, whatever the tenant outcome was, under a context the caller's cancellation
   cannot stop:
   - add one to each epoch again and take one from each `pending`;
   - delete the rows that depend on each chat or target;
   - return the Spaces whose rows were deleted, for slice 7's doorbell;
   - run sqltx's checkpoint (`database.File.Erase`) before the request answers (V2-19b's security condition 1).
5. **Put** writes nothing while any dependency chat or its target has `pending > 0`. As today, it also writes nothing
   unless every epoch it read still holds.
6. **Recovery at every boot.** Before the server serves, for every chat or target with `pending > 0`: add one to the
   epoch, set `pending` to 0, and delete the dependent rows, in one control transaction. Then checkpoint. This runs
   beside `Expire`, which keeps its restore rule.

One server process owns control.db (RFC §7.1: one Fly machine), so at boot no invalidation is still in flight.

### Why it holds

Take an invalidation I of chat c, which begins at b, has its tenant outcome at m and finishes at f (b < m < f). A
generation reads the epochs at s, then the tenant file, then calls Put at p (s < p).

| Case | What happens |
| --- | --- |
| s < b, p < b | The row records the old epoch. Begin makes it stale at b, before the tenant write starts. |
| s < b, p > b | The epoch moved at b, so Put writes nothing. |
| b < s < f, p < f | `pending > 0`, so Put writes nothing. **This is the reproduced race.** |
| b < s < f, p > f | The epoch moved again at f, so the epoch it read is stale and Put writes nothing. |
| s > f | Its tenant read follows m, so it reads the change. |
| Two writers on c | `pending` is a count, so the cases hold for each invalidation separately: the first Finish leaves the second's mark set. |
| Tenant write fails | Finish still runs. The extra bump costs one regeneration. |
| Crash before Begin commits | Nothing happened. |
| Crash after Begin, before or after the tenant commit, before Finish | The mark is durable, so Put is refused until boot. Recovery bumps the epoch, clears the mark and deletes the rows. No pre-crash generation survives a restart, because searches live in memory. |
| Crash after Finish commits, before the checkpoint | The rows are already gone. The WAL is checkpointed at close or at the next boot's recovery, and the request was never answered. |
| Finish's write fails (not a crash) | The mark stays, so the chat or target caches nothing until the next boot. That is the safe direction. The request answers with the error, without ids. |

Validity never depends on a delete. A row is stale from b because of the epoch, and none can be written between b
and f. Finish and recovery delete only to free space and to ring the members' devices.

### Rejected

- **A second bump without a mark.** A Put in the gap writes a row that cites the old memory. That row is valid until
  the second bump, and stays valid forever if the process dies in the gap. The hand-off notes this.
- **A bump only after the tenant transaction.** An existing row stays valid while the change commits, and a crash
  between the two leaves it valid. That breaks "stops being valid at once" (C10).
- **A completion count in the tenant file**, compared by search with the control epoch. It crosses the tenant schema,
  a failed write leaves the chat stuck for good, and a restore's skew between the two files decides validity.
- **Emptying the cache at every boot** instead of keeping marks. Validity would then depend on a delete, and it does
  nothing about gap writes while the process lives.

## RFC §7.6, changed words

- Trigger table, first row, Effect: "Before the tenant transaction, in one control transaction, mark `chat_epoch(T, C)`
  in flight and bump it. After the tenant transaction, whatever its outcome, in one control transaction: bump it
  again, clear the mark, and delete the dependents, with a checkpoint. A cache write is refused while a mark is set.
  Validity does not depend on the delete."
- Second row: the same, for `target_rev`.
- After the table, replace "It deletes the outbox, pending marks, `apply_outbox`, repair sweeps and invalidation
  markers" with: "It deletes the outbox, `apply_outbox` and repair sweeps. Each epoch row keeps one in-flight count,
  which a boot clears by bumping, since one process owns control.db."
- **Conditional write.** Add: "and nothing is written while a dependency chat or the target is marked in flight."

## What changes in code (after the ruling)

- Commit 1: migration `server/store/control/0020_suggestion_pending.sql`, plus the sqlc queries and `mise run gen`.
- Commit 2, in `server/suggest`:
  - `Begin(tx, Invalidation{Chats, Targets})` replaces `BumpChat` and `BumpTarget`, which only tests call.
  - Add `Finish(control, Invalidation) (spaces, error)` and `Recover(control)`.
  - `Put` refuses while a mark is set.
  - Tests: Put with old epochs, Put during the mark, Put after Finish with epochs read during the mark, exactly the
    dependent rows deleted and their Spaces returned, two overlapping invalidations, and recovery. Each runs for a
    chat and for a target.
- Commit 3: the custodian's race test, which `Begin` turns green, plus a case that Finishes before the Put.
- Commit 4: `server.go` runs `Recover` at boot, with a test that boots over a left mark.
- Commit 5, in `server/chats`: one helper runs Begin, then the tenant change, then Finish.
  - DeleteSource: the chat, plus each deleted id as a target.
  - ClearMemories and MemoryService's Delete: the chat. Delete reads the memory's chat from the tenant file first.
  - An edit's invalidation and an `EDIT` window: the chat, plus each window message as a target.
  - A window that supersedes: the chat, decided from the pipeline's result before the tenant transaction, so no
    transaction spans a model call.
  - A window message whose `ReplyTo` is a flagged target: that target.
  - Tests: one per trigger. Each holds the tenant file's writer, starts the trigger in a `synctest` bubble, waits,
    and asserts that a Put of the epochs read before the trigger writes nothing while the tenant write is held. If
    the Begin is removed, or moved into or after the tenant transaction, that Put writes and the test fails.

No log gains a word, a memory id or a message id. No handler reads the cache. Nothing bumps inside the tenant
transaction.

## Cost to undo

Drop the two columns, and make Begin and Finish plain bumps again. No wire or app change is involved. The cache is
empty in production, since no handler writes a row yet.

## Question for the chief architect

1. Accept the in-flight count and boot recovery as §7.6's words above, or name the ordering you want instead. Until
   this is ruled, V2-379 stays blocked and no trigger calls the cache.
