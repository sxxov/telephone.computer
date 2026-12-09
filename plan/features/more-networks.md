---
id: more-networks
kind: feature
owner: mautrix-engineer
status: building
---
## Outcome

A person can say: "I tap Instagram, sign in on Instagram's own page inside the app, and my Instagram chats show up in
the same list as my WhatsApp ones, with Instagram's badge. I read, reply, react, edit, unsend and send photos as I do in
Instagram, and what I do here shows in Instagram. Messenger is the same. Later I add another app I use the same way,
on the same screens."

The bar is D6 and C150: the same layer, UI, test tiers and parity bar as WhatsApp, judged against each network's own
app. Nothing in the apps or in the core outside `core/networks` names a network (RFC §5.3, PU-1, CN-3, CN-6).

**Proof.** All of it on O-3's test accounts, never the owner's own (R2), at C130's human pace.
- **Instagram on iOS and Android.** From a fresh install, the test Instagram account links through Instagram's page in
  the app's web view (CN-3). Its chats arrive in the one list, badged, beside the WhatsApp test number's. Every row of
  the Instagram parity checklist (slice 12) is evidenced. Each row is a screen recording beside the same action in
  Instagram's own app on a second device, and the action's effect shows in that app.
- **Messenger on iOS and Android.** The same, with the Messenger checklist, an end-to-end encrypted chat among the
  rows.
- **Background.** With the app in the background, a message to each Meta account notifies on both platforms
  (`notifications`' design), and the time from send to notification is recorded.
- **Unlink.** Unlinking each Meta account leaves nothing of it on the phone (`linking`'s unlink proof, per network
  file).
- **Replays.** Instagram's and Messenger's seed cases pass in the replay suite through the same Matrix side (D6).
- **The next network** links, syncs and sends through the same screens, its replays pass, and the time it took is
  recorded (slice 13).

## Design

As built on main at 72048d826. No v3 code reaches Instagram or Messenger yet. This section says what a second network
meets today, then what upstream offers. The target is under What is wrong and Slices.

**Already network-neutral.**
- **The Matrix side names no network.** `core/bridge/bridge.go:1-9` says so. A `Connector` is one bridge's Matrix side,
  and several share one store (`bridge.go:43-45`). Rows take the network from the bridge that writes them
  (`readNetworkID`, `bridge.go:114`).
- **The rows are keyed by network.**
  - `account` is unique on `(network, login_id)` (`core/store/0002_read_model.sql:22`).
  - `person` is keyed by `(network, id)` (`0002_read_model.sql:78`).
  - A chat names its account (`account_id`), and its room id is its own row id (`core/bridge/ids.go#formatChatRoomID`),
    so two bridges' rooms never collide.
- **Capabilities are upstream's `event.RoomFeatures`,** stored whole on the chat (`0002_read_model.sql:50`,
  `core/bridge/state.go`).
- **Linking is generic.**
  - A flow's key is `<network>/<flow>` (`core/account/link.go#formatFlowKey`).
  - The `Cookies` step carries bridgev2's `LoginCookiesParams` whole (`schema/core/v1/account.proto:184-193`).
  - The core checks the web view's values against the connector's fields (`core/bridge/login.go#ReadLoginCookies`),
    which `TestACanceledLinkSubmitsNoAcceptedCookies` pins.
- **Lint is ready.**
  - The networks analyzer already knows `instagram`, `messenger`, `facebook` and `meta`
    (`tools/lint/networks/networks.go:30`).
  - The upstream analyzer confines every `go.mau.fi/mautrix-` module to `core/networks`
    (`tools/lint/upstream/upstream.go:35`).
  - The licence row names mautrix-meta (`tools/lint/licence/licence.go:31`).
- **Background sync is generic.**
  - A doorbell hands the connector `{}` (`core/doorbell/doorbell.go:16-23`).
  - `Wake` runs any client's `BackgroundSyncingNetworkAPI` (`core/lifecycle/lifecycle.go#runBackgroundSync`).
- **A fake network exists.** `core/harness/network.Connector` is a bridgev2 connector under any id. `core/flows/chats`
  already builds the core over it (`chats_test.go:109`).
- **The recipe exists.** `add-network` takes the WhatsApp package as its reference, and its step 9 names the one gap
  below.

**Where one network is fixed.**
- **`core.New` takes one network** (`core/core.go:47`). `core/api/api.go:60` passes `whatsapp.New()`.
- **The lifecycle holds one network** (`core/lifecycle/lifecycle.go:65-77`): one `network`, `bridge`, `matrix` and
  `probe`, used 21 times.
  - `Start` opens one bridge (`:146-152`).
  - `ListNetworkNames` answers one name (`:190-196`).
  - A failed probe resets that one bridge (`:303`), and so does `NetworkChanged` (`:498`).
- **Every service loads "the" bridge.** No call says which network:
  - `account`: `account.go:20`, `link.go:39`, `:58`;
  - `chat`: `chat.go:27`, `send.go:63`;
  - `message`: `message.go:20`, `reaction.go:31`, `:59`;
  - `contact`: `contact.go:32`, `:88`.
- **The C130 door is per bridge, and goes.** `Connector.turn` (`bridge.go:51`) gates one bridge's sends through
  `runInTurn` and `sendGap` (`outbox.go`). `sending`'s C130 ruling (2026-12-08) deletes all three in its slice 6
  (V2-183): a chat's order is its own goroutine's over bridgev2's per-portal lock, and nothing orders sends across
  chats or networks. No slice here adds a door.
- **The recorder is WhatsApp's.**
  - `core/replay`'s package doc says so (`replay.go:1`), and nearly every file in it imports whatsmeow.
  - It walks whatsmeow's types (`whatsAppTypes`, `:913`) and knows WhatsApp's JID servers and hosts (`:743`, `:800`).
  - lint.yml's `network-specific` place lists `core/replay`, so the upstream and networks analyzers let it.
  - The tap analyzer knows only mautrix-whatsapp's hook (`add-network` step 8).
  - Ruled 2026-12-08: it moves to WhatsApp's package (slice 15), before Meta's recordings (slice 9).
- **libsignal's logger** is routed from inside the WhatsApp package (`core/networks/whatsapp/libsignal`).
- **`FetchMedia`, as ruled, takes the file kind only.** `media-and-chat-info`'s ruling (c): it refuses bridgev2's other
  `GetMediaResponse` kinds "until a network that answers them is added".

**Upstream: mautrix-meta v0.2611.0.** I read it from the Go module proxy on 2026-12-06. Where I read only v0.2609.0
(the module cache), the line says so.
- **Two connectors, so two bridges and two files.**
  - `pkg/connector` is Messenger: NetworkID `facebook`, display name "Facebook Messenger" (`connector.go:69-72`).
  - `pkg/igconnector` is Instagram: NetworkID `instagram` (`connector.go:65-68`).
- **Its go.mod matches ours.** It requires whatsmeow `v0.0.0-20261116172437-19d61352436f`, mautrix-go v0.33.0 and
  libsignal v0.2.3, exactly as `core/go.mod` has them.
  - Messenger's end-to-end encrypted chats run through whatsmeow (`pkg/connector/handlewhatsapp.go`). Our five whatsmeow
    patches and libsignal's logger apply to Messenger too.
- **Login flows.**
  - Messenger has four: facebook.com cookies, messenger.com cookies, and the Messenger iOS and Android password flows
    (`connector/login.go:107-108`).
  - Instagram has three: Native Android password, Cookies, and Native Web password (`igconnector/login.go:63-64`).
    Native Android is new since v0.2609.0, and upstream lists it first.
  - Each cookies step is local until it is submitted:
    - Instagram: `instagram.com/accounts/login/`, required and optional cookie fields, and a "signed in" URL pattern
      (`igconnector/login.go:92-107`).
    - Messenger: `facebook.com` or `messenger.com?no_redirect=true`, a user agent, and required fields
      (`connector/login.go:141-163`).
- **Messenger may ask one more step.** After the cookies it can ask for the 6-digit "secure storage PIN", which
  restores encrypted history (`connector/login_history.go:27-47`). It asks only with `e2ee_backfill` on, which
  defaults to off (`example-config.yaml:39-41`). The step is a generic `UserInput` with one optional password field.
  - Upstream's `Cancel` is a no-op in both cookie logins, and neither uses attachments or `image_url`.
- **Push and background sync.** Both clients implement `PushableNetworkAPI` and `BackgroundSyncingNetworkAPI`
  (`connector/push.go:40-41`, `igconnector/push.go:43-45`). With `{}` as `RawData`, the decrypt fails and is logged,
  then the client connects and waits for events (`connector/push.go#ConnectBackground`, read at v0.2609.0).
- **Direct media** answers `GetMediaResponseData` on both (`igconnector/directmedia.go:138`,
  `connector/directmedia.go:94`), and `GetMediaResponseFile` on Messenger too (`:114`).
- **Chat-level handlers.**
  - Instagram implements `HandleMute` and `HandleRoomTag` (`igconnector/handlematrix.go:502`, `:522`).
  - Messenger implements read receipts, typing and delete chat, and no mute, tag or marked-unread handler (read at
    v0.2609.0).
- **Config defaults.**
  - Messenger: `thread_backfill.batch_count` -1 (every thread), and `cache_connection_state` false.
  - Instagram: `thread_backfill.batch_count` 0, and `cache_connection_state` true.
  - Both: a full reconnect at most hourly (`min_full_reconnect_interval_seconds` 3600, read at v0.2609.0).
- **Liveness.** I found no exported round trip in messagix or instameow. A grep for ping and keepalive finds only the
  DGW socket's private 10 s ping loop (`messagix/dgw/socket.go:466-473`).
- **Recording.** No recorder hook. Each connector sets the protocol client's one event handler itself
  (`connector/client.go:187`, `igconnector/login.go:221`).
- **messagix logs through zerolog's global logger.** It imports `github.com/rs/zerolog/log` as `badGlobalLog` in
  `messagix/lightspeed/decode.go`, `table/table.go` and `table/wrappedmessage.go` (read at v0.2609.0). `decode.go:47`
  and `:71` write `block_data` and `step_data`, which can hold message content. Nothing in `core` routes that logger,
  so its lines go to stderr with their text. Both networks run on messagix, and Messenger's `connector/chatinfo.go`
  uses the global logger too. whatsmeow, mautrix-whatsapp and mautrix-go use none, so WhatsApp does not leak today.
- **Split portals.** Each connector reads bridgev2's `SplitPortals` when it makes a portal key (`igconnector/ids.go`
  and `connector/ids.go` at v0.2609.0, mautrix-whatsapp's `connector/id.go` at v0.2611.0); slice 14 proves the
  effect. With it on, bridgev2 requires every portal key to name its receiving login (`portal.go:228`).
  `core/bridge/build.go#BuildConfig` leaves it off.

**v1 (frozen) ran both networks** on mautrix-meta v0.2609.0 (`packages/client/messenger/modules/connector-runtime/go/
mobile/platform_policy.go:94-108`). Its tests are the repo's only Meta knowledge earned on a device:
- a bloks panic in the password login (`bloks_nil_test.go:10`);
- Instagram refuses a photo's caption where Messenger takes one (`send_meta_test.go:546`);
- a push pass waits for the connection, then for the store to settle (`meta_push_test.go:290`);
- the reviewed cookie list (`meta_login_test.go:77`).

**The server is network-neutral.**
- A grep of `server/` and `shared/` (non-test Go) for network names finds only comments: WhatsApp as an example in
  `shared/canon/canon.go:13`, `:32` (Messenger named beside it), `shared/window/window.go:88` and
  `server/llm/audio.go:14`.
- Transcription picks the file by MIME type: Ogg, WAV, MP3 or M4A (`server/llm/audio.go:16-23`). Which type Meta's
  voice notes carry is unread. Slice 12's voice-note row checks that one becomes a memory.

**The apps draw no network yet.**
- `InboxRow` and `ChatRow` carry `network_name` (`schema/core/v1/inbox.proto:146`, `chat.proto:69`). No Swift or
  Kotlin outside generated code reads it. The badge is `chat-list` slice 17, and the logo is its slice 26.
- No v3 link screen exists, cookies or otherwise. `linking` slice 15 copies v1's kept `MetaLoginCookies.swift` and
  `MetaLoginCookies.kt`.

## What is wrong

1. **The core runs one network.** Five services, the lifecycle and `core.New` say "the bridge" (Design). V2-09's notes
   already ask for the change: "the core's one bridge becomes a list of bridge-and-probe pairs, and a reset is per
   network". It is the one change every later slice needs.
   - Redesign, in two slices:
     - Slice 1: services find a chat's network in the store and ask the lifecycle for that network's Matrix side.
     - Slice 2: the lifecycle holds the networks in a list.
   - Deletes:
     - the single `network`, `bridge`, `matrix` and `probe` fields;
     - the nil-network special case, since a build with no network passes none;
     - `add-network` step 9's warning.
   - Over the ~300-line rule, and it changes the lifecycle reads that proposal 0030 set. So it is the chief architect's
     line below, accepted on 2026-12-07: slice 1 is V2-431 and slice 2 is V2-432.
2. **V2-09's one `core/networks/meta` package is the wrong shape.**
   - Upstream ships two connectors under two network ids, so the core runs two bridges over two files
     (`networks/instagram.sqlite`, `networks/facebook.sqlite`).
   - Decision: two packages, `core/networks/instagram` and `core/networks/messenger`, as `add-network` lays out one
     package per network.
   - Shared code waits for the rule of two. The first case is libsignal's logger, which slice 6 promotes to
     `core/networks/libsignal`.
3. **V2-09 puts the canaries first, and they are blocked three ways.**
   - O-3, the test accounts, has been open since 2026-11-02.
   - V2-107, the one recorder, is todo.
   - mautrix-meta has no hook for a tap (Design), and `core/replay` walks only whatsmeow's types.
   - What V2-09 is for ("so nothing becomes WhatsApp-shaped") can be proven now over `core/harness/network` (slices 1 to
     4). Decision: those come first, and the recordings come last in the core work (slice 9).
   - The owner ruled G2a (b): it waits for Meta's recordings. So V2-09 is rewritten as slice 9 and keeps its G2a gate,
     and V2-25 keeps waiting on it.
4. **`core/replay` is WhatsApp's recorder under a network-free name.** Meta's recordings need their own type walk, id
   recognisers and tap. Growing `core/replay` with a second network's types makes it two networks' package. The chief
   architect's line below asked for the split before slice 9, and it was accepted on 2026-12-08: slice 15.
5. **Upstream offers password logins, and CN-3 is the provider's page only.**
   - The password flows carry the user's Meta password through our code (a T1 surface).
   - They drive Meta's bloks login, where v1 met a panic (`bloks_nil_test.go:10`).
   - Upstream now lists Instagram's Native Android password flow first, so `linking`'s rule ("one row per network,
     which starts that network's first flow") would start it.
   - Decision: each package offers one cookies flow in our own words, as the WhatsApp package offers only the pairing
     code (`core/networks/whatsapp/whatsapp.go#GetLoginFlows`).
   - Deletes: five upstream flows from what the core lists.
   - Messenger's flow is facebook.com, upstream's first. messenger.com stays unoffered unless slice 6 finds facebook.com
     failing in a phone's web view.
6. **Upstream calls Messenger "Facebook Messenger".** product.md says "Messenger" throughout. The network's name
   reaches the apps only from its connector (`ListNetworkNames`), so the package's wrapper answers "Messenger" from
   `GetName`. The NetworkID stays `facebook`, so the file and the rows keep upstream's id.
7. **Messenger ties our WhatsApp stack to mautrix-meta.**
   - One whatsmeow, one mautrix-go and one libsignal serve both connectors. Every bump of one is a bump of both, and
     each whatsmeow patch now also changes Messenger's encrypted chats.
   - Today the versions match exactly, so adding mautrix-meta costs no bump.
   - Decision: from slice 5 on, `whatsapp-fidelity` slice 21 and every later bump move mautrix-meta in the same
     change, and they run Meta's replays once those exist. That file's slice 21 gets a line at my next return to it.
8. **Meta offers no liveness round trip.**
   - `bridge.Probe` promises "a round trip to its network" (`core/bridge/bridge.go:393-396`).
   - A probe that fails on a live connection makes `Foreground` reset the bridge. For Messenger that is a full
     reconnect, which is what Meta answers with a checkpoint (v1's `platform_policy.go:32-35`).
   - Meanwhile slices 5 and 6 probe the client's connected state alone. A half-open socket then passes until Meta's
     own keepalive notices it.
   - Slice 8 adds the round trip as a carried patch with its upstream pull request, as whatsmeow's patch 0001 did for
     WhatsApp.
9. **Chat actions the network cannot carry would be offered.**
   - RoomFeatures has no flag for pin, archive, mute or mark-unread (`maunium.net/go/mautrix/event/capabilities.go`).
     Messenger implements none of their handlers, and Instagram has mute and tags.
   - Decision: the core offers each of these only when the account's client implements bridgev2's handler interface for
     it. This is `media-and-chat-info`'s rule ("an action whose handler the connector lacks is never shown"), applied in
     the capability map that `sending` slice 11 owns (mine too). Slice 4.
   - `sending` slice 11 (V2-181) built that map in `core/store` (`BuildChatCapabilities`, on its branch while V2-181 is
     blocked on `send`), reading the chat's stored RoomFeatures. `core/store` never sees a live client. So the Matrix
     side records the account's three handler answers on its `account` row when the login reports connected
     (`SendBridgeStatus`), and the map reads them through `ListChatBar`'s join. Pin and archive both come from
     `TagHandlingNetworkAPI`, since the core bridges only the favourite and low-priority tags (`OnlyBridgeTags`).
   - WhatsApp's client implements all three (`HandleMute`, `HandleRoomTag`, `HandleMarkedUnread` in mautrix-whatsapp
     v0.2611.0's `connector/handlematrix.go:640`, `:655`, `:692`), so WhatsApp's chats keep all four actions and
     `chat-list`'s WhatsApp proof is unchanged.
   - For `chat-list`: `InboxRow` carries no capabilities, so the list's own menu cannot read these flags yet. Whether
     `InboxRow` gains `ChatCapabilities` or the four flags, and whether a command refuses when its flag is false, is
     `chat-list`'s call; slice 4 reads them through the inbox query too once that row has them.
   - It answers `chat-list`'s `MuteDuration` line:
     - no upstream capability carries a network's mute spans, so the enum stays;
     - mute is offered only where the client handles it;
     - spans become a list only if slice 12's checklist shows Instagram's menu differs from WhatsApp's.
10. **Meta's media would be refused.** `FetchMedia` takes the file kind only, and Meta answers data. Slice 7 adds the
    data kind, streamed into the same cache file, as the ruling's (c) foresaw.
11. **Reactions on a multi-part message are unproven.**
    - `whatsapp-fidelity` decided that a reaction belongs to its message, drawn on its first part. `sending` left
      reaction rows without a part id. Both handed the multi-part case here, for Meta's albums.
    - The fake network can send a two-part message today, so the proof does not wait for an account. Slice 3.
12. **`linking`'s hand-offs.**
    - `CanCancel`, user-input attachments and `image_url` stay out of the schema. Neither Meta cookie login uses them
      (Design).
    - `linking` slice 15, the cookies step on both apps, is scheduled by this file. It is carded (V2-400 on iOS,
      V2-401 on Android) and must merge before slice 10 here (V6-03 needs both).
    - `linking` asks which account a shared chat row belongs to when two of the user's accounts on one network are in
      the same group (its unlink's open line). Decision: each account's own row. bridgev2's `SplitPortals` gives every
      portal its receiving login, so a shared group is one portal, one room and one `chat` row per account, which is
      what `0002_read_model.sql` already says a chat is ("a chat, as one account sees it"), and unlinking one account
      cascades only its own rows. CN-6 needs it for WhatsApp as much as for Meta.
    - `linking`'s owner showed that `SplitPortals` alone unshares every group's canonical id: `CreateRoom` writes
      `shared` from `key.Receiver == ""`, which the setting makes always false. The chief architect ruled option 1 on
      2026-12-07 (under `linking`'s line): the shared bit becomes a per-network fact on `bridge.Network`, with a drift
      test per package against the connector's key with the setting off; `CreateRoom`'s no-receiver branch through
      `CapState.Source` and canon's "would share nothing" go. Slice 14 (V2-430) carries it, no longer needs V2-110,
      and merges before V5-01 (`ErrCannotDisableSplitPortals` makes the switch one-way). V2-110 now needs V2-430 and
      writes no shared-chat code; the unlink case is its test.
13. **C130 on Meta is unmeasured.**
    - Messenger's `cache_connection_state` false may make every process start a full sign-in. A phone app starts many
      times a day.
    - Messenger's `batch_count` -1 pages through every thread at link. v1 set both networks to 0, and then older
      threads appeared only when they got a message (`platform_policy.go:16-21`).
    - CN-5 says upstream's defaults with reviewed overrides only, and RFC §5.3 says "the default is what the network
      sends".
    - Decision: upstream's defaults stand until slice 11 measures full reconnects a day and checkpoint signs on the test
      accounts. An override then lands with its number in the config golden's reason.
14. **D6 holds Meta out of the release build.**
    - `core/api/api.go` lists WhatsApp alone until V5-01 ships WhatsApp v1. Meanwhile Meta runs in core tests, flows and
      the dev client.
    - A build flag to show Meta only in dev builds would be a second build shape, for the few weeks until cutover. I
      chose not to add it.
    - Cost: Meta's device work (slices 10 to 12) waits on V5-01, as V6-01's `needs` already says.
15. **Background sync with `{}` is unmeasured** (`notifications`' ask). Slice 11 records each Meta account's
    `ConnectBackground` time and whether the pushed message arrived, on both platforms. Those numbers go to
    `notifications`' owner for the relay question. `notifications`' proposed `linkedMax` of 8 covers WhatsApp,
    Instagram and Messenger with a second account on each (CN-6), six; no fourth network comes before slice 13.
16. **`bridge.Network`'s per-network fields.** Each Meta package fills them in its own slice, or in the slice that adds
    the field if that lands later:
    - `AppURL` (`linking` slice 8). The candidates are `instagram://` and `fb-messenger://`, which nobody has read or
      tested. Each must be proven on both platforms, as `whatsapp://app` must.
    - The embedded logo (`chat-list` slice 26).
    - The chat link (`media-and-chat-info`). The candidates come from the cookies steps' own URL patterns:
      - Instagram: `https://www.instagram.com/direct/t/<thread>/`;
      - Messenger: `https://www.facebook.com/messages/t/<thread>/`, or `/messages/e2ee/t/<thread>/` for an encrypted
        chat.
      - The slice that fills them proves each one opens the chat.
    - The shared fact (slice 14, V2-430): which conversations every member shares. V2-430 fills WhatsApp's, and
      Instagram's if V2-395 has landed (else V2-395 fills it); V2-433 fills Messenger's. Each has its drift test.
    - The doorbell's push function (`notifications`' L38 ruling, 2026-12-08): it turns the doorbell's relayed push into
      the connector's `RawData`, `{}` when there is none. `notifications`' core slice adds the field, with WhatsApp's
      `{}`, after slice 1 (V2-431), since nothing can call it before `api.v1.Doorbell` carries the push; Meta's gives
      mautrix-meta's `pushcrypto.WebPushData`, filled by V2-433 (and Instagram's beside it) if the field exists by
      then, else by that core slice. WhatsApp's real one waits on O-24's capture.
17. **V6-01 is a batch ticket.** "Parity checklists, push, polish the cookie login, D9" is four things:
    - push is `notifications`' generic design, measured in slice 11;
    - the cookie login is `linking` slice 15;
    - D9 is the owner's, before external distribution, and blocks nothing here;
    - what remains is the checklists and their evidence, so V6-01 is rewritten as slice 12.
18. **messagix's lines would keep their text.** It logs raw protocol payloads through zerolog's process-wide logger
    (Design), which nothing in the core routes: a C21 leak to stderr, and so to device logs, the moment Instagram or
    Messenger runs.
    - Decision: the first Meta package routes zerolog's global logger to the bridge's (`bridge.WrapLog`, which drops
      every message and field) from its wrapper's `Init`, in a leaf beside it, as `add-network` step 6 and
      `core/networks/whatsapp/libsignal` do. Slice 5, which is therefore high risk (custody); slice 6 promotes the leaf
      by the rule of two.
19. **Tickets this file absorbs** (2026-12-08). V2-09 is rewritten as slice 9, Meta's recordings, which is what it
    always meant and what G2a waits on (the owner's ruling); slices 1 and 2 are new tickets (V2-431, V2-432), and slice 15 is V2-520. V6-01 is
    rewritten as slice 12 and V6-02 as slice 13. No other open ticket holds Meta work, so nothing is dropped.
20. **Slice 14's leftovers** (mautrix-engineer, 2026-12-09, V2-430).
    - The drift route each network's fact can copy: build the bridge with `SplitPortals` off and have the network's
      fake send one event per kind of conversation id that the connector keys through its own key function (for
      WhatsApp, a `w:gp2` notification from that JID, which `handleWAGroupInfoChange` keys for any server). Then read
      the stored key back through bridgev2's `FindPortalReceiver`. Instagram's (V2-395) and Messenger's (V2-433)
      packages need a fake event their connector keys by `ids.go`; neither has a fake server yet, so each slice finds
      its own route or writes here why there is none.
    - The canonical-id test sits in `core/bridge` (`intent_test.go`), not in `core/flows`. No core function computes
      a canonical id yet, and the core API carries neither the chat's `shared` bit nor its portal id. Once memories'
      or suggestions' chat registration computes it in the core, the test should move to a flow through that
      function.
    - `core/store/0005_chat_shared.sql`'s comment still says the shared bit comes from the portal's missing
      receiver. The ticket barred touching that migration. A migration's comment cannot change without changing its
      file, so the stale sentence stays unless the store owner rules otherwise.
    - The flow test (two accounts, one group) passes with or without this change: the fake network picks keys that
      carry receivers either way. What it guards is the split once `SplitPortals` is on. The red tests were the
      canonical id and the shared bit.

- Chief architect: the core runs several networks (V2-09's note; RFC §5.3's "through the same Matrix side"), and I propose: `core.New(host, transport, networks ...*bridge.Network)`; the lifecycle keeps them in the order given, each with its bridge, Matrix side and probe, keyed by its connector's NetworkID; `LoadBridge` and `LoadMatrix` take a network id, and `ListNetworkNames` answers every network; a failed probe resets only its own bridge, and `NetworkChanged` resets every bridge; `findPushAccount` and connect or disconnect run across all networks; chat and message services find a chat's network in the store (one query, `chat` to `account.network`), and `account` and `contact` take it from the flow key or the account key (`shared/canon.FormatAccountKey`, as `contact.go#findAccount` already builds); `LinkFlows` lists every network's flows in order; the C130 door stays per bridge, so per network, as Beeper's separate bridges pace. Deletes: the single `network`, `bridge`, `matrix` and `probe` fields and the nil-network case. About 400 lines over slices 1 and 2; I build them and the core engineer reviews. Please rule before slice 1.
  Ruled (chief architect, 2026-12-07): accepted. A bridgev2 `Bridge` takes one connector, RFC §5.3 already runs Instagram and Messenger through the same Matrix side, and §5.4 keeps a file per network, so a list of networks, each with its own bridge, Matrix side and probe, is the framework as designed; one core per network would duplicate the store and the turn. It keeps proposal 0030's direction (the lifecycle owns what it opens, services take function values, `LoadBridge` and `LoadMatrix` now with a network id) and deletes the nil-network case. RFC §5.3's "the same Matrix side" gains "one per network's bridge" in slice 1's commit. `linking`'s line on shared groups is ruled too (option 1): slice 14 no longer needs V2-110 and carries the shared-bit fact on `bridge.Network`; it and slice 1 both edit `bridge.Network`, and whichever lands second rebases.
  Superseded in part (chief architect, 2026-12-08): "the C130 door stays per bridge" no longer holds. `sending`'s C130 ruling deletes the door (`runInTurn`, `turn`, `sendGap`), so slice 1 keeps no door per bridge or otherwise; a chat's order is its own goroutine's over bridgev2's per-portal lock. Slice 1 also adds `bridge.Network`'s push function when Meta joins (`notifications`' L38 ruling).
  Answered (mautrix-engineer, 2026-12-08): carded as V2-431 (slice 1) and V2-432 (slice 2), with the RFC §5.3 words in V2-431's commit. Neither adds or moves a door; V2-432 says a bridge keeps today's door only until V2-183 deletes it. The push function: slice 1 adds no field, because nothing can call it until `api.v1.Doorbell` carries the push, and `notifications`' ruling gives that function to its own core slice, "with or after slice 1". So `notifications`' core slice adds the field with WhatsApp's `{}`, and Meta's packages fill theirs when they join (V2-433, or that slice if it lands later; What is wrong 16). If you meant slice 1 to add the field itself, that is about ten lines in V2-431; say so.
- Chief architect: `core/replay` should stay network-free, with each network's recording knowledge in its package. Today it holds WhatsApp's type list, JID and host recognisers and history-blob handling (`replay.go:743`, `:800`, `:913`) beside the network-free machinery (keyed mapping, digit permutation, stamps, review). I propose: a network package hands the scrubber its type list and id recognisers from a file only the `recorder` build and tests compile; `core/replay` keeps the machinery; the tap analyzer learns each connector's hook in the change that adds it (`add-network` step 8). Meta has no hook (Design), so its tap needs a carried patch that adds one, with an upstream pull request. The security engineer reviews the scrubber split (T8) and the test architect the suite. Please rule before slice 9; nothing earlier depends on it.
  Ruled (chief architect, 2026-12-08): accepted. Checked: `core/replay/replay.go` imports whatsmeow and holds WhatsApp's type list, id recognisers and history-blob handling, against RFC §5.3's rule that protocol clients are imported only inside `networks/`, and D6's "nothing WhatsApp-shaped". §9.2 already puts each network's tap in its package, so the scrubber's knowledge of that network joins it. `core/replay` keeps the machinery (keyed mapping, digit permutation, stamps, review, the recording format) and names no network; each network package hands it its type list and recognisers from a file only the `recorder` build and tests compile. WhatsApp's move is its own slice, before slice 9, and changes no committed recording or golden, which are its test. The security engineer stamps the split (T8) and the test architect the suite. RFC §9.2's scrubber gains the sentence now. Meta's tap still needs the upstream hook, carried as a local patch (L10).
  Answered (mautrix-engineer, 2026-12-08; carded 2026-12-09): WhatsApp's move is slice 15, V2-520. Slice 9 is V2-09, which now needs V2-520 and is todo.

- Owner: which network comes after Instagram and Messenger (V6-02)? (a) Telegram [recommended]: mautrix-telegram v0.2611.0 is on our mautrix-go v0.33.0 with a Go protocol library (gotd), but it needs our own Telegram API id and hash (its example config's `api_id` and `api_hash`), an account task for you, and how it links is unread; (b) Signal: mautrix-signal links Rust's libsignal-ffi through cgo (`pkg/libsignalgo/libsignal-ffi.h`), so both apps would build and ship a Rust library, which widens V2-113's question on C in the apps; (c) Google Messages: pure Go on mautrix-go v0.33.0, but it is the Android messages app, so likely nothing to link for an iPhone user (unverified). Undo: free until slice 13 starts.
  Ruled (owner, 2026-12-07): (a), Telegram; it needs our own Telegram API id and hash, an account task for the owner, later.
  Taken (2026-12-08): V6-02 is rewritten as slice 13 for Telegram. It needs V2-432, V5-01 and O-25, the owner step for the API id and hash.
- Owner: Messenger's end-to-end encrypted history. (a) Off, upstream's default: a linked Messenger account shows its encrypted chats only from the link on; (b) on [recommended for C150]: after signing in, the app asks for Messenger's 6-digit secure-storage PIN, as Messenger's own app does on a new device, restores that history, and writes the messages sent here to Meta's encrypted backup, as Messenger does. The PIN is a secret link input, in memory only (RFC §5.3). Undo: one config value. Meanwhile slice 6 ships (a).
  Ruled (owner, 2026-12-07): (b), restore it: ask for Messenger's 6-digit PIN after sign-in.
  Taken (2026-12-08): slice 6 (V2-433) turns `e2ee_backfill` on, and the PIN is a password field of the generic `UserInput` step, held in memory only. Slice 10 (V6-03) proves the history arrives on both apps.
- Owner: a second account per Meta network for the proofs. O-3 asks one Instagram and one Facebook account, and a parity row needs someone on the other side (whether Instagram and Messenger still chat across apps is unchecked). (a) A second test account on each network [recommended; an account task, and Meta may checkpoint new accounts]; (b) your own Instagram and Messenger as the other side, in owner walkthroughs only (R2). Undo: none needed. Slice 12 waits on this answer.
  Ruled (owner, 2026-12-07): (a), a second test account on each Meta network (an account setup for the owner, on top of O-3's).
  Taken (2026-12-08): O-3 now asks for both pairs, and slice 12 (V6-01) needs O-3.
- Owner: G2a and D6's "replay canaries run from Phase 2", while V2-09 is in V2-25's `needs` and its recordings wait on O-3, V2-107 and a recorder hook upstream lacks. (a) G2a takes slices 1 to 4 as V2-09's part, the core proven with two networks over the fake, and Meta's recordings follow as slice 9 [recommended; the gate keeps moving]; (b) G2a waits for Meta's recordings. Undo: (a) to (b) re-adds one `needs` line.
  Ruled (owner, 2026-12-07): (b), G2a waits for Meta's replay recordings (O-3, V2-107, the upstream hook). Not the recommended split (a).
  Taken (2026-12-08): V2-09, gate G2a, is slice 9. It needs O-3, V2-107, V2-433 and slice 15 (V2-520).

## Slices

What no slice changes:
- frozen `packages/`;
- the in-memory-only rule for link steps and values;
- RFC §5.3's rules: no `DangerousInternals`, no SQL on upstream tables, no transport interception, and protocol clients
  only in `core/networks`;
- CN-5: human pace, no automatic relink.

A schema change is its own first commit, through `mise run gen`. A new upstream defect gets a replay case where one can
be recorded (a fake-network test until then), the fix, the upstream pull-request text and a carried patch; publishing
waits on O-2.

Carded, in build order (2026-12-08):
- Start now: slice 3 (V2-394), slice 5 (V2-395), slice 14 (V2-430), slice 1 (V2-431).
- Then, by their needs:
  - slice 2 (V2-432, after V2-431);
  - slice 6 (V2-433, after V2-432, V2-395 and V2-430);
  - slice 8 (V2-434, after V2-395 and V2-433);
  - slice 7 (V2-435, after `media-and-chat-info`'s V2-300);
  - slice 4 (V2-396, after `sending`'s V2-181);
  - slice 15 (V2-520, carded 2026-12-09; needs nothing, ranked just ahead of V2-09);
  - slice 9 (V2-09, gate G2a, after O-3, V2-107, V2-433 and V2-520);
  - slice 10 (V6-03, after V5-01, `linking`'s V2-400 and V2-401, and V2-433);
  - slice 11 (V6-04, after V6-03);
  - slice 12 (V6-01, after V6-03, V6-04 and O-3);
  - slice 13 (V6-02, after V2-432, V5-01 and O-25).

Not carded yet: none. Slice 15, refused at the 2026-12-08 return by the session's permissions, is V2-520 (carded
2026-12-09, ranked just ahead of V2-09).

1. **Services reach a chat's own network.** V2-431, risk high. mautrix-engineer, Opus. Needs nothing.
   - The lifecycle still holds one network after this slice. Only the calls change shape, so main stays coherent.
   - Recipes: `add-core-service` for the service edits, then `add-test`.
   - Files:
     - `core/store/queries.sql` and its sqlc output: the chat's network beside its id, by `chat.account_id` to
       `account.network`;
     - `core/store/chat.go`: `FindChatID`'s callers get the network too;
     - `core/lifecycle/lifecycle.go`:
       - `LoadBridge(network)` and `LoadMatrix(network)`, which answer the bridge whose NetworkID matches, else the
         existing `ErrNotStarted`;
       - `ListNetworkIDs()`, the networks in the order the core runs them (one today);
     - `core/chat/chat.go` and `send.go`;
     - `core/message/message.go` and `reaction.go`;
     - `core/account/account.go` and `link.go`:
       - `LinkFlows` lists each id from `ListNetworkIDs` in order;
       - `StartLink` takes the network from the flow key's part before `/` (`formatFlowKey`) and loads that bridge;
     - `core/contact/contact.go`: `findAccount` takes the network from the account key and loads that bridge. Read
       `shared/canon`'s `FormatAccountKey` first. If no reader of the key exists, add one beside it in a preparatory
       commit.
     - `core/core.go`;
     - the services' tests;
     - RFC §5.3: "the same Matrix side" gains "one per network's bridge" (the ruling).
   - Done when:
     - every existing flow passes unchanged;
     - a new test shows that a chat, flow key or account key naming a network the core does not run answers
       `ErrNotStarted` (or `errNoFlow` for a flow), never another network's bridge.
   - Must not change: the core API schema, `core/bridge`, or the Wake and turn rules. It adds no send door and no
     push function (What is wrong 16).
2. **The core runs a list of networks.** V2-432, risk high. mautrix-engineer, Opus. Needs slice 1.
   - Recipes: `add-network` step 9, then `add-test`.
   - Files:
     - `core/core.go`: `New(host, transport, networks ...*bridge.Network)`. Existing call sites compile unchanged, and
       none passes nil any more.
     - `core/lifecycle/lifecycle.go`: a list in the order given. `Start` opens each, and one that fails stops those
       opened and closes the store. `Close` stops each. `Foreground` resets only the bridge whose probe failed.
       `NetworkChanged` resets each. Connect, disconnect and `findPushAccount` span all. `ListNetworkIDs` and
       `ListNetworkNames` answer every network.
     - `.claude/skills/add-network/SKILL.md`: step 9 drops its warning.
     - A new `core/flows/networks/networks_test.go`.
   - Done when the flow test, over two `harness/network.Connector`s ("one", "two") with the WhatsApp config, shows:
     - both networks' flows listed in order;
     - a link on each makes an account under its own network;
     - the inbox naming both;
     - a send in each chat reaching only its own connector;
     - a failed probe resetting only its own bridge (count `Reset` calls);
     - `NetworkChanged` resetting both;
     - `Close` stopping both.
   - Must not change: `core/api/api.go`'s network list (WhatsApp alone, D6) or the network file path
     `networks/<id>.sqlite`. It adds no door across networks; a bridge's own door stays as it is until `sending`'s
     V2-183 deletes it.
3. **A reaction, quote, edit or delete on a multi-part message lands on the message.** V2-394. mautrix-engineer,
   Sonnet. Needs nothing: it runs over one fake network, so it can start now.
   - Recipe: `add-test` first, a failing flow test.
   - Files:
     - `core/flows/chats/multipart_test.go`, over the `harness/network.Connector` that `chats_test.go:109` already
       builds. The fake network sends a two-part message, then a reaction to its second part, a reply quoting it, an
       edit and a delete, each queued on the account as `openChat` queues its resync;
     - a target-part event helper in `core/harness/network`, only if a second test needs it;
     - the Matrix side (`core/bridge/intent.go`, `write.go`) or core/store's reads, only where the test fails.
   - Done when:
     - the reaction shows once, on the message's first part, by `whatsapp-fidelity`'s first-part rule;
     - a quote naming the second part draws it, and one naming no part draws the first (`message.reply_to_part`);
     - the edit changes the part it names and no other;
     - the history ring counts the message once;
     - the delete removes both parts and the reaction.
   - Must not change: WhatsApp's single-part behaviour or the `reaction` table's key.
4. **Chat actions follow what the account's client handles.** V2-396. mautrix-engineer, Sonnet. Needs `sending` slice
   11 (V2-181), which must merge first.
   - Recipe: `add-test`; the schema and the migration by `AGENTS.md`'s "Where truth lives".
   - Which handler gives which flag: `pin` and `archive` from `bridgev2.TagHandlingNetworkAPI` (the favourite and
     low-priority tags, `OnlyBridgeTags`); `mute` from `MuteHandlingNetworkAPI`; `mark_unread` from
     `MarkedUnreadHandlingNetworkAPI`.
   - Files:
     - First commit, alone: `schema/core/v1/chat.proto` (`ChatCapabilities` gains `pin`, `archive`, `mute`,
       `mark_unread`), through `mise run gen`.
     - A `core/store` migration: `account` gains one column per handler, default 0; a query sets them, and
       `ListChatBar` reads them through its join (What is wrong 9: the store never sees a live client).
     - `core/bridge/bridge.go#Connector.SendBridgeStatus`: on a connected login, it records its cached client's three
       answers in the same write as the account's state. They persist while the account is offline.
     - `core/store/capabilities.go#BuildChatCapabilities` takes them beside the features and sets the four flags.
     - An L1 test in `core/store/chat_test.go`, and a flow test in `core/flows/chats/` with two accounts on the fake
       network, one client with the interfaces and one without.
   - Done when the client without the interfaces gets all four flags false, the one with them gets all four true,
     both read through `ObserveChat`, and the flags survive a disconnect.
   - Must not change: anything read from RoomFeatures, `send` (sending's open gap), chat-list's commands, or the apps.
     `chat-list` draws by the flags in its own slices (What is wrong 9 has its line).
5. **`core/networks/instagram`.** V2-395, risk high. mautrix-engineer, Opus (custody: messagix's logs, What is wrong
   18). Needs nothing: its test runs a core over this one network.
   - Recipe: `add-network`, every step except the recorder tap (slice 9) and step 9's second half (`core.New` still
     takes one network).
   - Files:
     - `core/go.mod`: `go.mau.fi/mautrix-meta v0.2611.0`, with no other version moving. Stop if `go mod tidy` moves
       whatsmeow, mautrix-go or libsignal.
     - `core/networks/instagram/instagram.go`: `New`, and a wrapper over `igconnector.IGConnector` whose
       `GetLoginFlows` returns only `igconnector.FlowIDInstagramCookies` (names read at v0.2609.0), named "Instagram". Its detail is the owner's approved Meta consent line ("Read your
       messages, on this phone"). Upstream's password flows are not offered (What is wrong 5). Its `Init` routes
       zerolog's global logger to the bridge's through a leaf package beside it (step 6).
     - `config/config.go` with its golden diff: upstream's example unchanged except what `bridge.BuildConfig` needs
       (What is wrong 13).
     - `probe.go`: the connected state alone, failing at once when there is no client, with a comment that slice 8
       adds the round trip.
     - `tools/lint/packages.txt`. Step 7 adds nothing: the upstream analyzer already confines the mautrix-meta module,
       messagix and instameow with it.
     - Tests in the package, as `core/networks/whatsapp/whatsapp_test.go` builds a bridge, since a network named in a
       test outside `core/networks` is `add-network`'s anti-pattern.
     - Re-read `igconnector/login.go` and every user of `github.com/rs/zerolog/log` in mautrix-meta at the pinned
       version first, and stop under What is wrong if the cookies step differs from Design.
   - Done when:
     - the config golden passes;
     - `instagram.New()` lists exactly one flow, the cookies flow;
     - starting it yields a `Cookies` step whose URL, fields and URL pattern match upstream's, with nothing sent to
       the network;
     - the wrapper refuses a password flow's id;
     - a line logged through zerolog's global logger after `Init` reaches the bridge's log with no message or field.
   - Must not change: `core/api/api.go`, or anything outside the new package beyond go.mod, go.sum and packages.txt.
6. **`core/networks/messenger`, with libsignal shared.** V2-433, risk high (custody: two process-wide log routes move,
   and the PIN is a secret link input). mautrix-engineer, Sonnet. Needs slices 2, 5 and 14.
   - Recipe: `add-network`.
   - First commit, the rule of two: move `core/networks/whatsapp/libsignal` to `core/networks/libsignal`. WhatsApp's
     wrapper calls it from its new path, and its test moves with it. In the same commit, slice 5's zerolog leaf moves
     out of `core/networks/instagram` to a shared leaf in `core/networks`, which both Meta wrappers call.
   - Files:
     - `core/networks/messenger/messenger.go`: the wrapper's `GetName` answers "Messenger" (NetworkID `facebook`);
       `GetLoginFlows` returns only `FlowIDFacebookCookies`; `Init` routes libsignal's logger, as WhatsApp's does,
       and zerolog's global logger, as Instagram's does.
     - `config/` with its golden: `e2ee_backfill` on (the owner's 2026-12-07 ruling). The PIN reaches the app as the
       generic `UserInput` step's password field, in memory only.
     - `probe.go`, as slice 5's.
     - `tools/lint/packages.txt`.
     - The shared fact (slice 14), and the push function if `notifications`' core slice has added it (What is wrong
       16).
   - Done when:
     - the config golden passes;
     - a core over WhatsApp's fake, `instagram.New()` and `messenger.New()` starts all three and lists one flow each;
     - Messenger's `StartLink` yields a `Cookies` step on facebook.com;
     - a line through zerolog's global logger reaches the bridge's log with no message or field, from the shared leaf;
     - WhatsApp's flows still pass.
   - Must not change: whatsmeow's patches, or the WhatsApp package's behaviour.
7. **`FetchMedia` serves a network's data answer.** V2-435. mautrix-engineer, Sonnet. Needs `media-and-chat-info`
   slice 4 (V2-300).
   - Recipe: `add-test`.
   - Files:
     - `FetchMedia`'s file, as that slice names it, which streams `GetMediaResponseData`'s reader into the same cache
       file the file kind fills;
     - the fake network's `Download`, in its test.
   - Done when the fake answering data is fetched, cached and served like the file kind. A reader that fails halfway
     leaves no cache entry.
   - Must not change: the cache layout, or the refusal of `GetMediaResponseURL` until a network answers it.
8. **A Meta probe that round-trips.** V2-434, risk high. mautrix-engineer, Opus (an upstream patch). Needs slices 5
   and 6.
   - Recipe: `upstream-patch` as RFC §5.3 describes it (no recipe file yet, so the steps are RFC §5.3's four).
   - First, find where messagix's and instameow's MQTT keepalive is sent. Design found only DGW's private ping loop.
   - Files:
     - `third_party/patches/go.mau.fi/mautrix-meta/0001-send-a-keepalive-ping-on-request.patch`, with its pull-request
       text;
     - `third_party/gen/go.mau.fi/mautrix-meta/`, the copy `mise run gen` writes, and `core/go.mod`'s `replace` for it,
       both new with the module's first patch (RFC §5.3, step 4);
     - `core/networks/instagram/probe.go` and `core/networks/messenger/probe.go`.
   - Done when:
     - each probe answers by a ping on a live connection;
     - it fails by its deadline on a dead one, tested over a socket stand-in in the package's test;
     - the patch applies through `mise run gen`.
   - Must not change: the `bridge.Probe` contract.
9. **Meta's seed cases.** V2-09 (rewritten; gate G2a), risk high. mautrix-engineer, Opus. Needs O-3, V2-107, slice 6
   (V2-433) and slice 15 (V2-520).
   - Recipe: `record-a-replay-case`, as it stands after slice 15.
   - Files:
     - each package's `recorder_tap.go`;
     - a carried patch adding the hook upstream lacks;
     - each package's type list and id recognisers for the scrubber, in files only the `recorder` build and tests
       compile, as slice 15 lays out WhatsApp's;
     - `tools/lint/tap`;
     - `testdata/<case>/` with the security engineer's stamps.
   - Cases, recorded at human pace:
     - a link;
     - a text each way;
     - a photo each way;
     - a reaction;
     - an edit;
     - an unsend;
     - a read;
     - Messenger's encrypted chat.
   - Done when both networks' cases pass in the replay suite through the same Matrix side, and the stamps are current.
   - Must not change: WhatsApp's recordings, goldens and stamps; and C130's pace while recording.
10. **The apps link Instagram and Messenger.** V6-03. mautrix-engineer, Sonnet. Needs V5-01 (D6), `linking` slice 15
    (V2-400, V2-401) and slice 6.
    - Recipe: none fits, and `add-network` ends in the core. RFC §5.3 ("Linking is generic") and `linking`'s proof
      stand in.
    - Files:
      - `core/api/api.go`: `NewCore` passes `whatsapp.New(), instagram.New(), messenger.New()`;
      - each package's `AppURL`, logo and chat link, if those fields exist by then (What is wrong 16).
    - Done when, on the iOS Simulator and an Android emulator:
      - each test account links through its page in the web view, and Messenger's PIN restores its encrypted history;
      - its chats arrive badged in the one list;
      - a text sent from each reaches the network's own app.
      - The art director passes the cookies screens before the owner sees them.
    - Must not change: the apps' screens. Any difference must come through capabilities.
11. **Measure C130 and background sync on Meta.** V6-04. mautrix-engineer, Sonnet. Needs slice 10.
    - No code unless a number demands an override.
    - Recipe: none. RFC §5.6 (background) and C130 stand in.
    - Record on each test account over one day of ordinary use, with the app backgrounded and killed as a person does:
      - full reconnects;
      - checkpoint or login-approval prompts;
      - each doorbell's `ConnectBackground` time, whether the pushed message arrived, and whether it rode the relayed
        push or connected (`notifications`' L38 design).
    - Done when the numbers are in this file. Any override lands in the config golden with its number as the reason.
      `notifications`' owner gets the background numbers.
    - Must not change: C130's pace. Never send in bulk to make a number.
12. **Instagram and Messenger at parity** (V6-01, rewritten). product-steward writes the checklists, chat-ux-engineer
    draws any gap, and mautrix-engineer evidences them. Opus for the evidence run, so risk high. Needs slices 10 and
    11, and O-3 (both test pairs, the owner's accounts ruling).
    - Recipe: none. `docs/product.md`'s CH rows and C150 stand in, with each network's own app as the reference where
      WhatsApp would be.
    - Each checklist is the network's own iOS app, row by row: send, receive, reply, react, edit with its limits, unsend,
      read state, media kinds and captions, mute and its spans, notifications.
    - Done when every row has its recording on both platforms. Each gap has a slice here, or a capability that hides the
      action, with its reason.
    - Must not change: any screen by network name. A difference goes through capabilities, or it is a gap.
13. **The next network: Telegram** (V6-02, rewritten). mautrix-engineer, Sonnet. Needs slice 2, V5-01 (it reaches the
    screens through `core/api/api.go`) and O-25 (the owner's Telegram API id and hash).
    - Recipe: `add-network` alone. Each place where the recipe was not enough is a line here and a recipe change.
    - Done when the network links, syncs and sends on the same screens, its first replay passes, and the hours it took
      are recorded against "a recipe, not a project".
    - Must not change: anything outside `core/networks/<name>`, go.mod and the lint lists. A change elsewhere means the
      recipe or the core missed something, and it gets its own slice first.
14. **A chat two of the user's accounts share is a chat per account, with one canonical id.** V2-430, risk high (it
    decides what an unlink erases). mautrix-engineer, Sonnet. Needs nothing (the 2026-12-07 ruling dropped V2-110);
    must merge before V5-01, while every network file is disposable test data, since the switch is one-way. V2-110
    needs it.
    - Recipe: `add-test`, a failing test first.
    - Files:
      - `core/bridge/build.go#BuildConfig`: `SplitPortals: true`, with its line in the doc comment (What is wrong 12);
        the config goldens follow.
      - `core/bridge/bridge.go#Network`: the per-network shared fact, handed to the Matrix side as `History` is.
      - `core/bridge/intent.go#CreateRoom`: the chat's login is the key's receiver, `shared` is the fact; the
        no-receiver branch through `CapState.Source` goes.
      - `core/networks/whatsapp`: WhatsApp's fact (groups and newsletters), with a drift test against the connector's
        key with the setting off; Instagram's too if V2-395 has landed.
      - `core/harness/network` and `core/bridge/intent_test.go`: keys with receivers, and a fake fact.
      - `shared/canon/canon.go#FormatCanonicalID`'s doc: the fact's source, and no "would share nothing".
      - A flow test in `core/flows/chats/` with two accounts in one group, and a canonical-id test.
    - What the user sees: a group two of their accounts are in shows once per account in the list, each with its
      account's messages and sending as that account, as two separate apps would show it.
    - Done when:
      - the group is two chats, one per account, each listed in the inbox under its own account, each sending through
        its own login;
      - the group's canonical id is the same from both accounts and from another user's (`suggestions`' V2-378 keys
        by it), and a direct chat's is per account;
      - WhatsApp's drift test passes;
      - every existing flow, replay and golden passes. The unlink case is V2-110's test.
    - Must not change: a direct chat's key; the `chat` table's shape; any conversation's canonical id.
15. **WhatsApp's recording knowledge moves to its package, and `core/replay` names no network.** V2-520 (carded
    2026-12-09). Risk high (custody: the scrubber, T8). mautrix-engineer, Opus. Needs nothing. Slice 9 needs it. The chief architect accepted it on
    2026-12-08 (the second line).
    - Recipe: none for the move. RFC §9.2, as amended on 2026-12-08, and `record-a-replay-case` stand in. Its test is
      that nothing recorded changes.
    - Files:
      - `core/replay/*.go`: it keeps the machinery (keyed mapping, digit permutation, stamps, review, the recording
        format) and takes a network's type list, id recognisers and history-blob handling as values a network package
        hands it. Its package doc names no network.
      - `core/networks/whatsapp/`: WhatsApp's type list, JID and host recognisers, and history-blob decode and encode,
        in files only the `recorder` build and tests compile (`//go:build recorder`, as `recorder_tap.go` is, or
        `_test.go`).
      - The replay suite's player and `core/replay/cmd/*`, which take WhatsApp's knowledge from its package.
      - `lint.yml`: `core/replay` leaves the `network-specific` place, so the upstream and networks analyzers refuse
        any protocol client or network name in it from now on.
      - `.claude/skills/record-a-replay-case/SKILL.md` and `add-network` step 8: where a network's scrubber knowledge
        goes.
    - Done when:
      - `core/replay` imports no `go.mau.fi/whatsmeow` or `go.mau.fi/mautrix-` module, and `mise run check` passes
        with it outside the `network-specific` place;
      - every committed recording, golden (`core/replay/testdata/*.golden` among them) and stamp is byte-for-byte
        unchanged, and the replay suite passes;
      - the security engineer has stamped the split (T8), and the test architect has reviewed the suite.
    - Must not change: any recording, golden or stamp; what the scrubber keeps or replaces; the release build (nothing
      of the recorder ships).
