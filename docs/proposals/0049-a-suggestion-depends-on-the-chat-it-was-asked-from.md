# 0049 · A suggestion depends on the chat it was asked from, and an unassign deletes by assignment

**Status.** Accepted (chief architect, 2026-12-14). It changes RFC §7.6.
- Ruling 3's words land with this proposal, because main's code already rings.
- Rulings 1 and 2 land in the builder's commits that build them.

**Author.** Chief architect. The questions are the ones V2-381's builder raised
(`docs/scratch/dispatch/handoff/outcome-memory-revocation.handoff.md` in the main checkout), which its security review
did not judge. **Tickets.** V2-381 (merged at `2a915b94e`); `suggestions` slice 9 (V2-19); V2-408.

## Problem

Three of V2-381's open questions change what §7.6 says. The rest are recorded and ruled in
`plan/features/suggestions.md` with no RFC change.

1. **A row outlives the unassign of the chat it was written from.**
   - A generation writes options from the asker's bundle: the target, its 8 preceding messages, the messages it quotes
     and the replies that quote it (`GenerateRequest`). All of them come from the asker's copy of the chat.
   - `Find` and `Put` decide the grant only over the chats of the memories shown (`ListDependencyChats`). An answer that
     showed no memory has none of those chats.
   - So after the asker unassigns that chat, any paid member still reads options written from it. C12 says that
     unassigning revokes access at once.
   - A delete of a context message bumps that chat's epoch, but the row does not record that epoch, so the row stays
     valid.
2. **In a lapsed Space, an unassign deletes the caller's other rows.**
   - `ForgetUnshared` decides which chats are still shared with the paid decision (`FilterSharedChats`).
   - In a lapsed Space that decision shares none, so Unassign or Select All off deletes every one of the caller's rows
     there, including rows from chats that are still assigned.
   - The owner ruled in SP-8 (2026-12-09) that a lapsed Space's suggestions already made keep showing. A lapse is not a
     revocation; only the unassign is.
3. **§7.6 does not say what the code rings.**
   - `FinishInvalidation` rings the Spaces that a Deleted finish deleted rows from.
   - `FinishLeftInvalidations` rings every Space that a boot's recovery deleted rows from.
   - `48de761a2` removed both lines from §7.6 as going beyond 0046's ruling, so the RFC no longer describes that code.
     Yet 0046's own step 4 returns Finish's Spaces "for slice 7's doorbell".

## Rulings

1. **The asker's chat is a dependency.** Every row records the asker's copy of the target's chat as a dependency chat
   in every respect. The copy is `(caller, chat_key)` from the request.
   - **Epoch.** The answer's start reads its epoch, the row records it, and `Put` checks it. The options are written
     from that chat's messages, so deleting one of them must make the row stale (C10), as deleting a memory's source
     does.
   - **Grant.** `Find` and `Put` decide the grant over this chat together with the memories' chats.
   - **Deletes.** The row is deleted by this chat's Finish, by its revocation and by its owner's erasure.
   - **Cost.** A row also goes stale when that chat's memories change. Most rows already do, because the answer's
     searches show that chat's memories.
   - **Group-common rows still hold.** Another member reads the row while the asker's copy is shared with them. When
     the asker unassigns, the row goes, and that member's next miss regenerates the options from their own copy.
   - **Proposal 0047's change 2 stands.** `Put` still decides one grant over its entry's chats, which now include this
     one. Ask's end check includes it too.
   - **The shape is the builder's choice**: a column pair on `suggestion_cache`, or a dependency row with no memory.
     Every query that lists a row's chats lists this one.
2. **A revocation deletes by assignment, not by payment.**
   - `ForgetUnshared` decides which chats lost their grant by membership and assignment alone, paid or not. This is
     `decideShared`'s rule with the entitlement clause lifted.
   - `server/authz` gains that form once. `ForgetUnshared` uses it now.
   - Two later uses can take the same form if they are ruled: `spaces-and-billing`'s liminal line proposes it for
     `ReadMemoryWords`, and the security engineer's 2026-12-10 amendment names it for `Get` of stored options.
   - A lapse writes nothing. An unassign in a lapsed Space deletes only the rows of the chat it unassigned.
3. **The rings are ruled in.**
   - **On a delete.** A Deleted finish rings every member of each Space it deleted rows from.
   - **At boot.** Recovery rings every Space it deleted rows from. A count does not record which kind of change set it,
     and the phones of a delete that crashed were never rung.
   - **Edits.** "Edits ring nothing" still holds for an edit's Finish on a running server. A boot is rare, and a
     doorbell carries no content.
   - **Where the ring is written.** The ring is a row in control.db's deferred queue, written in the transaction it
     announces. A committed delete therefore always rings, and a rolled-back one never does.

## RFC §7.6, changed words

| Where | Change | When it lands |
| --- | --- | --- |
| Rows | "its dependencies, as (tenant, chat, memory);" becomes "its dependencies: the chat its target was read from, as the asker's (tenant, chat), and each memory the generation was shown, as (tenant, chat, memory);" | With ruling 1 |
| Trigger row 1, Effect | After "A delete or edit of a source, or a delete of memories, checkpoints before it answers", add ", and a delete rings every member of each Space it deleted rows from" | With this proposal |
| Trigger row 3, Effect | "delete the Space's rows depending on each chat that lost its grant" becomes "delete the Space's rows depending on each chat that lost its grant, decided by membership and assignment alone, so a lapse deletes none" | With ruling 2 |
| After the table | "bump, clear and delete, then checkpoint" becomes "bump, clear, delete and ring, then checkpoint" | With this proposal |

## Cost

- **Ruling 1:** a migration and four queries; `Entry` gains the chat. About 80 lines with tests. No row exists in
  production, since no handler writes one.
- **Ruling 2:** one authz function and its test, and one changed call in `ForgetUnshared`.
- **Ruling 3:** none.

## Cost to undo

- **Ruling 1:** drop the chat from the row and from the queries.
- **Ruling 2:** call the paid decision again.
- **Ruling 3:** delete the two RFC lines, or the ring calls.
