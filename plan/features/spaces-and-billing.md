---
id: spaces-and-billing
kind: feature
owner: ftue-growth-specialist
status: building
---

## Outcome

A person can say: "I made a Space for my family in under a minute. I picked the chats (or all of them), named it,
paid once through the store, and it started memorising. I shared one link in our WhatsApp group. My sister tapped it,
signed in and asked to join, and I let her in from the Space's screen. Before anything was spent I could see the
price, the seats, this month's messages and the import gift. I can pause the import, change the plan, hand the Space
over or delete it. When I stopped paying, everything paused and nothing was lost." (SP-1 to SP-7, BI-1 to BI-8, HI-3,
C12, C46, C134, C138.)

**Proof.** Two people, each signed in to a real Google account against staging-v3 (Google on staging is `sign-in`
slice 11). D8 gives one number, and staging's bypass pays every Space of a user whose `RegisterChats` carried it
(BI-8, V2-219). So the two phones split the work:
- **A, the iOS Simulator,** links the test number as a companion of `telephone-wa-primary`. The bypass pays A's
  Spaces, which proves the path with chats and memories: create, assign, invite, roles and usage.
- **B, the Pixel,** links no network. B's Google account is a Play licence tester (O-7), so B's purchases are real
  Play sandbox purchases. B's own Space starts with Select All alone ("includes chats linked later", SP-2), which
  proves billing without the bypass.
- StoreKit's sandbox joins as one more line once O-6 exists (the sixth Owner line).

Every time and every count goes in the closing commit's body. "(B)" marks a line only the Play phone can prove.
- **Fast.** From Chats' "+" pill to a paid Personal Space: three runs on A (bypass) and three on B (Play). Record the
  median and worst time, and the taps; the store sheet's own taps count. My target is under 60 s and at most 6 taps
  beyond the store's. The first measurement may move the target, and the move is written here.
- **Paid once, even if killed (B).** Kill the app as soon as Play's sheet confirms. Relaunch: within one launch the
  Space reads paid. Once Play's acknowledgement window for test purchases has passed (Play's billing docs), Play
  Console shows the order active, not refunded, and there is no second order.
- **Invited by link.** A shares a Team Space's link into a WhatsApp chat with the share sheet. B opens the link and
  taps Ask to join. A sees the request with B's name and accepts. B shows the Space and A's shared memories. Record
  the time from Share to B seeing the Space.
- **Honest costs.** On B, the plan screen shows each plan's store price, seats, monthly messages and gift before Buy.
  On A, the Space screen shows the month's messages used and left, the gift left and the reset date. After a chat
  with about 100 new messages is assigned and processed, "used" moves by what staging's `space_usage` committed.
- **Seats and plan change (B).** B's Personal Space offers no invite. B upgrades it to Team, and the invite card
  appears. A Team Space with more members than Personal's seats is downgraded: it keeps everyone, shows the banner
  and refuses the next accept (BI-3).
- **Roles.** A makes B an admin. B sees usage and seats but no plan control. A's Transfer shows the subscription line
  first (SP-6). The last owner cannot leave.
- **Sharing follows assignment.** A takes a chat out, and B loses that chat's memories at once on the server. B's
  phone shows it within one doorbell once `suggestions` slice 7 rings members, or at B's next foreground before that.
  A turns Select All on, then takes one chat out: the Space now lists the rest one by one (C12).
- **Lapse and return (B).** Cancel in Play's sandbox. When the period ends, the Space reads paused. Resubscribe: it
  resumes with nothing lost (BI-6).
- **Restore (B).** Reinstall, sign in, tap Restore purchases on the plan screen: the Space reads paid with no new
  order (BI-7).
- **The art director passed** every Spaces screen on both platforms, in light and dark, at the largest text size.

## Design

As built on main at 137ea1724, by layer.

**Schema (built).**
- `schema/api/v1/space.proto`:
  - `SpaceService` has 22 methods;
  - `Plan`'s values carry `seats`, `monthly_memorised_messages` and `sold_in_stores` as enum options, so no layer
    copies a number;
  - `Role`;
  - `SpaceColor` (C135);
  - `Space`, as `GetState` returns it: plan, entitlement, role, members, the caller's chats and Select All, invites,
    join requests, link expiry, `HistoryImport` and colour.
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
  `Invite` needs a paid Space. `CreateLink` does not: it goes through `decideManager` alone
  (`server/authz/authz.go:182`).
- Invites by email are rows in `space_invites` (`0008_space_invites.sql`). An invite reaches someone only if they sign
  in with an email whose digest matches, and then only in `GetState`. No email is sent: the server has no Resend
  client, though `space.proto`'s `Invite` comment says "The server emails each address once".
- Links keep only the token's digest and last 14 days (`InviteLasts`). `RequestToJoin` and `AcceptJoinRequest` work,
  with the seat check (`authz.checkSeat`).
- `Unassign` under Select All refuses with `spaces.ErrSelectAll`. RFC §7.6, SP-2 and `0008`'s own comment on `chats`
  say it freezes the list instead. V2-29's verdict reverted the freeze on purpose: no device calls `RegisterChats`
  yet, so a freeze would have listed no chats.
- `PauseHistory`, `ResumeHistory` and `ContinueHistory` write `spaces.history_paused` and `history_continued_at`.
  Nothing reads them (`memories` slices 19 and 20).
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
  - counts each Space's memorised messages in `space_usage`, by a UTC month (`FindAdmitPeriod`: "until store
    periods arrive");
  - refuses past `monthly_memorised_messages`;
  - has no gift and no history share.
- The payment bypass grants every Space at creation whenever it is on (`server/spaces/spaces.go`, `Create`).
  `config.Load` therefore refuses it beside Google or Apple. `sign-in` slice 10 (V2-219) narrows it to listed account
  ids; the mechanism is this feature's.
- Account deletion refuses a Space owner (`server/identity/delete.go`). The screen that says so is
  `account-erasure`'s, and its OWNS_SPACE button opens this feature's Space screen.
- Not built: BI-6's deletion 30 days after a Space stops paying, though V2-29's Notes listed it. Authz already pauses
  a lapsed Space's reads.

**Core (nothing of this feature).**
- `core/sync` holds `GetState` whole in `server_state` (`store.ReadHeldState`), refreshes it by ETag, and reads
  `funded`.
- Its server client (`core/sync/client.go`) has only `ChatService` and `StateService`. Nothing calls `SpaceService`
  or `BillingService`.
- `schema/core/v1` has no Space service.
- `RegisterChats` has no caller. `memories` slice 3 (V2-344) adds one.
- `chat-list` slice 23 (V2-239) builds the one `core/store` reader that says which Spaces hold a chat. `history-ring`'s
  `ChatRow` and `suggestions`' `space_name` read it too.

**Apps (nothing of this feature).**
- `SpaceTile` and `Pill` exist in both design systems.
- No Spaces screen, no StoreKit and no Play Billing exist. `ios/Packages/Features` holds only `Chats`, and
  `android/feature` only `chats` and `conversation`.
- `schema/routes/v1/routes.proto` has only `Chats` and `Conversation`.

**v1 (frozen, for reference).**
- The creation flow was seven screens: welcome, chats, details, invite, plan, All Plans and Your Gift
  (`packages/client/messenger/src/features/groups/steps.ts`).
- The owner saw it as mock-up v5 (`docs/research/2026-10-17T00-14-12.ui-mockups/screens/NewWorkspace0-4`, `Plans`).

**The design the slices build.**

**One feature, not split.** Paying is a step of creating a Space, and the gift and usage are what a Space screen
shows. Split off, billing would be a paywall with no Space, and the Space a screen with no price.

**Where a Space is reached.** This answers `chat-list` slice 28.
- Chats' pill bar always shows All, each Space, then "+". With no Space it shows All and "+": WhatsApp's own filter
  bar ends in "+", and SP-1 keeps All the only free view. "+" opens New Space.
- Settings has a Spaces row after Notifications (`settings-and-devices`' table). It opens the Spaces list: each Space,
  then New Space. With no server (`NO_SERVER`) the row is not drawn.
- Chat info has a Space section: the Spaces holding the chat, and "Add to a Space". `media-and-chat-info` draws the
  frame (its slices 16 and 17).
- Remember this in a chat with no Space (V2-354) and chat info's "Add to a Space" open one assign sheet. It lists the
  person's Spaces, each with a switch for this chat, then New Space, which comes back with the chat assigned.
- First run, under either answer to `first-run`'s order line: All Set's "Create a Space" under (b), or First Space
  under (a), pushes the same New Space route. There is one creation flow.
- A chat may be in several Spaces: SP-2 says so in words ("A chat may be in several Spaces", C12, C127, C138), and the
  server already allows it (`space_assignments`, a row per Space and chat, `0006_spaces.sql`). The assign sheet is a
  list of switches, not a picker.
- This answers `history-ring`'s hand-off (the chief architect's `ChatRow` ruling): yes, so `ChatRow` carries a list
  of (key, name). The Space that pays is the one the chat was assigned to first (C48; `authz.Process`'s Grant names it),
  and the others reuse its memories with no second charge. Which of them the drawer's confirmation names is
  `history-ring`'s Owner line, not this feature's.

**New Space: three screens, then the store's sheet** (the first Owner line; this is my (b)).
1. **Choose Chats.** Select All first, then every chat, as Chats orders them. Continue stays disabled until one is
   chosen (SP-2). Deselecting one under Select All switches to the explicit list.
2. **Name.** The name (1 to 64 characters, as `space.proto` bounds it) and the icon's colour, with the initial shown
   live. If the person has no profile name yet, one field asks it here, prefilled from the provider's given name (ID-4;
   `first-run`'s (b)). Apple gives none (sign-in's ruled `form_post` line takes no scopes), so for an Apple user the
   field starts empty.
3. **Plan.** Personal, Team and Company. Each shows:
   - the store's localized price, never ours;
   - seats and monthly messages, from `Plan`'s options;
   - the gift, "<n> messages to import your history, once" (BI-5), with n formatted from the plan's
     `import_gift_messages` option, never written in Swift or Kotlin;
   - FR-3's line that memorising counts against monthly usage.
   
   Below them: Restore purchases (BI-7), and "Enterprise: contact us" once O-8 names an address. Buy calls the core's
   `CreateSpace`, then the store's sheet, then `FinishPurchase`.

Then the Space screen opens. A plan with more than one seat puts Invite people first on it. Invites come after paying
because:
- the server invites only into a paid Space (`authz.decideJoining`);
- Personal has one seat, so its creator would fill an invite step for nothing.

**The Space screen** (SP-6). Top to bottom:
- name and icon, editable by the owner and admins;
- the invite card: Share link, the link's expiry, Revoke;
- pending requests, to the owner and admins: name, "asked 2 h ago", Accept and Decline;
- members: name, role and joined date. A member's row opens role, remove and transfer, as SP-6 allows the caller;
- usage: plan, seats used of seats, the month's messages used and left, the gift left, and the reset date. It shows
  the downgrade banner (BI-3) and the paused or lapsed state;
- `memories`' import row (its slices 21 and 22), in the slot this screen keeps for it;
- Change plan (the owner), Restore purchases;
- Leave, or for the owner, Delete. Transfer's confirmation says the new owner must subscribe and the old subscription
  be cancelled (SP-6).

The screen has no control a role cannot use: a control is drawn only when the caller may make the call.

**Joining by link.**
- A link is `https://<invite host>/join#<token>`. The token rides in the fragment, which no browser sends, so no server
  or proxy log ever holds it.
- The server serves `/join`, a static page that opens the app or the store, and `/.well-known/assetlinks.json` for
  Android App Links. Universal Links wait for O-6's associated domains.
- The app's `JoinSpace` route takes the token, and the core calls `RequestToJoin`. The screen shows the Space's name,
  then "Waiting for the Space's owner or an admin to let you in". The token is never kept in navigation state or on
  disk.
- The invite host is staging's own host until the Owner line on the domain is answered.

**Usage reaches the phone in `GetState`.** This answers `history-ring` (V2-230's optional allowance), `memories` slice
20's status, and RFC §7.8's "usage *states*".
- `Space` gains `SpaceUsage`:
  - `state`: live, month used up, history paused automatically, paused, lapsed;
  - `period_ends_at`;
  - `month_quota`;
  - `month_left`;
  - `gift_left`;
  - `history_left`: what the import may still spend this period before it pauses itself, from admission's own
    function (never a second formula).
- The counts round down to 1% of the month's quota (exact below 1,000). Counts do not bump `state_version` (RFC §7.8),
  but the ETag is a digest of the answer, so exact counts would turn every member's 304 into a full answer after each
  upload. With rounding, the ETag moves at most about 100 times a period.
- Members see the state. Owners and admins also see the counts, until the Owner line on members' usage is answered.
- `SpaceService.Usage`, `UsageRequest` and `UsageResponse` go: `GetState` already holds plan, seats and members.

**The gift and the period** (BI-4, BI-5; this answers `memories` slice 19).
- `Plan` gains an `import_gift_messages` option: 10,000 a seat, so 10,000, 100,000 and 1,000,000, with Enterprise at
  Company's until the owner sets it.
- `spaces.gift_left` is set when a Space is first paid (its first linked purchase, or the bypass's grant) and never
  again. `memories` slice 19 spends it: a history window commits to the gift before `space_usage`.
- Admission's period is the funding Space's store period (`store_subscriptions.period_start`). A grant with no end
  (bypass, Enterprise) keeps the UTC month.

**Purchases cross three layers, and a kill at any point loses nothing.**
- The app owns only the store library. StoreKit 2 and Play Billing live in each app's Platform package, as
  `app-lifecycle` placed the host. The app buys with the user id as Apple's `appAccountToken` or Play's
  `obfuscatedAccountId`, which the server already checks.
- The core holds the intent. `BeginPurchase(space_id)` writes `space_purchase(space_id, started_at)` to core.sqlite
  before the sheet opens. `FinishPurchase(store, proof)` calls `VerifyPurchase` for the held Space and deletes the row
  when it answers.
- The app finishes (iOS) or acknowledges (Play) a transaction only after `FinishPurchase` answers. At every launch it
  hands the store's unfinished transactions to `FinishPurchase`, so a kill between the store and the server costs one
  relaunch, never a refund or a second charge.
- **One person, several Spaces: store slots.**
  - BI-1 sells one subscription per Space, but Apple lets an Apple ID hold one active subscription per subscription
    group (research 2026-10-17, F2.1 and I2.1). Google probably allows no second active subscription to one product
    (I2.3).
  - So each store gets N slots: on Apple, a group per slot holding Personal, Team and Company; on Play, a product per
    slot with a base plan per plan.
  - `STORE_PRODUCTS` already maps any number of products to one plan, so the server needs no new table. A slot is a
    product's group, read from the same configuration.
- **`BillingService.ListPlans(space_id)`** answers each sold plan with the store product to buy:
  - for a Space with a live subscription, that subscription's slot, so a plan change stays in its group (Apple
    upgrades at once and downgrades at renewal, F2.3);
  - otherwise the caller's first slot with no live subscription;
  - none when every slot is taken, which the Plan screen says in words.
  
  That makes the server's configuration the one list of product ids; the apps never copy one.
- **A plan change** is a purchase of the new plan's product in the same slot. On Play it is a replacement that passes
  the old token and the same `obfuscatedAccountId` (F2.14). The server already follows `linkedPurchaseToken`
  (`fact.replaces`).

**The core: one `SpaceService`** (`schema/core/v1/space.proto`, `core/space`, by `add-core-service`).
- `ObserveSpaces()` streams the held state's Spaces, members' names and usage, and wakes on the held state's write.
- Commands proxy the server and refresh `GetState` at once (`RefreshState`), so the screen moves without waiting for a
  doorbell:
  - `CreateSpace`, `UpdateSpace`, `DeleteSpace`;
  - `AssignChats`, `UnassignChats`, `SetSelectAll`;
  - `CreateInviteLink`, which answers the whole URL, and `RevokeInviteLink`;
  - `RequestToJoin`;
  - `AcceptJoinRequest`, `DeclineJoinRequest`;
  - `Leave`, `RemoveMember`, `SetRole`, `TransferOwnership`;
  - `PauseHistory`, `ResumeHistory`, `ContinueHistory`;
  - `ListPlans`, `BeginPurchase`, `FinishPurchase`, `RestorePurchases`.
- `CreateSpace` answers whether the Space is paid already: under the bypass the app skips the store with no
  knowledge of it.
- A name is the person's profile. It is set through `sign-in`'s core `SessionService.SetName`, not here, because a
  profile belongs to the person, not to a Space.

**Apps.**
- `ios/Packages/Features/Spaces` and `android/feature/spaces` hold the Spaces list, New Space, the Space screen, the
  assign sheet and Join.
- Routes `Spaces`, `Space(space_id)`, `NewSpace` and `JoinSpace` join `routes.proto`, and each app's one route switch
  draws them.
- The UI says "Space" for the paid group and "group" only for a source group (SP-7). Titles are Title Case.

**Boundaries.**
- `chat-list` draws the pills and the Space view. Its "+" pushes `NewSpace`.
- `media-and-chat-info` draws chat info's frame; this feature fills the Space section.
- `settings-and-devices` keeps the page; this feature adds the Spaces row in the slice that builds the list (14, 20).
  When those are carded, their ids join V4-05's needs.
- `memories` owns admission's spending of the gift and share (19), the importer (20) and the import row (21, 22). This
  feature owns the gift's size, `GetState`'s usage, the commands and the screen's slot.
- `history-ring`'s drawer shows `history_left` and the confirmation's Space name. `suggestions` owns the cache's
  revocation on Assign, Unassign and membership (its slice 7).
- `sign-in` owns `SessionService`, the bypass's id check (V2-219), and now `SetName`. I own `sign-in` too.
- `account-erasure` owns the deletion screen. A Space owner's refusal there links to this feature's Space screen.

## What is wrong

- **The feature has a server and nothing a person can touch.**
  - Evidence: Design. 22 SpaceService methods and the stores' billing are built and tested. No core service, route,
    screen or store library exists.
  - V4-02 was one ticket for five parts, split by the lead into (a) to (d).
  - Its needs are stale. V3-11 dissolves (the rollout's section 5), and V2-19 is `suggestions`'.
  - Its "SP and BI rows evidenced" names a checklist that does not exist.
  - Redesign: the slices below, server gaps first because other features wait on them. V4-02 becomes slice 25, the
    proof.
- **Unassign under Select All refuses, which contradicts SP-2, C12 and RFC §7.6.**
  - Evidence: `spaces.ErrSelectAll`; `0008`'s `chats` comment, "frozen into the explicit list when one is taken out".
  - The refusal was right while nothing registered chats (V2-29's verdict). Once V2-344 and V2-343 land, the freeze to
    "registered chats less the deselected" is exactly what Select All shared at that instant.
  - Delete the refusal and `ErrSelectAll`. Slice 3 (V2-391).
- **No one has a name.**
  - Evidence: `SpaceMember` and `SpaceJoinRequest` hold a `user_id`; `users` has no name
    (`0004_identity.sql`); RFC §7.9 has no profile call.
  - An owner deciding on a join request from a link sees a UUID. That is a dead end for SP-5's accept and decline.
  - `first-run` (its slice 12) and `settings-and-devices` (its slice 11) both wait on this feature's profile call.
  - Slice 5, after the Chief architect line below.
- **Usage is invisible.**
  - Evidence: `UsageResponse` is plan, seats and members. `GetState` has no usage state though RFC §7.8 lists one.
  - V2-230 draws an allowance that is "absent until V4-02", and `memories` slice 20's statuses have no source.
  - "State quota and credit costs before they are spent" is this role's rule, and nothing can state them.
  - Slice 2.
- **The usage period is a UTC month; BI-4 says the store's period.**
  - Evidence: `server/chats/admit.go#FindAdmitPeriod`'s comment. `store_subscriptions.period_start` is stored, and only
    `server/billing` reads it back; admission never does.
  - A Personal subscription bought on the 20th would get a fresh quota on the 1st.
  - Slice 1 (V2-390).
- **The gift is not built.**
  - Evidence: no server code names it, and `memories` slice 19 waits on its size.
  - Slice 1 (V2-390).
- **A link works for an unpaid Space, and an email invite does not.**
  - Evidence: `authz.decide` sends `ManageInvites` (CreateLink) to `decideManager` alone, and `Invite` to
    `decideJoining`'s paid check.
  - People can ask to join a Space that can never serve them.
  - Slice 4 (V2-392) refuses `CreateLink` until paid, as `Invite` does.
- **The email invite promises an email that is never sent, and often cannot match.**
  - Evidence: `space.proto`'s `Invite` comment; no Resend client.
  - The match is on the digest of the email the invitee signs in with. Apple's Hide My Email relay address never
    matches a real address, and a Google user with two accounts matches only one.
  - The second Owner line asks whether email invites stay. Meanwhile no screen offers them, and the server code stays.
- **BI-6's deletion is not built, and an unpaid Space lives forever.**
  - Evidence: no server code deletes a Space for lapsing. `Create` before paying leaves a Space with no entitlement in
    `GetState` with no end.
  - Slice 6 (V2-393) deletes a Space that has had no entitlement for 30 days, never paid or lapsed, by `Delete`'s
    path. Members' memories stay (BI-6).
- **No layer acknowledges a Play purchase.**
  - Evidence: no `acknowledge` in `server/billing`.
  - Play refunds an unacknowledged subscription. The app acknowledges after `FinishPurchase` answers, so a refund can
    never follow a granted Space (Design, Purchases). Slice 24.
- **The apps would need product ids, which live only in the server's environment.**
  - Evidence: `STORE_PRODUCTS` in `server/config/stores.go`.
  - Copying them into Swift and Kotlin breaks "never hand-copy". Slice 7 serves them.
- **"One subscription per Space" meets "one subscription per group".**
  - Evidence: the billing research's F2.1, F2.2 and I2.1 to I2.3.
  - Nothing today says what happens when a person buys a second Space. On Apple the second purchase would replace
    the first Space's subscription inside its group.
  - Slots (Design) fix it, and how many there are is the seventh Owner line.
- **Plan change had no design.**
  - BI-7 asks for one, and V4-02 named only "Play billing" and "the StoreKit client".
  - Slices 17 and 24 now build Buy, Change plan and Restore, over slice 7's slot.
- **Kept, with the reason.**
  - Create before paying, with the plan: `VerifyPurchase` needs a Space the caller owns. A cancelled sheet leaves a
    draft the Space screen offers to finish or delete, and slice 6 sweeps it.
  - Space colours stay the creator's pick (C135).
  - Until slice 23, a join request shows only as a count on the Spaces row and the Space. A notification needs
    `notifications`' notify pass, and SP-5 does not ask for one, so it comes last before the proof; without it a
    requester could wait on an owner who never opens the Space.

Owner: SP-2 lists creation's steps as chats, name, invites, plan, and the mock-up v5 you approved had invites before the plan. (a) As written: invites are collected before paying, held on the phone, and sent once the plan activates, and Personal shows an invite step it cannot use. (b) Mine: chats, name, plan and Buy, then the Space screen opens with Invite people first; 3 screens instead of v1's 7. (c) Plan first, then chats and name. Undo: one screen moves in each app's flow. Meanwhile (b).

Owner: email invites (SP-5, C138). (a) Keep them, built after O-8 gives Resend and a sending domain; they reach only invitees who sign in with that exact address, which Apple's Hide My Email never does. (b) Link only in v1, shared from the share sheet, which is how a person in WhatsApp shares anyway; this deletes `Invite`, `RevokeInvite`, `Join`, `Invitation`, `space_invites`, `users.email_digest` and O-8's Resend item. (c) Both, link first. Undo: (b) is a deletion that a later slice can rebuild from git. I recommend (b). Meanwhile no screen offers email.

Owner: what members (not owners or admins) see of usage (SP-6's "—"). (a) The state alone: live, paused, month used up. (b) The state, plus the month's messages and the gift left, since each member's import spends them and the history drawer confirms against them. (c) Nothing. Undo: one authz rule on which fields `GetState` fills. I recommend (b). Meanwhile (a).

Owner: the invite link's address and the Enterprise contact (O-8). (a) The product's own domain, for example `https://telephone.computer/join`, served by the server; you register the domain and its DNS. (b) Staging's and production's Fly hosts, with no domain to buy, and a link that reads like infrastructure. Enterprise: an email address you name, or the row stays hidden. Undo: one configuration value. Meanwhile (b), and the Enterprise row is hidden.

Owner: the profile photo (ID-4: "an optional photo, shown to invitees"). (a) Build it: a picture of a person on our server, with its own erasure and moderation. (b) A name only in v1, with initials as the avatar (`SpaceTile`'s monogram), and the photo after v1. Undo: the photo is additive later. I recommend (b). Meanwhile (b).

Owner: StoreKit needs O-6. (a) The feature closes on Play's sandbox and on iOS through staging's bypass, and iOS's StoreKit sandbox becomes one line of G5 once O-6 exists. (b) It stays open until O-6. Undo: none, since only the closing moves. I recommend (a), as `sign-in` did for Apple. Meanwhile slices 17 and 24 are cut so that (a) holds.

Owner: how many paid Spaces one person may own per store account. Apple allows one live subscription per subscription group, and Play probably one per product, so each concurrent Space needs its own group or product, set up in App Store Connect and Play Console (research 2026-10-17, I2.1 to I2.3). (a) 3 slots: three groups on Apple and three products on Play, nine products a store. (b) 1 slot: one paid Space per person, and a second Space waits until the first is deleted. (c) 5 slots. Undo: adding slots is console work and one configuration value; removing them strands live subscriptions. I recommend (a). Meanwhile slice 7 reads whatever `STORE_PRODUCTS` lists.

Owner: a request to join through a Space's link raises a notification to the owner and admins ("Aisha asked to join Family"). NO-1 covers messages only, so this is a new kind of notification. (a) Yes, one per request, and tapping it opens the Space. (b) No: a count on the Spaces row and on the Space only, so a requester may wait until an owner happens to open it. Undo: slice 23 is the whole of it. I recommend (a). Meanwhile (b), and slice 23 waits.

Chief architect: a person's name. `users.name`, set by a new `AuthService.SetName(name)` (1 to 64 characters, `SENSITIVITY_IDENTIFIER`), and read into `SpaceMember.name`, `SpaceJoinRequest.name` and `GetStateResponse.name`; the core exposes it as `sign-in`'s `SessionService.SetName`. The name goes with the user's erasure through `users`' row. RFC §7.9's table and ID-4's storage change in slice 5's schema commit. This deletes the "profile has nowhere to live" lines in `first-run` and `settings-and-devices`.
Ruled (chief architect, 2026-12-07): accepted. Today `SpaceMember` and `SpaceJoinRequest` carry only a user id, so an owner cannot tell who asks to join (SP-5); one column on `users`, read into the answers that show people, is the smallest owner, and `DeleteUser` (`server/store/control/queries.sql:50`) already takes it with the account. `SENSITIVITY_IDENTIFIER` is right, as for `Space.name`: a name a person chose for others to see, which control.db may store, where CONTENT is what comes from chats. RFC §7.9's `AuthService` row and ID-4's storage change in slice 5's schema commit.

Chief architect: usage in `GetState`. `Space.usage` (Design) with its counts rounded to 1% of the quota, so the ETag moves at most about 100 times a period, and `SpaceService.Usage` and its two messages deleted; RFC §7.8's "usage states" and §7.9's SpaceService row change in slice 2's commit. `history_left` is computed by admission's own function, which `memories` slice 19 writes.
Ruled (chief architect, 2026-12-07): accepted. RFC §8.4 already gives quota and usage presentation to the server, "returned computed in `GetState`", and `UsageResponse` repeats what `Space` holds (plan, seats, members), so this is conformance and a deletion. Rounding to 1% bounds the ETag's churn (`server/state/state.go#DeriveETag` digests the whole answer), and `state_version` still moves only on usage-state edges. RFC §7.8's "usage *states*" and §7.9's `SpaceService` row change in slice 2's commit.

Chief architect: `BillingService.ListPlans(space_id)`, the apps' one source of store product ids, read from `STORE_PRODUCTS` grouped into store slots (Design: one person, several Spaces), answering the Space's own slot or the caller's first free one; and the core's `space_purchase` row, which holds a purchase's Space between the store's sheet and `VerifyPurchase`, so the proof crosses app to core to server with the server as its only verifier (RFC §8.3's store row). RFC §7.9 gains `ListPlans` and the plain-HTTP rows `/join` and `/.well-known/assetlinks.json` in slices 4 and 7.
Ruled (chief architect, 2026-12-07): accepted with one change. The server's configuration as the one list of product ids (`server/config/stores.go` already maps many products to a plan) keeps product ids out of both apps, and the core's row turns a kill between the store and `VerifyPurchase` into one relaunch. The change: `space_purchase` holds at most one purchase, and `BeginPurchase` for another Space is refused while one is held, until it is verified or the app reports its sheet cancelled or failed (that call's form is yours). Otherwise two new Spaces begun before either is verified both get the caller's first free slot, so the second buys into the first's subscription group, and a proof can meet the wrong Space; slice 11 adds both cases to its tests. `/join` and `/.well-known/assetlinks.json` read nothing from the request, so they need no RFC §8.3 row; §7.9's plain-HTTP row gains them in slice 4, and `ListPlans` in slice 7.

Chief architect: the Select All freeze in `server/authz` (slice 3) is RFC §7.6 as written, so I read it as conformance, not a redesign. Object if you read it otherwise.

## Slices

Every slice reads this file first. Every app slice has the art director judge its changed images (blocking), and
puts no count, limit, price or product id in Swift or Kotlin: those come from `Plan`'s options, `GetState`,
`ListPlans` or the store. A schema change is its own first commit, through `mise run gen`. A migration takes the next
free number when the slice lands.

Carded 2026-12-06, in build order: slice 1 (V2-390), slice 3 (V2-391), slice 4's paid check (V2-392) and slice 6
(V2-393), each `risk: high`. None of this file's four Chief architect lines is ruled yet, and its Owner lines are open
(the owner's digest). What the rest wait on:
- slices 2, 5 and 7, and slice 4's two routes, wait on their Chief architect lines;
- the core (8 to 11) waits on 2, 5 and 7;
- every app slice waits on the core;
- V4-02's rewrite as slice 25, and the Settings slices' ids (14 and 20) in V4-05's needs, wait for my return after
  the rulings. V4-02's needs (V3-11, V2-19) are stale until then.

1. **The gift and the store's period.** V2-390. server-engineer, Opus, `risk: high`. `memories` slice 19 waits on
   this.
   - Recipe: `add-test`. Reference: `server/chats/chats_test.go#TestASpendLimitKeepsTheWindow`.
   - Files:
     - `schema/api/v1/options.proto` and `space.proto`: the `import_gift_messages` option on each `Plan` value (10,000,
       100,000 and 1,000,000; Enterprise as Company);
     - a control migration: `spaces.gift_left INTEGER NOT NULL DEFAULT 0` and `gifted INTEGER NOT NULL DEFAULT 0`;
     - `server/billing/record.go#recordLink`, and the bypass grant in `server/spaces/spaces.go#Create`: set `gift_left`
       from the plan the first time a Space is paid, and never again;
     - `server/chats/admit.go#FindAdmitPeriod`: the period comes from the funding Space's live subscription's
       `period_start`, and stays a UTC month for a grant with no end.
   - Done: `server/flows` tests show that:
     - a first purchase sets the gift;
     - a renewal, a plan change and a second link do not;
     - a Space bought on the 20th counts from the 20th.
   - Must not change: admission's single flight, the monthly quota rule, and who spends the gift (`memories` 19).
2. **Usage in `GetState`.** Not carded: waits on the chief architect's ruling. contracts-engineer for the schema
   commit, then server-engineer, Opus, `risk: high`. Needs slice 1 (V2-390) and its Chief architect line.
   - Recipe: `add-test`. Reference: `server/flows/restore/restore_test.go`.
   - Files:
     - `schema/api/v1/space.proto`: `SpaceUsage` and `UsageState` on `Space`; delete `Usage`, `UsageRequest` and
       `UsageResponse`;
     - `server/authz/spaces.go` (`ReadSpaces`): fills the usage, with the counts for owners and admins only;
     - delete `server/spaces/members.go#Usage`, and `authz.ReadUsage` if nothing else reads it;
     - RFC §7.8 and §7.9.
   - Done:
     - a flow test reads each state;
     - counts are rounded, and absent for a member;
     - a usage change below 1% leaves the ETag as it was;
     - `mise run check` passes.
   - Must not change: `state_version`'s rule (counters never bump it), and `FundedChats`.
   - `history_left` is a second ticket of this slice, carded when `memories` slice 19 merges. It reads admission's own
     function for the share, and its test pins it equal to what admission refuses at.
3. **Taking one chat out of Select All freezes the list.** V2-391. server-engineer, Opus, `risk: high`. Needs V2-344
   (the core registers its chats) and V2-343 (the server serves `RegisterChats`, which `server/services`' `unserved`
   refuses today); before both, a freeze would list no chats.
   - Recipe: `add-test`, failing test first. Reference: `server/flows/spaceroles`.
   - Files:
     - `server/authz`: a `FreezeSelectAll` write. In one transaction it turns Select All off and assigns the caller's
       registered chats, less those the request takes out;
     - `server/spaces/spaces.go#Unassign`: delete `ErrSelectAll`;
     - `space.proto`'s `Unassign` comment.
   - Done: a flow test with Select All on over three registered chats. Unassign of one leaves two assigned and Select
     All off, and a member's read of the third is refused at once.
   - Must not change: the landed wait before answering, and the authz arch test.
4. **The invite link: paid only, and an address a phone can open.** server-engineer, Opus, `risk: high` (an authz
   rule). Split in two tickets:
   - the paid check: V2-392. Only making a link gains it; revoking an invite or the link and declining a request
     (the rest of `ManageInvites`) keep working on an unpaid Space. The check is shared with `Invite`'s, not hung on
     it, since the second Owner line may delete email invites;
   - the two routes: not carded: waits on the chief architect's ruling (the third line).
   - Recipe: `add-test`.
   - Files:
     - `server/authz/authz.go`: `CreateLink` needs a paid Space, as `Invite` does;
     - `server/api`: `GET /join`, a static page in the binary. It opens the app, or its store page, through
       `intent:` on Android and the app's URL scheme on iOS (`telephonecomputer`, which slice 16 registers). It reads
       the token from the fragment, client-side;
     - `GET /.well-known/assetlinks.json`, from configuration (`ANDROID_CERT_SHA256`, empty while unset);
     - RFC §7.9's plain-HTTP row.
   - Done:
     - a flow test refuses `CreateLink` before payment;
     - a test of `/join` shows the page reads the token only from `location.hash`, and its answer carries no-store and
       no-referrer headers;
     - `mise run check` passes.
   - Must not change: the token's digest-only storage, and `InviteLasts`.
5. **A person's name.** Not carded: waits on the chief architect's ruling. contracts-engineer, then server-engineer,
   Sonnet. Needs its Chief architect line. `first-run`
   slice 12 and `settings-and-devices` slice 11 wait on this.
   - Recipe: `add-test`.
   - Files:
     - `schema/api/v1/auth.proto`, `space.proto` and `state.proto`;
     - a control migration, `users.name TEXT NOT NULL DEFAULT ''`;
     - `server/identity` (`SetName`);
     - `server/authz/spaces.go` (`ReadSpaces` fills names);
     - RFC §7.9.
   - Done: a flow test sets a name and reads it in another member's `GetState`, and beside a join request.
   - Must not change: sign-in's answer, and the erasure order (the name goes with `users`' row).
6. **A Space with no entitlement for 30 days is deleted** (BI-6). V2-393. server-engineer, Opus, `risk: high`.
   It and slice 1 both edit `Create` and billing and add a control migration; whichever lands second rebases.
   - The 30 days count from the entitlement's `until` for a lapsed Space, and from `created_at` for one never paid.
   - Recipe: `add-test`. Reference: `server/billing/record.go#scheduleRecheck`, a `deferred` row scheduled for a time.
   - Files:
     - a `server.v1.DeferredKind` value, `space_expiry`;
     - a control migration that rebuilds `deferred`'s kind CHECK, as `0014_deferred_erasure.sql` did;
     - a step that `server/billing` schedules when access ends and `server/spaces#Create` schedules for an unpaid Space;
       it checks again when it runs, and deletes through `authz.DeleteSpace`, with members bumped and the landed wait;
     - their queries.
   - Done: flow tests show that:
     - a lapsed Space is deleted on day 31 and not on day 29;
     - a never-paid Space likewise;
     - its members' memories remain;
     - a resubscription before day 30 keeps everything.
   - Must not change: `Delete`'s path, which this reuses, and `EndGrants`.
7. **`BillingService.ListPlans` and the store slots.** Not carded: waits on the chief architect's ruling.
   contracts-engineer, then server-engineer, Opus, `risk: high` (money). Needs its Chief architect line. The slot
   count is the seventh Owner line; meanwhile the code reads whatever `STORE_PRODUCTS` lists.
   - Recipe: `add-test`. Reference: `server/billing/service_test.go`.
   - Files:
     - `schema/api/v1/billing.proto` (`ListPlans(space_id)`, answering each sold plan's product for one slot);
     - `server/config/stores.go`: products grouped by slot, in `STORE_PRODUCTS`'s existing JSON with one more level,
       each slot listing a product for every sold plan;
     - `server/billing/service.go`;
     - RFC §7.9.
   - Done: tests show that:
     - a Space with a live subscription gets that subscription's slot;
     - a new Space gets the caller's first free slot;
     - a caller with every slot live gets none;
     - a store that is off answers nothing.
   - Must not change: `findPlan`'s answer for any product already configured.
8. **The core's schema: `SpaceService` and the routes.** Not carded: waits on slices 2, 5 and 7, so on the chief
   architect's ruling. contracts-engineer, Sonnet. Needs slices 2, 5 and 7 merged.
   - Recipe: `add-core-service`, step 1 only. Read `schema/core/v1/account.proto` (an observed stream) and
     `schema/routes/v1/routes.proto`.
   - Files:
     - `schema/core/v1/space.proto`, with Design's methods;
     - `routes.proto`: `Spaces` (`/spaces`), `Space` (`/spaces/{space_id}`), `NewSpace` (`/spaces/new`) and
       `JoinSpace`, whose token is a field the app fills from the URL's fragment, never a path segment;
     - `core/core.go` setting `UnimplementedSpaceService`.
   - Done: generated Swift and Kotlin have the service and the routes, and `mise run check:gen` passes.
   - Must not change: `schema/api`, and every other core service.
9. **The core: Spaces, creating and assigning.** Not carded: waits on slice 8. core-engineer, Sonnet. Needs slice 8
   and V2-239.
   - Recipe: `add-core-service`. Reference: `core/inbox/inbox.go#Service.ObserveInbox`.
   - Files:
     - `core/space/space.go`, `observe.go`, `create.go` and `assign.go`;
     - `core/sync/client.go` gains the `SpaceService` client;
     - `core/core.go`, `.golangci.yml`, `tools/lint/packages.txt`;
     - RFC §5.2's row.
   - Done: `core/flows/spaces` tests over the server stand-in show that:
     - `ObserveSpaces` moves after `CreateSpace`, `AssignChats`, `UnassignChats` and `SetSelectAll`, with no doorbell;
     - `CreateSpace` reports a bypass-paid Space as paid.
   - Must not change: `core/sync`'s pass order, and `GetState`'s max-age rule.
10. **The core: members, links and the import's commands.** Not carded: waits on slice 9. core-engineer, Sonnet.
    Needs slice 9.
    - Recipe: `add-core-service` (step 4, one file per verb group). Reference: `core/account/link.go#Service.StartLink`.
    - Files: `core/space/members.go`, `link.go` and `history.go`.
    - Done: flow tests show each command's effect in `ObserveSpaces`. `CreateInviteLink` answers the configured invite
      host's URL with the token in its fragment.
    - Must not change: the stand-in's authz. Tests go through it, never around it.
11. **The core: purchases.** Not carded: waits on slices 7 and 9. core-engineer, Opus, `risk: high` (money). Needs
    slices 7 and 9.
    - Recipe: `add-core-service` and `add-test`. Reference: `core/sync/state_test.go#TestANewStateForgetsWhatItNoLongerAssigns`.
    - Files:
      - a core migration, `space_purchase(space_id TEXT PRIMARY KEY, started_at INTEGER NOT NULL) STRICT`;
      - `core/space/purchase.go`: `ListPlans`, `BeginPurchase`, `FinishPurchase` and `RestorePurchases`.
    - Done: flow tests show that:
      - a kill between `BeginPurchase` and `FinishPurchase` is finished on the next call, with the held Space;
      - a second `FinishPurchase` of the same proof changes nothing;
      - a refused proof keeps the row.
    - Must not change: the proof's sensitivity. It is never logged.
12. **iOS: the assign sheet and chat info's Space section.** chat-ux-engineer, Sonnet. Needs slice 9 and
    `media-and-chat-info`'s V2-315. V2-354's offer then opens it.
    - Not carded: waits on the core (slice 9).
    - Recipes: `add-snapshot-test` and `add-test`. Reference: `ios/Packages/Features/Chats`, a feature package over
      the fake core.
    - Files: `ios/Packages/Features/Spaces/`: the package, `SpaceSheet.swift` and `ChatSpacesSection.swift`.
    - Done: snapshots with no Space, one and two; a model test switching one on and off.
    - Must not change: chat info's frame and its section order.
13. **iOS: New Space.** chat-ux-engineer, Sonnet. Needs slices 9 and 11 (the plan list). The store's Buy is wired in
    slice 17; until then only a bypass-paid Space completes.
    - Not carded: waits on the core (slices 9 and 11).
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files: `ChooseChatsScreen.swift`, `NameScreen.swift` and `PlanScreen.swift`; the `NewSpace` case in `ios/App`'s
      route switch.
    - Done:
      - snapshots of each screen: empty, Select All, a deselect, a long name, plans with and without a store price,
        and every slot taken;
      - a model test that Continue stays disabled with no chat, and that a bypass-paid Space skips the store.
    - Must not change: any copy outside this file's quoted lines, without the product steward.
14. **iOS: the Spaces list and Settings' row.** chat-ux-engineer, Sonnet. Needs slice 9 and `settings-and-devices`'
    Settings page.
    - Not carded: waits on the core (slice 9).
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files: `SpacesScreen.swift`; the Spaces row in Settings, after Notifications.
    - Done: snapshots with none, one and five Spaces, and a pending-request count; the row is hidden under `NO_SERVER`.
    - Must not change: Settings' other rows.
15. **iOS: the Space screen.** chat-ux-engineer, Sonnet. Needs slices 2, 5 and 10.
    - Not carded: waits on the core (slice 10) and on slices 2 and 5's Chief architect lines.
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files: `SpaceScreen.swift` and its sections; the import row's slot, empty until `memories` slice 21.
    - Done:
      - snapshots as owner, admin and member;
      - Personal (no invite card), the downgrade banner, a lapsed Space and an unpaid draft;
      - a model test that no control is drawn that the role cannot use.
    - Must not change: `memories`' row, which this only places.
16. **iOS: joining by link.** chat-ux-engineer, Sonnet. Needs slices 4 and 10, and `app-lifecycle`'s route switch.
    - Not carded: waits on the core (slice 10) and on slice 4's routes (the chief architect's ruling).
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files:
      - `JoinScreen.swift`;
      - `ios/App`'s Info.plist, registering the `telephonecomputer` URL scheme, which no app registers today;
      - the URL handler in `ios/App`. Universal Links wait for O-6's associated domains.
    - Done:
      - a model test from URL to `RequestToJoin` to the waiting state;
      - snapshots of waiting, an expired link and joined.
    - Must not change: the stack's restoration. The token never enters it.
17. **iOS: StoreKit: buy, change plan, restore.** ios-engineer, Opus, `risk: high`. Blocked on O-6, since a sandbox
    needs the program. Needs slices 11 and 13.
    - Not carded: waits on the core (slice 11), and on O-6 under the sixth Owner line.
    - Recipe: `add-test`. Read Apple's StoreKit 2 documentation for `Product.purchase(options:)` and
      `Transaction.updates`.
    - Files:
      - `ios/Packages/Platform`: a `StoreClient` that loads products by `ListPlans`' ids, buys with
        `appAccountToken`, listens to `Transaction.updates` from launch, and finishes a transaction only after
        `FinishPurchase`;
      - the Plan screen's Buy, Change plan and Restore.
    - Done:
      - an Xcode StoreKit configuration test of buy, kill and relaunch, change plan, and restore;
      - then the Outcome's StoreKit sandbox line.
    - Must not change: the core's purchase rules.
18. **Android: the assign sheet and chat info's Space section.** android-engineer, Sonnet. Needs slice 12 and
    `media-and-chat-info`'s V2-316.
    - Not carded: waits on the core, through slice 12.
    - Recipes: `add-snapshot-test` and `add-test`. Reference: `android/feature/chats`.
    - Files: `android/feature/spaces/`: the module, `SpaceSheet.kt` and `ChatSpacesSection.kt`.
    - Done: Roborazzi snapshots with no Space, one and two; a model test switching one on and off.
    - Must not change: chat info's frame and its section order.
19. **Android: New Space.** android-engineer, Sonnet. Needs slices 13 and 18. Buy is wired in slice 24.
    - Not carded: waits on the core, through slices 13 and 18.
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files: `ChooseChatsScreen.kt`, `NameScreen.kt` and `PlanScreen.kt`; the `NewSpace` destination in
      `android/app`'s navigation.
    - Done: Roborazzi snapshots of the same states as slice 13; the same two model tests.
    - Must not change: copy, which is slice 13's word for word.
20. **Android: the Spaces list and Settings' row.** android-engineer, Sonnet. Needs slices 14 and 18.
    - Not carded: waits on the core, through slices 14 and 18.
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files: `SpacesScreen.kt`; the Spaces row in Settings, after Notifications.
    - Done: snapshots with none, one and five Spaces, and a pending-request count; the row is hidden under `NO_SERVER`.
    - Must not change: Settings' other rows.
21. **Android: the Space screen.** android-engineer, Sonnet. Needs slices 15 and 18.
    - Not carded: waits on the core, through slices 15 and 18.
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files: `SpaceScreen.kt` and its sections; the import row's slot, empty until `memories` slice 22.
    - Done: snapshots as owner, admin and member, with Personal, the banner, a lapsed Space and a draft; the model test
      of controls by role.
    - Must not change: `memories`' row.
22. **Android: joining by link.** android-engineer, Sonnet. Needs slices 4, 16 and 18.
    - Not carded: waits on the core, through slices 16 and 18, and on slice 4's routes (the chief architect's ruling).
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files: `JoinScreen.kt`; in `android/app`'s manifest, an App Links intent filter (`autoVerify`) for the invite
      host's `/join`, and the `telephonecomputer` scheme for the page's `intent:` fallback.
    - Done:
      - the model test and snapshots of slice 16;
      - `adb -s <pixel> shell am start -d "https://<host>/join#<token>"` opens Join.
    - Must not change: the back stack's restoration. The token never enters it.
23. **A join request tells the owner and admins.** Waits on its Owner line; meanwhile not built. core-engineer,
    Sonnet, then each app's tap target by its own role. Needs slices 15 and 21, and `notifications`' notify pass (its
    slice 8, V2-337).
    - Not carded: waits on the eighth Owner line, and on the core through slices 15 and 21.
    - Recipe: `add-test`.
    - Files:
      - the core's held-state diff, raising one notification per new request ("Aisha asked to join Family") through
        the notify pass's host call;
      - both apps' tap target, which is the Space screen.
    - Done: a core flow test of one notification per request across two refreshes, and none for the requester.
    - Must not change: NO-1's message notifications.
24. **Android: Play Billing: buy, change plan, restore.** android-engineer, Opus, `risk: high`. Blocked on O-7.
    Needs slices 11 and 19.
    - Not carded: waits on the core (slice 11) and slice 19, and on O-7.
    - Recipe: `add-test`. Read Play's billing integration guide for subscriptions, purchase acknowledgement and
      replacement.
    - Files:
      - `android/app`'s Platform side: a `StoreClient` that loads products by `ListPlans`' ids, sets
        `setObfuscatedAccountId` to the user id, queries purchases at launch, and acknowledges only after
        `FinishPurchase`. A plan change is a replacement passing the old token and the same account id;
      - the Plan screen's Buy, Change plan and Restore.
    - Done:
      - a Robolectric test over a fake `BillingClient` of buy, kill and relaunch, change plan, and restore;
      - then the Outcome's (B) lines on the Pixel.
    - Must not change: the core's purchase rules.
25. **The Outcome's evidence.** V4-02, rewritten; gate G5. ftue-growth-specialist with the device-lab-engineer, the
    android-engineer and the art director.
    - Not rewritten yet: V4-02 becomes this slice at my return after the rulings, with its stale needs (V3-11,
      V2-19) replaced by the list below.
    - Needs:
      - every slice above except 17 (the iOS StoreKit line, under the sixth Owner line's (a)), and 23 unless its
        Owner line says (a);
      - V2-219 (the bypass by account id);
      - `sign-in` slice 11 (Google on staging);
      - `suggestions` slice 7 (members' doorbells on Unassign);
      - `memories` slices 21 and 22 (the import row on the Space screen).
    - Human pace, the test number only, `adb -s` always.
    - Done:
      - every Outcome line has its time, count or recording in the closing commit's body;
      - each SP and BI row of `docs/product.md` names its evidence or a slice here for its gap;
      - the art director passed the recordings.
    - Must not change code. A finding goes under What is wrong as a slice.
