---
id: background-catch-up
kind: feature
owner: ios-engineer
status: building
---
## Outcome

"I put my phone down with the app in the background and come back hours later. My chats already show what came in,
with nothing to wait for. The 'n of m messages read' count for my Space has gone up, and a chat I set to load everything
reaches further back. Overnight on the charger it does the most. On Android it carries on after I swipe the app away.
On iOS a swiped-away app waits until I open it again, because iOS allows nothing more. When I start something big
myself, like loading a chat's whole history, and then leave the app, my phone shows it moving until it is done."

Background work must never cost the person anything they would notice. Work the app does on its own shows nothing: no
banner and no notification. Work the person started on screen (a link's import, a chat's "load everything", and the
memory import when its chats are shared or it is resumed) shows the system's own progress while the app is closed:
iOS's progress banner (`BGContinuedProcessingTask`, iOS 26), and from Android 14 (API 34) a user-initiated job's
notification. It shows the core's numbers, and it stays until the work is done, the person cancels it, or the OS ends
it, for hours if the memory import needs them (owner, 2026-12-07). Below those versions that work runs quietly, as the
app's own does. No message shows twice or goes missing. The phone never logs a crash at suspension.

**Proof.** On the owner's iPhone with the free-provisioned build (V1-23) and on the Pixel, each linked to the test number
(D8), with WhatsApp primary on the `telephone-wa-primary` emulator. Each device has one chat in a Space with the test
grant (BI-8) and one chat switched to full sync:
1. **Two nights.** In the first, the app is backgrounded (not swiped) and the phone is locked and on its charger. In the
   second, the phone is off the charger. The emulator sends 20 messages over each night into three chats.
2. **Opening in the morning.** The chat list shows all 60 on the first frame after the launch screen, with the right
   unread counts and none twice. Before opening, HI-4's count is higher than at bedtime. The full-sync chat's
   "back to <date>" (history-ring) is earlier than at bedtime.
3. **Android only.** A third night with the app swiped away gives the same result.
4. **Recorded in the closing commit's body, from the core's log (counts and times, never content).** The core's logger
   writes JSON lines to os_log and logcat (`core/core.go:44-48`), and slices 2 and 3 add one line per Wake. Record the
   wakes each OS granted per night, by kind. For each wake: its length, the messages it fetched, the windows it uploaded, and the
   time from the end signal to the answer. Also each device's crash list (no `0xdead10cc`, no watchdog kill) and the
   battery the OS charges to the app overnight.
5. **iOS, swiped away.** The log shows no wake at all, which confirms the Outcome's iOS sentence instead of assuming it.
6. **Work a person started.** On another evening, off the charger, on each device: tap the full-sync chat's "load
   everything", then leave the app. The iPhone shows the progress banner and the Pixel the job's notification, with the
   numbers the chat's "back to <date>" shows, moving while the app is closed; the run's log line names it as handed
   over. Opening the app and leaving it again keeps it showing. Record how long it showed, how it ended (done,
   cancelled, ended by the OS) and, if it ended before the work did, that the next quiet run carried on.

Blocked today by:
- `app-lifecycle`'s adaptors (its slices 1, 3, 4 and 6). No app starts a core.
- `sign-in` and `linking`. No session and no v3 link on a device.
- `memories` slice 20. Nothing counts HI-4.
- `history-ring` slices 7 and 9. No drawer, and the full-sync pace is unmeasured.
- V1-23. No build on the owner's iPhone.

Slice 6 measures what can be measured before then.

## Design

**As built today.**

- **Core: one Wake shape** (`core/lifecycle/lifecycle.go#Service.Wake`). A Wake with no doorbell is a *refresh*:
  - it disconnects any account still marked connected;
  - it connects every account for `refreshFor` (20 s);
  - it disconnects, gives the turn back, and runs one `Sync.Pass` (`windows.go#uploadWindows`);
  - that pass plans what arrived and uploads at most `passUploads` (8) due windows (`core/sync/sync.go:16`).

  The shape copies bridgev2's `RunOnce` no-account branch, which the chief architect ruled (batch 4, item 1). Tests:
  `lifecycle_test.go#TestEachLifecycleCallDrivesTheAccounts`, `windows_test.go#TestTheLifecycleDrivesTheMemoryWindows`
  and `#TestAWakesPassLeavesTheTurnFree`. No `core/flows` test drives a Wake.
- **A Wake with no deadline does nothing.** A missing deadline reads as 1970 (`lifecycle.go`, Wake's doc). The schema
  has the rest since V2-326: `WakeRequest.deadline` is `optional`, and `WakeKind` (`DOORBELL`, `REFRESH`, `LONG`) is
  generated (`schema/core/v1/lifecycle.proto`); the core does not read the kind yet (V2-359).
- **In the foreground a Wake does nothing** (`runWakeTurn` returns while `l.foreground` is set).
- **Only Foreground ends a Wake.** It does so through the sent count (`countSentCall`). A Background with no deadline
  waits for the turn up to `stopBound` (7 s, V2-207), and `core/api`'s `Call` cannot be cancelled
  (`core/api/api.go:64`).
- **What runs while the process runs, whatever the lifecycle says.** `bridge.Open` starts bridgev2's backfill queue and
  `RunHistory` as goroutines (`core/bridge/bridge.go:438-439`):
  - pairing's buffer drains from `whatsapp.sqlite` with no connection;
  - a full sync asks the phone over the connection, and backs off while offline, doubling up to `Step`, an hour
    (`core/bridge/history.go:184-218`);
  - nothing wakes a backing-off worker when a connection returns.
- **Memory windows are rows, not files.** `upload` holds the window's message rowids (`core/store/0006_upload.sql`), and
  `BuildWindowUpload` builds the request at upload time (`core/sync/upload.go:80`). The session token is attached by the
  core's own interceptor from the keychain (`core/sync/client.go:166`). Only the foreground loop (`Sync.Run`, started by
  `Foreground`) uploads continuously.
- **Server.** Nothing of this feature's own. Windows are processed apart from the connection (RFC §7.3), so the phone may
  sleep as soon as an upload is accepted.
- **Apps.** Nothing exists:
  - no `UIBackgroundModes`, no `BGTaskSchedulerPermittedIdentifiers` and no `BGTaskScheduler` in `ios/`;
  - no WorkManager dependency in `android/`.
  - v1's iOS app had no background task either. v1's Android
    `packages/client/messenger/modules/connector-runtime/android/.../BackgroundSync.kt` is the reference for a worker:
    unique work, a network constraint, and `onStopped` ending the drain. It is on the archive branch.

**The design this file commits to.**

1. **Two kinds of background run, both a Wake with no doorbell.**

   | Kind | Purpose | iOS | Android | Ends |
   | --- | --- | --- | --- | --- |
   | Refresh | catch-up: fetch what arrived, notify it (`notifications`' notify pass runs in every Wake), plan and upload | `BGAppRefreshTask`, `earliestBeginDate` unset, so iOS picks the time | unique periodic `CoroutineWorker` at WorkManager's minimum interval, network required | on its own, by the core's `wakeBound` (shared with doorbell Wakes) |
   | Long | imports: pairing's buffer, full syncs, the memory import | `BGProcessingTask` that needs a network and external power | unique one-time `CoroutineWorker` that needs a network and charging, not expedited | when nothing is left, or by a `Background` the end callback sends |
   | Long, a person started it | the same long Wake, for work started on screen: a link's import, a chat's "load everything", the memory import when its chats are shared or it is resumed | `BGContinuedProcessingTask` (iOS 26), submitted at the person's action; the system's progress banner | from API 34, a user-initiated job (JobScheduler) with its notification, started at the person's action; below 34 nothing more than the quiet long run | as the long run, and the app's leaving hands it the foreground's connections (Design 8) |

   The last row is the chief architect's (2026-12-08) on the owner's (c): one long Wake, two hosts, so the core has one
   run and the OS decides only how visible it is. The banner's numbers come from a core query (slice 9), never from a
   count in Swift or Kotlin. A continued task or job is submitted only from the person's action on screen, whatever
   the platforms allow. When one ends before its work does, the quiet runs carry on; it is not submitted again from
   the background until slice 6 says whether it may be.

   - **Why power for the long run.** A night on the charger is when a backlog of thousands of windows can move without
     costing battery the person sees. Also, from memory, iOS lifts its CPU monitor for processing tasks on external
     power (slice 6 confirms). It is one constraint per platform, so it is cheap to drop if slice 6's numbers say
     off-charger nights are needed.
   - **Why no expedited work and no foreground service on Android.** `ANDROID_MIN_SDK` is 24 (`mise.toml:28`). From
     memory: below API 31, expedited work runs as a foreground service with a notification, and a plain worker gets
     about ten minutes and shows nothing. Slice 5 confirms both against the WorkManager docs.
2. **The core decides; the apps only map.**
   - The adaptor asks the OS for both runs on each move to the background (`scenePhase` `.background`, ON_STOP), never
     on the `Background` an end signal sends. Each launch handler asks for its next run first.
   - A run sends `Wake(kind)`, with no deadline, because neither OS states one up front. Every Wake names its kind
     (`REFRESH`, `LONG`, or a doorbell's with its payload); one that names none does nothing (ruled).
   - A long Wake with nothing to do answers at once, so asking always costs a launch and nothing more.
   - **The adaptor never waits for a long Wake's answer before its next call.** A long Wake gives the core's turn back
     while it runs (Design 3), so the core already orders what follows it; held behind it in the adaptor, a
     `NetworkChanged`, a refresh or an Android doorbell would wait for hours. Calls still reach the transport in event
     order. This is `app-lifecycle`'s rule 1 gaining a second exception beside the end signal's (that file is also
     mine; it says so at its next return), and slices 4 and 5 build it.
   - No Swift or Kotlin holds an interval, a bound or a count. WorkManager's minimum is the platform's own constant.
3. **The long Wake** (core). The turn is held only to connect and to disconnect, as a Wake's pass already runs outside
   it (`TestAWakesPassLeavesTheTurnFree`):
   - under the turn: it disconnects any stale connection, connects every account, and gives the turn back;
   - beside the turn: it runs the windows loop away from the foreground (`Sync.Run` without the live upload's wait for
     its summary), and waits until one of three things happens. Either nothing is left (no window is due, no chat is
     in a full sync short of its start, and no chat has `history.pending`), or a `Background` or `Foreground` ends it,
     or a stated deadline passes;
   - under the turn again: it disconnects, unless a Foreground ended it, and answers as the quiesce gate allows.

   **A Wake sent while a long Wake holds the connections** (a refresh launched beside a processing task, or an Android
   doorbell) finds them live and keeps them: it disconnects nothing, connects nothing, and runs no background sync,
   which would open a second connection to an account that has one (a second WhatsApp connection replaces the first).
   It runs only its pass and answers. A doorbell's messages arrive on the long Wake's connection and notify by
   `notifications`' live pass, which runs in any lifecycle state. Today `runWakeTurn` disconnects whenever an account
   is marked connected, which is right only when nothing holds the connections; slice 3 tells the two apart.

   Meanwhile `NetworkChanged` takes the turn as usual. Back online while a long Wake holds connections, it resets them,
   as in the foreground, since a connection made on the old network is dead. Offline, it records that and waits.
   Bridgev2's queue and the full-sync workers run because the process does; the long Wake gives them a connection and
   the time.
4. **The end signal is `Background`.**
   - iOS: the task's `expirationHandler`. Android: the worker's `onStopped`.
   - Each sends `Background` with no deadline. That ends every refresh and long Wake sent before it, as `Foreground`
     does, but never a doorbell Wake: a doorbell's message must still be notified.
   - The adaptor sends it at once, as it does `Foreground`, since it must end a Wake that has not answered
     (`app-lifecycle`'s rule 1 gains this exception, ruled). While the app is on screen it sends none: `Foreground` has
     ended the run already.
   - A `Background` that takes the turn while the core is already away holds no grace and disconnects at once
     (ruled), so it never spends `backgroundGrace` inside an expiration handler, whichever of it and the ended Wake
     gets the turn first.
   - A Background with no deadline waits for a busy turn up to `app-lifecycle` slice 5's `stopBound` (7 s, V2-207,
     landed), so it answers only after the ended Wake has disconnected. It still answers as soon as its work is done, so
     `stopBound` only caps the wait.
   - The ended Wake disconnects and gives the turn back. The `Background` then takes the turn, finds nothing connected,
     and answers.
   - Only then does iOS's handler call `setTaskCompleted`.
   - No new call, and no cancellable `Call`.
5. **Cold launch in the background.**
   - iOS launches the app for a task with no scene. `App.init` registers both identifiers with `BGTaskScheduler` before
     it sends `Start`, since from memory registration must happen before launch ends (slice 4 cites Apple's page).
     `Start` answers before any Wake (app-lifecycle's rule 3).
   - A `Start` that fails in a background launch completes the task as failed and shows nothing.
   - No `scenePhase` becomes `.active`, so no `Foreground` is sent.
6. **Where it lives.**
   - iOS: `ios/Packages/Platform/BackgroundRuns.swift`. It submits requests through a protocol over `BGTaskScheduler`,
     so its tests use a fake, and it runs a task by calling `LifecycleAdaptor`.
   - `ios/App` keeps only the registration and the `Info.plist` and `project.yml` entries.
   - Android: `android/app`'s `BackgroundRuns.kt` and the two workers.
   - `notifications`' fallback, "expedited work sends a refresh Wake", enqueues the same refresh worker. That is its
     second user, so this feature builds the worker once.
   - The run a person started: iOS `ios/Packages/Platform/StartedRun.swift` over a protocol for the continued task, so
     its tests use a fake; Android `android/app`'s `StartedRunJob.kt`, a `JobService`. Each runs only through the
     adaptor and reads only slice 9's query.
7. **The data directory stays the app's own** (app-lifecycle's design), so a run's open transaction at suspension cannot
   cause `0xdead10cc`. Once `notifications` moves it into the App Group, every Wake needs the quiesce gate (`notifications` slice 9, V2-335).
   That gate is `notifications`' to build, and it covers both kinds.
8. **The hand-over: a run a person started outlives the screen.** The chief architect's first constraint (2026-12-08):
   when the app leaves the screen with a user-started run held, the foreground's run passes to the long Wake with no
   `Background` disconnecting in between.
   - **Starting.** The person's action reaches the core as today (`SetHistorySync` to full, a link that starts its
     import, sharing or resuming the memory import), and the core marks that work as started by a person. Slice 9's
     query reports it: whether such a run is going, its numbers, and a mark that changes each time a person starts
     work. The adaptor submits the continued task (iOS) or schedules the user-initiated job (Android, API 34 and
     later) when that mark changes while the app is on screen, and never for a run the query already reports at
     launch, so only a person's action submits one and no screen starts machinery (RFC §5.6). One held task or job
     covers all such work: a second action while one is held submits nothing new.
   - **On screen** the adaptor holds the task and sends no Wake: the foreground's connections and loops do the work.
     The banner follows the query, and the query's "done" completes the task.
   - **Leaving the screen with the task held**, the adaptor sends `Wake(LONG)` with no deadline in place of the scene's
     `Background`, and begins no `beginBackgroundTask` (the held task keeps the process running). In the core, a long
     Wake that takes the turn while the core is in the foreground is the hand-over:
     - it stops the search rebuild and the foreground uploads, as `Background` does, and marks the core away;
     - it disconnects nothing and connects nothing: the foreground's connections, the outbox and bridgev2's queues
       carry on;
     - it gives the turn back and runs as Design 3's long Wake from there, ending when nothing is left, by the end
       signal, or by a stated deadline;
     - if nothing is left when it takes the turn, it ends as the `Background` it replaced would have: `backgroundGrace`,
       then disconnect, a `Foreground` keeping the connections.
   - **Why a Wake in place of the Background.** A `Background` from the foreground holds its grace and disconnects,
     and a long Wake after it would reconnect every account: a second connect and a second offline sync for nothing.
     A Background that spared the long Wake would need an exception to "a `Background` ends every refresh and long
     Wake sent before it" and a way to tell a scene's Background from an end signal before the turn. The Wake needs no
     new call or field: today a Wake in the foreground does nothing, and only `LONG` changes.
   - **Ending.** The task's expiration (iOS, the banner's cancel included if slice 6 confirms it arrives there) or the
     job's `onStopJob` is the end signal (Design 4): off screen, a `Background` with no deadline sent at once, which
     ends the handed-over Wake; the task completes after its answer. When the query says the person's work is done
     while the app is off screen, the adaptor sends the same end signal and completes the task as done, even if other
     work is left, which waits for the quiet runs. On screen no long Wake runs, so the adaptor sends nothing and only
     completes the task.
   - **Back on screen.** `Foreground` ends the handed-over Wake, as it ends any (ruled), and the connections stay. The
     adaptor keeps holding the task, whose work is not done, and the next leaving hands over again, so the banner lasts
     across visits. The adaptor completes a held task on the query's "done" or on an off-screen answer, never on an
     answer a `Foreground` caused.
   - **Ordering.** The hand-over Wake is a long Wake, so the adaptor never awaits its answer (Design 2). If a
     `Foreground` arrives before the adaptor has handed it to the transport, it is dropped, as rule 2 drops a queued
     `Background`; the core already makes a Wake sent before the latest `Foreground` do nothing.
   - **Below API 34, or with no task held,** leaving the screen sends `Background` as today, and the quiet long run
     carries the work.

**Boundaries.**
- `notifications`: doorbell Wakes, the extension, the App Group, the quiesce gate, and the notify pass. Before O-6 no
  APNs doorbell exists (D7), so on iOS the refresh is the only way a message notifies with the app closed: minutes to
  hours late, as RFC §5.8's fallback says.
- `history-ring`: the full-sync workers and their pace. The long Wake gives them a connection and time; it promises no
  rate (its slice 9 measures one).
- `memories`: the importer's pause, share and coverage (its slices 19 and 20). The long Wake only runs the loop.
- The actions that start work a person sees running (`history-ring`'s "load everything", `linking`'s import,
  `memories`' share and resume) stay those features'. Slice 9 only marks them as started by a person and sums their
  own numbers for the banner.
- `app-lifecycle` (also mine): the adaptor, its ordering rules, and Background's semantics.
- `whatsapp-fidelity` slice 18 owns `core/flows/catchup` (arrival once after Background, offline or closed). This
  feature's flows go in `core/flows/background`.

## What is wrong

- **Chief architect: delete the background `URLSession`** (RFC §5.6's Background row, "hand pending windows to the
  background uploader", and its Long import row; V4-13's third note).
  - No window file exists to hand over. A window is a row of rowids, built into a request only at upload time
    (`0006_upload.sql`, `upload.go:80`).
  - To build one, the core would have to write each window's raw content to a second file outside core.sqlite, and put
    the session token into `nsurlsessiond`'s request.
  - The app would then hold a second server client in Swift, against RFC §5.7's "the core is the only server client" and
    `sign-in`'s "no `URLSession` in app code" (`plan/features/sign-in.md:426`). The receipt would come back to a process
    that has to start the core to record it.
  - The gain is unmeasured. The server already processes apart from the connection, so an upload is done once accepted
    (§7.3).
  - Deletes: the uploader, the window files, and both RFC phrases. The long Wake uploads instead.
  Ruled (chief architect, 2026-12-04): accepted. Checked: a window is a row of rowids built into a request only at upload time (`0006_upload.sql`, `upload.go#uploadWindow`), and the token is attached by the core's own interceptor (`client.go:166`), so a background `URLSession` would need a second copy of raw content outside core.sqlite, a token handed to `nsurlsessiond` and a second server client in Swift, against RFC §5.7 and `sign-in` slice 9's must-not, for an unmeasured gain (principle 4). RFC in slice 2's commit: §5.4's `upload` line names the built columns, with no `file`; §5.6's Background row loses "hand pending windows to the background uploader"; its Long import row becomes the long Wake's (`BGProcessingTask` needing network and power, and one-time WorkManager work needing network and charging); and §5.6's bullet on window files goes. `BGContinuedProcessingTask` leaves the row with it and returns only if the Owner line picks (b) or (c). For the lead: V4-13's third note goes, and its `needs` moves as your V4-13 line says.
  Answered: the RFC edits are in V2-359's notes (slice 2), as ruled. V4-13 is dropped with its notes (its V4-13 line
  below). Since 2026-12-08 the `BGContinuedProcessingTask` part is superseded (the Owner line's ruling below), and the
  chief architect has already written the rows, the bullet and §5.4's `upload` line, so V2-359's RFC edit is only §5.6's
  adapter paragraph (its Notes say so).
- **Chief architect: a Wake needs a kind and may have no deadline.** BG tasks and WorkManager announce their end by
  callback, not with a time up front. Today a Wake without a deadline does nothing (Design).
  - Proposal: `WakeRequest.deadline` becomes proto3 `optional`, as app-lifecycle's ruled slice 2 does for Background.
  - Add `WakeKind kind` (`REFRESH`, `LONG`). A doorbell Wake leaves it unset, and `notifications` names its own kinds if
    their budgets differ.
  - The core bounds a `REFRESH` with no deadline by `refreshBound`, a Go constant beside `refreshFor` and below what iOS
    grants a refresh (about 30 s from memory; slice 6 measures it). This is batch-4 item 8's "one constant per
    mechanism".
  - A `LONG` has no bound of its own; Background ends it.
  - Item 8 gives the conversion to "the first Wake adaptor". Before O-6, the iOS refresh is likely first, so slice 1
    lands it for both features, and `notifications`' Wake slices build on it.
  Ruled (chief architect, 2026-12-04): accepted with a change, joining `app-lifecycle`'s Background-deadline ruling and batch-4 item 8, whose "first Wake adaptor brings the conversion" this is. Checked: the generated types require `WakeRequest.deadline`, an absent one reads as 1970 (`lifecycle.go#Wake`), and `notifications` slices 3 and 9 plan the same field with one `wakeBound`. Changes: (1) `WakeRequest` changes once, in this file's slice 1 (or in `notifications` slice 3 if that lands first, carrying the kind), and the other slice drops its `WakeRequest` lines; it may share `app-lifecycle` slice 2's commit, as you wrote. (2) Every Wake names its kind, a doorbell's included, so no behaviour hangs on an unset field. The legal combinations are a doorbell kind with its payload, and `REFRESH` or `LONG` with none. Until slice 2 an unset kind reads as today; from slice 2 the core does nothing for one, as it did for a missing deadline, and the existing lifecycle tests name their kind in that commit. The shape (an enum or a oneof) is the contracts engineer's (item 8), and `notifications` splits the doorbell kind only when measured budgets differ. (3) One bound, `wakeBound` (`notifications`' name, added by whichever slice lands first), ends a doorbell or refresh Wake that states no deadline. `refreshBound` comes only if slice 6 measures a refresh budget that differs, and `LONG` has none.
  Answered: `notifications` slice 3 (V2-326) is the one `WakeRequest` change and carries the kind, so slice 1 here is
  done by it and not carded again. `wakeBound` lands in `notifications` slice 9 (V2-335), which V2-359 (slice 2) needs,
  so slice 2 adds no bound. From V2-359 an unset kind does nothing and the existing tests name their kind.
  `refreshBound` is gone from this file; slice 6 re-cuts it only if the measured refresh budget differs.
- **Chief architect: `Background` ends every refresh and long Wake sent before it, as `Foreground` does.**
  - Today nothing but a Foreground ends a Wake.
  - An expiration handler has seconds to complete its task. A Background that waits for the turn behind a 20 s refresh,
    or a long Wake, overruns, and iOS kills the app. A Background with no deadline does worse: it gives up on a busy
    turn at once and answers before anything has disconnected (Design 4).
  - Proposal: `countSentCall` counts Backgrounds too, and a Background ends the refresh and long Wakes sent before it,
    never a doorbell Wake. It waits for the turn up to `stopBound` (app-lifecycle slice 5), then runs as today and finds
    nothing connected.
  - It adds no call. It changes `LifecycleService`'s doc and RFC §5.6's adapter paragraph ("Foreground ... ends a
    running Background or Wake" becomes "Foreground ends a running Background or Wake, and Background ends a running
    refresh or long Wake").
  - It needs no `Call` cancellation, which `api.go:64` rules out on purpose.
  - `stopBound` is cut from an Android measurement, and iOS's expiry lead is unmeasured until slice 6. That is safe
    either way, because the Background answers when its work is done, not at the bound. Slice 6 records the time from
    the end signal to the answer against the lead.
  Ruled (chief architect, 2026-12-04): accepted with a change, joining `app-lifecycle`'s `stopBound` (its slice 5) and `notifications`' two-process ruling (b), whose lock is released before `Background` answers. Checked: only a Foreground stops a call today (`countSentCall`, `makePreemptible`); `Call` is uncancellable on purpose (`api.go:64`); a refresh ended mid-hold disconnects under its own turn (`holdConnections`), but a long Wake holds its connections beside the turn. Changes: (1) a `Background` that takes the turn while the core is already away holds no grace and disconnects at once, so it never spends `backgroundGrace` inside an expiration handler, whichever of it and the ended Wake gets the turn first. (2) The adaptor sends an end signal's `Background` at once, as it does `Foreground`, since it must end a Wake that has not answered: `app-lifecycle`'s rule 1 gains this exception, and slice 4's "must not change the adaptor's five rules" yields to it. While the app is on screen it sends none, because `Foreground` has ended the run already, and rule 2 already drops a queued one after a later `Foreground`. Slices 4 and 5 test both. RFC §5.6's adapter paragraph in slice 2: "it awaits each call's answer before it makes the next, except `Foreground` and a run's end signal, which it sends at once: `Foreground` ends a running `Background` or `Wake`, and `Background` a running refresh or long Wake, never a doorbell Wake".
  Answered: V2-359 (slice 2) builds both changes, with the RFC sentence as ruled; V2-361 and V2-362 (slices 4 and 5)
  test the at-once end signal and that none is sent on screen. It needs V2-207 for `stopBound`, which is parked (the
  next line).
- **For `app-lifecycle` (also mine): slice 2 needs a bound on an end signal's wait for the turn, whichever way V2-207
  goes.** V2-207 is parked: Android freezes a cached app 10 s after it turns cached, so `stopBound` has at most ~7 s.
  Its options (a) and (b) keep a bound; option (c), "ON_STOP disconnects at once, as today", would land none, and an
  end-signal `Background` behind a busy turn would then still answer before the ended Wake disconnects. So whichever
  option `app-lifecycle` takes must bound a no-deadline `Background`'s wait for the turn; ~7 s is enough for that
  wait, since the ended Wake gives the turn back once it disconnects. If V2-207 closes with no bound, V2-359 stops
  (its notes say so) and the bound becomes a line here.
  Answered: V2-207 is done. A `Background` with no deadline ends by `stopBound`, 7 s (`lifecycle.go`), so V2-359 has
  its bound.
- **For `notifications`' owner (also mine): three collisions with the app-process Wakes.** `notifications` changes in
  each case. This feature's Wakes keep their shape.
  - **The live notify pass must run whenever the app process holds connections.** Today it runs in the foreground and
    the grace only (`notifications.md`, Design 4, "When the pass runs"). During a refresh or long Wake every account is
    connected and messages arrive live. On Android a doorbell Wake for one of them takes the turn, finds its account
    held by the long Wake and connects nothing (Design 3), so it finds nothing due, and without a live pass nothing
    notifies until the long Wake's end. Change: the live pass runs
    after each commit that wrote due rows while any account is connected, in any lifecycle state.
  - **The end signal must not cost a doorbell.** On Android, one process has one core, so a worker's `onStopped`
    Background could otherwise end a doorbell Wake queued behind it. This file's rule already spares doorbell Wakes;
    `notifications`' Wake slices keep it in their tests.
  - **On iOS, once the extension exists, a refresh or long Wake connects without the connection lock.** That lock is
    held from Foreground to Background only (`notifications.md`, Chief architect (b)). Change: every app-process connect
    takes it, a refresh's and a long Wake's included. When the extension holds it, the Wake connects nothing and runs
    only its windows. Until the App Group move, nothing here needs it.
  - Answered in `notifications` (its "three collisions" line): the live pass runs in any lifecycle state (its slice 8,
    V2-337); the app process never lets a `Background` end a doorbell Wake (its slice 9, V2-335, tests it); every
    app-process connect takes the lock (its slice 18b; batch 2 says it is RFC §5.8 item 2's own rule).
- **No long run exists.** RFC §5.6's "Long import → upload loop" has nothing behind it. A refresh moves at most 8
  windows, and `Sync.Run` starts only from `Foreground`. Slice 3 builds the long Wake (Design 3). This is inside the
  lifecycle that `app-lifecycle` owns, so it needs no ruling beyond the `kind` line above.
  Answered: carded as V2-360 (slice 3), with the rule for a Wake sent while a long Wake holds the connections.
- **For `history-ring`'s owner: a full sync sleeps out backoff it earned while disconnected.**
  - `runFullSync` doubles its wait on each failed backfill, "as each does while the login is offline", up to `Step` (an
    hour) (`history.go:184-218`).
  - After a Background, then, a worker can be asleep for most of an hour when the next Wake connects, and the Wake's
    minutes pass with the chat still.
  - Ask: a connect (`Foreground` or `Wake`) resets each worker's failures and wakes it. That code is `history.go`, so it
    is a slice `history-ring` cards. Slice 7's full-sync proof waits on it.
  - Until slice 9 there measures the phone's answer time, I promise no full-sync progress from a 20 s refresh, only from
    a long Wake (answering `history-ring.md:107` and `:170`).
  - Answered: `history-ring` cut it as its slice 15 (V2-229). Slice 7 here waits on it.
- **Defer `BGContinuedProcessingTask`.**
  - Apple's class reference confirms only that it is available from iOS 26. A secondary summary of WWDC 2025 says it
    must start from a person's explicit action in the foreground, shows system progress UI, and needs real progress
    reports. Unconfirmed against Apple's own guide.
  - On iOS 26 developers report its launch handler not firing and tasks expiring unpredictably (Apple forums threads
    801126 and 805554).
  - WhatsApp's totals are estimates (`history-ring`: `total_estimated`), so a full sync has no honest progress to report.
  - `linking`'s ruling asks me to propose it for pairing with its slice 10's numbers.
  - So it waits for those numbers and the Owner line below. Deletes it from V4-13's notes meanwhile.
  - Answered: the chief architect's `URLSession` ruling takes it out of RFC §5.6's Long import row (V2-359) until the
    Owner line picks (b) or (c); V4-13 is dropped with it.
  - Lifted: the owner picked (c) (2026-12-07), and the chief architect put it back in RFC §5.6 as the long Wake's
    second host (2026-12-08). The doubts above (the launch handler on iOS 26, what may submit one, whether the banner
    can be cancelled, how progress must move) are slice 6's facts now, and an estimated total is slice 9's to report
    honestly.
- **Owner: may work show itself while the app is closed?**
  - (a) No. Imports move only in quiet OS windows: refresh, and long runs on the charger. This is the meanwhile, and
    nothing to undo.
  - (b) For work the person started (a link's import, "Load everything"): on iOS the system's progress banner
    (`BGContinuedProcessingTask`), on Android a user-initiated job with its notification (API 34 and later only). Faster
    and visible, and it can be cancelled from the banner. About two sessions per platform; undone by deleting the
    request.
  - (c) (b) for the memory import too. That is a long, mostly unattended job, so its banner would sit for hours.
  - Ruled (owner, 2026-12-07): (c), for work the user started (iOS's progress banner, Android's user-initiated job),
    and for the memory import too, even when its banner shows for hours.
  - Chief architect: your `URLSession` ruling (2026-12-04) has slice 2's commit (V2-359) rewrite RFC §5.6's Long
    import row (`docs/architecture/rfc-v3.md` line 552) as the long Wake's, with `BGContinuedProcessingTask` out
    until this line picked (b) or (c). The owner picked (c): rule how the row names iOS's progress banner and
    Android's user-initiated job (the row names WorkManager), for the memory import too, before those slices are
    carded.
  - Ruled (chief architect, 2026-12-08): `BGContinuedProcessingTask` stays in RFC §5.6, and the part of my 2026-12-04
    `URLSession` ruling that took it out of the Long import row is superseded; the rest of that ruling stands. The row
    now names two hosts for the one long `Wake`, so the core has one run and the OS decides only how visible it is.
    Quiet runs stay on `BGProcessingTask` and WorkManager. Work a person started on screen (a link's import, a chat's
    "load everything", and the memory import when its chats are shared or it is resumed) runs under the system's
    progress UI: `BGContinuedProcessingTask` on iOS, and from API 34 a user-initiated job on Android (JobScheduler,
    with its notification). Below API 34 (`minSdk` is 24) the run stays quiet, as today. The banner's numbers come
    from the core's observed queries (RFC §8.4), never from a count in Swift or Kotlin. Our rule, whatever the
    platforms allow: a continued task or job is submitted only from the person's action on screen. When one ends
    before its work does, the quiet runs carry on; whether it may be submitted again from the background waits on
    slice 6, and until then it is not. Two constraints on your slices. First, how the adaptor hands the foreground run
    to the long `Wake` when the app leaves the screen with a user-started run held, with no `Background` disconnecting
    in between, is your design, in a lifecycle slice before the two platform slices. Second, those slices wait on
    slice 6's facts (the launch handler on iOS 26, free provisioning, whether the banner can be cancelled, Android's
    rules for these jobs); the RFC row names the mechanisms, and if a fact differs, the row changes in that slice. Since no background uploader or window file was ever built, the RFC now says so: the Long import row, the
    Background row's uploader, the window-file bullet and §5.4's `upload` line are written, and V2-359's RFC edit is
    only §5.6's adapter paragraph, which lands with its behaviour. The Outcome's "No banner or notification of ours says that work is running" is now
    false, and yours to rewrite.
  - Answered: the Outcome is rewritten (quiet work shows nothing; work a person started shows the system's progress
    while the app is closed), with Proof step 6. Design 1 gains the row and Design 8 the hand-over. The lifecycle
    hand-over is slice 8 (V2-517), carded now; the query, iOS and Android slices (9 to 11) wait on slice 6's facts
    (V2-518, V2-519) and are carded when those are in this file. V2-359's Notes now edit only the adapter paragraph.
- **Owner: what does cancelling the banner or the job's notification stop?**
  - (a) Only what shows. The work carries on in the quiet runs and whenever the app is open, as the chief architect's
    "when one ends before its work does, the quiet runs carry on" reads. This is the meanwhile, and slices 10 and 11
    build it.
  - (b) The work too: a chat's full sync switches back off, and the memory import pauses (`memories`' pause). A link's
    import cannot stop, since pairing's buffer must drain, so it would carry on quietly as in (a). That is a core
    slice beside slice 9, about one session.
  - Slice 6 first confirms that a person can cancel each at all.
- **V4-13's done condition and edge.**
  - "A long import advances across backgrounding on both platforms, with the numbers recorded" names no device, account
    or number. The Outcome replaces it.
  - V4-13 `needs: V3-11`, which dissolves (app-lifecycle, What is wrong). For the lead: point it at `app-lifecycle`
    slices 3 and 6 and at slice 1 here. V4-13 itself becomes slices 4 and 5.
  - Answered: V4-13 is dropped and replaced by V2-361 and V2-362 (slices 4 and 5). Their needs are what the ruling asks:
    V2-361 needs `app-lifecycle` slice 3 (V2-196), V2-362 slice 6 (V2-212), and both need V2-359, which needs slice 1
    (V2-326). V4-04, V4-09 and V4-11, which needed V4-13, now need V2-360, V2-361 and V2-362, since V4-13's
    "a long import advances" is V2-360's.
- **Facts from memory, each confirmed before anything rests on it** (slice 6):
  - whether a free Personal Team may sign `UIBackgroundModes` `fetch` and `processing` (V1-23 has not recorded it);
  - that iOS launches no background task for an app swiped away until it is opened again (the Outcome's iOS sentence);
  - the refresh's real budget and the expiration handler's lead time;
  - the CPU monitor lifted on external power, registration before launch ends, Android's ten-minute worker,
    expedited work as a foreground service below API 31, and user-initiated jobs from API 34;
  - for the run a person started (the chief architect's second constraint): that `BGContinuedProcessingTask`'s launch
    handler fires on the owner's iPhone on iOS 26; that a Personal Team can sign it and its identifier; whether the
    banner can be cancelled, and which callback that reaches; what iOS does to a task whose progress stalls, whether
    it keeps running while the app is on screen and after the app returns, and how long it may show; and Android's
    rules for a user-initiated job: its permission, being scheduled only while the app is visible, its network
    constraint, its notification's deadline, and how long it may run.

  BG tasks do not run on the Simulator: Apple's "Starting and terminating tasks during development" simulates a launch
  on a device only. So no iOS slice's done condition is a Simulator run of a task. Sequencing is proved in L1, and
  devices prove the rest.
- **Kept, with evidence:**
  - the refresh's shape. It is bridgev2's own `RunOnce` branch, and it is ruled. Slice 6 records whether WhatsApp's
    offline sync fits in `refreshFor`; if it ends in a few seconds, I propose ending the hold there.
  - the data directory outside the App Group for now (app-lifecycle's ruling), which keeps the runs clear of
    `0xdead10cc` until the quiesce gate exists.

## Slices

Every slice reads this file first. No slice puts an interval, bound or count in Swift or Kotlin, and none logs a message's
text or a chat's name. No recipe covers a background task or a worker yet (V3-07): where a slice names none, RFC §5.6 and
this file's Design are the recipe, and tests follow `add-test`.

1. **Schema: a Wake's kind, and its optional deadline.** Done by `notifications` slice 3, **V2-326** (ruled: `WakeRequest`
   changes once). Not carded here.
   - It gives `optional` on `WakeRequest.deadline` and a kind for every Wake: a doorbell (with its payload), `REFRESH`
     or `LONG`, none with a payload but the doorbell's. The shape, an enum or a oneof, is the contracts engineer's.
     An unset kind reads as today until slice 2.
2. **Core: Background ends a refresh or long Wake, and a Wake names its kind** (**V2-359**). core-engineer, Opus,
   `risk: high` (lifecycle ordering). Needs slice 1 (V2-326), `notifications` slice 9 (V2-335, `wakeBound`) and
   `app-lifecycle` slice 5 (V2-207, `stopBound`, parked).
   - Recipe: `add-test`, with a failing test first, in `synctest`.
   - Files:
     - `core/lifecycle/lifecycle.go`: `countSentCall` counting Backgrounds, which end the refresh and long Wakes sent
       before them; a `Background` taken while the core is already away (its `foreground` flag false) holds no grace;
       an unset kind does nothing; a
       `LONG` Wake answers at once until slice 3; the docs;
     - `lifecycle_test.go`, every existing test naming its kind;
     - first, in its own commit (schema first): `lifecycle.proto`'s comments and `mise run gen`;
     - then, with the behaviour, RFC §5.6's adapter paragraph (the ruling's sentence). The rows, the window-file
       bullet and §5.4's `upload` line are already written (chief architect, 2026-12-08).
   - It adds one log line at each Wake's end: kind, how it ended (done, deadline, Background, Foreground), its length,
     and the messages it stored. It uses `shared/logging`'s `Attr` methods, adding a count or duration method there if
     none fits.
   - Done:
     - a Background with no deadline, sent while a refresh holds its connections or waits for the turn, ends it, takes
       the turn, and answers with no account connected and no grace, well inside `stopBound`;
     - a Background never ends a doorbell Wake, nor a Wake sent after it;
     - a Wake with no kind does nothing;
     - the log line holds no attribute outside `Attr`'s keys (`logging_test`'s shape);
     - every existing lifecycle test passes.
   - Must not change: Foreground's rules, `refreshFor`, `wakeBound`, `stopBound`, or a doorbell Wake's behaviour. It
     adds no bound: a refresh with no deadline ends by V2-335's `wakeBound`.
3. **Core: the long Wake** (**V2-360**). core-engineer, Opus, `risk: high`. After slice 2.
   - Recipe: `add-test`. Flows in a new `core/flows/background` (doc in `background.go`) over `core/harness/app`,
     `core/harness/phone` and `core/harness/backend`.
   - Files:
     - `core/lifecycle/lifecycle.go`: the `LONG` branch. It connects under the turn, holds and runs the windows
       beside it, and disconnects under it again, as Design 3 says. A Wake sent meanwhile keeps the connections and
       runs only its pass. `NetworkChanged` resets the connections when back online while a long Wake holds them;
     - `core/lifecycle/windows.go`;
     - `core/sync/run.go`: `Run` takes whether it runs in the foreground and passes it to `Pass`, so away from the
       foreground no live upload waits for its summary;
     - a store read for "anything left", meaning a due upload, a full sync short of its start, or `history.pending > 0`,
       in `core/store/queries.sql`.
   - Done, each a flow test:
     - a long Wake with 30 due windows uploads all of them, more than `passUploads`;
     - with nothing left, it answers at once;
     - a Background ends it, and it answers with no account connected;
     - a Foreground ends it and keeps the connections;
     - a `NetworkChanged` during it takes the turn without waiting for the Wake to end;
     - a refresh and a doorbell Wake sent during it each answer with its connections still up, and no second
       connection is made;
     - pairing's buffer drains during it;
     - its end line (slice 2's) also counts the windows uploaded.
   - Must not change: the refresh, `Pass`'s live-first order, or anything in `core/bridge/history.go` (the kick is
     `history-ring`'s).
4. **iOS: the background runs** (**V2-361**, V4-13's iOS half). ios-engineer, Sonnet. After slice 2 and app-lifecycle
   slice 3 (V2-196).
   - Files:
     - `ios/project.yml`: `UIBackgroundModes` `fetch` and `processing`, and `BGTaskSchedulerPermittedIdentifiers`
       `computer.telephone.messenger.v3.refresh` and `.long`.
     - `ios/Packages/Platform/BackgroundRuns.swift`, over a `TaskScheduling` protocol and `LifecycleAdaptor`, and its
       tests.
     - `ios/App/TelephoneApp.swift`: registration in `App.init` before `Start`, and the requests on each Background.
   - Done, by Swift Testing with a fake scheduler and the generated `FakeLifecycleService`:
     - each move to `.background` submits both requests, the long one needing network and power, and an end signal's
       `Background` submits none;
     - a refresh launch submits the next refresh before it sends `Wake(REFRESH)` with no deadline, which waits for
       `Start`'s answer; a long launch likewise with `Wake(LONG)`;
     - an expiration sends `Background` with no deadline at once, while the Wake has not answered, and completes the
       task only after its answer;
     - no end-signal `Background` is sent while the app is on screen;
     - a `NetworkChanged` and a refresh's `Wake` sent while a `Wake(LONG)` has not answered reach the transport
       without waiting for it (Design 2);
     - a failed `Start` completes the task as failed.

     `mise run build:ios` and `mise run check` pass. Nothing is run on the Simulator.
   - Must not change: the adaptor's five rules beyond rule 1's two exceptions (the end signal, ruled, and the long
     Wake's, Design 2), or any lifecycle call outside `LifecycleAdaptor`.
5. **Android: the background workers** (**V2-362**, V4-13's Android half). android-engineer, Sonnet. After slice 2,
   app-lifecycle slice 6 (V2-212) and slice 4 (V2-361).
   - Files:
     - `android/gradle/libs.versions.toml` (WorkManager and `work-testing`, current stable);
     - `android/app`: `BackgroundRuns.kt`, `RefreshWorker` and `LongWorker`, each a `CoroutineWorker` calling the
       adaptor;
     - tests in `app/src/test`.
   - Behaviour:
     - unique periodic refresh work, `KEEP`, enqueued after `Start`;
     - unique one-time long work, `KEEP`, needing network and charging, enqueued on each ON_STOP;
     - `onStopped` sends `Background`, with no deadline, at once (rule 1's end-signal exception), and none while the
       app is on screen;
     - the adaptor never awaits a `Wake(LONG)`'s answer before its next call (Design 2);
     - neither worker is expedited.
   - Done:
     - tests with `TestListenableWorkerBuilder` and the generated `FakeLifecycleService` show each worker's Wake kind,
       the stop's Background sent at once and never on screen, and the waits for `Start`;
     - on a test emulator (`adb -s` always): find each worker's job id with `adb -s <serial> shell dumpsys
       jobscheduler`, filtered by the package, then run it with `adb -s <serial> shell cmd jobscheduler run -f
       computer.telephone.messenger.v3 <id>`, and its Wake line shows in logcat;
     - `mise run check` and `mise run check:android` pass.
   - Must not change: the manifest's backup settings, or `StrippingHandler`'s install order. Add no foreground service.
6. **Measure on devices.** Two tickets: iOS (**V2-518**, ios-engineer, after slices 3 and 4, V1-23 and `linking`
   slice 10, V2-398) and Android (**V2-519**, android-engineer, after slices 3 and 5, its iOS twin V2-518 and `linking` slice 12, V2-399),
   each with the device-lab engineer.
   - Record:
     - whether the Personal Team signs the background modes;
     - refresh launches per night, and each launch's budget up to expiration;
     - the expiration handler's lead time;
     - long runs per night, on and off the charger, and their length;
     - WhatsApp's offline-sync time within `refreshFor`;
     - Android's runs in Doze and after a swipe;
     - whether a swiped iOS app gets any launch;
     - the run-a-person-started facts in the "facts from memory" line. The product has no continued task or job yet,
       so these come from Apple's and Android's own pages, cited, and from a throwaway probe app (its own bundle id or
       package, built outside the product's targets and never committed) on the same devices.
   - Done when: the numbers are in this file's Design. `wakeBound` (or a `refreshBound` beside it, as ruled) and the
     refresh's hold are re-cut from them in a follow-up slice if they differ, and the "facts from memory" line is
     answered. A fact that breaks slice 9, 10 or 11 goes under What is wrong with what it changes, including RFC
     §5.6's row.
   - Must not: change product code, send a message, or log content.
7. **The Outcome's evidence.** ios-engineer. After slices 6, 10 and 11, `memories` slice 20, `history-ring` slice 9
   and its connect kick (slice 15, V2-229), and `notifications`' quiesce gate (V2-335) if the data directory has moved
   by then. Not carded: slices 10 and 11 have no tickets yet.
   - Run the Outcome's nights on both devices, put the numbers and crash lists in the commit body, and close the
     feature on it.
   - Must not change: product code. A failure here stops the slice and goes under What is wrong with its numbers. Send
     only from the emulator's primary, and log no content.
8. **Core: a long Wake sent from the foreground takes over its connections** (**V2-517**). core-engineer, Opus,
   `risk: high` (lifecycle ordering). After slice 3 (V2-360). This is the chief architect's lifecycle hand-over slice,
   before the platform slices.
   - Recipe: `add-test`, a failing test first. Flows in `core/flows/background` (slice 3's), over `core/harness/app`,
     `core/harness/phone` and `core/harness/backend`, in `synctest`.
   - Files:
     - first, alone (schema first): `schema/core/v1/lifecycle.proto`'s comments on `WAKE_KIND_LONG` and `Wake` say
       what a long Wake sent in the foreground does, then `mise run gen`. Comments only: no field, no call;
     - `core/lifecycle/lifecycle.go`: a `LONG` Wake that takes the turn while `l.foreground` is set is the hand-over
       (Design 8): it stops the search rebuild and the foreground uploads, marks the core away, keeps every
       connection, gives the turn back and runs as slice 3's long Wake; with nothing left it ends as `Background`
       would (`backgroundGrace`, then disconnect). Every other Wake in the foreground still does nothing. Wake's doc
       says so;
     - `core/lifecycle/windows.go`: the foreground loop hands over to the away loop with no upload lost or sent twice;
     - slice 2's end line names a handed-over run (one more `Attr`);
     - RFC §5.6, with the behaviour: the person-started row's core call becomes "the same long `Wake`, which the app
       sends in place of `Background` when it leaves the screen with the run held: it keeps the foreground's
       connections"; the adapter paragraph (slice 2's sentence) adds that the adaptor never awaits a long Wake's
       answer.
   - Done, each a flow test:
     - in the foreground with every account connected and 30 due windows, a `Wake(LONG)` keeps the connections (the
       phone harness sees no disconnect and no second connection), uploads all 30, and answers with none connected;
     - with nothing left, it holds `backgroundGrace` and disconnects, and a `Foreground` inside the grace keeps the
       connections;
     - a `Background` with no deadline sent during it ends it and answers with no account connected, no grace, well
       inside `stopBound`;
     - a `Foreground` during it ends it and keeps the connections, and a second `Wake(LONG)` after that takes them
       over again with no reconnect;
     - a `Wake(LONG)` sent before the latest `Foreground` does nothing;
     - a refresh, a doorbell Wake and a `NetworkChanged` sent during it behave as during slice 3's long Wake;
     - a refresh or doorbell Wake in the foreground still does nothing;
     - the end line carries only `Attr`'s keys.

     Existing lifecycle, `core/sync` and `core/flows` tests pass; `mise run check` passes.
   - Must not change: `Background`, `Foreground`, the refresh, the doorbell Wake, the long Wake sent while away, any
     bound, or the wire.
9. **Core: the run a person started, as a query.** core-engineer with the contracts engineer for the schema, Sonnet.
   After slice 6's facts, `memories` slice 20 (HI-4's count) and `history-ring`'s full-sync progress. Not carded until
   slice 6's facts are in Design.
   - Schema first: one observed query (RFC §8.4) reporting whether a run a person started is going, its numbers
     (done and total, with whether the total is an estimate) and a mark that changes each time a person starts work.
     Its place and shape are the contracts engineer's.
   - Core: `SetHistorySync` to full, a link's import starting, and sharing or resuming the memory import mark their
     work as started by a person; the numbers are those features' own (the chat's "back to <date>", pairing's buffer,
     HI-4), summed by the core.
   - Done: L1 tests that each start changes the mark once, that the numbers move as the harness phone and backend
     deliver, and that the query says done when the person's work is. Must not change those features' own queries.
10. **iOS: the run a person started shows its banner.** ios-engineer, Sonnet. After slices 4, 8 and 9, and slice 6's
    iOS facts (V2-518). Not carded until those facts are in Design.
    - Files: `ios/project.yml` (the continued task's identifier, as slice 6 found it must be written);
      `ios/Packages/Platform/StartedRun.swift` over a protocol for `BGContinuedProcessingTask`, with its tests;
      `LifecycleAdaptor` (the hand-over Wake in place of `Background`); `ios/App` only for registration.
    - Done, by Swift Testing with fakes: a mark change on screen submits one task, a run already reported at launch
      submits none, and a second change while one is held submits none; leaving with the task held sends
      `Wake(LONG)` and no `Background` or `beginBackgroundTask`; an expiration off screen sends `Background` at once
      and completes after its answer; the query's done completes the task off screen (after the end signal) and on
      screen; an answer a `Foreground` caused completes nothing; the banner's numbers are the query's. On the owner's
      iPhone, Proof step 6's banner shows. `mise run build:ios` and `mise run check` pass.
    - Must not change: the quiet runs, or the adaptor's rules beyond Design 2's and 8's.
11. **Android: the run a person started shows its notification.** android-engineer, Sonnet. After slices 5, 8 and 9,
    and slice 6's Android facts (V2-519). Not carded until those facts are in Design.
    - Files: the manifest (the user-initiated job's permission and the `JobService`); `android/app`'s
      `StartedRunJob.kt`; the adaptor (the hand-over Wake in place of ON_STOP's `Background`); tests in
      `app/src/test`.
    - Done: the same cases as slice 10 with the job in place of the task and `onStopJob` as the end signal; below API
      34 nothing is scheduled and ON_STOP sends `Background` as today; on a test emulator at API 34 or later (`adb -s`
      always), Proof step 6's notification shows with the query's numbers. `mise run check` and
      `mise run check:android` pass.
    - Must not change: the quiet workers, the manifest's backup settings, or `StrippingHandler`'s install order. Add
      no foreground service.
