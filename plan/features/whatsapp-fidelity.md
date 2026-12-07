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
Android emulator beside it (D8; C130: human pace, one chat at a time, never the owner's account). From a second
WhatsApp account (the Owner line on which one), in one DM and one group with the test number:
- send a text, a formatted text, a reply to a message older than the first backfill, and a voice note; edit one; delete
  one for everyone; react; ring once and hang up;
- in the group, rename it, change its photo, add and remove a member, turn on disappearing messages;
- on the primary, delete a message for me, mark a chat unread, read another.

Then lock our phone for an hour, toggle airplane mode, and kill the app twice (a swipe, and `adb shell am kill` or
`devicectl` mid-sync). Screen recordings of our app and the primary side by side show the same messages in the same
order, each once; "Edited" and "This message was deleted" exactly where WhatsApp shows them; the deleted-for-me message
gone; the same system lines; the same unread counts and ticks. Opening a chat with five unread in our app turns all
five blue on the sender's phone. The owner repeats it on the owner's own phone in the G4 walkthrough.

Blocked today by: no screen draws a chat (`conversation`, `chat-list`), no link screen (`linking`), and no install on
the owner's iPhone (V1-23). Until then the core's half is proved over the fake WhatsApp (`core/harness/phone`) and,
once V2-107 lands, on recorded cases.

## Design

As built on 2026-12-04, on mautrix-whatsapp v0.2611.0, mautrix-go v0.33.0 and whatsmeow 19d61352436f, each with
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
  timeline shows `edited` from it.
- **Removals.** Every redaction of a part goes through `Connector.erase`. `DeletePart` keeps a tombstone (`deleted`,
  content cleared) and `ForgetCopiesOf` clears each reply's copy; the WAL is truncated after
  (`TestADeletedMessagesTextLeavesCoreSQLiteAndItsWAL`). A remove whose target the phone never held redacts the
  target's deterministic event id (mautrix-go 0002), so replies still forget it. A redaction of a reaction deletes its
  row.
- **Reads, the user's.** bridgev2 calls the user's `MarkRead` for a read on another device, and for a backfill whose
  chat is read (`BatchSend`'s `MarkReadBy`, or `markBackfillReadUpTo` from mautrix-whatsapp's `ReadUpTo`).
  `writeReadTo` sets the chat's unread to `CountUnreadAfter` the part and marks received parts read. A part the user
  sent, from any device, reads the chat up to it (`arrivalWrite.updateChat`). `MarkUnread` sets `marked_unread`,
  though mautrix-whatsapp never calls it for a mark-unread on the primary (What is wrong).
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
- **History.** The backfill queue runs uncapped and manual, 50 messages at first per chat, older on demand
  (`config.BuildBridge`); a lost blob is asked for again (mautrix-whatsapp 0008, whatsmeow 0005). `history-ring` owns
  what is drawn of it.
- **Carried patches (16), every one "Upstream: not sent":** mautrix-whatsapp 0002, 0005–0010; whatsmeow 0001–0005;
  mautrix-go 0001–0004. O-2 is open since 2026-11-02.
- **Apps and server.** Both apps' design systems draw `deleted`, `edited` and the ticks (`Bubble.swift`, `Bubble.kt`),
  but no screen shows a chat yet. The server serves `DeleteSource` (`server/chats/forget.go`), and nothing in the core
  calls it.
- **Tests.** Through mautrix-whatsapp over the fake: `core/flows/phonesends`, `core/flows/appsends`, `core/flows/chats`,
  `core/networks/whatsapp/whatsapp_test.go` (quotes, LID, reset), `history_test.go` (chat-state pins and archives,
  pairing history). Against a stand-in network on real bridgev2: `core/bridge/intent_test.go` and `bridge_test.go`
  (reads, receipts, deletes, edits, tags). The fake serves no group receipt (`receipts.go#ServeReceipt`) and records no
  read the client sends.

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

- **The first read in this app turns only the last few seconds blue.** Fixed on V2-68's branch (at review-me
  2026-12-07): mautrix-go 0004 moves `user_portal.last_read`, forward only, on the user's own remote read, a backfill's
  `ReadUpTo` (also before the batch) and a backfill sent `MarkRead`; mautrix-whatsapp 0010 answers a position before
  the batch when more are unread than it holds (`history_test.go#TestAFirstReadHereReadsEveryMessageTheUserHadNotRead`).
  What stays wrong:
  - A chat with more unread than its first 50: the older unread the queue brings later sit before the position, so a
    read here sends them no receipt and their sender keeps grey ticks. Slice 13's position from the unread count
    (not from the batch) would fix it if mautrix-whatsapp's answer used it too.
  - `callReadReceiptHandler` still writes the position unconditionally (upstream `Put`), so a read here of an older
    message after the primary read a newer one moves it back; the next read resends receipts (harmless duplicates).
    Left as upstream has it; 0004 could route it through `AdvanceLastRead` too.
  - A catch-up after a restart (a forward fetch with an anchor) still answers no position when more are unread than
    it brings: they may be messages the portal holds, which a position before the batch would skip (0010 limits its
    answer to the first batch).
  - Not proved over a real phone or the test number (no smoke test ran), and the fake serves no group receipt, so a
    group's per-sender reads are untested.
  - The test sits in `core/networks/whatsapp/history_test.go`, not `core/flows/`, by the ticket and slice 3's
    precedent: it needs `linkHistory`'s pairing-history fixtures, which no harness package offers yet (suggestions).
    When `ChatService.MarkRead` is served (V2-193), its cases move to a `core/flows/` package over `Services`, with
    `linkedHistory.pushReceived` promoted to `core/harness/phone` (V2-68's review).
- **Chats older than 30 days arrive read.** `UnreadHoursThreshold` 720 (`config.go`) makes bridgev2 force-mark a
  backfill read when its newest message is older (`portalbackfill.go:100-103`; `sendBackfill` at :363 passes
  `markRead || forceMarkRead`). WhatsApp keeps the badge (CH-1). A threshold of 0 turns the force off
  (`isPastUnreadThreshold`). If the scrubber moves recorded times onto 1970, as its test's name says, every replayed
  chat is past it; the pairing-history seed's two conversations both carry `unreadCount` 0, so no replay notices.
  Slice 3.
- **An unread count is a count of rows, and backfilled history never adds to it.** `updateChat` counts only parts
  after where the chat ended before the write. A chat with 80 unread whose first backfill brought 50 shows 50 for good,
  though the queue later brings the other 30. Redesign, ruled: the chat keeps the user's read position, and unread is
  what it received after that position, recomputed on every write that touches the chat. This deletes `NoteMessages`'
  unread sum and `arrivalWrite.before`'s part in unread (slice 13).
  - When the phone's unread count exceeds the first batch, mautrix-whatsapp gives no `ReadUpTo`, and a position just
    before the batch (slice 8) is later than the true one. Even given one, `markBackfillReadUpTo` calls `MarkRead` only
    on a held part at or before it, and none is held. So the Matrix side takes the position as a time through an
    optional `MatrixAPI` interface beside `StreamOrderReadingMatrixAPI` (`portal.go:4078-4084`), and mautrix-whatsapp
    computes it from the conversation's unread count and the phone's buffered messages, not from the batch.
  - The ruling puts `chat-list`'s slice 1 (V2-234) first; slice 13 (V2-268) needs it.
- **"Edited" shows on messages nobody edited.** mautrix-whatsapp sends a late-decrypted message, or media that came
  back after a retry, as an edit marked `com.beeper.dont_render_edited` (`events.go:246-250`). `writePartEdit` sets
  `edited_ts` regardless. Slice 4.
- **Every removal leaves "This message was deleted".**
  - A delete for me on the primary comes as a redaction with nothing to tell it apart (`handlewhatsapp.go#
    handleWADeleteForMe` sets `OnlyForMe` but no `HidePlaceholder`, though bridgev2 has it:
    `simplevent/message.go:102`). WhatsApp removes the message with no trace.
  - A disappearing message's timer runs out as a plain redaction (bridgev2's `viewlimited.go#sendDisappearRedaction`).
    WhatsApp leaves no trace.
  - A view-once message is redacted with `com.beeper.view_limited` once viewed. WhatsApp shows "Opened".
  - `writeRedaction` tombstones all three. Fix: the Matrix side reads `DontRenderPlaceholder` and
    `com.beeper.view_limited` (slice 5), and upstream sets the flag in both places (slice 6).
  - Slice 6 fixed on V2-250's branch (at review-me 2026-12-07): mautrix-whatsapp 0011 sets `HidePlaceholder` in
    `handleWADeleteForMe`, mautrix-go 0005 sets `DontRenderPlaceholder` on a disappearing redaction that is not
    view-limited; the fake serves `deleteMessageForMe` (`buildAppStatePatch`). Over the fake, `history_test.go`'s
    `TestADeleteForMeOnThePhoneLeavesNoTraceOfTheMessage`, `TestADisappearingMessageLeavesNoTraceOnceItsTimerRunsOut`
    and `TestADeleteForEveryoneOnThePhoneLeavesItsTombstone`. Both upstream lines are still missing on upstream main
    (checked 2026-12-07); the PRs join O-2. The Design's "Carried patches (16)" is 18 with them. What stays open:
    - bridgev2 ignores a delete for me in a shared portal (`portal.Receiver == ""`) with more than one login
      (`portal.go#handleRemoteMessageRemove`, `findOtherLogins`). It cannot happen with one account per network, but
      two linked WhatsApp accounts sharing a group would keep the message.
    - The connector test covers a received message in a DM. The fake also serves a group member's and the user's own
      (`app_state_test.go`), and mautrix-whatsapp resolves the sender the same way, but no test goes through it.
    - Read from code, not run (`portalbackfill.go:478-591`): a disappearing message from history disappears at its
      timestamp plus the timer, so an expired one would be redacted right after the backfill writes it, showing
      briefly. Whether the phone sends expired messages in history at all is unchecked. bridgev2 could skip a
      backfill message already past `DisappearAt`. That is a product steward check first, then an upstream line.
- **A delete leaves the message's reactions** (`DeletePart` touches no `reaction` row). Slice 5 deletes them with the
  part; the product steward confirms on the emulator that WhatsApp drops them.
- **Every removal clears replies' quoted copies** (mautrix-go 0002 redacts each, and `ForgetCopiesOf` runs on all).
  WhatsApp's disappearing-messages FAQ says a reply's quoted text can remain after the message disappears, and a
  delete for me may leave quotes too. Line for the product steward, carried from V2-94: check both on the emulator.
  Until the answer, slice 5 keeps clearing (the custody-safe side); keeping a copy would be one branch in
  `writeRedaction`.
- **A whole-row delete can leave an unread badge.** `DeleteMessagePart` removes the part, and the history count
  follows it through `message_count_delete`, but the current incremental `chat.unread` has no delete path. The
  read-position design in slice 13 should recompute after a whole-row delete as well as after an arrival.
- **The app's message summary cannot express an opened view-once part.** The erase keeps only the media kind
  and view limit. `core/store/summary.go` serves the media kind only.
  The conversation and media owners need to carry the opened state through to the bubble.
- **The two part-deletion query names obscure which one leaves a row.** Rename `DeletePart` to `TombstonePart`
  and `DeleteMessagePart` to `DeletePart` together with their callers in a follow-up. Slice 5 uses the names
  specified in its ticket.
- **The fake serves almost nothing a contact does.** `ServePhoneMessage` takes only the primary's own DMs, every
  `Serve*` refuses while the companion has no socket, and there are no calls, typing, groups or group receipts. So
  slices 9, 11, 12 and 16 test at the Matrix side against a stand-in network, and slices 26 to 28 bring the fake up
  and prove them through mautrix-whatsapp; slice 18 waits on 26.
- **"Mark as unread" on the primary reads the chat here** (from `history-ring`'s V2-28 hand-off, confirmed by
  reading). `handleWAMarkChatAsRead` (`handlewhatsapp.go:781`) queues a read receipt whatever the action's `Read`
  says, though bridgev2 handles `RemoteEventMarkUnread` (`portal.go:4109`) and the Matrix side writes it. The Outcome's
  proof marks a chat unread on the primary. Slice 23, upstream.
  Fixed on V2-251's branch (at review-me 2026-12-07): upstream had already merged this exact change
  (mautrix/whatsapp#1104, `befe5f4`, 2026-11-30, after v0.2611.0, in no release yet), so mautrix-whatsapp 0012 is a
  verbatim backport whose header says "merged" instead of a PR text, and O-2 gains no PR. Drop it at the bump to the
  first release holding `befe5f4`. The Design's "Carried patches (16), every one 'Upstream: not sent'" is stale twice:
  the folders held 18 before this ticket and 19 with 0012, and 0012 is the first merged one. Checking upstream main before a slice
  marked "upstream" would have found it.
  The ticket also placed its test wrong: it named `core/networks/whatsapp/history_test.go`, but a mark from the phone
  is a behaviour, and proposal 0029 puts it in a flow. Review moved it to `core/flows/phonesends`
  (`TestAChatMarkedUnreadOnThePhoneIsUnreadHereUntilItIsMarkedRead`), over `phone.FindRecentHistory` and
  `Server.ServeHistoryNotification`, now in `core/harness/phone/history.go`. The delete-for-me, disappearing and
  delete-for-everyone tests in `history_test.go` are behaviour tests in the same wrong place (the reviewer proposed
  moving them, the chief architect's call), and slices that name `history_test.go` should name a flow instead. A flow
  cannot read the core's log, so those moves lose their "nothing logged an error" checks unless the harness gets one.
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
      them.
  - A call is a text from the caller, "Incoming call. Use the WhatsApp app to answer.", with its `BeeperActionMessage`
    dropped (`handlewhatsapp.go:668-686`, `content.go#convertContent`). Only the offer is bridged: `CallTerminate` and
    `CallAccept` are ignored (`handlewhatsapp.go:100`), so whether it was missed is unknown.
  - **Decision, ruled:** a row keeps its kind: message, notice (an `m.notice` part, which counts), call (from
    `BeeperActionMessage`, voice or video, no outcome), or event (room-state changes). Calls count as unread, events do
    not. Slice 9 builds the kinds and gives `MessageSummary` the kind too, so the inbox can word a call; slice 11
    adds events, and keeps them out of the inbox's preview and order until `chat-list` decides them.
  - Line for `conversation`: most `NOTICE` rows stand for a real message from a person (the first list above), which
    WhatsApp draws as that person's bubble. I'd draw `NOTICE` as a bubble with upstream's body and `TimelineNote` only
    for `CALL` and `EVENT`; the component is your call by the ruling. Upstream's four system-line notices become
    `EVENT` rows in slice 25.
  - A call's outcome is an upstream change too and has no slice until the product steward shows WhatsApp's call rows
    matter for G4.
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
  event carrying its target and expiry, which the core keeps per chat and serves on `ChatRow`. It is the same
  converter as slice 9's system-line marker, so it goes in slice 25, after the product steward lists WhatsApp's pin
  rules (how many, how long).
- **Typing is dropped** (`intent.MarkTyping` returns nil), so `ChatRow.typing` is never filled. Slice 16, carded at
  `conversation`'s ask.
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
  PN-or-LID form needs a device and is in slice 22.
- **bridgev2's `Stop` right after `Start` leaks the disappearing loop** (V2-118). `StartConnectors` runs
  `go DisappearLoop.Start()` (`bridge.go:217`), and `Start` stores its cancel only once it runs (`disappear.go:30-35`),
  so a `Stop` before that cancels nothing. `core/flows/chats/chats_test.go:114` waits around it. Slice 15.
- **V2-103 is mostly built.** By test name, five of RFC §1.2's seven have a replay over the fake (slice 20 lists them).
  Read receipts and formatting wait on V2-107's case. "Fails without its fix" cannot hold for a fix that removed our
  code; the done condition becomes "a replay asserts the behaviour". V1-14's redelivered edit, which V2-103 also
  carried, waits on a ruling (Chief architect line below), so it is slice 24, apart.
- **Fourteen patches carried, none sent.** The RFC says the count only shrinks; it went from 0 to 14 in a month, and
  slices 6, 8, 13, 15, 19 and 23 add about ten. Each bump rebases all of them. See the Owner line.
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
  delete-for-me; WhatsApp syncs it through app state. Slice 19, upstream, after the Chief architect line below.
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
- Asks from other owners, taken: `first-run` slice 4 (`account.last_data_at` written by the Matrix side) I review;
  `media-and-chat-info` slices 1, 13, 14 and 21 and `chat-list` slices 7, 8 and 9 I build, carded by their owners.
  `media-and-chat-info`'s slice 21 need not wait on the O-2 line below: carrying a patch is allowed under every
  option, and only publishing waits.
- Owner: send the carried patches upstream (O-2) — (1) authorize all 14 and each new one, from a GitHub account you name [recommended: every bump costs a rebase of each, and Beeper's maintainers fix what they own]; (2) only the three O-2 lists; (3) keep carrying. Undo: none for (1), publication is public; (3) costs a rebase per patch per bump.
- Owner: replying from a notification — (1) marks the chat read up to the reply, as a send from the app does and as the product steward expects WhatsApp to [recommended, the steward checks on the emulator first]; (2) leaves it unread. Undo: one call in the notification's reply handler.
- Owner: "online" and "last seen" under a chat's name, which WhatsApp shows and PU-4 does not list — (1) after v1 [recommended: bridgev2 has no presence API, so it is a new upstream interface]; (2) in v1, as an upstream bridgev2 proposal and its mautrix-whatsapp half. Undo: none needed for (1).
- Owner: the second WhatsApp account the Outcome's proof sends from, since D8 names only the test number and C130 keeps your account out — (1) a second test number you provide, logged into WhatsApp on a second emulator [recommended: every slice's device check needs it too]; (2) your own account as the counterpart, only in your walkthroughs, so no proof before G4. Undo: none needed; (1) costs a SIM.
  Ruled (owner, 2026-12-07): the owner's own WhatsApp account. Add the owner's number to the test group (it is only in `docs/scratch/owner-contacts.md`, git-ignored; keep it out of committed files), and ask the owner when to send: a builder writes what to send, and to which chat, as an Owner step under "## Owner actions due" in `docs/scratch/dispatch/digest.md`.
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
- Chief architect, with the security engineer: V1-14's redelivered edit (slice 24) needs the fake to open an edit re-sealed under the scrubbed recording's synthetic `messageSecret`, which today's whatsapptest strips before a send. Keeping that synthetic secret in a recording and in the fake: allowed, or does the replay build its own secret at run time? Rule before slice 24.

## Slices

Each slice: read this file, then only the files it names. Stop and write under "What is wrong" if the design does not
fit what you find; never work around it. Shell calls use absolute paths. `mise run check` passes before each commit.
Tests follow `add-test`; a harness change follows `add-tool-test`. An upstream fix follows RFC §5.3's four steps, with
the reference patch `third_party/patches/go.mau.fi/whatsmeow/0004-let-a-reset-retry-a-waiting-reconnect-at-once.patch`:
the PR text first, then the diff, then `mise run gen`; the patch takes the next free number in its folder; sending the
PR is the owner's (O-2). Behaviour tests through the real connector go in `core/networks/whatsapp/whatsapp_test.go`
or a `core/flows/` folder, over `core/harness/phone`.

Shipped: slice 1, V2-117 (24c4af074, whatsmeow 0004); slice 2, V2-94's never-held part (da2b2a5a7, mautrix-go 0002).

Listed in build order, each with its ticket. The numbers are names other features' files cite, so they never change;
new slices take the next number. Opus runs a slice with `risk: high` (an upstream patch, the erase path or the memory
windows); every other slice runs on the small model.

- **3. Old unread chats stay unread.** V2-242. Small model.
  - `UnreadHoursThreshold` to 0 in `core/networks/whatsapp/config/config.go`, with its reason (CH-1), and
    `config/testdata/upstream.diff`.
  - Test first, in `history_test.go`: a pairing-history conversation with `unreadCount` 2 and messages over 30 days
    old reads 2, where today it reads 0.
  - Must not change: the backfill queue's other values.
- **4. "Edited" only where the sender edited.** V2-244. Small model.
  - `writePartEdit` keeps `edited_ts` for an edit whose raw content holds `com.beeper.dont_render_edited` true, read
    at this boundary only. Test beside the existing edit test in `intent_test.go`.
  - Must not change: `EditPart`'s query for plain edits.
- **7. The fake records the reads a companion sends.** V2-246. Small model. `add-tool-test`.
  - `core/harness/phone` records each read `receipt` node a companion sends and exposes `ListReads()`, as
    `sends.go#ListSends` does. Its own test reads back a whatsmeow `MarkRead`.
  - Must not change: what the fake answers; it only records.
- **8. bridgev2 keeps the read position from every source** (V2-68). Opus: upstream. Needs 7.
  - mautrix-go: `handleRemoteReadReceipt` from the user, `markBackfillReadUpTo` and a backfill sent with `MarkRead`
    set the source login's `user_portal.LastRead` if later, as `callReadReceiptHandler` does, even with no target
    part.
  - mautrix-whatsapp: `historySyncReadUpTo` answers just before the batch's oldest message when the unread count
    exceeds the batch.
  - Test first, over the fake with `ListReads`: five unread from pairing history, read here through `ReadViaOutbox`,
    send five reads; the same chat read on the primary up to its third (a `read-self` receipt), then read here,
    sends exactly the last two.
  - Must not change: whatsmeow's `read-self` privacy rule.
- **5. A removal leaves what WhatsApp leaves.** V2-248. Opus: the erase path; the security engineer reviews.
  - `writeRedaction` takes the redaction's content: `DontRenderPlaceholder` deletes the part's row and its reactions
    and forgets replies' copies (a new `DeleteMessagePart`); raw `com.beeper.view_limited` keeps the row and clears
    its media's file reference; otherwise the tombstone, now also deleting the reactions. All inside
    `Connector.erase`, and `writeRedaction` stays the one place a removal is known (the `memories` and media lines).
  - Tests first, one per case, and `TestADeletedMessagesTextLeavesCoreSQLiteAndItsWAL` extended to the whole-row
    delete.
  - Must not change: the WAL truncation, `ForgetCopiesOf`, `HoldsDeleted` for a tombstone.
- **6. Upstream says "no placeholder" for a delete for me and a disappeared message.** V2-250. Opus: upstream.
  Needs 5.
  - mautrix-whatsapp: `handleWADeleteForMe` sets `HidePlaceholder`. mautrix-go: `sendDisappearRedaction` sets
    `DontRenderPlaceholder` when not view-limited.
  - Harness first: `buildChatStatePatch` serves the delete-for-me mutation.
  - Test over the fake: that mutation leaves no row; a message under a 1 s timer, in synctest, leaves none.
  - Must not change: a delete for everyone still leaves its tombstone.
- **23. A chat marked unread on the primary is unread here.** V2-251. Opus: upstream.
  - mautrix-whatsapp: `handleWAMarkChatAsRead` queues `simplevent.MarkUnread` when the action's `Read` is false.
  - Test first over the fake: `BuildMarkChatAsRead(chat, false, …)` sets `marked_unread` and leaves unread and ticks
    as they were.
  - Must not change: a mark-read from the primary still reads the chat; `core/bridge` is untouched.
- **14. A reply that arrives after its target's delete keeps no copy** (V2-94). Opus: the erase path. Needs 5.
  - `writeRedaction` of a target the chat never held records its chat and source id in a `deleted_message` table;
    `HoldsDeleted` reads it beside tombstones; an account's erase deletes its rows.
  - Done when an L1 test deletes an unheld target, then backfills an older reply to it, and the reply holds no copy.
  - Must not change: the table holds ids only; mautrix-go 0002's redaction of the deterministic id.
- **15. bridgev2's Stop right after Start stops the disappearing loop** (V2-118). Opus: upstream.
  - mautrix-go: `DisappearLoop` makes its context in `StartConnectors`, before the goroutine.
  - Test first: an at-once stop passes 200 runs under synctest. Then delete the wait at `chats_test.go:114`.
  - Must not change: when the loop runs.
- **9. A row keeps its kind: message, notice, call or event.** V2-254. Opus: the memory windows. `conversation`'s
  owner reviews the schema.
  - Schema commit: `TimelineRow.kind` and `MessageSummary.kind` (`MESSAGE`, `NOTICE`, `CALL`, `EVENT`) and a `call`
    message (voice or video, no outcome); a `CALL` row's timeline text is empty, worded by the app.
  - Migration: `kind` on `message`, default message. `content.go`: `m.notice` makes a notice, a call
    `BeeperActionMessage` makes a call, whose stored text stays upstream's for the inbox until `chat-list` words it.
  - FTS triggers and memory windows skip calls and events.
  - Tests first, at the Matrix side: a notice with meta is a `NOTICE` that counts; a part shaped as
    mautrix-whatsapp's call is one `CALL` from the caller that counts once; a window and a search skip it. Slice 27
    proves the call through the connector.
  - Must not change: bridgev2's own notices stay dropped; `ListInbox`'s order; `CountUnreadAfter`.
- **10. A chat keeps its members.** V2-255. Opus: an account's erase must cover the new table; the core engineer
  reviews the migration. After 9, so their migrations land in order.
  - First read how `syncParticipants` sends membership; if no state reaches ours, stop and record it.
  - A `chat_member` table (chat, person, role, joined), from `CreateRoom`'s initial state and `SendState` of members
    and power levels; `GetMembers` and `GetMemberInfo` answer from it.
  - Done when an L1 test adds and removes a member and the table matches, and the pairing-history replay's groups have
    members.
  - Must not change: `AutoJoinInvites`; `GetPowerLevels`' empty answer.
- **11. Room-state changes are timeline events.** V2-256. Small model. Needs 9 and 10.
  - First read how bridgev2 sends a live rename and member change; with no actor or time, stop and record it.
  - Rename, photo, topic, timer, join, leave, removal and admin change write an `EVENT` row with actor, time and a
    typed body. `CountUnreadAfter` skips events; `ListInbox`'s preview skips them and they never move `sort_ts`.
  - A resync that changes nothing, the initial state and history write none; an event leaves `chat.messages`
    (`history-ring`'s `loaded`) as it was.
  - Done when, against a stand-in network, a rename and a member add each make one row and a repeat makes none.
    Slice 28 proves it through the connector.
- **12. Group ticks from every member's receipt.** V2-257. Small model. Needs 10.
  - At the Matrix side, against a stand-in network; slice 28 proves it through the connector.
  - `writeReadBy` in a group moves the user's parts to read once every member's receipt is at or after them;
    delivered the same, from per-member delivery receipts.
  - Done when a part in a three-person group stays delivered after one read and turns read after the second.
  - Must not change: a DM's ticks; statuses only move forward.
- **13. Unread is counted from the chat's read position.** V2-268. Opus: store and upstream. Needs 8 (V2-68) and
  `chat-list`'s slice 1 (V2-234).
  - Test first, over the fake: a chat the phone gives 60 unread, whose first backfill brings 50, shows 60 once the
    queue brings the rest. Today it shows 50.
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
  - `core/harness/phone` serves a `call` offer and a `chatstate` from a contact (`add-tool-test`); over the fake, a
    voice offer is one `CALL` row from the caller and composing shows in `ObserveChat` until paused.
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
  - Over the fake: the group's members are kept, the rename and add are one `EVENT` row each, and a sent part turns
    read only after both other members' reads.
- **17. A bridge state's reason reaches the account.** V2-264. Small model. Needs V2-177 (`linking`'s slice 7).
  - Schema first: a `SyncStatusRow` reason (`PHONE_OFFLINE`, `BANNED`, `NONE`), mapped from the error code in
    `core/networks/whatsapp` only; `SendBridgeStatus` stores it.
  - Done when a `wa-phone-offline` state shows the reason in `ObserveSyncStatus`.
  - Must not change: `linking`'s state mapping; no error text is stored.
- **20. RFC §1.2's seven defects each have a replay** (V2-103). Small model. Needs V2-107.
  - Name the five existing replays in a table, reading each body: one that asserts only our stand-in does not count.
  - Read receipts and formatting on V2-107's recorded case.
  - Done when each of the seven names a passing replay through mautrix-whatsapp over the fake.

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
- **25. System lines and pins come from upstream as such.** Opus: upstream. Waits on the product steward's list:
  which of the four system-line notices WhatsApp counts, and WhatsApp's pin rules (how many, how long).
  - mautrix-whatsapp marks the four system-line converters (`wa-misc.go:178, 209, 325, 348`), which become `EVENT`
    rows; a pin carries its target and expiry, and the core keeps a chat's pinned message ids, served on `ChatRow` for
    `conversation`'s banner.
- **21. Bump to the newest mautrix-whatsapp, mautrix-go and whatsmeow, and drop what merged.** Opus. Repeat at each
  release. Carded when the next release ships, after slices 6, 8, 15 and 23 land, so one rebase covers them.
  - Read each changelog; drop a patch whose PR merged; rebase the rest; run every replay. Summarize behaviour
    changes for the product steward.
  - Done when `mise run gate` passes on the bump and the patch count is what it was less the merged ones.
  - Must not change: the config overrides beyond what the new example config forces; each is golden-diffed.
- **22. The Outcome's proof on both platforms**, as written under Outcome, with the test number. Waits on the Owner
  line on the second account, `conversation` and `chat-list` on screen, V1-23, and slices 3–18, 23 and 26–28. It includes
  V2-94's device step (a reply naming its target in the other id form, PN or LID; on a miss, resolve through
  `AltTargetFindingNetworkAPI`). The feature closes on it.
