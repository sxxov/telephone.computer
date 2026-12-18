# 0058 · A Background without a deadline asks the host for the OS's time

**Status.** Proposed, 2026-12-19, for the chief architect. **Author.** iOS engineer, owner of `app-lifecycle`.
**Tickets.** V2-570.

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
an OS that states none. This proposal delivers (c)'s outcome without the constant. iOS does state the time, one
second late, so the core asks for it once it is stated.

## Proposal

**Where the number comes from.** It comes from iOS's `UIApplication.backgroundTimeRemaining`, read when it is
finite, as now plus that time. It is the same read rule 4 makes at hand-off, and no code chooses it. The core caps
the grace at `backgroundGrace`, as today.

**How the core learns it.** It asks the platform host. `PlatformHostService` gains one method,
`ReadBackgroundDeadline`, that answers with an optional deadline: the time the OS states, at the moment of the call,
by which it may suspend the app. A `Background` without a deadline makes that call once, under the turn,
`deadlineMargin` before its `stopBound` grace would end (5 s after receipt), and gives the read up to `deadlineMargin`.
The read is that late because iOS states its time only about a second after the move. The call is bounded, so the
grace still ends by `stopBound` on any answer.
- A stated deadline replaces `stopBound`'s. The grace then ends at the earlier of `backgroundGrace` from its start
  and the stated deadline less `deadlineMargin`, at once if that has passed.
- No deadline, a failed read or one that runs out leaves the bound as it is. The grace ends 6 s after receipt, as
  today.

The core makes the same call on every OS and branches only on the answer. It names no platform and no network, and it
holds no new number: the read's moment and limit come from `stopBound` and `deadlineMargin`, which exist.
- **Only within a grace.** The read happens only while the `Background` holds connections for its grace. One that
  carries a deadline makes no call. So does one that takes the turn while the core is already away, which holds no
  grace (`background-catch-up` Design 4, ruled): that file's end signal never reads.
- **A late turn.** A no-deadline `Background` still waits for the turn under `stopBound`, which `background-catch-up`
  slice 2 relies on. One that takes the turn after the read's moment reads at once, within what is left of its
  bound. With nothing left, it disconnects, as today.
- **Under the turn.** The read runs under the `Background`'s own preemptible context. The generated host client
  abandons a call when its context ends (`hostCall`), so a `Foreground` that ends the `Background` ends the read at
  once and takes the turn. The read holds no transaction (host.proto's rule). Wake's memory pass runs outside the
  turn because it waits on our server for an unbounded time. This read is one bounded call to the app.

The two answers:
- **iOS.** `DeviceHost` answers from the same `BackgroundTime` the adaptor reads. Its answer is now plus
  `backgroundTimeRemaining` while that is finite, and none otherwise. The rule moves from `LifecycleAdaptor`'s private
  `readBackgroundDeadline` to `BackgroundTime` (the rule of two). `DeviceHost` reads it on the main thread, as
  host.proto allows a method to. If the main thread is busy past `deadlineMargin`, the read runs out and the bound
  stands. The Notification Service Extension's host cannot reach `UIApplication`, so it answers none. RFC §5.6's
  table sends the extension's core only `Wake`.
- **Android.** The host answers none: ON_STOP states no time. Android keeps `stopBound` = 7 s, a grace of about 6 s,
  as the owner ruled on 2026-12-07 (no foreground service). Its one change is a host call that answers at once, 5 s
  into the grace.

**The measurement the owner's iPhone gives**, in O-27's session, from a build that logs numbers only, over five
switches away:
1. `backgroundTimeRemaining` at `.background`, right after `beginBackgroundTask`; then 1 s on; then at the host read,
   about 5 s on. Each reading is logged with now plus the time, to show that the stated deadline holds still.
2. The expiration handler's time against the stated deadline, and against the core's answer, due `deadlineMargin`
   before it.
3. The grace the core kept (when the core disconnected, seen as the background task's end), and whether a return
   within it reconnects.

What happens if the measured number differs:
- **A different finite time** (20 s, or 29 s). Nothing in code changes, because the core reads the time live. The
  Outcome's iPhone line states the measured time. Above 31 s, `backgroundGrace` caps the grace at 30 s.
- **Still none at the read** (iOS states its time later than 5 s on a device). The grace stays 6 s. This returns
  to "What is wrong" for the chief architect and the owner, not to a later read: a later read would need `stopBound`
  raised, and Android's freezer holds that at 7 s.
- **The expiration handler fires before the core has answered.** The core would be suspended mid-call. This returns
  to "What is wrong", and `deadlineMargin` is the core's to change, on every OS. It is never tuned in Swift.

## The RFC and feature-file words

Applied in V2-570's commits once accepted. The schema commit goes first, then the core, then both apps. Nothing is
edited in this step.

RFC §5.5's table, the Platform host row, becomes (its count, "~11", becomes "~12"):

> keychain, push token, notification post, background scheduling, the background time the OS states, open file, device
> security, time zone, store purchase hand-off

RFC §5.6's Background row, its middle clause, becomes:

> keep the connections for a grace of at most 30 s, ending before the deadline the OS states, with the call or later
> (below)

RFC §5.6, "One platform adapter", its second sentence becomes:

> It passes on the deadline the OS states as it hands the call over, and never picks one. Where the OS states none,
> as Android's ON_STOP and iOS's move to the background do, it sends none, and the core bounds the call by a
> constant of its own (§8.4). A `Background` sent without a deadline asks the platform host once, a margin before
> that bound ends, for the deadline the OS states by then. A stated deadline replaces the bound, as on iOS, which
> states its time within a second of the move. Without one, the bound stands, as on Android. The host passes on what
> the OS states, as the adapter does.

`schema/core/v1/lifecycle.proto`, `BackgroundRequest.deadline`'s comment, becomes:

> When the OS may suspend the app, as the OS states it as the adapter hands the call over: on iOS, now plus the
> background task's backgroundTimeRemaining while that is finite. An adapter never chooses one. Where the OS states
> none, it sends none. The core then bounds the call itself and asks PlatformHostService's ReadBackgroundDeadline
> once before that bound ends (core/lifecycle's Background).

`schema/core/v1/host.proto` gains:

> // ReadBackgroundDeadline answers when the OS may suspend the app, as the OS states it now, or none where it states
> // none. An implementation never chooses one.
> rpc ReadBackgroundDeadline(ReadBackgroundDeadlineRequest) returns (ReadBackgroundDeadlineResponse);

The response holds `optional google.protobuf.Timestamp deadline = 1`.

`plan/features/app-lifecycle.md`, the Design's Core bullet on `Background`, becomes:

> `Background` stops the foreground loops, keeps the connections for `backgroundGrace` (30 s) ending `deadlineMargin`
> (1 s) before the request's deadline, then disconnects. A missing deadline reads as `stopBound` (7 s, V2-207) after
> the call is received. `deadlineMargin` before that grace would end, the core asks the host's
> `ReadBackgroundDeadline` once, and a deadline the host states replaces it (proposal 0058). iOS states its time
> about a second after the move, so the iPhone keeps the connections for the time iOS grants, capped at 30 s.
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

- One host method, so a schema commit with its generated code, and a fake that answers it in every test host.
- About 40 lines in `core/lifecycle`: the read, and the grace's end moving once. The preemptible context's deadline
  moves with the grace, so a stated deadline also bounds what the `Background` runs after.
- About 20 lines of Swift, where the read moves into `BackgroundTime` and `DeviceHost` answers from it. About 5 lines
  of Kotlin, where the host answers none.
- Tests:
  - L1 in `core/lifecycle`: a host that states a deadline at the read keeps the connections to it; one that states
    none, fails or stalls leaves the 6 s; a stated deadline already past disconnects at once.
  - Unit tests of the Swift host's answer, finite and not.
- An iPhone in the background stays connected for about 29 s instead of 6 s. The radio stays on longer, within the
  time iOS grants for exactly this.
- `background-catch-up`'s end signal is a no-deadline `Background` too. By that file's ruled Design 4 it takes the
  turn while the core is away and holds no grace, so it makes no read. That rule is not built yet: today `Background`
  holds a grace whenever an account is connected. Without the rule, the read would stretch an end signal's hold to
  the time iOS states for the task. So "already away holds no grace" lands before or with this proposal's core
  commit.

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
