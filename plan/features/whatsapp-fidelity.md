---
id: whatsapp-fidelity
kind: feature
owner: mautrix-engineer
status: building
---
## Outcome

"The chat on my phone is the chat in WhatsApp. Every message is there once, in order, from the right person. When
someone edits a message I see the new words and 'Edited'. When a message is deleted for everyone I see 'This message
was deleted', and when I delete one for me on my phone it's gone here too. Disappearing messages disappear. When I read
a chat here, the people who wrote to me see blue ticks on everything I hadn't read, and when I read it on my phone the
badge here clears. My unread counts, my ticks and the little grey lines (a call, group renamed, timer turned on) are
the ones WhatsApp shows. It stays connected when the phone sleeps, changes network or kills the app, and catches up
on what I missed, once."

Proof, on a real phone of each platform linked to the test number's WhatsApp, with the test number's primary on the
Android emulator beside it (D8; C130: human pace, one chat at a time). The other side is the owner's own WhatsApp
account (ruled 2026-12-07), which only sends and is never linked here. Its number is only in
`docs/scratch/owner-contacts.md` (git-ignored): it is never written into a committed file, a commit, a file name or a
log, and screenshots and recordings that show it stay in a git-ignored `docs/scratch/` folder. A builder adds it to
the test number's DM and group from the primary, writes what the owner sends, and to which chat, as Owner steps under
"## Owner actions due" in `docs/scratch/dispatch/digest.md`, and parks until the owner says it is sent. In one DM and
one group with the test number:
- before our phone links, the owner sends one message and the primary sends 30 short fillers after it, so the first
  backfill (20) leaves it out; after the link, the owner replies to it, and sends a text, a formatted text and a
  voice note; edits one; deletes one for everyone; reacts; rings once and hangs up;
- in the group, the owner renames it, changes its photo and turns on disappearing messages; the primary removes the
  owner and adds them back (two accounts are all there are; a third member's ticks are slice 28's, over the fake);
- on the primary, delete a message for me, mark a chat unread, read another.

Then lock our phone for an hour, toggle airplane mode, and kill the app twice (a swipe, and `adb shell am kill` or
`devicectl` mid-sync). Screen recordings of our app and the primary side by side show the same messages in the same
order, each once; "Edited" and "This message was deleted" exactly where WhatsApp shows them; the deleted-for-me message
gone; the same system lines; the same unread counts and ticks. Opening a chat with five unread in our app turns all
five blue on the sender's phone, which the owner reports as an Owner step (read receipts on, on both sides). The owner
repeats it on the owner's own phone in the G4 walkthrough.

What can run before the screens, and what waits on them:
- WhatsApp's own behaviour on each question this file leaves to the product steward, read off the primary with the
  owner sending: slice 29, now.
- The core's half on the real network: the script above, recorded through devclient on the test number with the owner
  sending, replayed through mautrix-whatsapp (slice 30). It needs V2-107.
- On screen, both platforms, with the sleep, network and kill steps: slice 22. It needs the chat screens
  (`conversation`, `chat-list`), the link screens (`linking`) and the install on the owner's iPhone (V1-23).
Until each lands, the core's half is proved over the fake WhatsApp (`core/harness/phone`).

## Design

As built on 2026-12-08, on mautrix-whatsapp v0.2611.0, mautrix-go v0.33.0 and whatsmeow 19d61352436f, each with
the carried patches below.

- **The shape (RFC §5.3).** WhatsApp reaches the core only as bridgev2 events. `core/networks/whatsapp` gives
  mautrix-whatsapp's connector with its config overrides (`config/config.go`, golden-diffed in
  `config/testdata/upstream.diff`), the liveness probe (`probe.go`, whatsmeow's keepalive) and what the phone holds of
  each chat's history (`history.go`). `core/bridge` is the Matrix side: bridgev2 calls it, and it writes core.sqlite.
  Nothing outside `core/networks` names WhatsApp.
- **Messages** (`core/bridge/intent.go#intent.SendMessage`, `bridge.go#Connector.BatchSend`, `write.go`):
  - a new part becomes a `message` row keyed by its chat, source id and part (`arrivalWrite.insert`); `from_me` is
    bridgev2's decision (the user's intent), never an id comparison of ours;
  - `buildContent` keeps the body, sanitized markup and the media fields; a reply keeps the copy of its target the
    network carried (patches mautrix-go 0001 and mautrix-whatsapp 0005), unless the chat holds the target deleted;
  - only `m.room.message` and `m.sticker` make rows (`isTimelineType`); a poll vote and the like make none;
  - an event with no `MessageMeta` is "a notice of bridgev2's own" and writes nothing (`intent.go:81`).
- **Edits.** An `m.replace` overwrites the part's text, markup and media and sets `edited_ts` (`writePartEdit`). The
  timeline shows `edited` from it. An edit the network made itself (`com.beeper.dont_render_edited`: a late decrypt,
  a media retry) rewrites the content and leaves `edited_ts` alone (`RewritePart`).
- **Removals.** Every redaction of a part goes through `Connector.erase`, and `writeRedaction` is the one place a
  removal is known, three ways: `DontRenderPlaceholder` (a delete for me, a disappeared message) deletes the part's
  row (`DeleteMessagePart`); a raw `com.beeper.view_limited` marks a view-once part opened (`MarkPartOpened`);
  anything else keeps a tombstone (`MarkPartDeleted`: `deleted`, content cleared). The message's reactions go once
  none of its parts is left live, or when a view-once is opened (`DeleteMessageReactions`), and `ForgetCopiesOf`
  clears each reply's copy; the WAL is truncated after
  (`TestADeletedMessagesTextLeavesCoreSQLiteAndItsWAL`). A remove whose target the phone never held redacts the
  target's deterministic event id (mautrix-go 0002), so replies still forget it. A redaction of a reaction deletes its
  row. mautrix-whatsapp 0011 and mautrix-go 0005 set the placeholder flag for a delete for me and a disappeared
  message.
- **Reads, the user's.** bridgev2 calls the user's `MarkRead` for a read on another device, and for a backfill whose
  chat is read (`BatchSend`'s `MarkReadBy`, or `markBackfillReadUpTo` from mautrix-whatsapp's `ReadUpTo`).
  `writeReadTo` sets the chat's unread to `CountUnreadAfter` the part and marks received parts read. A part the user
  sent, from any device, reads the chat up to it (`arrivalWrite.updateChat`, one rule since V2-234). `MarkUnread` sets
  `marked_unread`, and mautrix-whatsapp 0012 calls it for a mark-unread on the primary.
- **Reads, a contact's.** A ghost's `MarkRead` upserts a `receipt` row; in a DM it moves the user's parts to read
  (`writeReadBy`). In a group nothing moves. A delivery (`SendMessageStatus` with `DeliveredTo`) moves a sent part to
  delivered, in any chat.
- **Reads from this app.** `Connector.ReadViaOutbox` writes the read and queues an `m.receipt` through the door. No RPC
  calls it yet (`MarkRead` is `sending`'s slice 16, V2-193). mautrix-whatsapp sends a read for each message after
  bridgev2's read position (`user_portal.last_read`), which every read of the user's moves forward: from Matrix, on
  the primary, and a backfill's read state (mautrix-go 0004, mautrix-whatsapp 0010; V2-68).
- **Unread count.** `arrivalWrite.updateChat` adds the parts received after where the chat ended before the write
  (`NoteMessages`). Backfill older than that end never counts.
- **Chat state.** `roomState` keeps the name, avatar, room type and RoomFeatures. `TagRoom` pins and archives,
  `MuteRoom` mutes. Members (`GetMembers` answers none), topic, power levels, the disappearing timer and pinned
  messages are not kept. `MarkTyping` keeps nothing.
- **Connection** (`core/lifecycle`, owned by `app-lifecycle`; the network side is this feature's). `Foreground`
  connects, or probes every login with whatsmeow's keepalive (patch whatsmeow 0001) and resets on a failure;
  `NetworkChanged` resets; a reset reconnects a client asleep in its backoff at once (patch whatsmeow 0004, V2-117).
  Every bridge state reaches `SendBridgeStatus`, which keeps only its `StateEvent` and the login's name.
- **History.** The backfill queue runs uncapped and manual, 20 messages at first per chat (the owner's ruling,
  2026-12-07; `bridge.InitialBackfill`, which is 50 until slice 34 lands), older on demand (`config.BuildBridge`);
  a lost blob is asked for again (mautrix-whatsapp 0008, whatsmeow 0005). `UnreadHoursThreshold` is 0, so no
  backfill is force-marked read for its age (CH-1). `history-ring` owns what is drawn of it.
- **Carried patches (17):** mautrix-whatsapp 0002, 0005, 0006, 0008–0012; whatsmeow 0001, 0003–0005; mautrix-go
  0001–0005. whatsmeow 0002 and mautrix-whatsapp 0007 went with the account-wide full-history link (`linking`'s
  V2-436, cff7ce2c9). mautrix-whatsapp 0012 is a backport of a change upstream merged (`befe5f4`, after v0.2611.0),
  dropped at the bump to the first release holding it; the other 16 are "Upstream: not sent". By the owner's ruling on O-2 (2026-12-07), nothing goes upstream
  until the app is fully built and the owner has verified each bug; we carry them meanwhile.
- **Apps and server.** Both apps' design systems draw `deleted`, `edited` and the ticks (`Bubble.swift`, `Bubble.kt`),
  but no screen shows a chat yet. The server serves `DeleteSource` (`server/chats/forget.go`), and nothing in the core
  calls it.
- **Tests.** Through mautrix-whatsapp over the fake: `core/flows/phonesends`, `core/flows/appsends`, `core/flows/chats`,
  `core/networks/whatsapp/whatsapp_test.go` (quotes, LID, reset), `history_test.go` (chat-state pins and archives,
  pairing history). Against a stand-in network on real bridgev2: `core/bridge/intent_test.go` and `bridge_test.go`
  (reads, receipts, deletes, edits, tags). The fake records each read the client sends (`ListReads`), serves the
  delete-for-me and mark-unread app-state mutations, and serves no group receipt (`receipts.go#ServeReceipt`).

**Kept, with evidence:**
- bridgev2 decides who sent what, and the Matrix side never compares ids: it is RFC §1.2's first defect fixed
  (`TestWhatThePhoneSendsShowsAsTheUsersOwn`, `TestTheConnectorKeepsPhoneSendsByLID`).
- The tombstone with no content, through `erase`: C21 custody, and WhatsApp's "This message was deleted".
- A reply's carried copy (mautrix-go 0001, mautrix-whatsapp 0005): WhatsApp draws a quote from it even when the phone
  never held the target.
- whatsmeow 0001 and 0004: `Foreground`'s probe and a fast reconnect have no other way in (RFC §5.6).
- `identity_change_notices` stays off, as upstream ships it: WhatsApp's "Show security notifications" is off by
  default too.

## What is wrong

- **V2-255's baseline and replay need updating.** V2-485 (`a6cebe186`) made `GetPowerLevels` return the stored
  room levels and the bot's level. bridgev2 uses them to apply partial updates, including reopening an
  announcement group. Slice 10 still specifies an empty answer. With `AutoJoinInvites`, `createMatrixRoom`
  supplies `BeeperInitialMembers`, `Invite` and `PowerLevelOverride` to `CreateRoom`, and `syncParticipants`
  sends later membership and power-level changes through `SendState`. The reviewed `pairing-history` recent
  chunk has 24 LID conversations and zero groups. The fake serves group notifications, and its IQ handler
  returns 501 for the group-info query that `GetChatInfo` uses when importing a group. Preserve the landed
  room rules and specify group evidence through a new recording or the group-info fixture in slice 28.
  Both the existing room-rules test and the pairing-history replay pass at V2-255's starting tip.
  Answered (mautrix-engineer, 2026-12-11): slice 10 keeps V2-485's room rules and `AutoJoinInvites`, and its group
  evidence is neither a new recording (that waits on V2-107 and the owner) nor slice 28's group-info answer (V2-272
  waits on V2-255 through V2-256 and V2-257). The fake already makes a group the way the connector learns of one
  when the account is added: `ServeGroupCreated` reaches mautrix-whatsapp's `handleWAJoinedGroup`, whose
  `ChatResync` carries the whole `wrapGroupInfo`, so bridgev2 makes the room with no group-info query; and
  `ServeGroupRemoved` of a contact reaches `syncParticipants`. So the member rows are proved over those two in
  `core/networks/whatsapp`, not in the pairing-history replay, which keeps its 24 DMs and asserts nothing about
  members. A group in a recording (slice 30, V2-425) proves them again when it lands; the group-info query stays
  slice 28's, for a group first seen through a member's message. Read for the roster (corrected by the ruling below):
  the core has a double puppet, so bridgev2's `getIntentAndUserMXIDFor` states the account's member as the user
  alone (`max_member_sync` stays upstream's -1, so every member is stated). The user's membership stays on `chat`,
  every row is another member, and slice 12 counts every row. For `media-and-chat-info`'s
  owner: its slice 14 and V2-313 still say "Must not change: `GetPowerLevels`' empty answer", which V2-485 ended.
- **Slice 10's own-ghost row never comes: the core has a double puppet** (V2-255, mautrix-engineer, 2026-12-12). The
  answer above reads the roster "with no double puppet", but `Connector.NewUserIntent` (`core/bridge/bridge.go`)
  answers the user's intent with no token, so `User.DoublePuppet` is never nil and `getIntentAndUserMXIDFor`
  returns at `intent != nil` for an `IsFromMe` member: bridgev2 states the account as `UserID` alone, never as its
  own ghost, both in `createMatrixRoom`'s roster and in `syncParticipants`. mautrix-whatsapp sets `IsFromMe` from
  `IsOwnJID`, which is true wherever `IsThisUser` is, so for WhatsApp the `own` column and the `IsThisUser` call
  that sets it are always false. Built on `t3/v2-255-a-chat-keeps-its-members-2` as designed otherwise: over the
  fake (`TestAWhatsAppGroupKeepsItsMembersAndTheirRoles`) the group made with the account and two contacts has two
  rows (the admin at 50, the member at 0) and the account on `chat` (membership, `own_level`); after
  `ServeGroupRemoved` of a contact, one. The Done-when's "three rows, the own ghost marked" then "two" cannot hold.
  To rule: (a) drop `own` (V2-257 counts every row; the account's role is `chat.own_level`), or (b) keep it as a
  guard for a network whose own member misses `IsFromMe`. I lean to (a). Either way the ticket's "Who is a row"
  note and the 2026-12-11 answer above carry the false premise, and slice 12 (V2-257) should count every row.
  Ruled (chief architect, 2026-12-14, standing in for this file's owner): (a), drop `own`.
  - The double puppet is the core's design (`NewUserIntent`), so bridgev2 states the account as the user alone, and
    the user's membership and level live on `chat` (`own_level`). Every `chat_member` row is another member, and
    V2-257 counts every row.
  - (b) would keep a column that is always false, for a connector that misses `IsFromMe` on its own member. That
    would be an upstream bug, fixed upstream, never guarded here.
  - `TestAWhatsAppGroupKeepsItsMembersAndTheirRoles` pins it. If the own ghost ever came back as a row, the group
    would have three rows, not two, and the test would fail.
  - Drop the column, its sqlc override, the `IsThisUser` call and the `login` parameter it needs. Keep `findChatLogin`
    only if a gone login must still write no member.
  - The branch's migration is `0019_chat_member.sql`, but main is at `0024`, so it takes the next free number when it
    rebases.
  - Slice 10 below and V2-255's Done-when now say two rows, then one.
- **The first read in this app turned only the last few seconds blue.** Shipped (V2-68, a9fe55161): mautrix-go 0004
  moves `user_portal.last_read`, forward only, on the user's own remote read, a backfill's `ReadUpTo` (also before the
  batch) and a backfill sent `MarkRead`; mautrix-whatsapp 0010 answers a position before the batch when more are
  unread than it holds (`history_test.go#TestAFirstReadHereReadsEveryMessageTheUserHadNotRead`). What stays wrong:
  - A chat with more unread than its first backfill brings: the older unread the queue brings later sit before the position, so a
    read here sends them no receipt and their sender keeps grey ticks. Slice 13 (V2-268) makes mautrix-whatsapp's
    answer the position from the unread count, not from the batch, and its test covers it.
  - `callReadReceiptHandler` still writes the position unconditionally (upstream `Put`), so a read here of an older
    message after the primary read a newer one moves it back; the next read resends receipts (harmless duplicates).
    Left as upstream has it; 0004 could route it through `AdvanceLastRead` too.
  - A catch-up after a restart (a forward fetch with an anchor) still answers no position when more are unread than
    it brings: they may be messages the portal holds, which a position before the batch would skip (0010 limits its
    answer to the first batch). Slice 13 records whether the count-based position answers it too.
  - Not proved over a real phone or the test number, and the fake serves no group receipt, so a group's per-sender
    reads are untested. Slice 30 records both on the test number, with the owner's account reading.
  - The test sits in `core/networks/whatsapp/history_test.go`, not `core/flows/`: it needs `linkHistory`'s
    pairing-history fixtures, which no harness package offers yet, and it reads through the Matrix side's
    `ReadViaOutbox`, which no core RPC serves until `ChatService.MarkRead` (V2-193). Slice 36 (V2-505) moves it then,
    over slice 32's helpers.
- **An unread count is a count of rows, and backfilled history never adds to it.** `updateChat` counts only parts
  after where the chat ended before the write. A chat with 30 unread whose first backfill brought 20 shows 20 for good,
  though the queue later brings the other 10. Redesign, ruled: the chat keeps the user's read position, and unread is
  what it received after that position, recomputed on every write that touches the chat. This deletes `NoteMessages`'
  unread sum and `arrivalWrite.before`'s part in unread (slice 13).
  - When the phone's unread count exceeds the first batch, mautrix-whatsapp gives no `ReadUpTo`, and a position just
    before the batch (slice 8) is later than the true one. Even given one, `markBackfillReadUpTo` calls `MarkRead` only
    on a held part at or before it, and none is held. So the Matrix side takes the position as a time through an
    optional `MatrixAPI` interface beside `StreamOrderReadingMatrixAPI` (`portal.go:4078-4084`), and mautrix-whatsapp
    computes it from the conversation's unread count and the phone's buffered messages, not from the batch.
  - `chat-list`'s slice 1 (V2-234) has landed on today's anchor; slice 13 (V2-268) now waits only on slice 32 (its
    flow test uses `pushReceived` from the harness) and slice 34 (the first backfill's size its test is written to).
- **The first backfill is 50 messages; the owner ruled 20** (2026-12-07, a digest line). `bridge.InitialBackfill`
  (`core/bridge/bridge.go`) sets bridgev2's `MaxInitialMessages` and mautrix-whatsapp's
  `Backfill.Threads.MaxInitialMessages` (`config/config.go`), so one constant changes: slice 34 (V2-490). Slice 13's
  test, the Outcome's fillers and slices 22 and 30 are written to 20 now; slice 30 waits on slice 34 so its recording
  links at 20.
  - Line for `history-ring`: slice 34 here changes the constant, so your own return on the ruling need not card it;
    what is drawn of the first screen stays yours.
- **A removal left "This message was deleted" for a delete for me, a disappeared message and an opened view-once.**
  Shipped (V2-248, 5656f37a1; V2-250, d44fc8f4c): `writeRedaction`'s three ways (Design), with mautrix-whatsapp 0011
  and mautrix-go 0005 setting the flag; over the fake, `history_test.go`'s
  `TestADeleteForMeOnThePhoneLeavesNoTraceOfTheMessage`, `TestADisappearingMessageLeavesNoTraceOnceItsTimerRunsOut`
  and `TestADeleteForEveryoneOnThePhoneLeavesItsTombstone`. What stays open:
  - bridgev2 ignores a delete for me in a shared portal (`portal.Receiver == ""`) with more than one login
    (`portal.go#handleRemoteMessageRemove`, `findOtherLogins`). Answered by the chief architect's split-portals ruling
    in `linking` (2026-12-07): once `more-networks` slice 14 turns split portals on, every portal has a receiver and
    this branch cannot be reached. No slice here.
  - The connector test covers a received message in a DM. The fake also serves a group member's and the user's own
    (`app_state_test.go`), and mautrix-whatsapp resolves the sender the same way, but no test goes through it. Slice
    30's group case records one.
  - Read from code, not run (`portalbackfill.go:478-591`): a disappearing message from history disappears at its
    timestamp plus the timer, so an expired one would be redacted right after the backfill writes it, showing
    briefly. Whether the phone sends expired messages in history at all is unchecked: slice 30 records it. If it
    does, bridgev2 skipping a backfill message already past `DisappearAt` is an upstream line, sliced then.
- **A delete leaves what WhatsApp may not.** Slice 5 deletes a removed message's reactions and clears every reply's
  quoted copy, the custody-safe side. WhatsApp's disappearing-messages FAQ says a reply's quoted text can remain
  after the message disappears, and a delete for me may leave quotes too. Slice 29 reads both off WhatsApp (its (a)
  and (b)); keeping a copy would be one branch in `writeRedaction`, sliced on the answer.
- **A whole-row delete can leave an unread badge.** `DeleteMessagePart` removes the part, and the history count
  follows it through `message_count_delete`, but the current incremental `chat.unread` has no delete path. Slice 13
  (V2-268) recomputes after a whole-row delete as well as after an arrival.
- **The app's message summary cannot express an opened view-once part.** The store marks the part opened
  (`MarkPartOpened`), but `core/store/summary.go` serves the media kind only. Line for `conversation` and
  `media-and-chat-info`: carry the opened state through to the bubble.
- **The fake serves almost nothing a contact does.** `ServePhoneMessage` takes only the primary's own DMs, every
  `Serve*` refuses while the companion has no socket, and there are no calls, typing, groups or group receipts. So
  slices 9, 11, 12 and 16 test at the Matrix side against a stand-in network, and slices 26 to 28 bring the fake up
  and prove them through mautrix-whatsapp; slice 18 waits on 26. Slice 30's recordings, from the test number with the
  owner's account sending, give the same behaviours a real counterpart once V2-107 lands; a slice proving through the
  connector after them may replay a recorded case instead of extending the fake.
- **"Mark as unread" on the primary read the chat here.** Shipped (V2-251, 43fb5ea06): upstream had already merged
  the change (mautrix/whatsapp#1104, `befe5f4`, 2026-11-30, after v0.2611.0), so mautrix-whatsapp 0012 is a verbatim
  backport, dropped at the bump to the first release holding it. Lesson, now in every upstream slice's notes: read
  upstream main before writing a patch.
- **Behaviour tests sit in `core/networks/whatsapp/history_test.go`.** V2-251's review moved its test to
  `core/flows/phonesends` (`TestAChatMarkedUnreadOnThePhoneIsUnreadHereUntilItIsMarkedRead`, over
  `core/harness/phone/history.go`), as proposal 0029 places a behaviour. The delete-for-me, disappearing,
  delete-for-everyone and first-read tests are behaviour tests in the same wrong place. A flow cannot read the core's
  log, so moving them loses their "nothing logged an error" checks unless the harness gets one (the Chief architect
  line below, ruled 2026-12-08: it does). Slice 32 moves the three removals and slice 3's old-chat test; slice 36
  moves the first read once a flow can read. From now on every slice here names a `core/flows/` folder for a behaviour, never `history_test.go` or
  `whatsapp_test.go`.
- **Notices.** `conversation` left me the call on what the store keeps ("No notice reaches the timeline"). There are
  two kinds, and today they are handled the other way round from what the timeline needs.
  - bridgev2's own notices carry no `MessageMeta`: its error notices (`portal.go#sendRemoteErrorNotice`), the
    disappearing-timer notice (`DisappearingMessageNotice`) and message-status notices. `intent.go:81` drops them.
    **Decision: keep dropping them.** They are bridgev2's English about the bridge, and WhatsApp shows none of them.
    What WhatsApp shows of the same change (the timer, a rename, a member) comes from the room state bridgev2 sends
    with it, which slice 11 turns into timeline events with an actor and a time.
  - The network's own `m.notice` parts carry meta and become ordinary rows that count as unread. They are two sorts
    under one msgtype, with nothing upstream to tell them apart but the English body:
    - messages upstream could not show: an unknown type, the one-time-passcode placeholder, a failed media or vcard
      upload, a live location's start (`wa-misc.go:44-76`, `wa-media.go:63, 155, 482`, `wa-contact.go:43`,
      `wa-location.go:96`). WhatsApp shows the real message as a bubble from its sender, and it counts;
    - system lines: a history notice, a contact's timer change, "pinned a message", "kept a message"
      (`wa-misc.go:178, 209, 325, 348`). WhatsApp draws these centred, and as far as anyone has looked, does not count
      them. Slice 29 (c) reads it off WhatsApp.
  - A call is a text from the caller, "Incoming call. Use the WhatsApp app to answer.", with its `BeeperActionMessage`
    dropped (`handlewhatsapp.go:668-686`, `content.go#convertContent`). Only the offer is bridged: `CallTerminate` and
    `CallAccept` are ignored (`handlewhatsapp.go:100`), so whether it was missed is unknown.
  - **Decision, ruled:** a row keeps its kind: message, notice (an `m.notice` part, which counts), call (from
    `BeeperActionMessage`, voice or video, no outcome), or event (room-state changes). Calls count as unread, events do
    not. Slice 9 builds the kinds and gives `MessageSummary` the kind too, so the inbox can word a call; slice 11
    adds events, and keeps them out of the inbox's preview and order until `chat-list` decides them.
  - Line for `conversation`: most `NOTICE` rows stand for a real message from a person (the first list above), which
    WhatsApp draws as that person's bubble. I'd draw `NOTICE` as a bubble with upstream's body and `TimelineNote` only
    for `CALL` and `EVENT`; the component is your call by the ruling. Upstream's system-line notices become `EVENT`
    rows in slice 25 (the pin's in slice 31). The history notice already carries a `BeeperActionMessage`
    (`message_history_notice`), so slice 9 must not read every action message as a call.
  - A call's outcome is an upstream change too and has no slice until the product steward shows WhatsApp's call rows
    matter for G4 (slice 29 (e): missed, declined and answered rows, and which count).
  - Found building slice 9 (V2-254, 2026-12-10): **upstream never says whether a call is by video.**
    `handleWACallStart` gets `""` for a one-to-one `CallOffer` (`handlewhatsapp.go:97`) and `evt.Type` for a group's
    `CallOfferNotice` (`:99`), which is `"group"`; the media is in whatsmeow's `CallOfferNotice.Media`
    (`"audio"`/`"video"`), and a `CallOffer` carries it only in its `Data` node. So `call_type` never names a medium,
    and a group call's body reads "Incoming group call". `CallStart.medium` is `CALL_MEDIUM_UNKNOWN` unless
    `call_type` is `"voice"` or `"video"` (`core/store/summary.go#callMedia`; mautrix-meta's call logs name it), so
    the fix is upstream alone: a mautrix-whatsapp patch in which `handleWACallStart` passes the media (`"voice"` for
    audio) for both events. The review of V2-254 proposed it too. Next free slice; it needs slice 27's
    fake call offer to prove it, and the product steward's slice 29 (e) to say whether G4 needs it.
  - From V2-254's review (2026-12-10), two decisions it declined, with why. (1) `buildSummary` does not take the row's
    kind, so each read sets the line's kind and the call action stays the summary's sign of a call: with
    `kind corev1.RowKind` as a parameter, the audit fails ("core/store/summary.go:27:6: buildSummary maps between
    generated types by hand (mappers)"); a suggestion asks the mappers rule to count an overridden column's enum as
    a row. (2) The schema commit keeps the core's MESSAGE fill: without it, core/store's inbox tests fail ("the apps'
    decoders refuse the update: missing core.v1.MessageSummary.kind"), so it is what the check needs (RFC 8.1).
  - Also from slice 9: the core's runs (`core/store/timeline.go#isSameRun`) still join a call or a notice to the
    sender's messages around it. The ruling has `conversation` end a run at any row that is not a message, and the
    core decides runs, so its slice 18 changes `isSameRun` (whether a `NOTICE` joins is its call). Rows written before
    migration 0018 are all `message`, a call among them, since nothing in such a row tells it apart; they stay
    searchable and in memory windows. A reply's carried copy of its target is a message's: no kind is kept for it.
- **Groups never show read or delivered ticks right.** `writeReadBy` moves nothing in a group, and a delivery to one
  device makes a group message delivered. WhatsApp turns a group message blue once every member has read it. The
  Matrix side keeps no members to count against. Slices 10 and 12.
- **Room state the chat shows is dropped:** members, topic, admins, the disappearing timer, pinned messages
  (`state.go#roomState.readEvent`). Slice 10 keeps members; topic, admins and timer are `media-and-chat-info`'s slice
  14, which I build after slice 10 (its owner cards it).
- **No pinned messages reach the store** (answering `conversation`'s "No pinned-message banner"). There is no
  pinned-events state to keep: mautrix-whatsapp sends a WhatsApp pin only as an `m.notice` "Pinned a message" that
  replies to its target (`wa-misc.go#convertPinInChatMessage`), with no expiry, and bridgev2 v0.33 has no
  pinned-messages field in `ChatInfo` nor a remote pin event. A banner needs an upstream change: the pin as a typed
  event carrying its target and expiry, which the core keeps per chat and serves on `ChatRow`. It is slice 31, after
  slice 29 (d) lists WhatsApp's pin rules (how many, how long, what an expiry leaves). `conversation`'s ask was for
  "bridgev2's pinned-events state"; there is none, so slice 31 is the route, and `conversation`'s banner slice waits
  on it.
- **Typing is dropped** (`intent.MarkTyping` returns nil), so `ChatRow.typing` is never filled. Slice 16 (V2-259),
  carded at `conversation`'s ask; it needs nothing, so `conversation`'s slice 19 can card on it.
  - V2-259 proves the chat-bar updates for text typing, pause and expiry over real bridgev2 with a stand-in
    network. V2-271 still needs to prove the same path from WhatsApp chat presence through mautrix-whatsapp.
- **A bridge state's reason is dropped.** `SendBridgeStatus` keeps `StateEvent` and drops `Error`. mautrix-whatsapp
  already says when the phone has not been seen in 12 days (`wa-phone-offline`, `phoneping.go:37`), which is CN-5's
  reminder, and a temporary ban (`wa-temporary-ban`, `handlewhatsapp.go:266-269`). Slice 17 keeps it on the account,
  after `linking`'s slice 7 (V2-177) serves `ObserveSyncStatus`.
- **Nothing proves catch-up after sleep, a network change or a kill.** `TestWhatsAppsResetReconnectsEveryClient...`
  covers the reset alone. No flow test has the phone send while the core is in Background, offline or stopped, and
  checks it arrives once with the right unread. Slice 18, in `core/flows/catchup` (`background-catch-up`'s go in
  `core/flows/background`).
- **A reply that reaches the phone after its target's delete keeps the copy** (V2-94's residual): `HoldsDeleted` needs a
  tombstone, and an unheld target leaves none. Slice 14 keeps the ids of deleted messages the chat never held. The
  PN-or-LID form needs a device and is in slice 30.
- **bridgev2's `Stop` right after `Start` leaks the disappearing loop** (V2-118). `StartConnectors` runs
  `go DisappearLoop.Start()` (`bridge.go:217`), and `Start` stores its cancel only once it runs (`disappear.go:30-35`),
  so a `Stop` before that cancels nothing. `core/flows/chats/chats_test.go:114` waits around it. Slice 15.
- **V2-103 is mostly built.** By test name, five of RFC §1.2's seven have a replay over the fake (slice 20 lists them).
  Read receipts and formatting wait on V2-107's case. "Fails without its fix" cannot hold for a fix that removed our
  code; the done condition becomes "a replay asserts the behaviour". V1-14's redelivered edit, which V2-103 also
  carried, waits on a ruling (Chief architect line below), so it is slice 24, apart.
- **Seventeen patches carried, none sent.** The RFC says the count only shrinks; it went from 0 to 19 in five weeks,
  then to 17 when the account-wide full-history link went (`linking`'s V2-436), and slices 13, 15, 19, 25 and 31 add
  about six more. Each bump rebases all of them (slice 21). The owner ruled on
  O-2 (below): we carry them until the app is fully built, then the owner verifies each bug before any goes upstream.
  So every upstream slice keeps its PR text in the patch header, ready for that review, and reads upstream main
  first, since one (0012) had already merged.
  - Ruled (owner, 2026-12-07, `linking`'s line): whatsmeow 0002 and mautrix-whatsapp 0007 go with the account-wide
    full-history link, and `linking` cards the deletion.
    Answered (mautrix-engineer, 2026-12-08): it landed (V2-436, cff7ce2c9); the count is 17 under Design.
- **Patch numbers collide between features' files.** `sending` names whatsmeow 0006, `linking` mautrix-whatsapp 0010,
  `chat-list` two more. Rule: a slice takes the next free number in its module's folder when it commits; a number in a
  feature file is a placeholder, and the later merge renumbers.
- **A delete on WhatsApp never reaches memories.** `writeRedaction` knows of it and nothing calls the core's
  `sync.Client.DeleteSource`, so C10 fails for every network delete. `memories` owns the call (its slice 4).
  - Line for `memories`: slice 5 splits `writeRedaction` three ways (tombstone, whole-row delete, view-once opened),
    and keeps it the one place a removal is known. Your hook must fire on the first two; a view-once opening deletes
    no source. Slice 14's `deleted_message` rows are removals of a source the phone never held.
- **A deleted message's media will outlive it** once `media-and-chat-info`'s cache exists. Its slice 4 builds the
  hook in the erase. Line for that owner: it must also cover slice 5's whole-row delete and the view-once opening,
  which clears the row's file reference.
- **Delete for me from this phone cannot reach the other devices** (from `sending`). bridgev2 has no outgoing
  delete-for-me; WhatsApp syncs it through app state. The owner ruled the product half (2026-12-07): it ships
  local-only, behind a prompt saying WhatsApp on the primary phone keeps the message, which `sending` builds. Slice 19
  turns it into a real sync, upstream, after the Chief architect line below; then the prompt's sentence goes.
- **V2-28's other two patches have no site here** (`history-ring`'s hand-off). The typed whatsmeow error was to
  delete two parsers of error text, and v3 has none outside tests. The side-effect-free history-sync parse was to
  delete the recorder's second decode; the recorder is V2-107's, and its owner cuts that patch if the recorder needs
  it. No slice.
- **Reactions on a multi-part message** (`conversation`'s V2-198 line). WhatsApp and Meta react to a message, never a
  part, and bridgev2's `ReactionMeta` names a part only because its database does. Decision: a reaction belongs to its
  message (source id), drawn on the message's first part, by the same first-part rule as quotes; `more-networks` holds
  it before a multi-part network ships.
- O-23 (mautrix-whatsapp's Muse bootstrap on connect) is open and touches this feature: if its reply makes a chat
  WhatsApp does not list, our list differs. No slice until it is answered.
  Ruled (owner, 2026-12-07, O-23): allow it, as upstream ships it.
  Answered (mautrix-engineer, 2026-12-07): no slice; the config keeps upstream's behaviour. If the bootstrap's reply
  ever makes a chat WhatsApp does not list, slice 30's recording on the test number shows it, and that becomes a line
  here.
- Asks from other owners, taken: `first-run` slice 4 (`account.last_data_at` written by the Matrix side) I review;
  `media-and-chat-info` slices 1, 13, 14 and 21 and `chat-list` slices 7, 8 and 9 I build, carded by their owners.
  `media-and-chat-info`'s slice 21 need not wait on O-2: the owner ruled that we carry patches until the app is built,
  so it can be carded now.
- Asks from other owners, answered on 2026-12-07:
  - `search`: V2-254's triggers keep calls and events out of `message_fts`, and the format rebuild's read must skip
    the same kinds, and the update and delete triggers must not send FTS5 a delete for a row never indexed. Both are in
    V2-254's notes now.
  - `more-networks`: slice 21 and every later bump move mautrix-meta in the same change and run Meta's replays once
    they exist. Slice 21 says so.
  - `chat-list` ("can a chat of ours have no activity?"): yes. A chat the primary cleared arrives from history as a
    conversation with no messages, and a group whose only activity is its creation writes no row, since slice 11
    writes no event for the initial state. What WhatsApp shows for both is slice 29 (h); if WhatsApp shows a line for
    a creation or an add, slice 11 or a later slice writes it as an `EVENT` row, and the row draws that.
  - `conversation` (pinned-message banner): slice 31 (V2-427), after slice 29 (d). There is no bridgev2
    pinned-events state.
  - `conversation` (slice 18, calls, events and notices as timeline notes): slice 9 is V2-254, so it can card now.
    Name its ticket in V2-428's needs when you do.
  - `conversation` (typing): slice 16 is V2-259 and needs nothing.
  - Line for `notifications`: your slice 15 (CN-5's reminder on `wa-phone-offline`) reads the reason slice 17
    (V2-264) stores on the account, so it should need V2-264 rather than read bridge states itself.
- Owner: send the carried patches upstream (O-2) — (1) authorize all 14 and each new one, from a GitHub account you name [recommended: every bump costs a rebase of each, and Beeper's maintainers fix what they own]; (2) only the three O-2 lists; (3) keep carrying. Undo: none for (1), publication is public; (3) costs a rebase per patch per bump.
  Ruled (owner, 2026-12-07): none of the three as written. Deferred until the app is fully built; the owner verifies each and every bug before anything goes upstream. Keep carrying meanwhile.
  Answered (mautrix-engineer, 2026-12-07): carried. No slice waits on O-2 now: slices 13, 15, 19, 25 and 31 carry
  their patches, each with its PR text in the header for the owner's later review, and slice 21's bumps rebase them.
  When the app is built, slice 33 lists each carried patch with the bug it fixes and how to see it, for that review.
- Owner: replying from a notification — (1) marks the chat read up to the reply, as a send from the app does and as the product steward expects WhatsApp to [recommended, the steward checks on the emulator first]; (2) leaves it unread. Undo: one call in the notification's reply handler.
  Ruled (owner, 2026-12-07): (1), it marks the chat read up to the reply (the product steward still checks WhatsApp first).
  Answered (mautrix-engineer, 2026-12-07): the reply handler is `notifications`' slice 22, which waited on this and
  can card now; its read goes through `sending`'s `MarkRead` (V2-193), and a send from any device already reads the
  chat up to it (V2-234), so the core needs nothing more. The steward's check is slice 29 (f); if WhatsApp differs,
  the steward writes it to `notifications`.
- Owner: "online" and "last seen" under a chat's name, which WhatsApp shows and PU-4 does not list — (1) after v1 [recommended: bridgev2 has no presence API, so it is a new upstream interface]; (2) in v1, as an upstream bridgev2 proposal and its mautrix-whatsapp half. Undo: none needed for (1).
  Ruled (owner, 2026-12-07): (1), after v1, but among the highest-priority features after v1.
  Answered (mautrix-engineer, 2026-12-07): no slice in v1. It is the first item under "After v1" at the end of the
  slices, so it is designed first when v1 ships.
- Owner: the second WhatsApp account the Outcome's proof sends from, since D8 names only the test number and C130 keeps your account out — (1) a second test number you provide, logged into WhatsApp on a second emulator [recommended: every slice's device check needs it too]; (2) your own account as the counterpart, only in your walkthroughs, so no proof before G4. Undo: none needed; (1) costs a SIM.
  Ruled (owner, 2026-12-07): the owner's own WhatsApp account. Add the owner's number to the test group (it is only in `docs/scratch/owner-contacts.md`, git-ignored; keep it out of committed files), and ask the owner when to send: a builder writes what to send, and to which chat, as an Owner step under "## Owner actions due" in `docs/scratch/dispatch/digest.md`.
  Answered (mautrix-engineer, 2026-12-07): the Outcome's proof is re-sliced on it. Slice 29 (the steward reads
  WhatsApp's own answers off the primary) starts now; slice 30 (the script recorded through devclient and replayed)
  starts when V2-107 lands; slice 22 (on screen, both platforms) no longer waits on a second account, only on the
  screens and V1-23. Each batches the owner's sends into as few ordered Owner steps as it can, and the primary does
  everything the test number can do itself (fillers, reads, removing and re-adding the owner).
- Chief architect: unread from a read position (slice 13) changes the anchor of `CountUnreadAfter`, which `chat-list`'s slice 1 keeps as "must not change", and needs a new optional `MatrixAPI` interface in mautrix-go (a read position as a time, beside `StreamOrderReadingMatrixAPI`) plus mautrix-whatsapp's position from the phone's unread count. The rule stays one rule ("received after a position"); the position becomes a stored column on `chat`, written only by the Matrix side (RFC §8.4). Rule before slice 13; it follows `chat-list`'s slice 1 and slice 8.
  Ruled (chief architect, 2026-12-04): with `chat-list`'s slice 1, accepted. One rule, "received after the read position", and one position on `chat`, written only by the Matrix side (RFC §8.4's receipts row): by a read on any device, by the user's own part, and by the new interface. `chat-list`'s slice 1 lands first on today's anchor; slice 13 then moves every caller to the stored position in one change, so `CountUnreadAfter`'s rule, which slice 1 must not change, stays as it is. The optional `MatrixAPI` interface follows `StreamOrderReadingMatrixAPI`'s precedent, so it is bridgev2 as designed; it goes by RFC §5.3's four steps, carried as a patch until the owner publishes it (O-2).
  Answered (mautrix-engineer, 2026-12-05): slice 13 is rewritten to it: the three writers, every caller moved in one
  change, `CountUnreadAfter`'s rule untouched. V2-268, needing V2-68 and `chat-list`'s slice 1 (V2-234).
- Chief architect: calls and room-state events (slices 9 and 11) live in `message` as rows with a kind, not in a table of their own, so the timeline's window, seq, runs and anchors stay one query; unread skips events, and search and memory windows skip both. This adds a `kind` to `TimelineRow` that `conversation` draws. Rule before slice 9.
  Ruled (chief architect, 2026-12-04): with `conversation`'s lines, accepted. One table keeps the window, seq, runs and anchors one query. The kinds also answer `conversation`'s "no notice reaches the timeline": it draws `NOTICE`, `CALL` and `EVENT` with the component it chooses (`TimelineNote` is the one that exists), and its run rule ends a run at any row that is not a message. Two owners decide their own side: the inbox's preview and order after a call or an event (`chat-list`, by C150, which the product steward checks), and whether memory windows carry them (the memory and AI engineer; skipping is the default meanwhile). If `chat-list` draws them, slice 9's schema commit gives `MessageSummary` the kind too.
  Answered (mautrix-engineer, 2026-12-05): slice 9 (V2-254) gives `MessageSummary` the kind in its schema commit,
  since `ListInbox` already previews a call row; a call's stored text stays upstream's until `chat-list` words it.
  Memory windows and search skip calls and events. Slice 11 (V2-256) keeps events out of the inbox's preview and
  order until `chat-list` decides, and makes `CountUnreadAfter` skip them, where events first exist.
- Chief architect: delete for me from this phone (slice 19) needs an outgoing event bridgev2 lacks. bridgev2 takes a remote delete-for-me (`RemoteDeleteOnlyForMe`) but has no Matrix-side one. My proposal: a redaction carrying a for-me flag, which bridgev2 hands to an optional network interface (as `RedactionHandlingNetworkAPI` is), and mautrix-whatsapp's implementation sends whatsmeow's delete-for-me app-state mutation; the core's delete command (`sending`'s slice 14, V2-215) gains a for-me choice in its schema. Is that bridgev2 as designed, or a proposal first? Rule before slice 19.
  Ruled (owner, 2026-12-07), the owner's half only (`sending`'s "Delete for me" line): ship it local-only, behind a confirmation prompt with a "don't ask again" option that says WhatsApp on the primary phone keeps the message. This line stays open for the chief architect.
  Answered (mautrix-engineer, 2026-12-07): the local-only delete and its prompt are `sending`'s; slice 19 still waits
  on the chief architect's half, and when it lands the prompt's sentence about the primary goes.
- Chief architect: the behaviour tests in `core/networks/whatsapp/history_test.go` (delete for me, disappearing, delete for everyone, the first read) belong in `core/flows/` by proposal 0029, as V2-251's review did for its own. They use `linkHistory`'s pairing-history fixtures, and a flow cannot read the core's log, so a move loses their "nothing logged an error" checks. My proposal: promote `linkedHistory` and `pushReceived` to `core/harness/phone`, and give the harness a log sink a flow can assert empty of errors (`add-tool-test`), then move the four in one slice (32). Is the log sink in the harness allowed, or do the moved tests drop that check? Rule before slice 32; until then new slices put behaviour tests in `core/flows/`.
  Ruled (chief architect, 2026-12-08, V2-429, which also answers V2-68's and V2-222's suggestions): allowed, and as
  proposed. The moved tests keep their checks: `core.New` takes its log's writer from its caller (`core/api` hands it
  `io.Discard`, a flow `sink.New(t)`), and `core/core.go`'s package variable `logOutput` goes, so no flow shares one
  process-wide writer with another. `linkedHistory` and `pushReceived` move to `core/harness/phone`, where any
  WhatsApp flow after pairing finds them. Slice 32 does both, and with them promotes the "start a core over the fake's
  WhatsApp and link it by code" setup that `core/flows/phonesends` (`linkCore`), `appsends` and `linking` each repeat
  (V2-251's suggestion) to one harness helper; not `core/harness/app`, which `core`'s own tests import.
  Answered (mautrix-engineer, 2026-12-08): slice 32 is rewritten to it and carded (V2-489, Opus: the core's log
  writer changes hands). Two constraints shape it. `core/networks/whatsapp`'s tests are internal and import
  `core/harness/phone`, so that package cannot import `core` or the WhatsApp network: the phone's half (pushing
  pairing history, `sendFromPhone` as a `Phone` method) moves there, and the link helper goes in a new harness
  package beside it. And the first-read test reads through `ReadViaOutbox`, which no core RPC serves before V2-193,
  so slice 32 moves the three removals and slice 3's old-chat unread test to `core/flows/phonesends`, and slice 36
  (V2-505) moves the first read after V2-193. Slice 13 (V2-268) waits on slice 32.
- From the maintenance break (V2-429, 2026-12-08), for `core/harness/phone`; the first slice that needs each builds it:
  - V2-246: the fake answers a `privacy` get with 501 (`phone.go` `answerInfoQuery`), so `MarkRead` never sends
    `read-self`; answer it with settings a test can set.
  - V2-250: a test that has the primary send a message it makes hand-builds `MessageInfo` and the `DeviceSentMessage`
    envelope (`history_test.go` `sendFromPhone`); a `Phone` method taking a chat, an id and a message would build both
    and leave `ServePhoneMessage` to replays.
  - V2-110: `serveSession` routes each query through a nested switch on xmlns and child tag; the next slice to add an
    IQ makes it a table of (xmlns, child tag) to handler, so each later IQ is one row.
  Answered (mautrix-engineer, 2026-12-08): the `Phone` send method is slice 32's (V2-489), since the tests it moves
  use `sendFromPhone`. The `privacy` answer is slice 13's (V2-268) if its reads need `read-self`, and it builds the
  IQ table first; otherwise both go to slice 28 (V2-272), whose group-info query is the next IQ.
- Doubt (chief architect, V2-429, 2026-12-08), to prove by replay before any fix: bridgev2 keeps a reaction's sender as
  a reference to a ghost row, and refuses to save a reaction whose sender has none (foreign keys on, as the app opens
  the network's database). mautrix-whatsapp sends the user's reaction as their LID everywhere but a phone-number DM
  (`handlematrix.go` `PreHandleMatrixReaction`), while a group's members are keyed by its addressing
  (`chatinfo.go` `wrapGroupInfo`, `pcp.JID`). In a phone-number-addressed group, before any LID chat has made the
  user's LID ghost row, the reaction may go to WhatsApp unsaved: the same reaction then goes twice, and taking it back
  finds nothing to remove. The core/bridge tests met exactly this with a chat that named no members. If a replay shows
  it, the fix is upstream's (AGENTS.md), and the mautrix engineer checks upstream first.
  Answered (mautrix-engineer, 2026-12-08): slice 35 (V2-491) is the proof, over slice 28's group on the fake, with
  no patch; if it fails, the failure goes here and the upstream fix is sliced from it.
- Chief architect, with the security engineer: V1-14's redelivered edit (slice 24) needs the fake to open an edit re-sealed under the scrubbed recording's synthetic `messageSecret`, which today's whatsapptest strips before a send. Keeping that synthetic secret in a recording and in the fake: allowed, or does the replay build its own secret at run time? Rule before slice 24.
- **`DeleteMessageReactions` says what it does (chief architect's steward pass, 2026-12-14).** Its doc no longer
  starts with its name, and `@opened` is named for one caller's case, though it deletes even while the message
  stands. Say "DeleteMessageReactions drops a message's reactions once none of its parts stands, or always when
  @always is set", and rename the parameter `always` (`core/store/queries.sql:292`, V2-248's verdict).

## Slices

Each slice: read this file, then only the files it names. Stop and write under "What is wrong" if the design does not
fit what you find; never work around it. Shell calls use absolute paths. `mise run check` passes before each commit.
Tests follow `add-test`; a harness change follows `add-tool-test`. An upstream fix follows RFC §5.3's four steps, with
the reference patch `third_party/patches/go.mau.fi/whatsmeow/0004-let-a-reset-retry-a-waiting-reconnect-at-once.patch`:
the PR text first, then the diff, then `mise run gen`; the patch takes the next free number in its folder. Read
upstream main before writing a patch: mautrix-whatsapp 0012 had already merged. Nothing is sent upstream until the app
is fully built and the owner has verified each bug (the O-2 ruling); the PR text waits in the patch header. Behaviour
tests go in a `core/flows/` folder (proposal 0029), over `core/harness/phone` or a recorded case; a test of one
Matrix-side file stays beside it in `core/bridge`. A slice that needs the owner's account to send follows the
Outcome's custody rules and writes its Owner step in the digest.

Shipped: slice 1, V2-117 (24c4af074, whatsmeow 0004); slice 2, V2-94's never-held part (da2b2a5a7, mautrix-go 0002);
slice 3, old unread chats stay unread, V2-242 (d6f08e2fe); slice 4, "Edited" only where the sender edited, V2-244
(6f9162eb5); slice 7, the fake records the reads a companion sends, V2-246 (ba0c9a884); slice 8, bridgev2 keeps the
read position from every source, V2-68 (a9fe55161, mautrix-go 0004, mautrix-whatsapp 0010); slice 5, a removal leaves
what WhatsApp leaves, V2-248 (5656f37a1); slice 6, upstream says "no placeholder" for a delete for me and a disappeared
message, V2-250 (d44fc8f4c, mautrix-whatsapp 0011, mautrix-go 0005); slice 23, a chat marked unread on the primary is
unread here, V2-251 (43fb5ea06, mautrix-whatsapp 0012).

Listed in build order, each with its ticket. The numbers are names other features' files cite, so they never change;
new slices take the next number. Opus runs a slice with `risk: high` (an upstream patch, the erase path, the core's
log, the memory windows or a recording); every other slice runs on the small model.

- **29. WhatsApp's answers to this file's open questions, read off the primary with the owner sending.** V2-424. The
  product steward, small model. Needs nothing.
  - On `telephone-wa-primary`, as `chat-list`'s V2-236 did, with the owner's account in a DM and a new test group:
    (a) a deleted message's reactions; (b) a reply's quote after its target is deleted for everyone, deleted for me,
    or disappears; (c) the system lines (timer on and off, keep in chat, a pin): drawn how, and whether they count;
    (d) the pin rules; (e) call rows, missed and declined, voice and video, and whether they count; (f) a reply from
    the primary's notification reads the chat or not; (g) a view-once before and after it is opened; (h) a cleared
    chat and a new group with no message.
  - Answers go under Design, "WhatsApp, as checked"; a difference goes under What is wrong. Slices 25 and 31 build on
    (c) and (d); (a) and (b) decide whether slice 5's clearing stays; (f) goes to `notifications` too.
- **14. A reply that arrives after its target's delete keeps no copy** (V2-94). Opus: the erase path.
  - `writeRedaction` of a target the chat never held records its chat and source id in a `deleted_message` table;
    `HoldsDeleted` reads it beside tombstones; an account's erase deletes its rows.
  - Done when an L1 test deletes an unheld target, then backfills an older reply to it, and the reply holds no copy.
  - Must not change: the table holds ids only; mautrix-go 0002's redaction of the deterministic id.
- **15. bridgev2's Stop right after Start stops the disappearing loop** (V2-118). Opus: upstream.
  - mautrix-go: `DisappearLoop` makes its context in `StartConnectors`, before the goroutine.
  - Test first: an at-once stop passes 200 runs under synctest. Then delete the wait at `chats_test.go:114`.
  - Must not change: when the loop runs.
- **32. A flow links a core over the fake WhatsApp in one call and checks its log, and the pairing-history behaviour
  tests move there.** V2-489. Opus: the core's log writer changes hands. As the chief architect ruled (V2-429).
  - `core.New` takes its log's writer from its caller (`core/api` passes `io.Discard`, a flow `sink.New(t)`), and
    `core/core.go`'s `logOutput` goes.
  - The phone's half of `linkedHistory` (`pushReceived` and what it calls) and `sendFromPhone` (as a `Phone` method)
    move to `core/harness/phone`, which must not import `core` or the network (an import cycle with
    `core/networks/whatsapp`'s internal tests).
  - One helper in a new harness package beside `phone` (not `core/harness/app`) starts a core over the fake's
    WhatsApp and links it by code; `phonesends`' `linkCore`, `appsends`' and `linking`'s setups convert to it.
  - The delete-for-me, disappearing, delete-for-everyone and old-chat-unread tests move to `core/flows/phonesends`
    over the core's services, each keeping its log check. The first read waits for slice 36.
  - Must not change: what each test asserts; the apps' log.
- **34. A chat's first backfill brings its latest 20 messages.** V2-490. Small model. The owner's ruling.
  - `bridge.InitialBackfill` becomes 20; tests read the constant, and no literal of the old size is left in `core/`.
  - Must not change: the queue's batches, the on-demand size (`older = 50` is that), `UnreadHoursThreshold`.
- **9. A row keeps its kind: message, notice, call or event.** V2-254. Opus: the memory windows. `conversation`'s
  owner reviews the schema.
  - Schema commit: `TimelineRow.kind` and `MessageSummary.kind` (`MESSAGE`, `NOTICE`, `CALL`, `EVENT`) and a `call`
    message (voice or video, no outcome); a `CALL` row's timeline text is empty, worded by the app.
  - Migration: `kind` on `message`, default message. `content.go`: `m.notice` makes a notice, a call
    `BeeperActionMessage` makes a call, whose stored text stays upstream's for the inbox until `chat-list` words it.
  - FTS triggers, the format rebuild's read and memory windows skip calls and events, and no trigger sends FTS5 a
    delete for a row never indexed (`search`'s lines).
  - Tests first, at the Matrix side: a notice with meta is a `NOTICE` that counts; a part shaped as
    mautrix-whatsapp's call is one `CALL` from the caller that counts once; a window and a search skip it. Slice 27
    proves the call through the connector.
  - Must not change: bridgev2's own notices stay dropped; `ListInbox`'s order; `CountUnreadAfter`.
- **10. A chat keeps its members.** V2-255. Opus: an account's erase must cover the new table; the core engineer
  reviews the migration. After 9, so their migrations land in order.
  - Membership reaches ours (read at V2-255's start): with `AutoJoinInvites`, `createMatrixRoom` hands `CreateRoom`
    the roster in `BeeperInitialMembers` and `Invite` and the levels in `PowerLevelOverride`; later changes come
    through `syncParticipants` as `SendState` of `m.room.member` and `m.room.power_levels`.
  - A `chat_member` table (chat, person, level), a row for each member who has joined, ids and levels only, written
    from those; a member's level follows the same `m.room.power_levels` write that stores the room's levels on `chat`
    (V2-485), in one transaction. The user is never a row (its membership and level stay on `chat`). The core's
    double puppet means bridgev2 states the account as the user alone, so every row is another member (the chief
    architect's ruling, 2026-12-14). `GetMembers` answers the user's membership from `chat`, as now, plus each row;
    `GetMemberInfo` answers one member from the table.
  - Done when an L1 test adds and removes a member and the table matches, and over the fake in
    `core/networks/whatsapp`, a group made by `ServeGroupCreated` (the account and two contacts, one an admin) has
    two rows, the contacts with their roles, the account on `chat`; `ServeGroupRemoved` of a contact leaves one.
    The pairing-history replay holds no group. The connector test stays in the network's package until a core RPC
    serves members, as slice 13's first-read case stays until slice 36; slice 28's flow takes it over.
  - Must not change: `AutoJoinInvites`; V2-485's stored room rules and the levels `GetPowerLevels` answers from them
    (an announcement group made open again still sends); a member sync never invites the user again.
- **11. Room-state changes are timeline events.** V2-256. Small model. Needs 9 and 10.
  - First read how bridgev2 sends a live rename and member change; with no actor or time, stop and record it.
  - Rename, photo, topic, timer, join, leave, removal and admin change write an `EVENT` row with actor, time and a
    typed body. `CountUnreadAfter` skips events; `ListInbox`'s preview skips them and they never move `sort_ts`.
  - A resync that changes nothing, the initial state and history write none; an event leaves `chat.messages`
    (`history-ring`'s `loaded`) as it was.
  - Done when, against a stand-in network, a rename and a member add each make one row and a repeat makes none.
    Slice 28 proves it through the connector.
- **25. WhatsApp's system lines arrive as timeline events, not as notices.** V2-426. Opus: upstream. Needs 29 and 11.
  - The history notice already carries upstream's marker (`BeeperActionMessage` of type `message_history_notice`,
    `wa-misc.go:178`), as a call does, so it needs no patch. mautrix-whatsapp marks the timer and keep-in-chat
    converters (`wa-misc.go:209, 348`) the same way; the pin's (`:325`) is slice 31's. `content.go` reads the marker
    and writes an `EVENT` row of that sort with actor and time (the event body gains the sorts in its schema commit).
    Counting follows 29 (c).
  - Tests first at the Matrix side: each marker makes one `EVENT` that does not count; an unmarked notice stays a
    `NOTICE` that counts.
  - Must not change: bridgev2's own notices stay dropped; `NOTICE` rows for messages upstream could not show.
- **31. A chat's pinned messages reach the store with their expiry.** V2-427. Opus: upstream and a migration. Needs 29
  and 25 (the same converters, and the next patch number).
  - The pin converter (`wa-misc.go#convertPinInChatMessage`) marks pin or unpin, target and duration; if a pin needs
    a bridgev2 change beyond that marker, stop and write a Chief architect line.
  - A STRICT table of a chat's pins (ids and times only), cleared by an unpin, an expiry, WhatsApp's limit (29 (d))
    and the target's removal inside `writeRedaction`; `ChatRow` serves the live pins for `conversation`'s banner
    (schema commit first, `conversation`'s owner reviews).
  - Must not change: `writeRedaction` stays the one place a removal is known.
- **12. Group ticks from every member's receipt.** V2-257. Small model. Needs 10.
  - At the Matrix side, against a stand-in network; slice 28 proves it through the connector.
  - `writeReadBy` in a group moves the user's parts to read once every member's receipt is at or after them;
    delivered the same, from per-member delivery receipts.
  - Done when a part in a three-person group stays delivered after one read and turns read after the second.
  - Must not change: a DM's ticks; statuses only move forward.
- **13. Unread is counted from the chat's read position.** V2-268. Opus: store and upstream. Needs 8 (V2-68) and
  `chat-list`'s slice 1 (V2-234), both landed, and 32 and 34 (V2-489, V2-490).
  - Tests first, sizes from `bridge.InitialBackfill`: a chat the phone gives 30 unread, whose first backfill brings
    20, shows 30 once the queue brings the rest (a flow in `core/flows/phonesends`), and a read here sends reads for
    all 30 (a case of the first-read test, which stays in `history_test.go` until slice 36). Today it shows 20 and
    the older 10 get no read.
  - A whole-row delete recomputes unread too.
  - mautrix-go: the optional `MatrixAPI` interface for a read position as a time, which `markBackfillReadUpTo` calls
    when no held part is at or before it. mautrix-whatsapp: the position from the conversation's unread count over
    its buffered messages, not the batch.
  - `chat.read_sort_ts` and `chat.read_seq`, written only by the Matrix side: by `writeReadTo` (a read on any device),
    by the user's own part, and by the new interface. `unread` is `CountUnreadAfter(read position)`, recomputed in
    every write that adds parts, in either direction. Every caller moves to the stored position in one change.
  - Delete `NoteMessages`' unread sum and `arrivalWrite.before`'s use for unread.
  - Must not change: `CountUnreadAfter`'s rule, `TestReadsMoveTheChatsUnreadCountAndItsPartsStatus`.
- **16. Typing reaches the chat bar.** V2-259. Small model.
  - `MarkTyping` keeps who is typing per chat in memory with bridgev2's timeout; `ObserveChat` merges it into
    `ChatRow.typing`.
  - Done when, against a stand-in network, a ghost's typing shows and clears on a stop or timeout. Slice 27 proves it
    through the connector.
  - Must not change: nothing about typing reaches core.sqlite, a log or the server.
- **27. The fake serves a call offer and typing, and the connector turns them into a call row and a typist.** V2-271.
  Small model. Needs 9 and 16.
  - `core/harness/phone` serves a `call` offer and a `chatstate` from a contact (`add-tool-test`); over the fake, in a
    `core/flows/` folder, a voice offer is one `CALL` row from the caller and composing shows in `ObserveChat` until
    paused.
- **26. The fake delivers what a contact sends, and holds it while the companion is away.** V2-270. Small model.
  - A contact (another `Phone`) sends a text to the account's DM; while the companion has no socket the fake queues
    what it serves and delivers it in order on connect, with the offline-queue end whatsmeow waits for.
  - Must not change: what the fake answers today with a socket open.
- **18. What the phone sent while the app was away arrives once.** V2-262. Small model. Needs 26.
  - `core/flows/catchup`: a contact sends during `Background` after the grace, while offline, and while the core is
    closed; after `Foreground`, online and a new `Start`, each message is one row, in order, with the right unread.
  - Must not change: the lifecycle's calls. If one fails, stop and record which.
- **28. The fake serves a group, and its changes and ticks arrive through the connector.** V2-272. Small model.
  Needs 11, 12 and 26.
  - `core/harness/phone` answers a group's info, serves a member's text, a `w:gp2` rename and member add, and a group
    receipt with its participant (`add-tool-test`).
  - Over the fake, in a `core/flows/` folder: the group's members are kept, the rename and add are one `EVENT` row
    each, and a sent part turns read only after both other members' reads.
- **35. A reaction the user sends in a phone-number group is saved once and can be taken back.** V2-491. Small model,
  no patch. Needs 28 and 32. The chief architect's Doubt, proved before any fix.
  - In `core/flows/appsends`, over 28's group addressed by phone number with no LID chat yet: `React`, the same
    reaction again, then its removal; the fake gets one reaction and one removal, and nothing logs an error.
  - If it fails, the failure goes under What is wrong and the upstream fix is sliced from it; nothing is patched or
    worked around here. A control with the user's LID ghost present tells the Doubt from another cause.
- **36. A first read through the app's `MarkRead` turns every unread message blue, proved in a flow.** V2-505. Small
  model. Needs 32, 13 and `sending`'s V2-193 (`MarkRead`).
  - `TestAFirstReadHereReadsEveryMessageTheUserHadNotRead`, with slice 13's 30-unread case, moves to
    `core/flows/phonesends` and reads through `Services.Chat.MarkRead`; `readNewestHere` goes.
  - Must not change: what it asserts.
- **30. The Outcome's script, sent by the owner to the test number, is recorded and replays through
  mautrix-whatsapp.** V2-425. Opus: a recording of real content; the security engineer stamps each case. Needs V2-107
  (devclient) and 34 (V2-490), so the link backfills 20.
  - `record-a-replay-case`, one case per run, at human pace, with the owner's account sending as the Outcome says:
    the DM script, the group script, a reply naming its target in the other id form (PN or LID; on a miss, record it,
    and `AltTargetFindingNetworkAPI` is its own slice), and whether pairing history carries a disappearing message
    that expired before the link.
  - Replays in `core/flows/contactsends` assert what is built when it lands; for calls, events, members and group
    ticks not yet built, the case is named in slices 9 to 12's tickets so it proves them when they land.
  - If devclient can read the DM here, the owner reports whether all five turned blue; otherwise slice 22 does.
  - Must not change: the scrubber's rules except by its recipe; any committed recording.
- **17. A bridge state's reason reaches the account.** V2-264. Small model. Needs V2-177 (`linking`'s slice 7).
  - Schema first: a `SyncStatusRow` reason (`PHONE_OFFLINE`, `BANNED`, `NONE`), mapped from the error code in
    `core/networks/whatsapp` only; `SendBridgeStatus` stores it.
  - Done when a `wa-phone-offline` state shows the reason in `ObserveSyncStatus`.
  - Must not change: `linking`'s state mapping; no error text is stored.
- **20. RFC §1.2's seven defects each have a replay** (V2-103). Small model. Needs V2-107.
  - Name the five existing replays in a table, reading each body: one that asserts only our stand-in does not count.
  - Read receipts and formatting on V2-107's recorded case.
  - Done when each of the seven names a passing replay through mautrix-whatsapp over the fake.
- **22. The Outcome's proof on both platforms, on screen.** V2-428. Small model, with the device lab engineer. Needs
  slice 30 (V2-425), slices 11–14, 18, 25 and 28 (V2-94, V2-256, V2-257, V2-268, V2-262, V2-426, V2-272), the chat
  screens (`conversation`'s V3-05, V2-202 and V2-211; `chat-list`'s V3-04, V2-241 and V2-269), the link screens
  (`linking`'s V2-398 and V2-399) and the install on the owner's iPhone (V1-23); `conversation`'s slice 18 joins its
  needs once carded. No second account to wait for: the owner sends, and the reply's target and its 30 fillers go
  before the links.
  - As written under Outcome, both phones linked at once so one run of the owner's sends serves both; the owner reports
    the five blue ticks as an Owner step. A table under Design, "The Outcome, as proved", one row per Outcome line and
    platform, each with its recording (git-ignored); a difference goes under What is wrong. The feature closes on it.

Not carded, each with what it waits on:
- **19. Delete for me from this phone reaches the other devices.** Opus: upstream. Waits on the Chief architect line
  above; needs `sending`'s slice 14 (V2-215).
  - Upstream as ruled: bridgev2's outgoing delete-for-me, and mautrix-whatsapp sending `deleteMessageForMe` through
    app state.
  - Done when the fake's app state holds the mutation after a delete for me here.
  - Must not change: a delete for me sends nothing to the chat's other members.
- **24. V1-14's redelivered edit has a replay.** Waits on the Chief architect and security engineer line above;
  needs V2-107's recording of a send and the phone's edit of it.
  - The fake opens the edit re-sealed under the original's scrubbed `messageSecret`, as ruled.
  - Done when the replay shows one edited message, not a second message.
- **21. Bump to the newest mautrix-whatsapp, mautrix-go and whatsmeow, and drop what merged.** Opus. Repeat at each
  release. Carded when the next release holding `befe5f4` ships (slices 6, 8 and 23 have landed, so one rebase covers
  them).
  - Read each changelog; drop a patch upstream merged (0012 first); rebase the rest; run every replay. Move
    mautrix-meta in the same change and run Meta's replays once they exist (`more-networks`' decision). Summarize
    behaviour changes for the product steward.
  - Done when `mise run gate` passes on the bump and the patch count is what it was less the merged ones.
  - Must not change: the config overrides beyond what the new example config forces; each is golden-diffed.
- **33. Each carried patch, listed with its bug for the owner's review.** Waits on the app being fully built (the O-2
  ruling).
  - One table: each patch, the bug it fixes as a person sees it, how to see it on the test number, and its PR text.
  - Done when the owner has the table in the digest; what the owner approves goes upstream from the account the
    owner names.

After v1, first: **"online" and "last seen" under a chat's name** (the owner's ruling, among the highest priorities
after v1). bridgev2 has no presence API, so it starts as an upstream bridgev2 proposal and its mautrix-whatsapp half.
