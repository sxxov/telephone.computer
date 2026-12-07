---
id: sending
kind: feature
owner: mautrix-engineer
status: building
---
## Outcome

"What I send reaches the chat once, as I sent it: a text, a photo, a video, a file, a voice note, a reaction, an edit,
a delete, and my read. It shows in the chat the moment I tap, and if I'm offline or the app dies on the way, it goes
when it can, never twice and never lost. Nothing sends unless I tapped Send."

Proof, on a real phone of each platform linked to the test number's WhatsApp (C130: human pace, one chat at a time,
never the owner's account): in one chat, send each kind above once, from the app's composer and long-press menu. Turn
airplane mode on, send a text and a reaction, kill the app, turn airplane mode off and open the app. Kill the app again
in the middle of a video's upload and reopen it. The test number's primary phone then shows every message, edit, delete
and reaction exactly once, with its caption, duration, thumbnail and waveform as sent, and the reads as blue ticks; the
app shows each as sent with no Retry left. The owner repeats it on the owner's own phone in the G4 walkthrough.

## Design

As built on 2026-12-04, after V2-04's three slices and their follow-ups (d316dc1f8, 9e54812b7, abd4198b7, 2182bf42c,
69608c33f, fd2cedc0a).

- **Apps.** No screen sends yet. `ios/Packages/DesignSystem/Sources/DesignSystem/Conversation/Composer.swift#Composer`
  and `android/feature/conversation/.../ConversationScreen.kt#ConversationScreen` take an `onSend` that only samples
  call. `Timeline.kt#isOwnSend` scrolls to a pending row of the user's. The conversation's owner draws the composer;
  this feature owns what its calls do.
- **Schema.** `schema/core/v1/chat.proto` declares `Send`, `SendAttachment`, `MarkRead` and `SetTyping`, and
  `message.proto` declares `Retry`, `React`, `Unreact`, `Edit`, `Delete` and `Forward`. Each answers a closed outcome
  (Queued or Refused). `timeline.proto#MessageStatus` has eight states, `UNKNOWN` among them. `ChatCapabilities` says
  what a chat allows.
- **Core services.** Four methods are served: `core/chat/send.go#Service.Send`,
  `core/chat/attachment.go#Service.SendAttachment`, and `core/message/reaction.go#Service.React` and `Service.Unreact`.
  `Retry`, `Edit`, `Delete`, `Forward`, `MarkRead` and `SetTyping` fall through to the generated stubs and fail with
  `errors.ErrUnsupported`. A send resolves its chat and reply (`findSendTarget`), and a reply to a row the network
  does not hold yet fails (`errReplyNotHeld`).
- **Attachments.** The app writes the file into the data directory and passes its path. `stageAttachment` copies it
  into `sending/` under a name the core makes (`core/bridge/staged.go#Connector.WriteStaged`: os.Root, O_EXCL, and a
  100 MiB `StagedLimit`, above which the send is refused `TOO_LARGE`). `readImageSize` reads a photo's size from its
  header. The app's file is removed once bridgev2 took the send. The outbox reads the staged file through
  `openStaged` (a regular file only, O_NONBLOCK) when it dispatches. It deletes the file when the send leaves the
  outbox (`releaseFromOutbox`, `deleteStaged`), and `sweepStaged` removes, at bridge start, any file no outbox row
  names.
- **The door** (`core/bridge/outbox.go`, RFC §5.3).
  - `SendViaOutbox` writes the `message` row (pending, from_me, its sender taken from the chat's latest own row,
    `FindOwnSender`) and claims it in `outbox` in one transaction. It then builds the Matrix event under
    `formatSendEventID` (`$c<chat>|<rowid>`) and hands it over through `dispatch`, `runInTurn` and `handOver`, which
    calls `QueueMatrixEvent`.
  - `runInTurn` is C130's pace: one hand-over at a time across every chat, starting at least `sendGap` (1 s) after
    the last one started. The turn is held for the whole hand-over.
  - With `PortalEventBuffer` 0 (recorded in `core/networks/whatsapp/config/testdata/upstream.diff`), bridgev2 handles
    the event synchronously (`portal.go#queueEvent`). So the network's whole send, a media upload included, runs
    inside the RPC and inside the turn.
  - `ReactViaOutbox` dispatches first and writes the reaction row only after bridgev2 answers with its event id.
    `UnreactViaOutbox` deletes the row once bridgev2 takes the redaction. `ReadViaOutbox`
    (`core/bridge/bridge.go`) writes the read locally and queues a receipt; nothing calls it.
- **Outcome.** bridgev2 reports to `Connector.SendMessageStatus`, and `core/bridge/outcome.go#writeSendOutcome`
  applies it:
  - success marks the part sent under the network's ids (`OutgoingMessageReID` names it);
  - Retriable or Fail fails the row with a mautrix reason code alone (`sanitizeReason`);
  - `bridgev2.ErrNotLoggedIn` sets the row `WAITING_NETWORK` unless the login is signed out (`isSignedOut`).

  A later send to a chat with a waiting send waits behind it (`FindWaitingAccount`). The waiting sends go when
  `SendBridgeStatus` sees the login connected (`wakeOutbox`, `flushWaitingSends`). A send bridgev2 ignores is released
  but left pending (`releaseIgnoredSend`). Delivery receipts move sent rows to delivered.
- **Process death.** `core/store/outbox.go#reconcileOutbox` runs in `store.Open`. It marks each send still claimed
  `UNKNOWN`, removes its file name from the row, and releases it; a waiting send stays waiting. `notifications`'
  slice 18 moves the call out of `store.Open` into the app kind's `Start` (the chief architect's ruling below); this
  feature's slices change what recovery does, never where it runs, and never put it in the Matrix side's `Start`.
- **bridgev2 config** (`core/bridge/build.go#BuildConfig`):
  - an empty `CommandPrefix`, which carried mautrix-go patch 0003 reads as "no commands", so "!bridge …" is sent as
    written;
  - `OutgoingMessageReID`;
  - `SendReconnectWait` 0 and `DeduplicateMatrixMessages` false, both upstream's defaults.
- **Upstream.** Carried mautrix-whatsapp patch 0006 bounds every image decode on the send side to 24 MiB, judged from
  the image's header. whatsmeow's `MarkRead` honours the account's read-receipt privacy, sending `read-self`
  (receipt.go:221), so PU-4 needs no toggle.
- **Server.** Not on this path: no server package sends or holds a send. Raw content stays on the phone (C21).
- **Other owners' work in this feature's code.** Each is built to its owner's design; the mautrix engineer reviews the
  lines in `core/bridge`, and the later of two overlapping slices rebases onto the first.
  - `chat-list` slice 1 calls one own-part rule (the chat to the top, read up to the part) from `SendViaOutbox`'s
    write transaction.
  - `conversation`'s draft slice deletes the chat's draft (`DeleteDraft`) in the same write, and keys own runs by
    `from_me` in its slice 1. `FindOwnSender` stays until proposal 0036 is answered.
  - `media-and-chat-info` promotes `staged.go`'s delete-after-commit and start-time sweep to one owner in
    `core/bridge` before its slice 4 (the rule of two). Slices 8, 10, 20 and 22 below use whichever owner exists.
  - `chat-list` slice 7 and `media-and-chat-info` slice 19 ride on slice 12's command outbox.
  - A patch number in this file is a placeholder: a slice takes the next free number in its module's folder when it
    commits (`whatsapp-fidelity`'s rule).
- **Tests.**
  - `core/flows/appsends`: the recorded `app-sends` case (five sends, a reaction and its removal, receipts) and
    `app-send-audio`, plus `photos_test.go`, `lossless_test.go` and `media_test.go`.
  - `core/flows/phonesends`.
  - `core/bridge/outbox_test.go`, `outbox_kill_test.go` and `staged_test.go`.

  No case records an edit, a delete or a read sent. Recording waits on `core/cmd/devclient` (V2-107), so new
  behaviour is tested against the fake phone's `ListSends` (`core/harness/phone/sends.go`).

**Kept, with evidence:**
- One door through `QueueMatrixEvent`: it is bridgev2's designed entry (RFC §5.3).
- `PortalEventBuffer` 0: with a buffer, bridgev2 reports an incoming event as handled before our write commits, so a
  failed write is lost. This was measured on v1's localmatrix with mautrix v0.31.0, not on today's Matrix side
  (docs/scratch/native-send-route-proof/removals: "Queue acceptance therefore did not prove persistence"), but
  `queueEvent` returns the same way in v0.33.0 (portal.go:367).
- The staged-file custody and `sanitizeReason`: the security verdict passed them (V2-04s3.verdict).
- Patch 0006: contacts' forwarded images and link previews still need it.

## What is wrong

- **Offline, a send fails instead of waiting.**
  - whatsmeow clears `isLoggedIn` only on a stream error (connectionevents.go:20). Neither `Disconnect`
    (client.go:738) nor a dropped socket (`onDisconnect`, client.go:627) clears it.
  - So after `Background`, or on a lost network, bridgev2's `FindPreferredLogin` still finds the login logged in
    (portal.go:681) and hands it the send.
  - whatsmeow then fails the send with `ErrNotConnected` (client.go:1048), which `WrapErrorInStatus` makes Retriable
    (messagestatus.go:93). The row becomes `FAILED_RETRYABLE`, and since `Retry` is not served, it has no way out.
  - WhatsApp shows a clock and sends later (CH-4's "waiting for the network").
  - This is not upstream's defect. bridgev2 defines `IsLoggedIn` as "whether the access tokens … are valid"
    (networkinterface.go:433), not "connected", so handing a disconnected login the send is bridgev2 as designed.
    The outbox plays the Matrix client's send queue here, and a client's send queue holds sends while it is offline
    (Element X does). Slice 4 makes the outbox hand over only while the account is connected. It never remaps the
    status.
  - A login that connects after bridgev2 refuses a send with `ErrNotLoggedIn`, but before `WaitSend` commits
    (`outcome.go:39`), finds no waiting row in `SendBridgeStatus`, so the send waits for the next connect. Slice 4
    wakes the outbox after the wait commits if the login is connected by then.
  - V2-179 is parked. In the unchanged app-sends setup, pairing connects the account before any Foreground.
    Background runs, but its lifecycle `connected` flag is false, so it skips `holdConnections`.
    The failing regression received one send on the fake phone and saw `SENT`. Lifecycle statement coverage in that
    run shows no calls to `holdConnections` or `disconnectAccounts`. A `HoldOutbox` call only in
    `disconnectAccounts` leaves this path open. Specify how Background holds the outbox when an account connected
    outside Foreground, including during linking.
  - Slice 4's rule to queue every disconnected login also covers `StateBadCredentials`. The unchanged
    `TestASendOfASignedOutLoginFailsRatherThanWaits` passes and requires `FAILED_RETRYABLE` for that state.
    The slice needs a claim-time rule for signed-out accounts if that behavior is to be preserved without a hand-over.
- **Waiting sends never wake after a Foreground.**
  - The only wake is `SendBridgeStatus` seeing the login connected.
  - bridgev2 drops a connected state that repeats the last one within its TTL (bridgestate.go:310,
    status/bridgestate.go:215). mautrix-whatsapp's `Disconnect` sends no state (client.go:427), so the connected state
    after a reconnect within that TTL is dropped.
  - RFC §5.6's Foreground "wake the outbox" was never built: `core/lifecycle/lifecycle.go#Service.Foreground` makes
    no outbox call. This was V2-04's open (c); slice 7 fixes it.
- **Background does not flush the outbox.** RFC §5.6's Background row says to flush the outbox before disconnecting.
  `Service.Background` stops the uploads and disconnects, and makes no outbox call. Today an inline send ends before
  its RPC answers, so nothing is lost. Once slice 6 moves hand-overs off the RPC, Background must wait, within its
  grace, for the hand-overs in flight, or they are cut off mid-send. Slice 7 adds that.
- **The RPC and the door are held for the network's whole send.**
  - `SendViaOutbox` dispatches inline, and `runInTurn` keeps the turn while `handOver` runs bridgev2 synchronously.
  - `Send` therefore answers only after WhatsApp acknowledges, though chat.proto says it "writes the message as a
    pending row at once and queues it".
  - A text in any chat waits behind a 100 MiB upload in another.
  - Two sends claim in order A, B and can take the turn B, A (`outbox.go:153` and `:387`), so even one chat's order
    is not held.
  - Redesign: the RPC answers once the row is claimed. Each chat's sends are handed over in order, off the RPC, and
    C130 paces when hand-overs start, not when they end (slice 6). This deletes `sendViaOutbox`'s `taken` and
    SendAttachment's "remove the app's file only if taken" branch.
- **A claimed send that was never handed over is marked unknown after a kill.** A send is claimed before it waits for
  its turn in `runInTurn`, so a process death in the wait makes a send the network never saw `UNKNOWN` and drops its
  file (`outbox.go:153`, `store/outbox.go:28`). Slice 12's `attempts` tells the two apart: a command with no dispatch
  begun goes back to waiting at recovery, and slice 8 keeps the file of one that did.
- **A staged file can be lost to a second send naming it.** `buildMessageContent` opens the staged file before the
  claim (`outbox.go:114`), and the release deletes it after its transaction commits. A second call with the same name
  can open it while the first send releases it, claim it after, and lose the file to the first's `deleteStaged`.
  Today each `SendAttachment` stages its own copy, so only a caller bug reaches it, but custody should not rest on
  that. Slice 22 makes taking a staged file exclusive.
- **A send has no identity until the network answers, so "once" cannot be proved.**
  - The event id is `$c<chat>|<rowid>`. `message.command_id` (0002_read_model.sql:116, UNIQUE) is never written.
  - bridgev2 has the designed way:
    - mautrix-whatsapp implements `TransactionIDGeneratingNetwork` (connector.go:233);
    - an event id under `database.NetworkTxnMXIDPrefix` becomes the WhatsApp message id (portal.go:1245,
      handlematrix.go:117);
    - `DeduplicateMatrixMessages` answers a repeat with the part already sent (portal.go:1393).
  - Redesign: mint the id at the tap and keep it as `command_id`, so a re-dispatch or a Retry reuses it (slice 5).
    This deletes `sendIDKind`, `formatSendEventID` and the rowid branch of `parseEventID`.
  - Whether WhatsApp itself drops a resent id is unproven, and slice 9 proves it on the test number.
- **`UNKNOWN` and `FAILED_RETRYABLE` have no way out.** `Retry` is unserved (slice 8), and CH-4 names no unknown
  state. Once slice 9 proves a resent id reaches the chat once, slice 23 retires `UNKNOWN` (the chief architect's
  ruling below).
- **A send bridgev2 ignores is never sent and never fails.** `releaseIgnoredSend` releases the row but leaves it
  pending, and nothing dispatches a pending row the outbox no longer holds; so does a send whose RPC context ends
  before its turn (`outbox.go:192`). The app's file is also kept for a retry that cannot happen. Slice 6 fails such a
  send for good.
- **A reaction's row can differ from what the network took.**
  - bridgev2 answers `ErrHandlerBackgrounded` with Queued and Success when a handler outlives its wait
    (`bridgev2/portal.go:443`) and may still add or remove the reaction later. `checkHandled` returns an error, and
    no row is written (`outbox.go:294`).
  - The row is written after the turn is released (`outbox.go:309`), so on a network with one reaction per sender a
    slow first write can overwrite the second's emoji.
  - Slice 15 takes the late answer as the confirmation and writes each outcome in dispatch order.
- **Only a message survives a kill.**
  - `React` writes nothing until bridgev2 answers, and offline it fails the RPC. message.proto promises "The reaction
    shows on the message, and the outbox sends it", and the MessageService comment says each action "writes the
    change to the row at once and queues it in the outbox".
  - A read made offline is lost. The product steward's parity check (V2-68) says WhatsApp sends it on reconnect.
  - The outbox table holds only message rowids (0012_outbox.sql), not the RFC §5.4 commands.
  - Redesign: the outbox holds commands (slice 12), and each action builds on that (slices 13–16).
- **Six declared RPCs fail with ErrUnsupported:** Retry, Edit, Delete, Forward, MarkRead and SetTyping.
  - Forward is not this feature's: it is a long-press action (CH-7) for `media-and-chat-info`, sent through this door
    as a Send of the copied content, one chat only (CN-5).
  - Tags, mute and mark-unread are `chat-list`'s commands through the same door.
- **No chat allows anything.**
  - `core/store/chat.go#buildChatRow` always sends an empty `ChatCapabilities`, although `roomState.write` stores each
    chat's RoomFeatures. Every screen would hide Send.
  - `Send` never refuses `CHAT_READ_ONLY` or `TOO_LONG`, though chat.proto says those are its refusals (slice 11).
  - **Slice 11 (V2-181) built the seven fields RoomFeatures states, with `TOO_LONG` and `KIND_NOT_ALLOWED`
    (`core/store/capabilities.go`, `features.go`); `send` and `CHAT_READ_ONLY` do not fit its design and are not built.**
    - `event.RoomFeatures` has no "the account may post" field. mautrix-whatsapp returns the same `whatsappCaps` for an
      announcement group as for any group (`connector/capabilities.go#GetCapabilities`). "Only admins may post" is the
      room's power levels: `wrapGroupInfo` sets `EventsDefault` to `adminPL` (`chatinfo.go:284`), and bridgev2 sends
      `m.room.power_levels` through `SendState` (`portal.go:5132`). `core/bridge/intent.go#SendState` reads only name,
      avatar, bridge info and features (`state.go#roomState.readEvent`), `GetPowerLevels` answers empty
      (`bridge.go:246`), and rooms have no membership (`intent.go#EnsureJoined`), so neither the level to post, nor the
      account's own level, nor "left the group" ever reaches core.sqlite.
    - Left false, `ChatCapabilities.send` means a composer driven by it hides Send everywhere until this is built.
    - A fix touches `core/bridge/state.go` (keep `events_default`, the account's own level and whether the account is in
      the room, from the power levels and member list bridgev2 hands the Matrix side), a `core/store` migration and
      query, and `BuildChatCapabilities`, which then sets `send` and lets `Send` refuse `CHAT_READ_ONLY`. The fake phone
      also needs an announcement group (`IsAnnounce` in its group info). It wants the core engineer's word on the
      column.
    - Never derive `send` from the features present or from `portal.Metadata`.
- **What a media send carries is wrong, and it is worked out on the wrong side.**
  - The core decodes image headers (`readImageSize`, which imports image/gif, jpeg, png and go.mau.fi/webp) but never
    sets a video's or a voice note's duration (`describeAttachment`). WhatsApp then shows 0:00
    (from-matrix.go:765).
  - A voice note goes without a waveform (`MSC1767Audio.Waveform` is empty; from-matrix.go:773).
  - A video goes without a thumbnail: `createThumbnail` of a video fails `image.ErrFormat` and is skipped
    (from-matrix.go:737).
  - HEIC is refused, and MOV or HEVC needs an ffmpeg the phone lacks (from-matrix.go:660–700).
  - Redesign, as ruled: the core says what a chat takes, from bridgev2's `FileFeatures` (MIME types, size, width,
    height, duration), and one preparer per platform, in the shared app package `media-and-chat-info` builds, hands
    over what the network takes (JPEG, H.264 MP4, Opus voice) with its thumbnail, size, duration and waveform, never
    guided by network name. The core decodes none of the user's media (slice 18).
  - That settles V2-04's open (e) on the 24 MiB budget: WhatsApp sends photos as JPEG, the JPEG path decodes nothing,
    and the thumbnail comes from the app's small file. The budget then applies only to images forwarded from contacts
    and to link previews.
- **A large file is copied twice and held whole in memory.** The app's file is copied into `sending/`, then
  `intent.DownloadMedia` reads it whole and whatsmeow's `Upload` copies it again. `StagedLimit` refuses files over
  100 MiB, though WhatsApp takes 2 GB documents. whatsmeow already has `UploadReader` (upload.go:115), but
  mautrix-whatsapp never streams, and our `DownloadMediaToFile` returns `errNoMedia`. Fix it upstream (slice 20).
- **Erasing a chat leaves its sends' files on disk until the next start.** Fixed for `intent.DeleteRoom` by slice 10
  (V2-180). Still open: `store.DeleteAccount` (`core/store/store.go`, an unlinked account's chats and
  messages) cascades the outbox the same way and never deletes their staged files, which wait for `sweepStaged`.
  `DeleteRoom` decodes the names inside its erase and fails the erase on a media it cannot decode, as
  `releaseFromOutbox` does; slice 22's exclusive claim should keep the erase's delete in the same rule. Slice 8 keeps
  the files of failed-retryable and `UNKNOWN` rows: if those rows leave the outbox, `ListChatStagedSends` widens with
  `ListStagedSends`, or an erase misses their files.
- **flushWaitingSends leaves a row it cannot read claimed until restart** (its "does not read back" branch). This
  goes with slice 6's rewrite.
- **Delete-for-me cannot reach the user's other devices.** bridgev2 has no outgoing "delete for me" event (only the
  incoming `RemoteDeleteOnlyForMe`, networkinterface.go:1330), while WhatsApp syncs it through app state. The
  upstream route belongs to `whatsapp-fidelity`.
- **Settled V2-04 notes**, so the ticket's notes can go:
  - (b) is fixed. The core names every staged file (abd4198b7), and `SendAttachment` needs the open bridge, which
    sweeps when it starts.
  - `fileOf` is gone by name only: `core/bridge/uri.go#parseFileURI` and `parseMediaURI` still repeat the host check
    and the base64url decode (the steward, V2-147). Slice 5 makes both call one decoder that takes the expected host.
  - `BuildConfig`'s comment restates its fields and values. Slice 5, which edits that config, keeps only the reasons:
    no command prefix, stable event ids, and numbers from `tel:` only.
  - The zero `PortalEventBuffer` is pinned by the config golden.
  - "!bridge" is sent as written (patch 0003).
  - A phone send by LID and reply read-back are done.
  - Reaction rows keeping no part id is moot for WhatsApp, where a message has one part. It goes to `more-networks`
    for Meta's albums.
- Owner: CN-5's "one chat at a time" — (1) a send in one chat starts once C130's gap has passed since the last start in any chat, so a text goes while a video uploads in another chat, as WhatsApp and Beeper (portal_event_buffer 64) do [recommended]; (2) one network send at a time across every chat, as built, so any text waits for every upload. Undo: one line in runInTurn. Slice 6 builds (1) unless told otherwise.
- Owner: C130's gap between sends is 1 s, our number (C130 and Beeper name none) — keep 1 s (ten picked photos take ten seconds to start), or 0.5 s. Undo: the sendGap constant.
- Owner: one's own sent photo or video after the send — (1) the staged file becomes the message's copy on this phone, in the media cache the user can clear (CH-9), as WhatsApp keeps a sender's media [recommended]; (2) it is deleted and the bubble shows a placeholder until downloaded again from WhatsApp. Undo: (1) to (2) is one deletion. The second half of the question, "may a failed media send offer no retry", goes away by design: slice 8 keeps a retryable send's file. Slice 19 waits on this answer and is not carded.
- Owner: Delete "for me" (message.proto: "from this account alone") — (1) ship it erasing the message on this phone only, while WhatsApp would also erase it on the user's primary phone, until an upstream event lets it sync; (2) hide "Delete for me" until it syncs, as C150's parity asks. Undo: one capability flag. Meanwhile slice 14 builds delete for everyone only and refuses a delete with `for_everyone` cleared `NOT_ALLOWED`; `ChatCapabilities` has no "for me" flag yet, and the "for me" half is not carded.
- **V2-04 and V2-147 are dropped** (2026-12-05). This file holds V2-04's notes, and slices 13, 14, 16 and 17 are its
  remaining slice 3; its replay cases wait on V2-107, and the fake phone's `ListSends` stands in. Every V2-147 item
  sits in a slice: 4 (the connect race), 5 (the URI decoder, `BuildConfig`'s comment), 6 (claim order, ignored and
  ended sends), 12 and 8 (never handed over versus interrupted), 15 (late and out-of-order reaction answers), 22 (a
  staged file taken twice), 10 (erase).
  - V2-04 carried gate G2a. V2-08's need on it is met by slices 1–3 (the door its replays run through), and a
    dropped need counts as met. The lead decides whether G2a names slices 4–8 instead.
- Chief architect: slice 18 moves media preparation (transcoding, thumbnail, waveform, size, duration) from the core into both apps, and adds fields to `SendAttachmentRequest` and `ChatCapabilities`, which `conversation` and `media-and-chat-info` build to. It removes `readImageSize` and the core's image decoders from the send path.
  Ruled (chief architect, 2026-12-04): with `chat-list`'s `FetchMedia` line, accepted with a change. Coding media is a system service (RFC §3, principle 5): the core says what a chat takes, from bridgev2's `FileFeatures` (MIME types, size, width, height, duration), and the app encodes with the platform's codecs. The core decodes none of the user's media, and `FetchMedia` hands the app the network's file to scale. Changes: (1) one preparer per platform, in a shared app package that `media-and-chat-info` builds and every attach point calls, never code in a screen; (2) the prepared file and its thumbnail are written in the data directory, as today's path is, so the staged-file custody covers them; (3) slice 18's schema commit adds a sentence saying so to RFC §5.5. The stated size and duration are trusted (RFC §8.3's core and UI row).
  Answered (mautrix-engineer, 2026-12-05): slice 18 is rewritten to the three changes. It is not carded: it waits on
  `media-and-chat-info`'s preparer slice (that file has none yet; the hand-off is open) and on the security
  engineer's T5 line on platform-decoded media.
- Chief architect: `UNKNOWN` goes away once slice 9 proves a resent id reaches WhatsApp once. At start the outbox sends each interrupted send again under its command id, which removes `MessageStatus_UNKNOWN`, `MarkInterruptedSends` and RFC §5.6's "becomes unknown" (schema, core/store, RFC). If slice 9 fails, `UNKNOWN` stays and Retry is its way out.
  Ruled (chief architect, 2026-12-04): with the next line and the `attempts` line as one recovery, accepted, on slice 9's evidence. Recovery then puts an interrupted send back to waiting, and slice 7's wake hands it over under its `command_id`, so there is no second re-send path. `MessageStatus_UNKNOWN` is reserved, and RFC §5.4's status list and §5.6's "becomes unknown" change in the same commit. A send is re-sent on its own once: a second interruption of the same send fails it retryable, so a send that kills the process (an upload the OS ends for memory) cannot loop across launches. If slice 9 fails, `UNKNOWN` stays, and how it reads to a person is the owner's call, since CH-4 names no such state; it goes to the digest then.
  Answered (mautrix-engineer, 2026-12-05): slice 23 is that recovery. It waits on slice 9's result, so it is carded
  only once slice 9 passes. Until then slice 8's Retry is the way out of `UNKNOWN`.
- Chief architect: `reconcileOutbox` runs in `store.Open`, so a Notification Service Extension that opens core.sqlite while the app is sending marks the app's sends `UNKNOWN` (RFC §5.8's two processes). Reconciling belongs to the process that holds the connection lock. This needs a lifecycle and store change before G2b.
  Ruled (chief architect, 2026-12-04): with `notifications`' two-process line, accepted with a change: only the app recovers, as that line's (a) has it. `StartRequest` names the process, the extension never sends, so it never recovers. Recovery leaves `store.Open` for the app kind's `Start` in `notifications`' slice 18, which adds the process kind and lands before its slice 19 starts a core in the extension, the first second process to open core.sqlite; it does not wait for G2b's lock: after the `UNKNOWN` ruling a wrong recovery would re-send, not just mislabel. Recovery never goes into the Matrix side's `Start`, which `linking`'s slice 6 reruns on a live core. RFC §5.6 and §5.8 change in that slice's commit.
  Answered (mautrix-engineer, 2026-12-05): `notifications` builds the move; no slice here moves recovery (Design,
  "Process death"). Slices 8, 12 and 23 change what recovery does wherever it stands when they land.
- Chief architect: the user's own rows need no sender. Timeline runs could key own rows by `from_me`, which deletes `FindOwnSender` and the empty sender in a chat with no message of the user's from another device (core/store, `conversation`).
  Ruled (chief architect, 2026-12-04): proposal, `docs/proposals/0036-the-users-own-messages-are-known-by-from-me.md`. The line misses the memory windows: an own row's sender is how ingest, replyability and Remember tell the owner's messages (the `self` lists), and an empty one already gets its window refused by `WindowMessage.sender`'s `min_len: 1`, a bug the proposal's first step proves with a test. Meanwhile `conversation` may key own runs by `from_me` in its slice 1, and `FindOwnSender` stays until the memory and AI engineer answers.
  Answered (mautrix-engineer, 2026-12-05): no slice here touches `FindOwnSender` until 0036 is decided; its steps
  in `core/bridge` become a slice then.
  Decided (chief architect, 2026-12-07): 0036 is accepted (its status line). Card the `core/bridge` slice at your next return (`SendViaOutbox` writes no sender, `FindOwnSender` goes); nothing waits on it, since V2-346 stops windows reading an own row's sender.
- Chief architect: slice 12's outbox keeps RFC §5.4's command_id, message_rowid and state, plus next_at for a network's rate limit (CN-5), but drops `attempts`. CH-4 makes a retry the user's tap, so nothing retries on its own.
  Ruled (chief architect, 2026-12-04): rejected as to `attempts`, and `next_at` waits for a writer. Things do go again on their own: recovery's re-send after a kill (the `UNKNOWN` ruling) and a read sent again at the next wake (slice 16). `attempts` counts the dispatches begun, so recovery re-sends once and fails a second interruption retryable. `next_at` has no writer until CN-5's back-off exists, so slice 12 leaves it out, and the back-off's slice adds it with whatever WhatsApp's rate-limit refusal carries. RFC §5.4's outbox line changes in slice 12's commit to the table it creates. The `event` column holds only what no row holds (a reaction's emoji, an edit's old text), never a copy of a message row's content.
  Answered (mautrix-engineer, 2026-12-05): slice 12 is rewritten to it. `attempts` counts hand-overs begun, so it
  also tells a command never handed over (V2-147) from an interrupted one; a user's Retry starts the count again.

## Slices

Each slice: read this file, then only the files it names. Stop and write under "What is wrong" if the design does not
fit what you find. Never work around it. Shell calls use absolute paths. `mise run check` passes before each commit.
Behaviour tests go in `core/flows/appsends` through `core.Services` over the fake phone, following
`core/flows/appsends/appsends_test.go#startAppSends`. Tests follow the `add-test` recipe; a new core method follows
`add-core-service`. A bug fix starts with a failing test.

Listed in build order. The numbers are names other features' files cite, so they never change; new slices take the
next number. Slices 1–3 shipped as V2-04 (bbbefd882 through fd2cedc0a). Slices 4–8, 12 and 22 rewrite the same
functions of `core/bridge/outbox.go`, so each waits on the one before.

- **4. The outbox hands a send over only while its account is connected.** V2-179. Risk high.
   - Test first, in `core/flows/appsends`: after `Background`, `Send` leaves the row `WAITING_NETWORK`, not
     `FAILED_RETRYABLE`, and the fake took nothing.
   - The outbox keeps, per login, whether it is connected:
     - `SendBridgeStatus` sets it: connected or backfilling means connected, any other state means not;
     - the lifecycle clears it when it disconnects the accounts (`disconnectAccounts`) and when `NetworkChanged`
       reports offline, through a new exported `Connector.HoldOutbox`.
   - A send to a login that is not connected is written `WAITING_NETWORK` in its claim transaction and is not handed
     over.
   - `writeSendOutcome`'s `ErrNotLoggedIn` branch (`outcome.go:39`): once the wait commits, wake the outbox if the
     login is connected by then, so a connect between the refusal and the commit does not strand the send.
   - Must not change: `writeSendOutcome`'s mapping (nothing remaps an error), and no upstream patch.
   - A send handed over just as the socket drops still fails retryable, and Retry (slice 8) is its way out.
   - If the test shows the hold is not enough, stop and write it here.
- **10. Erasing a chat deletes its sends' staged files at once.** V2-180. Risk high (custody: `staged.go`).
    - In `core/bridge/intent.go#intent.DeleteRoom`, read the chat's staged names (a new `ListChatStagedSends` in
      `queries.sql`) inside the erase, then call `deleteStaged` after it commits, as
      `core/bridge/outbox.go` deletes a released send's file after its commit.
    - Done when: in `core/bridge/staged_test.go`, a chat erased with a waiting photo leaves no file.
- **11. A chat's capabilities reach its row and gate its sends.** V2-181. Risk medium.
    - Map the RoomFeatures `roomState.write` stores (`chat.capabilities`, `event.RoomFeatures` as JSON) to
      `ChatCapabilities` (send, reply, edit, delete_for_everyone, react, attach, voice, max_text_length) in one
      function in `core/store`, beside `core/store/chat.go#buildChatRow`, which fills it.
    - `Send` refuses `CHAT_READ_ONLY` and `TOO_LONG`, and `SendAttachment` refuses `KIND_NOT_ALLOWED`, from the same
      mapping. Later slices read the stored RoomFeatures' limits (edit and delete max age, a file kind's max size)
      through the same reader.
    - Done when: an L1 test in `core/store/chat_test.go` covers each field, and a flow test shows a read-only group
      refusing `Send` with nothing written (if the fake phone cannot present an announcement group, add it to
      `core/harness/phone`).
    - Must not change: no network name. A capability the source does not state stays false.
- **5. A send's id is minted at the tap.** V2-182. Risk high. Needs slice 4.
   - Before coding, read `bridgev2/database/message.go#GetPartByTxnID`. If it does not match on `send_txn_id` when
     `OutgoingMessageReID` is set, stop and record that here.
   - In `core/bridge/outbox.go#Connector.SendViaOutbox`, build the event id as `database.NetworkTxnMXIDPrefix` plus
     `GenerateTransactionID` when `c.bridge.Network` implements `bridgev2.TransactionIDGeneratingNetwork`, else
     `database.RandomTxnMXIDPrefix` plus `rand.Text()`. Write it as the row's `command_id` (`InsertMessage` in
     `core/store/queries.sql`, then `mise run gen`).
   - `Connector.SendMessageStatus` finds the row by `command_id` for a source event id that starts with
     `database.TxnMXIDPrefix`.
   - Set `DeduplicateMatrixMessages: true` in `core/bridge/build.go#BuildConfig` and update the config golden
     (`core/networks/whatsapp/config/testdata/upstream.diff`). Its
     comment keeps only the reasons (no command prefix, stable event ids, numbers from `tel:` only), not the fields.
   - Delete `sendIDKind`, `formatSendEventID` and the rowid branch of `parseEventID` (`core/bridge/ids.go`).
   - `core/bridge/uri.go#parseFileURI` and `parseMediaURI` call one decoder that takes the expected host.
   - The stop rule also covers the random-prefix path: if bridgev2 cannot recognise a repeat under
     `RandomTxnMXIDPrefix`, record which networks the guarantee holds for.
   - Done when:
     - the app-sends replay passes;
     - an L1 test in `core/bridge/outbox_test.go` over `core/harness/network#Start` shows the same row dispatched
       twice reaching the network once, the row sent, and the id the network took equal to the row's `command_id`.
   - Must not change: the row's key (its rowid), the statuses, or that errors stay `sensitive`.
- **6. Sends are handed over off the RPC, in order per chat.** V2-183. Risk high. Needs slice 5. Builds the Owner
   line's option (1), as the digest says; undo is one line in `runInTurn`.
   - `SendViaOutbox` returns once the row is claimed. A goroutine per chat with claimed rows hands them over in rowid
     order, under the bridge's `BackgroundCtx`, so the RPC's context ending never strands a claimed send.
   - `runInTurn` paces starts: take the turn, wait out the gap, record the start, give the turn back, then hand over.
   - A send bridgev2 ignores fails for good and releases its file. A row that cannot be read back does the same
     (`flushWaitingSends`' "does not read back" branch).
   - `flushWaitingSends` folds into the per-chat hand-over: a woken login starts its chats' goroutines. `Close`
     waits for every goroutine.
   - If the fake cannot hold an upload, add that to `core/harness/phone`.
   - `core/chat/send.go#Service.sendViaOutbox` loses `taken`, and `core/chat/attachment.go` removes the app's file
     once it is staged. Change the comment on `SendAttachmentRequest.path` in its own schema commit.
   - Done when, in `core/flows/appsends`:
     - `Send` answers before the fake acknowledges (`AnswerSend` not called);
     - a text to a second chat reaches the fake while the first chat's photo upload is held;
     - two `Send`s to one chat, made at once from two goroutines, reach the fake in the order of their rows;
     - a send bridgev2 ignores ends `FAILED_PERMANENT` with its file gone.
   - Must not change: `PortalEventBuffer` 0 (the reason is under Design), per-chat order, or `sendGap`.
- **22. A staged file is taken by one send.** V2-184. Risk high (custody: `staged.go`). Needs slice 6.
    - Taking a staged name for a send, and deleting it when the send leaves, are exclusive with any other claim of
      that name: a second send naming a file already taken is refused (`errStagedTwice`) with nothing written, even
      while the first send releases it.
    - One way that fits: the claim renames the staged file, through the same `os.Root`, to a name of the send's own
      (from its `command_id`) before its transaction, so a second taker finds no file; a claim whose transaction fails
      deletes the renamed file. If you find a simpler exclusive rule, write it here first.
    - Done when: an L1 test in `core/bridge/staged_test.go` races two sends naming one staged file, and exactly one
      row is claimed, the other is refused with no row, and the file is deleted only once the claimed send leaves.
    - Must not change: `os.Root`, `O_EXCL`, `StagedLimit`, or `sweepStaged`'s rule (a file no outbox row names goes).
- **7. The lifecycle wakes and flushes the outbox** (RFC §5.6). V2-185. Risk high. Needs slices 4 and 22.
   - Export `Connector.WakeOutbox(ctx)` in `core/bridge/outbox.go`. It marks a login connected and hands over its
     waiting sends.
   - `core/lifecycle/lifecycle.go` calls it once a login is proved connected:
     - after `Foreground`'s probe passes (in the branch that connects, probe once the connect returns, within
       `probeDeadline`);
     - after `NetworkChanged` reports online and the reset reconnects;
     - after `Wake` connects.
   - `Background` waits, within its grace, for the hand-overs in flight, then holds the outbox before it disconnects.
   - Done when: a text sent in Background shows `WAITING_NETWORK`; after `Foreground` the fake took it exactly once
     and the row is sent; and a text whose upload the fake holds is sent, not cut off, when `Background` comes while
     it is in flight.
   - Must not change: the wake from `SendBridgeStatus`. Do not use `SendReconnectWait`: it waits only on
     `ErrNotLoggedIn`, which a login whose tokens are valid never returns. Nothing of ours polls `IsLoggedIn` or reads
     bridgev2's state queue. Recovery stays out of the Matrix side's `Start`.
   - If the probe cannot prove a fresh connection, stop and write it here.
- **12. The outbox holds commands, not message rowids** (RFC §5.4). V2-187. Risk high (store migration; consult the core
    engineer). Needs slices 22 and 7.
    - Add `core/store/NNNN_outbox_commands.sql`, the next free number, with `command_id` primary key, `chat_id`,
      `message_rowid` (nullable), `kind`, `event` json, `state` and `attempts`. No `next_at`: CN-5's back-off adds it
      with its first writer.
    - `event` holds only what no row holds (a reaction's emoji, an edit's old text), never a copy of a message row's
      content.
    - `attempts` counts hand-overs begun, written in a commit before each hand-over.
    - Move sends onto it with no other behaviour change, and update `reconcileOutbox` (wherever it runs by then),
      `store/outbox.go` and `queries.sql`. Recovery puts a command with no hand-over begun back to waiting instead of
      marking it `UNKNOWN`; one with a hand-over begun is marked `UNKNOWN` as today.
    - Change RFC §5.4's outbox line to this table in the same commit.
    - Done when: every test in `core/bridge` and `core/flows/appsends` passes unchanged, `outbox_kill_test.go` still
      reconciles a claimed command, and a new kill test shows a send killed before its hand-over waiting, then sent
      once after the wake.
    - Must not change: the statuses or the custody of logs. Erasing a chat or a message removes its commands, `event`
      included, in the same transaction, as today's `outbox` cascades from `message`.
- **8. Retry** (CH-4). V2-188. Risk high (custody: it keeps staged files and changes the sweep). Needs slice 12.
   - New `core/message/retry.go#Service.Retry`, shaped like `core/message/reaction.go#Service.React`.
   - `RetryViaOutbox` sets a `FAILED_RETRYABLE` or `UNKNOWN` row pending again and claims its command again, under its
     own `command_id`, with `attempts` at zero (a tap starts the count again).
   - A retryable failure, and a send interrupted by a kill, keep their staged files:
     - `writeSendOutcome` releases a file only once the send is sent or failed for good;
     - `core/store/outbox.go#reconcileOutbox` stops removing the file names of interrupted sends
       (`UnnameInterruptedSends`);
     - `sweepStaged` keeps the files of failed-retryable and `UNKNOWN` rows.
   - Done when:
     - a text and a photo the fake refuses once are Retried, the fake holds each once under its first id, and the
       photo's file is deleted only after it is sent;
     - a photo send killed mid-upload (`outbox_kill_test.go`'s `killer.Crash`) can be Retried after the restart;
     - a sent or permanently failed row answers `RETRY_REFUSAL_NOT_RETRYABLE`.
   - Must not change: a retry never mints a new id.
- **9. Prove on the test number that a resent id reaches the chat once.** V2-189. Risk high. Needs V2-107's devclient
   and slice 8.
   - Send a text, kill the process after WhatsApp's acknowledgement and before bridgev2 writes its row, start again,
     and Retry. Human pace, one chat (C130), the test number only.
   - Done when: the test number's phone shows one message, and the result is written under the `UNKNOWN` ruling
     above. If it shows two, write that there and stop: the owner's digest line on how an unknown send reads follows.
- **13. Edit** (PU-4; V2-04's remainder). V2-190. Risk medium. Needs slices 11 and 12.
    - New `core/message/edit.go#Service.Edit`, shaped like `React`.
    - `EditViaOutbox` writes the new text at once (`writePartEdit`), keeps the old text in the command's `event`, and
      queues an `m.replace` of the part's event id. A refusal puts the old text back.
    - Refuse `NOT_ALLOWED`, `TOO_OLD` (the stored RoomFeatures' `edit_max_age`, read through slice 11's reader) and
      `TOO_LONG`.
    - Done when: the fake's `ListSends` holds a MESSAGE_EDIT of the original id with the new text, and the row shows it
      edited at once.
- **14. Delete for everyone** (PU-4; V2-04's remainder). V2-215. Risk high (erase path). Needs slices 11 and 12.
    - New `core/message/delete.go#Service.Delete`.
    - For everyone: erase the row at once through `Connector.erase` and `writeRedaction`, as an incoming delete is
      erased, and queue the redaction of its event id. Refuse `TOO_OLD` by the stored RoomFeatures' `delete_max_age`.
    - With `for_everyone` cleared, refuse `NOT_ALLOWED` until the owner answers the "Delete for me" line; then a
      second slice erases on this phone only and sends nothing, or the capability hides it.
    - Done when: the fake holds one REVOKE of the original id, the row is gone at once, and a delete for me is refused
      with nothing changed.
- **15. A reaction shows at the tap and survives a kill, and its row is what the network took.** V2-192. Risk high (the unreact erase).
    Needs slice 12.
    - `React` and `Unreact` write a command the timeline draws as the user's reaction straight away. bridgev2's
      answer confirms it, and a refusal removes it.
    - An answer of Queued and Success with `ErrHandlerBackgrounded` (`bridgev2/portal.go:443`) keeps the reaction
      shown and waits for the late outcome; it is not an error.
    - Outcomes are written in the order the reactions were handed over, so on a network with one reaction per sender
      the last tapped stands.
    - Done when: a `React` sent in Background shows on the row at once, and after `Foreground` the fake holds exactly
      one reaction; two reactions to one message in quick succession leave the second's emoji on the row.
- **16. MarkRead** (V2-04's remainder). V2-193. Risk medium. Needs slices 7 and 12.
    - New `core/chat/read.go#Service.MarkRead` calls `ReadViaOutbox`. Each chat has one read command, where the
      newest read wins, and it is sent at the next wake if the network did not take it.
    - Done when: the unread count clears at once, and a read made offline reaches the fake as one receipt after
      `Foreground`.
    - Must not change: the privacy rule stays whatsmeow's. V2-68 (`whatsapp-fidelity`) keeps bridgev2's read position
      right.
- **17. SetTyping** (V2-04's remainder). V2-194. Risk low. Needs slice 6.
    - New `core/chat/typing.go#Service.SetTyping` sends an ephemeral typing event through `handOver`. It is never
      queued, and is sent at most once per interval, a named constant with its reason.
    - Done when: the fake sees composing and then paused. Add the fake's side in `core/harness/phone` if it lacks one.
- **20. Large files stream.** V2-195. Risk high (upstream). Needs slices 11 and 22.
    - Carry a mautrix-whatsapp patch that re-uploads a document through `DownloadMediaToFile` and whatsmeow's
      `UploadReader`. `intent.DownloadMediaToFile` serves the staged file, and `StagedLimit` comes from the chat's
      stored RoomFeatures (`event.FileFeatures.MaxSize` of the file kind, through slice 11's reader), with today's
      100 MiB where the source states none.
    - Done when: a 300 MiB file sends to the fake within the phone's memory budget (`core/harness/budget`). The PR is
      the owner's to send (O-2).

Not carded yet, each with what it waits on:

- **23. An interrupted send goes again once, on its own.** Waits on slice 9 passing; needs slices 7 and 12, and
    `notifications`' slice 18 (recovery in the app's `Start`).
    - Schema commit first: `MessageStatus_UNKNOWN` reserved (name and number).
    - Recovery puts an interrupted command (`attempts` 1) back to waiting, and slice 7's wake hands it over under its
      `command_id`; a second interruption (`attempts` 2) fails it `FAILED_RETRYABLE`, so a send that kills the process
      cannot loop across launches.
    - Delete `MarkInterruptedSends`. RFC §5.4's status list and §5.6's "becomes unknown" change in the same commit.
    - Done when: a send killed mid-hand-over is sent once after the restart's wake, and one killed twice is
      `FAILED_RETRYABLE` with its file kept.
- **18. A media send carries what the network shows.** Waits on `media-and-chat-info`'s preparer slice and the security
    engineer's T5 line on platform-decoded media.
    - Schema first, in its own commit, with RFC §5.5's sentence that the apps prepare media into the data directory:
      - `SendAttachmentRequest` gains width, height, duration_ms, waveform and thumbnail_path;
      - `ChatCapabilities` gains what each kind accepts, from bridgev2's `FileFeatures` (MIME types, size, width,
        height, duration).
    - Then `describeAttachment` fills the `OutboxFile` from the request, trusting the stated size and duration (RFC
      §8.3), and the thumbnail, written in the data directory by the app, is staged and sent as `info.thumbnail_url`.
    - Delete `readImageSize` and its image imports: the core decodes none of the user's media.
    - Done when: the fake's opened voice note has its seconds and waveform, a video has its thumbnail, and
      `photos_test.go` passes.
    - Contract for `media-and-chat-info` and `conversation`: every attach point calls the platform's one preparer,
      which transcodes to the advertised types.
- **19. Your own sent photo stays viewable after the send.** Waits on the owner's answer above and
    `media-and-chat-info`'s media cache.
    - For answer (1): when a send succeeds, its staged file moves into the cache, and the row names the moved file.
- **21. The Outcome's proof on both platforms** with the test number, as written under Outcome. Waits on
    `conversation`'s composer wired to these calls and slices 4–18. The feature closes on it.
