# 0058 · A Background without a deadline asks the host for the OS's time

**Status.** Accepted by the chief architect, 2026-12-19, with amendments, written into the text below (the ruling
closes the file). **Author.** iOS engineer, owner of `app-lifecycle`. **Tickets.** V2-570.

## Problem

The owner chose on 2026-12-17 to keep about 30 s on the iPhone after a switch away, the Outcome's line, through the
chief architect's option (c) in `plan/features/app-lifecycle.md`'s slice 3 ruling (2026-12-16). Today the iPhone keeps
6 s.

The core already runs the long grace when it is told the time. `Background` keeps the connections for
`backgroundGrace` (30 s), ending `deadlineMargin` (1 s) before the request's deadline. A `Background` the adaptor hands
over a second or more after the move carries now plus `backgroundTimeRemaining`, about 28 s, and gets it. What is
missing is the time for the usual `Background`, handed over at its event. At `.background` iOS states no finite
`backgroundTimeRemaining` yet: the Simulator (iPhone 17, iOS 27.0) read the largest finite value at the phase and 9 ms
later, and 29.3 s one second on. So that `Background` goes with no deadline, the core bounds it by `stopBound` (7 s,
from receipt), and a return after about 6 s reconnects.

Option (c) was worded as a core constant for iOS's time. Taken literally it breaks two rules. The core would branch
on the OS, and its number would be a guess at what iOS grants, measured on one device. RFC §5.6 and rule 4 forbid
both: the adapter "passes on the deadline the OS states and never picks one", and the core's own constant bounds only
an OS that states none. This proposal delivers (c)'s outcome without the constant. iOS does state the time, only
after the move, so the core asks for it once it is stated.

## Proposal

**Where the number comes from.** It comes from iOS's `UIApplication.backgroundTimeRemaining`, read when it is
finite, as now plus that time. It is the same read rule 4 makes at hand-off, and no code chooses it. The core caps
the grace at `backgroundGrace`, as today.

**How the core learns it.** It asks the platform host. `PlatformHostService` gains one method,
`ReadBackgroundDeadline`, that answers with an optional deadline: the time the OS states, at the moment of the call,
by which it may suspend the app. A `Background` without a deadline that holds the connections makes that call once,
under the turn, at `stopBound` less twice `deadlineMargin` after receipt (5 s). It gives the read until `stopBound`
less `deadlineMargin` (6 s), when the grace ends today. That is the latest read that can still change the outcome
while leaving the read its margin. The read is that late because iOS states its time only after the move. The call
is bounded, so on any answer the grace ends by `stopBound` less `deadlineMargin` from receipt, as today.
- A stated deadline replaces `stopBound`'s. The grace then ends at the earlier of `backgroundGrace` from its start
  and the stated deadline less `deadlineMargin`, and at once if that has passed, as for a deadline sent with the call.
- No deadline, a failed read or one that runs out leaves the bound as it is. The grace ends 6 s after receipt, as
  today.

The read has one caller, so it lives in `core/lifecycle`, not `core/host`, which holds the reads more than one part
of the core makes. The core makes the same call on every OS and branches only on the answer. It names no platform and
no network, and it holds no new number: the read's moment and limit come from `stopBound` and `deadlineMargin`, which
exist.
- **The contexts.** A Go context's deadline cannot move, so the `Background`'s preemptible context carries no
  deadline. The wait for the turn, the loops' stops and the read run under a child context that ends at `stopBound`
  less `deadlineMargin` from receipt. The grace, and everything after it, runs under a child bounded by the deadline in
  force after the read: the disconnect now, and later V2-335's quiesce and V2-339's lock release. Nothing after the
  grace runs under the stopBound context, which has expired by then.
- **Only within a grace.** The read happens only while the `Background` holds connections for its grace. One that
  carries a deadline makes no call. So does one that finds no account connected, or that takes the turn while the
  core is already away and so holds no grace (`background-catch-up` Design 4, ruled).
- **The order with the end signal.** V2-570's core commit does not wait for V2-359. Today no end signal is built, a
  refresh disconnects under its own turn, and the grace runs only while `connected` is set. So every no-deadline
  `Background` that is not a scene's finds no account connected and never reads. The one path that lets an end signal
  find accounts connected at the turn is the long Wake, which holds its connections beside the turn (the chief
  architect's 2026-12-04 ruling). V2-360, like V2-361 and V2-362, the end signal's senders, needs V2-359, which carries
  the already-away rule. V2-359's own test holds it: an end-signal `Background` taken while the core is already away
  asks the host nothing and holds no grace, because the already-away check comes before the grace. V2-340's handler
  end signal runs only after the grace it follows has disconnected.
- **A late turn.** A no-deadline `Background` still waits for the turn under `stopBound`, which `background-catch-up`
  slice 2 relies on. One that takes the turn after the read's moment reads at once, within what is left of its
  bound. With nothing left, it disconnects, as today.
- **Under the turn.** The read runs under the `Background`'s own context. The generated host client abandons a call
  when its context ends (`hostCall`), so a `Foreground` that ends the `Background` ends the read at once and takes the
  turn. The read holds no transaction (host.proto's rule). It holds the turn, and no lock that `Call` takes: not the
  `sent` mutex. iOS answers on the main thread, and the main thread hands a `Foreground` over through that lock, so
  holding the lock would hang the main thread until the read ran out. Wake's memory pass runs outside the turn because
  it waits on our server for an unbounded time; this read is one bounded call to the app.

The answers:
- **iOS.** `DeviceHost` takes an optional `BackgroundTime`, none by default. It answers from the same `BackgroundTime`
  the adaptor reads: now plus `backgroundTimeRemaining` while that is finite, and none otherwise. The rule moves from
  `LifecycleAdaptor`'s private `readBackgroundDeadline` to `BackgroundTime` (the rule of two). `DeviceHost` hops to the
  main actor for it, as host.proto allows. If the main thread is busy past `deadlineMargin`, the read runs out and the
  bound stands.
- **The extension.** Its `DeviceHost` has no `BackgroundTime`, since it cannot reach `UIApplication`, so it answers
  none. It is never asked in practice: the extension's core is never foregrounded and connects through
  `ConnectBackground` without setting `connected`. So `notifications`' end-signal `Background`, from
  `serviceExtensionTimeWillExpire`, holds no grace and asks nothing.
- **Android.** The host answers none: ON_STOP states no time. Android keeps `stopBound` = 7 s, a grace of about 6 s,
  as the owner ruled on 2026-12-07 (no foreground service). Its one change is a host call that answers at once, 5 s
  into the grace.

**The measurement the owner's iPhone gives**, in O-27's session, from the V2-570 branch's probe build, over five
switches away. The probe logs numbers only, and its logging is never merged, as slice 3's probe was not: both apps'
lint refuses log calls.
1. `backgroundTimeRemaining` at `.background`, right after `beginBackgroundTask`; then 1 s on; then at the host read,
   about 5 s on. Each reading is logged with now plus the time, to show that the stated deadline holds still.
2. The expiration handler's time against the stated deadline. The adaptor ends its task at the core's answer, so its
   handler never fires when the design works. So the probe begins a second task at `.background`, ends it only in that
   task's own handler, and logs the handler's time.
3. The grace the core kept (when the core disconnected, seen as the background task's end), and whether a return
   within it reconnects.

What happens if the measured number differs:
- **A different finite time** (20 s, or 29 s). Nothing in code changes, because the core reads the time live. The
  Outcome's iPhone line states the measured time. Above 31 s, `backgroundGrace` caps the grace at 30 s.
- **None at the read** (iOS states its time later than 5 s on a device). The grace stays 6 s. This returns to "What
  is wrong" for the chief architect and the owner, not to a later read: a later read would need `stopBound` raised,
  and Android's freezer holds that at 7 s.
- **A time stated at the move** (unlike the Simulator). The `Background` carries a deadline, and no read happens.
- **The expiration handler fires earlier than the stated deadline less `deadlineMargin`.** `deadlineMargin` is not
  the lever. Android's grace is `stopBound` less `deadlineMargin`, and the read happens at `stopBound` less twice it,
  so a larger margin shortens the owner's ruled 6 s and moves the read back toward the moment iOS states nothing. The
  answer is the OS's own signal, `notifications`' ruled end signal: the expiration handler sends an end-signal
  `Background` at once, which ends a running grace (V2-340 with V2-339). Until that signal is built, the iOS answer
  commit does not merge, and the number goes back to "What is wrong". The same signal, not a second read, is the
  backstop if iOS moves its deadline after the read.

## The RFC and feature-file words

Applied in V2-570's commits, three, in this order. Nothing outside this file and the feature file's "What is wrong" is
edited in the proposal's step.
1. **Schema.** host.proto's method and messages, `BackgroundRequest.deadline`'s comment, and `mise run gen`. Every
   implementer answers none, as the generated protocols require: iOS's `DeviceHost`; Android's `DeviceHost.kt` (its
   whole change); `core/harness/app`'s `Host`, with fields for a stated deadline, a stall and a failure; and codegen's
   dispatch test and goldens.
2. **Core.** The read and its L1 tests. `lifecycle.go`'s docs for `Background`, for the `host` field and for
   `stopBound`. The `stopBound` doc also says that the read's moment, `stopBound` less twice `deadlineMargin`, must
   stay after the time iOS states, so a change to either constant is checked again against the measurement. RFC §5.5
   and §5.6, and the Design's Core bullet. Neither device changes, because both hosts answer none.
3. **iOS.** The rule moves into `BackgroundTime`, and `DeviceHost` answers from it (above). Swift unit tests: none
   without a `BackgroundTime`, none while the value is the largest finite one, and now plus the time when it is
   finite. The adaptor's rule 4 tests stay unchanged. Also rule 4, the host bullet, the Outcome line with the measured
   N, and the measured result in "What is wrong". This is the one commit that changes the iPhone, so it carries the
   owner's iPhone numbers (V2-570's Done) and merges only with them. Commits 1 and 2 may merge before the iPhone
   session.

RFC §5.5's table, the Platform host row, becomes (its count, "~11", becomes "~12"):

> keychain, push token, notification post, background scheduling, the background time the OS states, open file, device
> security, time zone, store purchase hand-off

RFC §5.6's Background row, its middle clause, becomes:

> keep the connections for a grace of at most 30 s, ending before the deadline the OS states, with the call or later
> (below)

RFC §5.6, "One platform adapter", its second sentence becomes:

> It passes on the deadline the OS states as it hands the call over, and never picks one. Where the OS states none,
> as Android's ON_STOP and iOS's move to the background do, it sends none, and the core bounds the call by a
> constant of its own (§8.4). For a `Background` sent without a deadline that holds the connections, the core asks
> the platform host once, a margin before that bound ends, for the deadline the OS states by then. A stated deadline
> replaces the bound, as on iOS, which states its time only after the move. Without one, the bound stands, as on
> Android. The host passes on what the OS states, as the adapter does.

`schema/core/v1/lifecycle.proto`, `BackgroundRequest.deadline`'s comment, becomes:

> When the OS may suspend the app, as the OS states it as the adapter hands the call over: on iOS, now plus the
> background task's backgroundTimeRemaining while that is finite. An adapter never chooses one. Where the OS states
> none, it sends none. The core then bounds the call itself and asks PlatformHostService's ReadBackgroundDeadline
> once before that bound ends (core/lifecycle's Background).

`schema/core/v1/host.proto` gains:

> // ReadBackgroundDeadline answers when the OS may suspend the app, as the OS states it now, or none where it states
> // none. An implementation never chooses one.
> rpc ReadBackgroundDeadline(ReadBackgroundDeadlineRequest) returns (ReadBackgroundDeadlineResponse);

The request is empty, as `ReadTimeZoneRequest` is. The response holds `optional google.protobuf.Timestamp deadline =
1`, the shape of `BackgroundRequest.deadline` for the same fact, and no oneof: "none" and a failed read have one
consequence, that the bound stands. The Timestamp takes no sensitivity, as `deadline` and `sent_at` take none.

`plan/features/app-lifecycle.md`, the Design's Core bullet on `Background`, becomes:

> `Background` stops the foreground loops, keeps the connections for `backgroundGrace` (30 s) ending `deadlineMargin`
> (1 s) before the request's deadline, then disconnects. A missing deadline reads as `stopBound` (7 s, V2-207) after
> the call is received. For one that holds the connections, the core asks the host's `ReadBackgroundDeadline` once,
> `deadlineMargin` before that grace would end, and a deadline the host states replaces it (proposal 0058). iOS
> states its time only after the move, so the iPhone keeps the connections for the time iOS grants, capped at 30 s.
> Android states none, so its grace is 6 s, and the connections close before the freezer's 10 s whenever the
> `Background` gets the turn in time (What is wrong, ruled).

Rule 4 becomes:

> 4. iOS: `Background`'s deadline is now plus `backgroundTimeRemaining` while that is finite, and none otherwise
>    (slice 2). The adaptor reads it as it hands `Background` over, when the core starts to count. iOS states no
>    time at the move to the background (the Simulator, iOS 27.0, read none at the phase and 9 ms later, and 29.3 s
>    1 s on). So a `Background` handed over at its event goes without one, and the core asks the host for it before
>    its `stopBound` grace ends (proposal 0058). `DeviceHost` answers by the same rule, from the same
>    `BackgroundTime`. One handed over later carries the time iOS has stated by then. The background task ends after
>    the answer. Its expiration handler ends it, and from `notifications`' two-process design also releases the
>    connection lock first (that ruling's (b)): the handler stays one named method for that. Android: ON_STOP's
>    `Background` carries no deadline, and the host states none. The core bounds it by `stopBound` (7 s, slice 5),
>    so a return within 6 s keeps the connections and a later one reconnects.

The Design's host bullet gains:

> `ReadBackgroundDeadline` answers by rule 4's read on iOS, and none on Android and in the extension.

The Outcome's switch line becomes:

> twenty switches away and back keep the connection, each within the time iOS states less `deadlineMargin` on the
> iPhone (measured: N s) and under 6 s on the Pixel

## Cost

- One host method, so a schema commit with its generated code, and every implementer answering none.
- About 40 lines in `core/lifecycle`: the read, and the two child contexts.
- About 20 lines of Swift, where the read moves into `BackgroundTime` and `DeviceHost` answers from it. About 5 lines
  of Kotlin, where the host answers none.
- L1 tests in `core/lifecycle`:
  - A host that states a deadline at the read keeps the connections to it. The `Background` answers by that deadline
    less `deadlineMargin`, and nothing after the grace runs under the expired stopBound context.
  - A host that states none, fails or stalls leaves the 6 s. A stated deadline already past disconnects at once.
  - A `Foreground` during the read ends the read at once and keeps the connections.
  - A `Background` that carries a deadline asks nothing.
  - A no-deadline `Background` that holds no grace asks nothing.
  - One that takes the turn after 5 s reads at once, within what is left.
  - A stalling host in a synctest bubble is released when the test ends.
- Unit tests of the Swift host's answer (commit 3).
- An iPhone in the background stays connected for about 29 s instead of 6 s. The radio stays on longer, within the
  time iOS grants for exactly this.

## Considered

- **A core constant for iOS's time, picked by an OS that `Start` names** (option (c) as worded). It makes the core
  branch on a platform, and it fixes a number measured on one device that iOS may change.
- **A grace the app states at `Start`, from Info.plist or Swift.** That is a deadline chosen in Swift, and a guess.
- **The adaptor waits until the time is finite, by polling or by a timer, then hands `Background` over or sends a
  second one.** That is option (b), ruled out on 2026-12-16. It is a wait chosen in Swift, iOS gives no signal for
  it, and it widens the window a `Foreground` must close (rule 2).
- **Raise `stopBound` for every OS.** Android's freezer stops a cached app about 10 s after it leaves, so `stopBound`
  must stay at 7 s (slice 5's ruling).
- **Keep the connections for `backgroundGrace` with no bound, and let the expiration handler end the grace.** Android
  has no handler, so the core would need to know which OS it serves. On iOS the handler's timing is the OS's, so the
  core could be suspended mid-call, which RFC §5.6's "No lock at suspension" forbids.
- **The core reads the host at receipt, or polls it.** At receipt iOS states nothing yet. A poll's interval is a new
  number. One read, at a moment the existing bound fixes, is enough, because iOS's stated deadline holds still (the
  measurement's item 1 checks it).

## Cost to undo

Drop the read and the host method, and a no-deadline `Background` gets `stopBound` again: 6 s on the iPhone.

## Ruling (chief architect, 2026-12-19)

Accepted, with amendments, all written into the text above.

- **The host read replaces option (c).** The 2026-12-16 ruling held (c) back because, as worded, it needed the core
  to branch on the OS and to hold a number measured on one device. The owner's 2026-12-17 answer chose the outcome
  (about 30 s on the iPhone), not that mechanism. V2-570 asks for the number without a guess and without a branch,
  and the read gives both. The number is iOS's own, read live. The core makes the same call on every OS and branches
  only on the answer. It is the host and not a lifecycle call because only the core may choose when to ask, and it
  chooses from constants it already holds. Any other moment would be a wait chosen in Swift, which is option (b).
  RFC §5.6's principle, to pass on what the OS states and never pick, now covers the host as well as the adapter.
- **The method, its moment and its bounds** stand as proposed. They hold no new number. C152 locks the RFC except
  through a proposal, and this is that proposal. Two sentences of §5.6 change.
- **The amendments.**
  - The contexts are two children, because a Go context's deadline cannot move.
  - The read holds no lock that `Call` takes.
  - The order with the end signal is as written above. V2-570 does not wait for V2-359, whose Done holds the
    already-away case.
  - `deadlineMargin` is not the lever for an early expiration handler. The handler's end signal is.
  - The probe times the handler with a second task, and its logging is never merged.
  - The work goes in three commits, in order, and only the third, carrying the iPhone's numbers, changes the iPhone.
  - The RFC words are narrowed to a `Background` that holds the connections, and "within a second" becomes "only
    after the move".
  - The extension's end-signal `Background` is named.
  - The L1 tests are listed.
  - V2-359's Done line and O-27's measurement note are the delivery lead's plan edits, landed on main.
