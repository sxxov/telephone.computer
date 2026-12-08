---
id: settings-and-devices
kind: feature
owner: ios-engineer
status: building
---
## Outcome

"I tap my picture on Chats and Settings opens on one page. I see the chat apps linked on this phone, every phone
signed in to my account, whether this phone notifies me and shows previews, the chats I muted, how much media this
phone holds, my Spaces, and how to delete my account. I can link or unlink an app, sign out a phone I lost, turn
previews off on this phone, unmute a chat and clear media. Each change shows at once, and it is still there after I
kill the app." (ID-3, ID-6, CN-6, NO-2, CH-9.)

**Proof.** Two devices signed in to one real Google account against staging-v3: the iOS Simulator (the owner's
iPhone once O-6 exists) and the Pixel. The test number (D8) is linked on both, each a companion of
`telephone-wa-primary`. Which Google account is `sign-in`'s Owner line; until O-18 lands every slice proves itself
on `mise run dev:server`, which counts toward the slice, never toward this Outcome. Each line runs on both platforms,
and the closing commit's body records it.
- **Devices (ID-3).** Each phone lists both. Its own row reads "This phone"; the other is named by its model as a
  person says it ("iPhone", "Pixel 9") with the day it signed in. Revoke the Pixel from the iPhone: the row goes at
  once, the Pixel shows sign-in within one sync pass (`sign-in`'s Revoke line), and a kill and relaunch of the iPhone
  still lists one device.
- **Chat apps (CN-6).** The test number's row names WhatsApp and the number, and its connection state. Unlink it: the
  row goes, the footer reads "No apps linked. Your logins stay on this phone.", and the primary phone's Linked
  devices drops the companion (`linking`'s Unlink proof). "Link a chat app" opens `linking`'s first screen.
- **Notifications (NO-2).** Previews off on the Pixel: its next notification shows no message text, while the
  iPhone's switch still reads on (and, once O-6 gives the server an APNs gateway, its notification shows sender and
  preview). Kill the Pixel's app: the switch is still off. With the permission refused, the
  section says notifications are off and its row opens the system's page for the app.
- **Muted chats (ID-6).** Mute a chat on the primary phone: within seconds it is listed under Muted chats. Unmute it
  there: the primary phone shows it unmuted.
- **Storage (CH-9).** After 20 photos are opened, the row shows their size. Clear: it reads zero, a photo waiting to
  send is still sent, and an opened photo loads again.
- **Spaces and Delete account** rows open their owners' screens. Their behaviour is proved in `spaces-and-billing`
  and `account-erasure`, never here.
- **The art director passed** the Settings page and Muted chats on both platforms, light, dark and the largest text,
  with VoiceOver and TalkBack reading every row.

Blocked today by: `app-lifecycle` (no app starts the core), `sign-in` (no session on a phone), `linking` (`Unlink`
and `ObserveSyncStatus` answer `ErrUnsupported`), `notifications` (no preview switch) and `media-and-chat-info` (no
cache). Slice 1 (V2-363, V2-364) needs none of them and can start now; slice 2 (V2-365) needs `chat-list`'s V2-235
and V2-240.

## Design

**What this feature is.** A host page and one list. It owns:
- the Settings page: its route, the entry from Chats, the order of its sections and the words they share;
- the device list and Revoke, on every layer;
- drawing the rows whose calls other features serve, each as soon as its call is served.

Every other row's behaviour belongs to the feature that serves its call. No row is drawn before its call is served:
no dead control.

**The page, as it will stand.** One page of grouped rows, in ID-6's order, as v1's approved Settings screen had it
(`packages/client/messenger/src/features/account/screens/SettingsScreen.tsx`, frozen). WhatsApp on iOS drills down
from a list of categories, because it has about 40 settings; ID-6 has eight rows, so one page keeps each one tap
away. Muted chats is the only page pushed from it.

| Section | Rows | Call it draws over | Whose | Served today |
| --- | --- | --- | --- | --- |
| Profile | photo, name, "Signed in with Google" | the person's name (`users.name`, read into `GetStateResponse.name`); the session's provider | `spaces-and-billing` (its slice 5); `sign-in` | no: the name is ruled, not built; the photo is `spaces-and-billing`'s Owner line |
| Chat apps | a row per linked account; "Link a chat app"; the count footer | `AccountService.ObserveSyncStatus`, `Unlink`; `linking`'s first screen | `linking` (its slices 4, 7) | no: both answer `ErrUnsupported` |
| Devices | a row per signed-in device; Revoke | `DeviceService.ListDevices`, `RevokeDevice` (core, new) over the server's `DeviceService.List`, `Revoke` | this feature | server yes; core no |
| Notifications | the permission row; "Show sender and message preview"; Muted chats | the app's own permission check; `NotificationService.ObserveNotificationSettings`, `SetPreviews`; `ObserveInbox(MUTED)`, `SetMuted` | `notifications` (its slices 6, 8); `chat-list` | no |
| Spaces | Spaces | `spaces-and-billing`'s route | `spaces-and-billing` | no |
| Storage | "Photos and media" with its size; Clear | `ObserveMediaCache`, `ClearMediaCache` | `media-and-chat-info` (its slice 6) | no |
| Privacy | Delete account | `account-erasure`'s route | `account-erasure` | no |
| (last) | Sign out | `SessionService.SignOut` | `sign-in` | the call yes (V2-222, `core/session/sign_out.go`); the row waits on the Owner (What is wrong) |

- **Who adds which row.** This feature's slices draw Chat apps, Devices, Notifications and Storage. The Spaces and
  Delete account rows are one navigation row each: `spaces-and-billing` and `account-erasure` add them in the slice
  that builds the screen they open, at the place this table gives, with the words below. That keeps a row and its
  screen in one commit, and no slice here waits on three other features.
- **With no server** (`ObserveSession` answers `NO_SERVER`, a local build): Chat apps, Notifications and Storage show;
  Profile, Devices, Spaces, Delete account and Sign out do not.
- **The words** are v1's approved ones where v1 had the row
  (`packages/client/messenger/src/features/account/settings-text.ts`, `devices.ts`, and the groups in
  `components/settings/`): "Chat apps", "Link a chat app", "3 apps linked. Your logins stay on this phone.",
  "Devices", "This phone", "Revoke iPhone?", "It will be signed out of your account.", "Notifications", "Turn on
  notifications", "Allow notifications", "Show sender and message preview", "Applies to this phone only. Your
  lock-screen settings still apply.", "Muted chats", "Storage", "Photos and media", "They load again when you open
  them.", "Could not clear the cache. Try again.", "Delete account". A new line is the product steward's and the art
  director's before it ships.
- **The entry.** CH-14: the person's avatar beside the large title "Chats" opens Settings. `chat-list` gave this
  button to this feature (`chat-list.md`, Boundaries). Until ID-4's photo exists it draws the platform's person
  symbol.

**The device list, by layer.**
- **Server (built, kept; `sign-in`'s slice 1, V2-12, `75f4755a9`).** `schema/api/v1/device.proto`:
  `DeviceService.List` answers the caller's devices oldest first, each with its id, `DeviceDescription` (platform and
  the model as the platform names it, such as `iPhone18,1` or `Pixel 9`), `signed_in_at` and `current`.
  `DeviceService.Revoke` deletes the device's row, which ends its session and its push registration in the same
  transaction, and answers once the bucket holds that (`server/identity/devices.go`, `revokeDevice`); a device that
  is not the caller's changes nothing and answers as one that was. Tested in
  `server/identity/identity_test.go#TestRevokeSignsADeviceOutAtOnce` and through the composed server in
  `server/flows/signin`, `restore` and `accountdeletion`. I keep all of it: nothing in this Outcome needs it to change.
- **Server: devices are not in GetState.** RFC §7.8 lists "devices" in `StateService.GetState`; `state.proto` has
  none, sign-in moves the state version only when the email changes (`server/identity/sign_in.go`, `keepEmail`), and
  Revoke moves nothing. It stays that way: ruled (What is wrong), and §7.8 loses "devices" in slice 1.
- **Core (new, slice 1).** `schema/core/v1/device.proto`, `DeviceService`, served by `core/device`:
  - `ListDevices` calls the server's `List` once and answers rows or `UNREACHABLE`. It is a call, not an observed
    query: the list lives on the server, nothing changes it on this phone but Revoke, and RFC §5.5's observed
    queries read `core.sqlite`. The page calls it on appear and after each Revoke.
  - Each row carries the id, `current`, `signed_in_at` and a `name` the core makes: the model for Android (`Build.MODEL`
    is already a person's word), and for Apple the family alone, "iPhone", "iPad" or "Mac", read from the
    identifier's prefix. No table of Apple identifiers: it would change every September and still be wrong for a
    year-old app. Two iPhones are told apart by the day each signed in. The core makes the name so that neither app
    copies the rule.
  - `RevokeDevice(id)` calls the server's `Revoke` once and answers one closed outcome (RFC §6.3): `REVOKED`, or
    `UNREACHABLE` for a network failure or the server's `Unavailable`. Revoke is idempotent and, after
    `Unavailable`, already stands, so the page lists again either way, and offers Revoke again only if the row is
    still there.
  - A call without a session fails as `core/sync`'s client fails it (`ErrSignedOut`), and the root shows sign-in from
    `ObserveSession`; this service adds no session logic. Revoking the current device is never offered: Sign out is
    `sign-in`'s.
  - Both calls go through `core/sync`'s `Client` (`core/sync/client.go`), which holds only `ChatService` and
    `StateService` today. `notifications`' slice 4 (V2-333) adds the server's `DeviceService` client there for
    `SetPushRegistration`; whichever ticket lands first adds it, and the second uses it. The same holds for the
    `LoadSync` read in `core/lifecycle`, which `sign-in`'s V2-222 also needs.
- **Apps.** Each row reads `name`, and under it "This phone" for the current device or the day it signed in, which
  the app formats with the platform's date style. A tap on another device's row asks "Revoke iPhone?" with "It will
  be signed out of your account." and a destructive Revoke (a confirmation dialog on iOS, an `AlertDialog` on
  Android). While the list loads, the section holds its place with one placeholder row; `UNREACHABLE` shows one row,
  "Couldn't load your devices.", with Try Again.

**The other sections, as this feature draws them.**
- **Chat apps.** One row per `SyncStatusRow`: the network's name as the title, the account's name under it, and a
  state word only when the account is not working: `UNLINKED` reads "Needs attention" (v1's), and `CONNECTING`,
  `RECONNECTING` and `WAITING_FOR_NETWORK` read "Connecting…" (new, for the steward and the art director). Two
  accounts on one network are told apart by the account name (CN-6). A tap asks "Unlink WhatsApp?" with v1's line
  (`settings-text.ts`, `unlinkMessage`), which is true under either answer to `linking`'s erase-scope Owner line, so
  it waits on neither. `Unlink` answers `UnlinkOutcome` (`linking`'s V2-175): `UNLINKED_HERE_ONLY` shows `linking`'s
  line, meanwhile "Remove this phone from WhatsApp's Linked devices too." (`linking` words it finally once its
  erase-scope line is answered); `UNLINKED` shows nothing, and the row leaves through
  the stream. The footer counts the rows (v1's `linkedCaption`). "Link a chat app" pushes `linking`'s first screen
  (V3-03 on iOS).
- **Notifications.** Three rows:
  - the permission row, from the app's own check, never the core's (`first-run` decided the core never learns it):
    "Turn on notifications" asks through the system prompt while undecided, "Allow notifications" opens the system's
    page for the app once refused, and nothing shows once allowed. The check lives in `ios/Packages/Platform` and
    `android/app` beside the adaptor, since `first-run`'s Get a Nudge reads the same, and reaches the screen as an
    injected value: Features never imports UserNotifications. `notifications` builds it: iOS in V2-340, which slice 7
    waits on; Android in its slice 14, which is not carded, so slice 8 builds Android's if it lands first.
  - "Show sender and message preview", a switch over `ObserveNotificationSettings` and `SetPreviews`, which
    `notifications` serves from `core.sqlite`, per device (NO-2). Its caption is v1's.
  - Muted chats, a pushed page of `ChatListRow`s from `ObserveInbox` with a new `INBOX_FILTER_MUTED` (every chat whose
    mute has not ended, archived ones included), each with Unmute, which sends `SetMuted` off through `chat-list`'s
    command (V2-243). Shown only when the list is not empty. Its request carries one page of `count.inboxPage` as its
    `limit` (`chat-list`'s V2-240, which refuses a request without one) and never grows it: a person mutes few chats.
- **Storage.** "Photos and media" with the size `ObserveMediaCache` streams, formatted by the platform's byte
  formatter, and Clear, which calls `ClearMediaCache` and shows v1's failure line if it fails.

**Apps, as built today.** Nothing: `ios/App/TelephoneApp.swift` shows `ChatsScreen()`, `ios/Packages/Features` has
one area, `Chats`, and `android/feature` has `chats` and `conversation`. `schema/routes/v1/routes.proto` has `Chats`
and `Conversation`. The page goes in `ios/Packages/Features/Settings` and `android/feature/settings`, as RFC §6.2
names them, with one `@Observable` model (iOS) and one `ViewModel` (Android) for the page and one for Muted chats.
The page's model subscribes to each stream its served sections need and calls `ListDevices`.

## What is wrong

- **V4-05 is eight features' rows in one ticket, and its done condition is other features'.**
  - Evidence: it asks for devices, linked networks, notification settings and account deletion, and is done when
    "the ID, NO-3 and ME-7 rows are evidenced on both platforms". NO-3 is `notifications`' (`notifications.md`, What
    is wrong, which said I would fix V4-05 here); ME-7 is `account-erasure`'s. It `needs: V3-11, V4-06`: V3-11
    dissolves (`docs/scratch/0031-rollout/features.md`, section 5), and only the Delete account row needs
    `account-erasure`.
  - Redesign: Settings is a host page. Each section lands when its call is served (slices below); Spaces and Delete
    account are added by their owners. V4-05's deletion copy and erasure time go to `account-erasure`.
  - Deletes: V4-05's single done condition, its two `needs` edges, and any wait of the Devices list on four other
    features.
  - Done (2026-12-06): V4-05 is slice 12, rewritten: the Outcome's evidence, keeping gate G5 and sprint 4, since
    V4-11 needs it. It needs this file's carded app slices and what its Proof uses, and stays blocked until the
    uncarded ones have tickets (slice 12). Its deletion copy and erasure time are handed to `account-erasure` below.
- **Chief architect: drop "devices" from RFC §7.8's GetState list.**
  - Evidence: `GetStateResponse` (`schema/api/v1/state.proto`) has no devices, and the server already serves
    `DeviceService.List`. Every device of a user reads GetState after each server-change doorbell; putting devices in
    it would move the state version, and ring every phone, at each sign-in and revoke, to refresh a list that only
    the Settings page reads. `Device.current` also differs per caller, while the state is the user's.
  - Proposal: the core reads devices on demand (Design). §7.8's list loses "devices"; §7.7 is unchanged. RFC §5.5's
    command family gains `ListDevices` and `RevokeDevice`, and §5.2's layout `core/device`, in slice 1.
  - Deletes: a state bump and a user-wide ring per sign-in and revoke, and a per-caller field in a per-user body.
  - Slice 1 waits on this ruling: a ruling for GetState would replace `ListDevices` with an observed read of the held
    state.
  - Cost: a list open on a second phone does not update when a third phone signs in, until the page is opened again.
    Google's and WhatsApp's device lists behave the same.
  Ruled (chief architect, 2026-12-04): accepted. Checked: `GetStateResponse` has no devices (`state.proto`); `BumpState` rings every registered device of the user (`server/store/control/state.go`), so devices in it would ring every phone at each sign-in and revoke for a list one page reads; and `Device.current` differs per caller. It joins `chat-list`'s held-state ruling (one core reader of the held `GetState`, which never held devices) and `notifications`' `KeepLinkedAccounts`, which edits the server's `DeviceService` row in §7.9. `ListDevices` is a command answering a server call, since RFC §5.5's observed queries read only core.sqlite. RFC in slice 1's commits: §7.8 loses "devices", §5.5's commands gain `ListDevices` and `RevokeDevice`, and §5.2 gains `core/device`. The cost you name goes to the owner's digest as information, not a question.
  Taken (owner, 2026-12-06): slice 1 is two tickets. V2-363 is the schema and the three RFC edits, for the contracts
  engineer, as the batch-2 hand-off names it. V2-364 is `core/device` and `core/sync`'s calls, for the core engineer.
- **What a sign-out keeps on the phone** (my Sign out line, shared with `sign-in`'s and `account-erasure`'s).
  Ruled (owner, 2026-12-07), as `sign-in`'s and `account-erasure`'s lines: "erase on delete, & on sign-in of a
  different account". Erase the phone's chats, messages, network logins and core.sqlite when the account is deleted,
  and when a different account signs in on the phone. A sign-out by itself keeps the data (the same person signing
  back in finds it). Not one of the options above.
  - Decided: the options above were `sign-in`'s (a: erase at sign-out; b: refuse another person; c: as built) and my
    (d), no Sign out at all. The ruling speaks of a sign-out, not of (d) or the button's place, so those are the next
    line. The core's `SignOut` already does this (`core/session/sign_out.go`, V2-222): it ends the session and
    erases nothing. v1's question, "Sign out?" with "Your chats stay on this phone."
    (`components/settings/questions.ts`), is now true as written. The two erasures are `sign-in`'s and
    `account-erasure`'s to build, not this feature's.
  - Ruled (owner, 2026-12-08), on the product steward's SP-4 question: a Space's shared memories on the phone follow
    the chats, kept at sign-out and removed when a different account signs in ("lifecycle follows chats, removed if
    different account signs in"). SP-4 and ID-7 are amended.
- Owner: does Settings draw a Sign out, and where? The ruling says what a sign-out keeps, not whether a person starts
  one here. ID-6 lists no Sign out, and a session already ends without a button (a Revoke from another phone,
  deleting the account). (a) A Sign out row last on the page, as v1's approved screen had it: "Sign out?" with "Your
  chats stay on this phone." and a Sign out button, drawn red on iOS and in the primary tone on Android (v1's AD0-98,
  `ui/hooks/useSignOutLook.ts`, since a sign-out now loses nothing). (b) None, as ID-6 reads: a phone leaves by
  Revoke from another phone, by deleting the account, or by deleting the app. I recommend (a): handing a phone on, or
  leaving a shared one, should not cost the app. Undo: one row. Meanwhile no Sign out is drawn. Under (a), slice 11's
  Sign out is cut as an iOS and an Android ticket, each needing the ticket that erases the phone when a different
  account signs in: a Sign out before it lets the next person to sign in on the phone read the last one's chats
  (`sign-in`'s line).
- Owner: does Settings warn when the phone has no passcode? v1 did ("No passcode on this phone", in its Privacy
  group), RFC §5.5's host family names "device security", and C102 rests data at rest on the OS's protection, which a
  phone with no passcode does not give. No product row asks for it.
  - (a) Keep v1's notice: one host call and one row. (b) Drop it: ID-6 as written. Undo: one row either way.
  - I recommend (a). Meanwhile nothing is drawn, and no slice is cut.
  - Ruled (owner, 2026-12-07): (a), keep v1's "No passcode on this phone" row in Settings.
- Owner: may the device list show an Android phone twice after a reinstall? It opens only if `sign-in`'s V2-220 finds
  Block Store does not keep a value across a reinstall. (The chief architect rejected a server-held device id and sent this
  to your digest; it is the same question as `sign-in`'s line, and one answer serves both. Option (b) is new.)
  `SignIn` adds a device each time, and Android's store goes with the app, so the old row stays until revoked. (a)
  List it, revocable, as built; (b) hide rows that have never registered a push token. I recommend (a): it is true,
  and Revoke removes it. Undo: one filter in `core/device`. Meanwhile (a), which slices 1, 3 and 4 build; nothing
  waits on this line.
  Ruled (owner, 2026-12-07): (a), list it, revocable, as built.
- **The list has no cap and no paging (V4-05's note, from V2-12), and I keep it so.** A person has a few phones; the
  one way rows pile up is an Android reinstall's leftover, which Revoke removes. `List` reads one indexed range
  (`devices_user`). A cap would refuse a sign-in, which is worse than a long list.
- **v1's "Last active" is not built, and I do not ask for it.** v1 drew "Last active 2h ago" (`devices.ts`). The
  server keeps no such time, and keeping one means a control.db write on the session gate, the one writer, for every
  call. "Signed in 4 Dec 2026" names the phone well enough to revoke the right one. Deletes: v1's last-active field
  and its formatting.
- **The iOS model is not a person's word.** `DeviceDescription.model` is `iPhone18,1` on iOS (`device.proto`). I name
  the family in the core rather than keep a table (Design). Two iPhones read "iPhone" with different days.
- **The profile has nowhere to live.** ID-4 and ID-6 put a name and photo at the top of Settings, and no call, column
  or field holds one (`first-run.md`, Design).
  - Answered by `spaces-and-billing` (its "a person's name" line, ruled by the chief architect 2026-12-07): `users.name`,
    set through `sign-in`'s `SessionService.SetName` and read into `GetStateResponse.name`, built in its slice 5. The
    header no longer waits on `first-run`'s order line: the name has its home whichever order is ruled. It waits on
    that slice being carded, and on a core read of the name, which no slice has.
  - For `sign-in`'s owner (ftue-growth-specialist) and `spaces-and-billing`'s: slice 5 there is the server alone, and
    no slice reads `GetStateResponse.name` into the core. I propose `ObserveSession`'s signed-in state carries it
    beside the provider, read from `chat-list`'s one reader of the held `GetState`, in the slice that builds
    `SessionService.SetName`, so the header and `first-run`'s About You read one call. Tell me whose slice it is and
    I card the header after it.
    - Answered by `sign-in` (2026-12-08): it is `sign-in`'s slice 20, as proposed: `SessionService.SetName`, and
      `SIGNED_IN` carrying the held `GetState`'s name ("" until a state names one, and after each session end). Not
      carded yet: it needs `spaces-and-billing`'s slice 5, which its owner (me) cards in that feature's next session;
      slice 20's ticket follows it, and you card the header after slice 20's.
    - Carded (`spaces-and-billing`'s and `sign-in`'s owner, 2026-12-08): the core read is `sign-in`'s, not
      `spaces-and-billing`'s. Slice 5 is V2-443 (the server), and `sign-in`'s slice 20 is V2-444 (the core's
      `SetName` and the name in `SIGNED_IN`), needing it. Card the header needing V2-444.
  - The photo is `spaces-and-billing`'s Owner line (ID-4); meanwhile initials, as its `SpaceTile` monogram draws
    them. The header is drawn with initials and never waits on the photo.
  - Answered by `sign-in`: `ObserveSession`'s signed-in state names its provider (V2-218, V2-222).
  - Decided: "Signed in with Google" still waits for the header (slice 11). Alone, it names a provider but not which
    Google account, so it tells the person nothing they can act on, and a section of one caption would move when the
    name and photo arrive above it.
- **An unlink must say whether the network confirmed it.** Answered by `linking`: `UnlinkResponse.outcome`, a closed
  `UnlinkOutcome` (`UNLINKED`, `UNLINKED_HERE_ONLY`), built in V2-175, which slice 5 needs. Its known gap (a request
  lost while connected reads `UNLINKED`) is `linking`'s, upstream; the "Linked devices too" line is `linking`'s copy,
  and slice 5 only draws it.
- **Muted chats needs `INBOX_FILTER_MUTED`.** Accepted by `chat-list`'s owner (`chat-list.md`, "Two filters break
  SP-1"): V2-235 deletes `UNREAD` and `GROUPS` and leaves the enum open, and slice 2 (V2-365) adds `MUTED = 5` after
  it and after V2-240, which both edit `ListInbox`. The chat-ux-engineer reviews it.
- **Slice 5 no longer waits on `linking`'s slice 10.** That slice measures the trip to WhatsApp and has no ticket, so
  no `needs` could hold it. Slice 5's device proof needs only a linked test number on the Simulator, which V3-03's
  screens give with `app-lifecycle`'s adaptor (V2-196) in place, the two things `linking`'s slice 10 itself waits on.
  If linking from the Simulator fails there, slice 5 stops and says so here.
- **Slice 6 waited for Android's link screens.** Its device proof unlinks a linked number, and Android had no way to
  link. Done (2026-12-07): `linking`'s slice 12 is V2-399, so slice 6 is V2-402, after it.
- **For `account-erasure`'s owner (security-engineer) and `spaces-and-billing`'s (ftue-growth-specialist).** Each adds
  its row to this page in the slice that builds the screen it opens: Delete account last but one, under Privacy;
  Spaces after Notifications (the Design table). V4-05 used to hold the deletion screen's copy: it states how long
  erasure takes, and no backup retention, since the bucket is the only backup (RFC §7.7). That goes to
  `account-erasure`. When your slices are carded, add their ids to V4-05's `needs`, or tell me and I will.
- **For `notifications`' owner (me): its slice 14 uses Android's permission check if slice 8 (V2-375) built it
  first**, and V2-340 builds iOS's, which slice 7 (V2-373) waits on, so iOS has one builder.
- **Why I keep one page, not WhatsApp's drill-down.** C150 makes WhatsApp on iOS the reference only where the spec is
  silent; ID-6 is not, and v1's one-page Settings was approved (C137's mock-ups guide content and flow). Keeping it
  needs no new evidence beyond that; the art director's pass is the check.

## Slices

Each slice opens this file first. A schema change is its own first commit, through `mise run gen`, and the
contracts engineer reviews it. Core services follow `add-core-service`; tests follow `add-test`, failing test first;
screens follow `add-snapshot-test` and end on the art director's pass. No recipe covers a settings page yet (V3-07):
`ios/Packages/Features/Chats/ChatsScreen.swift` and `android/feature/chats` are the shape to copy.

What no slice changes: the server's `DeviceService` and `AuthService`; another feature's call, except the one each
slice names; the frozen v1 under `packages/`, whose words are copied, never imported.

No slice runs on Opus or carries `risk: high`. Slice 1 is the nearest: it calls the server with the session token and
signs another phone out. But it reads the token only through `core/sync`'s existing per-call interceptor, adds no
secret, log, erase or sensitive type, and the server's `Revoke` already decides whose device it is (V2-12).

Build order, as carded: 1 (V2-363, V2-364), 2 (V2-365), 3 (V2-366), 4 (V2-367), 5 (V2-368), 9 (V2-370), 10
(V2-372), 7 (V2-373), 8 (V2-375), 6 (V2-402), 12 (V4-05). Not carded: 11, for the reasons under it. The numbers are
names other files cite, so they never change.

1. **The core lists and revokes the account's devices.** Ruled; needs no other feature. Two tickets:
   - **V2-363**, contracts-engineer with the core engineer, Sonnet: commit 1 below and the RFC commit (§7.8 loses
     "devices", §5.5's commands gain `ListDevices` and `RevokeDevice`, §5.2 gains `core/device`).
   - **V2-364**, core-engineer, Sonnet, after V2-363: commit 2 below.
   - Read: Design, "The device list, by layer"; `schema/api/v1/device.proto`; `core/sync/client.go`.
   - Stop and write why here if the generated Swift or Kotlin cannot hold a core `DeviceService` beside `api.v1`'s
     (a clash of generated names); never rename to dodge it without saying so.
   - Commit 1, schema: `schema/core/v1/device.proto`, new: `DeviceService.ListDevices` and `RevokeDevice(device_id)`.
     `ListDevicesResponse` is a closed outcome: `devices` (repeated `DeviceRow`) or `unreachable`. `DeviceRow`: `id`
     (IDENTIFIER), `name` (NONE), `signed_in_at`, `current`. `RevokeDeviceResponse`: `REVOKED` or `UNREACHABLE`.
     `mise run gen`.
   - Commit 2, core, by `add-core-service`:
     - `core/sync/client.go`: the server's `DeviceService` client in `Client` (unless `notifications`' V2-333 added
       it), and `ListDevices` and `RevokeDevice` methods, each within `callOverhead`;
     - `core/lifecycle/lifecycle.go`: a `LoadSync` read, unless `sign-in`'s V2-222 added it. With no server set
       (`StartRequest.server_url` empty) it fails, and the service returns that error untouched; the page never
       calls the service then;
     - `core/device/device.go` (doc, `Service`, `New` over `LoadSync`), `list.go` (the
       call, and `nameDevice`: Android's model as given; an Apple identifier starting "iPhone", "iPad" or "Mac" names
       that family; any other iOS model "iPhone"), `revoke.go`;
     - `core/core.go`, `.golangci.yml`'s `services` rule, `tools/lint/packages.txt`, the RFC §5.2 row.
   - Done, by `core/flows/devices` tests against the strict stub server: a list of three maps each row and flags the
     current one; `iPhone18,1`, `iPad16,3` and `Pixel 9` name "iPhone", "iPad" and "Pixel 9"; a revoke sends one
     `Revoke` with the id and answers `REVOKED`; `Unavailable` and a dropped connection answer `UNREACHABLE`; with
     no token in the fake keychain both calls fail `ErrSignedOut`. `mise run check`.
   - Must not change: `core/sync`'s client rules (no redirect, bounded answers, the token read per call), or how sync
     handles a refused session (`sign-in`'s slice 4).
2. **The inbox lists muted chats.** **V2-365**, core-engineer, Sonnet; `chat-list`'s owner reviews. Needs
   `chat-list`'s V2-235, which reshapes `InboxFilter` to the list and the archive (the new value goes beside what it
   leaves), and V2-240, which gives the request its `limit`; both edit `ListInbox`, so this one goes after them.
   - Commit 1, schema: `INBOX_FILTER_MUTED = 5` in `schema/core/v1/inbox.proto`: "Every chat whose mute has not ended,
     archived ones included." `mise run gen`.
   - Commit 2: `core/store/queries.sql`'s `ListInbox` gains `muted_only` and `now`: with `muted_only`, the archived
     test (`c.archived = @archived`) gives way to `c.muted_until > @now`, the rule `findChatMuteEnd`
     (`core/store/chat.go`) keeps; `inboxFilters` (`core/store/inbox.go`) maps the value. A timed mute ending
     already re-runs the list (`pickEarlierChatChange`), which drops the chat.
   - Done: L1 tests in `core/store/inbox_test.go`: a chat muted for 8 hours is listed and leaves when the clock passes
     its end; an always-muted archived chat is listed; an unmuted chat is not. `mise run check`.
   - Must not change: the other filters' rows, or how the request's `limit` is read.
3. **iOS: the Settings page, its entry from Chats, and Devices.** **V2-366**, ios-engineer, Sonnet. Needs V2-364,
   `app-lifecycle`'s V3-01 (the core started, `ios/Packages/Platform`, the `NavigationStack`), `sign-in`'s V3-02 (a
   session on the Simulator, through V2-222 and V2-223) and `chat-list`'s V3-04, which rebuilds `ChatsScreen` as the
   list reference and leaves the avatar's slot to this slice, so the two never edit one toolbar in an unknown order.
   - Commit 1, schema: `schema/routes/v1/routes.proto` gains `Settings` (`/settings`), at the next free number.
     `mise run gen`.
   - Files:
     - `ios/Packages/Features/Package.swift`: `Settings` joins `areas`;
     - `ios/Packages/Features/Settings/SettingsScreen.swift`: a `Form` under the large title "Settings", sections in
       Design's order, only Devices drawn; hidden with `NO_SERVER`;
     - `SettingsModel.swift`: `@Observable`; `ObserveSession` for `NO_SERVER`; `ListDevices` in `.task` and after
       each Revoke;
     - `DevicesSection.swift`: rows, placeholder, `UNREACHABLE` row with Try Again, the Revoke confirmation;
     - `ios/Packages/Features/Chats/ChatsScreen.swift`: the leading toolbar button, `person.crop.circle`, labelled
       "Settings", pushing `.settings`;
     - the app's route switch (where `app-lifecycle` put it): `.settings` draws `SettingsScreen`.
   - Done: screen previews and snapshots of loading, three devices, `UNREACHABLE`, and the confirmation, light, dark
     and largest text; Swift Testing over the generated fake that a Revoke lists again; on the Simulator against
     `dev:server`, two dev sign-ins list two devices and one revokes the other. `mise run check`, the art director's
     pass.
   - Must not change: Chats' list, the `NavigationStack`'s path type, or anything in `Platform`'s adaptor.
4. **Android: the Settings page, its entry from Chats, and Devices.** **V2-367**, android-engineer, Sonnet. Needs
   V2-364 and V2-366 (the route and the shape to match, R-12), `app-lifecycle`'s V2-197, `sign-in`'s V2-225 and
   `chat-list`'s V2-267 (the Android Chats screen whose top bar gains the avatar).
   - Files: `android/feature/settings` (new module: `SettingsScreen.kt`, `SettingsViewModel.kt` with `StateFlow`,
     `DevicesSection.kt`), `android/settings.gradle.kts`, `android/feature/chats`' top bar (the avatar button), and
     the app's navigation for `Route.Settings`. Material 3 Expressive list items; the confirmation an `AlertDialog`.
   - Done: Roborazzi boards of slice 3's states; a Robolectric test that a Revoke lists again; on the emulator
     against `dev:server`, the same two-device revoke. `mise run check`, the art director's pass.
   - Must not change: the manifest's backup rules, or the adaptor's ordering.
5. **iOS: Chat apps** (CN-6). **V2-368**, ios-engineer, Sonnet. Needs V2-366 and `linking`'s V2-177
   (`ObserveSyncStatus`), V2-175 (`UnlinkOutcome`, after V2-110's unlink) and V3-03 (iOS link screens), with
   `app-lifecycle`'s V2-196 so a link on the Simulator survives the trip to WhatsApp. Not `linking`'s slice 10 (What is
   wrong).
   - Files: `ios/Packages/Features/Settings/ChatAppsSection.swift`; `SettingsModel.swift` subscribes to
     `ObserveSyncStatus` and calls `Unlink`; the page draws the section first, with or without a server.
   - "Link a chat app" pushes V3-03's route; if V3-03 left none, the slice stops and says so here.
   - Done: snapshots of no app, one, two accounts on one network, and "Needs attention"; a test that Unlink removes
     the row through the fake's stream and that `UNLINKED_HERE_ONLY` shows `linking`'s line; on the Simulator, the
     test number, linked by V3-03's screens, unlinks and `telephone-wa-primary`'s Linked devices drops it. `mise run
     check`, the art director's pass.
   - Must not change: `linking`'s calls or copy; this slice only draws them.
6. **Android: Chat apps.** **V2-402**, android-engineer, Sonnet. Needs V2-367, V2-368 (the words and states to match,
   R-12) and `linking`'s V2-399 (Android link screens, its slice 12), whose route "Link a chat app" opens.
   - Files: `android/feature/settings`' `ChatAppsSection.kt`, new; `SettingsViewModel.kt` collects `ObserveSyncStatus`
     and calls `Unlink`; the page draws the section first, with or without a server.
   - Done: Roborazzi boards of slice 5's states; a Robolectric test that Unlink removes the row through the fake's
     stream and that `UNLINKED_HERE_ONLY` shows `linking`'s line; on `telephone-wa-primary`, the test number, linked
     through V2-399's screens, unlinks and WhatsApp's Linked devices drops it. `mise run check`, the art director's
     pass.
   - Must not change: `linking`'s calls, screens or copy.
7. **iOS: Notifications and Muted chats** (NO-2, ID-6). **V2-373**, ios-engineer, Sonnet. Needs V2-365 and V2-366,
   `notifications`' V2-329 (the calls), V2-337 (served) and V2-340 (iOS's permission check), and `chat-list`'s V2-243
   (`SetMuted` served).
   - Commit 1, schema: `routes.proto` gains `MutedChats` (`/settings/muted`), at the next free number. `mise run gen`.
   - Files:
     - `ios/Packages/Features/Settings/NotificationsSection.swift`: the three rows; V2-340's permission check, read on
       appear and on each return to `.active`, injected from the app;
     - `MutedChatsScreen.swift` and `MutedChatsModel.swift`: `ObserveInbox(MUTED)` with one page's `limit`, drawn
       with `ChatListRow`, an Unmute swipe action sending `SetMuted` off;
     - the app's route switch: `.mutedChats`.
   - Done: snapshots of each permission state, previews on and off, and Muted chats with three rows; a test that the
     switch sends `SetPreviews(false)` and redraws from the stream; on the Simulator, the switch survives a kill.
     `mise run check`, the art director's pass. The mute round trip with the primary needs a linked number, so it is
     slice 12's, as are Storage's opened photos (slices 9 and 10) and Android's mute round trip (slice 8).
   - Must not change: the notify pass or what a notification shows; this slice only flips the setting.
8. **Android: Notifications and Muted chats.** **V2-375**, android-engineer, Sonnet. Needs V2-367 and V2-373.
   - The permission check (`NotificationManagerCompat.areNotificationsEnabled`, `POST_NOTIFICATIONS`, and
     `Settings.ACTION_APP_NOTIFICATION_SETTINGS`) goes in `android/app` beside the adaptor, shared with `first-run`'s
     Get a Nudge and `notifications`' slice 14; this slice builds it if neither has.
   - Done as slice 7, with Roborazzi and Robolectric; the ticket spells it out.
9. **iOS: Storage** (CH-9). **V2-370**, ios-engineer, Sonnet. Needs V2-366 and `media-and-chat-info`'s V2-304.
   - Files: `ios/Packages/Features/Settings/StorageSection.swift`; the model subscribes to `ObserveMediaCache` and
     calls `ClearMediaCache`. The size goes through `ByteCountFormatter` (`.file`).
   - Done: snapshots of zero, 240 MB and a failed clear; a test that Clear calls the core once while a clear runs.
     `mise run check`, the art director's pass.
   - Must not change: what the cache keeps; that is `media-and-chat-info`'s.
10. **Android: Storage.** **V2-372**, android-engineer, Sonnet. Needs V2-367 and V2-370.
    `Formatter.formatShortFileSize`. Done as slice 9, with Roborazzi; the ticket spells it out.
11. **Profile header, "Signed in with Google" and Sign out.** Not cut.
    - The header (name with initials, and "Signed in with Google" under it) waits on `spaces-and-billing`'s slice 5
      (the person's name) being carded, and on a core read of the name (What is wrong, the hand-off under "The
      profile has nowhere to live"). I cut it, iOS then Android, at the session after both have tickets, needing them.
    - Sign out waits on its Owner line (What is wrong) and, if ruled in, on the ticket that erases the phone when a
      different account signs in. I cut it, iOS then Android, at the session after both, needing that ticket. The
      core's `SignOut` is built, so it is two app tickets and no core work.
12. **The Outcome's evidence.** **V4-05**, rewritten; gate G5, sprint 4; status blocked. ios-engineer with the
    device-lab engineer, the android-engineer and the art director. Needs every carded app slice (V2-366, V2-367,
    V2-368, V2-370, V2-372, V2-373, V2-375, V2-402), V3-03 (the iOS link), V2-307 and V2-308 (photos drawn) and V4-07
    (Android notifications). It is blocked until `sign-in`'s slice 11 (Google on staging), the Spaces and Delete
    account rows and Attach (`media-and-chat-info`'s slices 11 and 12) are carded and among its needs, and
    `sign-in`'s Owner line on which Google account is answered; I set it to todo then. Run each Outcome line on both
    platforms with the real account, including the round trips the app slices could not prove without a linked
    number, record it, get the art director's pass, and close the feature on it.
