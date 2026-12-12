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

Proof, on a real phone of each platform linked to the test number's WhatsApp (C130: every send a tester's own tap,
never bulk or scripted, never the owner's account): in one chat, send each kind above once, from the app's composer and long-press menu. Turn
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
  - Built today: `runInTurn` paces every hand-over across all chats, one at a time, each starting at least `sendGap`
    (1 s) after the last one started, holding the `turn` channel (`core/bridge/bridge.go:51-72`) for the whole
    hand-over. C130 as amended (owner, 2026-12-07; RFC §5.3 as the chief architect ruled 2026-12-08) has no pause of
    ours and no order across chats, so slice 6 deletes `runInTurn`, `turn` and `sendGap`.
  - With `PortalEventBuffer` 0 (recorded in `core/networks/whatsapp/config/testdata/upstream.diff`), bridgev2 handles
    the event synchronously, one event at a time per portal under the portal's own lock (`portal.go#queueEvent`). So
    the network's whole send, a media upload included, runs inside the RPC and inside the turn today. The lock is not
    the whole of a chat's order: after five minutes bridgev2 answers `ErrHandlerBackgrounded` and lets the lock go
    while the handler still runs (the "V2-183 is parked" item). After slice 6 a chat's order is its goroutine handing
    its sends over in rowid order, each once the send before it is finished (slice 6's completion contract), and
    nothing orders sends across chats.
  - A network's rate-limit answer backs off that account's sends (C130): nothing does today (slice 26, not carded).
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
  Slice 6 settles a send in one more place, `core/bridge/bridge.go#Stop`: a send handed over with no status when the
  bridge stops. It settles it through the same `core/store` function recovery calls, and only for that send.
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
    `from_me` in its slice 1. `FindOwnSender` stays until proposal 0041 is answered.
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
    - Answered (mautrix-engineer, 2026-12-08): the outbox holds a login's sends only when the login is not
      connected. An account the lifecycle never disconnects is still connected, so its send going out `SENT` is right,
      and the regression's setup was wrong, not the hold. Slice 4's test takes the path a person takes: Foreground,
      then Background past its grace, then `Send`. `HoldOutbox` stays in `disconnectAccounts`, the one place the
      lifecycle drops a connection; the hold on `NetworkChanged` offline moves to slice 7, beside the wake its
     reconnect needs.
    - What the run did show is the lifecycle's: a Background after linking keeps an account connected that the
      lifecycle does not know it holds (`l.connected` false), so the OS suspends a live socket, and the next Foreground
      connects a client that is already connected. That is `app-lifecycle`'s (hand-off below), and slice 4 does not
      wait on it.
    - Built (mautrix-engineer, 2026-12-08, V2-179). That lifecycle gap now costs sends. The Foreground connects a
      client that is already connected, so whatsmeow answers `ErrAlreadyConnected`, and mautrix-whatsapp reports
      `UNKNOWN_ERROR` (`connector/client.go:273`). Slice 4's rule holds the login on that state.
      `unknown_error_auto_reconnect` stays unset (`core/networks/whatsapp/config/config.go:70`), so the hold lasts
      until the next Background disconnects the login and a Foreground connects it. The replay hit this:
      `startAppSends` linked with no Foreground before it. It now sends Foreground first, as both apps do once Start
      answers (`ios/.../Platform/CoreStart.swift#sendForeground`, `android/.../app/CoreStart.kt:63`). Linking needs an
      active screen, so no app path links before a Foreground. The replay's setup changed and its assertions did not.
      A Wake refresh leaves `l.connected` true, so the next Foreground probes rather than reconnects. `app-lifecycle`
      should still treat a client that is already connected as connected, so no Foreground reports an error over a
      live socket.
    - The slice's design did not hold in two places, and the security review (V2-179 verdict, 2026-12-08) found both.
      As built:
      - "The release needs no new code" was wrong. bridgev2 delivers a state after the call that sent it, from a
        queue (bridgestate.go:354-379), and retries a failed write 2 s and then 4 s later. KeepAliveRestored also
        sends Connected at any moment (handlewhatsapp.go:250). So a Connected can land after `HoldOutbox` and let a
        disconnected login go. `outboxHolds` therefore keeps the lifecycle's mark (`parked`) apart from the reported
        state. `HoldOutbox` sets the mark, a new `Connector.ReleaseOutbox` clears it, and a reported Connected lets a
        login go only when it carries no mark. The lifecycle calls `ReleaseOutbox` just before each connection it
        opens (`connectAccounts`, a doorbell's pass) and `HoldOutbox` once each ends (`disconnectAccounts`, after
        `runBackgroundSync`), through `Service.parkOutbox`.
      - "HoldOutbox in `disconnectAccounts` only" was too narrow. A doorbell's pass reports Connected (WhatsApp's
        `ConnectBackground`, `handlewhatsapp.go:178`) and ends with a disconnect that reports no state
        (`connector/client.go:340`), so the outbox holds after it too.
    - mautrix-whatsapp reports a live connection as `TRANSIENT_DISCONNECT` with `wa-phone-offline` once the phone has
      been unseen for 12 days (`WhatsAppClient.FillBridgeState`, phoneping.go:33-37, upstream's own TODO calls it
      wrong). WhatsApp still takes this device's sends then, so holding them would be a regression. The network says
      which states keep a live connection: `bridge.Network.Live` (a `LiveState`), set by
      `core/networks/whatsapp#isLiveWithPhoneOffline`. `core/bridge` names no network's error code. The upstream fix
      (have `FillBridgeState` keep Connected and say the warning another way) needs the owner's go-ahead to publish
      and would let the hook go.
    - `isSignedOut` moved from `outcome.go` to `bridge.go`, beside `SendBridgeStatus`, its second reader.
    - V2-179's Done when asks for the replay to pass "unchanged". Its shared setup changed (above), and its assertions
      did not; the ticket's wording should say so.
    - A risk for slice 6. A login that reported Connected but whose client still says it is not logged in has each
      refused send woken again by the `ErrNotLoggedIn` branch's wake: flush, refusal, wake, flush. Today the door's
      `sendGap` paces this loop to one hand-over a second until the client's next state holds or signs out the login.
      Slice 6 deletes `sendGap`, which makes the loop unpaced. Slice 6 should wake from the refusal only on a let-go
      that came after the hand-over began, for example a per-login connect count read before `handOver` and compared
      after it.
  - Slice 4's rule to queue every disconnected login also covers `StateBadCredentials`. The unchanged
    `TestASendOfASignedOutLoginFailsRatherThanWaits` passes and requires `FAILED_RETRYABLE` for that state.
    The slice needs a claim-time rule for signed-out accounts if that behavior is to be preserved without a hand-over.
    - Answered (mautrix-engineer, 2026-12-08): a signed-out login is not held. The hold is for a login a connection
      will bring back; `isSignedOut` (`outcome.go:75`) already names the states no connection ends. So a login is held
      after `HoldOutbox`, or while its last reported bridge state is neither connected, backfilling nor signed out
      (one that reported none yet is not), and is let go by a connected or backfilling state. A signed-out login's send is handed over as today, bridgev2 answers
      `ErrNotLoggedIn`, and the row fails retryable; the unchanged test keeps passing and nothing is remapped.
- **Waiting sends never wake after a Foreground.**
  - The only wake is `SendBridgeStatus` seeing the login connected.
  - bridgev2 drops a connected state that repeats the last one within its TTL (bridgestate.go:310,
    status/bridgestate.go:215). mautrix-whatsapp's `Disconnect` sends no state (client.go:427), so the connected state
    after a reconnect within that TTL is dropped.
  - RFC §5.6's Foreground "wake the outbox" was never built: `core/lifecycle/lifecycle.go#Service.Foreground` makes
    no outbox call. This was V2-04's open (c); slice 7 fixes it.
- **Background does not flush the outbox.** RFC §5.6's Background row says to flush the outbox before disconnecting.
  `Service.Background` stops the uploads and disconnects, and makes no outbox call. Today an inline send ends before
  its RPC answers, so nothing is lost. Once slice 6 moves hand-overs off the RPC, Background's grace is the flush:
  the connections stay for it while the workers hand sends over. A send still running at its end is cut off (the
  2026-12-12 answer below), and slice 7 proves both.
  - V2-185 is parked (mautrix-engineer, 2026-12-12). Slice 7 requires the lifecycle to disconnect at grace expiry
    and lets a send still in flight finish on the running bridge. In the app-sends reproducer, the app sends a photo
    and enters Background while the fake holds the media upload. Releasing it within the grace delivers one
    message and marks the row sent. Releasing it after Background answers on time leaves the fake with zero
    messages and the row `FAILED_RETRYABLE`. The row is pending until the upload is released. The current path
    already waits out the grace, so a terminal-status wait takes the same disconnect path while the upload is held.
    `disconnectAccounts` closes the WhatsApp socket through `WhatsAppClient.Disconnect`. The completed HTTPS upload
    still needs that socket for `handleConvertedMatrixMessage` to send the message. Keeping the bridge and handler
    alive leaves that send without a connection. RFC §5.6 requires the account disconnected on Background's
    return. Resolve which result to require at expiry before building the wait. The focused reconnect text test
    already passes and does not prove a lifecycle wake. Reproducer and test output are in the V2-185 hand-off.
    - Answered (mautrix-engineer, 2026-12-12): RFC §5.6 stands. "No lock at suspension" has `Background` answer only
      once no account is connected, so no send keeps a connection past the grace. Slice 7 is rewritten to this:
      - The grace is the flush. `holdConnections` keeps the connections for the whole grace, whatever is in flight,
        and slice 6's workers hand sends over throughout it. A wait that ends when the sends in flight have their
        status would change nothing anyone can see, so `Background` gains no wait and `AwaitHandOvers` is dropped.
        That a send inside the grace is sent already passes (the reproducer's first case). It stays as a guard.
      - At the grace's end the lifecycle holds the outbox and disconnects on time, as built (`disconnectAccounts`).
        Nothing of ours cancels a send still running then; only `BackgroundCtx` does. It takes the status its handler
        reports: with the socket closed, `FAILED_RETRYABLE`. If a `Foreground` has connected the account before the
        handler sends, it is sent. If the process dies first, recovery marks it `UNKNOWN`. Retry (slice 8) is the
        way out of both, the same rule as slice 4's send handed over just as the socket drops. Nothing remaps the
        failure to waiting: that would re-send a handed-over send on its own, which waits on slices 9 and 23.
      - The sends queued behind it in its chat go waiting at the hold (slice 6's hold read before each hand-over), and
        the next connection's wake sends them.
      - The proof that fails until the lifecycle wakes is `NetworkChanged`'s. Offline holds nothing today. Once slice 7
        parks the login there, a reported Connected cannot let it go (`isLetGo` needs no park), and the online reset
        goes through `ResetNetworkConnections`, not `connectAccounts`, so nothing but `WakeOutbox` releases it.
    - Owner: a photo or video still uploading when the 30 s after leaving the app run out. (1) It fails, and a tap
      on Retry sends it; a send cut off this way goes again on its own once slice 23's re-send covers it
      [recommended, as RFC §5.6 has it]. (2) The upload keeps going after the app leaves the screen, as WhatsApp's
      own does. That needs a platform background upload outside whatsmeow and a §5.6 change. Undo: none needed for
      (1). Meanwhile slice 7 builds (1).
  - Built (mautrix-engineer, 2026-12-12, V2-185). Decisions and what is left:
    - A reset reconnects after it returns: whatsmeow's `ResetConnection` closes the socket at once and redials from
      `autoReconnect`. A probe straight after it fails at once, so the proof waits first. `bridge.Network` gained
      `AwaitReconnect` (WhatsApp's is whatsmeow's `WaitForConnection`, bounded by `probeDeadline`), and the probe runs
      after it. `WaitForConnection` alone proves nothing: whatsmeow keeps `isLoggedIn` across reconnects, so it
      returns on any open socket. The probe keeps its fail-at-once contract, so Foreground's probe of a dropped socket
      still resets at once, not after a 3 s wait.
    - The proof (`lifecycle.go#wakeProvedOutboxes`) runs only when a Matrix side holds an outbox, so
      `core/lifecycle`'s tests (over `NoMatrix`) record no new probe. Its coverage is the `appsends` flow tests.
    - Foreground's failed-probe reset also proves and wakes (`resetConnectionsThenWakeOutboxes`), which the slice did
      not list: without it, a login parked offline during the grace stays parked after that reset. That proof runs
      within what is left of the failed probe's deadline, so Foreground holds the turn no longer than before (review,
      2026-12-12): Android sends ON_STOP's Background only once Foreground answers, and `stopBound` leaves room for one
      probe. After a probe that ran out, nothing is left, and the reset's login stays held until the next proof.
    - Proposed by the review, not built here: the `add-test` recipe asks for named cases with `t.Parallel()`, which
      `core/flows/appsends` and `core/networks/whatsapp`'s tests do not use; the recipe or the packages change as one.
    - Open: if the proof after a reset runs out (a reconnect slower than `probeDeadline`, as after airplane mode),
      nothing lets the parked login go until the next Foreground whose probe passes, or a Background then Foreground.
      A reported Connected cannot (`isLetGo` needs no park). A fix: `NetworkChanged` online parks nothing and lets go
      on a Connected reported after the reset began, for example a per-login reset count, as slice 6's
      connect count does for refusals. Not carded; the feature's owner decides.
    - `NetworkChanged` online now holds the turn up to `probeDeadline` while it proves the reset, where it returned at
      once. An account whose `Connect` failed while offline has no socket and no reconnect loop, so the reset does
      nothing and the wait runs the full 3 s each time.
    - Not smoke-tested on the test number. After a cold `Connect`, `WaitForConnection` returns at once (whatsmeow's
      stale `isLoggedIn`), so the keepalive can go out before `<success>`. The fake answers it; if the real server
      ignores a pre-auth IQ, every cold Foreground waits `probeDeadline` and its lifecycle wake never fires (the sends
      still go by the reported Connected). The G4 walkthrough shows it first if no one runs it before.
    - Foreground's probe-passes wake has no test that fails without it, and may never let go a park: `NetworkChanged`
      waits for the turn Background holds, so the grace disconnects before an online inside it, and the next
      Foreground connects. It stays as the slice wrote it, a let-go after every proved connection.
- **The RPC and the door are held for the network's whole send.**
  - `SendViaOutbox` dispatches inline, and `runInTurn` keeps the turn while `handOver` runs bridgev2 synchronously.
  - `Send` therefore answers only after WhatsApp acknowledges, though chat.proto says it "writes the message as a
    pending row at once and queues it".
  - A text in any chat waits behind a 100 MiB upload in another.
  - Two sends claim in order A, B and can take the turn B, A (`outbox.go:153` and `:387`), so even one chat's order
    is not held.
  - Redesign: the RPC answers once the row is claimed. Each chat's sends are handed over in order, off the RPC, from
    one goroutine per chat, with no pause between them and no wait on another chat (slice 6, C130 as amended). This
    deletes `runInTurn`, `turn`, `sendGap`, `sendViaOutbox`'s `taken` and SendAttachment's "remove the app's file only
    if taken" branch.
  - V2-183 is parked (mautrix engineer, 2026-12-09). With `PortalEventBuffer` 0, bridgev2's `queueEvent` holds
    the portal lock only until `handleSingleEventWithDelayLogging` returns. After ten 30-second ticks it answers
    `ErrHandlerBackgrounded` and unlocks while the send's handler still runs (mautrix v0.33.0, `portal.go:360-372`,
    `:435-493`). WhatsApp can be in its media upload then: the connector removes both the global and response
    header deadlines on its media client (`pkg/connector/proxy.go:69-86`), and converts and uploads media before
    `Client.SendMessage` (`pkg/connector/handlematrix.go:98-104,146`).
    A `synctest` over the real zero-buffer bridge and a held network handler saw the second send in the same chat
    reach the fake before the first handler was released. As specified, a chat worker that moves on when
    `QueueMatrixEvent` returns can do the same. The design needs an explicit completion contract for this case,
    including shutdown while a handler is backgrounded. See `V2-183.handoff.md` for the reproducer.
    - Answered (mautrix-engineer, 2026-12-11): the core can learn every terminal result, so bridgev2 needs no change
      and slice 6 states the contract. It reads as follows in bridgev2 v0.33.0.
      - Status arrives before the answer. Every exit of a message handler that reached the network reports a status
        through `Matrix.SendMessageStatus`, our `Connector.SendMessageStatus`, and it does so before the handler's
        done callback:
        - a success at `portal.go:1476`;
        - an error that carries `WithMSSError`, sent at `:613-617`;
        - a recognised repeat at `:1414`.
        mautrix-whatsapp never answers `Pending` (`handlematrix.go:164` only sets `RemovePending`), so no status
        comes after an echo. Our `SendMessageStatus` is synchronous. So when `QueueMatrixEvent` answers, a send's
        status has already arrived, unless the answer is `ErrHandlerBackgrounded`, and then the status arrives
        when the handler ends.
      - Three exits report no status:
        - A failure before the network, `EventHandlingResultFailed.WithError` (`portal.go:1265`ff), and bridgev2's
          `Ignored` with no event id. Both are synchronous and the handler has ended, so the send fails for good.
        - A panic, which answers the zero result and sends its status from a new goroutine (`:588`). It reached
          the code that may have sent, so the worker waits for that status and never fails it on the answer.
        - A handler whose portal context ended, which returns before the status (`:609`). The portal's context is
          a child of `Bridge.BackgroundCtx` (`:146`), and the handler runs under it (`getEventCtxWithLog`, `:526`).
          So this is the bridge stopping, or the chat being deleted or merged (`unlockedDeleteCache`, `:5910`), and
          each needs its own end to the wait.
      - The stop order (`bridge.go#stop`, `:500-522`) is `PreStop`, then the logins disconnect, then `Matrix.Stop`,
        then `BackgroundCtx` is cancelled. whatsmeow's upload and send take that context (`upload.go:282`,
        `NewRequestWithContext`), so the cancel ends an upload that has no deadline. Nothing that runs before the
        cancel can therefore wait for a hand-over. `PreStop` only stops new hand-overs, and the wait for the workers
        runs after `br.Stop()` returns, in `core/bridge/bridge.go#Stop`.
      - Considered and not taken:
        - Setting bridgev2's exported `EventHandlingTimeoutTicks` (`portal.go:117`) high enough would keep every
          send synchronous with no patch. But it is process-wide, so it would also take away the escape a stuck
          incoming handler has, and that handler blocks the network's event loop under `PortalEventBuffer` 0.
        - A bridgev2 patch that exposes the handler's end is not needed, because the status is the end, and
          shutdown is settled the way recovery settles a kill.
      - The limit: once the cancel ends a backgrounded handler, nothing reports its end. A send the network took
        in the instant before the cancel is settled `UNKNOWN`, as a kill in that instant leaves it. Its late
        success status changes nothing, since `MarkPartSent` and `FailPart` bind `status IN (pending, waiting)`.
        Retry (slice 8) is the way out, and bridgev2's dedup or the network's (slice 9) keeps it to one message.
      - A handler that never ends holds only its own chat's later sends, until the bridge stops. No timer of ours
        cuts it, since a cut would let the next send overtake one that may still land, which is this bug. Other
        chats are not held.
    - Checked in V2-183 against the patched bridgev2. Full portal deletes call `DeleteRoom`. A merge of two mapped
      portals emits a tombstone, then calls `DeleteRoom` for puppets only. The re-ID paths that delete a portal
      without a Matrix room cannot have an app send. `RemoveMXID` callers request a puppets-only delete and
      `removeMXID` leaves the portal context alive, so the handler still reports. A missing portal signals
      `ErrNoPortal` before its ignored result; the recorded status still decides that send. The permanent-failure
      fallback covers an ignored answer without a terminal callback.
    - WhatsApp flow tests start serially. Parallel connector starts raced on process-wide `store.DeviceProps` and
      libsignal logging in the race detector. Concurrent sends still run inside a single bridge in the order test.
- **A claimed send that was never handed over is marked unknown after a kill.** A send is claimed before it is handed
  over (today it waits in `runInTurn`; after slice 6, behind its chat's earlier sends), so a process death in the wait makes a send the network never saw `UNKNOWN` and drops its
  file (`outbox.go:153`, `store/outbox.go:28`). Slice 12's `attempts` tells the two apart: a command with no dispatch
  begun goes back to waiting at recovery, and slice 8 keeps the file of one that did.
- **A staged file can be lost to a second send naming it.** `buildMessageContent` opens the staged file before the
  claim (`outbox.go:114`), and the release deletes it after its transaction commits. A second call with the same name
  can open it while the first send releases it, claim it after, and lose the file to the first's `deleteStaged`.
  Today each `SendAttachment` stages its own copy, so only a caller bug reaches it, but custody should not rest on
  that. Slice 22 makes taking a staged file exclusive.
  - As built (V2-184, 2026-12-12): `takeStaged` renames the staged file, through the media directory's `os.Root`,
    to `send-` and `digest.Sum(TakenFile, command id)` before the claim's transaction. The row names the taken file,
    and a send refused after the take deletes it. A name in the taken form is refused (`errStagedTwice`) before any
    rename: otherwise a send naming another's taken file would move it away. The claim's `SendHoldsFile` check is
    gone; `settleClaim` still uses the query. Open: (1) a crash between the rename and the commit leaves a taken file
    no row names, which `sweepStaged` deletes at the next start, as its rule already says. (2) Slice 8 (Retry) keeps a
    failed send's file: a retry re-sends the same row, so it must not take the file again (its row already names
    the taken name, and `takeStaged` refuses that form). (3) Slice 12's commands should keep the taken name keyed by
    the command id, so a command's file is found from its id alone.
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
  - The random fallback cannot be recognised, so it goes (resolved 2026-12-09, V2-182's stop). With
    `OutgoingMessageReID`, bridgev2 replaces the input event id before it inserts the sent part
    (`bridgev2/portal.go:1458`), and `GetPartByTxnID` matches only the saved `mxid` or `send_txn_id`
    (`bridgev2/database/message.go:66,127`). `send_txn_id` is filled from `parseInputTransactionID`, which reads only
    `NetworkTxnMXIDPrefix` (`portal.go:1258`, `:1588`). Under `RandomTxnMXIDPrefix` it is stored NULL
    (`database/message.go:343`), so a repeat would reach the network again.
  - Every network we ship or plan implements `TransactionIDGeneratingNetwork`, and none needs the fallback:
    - WhatsApp: `mautrix-whatsapp/pkg/connector/connector.go:233`;
    - Messenger and Instagram: mautrix-meta v0.2611.0 `pkg/connector/handlematrix.go:47` and
      `pkg/igconnector/handlematrix.go:58`, each sending the id as its offline threading id;
    - Telegram, `more-networks`' slice 13: mautrix-telegram v0.2611.0 `pkg/connector/handlematrix.go:467`, sending
      it as Telegram's `random_id`.
  - So the core sends only under `NetworkTxnMXIDPrefix`, and the type says so. `bridge.Network.Connector` and
    `bridge.Build`'s network become `bridgev2.TransactionIDGeneratingNetwork`, so a connector that cannot name its
    sends does not compile into the core. No bridgev2 patch is needed. A network that lacked the interface would need
    a proposal before it is added, not a fallback in the outbox.
  - What "once" rests on, in two layers:
    - after bridgev2 saves the part, it recognises a repeat on every network (`portal.go:1406-1415`) and answers it
      Ignored with the saved part's event id, after sending a success status. `isIgnored` already counts that as
      sent, not ignored (`core/bridge/outbox.go:252`);
    - before the save (a kill between the network's acknowledgement and bridgev2's insert), the repeat reaches the
      network under the same id, and only that network can drop it. Slice 9 proves this for WhatsApp, and slice 23's
      re-send on its own rests on that proof. Each later network needs the same proof before it ships, in its
      `more-networks` slice.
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
  - The row is written after bridgev2 answers, outside any order (`outbox.go:309`), so on a network with one reaction
    per sender a slow first write can overwrite the second's emoji. Slice 6 deletes the turn, which does not change
    this: two reactions are ordered only once they are commands handed over by their chat's goroutine (slice 15).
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
    - Answered (mautrix-engineer, 2026-12-08): split. Slice 11 (V2-181) is what its branch built (9143504e0) and merges
      as it is; `send` and `CHAT_READ_ONLY` are slice 24 (V2-485), which reads the power levels and membership above. Until
      slice 24 merges `send` stays false, so a composer gated on it hides Send everywhere: `conversation` must not gate
      Send on `ChatCapabilities.send` before then (hand-off below), and slice 24 is ranked first after V2-181.
    - Built (mautrix-engineer, 2026-12-09, V2-485; branch t3/v2-485-a-chat-s-row-says-whether-the-account-ma). Trace of
      what bridgev2 hands the Matrix side: with `AutoJoinInvites` the room is made with `PowerLevelOverride` and the
      invite list, and no `syncParticipants` follows, so `CreateRoom` now reads both (it read only `InitialState`);
      later changes arrive through `SendState` as `m.room.power_levels` and `m.room.member` (state key `UserID`), the
      user's own leave included (whatsapp's `evt.Leave` makes an `IsFromMe` member). The leave does reach the Matrix
      side, so the stop rule did not apply. The design's three scalars did not hold: bridgev2 applies a change as the
      bot against `GetPowerLevels`, and the empty answer put the bot at level 0, so `allowChange` refused an
      announcement and saw no difference when a group opened again (the flow test's open-again step fails with the
      empty answer), and an empty `GetMembers` invited and joined the user again on each sync. So the chat keeps
      `power_levels` (the event as JSON), `membership`, and the two derived levels (`message_level`, `own_level`, so
      `core/store`, which cannot import `bridge.UserID`, decides send by one comparison, `PostingRights.CanPost`).
      `GetPowerLevels` and `GetMembers` answer from them, the bot at 9001 as `createMatrixRoom` sets it. An invite
      for the user is ignored (the join follows at once, and a send must never meet the user invited). Pre-migration
      chats default to joined with all levels zero, so they send until the room states more. Left as is: a full
      member list that omits the user does not mark them left (bridgev2 kicks only with `KickMatrixUsers`, unset);
      only an explicit leave does. The fake phone takes a send to a group without opening it (no sender keys), so no
      flow proves a group send's wire form.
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
  upstream route belongs to `whatsapp-fidelity` (its slice 19, waiting on its Chief architect line). Meanwhile, as
  the owner ruled, a delete for me erases on this phone only (slice 25), and the app says the primary phone keeps the
  message. `event.RoomFeatures.DeleteForMe` (mautrix-whatsapp sets it false, `connector/capabilities.go:189`) means
  the synced kind, so nothing gates the local erase on it; once `whatsapp-fidelity`'s slice 19 sets it, the same
  `Delete` sends the for-me event too and the prompt's sentence goes.
- **Slice 25 as built (V2-486, mautrix-engineer, 2026-12-10).** Decisions and what stays open:
  - bridgev2 still holds a message erased by `Connector.DeleteForMe` (only the incoming delete for me runs
    `DeleteAllParts`, portal.go:3962), so it forwards a later edit and reaction. The edit's write is an UPDATE that
    finds no row. The reaction was written as a row no timeline shows. `writeReaction` now writes nothing for a
    message the chat does not hold, for every caller (live, backfill, the outbox's). The 0003 migration's comment that
    a reaction "may arrive after" its message no longer holds; a migration is never edited.
  - A later reply carries its own copy of the erased message (`buildQuotedContent` reads the reply's event), as it
    does after an incoming delete for me and in WhatsApp itself; left as parity, not fixed.
  - A placeholder of a message deleted for everyone is deleted for me too (WhatsApp offers it), though `IsHeld`
    calls it not held: the branch is "has a network id", not `IsHeld`.
  - The pending-or-waiting refusal is a status check in the erase's own statement (`DeleteUnsentMessage`), so a
    send that moves between the read and the erase cannot be erased while held. A row with a network id is never
    pending today; slice 5 (V2-182, the id minted at the tap) gives pending rows an id, and must route them through
    the same refusal.
  - A send bridgev2 ignored stays `PENDING` outside the outbox (`releaseIgnoredSend`); the refusal reads the status,
    as the ticket says, so that row cannot be deleted for me until Retry (V2-188) or slice 6 settles it.
  - `media-and-chat-info`'s V2-300 had not merged: when it does, its cache delete covers `DeleteForMe`'s held path.
  - The contact's message, pending and failed cases run on the test network: the WhatsApp fake serves no message
    from another person, and holds no send.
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
  Ruled (owner, 2026-12-07): sends are not serialised across chats; a text goes while a video uploads elsewhere. Not
  (1) as written: the next line's ruling removes the gap (1) paced each start by. CN-5 and C130 amended 2026-12-07.
- Owner: C130's gap between sends is 1 s, our number (C130 and Beeper name none) — keep 1 s (ten picked photos take ten seconds to start), or 0.5 s. Undo: the sendGap constant.
  Ruled (owner, 2026-12-07): neither; the owner questioned the premise: neither Beeper nor WhatsApp Web adds a fixed
  delay between sends. Reading: C130's "human-paced" means every send is the user's own act (never bulk, scheduled or
  by an agent), not an artificial gap. So no fixed gap (`sendGap` goes); sends go at once, in order per chat; a
  network's rate-limit answer still backs off. Overturnable if the owner meant otherwise. CN-5 and C130 amended
  2026-12-07.
  Answered (mautrix-engineer, 2026-12-08), for both rulings: slice 6 (V2-183) is rewritten to the chief architect's
  ruling below. The back-off is slice 26, not carded: no field of what bridgev2 hands back says "rate limited" yet.
- Chief architect: the two rulings above contradict the locked RFC. §5.3's C130 policy (`docs/architecture/rfc-v3.md`
  lines 420-421) lists "human pacing" and "one chat at a time" as what wraps the one door; the owner ruled sends are
  not serialised across chats and carry no fixed gap, "human-paced" read as "each send is the user's own act". Rule
  how §5.3's list reads before slice 6 builds the door without the gap.
  Ruled (chief architect, 2026-12-08): the owner's reading stands, and the door goes; it is not kept with a gap of
  zero. RFC §5.3's C130 list now reads: every send is the person's own act (no bulk, scheduled or agent sends, and no
  pause of ours between sends); a chat's sends go in the order the person made them, and no send waits on another
  chat's; a network's rate-limit answer backs off that account's sends; a ban or checkpoint stops sync, with no
  automatic re-pair; and the primary-phone reminder (`notifications`' ruling). Checked: with `PortalEventBuffer` 0,
  bridgev2 already handles one event at a time per portal, under the portal's own lock (`portal.go#queueEvent`), so
  per-chat order needs only that the core hand a chat's sends over in rowid order, which slice 6's goroutine per chat
  does. Nothing orders sends across chats, and nothing should. Changes: slice 6 (V2-183, its Notes annotated) deletes
  `runInTurn`, the `turn` channel and `sendGap`, so every event goes straight to `handOver`, a message from its chat's
  goroutine; its done conditions keep the text sent beside a held upload and the same-chat order. The back-off stays
  where the `attempts` ruling (2026-12-04) put it: `next_at`, written from the network's own refusal by the slice that
  adds it, with no number of ours. My 2026-12-07 `more-networks` ruling's "the C130 door stays per bridge" is
  superseded: there is no door to keep. If the owner meant a gap after all, it comes back as one pacer per account in
  front of `handOver`.
  Answered (mautrix-engineer, 2026-12-08): the Design and slice 6 say so. Slice 6 (V2-183) deletes `runInTurn`, the
  `turn` channel and its seeding (`core/bridge/bridge.go:51-72`) and `sendGap`, with
  `TestTheOutboxSendsAtAHumanPaceAcrossChats` (its replacement is the done condition that a text to a second chat goes
  while the first chat's upload is held) and `TestASendWhoseContextEndsAtTheDoorIsLetGo` (its replacement: a send
  whose RPC context ends once it is claimed is still handed over and sent). V2-179 no longer names `sendGap`.
- Owner: one's own sent photo or video after the send — (1) the staged file becomes the message's copy on this phone, in the media cache the user can clear (CH-9), as WhatsApp keeps a sender's media [recommended]; (2) it is deleted and the bubble shows a placeholder until downloaded again from WhatsApp. Undo: (1) to (2) is one deletion. The second half of the question, "may a failed media send offer no retry", goes away by design: slice 8 keeps a retryable send's file. Slice 19 waits on this answer and is not carded.
  Ruled (owner, 2026-12-07): neither option as written. Owner's words: "keep as a transient cache that expires. chat
  provider always source of truth". The sent file stays on this phone only as a cache entry that expires, and the
  chat's provider stays the source of truth for the media after that.
  Answered (mautrix-engineer, 2026-12-08): slice 19 is re-sliced to it and not carded, for two reasons found by reading.
  (a) `media-and-chat-info`'s cache has no expiry: its rules (that file's "Nothing says where a cached file dies")
  end an entry only by an erase or Clear, so the expiry is that owner's to add (hand-off below). (b) The provider
  cannot serve one's own send back today: mautrix-whatsapp's `HandleMatrixMessage` answers a send with
  `MessageMetadata{SenderDeviceID}` alone (`connector/handlematrix.go:159`), never the upload's `DirectMediaMeta`
  (set only for incoming media, `msgconv/wa-media.go:116`), so `downloadMessageDirectMedia` has no keys for it
  (`directmedia.go:197`), and once the cache entry expires the bubble could never fetch it again. Slice 19 carries
  that upstream fix (mautrix-whatsapp keeps the upload's media keys on a Matrix send), the PR the owner's to send.
- Owner: Delete "for me" (message.proto: "from this account alone") — (1) ship it erasing the message on this phone only, while WhatsApp would also erase it on the user's primary phone, until an upstream event lets it sync; (2) hide "Delete for me" until it syncs, as C150's parity asks. Undo: one capability flag. Meanwhile slice 14 builds delete for everyone only and refuses a delete with `for_everyone` cleared `NOT_ALLOWED`; `ChatCapabilities` has no "for me" flag yet, and the "for me" half is not carded.
  Ruled (owner, 2026-12-07): (1), ship it local-only, behind a confirmation prompt that has a "don't ask again" option;
  the prompt says WhatsApp on the primary phone keeps the message. The chief architect's half (`whatsapp-fidelity`'s
  slice 19 line, an upstream for-me event) stays open.
  Answered (mautrix-engineer, 2026-12-08): slice 25 (V2-486) is the local half, carded. The core erases the message on this
  phone through the same path as a delete for me made on the primary phone, and sends nothing. The prompt, its
  sentence and where "don't ask again" is kept are `conversation`'s (hand-off below). Slice 14 no longer refuses a
  delete for me.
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
  Ruled (chief architect, 2026-12-04): proposal, `docs/proposals/0041-the-users-own-messages-are-known-by-from-me.md`. The line misses the memory windows: an own row's sender is how ingest, replyability and Remember tell the owner's messages (the `self` lists), and an empty one already gets its window refused by `WindowMessage.sender`'s `min_len: 1`, a bug the proposal's first step proves with a test. Meanwhile `conversation` may key own runs by `from_me` in its slice 1, and `FindOwnSender` stays until the memory and AI engineer answers.
  Answered (mautrix-engineer, 2026-12-05): no slice here touches `FindOwnSender` until 0041 is decided; its steps
  in `core/bridge` become a slice then.
  Decided (chief architect, 2026-12-07): 0041 is accepted (its status line). Card the `core/bridge` slice at your next return (`SendViaOutbox` writes no sender, `FindOwnSender` goes); nothing waits on it, since V2-346 stops windows reading an own row's sender.
  Answered (mautrix-engineer, 2026-12-08): slice 27 (V2-487), carded. It needs V2-346: before V2-346, an own row with no sender
  gets its whole window refused (`WindowMessage.sender`'s `min_len: 1`), which today happens only in a chat with no
  other-device message of the user's.
- Chief architect: slice 12's outbox keeps RFC §5.4's command_id, message_rowid and state, plus next_at for a network's rate limit (CN-5), but drops `attempts`. CH-4 makes a retry the user's tap, so nothing retries on its own.
  Ruled (chief architect, 2026-12-04): rejected as to `attempts`, and `next_at` waits for a writer. Things do go again on their own: recovery's re-send after a kill (the `UNKNOWN` ruling) and a read sent again at the next wake (slice 16). `attempts` counts the dispatches begun, so recovery re-sends once and fails a second interruption retryable. `next_at` has no writer until CN-5's back-off exists, so slice 12 leaves it out, and the back-off's slice adds it with whatever WhatsApp's rate-limit refusal carries. RFC §5.4's outbox line changes in slice 12's commit to the table it creates. The `event` column holds only what no row holds (a reaction's emoji, an edit's old text), never a copy of a message row's content.
  Answered (mautrix-engineer, 2026-12-05): slice 12 is rewritten to it. `attempts` counts hand-overs begun, so it
  also tells a command never handed over (V2-147) from an interrupted one; a user's Retry starts the count again.
- From the maintenance break (V2-429, 2026-12-08):
  - V2-181: a slice that says "from the source's X" names the mautrix field it reads: slice 11 named `RoomFeatures`
    for "may post", which `RoomFeatures` does not hold (`event/capabilities.go`, `connector/chatinfo.go:284`).
  - V2-298: once slice 18 deletes `readImageSize`, add a depguard rule barring `image/*`, `golang.org/x/image` and
    `go.mau.fi/webp` from `core/` (the network connectors excepted), so T5's "the core's own code runs no image or
    video codec" is enforced; today `core/chat/attachment.go` blank-imports them and nothing stops a new import.
  - Answered (mautrix-engineer, 2026-12-08): V2-181's lesson is applied in slice 24, which names the power levels'
    `events_default` and the member list. V2-298's rule is in slice 18's done condition.
- Owner: how long one's own sent photo or video stays on this phone before the bubble fetches it again from WhatsApp (your "transient cache that expires") — (1) the same expiry as every other cached media, one number `media-and-chat-info` asks you for [recommended: one rule, one Storage figure]; (2) a fixed 30 days for one's own sends, whatever the rest does; (3) until Clear or the OS needs space, with no timer. Undo: one constant. Meanwhile slice 19 is not carded (it also waits on the upstream fix and the cache).
- Hand-offs from this return (2026-12-08), each written here and not in the other file:
  - `media-and-chat-info` (chat-ux engineer): the owner ruled one's own sent media "a transient cache that expires,
    chat provider always source of truth". The cache needs an expiry: an entry's `fetched_ts` (or an expiry column)
    and a rule that ends it, and the owner's number for how long, which is that file's Owner line to ask. Slice 19
    waits on it and on V2-300.
  - `conversation` (chat-ux engineer): (a) "Delete for me" calls `Delete` with `for_everyone` cleared once slice 25
    merges, behind a confirmation that says the primary phone keeps the message, with "don't ask again"; where that
    choice is kept is that file's design (a core setting, so both apps and a reinstall agree, is my suggestion). The
    sentence goes once `ChatCapabilities` says a delete for me syncs, which `whatsapp-fidelity` slice 19 adds. (b) Its
    read-only line on `capabilities.send` false shows in every chat until slice 24 merges.
  - `app-lifecycle` (iOS engineer): its maintenance-break V2-179 item is real and is not slice 4's: an account a link
    connected stays connected after `Background`, and the next `Foreground` connects a connected client.

- From slice 5 (V2-182, 2026-12-09), for the owner to card or fold:
  - The Design section still says the event id is `formatSendEventID` (`$c<chat>|<rowid>`) and
    `DeduplicateMatrixMessages` is false. Both changed: a send goes under `generateSendEventID` (its network's id, kept
    as `command_id`), `SendMessageStatus` finds it by `command_id`, and dedup is on.
  - A waiting row with no `command_id`, which only a database written before slice 5 holds, is not sent under a new
    id: `flushWaitingSends` has set it pending (`ResumeSend`) before it finds no id, logs it as a row that does not
    read back, and stops. The row stays pending and claimed, the next wake goes on to the next waiting send, and the
    next start marks it `UNKNOWN` (`reconcileOutbox`). The branch has no test. Slice 6's "fails for good" rule for
    that branch replaces this.
  - A status for a send whose row an erase removed changes nothing (`writeSendOutcome` finds no row). Before, it
    logged an error from `releaseFromOutbox`.
  - The test-number smoke was not run: no builder sends on a real account (C130). That a resent id reaches the chat
    once on WhatsApp is still slice 9's to prove.

- Hand-offs from this return (2026-12-11, slice 6's completion contract), each written here and not in the other
  file:
  - `linking` (core engineer), slice 6 (V2-176), "stops the bridge and every goroutine started on it": the per-chat
    hand-overs stop through `core/bridge/bridge.go#Stop`, which waits for them after `br.Stop()` returns, once the
    cancel of `BackgroundCtx` has ended their handlers. The restart calls that `Stop` and adds no wait of its own.
    A send that was handed over and had no status when the bridge stopped is left `UNKNOWN` and released, as
    recovery leaves a kill. A claimed send that was never handed over is set waiting when its worker ends, and the
    restarted bridge's wake hands it over. The Matrix side's `Start` gains nothing.
  - `notifications` (its bridge-restart reuse after the extension connects): the same as `linking`, and the method
    takes no extra step for sends. When its slice 18 moves `reconcileOutbox` into the app kind's `Start`, the
    `core/store` function that settles one interrupted send (slice 6's, which `reconcileOutbox` calls) stays in
    `core/store`, where `Stop` also calls it.
  - `app-lifecycle`: Background's grace is the outbox's flush. Slice 7 adds no wait to `Background`. At the grace's
    end the lifecycle holds the outbox and disconnects on time, as RFC §5.6 has it. A send still uploading then is
    not cancelled, but the disconnect cuts it off. It ends `FAILED_RETRYABLE` when its handler ends, or is sent if a
    `Foreground` has connected the account by then, and Retry is its way out (rewritten 2026-12-12; this line
    earlier said such a send is not cut off). Nothing changes in `app-lifecycle` for it. Keep the grace ending by
    the deadline.

- From slice 12 (V2-187, 2026-12-12), as built, for the core engineer's review of the table and the slices on it:
  - `outbox` is now `command_id` (the network's send id, primary key), `chat_id`, `message_rowid` (nullable), `kind`
    (`core.v1.CommandKind`, SEND alone, in `schema/core/v1/outbox.proto`), `event` ('{}' for a send), `state` and
    `attempts` (`core/store/0019_outbox_commands.sql`). `kind` is a schema enum because `tools/lint/migrations` refuses
    an untagged CHECK; a later kind adds itself with a migration that rebuilds the CHECK, as `server.v1.DeferredKind`
    does. The enum is generated into both apps' clients, which never read it: a core-internal schema package (as
    `schema/server/v1` is the server's) would keep it out of them, and is a suggestion, not built.
  - `state` reuses `MessageStatus` (only pending and waiting_network are written). A trigger
    (`outbox_send_state`) keeps a send's `message.status` equal to its command's state while both are pending or
    waiting, so the outbox writes one column and the two cannot drift. Decided: one source (the command) beats two
    writes per transition. Slices 13–16 inherit it: a command with no row needs no mirror, and `WHEN NEW.kind = 'send'`
    keeps it off an edit's or a delete's target row.
  - `ResumeSend` now begins every hand-over, waiting or not: state pending and `attempts + 1` in `takeChatSend`'s
    commit, before `QueueMatrixEvent`. Recovery (`settleInterruptedSends`) first sets waiting each pending command
    with `attempts` 0 (`RequeueUnhandedSends`); the rest is as before. The ruling's "attempts tells the two apart"
    holds only with `state` beside it: a send refused while not logged in has `attempts` 1 and is waiting, and the
    next hand-over's commit makes it 2.
  - Open for slices 13–16: `FindNextChatSend` joins `message`, so it takes only commands with a row, ordered by
    `message_rowid`. A command with no row (a read) or one whose row is another message (an edit, a delete) needs its
    own order in the chat, the outbox's own rowid or a sequence column, chosen by the first slice that queues one.
    The recovery queries still range over `message_rowid`, so a command with no row is neither requeued nor let go
    by them.
  - The slice 5 item on a waiting row with no `command_id` is settled: the migration ends such a claim as the outbox
    did (unknown if pending, failed for good if waiting, its file unnamed for the sweep), and `errUnnamedOutboxSend`
    is gone.
  - `outbox.state`'s CHECK lists every `MessageStatus` name, as the lint requires, so slice 23's reserving of
    `UNKNOWN` rebuilds this table's CHECK as well as `message.status`'s.
  - The Design's "Process death" paragraph ("marks each send still claimed `UNKNOWN`") and RFC §5.6's recovery now
    read short: a claimed send with no hand-over begun waits instead. Neither changed in this slice's commit (the
    ticket named §5.4's line alone); the owner's next Design pass folds it in.
  - The migration's carry-over has no committed test (no core/store test migrates a seeded older file). It was run
    once by hand on a file migrated to 0018 with a pending, a waiting and two unnamed claims: each ended as above.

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
   - Test first, in `core/flows/appsends`: after `Foreground`, then `Background` past its grace (the path a person
     takes; the lifecycle disconnects only accounts it connected), `Send` leaves the row `WAITING_NETWORK`, not
     `FAILED_RETRYABLE`, and the fake took nothing; after the next `Foreground` the fake took it once and the row is
     sent.
   - The outbox keeps, per login, whether it holds that login's sends:
     - `SendBridgeStatus` sets it: a connected or backfilling state lets the login go; a signed-out state
       (`isSignedOut`) lets it go too, since no connection ends it; any other reported state holds it. A login that
       has reported no state yet is not held, as today, so tests over `core/harness/network` keep passing;
     - the lifecycle holds it when it disconnects the accounts (`disconnectAccounts`), through a new exported
       `Connector.HoldOutbox`.
   - The release is already there: every reconnect after `disconnectAccounts` goes through the client's `Connect`,
     which sends Connecting before Connected (mautrix-whatsapp `connector/client.go:261`), so bridgev2's dedup never
     drops that Connected, `SendBridgeStatus` lets the login go, and `wakeOutbox` hands its waiting sends over. The
     `NetworkChanged` hold waits for slice 7: its reconnect is a reset that may repeat Connected unseen, so it needs
     slice 7's `WakeOutbox`.
   - A send to a held login is written `WAITING_NETWORK` in its claim transaction and is not handed over. A signed-out
     login's send is handed over as today and fails retryable (`TestASendOfASignedOutLoginFailsRatherThanWaits`
     passes unchanged).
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
- **11. A chat's capabilities reach its row and gate its sends.** V2-181. Risk medium. Built on its branch
    (9143504e0); it merges as built, and `send` is slice 24.
    - Map the RoomFeatures `roomState.write` stores (`chat.capabilities`, `event.RoomFeatures` as JSON) to
      `ChatCapabilities` (reply, edit, delete_for_everyone, react, attach, voice, max_text_length) in one function in
      `core/store` (`BuildChatCapabilities`, `ReadChatFeatures`), which `core/store/chat.go#buildChatRow` fills from.
    - `Send` refuses `TOO_LONG`, and `SendAttachment` refuses `KIND_NOT_ALLOWED`, from the same mapping. Later slices
      read the stored RoomFeatures' limits (edit and delete max age, a file kind's max size) through the same reader.
    - Done when: an L1 test in `core/store/chat_test.go` covers each field, and a flow test shows a too-long text
      refused with nothing sent.
    - Must not change: no network name. A capability the source does not state stays false, `send` included.
- **24. A chat's row says whether the account may post, and `Send` refuses a read-only chat.** V2-485. Risk medium;
    consult the core engineer on the column. Needs slice 11.
    - The source states it in the room, not in RoomFeatures: mautrix-whatsapp sets an announcement group's
      `EventsDefault` to `adminPL` (`connector/chatinfo.go:284`), and bridgev2 sends `m.room.power_levels`
      (`portal.go:5132`) and the members through `SendState` and `EnsureJoined`. Today `core/bridge/state.go`'s
      `roomState.readEvent` keeps none of them, and `GetPowerLevels` answers empty (`bridge.go:246`).
    - First read how bridgev2 hands the Matrix side the user's own membership (`CreateRoom`'s invite list, a member
      event through `SendState`, a leave when the account leaves the group). If the user's leave never reaches the
      Matrix side, stop and write that here; the power levels half may go on alone.
    - Keep, per chat, the level a message needs (`events_default`, or `events["m.room.message"]` when set), the
      account's own level (`users[UserID]`, else `users_default`), and whether the account is a member (its
      `m.room.member` membership is join), in a `core/store` migration (next free number) written by `roomState`.
    - `BuildChatCapabilities` sets `send` when the account is a member and its level reaches the message level; a chat
      with no power levels stated stays `send` true only if the account is a member, as a DM is. `Send` and
      `SendAttachment` refuse `CHAT_READ_ONLY` from it, with nothing written.
    - Add an announcement group (`IsAnnounce` in its group info) and leaving a group to `core/harness/phone` if absent.
    - Done when: a flow test in `core/flows/appsends` shows an announcement group's row with `send` false and `Send`
      refused `CHAT_READ_ONLY` with no row and nothing on the fake, the same group made open again sending, a group
      the account left read-only, and a DM sending.
    - Must not change: never derive `send` from the features present, from `portal.Metadata` or from a network name.
- **25. Delete for me erases a message on this phone only** (C156, the owner's 2026-12-07 ruling). V2-486. Risk high
    (erase path). Needs nothing: it touches no outbox code.
    - Schema commit first: `DeleteRequest.for_everyone`'s comment says that cleared it erases the message on this
      phone only, while the network and the user's other devices keep it until a network syncs a delete for me;
      `DeleteResponse.Queued`'s says the outbox sends a deletion only for everyone.
    - New `core/message/delete.go#Service.Delete` (recipe `add-core-service`), shaped like
      `core/message/reaction.go#Service.React`. With `for_everyone` set it refuses `NOT_ALLOWED` until slice 14.
    - With it cleared, any held message (`IsHeld`), the user's or a contact's, is erased through `Connector.erase` and
      `writeRedaction` with `DontRenderPlaceholder` set: the path a delete for me made on the primary phone already
      takes, so reactions, a reply's copy and the rest go as they do for it. One exported method in a new
      `core/bridge/delete.go`, not in `outbox.go`. Nothing is sent and no command is written.
    - A row the outbox still holds (pending or waiting) is refused `NOT_ALLOWED` with nothing changed. A failed or
      unknown send's row, which has no network id, is erased by its rowid, and a staged file it names is deleted
      after commit as slice 10 does.
    - `media-and-chat-info`'s V2-300 deletes cached files from `writeRedaction`'s callers; whichever of the two merges
      second covers the other's.
    - Done when, in `core/flows/appsends`:
      - a contact's message and one of the user's own, each deleted for me, are gone from the timeline at once, and
        the fake's `ListSends` holds nothing new;
      - an edit and a reaction the fake phone then sends to the erased message bring nothing of it back (if either
        does, fix it in the arrival write, for both kinds of delete for me);
      - a pending send's delete for me is refused with the row unchanged, and a failed send's row is erased.
    - Must not change: the incoming delete for me's own path, `Connector.erase`'s WAL truncation, nothing of the
      message in a log.
- **5. A send's id is minted at the tap.** V2-182. Risk high. Needs slice 4.
   - The stop rule fired and is resolved under "A send has no identity until the network answers": there is no
     random fallback.
   - `core/bridge/bridge.go#Network.Connector` and `core/bridge/build.go#Build`'s network parameter take
     `bridgev2.TransactionIDGeneratingNetwork`. `core/harness/network.Connector` implements `GenerateTransactionID`
     and adds the type to its `var _` lines. The WhatsApp wrapper (`core/networks/whatsapp/whatsapp.go#whatsApp`)
     already gets it from the connector it embeds.
   - In `core/bridge/outbox.go#Connector.SendViaOutbox`, build the event id as `database.NetworkTxnMXIDPrefix` plus
     the network's `GenerateTransactionID`. Read it through the one-value assertion
     `c.bridge.Network.(bridgev2.TransactionIDGeneratingNetwork)`: `Build`'s type rules out a failure, so there is no
     else branch, no `RandomTxnMXIDPrefix` and no `rand.Text()`. Write the id as the row's `command_id`
     (`InsertMessage` in `core/store/queries.sql`, then `mise run gen`).
   - A repeat bridgev2 recognises answers Ignored with the saved part's event id, after a success status. `isIgnored`
     already counts that as sent. Keep it that way.
   - `Connector.SendMessageStatus` finds the row by `command_id` for a source event id that starts with
     `database.TxnMXIDPrefix`.
   - Set `DeduplicateMatrixMessages: true` in `core/bridge/build.go#BuildConfig` and update the config golden
     (`core/networks/whatsapp/config/testdata/upstream.diff`). Its
     comment keeps only the reasons (no command prefix, stable event ids, numbers from `tel:` only), not the fields.
   - Delete `sendIDKind`, `formatSendEventID` and the rowid branch of `parseEventID` (`core/bridge/ids.go`).
   - `core/bridge/uri.go#parseFileURI` and `parseMediaURI` call one decoder that takes the expected host.
   - Done when:
     - the app-sends replay passes;
     - an L1 test in `core/bridge/outbox_test.go` over `core/harness/network#Start` shows:
       - the same row dispatched twice reaches the network once;
       - the row is sent;
       - the id the network took (the test client's `send` records `msg.InputTransactionID`) is the row's
         `command_id` without its `NetworkTxnMXIDPrefix`.
   - Must not change: the row's key (its rowid), the statuses, or that errors stay `sensitive`.
- **6. Sends are handed over off the RPC, in order per chat.** V2-183. Risk high. Needs slice 5. Built to C130 as
   amended and the chief architect's 2026-12-08 ruling: no pause of ours, no order across chats.
   - Resumes from its parked branch (`t3/v2-183-sends-are-handed-over-off-the-rpc-in-ord`, tip e19cbef6e). The
     schema commit and the attachment path are done. `V2-183-order-repro.patch` (in
     `docs/scratch/dispatch/handoff/`) is the failing test the completion contract below makes pass.
   - `SendViaOutbox` returns once the row is claimed. A goroutine per chat with claimed rows (the chat's worker,
     at most one per chat, whichever claim or wake starts it) hands them over in rowid order, under the bridge's `BackgroundCtx`, so the RPC's context ending never strands a
     claimed send. Each send goes straight to `handOver` once the send before it in the chat is finished, with no
     pause of ours.
   - Finished means the send's terminal status reached `Connector.SendMessageStatus`. It does not mean that
     `QueueMatrixEvent` returned: bridgev2 lets the portal lock go at `ErrHandlerBackgrounded` while the handler
     still runs. The reading is under "The RPC and the door are held", Answered 2026-12-11. The contract:
     - Before `handOver`, the worker registers a wait under the send's `command_id`. `SendMessageStatus` ends that
       wait when any status other than `Pending` arrives for it: a success, a failure, or the `ErrNotLoggedIn`
       refusal. It ends the wait once its write has returned, committed or not, and it hands the worker the result:
       settled, waiting, or not recorded. So a failed write logs as today and never stalls the chat. The worker asks
       for the chat's next claimed row after the one it handed over (by rowid), never for "the first pending", so a
       row whose write failed is never handed over again.
     - When `QueueMatrixEvent` answers, the worker reads the answer:
       - if the wait has ended, the worker moves on;
       - if `BackgroundCtx` has ended, the stop rule below settles the send;
       - if bridgev2 answered `Ignored` with no event id, or a failure that reported no status (bridgev2 failed it
         before the network), the worker fails it for good (`FAILED_PERMANENT`) and releases its file;
       - if the answer is `ErrHandlerBackgrounded`, or the zero answer a panic gives (its status comes from a
         goroutine), the worker waits.
     - The wait has no deadline of ours. Three things end it:
       - the send's status;
       - the chat's erase, where `intent.DeleteRoom`, after its commit, ends the wait of the chat's send in flight,
         as it deletes the chat's staged files after its commit (slice 10). bridgev2 cancels a portal's context
         only in `unlockedDeleteCache` (`portal.go:5910`). Its merge (`portalreid.go:148-158`) deletes the source
         portal and sends a tombstone (`SendState`, `m.room.tombstone`) instead of calling `DeleteRoom`, so that
         tombstone ends the chat's wait too. The builder checks that every other caller (`Delete`, `RemoveMXID`)
         reaches `DeleteRoom`, and writes here any that does not;
       - `BackgroundCtx` ending.
     - A recognised repeat answers `Ignored` with an event id after its success status, so it is sent (slice 5).
       A row that cannot be read back fails for good too (`flushWaitingSends`' "does not read back" branch).
     - Before each hand-over the worker reads the login's hold (`outboxHolds.isHeld`). A held login, a send whose
       status set it waiting, and `PreStop` each end the worker. A worker that ends with sends still queued behind it
       sets them waiting (`WaitSend`) in one write. So pending and claimed always means "handed over, or about to be,
       by a running worker", and waiting means "for the wake". The wake starts the worker again over the waiting
       sends, in rowid order.
     - The `ErrNotLoggedIn` branch's wake fires only on a let-go that came after the hand-over began (a per-login
       connect count read before `handOver` and compared after). Without it, deleting `sendGap` unpaces the
       refusal loop under "A risk for slice 6".
   - Shutdown follows upstream's stop order (`PreStop`, the logins disconnect, `Matrix.Stop`, then the cancel of
     `BackgroundCtx`):
     - `Connector.PreStop` closes the outbox to new hand-overs. A worker between sends ends, and its queued sends go
       waiting. A wake after it starts no worker, and `SendViaOutbox` writes a send claimed after it waiting.
     - `Connector.Stop` waits for nothing. A worker inside `QueueMatrixEvent` returns only once the cancel ends its
       handler, and the cancel comes after `Matrix.Stop`.
     - `core/bridge/bridge.go#Stop` waits for every worker after `br.Stop()` returns. That is the one wait, and
       `core/lifecycle`'s close and `linking`'s bridge restart both reach it through `Stop`.
     - A worker that ends with its send handed over and no status settles that send as recovery settles a kill:
       `UNKNOWN`, its file's name taken from the row, and released from the outbox. It goes through one `core/store`
       function, which `reconcileOutbox` then calls for every claimed send (the rule of two, in a preparatory
       commit). This covers both a worker woken by the cancel and a `QueueMatrixEvent` answer once `BackgroundCtx`
       has ended. The file goes at the next `sweepStaged`.
     - A claimed send that was never handed over is waiting by then (above), so the next bridge's wake hands it
       over: on a live core (`linking`'s restart) that is the restarted bridge's wake, and after a process death it
       is the first wake after recovery, which leaves waiting sends waiting. If the settling write fails, the send
       stays pending and claimed. No wake hands that send over, and the next start's recovery marks it `UNKNOWN`.
     - A late status for a settled send changes nothing, since `MarkPartSent`, `FailPart` and `WaitSend` bind the
       outbox's statuses.
     - Nothing goes into the Matrix side's `Start`, which must stay safe to rerun on a live core.
   - Delete `runInTurn`, `sendGap`, and the `turn` channel with its seeding (`core/bridge/bridge.go:51-72`). Reactions
     and reads call `handOver` directly until slices 15 and 16 make them commands.
   - In `core/bridge/outbox_test.go`, delete `TestTheOutboxSendsAtAHumanPaceAcrossChats` (the done condition on a
     second chat replaces it) and replace `TestASendWhoseContextEndsAtTheDoorIsLetGo` with a send whose RPC context
     ends once it is claimed, still handed over and sent.
   - `flushWaitingSends` folds into the per-chat hand-over: a woken login starts its chats' workers over their waiting
     sends, in rowid order. A wake never hands over a pending send: that one's hand-over has begun, and a second
     hand-over would re-send it on its own, which waits on slices 9 and 23.
   - If the fake cannot hold an upload, add that to `core/harness/phone`.
   - `core/chat/send.go#Service.sendViaOutbox` loses `taken`, and `core/chat/attachment.go` removes the app's file
     once it is staged. Change the comment on `SendAttachmentRequest.path` in its own schema commit.
   - Done when, in `core/flows/appsends`:
     - `Send` answers before the fake acknowledges (`AnswerSend` not called);
     - a text to a second chat reaches the fake while the first chat's photo upload is held;
     - two `Send`s to one chat, made at once from two goroutines, reach the fake in the order of their rows;
     - a send bridgev2 ignores ends `FAILED_PERMANENT` with its file gone.
   - Done when, in `core/bridge` over the real zero-buffer bridge (`synctest`, as in the repro patch):
     - `TestASendCannotPassAnEarlierSendStillRunningInItsChat` passes: the chat's second send reaches the network
       only after the first's backgrounded handler reports;
     - with a handler backgrounded, `Stop` returns, and the send is `UNKNOWN` and out of the outbox, as recovery
       leaves it;
     - a status whose write fails still lets the chat's next send go.
   - Must not change: `PortalEventBuffer` 0 (the reason is under Design), per-chat order, bridgev2 (no patch), or
     `EventHandlingTimeoutTicks`. Add no pacer and no timeout of ours on a hand-over. If the owner overturns the
     reading, it comes back as one pacer per account in front of `handOver`.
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
   - Export `Connector.WakeOutbox(ctx)` in `core/bridge/outbox.go`. It lets go slice 4's hold on a login and hands
     over its waiting sends, each chat's from its goroutine (slice 6).
   - `core/lifecycle/lifecycle.go` calls it once a login is proved connected:
     - after `Foreground`'s probe passes (in the branch that connects, probe once the connect returns, within
       `probeDeadline`);
     - after `NetworkChanged` reports online and the reset reconnects (and `NetworkChanged` offline calls slice 4's
       `HoldOutbox`, moved here because only this wake lets that hold go);
     - after `Wake` connects.
   - `Background` gains no code (answered 2026-12-12 under "Background does not flush"). Its grace is the flush:
     `holdConnections` keeps the connections for the whole grace while slice 6's workers hand sends over. At the
     grace's end `disconnectAccounts` holds the outbox and disconnects on time (RFC §5.6). A send still running then
     is not cancelled, and it takes the status its handler reports: `FAILED_RETRYABLE` with the socket closed, or sent
     if a `Foreground` has connected the account first. Retry (slice 8) is its way out. The sends queued behind it go
     waiting at the hold (slice 6's hold read before each hand-over).
   - Done when, in `core/flows/appsends`, under `synctest`:
     - the proof of the wake, which fails until the lifecycle calls `WakeOutbox`: in the foreground, after
       `NetworkChanged` offline a text's row is `WAITING_NETWORK` and the fake took nothing; after `NetworkChanged`
       online the fake took it exactly once and the row is sent. If the fake phone does not survive the reset, add
       that to `core/harness/phone`;
     - a guard, which passes before this slice: a text sent in Background shows `WAITING_NETWORK`, and after
       `Foreground` the fake took it exactly once and the row is sent;
     - a guard, a send in flight inside the grace, which also passes before this slice: a photo whose upload the fake
       holds, released before the grace ends, is sent once and its row is sent;
     - a send in flight past the grace: a photo whose upload the fake holds past the deadline. `Background` answers by
       its deadline, and the row is pending while the upload is held. Once released, the row is `FAILED_RETRYABLE` and
       the fake took no message. A text sent to the same chat behind the photo is `WAITING_NETWORK`, and after the
       next `Foreground` the fake took it exactly once and it is sent. The V2-185 hand-off's
       `V2-185-background-grace.patch` is the start of these last two.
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
     and Retry. Every send the tester's own act, never scripted in bulk (C130), one chat, the test number only.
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
- **14. Delete for everyone** (PU-4; V2-04's remainder). V2-215. Risk high (erase path). Needs slices 11, 12 and 25.
    - `core/message/delete.go#Service.Delete`, which slice 25 creates, serves `for_everyone` set.
    - For everyone: erase the row at once through `Connector.erase` and `writeRedaction`, as an incoming delete is
      erased, and queue the redaction of its event id. Refuse `NOT_ALLOWED` by `delete_for_everyone` and `TOO_OLD` by
      the stored RoomFeatures' `delete_max_age`.
    - Done when: the fake holds one REVOKE of the original id, the row is gone at once, and slice 25's delete for me
      still sends nothing.
- **15. A reaction shows at the tap and survives a kill, and its row is what the network took.** V2-192. Risk high (the unreact erase).
    Needs slice 12.
    - `React` and `Unreact` write a command the timeline draws as the user's reaction straight away. bridgev2's
      answer confirms it, and a refusal removes it.
    - An answer of Queued and Success with `ErrHandlerBackgrounded` (`bridgev2/portal.go:443`) keeps the reaction
      shown and waits for the late outcome; it is not an error.
    - Outcomes are written in the order the reactions were handed over, so on a network with one reaction per sender
      the last tapped stands. With the turn gone (slice 6), that order is the chat's goroutine handing its reaction
      commands over in order, as it does sends.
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
- **27. A send from this phone keeps no sender id: the user's own rows are known by `from_me`** (proposal 0041, step 2's
    outbox half). V2-487. Risk medium. Needs V2-346 (`memories` slice 24), which stops windows reading an own row's
    sender.
    - `core/bridge/outbox.go#Connector.SendViaOutbox` writes the row with no sender. Delete `FindOwnSender` (its query
      in `core/store/queries.sql`, then `mise run gen`) and the comment that cites it.
    - Before deleting, grep `core/` for every reader of `message.sender` that could meet an own row (search, quotes,
      notifications, the inbox's preview). Each must decide "mine" by `from_me`; if one reads the sender for an own
      row, stop and write it here.
    - In `core/bridge/outbox_test.go`, `TestASendFromThisDeviceTakesTheUsersIDInItsChat` becomes "a send from this
      device keeps no sender", and `expectPendingRow` expects none.
    - Done when: in `core/flows/appsends`, a send in a chat with no other-device message of the user's has a row with
      `from_me` and no sender, both pending and once sent, and V2-346's flow test (that send's window accepted) passes.
    - Must not change: rows that arrive from the network keep the sender bridgev2 gives, an own message sent from the
      primary phone included. Rebase onto whichever of V2-182 to V2-187 merged first.

Not carded yet, each with what it waits on:

- **26. A network's rate-limit answer backs off that account's sends** (C130, the 2026-12-04 `attempts` ruling: `next_at`
    with no number of ours). Waits on evidence of what the refusal carries.
    - Read: whatsmeow fails a refused message send only as `ErrServerReturnedError` with WhatsApp's ack code
      (`send.go:468`), and which code means "rate limited" is not documented; `ErrIQRateOverLimit` (429,
      `errors.go:198`) covers IQ calls such as a media upload's connection, not the message. bridgev2 wraps either as
      Retriable with a generic reason (`messagestatus.go:93`), so the core cannot tell it from any retryable failure.
    - Meanwhile a rate-limited send fails retryable and the user's Retry is the back-off.
    - Once a recording (V2-107's recorder) holds a real rate-limit refusal, never provoked on purpose on the test
      number: map it inside `core/networks/whatsapp` to a reason bridgev2 carries (as `PHONE_OFFLINE` is mapped), add
      `next_at` to the outbox (slice 12's table) from what the refusal says, and hold that account's sends until then.
      Needs slice 12.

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
      `photos_test.go` passes; and a depguard rule in the golangci-lint config bars `image/*`, `golang.org/x/image`
      and `go.mau.fi/webp` from `core/`, the network connectors excepted (V2-298), so no new import brings a codec
      back.
    - Contract for `media-and-chat-info` and `conversation`: every attach point calls the platform's one preparer,
      which transcodes to the advertised types.
- **19. Your own sent photo or video shows from a cache entry that expires, then from the network** (the owner's
    2026-12-07 ruling). Risk high (custody and upstream). Waits on `media-and-chat-info`'s cache expiry (hand-off
    above); needs V2-300 (its slice 4, the cache) and slice 8 (which keeps a retryable send's file).
    - Upstream first: carry a mautrix-whatsapp patch (next free number) so `HandleMatrixMessage` keeps the upload's
      media keys as `DirectMediaMeta` on the message it answers (`connector/handlematrix.go:159`), as incoming media
      keeps them (`msgconv/wa-media.go:116`), so `downloadMessageDirectMedia` can serve one's own send. The PR is the
      owner's to send (O-2). If bridgev2 never stores a Matrix send's metadata, stop and write it here.
    - When a send is sent, its staged file moves into the cache as an entry that is not kept, under the cache's
      expiry; Clear removes it too. The row's media ref is the network's, so once the entry is gone `FetchMedia`
      fetches it from the network, the source of truth. A failed send's file stays in `sending/` (slice 8).
    - Done when, in `core/flows/media`: a sent photo shows from the cache at once with no fetch; after its entry
      expires (the cache's clock moved), `FetchMedia` fetches it from the fake; Clear does the same; and a chat erase
      leaves no file.
    - Must not change: `sending/`'s rules, and a pending file never enters the cache.
- **21. The Outcome's proof on both platforms** with the test number, as written under Outcome. Waits on
    `conversation`'s composer wired to these calls and slices 4–20, 24 and 25. The feature closes on it.
