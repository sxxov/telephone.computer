---
id: app-lifecycle
kind: feature
owner: ios-engineer
status: building
---
## Outcome

"I open the app and I'm in my chats. I take a call or switch to another app, come back, and I'm where I was, already
up to date. If I or the phone killed it, it opens to my chats again and nothing I sent is lost."

Proof, on the owner's iPhone with the free-provisioned build, and on the Pixel with the test number (D8), one real
WhatsApp account linked on each:
- a cold launch shows Chats with the rows the phone holds on its first frame after the launch screen: no spinner, and
  no colour step between the launch screen and the list (CH-12);
- twenty switches away and back, each under 30 s, keep the connection: a message sent from the other phone during
  the switch shows within 2 s of return, and no reconnect happens;
- away two minutes (disconnected), then back: the probe or the connect runs, and what arrived while away shows;
- a one-minute phone call taken mid-chat: back in the same chat, and new messages arrive;
- two kills, one a swipe from the app switcher and one during a send (`devicectl` or `adb shell am kill`): the app
  reopens per the Owner line below, and the send reads sent, failed or unknown, never gone;
- one night locked with the app in the background: no `0xdead10cc` in the device's crash list.

Blocked today by: V1-23 (no install on the owner's iPhone yet), `linking` (no link screens, so no real account in
v3), `chat-list` and `conversation` (V3-04, V3-05: no iOS conversation exists), and V3-09 (no journey harness:
`mise run test:ios-l6` runs only the binding's test). Slice 8 collects the proof once those land.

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
- `Background` stops the foreground loops, keeps the connections for `backgroundGrace` (30 s) ending
  `deadlineMargin` (1 s) before the request's deadline, then disconnects. With no deadline it disconnects at once
  until slice 5's `stopBound` bounds it.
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
  `background-catch-up`'s long Wake and run end signal. `Foreground` waking the outbox and sync is `sending`'s.

**Server.** Nothing. This feature never calls the server; the core's sync does, under `memories`.

**iOS (almost nothing).** `ios/App/TelephoneApp.swift` is a `WindowGroup` showing `ChatsScreen()`, a
`ContentUnavailableView` placeholder. No core is created; `InboxList` (`ios/Packages/Features/Chats/InboxList.swift`)
is built and drawn only in previews. `GoCoreTransport` (`ios/Packages/CoreBinding`) works and is tested on the
Simulator. There is no `PlatformHost`, no data directory, no adaptor, no `NavigationStack`, no Conversation feature,
no extension and no entitlements. Info.plist carries `TelephoneServer` from mise's env (`ios/project.yml`).

**Android (almost nothing).** `TelephoneApplication` installs the stripping handler only; `MainActivity` shows
`ChatsScreen()`. `GoCoreTransport` exists. No core is created, no host, no adaptor, no navigation library. The manifest
already has `allowBackup="false"` and both backup rule files (V3-11's C102 part, landed with the shell).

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
     (slice 2). The background task ends after the answer. Its expiration handler ends it, and from `notifications`'
     two-process design also releases the connection lock first (that ruling's (b)): the handler stays one named
     method for that. Android: ON_STOP's `Background` carries no deadline; the core bounds it by `stopBound`.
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
- **After a kill the app opens to Chats** until the owner rules (What is wrong). Navigation within a living process is
  kept by the stack's typed path, nothing more.
- **Account status reads the lifecycle** (answering `linking` slice 7's line). `SYNC_STATE_PAUSED` and
  `SYNC_STATE_WAITING_FOR_NETWORK` are the lifecycle's facts, not the bridge's: when `Background` or a `Wake`'s end
  has disconnected the accounts, every linked account reads `PAUSED`, and in the foreground after a `NetworkChanged`
  offline, every account not `UNLINKED` reads `WAITING_FOR_NETWORK` instead of `CONNECTING` or `RECONNECTING`.
  `UNLINKED` always wins. `core/lifecycle` hands `core/account` one function value reporting (away, offline) and a
  signal when either changes (proposal 0030 item 4), so `ObserveSyncStatus` emits on a lifecycle change with no
  database write. Slice 10 (V2-216).

## What is wrong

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
- **Owner:** after a kill, does the app reopen the chat that was open? (a) Always open to Chats: nothing kept, the
  default meanwhile, undone by adding (b) later. (b) Reopen the last chat after the system killed it, and Chats after
  a swipe-kill: Apple's state restoration convention; the chat key, an identifier, is kept in the data directory,
  never in iOS's restoration archive, which backups may hold; about one session, undone by deleting it. (c) Always
  reopen the last chat. `docs/product.md` is silent, so C150 makes it WhatsApp on iOS's behaviour, which nobody has
  recorded; one look on the owner's phone settles it.
- **A longer OS grant for a link in progress waits on numbers** (`linking`'s ruled line). The chief architect ruled
  that the adaptor's background task already keeps a link alive up to `backgroundGrace`, that a link waiting on the
  person may hold `Background` to the OS's deadline in the core, and that any OS mechanism granting more (as
  `BGContinuedProcessingTask` does for the long import) is a lifecycle row this file proposes with `linking` slice
  10's numbers. Nothing to card until those exist; I write the proposal then, if they show pairing dies at the OS's
  deadline with the person still mid-step.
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
- **Settled with V3-01's rewrite** (kept here as the record of why): V3-01's App Group line is superseded (Design);
  its L6 journey moved to slice 8, since V3-09's harness needs V3-05; the overrun count is dropped (both apps' lint
  refuses every log call, product.md T1, and the core answers `deadlineMargin` early by construction); the "no Swift
  names another server URL" check is dropped, and so is V3-11's Kotlin twin (each app has one `Start` call and no
  HTTP client of its own, RFC §5.7, and `tools/lint/tasks` and `tools/cmd/https` already hold the URL to mise's env); its extension notes moved to
  `notifications` slice 17; its `needs: V2-25` is removed, since nothing in the shell reads G2a's or G3's output; and
  the two status comments (`ios/App/TelephoneApp.swift:4`, `ios/Packages/Features/Chats/ChatsScreen.swift:3`) go in
  it.

## Slices

No recipe covers an app shell or a platform adaptor yet (V3-07). Where a slice names none, the RFC section it cites is
the recipe, as AGENTS.md says; tests follow `add-test`. Build order: 2, 7, then 1, 3, 4, 5, 6 (1 and 4 may run beside 2
and 7), then 9 and 10; 8 and 11 wait as each says.

1. **iOS: the app starts the core and opens on Chats** (V3-01, rewritten). ios-engineer, risk high (the
   keychain host and the data directory's protection are custody; the security engineer reviews).
   - Read: RFC §5.5, §5.6's table, §6.2, §6.3; this file's Design; v1's `LocalDatabaseDirectory.swift` (path above).
   - Files: new `ios/Packages/Platform` (`Package.swift`, `Platform.swift` with the package doc, `DataDirectory.swift`,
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
   every connection). Needs slices 1, 2 and 7.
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
5. **The core's `stopBound`, measured on Android** (V2-207, V3-11 (b), first half). core-engineer with the systems
   debugger and the Android engineer, Sonnet. Needs slice 2.
   - Do: measure how long a stopped app runs on the test devices before Android freezes it; then `stopBound` beside
     `backgroundGrace` in `core/lifecycle/lifecycle.go`, below the measurement and well above `probeDeadline` plus
     `deadlineMargin`, the measurement in the commit body; `Background`'s doc as batch-4 item 8 words it.
   - Done: an L1 test (`add-test`, synctest): a `Background` without a deadline, sent while a `Foreground`'s probe runs
     to `probeDeadline`, still disconnects, by `stopBound`. `mise run check`.
   - Must not change: iOS's path, which always states a deadline when it has one.
6. **Android: the lifecycle adaptor** (V2-212, V3-11 (b), second half). android-engineer, Sonnet. Needs slices 4, 5
   and 7, and slice 3 as the reference it copies.
   - Files: `android/app` (`ProcessLifecycleOwner` ON_START and ON_STOP, the default network callback, the adaptor),
     its test in `app/src/test` with the generated lifecycle fake and Turbine.
   - Done: the same five rules as slice 3, with ON_STOP sending no deadline; on the emulator a quick app switch leaves
     the app drawing. `mise run check`.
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
   record numbers and the crash list in the commit body, and close the feature on it. Not carded: it waits on the
   Owner line above and on other features' tickets.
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
