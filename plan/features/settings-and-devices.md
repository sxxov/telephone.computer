---
id: settings-and-devices
kind: feature
owner: ios-engineer
status: building
---
## Outcome

"I tap the person button on Chats and Settings opens on one page. I see my name, the chat apps linked on this phone, every
phone signed in to my account, whether this phone notifies me and shows previews, the chats I muted, how much media
this phone holds and how long it keeps it, my Spaces, a warning if this phone has no passcode, and how to delete my
account. I can change my name, link or unlink an app, sign out a phone I lost, turn previews off on this phone,
unmute a chat and clear media. Each change shows at once, and it is still there after I kill the app." (ID-3, ID-4,
ID-6, CN-6, NO-2, CH-9.)

**Proof.** Two devices signed in to one real Google account against staging-v3: the iOS Simulator (the owner's
iPhone once O-6 exists) and the Pixel. The test number (D8) is linked on both, each a companion of
`telephone-wa-primary`. Which Google account is `sign-in`'s Owner line; until O-18 lands every slice proves itself
on `mise run dev:server`, which counts toward the slice, never toward this Outcome. Each line runs on both platforms,
and the closing commit's body records it.
- **Profile (ID-4).** Each phone's page opens on the name set in first run's About You, its initials in the avatar,
  and "Signed in with Google". Change the name on the iPhone: its header shows it at once, and the Pixel's within one
  sync pass.
- **Devices (ID-3).** Each phone lists both. Its own row reads "This phone"; the other is named by its model as a
  person says it ("iPhone", "Pixel 9") with the day it signed in. Revoke the Pixel from the iPhone: the row goes at
  once, the Pixel shows sign-in within one sync pass (`sign-in`'s Revoke line), and a kill and relaunch of the iPhone
  still lists one device.
- **Chat apps (CN-6).** The test number's row names WhatsApp and the number, and its connection state. Unlink it: the
  row goes, the footer reads "No apps linked. Your linked accounts stay on this phone.", and the primary phone's Linked
  devices drops the companion (`linking`'s Unlink proof). "Link a chat app" opens `linking`'s first screen.
- **Notifications (NO-2).** Previews off on the Pixel: its next notification shows no message text, while the
  iPhone's switch still reads on (and, once O-6 gives the server an APNs gateway, its notification shows sender and
  preview). Kill the Pixel's app: the switch is still off. With the permission refused, the
  section says notifications are off and its row opens the system's page for the app.
- **Muted chats (ID-6).** Mute a chat on the primary phone: within seconds it is listed under Muted chats. Unmute it
  there: the primary phone shows it unmuted.
- **Storage (CH-9).** After 20 photos are opened, the row shows their size, and the footer states how long the phone
  keeps media, the period the core carries. Clear: it reads zero, a photo waiting to send is still sent, and an
  opened photo loads again. Once slice 15 is carded: set Videos to "Wi-Fi and cellular" on the Pixel's cellular, and
  a new video fetches on arrival.
- **No passcode (ID-6).** On the Pixel with no screen lock, Privacy shows "No passcode on this phone"; set a PIN and
  return, and it is gone. The Simulator cannot set a passcode, so iOS's half is the owner's iPhone once O-6 exists,
  and until then the snapshots.
- **Spaces and Delete account** rows open their owners' screens. Their behaviour is proved in `spaces-and-billing`
  and `account-erasure`, never here.
- **The art director passed** the Settings page and Muted chats on both platforms, light, dark and the largest text,
  with VoiceOver and TalkBack reading every row.

Blocked today by: `app-lifecycle` (no app starts the core), `sign-in` (no session on a phone, no name),
`linking` (`Unlink` and `ObserveSyncStatus` answer `ErrUnsupported`), `notifications` (no preview switch) and
`media-and-chat-info` (no cache, no expiry, no download settings). Slice 1 (V2-363, V2-364) needs none of them and can
start now; slice 2 (V2-365) needs `chat-list`'s V2-235 and V2-240.

## Design

**What this feature is.** A host page and one list. It owns:
- the Settings page: its route, the entry from Chats, the order of its sections and the words they share;
- the device list and Revoke, on every layer;
- drawing the rows whose calls other features serve, each as soon as its call is served.

Every other row's behaviour belongs to the feature that serves its call. No row is drawn before its call is served:
no dead control.

**The page, as it will stand.** One page of grouped rows, in ID-6's order, as v1's approved Settings screen had it
(`packages/client/messenger/src/features/account/screens/SettingsScreen.tsx`, frozen). WhatsApp on iOS drills down
from a list of categories, because it has about 40 settings; ID-6 has about a dozen rows, so one page keeps each
one tap away. Muted chats is the only page pushed from it; the name is changed in a sheet over it.

| Section | Rows | Call it draws over | Whose | Served today |
| --- | --- | --- | --- | --- |
| Profile | initials, name, "Signed in with Google"; a tap changes the name | `ObserveSession`'s `SIGNED_IN` (`name`, `initials`, the provider); `SessionService.SetName` | `sign-in` (its slice 20, V2-444, over `spaces-and-billing`'s V2-443); the initials this feature's V2-523 | no: carded, not built. No photo in v1 (owner, 2026-12-07) |
| Chat apps | a row per linked account; "Link a chat app"; the count footer | `AccountService.ObserveSyncStatus`, `Unlink`; `linking`'s first screen | `linking` (its slices 4, 7); the ninth account's line `notifications`' V2-500 to V2-502 | no: both answer `ErrUnsupported` |
| Devices | a row per signed-in device; Revoke | `DeviceService.ListDevices`, `RevokeDevice` (core, new) over the server's `DeviceService.List`, `Revoke` | this feature | server yes; core no |
| Notifications | the permission row; "Show sender and message preview"; Muted chats | the app's own permission check; `NotificationService.ObserveNotificationSettings`, `SetPreviews`; `ObserveInbox(MUTED)`, `SetMuted` | `notifications` (its slices 6, 8); `chat-list` | no |
| Spaces | Spaces | `spaces-and-billing`'s route | `spaces-and-billing` | no |
| Storage | "Photos and media" with its size; Clear; the period media is kept; Media auto-download (Photos, Audio, Videos, Documents) | `ObserveMediaCache` with its period, `ClearMediaCache`; `ObserveMediaDownloads`, `SetMediaDownload` | `media-and-chat-info` (its slices 6, 46 and 43) | no: 6 and 46 carded (V2-304, V2-488); 43 waits on its Chief architect line |
| Privacy | "No passcode on this phone"; Delete account | the app's own device-security read; `account-erasure`'s route | this feature; `account-erasure` | no |
| (last) | Sign out | `SessionService.SignOut` | `sign-in` | the call yes (V2-222, `core/session/sign_out.go`); the row waits on the Owner (What is wrong) |

- **Who adds which row.** This feature's slices draw Profile, Chat apps, Devices, Notifications, Storage and the
  passcode row. The Spaces and Delete account rows are one navigation row each: `spaces-and-billing` and
  `account-erasure` add them in the slice that builds the screen they open (V2-453 and V2-458; V2-414 and V2-415), at
  the place this table gives, with the words below. That keeps a row and its screen in one commit, and no slice here
  waits on three other features. `notifications` adds one state to a Chat apps row (V2-501, V2-502), over this
  feature's rows (the owner's ruling of 2026-12-07 on its ninth-account line, which I agree with).
- **With no server** (`ObserveSession` answers `NO_SERVER`, a local build): Chat apps, Notifications, Storage and the
  passcode row show, since the chats on the phone exist without a server; Profile, Devices, Spaces, Delete account and
  Sign out do not.
- **The words** are v1's approved ones where v1 had the row
  (`packages/client/messenger/src/features/account/settings-text.ts`, `devices.ts`, and the groups in
  `components/settings/`): "Chat apps", "Link a chat app", "3 apps linked. Your linked accounts stay on this phone.",
  "Devices", "This phone", "Revoke iPhone?", "It will be signed out of your account.", "Notifications", "Turn on
  notifications", "Allow notifications", "Show sender and message preview", "Applies to this phone only. Your
  lock-screen settings still apply.", "Muted chats", "Storage", "Photos and media", "They load again when you open
  them.", "Could not clear the cache. Try again.", "Signed in with Google", "No passcode on this phone" with "This phone
  has no passcode, so anyone holding it can read the chats stored on it. Set a passcode or screen lock in the phone's
  settings to protect them." (`features/security/notice.ts`), "Delete account". From `first-run`'s approved copy:
  "Name", "Couldn't save your name.". New, for the steward and the art director: "Connecting…", "Add your name", "Save",
  and Storage's "Photos and media stay on this phone for 30 days, then load again when you open them.", which replaces
  v1's "They load again when you open them." and whose number is the core's. A new line is the product steward's and the
  art director's before it ships.
  - Ruled (owner, 2026-12-09), asked by the product steward: the Chat apps footer says "linked accounts" where v1 said
    "logins", in every count ("No apps linked. Your linked accounts stay on this phone.", "1 app linked. …", "3 apps
    linked. …"), as NF-2's Link Apps line already does. CN-6 is amended.
- **The entry.** CH-14: the person's avatar beside the large title "Chats" opens Settings. `chat-list` gave this
  button to this feature (`chat-list.md`, Boundaries). It draws the platform's person symbol. Decided (2026-12-09):
  it stays the symbol in v1, since no photo exists in v1 (ID-4) and initials would make Chats read the session for
  one toolbar glyph; the photo, after v1, replaces it.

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
- **Profile** (ID-4; the owner's 2026-12-07 ruling in `spaces-and-billing`: a name and initials in v1, no photo).
  The design system's `Avatar` with `SIGNED_IN.initials`, the name (or "Add your name" while it is ""), and "Signed
  in with Google" or Apple under it. The initials come from the core (V2-523), by the rule every other avatar's come
  by, so neither app works them out. A tap opens a sheet (iOS) or a dialog (Android) with one "Name" field, Cancel and
  Save; Save calls `SetName` once, and OK closes it while the header redraws from the stream; REFUSED and UNREACHABLE
  keep it open with "Couldn't save your name.". Save's bound is the one first run's About You reads, never a number
  in an app. This is where About You's "Set it later in Settings" leads.
- **Chat apps.** One row per `SyncStatusRow`: the network's name as the title, the account's name under it, and a
  state word only when the account is not working: `UNLINKED` reads "Needs attention" (v1's), and `CONNECTING`,
  `RECONNECTING` and `WAITING_FOR_NETWORK` read "Connecting…" (new, for the steward and the art director). Two
  accounts on one network are told apart by the account name (CN-6). A tap asks "Unlink WhatsApp?" with v1's line
  (`settings-text.ts`, `unlinkMessage`), which is true under either answer to `linking`'s erase-scope Owner line, so
  it waits on neither. `Unlink` answers `UnlinkOutcome` (`linking`'s V2-175): `UNLINKED_HERE_ONLY` shows `linking`'s
  line, meanwhile "Remove this phone from WhatsApp's Linked devices too." (`linking` words it finally once its
  erase-scope line is answered); `UNLINKED` shows nothing, and the row leaves through
  the stream. The footer counts the rows (v1's `linkedCaption`). "Link a chat app" pushes `linking`'s first screen
  (V3-03 on iOS). An account the server refused a push endpoint at the phone's cap of 8 reads "Notifications off:
  too many accounts on this phone" as its second line, under any state word, which takes precedence; `notifications`
  draws it (V2-501, V2-502) from V2-500's field on `SyncStatusRow`.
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
  - The footer states how long the phone keeps media: "Photos and media stay on this phone for 30 days, then load
    again when you open them.", its number the period in days `ObserveMediaCache` carries once `media-and-chat-info`'s
    V2-488 adds it, through each platform's plural. The period is that feature's open Owner line (30 days meanwhile),
    so no app writes a number, and slices 9 and 10 need V2-488.
  - Media auto-download, WhatsApp on iOS's "Media auto-download" (the owner's 2026-12-07 ruling (3) in
    `media-and-chat-info`, which I agree with): four rows, Photos, Audio, Videos and Documents, each showing its choice
    (Never, Wi-Fi, or Wi-Fi and cellular), a tap opening the platform's picker of the three, over
    `ObserveMediaDownloads` and `SetMediaDownload`. They go under the size and Clear, in Storage, as ID-6 lists them.
    Slice 15, not carded: `media-and-chat-info`'s slice 43 serves the calls and waits on its Chief architect line.
- **Privacy.** "No passcode on this phone" with v1's line under it, only while the phone has none (the owner's
  2026-12-07 ruling), first in Privacy, above `account-erasure`'s Delete account. The read is the app's own, as the
  notification permission is: iOS's `LAContext.canEvaluatePolicy(.deviceOwnerAuthentication)` failing with
  `passcodeNotSet` (any other answer reads as protected, so the row never shows on a guess), Android's
  `KeyguardManager.isDeviceSecure`. It lives in `ios/Packages/Platform` and `android/app`, reaches the screen as an
  injected value, and is read on appear and on each return to the foreground. Not tappable: iOS has no link to its
  passcode page.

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
  - Still open (2026-12-09). Nothing else waits on it: the header (slice 11) is carded without it, and Sign out stays
    uncut.
- Owner: does Settings warn when the phone has no passcode? v1 did ("No passcode on this phone", in its Privacy
  group), RFC §5.5's host family names "device security", and C102 rests data at rest on the OS's protection, which a
  phone with no passcode does not give. No product row asks for it.
  - (a) Keep v1's notice: one host call and one row. (b) Drop it: ID-6 as written. Undo: one row either way.
  - I recommend (a). Meanwhile nothing is drawn, and no slice is cut.
  - Ruled (owner, 2026-12-07): (a), keep v1's "No passcode on this phone" row in Settings.
  - Taken (2026-12-09): slices 13 (iOS, V2-521) and 14 (Android, V2-522), one read and one row each, v1's words
    (Design, Privacy).
  - Decided: the "host call" is the app's own read in `Platform` and `android/app`, not a core `PlatformHostService`
    method. Only this row reads it, the core decides nothing on it, and the notification permission already set the
    shape (`first-run`: the core never learns it); a host method would be a core round trip that asks the app what
    the app knows. For the chief architect, as information: RFC §5.5's host family lists "device security" among its
    examples, and no core call is built for it. Undo: the read moves behind a host method if the core ever needs it.
- Owner: may the device list show an Android phone twice after a reinstall? It opens only if `sign-in`'s V2-220 finds
  Block Store does not keep a value across a reinstall. (The chief architect rejected a server-held device id and sent this
  to your digest; it is the same question as `sign-in`'s line, and one answer serves both. Option (b) is new.)
  `SignIn` adds a device each time, and Android's store goes with the app, so the old row stays until revoked. (a)
  List it, revocable, as built; (b) hide rows that have never registered a push token. I recommend (a): it is true,
  and Revoke removes it. Undo: one filter in `core/device`. Meanwhile (a), which slices 1, 3 and 4 build; nothing
  waits on this line.
  Ruled (owner, 2026-12-07): (a), list it, revocable, as built.
  Taken: slices 1, 3 and 4 (V2-364, V2-366, V2-367) build it as written; no filter is added.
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
    - Carded (2026-12-09): slice 11 is V2-523 (the initials, below), V2-524 (iOS) and V2-525 (Android), after V2-444.
  - The photo: ruled (owner, 2026-12-07, `spaces-and-billing`'s line, which I agree with): a name and initials in v1,
    the photo after v1 (ID-4). The header draws the design system's `Avatar` with initials and never waits on a photo.
  - Answered by `sign-in`: `ObserveSession`'s signed-in state names its provider (V2-218, V2-222).
  - Decided: "Signed in with Google" comes with the header (slice 11), never alone. Alone, it names a provider but not
    which Google account, so it tells the person nothing they can act on.
- **The header's initials had no source, and an app may not make them.** Every avatar's initials come from the core
  (`InboxRow.initials`, `ChatRow.initials`, by `core/store/initials.go`), and the Avatar's doc says so; V2-444 gives
  `SIGNED_IN` the name alone, and V2-443's line "the apps draw initials ... by their own rule" would put the rule in
  Swift and Kotlin twice.
  - Decided: slice 11's first ticket, V2-523 (core engineer), adds `SessionState.SignedIn.initials`, made by the
    store's one rule. It is the one change this feature makes to `sign-in`'s call (the "What no slice changes" line
    names it).
  - For `sign-in`'s owner (ftue-growth-specialist): V2-523 adds that field to your `SIGNED_IN` after V2-444; object
    here before it starts, or fold it into V2-444 and tell me, and I drop V2-523. For `spaces-and-billing`'s owner
    (the same): a Space member's initials (V2-452) want the same rule, so the core, not the app, should give them
    beside `SpaceMember.name`.
- **`notifications`' phone-unseen notice (V2-499) opens Chats "until `settings-and-devices` adds a route to Settings'
  Chat apps".** For `notifications`' owner (me): no such route is needed. `Settings` (`/settings`, V2-366) opens the
  page with Chat apps second, just under the profile, where the account's row shows on opening, so the notice's
  route becomes `Route.settings` once V2-366 lands; V2-499 can name it then. A route to a section would be a second
  way into one page.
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
  - Done: V2-414 and V2-415 (Delete account) and V2-453 and V2-458 (Spaces) are in V4-05's needs. The passcode row
    (slices 13, 14) goes above Delete account in Privacy, whichever lands first.
- **From `media-and-chat-info` (2026-12-08): Storage states how long the phone keeps media** (its "Media the phone
  keeps expires", slice 46, V2-488). Taken: slices 9 and 10 (V2-370, V2-372) draw the period under the size and
  Clear, in my words (Design, Storage), from `ObserveMediaCache`'s period, so V2-370 now needs V2-488. The period is
  that feature's open Owner line (30 days meanwhile); no app writes the number.
- **From `media-and-chat-info`: Storage gains WhatsApp's "Media auto-download" rows** (the owner's 2026-12-07 ruling
  (3) there). Agreed and designed (Design, Storage); slice 15, not carded: it needs that feature's slice 43, which
  waits on its Chief architect line ((a) `unmetered`, (b) the settings' table and calls). I card it, iOS then
  Android, at the session after slice 43 has a ticket.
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
slice names (slice 11's V2-523 adds `initials` to `sign-in`'s `SIGNED_IN`); the frozen v1 under `packages/`, whose
words are copied, never imported.

No slice runs on Opus or carries `risk: high`. Slice 1 is the nearest: it calls the server with the session token and
signs another phone out. But it reads the token only through `core/sync`'s existing per-call interceptor, adds no
secret, log, erase or sensitive type, and the server's `Revoke` already decides whose device it is (V2-12). Slice 11's
V2-523 adds a field derived from a name already in `SIGNED_IN`, kept out of logs as the name is; slices 13 and 14 read
whether a passcode is set, never a key.

Build order, as carded: 1 (V2-363, V2-364), 2 (V2-365), 3 and 4 (V2-366), 5 and 6 (V2-368), 9 and 10 (V2-370), 7
and 8 (V2-373), 13 and 14 (V2-521), 11 (V2-523, V2-524), 12 (V4-05). Each screen's iOS and Android slices are one
ticket that one session builds on both apps (owner, 2026-12-09). Not carded: 11's Sign out and 15, for the reasons
under each. The numbers are names other files cite, so they never change.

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
3. **The Settings page, its entry from Chats, and Devices, on both apps.** **V2-366**, ios-engineer, Sonnet. Needs
   V2-364, `app-lifecycle`'s V3-01 (the core started, `ios/Packages/Platform`, the `NavigationStack`) and V2-197,
   `sign-in`'s V3-02 (a session on the Simulator, through V2-222 and V2-223) and V2-225, and `chat-list`'s V3-04
   (both apps), which rebuilds `ChatsScreen` as the list reference and leaves the avatar's slot to this slice, so the two
   never edit one toolbar in an unknown order.
   - Commit 1, schema: `schema/routes/v1/routes.proto` gains `Settings` (`/settings`), at the next free number.
     `mise run gen`.
   - iOS files:
     - `ios/Packages/Features/Package.swift`: `Settings` joins `areas`;
     - `ios/Packages/Features/Settings/SettingsScreen.swift`: a `Form` under the large title "Settings", sections in
       Design's order, only Devices drawn; hidden with `NO_SERVER`;
     - `SettingsModel.swift`: `@Observable`; `ObserveSession` for `NO_SERVER`; `ListDevices` in `.task` and after
       each Revoke;
     - `DevicesSection.swift`: rows, placeholder, `UNREACHABLE` row with Try Again, the Revoke confirmation;
     - `ios/Packages/Features/Chats/ChatsScreen.swift`: the leading toolbar button, `person.crop.circle`, labelled
       "Settings", pushing `.settings`;
     - the app's route switch (where `app-lifecycle` put it): `.settings` draws `SettingsScreen`.
   - Android: `android/feature/settings` (new module: `SettingsScreen.kt`, `SettingsViewModel.kt` with `StateFlow`,
     `DevicesSection.kt`), `android/settings.gradle.kts`, `android/feature/chats`' top bar (the avatar button), and
     the app's navigation for `Route.Settings`. Material 3 Expressive list items; the confirmation an `AlertDialog`;
     the same sections, states and words as iOS (R-12).
   - Done: screen previews and snapshots of loading, three devices, `UNREACHABLE`, and the confirmation, light, dark
     and largest text, and Roborazzi boards of the same; Swift Testing and a Robolectric test over the generated fake
     that a Revoke lists again; on the Simulator and on the emulator against `dev:server`, two dev sign-ins list two
     devices and one revokes the other. `mise run check` and `check:android`, the art director's pass.
   - Must not change: Chats' list, the `NavigationStack`'s path type, anything in `Platform`'s adaptor, the
     manifest's backup rules, or the Android adaptor's ordering.
4. **Merged into slice 3** (V2-367, dropped 2026-12-09): one session builds both apps.
5. **Chat apps, on both apps** (CN-6). **V2-368**, ios-engineer, Sonnet. Needs V2-366 and `linking`'s V2-177
   (`ObserveSyncStatus`), V2-175 (`UnlinkOutcome`, after V2-110's unlink), V3-03 (iOS link screens) and V2-399
   (Android link screens, its slice 12), with `app-lifecycle`'s V2-196 so a link on the Simulator survives the trip to
   WhatsApp. Not `linking`'s slice 10 (What is wrong).
   - iOS files: `ios/Packages/Features/Settings/ChatAppsSection.swift`; `SettingsModel.swift` subscribes to
     `ObserveSyncStatus` and calls `Unlink`; the page draws the section first, with or without a server.
   - Android: `android/feature/settings`' `ChatAppsSection.kt`, new; `SettingsViewModel.kt` collects
     `ObserveSyncStatus` and calls `Unlink`; the page draws the section first, with or without a server; the same
     words and states as iOS (R-12).
   - "Link a chat app" opens `linking`'s first screen (V3-03's route on iOS, V2-399's on Android); if it left none,
     the slice stops and says so here.
   - Done: snapshots and Roborazzi boards of no app, one, two accounts on one network, and "Needs attention"; a Swift
     and a Robolectric test that Unlink removes the row through the fake's stream and that `UNLINKED_HERE_ONLY` shows
     `linking`'s line; on the Simulator, the test number, linked by V3-03's screens, unlinks and
     `telephone-wa-primary`'s Linked devices drops it; on `telephone-wa-primary`, the test number, linked through
     V2-399's screens, unlinks and WhatsApp's Linked devices drops it. `mise run check` and `check:android`, the art
     director's pass.
   - Must not change: `linking`'s calls, screens or copy; this slice only draws them.
6. **Merged into slice 5** (V2-402, dropped 2026-12-09): one session builds both apps.
7. **Notifications and Muted chats, on both apps** (NO-2, ID-6). **V2-373**, ios-engineer, Sonnet. Needs V2-365 and
   V2-366, `notifications`' V2-329 (the calls), V2-337 (served) and V2-340 (iOS's permission check), and `chat-list`'s
   V2-243 (`SetMuted` served).
   - Commit 1, schema: `routes.proto` gains `MutedChats` (`/settings/muted`), at the next free number. `mise run gen`.
   - iOS files:
     - `ios/Packages/Features/Settings/NotificationsSection.swift`: the three rows; V2-340's permission check, read on
       appear and on each return to `.active`, injected from the app;
     - `MutedChatsScreen.swift` and `MutedChatsModel.swift`: `ObserveInbox(MUTED)` with one page's `limit`, drawn
       with `ChatListRow`, an Unmute swipe action sending `SetMuted` off;
     - the app's route switch: `.mutedChats`.
   - Android: the permission check (`NotificationManagerCompat.areNotificationsEnabled`, `POST_NOTIFICATIONS`, and
     `Settings.ACTION_APP_NOTIFICATION_SETTINGS`) goes in `android/app` beside the adaptor, shared with `first-run`'s
     Get a Nudge and `notifications`' slice 14; this slice builds it if neither has. `NotificationsSection.kt`,
     `MutedChatsScreen.kt` and `MutedChatsViewModel.kt` in `android/feature/settings`, and the app's navigation for
     `Route.MutedChats`; the same rows and words as iOS (R-12).
   - Done: snapshots and Roborazzi boards of each permission state, previews on and off, and Muted chats with three
     rows; a Swift and a Robolectric test that the switch sends `SetPreviews(false)` and redraws from the stream; on
     the Simulator and the emulator, the switch survives a kill. `mise run check` and `check:android`, the art
     director's pass. The mute round trip with the primary needs a linked number, so it is slice 12's on both apps, as
     are Storage's opened photos (slices 9 and 10).
   - Must not change: the notify pass or what a notification shows; this slice only flips the setting.
8. **Merged into slice 7** (V2-375, dropped 2026-12-09): one session builds both apps.
9. **Storage, on both apps** (CH-9). **V2-370**, ios-engineer, Sonnet. Needs V2-366 and `media-and-chat-info`'s
   V2-304 and V2-488 (the period).
   - iOS files: `ios/Packages/Features/Settings/StorageSection.swift`; the model subscribes to `ObserveMediaCache` and
     calls `ClearMediaCache`. The size goes through `ByteCountFormatter` (`.file`); the footer's period is
     `ObserveMediaCache`'s, through the strings catalog's plural (Design, Storage).
   - Android: `StorageSection.kt` in `android/feature/settings`; `Formatter.formatShortFileSize`, and the period
     through a `plurals` resource.
   - Done: snapshots and Roborazzi boards of zero, 240 MB, a failed clear, and the footer at 30 days and 1 day; a
     Swift and a Robolectric test that Clear calls the core once while a clear runs. `mise run check` and
     `check:android`, the art director's pass.
   - Must not change: what the cache keeps or for how long; that is `media-and-chat-info`'s.
10. **Merged into slice 9** (V2-372, dropped 2026-12-09): one session builds both apps.
11. **Profile: the name, its initials and "Signed in with Google"; and Sign out.**
    - The profile is two tickets, after `sign-in`'s V2-444 (which needs `spaces-and-billing`'s V2-443):
      - **V2-523**, core-engineer with the contracts engineer, Sonnet: `SessionState.SignedIn.initials`, from the
        store's one rule (What is wrong, "The header's initials had no source"). Done by `core/flows/signin` tests:
        "Aisyah Rahman" carries "AR", a name set on another phone shows with its initials, no name and a name of no
        letter carry "". Must not change V2-444's answers or the initials rule.
      - **V2-524**, ios-engineer, Sonnet, on both apps. Needs V2-366 and V2-523. `ProfileSection.swift` and
        `NameSheet.swift`; Profile drawn first, hidden with `NO_SERVER`; the sheet's Save over `SetName` (Design,
        Profile). Android: the same in `android/feature/settings` (`ProfileSection.kt`, `NameDialog.kt`, an
        `AlertDialog`). Done: snapshots and Roborazzi boards of a name, no name, a name of no letter, and the editor
        empty, filled and failed; Swift Testing and Robolectric that Save calls `SetName` once and each answer's
        state; the Simulator and the emulator against `dev:server`, a name set surviving a kill. Must not change: the
        core, other rows, `Avatar`. V2-525, its Android twin, was merged into it (dropped 2026-12-09).
    - Sign out: not cut. It waits on its Owner line (What is wrong) and, if ruled in, on the ticket that erases the
      phone when a different account signs in. I cut it, one ticket for both apps, at the session after both, needing
      that ticket. The core's `SignOut` is built, so it is app work and no core work.
12. **The Outcome's evidence.** **V4-05**, rewritten; gate G5, sprint 4; status blocked. ios-engineer with the
    device-lab engineer, the android-engineer and the art director. Needs every carded app slice (V2-366, V2-368,
    V2-370, V2-373, V2-521, V2-524), the Spaces and Delete account rows (V2-453, V2-414), V3-03 (the iOS link), V2-307
    (photos drawn) and V4-07 (Android notifications). It is blocked until `sign-in`'s slice 11 (Google on staging),
    Attach (`media-and-chat-info`'s slices 11 and 12) and slice 15 here are carded and among its needs, and
    `sign-in`'s Owner line on which Google
    account is answered; I set it to todo then. Run each Outcome line on both platforms with the real account,
    including the round trips the app slices could not prove without a linked number, record it, get the art
    director's pass, and close the feature on it.
13. **No passcode on this phone, on both apps** (ID-6, the owner's 2026-12-07 ruling). **V2-521**, ios-engineer,
    Sonnet. Needs V2-366.
    - iOS files: the device-security read in `ios/Packages/Platform`, injected; `ios/Packages/Features/Settings/
      PrivacySection.swift`, new; `SettingsModel.swift` reads it on appear and on each return to `.active`;
      `SettingsScreen.swift` places Privacy after Storage, with or without a server, the row above V2-414's Delete
      account if that has landed (Design, Privacy).
    - Android: `KeyguardManager.isDeviceSecure` in `android/app`, injected into `PrivacySection.kt`, read on each
      `ON_RESUME`, placed as on iOS.
    - Done: snapshots and Roborazzi boards with and without the row, light, dark and the largest text; Swift Testing
      and Robolectric that the row follows an injected read and a return to the foreground reads again; the commit
      body records what the Simulator's read answers, and on a test emulator a PIN set by `adb -s <serial> shell
      locksettings set-pin` removing the row. `mise run check`, the art director's pass.
    - Must not change: the core or its API (no host method, no schema), other rows, `Platform`'s adaptor.
14. **Merged into slice 13** (V2-522, dropped 2026-12-09): one session builds both apps.
15. **Storage: Media auto-download** (CH-9, ID-6; `media-and-chat-info`'s ruling (3)). Not cut. Four rows (Design,
    Storage) over `ObserveMediaDownloads` and `SetMediaDownload`, which `media-and-chat-info`'s slice 43 serves; that
    slice waits on its Chief architect line. I cut it, one ticket for both apps, at the session after slice 43 has a
    ticket, needing it, and add it to V4-05's needs.
