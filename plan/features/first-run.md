---
id: first-run
kind: feature
owner: ftue-growth-specialist
status: building
---

## Outcome

A person can say: "I install it, sign in, see how it works, give my name, link WhatsApp, and within a couple of
minutes I'm looking at my own chats, arriving while I watch. When something takes too long, the screen tells me why and
what to do, and I can always go on. If the app is killed halfway, it opens where I was. It asks about notifications
once, when my chats start arriving, and saying no doesn't stop me. It offers me a Space once, and saying not now
doesn't stop me. After that it never shows me setup again." (FR-1 as the owner kept it on 2026-12-07, FR-2, FR-3,
HI-1, C131.)

**Proof.** Each line runs from a fresh install, against staging-v3, with the test number (D8). On iOS that means the
Simulator with `telephone-wa-primary` as the phone. On Android it means `telephone-wa-primary` itself. Every number
goes in the closing commit's body.
- **Fast.** Three fresh installs per platform. Record the time from the first launch to the first chat row (median and
  worst), and the taps from the first launch to Chats. My target is under 2 minutes, with typing WhatsApp's code
  included, and about 10 taps beyond sign-in, the name and the link itself (FR-1's order: How It Works 3, About You 1,
  Link apps 1, Importing 1, Get a Nudge 2, First Space 1, All Set 1). The first measurement may move the target, and
  the move is written here.
- **Resumes.** Kill the app on each first-run screen. It reopens on that same screen, and a screen that was passed is
  never shown again.
- **Honest.** On Importing Chats, force-stop WhatsApp on `telephone-wa-primary` so the phone stops sending. Within
  60 s plus one observe pass, that account's row says why and what to do. Open WhatsApp again and the row moves, with
  no relaunch. Staging's log then holds exactly one `setup step held up` line, with the step, state and elapsed time,
  and no id or content.
- **Never stuck.** Deny the notification prompt. Get a Nudge says notifications are off, offers the system settings,
  and lets the person carry on. Importing Chats can be left at any moment, and the import keeps running.
- **Done once.** Relaunching after All Set opens Chats, and so does signing out and in again on that phone. A second
  phone signed in to the same account runs the same first run and links on its own (ID-3, CN-7), with About You
  prefilled from the name the first phone set.
- **Named.** After About You, the name shows in Settings' header and to a Space's members (ID-4). A sign-in that
  returned no name (Apple's web flow) gets an empty field and a disabled Continue, never a made-up name.
- **No server.** A dev build with no server (`NO_SERVER`) runs How It Works, Link apps, Importing Chats, Get a Nudge
  and All Set, and never shows About You or First Space.
- **The art director passed** every first-run screen on both platforms, in light and dark, at the largest text size.
- A physical iPhone needs WhatsApp on that same phone. That is the Owner line in `linking`, and it is not repeated
  here.

## Design

As built on main at 394e4afe6, by layer (re-read 2026-12-08: since 042d60215 only the schema, slice 3, has landed,
in 906bfdac7).

**Server (built, kept).**
- `DeviceService.ReportSetup` (`server/identity/devices.go`, from 74901dac9) takes the device's checklist. It allows at
  most 16 `SetupFact`s, each a `SetupStep`, a `SetupState`, `since` and `stuck` (`schema/api/v1/device.proto:180-222`).
- It logs each failing or stuck step by step, state and elapsed time alone, and keeps nothing.
  `server/identity/identity_test.go#TestReportSetupLogsTheStepsHeldUp` pins that.
- `api.v1.SetupStep` has seven values: PUSH_REGISTERED, CHAT_APP_LINKED, HISTORY_RECEIVED, CHATS_REGISTERED,
  SPACE_ACTIVE, SYNC_RUNNING and FIRST_SUGGESTION_READY.
- No profile name exists on the server yet. Its owner is now ruled: `users.name`, set by `AuthService.SetName` and read
  into `GetStateResponse.name` (`spaces-and-billing` slice 5, V2-443), and exposed by the core as `sign-in`'s
  `SessionService.SetName`, with `SIGNED_IN` carrying the name (`sign-in` slice 20, V2-444). About You calls that one
  service and designs no profile call of its own.
- Nothing serves a Terms of Service or a Privacy Policy. The owner ruled (2026-12-07) that I draft both from NF-1 and
  NF-2, the server serves them at `/terms` and `/privacy`, and the owner reviews and publishes (NF-13). The server's
  one plain page so far is `spaces-and-billing`'s `/join` (V2-442: embedded in the binary, rendered at boot, reading
  nothing from the request, so the chief architect ruled it needs no RFC §8.3 row). The legal pages are the second
  such page, so slice 18 promotes its shape (the rule of two).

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
  - The given name `FinishSignIn` returns, and where a profile is kept: the order is ruled (a), so About You asks the
    name, and it is kept by `users.name` through `SessionService.SetName` (V2-443, V2-444; Design, Server).
  - Whether About You asks an Apple user for their name (the rulings' hand-off): yes. Apple's web flow on Android
    returns none, and a native flow returns it only on the first authorization. The field is prefilled from, in order:
    `SIGNED_IN`'s name (a second phone, or a reinstall, whose account already has one); `FinishSignIn`'s given name;
    else empty. The given name is CONTENT and only a prefill: the app holds it in memory from `FinishSignIn` to About
    You and never writes it, so a kill between the two loses the prefill and the field is empty. Slice 12 builds it.
  - The setup summary's sign-in step: none. None of `api.v1.SetupStep`'s values is one, and the server knows a device
    is signed in from the session it issued, so the device reports nothing for it.
  - The Terms and Privacy URLs: the owner ruled (b) (What is wrong). Slice 18 serves `/terms` and `/privacy` and sets
    the build env's two URLs, `TERMS_URL` and `PRIVACY_URL` in `mise.toml`, which `sign-in` slices 7 and 9 read, so the terms line shows from then on.
  - Its slice 18 (a different account's sign-in erases the phone) and `account-erasure`'s phone group
    (`Store.ErasePhoneData`, V2-406): `setup_screen` is the phone's, so it is in that group and goes with the chats and
    links, and the next account gets first run from its start.
- `linking`:
  - `CHAT_APP_LINKED` is mine to send (slice 7).
  - PiP pairing has left V4-01 for `linking` slice 12.
  - CN-7 (a replacement phone) needs nothing here beyond the Outcome's "Done once" line.
  - Its ask that slice 9's ticket join V3-03's `needs`: done, V2-279 (the iOS half); its slice 12 (V2-399) names the
    Android half, V2-282.
- **For the `account-erasure` owner** (security-engineer): `setup_screen` (slice 5, V2-286) is the phone's table. If
  V2-286 lands first, V2-406's classification puts it in `ErasePhoneData`'s phone group with this why: it records
  which first-run screens this phone passed, and goes with the phone's chats and links so the next account gets first
  run from its start (owner, 2026-12-07). If V2-406 lands first, V2-286 adds it there.
- `history-ring` gives HI-1's import progress at link to `linking` and me. `linking` has no slice for it, so it is
  wholly mine (slices 2, 4, 6, 8).
- `notifications` builds the permission check and request: its slice 14 for Android (not carded: it waits on the
  Firebase Owner line) and its slice 20 for iOS (V2-340). I draw Get a Nudge over them. The check lives in
  `ios/Packages/Platform` and `android/app`, beside the adaptor, and `settings-and-devices`' Notifications rows read
  the same one (its slices 7 and 8), so whichever lands first builds it and the others use it. Slices 10 and 11 here
  name it in their Notes on those terms, so Get a Nudge waits on neither the Firebase line nor V2-340's chain.
  - **For the `notifications` owner** (ios-engineer): slice 14's and V2-340's "the permission check and request"
    may already exist when they start; they use it.
- `memories` (memory-ai-engineer) reviews slice 7, the report over `core/sync`'s client. Slice 5 no longer touches
  `core/sync`: it takes its reads as function values.
- **For the `memories` and `suggestions` owner** (memory-ai-engineer): first run no longer reads `CHATS_REGISTERED`,
  `SYNC_RUNNING` or `FIRST_SUGGESTION_READY`. The ruling reserves all four server-held steps, and the core reads
  neither `GetState` nor suggestions for setup, so the lines at `memories.md` ("`first-run` reads CHATS_REGISTERED and
  SYNC_RUNNING", "CHATS_REGISTERED never passes") and `suggestions.md` ("reads `FIRST_SUGGESTION_READY`") can go. A
  server log of those facts, if ever wanted, is yours and reads your own rows.
- `memories` slice 21 says "`first-run` places the same row [the memory import's] in first run". It does not: a
  memory import needs a paid Space (C153, C134), and a Space now starts liminal, with no AI (SP-8; owner, 2026-12-08
  and 2026-12-09). First Space pushes
  `spaces-and-billing`'s New Space, whose Space screen shows that row once the Space is upgraded; first run draws the
  row nowhere. Importing Chats' `ImportRow` (slice 9) is a different thing: the phone's import from the network, not
  the server's reading of it. For the `memories` owner: that line can say so.
- `spaces-and-billing` (mine too): First Space opens the one New Space flow (its Design, "Where a Space is reached"),
  not a second one. It cannot push the `NewSpace` route: first run is drawn instead of `RouteStack` until `DONE`, and
  no feature module imports another. New Space ends on the Space screen; from first run it must end back in first
  run, so slice 16 gives New Space's flow what to do at its end from its caller, its default the Space screen, and
  the root hands First Space a New Space that ends there (Design, "The apps draw and call"). New Space's screens,
  calls and copy do not change. Its Plan screen says the same usage sentence as First Space (Copy) until the owner
  words FR-3's line. Leaving its Plan with "Not now" leaves a liminal Space (SP-8; owner, 2026-12-09): it has no AI
  and shows the upgrade banner on its Space screen and its pill's view until its owner upgrades it, and first run
  goes on as it does after an upgrade. If the person already has a never-upgraded Space (a kill after Name, or a
  second phone), New Space opens that Space's Plan screen instead of making another (G3), and its end returns to
  first run the same way.
- **For the `notifications` owner** (ios-engineer): V2-116's Notes say "V4-01's reconciler adopts it as
  SETUP_STEP_PUSH_REGISTERED's". There is no reconciler (ruled); slice 14 here reads the registration your slice 4
  (V2-333) stores, as a function value, and your ensure stays yours.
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
      code: `PHONE_QUIET` when stuck and `NONE` otherwise.
  - `PassSetupScreen(screen)` records that the person passed a screen. It is refused as FailedPrecondition when the
    screen is not the current one, or is `LINK` with no account linked (FR-1's disabled Continue).
  - The core enum is `core.v1.SetupScreen`, so it is never confused with the server's `api.v1.SetupStep` facts.
- **The order is one Go list**, `core/setup/screens.go`.
  - It holds all of FR-1's screens in FR-1's order (owner, 2026-12-07): `HOW_IT_WORKS`, `ABOUT_YOU`, `LINK`,
    `IMPORTING`, `NUDGE`, `FIRST_SPACE` and `ALL_SET`. The enum (slice 3, built) already has all seven.
  - Sign-in is not a screen of this list. The root shows it from `ObserveSession` first.
  - Each app's root follows the list only once it draws every screen in it, so each platform's root is its own slice
    (16), after all of that platform's screens.
  - Pairing is part of `LINK`, drawn as `linking`'s screens.
- **Rules a screen follows:**
  - `IMPORTING` passes from its first frame, because the person may go on while the import runs (HI-1).
  - The app passes `NUDGE` when notifications are allowed, on Skip, or on "Carry on without them". A denial alone
    passes nothing: the screen reads the app's own permission check and shows that notifications are off, with Open
    Settings (NO-2). The core never learns the permission's state.
  - With no server (`NO_SERVER`), `ABOUT_YOU` and `FIRST_SPACE` count as passed: both need our server. `core/setup`
    learns it from a function value `core/core.go` builds over the lifecycle's `LoadSync` (`coresync.ErrNoServer`, as
    `core/session/observe.go` reads it), so it imports neither. Slice 5 builds it.
  - `HOW_IT_WORKS` passes on its last page's Continue or on Skip.
  - `ABOUT_YOU` passes when `SessionService.SetName` answers OK. Continue stays disabled until the name is 1 to 64
    characters after trimming (`users.name`'s bounds), since ID-4 gives every person a name and New Space never asks
    it. On REFUSED or UNREACHABLE the page says so with Try again, and offers "Set it later in Settings", which passes
    the screen with no name, so a dead network never strands first run (FR-2).
  - `FIRST_SPACE` passes on "Not now", or when New Space reaches its end (the Space made, upgraded or left liminal
    with its banner). A kill inside New Space reopens First Space; a Space made before the kill is kept and shows in
    Chats' pills.
- **Progress is one typed table**, `setup_screen(screen, passed_at)` in core.sqlite. `app_state` leaves RFC §5.4
  entirely (ruled): its other use is `search`'s `recent_search`, and a new need gets its own sqlc-typed table.
  - It is the phone's, not the session's. A kill resumes from it.
  - Signing out and in again on a phone that kept its links opens Chats, since every screen is still passed.
  - It goes when the phone's chats and links go: a fresh install, a different account's sign-in, and account deletion
    (owner, 2026-12-07: "erase on delete, & on sign-in of a different account"). It is in `Store.ErasePhoneData`'s
    phone group (`account-erasure`'s V2-406, whose test puts every table in one group), so the next person gets first
    run from its start. A sign-out alone keeps it.
  - v1's entry rule ("a linked account and no record opens Chats") is not needed and is not built: v3 has no phone
    from before the table.
- **Facts are read from their owners' rows, never reconciled.** For each `api.v1.SetupStep`, the truth and its owner:
  - `CHAT_APP_LINKED`: `account` rows (`linking`).
  - `HISTORY_RECEIVED`: per account:
    - the chats and messages counts;
    - `last_data_at` (written in slice 4);
    - the end of the initial history sync, from bridge state once slice 8 lands.

    These are mine.
  - `PUSH_REGISTERED`: the core's proven push registration (`notifications` slice 4, V2-333, which took V2-116's
    server half), read as a function value `notifications` provides. It joins the summary in slice 14, once V2-333
    has landed.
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
    Every value of `SetupScreen` has a screen, so the root has no fallback; a value it does not know is a build that
    skipped slice 16's rule (a root lands only after all its screens).
  - Screens live in `ios/Packages/Features/FirstRun` and `android/feature/firstrun`, one view model per screen.
  - No feature module imports another (`ios/Packages/Features/Package.swift`: each area depends only on `CoreClient`
    and `DesignSystem`; Android's feature modules likewise, composed by `android/app`). So a first-run screen that
    shows another feature's flow takes it from its caller: Link apps takes `linking`'s link screens, and First Space
    takes New Space with an end that returns to it. The root (slice 16), which imports every feature, composes them.
    The screens' boards and tests use a stand-in.
  - One flow page and one import row join each design system. `linking`'s screens use the same page, so it is shared
    from its first use (the rule of two). About You's name field sits in the page's illustration slot, which takes
    any view; How It Works is three pages in the platform's own pager, with its page indicator.
- **Copy.** NF-2's and FR-1's approved lines word for word, marked (approved); every other line is mine, under FR-3
  and NF-6 (plain, short, no marketing tone), and changes only here. Titles are Title Case; buttons are sentence case.
  The mock-ups' "workspace" is "Space" (SP-7), and their Private by Design line is replaced by NF-2's.
  - How It Works, page 1, "One Inbox": "Chats from each app you link, in one list. Reply from here." Next.
  - Page 2, "Memories": "In a Space, facts from the chats you choose become memories. Each one shows the messages it
    came from, and they help you reply." Next.
  - Page 3, "Private by Design": "Your chat history stays on your phone. Chats you memorise are processed by us and
    OpenAI, which normally keeps them up to 30 days." (approved). Continue. Skip on every page.
  - About You: "About You"; the field "Name"; the note "Your name is shown to people you invite to a Space."
    (approved); Continue. After a failed answer: "Couldn't save your name." with Try again and "Set it later in
    Settings".
  - Link Apps' note: "Your linked accounts stay on this phone. You can link more apps any time in Settings."
    (approved; owner, 2026-12-07, L73).
  - Importing Chats' note: "Your chats are read on this phone." (approved). Its stuck row: "No new chats for a
    minute" and "Keep WhatsApp open on your phone and connected" (What is wrong).
  - Get a Nudge's subtitle: "Get a notification for every message, as each app sends it. Muted chats stay quiet."
    (approved; owner, 2026-12-07). Its note: "Sender names and message previews show on this phone only. You can turn
    them off in Settings." (approved). Denied: "Notifications are off", with Open Settings and "Carry on without
    them".
  - First Space: "First Space"; "A Space shares memories from the chats you choose with the people you invite."; the
    usage and gift line, mine until the owner words it (What is wrong): "Memorising counts against a Space's monthly
    messages. A paid Space also gets a one-time gift of messages to import your history."; the custody notice "Your messages are processed only to make
    memories and reply suggestions. We don't keep them; OpenAI normally keeps them up to 30 days." (approved, NF-2's
    first-run notice); "You can add a Space any time with the + after your chat tabs."; Create a Space and Not now.
    No number is in the copy: New Space's Plan screen shows each plan's gift from `ListPlans`.
  - All Set: "You're All Set"; "Your chats are in one place."; per linked network "<n> chats so far" from the setup
    row (never "imported" until slice 8 gives the end); "Open my chats".
- **Permissions.** Notifications are the only permission first run asks for. They are asked on Get a Nudge, right
  after the first link, when messages start arriving. About You has no photo: a profile photo comes after v1 (ID-4,
  PU-5, owner, 2026-12-07).
- **The legal pages** (NF-13; owner, 2026-12-07).
  - Two static HTML pages in `server/legal/` (`terms.html`, `privacy.html`), embedded in the server's binary and
    served at `GET /terms` and `GET /privacy`, reading nothing from the request, with no script, as `/join` is. They
    are the same in every environment; the server's own host is their address, as for `/join` (owner, 2026-12-07).
  - The Privacy Policy says only what the system does (C157, NF-2): what stays on the phone (NF-1, NF-3); what reaches
    our server and why (chats in a Space, to make memories and suggestions; the account, its name, devices and push
    endpoints; Spaces and purchases through the stores); OpenAI's retention and the callout, in NF-2's words; error
    reports with no content (NF-12); where the server runs (NF-14); deletion, in ID-5's and NF-2's deletion lines.
    Every claim names, in the drafting commit's body, the requirement or RFC line it rests on.
  - The Terms of Service: who may use it (a sign-in with Google or Apple), that the person links their own accounts
    and keeps to each network's terms, Spaces and subscriptions sold only through the App Store and Google Play
    (C134), what a Space's members see (C12), ending an account (ID-5), and the owner's blanks.
  - What only the owner can give (the legal entity, a contact address, the governing law, the effective date) is a
    visible blank, "[Owner: …]", never a guess (What is wrong). The owner fills the blanks, reviews, and publishes
    (O-26).

## What is wrong

- **V2-279 found a gap in the import contract.** The original `schema/core/v1/setup.proto` specified an unspecified
  `SetupImport.reason` when the import is moving. Go omits the zero value, but generated Swift and Kotlin both
  require field 7. A Go-marshalled `ObserveSetupResponse` failed in both generated decoders with
  `missing core.v1.SetupImport.reason` for waiting and receiving. The same response with `stuck=true` and
  `PHONE_QUIET` decoded in both. Slice 9's boards cannot construct the two normal samples truthfully either.
  - Proposed resolution for contracts review: [0044](../../docs/proposals/0044-setup-import-reason.md).
    `setup_imports` in the shared wire fixture exercises waiting, receiving, stuck and imported in both clients.
    Slice 6 must emit `NONE` whenever not stuck, including recovery and `DONE`; slice 9 uses it for normal samples.

- **Slice 9 (V2-279) is built on both apps** (ftue-growth-specialist, 2026-12-13), with boards in light, dark and
  the largest text.
  - The import row's phase words are mine under NF-6 until the owner words them: "Waiting for your phone",
    "Receiving chats" and "Imported", with the counts as "12 chats, 340 messages" once a chat has arrived. Its stuck
    lines are Copy's.
  - The bar is indeterminate until slice 8. Snapshots freeze its first frame, which is an empty track on both apps;
    the art director judges it on a device.
  - "Must not change: existing components" bent once: iOS `ActionButton`'s glass and tint moved into an internal
    `ActionButtonSurface`, so the flow page's waiting primary is the same button with a progress indicator in its
    words' place. `ActionButton` draws as before; its boards did not change.
  - Android's `FlowPage` takes `FlowWords` (title, subtitle, note) and `FlowActions` (primary, secondary, Skip),
    since detekt caps a function at five parameters; iOS's init stays flat. The samples are the same.
  - iOS's board draws no Skip. Skip sits in the navigation stack's bar, and a stack inside a board gives the audit a
    second navigation bar, which it takes for the page's own and cannot page under. Android's board shows it. Skip's
    first iOS image is How It Works' (slice 12, V2-479).

- **The messenger outcome asks a journey to show import progress before Chats, which no conforming build reaches yet**
  (app-test-engineer, 2026-12-13, building `plan/outcomes/messenger.json`'s first line).
  - The outcome's brief named V2-279, V2-286 and V2-280. Those draw the import row in the design systems, say which
    screen to show and stamp `last_data_at`, but none puts a screen on a device. The rows are slice 6 (V2-287), the
    Importing Chats screen is slice 10 (V2-477), and only the root, slice 16 (V2-483), shows it.
  - Slice 16 is last on purpose: a root follows the core's list only once it draws every screen in it, with no
    fallback. Its needs are still open: V3-03 (`linking`'s screens, which `LINK` passes through), V2-479, V2-481,
    V2-451 and V2-399.
  - A fresh store reads `HOW_IT_WORKS`. So a root that followed `ObserveSetup` today would need How It Works, About
    You and Link apps (with a linked account) before Importing. It would also stop the open-chat journeys
    (`test:ios-journey`, `test:android-journey`) from opening on Chats, since the fake inbox writes no `setup_screen`
    row.
  - Not built, since each works around this design: a partial root with a fallback, a debug route to Importing, a
    seed that writes `setup_screen`, and a preview-hosted Importing screen.
  - Decision (custodian or owner): either (a) the outcome's first line waits for V2-483, and its builder starts
    V2-286 (risk high), then V2-280 and V2-287 (core), then V2-279 and V2-477 (apps), with V3-03's linking in
    parallel; or (b) the owner rules that a root may show Importing over a linked replay account before the other
    screens exist, and slice 16 is re-cut for it. I recommend (a). Meanwhile the journeys prove Chats, a chat and
    native back, and they gain the import step when V2-483 lands.
- **Nothing of first run exists on the phone.** V4-01 was a list of nouns.
  - Answered (2026-12-06): V4-01 is rewritten as slice 13, the Outcome's evidence, keeping gate G5, since V4-11 (G5)
    needs it and a dropped ticket would meet that need. Its old needs went: V3-11 is dissolved, and O-8 holds nothing
    of first run's (O-8's `needed-by` is now V4-02 alone). The rest of its list is slices 3 to 12 and 14 to 16 here, and its PiP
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
  - Ruled (owner, 2026-12-07): (a), FR-1 as written, about 10 taps: Sign-in, How It Works, About You, Link apps,
    pairing, Importing Chats, Get a Nudge, First Space, All Set. Not the recommended short path (b). About You's name
    now has its owner in `spaces-and-billing`'s accepted `users.name` line (H4).
  - Answered (ftue-growth-specialist, 2026-12-08): the list holds all seven screens in FR-1's order, and nothing was
    built or held for (b) alone but the four-screen list, the enum deletion and "Create a Space" on All Set, all gone.
    Re-sliced by what each screen waits on: slice 5 (V2-286, rewritten) lists the seven and keeps About You and First
    Space out with no server; slice 10 draws the four screens both orders shared; slice 12 How It Works and About You
    (after V2-444); slice 15 First Space (after New Space, V2-451 and V2-456); slice 16 each platform's root, last, so
    no root follows a list it cannot draw. Design ("The order is one Go list", "Rules a screen follows", "Copy").
  - Evidence:
    - (a)'s taps: How It Works 3, About You 1, Link apps 1, Importing 1, Get a Nudge 2, First Space 1, All Set 1.
    - How It Works' custody point is already on Link apps ("Your linked accounts stay on this phone…").
    - About You's only stated use is "Your name is shown to people you invite to a Space", and no one is invited
      before a Space exists.
    - FR-3's lines state a cost, and the cost starts with a Space.
- Owner: Get a Nudge's subtitle, which FR-1 says must change because v1's "We tell you when a message needs a reply, so nothing gets missed. Nothing else." contradicts NO-1. (a) Mine: "Get a notification for every message, as each app sends it. Muted chats stay quiet." (b) Your own words. The approved note line stays. Undo is one string per platform. Meanwhile slices 10 and 11 use (a).
  Ruled (owner, 2026-12-07): (a), "Get a notification for every message, as each app sends it. Muted chats stay quiet."
  - Answered (ftue-growth-specialist, 2026-12-08): Design's Copy quotes it as approved, and slices 10 and 11 draw it.
- Owner: the Terms of Service and the Privacy Policy have no text and no address; `sign-in` hides its terms line until first run names them, and both stores ask for a privacy policy URL before external distribution. (a) You supply both texts and the URL. (b) I draft both from NF-1 and NF-2 for your edit, and the server serves them as static `/terms` and `/privacy`; publishing is yours. Undo: none, since nothing ships. Meanwhile the line stays hidden.
  Ruled (owner, 2026-12-07): (b), first run's owner drafts both from NF-1 and NF-2, served at `/terms` and `/privacy`;
  the owner reviews and publishes.
  - Answered (ftue-growth-specialist, 2026-12-08): Design ("The legal pages"); slice 17 drafts both, slice 18 serves
    them and sets `sign-in`'s two URLs, and the owner's review and publication is O-26, needed before any external
    build. `sign-in`'s terms line stays hidden until slice 18.
- Owner: what the legal pages name that only you can give: the legal entity (a company or you as a person), a contact
  address for privacy and legal mail, the governing law and courts, and the effective date. Undo: an edit to two
  pages. Meanwhile slices 17 and 18 do not wait: each is a visible "[Owner: …]" blank in the drafts, which you fill at
  review (O-26), and no external build ships with a blank.
  - Drafted (ftue-growth-specialist, 2026-12-12, V2-475): seven more blanks the drafts needed, each only yours: the
    app's public name (the build's is still "telephone v3"), OpenAI's data residency (NF-2's Pending), the cap on
    liability, the rights the governing law gives over data and how to use them, how a change to either page is
    announced (one blank per page), and when an account may be suspended or ended, with what notice.
- **Profile name.** Answered (2026-12-08): About You's name has its owner, `users.name` through `sign-in`'s
  `SessionService.SetName` (V2-443, V2-444; Design, Server). I design no profile call here.
  - An Apple user's name (the rulings' hand-off from `sign-in`): About You asks it, prefilled when there is one
    (Design, under `sign-in`). Slice 12 builds it.
- Owner: FR-3 asks first run to say, in your words, that memorising counts against monthly usage and to give the import gift; only the custody notice has your words (NF-2). Under the free start (2026-12-08) the gift comes with a Space's first payment, sized per plan by the server (C134, `ListPlans`), so First Space names no number and New Space's Plan screen shows each plan's. (a) Mine: "Memorising counts against a Space's monthly messages. A paid Space also gets a one-time gift of messages to import your history." (b) Your own words. Undo: one string per platform, on First Space and New Space's Plan screen. Meanwhile slice 15 draws (a), so nothing waits.
- **`ObserveSetup`'s response is the observed-stream shape, not a flat `screen` and `imports`** (V2-276, 5f801a6a8).
  The codegen plugin refuses any observed response that is not `snapshot`, `rows`, `changes`, so the one row is
  `SetupRow` (`key`, `screen`, `imports`). Slice 5 emits a snapshot with that one row, then a keyed `Update` of it as
  the state changes; slices 9 to 16 read the row from `Observed<SetupRow>`. Slice 3's and slice 5's wording of a flat
  response should read that way.
- **Kept, with the reason:** Link apps keeps Continue disabled until one app is linked (FR-1).
  - With nothing linked the app has nothing to show, so a skip would lead to an empty list.
  - The way on is `linking`'s Failed screen: Start again, with the official app named as the fallback (CN-5).
- **I will not build an activation funnel before cutover.** The server logs only held-up steps.
  - With one user, the owner, a funnel measures nothing. My weekly fresh-install runs record the times to the first
    chat row and the first suggestion.
  - Revisit at external distribution (D9).
  - This deletes v1's `setup_summary.go` shape: counts, attempts and progress per fact.
- **The legal drafts (slice 17, V2-475) hold only once these land, so O-26 publishes after them.**
  - Email invites: the Privacy Policy names no email, as SP-5 and V2-439 decide, but today's server keeps an
    invitee's address (`space_invites.email`) and a digest of the sign-in email (`users.email_digest`). V2-439
    deletes both.
  - Deletion: the policy quotes NF-2's "Erased from our servers and backups within 24 hours" word for word, while
    T9's residuals say Tigris's soft delete can keep a deleted object 7 to 90 days, and no client calls deletion yet
    (V4-05). The security engineer either confirms soft delete is off or the owner rewords NF-2's line.
  - NF-2's copy ships only after V2-30 (error-report scrubbing); the policy quotes it.
  - The push sentence ("passes each one on ..., or only tells your phone to fetch it") holds both as built (the relay
    drops the push and rings) and as decided (it relays it), so nothing waits on `notifications`.
  - Both pages carry the same inline `<style>` (review of V2-475). Slice 18 (V2-476), which promotes `/join`'s page
    shape, serves one stylesheet or template for both.
  - The security engineer's read of the Privacy Policy's custody claims against the threats table is owed: a builder
    cannot start a session, so the branch went to review-me with risk high and that read as its condition.
  - Chat keys and sender refs are unkeyed SHA-256 over network ids (`shared/canon/canon.go` FormatChatKey,
    `server/ingest/ingest.go` FormatSenderRef), so whoever holds control.db or a tenant file and knows two phone
    numbers can test whether they chat. The policy now says so; the threats table names this only for Google ids
    (T10). Security engineer: add it to T3's or T10's residuals, or key the digests, and the sentence changes with it.
- Owner: Terms of Service clauses no requirement sources, left out of the draft rather than guessed: (a) a minimum
  age; (b) a line that a network may limit an account used through a third-party app (T2's exposure); (c) that the
  person is answerable for adding chats whose other participants' words become memories others in the Space read;
  (d) that we are not part of WhatsApp, Instagram or Messenger, nor approved by them.
  Mine: (a) a blank, (b) to (d) in plain words, a sentence each. Undo: an edit to `server/legal/terms.html`.
  Meanwhile the draft has none of the four.

## Slices

No recipe covers a first-run screen or a flow page yet (V3-07). Where a slice names none, the RFC section it cites is
the recipe. Core services follow `add-core-service`. Tests follow `add-test`, failing test first. UI slices follow
`add-snapshot-test` and end on the art director's pass. Every slice reads this file's Design first.

What no slice changes:
- frozen `packages/`;
- `linking`'s `AccountService`;
- `schema/api`, except slice 7's four reserved values (ruled);
- New Space's screens, calls and copy (slice 15 only lets its caller name its end);
- any copy not quoted here.

A schema change is its own first commit, through `mise run gen`. A migration takes the next free number in
`core/store` when the slice lands. Each carded slice's ticket holds its full Notes; the slice here is the design it
builds to.

Carded in build order (2026-12-06): V2-276 (3, done), V2-279 (9, iOS), V2-280 (4), V2-281 (2), V2-282 (9, Android),
V2-286 (5), V2-287 (6), V2-290 (7). V4-01 is slice 13. V3-03 (`linking` slice 9) needs V2-279.
Carded in build order (2026-12-08, after the owner's rulings): V2-475 (17), V2-476 (18), V2-477 (10), V2-478 (11),
V2-479 and V2-480 (12), V2-481 and V2-482 (15), V2-483 and V2-484 (16); O-26 is the owner's review. V2-286 is
rewritten for the seven screens and is now risk high (it may touch the erase). V4-01 returns to todo, needing both
roots. Merged 2026-12-09 (the owner's platform split): V2-478, V2-480, V2-482 and V2-484 into V2-477, V2-479,
V2-481 and V2-483, one ticket for both apps each, built by ftue-growth-specialist; slice 9 merged too (V2-282 into V2-279).
Not carded yet, and what releases each:
- Slice 8, until slice 2's finding recuts it (slice 2 writes that line here).
- Slice 14, once `notifications`' V2-333 (its slice 4, once V2-116) has landed and its registration read exists to
  cut it from.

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
         chats, messages, `since`, `stuck`, and a reason (`SetupStuckReason`: `NONE` or `PHONE_QUIET`);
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
5. **The core: `SetupService`, the order and the resume** (V2-286, rewritten 2026-12-08 for the ruled order).
   core-engineer, Opus, risk high: `setup_screen` joins `Store.ErasePhoneData`'s phone group if `account-erasure`'s
   V2-406 has landed first (else V2-406 classifies it). It needs slice 3.
   - Recipe: `add-core-service`. The reference is `core/inbox/inbox.go#Service.ObserveInbox`.
   - Files:
     - a migration at the next free number: `setup_screen(screen TEXT PRIMARY KEY CHECK (… /* enum
       core.v1.SetupScreen */), passed_at INTEGER NOT NULL) STRICT`;
     - `core/store/queries.sql`;
     - `core/setup/setup.go` (doc, `Service`, `New` taking `LoadStore` and whether `Start` named a server as function
       values; it imports no service and not `core/sync`);
     - `screens.go`, the one ordered list of all seven screens in FR-1's order, with `ABOUT_YOU` and `FIRST_SPACE`
       counted as passed when no server is named;
     - `observe.go`;
     - `pass.go`;
     - `core/core.go`, `.golangci.yml`, `tools/lint/packages.txt`;
     - the RFC, as ruled: §5.2's row (setup from `sync/` to `setup/`), §5.4's listing (`setup_fact` out,
       `setup_screen` in, `app_state` out unless `search` slice 6 took it first), §5.7's "Setup facts" paragraph and
       Appendix A's FR row.
   - Done, by `core/flows/setup` tests:
     - a fresh store reads `HOW_IT_WORKS`, the list's first screen;
     - passing `LINK` with no account is FailedPrecondition, and so is passing a screen that is not the current one;
     - after a fake-phone link, `LINK` passes and the row reads `IMPORTING`;
     - reopening the store reads `IMPORTING` still;
     - passing every screen reads `DONE`, and reopening reads `DONE`;
     - with no server, the row never reads `ABOUT_YOU` or `FIRST_SPACE`;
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
     - every non-stuck row carries `NONE`, including a linked account with no chat reading "waiting";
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
9. **The flow page and the import row, in both design systems** (V2-279, both apps, sample for sample; V2-282
   merged into it 2026-12-09). ftue-growth-specialist, Sonnet, with the art director. It needs slice 3, since the row draws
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
     slice 9 then uses the page on both apps.
   - Must not change: existing components.
10. **Link apps, Importing Chats, Get a Nudge and All Set, on both apps** (V2-477). ftue-growth-specialist, Sonnet.
    Re-cut 2026-12-08: the root left for slice 16, so no root follows a list it cannot draw.
    - Needs: slice 9 (V2-279) alone. Link apps takes `linking`'s screens from its caller, which the root
      composes (slice 16; Design, "The apps draw and call"). `notifications` slice 20 (V2-340) and slice 14 are no
      longer waited on: each app's permission check is built here if absent (Design, the `notifications` hand-off).
    - Files: `ios/Packages/Features/FirstRun/` (new target), one view and `@Observable` view model per screen; the
      permission check in `ios/Packages/Platform` if absent.
    - Android: `android/feature/firstrun` (new module, Compose), one composable and view model per screen; the
      `POST_NOTIFICATIONS` check in `android/app` if absent.
    - Copy: Design's Copy for these screens.
    - Done: snapshot boards (Roborazzi on Android) of each state, stuck and denied included; view-model tests on both
      apps that each screen passes its screen once and a denial passes nothing; the art director's pass;
      `mise run check`.
    - Must not change: the core API (a missing field is a line here, never a workaround), `ios/App`, `android/app`'s
      root, the manifest's backup rules, and the lifecycle adaptors and their ordering.
11. **Merged into slice 10** (V2-478, dropped 2026-12-09): one session builds both apps.
12. **How It Works and About You, on both apps** (V2-479). ftue-growth-specialist, Sonnet. Carded on the owner's ruling
    of the order (a).
    - Needs: slice 9 (V2-279) and `sign-in` slice 20 (V2-444: `SessionService.SetName` and `SIGNED_IN`'s
      name), which needs `spaces-and-billing` slice 5 (V2-443).
    - How It Works: three flow pages in the platform's pager, Skip on each. About You: the name, prefilled as Design's
      `sign-in` hand-off says, Continue disabled until 1 to 64 characters, `SetName` on Continue, and "Set it later in
      Settings" after a failure. No photo (ID-4).
    - Done: boards of each page and state; view-model tests (bounds, one pass on OK, the failure's way on, the
      prefill's order); the art director's pass; `mise run check`.
    - Must not change: the core API, the roots, and `FlowPage`.
13. **The Outcome's evidence** (V4-01, rewritten; gate G5). ftue-growth-specialist, with the device-lab engineer.
    - V4-01 needs V2-290, the root on both apps (V2-483) and O-18, which stands in for `sign-in` slice 11 until it is
      carded; then that ticket joins its needs.
    - Run each Outcome line on both platforms, and record the numbers in the commit body.
    - Write any miss as a line under What is wrong.
    - Get the art director's pass, and close the feature on it.
14. **`PUSH_REGISTERED` joins the summary.** core-engineer, Sonnet. Needs slice 7 and `notifications` slice 4
    (V2-333, once V2-116). Not carded until V2-333 lands.
    - `core/setup` takes `notifications`' read of the proven registration as a function value (ruled) and adds the
      step to the checklist: `DONE` once proven, `WORKING` before. Whether it reads stuck, and after which budget, is
      cut from V2-333's read at my next return; registration's retries stay `notifications`'.
    - Done: slice 7's stub-server test shows the step; `mise run check`.
15. **First Space, on both apps** (V2-481). ftue-growth-specialist, Sonnet.
    - Needs: slice 9 (V2-279) alone. New Space comes from the caller, as a view that reports its end (Design,
      "The apps draw and call"); the root composes `spaces-and-billing`'s flow (slice 16).
    - Files: `FirstSpaceScreen` and its view model in each first-run module (iOS's target and Android's module).
    - A Space left unpaid at New Space's end is a liminal Space with its banner (owner, 2026-12-09,
      `spaces-and-billing`'s Design): the screen shows only what the core reports; the Space screen draws the banner
      and New Space the redirect, never First Space.
    - Create a Space shows the given New Space, whose end returns and passes `FIRST_SPACE`; backing out passes
      nothing; Not now passes it. Copy: Design's, with no number.
    - Done: boards; view-model tests over a stand-in New Space (each way passes once or not at all); the art
      director's pass; `mise run check`.
    - Must not change: every other feature module, `Spaces` included, and the core API.
16. **Each app's root follows the setup row** (V2-483, one ticket for both apps). ftue-growth-specialist, Sonnet.
    Last, on purpose.
    - Needs: each app's sign-in root (V3-02, V2-225), its link screens (V3-03) and Android's PiP guide (V2-399), New Space (V2-451), slices 5
      and 6 (V2-286, V2-287), and every screen slice (10, 12, 15).
    - Files: `ios/App/TelephoneApp.swift`; `android/app`'s root. After `ObserveSession` reads `SIGNED_IN` or
      `NO_SERVER`, `ObserveSetup` picks the screen or Chats on `DONE`, every case named, no fallback; the given name
      reaches About You in memory only; the root hands Link apps `linking`'s screens and First Space a New Space that
      ends back there. New Space's flow takes what to do at its end from its caller, its default the Space screen.
    - Done: against `dev:server`, a fresh install runs every screen in FR-1's order to Chats (taps and time in the
      commit body); a kill on each screen reopens it; relaunch after All Set, and sign-out and in, open Chats; First
      Space's New Space returns to first run while Chats' "+" still ends on the Space screen; a build with no server
      skips About You and First Space; the art director's pass; `mise run check`.
    - Must not change: the core API, the lifecycle adaptors and their ordering, the screens, and New Space's screens,
      calls and copy.
17. **The Terms of Service and the Privacy Policy, drafted** (V2-475). ftue-growth-specialist, Opus, risk high: the
    Privacy Policy states custody, and C157 allows no sentence the system does not keep. The security engineer reads
    it against the threats table.
    - Needs nothing. Files: `server/legal/terms.html` and `server/legal/privacy.html` (Design, "The legal pages"), and
      nothing else (a `legal.go` with the doc alone if the checks refuse a directory with no Go file).
    - Every Privacy Policy claim is sourced in the commit body; owner-only facts are visible "[Owner: …]" blanks.
    - Done: both drafts; the security engineer's pass; `mise run check`.
    - Must not change: Go code beyond that doc-only file, routes, `docs/product.md`, and the sign-in screens.
18. **`/terms` and `/privacy`, and sign-in's links** (V2-476). server-engineer, Sonnet: like `/join`, the routes read
    nothing from the request (the chief architect's ruling on `/join`).
    - Needs: slice 17 (V2-475) and `spaces-and-billing` slice 4 (V2-442, `/join`), whose embedded-page serving it
      promotes first, converting `/join` (the rule of two).
    - Files: `server/legal/legal.go`; `server/server.go`; RFC §7.9's plain-HTTP row; `mise.toml`'s `TERMS_URL` and
      `PRIVACY_URL` for `sign-in` slices 7 and 9 (V2-225, V3-02), set to staging's pages (their names kept if either
      ticket landed first with others).
    - Done: a test per route (the embedded bytes, the headers, a request's query or headers changing nothing);
      `/join`'s tests unchanged; `mise run check`.
    - Must not change: the pages' text, `/join`'s behaviour, the log middleware, and every API route.
