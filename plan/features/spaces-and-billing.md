---
id: spaces-and-billing
kind: feature
owner: ftue-growth-specialist
status: building
---

## Outcome

A person can say: "I made a Space for my family in under a minute. I picked the chats (or all of them) and named it,
and it gave me a link at once, which I shared in our WhatsApp group. Then I upgraded it once through the store, and it
started memorising. My sister tapped the link, signed in and asked to join, and I let her in from the Space's screen.
Before anything was spent I could see the price, the seats, this month's messages and the import gift. I can pause the
import, change the plan, hand the Space over or delete it. When I stopped paying, the Space kept its people, its
memories and its suggestions, made nothing new, and showed a banner asking me to upgrade; nothing was lost. A chat in
two of my Spaces costs each of them half." (SP-1 to SP-8, BI-1 to BI-8, HI-3, C12, C46, C48, C134, C138.)

**Proof.** Two people, each signed in to a real Google account against staging-v3 (Google on staging is `sign-in`
slice 11). D8 gives one number, and staging's bypass upgrades the Spaces of a sign-in on staging's list (BI-8 as
proposal 0051 words it; V2-219 checks the sign-in, V2-446 upgrades at the plan screen). So the two phones split the
work:
- **A, the iOS Simulator,** links the test number as a companion of `telephone-wa-primary`. The bypass upgrades A's
  Spaces, which proves the path with chats and memories: create, assign, invite, roles and usage. A's Google account
  is on staging's list, which the owner sets (staging's secrets).
- **B, the Pixel,** links no network. B's Google account is a Play licence tester (O-7), so B's upgrades are real
  Play sandbox purchases. B's own Space starts with Select All alone ("includes chats linked later", SP-2), which
  proves billing without the bypass.
- StoreKit's sandbox is one G5 line once O-6 exists (owner, 2026-12-07); the feature closes without it.

Every time and every count goes in the closing commit's body. "(B)" marks a line only the Play phone can prove.
- **Fast.** From Chats' "+" pill to an upgraded Personal Space: three runs on A (bypass) and three on B (Play).
  Record the median and worst time, and the taps; the store sheet's own taps count, the share sheet's do not. My
  target is under 60 s and at most 7 taps beyond the store's. The first measurement may move the target, and the move
  is written here.
- **Paid once, even if killed (B).** Kill the app as soon as Play's sheet confirms. Relaunch: within one launch the
  Space reads paid. Once Play's acknowledgement window for test purchases has passed (Play's billing docs), Play
  Console shows the order active, not refunded, and there is no second order.
- **Invited by link.** A creates a Space and shares its link from New Space's Invite screen into a WhatsApp chat with
  the share sheet, then upgrades it to Team. B opens the link and taps Ask to join. A sees the request with B's name
  and accepts. B shows the Space and A's shared memories. Record the time from Share to B seeing the Space.
- **Honest costs.** On B, the Plan screen shows each plan's store price, seats, monthly messages and gift before Buy.
  On A, the Space screen shows the month's messages used and left, the gift left and the reset date, and B, a member,
  sees the same state, messages and gift (owner, 2026-12-07). After a chat with about 100 new messages is assigned
  and processed, "used" moves by what staging's `space_usage` committed.
- **Seats and plan change (B).** B's new Space is liminal: it shows the upgrade banner, its link takes A's request,
  and Accept says the Space needs an upgrade. B upgrades to Personal: the banner goes, and Accept is still refused (one
  seat). B changes to Team: Accept goes through. A Team Space with more members than Personal's seats is downgraded: it
  keeps everyone, shows BI-3's banner and refuses the next accept.
- **One Space waiting at a time.** With a never-upgraded Space of A's in hand, A's "+" opens that Space's Plan screen,
  not a second Space (SP-8).
- **Roles.** A makes B an admin. B sees usage and seats but no plan control. A's Transfer shows the subscription line
  first (SP-6). The last owner cannot leave.
- **Sharing follows assignment.** A takes a chat out, and B loses that chat's memories at once on the server. B's
  phone shows it within one doorbell (`suggestions`' V2-381 rings members). A turns Select All on, then takes one
  chat out: the Space now lists the rest one by one (C12).
- **Asked to join, told at once.** B asks to join A's Space; A's phone posts one notification, and tapping it opens
  the Space (owner, 2026-12-07; slice 23).
- **Lapse and return (B).** A is a member of B's Team Space and assigns one of A's chats to it, and its options are
  made (B links no network, so A's chat is the Space's only source). Then B cancels in Play's sandbox. When the period ends,
  the Space is liminal again: the banner shows (Upgrade to B alone), A is still a member, the options already made
  still show, and no new memory or option is made. B removes A, and A's new request through the link waits. B
  resubscribes: the banner goes, the request can be accepted, and nothing was lost (BI-6, SP-8).
- **Shared costs.** A puts one chat in two of A's upgraded Spaces; after about 100 new messages are processed, each
  Space's `space_usage` moved by half of them (BI-4; slice 29).
- **Restore (B).** Reinstall, sign in, tap Restore purchases on the Plan screen: the Space reads paid with no new
  order (BI-7).
- **The art director passed** every Spaces screen on both platforms, in light and dark, at the largest text size.

## Design

As built on main at 137ea1724, by layer; since then only V2-239 (the core's reader of the held Spaces,
`core/store/spaces.go`, 4aad55529) has merged.

**Schema (built).**
- `schema/api/v1/space.proto`:
  - `SpaceService` has 22 methods;
  - `Plan`'s values carry `seats`, `monthly_memorised_messages` and `sold_in_stores` as enum options, so no layer
    copies a number;
  - `Role`;
  - `SpaceColor` (C135);
  - `Space`, as `GetState` returns it: plan, entitlement, role, members, the caller's chats and Select All, email
    invites (`SpaceInvite`, with the address as written), join requests, link expiry, `HistoryImport` and colour.
- `schema/api/v1/billing.proto`: `BillingService.VerifyPurchase` and `Restore`.
- `schema/api/v1/state.proto`: `GetState` answers the Spaces, `FundedChats` and `Invitation`s.
- What none of them carries:
  - a person's name: `SpaceMember` and `SpaceJoinRequest` hold a `user_id` alone;
  - a usage count: `UsageResponse` is plan, seats and members, and its comment promises the rest;
  - a store product id.

**Server (built: V2-29, 5eb8db5f2; V4-03, e963fb14d).**
- `server/spaces` serves every `SpaceService` method in one control.db write transaction each, decided by
  `authz.Check`:
  - a call that removes access answers once the bucket holds it;
  - a membership change bumps every member's state version.
- `server/authz` is the one door for SP-6, and `server/flows/spaceroles#TestEachRoleMakesTheCallsSP6Allows` pins it.
  `Invite` needs a paid Space. `CreateLink` does not: it goes through `decideManager` alone. `checkSeat` caps by the
  plan's seats, so a plan with 0 seats is uncapped.
- `Create` takes the plan (Personal, Team or Company) and grants under the payment bypass at once.
- Invites by email are rows in `space_invites` (`0008_space_invites.sql`), matched on `users.email_digest`, which
  sign-in writes (`identity.keepEmail`). No email is sent. All of it goes in slice 26 (owner, 2026-12-07: link only).
- Links keep only the token's digest and last 14 days (`InviteLasts`). `RequestToJoin` (no seat check) and
  `AcceptJoinRequest` (`authz.checkSeat`) work.
- `Unassign` under Select All refuses with `spaces.ErrSelectAll`; slice 3 freezes instead, as RFC §7.6 says.
- `PauseHistory`, `ResumeHistory` and `ContinueHistory` write `spaces.history_paused` and `history_continued_at`.
  Nothing reads them yet (`memories`' V2-403 and slice 20).
- `server/billing`:
  - verifies App Store JWS and Play purchases;
  - takes both stores' notifications;
  - rechecks at each period's end;
  - keeps `store_subscriptions` with `period_start`;
  - insists that the payer the app named (Apple's `appAccountToken`, Play's `obfuscatedExternalAccountId`) is the
    caller;
  - lets only the owner link a purchase (`ChangePlan`).

  Product ids are the server's `STORE_PRODUCTS` (`server/config/stores.go`). Nothing acknowledges a Play purchase.
- Admission (`server/chats/admit.go`):
  - counts each Space's memorised messages in `space_usage`, by a UTC month (`FindAdmitPeriod`);
  - refuses past `monthly_memorised_messages`;
  - has no gift and no history share.
- The payment bypass grants every Space at creation whenever it is on (`server/spaces/spaces.go`, `Create`).
  `config.Load` therefore refuses it beside Google or Apple. `sign-in`'s V2-219 narrows it to dev and listed
  sign-ins (proposal 0051); the mechanism is this feature's.
- Account deletion refuses a Space owner (`server/identity/delete.go`). The screen that says so is
  `account-erasure`'s, and its OWNS_SPACE button opens this feature's Space screen.
- A lapsed Space loses every read and every call to a model: `authz` decides them all by "an active entitlement"
  (`ListFunding`'s join on `entitlements.until`). So today its stored options and its memories vanish from its
  members' phones (`suggestions`' core drops held options once `Get` is refused), which BI-6 and SP-8 now forbid, and
  its link still accepts up to its last plan's seats, which SP-8 forbids too. Nothing deletes a lapsed Space, which
  is now BI-6's rule.

**Core.**
- `core/sync` holds `GetState` whole in `server_state` (`store.ReadHeldState`), refreshes it by ETag
  (`Sync.RefreshState`), and reads `funded`.
- `core/store/spaces.go` (V2-239, built) is the one reader of the held Spaces: which Spaces hold a chat, a Space's
  chat keys. `chat-list`'s inbox, `history-ring`'s `ChatRow` and `suggestions`' `space_name` read it.
- Its server client (`core/sync/client.go`) has no `SpaceService` or `BillingService` call, and `schema/core/v1` has
  no Space service.
- `RegisterChats` has no caller yet; `memories`' V2-344 adds one.

**Apps (nothing of this feature).**
- `SpaceTile` and `Pill` exist in both design systems.
- No Spaces screen, no StoreKit and no Play Billing exist. `ios/Packages/Features` holds only `Chats`, and
  `android/feature` only `chats` and `conversation`.
- `schema/routes/v1/routes.proto` has only `Chats` and `Conversation`; each app's route switch is `RouteStack`.

**v1 (archived, for reference).**
- The creation flow was seven screens: welcome, chats, details, invite, plan, All Plans and Your Gift
  (`packages/client/messenger/src/features/groups/steps.ts`).
- The owner saw it as mock-up v5 (`docs/research/2026-10-17T00-14-12.ui-mockups/screens/NewWorkspace0-4`, `Plans`).

**The design the slices build.**

**One feature, not split.** Upgrading is the last step of creating a Space, and the gift and usage are what a Space
screen shows. Split off, billing would be a paywall with no Space, and the Space a screen with no price.

**Where a Space is reached.** This answers `chat-list` slice 28.
- Chats' pill bar always shows All, each Space, then "+". With no Space it shows All and "+": WhatsApp's own filter
  bar ends in "+", and SP-1 keeps All the one view that is not a Space. "+" opens New Space.
- Settings has a Spaces row after Notifications (`settings-and-devices`' table). It opens the Spaces list: each Space,
  then New Space. With no server (`NO_SERVER`) the row is not drawn.
- Chat info has a Space section: the Spaces holding the chat, and "Add to a Space". `media-and-chat-info` draws the
  frame (its slices 16 and 17).
- Remember this in a chat with no Space (V2-354) and chat info's "Add to a Space" open one assign sheet. It lists the
  person's Spaces, each with a switch for this chat, then New Space, which comes back with the chat assigned.
- First run's First Space (`first-run`'s order, ruled (a)) opens the same New Space flow. There is one creation flow.
  First run cannot push its route (it is drawn instead of `RouteStack` until `DONE`, and no feature module imports
  another), so the flow takes what to do at its end from its caller: `RouteStack`'s `NewSpace` shows the Space screen
  (the default), and first run's root hands First Space a New Space that ends back in first run (`first-run`'s slice
  16). Agreed with `first-run`'s line, "`spaces-and-billing` (mine too)": the screens, calls and copy are the same
  from either door, and leaving Plan with "Not now" leaves a liminal Space, with its banner, from either.
- A chat may be in several Spaces (SP-2; `space_assignments`, a row per Space and chat). The assign sheet is a list of
  switches, not a picker. `ChatRow` carries a list of (key, name). No one Space pays for a chat: its processing is
  prorated across every paid Space holding it, and all of them reuse its memories with no second charge (BI-4, C48;
  owner, 2026-12-09). A liminal Space pays nothing and funds nothing ("Shared costs", below).
- The upgrade banner and its prompt (SP-8; owner, 2026-12-09, G2 and G4) are one component in each design system,
  because four features draw them: this feature's Space screen, `chat-list`'s view of a Space's chats (its pill),
  `memories`' Remember this and `history-ring`'s full sync in a chat whose Spaces are all liminal. Its Upgrade opens
  the route `SpacePlan(space_id)`, this feature's Plan screen for that Space, so no feature module imports another.

**A Space starts liminal** (SP-1, SP-2, SP-8, BI-1, BI-6; owner, 2026-12-08: "it should start off as a free space,
the link should be minted then. the payment screen only upgrades the space"; owner, 2026-12-09: a Space not yet paid,
or whose payment lapsed, is a "liminal space", "like a paid space but with nothing that costs me money"). The word
"liminal" is this file's, the schema's comments' and the spec's; it never reaches the UI (G2).
- `Create` takes no plan. The Space is `PLAN_FREE`, unpaid, with no gift; its link is minted during creation: the
  core's `CreateSpace` calls the server's `Create`, then `CreateLink`, and answers the link, so the app makes one call
  and never holds a Space with no link. A retry on the same id mints a fresh link over the lost one (`SetLink` keeps
  one a Space). The server's `Create` answers nothing new.
- Liminal is unpaid: `Space.entitlement` is absent, and present with no `until` for a grant with no end (the bypass,
  Enterprise). `SpaceUsage.state` reads unpaid for both kinds of liminal Space, and the plan tells them apart:
  `PLAN_FREE` was never upgraded; a lapsed Space keeps its last plan. The cap, New Space's redirect and the banner all
  read that, and no layer keeps a second flag.
- `PLAN_FREE`'s options are the ruling, no longer a meanwhile: one seat (its owner), no monthly messages, no gift, not
  sold.
- No AI at all: no memorising, reply options, Ask or Remember this, no allowance, and it funds no chat (authz, as
  built). What it keeps costs nothing: its members read the memories already made by their words alone, never by
  meaning, and see the options already made (G1; `memories` designs the words-only search, slice 6 opens authz to
  both reads).
- Requests through its link wait, never and once upgraded alike: `RequestToJoin` is not seat-checked, and
  `AcceptJoinRequest` on any unpaid Space answers `ErrNotPaid`, whatever its last plan's seats (SP-5, SP-8; V2-446).
- One never-upgraded Space a person at a time (SP-8, BI-1). `Create` refuses a second `PLAN_FREE` Space the caller
  owns (after its idempotency check, so a retry of the same id is never refused); a lapsed Space neither counts nor
  is capped. New Space never meets the refusal in the ordinary way: with one in hand it opens that Space's Plan
  screen, which also offers deleting it to start again (G3). A never-upgraded Space lives until its owner deletes it.
- A lapsed Space keeps its members, its suggestions and its members' memories indefinitely and is liminal again; it
  is never deleted (BI-6, C49). Nothing in this feature deletes a Space but its owner.
- The upgrade is a purchase (`VerifyPurchase`), or on staging the bypass, which moves from `Create` to the upgrade: a
  bypass case of `Purchase` naming the plan, honoured only for a user V2-219 allows. One door upgrades a Space.
- **The banner** (G2): one, on the Space screen (above its sections) and on its pill's view of the chats; Upgrade on
  it to the Space's owner alone, opening `SpacePlan(space_id)`. In a chat whose Spaces are all liminal, Remember this
  and turning on full sync show the same words as a prompt, listing each of those Spaces the person owns with its own
  Upgrade (G4). Its words are drafted below for the owner (What is wrong, the banner's Owner line), and live once in
  each design system (slice 30).

**Enterprise is set by hand, per contract** (owner, 2026-12-07, L75a: "its monthly quota set per contract", provisioned
by an operator; 5,000,000 stays the default).
- No app shows or sets it: the Plan screen hides Enterprise, and no `SpaceService` or `BillingService` call grants it.
- The by-hand setting lives in control.db, on the Space: `spaces.month_quota`, empty for every Space but an
  Enterprise one with a contract number, and empty meaning `Plan`'s `monthly_memorised_messages` option (5,000,000
  for Enterprise). One function gives a Space's monthly quota, which admission and `SpaceUsage.month_quota` both call
  (V2-440's Notes), so a contract changes one row and no code.
- The operator's step: for each deal, run the server binary's provisioning command on the Fly machine over
  `fly ssh console`, naming the Space, the contract's monthly quota and its end (or none). It makes the Space
  Enterprise, grants its entitlement and sets the quota in one control.db transaction through `server/authz` (the one
  door for entitlements), sets the gift once by V2-390's function, and bumps the members. The same command changes
  the quota or ends the contract. No runbook exists, so the command's own usage text is the step, and RFC §7.10 names
  the command.
- This is slice 28, behind its Chief architect line (RFC §7.7's billing and §7.10's operations gain an operator
  command), so it is not carded yet.

**New Space: four screens, then the store's sheet** (the owner's (a), 2026-12-07, with the 2026-12-08 ruling).
1. **Choose Chats.** Select All first, then every chat, as Chats orders them. Continue stays disabled until one is
   chosen (SP-2). Deselecting one under Select All switches to the explicit list.
2. **Name.** The name (1 to 64 characters, as `space.proto` bounds it) and the icon's colour, with the initial shown
   live. Continue calls `CreateSpace` once, which creates the liminal Space and answers its minted link. The
   person's own name was asked in first run's About You (`first-run`'s (a)), so this screen does not ask it.
3. **Invite.** The link, its expiry, Share (the system share sheet) and SP-5's "Anyone with the link can ask to join".
   Continue goes on; the link stays on the Space screen.
4. **Plan.** Personal, Team and Company. Each shows:
   - the store's localized price, never ours;
   - seats and monthly messages, from `Plan`'s options;
   - the gift, "<n> messages to import your history, once" (BI-5), with n from the plan's `import_gift_messages`
     option, never written in Swift or Kotlin;
   - FR-3's line that memorising counts against monthly usage.

   Below them: Restore purchases (BI-7). The Enterprise row stays hidden (owner, 2026-12-07). Buy calls the core's
   `BeginPurchase`, then the store's sheet, then `FinishPurchase`. "Not now" leaves the Space liminal, with its
   banner. The same screen is the route `SpacePlan(space_id)`, which the banner's Upgrade and Change plan open.

Then the flow calls the end its caller gave it: from `RouteStack` the Space screen opens; from First Space, first run
goes on.

When New Space opens while the person owns a never-upgraded Space (`PLAN_FREE` in `ObserveSpaces`), it shows that
Space's Plan screen instead of Choose Chats, with Delete this Space below the plans; deleting it goes on to Choose
Chats (SP-8, G3). If the server refuses `CreateSpace` all the same (another phone made one meanwhile), the core
refreshes the held state before it answers the refusal, and the flow does the same with the Space `ObserveSpaces` now
lists.

**The Space screen** (SP-6). Top to bottom:
- the upgrade banner, while the Space is liminal (G2), with Upgrade to its owner alone;
- name and icon, editable by the owner and admins;
- the link card: Share, the link's expiry, Revoke;
- pending requests, to the owner and admins: name, "asked 2 h ago", Accept and Decline. On a liminal Space Accept
  says the Space needs an upgrade (`ErrNotPaid`), and on a full one that it needs more seats (`ErrNoSeat`); the owner
  sees Upgrade;
- members: name with initials (ID-4: no photo in v1), role and joined date. The initials are the core's, beside the
  name in `ObserveSpaces`, by `core/store/initials.go`'s one rule, as every avatar's are; no app derives them. A
  member's row opens role, remove and transfer, as SP-6 allows the caller;
- usage, to every member: the state, the month's messages left of the quota, the gift left and the reset date; seats
  used of seats to owners and admins. It shows the liminal state by the banner's label (SP-6), the downgrade banner
  (BI-3), and the paused or month-used-up states;
- `memories`' import row, in the slot this screen keeps for it between usage and the plan controls: an empty, named
  place in the Spaces module, which `memories`' V2-514 (iOS) and V2-515 (Android) fill with `MemoryImportRow` and its
  model over `ObserveMemoryImport(space_id)` and this feature's `PauseHistory`, `ResumeHistory` and
  `ContinueHistory`. The row shows only when the import's status is not none;
- Change plan (the owner), Restore purchases;
- Leave, or for the owner, Delete. Transfer's confirmation says the new owner must subscribe and the old subscription
  be cancelled (SP-6).

The screen has no control a role cannot use: a control is drawn only when the caller may make the call.

**Joining by link.**
- A link is `https://<server host>/join#<token>`, on the server's own Fly host (owner, 2026-12-07). The token rides in
  the fragment, which no browser sends, so no server or proxy log ever holds it.
- The server serves `/join`, a static page that opens the app (`telephonecomputer://join#<token>`, or Android's
  `intent:`) or the store, and `/.well-known/assetlinks.json` for Android App Links. Universal Links wait for O-6's
  associated domains. Both read nothing from the request, so they need no RFC §8.3 row (chief architect,
  2026-12-07).
- The app's URL handler hands the token straight to the core's `RequestToJoin`, then pushes `JoinSpace(space_id)`.
  The token is never a route field, in navigation state or on disk. The screen shows the Space's name, then "Waiting
  for the Space's owner or an admin to let you in", until the Space appears in `ObserveSpaces`.

**Usage reaches the phone in `GetState`** (chief architect, 2026-12-07). This answers `history-ring` (V2-230's
optional allowance), `memories` slice 20's status, and RFC §7.8's "usage *states*".
- `Space` gains `SpaceUsage`:
  - `state`: live, month used up, history paused, unpaid (SP-8's liminal, never upgraded or lapsed; V2-440), and
    history paused automatically (V2-441);
  - `period_ends_at`;
  - `month_quota`;
  - `month_left`;
  - `gift_left`;
  - `history_left`: what the import may still spend this period before it pauses itself, from admission's own
    `chats.FindHistoryLeft` (`memories`' V2-403), never a second formula.
- The counts round down to 1% of the month's quota (exact below 1,000). Counts do not bump `state_version` (RFC §7.8),
  but the ETag is a digest of the answer, so exact counts would turn every member's 304 into a full answer after each
  upload. With rounding, the ETag moves at most about 100 times a period.
- Every member sees all of it (owner, 2026-12-07), so no field is filled by role.
- `SpaceService.Usage`, `UsageRequest` and `UsageResponse` go: `GetState` already holds plan, seats and members.

**The gift and the period** (BI-4, BI-5; this answers `memories` slice 19).
- `Plan` gains an `import_gift_messages` option: 10,000 a seat, so 10,000, 100,000 and 1,000,000, with Enterprise at
  Company's until the owner sets it, and 0 for `PLAN_FREE` (a liminal Space gets no allowance, BI-5).
- `spaces.gift_left` is set when a Space is first paid (its first linked purchase, or the bypass's upgrade) and never
  again, by one function. `memories`' V2-403 spends it: a history window commits to the gift before `space_usage`.
- Each Space counts in its own period: its store period (`store_subscriptions.period_start`), or the UTC month for a
  grant with no end (bypass, Enterprise). A chat shared by paid Spaces counts each Space's share in that Space's own
  period, so no Space's period is ever another's.

**Shared costs** (BI-4, C48; owner, 2026-12-09: "can we implement proration of usage across all paid spaces? seems
like the only fair option rather than the oldest always bearing", and G5). This replaces the oldest-paid-Space
funding that `authz.Process`'s Grant names today. Slice 29, behind its Chief architect line.
- Who pays: every Space holding the chat with an active entitlement and month left. A liminal Space never pays. A
  window of n messages splits into equal shares among them: n div k each, and the remainder, one message each, to
  the Spaces with the most month left (ties by id), so one-message windows alternate rather than land on one Space.
  A share larger than a Space's month left takes what is left, and the rest re-splits among the others.
- When it stops: memorising refuses only once every paid Space holding the chat is spent, with what admission already
  says when a month is spent (BI-4).
- History: each Space's share of a history window spends that Space's own gift first, then its month, as V2-403
  orders one Space's (G5).
- Not shared: reply options and Ask belong to one Space (SU-4), so they count against that Space alone.
- The phone: `FundedChats` names no payer. It gains only All's Space (SU-6): `all_spaces`, each key's first paid
  Space by assignment, and `select_all_space` for the chats Select All alone covers. The drawer's allowance is each
  paid Space's own `history_left` from its `SpaceUsage`, read beside `ChatRow`'s list of Spaces, so no payer's id
  reaches `GetState` (`history-ring`'s open line, answered in What is wrong).

**Purchases cross three layers, and a kill at any point loses nothing.**
- The app owns only the store library. StoreKit 2 and Play Billing live in each app's platform side, as
  `app-lifecycle` placed the host. The app buys with the user id as Apple's `appAccountToken` or Play's
  `obfuscatedAccountId`, which the server already checks.
- The core holds the intent, one purchase at a time (chief architect, 2026-12-07).
  - `BeginPurchase(space_id, plan)` is refused while another Space's purchase is held. Under the bypass it upgrades
    through `VerifyPurchase`'s bypass case and answers "upgraded". Otherwise it writes
    `space_purchase(space_id, plan, started_at)` to core.sqlite before the sheet opens and answers the product.
  - `FinishPurchase(store, proof)` calls `VerifyPurchase` for the held Space and deletes the row when it answers; with
    no row held, the proof goes to `Restore`.
  - `CancelPurchase(space_id)` is the app's report that the sheet was cancelled or failed; it deletes the row. A
    pending payment (Ask to Buy, Play's pending) keeps it, and the Plan screen says why another Space must wait.
- The app finishes (iOS) or acknowledges (Play) a transaction only after `FinishPurchase` answers. At every launch it
  hands the store's unfinished transactions to `FinishPurchase`, so a kill between the store and the server costs one
  relaunch, never a refund or a second charge.
- **One person, several Spaces: three store slots** (owner, 2026-12-07).
  - BI-1 sells one subscription per Space, but Apple lets an Apple ID hold one active subscription per subscription
    group (research 2026-10-17, F2.1 and I2.1), and Google probably allows no second active subscription to one
    product (I2.3).
  - So each store has three slots: on Apple, a group per slot holding Personal, Team and Company; on Play, a product
    per slot with a base plan per plan. Nine products a store.
  - `STORE_PRODUCTS` gains one level, the slots. A slot is read from the same configuration; no new table.
- **`BillingService.ListPlans(space_id)`** answers each sold plan with the store product to buy:
  - for a Space with a live subscription, that subscription's slot, so a plan change stays in its group (Apple
    upgrades at once and downgrades at renewal, F2.3);
  - otherwise the caller's first slot with no live subscription;
  - none when every slot is taken, which the Plan screen says in words;
  - and whether the bypass upgrades this caller's Spaces.

  That makes the server's configuration the one list of product ids; the apps never copy one.
- **A plan change** is a purchase of the new plan's product in the same slot. On Play it is a replacement that passes
  the old token and the same `obfuscatedAccountId` (F2.14). The server already follows `linkedPurchaseToken`
  (`fact.replaces`).

**The core: one `SpaceService`** (`schema/core/v1/space.proto`, `core/space`, by `add-core-service`).
- `ObserveSpaces()` streams the held state's Spaces, members' and requesters' names and initials, and usage, and
  wakes on the held state's write. It reads through `core/store/spaces.go`, never a second parse, and that reader
  makes the initials with `core/store/initials.go`, as the inbox's rows get theirs. It carries no `HistoryImport`:
  the import's status reaches the app only through `memories`' `ObserveMemoryImport`, and a paused import shows here
  as `SpaceUsage.state`.
- Commands proxy the server and refresh `GetState` at once (`RefreshState`), so the screen moves without waiting for a
  doorbell:
  - `CreateSpace` (liminal, answering its link; New Space mints the id once when it opens, and the server's `Create`
    is idempotent on it, so a retry after a lost answer is the same Space; the server's refusal of a second
    never-upgraded Space passes through, after a refresh), `UpdateSpace`, `DeleteSpace`;
  - `AssignChats`, `UnassignChats`, `SetSelectAll`;
  - `CreateInviteLink`, which answers the whole URL (the Space screen's new link after a revoke or expiry), and
    `RevokeInviteLink`;
  - `RequestToJoin(token)`, answering the Space's id and name;
  - `AcceptJoinRequest`, `DeclineJoinRequest`;
  - `Leave`, `RemoveMember`, `SetRole`, `TransferOwnership`;
  - `PauseHistory`, `ResumeHistory`, `ContinueHistory`;
  - `ListPlans`, `BeginPurchase`, `FinishPurchase`, `CancelPurchase`, `RestorePurchases`.
- A name is the person's profile: `sign-in`'s `SessionService.SetName`, and `SIGNED_IN` carrying it (`sign-in`'s
  slice 20, V2-444), not this service, because a profile belongs to the person, not to a Space.

**Apps.**
- `ios/Packages/Features/Spaces` and `android/feature/spaces` hold the Spaces list, New Space, the Space screen, the
  assign sheet and Join.
- Routes `Spaces`, `Space(space_id)`, `NewSpace`, `SpacePlan(space_id)` and `JoinSpace(space_id)` join
  `routes.proto`, and each app's `RouteStack` draws them. `Space(space_id)` is also the route a join request's notice
  opens; `SpacePlan(space_id)` is the one every Upgrade opens, from any feature.
- New Space's flow takes its end from its caller (Where a Space is reached), so first run can host it without a
  route.
- The upgrade banner is `UpgradeBanner` in `ios/Packages/DesignSystem` and `android/designsystem`, holding its words
  as those packages hold their components' words (slice 30).
- The UI says "Space" for a Space, liminal or paid, and "group" only for a source group (SP-7); "liminal" is never
  shown (G2). Titles are Title Case.

**Boundaries.**
- `chat-list` draws the pills and the Space view, and places `UpgradeBanner` at the top of a liminal Space's view
  (G2). Its "+" pushes `NewSpace`.
- `media-and-chat-info` draws chat info's frame; this feature fills the Space section.
- `settings-and-devices` keeps the page; this feature adds the Spaces row (V2-453), which is in V4-05's needs.
- `memories` owns admission's spending of the gift and share (V2-403), the importer (20), the import row (21, 22),
  the words-only search a liminal Space's members get (G1), and Remember this's upgrade prompt in an all-liminal
  chat (G4), drawn with `UpgradeBanner`. This feature owns the gift's size, `GetState`'s usage, proration's split
  (slice 29), the commands, authz's liminal reads (slice 6) and the screen's slot.
- `history-ring`'s drawer shows each paid Space's `history_left` and the confirmation's Space names, and full sync's
  upgrade prompt in an all-liminal chat (G4), drawn with `UpgradeBanner`. `suggestions` owns the cache's revocation on
  Assign, Unassign and membership (V2-381), and keeps showing a liminal Space's stored options once slice 6 answers
  `Get` for them.
- `sign-in` owns `SessionService`, the bypass's id check (V2-219) and `SetName` (V2-444). I own `sign-in` too.
- `notifications` owns the notify pass, its notices (V2-493) and their drawing (V2-506 on iOS; its slice 13 on
  Android). Slice 23 (V2-539) is a producer: it hands the pass the whole set of pending join requests this person may
  answer.
- `first-run` (mine too) hosts New Space from First Space with its own end.
- Initials are the core's (`core/store/initials.go`), for members and requesters as for `settings-and-devices`'
  header (V2-523).
- `account-erasure` owns the deletion screen. A Space owner's refusal there links to this feature's Space screen.

## What is wrong

- **The feature has a server and nothing a person can touch.**
  - Evidence: Design. 22 SpaceService methods and the stores' billing are built and tested. No core service, route,
    screen or store library exists.
  - Redesign: the slices below, server first because other features wait on them. V4-02, once one ticket for five
    parts with stale needs (V3-11, V2-19), is rewritten as slice 25, the proof.
- **Unassign under Select All refuses, which contradicts SP-2, C12 and RFC §7.6.**
  - Evidence: `spaces.ErrSelectAll`; `0008`'s `chats` comment, "frozen into the explicit list when one is taken out".
  - The refusal was right while nothing registered chats (V2-29's verdict). Once V2-344 and V2-343 land, the freeze to
    "registered chats less the deselected" is exactly what Select All shared at that instant. Slice 3 (V2-391).
- **No one has a name.**
  - Evidence: `SpaceMember` and `SpaceJoinRequest` hold a `user_id`; `users` has no name (`0004_identity.sql`).
  - An owner deciding on a join request from a link sees a UUID, a dead end for SP-5's accept and decline.
  - Slice 5 (V2-443), then `sign-in`'s slice 20 (V2-444) for the core. `first-run` slice 12 and
    `settings-and-devices` slice 11 wait on V2-444.
- **Usage is invisible.**
  - Evidence: `UsageResponse` is plan, seats and members. `GetState` has no usage state though RFC §7.8 lists one.
  - V2-230 draws an allowance that is "absent until V4-02", and `memories` slice 20's statuses have no source.
  - Slice 2 (V2-440, then V2-441 for `history_left`).
- **The usage period is a UTC month; BI-4 says the store's period.**
  - Evidence: `server/chats/admit.go#FindAdmitPeriod`. `store_subscriptions.period_start` is stored, and only
    `server/billing` reads it back. A Personal subscription bought on the 20th would get a fresh quota on the 1st.
  - Slice 1 (V2-390).
- **The gift is not built.** No server code names it, and `memories`' V2-403 waits on its size. Slice 1 (V2-390).
- **A Space is paid from birth; the owner ruled it starts liminal (2026-12-08, 2026-12-09).**
  - Evidence: `CreateRequest.plan` is required (`in: [1, 2, 3]`), and the bypass grants in `Create`.
  - Redesign (Design, "A Space starts liminal"): slice 27 (V2-446). It deletes the plan from `Create`, the bypass's
    grant at creation, and `CreateSpace`'s "paid already" answer the old design had.
  - It also deletes two carded slices: the link's paid check (V2-392, dropped: a liminal Space's link is the ruling)
    and the 30-day sweep (V2-393, dropped: nothing is deleted, by either half; both tickets carry the note).
- **A liminal Space's terms are ruled (owner, 2026-12-09, both batches); what is built breaks three of them.**
  - Ruled: no AI and no allowance; one seat before the first upgrade; one never-upgraded Space a person at a time,
    living until deleted; a lapsed Space keeps its members, suggestions and memories indefinitely; its members read
    the memories already made by their words, and the options already made keep showing; requests wait for an
    upgrade; one banner, Upgrade to the owner alone, never the word "liminal"; New Space opens the waiting Space's
    Plan screen; the same prompt for Remember this and full sync in an all-liminal chat.
  - Broken by what is built (Design, Server): no cap on never-upgraded Spaces; a lapsed Space's link accepts up to its
    last plan's seats; a lapsed Space's stored options and memories are refused to its members, so they vanish.
  - Redesign: the cap and the accept go into V2-446 and the stored reads into slice 6, both behind the liminal Space's
    Chief architect line (extended 2026-12-10, below); the banner is slice 30 (V2-540), its words the Owner line below.
  - Built as `docs/product.md` now words them, attributed there to the owner (2026-12-09), though the ruling line
    still calls them the steward's readings: a lapsed Space is outside the cap, and its new requests wait.
- **The email invite promised an email that was never sent, and could not match.**
  - Evidence: `space.proto`'s `Invite` comment; no Resend client; the match is on the digest of the email the invitee
    signs in with, which Apple's Hide My Email never matches. `SpaceInvite` sends the address as written to every
    manager's phone.
  - Ruled link only (owner, 2026-12-07), and the RFC amended (chief architect, 2026-12-08). Slice 26 (V2-439) deletes
    it, and with it the only digest of an email the server keeps.
- **No layer acknowledges a Play purchase.** Play refunds an unacknowledged subscription. The app acknowledges after
  `FinishPurchase` answers, so a refund can never follow a granted Space (Design, Purchases). Slice 24 (V2-461).
- **The apps would need product ids, which live only in the server's environment.** `STORE_PRODUCTS` in
  `server/config/stores.go`; copying them into Swift and Kotlin breaks "never hand-copy". Slice 7 (V2-445) serves
  them.
- **"One subscription per Space" meets "one subscription per group".** The billing research's F2.1, F2.2 and I2.1 to
  I2.3: on Apple a second purchase would replace the first Space's subscription inside its group. Three slots
  (Design; owner, 2026-12-07) fix it, in slice 7.
- **A join request's notification is not a chat's** (slice 23, ruled in by the owner, 2026-12-07).
  - `notifications`' host call is `PlatformHost.PostNotifications(chats)`: each item is a chat with lines, and a tap
    opens `Route.conversation`. A request is no chat, and its tap opens `Route.space`.
  - For `notifications`' owner: does the notify pass take a second kind of item (a title, one line, a route), or do
    you want another shape?
  - Answered (ios-engineer, `notifications`, 2026-12-08): yes, a second kind of item, a notice. The CN-5 reminder
    shares it. Shape, in `plan/features/notifications.md` Design 4 ("Notices"):
    - A notice has a key that replaces on re-post, a `routes.v1.Route` its tap opens, and a typed kind (join
      request: the person's and the Space's names). The app writes the words, so no title or line leaves the core.
    - Your slice 23 is a producer. On each held-state read it hands `core/notify`'s sync function (V2-493) the whole
      set of pending requests this person may answer. The pass posts new ones and removes answered ones, once each.
    - Card slice 23 needing V2-493 (not V2-337 alone).
    - The Space route in `routes.proto` is yours, added with the Space screen. iOS draws notices in V2-506. Android
      draws them in `notifications`' slice 13, which is not carded: it waits on the Firebase Owner line, so Android's
      half of V4-02's proof waits with it.
    - Delivery: requests arrive on a server-change doorbell (FCM `NORMAL`, iOS background). In Doze a request may wait
      for a window, and after an iOS force-quit it shows at the next launch. Ringing it as an alert would be a server
      change and an Owner question here.
  - Answered (ftue-growth-specialist, 2026-12-09): taken as shaped. Slice 23 is V2-539, needing V2-493 and V2-448
    (the held state's requests, with names); the `Space` route comes with V2-447. V4-02 needs V2-539 and V2-506; its
    Android half waits on `notifications`' slice 13. Decided, to revert if the owner disagrees: a request rides the
    doorbell's delay in v1, since it is less urgent than a message and an alert would be a server change; the proof
    records the delay.
- **The liminal Space changes RFC rows and schema the chief architect has not ruled** (raised 2026-12-09, extended
  2026-12-10, below).
  - Evidence: RFC §1's summary says Spaces are "paid and store-billed"; §7.7's bypass "checks the account's own id" at
    creation; §7.9's `BillingService` is `VerifyPurchase` and `Restore` with no bypass case. `space.proto` has no
    `PLAN_FREE`, its `Entitlement` comment reads unset `until` as the bypass's grant, and `CreateRequest.plan` is
    required. §7.6's Reads give every read to "an active entitlement", which G1 and BI-6 now overrule for reads that
    cost nothing.
  - V2-446 was carded before the line, so it is blocked until the ruling; everything after it waits on it by needs.
- **One Space pays for a chat; the owner ruled every paid Space holding it shares the cost (2026-12-09).**
  - Evidence: RFC §7.6's funding names "the first paid Space it was assigned to"; `authz.Process`'s Grant names one
    payer; `space_usage` takes a window whole into one Space's row; `history-ring`'s open line would add that one
    payer's id to `FundedChats`.
  - Redesign: Design, "Shared costs", slice 29, behind its Chief architect line below (raised 2026-12-10). Not carded.
- **Enterprise's per-contract quota has no home and no way in** (owner, 2026-12-07, L75a).
  - Evidence: `PLAN_ENTERPRISE`'s option is 5,000,000 for every Enterprise Space; `CreateRequest`'s comment says
    "Enterprise is an operator's to provision", and nothing provisions it: `server/cmd/server` has no operator
    command, and no `SpaceService` call grants a plan.
  - Redesign: Design, "Enterprise is set by hand, per contract": `spaces.month_quota` and an operator command.
    Slice 28, behind its Chief architect line below.
- **Initials had two possible owners.** V2-443 said the apps draw initials "by their own rule", which would write the
  rule in Swift and Kotlin beside the core's `core/store/initials.go`. Settled with `settings-and-devices`' line ("The
  header's initials had no source"): the core gives a member's and a requester's initials beside the name in
  `ObserveSpaces` (V2-447, V2-448); V2-443, V2-452 and V2-457 say so.
- **Kept, with the reason.**
  - Space colours stay the creator's pick (C135).
  - Create before upgrading: a liminal Space exists so its link can be shared during creation (the ruling), and
    `VerifyPurchase` needs a Space the caller owns.
  - `PLAN_FREE` keeps its name: it is the plan of a Space never upgraded, which a lapsed Space (liminal too, keeping
    its last plan) is not, so `PLAN_LIMINAL` would name the wrong set.
- **Hand-offs answered (2026-12-08).**
  - `memories` ("Line for `spaces-and-billing`'s owner"): yes. V2-441 is slice 2's `history_left` ticket; it needs
    V2-403 and calls `chats.FindHistoryLeft` and nothing else, and its unit test pins the two equal. `memories` slice
    20 can be carded needing V2-440 and V2-441; slice 21 needing V2-452 (the iOS Space screen) and 22 needing V2-457.
  - `settings-and-devices` ("The profile has nowhere to live"): the core read is `sign-in`'s slice 20, carded as
    V2-444, needing slice 5's V2-443; card the header needing V2-444. `sign-in.md`'s slice 20 still reads "not
    carded" until that file's next session.
  - `chat-list`: slice 9 is V2-448, so the Space pills can be cut on `ObserveSpaces`.
- **Hand-offs answered (2026-12-09).**
  - `first-run` ("`spaces-and-billing` (mine too)"): agreed. New Space takes its end from its caller, its default the
    Space screen (V2-451, V2-456 build it), and first run's root hands First Space a New Space that ends back in first
    run (`first-run`'s slice 16). Screens, calls and copy do not change. Leaving its Plan with "Not now" leaves a
    liminal Space with its banner, which `first-run.md` now says (2026-12-10).
  - `memories` ("Line for `spaces-and-billing`'s owner (2026-12-09)"): the slot needs no other shape. V2-452 and
    V2-457 keep it empty and named between usage and the plan controls, and V2-514 and V2-515 fill it inside the
    Spaces module. `ObserveSpaces` drops `HistoryImport`, so the import's status has one source for the app,
    `ObserveMemoryImport`.
  - `settings-and-devices` ("The header's initials had no source"): agreed; the core gives Space members' initials
    (What is wrong, "Initials had two possible owners"). As `sign-in`'s owner I leave V2-523 as carded, after V2-444.
  - `notifications` (slice 23): above, under "A join request's notification is not a chat's".
- **Hand-offs (2026-12-10), from the owner's liminal and proration rulings.** Each owner answers in its own file.
  - For `history-ring`'s owner (its open Chief architect line, a payer's id in `FundedChats`): with proration there
    is no one payer, so I propose you withdraw that line. The drawer reads, for each Space in `ChatRow`'s list, that
    Space's paid state and its own `history_left` from the held `SpaceUsage` (V2-440, V2-441), through V2-239's
    reader; a full sync stops only when every paid Space's is spent (G5). `FundedChats` names no payer (only All's
    Space, for `suggestions`). This is Design, "Shared costs", and slice 29's Chief architect line names it, so the
    chief architect rules both together.
    Your slice 19 then needs V2-441 and your slice 16, not slice 29: the split changes how much each Space spends,
    not what the drawer reads. The full-sync prompt in an all-liminal chat (G4) is `UpgradeBanner` (V2-540),
    whose Upgrade pushes `SpacePlan(space_id)` (V2-447).
  - For `memories`' owner: Remember this's prompt in an all-liminal chat (G4) is `UpgradeBanner` (V2-540), carded
    today, so your slice 28 can be carded needing it. Your two 2026-12-10 lines, taken: `authz.ReadMemoryWords` is
    the action slice 6 builds, as your G1 Chief architect line proposes, and my liminal line now names it so both
    are ruled together; your room rule, assignment-ordered Grant and RFC §7.3 step 1 are in my proration line as you
    wrote them; no `committed_window_shares` row, since nothing shows or audits a window's split. Slice 29 builds the
    split in `admit.go` with you reviewing it, and your slice 27 is the core's side.
  - For `suggestions`' owner (your Boundaries' open hand-off, 2026-12-10), taken into my lines:
    - All's Space: the Grant now names the paying set in assignment order, not by id, and my proration line adds
      `FundedChats`' `all_spaces` and `select_all_space`, the first paid Space by assignment, for All alone, read
      through V2-239's reader.
    - No AI for a liminal Space: as you wrote; `Generate`, `Ask` and the eager run keep the paid decision.
    - A lapsed Space's options: slice 6 opens `Get` alone to a liminal Space's members (membership and assignment, no
      entitlement), as your `suggest.Find` change takes it; your slice 28 builds on it once both are ruled.
    - Your slice 27's Upgrade (and every Upgrade) pushes `SpacePlan(space_id)` (V2-447), the Plan screen for one
      Space, which the Space screen's Upgrade opens too.
  - For `chat-list`'s owner: a liminal Space's view of its chats (its pill) shows `UpgradeBanner` (V2-540) at the
    top, Upgrade to the Space's owner alone, pushing `SpacePlan(space_id)` (G2). Whether a Space is liminal is
    `SpaceUsage.state` unpaid in the held state (V2-440), read through V2-239's reader.
  - For the security engineer (authz's reviewer): slice 6 opens two reads to an unpaid Space's members (stored
    options and words-only memory search), and V2-446 refuses Accept on any unpaid Space. Both are in the liminal
    Space's Chief architect line; slice 6 is `risk: high` when carded.

Owner: SP-2 lists creation's steps as chats, name, invites, plan, and the mock-up v5 you approved had invites before the plan. (a) As written: invites are collected before paying, held on the phone, and sent once the plan activates, and Personal shows an invite step it cannot use. (b) Mine: chats, name, plan and Buy, then the Space screen opens with Invite people first; 3 screens instead of v1's 7. (c) Plan first, then chats and name. Undo: one screen moves in each app's flow. Meanwhile (b).
Ruled (owner, 2026-12-07): (a), as SP-2 and the approved mock-up: chats, name, invites, plan; invites are held on the phone until the purchase. Not the recommended pay-first order (b), which was the meanwhile.
Ruled (owner, 2026-12-08), asked by the product steward (what creation's invite step holds before the purchase): a Space starts as a free Space, its invite link is minted at creation, and the payment screen only upgrades the Space. The owner's words: "it should start off as a free space, the link should be minted then. the payment screen only upgrades the space". This supersedes the 2026-12-07 line's "invites are held on the phone until the purchase", slice 4's "paid only" link (V2-392, todo), and the never-paid half of slice 6's 30-day sweep (V2-393, todo). SP-1, SP-2, SP-5, BI-1, BI-5, BI-6, BI-8, C46, C134 and C138 are amended. What a free Space gets (memories, suggestions, an allowance, seats, how many a person may own, how long one lives unpaid, and how it differs from a lapsed Space) is **Pending** the owner on SP-1; until answered the server's AI serves only a paid Space, as before.
Answered (ftue-growth-specialist, 2026-12-08): built as Design's "A Space starts free" and "New Space": four screens, the free Space created and its link minted on Name's Continue, Invite shares it, Plan upgrades or "Not now". Slice 27 (V2-446); V2-392 and V2-393 dropped; the Pending's meanwhile is in What is wrong.
Ruled (owner, 2026-12-09), asked by the product steward (what a free Space gets): a free Space is a "liminal space": like a paid Space with nothing that costs money, so no AI at all (no memorising, reply options, Ask or Remember this) and no allowance. It exists from creation, once its chats are picked, until the payment completes, and again once a payment lapses, and it always shows a banner prompting an upgrade to continue. The owner's words: "it should be like a paid space but with nothing that costs me money (e.g. no ai at all). currently a free space should probably be labelled "liminal space", because it should only exist in the moment a user creates a space, selected their chats, but hasn't completed the payment flow, or has their payments expire. a "liminal space" should always have a banner that prompts users to upgrade to continue". Before its first upgrade it seats its owner alone, and join requests wait, accepted after the upgrade. A never-upgraded one lives indefinitely, one per person at a time, so V2-393's never-paid deletion goes. A lapsed Space keeps its members and suggestions indefinitely and reverts to a liminal Space, not paused then deleted after 30 days ("keep them indefinitely, but revert to liminal space"), so slice 6 has nothing left to delete. A chat in several paid Spaces has its usage prorated across all of them, not funded by the oldest ("can we implement proration of usage across all paid spaces? seems like the only fair option rather than the oldest always bearing"). SP-1's Pending is replaced by SP-8; PU-2, SP-2, SP-5, SP-6, SP-7, BI-1, BI-4, BI-5, BI-6, SU-6, HI-5, ME-1, ME-5, NF-1, NF-4, C46, C48, C49, C134, C138 and C153 are amended. The product steward's readings, each marked in SP-8, C46 or C48 and overturnable by the owner: the one-per-person cap counts only never-upgraded Spaces, so a lapsed one is outside it; a lapsed Space's new requests also wait for an upgrade; a liminal Space's members keep reading the memories already made (awaiting the owner, and not in NF-4, which says "paid", since a member's only read is search and its query is an embedding call); proration is in equal shares; All shows the options of the paid Space the chat was first assigned to. Still **Pending** the owner (SP-8, BI-4): the banner's words and placement, and whether "liminal" shows in the UI; New Space when the person already has a never-upgraded liminal Space; Remember this and a full sync's confirmation in a chat whose Spaces are all liminal; what a chat's processing does once one of its paid Spaces has spent its month, and whose gift its history spends.
Ruled (owner, 2026-12-09, second batch), asked by the product steward, each the recommended option: (G1) members of a liminal Space read the memories already made of its assigned chats by word search only, with no call that costs money, and nothing new is made; this replaces the steward's reading above and NF-4's "awaits the owner". (G2) The banner is one, on the Space's screen and on its pill's view of the chats; only the Space's owner sees Upgrade on it; the word "liminal" never reaches the UI (it stays a spec term). (G3) New Space while the person already has a never-paid liminal Space opens that Space's plan screen instead of refusing. (G4) Remember this, or turning on full sync, in a chat whose Spaces are all liminal shows the same upgrade prompt as the banner. (G5) When a chat is shared by paid Spaces and one has spent its month, the Spaces with allowance left share the cost; memorising stops only when all are spent; and each Space's gift pays its own share of the chat's history. SP-8, BI-4, HI-5, ME-5, CH-11, NF-4, C46, C48, C134 and C153 are amended. Still **Pending** the owner (SP-8): the banner's words; meanwhile this feature drafts them for the owner's review. Still the product steward's readings, unruled: lapsed Spaces outside the one-per-person cap, a lapsed Space's new requests waiting, equal shares among the Spaces that pay, and All's Space.
Answered (ftue-growth-specialist, 2026-12-10): both batches built into Design ("A Space starts liminal", "The banner", "Shared costs", New Space's redirect). The second batch answers what the first left Pending, so nothing here waits on the owner but the banner's words, drafted in the Owner line below and drawn meanwhile. `PLAN_FREE`'s options (1 seat, 0 messages, 0 gift, not sold) are now the ruling. The one-per-person cap and Accept refused on any unpaid Space go into V2-446, and the reads a liminal Space keeps (stored options, memories by their words) into slice 6, rewritten from the 30-day deletion to "a lapsed Space reverts to liminal"; both are behind the liminal Space's Chief architect line, extended today. Proration is slice 29, behind a new Chief architect line, and not carded. The banner is slice 30 (V2-540), ready now. V2-392 and V2-393 stay dropped with the steward's notes. The readings the ruling line leaves to the steward (a lapsed Space outside the cap, its new requests waiting, equal shares, All's Space) are built as `docs/product.md` words them, which attributes them to the owner (2026-12-09); All's Space needs one field, in the proration line.

Owner: the liminal Space's banner words (SP-8: "drafted by `spaces-and-billing` for the owner's review"). (a) Mine: to the Space's owner, "Family needs an upgrade for memories and suggestions." with Upgrade; to anyone else, "Family needs an upgrade for memories and suggestions. Only its owner can upgrade it."; in a chat whose Spaces are all liminal, "These Spaces need an upgrade for memories and suggestions." over each Space the person owns with its own Upgrade; the state's label in a Space's usage (SP-6), "Needs an upgrade". The same words before a first upgrade and after a lapse, since "upgrade to continue" fits both. (b) Name what stops: "Family is not upgraded: no new memories, suggestions or Ask." (c) Your own words. Undo: one string per platform, in each design system's `UpgradeBanner` (V2-540). I recommend (a). Meanwhile (a), which V2-540 draws.

Owner: email invites (SP-5, C138). (a) Keep them, built after O-8 gives Resend and a sending domain; they reach only invitees who sign in with that exact address, which Apple's Hide My Email never does. (b) Link only in v1, shared from the share sheet, which is how a person in WhatsApp shares anyway; this deletes `Invite`, `RevokeInvite`, `Join`, `Invitation`, `space_invites`, `users.email_digest` and O-8's Resend item. (c) Both, link first. Undo: (b) is a deletion that a later slice can rebuild from git. I recommend (b). Meanwhile no screen offers email.
Ruled (owner, 2026-12-07): (b), link only, shared from the share sheet; delete the email invite code and O-8's Resend item.

Chief architect: the ruling above contradicts the locked RFC, which keeps email invites: §7.1's "invite email" (`docs/architecture/rfc-v3.md` line 781), §7.3's "invite-email retries" (line 929), §7.6's invite (line 1035), §7.7's "Invite email goes through Resend" (line 1129) and §7.9's `SpaceService` `Invite` and `Join` (line 1173). Rule their removal before the slice that deletes the email invite code. (C138 and SP-5 still promise email invites too; they are the owner's rows.)
Ruled (chief architect, 2026-12-08): removed from the RFC now. §7.1's "invite email" and §7.3's "invite-email retries" go; §7.7's Invite email bullet goes (its heading stays, since tickets link its anchor); §7.2's control.db names invite links and join requests; §5.5's and §7.6's invite is making or revoking the Space's link; §7.9's `SpaceService` loses `Invite` and `Join` and names `CreateLink`, `RevokeLink` and `RequestToJoin`. The line's parenthesis is stale: C138 and SP-5 now say link only. Checked: the email digest exists only for invites (`identity.keepEmail` writes it at sign-in; `spaces.bumpInvitee` and `Join` read it), and no deferred kind sends email, so the deletion also stops the server keeping any digest of a person's email. The slice: a schema commit first, reserving the numbers and names of `Invite`, `RevokeInvite`, `Join`, their messages, `Invitation` and `GetState`'s invitations (buf breaking holds them); then `server/spaces/invites.go`, `keepEmail`, `HashEmail`, `SetUserEmail`, `ListUsersByEmail` and the invite queries go, and a new control migration drops `space_invites` and `users.email_digest` (0008 is never edited). O-8 already drops its Resend item. Not ruled here, and yours: with L14's (a), creation's invite step can no longer hold addresses, so what it holds on the phone until the purchase is your design.
Answered (ftue-growth-specialist, 2026-12-08): slice 26 is V2-439, as ruled, and also deletes `SpaceInvite` and `Space`'s field of them. The invite step holds nothing on the phone: the owner's 2026-12-08 ruling makes the Space exist, free, before it, so it shows the minted link.

Owner: what members (not owners or admins) see of usage (SP-6's "—"). (a) The state alone: live, paused, month used up. (b) The state, plus the month's messages and the gift left, since each member's import spends them and the history drawer confirms against them. (c) Nothing. Undo: one authz rule on which fields `GetState` fills. I recommend (b). Meanwhile (a).
Ruled (owner, 2026-12-07): (b), the state plus the month's messages and the gift left.
Answered (ftue-growth-specialist, 2026-12-08): every member gets all of `SpaceUsage`, `history_left` too, since the drawer confirms against it; V2-440 fills no field by role.

Owner: the invite link's address and the Enterprise contact (O-8). (a) The product's own domain, for example `https://telephone.computer/join`, served by the server; you register the domain and its DNS. (b) Staging's and production's Fly hosts, with no domain to buy, and a link that reads like infrastructure. Enterprise: an email address you name, or the row stays hidden. Undo: one configuration value. Meanwhile (b), and the Enterprise row is hidden.
Ruled (owner, 2026-12-07): (b), the Fly host for now. The Enterprise contact row stays hidden (not asked).

Owner: the profile photo (ID-4: "an optional photo, shown to invitees"). (a) Build it: a picture of a person on our server, with its own erasure and moderation. (b) A name only in v1, with initials as the avatar (`SpaceTile`'s monogram), and the photo after v1. Undo: the photo is additive later. I recommend (b). Meanwhile (b).
Ruled (owner, 2026-12-07): (b), name only for v1, initials as the avatar; the photo after v1.

Owner: StoreKit needs O-6. (a) The feature closes on Play's sandbox and on iOS through staging's bypass, and iOS's StoreKit sandbox becomes one line of G5 once O-6 exists. (b) It stays open until O-6. Undo: none, since only the closing moves. I recommend (a), as `sign-in` did for Apple. Meanwhile slices 17 and 24 are cut so that (a) holds.
Ruled (owner, 2026-12-07): (a), the feature closes on Play's sandbox and iOS through staging's bypass; StoreKit's sandbox becomes a G5 line once O-6 exists.

Owner: how many paid Spaces one person may own per store account. Apple allows one live subscription per subscription group, and Play probably one per product, so each concurrent Space needs its own group or product, set up in App Store Connect and Play Console (research 2026-10-17, I2.1 to I2.3). (a) 3 slots: three groups on Apple and three products on Play, nine products a store. (b) 1 slot: one paid Space per person, and a second Space waits until the first is deleted. (c) 5 slots. Undo: adding slots is console work and one configuration value; removing them strands live subscriptions. I recommend (a). Meanwhile slice 7 reads whatever `STORE_PRODUCTS` lists.
Ruled (owner, 2026-12-07): (a), 3 slots (nine store products).

Owner: a request to join through a Space's link raises a notification to the owner and admins ("Aisha asked to join Family"). NO-1 covers messages only, so this is a new kind of notification. (a) Yes, one per request, and tapping it opens the Space. (b) No: a count on the Spaces row and on the Space only, so a requester may wait until an owner happens to open it. Undo: slice 23 is the whole of it. I recommend (a). Meanwhile (b), and slice 23 waits.
Ruled (owner, 2026-12-07): (a), one notification per request to the owner and admins, opening the Space.
Answered (ftue-growth-specialist, 2026-12-08): slice 23 is in V4-02's scope, carded once `notifications` answers the non-chat item (What is wrong).

Chief architect: a person's name. `users.name`, set by a new `AuthService.SetName(name)` (1 to 64 characters, `SENSITIVITY_IDENTIFIER`), and read into `SpaceMember.name`, `SpaceJoinRequest.name` and `GetStateResponse.name`; the core exposes it as `sign-in`'s `SessionService.SetName`. The name goes with the user's erasure through `users`' row. RFC §7.9's table and ID-4's storage change in slice 5's schema commit. This deletes the "profile has nowhere to live" lines in `first-run` and `settings-and-devices`.
Ruled (chief architect, 2026-12-07): accepted. Today `SpaceMember` and `SpaceJoinRequest` carry only a user id, so an owner cannot tell who asks to join (SP-5); one column on `users`, read into the answers that show people, is the smallest owner, and `DeleteUser` (`server/store/control/queries.sql:50`) already takes it with the account. `SENSITIVITY_IDENTIFIER` is right, as for `Space.name`: a name a person chose for others to see, which control.db may store, where CONTENT is what comes from chats. RFC §7.9's `AuthService` row and ID-4's storage change in slice 5's schema commit.
Answered (ftue-growth-specialist, 2026-12-08): carded as V2-443; the core's side is `sign-in`'s V2-444.

Chief architect: usage in `GetState`. `Space.usage` (Design) with its counts rounded to 1% of the quota, so the ETag moves at most about 100 times a period, and `SpaceService.Usage` and its two messages deleted; RFC §7.8's "usage states" and §7.9's SpaceService row change in slice 2's commit. `history_left` is computed by admission's own function, which `memories` slice 19 writes.
Ruled (chief architect, 2026-12-07): accepted. RFC §8.4 already gives quota and usage presentation to the server, "returned computed in `GetState`", and `UsageResponse` repeats what `Space` holds (plan, seats, members), so this is conformance and a deletion. Rounding to 1% bounds the ETag's churn (`server/state/state.go#DeriveETag` digests the whole answer), and `state_version` still moves only on usage-state edges. RFC §7.8's "usage *states*" and §7.9's `SpaceService` row change in slice 2's commit.
Answered (ftue-growth-specialist, 2026-12-08): carded as V2-440 and V2-441. One state is added to the line's: unpaid, which with the plan tells a free Space from a lapsed one.

Chief architect: `BillingService.ListPlans(space_id)`, the apps' one source of store product ids, read from `STORE_PRODUCTS` grouped into store slots (Design: one person, several Spaces), answering the Space's own slot or the caller's first free one; and the core's `space_purchase` row, which holds a purchase's Space between the store's sheet and `VerifyPurchase`, so the proof crosses app to core to server with the server as its only verifier (RFC §8.3's store row). RFC §7.9 gains `ListPlans` and the plain-HTTP rows `/join` and `/.well-known/assetlinks.json` in slices 4 and 7.
Ruled (chief architect, 2026-12-07): accepted with one change. The server's configuration as the one list of product ids (`server/config/stores.go` already maps many products to a plan) keeps product ids out of both apps, and the core's row turns a kill between the store and `VerifyPurchase` into one relaunch. The change: `space_purchase` holds at most one purchase, and `BeginPurchase` for another Space is refused while one is held, until it is verified or the app reports its sheet cancelled or failed (that call's form is yours). Otherwise two new Spaces begun before either is verified both get the caller's first free slot, so the second buys into the first's subscription group, and a proof can meet the wrong Space; slice 11 adds both cases to its tests. `/join` and `/.well-known/assetlinks.json` read nothing from the request, so they need no RFC §8.3 row; §7.9's plain-HTTP row gains them in slice 4, and `ListPlans` in slice 7.
Answered (ftue-growth-specialist, 2026-12-08): the call is `CancelPurchase(space_id)`; a pending payment is neither verified nor cancelled, so it keeps the row. Slices 7 (V2-445), 4 (V2-442) and 11 (V2-450, with both cases in its Done when). Under the free-Space ruling the bypass also enters through `VerifyPurchase` (a bypass case of `Purchase`, V2-446), so the server stays the one door that upgrades a Space; `ListPlans` says when it applies. No RFC row changes beyond the ruled ones.

Chief architect: the Select All freeze in `server/authz` (slice 3) is RFC §7.6 as written, so I read it as conformance, not a redesign. Object if you read it otherwise.
Ruled (chief architect, 2026-12-08): conformance, as you read it. RFC §7.6 says "Deselecting one chat writes the explicit list in one transaction, which freezes it", and C12 says Select All takes in future chats until one is deselected. The refusal (`spaces.ErrSelectAll`) was a stopgap while the server could not list a person's chats, which V2-344 and V2-343 end. The freeze takes the chats the server holds registered at that instant, so V2-391's needs stand, and its done condition should add that a chat registered after Select All was turned on stays assigned through the freeze. No RFC change.
Answered (ftue-growth-specialist, 2026-12-08): V2-391's Done when has the case.

Chief architect: a Space starts liminal (owner, 2026-12-08 and 2026-12-09; SP-8 new, C134, SP-1, BI-1 and BI-6 amended; rewritten 2026-12-10 from "starts free", unruled until now). A liminal Space is one with no entitlement, never upgraded (`PLAN_FREE`) or lapsed (its last plan kept), and has nothing that costs money. The RFC and schema rows it moves, in V2-446's schema commit unless said: (1) RFC §1's summary, "paid and store-billed, one subscription per Space", becomes "liminal, with no AI, until one store subscription per Space upgrades it" (memories still come only from a paid Space, as the line above it says). (2) §7.6's Reads: every call that embeds, calls a model or funds a chat keeps "an active entitlement", so a liminal Space gets no server AI and funds no chat; two reads that cost nothing are opened to a liminal Space's members, in slice 6 (not V2-446): `suggestions`' `Get` of the options already stored (BI-6: "keep them indefinitely"), and a search of the assigned chats' memories by their words, with no embedding (G1): `authz.ReadMemoryWords`, beside `ReadMemories`, granted on membership and the chat assigned by its owner with or without an entitlement, by the same `ListFunding` read with its paid filter lifted, while `ReadMemories` stays paid only, so suggestions, Ask and the cache's epochs never read a liminal Space (`memories`' own Chief architect line on G1 proposes this action and the Space search sentence; rule the two together). Its link and join requests work as for any Space, but Accept needs an active entitlement as well as a free seat (`ErrNotPaid`), so a lapsed Team Space cannot fill its old seats (SP-5, SP-8). (2a) One never-upgraded Space a person: `Create` refuses a second `PLAN_FREE` Space its caller owns (`FailedPrecondition`), checked after `Create`'s idempotency on the id, so a retry is never refused; a lapsed Space neither counts nor is capped (BI-1, SP-8). No deletion of any Space but its owner's (BI-6, C49). (3) §7.7's bypass upgrades at the plan screen, not at creation: a staging case of `VerifyPurchase`'s `Purchase` naming the plan, honoured for V2-219's allowed users only, so one door upgrades a Space and the gift is set by one function. (4) §7.9: `SpaceService.Create` takes no plan; `BillingService` is `VerifyPurchase` (a store proof, or staging's bypass case), `Restore` and `ListPlans` (ruled, with `bypass` added). (5) Schema: `PLAN_FREE` appended with its ruled options (1 seat, 0 messages, 0 gift, not sold), its comment naming it the plan of a Space never upgraded; `CreateRequest.plan` reserved; `Space.entitlement` absent means unpaid (liminal: never upgraded or lapsed) and present with no `until` a grant with no end, and `Entitlement`'s comment says so; `SpaceUsage.state` unpaid covers both, and the plan tells them apart. (6) No server answer carries the link: the core's `CreateSpace` calls `Create` then `CreateLink` and answers it, and a retry mints a fresh link over the lost one, since `Create` keeps only the token's digest. V2-446 is blocked until this is ruled.

Chief architect: Enterprise's monthly quota is set per contract by hand (owner, 2026-12-07, L75a; C134). `spaces.month_quota INTEGER` (a new control migration; empty means `Plan`'s option, 5,000,000 for Enterprise), read by one function that admission and `SpaceUsage.month_quota` both call. Set by an operator command of the server binary, run on the Fly machine over `fly ssh console`: it names the Space, the quota and the contract's end (or none), and in one control.db transaction through `server/authz` makes the Space Enterprise, grants or ends its entitlement, sets the quota, sets the gift once and bumps the members. No API method and no app UI, so no Connect row and no §8.3 boundary beyond the command's flags, which it validates. RFC §7.7's billing gains "Enterprise is granted by an operator command, its quota per contract", and §7.10 names the command. Slice 28 is carded on the ruling.

Chief architect: a chat's processing is prorated across every paid Space holding it (owner, 2026-12-09; BI-4 and C48 amended, G5), replacing "the first paid Space it was assigned to". What moves, in slice 29 (Design, "Shared costs"): (1) RFC §7.6's funding and §7.3 step 1 ("The funding Space follows C48: the oldest assignment" becomes "the paying Spaces are every paid Space holding the chat (C48)"): the one Funding query answers, per chat, every Space holding it with an active entitlement, and `authz.Process`'s Grant names that set in assignment order, where it names one payer today, so the first stays readable for `suggestions`' All (SU-6); still one decision per request. (2) §7.7's usage: admission splits a window of n messages among the set's Spaces with room (`memories`' rule: the month left for live and edit windows; for history the Space's own `FindHistoryLeft`, its gift first, and none while it has paused its import, by `memories`' meanwhile until the owner answers its Owner line on a paused Space), n div k each and the remainder one message each to those with the most room (ties by id), so one-message windows alternate; a share past a Space's room takes what is left and the excess re-splits; every share commits to its own Space's `space_usage` (messages, and history after its gift) in its own period, in admission's one control transaction, idempotent on `committed_windows`; admission refuses only when the rooms together cannot hold the window. No new table: `space_usage` counts shares, and a window's split keeps no row of its own (`memories`' optional `committed_window_shares` is not needed: nothing shows or audits a split). (3) Reply options and Ask are one Space's (SU-4) and never split. (4) Schema: no payer anywhere. A Space's spend shows in its own `SpaceUsage`, so `history-ring`'s open line (a payer's id in `FundedChats`) is withdrawn by this one, if you agree. One additive field for SU-6 alone: All shows the options of the paid Space the chat was first assigned to (owner, 2026-12-09, the steward's reading), which the phone cannot work out. `FundedChats` is `select_all` and sorted `keys` today, so it gains `all_spaces`, a map from each key to the paid Space that chat was first assigned to, and `select_all_space`, that Space for the chats Select All alone covers (the paid Space whose Select All came first); both IDENTIFIER, the first of the Grant's assignment-ordered set, read only through V2-239's reader by `suggestions` and `chat-list`, never as a payer. Both owners are told (What is wrong, hand-offs 2026-12-10). Slice 29 is carded on the ruling, needing V2-390, V2-403 and V2-441.

## Slices

Every slice reads this file first; each ticket holds its recipe, files, done condition and what must not change.
Every app slice has the art director judge its changed images (blocking), and puts no count, limit, price or product
id in Swift or Kotlin: those come from `Plan`'s options, `GetState`, `ListPlans` or the store. A schema change is its
own first commit, through `mise run gen`. A migration takes the next free number when the slice lands. Server slices on
authz, billing or custody are `risk: high` (Opus); the rest run on the small model.

**Build order** (ranked in this order). Carded 2026-12-06: 1 V2-390, 3 V2-391. Carded 2026-12-08: 26 V2-439, 2
V2-440 and V2-441, 4 V2-442, 5 V2-443 (with `sign-in`'s V2-444), 7 V2-445, 27 V2-446, 8 V2-447, 9 V2-448, 10 V2-449,
11 V2-450, 13 V2-451, 15 V2-452, 14 V2-453, 12 V2-454, 16 V2-455, 19 V2-456, 21 V2-457, 20 V2-458, 18 V2-459, 22
V2-460, 24 V2-461; 25 is V4-02, blocked on the uncarded below. Carded 2026-12-09: 23 V2-539. Carded 2026-12-10:
30 V2-540. Dropped: V2-392, V2-393.
- Ready now: 1, 26, 7, 4 and 30. 27 (V2-446) is blocked on its Chief architect line (the liminal Space), and 8 onward
  wait on it by needs. The rest wait on tickets. 15 (V2-452) also needs 30, which it places.
- Shared files are sequenced by needs: `space.proto` and `authz/spaces.go` run 1, 26, 2, 5; `Create` and billing run
  1, V2-219, 7, 27; the iOS package and the Android module are both made by 13, so every other app slice needs it.
- Merged 2026-12-09 (owner: a screen is one ticket built by one session on both apps): 19 V2-456 into 13, 21 V2-457
  into 15, 20 V2-458 into 14, 18 V2-459 into 12. 16 and 22 (the scheme and the verified App Link) and 24 (Play
  Billing) stay split as platform machinery, Android after iOS.
- Not carded: 6 (waits on the liminal Space's Chief architect line), 17 (waits on O-6), 28 and 29 (each waits on its
  Chief architect line).

1. **The gift and the store's period.** V2-390. server-engineer, Opus, `risk: high`. `memories`' V2-403 waits on
   it. The gift's set-once is one function, which 27 calls again at the bypass's upgrade.
2. **Usage in `GetState`.** V2-440 (state, quota, month and gift left; `Usage` deleted), then V2-441 (`history_left`
   and "history paused automatically", from `chats.FindHistoryLeft`). server-engineer with the contracts engineer,
   Opus, `risk: high`. Needs 1 and 26; V2-441 also V2-403.
3. **Taking one chat out of Select All freezes the list.** V2-391. server-engineer, Opus, `risk: high`. Needs V2-344
   and V2-343.
4. **The link's page and App Links.** V2-442. server-engineer, Sonnet. `GET /join` (the token only from the
   fragment) and `assetlinks.json`; RFC §7.9's plain-HTTP row.
5. **A person's name.** V2-443. server-engineer with the contracts engineer, Opus, `risk: high` (an IDENTIFIER on
   `users`, erased with it). Needs 26 and 2. The core's side is `sign-in`'s slice 20, V2-444, needing it.
6. **A lapsed Space reverts to liminal, and its members keep what was made** (BI-6, SP-8, G1; rewritten 2026-12-10
   from the 30-day deletion, which the owner ruled out). Not carded: waits on the liminal Space's Chief architect
   line. server-engineer, Opus, `risk: high` (authz). In `server/authz`, two reads that cost nothing are decided for
   a liminal Space's members as for a paid one's: `suggestions`' `Get` of stored options, and `ReadMemoryWords`, a
   new action beside `ReadMemories` for the words-only search of the assigned chats' memories (`memories`' slice 26
   searches through it, G1); `ReadMemories` and every call that embeds, calls a model or funds a chat still need an
   active entitlement. Nothing is deleted. A `server/flows` test: a Team Space with a member, options and memories
   lapses; the member still gets the stored options and is granted `ReadMemoryWords` but not `ReadMemories`;
   generation, Ask and processing are refused; a resubscription restores everything; a never-upgraded Space's member
   (none but its owner) is granted the same reads over nothing. Needs 27 (V2-446).
7. **`ListPlans` and three store slots.** V2-445. server-engineer with the contracts engineer, Opus, `risk: high`.
8. **The core's schema: `SpaceService` and the routes.** V2-447. contracts-engineer, Sonnet. Needs 2, 5, 7 and 27.
9. **The core: Spaces, creating and assigning.** V2-448. core-engineer, Sonnet. Needs 8. `chat-list`'s Space pills
   build on its `ObserveSpaces`.
10. **The core: links, joining, members and the import's commands.** V2-449. core-engineer, Sonnet. Needs 9.
11. **The core: one purchase at a time.** V2-450. core-engineer, Opus, `risk: high`. Needs 9.
12. **Chat info's Space section and the assign sheet, on both apps.** V2-454. ftue-growth-specialist, Sonnet. Needs 13
    and `media-and-chat-info`'s V2-315 (chat info, both apps). V2-354's offer then opens it.
    - Android: `android/feature/spaces`' `SpaceSheet.kt` (a modal bottom sheet) and `ChatSpacesSection.kt`, the same
      words as iOS's.
13. **New Space, on both apps** (four screens; makes `ios/Packages/Features/Spaces` and `android/feature/spaces`; its
    end given by its caller, for `first-run`'s First Space). V2-451. ftue-growth-specialist, Sonnet. Needs 10 and 11.
    The Space it creates is liminal until its upgrade (SP-8, owner, 2026-12-09). Its Plan screen is also the route
    `SpacePlan(space_id)`, and with a never-upgraded Space in hand New Space opens that Space's Plan screen, with
    Delete to start again (G3).
    - Android: the same four screens word for word; Share through `Intent.createChooser`; `RouteStack.kt`'s
      `NewSpace` destination.
14. **The Spaces list and Settings' row, on both apps.** V2-453. ftue-growth-specialist, Sonnet. Needs 13 and V2-366
    (Settings, both apps).
    - Android: `android/feature/spaces/SpacesScreen.kt`, the `Spaces` destination, and the row in Android's Settings.
15. **The Space screen, on both apps.** V2-452. ftue-growth-specialist, Sonnet. Needs 13 and 30. `memories`' slice
    21 places its row in it; the upgrade banner (30) heads it while the Space is liminal.
    - Android: `android/feature/spaces`' `SpaceScreen.kt` and one file per section, split as on iOS; the `Space`
      destination in `RouteStack.kt`.
16. **iOS: joining by link** (the `telephonecomputer` scheme). V2-455. chat-ux-engineer, Sonnet. Needs 15 and 4.
17. **iOS: StoreKit: buy, change plan, restore.** Not carded: waits on O-6, and is not in the proof (owner,
    2026-12-07). ios-engineer, Opus, `risk: high`. A `StoreClient` in `ios/Packages/Platform` that loads products by
    `ListPlans`' ids, buys with `appAccountToken`, listens to `Transaction.updates` from launch, finishes only after
    `FinishPurchase`, and calls `CancelPurchase` on a cancelled sheet; an Xcode StoreKit configuration test of buy,
    kill and relaunch, change plan and restore; then G5's StoreKit sandbox line.
18. **Merged into slice 12** (V2-459, dropped 2026-12-09): one session builds both apps.
19. **Merged into slice 13** (V2-456, dropped 2026-12-09): one session builds both apps.
20. **Merged into slice 14** (V2-458, dropped 2026-12-09): one session builds both apps.
21. **Merged into slice 15** (V2-457, dropped 2026-12-09): one session builds both apps.
22. **Android: joining by verified App Link.** V2-460. android-engineer, Sonnet. Needs 16, 15 and 4.
23. **A join request tells the owner and admins** (owner, 2026-12-07). V2-539. core-engineer, Sonnet. A producer of
    `notifications`' notices: on each held-state write it hands `core/notify`'s sync function (V2-493) the whole set
    of pending requests, each keyed `join/<space_id>/<user_id>`, of the join request kind (the person's and the
    Space's names) and opening `Space(space_id)`; a core flow test of one notice per request across two refreshes,
    its removal once answered, and none for a member or the requester. Needs V2-493 and 9 (V2-448). iOS draws it by
    V2-506; Android by `notifications`' slice 13, uncarded.
24. **Android: Play Billing: buy, change plan, restore, acknowledge.** V2-461. android-engineer, Opus, `risk: high`.
    Needs 11, 13, 15 and O-7.
25. **The Outcome's evidence.** V4-02, rewritten; gate G5. ftue-growth-specialist with the device-lab-engineer, the
    android-engineer and the art director. Needs every carded slice but 17 (23's V2-539 and 30's V2-540 included),
    V2-219, V2-381, `memories`' V2-514, `notifications`' V2-506 and O-7; blocked until `sign-in` slice 11 (O-18),
    `notifications`' slice 13 (Android's notices), and this feature's slices 6 and 29 are carded and join its needs.
26. **Invites are the link alone: the email invite and the email digest are deleted.** V2-439. server-engineer with
    the contracts engineer (reserved names first), Opus, `risk: high` (identity, authz and a custody deletion).
27. **A Space starts liminal, and the plan only upgrades it.** V2-446. server-engineer with the contracts engineer,
    Opus, `risk: high`. `PLAN_FREE` with its ruled options; `Create` without a plan, refusing a second never-upgraded
    Space; Accept refused on any unpaid Space; the bypass as a case of `Purchase`, for V2-219's allowed users. Needs
    1, V2-219 and 7. Blocked until the chief architect rules the liminal Space's line; the ruling's RFC edits go in
    its schema commit.
28. **Enterprise is granted by hand, with its contract's quota** (owner, 2026-12-07). Not carded: waits on its Chief
    architect line. server-engineer, Opus, `risk: high` (authz and entitlements). `spaces.month_quota` and the one
    quota function (V2-440 makes it); the server binary's operator command, run over `fly ssh console`, granting,
    changing or ending an Enterprise contract through `server/authz` in one transaction; a `server/flows` test that an
    Enterprise Space with a contract quota of 7,000,000 is admitted to it and shows it in `SpaceUsage.month_quota`,
    and one with none shows 5,000,000. Needs 2 (V2-440) and 27.
29. **A chat's cost is shared by every paid Space holding it** (owner, 2026-12-09; BI-4, C48, G5). Not carded: waits
    on its Chief architect line. server-engineer, Opus, `risk: high` (authz and the usage ledger), `memories`' owner
    reviewing the split. A schema commit first: `FundedChats`' `all_spaces` and `select_all_space`. `authz`'s
    Funding and `Process`'s Grant name every paid Space holding the chat, in assignment order; admission splits each
    window into equal shares by Design's "Shared costs", each committed to its own Space's `space_usage` in its own
    period, a history share spending that Space's gift first; refused only once the rooms together cannot hold it. A `server/flows` test: a chat in two
    paid Spaces moves each by half of an even window, alternates one-message windows, shifts the whole cost to the
    other once one is spent, and is refused once both are; a liminal Space holding it pays nothing. Needs 1
    (V2-390), `memories`' V2-403 and 2 (V2-441).
30. **The upgrade banner and prompt, in both design systems** (owner, 2026-12-09, G2 and G4). V2-540.
    ftue-growth-specialist, Sonnet. `UpgradeBanner` over `Callout`, its words the Owner line's draft (a), Upgrade to
    the Space's owner alone, calling back with the Space's id; the prompt's form for several Spaces. Placed by 15
    (V2-452), `chat-list`'s Space view, `memories`' Remember this and `history-ring`'s full sync.
