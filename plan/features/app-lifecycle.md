---
id: app-lifecycle
kind: feature
owner: ios-engineer
status: building
---
## Outcome

"I open the app and I'm in my chats. I take a call or switch to another app, come back, and I'm where I was, already
up to date. If the phone killed it, it opens where I was; if I swiped it away, it opens to my chats; and nothing I
sent is lost."

Proof, on the owner's iPhone with the free-provisioned build, and on the Pixel with the test number (D8), one real
WhatsApp account linked on each:
- a cold launch shows Chats with the rows the phone holds on its first frame after the launch screen: no spinner, and
  no colour step between the launch screen and the list (CH-12);
- twenty switches away and back keep the connection, each under 30 s on the iPhone and under 6 s on the Pixel
  (`stopBound` less `deadlineMargin`, slice 5): a message sent from the other phone during the switch shows within
  2 s of return, and no reconnect happens;
- on the Pixel, leaving through two other apps: the core has disconnected before Android freezes the process (the
  freeze read from `dumpsys activity processes`; the disconnect seen from outside the app, which logs nothing, by a
  method slice 8 chooses);
- away two minutes (disconnected), then back: the probe or the connect runs, and what arrived while away shows;
- a one-minute phone call taken mid-chat: back in the same chat, and new messages arrive;
- three kills: a swipe from the app switcher (Recents on the Pixel) with a chat open reopens on Chats; a system kill
  in the background with a chat open (`devicectl` or `adb shell am kill`) reopens that chat, above Chats; and one
  during a send leaves the send sent, failed or unknown, never gone (slices 13 and 14);
- one night locked with the app in the background: no `0xdead10cc` in the device's crash list.

Blocked today by: V1-23 (no install on the owner's iPhone yet), `linking` (no link screens, so no real account in
v3), `chat-list` and `conversation` (V3-04: no iOS list row pushes a chat; neither app's route switch draws the
conversation yet), and V3-09 (no journey harness: `mise run test:ios-l6` runs only the binding's test). Slice 8
collects the proof once those land.

## Design

As built today, by layer, then what this file commits to.

**Core (built, kept).** `core/lifecycle/lifecycle.go` serves the five calls of `schema/core/v1/lifecycle.proto`:
- `Start` opens core.sqlite in the data directory the app names, migrates it and starts the bridge. `store.Open`
  reconciles the outbox before any network can answer, so a send the process died in becomes `unknown`
  (`core/store/store.go:79`, `core/store/outbox.go:23`). That is the whole of "after a kill" in the core today. Two
  rulings move it, both owned elsewhere: from `notifications` slice 18 the reconcile runs in the app kind's `Start`
  only, never in the extension's or the Matrix side's; and once `sending` slice 9 proves a resent id reaches the chat
  once, recovery puts an interrupted send back to waiting and `sending`'s wake re-sends it under its id, once per send.
- `Foreground` connects every account, or, if they are still connected, probes each within `probeDeadline` (3 s) and
  resets every connection if one fails.
- `Background` stops the foreground loops, keeps the connections for `backgroundGrace` (30 s) ending `deadlineMargin`
  (1 s) before the request's deadline, then disconnects. A missing deadline reads as `stopBound` (7 s, V2-207) after
  the call is received. For one that holds the connections, the core asks the host's `ReadBackgroundDeadline` once,
  `deadlineMargin` before that grace would end, and a deadline the host states replaces it (proposal 0058). iOS
  states its time only after the move, so the iPhone keeps the connections for the time iOS grants, capped at 30 s.
  Android states none, so its grace is 6 s, and the connections close before the freezer's 10 s whenever the
  `Background` gets the turn in time (What is wrong, ruled).
- Which accounts are connected is one bool today, `connected`, that only `Foreground` and a refresh set, so an
  account a link connected while it was false is missed: `Background` leaves it connected and the next `Foreground`
  connects a connected client. A pairing code is typed in WhatsApp, so a person's link can complete after the
  `Background`'s grace. Slice 12 (V2-507) makes `connected` the set of open accounts, whoever opened them: a
  completed link reports its account through one function value `core/account` is given (proposal 0030 item 4), and
  the lifecycle, under the turn, adds it, or disconnects it at once if the app is `away` (a `Background` or `Wake`
  has disconnected the rest since the last `Foreground`). Before any `Foreground` it stays connected, as the flows that link with no
  lifecycle call rely on. Slice 10 reads `away`, and `background-catch-up` slice 4's "a `Background` that takes the
  turn while the core is already away" is the same fact.
- `Wake` runs one bounded pass, a doorbell's or a refresh's. Its kind, its optional deadline and `wakeBound` are
  `background-catch-up`'s and `notifications`'.
- `NetworkChanged` records connectivity, and in the foreground resets every connection on each `online` report.
- One call runs at a time (the turn). A `Foreground` ends every `Background` and `Wake` sent before it, counted when
  the app hands the call to `core/api`'s `Call` (`TrackLifecycleCall`), not when its goroutine runs. L1 proves it:
  `core/api/api_test.go#TestABackgroundSentBeforeAForegroundNeverOutlastsIt`,
  `core/lifecycle/lifecycle_test.go#TestEachLifecycleCallDrivesTheAccounts`. No `core/flows/` test drives the
  lifecycle; none is needed until an app adaptor exists to drive it.
- Other owners add to `core/lifecycle`, and I review each: the quiesce gate that lets `Background` and `Wake` answer
  with no SQLite transaction open (`notifications` slice 9); one method, under the turn, that restarts the bridge on a
  live core, shared by `linking` slice 6 (a network's file goes with its last account) and `notifications` (the
  extension's generation), whichever lands second using it; `sign-in` slice 4's `Start` noting a fresh core.sqlite;
  `background-catch-up`'s long Wake and run end signal; `first-run` slice 7's setup report, a second foreground loop
  beside the memory uploads that `Foreground` starts and `Background` stops, so the extension never runs it (that
  file's ruling). `Foreground` waking the outbox and sync is `sending`'s.

**Server.** Nothing. This feature never calls the server; the core's sync does, under `memories`.

**iOS (slices 1, 3 and 9 built).** `ios/App/TelephoneApp.swift` makes `GoCoreTransport` over `DeviceHost` and
`LifecycleAdaptor` (`ios/Packages/Platform`), which sends `Start` in `DataDirectory.prepare`'s directory with
Info.plist's `TelephoneServer`, then every other lifecycle call by the five rules below: the app feeds it `scenePhase`,
`NWPathMonitor`'s paths and `UIApplication`'s background tasks (`ApplicationBackgroundTime`), and the generated
lifecycle client hands each call to the core before it returns. The root shows the launch colour until `Start` answers,
then `RouteStack` (`ios/App/RouteStack.swift`: one `NavigationStack` over `[Route]`, root Chats,
`popOnlyFromTheEdge()`), or the failure screen. The route switch draws `.conversation` as `EmptyView`: `conversation`'s screen exists (V3-05)
but its case is not wired, and no list row pushes it. There is no extension and no
entitlements.

**Android (slice 4 built).** `TelephoneApplication` makes `GoCoreTransport` over `DeviceHost` (secrets sealed under a
Keystore key in `noBackupFilesDir/secrets`) and `CoreStart`, which sends `Start` in `noBackupFilesDir/core` with
`BuildConfig.SERVER_URL`, then `Foreground` on the first ON_START. `MainActivity`'s root is gated on `Start`;
`RouteStack.kt` keeps the Navigation 3 stack in the activity's `ViewModel`, never saved, and draws
`Route.Conversation` as nothing. `ChatsScreen` is still its empty frame. There is no adaptor (slice 6). The manifest
has `allowBackup="false"` and both backup rule files, held by `BackupRulesTest`.

**The design this file commits to.**
- **One core per process, started before anything reads it.** The app makes `GoCoreTransport` and the clients in
  `App.init` / `Application.onCreate` and sends `Start` at once. The root view shows the launch surface (the launch
  screen's colour, nothing else) until `Start` answers, then Chats with the core. A failed `Start` shows one static
  screen naming the failure, no retry: it means the data directory is unusable. No screen is given the core before
  `Start` answers, since every query fails `ErrNotStarted` before then and `InboxModel` never retries
  (`InboxList.swift:24`). `sign-in` (its slices 7 and 9) adds the session decision after `Start`: the root's states
  are one type it extends, and the root reads `ObserveSession` once `Start` has answered.
- **Two generated types, one transport.** Screens get `CoreAPI`; only the adaptor gets the lifecycle service's own
  generated protocol (Kotlin interface), with its client and fake, named apart in `tools/internal/scope` beside
  `HostService` (slice 7, the chief architect's ruling). A screen cannot compile a lifecycle call, so RFC §5.6's
  "screens never start or stop machinery" needs no review rule.
- **The data directory is the app's own until the extension exists.** iOS: `Application Support/core`, created with
  `completeUntilFirstUserAuthentication`, excluded from backup, every step on every launch: v1's
  `packages/client/messenger/modules/connector-runtime/ios/LocalDatabaseDirectory.swift`, moved as RFC §6.6 keeps it.
  Android: `noBackupFilesDir/core`. `notifications` slice 17 moves it once into the App Group, behind its slice 9's
  quiesce gate, before `Start` (the chief architect's two-process ruling, which supersedes V3-01's old App Group line).
  The app therefore runs on a device with no dependency on V2-26 or on the App Group entitlement.
- **The host.** iOS keychain items are `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` in the app's default access
  group; `ReadSecret` fails, never answers Missing, on `errSecInteractionNotAllowed` (host.proto's rule). `TimeZone`
  is `TimeZone.current.identifier`. Android: each secret encrypted by a non-exportable Keystore AES-GCM key, kept under
  `noBackupFilesDir`, same rules. The access group shared with the extension is `notifications`' (its slice 17).
- **The adaptor, one per app, is the only code that makes a lifecycle call.** Its events and calls:

  | Event | iOS | Android | Call |
  | --- | --- | --- | --- |
  | Process start | `App.init` | `Application.onCreate` | `Start`, then nothing until it answers |
  | First visible, or back from background | `scenePhase` `.active` after launch or after `.background` | `ProcessLifecycleOwner` ON_START | `Foreground`, at once |
  | Left the screen | `scenePhase` `.background`, inside `beginBackgroundTask` | ON_STOP | `Background` |
  | Connectivity | `NWPathMonitor` | default network callback | `NetworkChanged` |

  `.inactive` sends nothing: a call banner, Control Centre or the app switcher's peek returns to `.active` with no
  `Background`, and a `Foreground` then would probe connections that never left (`lifecycle.go:302`). A call taken
  full screen moves the app to `.background`, so its return probes, as it should. `background-catch-up` adds the
  background runs' rows (refresh, long Wake) to this adaptor.
- **Ordering rules the adaptor keeps, each proved by its L1 test.**
  1. Calls reach the transport in event order; each waits for the previous call's answer, except `Foreground` and a
     run's end signal. The end signal is a `Background` sent at once to end a running refresh or long Wake (never a
     doorbell Wake), and only while the app is off screen; `background-catch-up` slices 4 and 5 add it (the chief
     architect's ruling on that file), over the same at-once path `Foreground` uses.
  2. `Foreground` goes to the transport at once. A `Background` the adaptor has queued but not yet handed to the
     transport when a `Foreground` arrives is dropped, never sent after it: the core orders by hand-off, so a late
     hand-off would disconnect a visible app.
  3. Everything waits for `Start`'s answer.
  4. iOS: `Background`'s deadline is now plus `backgroundTimeRemaining` while that is finite, and none otherwise
     (slice 2). The adaptor reads it as it hands `Background` over, when the core starts to count. iOS states no
     time at the move to the background (the Simulator, iOS 27.0, read none at the phase and 9 ms later), so a
     `Background` handed over at its event goes without one and the core bounds it by `stopBound`, as on
     Android. One handed over later carries the time iOS has stated by then. The background task ends after the
     answer. Its expiration handler ends it, and from `notifications`'
     two-process design also releases the connection lock first (that ruling's (b)): the handler stays one named
     method for that. Android: ON_STOP's `Background` carries no deadline; the core bounds it by `stopBound` (7 s,
     slice 5), so a return within 6 s keeps the connections and a later one reconnects.
  5. `NetworkChanged` goes only when `online` or the network in use differs from the last report, and the first
     report after launch goes only if it says offline: the core resets every connection on each `online` report
     (`lifecycle.go:492`), and both OS APIs report the current network at once on registration.
- **Where it lives on iOS.** A new package, `ios/Packages/Platform`: the adaptor's sequencing (`LifecycleAdaptor`,
  over the lifecycle service type and a clock), the host (`DeviceHost`) and the data directory (`DataDirectory`). It
  imports CoreClient, never CoreBinding, so its tests run with the generated fakes; the extension will link it too. RFC
  §6.2 names it from slice 1. `ios/App` keeps only the OS glue: scene phase, `UIApplication`'s background task,
  `NWPathMonitor`, building the transport, and the route switch. On Android the same split: the adaptor and host in
  `android/app`, tested in `app/src/test`.
- **The navigation stack.** iOS: one `NavigationStack(path:)` over `[Route]`, root Chats, and one route switch in
  `ios/App` that draws each pushed route; a screen pushes with `NavigationLink(value:)` and never holds the path. Each
  feature adds its own case (`chat-list`, `conversation`, `settings-and-devices`, `search`). Going back is only the
  far-left edge swipe (CH-5, C151): iOS 26's content swipe is off at the stack (slice 9). Android: Navigation 3 or
  type-safe Navigation Compose over the generated `Route`, with the system's predictive back, which is already
  edge-only.
- **After a kill** (the owner's ruling (b), 2026-12-07): the system's kill reopens the chat that was open, above Chats;
  a swipe-kill, or no open chat, opens on Chats. Each OS draws the line by its own convention: iOS keeps
  `@SceneStorage` across a system kill and drops it on a swipe in the app switcher; Android returns saved instance
  state after it ended the process and drops it with a task swiped from Recents. That kept state holds only a
  content-free marker, fresh per pushed chat. The chat's key, encoded as its `Route.Conversation`, sits beside the
  marker in one file in the data directory: not backed up, under its protection class, never in iOS's restoration
  archive or Android's saved state. Each launch reads the file and deletes it at once. It restores only when the
  markers match, the root opens the stack, and the core still has the chat. The stack writes the file again, equal to
  its path, so a launch that never shows the stack (signing in, first run, a failed `Start`) leaves none, and no
  other owner's root state needs to know the file. Slices 13 (iOS, V2-508) and 14 (Android, V2-509). Within a
  living process the stack's typed path keeps navigation, nothing more.
- **Account status reads the lifecycle** (answering `linking` slice 7's line). `SYNC_STATE_PAUSED` and
  `SYNC_STATE_WAITING_FOR_NETWORK` are the lifecycle's facts, not the bridge's: when `Background` or a `Wake`'s end
  has disconnected the accounts, every linked account reads `PAUSED`, and in the foreground after a `NetworkChanged`
  offline, every account not `UNLINKED` reads `WAITING_FOR_NETWORK` instead of `CONNECTING` or `RECONNECTING`.
  `UNLINKED` always wins. "Away" is slice 12's `away`. `core/lifecycle` hands `core/account` one function value
  reporting (away, offline) and a
  signal when either changes (proposal 0030 item 4), so `ObserveSyncStatus` emits on a lifecycle change with no
  database write. Slice 10 (V2-216).

## What is wrong

- **Slice 12 (V2-507): a Foreground in a link's last seconds connects a connected client (core-engineer,
  2026-12-09).** The report comes from the link's complete step, but mautrix-whatsapp's `onLoginComplete` caches the
  login (`NewLogin`), connects its client, then waits up to 5 s for the prekey upload before it returns that step
  (`third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/login.go:407-436`). A `Foreground` or refresh that takes
  the turn in that gap sees a cached account outside `connected` and calls `Connect` on it, which mautrix-whatsapp
  answers with an unknown-error state and stopped loops (`client.go:252-287`). The old bool happened to probe it when a
  `Foreground` had run since the last `Background`, so a person back from WhatsApp within the grace was safe; that is a
  regression for exactly that return. The fix needs the account known at `NewLogin`, not at the complete step: a hook
  in `core/bridge` or the network package's `LoadUserLogin` reporting a new login under the turn, or bridgev2 telling
  a new login apart. **Ruling wanted, V2-507 parked on it** (the review's BLOCK, 2026-12-09: no lifecycle-only move
  covers a first link, a relink of an id the lifecycle closed, and `Start`'s loaded accounts at once; wrapping
  `LoadUserLogin` or patching bridgev2 works around upstream code, so it is this file's owner's call). Options:
  (a) the network package reports each login bridgev2 loads after `Start` (its `LoadUserLogin`) to the lifecycle,
  which takes it under the turn, and `core/account`'s report goes; (b) an upstream bridgev2 hook for a new login, which
  needs the owner to publish the PR, with V2-507 waiting on it; (c) accept the window (up to 5 s, at the end of a
  first link) and merge V2-507 as it stands, with the window carded. The branch holds the rest of slice 12 and the
  review's other findings, fixed; the ruling's change, or the acceptance, lands in it before it merges.
  Ruled (chief architect, 2026-12-14, standing in for this file's owner): (a), with a change: the load report joins the
  complete-step report and does not replace it. Proposal 0050 holds the RFC words.
  - It is bridgev2 used as designed, not a wrap. `NetworkConnector.LoadUserLogin` is the public interface bridgev2
    calls to give the network side each login (it fills `UserLogin.Client`). The network package is the core's
    `NetworkConnector`: it embeds upstream's connector and already overrides `Init`, which also does its own step and
    then upstream's. Nothing upstream is wrong. bridgev2 promises no new-login event, its connectors open the logins
    they make (mautrix-whatsapp's `onLoginComplete`), and `NetworkAPI.Connect` promises nothing for a client already
    open. The defect is that the lifecycle does not know, so the fix is where the core learns of a client.
  - Not (b): an upstream hook would wait on the owner's publishing for something bridgev2's interface already gives.
    Not (c): the window is the person's own return from WhatsApp on one phone, and a second `Connect` leaves the new
    account in an unknown error with its loops stopped.
  - The network package's `LoadUserLogin` calls upstream's, then one `core/bridge` function. That function hands the
    login to the function value the lifecycle gave the bridge (proposal 0030 item 4), so the network package holds no
    lifecycle code.
  - bridgev2 calls `LoadUserLogin` inside its cache lock, and the turn's holders read that cache. So the report never
    waits for the turn or for `core.sqlite`: it adds the login to a pending set, under that set's own small lock,
    and returns.
  - A load made while `Start` or `RestartBridge` opens the bridge belongs to that opening, and `Foreground` connects it
    as now. Only a load after the opening is a link's.
  - A pending login is its link's: `Foreground` and a refresh neither connect nor probe it. It cannot join the open
    set at the report, which comes before the connector connects (`NewLogin` loads, then `onLoginComplete`
    connects). A probe that failed in that gap would reset every account's connection (`ResetNetworkConnections`).
  - It holds for a network whose login process opens the client it makes, as mautrix-whatsapp's does. The
    `add-network` recipe asks that of each new network, and gains the override in the commit that adds it (this
    ruling approves the recipe change). A network whose login process leaves its client closed reports nothing.
  - The complete-step report stays as built, and moves the login from pending to open. When away, it holds the
    outbox and disconnects instead, since only then has the connector connected the client. The run's end clears its
    login from pending whatever the outcome, so a canceled link that the connector completed anyway leaves nothing
    pending. `linkRun.run` keeps its return value.
  - Tests:
    - the lifecycle case the hand-off names: a `Foreground` between the load report and the complete step neither
      connects nor probes the pending login, and the complete step makes it open;
    - a first link, a relink of an id the lifecycle had disconnected, and `Start`'s loaded accounts, in one table;
    - in `core/networks/whatsapp`, a test that its `LoadUserLogin` reports a login loaded after the opening and none
      loaded during it.
  - The ticket's "no upstream patch" holds: nothing is patched.
- **Slice 12 (V2-507): the person's flow test asserts the disconnect, not a waiting send (core-engineer, 2026-12-09).**
  The ticket asked that a `Send` after a link completed while away leaves `WAITING_NETWORK`. No chat can exist then:
  the account is disconnected at once, so the phone's text that opens the chat cannot arrive, and the core API has no
  `StartChat`. `TestALinkCompletedWhileTheAppIsAwayStaysDisconnectedUntilTheNextForeground` asserts that the phone reaches
  no device of the account, then a send after the next `Foreground` goes once.
  `TestALinkCompletedWithinTheGraceIsDisconnectedWhenTheGraceEnds` covers the away branch's outbox hold: removing it fails
  that test with `FAILED_RETRYABLE`.
- **Slice 12 (V2-507): `Background` keeps its grace after a `Foreground` with no account open (core-engineer,
  2026-12-09).** The old bool made it so. Kept on purpose: a first link completing within the grace stays connected
  until the grace ends. Pinned by `TestBackgroundAfterForegroundKeepsItsGraceWithNoAccountOpen`.

- **Chief architect:** V2-196 is blocked on Swift lifecycle submission. The core records arrival synchronously in
  `core/api/api.go:69`. The generated `LifecycleServiceClient` and `CoreTransport.unary` hop to the generic
  executor before `GoCoreTransport.call` invokes that entry point. An adaptor can drop a queued Background on its
  own actor, but a Background already past that check can still arrive after a newer Foreground and disconnect a
  visible app. The iOS Simulator target's Swift SIL shows the hops. In a macOS probe of the actual generated client
  with a recording transport, two ordered main-actor `Task.immediate` calls reversed at transport entry in 12 of
  10,000 trials. Waiting for the Background answer to ensure arrival would delay the very Foreground meant to end it.
  The chief architect and contracts engineer need to settle a Swift lifecycle boundary that submits synchronously
  through `ApiCore.call` and delivers the answer asynchronously. The generated fake needs the same contract so its
  tests can distinguish hand-off from completion. See the V2-196 dispatch hand-off for the reproducer.
  Proposed (ios-engineer, owner of this file, 2026-12-09): for the lifecycle service alone, codegen's Swift client
  hands the request over before its first suspension. A non-`async` submit on `CoreTransport` calls `ApiCore.call` on
  the caller's thread and returns a handle the caller awaits for the answer. `GoCoreTransport` implements it, and
  `FakeLifecycleService` records the hand-off at submit and the answer when its test releases it. This is
  contracts-engineer work (codegen and the transport protocol), carded once you rule; slice 3 then needs it.
  Android does not share the problem: Kotlin's generated client switches no dispatcher, and `GoCoreTransport.call`
  reaches `core.call` inside `suspendCancellableCoroutine`'s block, before any suspension. So slice 6 (V2-212) no
  longer waits on slice 3 and goes first, and iOS copies it.
  Ruled (chief architect, 2026-12-14): accepted, with one change: the submit replaces `call`, so the transport has one
  unary path. Proposal 0052 holds the one RFC sentence it changes, §5.5's "only awaiting an answer orders them".
  - `CoreTransport`'s unary requirement becomes one non-`async` `submit(method, request)`. It hands the call to the
    core before it returns, and returns a handle whose `async throws` answer the caller awaits.
  - `call` goes as a requirement. `unary` awaits `submit`'s answer, so every service rides the one path, and a
    transport implements one method rather than two that could disagree. The other two transports, `WireTests`' and
    the benchmark's `StreamTransport`, convert in the same commit.
  - `GoCoreTransport.submit` calls `ApiCore.call` on the caller's thread, with a sink that fulfils the handle. The
    core's `Call` only copies the request, counts it (`countSentCall`, a short mutex) and starts a goroutine, so no
    app thread waits on the core, as RFC §5.5 says.
  - Codegen gives the lifecycle service alone non-`async` methods, all five of them, each returning that handle. It
    tells the service apart as `tools/internal/scope` already does: no proto option, no name in codegen. Every other
    service keeps its `async throws` methods over `unary`.
  - `FakeLifecycleService` records each call in hand-off order when the method is called, before anything suspends,
    and answers the handle from its closure. So a test holds an answer while it sees the hand-off.
  - Rejected: marking the generated chain `nonisolated(nonsending)`. That keeps the hand-off on the caller's actor
    only while no function on the way hops, which no type states. A synchronous method cannot suspend, so the
    Done-when's "no suspension point between the adaptor's check and the transport's call" becomes the compiler's
    to check.
  - Kotlin keeps its suspend client, for the reason above.
  - The runtime and codegen change is the contracts engineer's code, in its own commit before slice 3's adaptor; one
    builder may carry both. Slice 3 then makes the probe's arrival-order assertion
    (`docs/scratch/dispatch/handoff/V2-196.probe.swift`) its rule-2 test over the fake.

- **V3-01 tooling and custody evidence (2026-12-05).** The generated `PlatformHost.timeZone()` signature is
  mandatory, but SwiftLint's `verb_name` flags its witness (`ios/Packages/Platform/Sources/Platform/DeviceHost.swift:62`
  in the slice patch). Proposal 0029 already exempts interface witnesses. The tooling owner needs to settle how that
  exemption applies to the generated Swift protocol without relaxing unrelated names.
  On the iPhone 17 Simulator (iOS 27.0), the standalone Platform package runner has no entitlements and Security
  returns `errSecMissingEntitlement (-34018)` on the real keychain path. Both Foundation file-protection readbacks
  return no class after successful writes, for new and existing directories. Directory existence, backup exclusion
  and the injected keychain errors passed. Settle the signed keychain test host and directory protection measurement
  with the security engineer. The build and empty-inbox launch passed. See the V3-01 dispatch hand-off.
  Ruled (chief architect, 2026-12-07): taking the tooling and security engineers' parts, (1) the witness is fixed at its source, not exempted. `PlatformHostService.TimeZone` is the one host RPC whose name is not a verb, and lint.yml's source exemptions are for protocols the app does not declare, while this one our schema declares; renaming it `ReadTimeZone` (with `ReadTimeZoneRequest` and `ReadTimeZoneResponse`, as buf's STANDARD lint wants) gives a verb in Go, Swift and Kotlin at once and adds no exemption, and a later host RPC named without a verb is caught at its witness the same way. It is V3-01's first commit, a schema commit through `mise run gen` with every caller and twin (the core, its harness, codegen's dispatch test and wire goldens, Android's `DeviceHost.kt`, and both apps' tests); `schema/core` is outside `buf breaking`. (2) The real keychain round trip runs in a hosted unit-test bundle: a test-only empty host app in `ios/project.yml`, signed to run locally on the Simulator with no team (not the Telephone app, whose `App.init` starts the core), holding only the real-keychain tests: write, read, delete, Missing, and the item's `kSecAttrAccessible` read back as after-first-unlock-this-device-only. The injected-status seam and the data directory's tests stay in the package runner. The Simulator implements no Data Protection, so no host reads a class back there: the Simulator test proves existence and backup exclusion, and the class's readback joins this feature's device proof before G4, stamped by the security engineer, not a merge condition. If the hosted bundle still answers -34018, an entitlements file with the default access group comes first; only a need for an Apple team becomes an Owner line (an account), and the real round trip is never dropped. If the Simulator returns no `kSecAttrAccessible`, that one assertion joins the device proof.
  Built (V3-01, 2026-12-07): the hosted bundle (`KeychainHost` and `KeychainTests`) passed on the iPhone 17 Simulator
  with no entitlements file, and the Simulator does return `kSecAttrAccessible` (after-first-unlock-this-device-only),
  so only the directory's protection class is left for the device proof. One departure from the ruling's letter: the
  bundle has its own XcodeGen spec, `ios/Packages/Platform/HostedTests/project.yml`, written into `.build/ios-keychain`
  as `ios/Benchmark`'s is, not targets in `ios/project.yml`. There, `tools/lint/tasks`' rule that any xcodebuild of
  `Telephone.xcodeproj` builds the app (for `tools/cmd/product`) refused the task, and the project resolves CoreBinding,
  so a keychain test needed a gomobile bind. The ruling's substance holds: an empty signed host, never the Telephone
  app. The amendment this asks for is the next line.
  Decided, as owner: (a) the start sequencing is `CoreStart` in `ios/Packages/Platform`, Android's `CoreStart.kt`'s
  twin, tested over `FakeLifecycleService`; slice 3's `LifecycleAdaptor` absorbs it there rather than moving it out
  of `ios/App`. (b) The package doc sits in `Package.swift`, as every other iOS package's does, not in a
  `Platform.swift` that would hold an empty type. (c) `DataDirectory.prepare` is v1's `LocalDatabaseDirectory.prepare`
  step for step (create with the class, set the class, exclude from backup, every call). Like v1 it re-classes no file
  already inside: in v3 every file is made after the first `prepare` set the directory's class, so each inherits it.
  (d) The failure screen's title is the app's one literal string, Android's text, until iOS has a string catalogue;
  its message is the error's `localizedDescription`, which for gomobile's NSError is the Go error's own text.
- **Chief architect:** (V3-01 review, 2026-12-08) amend ruling (2) above to allow the hosted keychain bundle its own
  XcodeGen spec, `ios/Packages/Platform/HostedTests/project.yml`, which writes its project into
  `.build/ios-keychain`. Keep it beside its sources: `ios/Benchmark/project.yml` is the closer precedent, a test
  host's own spec with its project written into `.build`. `ios/catalogue.yml` instead writes its project into `ios/`
  beside the app's. Say if it should move to `ios/keychain.yml`.
  - Ruled (chief architect, 2026-12-14): ruling (2) is amended. The hosted keychain bundle keeps its own XcodeGen spec
    beside its sources, `ios/Packages/Platform/HostedTests/project.yml`, writing into `.build/ios-keychain` as
    `ios/Benchmark/project.yml` does; the shipping project keeps no test target. It does not move to
    `ios/keychain.yml` (V3-01's verdict).

- **Chief architect:** batch-4 item 8 calls Background's optional deadline "a comment only, no wire", but the
  generated types make it required on both apps: Swift `public var deadline: Date` and `try required(deadline, ...)`
  (`ios/Packages/CoreClient/Sources/CoreClient/gen/Lifecycle.swift:44,155`), Kotlin `val deadline: Instant`
  (`android/core-client/gen/kotlin/computer/telephone/core/client/Lifecycle.kt:79`). An adaptor cannot send none.
  The field needs proto3 `optional`, which codegen supports on a timestamp (`tools/cmd/codegen/codegen.go:179`); the
  wire stays the same. Meanwhile RFC §5.6 already states the new rule and the proto still says "Required; a
  Background without one disconnects at once" (`schema/core/v1/lifecycle.proto:67`): they disagree today. I would
  land `optional` and the comment together (slice 2), keeping the core's missing-deadline behaviour until `stopBound`
  (slice 5). Wake's twin stays with `notifications`, as the ruling says.
  Ruled (chief architect, 2026-12-04): accepted. My batch-4 item 8 was wrong to call it a comment: codegen makes every message field required unless it is `optional` (`tools/cmd/codegen/codegen.go:177-179`), and the wire is the same either way. Slice 2 builds it as written, after which the proto and RFC §5.6 agree. In the same commit, RFC §8.1's "the plugin refuses every shape the codec lacks (maps, `optional`, ...)" (line 1254) becomes "`optional` on anything but a message or timestamp", which codegen already takes (`schema/core/v1/inbox.proto:153`).
  Answered: carded as V2-186 with the §8.1 change. The proto comment names `core/lifecycle`'s `Background` rather than
  `stopBound`, so it is true both before and after slice 5. `WakeRequest`'s change is `background-catch-up` slice 1's
  (that file's ruling), which may share the commit.
- **Chief architect:** every screen can make lifecycle calls. Screens get `any CoreAPI`
  (`ios/Packages/Features/Chats/InboxList.swift:34`), and the one generated protocol carries `start`, `foreground`,
  `background`, `wake` and `networkChanged` (`ios/Packages/CoreClient/Sources/CoreClient/gen/CoreAPI.swift:61-81`);
  Kotlin's is the same. "No screen starts or stops machinery" (RFC §5.6) is held by review alone. Redesign: codegen
  emits `LifecycleService` as its own protocol beside the screens' `CoreAPI`, and only the adaptor gets it. Deletes the
  review rule and needs no lint rule. RFC §6.2's iOS layout also gains `Packages/Platform` (Design).
  Ruled (chief architect, 2026-12-04): accepted with a change. Set the lifecycle service apart the way the host already is: `tools/internal/scope` names it beside `HostService`, and codegen emits its own Swift protocol and Kotlin interface, each with its client and fake, so a screen given `CoreAPI` cannot compile a lifecycle call. No proto option, and no service name tested inside codegen. This holds on the app side what proposal 0030 item 4 holds for Go services. The codegen plugin is the contracts engineer's (`docs/team.md`), so slice 7 is theirs, not the tooling engineer's; land it before slice 3 if you can, so no adaptor is converted afterwards. RFC §6.2 gains `Packages/Platform/` in slice 1's commit, which creates the package.
  Answered: slice 7 rewritten to the ruling and carded as V2-191, for the contracts engineer, after V2-186 (same
  generated files) and before both adaptors (V2-196 and V2-212 need it). Slices 1 and 4 do not wait for it: their one
  `Start` and `Foreground` each are in V2-191's list to convert if they land first. RFC §6.2 is in V3-01.
  Built (V2-191): the types are `LifecycleService`, `LifecycleServiceClient` and `FakeLifecycleService` (Kotlin the
  same), written into `CoreAPI.swift` / `CoreAPI.kt` beside `PlatformHost`, named from the proto service so only
  `tools/internal/scope` holds the name. No app caller had landed, so the adaptors (slices 1, 3, 4, 6) build
  `LifecycleServiceClient(transport:)` over the same `GoCoreTransport` that feeds `CoreAPIClient`.
- **Owner:** after a kill, does the app reopen the chat that was open? (a) Always open to Chats: nothing kept, the
  default meanwhile, undone by adding (b) later. (b) Reopen the last chat after the system killed it, and Chats after
  a swipe-kill: Apple's state restoration convention; the chat key, an identifier, is kept in the data directory,
  never in iOS's restoration archive, which backups may hold; about one session, undone by deleting it. (c) Always
  reopen the last chat. `docs/product.md` is silent, so C150 makes it WhatsApp on iOS's behaviour, which nobody has
  recorded; one look on the owner's phone settles it.
  Ruled (owner, 2026-12-07): (b), the last chat after a system kill, Chats after a swipe-kill (Apple's convention).
  Answered: built to the ruling in Design ("After a kill"). Carded as slice 13 (iOS, V2-508), with the chat key in
  the data directory and only a content-free marker in scene storage. Android follows the same convention through
  saved instance state, so its twin is slice 14 (V2-509), after V2-508. Both run their builder's check of the OS
  convention first. The proof with a real conversation joins slice 8.
- **A longer OS grant for a link in progress waits on numbers** (`linking`'s ruled line). The chief architect ruled
  that the adaptor's background task already keeps a link alive up to `backgroundGrace` on iOS, that a link waiting
  on the person may hold `Background` to the OS's deadline in the core, and that any OS mechanism granting more (as
  `BGContinuedProcessingTask` does for the long import) is a lifecycle row this file proposes with `linking` slice
  10's numbers. Nothing to card until those exist; I write the proposal then, if they show pairing dies at the OS's
  deadline with the person still mid-step. On Android `stopBound` does not shorten a link: `Background` disconnects
  accounts and never ends a link run (`lifecycle.go:514`), so a link lives until the freeze, over a minute when
  WhatsApp is the one app opened (the HOME-like path, 70 s measured); `linking` slice 10's Android runs check it.
- **Two carried bridgev2 patches come here from V2-28** (`history-ring`'s hand-off): `RunOnce`'s per-login branch as
  a `UserLogin` method, so the core's refresh pass is one call (`lifecycle.go:424`); and a `UserLogin` disconnect that
  can run more than once, since `disconnectAccounts` calls `ul.Client.Disconnect` past `UserLogin.Disconnect`'s
  `sync.Once` and skips `StopUnknownErrorReconnect` (`lifecycle.go:432,516`). Slice 11, carded when the lead re-homes
  them as `history-ring` slice 5 closes V2-28, so the two tickets never hold the same patch.
- **Not mine, noted.** `Foreground` does not yet wake the outbox (`lifecycle.proto:22`), so after a kill an
  interrupted send shows `unknown` until the user retries: `sending` slices 7 and 9 answer it (Design, Core). The
  lifecycle's foreground loops keep running in a suspended app until slice 3 lands, which is harmless in the app's own
  container.
- **V3-11 holds parts that are not mine.** I carded its (a) and (b) as V2-197, V2-207 and V2-212, and marked them so
  in V3-11. Its (c) (the chats list and conversation, the day chip, Attach, a failed send's retry) is `chat-list`'s and
  `conversation`'s; its (d) (Gradle verification metadata, detekt as a plugin, the Robolectric and Roborazzi
  resolution, the Konsist `.java` rule) is tooling's; its sign-in part is `sign-in` slice 7's. Six tickets need V3-11
  (V4-01, V4-02, V4-05, V4-07, V4-08, V4-13), so the lead drops it once those owners hold its rest and repoint them.
- **Slice 5 (V2-207) does not fit what Android does: parked.** Measured on `telephone-capture-36` (android-36, the
  installed v3 app, polling `dumpsys activity processes` for `isFrozen`), the freeze has two paths. Leaving with HOME,
  the app stays Android's "previous process" and froze after 70, 73, 75, 72 and 74 s. Leaving by starting two other
  apps in a row, it froze 10-18 s later (10, 10, 18 s from the second app's start, ~3 s after it left the screen):
  `freeze_debounce_timeout=10000` in `dumpsys activity`'s Freezer settings, AOSP's default, so a real phone should
  match. So the smallest time a stopped app is sure to run is about 10 s, not a minute. `stopBound` must sit below
  that and well above `probeDeadline` + `deadlineMargin` (4 s): at most ~7 s, a grace of ~6 s, where the Design wants
  `backgroundGrace` (30 s). I did not land a number the measurement does not support. Its commit (45 s, from the HOME
  path alone) stays on the branch, unmerged. Options for the owner of this file: (a) `stopBound` = 7 s, so a quick
  switch keeps the connections only if the user returns within ~6 s, and otherwise the core disconnects before the
  freeze; (b) keep the connections alive through the freeze with an OS mechanism (a foreground service, which the
  Design's table does not have), a lifecycle row to propose; (c) let ON_STOP disconnect at once, as today, and
  accept a reconnect on each return. Also no Pixel was attached, so only the emulator is measured. Slice 6 (the
  Android adaptor) needs this decision.
  Ruled (ios-engineer, owner of this file, 2026-12-06): (a), `stopBound` = 7 s. It is the Design as written (the
  table's ON_STOP row and rule 4: no deadline, the core bounds it) with a smaller number, and it adds no row. The 10 s
  sets the ceiling: AOSP's `freeze_debounce_timeout` counts from the app turning cached, which is no earlier than the
  activity's stop, and the HOME path's 70 s is longer. `ProcessLifecycleOwner` delivers ON_STOP about 0.7 s after
  the activity stops, so the core answers by about 6.7 s after the app left, 3 s inside the freeze. The bound counts
  from when `Background` is received, not when it takes the turn (the parked commit already does so), so a
  `Background` behind a `Foreground`'s 3 s probe still disconnects 6 s after the call, about 3 s after the probe.
  Not covered: a `Foreground` whose connect (not its probe, which `probeDeadline` bounds) holds the turn past 6 s,
  on a slow network; the `Background` then gives up unrun, as any whose deadline passes in the queue does, and the
  app may freeze connected. That is today's behaviour for every no-deadline `Background`; the next `Foreground`'s
  probe resets what the freeze left half open. (c)
  is out: it lands no bound, and `background-catch-up` slice 2 (V2-359) needs one on a no-deadline `Background`'s wait
  for the turn (that file's line "For `app-lifecycle`", answered here: 7 s it is). (b) is not carded: it is a
  product choice first (Owner below), and only then a lifecycle row for the chief architect. The cost of (a): on
  Android a switch longer than 6 s reconnects on return, and the Outcome says so. Slice 8 confirms the 10 s on the
  Pixel; if the Pixel freezes sooner, `stopBound` comes back here before anything else changes. Slice 5 (V2-207) is
  unparked at 7 s and slice 6 (V2-212) stands as written.
- **Owner:** on Android, a quick switch keeps the connections only if you return within about 6 s; after that the
  app reconnects on return (the Foreground's connect, unmeasured until slice 8). Keeping them for 30 s, as on
  iPhone, needs a foreground service, which shows a notification in the shade for as long as it runs and needs a
  Play foreground-service declaration. (a) Keep 6 s: the default, built by V2-207. (b) Add the service for the 30 s
  after leaving: a lifecycle row the chief architect rules on before any ticket, on top of (a).
  Ruled (owner, 2026-12-07): (a), keep about 7 s (V2-207 as built); no foreground service.
  Answered: nothing to card. V2-207 stands, and the Outcome's Pixel line already says 6 s. Option (b) is closed, and
  no lifecycle row is proposed.
- **Settled with V3-01's rewrite** (kept here as the record of why): V3-01's App Group line is superseded (Design);
  its L6 journey moved to slice 8, since V3-09's harness needs V3-05; the overrun count is dropped (both apps' lint
  refuses every log call, product.md T1, and the core answers `deadlineMargin` early by construction); the "no Swift
  names another server URL" check is dropped, and so is V3-11's Kotlin twin (each app has one `Start` call and no
  HTTP client of its own, RFC §5.7, and `tools/lint/tasks` and `tools/cmd/product` already hold the URL to mise's env); its extension notes moved to
  `notifications` slice 17; its `needs: V2-25` is removed, since nothing in the shell reads G2a's or G3's output; and
  the two status comments (`ios/App/TelephoneApp.swift:4`, `ios/Packages/Features/Chats/ChatsScreen.swift:3`) go in
  it.
- **From slice 4 (V2-197), for the owner of each line:**
  - The jank harness's build (`android/app/src/benchmark`) runs `TelephoneApplication` too, so it now starts a real
    core in noBackupFilesDir and sends `Foreground` while Macrobenchmark measures the fake timeline. Zero accounts
    connect, so the cost is the bridge's start, not network work. A fix: the benchmark source set's manifest names
    an `Application` of its own that starts nothing. android-engineer, with `test:android-jank`'s next run.
  - `KeystoreKeys` (the AndroidKeyStore glue) has run on no device: nothing writes a secret until `sign-in` does.
    The JVM tests cover `DeviceHost` over a software key. `sign-in`'s Android slice, or an androidTest beside
    core-binding's, proves the key is made, survives a restart and reads while the screen is locked.
  - Decided: the stack (`android/app/.../RouteStack.kt`) lives in the activity's `ViewModel` and is never saved,
    and each entry's saved UI state is keyed by a number, not the route. Navigation 3's default content key is the
    key's `toString()`, which for `Route.Conversation` is `Conversation(chatKey=[redacted])` for every chat, so the
    default would share one chat's saved state with every other, and keying by the route would put the chat's key
    into the activity's saved state, which outlives the process. iOS's `NavigationStack(path:)` saves nothing unless
    asked, so slice 1 needs no twin. The reopen ruling keeps all of this. Slice 14 adds only a content-free marker
    to that saved state; the chat key stays in the data directory.
  - For the security engineer: `docs/product.md` NF-3 still says "no app-level encryption", while the Android host
    now seals the session token with AES-GCM under a Keystore key, as host.proto and this file's Design ask (iOS's
    keychain does the same inside the OS). V2-197 named its backup test in NF-3 and left that wording, which is
    yours or the owner's to settle: "OS protection" may already cover a Keystore key.
  - Decided: a failed `Start` shows the core's error text under a fixed title. Start's errors name at most the data
    directory's path, never content (`core/lifecycle/lifecycle.go` `Start`).
- **From the maintenance break (V2-429, 2026-12-08), for the owner to card or rule:**
  - V2-179: `Background` disconnects only when `l.connected`, which only `Foreground` sets, so an account whose link
    connected it before the first `Foreground` stays connected after `Background`: the fake phone received a send
    after `Background`. Track the connections a link opens when deciding what `Background` disconnects.
    Answered: real, and `sending` agrees (its return of 2026-12-08). It is not its slice 4: V2-179 tests the held
    send only after a `Foreground`. It is mine, slice 12 (V2-507), with the failing test this item names (link with
    no `Foreground`, `Background`, then `Send`: the phone must take nothing), the person's case beside it (a link
    completed while away), and the second symptom (a `Foreground` connecting a connected client) as an L1 case.
  - V3-01: say which file-protection properties need hardware evidence: the unhosted Platform suite got
    `errSecMissingEntitlement` (now hosted, `test:platform:ios`), and two Foundation APIs returned no protection class
    on the iOS 27.0 Simulator, so the class a file gets is proven only on a device.
    Answered: one property, the data directory's protection class (`completeUntilFirstUserAuthentication`) and so the
    class of each file made in it, including slice 13's. The keychain item's accessibility was read back on the
    Simulator by the hosted bundle (V3-01, Built), and existence and backup exclusion are Simulator-proved. The class
    is read on the owner's iPhone in slice 8 and stamped by the security engineer. It is not a merge condition.
  - V2-207: `core/lifecycle/lifecycle_test.go` sleeps `later` (5 s) for every scenario with concurrent calls, even when
    the foreground probe ended at 3 s and nothing follows, so a case cannot show when its concurrent calls finished;
    sleep only when a scenario has steps after them.
    Answered: folded into slice 12 (V2-507) as its own commit, since that slice adds a case to the same table.
- **From slice 9 (V2-214), for the owner of `conversation` and this file.** Built: SwiftUI has no modifier for the
  content swipe (searched iOS 27.2's SwiftUI interface), so `Platform`'s `popOnlyFromTheEdge()` is a background view on
  the `NavigationStack` that finds the stack's `UINavigationController` among its host's children and disables
  `interactiveContentPopGestureRecognizer`, also for a stack born with a screen pushed (the case after a system kill,
  per the Owner ruling above). Proved by `PopOnlyFromTheEdgeTests` in a real window; no drag was recorded on the
  Simulator, since `RouteStack` draws `.conversation` as `EmptyView` and no list row links to it, so "a conversation
  on the Simulator" waits on the route switch and `chat-list`'s row. V2-208 should add V2-214 to its needs and then
  check the reply drag in the app once a conversation can be pushed.
- **Hand-offs from this return (2026-12-09)**, each written here, not in the other file:
  - `linking` (slice 6, the bridge-restart method): slice 12 (V2-507) also gives `account.New` a function value,
    the completed link's report. Whichever lands second takes both into the signature.
  - `background-catch-up` (slices 3 and 4): slice 12 turns `connected` into the set of open accounts and adds
    `away`. Slice 3's "a Wake finds the connections live and keeps them" and slice 4's "already away" read those.
    Whichever lands second converts the other's code.
  - `notifications` (slice 17, the move into the App Group): the data directory now also holds slice 13's file, the
    open chat beside its marker, besides core.sqlite. Move it with the rest. Losing it costs only one reopen.
  - `conversation` (both apps' route cases): slices 13 and 14 restore `Route.Conversation` before the first frame;
    a key whose chat is gone never reaches the screen.
- **From slice 13 (V2-508, 2026-12-09): "After a kill" does not hold on the Simulator, so the slice stopped at its
  probe.** A scratch app with one `@SceneStorage` string, shown with the process id (iPhone 17 Simulator, iOS 27.0,
  Xcode 27.2): after Home then `xcrun simctl terminate`, a new process read the value back, as the Design expects.
  After a swipe in the app switcher it also read the value back, twice: `launchctl list` showed no process after the
  swipe, and the relaunch, once by `open` and once by tapping the icon, ran as a new pid (45030 to 46050; 46050 to
  58549) and read the same value. So on the Simulator scene storage cannot tell a swipe from a system kill, and the
  marker would reopen the chat after a swipe, against the ruling. A device may differ; none can run the probe until
  V1-23. The probe and its steps are in the hand-off (`docs/scratch/dispatch/handoff/V2-508.handoff.md`). Two more
  facts for whoever resumes: the Swift codec is internal to CoreClient (`ProtoMessage` and `encoded()`,
  `gen/Wire.swift`), so `Platform` cannot encode `Route.Conversation` without a generator change, which the slice
  forbids (Kotlin's `ProtoCodec` is public, so slice 14 can); and `observeChat`'s first snapshot (one row, or none)
  already answers whether a chat key names a chat, so no core call is needed. Slice 14 (V2-509) waits on this answer.
  Asked in the digest: (a) prove it on the owner's iPhone after V1-23 and build then; (b) take the swipe line from
  something other than scene storage (a new design, the owner's call); (c) ruling (a), always Chats, meanwhile.
  Ruled (chief architect, 2026-12-14): not the person's call, so the digest question is withdrawn. The person ruled
  the behaviour, (b), and named (a), always Chats, as the default until (b) is built. What is open is the signal that
  tells a swipe from a system kill, which is a design question, and perhaps one device run, which is an owner action.
  - The swipe line comes from what iOS does to the scene's session, not from whether `@SceneStorage` survives.
    UIKit destroys a scene's session when the person closes it in the app switcher, and calls
    `application(_:didDiscardSceneSessions:)`, at the next launch if the process had gone (WWDC 2019, session 258;
    `UISceneSession`'s documentation). Apple's documents disagree on whether preserved state outlives a force quit,
    and the iOS 27 Simulator kept it.
  - The builder's first step, in the scratch probe: add a `UIApplicationDelegateAdaptor` that records
    `didDiscardSceneSessions` and the scene session's `persistentIdentifier` at each launch. Then repeat both kills on
    the Simulator.
    - If either signal tells them apart (a discard, or a new identifier, after the swipe alone), build (b) on it. The
      data directory's file keeps the session's identifier beside the route, in place of a marker, and a launch
      restores only when the identifier matches and no discard named it. Scene storage then holds nothing.
    - If neither does on the Simulator, the app stays on (a), as it is now. The slice waits for one run of the same
      probe on the owner's iPhone (V1-23 is done; the swipe needs a hand). A signal the device shows is built on.
      If no signal on a device separates them, (b) cannot be built, and choosing (a) or (c) is the person's call;
      it goes to them then, with (a) meanwhile.
    - Probed (V2-508, 2026-12-16): neither signal separates them on the Simulator (iPhone 17, iOS 27.0, Xcode
      27.3), so the slice waits for the iPhone run. The probe logged, at each launch, the open sessions, the session
      it connected, any discard and its scene storage. First launch: session 4DDFD5A1, storage empty. Home then
      `xcrun simctl terminate`: a new process (pid 73417) connected 4DDFD5A1 and read the stored value. Two swipes
      in the app switcher, each leaving no process in `launchctl list`, relaunched by `open` (77158) and by tapping
      the icon (79820): each connected 4DDFD5A1, listed it among the open sessions and read the stored value, and
      no launch logged a discard. The Simulator keeps the session through a swipe, as it keeps scene storage. The
      probe's source and the device steps are in the hand-off (`outcome-ios-reopen.handoff.md`). Nothing was built,
      so the Swift codec stays internal until a signal holds.
  - The file encodes `Route.Conversation` with the generated codec. Codegen makes each Swift message's `encoded()`,
    and an initializer that decodes `Data`, public, as Kotlin's `ProtoCodec` is; `ProtoReader` and `ProtoWriter` stay
    internal. That is a preparatory commit, the contracts engineer's code. It lifts the slice's "must not change the
    generated code" for that alone. A `Redacting` value then reaches bytes outside CoreClient, as it already can in
    Kotlin, so the security engineer's review of the slice covers the commit.
  - `observeChat`'s first snapshot answers whether the chat is still there, as the hand-off found. No new call.
  - Slice 14 (V2-509) needs none of this. Android drops saved instance state with a task swiped from Recents, and its
    codec is public. It checks that convention first, as its ticket says. Whether it goes before V2-508 is the
    custodian's sequencing, under the owner's iOS-first rule.

- **Slice 6 (V2-212, android-engineer, 2026-12-09): built as written, with four things the slices after it need.**
  The adaptor is `android/app/.../LifecycleCalls.kt` (named for what it makes; iOS's `LifecycleAdaptor` may copy the
  name or keep its own). Reading `GoCoreTransport` and the generated client showed no dispatcher switch, as the ticket
  said. (1) Rule 2's test proves itself: made dispatched, `handOverNext` fails
  `foregroundFindsNoBackgroundTakenOffTheLineAndNotHandedOver` alone. iOS's slice 3 needs the same test shape: the
  answer of the call in flight and a Foreground event queued back to back, then the order of hand-off. (2) The app
  holds no `INTERNET` permission (V3-11 adds it), so the Go core opens no socket on Android today: the emulator run
  showed a 4 s and a 60 s switch both leave Chats drawing in the same process, but a connection kept or reconnected
  can only be seen once V3-11 lands, before slice 8. (3) Android calls the default network's `onLost` only when no
  network replaces the lost one, and reports nothing at registration when there is none, so `reportDefaultNetwork`
  reads `activeNetwork` once itself, after registering, so any change after that read still arrives as a callback.
  `online` means the default network exists, not that it is validated; a captive portal reads online. (4) A lifecycle call that fails after
  `Start` (only a schema mismatch can) crashes the process through the main scope, by choice: nothing retries it.
  (5) Rule 1 as built, after review: a call queued after a `Foreground` waits for its answer too. The core lets
  calls race for its turn (`takeTurn` is not FIFO) and a `Foreground` ends only the calls sent before it, so a
  `Background` handed over while a `Foreground` runs could take the turn first and leave the core connected and
  foregrounded with the app off screen. iOS's adaptor must copy this. Its cost, against the `stopBound` ruling's
  "a `Background` behind a `Foreground`'s 3 s probe still disconnects 6 s after the call": the core now receives
  that `Background` only after the probe, so it disconnects about 0.7 + 3 + 6 = 9.7 s after the app left, inside
  the 10 s freeze but by 0.3 s; a `Foreground` whose connect runs long pushes it past the freeze (the ruling's
  "not covered" case, now wider). Slice 8's Pixel measurement should time this path. The alternative, a core turn
  that runs calls in the order received, is the core's to choose. (6) The tests record hand-off order in a plain list, not Turbine as the slice's
  Files line says: nothing here is a flow, and Turbine added nothing. (7) No L6 journey: none has a template until
  V3-09; the emulator run above stands in, and slice 8's journeys replace it.

- **Slice 3 (V2-196, ios-engineer, 2026-12-16): built as written, after the contracts commit the Chief architect line
  on Swift submission rules, with one design question for the chief architect and five things for the slices after
  it.** `LifecycleAdaptor` (`ios/Packages/Platform`) absorbs `CoreStart`, as decision (a) said, and copies
  `LifecycleCalls.kt`'s shape, including slice 6's (5): a call queued after a `Foreground` waits for its answer.
  - **Asked (ios-engineer, 2026-12-16): rule 4's deadline is not yet finite when a `Background` is handed over at
    its event.** The adaptor reads the time left when it hands `Background` over, not when it queues it. A probe build
    on the iPhone 17 Simulator (iOS 27.0) logged `backgroundTimeRemaining` at the `.background` scene phase, right
    after `beginBackgroundTask`: 1.797…e308, the largest finite value, with `applicationState` already `.background`.
    At `didEnterBackgroundNotification`, 9 ms later, it was the same; 1 s later it was 29.3 s. So the grace depends
    on the line: a `Background` handed over at its event, with nothing in flight (the usual case), goes with no
    deadline and the core bounds it by `stopBound`, a 6 s grace, as slice 12's entry above expects of a `Background`
    with no deadline; one queued behind a call in flight that answers a second or more later is handed over once
    the time is finite and should go with a deadline of about 28 s (inferred from the code and the probe's reading
    1 s on; no run logged it). Seen on the Simulator only, not on a device: the app's background task
    (runningboard's FinishTask assertion) lasted 6.1 s and 6.2 s. Nothing breaks: the connections close well inside the 30 s iOS
    gives, and a return after 6 s reconnects. The choices, each the chief architect's: (a) accept no deadline at the
    event on iOS, as on Android, and reword rule 4; (b) hand `Background` over when the time becomes finite, which
    needs a wait or a second signal the OS does not state, and widens the window a `Foreground` must close; (c) a
    core constant for iOS's stated time, which rule 4 and §5.6 forbid. Ruled (chief architect, 2026-12-16): (a)
    in words; the adaptor stays as built. Reading at hand-off is when the core starts to count, and it is the
    only read that tells the core iOS's limit when a `Background` waits behind `Start` or a `Foreground`. (b)
    needs a wait chosen in Swift. (c) needs the core to branch on the OS and a number measured on a device, so
    it waits for the owner's answer below. Slice 8 logs `backgroundTimeRemaining` at `.background` on the
    owner's iPhone. It also times the expiration handler against `deadlineMargin` for any finite deadline.
    Owner asked 2026-12-16 whether the iPhone keeps the Outcome's 30 s. Answered 2026-12-17: it does, through (c),
    in V2-570.
  - (1) Rule 2's test is the back-to-back shape slice 6 asked for: the in-flight call's answer and the `Foreground`
    event in one main-actor turn, then the hand-off order. A test cannot land a `Foreground` between the adaptor's
    check and its hand-off any more: both run in one synchronous method, so it asserts what the probe asserted, each
    call in the fake's hand-off log by the time its event returns. Made to suspend between the two, it fails.
  - (2) Each guard was removed in turn, and each of the eleven fails the test named for its rule. A test waits for
    the next call to arrive, whichever it is, and requires the order handed over before it waits again, so a broken
    adaptor that sends the wrong call fails the order rather than leaving the test waiting for the right one, with
    no time limit chosen in Swift.
  - (3) The network in use is the interface `NWPathMonitor`'s path prefers (`en0`, `pdp_ip0`). A move from one Wi-Fi
    network to another on the same interface, with no path between, sends nothing; the network's own keepalive
    finds the dead connection. A path that is satisfied with no interface reads as one network.
  - (4) A lifecycle call that fails after `Start` ends the process with fixed text, as Android's does.
  - (5) No L6 journey (no template until V3-09). The Simulator run, signed in with the dev provider against a local
    server: away 2 s and 75 s, the same process draws the inbox each time.

- **V2-570 (ios-engineer, 2026-12-19): option (c) without a core constant, proposed for the chief architect.**
  [Proposal 0058](../../docs/proposals/0058-a-background-without-a-deadline-asks-the-host-for-the-os-s-time.md):
  `deadlineMargin` before its `stopBound` grace ends, a `Background` without a deadline asks the platform host once
  for the deadline the OS states. iOS states one a second after the move, so the iPhone keeps the time iOS grants.
  Android states none and keeps 6 s. It names the RFC, schema and Design words the decision applies, and the
  owner's iPhone measurement, in O-27's session.
  Ruled (chief architect, 2026-12-19): proposal 0058 accepted with amendments. It replaces option (c) as worded in
  slice 3's ruling. The core reads the time the OS states through the host, branches on no OS and holds no new number.

## Slices

No recipe covers an app shell or a platform adaptor yet (V3-07). Where a slice names none, the RFC section it cites is
the recipe, as AGENTS.md says; tests follow `add-test`. Built: 1, 2, 3, 4, 5, 7 and 9. Build order from here: 6,
12 and 13, which share no file, then 14; 10 after 12 and `linking` slice 7; 8 and 11 wait as each says. Numbers are
names other files cite, so they never change; a new slice takes the next.

1. **iOS: the app starts the core and opens on Chats** (V3-01, rewritten). ios-engineer, risk high (the
   keychain host and the data directory's protection are custody; the security engineer reviews).
   - Read: RFC §5.5, §5.6's table, §6.2, §6.3; this file's Design; v1's `LocalDatabaseDirectory.swift` (path above).
   - Files: new `ios/Packages/Platform` (`Package.swift` with the package doc, `DataDirectory.swift`,
     `DeviceHost.swift`, tests in `Tests/PlatformTests`); `ios/project.yml` (the package); `ios/App/TelephoneApp.swift`
     (transport, client, `Start` with `dataDirectory` and Info.plist's `TelephoneServer`, root view gated on `Start`,
     `Foreground` on the first `.active`); the `NavigationStack` over `[Route]` and the route switch in `ios/App`;
     `ios/Packages/Features/Chats/ChatsScreen.swift` (takes `any CoreAPI`, shows `InboxList`); a `test:platform:ios`
     task in `mise.toml` shaped like `test:core-binding:ios`, and in `test:ios-l6`'s depends; RFC §6.2 gains
     `Packages/Platform/`.
   - Done: Swift Testing on the Simulator proves the directory exists with protection
     `completeUntilFirstUserAuthentication` and `isExcludedFromBackup` after `prepare`, even from a wrong prior state;
     `DeviceHost` round-trips a secret, answers Missing for none, and fails rather than answers Missing when the
     keychain errs. `mise run build:ios` passes, and the app on the Simulator shows the empty inbox from a started core.
     The two status comments are gone. `mise run check`.
   - Must not change: `GoCoreTransport`, the generated code, the Features package's ban on CoreBinding, any screen's
     look beyond Chats' placeholder becoming the list (V3-04 draws the list).
2. **The schema: Background's deadline may be absent** (V2-186). contracts-engineer, Sonnet.
   - Files: `schema/core/v1/lifecycle.proto` (`optional` on `BackgroundRequest.deadline`, batch-4 item 8's comment
     naming `core/lifecycle`'s `Background` as the bound), `mise run gen` output, `core/lifecycle/lifecycle.go` (reads
     absence as today: disconnect at once, until slice 5), RFC §8.1's `optional` sentence. Its own commit.
   - Done: generated Swift has `deadline: Date?` and Kotlin `Instant?`; `mise run check:gen` and `mise run check`
     pass; the existing lifecycle L1 tests pass unchanged.
   - Must not change: the wire, `WakeRequest` (`background-catch-up` slice 1's), any lifecycle behaviour.
3. **iOS: the lifecycle adaptor** (V2-196). ios-engineer, Opus, risk high (it orders the calls that open and close
   every connection). Needs slices 1, 2 and 7 (built), and the Chief architect line on Swift submission (What is
   wrong) and the codegen ticket it rules.
   - Files: `ios/Packages/Platform/LifecycleAdaptor.swift` and its test; `ios/App/TelephoneApp.swift` (scene phase,
     `beginBackgroundTask`, `NWPathMonitor` feeding the adaptor; slice 1's direct calls move in).
   - Done: Swift Testing with the generated lifecycle fake, whose closures suspend until the test releases them,
     proves each of the Design's five ordering rules, one test each, named for the rule; in particular a `Background`
     queued behind another call is never handed over after a later `Foreground`, and the hand-off happens with no
     suspension between the adaptor's check and the transport's call. On the Simulator the app survives a quick and a
     long switch with a started core. `mise run check`.
   - Must not change: the core's lifecycle semantics; no deadline the adaptor chooses; no lifecycle call outside
     `LifecycleAdaptor`. Rule 1's at-once path is one path, which `background-catch-up` reuses for the end signal; the
     expiration handler is one named method, which `notifications` extends.
4. **Android: the app starts the core and opens on Chats** (V2-197, V3-11 (a)). android-engineer with the security
   engineer, risk high (the Keystore host and the backup-rule test are custody).
   - Files: `android/app` (`TelephoneApplication`: transport, host, `Start` with `noBackupFilesDir/core` and
     `BuildConfig.SERVER_URL`, `Foreground` on the first ON_START; `MainActivity`'s root gated on `Start`; the
     navigation stack over `Route` and its route switch; `ChatsScreen` stays its empty frame, since Android has no
     inbox list until `chat-list`'s slice); `values` and `values-night` `themes.xml`
     (`windowBackground` and `windowSplashScreenBackground` from the generated `surface_screen_base_light` and
     `_dark`); a test that fails if the manifest or either backup rule file loosens; the new libraries and their
     verification metadata.
   - Done: `app/src/test` proves the host's rules as slice 1's; the app on the emulator shows Chats after `Start` with
     no colour step at launch; `mise run check` and `check:android`.
   - Must not change: the manifest's backup settings, `StrippingHandler`'s install order.
5. **The core's `stopBound`, 7 s, under Android's freezer** (V2-207, V3-11 (b), first half). core-engineer, Sonnet.
   Needs slice 2. Measured already (What is wrong): the freezer's 10 s after an app turns cached is the ceiling.
   - Do: rebase the parked branch's commit (c693b17fe, at 45 s) onto main and set `stopBound` = 7 s beside
     `backgroundGrace` in `core/lifecycle/lifecycle.go`, its comment naming both measured paths; the deadline counts
     from when `Background` is received, as the commit already does; `Background`'s doc as batch-4 item 8 words it;
     both measurements in the commit body.
   - Done: L1 tests (`add-test`, synctest): a `Background` without a deadline, sent while a `Foreground`'s probe runs
     to `probeDeadline`, still disconnects, by `stopBound` less `deadlineMargin` (6 s after it was sent); one sent alone
     keeps the connections for 6 s, then disconnects. `mise run check`.
   - Must not change: iOS's path, which always states a deadline when it has one.
6. **Android: the lifecycle adaptor** (V2-212, V3-11 (b), second half). android-engineer, Opus, risk high (it orders
   the calls that open and close every connection, and is now the first adaptor). Needs slices 4, 5 and 7, all
   built. It no longer waits on slice 3: Kotlin's hand-off reaches the core before any suspension (What is wrong, the
   Chief architect line on Swift submission), so this adaptor is the first, and iOS copies it.
   - Files: `android/app` (`ProcessLifecycleOwner` ON_START and ON_STOP, the default network callback, the adaptor),
     its test in `app/src/test` with the generated lifecycle fake and Turbine.
   - Done: the same five rules as slice 3, with ON_STOP sending no deadline; on the emulator a switch back within 6 s
     and one after a minute both leave the app drawing. `mise run check`.
   - Must not change: no deadline the adaptor chooses; no lifecycle call outside the adaptor.
7. **Codegen: lifecycle calls out of the screens' API** (V2-191). contracts-engineer, Sonnet. Needs slice 2.
   - Files: `tools/internal/scope` (the lifecycle service named beside `HostService`), `tools/cmd/codegen` (Swift and
     Kotlin emit it as its own protocol and interface, each with client and fake, read from that constant; no proto
     option), regenerated clients, every existing caller of a lifecycle method converted (the binding tests, the fake's
     test, and slices 1 and 4 if they landed first).
   - Done: a Features or feature-module file that calls `start` on `CoreAPI` fails to compile; codegen's fixture tests
     pass; both binding tests pass.
8. **The Outcome's evidence on real devices.** ios-engineer, with the device-lab engineer and V3-09's journeys.
   Starts once V1-23, `linking` and V3-04/V3-05 have landed: run each Outcome line on the owner's iPhone and the Pixel,
   record numbers and the crash list in the commit body, and close the feature on it. The Pixel's freeze is measured
   first, both paths five times (slice 5's method); a smallest below 10 s returns `stopBound` to What is wrong. It
   also reads the data directory's protection class on the iPhone (stamped by the security engineer), and proves
   slices 13 and 14 with a real conversation: a system kill reopens it, a swipe opens Chats. Not carded: it waits on
   other features' tickets (V1-23, `linking`'s link screens, V3-04, and `conversation`'s route case on both apps), and
   on slices 3, 6, 12, 13 and 14.
9. **iOS: going back is only the edge swipe** (V2-214). ios-engineer, Sonnet. Needs slice 1 and V3-05 (a pushed
   conversation to prove it in).
   - Files: the stack (where slice 1 put it), and `ios/Packages/Platform` if UIKit's
     `interactiveContentPopGestureRecognizer` must be reached; a SwiftUI modifier if one exists.
   - Done: in a conversation on the Simulator a mid-screen left-to-right drag does not pop and the reply drag works; the
     far-left edge swipe pops. `mise run check`.
   - Must not change: the edge swipe, the back button, any screen's gestures.
   - For `conversation`'s owner: V2-208 (the reply drag) relies on this setting; adding V2-214 to its needs is yours.
10. **The core: account status reads the lifecycle** (V2-216). core-engineer, Sonnet. Needs `linking` slice 7
    (`ObserveSyncStatus`, V2-177).
    - Files: `core/lifecycle/lifecycle.go` (one function value reporting away and offline, and a change signal),
      `core/account/status.go` (the overrides in Design's last item), their tests.
    - Done: L1 tests: after `Background` disconnects, every linked account reads `PAUSED`; a `Foreground` brings back
      the bridge's state; offline in the foreground reads `WAITING_FOR_NETWORK`; `UNLINKED` wins over both; each
      change emits once on `ObserveSyncStatus` with no store write. `mise run check`.
    - Must not change: the bridge-state mapping `linking` slice 7 builds, any lifecycle call's behaviour.
11. **The core: the pass and the disconnect through bridgev2's own methods.** core-engineer, Opus, risk high (two
    carried upstream patches). Carded when V2-28 re-homes them (What is wrong).
    - Files: V2-88's mautrix-go copy (the next patch numbers), `core/lifecycle/lifecycle.go` (`runBackgroundSync`
      calls the new `UserLogin` method; `disconnectAccounts` calls the repeatable `UserLogin` disconnect), the patch
      list with each PR link or "awaiting O-2".
    - Done: judged first by RFC §5.3's steps; the lifecycle L1 tests pass unchanged, plus one showing a second
      `Background` after a `Foreground` stops the unknown-error reconnect. `mise run check`.
12. **The core: every account a link opened is the lifecycle's to close** (V2-507). core-engineer, Opus, risk high
    (which connections open and close, under the turn, with a caller that is not a lifecycle call). Needs nothing open.
    - Files: `core/lifecycle/lifecycle.go` (`connected` as the set of open accounts, `away`, the link's report),
      `core/account` (`account.go`, `link_run.go`'s `completed` step reporting through one function value),
      `core/core.go` (the wiring), their tests, `core/flows/appsends`, and `core/harness/app` if the test needs a
      link split around a `Background`.
    - Done: failing tests first. In `core/flows/appsends`, two cases: a link with no `Foreground`, then `Background`;
      and a link completed while away. In each, `Send` leaves `WAITING_NETWORK` with nothing at the phone, then the
      phone takes it once after `Foreground`. In the lifecycle table, a `Foreground` never
      connects a connected client and a link completed while away is disconnected at once. One L1 test shows a link
      completing during `Close` does not deadlock. As its own commit, the table sleeps `later` only when a case has
      steps after its concurrent calls. `mise run check`.
    - Must not change: the schema, every bound, V2-179's outbox hold and release, `startAppSends`' setup, and the
      flows that link with no `Foreground` (the account stays connected until the first `Background`).
13. **iOS: after a system kill, the last chat** (V2-508). ios-engineer, risk high (a chat key on disk; the security
    engineer reviews). Needs slice 1 (built).
    - First: a scratch probe outside the repo shows `@SceneStorage` survives a background-and-terminate on the
      Simulator and not a swipe in the app switcher; if not, stop here.
    - Files: a new type in `ios/Packages/Platform` that owns the file (marker and encoded `Route.Conversation`), its
      tests, `ios/App/RouteStack.swift` and `TelephoneApp.swift` (the scene's marker, the restore before the first
      frame).
    - Done: Swift Testing over a temporary directory: a launch reads and deletes the file; a matching marker restores;
      no marker, another marker or an unreadable file restores nothing; back to Chats deletes it; a chat the core no
      longer has opens Chats; a launch that never opens the stack leaves no file. `mise run build:ios`,
      `test:platform:ios`, `mise run check`.
    - Must not change: no chat key in scene storage, `UserDefaults`, a log or the restoration archive; `DataDirectory`;
      how screens push; no lifecycle call.
14. **Android: after a system kill, the last chat** (V2-509). android-engineer, risk high (as 13). Needs slice 13
    as its reference.
    - Files: `android/app`'s `RouteStack.kt` (the marker in its `SavedStateHandle`), `MainActivity.kt`, a new class
      owning the file in `noBackupFilesDir/core`, tests in `app/src/test`.
    - Done: slice 13's tests, in Kotlin; on the emulator a background kill and a swipe from Recents, with no chat open,
      both open Chats. `mise run check` and `check:android`.
    - Must not change: the backup settings and rules, the stack in the activity's `ViewModel`, routes' saved state
      keyed by number, no chat key in saved state.
