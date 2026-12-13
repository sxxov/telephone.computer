---
id: account-erasure
kind: feature
owner: security-engineer
status: building
---

## Outcome

"I delete my account in Settings and confirm it with Google or Apple. Every phone of mine is signed out. My memories,
the suggestions built from them and my account are gone from the server and its backup, and nothing brings them
back. My chats stay in WhatsApp." (ME-7, ID-5, C126)

Proof, on staging with one real Google account signed in on the owner's iPhone and a Pixel, with a linked test number
and a membership in someone else's Space:
1. As the owner of a paid Space, Delete account is refused, and the screen says to transfer or delete the Space and to
   cancel the store subscription (ID-5). After the Space is deleted, the deletion goes through.
2. Confirming with a different Google account is refused, and nothing changes.
3. Once confirmed, the iPhone shows Sign In. The Pixel shows Sign In at its next call.
4. Within the time the deletion screen states, staging's log reports the erasure finished, a count with no id, and the
   bucket lists no copy of the old tenant file.
5. The other Space's members no longer see the person, their memories or any suggestion built from them.
6. A restore drill on staging (a new volume from the bucket), then a sign-in with the same Google account: a new,
   empty account with no Spaces and no memories.
7. The iPhone holds none of the phone's data, as the owner ruled (2026-12-07): a `sqlite3` read of the Simulator's
   core.sqlite finds every table of slice 8's phone list empty, no `networks/*.sqlite` is left, and the test number's
   Linked Devices no longer lists the phone. The Pixel keeps its chats until the next sign-in on it, which is always
   another account's (a deleted id is never reused) and erases them first (`sign-in`'s slice 18).

The recordings are linked from the ME-7 and ID-5 rows. The tests of slices 1 to 9 and 16 back each step in CI.
Blocked today by: no core or app path calls `DeleteAccount` (slices 6, 10 and 11: V2-410, V2-414, V2-415), and
`sign-in`'s Google on staging (its slice 11, which waits on O-18).

## Design

As built at main 137ea1724. The server does nearly all of it. The core forgets only the account's queue. The apps
have nothing.

**Schema.** `schema/api/v1/auth.proto`: `AuthService.DeleteAccount(provider, id_token SECRET, nonce)`, with an empty
answer. It answers PermissionDenied when the token names another person or provider, and FailedPrecondition for a
Space owner. Like SignOut, a deletion stands from its commit, so a retry after Unavailable is refused as signed out.
`server/v1.Erasure{user_id, chat_keys}` is the deferred payload. The core's `SessionService` (V2-218, V2-222, done)
has `BeginSignIn(purpose CONFIRM_DELETION)` in its schema, and `BeginSignIn` refuses it with `errors.ErrUnsupported`
(`core/session/begin.go`) until slice 6 (V2-410) lifts the refusal.

**Server, the deletion** (`server/identity/delete.go`, a474de8f1). One control.db write:
- takes the fresh token's nonce, checks the calling device is still signed in, and checks the token names the caller;
- runs `authz.DepartSpaces`, which refuses a Space owner and rings the members who remain;
- logs `deletion_log(user, at)`;
- queues the erasure (`queueErasure`), capturing the user's chat keys before the cascade takes them;
- deletes the `users` row. The cascade takes devices and sessions, push registrations and their linked-account
  endpoints, memberships and their assignments, join requests, chats, subscriptions (whose trigger drops their
  recheck rows, V2-86), committed windows and the state version.

Then `replica.AwaitLanded` holds the answer until a control.db copy holding the deletion is in the bucket. A person
who signs in again gets a new id (`delete_test.go`).

**Server, the erasure** (`server/identity/erasure.go`, daa255995, 4836b69c0). One deferred row of kind `erasure`,
keyed by user, due at once. `Erasure.Run`:
1. `Tenants.Close` marks the file closed to `Open` and waits up to `closeWait` (10 s) for holders;
2. `replica.Erase` removes the bucket's copy under the key's lock, then the WAL, the SHM and the file;
3. `FinishDeletion` sets `deletion_log.finished_at`.

Any error, a context's end included, keeps the row. `deferred.DeriveBackoff` doubles from 1 minute to 1 hour and
never gives up. `server/alert` logs "deferred work is late" once the oldest work is older than
`DeferredAgeMax`, which is `deferred.BackoffMax`: one hour.

**Server, the boot** (`server/store/store.go#eraseDeleted`, `server.go:76`). Before serving, it erases the file and
copy of every logged deletion, finished or not, and fails the boot if it cannot. It then re-queues each unfinished
erasure (`RequeueErasure`). `secure_delete` is on for every server file (94c65e0d6). The bucket keeps no versions,
and Fly snapshots are off (T9).

**Server, what is not erased, on purpose.**
- `deletion_log`: ME-7's "record of the deletion".
- `store_events`: the stores' ids, for 30 days.
- `sign_in_nonces`: digests, which expire.
- `space_invites` to the person's address: the inviter's data, which expires. `spaces-and-billing`'s V2-439 drops
  the table and `users.email_digest` (link-only invites, L11, 2026-12-08), so the server then keeps no digest of any
  address.
- Other members' memories of a shared chat: they come from their own copies of it (C12).
- A lapsed Space, which now keeps its members, suggestions and members' memories indefinitely as a liminal Space
  (BI-6, C49, owner 2026-12-09), in place of the 30-day deletion. Nothing of the deleted person stays in it: their
  membership cascades, their tenant file is erased, and V2-408 deletes the cache rows built from their memories
  whatever the Space's state. With no sweep behind it, the deletion is now the only end of those rows.
- V2-342's `usage_ledger`, not built yet, will hold no user. Proration (BI-4, C48) adds no row naming a person:
  `space_usage` counts each Space's shares, and no `committed_window_shares` is built. A later row that names one
  joins V2-409's groups.
- OpenAI keeps prompts for up to 30 days (NF-2).

**Server, what is missed.** `suggestion_cache`, `suggestion_dependencies`, `chat_epochs` and `target_revs` name the
owner by `owner_id`, with no foreign key to `users` (0015). Nothing deletes them for an erased owner. No product code
writes them yet: `suggest.Put`, `BumpChat` and `BumpTarget` have callers only in tests. So nothing leaks today, but
ME-7's "the suggestions built from them" has no step.

`suggestions`' slice 5 (V2-378, todo) rebuilds these tables with keys of `(canonical_id, message_id)`.
- `suggestion_cache` and `target_revs` then hold no owner.
- An option's memories move to a new `suggestion_option_memories(cache_id, position, owner_id, chat_key,
  memory_id)`.
- `replyable(canonical_id, message_id)` is added, with no owner.
- After it, the rows naming an owner are `suggestion_dependencies`, `suggestion_option_memories` and `chat_epochs`.

**Core** (`core/sync/session.go`, 5d19208d8, 9005257f9). `CloseSession` and `StartSession` run `forgetSession` in the
pass's turn. It forgets every upload, every plan and the held server state in one `store.Erase`, which commits, then
truncates the WAL (V2-69's checkpoint). Only then does the token change. `sign-in`'s V2-222 calls them on a sign-in
and a sign-out; nothing calls them on a deletion yet (slice 6). Chats, messages,
people, drafts, the outbox and the network logins stay. `search`'s slice 6 adds `recent_search` to the same forget.
By the owner's ruling of 2026-12-07 a sign-out keeps them, and a deletion or a different account's sign-in erases them
(slices 8, 9 and 16, and `sign-in`'s slice 18).

**Apps.** Nothing. `settings-and-devices` gives this feature the Delete account row, under Privacy and last but one.
It is added in the slice that builds the screen, and hidden on `NO_SERVER`.

**Tests today.**
- `server/identity/delete_test.go` (five), `erasure_test.go` (every failure finishes).
- `server/replica/erase_test.go` (four).
- `server/store/store_test.go` (the boot erases; a boot that cannot erase fails).
- `server/flows/accountdeletion` (leaving Spaces; an owner refused).
- `server/flows/restore` (a deleted user stays deleted on a new volume).
- `server/billing/billing_test.go#TestErasingAnAccountLeavesNoCopyOfItsPurchaseToken`.

## What is wrong

The chief architect ruled four of this file's lines (the §7.7 steps and the deletion's token on 2026-12-07; the ID-5
reword, L28, and the REPLICA move, L27, on 2026-12-08, `architect-rulings-3.md`), and the owner ruled two (the phone's
data, H10, and the deletion copy, L9, in `decisions-2026-12-07-rulings.md`, with the phone sentence on 2026-12-08).
Carded so far: slices 1 to 12, 14, 16, 17 and 18. Slice 12 (V2-413) is closed by 40559fc70, which wrote the ruled
words. Still open: the Owner lines on the account's other phones and on Sentry's alert, neither blocking a slice.
Slices 13 and 15 stay uncarded: they wait on `sign-in`'s slice 18, which waits on its Chief architect line on
`data_owner`.

The owner's rulings of 2026-12-09 (SP-8, BI-4, BI-6; C46, C48, C49, C153; NF-1 and NF-4) change no slice of this
file and card nothing. `docs/product.md` as of 2026-12-10 already holds the second batch's G1: a liminal Space's
members read its memories by their words only, so NF-4 no longer says the read "awaits the owner". What they ask of
me is the review of a liminal Space's two free reads, below, with T11's words for the slice that opens them; and
SP-8's never-upgraded Space meets ID-5's refusal, an Owner line below. V2-408 gains a lapsed Space's case.

- **The erasure can run before the deletion has landed.**
  - Evidence: `queueErasure` makes the row due at once, inside the deletion's write, and the ticker wakes at the next
    commit. `AwaitLanded` runs only after that write, in the handler. T9 lists the residual: losing the host in that
    gap restores the account with its tenant file already erased.
  - Redesign: `Erasure.Run` first calls `AwaitLanded`, which returns once a copy holding every earlier commit has
    landed. The deletion committed before Run started, so the erasure never outruns it. The cost is one forced control
    pass per erasure. Slice 1 (V2-388) deletes T9's residual sentence.
    - `AwaitLanded` already bounds itself by `replica.LandedWithin`, which is 20 s.
    - `Run` bounds it tighter, by `closeWait`, so the one-row-at-a-time ticker is held no longer than `Close` holds
      it.
  - The same gap on the boot: `store.Open`'s `eraseDeleted` erases every logged deletion before serving, with no
    await. Take a deletion that committed on a host which restarts on its own volume before the next pass. The boot
    erases the file and its copy, and if the host is then lost before a pass, the restore brings back the account
    without its file.
    - It takes two failures in about 10 s, so it is rarer than the gap above, and slice 1 does not close it.
    - A fix runs one control pass before `eraseDeleted`. Then a boot with the bucket down fails to serve while a
      deletion is unfinished. That trade is mine to design next session.
    - Not carded. V2-388's builder writes in the commit body what they find. I add the T9 residual with the fix's
      design.
- **Control.db's part of the erasure belongs in the deletion's own transaction, not in deferred steps.**
  - Evidence: RFC §7.7 queues "memberships, owned Spaces and their cache rows, every chat epoch, then the tenant file"
    as deferred steps. The code runs only the last one. The cascade and the owner refusal already did the first two in
    the transaction. The rest are control.db rows, which one SQL statement each can delete.
  - Deferring them buys nothing, and costs three things:
    1. a deferred delete reaches the bucket only at the next pass, with no wait, so a suggestion's text built from
       the erased memories can outlive the deletion's answer in the backup;
    2. the queued row must carry the chat keys (`Erasure.chat_keys`, `ListUserChatKeys`), which T9 lists as a
       residual;
    3. a retry loop runs for work that cannot fail apart from its transaction.
  - Redesign: the deletion's transaction also deletes, by owner id, every cache row that a
    `suggestion_dependencies` or `suggestion_option_memories` row ties to the user. Then it deletes their
    `chat_epochs` rows. `AwaitLanded` then covers them. Deferred keeps the tenant file alone, because a file cannot
    join a transaction.
    - This is on V2-378's tables (Design, "what is missed"), so slice 4 needs V2-378.
    - `target_revs` and `replyable` then hold a canonical id and a message id, with no owner and no content. They
      stay, as the other members' rows do.
    - Slice 4 checks one case: a cache row whose target only the erased user's chat held. If V2-378's canonical id can
      be traced to that person, the row goes too.
  - This is `suggestions`' proposal (its "An erased member's ids outlive them"), and V2-374's second question, which is
    mine to rule. My answer: accepted, with one change: the delete runs in the deletion's own transaction, not a later
    one. It is safe only because an owner id is never reused (`TestSigningInAgainAfterADeletionMakesANewUser`). Once
    `suggestions`' slice 7 lands, the grant check also refuses a racing `Put` for a departed owner's chats, since
    their memberships went in the same commit. Until then nothing calls `Put`. Slice 4.
  - Deletes: `Erasure.chat_keys`, `ListUserChatKeys`, `queueErasure`'s read, `RequeueErasure`'s payload, the "every
    chat epoch" step, and V2-381's `erasure.go` bullet.
- **Chief architect: RFC §7.7's account-deletion steps.**
  - Step 1 also deletes the cache rows built from the user's memories, and the user's chat epochs. After V2-378,
    target revs hold no owner. Step 3 becomes the tenant file alone, run once the deletion has landed.
  - `suggestions`' V2-374 asks the security engineer the same erasure question. Its Notes point here, so that its
    answer 2 and this ruling say one thing.
  - 0015's comment "the rows outlive their owner's account" stops being true. `ForgetOwner`'s doc says why
    (slice 4).
  - Evidence and deletions are in the two lines above. It touches `suggestions`' tables, so it crosses a boundary.
  - Until it is ruled, nothing checks that a new control.db table is erased. Slice 5 is that check, and it lands
    after slice 4 so it needs no list of exceptions.
  Ruled (chief architect, 2026-12-07): accepted, with the line above it. control.db's rows can go in the deletion's own transaction, which `AwaitLanded` covers before the answer, so the deferred steps, the queued chat keys (`Erasure.chat_keys`, `ListUserChatKeys`) and their retry go, and step 3 is the tenant file alone, which `Erasure.Run` already is (`server/identity/erasure.go:81`). It is safe because an owner id is never reused; slice 4's done condition adds that no cache row left behind reads a deleted epoch (every row that depends on the user's chats goes in the same transaction). Slice 4 needs V2-378 (todo), whose tables it deletes from, and `suggest.ForgetOwner` is reviewed by `suggestions`' owner. RFC §7.7's steps, and §7.6's "a contributor deletes their account: bump every chat epoch" row, change in slice 4's commit; V2-374's answer 2 says the same.
  - Taken (2026-12-07): slice 4 is V2-408 (needs V2-378; `suggestions`' owner reviews `ForgetOwner`, and its done
    condition carries the no-deleted-epoch check), slice 5 is V2-409 (needs V2-408). V2-374's Notes now state answer
    2 as ruled, and V2-381's `erasure.go` bullet now points at V2-408 (its Goal and Done when follow).
- **Chief architect: RFC §7.7's "A Space owner deleting their account while members still pay" contradicts ID-5 and
  C126**, which block any Space owner. The code follows ID-5 (`authz.DepartSpaces`,
  `TestASpaceOwnerCannotDeleteTheirAccount`). Reword the line to ID-5's words. Open since V4-06's slice (a),
  2026-11-21. Still open on 2026-12-07 (L28 in `architect-rulings-3.md`'s later list). No slice waits on it: the
  reword is one RFC line, and slice 4's commit can carry it if it is ruled first.
  Ruled (chief architect, 2026-12-08): yes. RFC §7.7 now reads as ID-5 and C126 do, and as `authz.DepartSpaces`
  already does: a Space owner cannot delete their account until they transfer or delete each Space they own. §16's
  product line already said so. No slice; slice 4 carries nothing for it.
  - Taken (2026-12-09): read in RFC §7.7 as amended; nothing to card. V2-408's Notes name only the steps' change.
- **Chief architect: a REPLICA move leaves every deleted account in the old location.**
  - Evidence: `replica.Erase` reaches only the current `REPLICA`. `server/fly.toml`'s note asks a person to purge the
    old prefix, and nothing checks that anyone did. RFC §7.2 forbids deleting copies automatically. Open since
    2026-11-21 (`docs/scratch/review-2026-11-21/V4-06.handoff.md`).
  - I recommend (b).
    - (a) Keep the manual note as the control. It costs nothing. One forgotten purge brings every deleted account
      back on a restore from the old prefix.
    - (b) control.db records the `REPLICA` it last copied to. A boot whose `REPLICA` differs refuses to serve until
      `REPLICA_PURGED` names the old one. That is about 60 lines, and the operator can't forget the purge. Undo: drop
      the check.
  - Slice 14 if (b). Still open on 2026-12-07 (L27 in `architect-rulings-3.md`'s later list); slice 14 stays
    uncarded.
  - Ruled (chief architect, 2026-12-08): (b). An old prefix is the older backup RFC §7.2 forbids: a restore from it
    brings back every account deleted after the move, against ID-5 and the deletion screen's "backups within 24
    hours" (L9). The failure is a person forgetting a rare step, so the boot makes it unforgettable: control.db
    records the `REPLICA` it last copied to, and a boot whose `REPLICA` differs refuses to serve until
    `REPLICA_PURGED` names the old one, then records the new one. The server never deletes the old prefix itself (a
    copy leaves the bucket only through erasure). I considered having the boot list the old prefix instead of taking
    the operator's word; it cannot reach another bucket, account or endpoint, and a second path for those costs more
    than the word. `REPLICA_PURGED` is read once by `server/config`, and fly.toml's note becomes the procedure. RFC
    §7.2 gains the rule now. Slice 14 is yours to card (server-engineer); its tests cover a first boot, the same
    `REPLICA`, a move without and with `REPLICA_PURGED`, and a restore.
  - Taken (2026-12-09): slice 14 is V2-526, with the ruling's five cases and one more (a `REPLICA_PURGED` naming
    another location still refuses). Its table joins V2-409's kept group, whichever lands second.
- **Chief architect: a deletion's provider token should stay in the core.**
  - Evidence: V2-222 says Begin and Finish, for a `CONFIRM_DELETION` attempt, "answer the provider token to the
    caller instead of signing in". The core's caller is the app. V2-218's `FinishSignIn` answers no token, so either
    the token goes back to the app, or the path to `DeleteAccount` is unsaid. On the web flow, the core itself got the
    token from Google's token endpoint, so handing it to the app gives a SECRET to a layer that needs none.
  - Redesign: a `CONFIRM_DELETION` attempt's `FinishSignIn` sends `AuthService.DeleteAccount` itself, with the held
    nonce, then ends the session. V2-218's typed outcomes gain the deletion's: DELETED, OWNS_SPACE and NOT_YOU,
    beside CANCELED, REFUSED and UNREACHABLE. That is one round trip and one place that holds the token.
  - It changes V2-218 and V2-222 before either is built, so nothing is reworked. Deletes: the token in an answer, and
    a second core call.
  - The ruling on `sign-in`'s `SessionService` line (2026-12-04) makes the provider's token answer a boundary:
    `core/session/oidc`, with RFC §8.3's "Identity providers → core" row, landing in V2-224's first commit.
    - So on the web flow, the deletion's ID token enters the core through that boundary.
    - This redesign keeps the token there. Answering it to the app would send a SECRET back out across that boundary,
      to a layer that only draws.
    - I review that §8.3 row as the rulings' hand-off asks. That review is `sign-in`'s and needs no slice here.
  - V2-222's Notes point here, since its `CONFIRM_DELETION` line may change with the ruling.
  Ruled (chief architect, 2026-12-07): accepted. The provider token is a SECRET the core already holds behind the `core/session/oidc` boundary, and the app only draws, so answering it out would cross that boundary for nothing; one `FinishSignIn` that sends `DeleteAccount` is one round trip and one holder. Nothing built is reworked: V2-222 is done and `BeginSignIn` refuses the deletion purpose (`core/session/begin.go:27-32`). DELETED, OWNS_SPACE and NOT_YOU join V2-218's outcomes in slice 6's schema commit. Ending the session after DELETED forgets only what a sign-out forgets today; what else the phone erases is the open Owner line below.
  - Taken (2026-12-07): slice 6 is V2-410. It needs `sign-in`'s V2-224 (the web flow), since iOS confirms Google
    through the web flow and both edit `begin.go` and `finish.go`; the deletion branch sits where an ID token is in
    hand, so native and web share it. The schema commit adds a `Deleted` outcome and two `SignInFailure` values
    (OWNS_SPACE, NOT_YOU), reviewed by the contracts engineer. The Owner line below is ruled since; slice 16 (V2-412)
    adds the phone's erase after DELETED.
- **Owner: does deleting the account also erase the phone's chats, messages, contacts and network logins?** Asked
  2026-11-21, ruled 2026-12-07 below. Today only the server-side queue goes, so the next person to sign in on that phone sees
  the chats. That is `sign-in`'s sign-out Owner line too, and one answer serves both. I recommend (a).
  - (a) Unlink every network login and erase core.sqlite and the network files. WhatsApp drops the companion.
    Signing up again costs a relink. Undo: a slice, and that phone's history comes back only as far as WhatsApp
    re-syncs it.
  - (b) Keep the phone's data as built. Nothing to build, but the leak above stays. Undo: slice 9.
  - (c) A switch on the deletion screen, (a) by default. That is one more row to draw and test.
  - Ruled (owner, 2026-12-07): "erase on delete, & on sign-in of a different account". Erase the phone's chats,
    messages, network logins and core.sqlite when the account is deleted, and when a different account signs in on
    the phone. A sign-out by itself keeps the data (the same person signing back in finds it). Not one of the options
    above; `sign-in`'s and `settings-and-devices`' Owner lines carry the same ruling.
  - Taken:
    - This feature builds the erase, and `sign-in` calls it as well; `sign-in.md` ("Whose data the phone holds")
      says the same. Slice 8 (V2-406) empties core.sqlite's phone tables and classifies every table. Slice 9
      (V2-407) is the one function, `account.ErasePhoneData`: it unlinks every login through `linking`'s unlink, so
      WhatsApp drops the companion and each network's file goes with its last account (V2-176), then runs slice 8's
      erase. It neither starts nor ends a session.
    - A deletion calls it after DELETED, then `CloseSession` (slice 16, V2-412, after V2-410 and V2-407). A different account's sign-in
      calls it before `StartSession` (`sign-in`'s slice 18). A sign-out calls nothing: V2-222's `SignOut` already
      keeps the data.
    - The deleting phone erases at once. Another phone of the deleted account learns only `SignedOut` at its next
      call and keeps its data, signed out, until the next sign-in on it. That sign-in is always another account's,
      since a deleted id is never reused, so it erases first. Slice 13 writes it as T12's residual.
    - A failed or killed erase is finished by a second call. `data_owner` goes in slice 8's last transaction, so
      until the erase is whole the next sign-in still sees another account and erases again.
    - "contacts" in the question above are core.sqlite's `person` rows, which the erase takes; the phone's address
      book is never read.
- **Owner: should a deletion also erase the account's other phones at once?** Not blocking; the default below is
  built.
  - The ruling says to erase on delete. The deleting phone erases at once (slice 16). Another phone of the account
    learns only `SignedOut` at its next call: it shows Sign In and keeps the chats and logins on disk, unreadable in
    the app, until the next sign-in on it, which erases first. The Outcome's proof 7 shows this on the Pixel.
  - (a) As built: the other phone erases at its next sign-in. Nothing more to build. Its residual is in T12
    (slice 13). This is my default.
  - (b) The other phone erases when it learns its session was refused because the account is gone. The server would
    need to say "deleted" rather than "signed out" (a new detail beside `SignedOut`, RFC §7.7), and the core would
    erase on that detail alone. It costs a schema field, a server change, and one slice in the core. A Revoke from
    another phone must still keep the data, as a sign-out does. Undo: one slice.
- **Owner: what the deletion screen says, and how long it says erasure takes.**
  - ME-7 promises erasure "from backups too within the retention the deletion screen states". RFC §7.7 says there is
    no backup retention: the bucket is the only backup, and erasure removes its copy first.
  - Measured by reading the code: an erasure normally finishes within a minute of the answer (a tick, a `Close` of at
    most 10 s, one bucket delete). When the bucket or the file is held, retries back off to an hour and never stop,
    and `server/alert` logs late work after one hour.
  - Options. Each costs a copy change to undo.
    - (a) "Erased from our servers and backups within 24 hours. OpenAI may keep what it processed for up to 30 days."
      The one-hour alert leaves 23 hours to fix a stuck erasure.
    - (b) "within minutes". That is not true while the bucket is down.
    - (c) No time.
  - I recommend (a). The product steward rewords ME-7 and the pending copy with the answer (slice 12).
  - Ruled (owner, 2026-12-07): (a), "Erased from our servers and backups within 24 hours. OpenAI may keep what it
    processed for up to 30 days."
  - Taken (2026-12-07, L9 in `docs/scratch/decisions-2026-12-07-rulings.md`): slice 12 (V2-413) writes the words into
    ME-7 and NF-2 first; the screens (V2-414, V2-415) copy them from there. The 24 hours hold against the design only
    while three things stay true (the security engineer's line below): `REPLICA` has not moved unpurged (V2-526), the
    bucket's soft delete is off (V2-527), and the late-work alert, which fires at one hour while the retries never
    stop, reaches a person (V2-528, and the Owner line on Sentry's alert). If the phone's erase (the owner's other
    ruling) needs a sentence on the screen, V2-413 adds it as the steward's reading, which the owner may reword.
  - Done (2026-12-09): 40559fc70 wrote ME-7 and NF-2 as ruled, so V2-413 is closed by it.
  - Ruled (owner, 2026-12-08): keep the steward's sentence, "This phone's chats and linked accounts are erased too."
    NF-2 no longer marks it as the steward's wording, so V2-414 and V2-415 copy it as the owner's. The same day's
    SP-4 ruling (a Space's shared memories on the phone follow the chats: "lifecycle follows chats, removed if
    different account signs in") puts whatever the phone holds of them in `ErasePhoneData` (slices 8 and 9).
- **Security engineer: ME-7's 24 hours hold only while three things stay true, and no check holds any of them**
  (V2-413's check, 2026-12-08).
  - What holds, read from the code: control.db's rows go in the deletion's transaction, and `AwaitLanded` keeps the
    answer until the bucket's control.db, one object overwritten whole with no versions, holds the deletion. The
    tenant file and its copy go in the deferred erasure, which never gives up. `MeasureAge` counts from when the row
    first fell due, which neither a retry (`ClaimDeferred`) nor the boot's `RequeueErasure` resets, so the late-work
    alert fires one hour in. A pass's snapshot left by a killed process goes at the next boot (`removeLeftovers`).
  1. **A REPLICA move.** The old location keeps every account's copies, deleted ones included, until someone purges
     it by hand ("a REPLICA move leaves every deleted account in the old location", above). Until slice 14 lands, a
     move makes the 24 hours untrue for every account. Once it lands they hold as far as the operator's word that
     `REPLICA_PURGED` names a purged location.
  2. **The bucket's soft delete.** Tigris keeps a deleted object for 7 to 90 days while a bucket's soft delete is on
     (https://www.tigrisdata.com/docs/buckets/soft-delete). It is set per bucket and is off unless turned on, but
     Tigris documents no S3 call that reads it, and the restore drill checks only versioning (T9). Proposed fix: the
     drill reads the setting through Tigris's own API and fails while it is on. Until then T9 names it.
  3. **The alert reaching a person.** `SENTRY_DSN` is optional outside dev (`server/config`), so a deployment without
     it logs a stuck erasure and tells no one; staging's `server/fly.toml` sets it. Whether Sentry's alert reaches a
     person is the Sentry project's setting, which the repo does not hold. Proposed fix: require `SENTRY_DSN` outside
     dev.
  - Not a break today: the erasure misses `suggestion_cache` and its sibling rows (Design, "what is missed"), but no
    product code writes them. It stays true only while V2-408 lands before `suggest.Put` has a caller.
  - Taken (2026-12-09), one ticket each:
    1. V2-526 is slice 14, as the chief architect ruled L27 (b).
    2. V2-527 (slice 17). Tigris documents no S3 read of the setting, only its CLI and dashboard, but it does document
       listing soft-deleted objects over S3 (`?versions` with `X-Tigris-Soft-Delete: true`). So the drill tests the
       property, not the setting: after phase 5 erases its synthetic deleted users, nothing of their keys may be
       listed as deleted. The builder first proves the listing tells on from off on two throwaway buckets, and stops
       here if it cannot.
    3. V2-528 (slice 18) requires `SENTRY_DSN` in production only. Staging already sets it and the drill proves it
       takes a report; requiring it on staging would make every `server/harness/host` boot need a DSN. Whether
       Sentry's alert then notifies a person is the project's setting, outside the repo: the Owner line below.
- **Owner: does Sentry tell you when the server logs an Error?** Not blocking a slice. A stuck erasure logs "deferred
  work is late" at one hour, which `server/sentry` sends as an event; ME-7's 24 hours assume a person sees it within
  23 hours. Sentry notifies only as the project's alert rules say, and the repo cannot read them. Asked: confirm the
  project's issue alert emails you (or turn it on) for staging-v3 and, later, production. Undo: none needed.
- **Security engineer: a liminal Space's two free reads** (`spaces-and-billing`'s hand-off of 2026-12-10, as
  `authz`'s reviewer: its Chief architect line on a Space starting liminal, items (2) and (2a), and its slice 6).
  - What opens: a liminal Space's members get `suggestions`' `Get` of stored options and `authz.ReadMemoryWords`
    (the words-only search, `memories`' slice 26), on membership and the chat assigned by its owner, paid or not.
    `ReadMemories`, `Process`, `Generate`, `Ask` and every embedding stay paid. V2-446 refuses Accept on an unpaid
    Space (`ErrNotPaid`).
  - Does the reading open a risk the owner should weigh first? No. The owner ruled it (G1, BI-6, C153: "keep them
    indefinitely"), and it keeps C12 whole. Read in `server/authz/authz.go` (`decide`): Assign, SetSelectAll,
    Leave, RemoveMember and Delete are decided by membership or role, never by `ListFunding`, so every revocation
    works in a lapsed Space as in a paid one. With Accept refused while unpaid, a liminal Space's readers can only
    leave. What is new is the residual, not a new risk: these reads have no end but a revocation. It goes in T11.
  - Accepted, with these conditions on slice 6 (and on V2-446 for the third):
    1. One paid test. T11 says `ListFunding`'s paid test is the only one. The words read uses that query's rows with
       the paid test as one computed column, or one parameter, never a copy of the query without it.
    2. GetState's `funded` and `Process` stay paid. A flow test shows a chat assigned only to a liminal Space absent
       from `funded` and refused `Process`, so the phone uploads no raw content for it (NF-1, C153).
    3. Accept and any other path that adds a member refuse an unpaid Space. `Join` goes with V2-439; if it outlives
       that slice, it refuses too.
    4. The words search opens another owner's tenant file only through `Data.Tenants`, so the erasure's `Close`
       reaches it (T9). Its query travels as `sensitive.Text`, in memory only, as Space search's does. A test shows
       no call to the model stub on that path.
    5. Slice 6's flow test adds an unassign in a lapsed Space: the next `ReadMemoryWords` and `Get` are refused, and
       `suggestions`' condition 1 deletes the affected cache rows with no entitlement check.
  - T11, in slice 6's commit (the owner confirmed the reading, and slice 6 changes `authz.Check`, the two conditions
    for rewording it). Its sentence "Check lets a member read another's memories of a chat only while both are
    members, the Space is paid for and the owner assigned that chat to that Space, one by one or by Select All"
    becomes: "Check lets a member read another's memories of a chat by their meaning (`ReadMemories`, through which
    suggestions and Ask read them) only while both are members, the Space is paid for and the owner assigned that
    chat to that Space, one by one or by Select All; by their words alone (`ReadMemoryWords`), and the options
    already stored (`Get`), on the same terms paid or not, with no model call. A Space not paid for accepts no
    member, so its readers can only leave." The residual gains: "A lapsed Space's members keep those two reads with
    no end (BI-6, SP-8). Only the chat's owner unassigning it, a member leaving or being removed, the Space's
    deletion, or an account's deletion ends them, and none of these needs a payment." I review that commit.
  - For `suggestions`' owner, the rewording of condition 4 that your slice 28 waits on. Condition 4 (my ruling of
    2026-12-09 under your Security engineer line) stands for every path but one. For `Get` of stored options alone,
    the grant is membership and each dependency `(owner_id, chat_key)` assigned by its owner, paid or not: the same
    decision as `ReadMemoryWords`, from the same `ListFunding` read and the same clock read. The recorded chat epochs
    and target revision must still match. `Put`, `Generate`, `Ask` and the eager run keep the paid decision, so an
    entitlement lapse still stops every write at the clock read. Please copy it under your line as the ruling's
    amendment. Slice 28 also needs one erasure case: a member of a lapsed Space deletes their account, and the
    other member's phone drops every held option built from their memories at its next `Get` (V2-408 deleted the
    rows, so `Get` answers none, and your slice 12 drops an id answered with none).
  - The gap until slice 28: slice 12's core asks nothing for an unpaid Space and keeps its held options. The
    deleting member's departure leaves the other member's own chat assigned, so the held state still lists it. A
    lapsed Space's phones then keep options built from a deleted member's memories, against the Outcome's proof 5,
    until slice 28 makes the core ask `Get` there too. Not a server copy, so ME-7's 24 hours still hold. Slice 13's
    T12 names it as a residual if slice 28 has not landed by then, and slice 15's proof 5 is recorded in a paid
    Space.
- **Owner: may deleting an account also delete a Space that was never upgraded?** Not blocking a slice. ID-5 refuses
  any Space owner, and `authz.DepartSpaces` does. Since SP-8, a Space exists, liminal, from New Space's Name step,
  and one never upgraded lives indefinitely. So a person who started a Space and never paid cannot delete their
  account until they delete that Space. ID-5's text then tells them to cancel a store subscription they never had.
  Such a Space seats its owner alone (SP-8), so no one else loses anything with it.
  - (a) As built: refused; the OWNS_SPACE button opens the Space screen, where its owner deletes it. Nothing to
    build.
  - (b) The deletion also deletes each never-upgraded Space the person owns, in its own transaction, with that
    Space's link and waiting requests. A paid or lapsed Space still refuses. One server slice (`DepartSpaces`,
    `risk: high`) and one case in V4-06's flow. Undo: one condition.
  - (c) As (a), but OWNS_SPACE leaves out the store sentence for a never-upgraded Space. One condition per app.
  - I recommend (b): it is the only one where a person who never paid deletes their account in one step. Meanwhile
    (a), which V2-414 draws.
- **Nothing makes a new table part of the erasure.**
  - Evidence: 0015 added four tables naming an owner with no cascade, and the erasure missed them. Only a review would
    have caught it. On the phone, `recent_search`'s place in the forget rests on `search`'s own note. `suggestions`'
    and `memories`' phone rows will rest on theirs.
  - The rulings of 2026-12-04 add tables on the phone that hold a person's data:
    - `media`, with its files under `<data>/media/`. Its ruling says "the cache comes with its erase", on
      `media-and-chat-info`'s slice 4 and `chat-list`'s `FetchMedia`.
    - `recent_search`, "erased with the person's data".
  - Slice 8's lists hold both, so neither rests on review.
  - Redesign: two arch tests, each classifying every table of its file and failing on any table it has not classified.
    1. control.db (slice 5): every table either cascades from `users` (checked through `PRAGMA foreign_key_list`),
       is deleted by owner id in the deletion's transaction, or is kept on purpose, with its why. V2-219 adds no
       table: the bypass reads the caller's `users` row (proposal 0051).
    2. core.sqlite (slice 8, V2-406): every table is the session's, forgotten when any session ends; the phone's,
       erased on a deletion or a different account's sign-in (the owner's ruling); or the store's own, kept with its
       why.
  - This is the "type or lint over review" my role asks for.
- **Only review keeps every opener of a tenant file on the server's one `Tenants`** (T9's residual).
  - Evidence: `store.NewTenants` is exported, and so is `store.OpenTenant`. Outside `server/store`, only tests call
    either: `identity/erasure_test.go:140` and `search/search_test.go:90` for `NewTenants`; the harness and four tests
    for `OpenTenant`. A product caller of either would make a second set of handles, and `Close` would not reach it.
  - Slice 2 (V2-389) unexports `NewTenants`. The two tests take `Data.Tenants` from `store.Open`, through one helper in
    `server/harness/disk`.
  - `OpenTenant` keeps its review.
    - `lint.yml`'s `analyzers` have no setting that holds a named function's callers to a list of paths. Read on
      2026-12-06: boundary, bypass, content, interceptors, networks, panics, refusals, tables, logging, listed, tap,
      climb, places, verbs and layers.
    - `tap` and `logging` each pin one named function to one place. Neither takes a list. `places`' lists say where a
      revealed value may go, not who may call a function.
    - So slice 2 adds no rule, and T9 keeps a narrower residual, naming `OpenTenant` alone.
  - For the tooling engineer: one analyzer setting, "these functions are called only from these paths", would hold
    `store.OpenTenant` to `server/store`, `server/harness` and `_test.go` files. It may serve `tap`'s and `logging`'s
    cases too. When it exists, one line in `lint.yml` drops T9's residual. It is not carded here.
- **V4-06 is four merged slices and a list of leftovers.**
  - Its Done when asks for "an L5 test" that kills the host at each step. No L5 suite is needed for that:
    `server/flows/restore` already loses a host and restores a new volume from the bucket through `server/harness/host`.
  - Redesign: V4-06 becomes slice 3, that flow test, and keeps its id because V4-09, V4-11 and V4-12 need it.
    It is rewritten, retitled and needs slice 1 (V2-388). No other ticket names this feature, so none is dropped.
  - Its other notes are answered in this file or moved:
    - V2-02's shared group across two logins and V2-72's `person` rows go to `linking`, which owns unlink. By the
      owner's ruling, the phone's erase drops them too (slice 9).
    - The `NewTenants`, `deferred` kinds and test-map nits are done or in slice 2.
- **The threat table has no row for the phone.**
  - Evidence: V4-06 cites "product.md's T12". The table ends at T11. V2-110 says no row covers erasure on unlink. T9
    still says "No client calls account deletion yet".
  - Each slice drops the T9 residual it closes, in its own commit. Slice 13 adds T12, covering what sign-out,
    deletion and unlink leave on the phone, and drops T9's "No client" sentence.
- **V2-131's ruling on `server/replica/erase_test.go`'s four tests.** They stay beside their file: each tests `Erase`,
  erase.go's one function. The billing erasure test is billing's to rule. I have not read its body.
- **For `settings-and-devices`' owner.**
  - Slices 10 and 11 add the Delete account row with their screens: V2-414 and V2-415, carded 2026-12-07 after the
    token ruling and the copy ruling. I added both to V4-05's `needs`, as this line asked; nothing else of V4-05
    changed.
  - The owner's ruling on the phone's data lets you draw Sign out over `sign-in`'s `SignOut` as built: a sign-out
    keeps the phone's data, and this feature adds nothing to it.
  - V4-05's `needs` no longer name V4-06, which is right: V4-06 is now only slice 3, the lost-host flow test.
  - The deletion copy and erasure time you handed me are the Owner line above, ruled 2026-12-07, and slice 12
    (V2-413).
- **For `suggestions`' owner.**
  - The §7.7 line is ruled as proposed (2026-12-07), so V2-381's `erasure.go` bullet moved to slice 4 (V2-408), which
    does that work in the deletion's transaction through `suggest.ForgetOwner`, which you review. I rewrote V2-381's
    bullet to point at the ruling, and its Goal and Done when to match (its Done when now asks for a `Put` for a
    deleted member's chat writing nothing, which your grant check gives). The rest of its body is yours.
  - V2-374's Notes state answer 2 as ruled; its other answers are untouched.
  - `suggestions.md`'s "`account-erasure` (V4-06) runs the erasure steps" should name V2-408, not V4-06. V4-06 is
    now only the lost-host test.
  - V2-408 and V2-381 both edit `server/suggest/queries.sql`; neither needs the other, and the second to land keeps
    the first's code.
- **For `sign-in`'s owner.** `DeleteAccount`'s re-confirmation is slices 6, 10 and 11, carded 2026-12-07 as V2-410,
  V2-414 and V2-415. V2-410 needs your V2-224 (the web flow): iOS confirms Google through it, and both edit
  `core/session/begin.go` and `finish.go`. V2-224 should keep refusing `CONFIRM_DELETION` on the web, as V2-222 does
  natively; V2-410 lifts both refusals. V2-414 needs V3-02 and V2-415 needs V2-225, reusing your provider sheets as
  they are.
  - From `sign-in`'s owner (2026-12-07), on the owner's ruling above: this feature builds the phone's erase (slice 9)
    and `sign-in` calls it. Build it as one core function that unlinks every network login, empties the networks'
    tables and their media, and deletes every `networks/<name>.sqlite`, and that neither starts nor ends a session:
    a deletion calls it and then `CloseSession`; `sign-in`'s slice 18 calls it on a different account's sign-in and
    then `StartSession`. It must be safe to run again after a kill. Slice 8 lists `sign-in`'s new `data_owner` table
    (the user id whose data the phone holds) as kept at the session's end and deleted by the erase. `sign-in.md`
    ("Whose data the phone holds") says the same; its slice 18 is carded once slice 9 is.
    - Answered: agreed, as built in slices 8 (V2-406) and 9 (V2-407). Slice 9 is carded, so slice 18 can be, with
      `needs` V2-404 and V2-407. The function is `account.ErasePhoneData`; `core.go` hands it to `core/session` as a
      function value. `data_owner` belongs in V2-406's phone group, deleted in the erase's one transaction, so a
      killed erase leaves the old id. Slice 18 lands after V2-406, so it makes that one edit to the erase: the table
      in V2-406's list and its delete in `Store.ErasePhoneData`'s queries. Please allow it in slice 18's "Must not
      change: the erase itself"; it is the only change to the erase slice 18 makes. It returns nil only once nothing
      is left, so slice 18's "a failed erase starts no session" needs nothing more from it.
    - From `sign-in`'s owner: taken, ids and order included. Slice 18 stays uncarded only on `sign-in.md`'s Chief
      architect line on `data_owner` (a new core.sqlite table changes RFC §5.4); its needs will be V2-404, V2-405
      and V2-407.
  - From `sign-in`'s owner (2026-12-08, "A sign-out drops the deletes owed to the server"): slice 18 moves `forget`
    from V2-406's session list to its phone list, so `ErasePhoneData` gains one delete, with me as slice 18's
    reviewer; if V2-406 lands after V2-345, list `forget` in the phone group from the start.
    - Answered (2026-12-09): agreed, and I review your slice 18. One change to the second half: V2-406 lists
      `forget` in the session's group, beside `plan`, until your slice 18, whichever of V2-345 and V2-406 lands
      first. V2-406's test checks the session's list against `forgetSession`'s queries, and `forgetSession` deletes
      `forget` until your slice 18 stops it; listing it as the phone's before then would make the lists say what the
      code does not.
    - `memories`' owner has since answered your `plan` question (2026-12-09, its line for you): keep `plan`, `upload`
      and `edit` beside `forget`, so a session's end forgets only the held state. Your slice 18 then moves all four
      from V2-406's session group to its phone group and adds their deletes to `Store.ErasePhoneData`; its text names
      only `forget`, so please widen it and its "Must not change". V2-406's Notes say so.
    - Once your slice 18 stops the session's forget of `plan` and `upload`, a deletion empties them only through
      `ErasePhoneData`, so V2-410's "uploads, plans and the state are empty" after DELETED holds only with V2-412.
      Please make your slice 18 need V2-412 as well; I review that too.
- **For `search`'s owner.** Slice 7's flow test shows `recent_search` empty after a deletion, through the shared
  forget. V2-285's migration puts `recent_search` in V2-406's session list, or V2-406's test fails it.
- **For `media-and-chat-info`'s owner.** Its slice 4's migration puts `media` in V2-406's phone list, and its files
  under `<data>/media/` join `Store.ErasePhoneData`'s delete-after-commit in the same slice.
- **For `first-run`'s owner.** Answered (2026-12-09): `setup_screen` (V2-286) is in V2-406's phone group with your
  why; whichever of the two lands second adds it, as V2-286 and V2-406 both say.
- **For `notifications`' owner.** `notice_shown` (V2-493) is in V2-406's phone group, whichever lands second. T6 is
  already rewritten in `docs/product.md` to L38's relay, with its residual and a Pending clause; I drop the clause in
  V2-498's branch, as your slice 26 says, so it needs no ticket here.
- **For `memories`' and `suggestions`' owners.** `edit` (V2-348) and `forget` (V2-345) sit in V2-406's session group
  beside `plan` until `sign-in`'s slice 18 moves the four to the phone group. `reply_flag` and `reply_options`
  (V2-384) are in its phone group (SP-4, 2026-12-08). Each lands by "whichever lands second".
- **For `spaces-and-billing`'s owner.** V2-439 drops `space_invites`, so it leaves V2-409's kept list, whichever of
  the two lands second (V2-409's Notes say so).
- **For `linking`'s owner.** The ruling "last account deletes and reopens `networks/<name>.sqlite`" asks for a security
  review of the `core/lifecycle` method. I give it when that method is built (V2-176). Slice 9 (V2-407) unlinks every
  login through V2-110's unlink, so it needs V2-176 and runs no second erase path. A sign-out no longer touches
  linking's unlink: the owner's ruling keeps the data.

## Slices

Done (V4-06's split, the record is in their commits):
- (a) The deletion transaction, `deletion_log`'s finished mark and the replica wait: a474de8f1.
- (b) The resumable deferred erasure: daa255995.
- (c) `Close` bounded by `closeWait`, and one `Tenants` from `store.Open`: 4836b69c0. `secure_delete` was already on
  in 94c65e0d6.
- (d) The core forgets the queue and the held state, with the checkpoint, before the token changes: 5d19208d8 and
  9005257f9.

Next, in order. Every server and core slice that changes code touches a custody file, so it is `risk: high`, runs on
the big model and gets my blocking review; slice 7 only adds a test case and slice 18 only a configuration
requirement, so they run on the small model. The app
slices and slice 12's copy run on Sonnet, and the app slices pass the art director. A slice that closes a T9 residual
drops that sentence from `docs/product.md` in its own commit.

1. **The erasure waits for the deletion to land.** **V2-388**, server-engineer, risk high.
   - Recipe: `add-test`, with the failing test first, beside the file.
   - Files:
     - `server/identity/erasure.go`: `Erasure` takes an `await func(context.Context) error`. `Run` calls it first,
       under `closeWait`, as it bounds `Close`. `AwaitLanded` bounds itself by `replica.LandedWithin` (20 s), but the
       ticker runs one row at a time, so the tighter bound keeps every doorbell behind it waiting no longer than for
       `Close`.
     - `server/server.go`: passes `copies.AwaitLanded`.
     - `server/identity/erasure_test.go`: a case where the await fails or times out, with `server/harness/bucket`'s
       `Landing` as the await.
   - Done when:
     - a unit test shows a failed await leaves the tenant file, its copy and the row unfinished;
     - the next Run, once landed, erases;
     - T9's "The erasure can run before the deletion's answer" sentence goes;
     - `mise run check` passes.
   - Must not change: `DeleteAccount`'s answer path, `replica.Erase`'s order (copy, then file), `deferred`'s
     backoff, or the boot's erase (What is wrong's second gap).
2. **One set of tenant handles, by the compiler.** **V2-389**, server-engineer, risk high. Needs V2-388, since both
   edit `erasure_test.go`.
   - Recipe: `add-test`. It is a move, and the existing tests prove it.
   - Files:
     - `server/store/tenants.go`: `NewTenants` becomes `newTenants`.
     - `server/identity/erasure_test.go` and `server/search/search_test.go`: take `Data.Tenants` from `store.Open`
       over a temporary data directory, through one helper in `server/harness/disk`.
   - `lint.yml` has no rule kind that limits a function's callers (What is wrong). So `OpenTenant` keeps its review,
     and this slice adds no rule.
   - Done when:
     - no package outside `server/store` can name `NewTenants`;
     - T9's "Only review keeps every opener" sentence is narrowed to `OpenTenant`;
     - `mise run check` passes.
   - Must not change: `Tenants.Close`'s contract or `closeWait`.
3. **V4-06, rewritten: the host lost at each step of a deletion.** **V4-06**, server-engineer, with me, risk high.
   Needs slice 1 (V2-388).
   - Recipe: `add-test`, a flow in `server/flows/accountdeletion` over `server/harness/host`, shaped like
     `server/flows/restore`. The composed server replicates to a directory, so the directory's permissions make the
     bucket refuse a pass or a delete. `server/harness/bucket` is a unit-test stand-in for `AwaitLanded`, and it
     cannot do this.
   - Case 1 refuses only control.db's copy and leaves `tenants/` deletable, so it fails on the code before slice 1.
   - Ana's tenant file is written by `server/harness/disk`, since no mounted handler creates one. The seed must land
     before each case starts.
   - Lose the host, then boot a new volume from the bucket, in three states of the bucket:
     1. it holds no control.db copy with the deletion, so the deletion answered Unavailable. After the restore, the
        account and its tenant file are both back, whole, and a retry of the deletion finishes it;
     2. it holds the deletion and still holds the tenant file's copy, as when the bucket refused the erasure's delete.
        The boot erases the copy and the file before it serves;
     3. it holds the deletion and no tenant copy. Nothing of the account comes back.
   - In states 2 and 3, the dev account signs in with a new id, the old id has no file and no copy, and GetState shows
     none of its Spaces.
   - If permissions cannot hold a pass or refuse a delete reliably, add that hook to `server/harness/host` in a
     preparatory commit.
   - Done when the three cases pass, and T9's "account deletion by its wait alone, until V4-06's test" clause goes.
   - Must not change: the server's code. A failure here is a bug for slice 1's owner, written under What is wrong.
4. **Control.db's part of the erasure goes in the deletion's transaction.** **V2-408**, server-engineer, risk high.
   `suggestions`' owner reviews the `suggest` function. Needs `suggestions`' V2-378 (the tables it deletes from). The
   chief architect's ruling on §7.7 (2026-12-07) is its design.
   - Recipe: `add-test`.
   - Files:
     - `schema/server/v1`: reserve `Erasure.chat_keys`, in its own first commit.
     - `server/suggest/queries.sql` and `suggest.go`: `ForgetOwner(ctx, tx, user)` deletes every cache row that a
       `suggestion_dependencies` or `suggestion_option_memories` row ties to the user, then the user's `chat_epochs`
       rows. `target_revs` and `replyable` hold no owner after V2-378, and stay. Its doc says why that is safe: an
       owner id is never reused, and the deletion's commit takes the memberships the grant check reads.
     - It also checks whether a cache row whose target only the user's chat held can be traced to them through
       V2-378's canonical id. If it can, `ForgetOwner` deletes that row too, and the commit body says how.
     - `server/identity/delete.go`: calls it before `DeleteUser`.
     - `server/identity/erasure.go`: drops the chat keys, and the comment on steps it does not run.
     - `server/store/control/queries.sql`: drops `ListUserChatKeys`.
     - RFC §7.7's steps as ruled, in this slice's commit, and T9's chat-keys residual.
   - Done when:
     - a unit test in `server/identity` deletes an account with cache rows built from its memories, including another
       member's rows that depend on them, and finds none of them and no epoch row of it;
     - the same holds for the rows of a Space whose entitlement has lapsed (BI-6 keeps them indefinitely, so the
       deletion is their only end): `ForgetOwner` reads no entitlement;
     - no cache row left behind reads a deleted epoch (the ruling's added condition);
     - the deletion of an account with 5,000 chats and 10,000 cache rows is timed, and the number goes in the commit
       body. Over 500 ms, stop and write it under What is wrong.
   - Must not change: `Put`'s or `Find`'s checks, or `AwaitLanded`'s place after the write.
5. **Every control.db table is classified for erasure.** **V2-409**, security-engineer (me), with the tooling
   engineer, risk high. Needs slice 4 (V2-408), so it lands with no exceptions.
   - Recipe: `add-tool-test`. The model is `tools/lint/door`, which prepares SQL on the migrated control.db.
   - Files: a new `tools/lint/erasure` package, holding the list. Each table goes in one of three groups:
     - cascades from `users`: the test follows `PRAGMA foreign_key_list` up to `users`. 0016's linked-account
       endpoints are here, through push registrations;
     - deleted in the deletion's transaction, by V2-378's tables:
       - `suggestion_dependencies`, `suggestion_option_memories` and `chat_epochs` by owner id;
       - `suggestion_cache` through them;
       - `suggestion_options`, which cascades from the cache;
     - kept on purpose, each with a one-line why: `deletion_log`, `deferred`, `store_events`, `sign_in_nonces`,
       `space_invites` until V2-439 drops it, `spaces`, `space_usage`, `space_links`, `entitlements`, `target_revs`
       and `replyable` (a canonical id and a message id, with no owner), and slice 14's replica location (V2-526).
   - Check `deferred` by reading its handlers: whether a doorbell keyed by a deleted device finishes or retries. If it
     retries forever, write it under What is wrong.
   - Done when the test fails a fixture migration adding a table with an `owner_id` and no cascade, main passes, and
     `mise run check` passes.
   - Must not change: any migration, or `door`.
6. **The core's deletion, in the core's own API.** **V2-410**, core-engineer, risk high. `sign-in`'s slices 3 to 5
   (V2-218, V2-221, V2-222) are done; it needs `sign-in`'s slice 8 (V2-224, the web flow), which iOS confirms Google
   through and which edits the same two files. The chief architect's token ruling (2026-12-07) is its design. It
   forgets only what a sign-out forgets; slice 16 adds the phone's erase.
   - Recipe: `add-core-service`. The flow test comes first, in a new `core/flows/accountdeletion`, against the strict
     stub server.
   - Files:
     - `schema/core/v1/session.proto`: `FinishSignInResponse`'s outcome gains `Deleted`, and `SignInFailure` gains
       OWNS_SPACE and NOT_YOU (V2-218 carries none of them). This goes in its own first commit, with `mise run gen`.
     - `core/session/begin.go`: the attempt keeps its purpose; `CONFIRM_DELETION` begins, native or web, only while a
       session is held.
     - `core/session/delete.go`: a `CONFIRM_DELETION` attempt's Finish sends `DeleteAccount` with the held nonce
       (`core/sync`'s client gains it), then calls `CloseSession`.
     - `core/session/finish.go`: branches on the attempt's purpose.
   - Done when the flow test shows:
     - DELETED empties the keychain (token and provider), the stream reads `SIGNED_OUT`, and uploads, plans and the
       state are empty;
     - OWNS_SPACE and NOT_YOU leave the session and the stream as they were;
     - Unavailable leaves the session, and the retry, answered with `SignedOut`, ends it;
     - no answer and no log line holds the sentinel token (`shared/harness/sink`).
   - Must not change: `core/sync/session.go`'s forget-then-token order, or `sign-in`'s `SIGN_IN` path.
7. **Recent searches leave with a deletion, by test.** **V2-411**, core-engineer, small model (a test case only).
   Needs slice 6 (V2-410) and `search`'s slice 6 (V2-285).
   - Recipe: `add-test`.
   - Files: `core/flows/accountdeletion` gains a case seeding `recent_search`.
   - Done when the flow test shows it empty after a deletion.
   - Must not change: `forgetSessionWindows`' callers.
8. **Every core.sqlite table is forgotten with the session, erased with the phone's data, or kept for a stated
   reason.** **V2-406**, security-engineer (me), risk high (an erase). Needs nothing.
   - Recipe: `add-test`, failing test first; `tools/lint/door` is the model for asking SQLite what a statement
     touches.
   - Files: `core/store/queries.sql` (the erase's deletes), `core/store/erase.go` (`Store.ErasePhoneData`, one
     `Store.Erase`), and `core/store/erase_test.go` (the three lists and the two tests).
   - The test reads the migrated store's tables (`PRAGMA table_list`; `message_fts`'s shadow tables go with it) and
     fails on any table in no list or in two, and on a list its queries do not reach:
     - the session's, deleted by `forgetSession` at every session end: `plan`, `upload`, `server_state`;
       `recent_search` once V2-285 adds it; and `memories`' `forget` (V2-345) and `edit` (V2-348) until `sign-in`'s
       slice 18, which moves `plan`, `upload`, `edit` and `forget` to the phone's list (a session's end keeps the
       memory queue as it keeps the chats; `sign-in`'s and `memories`' rulings, 2026-12-08 and 2026-12-09), with my
       review;
     - the phone's, deleted by `ErasePhoneData`: `account`, `chat`, `person`, `message`, `reaction`, `receipt`,
       `history`, `draft`, `outbox`, `message_fts`; and, once they exist, `sign-in`'s `data_owner` (its slice 18),
       `media` with its files under `<data>/media/` (`media-and-chat-info`'s slice 4; its ruling says the cache comes
       with its erase), `first-run`'s `setup_screen` (V2-286: which first-run screens this phone passed, so the next
       account starts first run from the start), `notifications`' `notice_shown` (V2-493) and `suggestions`'
       `reply_flag` and `reply_options` (V2-384, SP-4);
     - the store's own, kept with a why: `search_rebuild` and `schema_migrations`.
   - Each later table joins a list in whichever of its ticket and V2-406 lands second.
   - Done when a fixture table fails it, a dropped delete fails it, main passes, and a store seeded with
     `sink.Sentinel` holds no phone row and no sentinel in core.sqlite or its WAL after `ErasePhoneData`.
   - Must not change: what `forgetSession` deletes, `Store.Erase`, any migration.
9. **Erasing the phone's data unlinks every account and leaves core.sqlite and the network files empty.**
   **V2-407**, core-engineer, risk high, with my blocking review. Needs V2-406 and `linking`'s V2-176 (and so V2-110
   and V2-175).
   - The owner's ruling, as one function both callers share: `core/account/erase.go`,
     `(*account.Service).ErasePhoneData`, in this order:
     1. `linking`'s unlink (V2-110) of every login bridgev2 holds, with `LogoutRemote`, so WhatsApp drops the
        companion; V2-176's `core/lifecycle` method removes each `networks/<name>.sqlite` with its last account. I give
        that method its security review when it is built;
     2. the same unlink's retry for any account row left without a login;
     3. `Store.ErasePhoneData` (slice 8), whose transaction deletes `data_owner` last of all.
   - It neither starts nor ends a session and calls nothing on our server. It returns nil only once nothing is left;
     on an error a second call finishes it, and the caller starts no new session first.
   - Nothing calls it in this slice. Slice 16 and `sign-in`'s slice 18 do.
   - Done when a unit test over the fake phone, two accounts linked with sentinel content, finds every phone table
     empty, no network file, no sentinel in core.sqlite or its WAL, and no companion on the fake phone; offline, the
     same but the companions; a stopped erase finished by a second call; and a link after the erase links.
   - Must not change: `Unlink`, V2-176's method, `Store.ErasePhoneData`, `forgetSession`, the keychain.
10. **The Delete account screen and its row, on both apps.** **V2-414**, ios-engineer, Sonnet.
    - Needs: slice 6 (V2-410); slice 12 (V2-413), whose words it copies; `settings-and-devices`' V2-366 (both apps);
      `sign-in`'s slices 9 (V3-02, iOS sign-in) and 7 (V2-225, Android sign-in), whose provider sheet and credential
      request it reuses. The copy is ruled (2026-12-07).
    - No end-to-end run in the slice: the dev provider has no deletion, so slice 15 proves it on staging.
    - Recipe: the feature shape V2-366 uses on each app, and `add-snapshot-test`.
    - Files: `ios/Packages/Features/Settings`: a Privacy row "Delete account" (last but one, hidden on `NO_SERVER`),
      and one `@Observable` model and view for the screen.
      - Android: `android/feature/settings`, the same row, one `ViewModel` and one screen, routed from `android/app`.
    - The screen:
      - what goes and what stays, in the ruled copy;
      - a destructive "Delete account" button that opens the provider the session names (`ObserveSession`);
      - the outcomes:
        - DELETED: the root follows `ObserveSession` to Sign In, and the screen draws nothing of its own;
        - OWNS_SPACE: ID-5's text, with a button to `spaces-and-billing`'s route;
        - NOT_YOU: "Use the {provider} account you signed in with.";
        - CANCELED: nothing;
        - REFUSED and UNREACHABLE: an inline line, with the button live again.
    - Done when snapshots and Roborazzi boards in light, dark and the largest text pass, VoiceOver and TalkBack read
      each control, and the art director passes it.
    - Must not change: any other Settings row, or the core.
11. **Merged into slice 10** (V2-415, dropped 2026-12-09): one session builds both apps.
12. **ME-7 and the deletion copy.** **V2-413**, done: 40559fc70 wrote the words as ruled, the owner's phone sentence
    included, so the ticket is closed by it.
    - Files: `docs/product.md`. ME-7 says how long erasure takes, not a backup retention, and NF-2's pending copy is
      replaced by the ruled words (the owner, 2026-12-07).
    - Done when ME-7 and NF-2 hold the ruled words exactly and NF-2's line is no longer Pending; slices 10 and 11
      copy from there.
13. **The phone's threat row.** security-engineer (me). After slices 6, 9 and 16 (V2-410, V2-407, V2-412), and
    `sign-in`'s slice 18. Not carded: `sign-in`'s slice 18 is no ticket yet, as it waits on `sign-in.md`'s Chief
    architect line on
    `data_owner`.
    - Files: `docs/product.md`:
      - a new T12, "A signed-out, deleted or unlinked account's data stays readable on the phone": what each of the
        three erases, the checkpoint, NF-3's backup exclusion, and the owner's ruling of 2026-12-07 as the control (a
        deletion erases the deleting phone; a different account's sign-in erases before its session starts). Its
        residuals: a sign-out keeps the data on the phone, signed out, by the ruling; and another phone of a deleted
        account keeps its data until the next sign-in on it;
      - T9 drops "No client calls account deletion yet".
      - NF-3 is already settled (40559fc70: "no app-level encryption except the session token, sealed as T1 says"),
        so this slice only checks T12 agrees with it.
    - Done when every sentence names the code or test that holds it.
14. **A REPLICA move refuses to serve until the old location is purged.** **V2-526**, server-engineer, risk high. The
    chief architect's L27 ruling (b), 2026-12-08, is its design. Needs nothing.
    - Recipe: `add-test`, a flow in `server/flows/restore` over `server/harness/host`.
    - Files: a control.db migration with one row for the last `REPLICA`; the boot's check in `server/server.go`'s
      `Run`, right after `store.Open` (which opens control.db, where the record lives) and before the passes start
      or the server listens; `server/config` (`REPLICA_PURGED`); `server/fly.toml`'s note as the procedure; T9. The
      second of V2-388, V2-526 and V2-527 to land keeps the others' T9 sentences.
    - Done when, by flow tests: a first boot records and serves; the same `REPLICA` serves; a new `REPLICA` without
      `REPLICA_PURGED` refuses, naming the variable and no location; with it naming the old location, serves and
      records the new one, and the next boot without it serves; one naming another location refuses; a restore from
      the new location serves. T9's REPLICA residual narrows to the operator's word.
    - Must not change: `Erase`, the restore's order, or what a pass copies. The server never deletes or lists the old
      location.
15. **The Outcome's evidence.** security-engineer, with the device-lab engineer and the product steward. Not carded:
    it waits on slices 1 to 14, 16 to 18, and `sign-in`'s slice 18 (not yet a ticket).
    - Needs slices 1 to 14 and 16 to 18, `sign-in`'s slices 11 (O-18) and 18, the iOS install on the owner's phone
      (V1-23), and a staging restore drill (V4-12's runbook) that passes slice 17's check.
    - Done when each of the Outcome's seven items has a recording or a log line linked from ME-7 and ID-5.
16. **A deletion erases the phone's data.** **V2-412**, core-engineer, risk high, with my blocking review. Needs
    slices 6 and 9 (V2-410, V2-407).
    - Recipe: `add-test`, failing flow test first, in `core/flows/accountdeletion`.
    - Files: `core/session/delete.go`: after our server's success, `ErasePhoneData`, then `CloseSession`, then
      DELETED. An erase that fails
      still ends the session, since the account is gone; the next sign-in on the phone is another account's and
      erases again (`sign-in`'s slice 18). `core/core.go` passes `account`'s `ErasePhoneData` to `core/session` as a
      function value (proposal 0030 item 4), as `sign-in`'s slice 18 also needs; whichever lands first adds it.
    - Done when the flow test, with a linked account on the fake phone, finds after DELETED every phone table empty,
      no network file, no companion on the fake phone, the keychain empty and the stream `SIGNED_OUT`; OWNS_SPACE,
      NOT_YOU and Unavailable erase nothing; an injected erase failure still reads `SIGNED_OUT`.
    - Must not change: the erase, slice 6's outcomes, or `sign-in`'s `SIGN_IN` path.
17. **The restore drill fails while the bucket keeps an erased copy as a soft-deleted object.** **V2-527**,
    server-engineer, risk high (the bucket's credentials, and erasure's backups). Needs nothing.
    - Recipe: `add-test`. Reference: `replica.ReadVersioning` per bucket kind, and the drill's phase 7, through its
      agent.
    - Files: `server/replica` gains a listing of a key's soft-deleted versions (`ListObjectVersions` with
      `X-Tigris-Soft-Delete: true` on that request alone; none for a directory); the drill checks it after phase 5 for
      each synthetic deleted user and prints the count in phase 7; T9.
    - First, two throwaway buckets (soft delete on, off) prove the listing tells them apart, with the output in the
      commit body. If it cannot, stop and write it here.
    - Done when a unit test over a stub S3 endpoint shows the header on that request alone, the drill passes on
      staging, and T9's "nothing reads that setting" becomes the drill's check, with "between drills" as the residual.
    - Must not change: `Erase`, `Remove`, the restore, or any other phase.
18. **A production server refuses to boot without `SENTRY_DSN`.** **V2-528**, server-engineer, small model. Needs
    slice 14 (V2-526), since both edit `server/config` and its generated `.env.example`.
    - Recipe: `add-test`, beside `server/config/config_test.go`.
    - Files: `server/config/config.go` (`SENTRY_DSN` needed in production; its doc says why: a late erasure must
      reach a person), `.env.example` by `mise run gen`, and every test that loads a production config, which gains a
      DSN that reaches no real project.
    - Done when a production config without it fails `Load` naming the variable, staging and dev without it load, and
      `mise run check` passes.
    - Must not change: what `server/sentry` sends, or any other variable's requirement.
