# 0046 · An invalidation holds the suggestion cache shut until its tenant write ends

**Status.** Accepted with amendments, 2026-12-13 (see Ruling), and RFC §7.6 changed in the same commit. The security
engineer reviews custody (C10, C21) on the builder's branch. **Author.** Server engineer, as the memory outcome's
builder (proposal 0043), ruling inside `suggestions` for its owner. **Tickets.** V2-379 (slice 6 of `plan/features/suggestions.md`); the memory outcome's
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

## Ruling

**Chief architect, 2026-12-13: accepted, with the amendments below.** This is also the independent concurrency review.
The case table holds for validity under one premise it left unstated. control.db has one writer connection
(`SetMaxOpenConns(1)`), opened `_txlock=immediate`, so Begin, Finish, Put and Recover are totally ordered. Put reads
the counts and epochs in the transaction it writes in. V2-379 is unblocked.

### What changes in RFC §7.6

These are the words landed in this commit. They replace "RFC §7.6, changed words" above.

- **Conditional write.**
  - Nothing is written while a dependency chat or the target is marked in flight.
  - A row depends on every memory the generation was shown, cited or not. This holds under §7.5's single search as
    well as under slice 8's tool loop, which already says so.
  - The rule for a generation of several searches is not in the RFC. §7.5 still describes one search, and slice 8's
    "Chief architect:" line is open. Finding 5 states the condition that ruling must carry.
- **Trigger rows 1 and 2.** Begin before the tenant transaction. Finish after it, run once. A checkpoint only where
  security condition 1 needs one (amendment 3).
- **The sentence "This keeps the two epochs that close the real races" goes**, since the reproduction falsified it.
  In its place, a paragraph says why one count is the irreducible remainder: control.db and a tenant file share no
  transaction. It also says what makes the count sound: one process owns control.db (§7.1), and no search outlives
  that process.
- **Rows 3 and 4 are unchanged.** Revocation needs no count: its state and its epoch commit in one control.db
  transaction. Slice 7 (V2-381) still changes row 3.

### The three names §7.6 deletes

They come from §1.1's diagnosis of v1: remote tenant databases forced cross-database machinery that some later actor
applied.

- **Pending marks: one is kept, and the text no longer claims to delete them.** The count is a pending mark. It is
  not v1's, though: the request holding the change sets and clears it in its own two control transactions, and no
  other actor reads it to do work.
- **Repair sweeps: still deleted.** Nothing runs periodically to find invalidations that were missed. Recover is not a
  sweep. It runs once a boot, before serving, and does to each counted invalidation what its own Finish would have
  done. Validity never waits on it: a left count keeps the cache shut, never open.
- **Invalidation markers: still deleted.** No row records what an invalidation must apply later. The count records
  only that an invalidation is in flight.

### Why durable

A count held only in process memory would refuse exactly the same Puts, because no search outlives the process. The
durable count buys two other things, and those are its reasons:

- **A list for Recover.** After a crash, Recover knows which chats' and targets' rows security condition 1 requires
  deleted. A process-local count forgets them, and their option text stays on disk.
- **One place for the mark.** The mark lives in control.db beside the epochs it guards. It does not live in a Go
  object that every Begin and every Put would have to share.

The target count protects no tenant read, since the target's words come from the request. It stays for the first
reason, and so chats and targets keep one rule.

### Concurrency review

Each finding gives its input. Blocking means the builder must do it before V2-379 merges.

1. **Blocking: a retried Finish clears another writer's mark.**
   - Input: DeleteSource and a superseding window on chat C. Both Begin, so the count is 2.
   - The window's Finish commits, and its checkpoint returns `ErrNotTruncated`. The caller retries Finish, and the
     count reaches 0 while DeleteSource's tenant write is still open.
   - A search now reads the epoch and the old memory, and Put writes a valid row citing a deleted memory.
   - Without a retry, the case holds, and that is amendment 1.
2. **Blocking: a skipped Finish.**
   - Input: the tenant change panics and is recovered above the handler; `copies.Hold` fails after `Erase` committed;
     or `eraseTenant` returns `ctx.Err()` on `ErrNotTruncated`.
   - If Finish is a call after the tenant step rather than deferred from Begin, it does not run. That is safe (the
     cache stays shut until boot), but it is the common path, not the rare one.
   - This is amendment 1.
3. **Blocking: Begin and Finish touch different rows.**
   - Input: DeleteSource with `message_ids` `[m, m]`, deduplicated by one step and not the other; or the chat's
     canonical id resolved again at Finish.
   - The count can go negative, and a negative count lets the next writer's +1 read as 0.
   - This is amendment 2.
4. **Blocking: the checkpoint after a crash.**
   - Input: a crash after Finish commits and before its checkpoint. No count is left, so a Recover that checkpoints
     only when it cleared a count leaves the deleted option text in the WAL.
   - The table's row for this case needs Recover to checkpoint at every boot. That is amendment 4.
5. **Blocking for slices 8 and 9, not V2-379: a generation of several searches.**
   - Input A: search 1 reads chat C at epoch E and reads memory m. An invalidation of m runs whole, so C is at E+2.
     Search 2 reads E+2. An Entry carrying the latest epoch per chat passes Put, citing m.
   - Input B: search 1 is granted C at access epoch A and reads m. Unassign moves access to A+1 and leaves C's chat
     epoch alone. Search 2 reads A+1. An Entry carrying the latest access epoch passes Put, citing an unassigned chat.
   - The condition on slice 8's ruling: an Entry carries the first search's access epoch and target rev, and for each
     chat the epoch of the first search that read it. Epochs only grow, so a later change refuses the write.
     Equivalently, a generation whose searches read different values writes nothing. That ruling words it into §7.5
     and §7.6.
6. **Not blocking: two writers on one chat, each Finish run once.**
   - Input: B1 (count 1), B2 (count 2), m2, F2 (count 1). A search reads the epoch and the old memory before m1, and
     its Put is refused by the count.
   - F1 brings the count to 0 and bumps the epoch, so a later Put is refused by the epoch. The cases hold.
7. **Not blocking: a crash at each step.**
   - Input: DeleteSource of message x in chat C, where memory m cites x. A search reads C and m between Begin and the
     tenant commit, and the process is killed:
     - before Begin commits: nothing happened, and the device resends;
     - after Begin commits, before or during the tenant transaction: m remains, and the count is set;
     - after the tenant commit and before Finish, or during Finish: m is gone, and the count is set;
     - after Finish commits, before its checkpoint: the count is clear (amendment 4).
   - In the middle two cases the search dies with the process. Recover bumps C, clears the count and deletes the rows
     that cite m, which have been stale since Begin. No row could be written after Begin.
   - The device retries every unanswered request, and every trigger is idempotent.
   - The tenant file's own WAL after a crash is V2-19b's concern, not this proposal's.
8. **Not blocking: a cancelled context.**
   - Input: the client disconnects from ClearMemories of C after Begin commits.
   - `Erase` fails on the cancelled context, and the tenant change rolls back. Finish still runs, under
     `context.WithoutCancel`, and bumps twice, which costs one regeneration.
   - If Finish's own timeout expires, the count stays and C's cache is shut until the next boot.
9. **Not blocking: a failed tenant write.**
   - Input: Memories.Delete of memory m, where the tenant file is busy past its timeout.
   - The tenant transaction returns `SQLITE_BUSY`. Finish runs and bumps, and m stays, as does its cache's
     staleness. Nothing wrong is written.
   - A Begin that fails (control busy) runs neither the tenant change nor Finish. If that Begin had in fact
     committed, its count leaks, which is the safe direction.
10. **Not blocking: a Put racing a Begin.**
    - Input: a generation for target t calls Put at the same moment as DeleteSource's Begin on C, where the row cites
      m of C.
    - The writer orders them. If Put commits first, its row records the old epoch and is stale at Begin. If Begin
      commits first, Put sees the count and writes nothing.
11. **Not blocking: Recover while a request is live.**
    - Within one process this cannot happen, if Recover runs where amendment 4 puts it.
    - Across processes it cannot happen either. §7.1 holds one machine with one volume, and the replica's restore runs
      in-process at boot. `server/harness/disk` opens control.db only in tests.
    - If §7.1 ever allows a second writer of control.db, Recover is the first thing that breaks. §7.6 now says so.
12. **Not blocking: revocation (V2-381).**
    - Input: Unassign between a search's grant and its Put.
    - Put is refused by `access_epoch` today, and by slice 7's in-transaction grant decision once it lands.
    - The count is an extra condition, independent of either.
13. **Not blocking, partly verified: account deletion.**
    - Its bump-then-erase looks like the reproduced gap. The account's memberships, however, go in step 1's
      transaction, as a cascade (`server/identity/delete.go`, `erasure.go`). That is before the epoch step, and before
      the step that erases the tenant file.
    - A search granted before step 1 is refused at Put by the epoch step. A search after step 1 is not granted.
    - Not verified here: that losing the membership refuses the tenant's chats in `authz.Check` for the other members.
      V2-408 checks it, keeps the order, and chooses what its epoch step calls once `BumpChat` goes.
14. **A window whose Finish fails: one part is liveness, one is custody.**
    - Input: an `EDIT` window's `makeMemories` commits its receipt, then Finish fails.
    - **If Finish's transaction fails (not blocking):** the run answers an error. The device's retry replays the
      receipt and Begins nothing, so the count and the stale rows last until the next boot, at the latest the next
      deploy. That is liveness only, and Recover's boot count shows how often it happens.
    - **If Finish commits and its checkpoint is busy (blocking):** the replay finds the receipt, skips to
      `commitControl`, and answers success without a checkpoint. That breaks security condition 1. Amendment 1 closes
      it.
15. **Not blocking: coverage, checked against the schema.**
    - Every tenant query that changes a memory's state is called only from commit 5's paths: `Supersede`,
      `DeleteMemories`, `Invalidate`, `Unsupersede`, `Reinstate` and `ClearChat`. They are reached through
      `makeMemories`, `invalidateMemories`, ClearMemories and `forgetMemories` (DeleteSource, Memories.Delete).
    - `AddMemory` invalidates no row.
    - The search postings' rebuild changes candidates, not memories.
16. **Not blocking: custody.**
    - Finish's checkpoint is synchronous inside the handler, and inside `runWindow` before the run answers, so it runs
      before the request answers.
    - The new error paths carry no id if amendment 5 is kept.

### Amendments the builder must follow

1. **Finish runs exactly once per committed Begin.**
   - Defer it from the moment Begin returns nil, so that a panic, a cancelled context, a failed tenant write and a
     failed `copies.Hold` all reach it.
   - Run it under `context.WithoutCancel` with its own timeout.
   - Never retry its transaction.
   - Its checkpoint is idempotent. On `ErrNotTruncated`, the transaction stands: run control's `Checkpoint` alone
     again, within Finish's timeout. If it still fails, log NotScrubbed and answer Unavailable, as `eraseTenant` does.
   - A window answered from its receipt (a replay) runs control's `Checkpoint` before it answers, and answers
     Unavailable if that fails. Its first run may have failed exactly there (finding 14), and replays are rare.
   - When Begin fails, run neither the tenant change nor Finish.
   - The migration adds `CHECK (pending >= 0)` to both columns.
2. **One resolved set.** Begin returns the deduplicated chats and canonical targets it touched, and Finish takes that
   value. Nothing is resolved twice.
3. **Finish checkpoints only for security condition 1's triggers.**
   - DeleteSource, ClearMemories, Memories.Delete, an edit's invalidation and an `EDIT` window use control's `Erase`.
   - A supersession and a real reply delete with `Write`. They erase nothing, and a checkpoint per window would put
     `ErrCheckpointBusy` on the hot path.
   - This narrows V2-379's note and slice 6's "Ordering" text, which checkpoint after every delete. This ruling wins
     over both. It reads condition 1 as its own list of triggers. The security engineer confirms that reading in the
     custody review of the builder's branch.
4. **Placement of Recover.**
   - Recover runs beside `Expire`: after the replica's restore and `store.Open`, before the `deferred` ticker,
     `copies.Run`, `RebuildSearch` and `listen`. The ticker's erasure moves epochs.
   - It checkpoints control.db at every boot, whether or not it found a count.
   - The boot test also boots a control.db restored while a count was set.
5. **Custody.**
   - The new paths log with `logging.Attr.LogErrClass` only.
   - No error they build carries an owner, chat key, canonical id, message id, memory id or Space id.
   - Recover logs only how many counts it cleared.
   - The Spaces Finish returns go only to slice 7's doorbell.
6. **Find gains no count check.** Rows from before Begin are stale by the epoch, and none can be written between Begin
   and Finish.
7. **Tests, beyond commit 2's list.**
   - Two overlapping invalidations where the first Finish returns `ErrNotTruncated`: the second's mark holds.
   - A tenant change that panics still Finishes.
   - A failed Begin runs no Finish.
   - The CHECK refuses a decrement below zero.
   - Recover checkpoints with no count set.
   - A window replayed from its receipt checkpoints before it answers.

Slice 8's ruling takes finding 5, and slice 9 builds to it. V2-408 takes finding 13. Each owner folds these into their
slice text.
