---
id: notifications
kind: feature
owner: ios-engineer
status: building
---
## Outcome

"When someone messages me, my phone shows who it is and what they said, the way WhatsApp would, within a couple of
seconds, even with the app closed or swiped away. Muted chats stay quiet. While I'm in the app, other chats still
ping me and the one I'm reading doesn't. Tapping a notification opens that chat. The push that wakes my phone carries
nothing anyone but my phone can read."

Proof, with one real WhatsApp account linked in v3 on each device: the test number on the Pixel (D8), and the owner's
iPhone once O-6 exists.
- **Android, app backgrounded, swiped away, and after a night in Doze.** The owner's phone sends 50 messages over a
  day into five chats, some 2 s apart. Every one notifies, grouped per chat, with sender and preview. The commit body
  records the median and worst time from send to notification, against WhatsApp's own on the same phone, measured
  side by side. v1 measured 0.73–0.87 s from push to notification (RFC §5.8).
- **Parity cases.**
  - A muted chat's message shows nothing.
  - A reaction to one's own message notifies as WhatsApp's does.
  - One's own message sent from the primary phone notifies nothing.
  - A chat read on the primary phone loses its notifications.
- **App open (NO-3).** A message in another chat notifies with sound and vibration, the open chat stays quiet, and a
  tap opens the chat.
- **Previews off on this device.** The notification shows the sender and no text, as WhatsApp on iOS does (owner,
  2026-12-07).
- **iOS, on the owner's iPhone after O-6.** The same script, with the app suspended and with it swiped away.
  - No `0xdead10cc` appears in the device's crash list.
  - The extension's peak memory footprint is recorded against its limit.
  - A muted chat's message, and a doorbell that finds nothing new, land passive and silent in Notification Center,
    with no entitlement (owner, 2026-12-07).
- **NO-4 (amended 2026-12-07).** One doorbell captured at the server's gateway call holds only
  `{"doorbell": "<base64url>"}`. It decodes to one opaque reference and, when the push fit the gateway, the network's
  push byte-equal to what the relay received, which the server cannot open.
- **CN-5.** With the test number's primary phone kept offline past 12 days (or the fake phone's last-seen), one
  notification asks to open WhatsApp on it, and it goes once the phone is seen.
- **Reply.** A reply typed into a notification reaches the chat once, with the app killed, and the chat reads up to
  it (owner, 2026-12-07).

Blocked today by four features:
- `app-lifecycle`: no app starts the core.
- `sign-in`: no session, so no push registration.
- `linking`: no v3 link on a device.
- `conversation`: no chat to open on tap.

The core and server slices below need none of them.

## Design

**Built, and kept: the server's relay and doorbell queue** (V2-20, proposal 0019, `server/push`).
- The relay, `POST /push/{secret}` (`server/push/push.go#MakeRelay`):
  - finds the linked account by the secret's digest;
  - reads nothing of the push and keeps nothing; slice 26 makes it ring the push at once, still keeping nothing
    (Design 6);
  - rings in the same write transaction (from slice 26, only the content-free fallback; the at-once ring is a
    gateway call with no transaction open);
  - answers 201, or 410 for an unknown secret, or 503 with Retry-After.
- `push.Ring` (`push.go:40`) schedules a `deferred` doorbell keyed by device and linked account.
  - A doorbell not yet claimed absorbs the next ring.
  - Otherwise the new one is due at `max(now, rung_at + Pace)`, and `Pace` is 10 s (`push.go:23,61`). Slice 10 keeps
    `Pace` for server changes only (ruled).
- `Bells.Send` rings the registration through `Gateways` with `apiv1.Doorbell{login}`.
  - The payload's shape is shared/chime's: one JSON key, `doorbell`, holding base64url protobuf.
  - A token that is gone drops its registration.
- `RingUser` rings each of a user's devices, with an empty login, for the server's own changes.
- `DeviceService.SetPushRegistration` (`server/identity/devices.go:82`):
  - proves the gateway token with a challenge doorbell (`challenges.go`);
  - then gives one linked-account reference the endpoint `<server>/push/<secret>`;
  - keeps `linkedMax` (3) endpoints per device, evicting the one set longest ago (`devices.go:153`). Slice 11
    replaces the eviction with `KeepLinkedAccounts` and a cap of 8 (ruled).

  `Revoke` deletes the registration with the device.
- **Gateways.** FCM only (`gateways.go`). `server/push/fcm` sends every doorbell at `HIGH` (`fcm.go:109`). APNs gets
  `ErrNoGateway`.
- **Why kept.** The relay, the challenge proof and the queue are small, tested (`push_test.go`, `identity` tests) and
  custody-clean. Three things change, under What is wrong: the pace, stale endpoints, and FCM priority.

**Built, and kept: the core's boundary and Wake** (V2-06, V2-33, V2-45's first slice).
- `core/doorbell.Decode` validates the OS payload with protovalidate and returns the reference. It hands bridgev2
  `RawData` `{}`, never the payload.
- `lifecycle.Wake` (`core/lifecycle/lifecycle.go:366`):
  - with a doorbell, runs the named account's `ConnectBackground`, or connects it for `refreshFor` (20 s);
  - for a refresh, connects every account for 20 s;
  - then runs one pass of the memory windows (`windows.go#uploadWindows`);
  - in the foreground does nothing, and `Foreground` ends it.
- Composing bridgev2's calls rather than calling `RunOnce` is the chief architect's ruling (batch 4, item 1).
- mautrix-whatsapp's side (`third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/client.go`):
  - `ConnectBackground` connects with `ConnectReason_PUSH`, waits for the offline sync, then disconnects
    (lines 314–354). It answers no `pn`, since we pass `{}`.
  - `RegisterPushNotifications(PushTypeWeb, endpoint)` makes the push keys, keeps them in the login's metadata in
    `networks/whatsapp.sqlite`, and sends WhatsApp the endpoint (line 172).
- What the store already holds for deciding what to show:
  - `chat.muted_until`, synced from WhatsApp's app state through `MuteRoom` (`core/bridge/intent.go:382`);
  - read state from any device (`MarkRead`, `core/bridge/intent.go:129`), which `whatsapp-fidelity` turns into one
    stored read position written only by the Matrix side (ruled);
  - `message.from_me`.

**Not built.**
- **No doorbell reaches an account.** Only tests set `findPushAccount` (`lifecycle.go:80`), and `core.New` builds the
  lifecycle without it (`core/core.go:49`). In production every doorbell runs nothing (`lifecycle.go:414`).
- **No registration.** No `SetPushToken`, no reference column on `account` (`core/store/0002_read_model.sql:7`), and
  no `SetPushRegistration` on `core/sync.Client` (proposal 0027).
- **No notify pass.**
  - RFC §5.2 and `docs/team.md` name `core/notify`, and it does not exist.
  - `Wake` syncs and uploads, but nothing decides what to show.
  - `PlatformHostService` has only secrets and the time zone (`schema/core/v1/host.proto`), while RFC §5.5 lists
    "notification post" among the host's calls.
- **Wake does not answer clean.**
  - The quiesce gate is unbuilt (`lifecycle.proto`'s Wake comment).
  - `WakeRequest.deadline` is required in the generated Swift and Kotlin, and a Wake names no kind
    (`lifecycle.proto:76`). `BackgroundRequest.deadline` is already `optional` (V2-186).
- **No app code.**
  - iOS: no extension, no entitlements, no App Group (`ios/project.yml`).
  - Android: no FCM service (`android/app/src/main/AndroidManifest.xml`), and no `google-services.json` under
    `android/`.
- **v1 is the reference, frozen.**
  - Android (`packages/client/messenger/modules/connector-runtime/android/.../push/`): `PushMessagingService`, then a
    short foreground service or expedited work, then a pass. `PushNotifier` posts one MessagingStyle notification per
    chat, with up to 6 lines.
  - Go (`.../connector-runtime/go/notify/notify.go`): the bounds, the preview line, and the outcome reasons.
  - Its shape carries over. Its cursor does not (What is wrong).

**The design this file commits to.**

1. **Registration** (proposal 0027 as accepted; slices 3–5).
   - The app hands the core its gateway token through `SetPushToken(gateway, token)`, at every launch and on rotation.
   - One idempotent ensure does the rest:
     - It proves the token with a `SetPushRegistration` that names no login.
     - For each account whose stored token digest differs, it calls `SetPushRegistration` with the account's random
       43-character reference, then `RegisterPushNotifications`.
     - It writes the digest only after both succeed.
     - The network half runs only for a connected account, in the foreground.
     - Last, once every live account is registered, it calls `DeviceService.KeepLinkedAccounts` with the references
       of every `account` row, read in the ensure's one read, never from what is connected. The server drops this
       device's other endpoints, so an unlink, even one made offline, loses its endpoint at the next trigger
       (chief architect, 2026-12-04; `linking`'s unlink deletes only the account row).
   - A challenge doorbell only echoes its challenge, in any state, and connects nothing.
   - `first-run`'s setup report reads `PUSH_REGISTERED` from the proven registration slice 4 writes (its slice 7).
2. **Two kinds of doorbell; the server picks each gateway's form** (slices 2, 12).

   | Doorbell | Means | FCM | APNs |
   | --- | --- | --- | --- |
   | Linked account (`login` set) | a network pushed: show something | data, `HIGH` | alert, `mutable-content: 1`, a generic `loc-key` line, priority 10, no `apns-collapse-id` |
   | Server change (empty) | re-read state | data, `NORMAL` | background (`content-available`), priority 5 |
   | Challenge | echo me | data, `NORMAL` | background, priority 5 |

   - **Why.** Only a doorbell that shows something may wake the phone loudly. FCM lowers apps whose high-priority
     messages show nothing, which v1 counted as `downgraded` (`Doorbells.kt`). Without the filtering entitlement, an
     iOS alert must show something.
   - **iOS silent pushes are throttled, and dropped after a force-quit (RFC §5.8).** That is acceptable here:
     - A server change is a hint; truth is re-read on foreground.
     - A challenge answers a foreground `SetPushToken`, so the app is running when it comes. A lost one is asked
       for again at the next launch, as `SetPushRegistration`'s contract says.
   - **The cost.** On Android in Doze, a `NORMAL` server-change doorbell may wait for a maintenance window, so §5.7's
     receipts after a doorbell come later. They are hints already.
3. **One entry point per platform.**
   - **Android.**
     - `FirebaseMessagingService` runs in the app process and starts a short foreground service. The service sends
       `Wake(doorbell)` to that process's one core, the same core the UI uses, so there is no second process.
     - The doorbell stays in memory, never in WorkManager's `Data`, which is written to disk (V2-06's security review).
     - If Android refuses the service, expedited work sends a refresh `Wake`, with no doorbell.
   - **iOS.**
     - The Notification Service Extension starts its own core, in extension mode, on the App Group's data directory.
     - It sends `Wake(doorbell = userInfo as JSON)` and fills `bestAttemptContent` from what the notify pass posts.
     - `serviceExtensionTimeWillExpire` delivers the generic line.
   - **Two processes on one data directory** (ruled, 2026-12-04; slices 17–19).
     - `StartRequest` names the process. The extension's `Start` runs no outbox recovery, no backfill queue, no
       disappearing-message loop, no `PostStart`, no windows pass and no setup report; only the app's `Start`
       recovers interrupted sends (`sending`'s ruling). The extension never sends: a reply from a notification runs in
       the app.
     - One `flock` on a file in the App Group decides who may connect. Every app-process connect takes it:
       `Foreground`'s, and a refresh's or long Wake's (`background-catch-up`). The lock goes only once this
       process's connections are closed, never before, so the two never hold one account's connection at once (a
       second WhatsApp connection replaces the first).
     - Release points (ruled), each after the disconnect: `Background` drops it before it answers; the app's
       expiration handler sends an end-signal `Background` at once, which ends a running grace and disconnects at
       once; the extension's doorbell `Wake` drops it before it answers, so before the content is handed back; and
       in `serviceExtensionTimeWillExpire` the extension sends an end-signal `Background`, which in the extension
       kind ends its doorbell `Wake` (the rule that a `Background` never ends a doorbell Wake holds in the app kind,
       where it protects Android's one-process doorbell).
     - The extension's `Wake` only tries for the lock. Held elsewhere, the app is live and storing, so the extension
       connects nothing, waits up to a few seconds for due rows, and posts them.
     - The lock file carries a generation the extension moves when it wrote. When the app's next `Foreground` finds it
       moved, it restarts the bridge (`linking` slice 6's method, without the removal) and wakes every observer (one
       `core/store` method). Not SQLite's `data_version`: the extension's network-file writes commit nothing in
       core.sqlite.
     - From slice 17's move, RFC §5.8 item 3 binds core.sqlite too: no transaction open when either process may be
       suspended (slice 9's gate).
   - **Neither app parses the doorbell or picks a Wake deadline.** Every Wake names its kind (a doorbell's, a
     refresh, a long run); a doorbell or refresh Wake with no deadline ends by the core's one `wakeBound` (chief
     architect, batch 4 item 8, and `background-catch-up`'s ruling). Slice 3 carries the kind.
   - **A doorbell never ends a running grace or refresh** (V2-26's open note), and in the app process a `Background`
     never ends a doorbell Wake (`background-catch-up`'s ruling). The live connection that the grace or a refresh
     holds is the fastest path, and the live pass already notifies what it stores. The `Wake` waits for its turn and
     then finds nothing due.
4. **The notify pass** (`core/notify`, the core engineer's; slices 6–8).
   - **What is due.**
     - The Matrix side writes a `notify_due` row in the transaction that stores a live arrival (`intent.SendMessage`,
       `core/bridge/intent.go:43`): one for each incoming message, and one for each reaction to one of the account's
       own messages.
     - History written through `BatchSend` (`core/bridge/bridge.go:262`) writes none.
     - Calls and events become `message` rows with a kind (`whatsapp-fidelity`'s ruling). Slice 7 writes due rows for
       the message kind only; WhatsApp's missed-call line is a later slice, cut once that kind exists.
     - Gain: this deletes v1's cursor and the filtering of a cursor's range for history, one's own messages and reads
       elsewhere.
     - Risk: a message that reaches the phone only by bridgev2's forward backfill, which also uses `BatchSend`
       (`bridgev2/portalbackfill.go:575`), notifies nothing. WhatsApp's offline sync delivers missed messages as live
       events, and slice 8 records whether any arrive by backfill.
   - **Claim, post, then delete.**
     - In one write transaction, the pass stamps the rows it takes with `claimed_at`. It posts, then deletes them.
     - A pass killed before the delete leaves rows the next pass may take once the claim is older than `claimFor`.
     - The re-post uses the same notification identifier (Android's tag, iOS's request id or thread), so it replaces
       rather than duplicates.
     - So the guarantee is at least once, and visibly once.
   - **What the pass reads at claim time.**
     - Read state: a message read since needs nothing.
     - `muted_until`: a muted chat's row is marked `muted`.
     - The device's preview switch: with previews off, each line keeps `sender_name` and its `text` is empty, and the
       app draws "New message" (owner, 2026-12-07: WhatsApp on iOS shows the sender and no text).
   - **Bounds and lines.** v1's are kept: 8 chats, 6 lines per chat, a 160-rune preview. A message with media and no
     caption gets WhatsApp's line for that media.
   - **The host calls**, in process (C21: content goes only to the OS notification).
     - `PlatformHost.PostNotifications(chats)`: for each chat, its key, title, group flag, `muted`, and lines (sender
       and preview, `SENSITIVITY_CONTENT`).
     - `PlatformHost.RemoveNotifications(chat_keys)`: when a chat is read anywhere.
   - **What the app decides: presentation only.**
     - A muted chat shows nothing wherever the OS allows: Android, and the iOS app.
     - Only the iOS extension, which must show something, shows a muted chat: passive and silent in Notification
       Center, with no entitlement (owner, 2026-12-07). A doorbell that finds nothing due shows the generic line the
       same way.
     - The app drops the chat on screen (NO-3), and hides a doorbell's own alert while in the foreground.
     - A tap opens `Route.conversation`.
     - A chat notification offers Reply. The typed words go through `ChatService.Send`, whose send already reads the
       chat up to it (V2-234), in the app, never the extension (slice 22).
   - **Notices: the second kind of item** (slices 23, 15; `spaces-and-billing`'s slice 23).
     - A notice is a notification that belongs to no chat. Its first two producers are this file's CN-5 reminder and
       `spaces-and-billing`'s join request, so they share one shape (rule of two).
     - It has a key, which replaces on re-post; a typed kind, whose words the app writes, as for "New message"; and
       a `routes.v1.Route` its tap opens, so the apps need no tap code per kind. It goes out in
       `PostNotificationsRequest` beside the chats, and is removed by key in `RemoveNotificationsRequest`.
     - A producer hands `core/notify` the whole set it wants shown now, never an edge. The pass posts the new ones,
       then records their keys in `notice_shown`; it removes and forgets the ones no longer wanted. A kill between
       post and record re-posts under the same key, so each shows visibly once, and a missed state event loses
       nothing.
     - Only the app process posts notices. The extension kind posts none, and the app's next sync shows them.
     - Notices ignore the preview switch and muting: they hold no message content and belong to no chat.
   - **When the pass runs.**
     - In `Wake`, after the sync and before the windows pass.
     - In the app process, after each commit that wrote due rows while any account is connected, in any lifecycle
       state: the foreground, the grace, a refresh and a long Wake (`background-catch-up`'s collision). v1 needed
       this live pass too (`runLive`).
     - On iOS outside the foreground, once the extension exists, the app's live pass leaves the rows to the extension,
       so one push gives one notification.
   - **Who draws what.**
     - `settings-and-devices`, also mine, draws the preview switch and the muted list (ID-6) over this service's
       calls.
     - `first-run` draws Get a Nudge over each app's permission check and request (NO-2). The check lives beside each
       app's adaptor (`ios/Packages/Platform`, `android/app`). Whichever lands first builds it, and the others use
       it: slice 20 (V2-340) or slice 14 here, `first-run`'s slices 10 and 11, or `settings-and-devices`' slices 7
       and 8 (V2-373, V2-375).
     - `whatsapp-fidelity` holds read state.
5. **CN-5's reminder comes from the network's own report** (slice 15, V2-499; CN-5 and C130 amended 2026-12-07,
   RFC §5.3 ruled 2026-12-08).
   - mautrix-whatsapp reports the primary phone unseen once it has gone 12 days unseen (`connector/phoneping.go:31-60`).
     `whatsapp-fidelity`'s V2-264 maps that, inside `core/networks/whatsapp`, to the account's reason
     `PHONE_OFFLINE`. No network's word reaches `core/notify` (RFC §5.3), and nothing else stores the bridge state.
   - While an account's reason is `PHONE_OFFLINE`, the notify pass shows one notice for it, and removes it once the
     reason clears. It hands the whole set each time, so the notice shows once.
   - No timer of ours: a phone in daily use never sees it, as Beeper shows it.
6. **A network's push rides the doorbell, rung at once and never written** (slices 25-27; NO-4 and C154 amended
   2026-12-07; the chief architect's L38 ruling, 2026-12-08).
   - **Server.** The relay copies the push's body and the three headers web push encrypts with (`Content-Encoding`,
     `Crypto-Key`, `Encryption`), unparsed and bounded, into the doorbell. It rings the device in the same request
     through the send the deferred doorbell uses, and writes nothing of the push.
     - Fallback: a doorbell over its gateway's payload limit (each gateway package holds its own, 4 KB, and refuses
       with a typed error), or a ring that fails, writes today's content-free deferred doorbell. A doorbell without
       the push means "connect".
     - Only content-free rings fold (slice 10's fold). The relay does no size arithmetic of its own.
   - **Schema.** `api.v1.Doorbell` gains the push as one message, in `SENSITIVITY_CONTENT`. CONTENT keeps it out of
     logs and off disk, where SECRET keeps it only out of logs (the security engineer, 2026-12-08; settled in slice 25
     with the contracts engineer). `server.v1.Doorbell` gains nothing.
   - **Core.** `core/doorbell` validates the doorbell and gives only the push field to the named account's network
     package. `bridge.Network`'s push function turns it into the connector's `RawData`, `{}` when there is none.
     - WhatsApp's returns `{}`. mautrix-whatsapp opens no web push, so it gains nothing until a carried patch opens
       it with the login's own keys. That patch is written only on O-24's capture and track N's evidence.
     - Meta's returns mautrix-meta's relayed form. `more-networks`' V2-433 fills it (and V2-395, Instagram's), or
       slice 27 if that lands second.
   - **Apps.** No change. Android keeps the doorbell in memory, never in WorkManager's `Data`. iOS's extension hands
     `userInfo` to `Wake`.
   - **Residual (T6).** The gateways see each push's size and timing. The security engineer states this in
     `docs/product.md`'s T6, and slice 26 drops its Pending clause.

## What is wrong

- **Nothing rings in production.** `findPushAccount` is nil outside tests (`lifecycle.go:80`, `core.go:49`), and
  nothing registers a push channel, so every doorbell the relay sends runs nothing.
  `TestEachLifecycleCallDrivesTheAccounts` passing says nothing about production. Slice 5 wires it.
- **There is no notify pass, and the store cannot tell live from history.**
  - Evidence: `SendMessage` and `BatchSend` share `startArrivalWrite` (`write.go:126`; `intent.go:43`,
    `bridge.go:262`). A cursor over `message` would need v1's filter chain to skip backfilled history.
  - Redesign: due rows written in the live path, then claimed (Design 4).
  - Deletes: the cursor, its per-network lock (v1 `PushWork.kt`'s `locks`), and the outcomes for history, one's own
    message and reads elsewhere.
  - Built by slice 7 (V2-330). What it decided, and what it leaves:
    - Decided: a reaction's due row also names the reacted message's first own part (`message_rowid`), so one
      position rule clears both kinds. A reaction to an older message is cleared by any read past that message,
      even one sent before the reaction arrived. A message's row is written once, for its first part (an album).
    - Decided: `reaction_rowid` names `reaction`'s implicit rowid. No foreign key can name it, so a trigger on
      `reaction`'s delete takes the row (`0019_notify_due.sql`). A `VACUUM` may renumber implicit rowids. None runs
      on core.sqlite; one added later must first give `reaction` a declared rowid.
    - Open, for the owner of this feature: a message deleted for everyone before the pass claims it stays due. The
      cause is that `MarkPartDeleted` (`core/bridge/write.go:60`) keeps the part. To reproduce: Alice's m1, then
      her redaction of it; the due row stays. WhatsApp withdraws a revoked message's notification. Design 4 does not
      say whether the pass skips a tombstone or posts "This message was deleted". Either the pass reads
      `message.deleted` at claim, or the delete for everyone clears the row. The data serves both.
    - Open: a notice the network later rewrites as the message it stood for (WhatsApp's decryption retry, an
      unrendered edit) never becomes due. Notices write none, and the edit path writes no row. Proposal: the
      unrendered edit that turns a notice into the message kind marks it due (`writePartEdit`).
    - `ClaimNotifyDue` and `DeleteClaimedNotifyDue` have no caller yet. Slice 8's tests cover the delete.
- **Chief architect: a linked account's pace delays the second message by up to 10 s.**
  - Evidence: `ConnectBackground` disconnects once the offline sync is done (`client.go:340`). A push 3 s later is then
    due at `rung_at + 10 s` (`push.go:61`), so NO-1's "as the source app would" fails for every burst.
  - Proposal: a linked account's push folds only into a doorbell not yet claimed. Once that one is sent, the next
    push rings at once. Server-change doorbells keep `Pace`.
  - Deletes: `rung_at` on `push_linked_accounts`, `ReadLinkedAccountRungAt` and `SetLinkedAccountRungAt` (RFC §7.8,
    proposal 0019 item 2).
  - Cost:
    - One doorbell per push in a burst, bounded by WhatsApp's own push rate, which slice 16 records.
    - On iOS each extra doorbell must show something. The extension then finds nothing due, and shows the generic line
      unless O-6 rules otherwise.
  Ruled (chief architect, 2026-12-04): accepted. Checked: `rung_at` is on `push_linked_accounts` (`0012_push_logins.sql`), and `push.go:44-72` reads and sets it. Folding into an unclaimed doorbell keeps the durability and coalescing RFC §7.8 wants and deletes a column and two queries; server-change doorbells keep `Pace`. RFC §7.8's "at most one doorbell per 10 s for each linked account" becomes the fold, and proposal 0019 gains a line that its item 2 is superseded, both in slice 10's commit. What an empty iOS doorbell shows is the owner's at O-6 (digest).
  Taken: slice 10, with the RFC line and 0019's note in its commit. The empty doorbell is an Owner line below.
- **Chief architect: a stale endpoint evicts a live one, and the cap is too low** (linking's line, item 8 of the
  digest's first batch).
  - Evidence:
    - Unlink leaves the endpoint (`plan/features/linking.md`).
    - `EvictPushLinkedAccount` drops the endpoint set longest ago (`server/store/control/queries.sql:106`), while a
      live account's endpoint is set again only when the token changes. So with three accounts, unlinking one and
      linking another can silently stop a live account's doorbells.
    - `linkedMax` is 3 (`devices.go:153`), but CN-6 allows a second account per network and `more-networks` adds
      networks. A fourth account gets no push at all.
  - Why a drop-on-unlink call alone is not enough: logout already stops WhatsApp pushing, and a doorbell for an
    unknown reference runs nothing. The harm is the stale row, and an unlink made offline would still leave it.
  - Proposal: `DeviceService.KeepLinkedAccounts(references)`, which the registration ensure calls on every trigger,
    deletes this device's endpoints that are not listed. `linkedMax` rises to 8.
  - Deletes: eviction by age. At the cap a new account is refused, since the ensure has already freed stale slots.
  Ruled (chief architect, 2026-12-04): with `linking`'s unlink-endpoint line, accepted, and it answers that line: unlink deletes only the account row, and the next ensure drops the endpoint, offline unlinks included. Checked: `linkedMax` is 3 and evicts by age (`devices.go:151-165`, `queries.sql:106`). One condition: the references come from the core's `account` rows in the ensure's one read, never from what is connected, and the call goes after the ensure has registered every live account, so a half-started core never drops a live endpoint. `linkedMax` stays a Go constant, at 8, with its reason in its comment (RFC §8.4); RFC §7.9's `DeviceService` row gains the call in slice 11's schema commit. What a person sees when an account is refused at the cap is the owner's (digest).
  Taken: the call's schema and RFC §7.9's row ride slice 3's schema commit (one contracts session), the server half
  is slice 11, and slice 5's ensure calls it last, from the ensure's one read of `account` (Design 1). The cap's
  refusal is an Owner line below.
- **Chief architect: two processes on one data directory** (RFC §5.8 items 2–3, §5.6; sending's item 11).
  - (a) **`StartRequest` gains the process kind.** The extension's `Start` runs:
    - no `reconcileOutbox`. Today it runs in `store.Open` (`core/store/store.go:88`), and in the extension it would
      mark a suspended app's sends `UNKNOWN`. The extension never sends, so only the app's `Start` reconciles.
    - no backfill queue, no disappearing-message loop, no `PostStart`, and no windows pass.

    This deletes "plan and queue windows" from §5.6's NSE row; the next app `Wake` or `Foreground` plans them.
  - (b) **One `flock` on a file in the App Group decides which process may connect.**
    - The app holds it from `Foreground` until `Background` answers.
    - The extension's `Wake` only tries for it. On failure the app is live and storing, so the extension connects
      nothing, waits up to a few seconds for due rows, and posts them.
    - In the grace, the iOS app's live pass leaves due rows to the extension, so one push gives one notification.
      If WhatsApp sends no push to a connected companion, a message in the grace notifies late; slice 19 records it.
  - (c) **After the extension writes, the app's memory is stale.**
    - Its observers wake only on commits in its own process (`core/store/observe.go:23`), and bridgev2 caches portals
      and logins.
    - So the lock file carries a generation number. When it has moved, the app's `Foreground` restarts the bridge and
      wakes every observer.
  Ruled (chief architect, 2026-12-04): with `sending`'s reconcile line and `app-lifecycle`'s data-directory move, accepted with a change. (a) As written, and it answers `sending`'s line: recovery leaves `store.Open` for the app kind's `Start` in slice 18, before slice 19 starts a core in the extension; the app's `Start` keeps its effect. The extension never sends (a reply from a notification runs in the app, which iOS launches for the action), and it skips `first-run`'s setup report too. (b) The release points are part of the design: the app releases the lock before `Background` answers and in its background task's expiration handler, and the extension before it hands back its content or in `serviceExtensionTimeWillExpire`. From slice 17's move, RFC §5.8 item 3 binds core.sqlite as well: no transaction open when either process may be suspended; the systems debugger proves both at slice 21. (c) Accepted, with the generation, not SQLite's `data_version`, since the extension's connection changes the network file with no core.sqlite commit. Restarting the bridge on a live core is one lifecycle method, shared with `linking`'s slice 6 (the rule of two): whichever lands second uses it, and waking every observer is one `core/store` method. `app-lifecycle`'s move stands as designed: the app's own container until slice 17 moves it once into the App Group, behind slice 9's quiesce gate; the RFC never put core.sqlite in the App Group, so only V3-01.md:27's line is superseded, which the lead amends. RFC §5.6's NSE row (dropping "plan and queue windows") and §5.8 items 2-3 change in slice 18's commit.
  Taken: Design 3's two-process rules. Slice 18 splits by what waits: 18a (the process kind and recovery in the app's
  `Start`) starts now, as `sending` needs it before slice 19; 18b (the lock, its release points, the generation)
  needs `linking`'s slice 6 (V2-176), which builds the restart method, so it is built once. The release points, each
  after the disconnect (Design 3): `Background` and the extension's doorbell `Wake` drop the lock before they answer
  (18b); the iOS app's named expiration handler sends an end-signal `Background` at once, which ends a running grace
  (slice 20, with `app-lifecycle`'s rule 1 exception); and the extension sends one in
  `serviceExtensionTimeWillExpire`, which in the extension kind ends its doorbell `Wake` (slice 19). The systems
  debugger proves them and the no-open-transaction rule at slice 21. The lead amends V3-01.md:27's App Group line.
- **FCM rings everything at HIGH** (`fcm.go:109`).
  - Server-change and challenge doorbells show nothing, and FCM deprioritizes apps whose high-priority messages show
    nothing. v1 counted exactly that (`Doorbells.kt`, `DOWNGRADED`).
  - Slice 2 moves both to `NORMAL`.
- **Our collapse key must not reach APNs as `apns-collapse-id`.**
  - Notifications that share a collapse id show as one, so a collapse per account would leave one visible
    notification per account.
  - APNs keeps only the last notification for an offline device in any case.
  - Both are from memory. Slice 12 confirms them against Apple's "Sending notification requests to APNs" page and
    cites it in the commit body.
  - Slice 12 (V4-14, server-engineer, 2026-12-07): the first holds; the second is corrected. Apple: "APNs stores only
    one notification per bundle ID … In most cases, the latest notification is stored. However, this behavior isn't
    always guaranteed". Built: no doorbell carries `apns-collapse-id`, and server-change and challenge doorbells go
    with `apns-expiration: 0`, never stored, so a stored hint cannot displace a stored alert. Left open, for the
    owner of this file: two linked accounts that push while the iPhone is offline keep one stored alert between
    them, naming one account, and the extension wakes only that account. The other's messages notify at the next
    doorbell or foreground. A fix would be the extension's (a doorbell from storage cannot be told apart), e.g. a
    doorbell Wake that also refreshes every other account while time allows; slice 19's to weigh.
- **Slice 12 (V4-14) decided, for the slices after it.**
  - APNs needs four variables, not `APNS_KEY` alone: `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_TOPIC` (the bundle id)
    are required once the key is set. The environment is the token's: the app registers a development build's token
    as `PUSH_GATEWAY_APNS_SANDBOX` and any other as `PUSH_GATEWAY_APNS`, and the server rings each in its own. A token
    registered under the wrong one answers `BadDeviceToken`, which drops it, so the iOS slices must pick the gateway
    from the build's `aps-environment` (TestFlight is production).
  - The alert's generic line is `loc-key` `DOORBELL_NEW_MESSAGE` (`apns.AlertKey`). The iOS app's strings must hold
    it ("New message", the line the owner's previews ruling also uses) by slice 19, or iOS shows the key itself when the extension runs
    out of time. If app code ever needs the name, it moves to the schema first.
  - The alert carries no sound and no badge: the extension decides both (a muted chat is passive, Design 3).
  - An alert is kept four weeks for an offline device (FCM's default TTL; APNs' cap is 30 days).
  - The stand-in is `server/harness/apple` (add-test forbids naming it `apns`, the product package's name).
    `apple.ReadRings` gives each payload as the app receives it, for slice 19's `xcrun simctl push`.
  - Unproven until slice 21: HTTP/2 (the transport allows only HTTP/2, but the stub is a RoundTripper) and Apple
    taking our JWT.
- **The memory harness measures the wrong number.**
  - `core/harness/budget.MeasureHeap` reads cumulative heap allocations (`/gc/heap/allocs:bytes`).
  - iOS kills an extension on its physical footprint: the Go runtime, stacks, SQLite's page cache and the live heap.
  - So V2-26's "held to about 24 MB" cannot rest on it. Slice 1 measures the footprint of a separate process, and
    G2b measures the true limit on the iPhone.
- **`background-catch-up`'s three collisions** (that file, also mine), answered here.
  - The live pass runs after each commit that wrote due rows while any account is connected, in any lifecycle state
    (Design 4; slice 8).
  - In the app process a `Background` never ends a doorbell Wake: slice 9's tests hold it. In the extension kind an
    end-signal `Background` does, since that is how `serviceExtensionTimeWillExpire` frees the lock (Design 3).
  - Every app-process connect takes the connection lock, a refresh's and a long Wake's included (Design 3; slice
    18b). Batch 2 says this is RFC §5.8 item 2's own rule.
  - `WakeRequest` changes once, and slice 3 is that change, with the kind (doorbell, refresh, long) whose shape is the
    contracts engineer's. `background-catch-up`'s slice 1 is then done by slice 3, and its file drops it at its next
    session. For the lead: V4-13's need on `background-catch-up` slice 1 is V2-326.
- **V2-26 dissolved** into slices 1, 9, 13 and 17, and its done condition moved to slice 16; dropped. "And in the dev
  client" went with it: `core/flows/notify` drives the same `Wake` in process against the fake phone.
- **V4-07 is slice 16, blocked until slices 13 and 14 are carded** (the Firebase Owner line). Its needs name what is
  carded: `app-lifecycle`'s V2-212, `sign-in`'s V2-225, slice 8 here, slice 15 (V2-499) and slice 26 (V2-498);
  slices 13 and 14 join them when carded. V4-14 is slice 12 and needs no O-6; the live send is slice 21 (V4-10).
- **V4-10 carries Sign in with Apple, which belongs to `sign-in`.** It moves there. V4-10 keeps the device proof, the
  connection owner, the lock discipline and the entitlement request (slice 21).
- **V4-05's done condition names NO-3, which is this feature's** (slice 14). `settings-and-devices` keeps NO-2's switch
  and ID-6. I own both, and I fix V4-05 when I write that file.
- **Stale text.**
  - `Doorbell`'s "never the key "data", which mautrix-whatsapp decodes as an object" (`schema/api/v1/device.proto:159`)
    has had no reason since `RawData` became `{}`. Slice 3 drops it, as 0027 says.
  - RFC §5.8's "Android already works: 0.73–0.87 s" is v1's number; v3 has no Android path. This is for V5-04.
- **No v3 port of v1's doorbell counter.**
  - V1-16 measures the wrong-doorbell rate on v1, for O-6.
  - A v3 counter would need a log that the apps' lint refuses, with no reader.
  - Slice 16 records the counts in its commit body instead.
- **iOS may keep muted chats out of sight without the entitlement.** The extension can set `interruptionLevel =
  .passive` and no sound: no banner, no sound, no screen wake, only a line in Notification Center. This is public API,
  but nobody has proved it from an extension; slice 19 does.
- **Owner (at O-6): muted chats on iOS.**
  - (a) Request the filtering entitlement: true silence, as WhatsApp has. Apple may refuse or take weeks.
  - (b) No entitlement: the muted message lands passive in Notification Center, which WhatsApp would not list.
  - (c) No entitlement: it alerts like any other.
  - Undo: one flag in the extension. Meanwhile I build (b).
  - Ruled (owner, 2026-12-07): (b), no entitlement; the message lands passive in Notification Center.
  - Taken: Design 4, and slice 19 (V2-341) as built; V4-10 requests no entitlement.
- **Owner: may a network's push ciphertext be relayed to the phone unchanged?** (V2-26; this changes NO-4 and T6.)
  - (a) No, as today. Meta accounts connect for `refreshFor` on each doorbell, which costs seconds of radio and
    extension time. Undo: nothing.
  - (b) Yes. The gateways carry bytes only the phone's keys open, from `networks/*.sqlite`. NO-4 becomes "nothing the
    server or a gateway can read", and mautrix-whatsapp could answer `pn`. But a web push can be 4096 bytes before
    base64, past FCM's 4 KB data limit, so some pushes could not be relayed. Undo: drop a field and RFC §8.3's Web push
    row.
  - Meanwhile (a), and `more-networks` measures Meta's background sync with `{}`.
  - Ruled (owner, 2026-12-07): (b), yes. Gateways carry bytes only the phone's keys open; NO-4 becomes "nothing the
    server or a gateway can read" (`docs/product.md`'s NO-4 and C154 amended 2026-12-07); pushes over FCM's 4 KB
    fall back to connecting. The security engineer updates T6.
  - Chief architect: this ruling contradicts the locked RFC, which has the relay keep nothing of a push: §2 (line 236,
    "content-free pushes"), §5.8 steps 3 and 4 (lines 607-610: the doorbell "carries nothing of the network's push"),
    §7.7's push relay (line 1126, "keeps nothing of the push") and §8.3's web-push row (line 1298, the body "dropped
    unread"), and line 1948 again. Rule how those rows carry the ciphertext, and the over-4 KB fallback, before a slice relays it.
  - Ruled (chief architect, 2026-12-08): the push travels inside a doorbell that is rung at once, never at rest, and
    each network package says how its connector reads it. Checked: mautrix-meta opens a relayed push itself, but its
    `PushKeys.Decrypt` reads draft web push (`aesgcm`), whose salt and server key travel in the `Encryption` and
    `Crypto-Key` headers, not in the body (`messagix/pushcrypto/decrypt.go`), so the body alone opens nothing.
    mautrix-whatsapp makes web push keys, but nothing upstream opens its web push, and its `ConnectBackground` reads
    only JSON that is already open, returning the decode error for anything else (`connector/client.go:346-355`). The
    design:
    1. Server. The relay reads the body (to `RelayBytesMax`) and the three headers web push encrypts with
       (`Content-Encoding`, `Crypto-Key`, `Encryption`), each bounded and copied unparsed, and rings the endpoint's
       device in the request, through the same send the deferred doorbell uses, with them in the doorbell. Nothing of
       the push is written. The deferred row stays the content-free doorbell, written as today when the push does not
       fit the gateway or the at-once ring fails; a doorbell without the push means "connect", as today. Only
       content-free rings fold.
    2. Size. Each gateway package holds its own payload limit (FCM's data payload and APNs' payload, 4 KB each) and
       refuses an encoded doorbell over it before sending, with its own typed error; the relay then rings the
       content-free doorbell. The relay does no size arithmetic of its own.
    3. Schema. `api.v1.Doorbell` gains the push as one message (the body and the three header values), bounded from
       `RelayBytesMax` and the header bounds. Its sensitivity class is the contracts and security engineers' pick,
       and must give two properties: nothing logs it, and nothing writes it to disk. `CONTENT`'s rules give both;
       `SECRET`, a credential's class, gives only the first. `server.v1.Doorbell`, the deferred payload, gains
       nothing.
    4. Core. `core/doorbell` stays the boundary and still never passes on the OS payload: it validates the doorbell
       and gives the push field alone to the named account's network package. `bridge.Network` gains the function
       that turns it into its connector's `RawData`, `{}` when the doorbell has none. Meta's gives mautrix-meta's
       relayed form (`pushcrypto.WebPushData`). WhatsApp's gives `{}` until a carried mautrix-whatsapp patch opens a
       relayed web push with the login's own push keys, as mautrix-meta does, never a decrypt in our code; that patch
       is written only once a recorder-build capture shows what WhatsApp's push holds and track N shows that an
       unanswered `pn` costs deliveries.
    5. Apps. Android keeps the doorbell in memory, never in WorkManager's `Data`; iOS's extension hands it to `Wake`
       as today.

    RFC amended now: §2's Notifications line, §2.1's T6 row (the promise; the residual, gateways seeing each push's
    size and timing, is the security engineer's to state in product.md's T6), §4's diagram, §5.6's doorbell sentence,
    §5.8's steps 3 and 4, §7.7's push relay, §7.8's durable doorbells, §8.3's web-push and OS-push rows, and
    Appendix A; §16 records that this supersedes the 2026-11-04 rulings that a doorbell carries nothing of the push and
    that `RawData` is always `{}`. Slices are yours to cut: the server (schema commit first, then the relay and the
    gateways' limits), and the core (`core/doorbell` and the per-network function), which lands with or after
    `more-networks` slice 1, since Meta is the first connector that opens its push.
  - Taken: Design 6. Slice 25 (V2-492) is the schema, in `SENSITIVITY_CONTENT`, the class the security engineer
    asked for, which the contracts engineer confirms there. Slice 26 (V2-498) is the relay and the gateways' limits;
    the security engineer drops T6's Pending clause in its branch, so no ticket of its own. Slice 27 (V2-503) is the
    core, after `more-networks`' V2-431. The `bridge.Network` push function is slice 27's, with WhatsApp's `{}`,
    since `more-networks` adds no field in V2-431.
- **Owner: CN-5's reminder.** product.md says "every 12–14 days the app reminds", and RFC §5.3 says the same.
  - (a) A fixed reminder every 12–14 days, which nags people who open WhatsApp daily.
  - (b) Remind only when WhatsApp reports the primary phone unseen for 12 days: Beeper's bridge state, which never
    fires for an active phone.
  - Undo: (b) to (a) adds one timer.
  - Slice 15 waits on this answer, uncarded; (b) is my recommendation.
  - Ruled (owner, 2026-12-07): (b), only when WhatsApp reports the phone unseen for 12 days, as Beeper does. CN-5 and
    C130 amended 2026-12-07.
  - Chief architect: §5.3's C130 policy in the locked RFC (`docs/architecture/rfc-v3.md` line 424) still names "the
    12–14-day 'open WhatsApp on your phone' reminder, as a local notification". Rule its rewording to the owner's (b)
    before slice 15 is carded.
  - Ruled (chief architect, 2026-12-08): RFC §5.3's last C130 bullet now reads: the "open WhatsApp on your phone"
    reminder, a local notification only while the account's network reports its primary phone unseen, as Beeper shows
    it; no timer of ours. Checked: mautrix-whatsapp's `FillBridgeState` sets its `wa-phone-offline` error, with
    bridgev2's `open_native` user action, once the phone has gone 12 days unseen (`connector/phoneping.go:31-60`), and
    today `SendBridgeStatus` keeps only the state event and the name (`core/bridge/bridge.go#SendBridgeStatus`).
    `whatsapp-fidelity`'s slice 17 (V2-264, todo) already stores that as the account's reason, `PHONE_OFFLINE`, mapped
    inside `core/networks/whatsapp` by a function `bridge.Network` carries. So slice 15 needs V2-264 and reads the
    reason; Design 5's and slice 15's `wa-phone-offline` would put a network's word in `core/notify`, which RFC §5.3
    forbids outside `networks/`, and a second store of the bridge state would be a second owner. Slice 15 may be
    carded now, needing slice 8 (V2-337) and V2-264.
  - Taken: Design 5 rewritten. Slice 15 is V2-499, needing V2-337, V2-264 and slice 23's notices (V2-493).
- **Owner (at O-6): what an empty iOS doorbell shows.** Once a linked account's pushes ring at once (slice 10), a burst
  can bring a doorbell whose message an earlier one already posted, and without the filtering entitlement the
  extension must show something.
  - (a) The generic line ("New message"), as a second alert with sound.
  - (b) The generic line passive and silent, as a muted chat's (`interruptionLevel = .passive`): only a line in
    Notification Center.
  - (c) Request the filtering entitlement (the muted-chats Owner line's (a)) and show nothing.
  - Undo: one branch in the extension. Meanwhile slice 19 builds (b), and records what iOS shows.
  - Ruled (owner, 2026-12-07): (b), the same line, passive and silent, as built (slice 19).
  - Taken: slice 19 (V2-341) as written.
- **Owner: what a person sees when an account is refused at the cap of 8.** The ninth account on one phone links but
  gets no doorbell.
  - (a) Nothing; it notifies only while the app is open.
  - (b) A line on the account's row in Settings' Chat apps: "Notifications off: too many accounts on this phone".
  - Undo: one row state. Meanwhile (a), with the refusal kept in the core so (b) can read it.
  - Ruled (owner, 2026-12-07): (b), a line on the account's row: "Notifications off: too many accounts on this phone".
  - Taken: slice 24. V2-500 reports the refusal V2-336 keeps in `SyncStatusRow`; V2-501 (iOS) and V2-502 (Android)
    draw the line on `settings-and-devices`' Chat apps rows, V2-368 and V2-402. I own that file too, and its slices
    5 and 6 name these at its next session.
- **Owner: register the v3 Android app (`computer.telephone.messenger.v3`) in the Firebase project.** That is a console
  step, and `android/` has no `google-services.json`. Slice 13 waits on it.
- **Owner: what does WhatsApp on iOS show with "Show Preview" off?** One look on your phone. Meanwhile the
  notification shows the chat's name and "New message"; v1 showed a count (C61).
  Ruled (owner, 2026-12-07): it shows the sender (the chat's or the person's name) and no text, for example "New
  message". So `sender_name` stays; only the text goes.
  Taken: Design 4 and slice 8 (V2-337's Notes and Done when say so). No schema change: slice 6's (c) already empties
  only `text`.
- **Owner (already asked, V2-68): does a reply from a notification mark the chat read?** Slice 22 waits on it. Whether
  to offer Reply at all is parity (C150), so slice 22 first records WhatsApp's actions on each OS.
  Ruled (owner, 2026-12-07): yes, it marks the chat read up to the reply (the product steward still checks WhatsApp
  first).
  Taken: `whatsapp-fidelity` answered on 2026-12-07 that the core needs nothing more. The read goes through
  `sending`'s `MarkRead` (V2-193), and V2-234's send already reads the chat up to it. The steward's check is that
  file's V2-424 (f). Slice 22's iOS half is V2-504, needing V2-424. Its Android half joins slice 13, which waits on
  the Firebase line.
- **Asks from other owners, answered 2026-12-08.**
  - `spaces-and-billing` ("A join request's notification is not a chat's"): yes, the notify pass takes a second kind
    of item, a notice (Design 4). Answered there too.
    - `spaces-and-billing`'s slice 23 is a producer. On each held-state read it hands V2-493's function the whole
      set of pending requests the person may answer, one notice each. A notice carries a key from the request, the
      join-request kind with the person's and the Space's names, and the Space's route.
    - The Space route in `routes.proto` is `spaces-and-billing`'s to add, with its Space screen. Until then V2-506
      opens the chats list.
    - The words are the apps'. iOS draws them in V2-506. Android draws them in slice 13 here, which is not carded: it
      waits on the Firebase Owner line, so Android's join-request notification, and V4-02's proof of it, wait too.
    - Delivery: a request reaches the phone as a server-change doorbell (FCM `NORMAL`, iOS background), so in Doze it
      may wait for a maintenance window. After an iOS force-quit it shows only at the next launch. If that is too
      slow for SP-5, ringing it as an alert is a server change and an Owner question for that file.
  - `media-and-chat-info` ("may the extension's core fetch a photo?"): not in slice 43. Four facts decide it.
    - Slice 1 (V2-327) has no footprint number yet.
    - A fetch must never delay the text notification.
    - An extension write moves the connection lock's generation (slice 18b).
    - `PostNotifications` has no attachment.
    So the extension fetches nothing for now. Slice 28 here (not carded) weighs a photo once slice 19 (V2-341)
    records the extension's peak memory and time. It would add the attachment to the host call and fetch one photo
    under slice 43's rule, streamed to disk, only while time is left, and post text first. On Android the pass runs in
    the app's process, so slice 43's arrival fetch can feed a re-post under the same tag. That is part of slice 28 too.
  - For the `account-erasure` owner (security-engineer): slice 23a (V2-493) adds `notice_shown(source, key)` to
    core.sqlite. Its keys name a Space's join request or an account. It belongs in `ErasePhoneData`'s phone group,
    with the phone's chats, so a next account starts with no notice marked shown. Whichever of V2-493 and V2-406
    lands second classifies it.
  - `first-run` (the permission check): taken in Design 4. Whichever of slices 14 and 20 here, `first-run`'s 10 and
    11, and `settings-and-devices`' 7 and 8 lands first builds it, and the others use it. V2-340's Notes say so.
- **Slice 6 (V2-329) shapes, decided by the contracts engineer.** (a) The chat's group flag is
  `ChatNotification.kind`, inbox's `ChatKind`, not a new `group` bool: the enum exists once. (b)
  `RemoveNotifications` takes `repeated RemoveNotificationsRequest.Chat { chat_key }`, since the plugin refuses a
  repeated scalar. (c) With previews off, the core posts a line with an empty `text`, and the app draws the Owner
  line's copy. If the owner's answer also hides the sender, slice 8 empties `sender_name` too, with no schema change. Review renamed the line's `id` to `key` (a message's or a reaction's) and `sender` to `sender_name`, as TimelineRow names them. (d)
  The settings row holds `previews` alone. `settings-and-devices`' muted list (ID-6) adds its field when it is cut. (e)
  iOS has no production `PlatformHost`, only the generated `FakePlatformHost`. Whichever iOS slice first builds the
  app's host answers both calls.

- **Slice 11 (V2-334) built; what slice 5 and the contracts engineer need.**
  - (a) The cap's refusal is `ResourceExhausted` on `SetPushRegistration` with no `Retry-After` header, from a login the
    device holds no endpoint for at `linkedMax` (8). Nothing else on that call answers that code (a gateway refusal
    and a stale challenge are `FailedPrecondition`), and `core/sync`'s only `ResourceExhausted` reader is the upload's,
    which needs a `Retry-After`. Slice 5 matches on the call and the code, and keeps the refusal on the account.
  - (b) A refusal commits the call's token proof and sets no endpoint, then answers: the echo is spent, so a rollback
    would strand every kept account on the old token. The test holds it: at the cap, a changed token's echo naming one
    more is refused and the device holds the new token.
  - (b2) Raised as its own Chief architect line below ("a stale slot refuses a new account on the ensure that frees
    it").
  - (c) `KeepLinkedAccounts` answers without waiting for the bucket (unlike `Revoke`): an endpoint is no data, and a
    restore that brings one back is dropped by the next ensure's call. An empty list deletes every endpoint of the
    calling device and keeps its registration.
  - (d) `KeepLinkedAccountsRequest.references` bounds no count (`limits.codegen.go:25`), so the call has no read limit
    and the list reaches `json_each` unbounded. The contracts engineer's schema: a `max_items` of `linkedMax` would
    bound it, but the list is the device's whole `account` table, so the bound is a product call (more than eight
    accounts is legal on the core, refused only by the server).
- **Chief architect: a stale slot refuses a new account on the ensure that frees it** (slice 11's (b2)).
  - Evidence: the ensure calls `KeepLinkedAccounts` last, after registering every live account (Design 1, ruled), so
    a device at the cap of 8 whose stale slot an unlink left refuses the newly linked account on the very ensure that
    frees the slot. That account gets its endpoint only at the next trigger: a token rotation, a launch, or a login
    turning connected in the foreground.
  - Proposal: slice 5's ensure retries, once and after `KeepLinkedAccounts`, the references refused with
    `ResourceExhausted`. Your ruling's condition holds: the drop still comes from the one read of `account`, after
    every live account is registered.
  - Cost: one more call on a rare path. Meanwhile slice 5 (V2-336) builds no retry, and slice 24a's row shows the
    refusal until the next trigger.
- **The notify pass had no shape for what is no chat's.** Slice 15's reminder had no host call (slice 6's is per
  chat), and `spaces-and-billing`'s slice 23 needs a join request that opens a Space. Answered by Design 4's notices,
  slice 23 (V2-493 in the core, V2-506 on iOS), which both producers use.
- **Slice 25 (V2-492) parked: under `SENSITIVITY_CONTENT` the server cannot fill the push** (contracts engineer,
  2026-12-12). The ticket's stop condition holds.
  - The declaration passes. On branch `t3/v2-492-the-doorbell-s-schema-carries-a-network`, `Doorbell.push`
    (`WebPush`: `body` bytes ≤ 8192, `content_encoding` ≤ 64, `crypto_key` ≤ 512, `encryption` ≤ 256, all CONTENT,
    size rules only) passes `check:sensitivity` and gen. Gen emits `apiv1.WebPush_BodyMaxLen`, the one source
    slice 26's `RelayBytesMax` would read.
  - The write is refused. The content analyzer refuses every use of a content field in the server and `shared`,
    with no place that allows one (`tools/lint/content/content.go#isRefused`; `server/chats/memories.go:82` leaves
    `Memory.content` unset for that reason). A Doorbell is in no RPC, so no generated handler converts a
    `shared/sensitive` value into it, and `MakeRelay` has no lawful way to set `push`. SECRET has one:
    `lint.yml`'s `secret-fields` place, which would gain `server/push` (today only `server/identity`, which writes
    `Doorbell.challenge`).
  - "Off disk" reaches the class through the type, which confirms the security engineer's claim. On the server, CONTENT
    travels as `sensitive.Media` or `sensitive.Text`. Only `content-path` packages (`server/ingest`, `server/llm`) may
    reveal those (`tools/lint/sensitive/sensitive.go:37-38`), and `tools/lint/disk` holds exactly those packages off
    disk. A SECRET is revealed in `secret-readers`, which no disk rule covers. The enforcement lasts only while the
    push is still a sensitive value or sits in a content-path package. `server/push` is neither: it writes the
    database, so it cannot join `content-path` as it stands.
  - Redaction differs from the Done when. protoc-gen-go's `String()` prints every field. In Go, the content analyzer
    refuses `String()` and every sink on a message that holds either class. `buf.gen.apps.yaml` generates no Swift
    or Kotlin `Doorbell`, since the apps never decode it.
  - Also for slice 27: `core.v1.WakeRequest.doorbell` (`lifecycle.proto:115`) is IDENTIFIER and unbounded. Its
    comment still says it carries nothing of the push. Once the push rides in it, it holds content.
  - Options, for the security engineer and the chief architect:
    - (a) Keep CONTENT, and fill it in a content-path package.
      - The contracts engineer adds a codegen emission: a generated constructor that builds `WebPush` from
        `shared/sensitive` values. The content analyzer refuses the field's write even in content-path packages
        (`isRefused` judges all of `server`), and generated code is not judged, so the analyzer stays untouched.
      - Slice 26 splits the at-once ring into its own package in `content-path`, with no store import. It takes the
        relay's `sensitive.Media` and `Text`, builds the doorbell through the constructor, and hands it to the
        gateway's send. `MakeRelay` keeps the secret lookup and the content-free fallback outside it.
      - The ruling must name that package as the constructor's only caller. Otherwise the reveal escapes the disk
        rule.
    - (b) SECRET, with `server/push` in `secret-fields`. No tool keeps it off disk on the server. That rests on
      slice 26's test that no table holds the bytes, and in the core on slice 27's test that no file holds it.
    - Recommendation: (a). It costs one codegen emission and a package split in slice 26, and it keeps both
      properties under a tool rather than a test.
  - Checked: `tools/lint/content/content.go`, `tools/lint/sensitive/sensitive.go`, `tools/lint/disk/disk.go`,
    `tools/cmd/sensitivity`, `lint.yml`'s places, and `server/identity/challenges.go:67`, which writes
    `Doorbell.challenge` under `secret-fields`.
- **Slice 1 (V2-327) measured: a refresh Wake's core peaks at 22.8–23.6 MiB of the 24 MiB limit in the test process,
  so the margin is under 1.5 MiB and proves nothing either way.**
  - `core/flows/notify/memory_test.go` runs a linked core in a child process under `/usr/bin/time -l` (macOS prints
    `peak memory footprint`). Ten phone messages arrive while a refresh `Wake` holds its connections. Peaks over
    three runs: linking alone 20.6–22.3 MiB; refresh Wake with no limit 22.8–23.6 MiB; with `GOMEMLIMIT=20MiB`
    21.8–22.3 MiB. The limit saves about 1 MiB, inside the runs' own spread of about 2 MiB.
  - The process is not the extension: it holds the fake WhatsApp, the harness, and a test binary whose protobuf init
    is larger than the app's. It lacks the Swift host and the extension's own frameworks. So nothing is asserted
    against `budget.Phone`: a bound within 0.4 MiB of the measure would flake, and a bound the process cannot
    represent would mislead. G2b on the iPhone (slice 19, V2-341) gives the number the budget rests on.
  - Largest live heap owners after the burst (flat, `inuse_space`, 7–12 MiB live): protobuf descriptor init
    (`filedesc.(*Message).unmarshalFull`, 1.5–2.5 MiB, started by `core/replay`'s package init, which the harness
    imports and the product does not), `runtime.mallocgc` (1.5–3.5 MiB, mostly new threads' structures via
    `runtime.allocm`), and `strs.(*Builder).grow` (1.1–1.6 MiB, the same descriptor init). Two of three are protobuf
    descriptors, so the product's own owners show only once the harness's are out of the picture, which is slice 19's
    on-device profile.
  - Not covered: a doorbell `Wake` (slice 5 reruns the test with one), the windows pass (no server in the core), and a
    notify pass that posts (slice 8).
  - It needed `core/harness/footprint`, a third process runner (proposal 0042).
- **Slice 18a (V2-332): what the extension's `Start` skips beyond the ruling's list** (decided, 2026-12-12).
  - `SweepStaged`: it deletes every staged file no send names, so it would take a file the live app has staged and
    not yet queued.
  - `dropUnownedNetworkFile`: with no account in core.sqlite, it removes the network file, so it would remove the file
    a link in progress in the app is writing.
  - `TakeLeftoverToken`: over a missing core.sqlite it deletes the keychain's session token, and the extension
    makes no windows that could sign it out.
  - So "takes and changes nothing of the app's" is the rule, as RFC §5.6 now says.
  - The bridge uses bridgev2's own `Bridge.Background`, the switch `RunOnce` sets. Beyond the disappearing-message
    loop and `PostStart`, it also skips the split-portal migration and unknown-room cleanup, both the app's to run.
    The core skips its own `RunBackfillQueue` and `RunHistory` too.
  - No setup report loop exists yet (`Setup` is unimplemented), so `first-run`'s builder adds it on the app's side
    only.
  - The extension's core makes no memory windows, so `LoadSync` answers `ErrNoServer` there. A later slice that needs
    our server in the extension (none does today) must make the client without the windows.
  - Open for slice 19: in background mode a chat the extension's bridge creates gets no forward backfill
    (`bridgev2/portal.go:5770`). Once its room exists, the app's core never runs that first backfill, so a chat first
    met in the extension shows only what arrived. The backfill queue may catch up later. Slice 19 should check this on
    the device and say whether the extension must not create chats.
  - Open for slice 19: in background mode WhatsApp's connector fills no LID cache, and `migrateToLIDDMs` fails
    unless the app has already run it (`mautrix-whatsapp/pkg/connector/connector.go:150`, `lidmigrate.go:171`). The
    app always starts first, so the KV flag is set, but a WhatsApp upgrade that adds a migration would fail the
    extension's `Start` until the app has run.
  - Decided (review, 2026-12-12): an extension `Start` over a directory with no core.sqlite fails, creating nothing.
    Had it created the file, the app's next `Start` would have read it as an existing install and kept the leftover
    session token.
  - To card before slice 19 (review's proposal; the ticket said not to change `Wake`): in the extension's core a
    doorbell `Wake` still calls `releaseOutbox`, and a refresh still calls `wakeProvedOutboxes`. Once the account is
    Connected and not parked, the outbox lets its waiting sends go (`core/bridge/outbox.go#isLetGo`), so the
    extension would dispatch the app's sends, against "the extension never sends". An app cold start during that
    dispatch would then reconcile a send still in flight. Fix: in the extension's core, `Wake` holds the outbox and
    never releases it, with a test that a doorbell `Wake` leaves a waiting send pending.
  - The apps' generated enums are closed (codegen allows `optional` only on a message), so both apps name
    `ProcessKind.APP` at Start. "Unset reads as the app" holds only on the wire and for Go callers. Slice 19's
    extension passes `.extension`.

## Slices

Each slice opens this file first.
- No recipe yet covers an app's push entry, an extension or a server gateway (V3-07). Where a slice names none, the RFC
  section it cites is the recipe, as AGENTS.md says.
- Tests follow `add-test`, and core services follow `add-core-service`.
- Schema commits land first, in their own commit, and the contracts engineer reviews them.
- Carded in build order (2026-12-06): 3, 1, 2, 6, 7, 10, 18a, 4, 11, 9, 5, 8, 12, 17, 18b, 20, 19, 21; 16 is carded
  blocked. V2-26 and V2-116 are dropped: these slices hold them.
- Carded in build order (2026-12-08), after the owner's and the chief architect's rulings:
  - 25 (V2-492), 23 (V2-493), 26 (V2-498), 15 (V2-499);
  - 24a, 24b and 24c (V2-500, V2-501, V2-502);
  - 27 (V2-503), 22's iOS half (V2-504), 23's iOS half (V2-506).
  None is dropped: no old ticket held these slices.
- Not carded:
  - 13 and 14, which wait on the Firebase Owner line; 22's Android half rides slice 13;
  - 28, which waits on slice 19's numbers.

1. **Measure a refresh Wake's memory against the extension's limit** (V2-327; V2-26 (a), part). core-engineer, Sonnet.
   - Read:
     - RFC §5.8's "Memory";
     - `core/harness/budget/budget.go`;
     - `core/flows/linking/linking_test.go`, for driving a linked core against `core/harness/phone`. That harness is
       test-only (it imports `testing`), so this slice is a test, not a command.
   - Files: `core/flows/notify/memory_test.go`. A parent test re-runs its own test binary, filtered to one child test,
     under `/usr/bin/time -l` with `GOMEMLIMIT=20MiB`. The child links a core to the fake phone, queues 10 messages,
     sends a refresh `Wake` and exits.
   - First check that this macOS prints "peak memory footprint". If it does not, stop and say so here.
   - A doorbell `Wake` needs slice 5. Slice 5's done condition reruns this test with one.
   - Done:
     - The commit body gives the peak footprint with and without `GOMEMLIMIT`, against `budget.Phone` (24 MiB), and
       the three largest heap owners from a heap profile.
     - Over the limit, add a line under What is wrong naming them.
     - `mise run check`.
   - Must not change: `Wake`, `core.New`'s options, or `budget.MeasureHeap`'s callers. No test hook in product code.
2. **Ring silent doorbells at normal priority on FCM** (V2-328). server-engineer, Sonnet.
   - Files:
     - `server/push/gateways.go`;
     - `server/push/fcm/fcm.go`: `Send` takes the doorbell and picks `HIGH` when `bell.Login != ""`, else `NORMAL`;
     - `fcm_test.go`.
   - Done: L4 tests against the FCM stub show a linked-account doorbell at `HIGH`, and a server change and a challenge
     at `NORMAL`. `mise run check`.
   - Must not change: the payload's one key, the collapse keys, or the error mapping.
3. **Schema: `SetPushToken`, a Wake's kind and optional deadline, and `KeepLinkedAccounts`** (V2-326; V2-116's schema
   commit, `background-catch-up` slice 1, slice 11's schema). contracts-engineer, Sonnet.
   - Files:
     - `schema/core/v1/push.proto`: `PushService.SetPushToken(gateway, token)`, with the token as
       `SENSITIVITY_IDENTIFIER`. The gateway is `api.v1.PushGateway`, imported from `schema/api/v1/device.proto`; no
       core proto imports `api/v1` yet. If codegen cannot emit an imported enum to Swift and Kotlin, stop and write
       why here. Never copy the enum.
     - `schema/core/v1/lifecycle.proto`: `optional` on `WakeRequest.deadline`, commented "a doorbell or refresh Wake
       without one ends by core/lifecycle's wakeBound; a long Wake runs until a Background ends it" (batch 4 item 8).
       A Wake's kind: a doorbell (with its payload), a refresh or a long run, none with a payload but the doorbell's.
       The shape, an enum or a oneof, is the contracts engineer's (batch 2); unset reads as today.
     - `core/lifecycle/lifecycle.go`: reads an absent deadline and an unset kind as today, so no behaviour changes.
     - `schema/api/v1/device.proto`: `DeviceService.KeepLinkedAccounts(references)`, deleting this device's
       endpoints for any reference not listed; drop the "never the key "data"" clause from `Doorbell`'s comment.
     - RFC §7.9's `DeviceService` row gains `KeepLinkedAccounts` (ruled), in the same commit.
     - Run `mise run gen`. Where the build needs a new method served, it answers unimplemented until its slice, as
       `core/core.go` serves `Suggestion`: the core's `PushService` until slice 4, the server's `KeepLinkedAccounts`
       until slice 11.
   - Done: `mise run check:gen` and `mise run check` pass. The generated Swift has `deadline: Date?` and the kind on
     `WakeRequest`, and Kotlin likewise; the existing lifecycle tests pass unchanged.
   - Must not change: the wire of any existing field, the `Doorbell` message, `BackgroundRequest`, or any behaviour.
4. **The core proves its token and gives each account a reference** (V2-333; V2-116, server half). core-engineer,
   Opus: the endpoint is SECRET. Needs slice 3.
   - Read: proposal 0027, and `server/identity/devices.go#SetPushRegistration`'s contract.
   - Files:
     - `core/store/NNNN_account_push.sql`: `account.push_reference` and `account.push_token_digest`, typed by sqlc;
     - `core/push`, by `add-core-service`: `SetPushToken`, and the ensure's server half, which writes the digest
       once the server half succeeds; slice 5 moves that write after the network half;
     - `core/sync`: the client's `SetPushRegistration`;
     - `core/lifecycle`: `Wake` echoes a challenge doorbell in any state and connects nothing;
     - `core/flows/notify/register_test.go`, against the server harness the other flows use.
   - Done:
     - A flow test sets one token twice: one challenge, one proof, one endpoint per account.
     - A challenge doorbell in the foreground proves the token.
     - The core logs no endpoint, token or reference (a `logtest` assertion).
     - `mise run check`.
   - Must not change: `doorbell.Decode`'s `{}`.
5. **The network half, and doorbells that find their account** (V2-336; V2-116, rest). core-engineer, Opus. Needs
   slices 1, 4 and 11.
   - Read: `client.go:172` `RegisterPushNotifications`, and slice 4's ensure.
   - Files:
     - `core/push`: the ensure's network half, triggered by `SetPushToken`, by the proof, and by a login turning
       CONNECTED in the foreground;
     - `core/core.go`: hands the lifecycle `findPushAccount`, built from `push_reference`;
     - `core/push`: after the ensure has registered every live account, `KeepLinkedAccounts` with the references of
       every `account` row from the ensure's one read, never from what is connected (ruled); a refusal at the cap is
       kept on the account for the cap's Owner line, and the ensure goes on;
     - `core/harness/phone`: answers and records WhatsApp's push-config IQ;
     - `register_test.go`.
   - Done:
     - The fake phone receives one endpoint per token and account.
     - A doorbell for that reference runs that account's `ConnectBackground` alone; one for another reference runs
       nothing.
     - After an unlink, the next ensure's `KeepLinkedAccounts` omits the account, and a core whose account is not yet
       connected still lists it.
     - Slice 1's test, rerun with a doorbell, records its number.
     - `mise run check`.
   - Must not change: §5.6's rule that a doorbell runs one account.
6. **Schema: the notify pass's host calls and the preview switch** (V2-329). contracts-engineer, risk high (the
   first CONTENT field on a host call; the security engineer reviews). After slice 3, so the two regenerate in turn.
   - Files:
     - `schema/core/v1/host.proto`:
       - `PostNotifications(repeated ChatNotification)`, where each carries `chat_key`, `title`, `group`, `muted`, and
         `lines` of `id`, `sender`, `text` (`SENSITIVITY_CONTENT`) and `sent_at`;
       - `RemoveNotifications(repeated chat_key)`.
     - `schema/core/v1/notify.proto`: `NotificationService.SetPreviews(bool)` and `ObserveNotificationSettings`.
     - Run `mise run gen`.
   - Done: gen and check pass, and the content analyzer accepts CONTENT only on the host's request.
   - Must not change: the existing host calls.
7. **Due rows: the live path marks what may notify** (V2-330). core-engineer, Opus.
   - Files:
     - `core/store/NNNN_notify_due.sql`: `notify_due(id, chat_id, message_rowid, reaction_rowid, claimed_at)` and
       `notify_setting(previews)`, with sqlc queries to claim, delete and clear a chat;
     - `core/bridge/intent.go`: write rows in `SendMessage`'s arrival transaction only, never `from_me`, only for the
       message kind (calls and events write none), and reactions only on one's own message;
     - the write that moves a chat's read position (today `intent.MarkRead`, `intent.go:129`) deletes the chat's rows
       up to it.
   - Done: L1 tests show:
     - a live message writes a row;
     - a `BatchSend` writes none;
     - one's own message writes none;
     - a reaction to one's own message writes one;
     - a read deletes them.

     `mise run check`.
   - Must not change: the read model's rows and `startArrivalWrite`'s contract.
8. **The notify pass** (V2-337; `core/notify`). core-engineer, Opus. Needs slices 6 and 7.
   - Read: Design 4; v1's `notify.go` for the bounds and the preview line.
   - Files:
     - `core/notify`: claim, build, post, delete, `claimFor`, the service, and `RemoveNotifications` on a read;
     - `core/lifecycle`: run the pass in `Wake` after the sync and before `uploadWindows`, and live after each commit
       that wrote due rows while any account is connected, in any lifecycle state;
     - `core/flows/notify/notify_test.go`.
   - Done: flow tests against the fake phone show:
     - a message posts once across a live pass and a `Wake`;
     - a pass killed between post and delete re-posts under the same id;
     - a muted chat posts with `muted`;
     - a read on the phone calls `RemoveNotifications`;
     - previews off posts each line's `sender_name` and no `text` (owner, 2026-12-07);
     - a message stored while a refresh `Wake` holds the connections posts before that `Wake` ends.

     The commit body records whether any message arrived by forward backfill in the fake's offline case.
     `mise run check`.
   - Must not change: the windows pass, which still runs after.
9. **Wake answers clean: the quiesce gate and `wakeBound`** (V2-335; V2-26 (a), rest). core-engineer, Opus. Needs
   slice 3.
   - Read: RFC §5.6's "No lock at suspension", the chief architect's batch 4, item 8, and `background-catch-up`'s
     ruling on a Wake's kind (one `wakeBound` for doorbell and refresh Wakes; a long Wake has none).
   - Files:
     - one gate in the core's SQLite connector over `core.sqlite` and `networks/*.sqlite`, held from `Background`'s
       quiesce to the next `Foreground` or `Wake`; it covers every Wake kind, `background-catch-up`'s too;
     - `wakeBound` in `core/lifecycle/lifecycle.go`, below the extension's documented ~30 s, with that why;
     - tests for both.
   - Done:
     - Once `Background` or `Wake` answers, a second process's `PRAGMA wal_checkpoint(TRUNCATE)` with `busy_timeout` 0
       gets busy=0 on every file in the data directory.
     - A synctest shows a doorbell `Wake` and a refresh `Wake` with no deadline each ending by `wakeBound`.
     - A test shows a `Background` sent while a doorbell `Wake` runs never ends it.
     - `mise run check`.
   - Must not change: `Foreground` ending a running `Wake`, or the turn.
10. **A linked account's doorbell rings at once** (V2-331). server-engineer, Sonnet (ruled).
    - Files:
      - `server/push/push.go#Ring` (`push.go:40-72`): a linked account's ring folds only into a doorbell not yet
        claimed, else is due now; server changes keep `Pace`;
      - a control migration dropping `push_linked_accounts.rung_at`;
      - `server/store/control/queries.sql`: `ReadLinkedAccountRungAt` and `SetLinkedAccountRungAt` go;
      - `push_test.go`;
      - RFC §7.8's "at most one doorbell per 10 s for each linked account" becomes the fold, and proposal 0019 gains a
        line that its item 2 is superseded, in the same commit.
    - Done: L4 tests show:
      - two pushes 3 s apart, after the first doorbell was sent, give two doorbells with no wait;
      - two pushes before the first is claimed give one;
      - server changes stay paced.

      `mise run check`.
    - Must not change: the relay reading nothing, or server-change pacing.
11. **The server keeps only the endpoints a device lists** (V2-334). server-engineer, Sonnet (ruled). Needs slice 3,
    whose schema commit carries the call; slice 5's ensure calls it.
    - Files:
      - `server/identity/devices.go`: `KeepLinkedAccounts`, on the calling device's endpoints only; `linkedMax` at 8,
        a Go constant with its reason in its comment (RFC §8.4); at the cap `SetPushRegistration` refuses a new
        reference instead of evicting;
      - `server/store/control/queries.sql`: the delete; `EvictPushLinkedAccount` goes;
      - the identity tests.
    - Done: a device that keeps two references has the third's endpoint gone, and the relay answers 410 on it; another
      device's endpoints are untouched; an L4 test shows refusal at the cap. `mise run check`.
    - Must not change: the challenge proof, or the relay.
12. **The APNs sender, against a stub** (V4-14, rewritten: all but the live send, which is slice 21).
    server-engineer, Opus: a new boundary and a signing key.
    - Read: RFC §7.7; §8.3's FCM row, the model for an APNs row; Design 2's table.
    - Files:
      - `server/push/apns`:
        - token-based ES256 JWT over HTTP/2;
        - `apns-push-type` alert or background, at priority 10 or 5;
        - no `apns-collapse-id` on alerts;
        - 410 and `BadDeviceToken` mean `ErrGone`.
      - `server/config`: `APNS_KEY`; when it is absent the gateway is off, as FCM's is.
      - `gateways.go`.
      - An `apns` stand-in in `server/harness`.
      - RFC §8.3's row, in the same commit, for the chief architect.
    - Done:
      - L4 tests against the stub show each kind's headers and payload. Alerts carry `mutable-content: 1`, a `loc-key`
        and only the `doorbell` key.
      - Refusals map correctly, and a token that is gone drops its registration.
      - The commit body cites Apple's page for the collapse-id and offline-storage rules.
      - `mise run check`.
    - Must not change: FCM's path, or the payload's one key.
13. **Android: a doorbell wakes the core and notifies** (V2-26 (b); V4-07, first half). android-engineer, Sonnet.
    Not carded: it waits on the Firebase Owner line. A doorbell `Wake` names the doorbell kind (slice 3).
    - Needs: `app-lifecycle` slices 4 and 6, `sign-in` and `linking` on Android, slices 5, 8 and 23a (V2-493) here,
      `sending`'s V2-185 and V2-193 and `whatsapp-fidelity`'s V2-424 for Reply, and the Firebase Owner line.
    - Files, all in `android/app`:
      - Firebase Messaging, from the version catalog.
      - A `FirebaseMessagingService`. Its `onMessageReceived` starts a `shortService` foreground service with the data
        map in memory. The service sends `Wake` with the map as JSON and no deadline. If the start is refused,
        expedited work sends `Wake` with no doorbell.
      - `onNewToken`, and each launch, call `SetPushToken`.
      - The host's `PostNotifications` and `RemoveNotifications`: one MessagingStyle notification per chat, tagged by
        chat key, on a "Messages" channel at high importance. A `muted` chat is not posted.
      - Notices (slice 23): one notification each, tagged by its key, in the app's words for its kind; the tap opens
        its `Route`. V2-506 is the iOS twin.
      - Reply (slice 22's Android half): a `RemoteInput` action whose handler calls `ChatService.Send`, as V2-504
        does on iOS.
      - Tests in `app/src/test`.
    - Done:
      - An L1 test shows the doorbell never enters WorkManager's `Data` or any file.
      - On the emulator against staging-v3, a message to the linked account notifies with the app stopped.
      - `mise run check`.
    - Must not change: the lifecycle adaptor's ordering rules, or the manifest's backup rules.
14. **Android: in-app behaviour, the permission, and tap to open** (V4-07, second half). android-engineer, Sonnet.
    Needs slice 13 and `conversation`'s route (V2-202). Not carded: slice 13 is not.
    - Files:
      - The notifier drops the chat on screen.
      - `POST_NOTIFICATIONS` status and request, for `first-run`'s Get a Nudge: use the check if `first-run`'s
        slice 10 (V2-477) or `settings-and-devices`' slice 7 (V2-373) built it, else build it in `android/app` for them.
      - The tap's `PendingIntent` opens `Route.conversation(chat_key)`.
      - An L1 test of the built `Notification`'s style and lines. The system draws a notification, so no board can.
    - Done: NO-3's three behaviours hold on the emulator. `mise run check`.
    - Must not change: the notify pass, since the app decides presentation only.
15. **CN-5's reminder while the network reports the primary phone unseen** (V2-499). core-engineer, Sonnet. Needs
    slice 8 (V2-337), slice 23 (V2-493) and `whatsapp-fidelity`'s V2-264.
    - Files: a producer in `core/notify` that syncs the "phone unseen" notices: one per account whose reason is
      `PHONE_OFFLINE` (V2-264), keyed by the account, with the network's and account's names, opening `Route.chats`
      until Settings has a route. It runs in the app kind at each `Wake`, at each `Foreground`, and after each commit
      that changes an account's reason. A flow test drives the fake phone's last-seen.
    - Done: one notice at the first state and none again on repeats; removed once the phone is seen. `mise run check`.
    - Must not change: V2-264's reason and mapping; the bridge-state rows. No network's error code in `core/notify`.
16. **Android's Outcome on the Pixel, with a real account** (V4-07, rewritten and blocked until 13 and 14 are carded;
    V2-26's done condition). android-engineer, with the device-lab engineer.
    - Run the Outcome's Android lines with the test number.
    - The commit body records:
      - the median and worst time from send to notification, against WhatsApp's on the same phone;
      - pushes received against messages sent, which is track N's count of what WhatsApp redelivers or delays with no
        `pn` answered.
    - Done: every Android line holds, or each miss is a line under What is wrong.
17. **iOS: the App Group, and an extension target showing a generic line** (V2-338; V2-26 (c)). ios-engineer,
    Sonnet, risk high (a keychain access group and the data directory's move are custody; the security engineer
    reviews).
    - Needs: `app-lifecycle` slice 1 (V3-01), and slice 9: the data directory stays in the app's own container until
      this slice moves it once, behind the quiesce gate (`app-lifecycle`'s design, ruled).
    - Files:
      - `ios/project.yml`:
        - an `appex` target, `NotificationService`, under `ios/Extensions/`, with `Extensions` added to
          `ios/.swiftlint.yml`;
        - the App Group `group.computer.telephone.messenger.v3` on both targets;
        - a keychain access group shared with the extension.
      - `ios/Packages/Platform`'s `DataDirectory`: move the data directory into the App Group container once, before
        `Start` (`app-lifecycle`'s What is wrong).
      - The extension sets a generic localized line and calls back.
    - Done:
      - `mise run build:ios` builds both targets.
      - A Swift test shows the move is idempotent.
      - The commit body records whether `xcrun simctl push` with `mutable-content` runs the extension on this Xcode,
        and whether a free Personal Team can sign the App Group (V1-23's device).
      - `mise run check`.
    - Must not change: the app's `Start` order, or the keychain item's accessibility.
18. **The core's extension mode and the connection lock** (ruled; Design 3). Two tickets, by what each waits on.
    - **18a. `Start` names its process, and only the app's recovers sends** (V2-332). core-engineer, Opus. It lands
      before slice 19, the first second process to open core.sqlite; `sending`'s slice 23 builds on it. After slice 3
      and `sign-in`'s V2-218, which also changes `StartRequest`.
      - Files:
        - `schema/core/v1/lifecycle.proto`: the process kind on `StartRequest` (app, extension), as a schema commit
          first, reviewed by the contracts engineer;
        - `core/store/store.go`: `reconcileOutbox` leaves `store.Open` (`store.go:88`). The function that settles one
          interrupted send (`sending`'s slice 6, V2-183: `settleInterruptedSends` and its one-row
          `SettleInterruptedOutboxSend` in `core/store/outbox.go`) stays in `core/store`, since the per-chat workers
          `core/bridge/bridge.go#Stop` waits for also settle through it (`sending`'s hand-off, 2026-12-11);
        - `core/lifecycle`: the app kind's `Start` runs it, before any network can answer; the extension kind's runs no
          recovery, no backfill queue, no disappearing-message loop, no `PostStart`, no windows pass and no setup
          report loop;
        - RFC §5.6's NSE row (dropping "plan and queue windows") and §5.6's "becomes unknown" placement, in the same
          commit;
        - tests.
      - Done: an extension-kind `Start` on a data directory where a send is claimed leaves it claimed; an app-kind
        `Start` marks it as today; an extension-kind `Start` starts none of the loops above. `mise run check`.
      - Must not change: what recovery does (`sending`'s), where one interrupted send settles (`core/store`, which
        `Stop` calls), the app's `Start` effect, or the Matrix side's `Start`, which never recovers.
    - **18b. One connection lock, and the app sees the extension's writes** (V2-339). core-engineer, Opus. Needs 18a,
      slices 8 and 9, and `linking`'s slice 6 (V2-176), which builds the bridge-restart method this reuses without the
      removal.
      - Files:
        - the `flock` on a file in the data directory (in the App Group from slice 17), with its generation number;
        - `core/lifecycle`: every connect takes it, `Foreground`'s and a refresh's or long Wake's; it goes only once
          the process's connections are closed: `Background` and an extension's doorbell `Wake` drop it before they
          answer; an end-signal `Background` ends a running grace at once, and in the extension kind its doorbell
          `Wake`; an extension `Wake` only tries for it, and without it connects nothing, waits up to a few seconds
          for due rows and posts them; a writing extension moves the generation;
        - the app's `Foreground`, finding the generation moved, restarts the bridge (V2-176's method) and wakes every
          observer through one `core/store` method. The restart adds no wait or step for sends of its own:
          `core/bridge/bridge.go#Stop` waits for the per-chat hand-overs after `br.Stop()` returns, a handed-over
          send with no status is settled as recovery settles a kill, and the restarted bridge's wake hands over the
          rest (`sending`'s hand-off, 2026-12-11);
        - RFC §5.8 items 2–3, in the same commit;
        - tests using two processes.
      - Done:
        - An extension `Wake` with the lock held elsewhere connects nothing and posts due rows.
        - The lock is never free while the process holding it has a connection open.
        - An end-signal `Background` sent during a grace disconnects and frees the lock at once; in the extension kind
          it ends a doorbell `Wake` the same way.
        - An app `Foreground` after an extension write shows that write through an observer, and no service keeps the
          old bridge.
        - `mise run check`.
      - Must not change: `Wake`'s one-account rule, or a second restart method beside V2-176's.
19. **iOS: the core in the extension** (V2-341). ios-engineer, Opus. Needs slices 5, 12, 17 and 18b, and
    `linking`'s iOS link screens (V3-03) for a linked core on the Simulator.
    - Files: the extension links `Core.xcframework`, starts in extension mode and sends `Wake` with the doorbell kind
      and `userInfo` as JSON. It fills `bestAttemptContent` from `PostNotifications`:
      - `threadIdentifier` is the chat key;
      - a `muted` chat gets `interruptionLevel = .passive` and no sound;
      - a doorbell that finds nothing due gets the generic line, passive and silent (the empty-doorbell Owner line,
        ruled (b));
      - further chats are added as further requests, if an extension may add them. Record whether it may.
      - Its `Wake` frees the connection lock before it answers; in `serviceExtensionTimeWillExpire` it sends an
        end-signal `Background` at once, which ends that `Wake` and frees the lock (Design 3).
      - Before O-6 the doorbell comes from the local server through V4-14's APNs stand-in, which captures what the
        relay rang for the fake phone's push; `xcrun simctl push` delivers it.
    - Done:
      - On the Simulator, a pushed doorbell, with the core linked against the local server, shows sender and preview.
      - A muted chat's notification arrives passive; record what iOS 26 shows.
      - Slice 1's test, rerun with the extension's build flags, is under the limit, or a line under What is wrong says
        what to cut.
      - The commit body says whether WhatsApp pushes to a companion that is connected.
      - `mise run check`.
    - Must not change: `serviceExtensionTimeWillExpire`'s generic line.
20. **iOS app: the token, the challenge, presentation and tap** (V2-340). ios-engineer, Sonnet. Needs slices 4 and 6,
    `app-lifecycle`'s adaptor (V2-196), `sign-in` on iOS (V3-02), and `conversation`'s screen and route (V3-05).
    - Files:
      - `ios/App`'s `AppDelegate` adaptor: `registerForRemoteNotifications`; the token goes to `SetPushToken`, with
        `APNS_SANDBOX` in debug builds; background pushes go to the core as a doorbell `Wake`, through the lifecycle
        adaptor.
      - The adaptor's named expiration handler (V2-196) sends an end-signal `Background` at once, which ends a running
        grace, disconnects and, once slice 18b lands, frees the connection lock (Design 3).
      - `UNUserNotificationCenterDelegate`:
        - `willPresent` hides doorbell alerts, muted chats and the open chat's, and shows other chats' with sound;
        - `didReceive` opens `Route.conversation`.
      - The permission check and request, for `first-run`, in `ios/Packages/Platform`: built here unless `first-run`
        or `settings-and-devices` (V2-373) built it first.
      - `PostNotifications` and `RemoveNotifications` in the app's host.
      - The token's gateway follows the build's `aps-environment`: `APNS_SANDBOX` for development, `APNS` otherwise
        (slice 12's decision).
    - Done:
      - L1 tests cover the presentation rule.
      - On the Simulator, a local notification for another chat shows in the foreground, the open chat's does not, and
        a tap opens the chat.
      - `mise run check`.
    - Must not change: only the lifecycle adaptor makes lifecycle calls.
21. **Pass G2b with the Apple account** (V4-10, rewritten). ios-engineer, with the systems debugger. Needs O-6 and
    slices 12, 19 and 20.
    - Do:
      - the live APNs send, with slice 12's key in staging's secrets;
      - the `aps-environment` entitlement;
      - the extension's memory, and `0xdead10cc`, on the owner's iPhone;
      - the systems debugger proves the four lock release points and that no transaction is open in core.sqlite or a
        network file when either process may be suspended (ruled);
      - the Outcome's iOS lines;
      - no entitlement request: the owner ruled (b) for muted chats and empty doorbells.
    - Done: a message to the test number notifies within seconds with the app suspended, and with it swiped away, and
      no `0xdead10cc` occurs. Otherwise the owner decides NO-1's iOS scope from the numbers.
22. **Reply from a notification** (parity; the owner ruled it reads the chat up to the reply). Sonnet.
    - iOS: V2-504, ios-engineer. Needs slice 20 (V2-340), `sending`'s V2-185 (the outbox flushed in the background)
      and V2-193 (`MarkRead`), and `whatsapp-fidelity`'s V2-424 (f), the steward's check that WhatsApp reads the chat
      on a reply.
    - Android: rides slice 13 (not carded).
    - `UNTextInputNotificationAction` and Android's `RemoteInput` call `ChatService.Send`, with the core started in
      the background. V2-234's send reads the chat up to it, so no new core call is needed. The commit body records
      WhatsApp's notification actions as V2-424 read them.
    - Done: a reply from a notification reaches the chat once, with the app killed beforehand, and the chat reads as
      read. `mise run check`.
    - Must not change: sending is always explicit (C104). A reply is the person's tap and words, never a suggestion
      sent by itself. The extension never sends.
23. **Notices: what is no chat's** (Design 4). Two tickets.
    - **23a. The core** (V2-493). core-engineer, risk high (CONTENT on the host call, and a table the erase takes).
      Needs slice 8 (V2-337) and slice 18a (V2-332), whose process kind keeps the extension from posting notices.
      If codegen cannot emit the imported `routes.v1.Route`, it stops and says so here.
      - Schema commit first, reviewed by the contracts engineer, in `host.proto`. `Notice` holds a key, a
        `routes.v1.Route`, and a kind oneof: a join request, or the primary phone unseen. It rides
        `PostNotificationsRequest`, and is removed by key.
      - `notice_shown(source, key)` in `core/store`, in the phone's erase group.
      - `core/notify`'s sync function for producers (a function value, proposal 0030).
      - The extension kind posts none.
      - Done: a flow test shows a notice posts once across syncs and goes when unwanted; a kill re-posts under the
        same key; `logtest` clean. `mise run check`.
      - Must not change: chats' posting, the due rows, the claim.
    - **23b. iOS** (V2-506). ios-engineer, Sonnet. Needs slice 20 (V2-340) and 23a.
      - One request per notice key, in the app's words per kind.
      - The tap hands the `Route` to the router; a route not yet known opens the chats list.
      - Android's twin is in slice 13.
24. **The cap's refusal on Settings' Chat apps row** (the owner's ruling on the cap). Two tickets.
    - **24a** (V2-500). core-engineer, Sonnet. Needs slice 5 (V2-336) and `linking`'s V2-177.
      - Schema commit first: `SyncStatusRow` says whether this phone gets notifications for the account.
      - Filled from the refusal V2-336 keeps. It clears when a later ensure gets an endpoint. After an unlink that is
        the second ensure, or the first if the stale-slot line is ruled.
      - V2-264 adds a reason to the same message, so whichever lands second regenerates.
    - **24b** (V2-501), on both apps. ios-engineer. Needs 24a and `settings-and-devices`' V2-368 (both apps). The
      row's second line reads "Notifications off: too many accounts on this phone". Snapshot and Roborazzi board; the
      art director's pass.
    - **24c**: merged into 24b (V2-502, dropped 2026-12-09): one session builds both apps.
25. **Schema: the doorbell carries the push** (V2-492). contracts-engineer with the security engineer, risk high.
    - `api.v1.Doorbell` gains the push: the body and the three encryption headers, each bounded.
    - The class is `SENSITIVITY_CONTENT`. If the analyzer refuses it outside a request, stop and say so here.
    - The body's bound has one source, which slice 26 reads.
    - `Doorbell`'s comment is rewritten; `server.v1.Doorbell` gains nothing.
    - Done: gen, check and buf breaking pass; generated types redact the field.
26. **The relay rings the push at once** (V2-498). server-engineer with the security engineer, Opus, risk high.
    Needs 25.
    - `MakeRelay` reads the body and the three headers into `shared/sensitive` types, and rings in the request. It
      writes nothing of them.
    - It falls back to `Ring`'s content-free deferred doorbell on a gateway's typed too-large error or a failed ring.
    - Only content-free rings fold.
    - FCM and APNs each refuse over their own limit.
    - T6's Pending clause goes, written by the security engineer in the branch.
    - Done: L4 tests show:
      - the bytes are byte-equal at the stub, and no table holds them;
      - an oversize push falls back on each gateway;
      - a failed ring falls back;
      - two pushes do not fold;
      - `logtest` is clean.
    - Must not change: the secret lookup, the challenge proof, server-change pacing, the payload's one key.
27. **The core hands the push to its network only** (V2-503). core-engineer, Opus, risk high. Needs 25, slice 5
    (V2-336) and `more-networks`' V2-431.
    - `core/doorbell` returns the reference and the push field alone.
    - `bridge.Network` gains the push function, `{}` with none.
    - WhatsApp's is `{}` until O-24's patch.
    - Meta's is filled by V2-433 and V2-395, or here if they landed first.
    - Done:
      - unit tests of the decode;
      - a flow test that only the named account's function gets the push;
      - WhatsApp still gets `{}`;
      - `logtest` is clean, and no file holds the push.
    - Must not change: one doorbell runs one account; a doorbell with no push runs as today; the apps.
28. **A photo in a notification** (`media-and-chat-info`'s ask). Not carded: waits on slice 19's recorded footprint
    and time, and on `media-and-chat-info`'s slice 43 (its download rule).
    - iOS: the extension fetches one photo under the rule, streamed to disk, only while time is left after the text
      is ready. The host call gains an attachment, and the text posts first if the fetch is late.
    - Android: a re-post under the chat's tag once slice 43's arrival fetch has the file.
    - Cut only if slice 19 leaves headroom under `budget.Phone`. Otherwise this becomes a line under What is wrong.
