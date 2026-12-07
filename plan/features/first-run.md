---
id: first-run
kind: feature
owner: ftue-growth-specialist
status: building
---

## Outcome

A person can say: "I install it, sign in, link WhatsApp, and within a couple of minutes I'm looking at my own chats,
arriving while I watch. When something takes too long, the screen tells me why and what to do, and I can always go on.
If the app is killed halfway, it opens where I was. It asks about notifications once, when my chats start arriving,
and saying no doesn't stop me. After that it never shows me setup again." (FR-1, FR-2, HI-1, C131.)

**Proof.** Each line runs from a fresh install, against staging-v3, with the test number (D8). On iOS that means the
Simulator with `telephone-wa-primary` as the phone. On Android it means `telephone-wa-primary` itself. Every number
goes in the closing commit's body.
- **Fast.** Three fresh installs per platform. Record the time from the first launch to the first chat row (median and
  worst), and the taps from the first launch to Chats. My target is under 2 minutes, with typing WhatsApp's code
  included. The first measurement may move the target, and the move is written here.
- **Resumes.** Kill the app on each first-run screen. It reopens on that same screen, and a screen that was passed is
  never shown again.
- **Honest.** On Importing Chats, force-stop WhatsApp on `telephone-wa-primary` so the phone stops sending. Within
  60 s plus one observe pass, that account's row says why and what to do. Open WhatsApp again and the row moves, with
  no relaunch. Staging's log then holds exactly one `setup step held up` line, with the step, state and elapsed time,
  and no id or content.
- **Never stuck.** Deny the notification prompt. Get a Nudge says notifications are off, offers the system settings,
  and lets the person carry on. Importing Chats can be left at any moment, and the import keeps running.
- **Done once.** Relaunching after All Set opens Chats, and so does signing out and in again on that phone. A second
  phone signed in to the same account runs the same first run and links on its own (ID-3, CN-7).
- **The art director passed** every first-run screen on both platforms, in light and dark, at the largest text size.
- A physical iPhone needs WhatsApp on that same phone. That is the Owner line in `linking`, and it is not repeated
  here.

## Design

As built on main at 042d60215, by layer (re-read 2026-12-06: nothing of first run has landed since 44ca8fcab).

**Server (built, kept).**
- `DeviceService.ReportSetup` (`server/identity/devices.go`, from 74901dac9) takes the device's checklist. It allows at
  most 16 `SetupFact`s, each a `SetupStep`, a `SetupState`, `since` and `stuck` (`schema/api/v1/device.proto:180-222`).
- It logs each failing or stuck step by step, state and elapsed time alone, and keeps nothing.
  `server/identity/identity_test.go#TestReportSetupLogsTheStepsHeldUp` pins that.
- `api.v1.SetupStep` has seven values: PUSH_REGISTERED, CHAT_APP_LINKED, HISTORY_RECEIVED, CHATS_REGISTERED,
  SPACE_ACTIVE, SYNC_RUNNING and FIRST_SUGGESTION_READY.
- No profile name exists anywhere on the server. `users` has none (`server/store/control/0004_identity.sql`),
  `SpaceMember` has none (`schema/api/v1/space.proto:205`), and RFC §7.9 lists no profile call.
- Nothing serves a Terms of Service or a Privacy Policy.

**Core (nothing of first run).**
- RFC §5.4 names `app_state(key, value)` for first-run progress, and `setup_fact(id, state, reason, since, budget)`.
  RFC §5.7 adds "one reconciler" with "an `ensure`" per fact. None of it exists, and the ruling deletes all of it
  (What is wrong): the 15 migrations in `core/store` create neither table, `schema/core/v1` has no `ObserveSetup`,
  and no package sends `ReportSetup`.
- `account.last_data_at` ("when the network last sent anything for this login",
  `core/store/0002_read_model.sql:21`) has no writer. A grep of `core/` finds only the column.
- What first run can read already:
  - `account` rows and their bridge state, which `SendBridgeStatus` writes (`core/bridge/bridge.go:141`);
  - chat rows and each chat's `messages` count (`core/store/0013_history.sql`);
  - per-chat `history` (`history-ring`'s).
  - `ObserveSyncStatus` will list accounts with a `SYNCING` state mapped from bridgev2's `BACKFILLING` (`linking`
    slice 7).
- mautrix-whatsapp never sends `BACKFILLING`, and never says when the initial history sync has ended. Its
  `BridgeState.Send` calls are all connect, disconnect and error states (`pkg/connector/client.go`,
  `handlewhatsapp.go`). WhatsApp's own progress figure reaches only log lines and upstream's notification queue
  (`pkg/connector/backfill.go:121,134,249`).
- Carried patch 0008 already asks the phone again for a history chunk that is gone. That covers HI-1's "missing chunks
  are asked for again".
- `core/store/observe.go#Observe` already re-reads at "the next instant [the rows] change by the clock alone". A time
  budget therefore needs no timer of its own.

**Apps (nothing).**
- Both apps open `ChatsScreen()`.
- The design systems have `Callout`, `EmptyState`, `Skeleton` and `ActionButton`. Neither has a flow page or a
  progress row.
- The mock-ups (`docs/research/2026-10-17T00-14-12.ui-mockups/screens/FTUE01`…`FTUE11`) guide content and flow (NF-5).

**v1 (frozen; read, never copied).**
- `packages/client/messenger/src/features/auth/first-run.ts` has eight steps, an entry rule and a record per account.
- About 3.3k lines of Go setup checklist sit under `connector-runtime/go/sync/setup*.go` and `mobile/setup.go`: a
  reconciler with backoff, attempts and per-fact counts as JSON. Most of what it retried, the owners already retried.
- Its copy differs from the approved lines in two places:
  - Get a Nudge: "We tell you when a message needs a reply" contradicts NO-1, as FR-1 already notes.
  - Private by Design differs from NF-2's wording.
- Copy comes from `docs/product.md` NF-2, never from v1's strings.

**What other features handed me, and my answer.**
- `sign-in`:
  - The root after `ObserveSession` goes to "first-run's next step". That step is `ObserveSetup`'s, below.
  - The given name `FinishSignIn` returns, and where a profile is kept: both wait on the Owner line on the order. Under
    (b), the name is first needed when a Space is created, which is `spaces-and-billing`'s.
  - Whether About You asks an Apple user for their name (the rulings' hand-off): yes, wherever the name is asked.
    Apple's web flow on Android returns none, and a native flow returns it only on the first authorization. So the
    name field is prefilled from `FinishSignIn`'s given name when there is one and asked for when there is none, on
    About You under (a) and in creating a Space under (b). Either way it is slice 12's, after the Owner line.
  - The setup summary's sign-in step: none. None of `api.v1.SetupStep`'s values is one, and the server knows a device
    is signed in from the session it issued, so the device reports nothing for it.
  - The Terms and Privacy URLs are an Owner line below.
- `linking`:
  - `CHAT_APP_LINKED` is mine to send (slice 7).
  - PiP pairing has left V4-01 for `linking` slice 12.
  - CN-7 (a replacement phone) needs nothing here beyond the Outcome's "Done once" line.
  - Its ask that slice 9's ticket join V3-03's `needs`: done, V2-279 (the iOS half). The Android half, V2-282, is for
    its slice 12 to name when carded.
- `history-ring` gives HI-1's import progress at link to `linking` and me. `linking` has no slice for it, so it is
  wholly mine (slices 2, 4, 6, 8).
- `notifications` builds the permission check and request: its slice 14 for Android and its slice 20 for iOS. I draw
  Get a Nudge over them. The check lives in `ios/Packages/Platform` and `android/app`, beside the adaptor, and
  `settings-and-devices`' Notifications rows read the same one (its slices 7 and 8), so whichever lands first builds
  it and the others use it.
- `memories` (memory-ai-engineer) reviews slice 7, the report over `core/sync`'s client. Slice 5 no longer touches
  `core/sync`: it takes its reads as function values.
- **For the `memories` and `suggestions` owner** (memory-ai-engineer): first run no longer reads `CHATS_REGISTERED`,
  `SYNC_RUNNING` or `FIRST_SUGGESTION_READY`. The ruling reserves all four server-held steps, and the core reads
  neither `GetState` nor suggestions for setup, so the lines at `memories.md` ("`first-run` reads CHATS_REGISTERED and
  SYNC_RUNNING", "CHATS_REGISTERED never passes") and `suggestions.md` ("reads `FIRST_SUGGESTION_READY`") can go. A
  server log of those facts, if ever wanted, is yours and reads your own rows.
- `memories` slice 21 says "`first-run` places the same row [the memory import's] in first run". It does not under
  (b): a memory import needs a Space (C153), and first run creates none; All Set's "Create a Space" opens
  `spaces-and-billing`'s flow, whose Space screen shows that row. Under (a), First Space shows it once the Space
  exists, in slice 12. Either way the row is `memories`', unchanged, and Importing Chats' `ImportRow` (slice 9) is a
  different thing: the phone's import from the network, not the server's reading of it. For the `memories` owner:
  that line can say so.
- **For the `notifications` owner** (ios-engineer): V2-116's Notes say "V4-01's reconciler adopts it as
  SETUP_STEP_PUSH_REGISTERED's". There is no reconciler (ruled); slice 14 here reads the registration your slice 4
  stores, as a function value, and your ensure stays yours.
- `chat-list`: I release `ChatListRow.skeleton`, and it may delete it. Importing Chats shows counts on its own screen,
  and after that the real rows arrive at once (C146). The import has no use for a stand-in row.
- O-8: none of its five items is still first run's. The PiP pictures and the guide choice went to `linking`; the invite
  domain, Resend and the Enterprise email belong to `spaces-and-billing`.

**The design this file commits to.**
- **The core holds the order and the resume.** A new core service, `SetupService` (`schema/core/v1/setup.proto`,
  package `core/setup`), offers two calls.
  - `ObserveSetup` streams one row. It carries:
    - `screen`: the first-run screen to show, or `DONE`;
    - one `SetupImport` per linked account: account key, phase, chats, messages, `since`, `stuck`, and a reason
      code when stuck.
  - `PassSetupScreen(screen)` records that the person passed a screen. It is refused as FailedPrecondition when the
    screen is not the current one, or is `LINK` with no account linked (FR-1's disabled Continue).
  - The core enum is `core.v1.SetupScreen`, so it is never confused with the server's `api.v1.SetupStep` facts.
- **The order is one Go list**, `core/setup/screens.go`.
  - The enum holds all of FR-1's screens: `HOW_IT_WORKS`, `ABOUT_YOU`, `LINK`, `IMPORTING`, `NUDGE`, `FIRST_SPACE`
    and `ALL_SET`.
  - Meanwhile the list holds only the four that the Owner line's (a) and (b) share: `LINK`, `IMPORTING`, `NUDGE` and
    `ALL_SET`. The ruling adds to that list or deletes from the enum, and changes nothing else.
  - Sign-in is not a screen of this list. The root shows it from `ObserveSession` first.
  - Pairing is part of `LINK`, drawn as `linking`'s screens.
- **Rules a screen follows:**
  - `IMPORTING` passes from its first frame, because the person may go on while the import runs (HI-1).
  - The app passes `NUDGE` when notifications are allowed, on Skip, or on "Carry on without them". A denial alone
    passes nothing: the screen reads the app's own permission check and shows that notifications are off, with Open
    Settings (NO-2). The core never learns the permission's state.
  - With no server (`NO_SERVER`), `ABOUT_YOU` and `FIRST_SPACE` count as passed. Only (a) keeps those screens, so this
    rule is built in slice 12 under (a), never before.
- **Progress is one typed table**, `setup_screen(screen, passed_at)` in core.sqlite. `app_state` leaves RFC §5.4
  entirely (ruled): its other use is `search`'s `recent_search`, and a new need gets its own sqlc-typed table.
  - It is the phone's, not the session's. A kill resumes from it.
  - Signing out and in again on a phone that kept its links opens Chats, since every screen is still passed.
  - It goes when the phone's chats and links go: today that is only a fresh install. If `sign-in`'s Owner line on
    sign-out is ruled (a), the same erase takes it, and a second person then gets first run.
  - v1's entry rule ("a linked account and no record opens Chats") is not needed and is not built: v3 has no phone
    from before the table.
- **Facts are read from their owners' rows, never reconciled.** For each `api.v1.SetupStep`, the truth and its owner:
  - `CHAT_APP_LINKED`: `account` rows (`linking`).
  - `HISTORY_RECEIVED`: per account:
    - the chats and messages counts;
    - `last_data_at` (written in slice 4);
    - the end of the initial history sync, from bridge state once slice 8 lands.

    These are mine.
  - `PUSH_REGISTERED`: the core's proven push registration (`notifications` slice 4, V2-116), read as a function value
    `notifications` provides. It joins the summary in slice 14, once V2-116 has landed.
  - `CHATS_REGISTERED`, `SPACE_ACTIVE`, `SYNC_RUNNING`, `FIRST_SUGGESTION_READY`: the server holds these itself
    (`memories`, `spaces-and-billing`). They are reserved in `api.v1.SetupStep`, numbers and names, in slice 7's
    schema commit (ruled); a server log of them, if ever wanted, is their owners'.
- **An import fact has a life.** It applies from the account's link until the network says the initial sync ended
  (slice 8). After that the account never reads stuck. Until slice 8 lands, it applies only while first run is not
  `DONE`.
- **Budgets are Go constants in `core/setup`** (RFC §8.4: one owner).
  - The one budget in v1 is the import's: 60 s with no new data from that account (HI-1). The wait runs from the later
    of `LINK`'s `passed_at` and the account's `last_data_at`. Both are stored by their owners, so the budget survives a
    kill with no `since` of mine. Before `LINK` passes no budget runs, since the person is still linking and its
    waits are `linking`'s.
  - No other observed read may select `last_data_at` (ruled), so its write on every event re-sends no other feature's
    rows. `linking`'s `ObserveSyncStatus` (V2-177) is the first other read of `account` rows, and names its columns.
  - `ObserveSetup` is a `store.Observe` read whose next instant is the earliest budget's end. Once a budget runs out,
    the row turns stuck without a timer or a write.
  - The link's own waits are `linking`'s (the connector's 30 s plus 30 s).
- **Phases of an import:**
  - waiting for the phone: linked, no chat yet;
  - receiving: chats arriving;
  - imported: the network's end of initial sync, after slice 8.
  - Until slice 8, nothing shows as imported, and the stuck copy is written to be true whether the import ended or
    stalled (What is wrong).
- **The summary to the server.**
  - `core/setup` imports no other service (proposal 0030 item 4). It takes `LoadStore`, `notifications`'
    push-registration read and the report call, a lifecycle method over `core/sync`'s client (the core's one server
    client), as function values.
  - Its report loop is one of lifecycle's foreground loops (0030 item 3), beside the memory uploads: `Foreground`
    starts it, and `Background` and `Close` stop it. The notification extension only starts and wakes, so it never
    runs the loop (`notifications`' two-process ruling).
  - The report is the checklist, each step once: `CHAT_APP_LINKED`, `HISTORY_RECEIVED`, and `PUSH_REGISTERED` from
    slice 14. It is sent when the held-up set (the steps stuck or `FAILING`, which the server logs) changes.
  - A failed send is held in memory and tried again after `core/sync`'s `uploadBackoffMin`. Only the latest set is
    ever sent, since the summary is a state, not a log.
  - The facts are enums and times, content-free by type. With no server it sends nothing.
- **The apps draw and call.**
  - Root: `Start`, then `ObserveSession` (sign-in's), then `ObserveSetup`. The setup row picks a screen or Chats.
  - Screens live in `ios/Packages/Features/FirstRun` and `android/feature/firstrun`, one view model per screen.
  - `LINK` hosts `linking`'s screens.
  - Copy is NF-2's approved lines, word for word:
    - Link Apps: "Your logins stay on this phone. You can link more apps any time in Settings.";
    - Importing Chats: "Your chats are read on this phone.";
    - Get a Nudge's note: "Sender names and message previews show on this phone only. You can turn them off in
      Settings."
  - One flow page and one import row join each design system. `linking`'s screens use the same page, so it is shared
    from its first use (the rule of two).
- **Permissions.** Notifications are the only permission first run asks for. They are asked on Get a Nudge, right
  after the first link, when messages start arriving. About You's photo uses the system pickers (PHPicker, Android's
  photo picker), which need no permission.

## What is wrong

- **Nothing of first run exists on the phone.** V4-01 was a list of nouns.
  - Answered (2026-12-06): V4-01 is rewritten as slice 13, the Outcome's evidence, keeping gate G5, since V4-11 (G5)
    needs it and a dropped ticket would meet that need. Its old needs went: V3-11 is dissolved, and O-8 holds nothing
    of first run's (O-8's `needed-by` is now V4-02 alone). The rest of its list is slices 3 to 11 here, and its PiP
    pairing is `linking`'s slice 12.
- Chief architect: replace RFC §5.4/§5.7's `setup_fact` table, its reconciler with an `ensure` per fact, and `app_state`'s first-run use with facts read from their owners' rows plus one typed `setup_screen` table in a new `core/setup` package (§5.2 puts setup facts under `sync/`); this deletes the table, its `budget` column, the reconciler and every `ensure`, and recent searches stay with `search`; undo is a migration and a package; object before slice 5 starts.
  - Evidence: v1's reconciler ran to about 3.3k lines, retrying what each owner already retries (the link run, sync's
    backoff in `core/sync/run.go`, push registration). `store.Observe` already turns a clock edge into an update, and
    every `since` that must survive a kill is already a column its owner writes.
  Ruled (chief architect, 2026-12-04): with `search`'s recent-searches line, accepted with a change. Checked on main: no migration creates `setup_fact` or `app_state`, `store.Observe` already re-reads at the next instant the clock changes the rows (`core/store/observe.go:12-14`), and v1's reconciler retried what each owner retries. `setup_fact`, its `budget`, the reconciler and every setup `ensure` go; each owner keeps its own retry (`notifications`' registration, `core/sync`'s backoff). `app_state` goes too, since its two uses become typed tables (`setup_screen` here, `recent_search` in `search`), and no untyped key-value table returns: a new need gets its own sqlc-typed table. The change: `core/setup` imports no other service (proposal 0030 item 4): it takes `LoadStore`, `notifications`' push-registration read and the report call over `core/sync`'s client as function values. The report loop is one of lifecycle's foreground loops (0030 item 3): `Foreground` starts it and `Background` stops it, so the extension, which only starts and wakes, never runs it (`notifications`' two-process ruling). No other observed read may select `last_data_at`, so slice 4's write per event re-sends no other feature's rows. RFC §5.2's row (setup from `sync/` to `setup/`), §5.4's listing, §5.7's "Setup facts" paragraph and Appendix A's FR row change in slice 5's commit; whichever of this slice 5 and `search`'s slice 6 lands first deletes `app_state` from §5.4.
  - Answered (2026-12-06): Design ("Progress is one typed table", "Budgets", "The summary to the server") and slices
    4, 5 and 7 follow the change. Slice 5 carries the RFC edits; slice 7 wires the loop into lifecycle beside the
    memory uploads; slice 4 and V2-177 (`linking`'s first other read of `account`) keep `last_data_at` out of every
    other observed read.
- Chief architect: reserve `CHATS_REGISTERED`, `SPACE_ACTIVE`, `SYNC_RUNNING` and `FIRST_SUGGESTION_READY` in `api.v1.SetupStep`, since the server already holds those facts; the device then sends only what the server cannot see, and the core never reads `GetState` or suggestions for setup; reserving keeps the wire, and `defined_only` refuses them after; undo is un-reserving them.
  - Evidence: only `server/identity/identity_test.go:584` names one of the four (`SPACE_ACTIVE`). No core or server
    code sends or reads them.
  Ruled (chief architect, 2026-12-04): accepted. Checked: outside generated code, only `identity_test.go:584` names one of the four, and `SetupFact.step` is `defined_only` (`device.proto:204-207`). Reserve both the numbers and the names, which `buf breaking`'s WIRE_JSON rules need to pass, in its own schema commit in slice 7, with that test moved to a kept step. A server-side log of those four facts, if one is ever wanted, is its owners' (`memories`, `spaces-and-billing`) and reads their own rows; no call joins `DeviceService` for it. No RFC section names the four, so none changes.
  - Answered (2026-12-06): slice 7's first commit (V2-290), with
    `TestReportSetupLogsTheStepsHeldUp`'s `SPACE_ACTIVE` fact moved to a kept step.
- **HI-1's "imported" has no signal, so a finished import and a stalled one look alike.**
  - mautrix-whatsapp sends no `BACKFILLING` and nothing at the end of the initial sync (Design).
  - So after the last chunk, 60 s of quiet would read as stuck. That is a false alarm, and a dishonest one.
  - The fix belongs upstream, through bridgev2's state as designed: mautrix-whatsapp sends `BACKFILLING` while the
    initial history sync runs, and `CONNECTED` once the bootstrap's last chunk is handled (slice 8). It is a carried
    patch; the upstream pull request is the owner's to send (O-2).
  - Slice 2 first records what the recorded pairing shows, so the patch is cut from evidence.
  - Meanwhile the stuck row reads "No new chats for a minute", with the fix "Keep WhatsApp open on your phone and
    connected". Both are true either way.
  - The fact's life ends with first run until then, so the summary cannot flap for the life of an install (Design).
- **`account.last_data_at` has a column and no writer** (Design). The import's budget needs it. Slice 4 has the Matrix
  side write it on each write from the network for its login, reviewed by the `whatsapp-fidelity` owner.
- Owner: the order of first run. (a) FR-1 as written: Sign-in, How It Works, About You, Link apps, pairing, Importing Chats, Get a Nudge, First Space, All Set, about 10 taps beyond sign-in and the link itself. (b) Mine: Sign-in, Link apps, pairing, Importing Chats, Get a Nudge, then All Set with "Open my chats" and "Create a Space", about 4 taps; How It Works goes, About You and FR-3's usage and gift lines move to creating a Space, and First Space folds into All Set. (c) Sign-in, Link apps, Get a Nudge, then Chats with the import as a line over `chat-list`'s list, which drops first run's one pitch for the paid Space. Undo is one list in `core/setup/screens.go`, plus building or deleting three screens. I recommend (b). Meanwhile I build only what (a) and (b) share, and hold How It Works, About You and First Space (slice 12).
  - Evidence:
    - (a)'s taps: How It Works 3, About You 1, Link apps 1, Importing 1, Get a Nudge 2, First Space 1, All Set 1.
    - How It Works' custody point is already on Link apps ("Your logins stay on this phone…").
    - About You's only stated use is "Your name is shown to people you invite to a Space", and no one is invited
      before a Space exists.
    - FR-3's lines state a cost, and the cost starts with a Space.
- Owner: Get a Nudge's subtitle, which FR-1 says must change because v1's "We tell you when a message needs a reply, so nothing gets missed. Nothing else." contradicts NO-1. (a) Mine: "Get a notification for every message, as each app sends it. Muted chats stay quiet." (b) Your own words. The approved note line stays. Undo is one string per platform. Meanwhile slices 10 and 11 use (a).
- Owner: the Terms of Service and the Privacy Policy have no text and no address; `sign-in` hides its terms line until first run names them, and both stores ask for a privacy policy URL before external distribution. (a) You supply both texts and the URL. (b) I draft both from NF-1 and NF-2 for your edit, and the server serves them as static `/terms` and `/privacy`; publishing is yours. Undo: none, since nothing ships. Meanwhile the line stays hidden.
- **Profile name.** Under (a), About You's name has nowhere to go: no column, no `SpaceMember` field, no call (Design).
  The name exists to be "shown to people you invite to a Space", so its storage is `spaces-and-billing`'s design (mine,
  next). Under (b), first run never needs it. I will not design a profile call here.
  - An Apple user's name (the rulings' hand-off from `sign-in`): asked wherever the name is first needed, prefilled
    when sign-in returned one (Design, under `sign-in`). Slice 12 builds it with the order.
- **`ObserveSetup`'s response is the observed-stream shape, not a flat `screen` and `imports`** (V2-276, 5f801a6a8).
  The codegen plugin refuses any observed response that is not `snapshot`, `rows`, `changes`, so the one row is
  `SetupRow` (`key`, `screen`, `imports`). Slice 5 emits a snapshot with that one row, then a keyed `Update` of it as
  the state changes; slices 9 to 11 read the row from `Observed<SetupRow>`. Slice 3's and slice 5's wording of a flat
  response should read that way.
- **Kept, with the reason:** Link apps keeps Continue disabled until one app is linked (FR-1).
  - With nothing linked the app has nothing to show, so a skip would lead to an empty list.
  - The way on is `linking`'s Failed screen: Start again, with the official app named as the fallback (CN-5).
- **I will not build an activation funnel before cutover.** The server logs only held-up steps.
  - With one user, the owner, a funnel measures nothing. My weekly fresh-install runs record the times to the first
    chat row and the first suggestion.
  - Revisit at external distribution (D9).
  - This deletes v1's `setup_summary.go` shape: counts, attempts and progress per fact.

## Slices

No recipe covers a first-run screen or a flow page yet (V3-07). Where a slice names none, the RFC section it cites is
the recipe. Core services follow `add-core-service`. Tests follow `add-test`, failing test first. UI slices follow
`add-snapshot-test` and end on the art director's pass. Every slice reads this file's Design first.

What no slice changes:
- frozen `packages/`;
- `linking`'s `AccountService`;
- `schema/api`, except slice 7's four reserved values (ruled);
- any copy not quoted here.

A schema change is its own first commit, through `mise run gen`. A migration takes the next free number in
`core/store` when the slice lands. Each carded slice's ticket holds its full Notes; the slice here is the design it
builds to.

Carded in build order (2026-12-06): V2-276 (3), V2-279 (9, iOS), V2-280 (4), V2-281 (2), V2-282 (9, Android),
V2-286 (5), V2-287 (6), V2-290 (7). V4-01 is slice 13, rewritten and blocked. V3-03 (`linking` slice 9) now needs
V2-279. Not carded yet, and what releases each:
- Slice 8, until slice 2's finding recuts it (slice 2 writes that line here).
- Slice 10, until `notifications` slice 20 (the iOS permission check) has a ticket to name.
- Slice 11, until `linking` slice 12 and `notifications` slice 14 have tickets to name.
- Slice 12, on the Owner line on the order.
- Slice 14, once V2-116 has landed and its registration read exists to cut it from.

1. **The server takes a device's setup summary** (done, 74901dac9).
2. **What the recorded pairing shows of the import** (V2-281). mautrix-engineer, Sonnet. This is research with a
   test, and no product code.
   - Recipe: `add-test`. Run `core/networks/whatsapp/testdata/pairing-history` through the fake phone
     (`core/harness/phone`), as `core/flows/linking` does.
   - Files: `core/flows/setup/import_test.go`, new. It records, in order:
     - each bridge state the login sends;
     - each chat insert and `BatchSend`, with times;
     - each history chunk's sync type, chunk order and progress, read through upstream's public Go API, never SQL.
   - Done when:
     - the test pins that sequence;
     - the commit body says whether bridgev2 exposes any per-login end of the initial sync;
     - a line under What is wrong records the answer, from which I recut slice 8.
   - Must not change: anything outside `core/flows/setup/`.
3. **The schema: `SetupService`** (V2-276). contracts-engineer, Sonnet. Its Chief architect line is ruled.
   - Read: RFC §5.5; `schema/core/v1/account.proto` (`ObserveSyncStatus`), the shape of an observed stream.
   - Files:
     - `schema/core/v1/setup.proto`, new:
       - `ObserveSetup` and `PassSetupScreen`;
       - `SetupScreen`: `HOW_IT_WORKS`, `ABOUT_YOU`, `LINK`, `IMPORTING`, `NUDGE`, `FIRST_SPACE`, `ALL_SET`, `DONE`;
       - `SetupImport`: account key (IDENTIFIER), phase (`SetupImportPhase`: `WAITING`, `RECEIVING`, `IMPORTED`),
         chats, messages, `since`, `stuck`, and a reason (`SetupStuckReason`, one value: `PHONE_QUIET`);
     - `mise run gen` output, and `core/core.go#New` setting `UnimplementedSetupService` until slice 5.
   - Done: generated Swift and Kotlin have the service; `mise run check:gen` and `mise run check` pass.
   - Must not change: `schema/api`, and every other core service.
4. **The Matrix side writes `account.last_data_at`** (V2-280). core-engineer, Sonnet. The `whatsapp-fidelity` owner
   reviews it.
   - Failing test first, in `core/bridge`: a `BatchSend`, a live message and a new chat each move their account's
     `last_data_at` to the write's time, once per write; a receipt and a send from this device move nothing. Every
     event through `intent.SendMessage` counts (edits, reactions and redactions too); receipts, state and typing
     say nothing of the import.
   - Files:
     - `core/bridge/intent.go` and `core/bridge/bridge.go`, where those writes land;
     - `core/store/queries.sql` (`TouchAccountData`) and its generated code.
   - Done: the test passes, and `mise run check` passes.
   - Must not change:
     - the outbox's wake (`SendBridgeStatus`);
     - any write's transaction boundaries. The touch joins the write's existing transaction;
     - any observed read: none selects `last_data_at` (ruled).
5. **The core: `SetupService`, the order and the resume** (V2-286). core-engineer, Sonnet. It needs slice 3.
   - Recipe: `add-core-service`. The reference is `core/inbox/inbox.go#Service.ObserveInbox`.
   - Files:
     - a migration at the next free number: `setup_screen(screen TEXT PRIMARY KEY CHECK (… /* enum
       core.v1.SetupScreen */), passed_at INTEGER NOT NULL) STRICT`;
     - `core/store/queries.sql`;
     - `core/setup/setup.go` (doc, `Service`, `New` taking `LoadStore` as a function value; it imports no service);
     - `screens.go`, the one ordered list;
     - `observe.go`;
     - `pass.go`;
     - `core/core.go`, `.golangci.yml`, `tools/lint/packages.txt`;
     - the RFC, as ruled: §5.2's row (setup from `sync/` to `setup/`), §5.4's listing (`setup_fact` out,
       `setup_screen` in, `app_state` out unless `search` slice 6 took it first), §5.7's "Setup facts" paragraph and
       Appendix A's FR row.
   - Done, by `core/flows/setup` tests:
     - a fresh store reads `LINK`, the list's first screen;
     - passing `LINK` with no account is FailedPrecondition, and so is passing a screen that is not the current one;
     - after a fake-phone link, `LINK` passes and the row reads `IMPORTING`;
     - reopening the store reads `IMPORTING` still;
     - passing every screen reads `DONE`, and reopening reads `DONE`;
     - `mise run check`.
   - Must not change: `Store.Erase`'s contract, `core/sync/session.go`, and `linking`'s API.
6. **The core: Importing Chats' rows and budget** (V2-287). core-engineer, Sonnet. It needs slices 4 and 5.
   - Files:
     - `core/setup/import.go`:
       - per account, the phase and the chats and messages counts (a query in `core/store/queries.sql`);
       - `since`, and stuck after `importQuiet = 60 * time.Second`, with the read's next instant set to the budget's
         end;
       - the fact's life: no row is stuck once first run is `DONE`;
     - the flow test.
   - Done when the flow test shows:
     - a linked account with no chat reads "waiting";
     - a chat arriving reads "receiving" with counts;
     - an account whose `last_data_at` is 61 s old reads stuck, with the reason;
     - a new message clears it;
     - after `DONE`, the same quiet account is not stuck;
     - `mise run check` passes.
   - Must not change: the `history` table or its triggers (`history-ring`'s).
7. **The core sends the setup summary** (V2-290). core-engineer, Sonnet. It needs slice 6, whose fact life keeps the
   summary from changing past first run. The `memories` owner reviews it, since `core/sync` is theirs.
   - Commit 1, schema (ruled): reserve the numbers and names of `CHATS_REGISTERED`, `SPACE_ACTIVE`, `SYNC_RUNNING` and
     `FIRST_SUGGESTION_READY` in `schema/api/v1/device.proto`, with
     `server/identity/identity_test.go#TestReportSetupLogsTheStepsHeldUp`'s `SPACE_ACTIVE` fact moved to a kept step.
   - Files:
     - `core/sync/client.go`: `DeviceService` joins `Client`, with `ReportSetup` under the client's rules;
     - `core/lifecycle`: a method that sends a report through the client Start built, and a second foreground loop
       beside the memory uploads (`windows.go`, `uploads foregroundLoop`), started by `Foreground` and stopped by
       `Background` and `Close`;
     - `core/setup/report.go`: the loop, over the setup read. It sends the checklist (`CHAT_APP_LINKED`,
       `HISTORY_RECEIVED`) when the held-up set changes. A failed send is held in memory and retried after
       `core/sync`'s `uploadBackoffMin`, exported and handed to `setup.New`, with the latest set only;
     - `core/core.go#New`: each gets the other's function value; `core/setup` imports neither lifecycle, `core/sync`
       nor a service.
   - Risk: small by the rule (no custody, no authz, no upstream patch), though it touches `Foreground`,
     `Background` and `Close`; their existing order is under Must not change, and a failed gate goes up to Opus.
   - Done, against the strict stub server:
     - a stuck import sends one `ReportSetup` with `HISTORY_RECEIVED` stuck;
     - an unchanged pass sends none;
     - a refused send is sent again after the backoff, once;
     - no `server_url` sends none, and `Background` stops the loop;
     - no log line holds the sentinel (`shared/harness/sink`);
     - `buf breaking` and `mise run check`.
   - Must not change: the server's behaviour beyond the reserved values, `core/sync`'s client rules (deadlines,
     bounded answers), and the order of `Foreground`'s and `Background`'s existing steps.
8. **mautrix-whatsapp says when the initial history sync ends.** mautrix-engineer, Opus, risk high (an upstream
   patch). It needs slice 2's finding, which may recut it, and slice 6, whose `import.go` it changes. Not carded
   until slice 2 has written its line.
   - Recipe: RFC §5.3's four steps for an upstream fix.
   - Files:
     - `third_party/patches/go.mau.fi/mautrix-whatsapp/<next free number>-say-when-the-initial-history-sync-ends.patch`.
       It sends `BACKFILLING` from the first bootstrap chunk and `CONNECTED` when the last is handled. Its header holds
       the upstream pull request's text (O-2);
     - `core/setup/import.go`: the imported phase, and the fact's life ending there rather than at `DONE`.
   - Done: slice 2's test shows `BACKFILLING`, then `CONNECTED`, and the setup row reads imported. `mise run check`.
   - Must not change: the other state sends, or patches 0007 to 0009.
9. **The flow page and the import row, in both design systems** (V2-279 iOS, then V2-282 Android, sample for
   sample). ios-engineer and android-engineer, Sonnet, with the art director. It needs slice 3, since the row draws
   the generated `SetupImport`.
   - Recipe: `add-snapshot-test`.
   - Files:
     - `ios/Packages/DesignSystem/Sources/DesignSystem/Flow/FlowPage.swift` and `ImportRow.swift`;
     - `android/designsystem/src/main/kotlin/computer/telephone/design/system/FlowPage.kt` and `ImportRow.kt`;
     - their boards.
   - The flow page has a title, a subtitle, an illustration slot, a note, a primary action that can wait in place, an
     optional secondary, and Skip in the bar. The import row has the app's name and logo, the phase, counts, a bar
     that is indeterminate until slice 8, and a stuck line with its fix.
   - Done: boards in light and dark, at the default and largest text size, and the art director's pass. `linking`
     slices 9 and 12 then use the page.
   - Must not change: existing components.
10. **iOS: Link apps, Importing Chats, Get a Nudge, All Set, and the root.** ios-engineer, Sonnet. Not carded.
    - Needs: `sign-in` slice 9 (V3-02), `app-lifecycle` slice 1 (V3-01), `linking` slice 9 (V3-03), `notifications`
      slice 20 (the iOS app's permission check and request, no ticket yet), and slices 5, 6 and 9 here (V2-286,
      V2-287, V2-279).
    - Files:
      - `ios/Packages/Features/FirstRun/`, one `@Observable` view model per screen;
      - `ios/App/TelephoneApp.swift`: after `ObserveSession`, `ObserveSetup` picks the screen or Chats.
    - Copy: NF-2's lines as quoted in Design, and Get a Nudge's subtitle from the Owner line's default.
    - Done:
      - snapshot boards of each state, stuck and denied included;
      - on the Simulator against `dev:server`, a fresh install reaches Chats;
      - a kill on each screen reopens it;
      - the art director's pass;
      - `mise run check`.
    - Must not change: the core API (a missing field is a line here, never a workaround), and the lifecycle adaptor.
11. **Android: the same screens and the root.** android-engineer, Sonnet. Not carded.
    - Needs: `sign-in` slice 7 (V2-225), `app-lifecycle` slice 4 (V2-197), `linking` slice 12 and `notifications`
      slice 14 (Android's permission), neither with a ticket yet, and slices 5, 6 and 9 here (V2-286, V2-287, V2-282).
    - Files: `android/feature/firstrun` (new module, Compose), and `android/app`'s root.
    - Done: slice 10's conditions, with Roborazzi and the emulator. `mise run check`.
    - Must not change: the manifest's backup rules, and the adaptor's ordering.
12. **The held screens, once the order is ruled.** ios-engineer and android-engineer, Sonnet. Blocked on the Owner line
    on the order.
    - Under (a): How It Works, About You (with `spaces-and-billing`'s profile call) and First Space, each added to
      `screens.go` in FR-1's order. With no server (`NO_SERVER`), `ABOUT_YOU` and `FIRST_SPACE` count as passed, which
      a flow test with a `Start` without `server_url` proves. About You's name field is prefilled from `FinishSignIn`'s
      given name, and empty when there is none (Apple's web flow).
    - Under (b): All Set's "Create a Space", which opens `spaces-and-billing`'s flow, where the name is asked the same
      way. Delete `HOW_IT_WORKS`, `ABOUT_YOU` and `FIRST_SPACE` from the enum.
    - Done: slices 10 and 11's conditions for what is built.
13. **The Outcome's evidence** (V4-01, rewritten; gate G5). ftue-growth-specialist, with the device-lab engineer. It
    runs after slices 7, 10 and 11 and `sign-in` slice 11.
    - V4-01 needs V2-290 and O-18 and is blocked until slices 10 and 11 are carded; their tickets and `sign-in` slice
      11's then join its needs, and it returns to todo.
    - Run each Outcome line on both platforms, and record the numbers in the commit body.
    - Write any miss as a line under What is wrong.
    - Get the art director's pass, and close the feature on it.
14. **`PUSH_REGISTERED` joins the summary.** core-engineer, Sonnet. Needs slice 7 and `notifications` slice 4
    (V2-116). Not carded until V2-116 lands.
    - `core/setup` takes `notifications`' read of the proven registration as a function value (ruled) and adds the
      step to the checklist: `DONE` once proven, `WORKING` before. Whether it reads stuck, and after which budget, is
      cut from V2-116's read at my next return; registration's retries stay `notifications`'.
    - Done: slice 7's stub-server test shows the step; `mise run check`.
