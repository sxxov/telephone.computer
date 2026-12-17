---
id: chat-list
kind: feature
owner: chat-ux-engineer
status: building
---
## Outcome

"I open the app and my chats are there, in the same order WhatsApp shows them: my pinned chats on top, my archived
chats tucked away, and the same names, last messages, times and unread counts. When a message comes in, its chat moves
to the top with its count. When I send one, my chat moves to the top too. When I pin, archive, mute or mark a chat
unread here, WhatsApp shows the same change, and the other way round. I start a new chat from the button at the top
right." (CH-1, CH-2, CH-13, CH-14; C150, C156.)

**Proof.** Record on the owner's iPhone build (V1-23) and on an Android device. Link each to the test number (D8), with
WhatsApp on the Android emulator beside it. The screen recordings must show:
1. **A cold open.** The first frame after the launch surface is the complete list, with no placeholder and nothing
   moving after it. Row for row, it matches WhatsApp's list:
   - the order, the pinned chats first and in WhatsApp's pin order;
   - no archived chat in the list, and the Archived row with the count WhatsApp shows;
   - each title as CH-2 names it (saved name, "~" and the person's own name, a business's name);
   - each avatar's picture and network badge (CH-1, NF-5);
   - each preview's text or media word, sender and ticks;
   - each time and each unread count, muted counts in grey.
2. **A message from the other phone** into a chat lower in the list.
   - With the list at its top, the chat moves to the top with its new count within 2 s, through the list's own move
     animation.
   - Scrolled halfway down, the list behaves as WhatsApp's does in the same case (slice 22 records it), and nothing
     else visible moves.
3. **A text sent here.** Back on the list, its chat is at the top with the text, my ticks, and no unread count.
4. **Each list action, both ways:**
   - pin and unpin; archive and unarchive; mute for 8 hours and unmute; mark unread and clear it;
   - each one done here shows on WhatsApp within 5 s;
   - each one done on WhatsApp shows here within 5 s.
5. **The chat read on WhatsApp:** its count here goes to zero.
6. **A timed mute ending** with the list open: the mute glyph and the grey count go with no new message.
7. **A new chat.** Compose at the top right, then a contact I have never messaged, then their chat opens. After one
   message the chat sits at the top of both lists.

Two accounts merged in one list are proved by a flow test over the harness's second account (V2-120), since a second
real account is the owner's. If the owner links one, the same recording is added.

The jank harness's list case is within budget on both platforms (slice 19).

Done means:
- the art director passed the recordings;
- the chat parity checklist rows CH-1, CH-2 (list), CH-13 (list) and CH-14 link to them.

**Blocked today by:**
- V1-23, no install on the owner's iPhone;
- `linking`, no real account in v3;
- `app-lifecycle` slices 1 and 4 (V3-01, V2-197), no app gives a screen the core;
- `sending` slices 12 and 16 (V2-187, V2-193), no command outbox and no `MarkRead`, so no list action and no read here;
- `conversation` slice 6 (V3-05), nothing for a row's tap to open;
- `media-and-chat-info` slices 4 and 5 (V2-300 `FetchMedia`, V2-303 avatar paths), so no picture or badge.

## Design

How it works today, layer by layer.

**Core: the read (built).** The read lives in `core/inbox/inbox.go`, `core/store/inbox.go` and
`core/store/queries.sql#ListInbox`, with the schema in `schema/core/v1/inbox.proto`.
- `ObserveInbox(filter)` streams up to `inboxLimit` (1000) chats of every account through `store.Observe`. It sends a
  complete snapshot, then keyed diffs. The core owns the size today, as proposal 0015 decided: the request has no
  paging, and a chat past 1000 is not listed. The chief architect reversed that on 2026-12-04, and slice 16 moves the
  size into the request.
- **Order:** pinned chats by `pinned_rank`, then `sort_ts` descending, then `id`. Space chats (WhatsApp communities)
  are never listed.
- **Filters:** `ALL` (unarchived), `UNREAD`, `GROUPS` and `ARCHIVED`. Only `ALL` has a caller in an app: iOS's
  `InboxModel`.
- **What a row carries** (`buildInboxRow`):
  - key, title, initials, avatar (a media reference) and account key;
  - `network_name`, from the running connector's `DisplayName`;
  - kind, and the preview (one `MessageSummary`, shared with the quote, plus the status);
  - `last_activity_at` (absent for a chat with no activity);
  - unread, `marked_unread`, pinned, archived and muted.
- **Muting by the clock:** `muted` is worked out by the core. The read returns the instant the next timed mute ends,
  and `Observe` wakes then with no write (proposal 0015, point 3).
- **Re-reading:** `store.Observe` re-reads the whole list after every commit to core.sqlite, from any chat. Commits
  that land during a read are taken together, and a re-read that finds no change sends nothing.
  `BenchmarkInboxOfManyChats` reads 1000 chats in 3.4 ms on a Mac. Nobody has measured what the re-reads cost during
  another chat's full sync. Slice 19 measures it, by the chief architect's ruling.
- **Tests:** `core/store/inbox_test.go` (order and each filter, each cell field, a bad media part, a timed mute, a
  new message to the top) and `core/inbox/inbox_test.go` (network names).

**Core: who writes the list's state** (`core/bridge`).
- **Tags:** `intent.TagRoom` turns bridgev2's one tag into state.
  - `PinnedTag` (`event.RoomTagFavourite`) runs `PinChat`: rank = the account's lowest rank − 1, so the newest pin is
    on top.
  - `ArchiveTag` (`event.RoomTagLowPriority`) runs `ArchiveChat`, which unpins.
  - Anything else runs `UntagChat`.
- **Mutes:** `MuteRoom` writes `muted_until`.
- **Marked unread:** `MarkUnread` writes `marked_unread` (the user's own only).
- **Arrivals** (`write.go#arrivalWrite.updateChat`) add `CountUnreadAfter` to `unread` and move `sort_ts` to the
  newest part. A part the user sent from another device reads the chat up to it.
- **Reads:** a read on any device sets `unread` to what is left and clears the mark (`ReadChat`).
- **Proof that pins and archives hold:** the replay of 7d5a03e72 shows they come from WhatsApp's app state, which
  mautrix-whatsapp applies after the history sync.

**Core: commands (declared, unserved).** These all fail with `errors.ErrUnsupported` through
`UnimplementedInboxService`:
- `SetPinned`, which carries a `TOO_MANY` refusal;
- `SetArchived`;
- `SetMuted`, whose `MuteDuration` enum lists WhatsApp's own options;
- `SetMarkedUnread`.

**Core: the contact picker.**
- `ContactService.ObserveContacts` is built: it lists contacts through bridgev2's provisioning (`core/contact`,
  `core/store/contacts.go`).
- `StartChat` is unserved.
- No app can tell which account may start a chat. `SyncStatusRow` names accounts and their connection, nothing more,
  and `ObserveSyncStatus` is unserved until `linking`'s V2-177.

**Routes** (`schema/routes/v1/routes.proto`): only `Chats` and `Conversation(chat_key)`. There is no picker route and
no archived route.

**Server.** Nothing. The list never leaves the phone. Spaces and their chat assignments are the server's
(`spaces-and-billing`). The phone holds the server's `GetState` whole in `server_state` (`store.ReadHeldState`). Its
`Space` messages carry the caller's assigned `chats` and `select_all` (`schema/api/v1/space.proto`), and `store.Funded`
reads the server's `funded` from it. Nothing on the phone reads the assignments yet. Slice 23 adds the one reader.

**iOS.**
- `ChatsScreen` (`ios/Packages/Features/Chats`) is the large title "Chats" over `InboxList`, the list reference module
  (V3-04). `InboxList` has an `@Observable InboxModel` over `observeInbox(.all)` with one page's `limit`
  (`count.inboxPage`), and draws a plain `List` of `ChatListRow`s inside `NavigationLink(value:)`s to
  `Route.conversation`, with the failure at the list's head (below) and the empty offer to link. `InboxModel` has its
  own file. Each row's time is `formatLastActivity` (`DesignSystem/Lists`, which shares `formatDay`'s day count) from
  a `now` the list sets again on `.NSCalendarDayChanged`, in `personCalendar`. Rows move by the design system's
  `moveRows`. A move while scrolled does not yet behave as 22 (e) recorded: the system list keeps the rows in view
  (see What is wrong; V2-572). Previews (`ChatsScreen.*`) over `FakeCoreAPI` pin `Date.sampleNow`; `InboxModelTests`
  (`ChatsTests`) shows the request and a move.
- `ChatListRow` and `UnreadBadge` in `ios/Packages/DesignSystem/.../Lists` draw the WhatsApp row (CH-1):
  - the avatar from initials, or an image the screen passes;
  - title and time, and a preview over two lines;
  - one's own ticks, then the mute and pin glyphs and the count, or the dot of `marked_unread`;
  - the stacked layout at accessibility sizes, and a skeleton row.
  - Its board covers unread, muted, pinned, marked unread, sending, failed, media, deleted, RTL and the quiet chat.
  - Nothing draws the network badge.

**Android.**
- `ChatsScreen` (`android/feature/chats`) is the list reference module (V3-04): a `LargeTopAppBar` "Chats" that
  collapses as the list scrolls, over one `LazyColumn` on `surfaceContainerLowest` with `radius.sheet` top corners
  (CH-14), of `ChatListRow`s keyed by chat with `animateItem`. `ChatsViewModel` holds a `StateFlow` over
  `observeInbox(ALL)` with one page's `limit`. Each row's time is `formatLastActivity` (`FormatLastActivity.kt`, which
  shares `FormatDay.kt`'s day count) from `rememberNow` (`Now.kt`), which reads its clock again on the date, time and
  zone broadcasts. The list's one scroll
  writer asks for its first visible index and offset again whenever the rows change (`requestScrollToItem`), since a
  keyed list would otherwise keep the first visible row and hide a move to the top: 22 (e). It leaves a fling alone.
  The failure heads the list as its first item, so the writer asks again when it comes. `ChatsScreenTest` shows both
  moves and both failure cases; previews (`ChatsScreen*Preview`) pin `sampleNow`, the zone and the locale.
- `ChatListRow.kt` in `android/designsystem` matches iOS's row, with the same gap.

**A failure never shares pixels with a row (the art director, 2026-12-17).** This replaces slice 5's "keep the
stopped updating overlay", which drew the failure centred over the rows the stream had given.
- With rows, "Chats stopped updating" is the platform's one callout (R-10), in the warning tone, with the warning
  triangle on both apps, as its own full-width line at the head of the list, above the rows, which stay legible. It
  scrolls with them. The list is already the raised surface, so the callout is set in on the inset fill
  (`Callout(on: .raised)`, `CalloutHost.Raised`), as R-1 gives a raised group; the undo is a change to the list's
  surface instead.
- With no row, the failure stays centred, in the same room as the empty state: the container under the large bar.
- Previews `ChatsScreen.FailedWithRows` and `ChatsScreenFailedWithRowsPreview` show it. It is the rule V2-569 applies
  to the conversation's failure.

**The design this file commits to.**
- **The core decides everything a row shows** (order, counts, muted, the preview's kind). The apps format only `time`,
  through a day-and-time formatter in the device's zone, re-formatted at midnight, and word a preview's kind.
- **The list is one subscription per screen,** `ObserveInbox` for the list, the archive or a Space, in a view model, in
  the shape of `InboxModel`. Moves and inserts animate through the list's own item animation. The view model holds no
  copy beyond the rows it applies. It grows the request's `limit` by `count.inboxPage` as its end comes near (slice
  16).
- **List actions are core commands with closed outcomes.**
  - The core writes the chat's state at once and queues a command through `sending`'s door (its slice 12).
  - The command goes as bridgev2's own Matrix account data: `event.AccountDataRoomTags`,
    `event.AccountDataBeeperMute` and `event.AccountDataMarkedUnread`. bridgev2 hands these to `HandleRoomTag`,
    `HandleMute` and `HandleMarkedUnread` (`bridgev2/portal.go:934-938`).
  - Which actions an account allows comes from its connector, as `AccountCapabilities` on `SyncStatusRow`. It never
    comes from a network name.
- **The Archived row and the Space pills are data, not rows in the list.** A second observed query,
  `ObserveInboxCounts`, carries one row for the archive (slice 4) and, from slice 18, one per Space. The list itself
  never holds a synthetic row. A Space's row also says whether it needs an upgrade (SP-8's liminal Space) and whether
  the caller owns it (slice 33): its view then shows `spaces-and-billing`'s `UpgradeBanner` as the list's header,
  never under All or in the archive (G2).
- **A request names a screen's view, never a free filter** (SP-1, C46). The views are:
  - the list (`ALL`);
  - the archive (`ARCHIVED`);
  - `settings-and-devices`' muted chats (`MUTED`, its slice 2, which is a settings page and not a pill);
  - a Space's list, as the list with a Space key (slice 18).

  WhatsApp's chips (Unread, Groups) go.
- **Spaces come from one reader of the held `GetState`** (slice 23, the chief architect's ruling). It answers which
  Spaces hold a chat, as a list of (key, name), since a chat may be in several Spaces (SP-2), and which chats a Space
  holds. It serves the inbox's Space view, the pills' counts, `history-ring`'s `ChatRow` and `suggestions`'
  `space_name`. There is no table and no feed.
- **Pictures come from the core's media cache** (`media-and-chat-info`, by the ruling).
  - A chat's avatar arrives on the row as `avatar_path`, which the core fills once it has fetched the file
    (`media-and-chat-info` slice 5, V2-303), so the list calls nothing for it. The app scales the file with the
    platform's decoder, so the core decodes no image.
  - The network's logo is embedded in its package on `bridge.Network`, beside `AppURL`, and `FetchMedia` serves it
    under a reference of its own on `InboxRow` (slice 26), the one picture the list fetches. No app bundles a logo.
- **Calls and group events are a chat's newest item, as WhatsApp shows them.** `whatsapp-fidelity`'s V2-254 gives
  `MessageSummary` the row's kind. The apps word the kind, and the core decides whether the item is the preview and
  moves the chat (slice 27, after the steward's check 29 (j)).

**Boundaries.**
- `sending` (mautrix engineer) owns:
  - the door and the command outbox, which the list's four commands go through;
  - `MarkRead`.

  Slice 1 adds one rule to `SendViaOutbox`'s write transaction.
- `conversation` (also mine) is what a row's tap opens. Its draft (its slice 3) feeds the row's preview.
- `app-lifecycle` owns the app shell, the core's start and the navigation stack. This feature adds its route cases to
  the one route switch.
- `spaces-and-billing` owns which chats are in which Space, and where a Space is created. This feature draws the pills
  and the Space view. The pill bar's "+" (slice 32) pushes its `Route.NewSpace` (its slice 8, V2-447), whose screens
  are its slices 13 (V2-451) and 19 (V2-456); slice 32 is carded on those ids. A Space starts free (owner,
  2026-12-08), so New Space ends on a Space that has its pill once the core holds the new state (`store.NewSpaces`
  counts every Space `GetState` lists, with no plan filter), and Chats needs nothing from the purchase.
  Hand-off to its owner, answering its line "the Space pills can be cut on `ObserveSpaces`" (V2-448): they need not
  be, and your slice 9's note can say so. `ObserveInbox`'s
  `InboxCount` already carries each Space's key, name and unread chats (V2-265), so the pills read one stream and
  need nothing of V2-448. What the upgrade banner needs of a Space (unpaid, and whether the caller owns it) joins
  that row too (slice 33), so the pills still read one stream; a pill that ever needs a Space's colour reads
  `ObserveSpaces` then.
  Hand-off to its owner: with no server (`NO_SERVER`) the bar draws no "+", as Settings draws no Spaces row, since
  New Space cannot create anything; your "always shows All, each Space, then '+'" reads with a server.
  Taken (2026-12-11), its hand-off of 2026-12-10: a liminal Space's view of its chats (its pill) shows `UpgradeBanner`
  (V2-540) at the top, Upgrade to the Space's owner alone, pushing `SpacePlan(space_id)` (G2). Slice 33 (V2-546),
  which also needs V2-451, since the Plan screen is each app's `SpacePlan` destination and no control is drawn
  before its screen exists. Whether a Space is liminal is its held `SpaceUsage.state` unpaid (V2-440), read through
  slice 23's reader. With no server (`NO_SERVER`) no `GetState` is read, so the held state is absent (an empty state), the counts
  carry no Space, and there are no pills, no Space view and no banner; the apps add no `NO_SERVER` branch.
- `search` owns the search field under the title. It adds its slot to `ChatsScreen` in its own iOS and Android
  slices, and I review them. `settings-and-devices` owns the avatar button that opens Settings, and the muted view. A
  control is not drawn until its screen exists, so no control is dead.
- `whatsapp-fidelity` owns what WhatsApp sends about a chat's state, and the row's kind (V2-254). This feature owns how
  the list reads them.
- `media-and-chat-info` (also mine) owns `FetchMedia` and the cache, which avatars and the badge need.
- `history-ring` and `suggestions` read slice 23's reader. Neither reads the held state another way.

**WhatsApp's list, as checked** (V2-236, 2026-12-06). WhatsApp for Android 2.26.43.75 on `telephone-wa-primary`
(Android 16, the test number). iOS not checked: no iPhone was at hand, so every answer is Android's and each says where
an iOS slice must not assume it. Screenshots are in the main checkout's `docs/scratch/chat-list-whatsapp/`, cropped to
the row or the bar. They show the test number's own chat (the one with itself), except
`a-marked-unread-muted-trailing.png`, which is the trailing edge only (time, mute glyph, dot) of another chat, because
the self chat cannot be muted.
- **(a) Marked unread: answered (Android).** A solid green dot with no number, in the count's place; the time stays
  grey. Muted makes no difference to the dot: it stays green, and the mute glyph sits to its left. So slice 3's "grey
  when muted" has no Android precedent (see What is wrong). `a-marked-unread-unmuted-row.png`,
  `a-marked-unread-muted-trailing.png`.
- **(b) Ticks in a right-to-left row: answered (Android, Arabic).** The row mirrors: title and avatar on the right, the
  time and the dot on the left. The own-message ticks move to the leading edge of the second line, before the preview,
  and the glyph is not mirrored (the same slant as in the left-to-right row). `b-rtl-arabic-row-ticks.png`.
- **(c) A voice note at the largest text: answered (Android).**
  - The preview is a microphone glyph and the long form "Voice message (0:07)", after the ticks.
  - At Android's own largest size (font scale 2.0) the long form still fits on one line, and the title truncates first.
  - At 3.2, past what Settings offers, the preview truncates with an ellipsis ("Voice me…"). At no size does it
    switch to the short form "0:07".
  - The row never stacks: the title, time, ticks and preview stay on two lines at every size.
  - `c-voice-note-row-default-text.png`, `c-voice-note-row-largest-android-setting-2-0.png`,
    `c-voice-note-row-beyond-settings-3-2.png`.
- **(d) A chat with no message: answered for a group (Android).**
  - WhatsApp lets you create a group with no members, and its row has two lines, not one: a person-plus glyph and
    "Add members to start chatting" as the second line, with the creation time on the first. Clear chat changes nothing.
  - A one-to-one chat with no message has no row in WhatsApp at all, so the group is the only empty row there is.
  - The quiet row of slice 3 (22 (d)) therefore keeps a second line, unlike its empty one, if a chat of ours ever
    has no activity (a group with no messages is the case). Wording and glyph are WhatsApp's, so the core carries no
    such text: the apps would word a kind, as they do for the preview.
  - `d-new-group-no-message-row.png` (a group I made with no members and deleted afterwards).
- **(e) A move while scrolled: answered (Android, 2026-12-14).** The list was scrolled so groups 09 to 01 filled the
  screen and `zz-v2236-E` sat just below the fold; the owner's own account sent one message into E (H14). E moved to
  the top, off screen, and every visible row moved one row lower: 10 to 02 now fill the screen. WhatsApp keeps the
  first visible position, not the rows the person was looking at, so the visible content shifts; nothing else
  changes but the Chats tab's badge (1). `e-before-2026-12-14.png` and `e-after-2026-12-14.png`.
- **(f) The Archived row: partly answered (Android).**
  - One chat that was both marked unread and muted gave "Archived 1". Marked chats are counted, and a muted chat is
    counted. `f-archived-row-counts-one-marked-muted-chat.png`.
  - With nothing archived unread, the row stays and shows no number. `f-archived-row-nothing-unread.png`.
  - Archiving that chat took it out of the Chats tab's badge (2 to 1).
  - It counts chats (2026-12-14): the owner's own account (H14) sent two messages into the archived `zz-v2236-F`,
    with nothing else archived unread, and the row read "Archived 1". `f-archived-row-unit-2026-12-14.png`.
  - Also seen, for V2-273's (k): the archive screen carries the line "These chats stay archived when new messages are
    received. Tap to change", so a setting decides whether an arrival unarchives.
- **(g) Swipe and long-press: answered (Android).**
  - There are no row swipes. A swipe toward the left changes the tab (to Updates); a swipe toward the right does
    nothing.
  - A long press starts selection mode. Its top bar, in order: Back and the count, Pin, Delete, Mute (or Unmute), Archive,
    More. The self chat has no Mute.
  - More, in order: Add chat shortcut, View contact (a person's chat only), Mark as unread (Mark as read when marked),
    Select all, Lock chat, Add to Favorites, Add to list, Clear chat, Block (a person's chat only; Block was the last
    item seen).
  - Mute asks "Mute message notifications" with 8 hours (the default), 1 week and Always, then OK. That is
    `MuteDuration`'s list exactly.
  - Inside the archive, the same bar is Delete, Unarchive, More: no Pin and no Mute.
  - `g-longpress-selection-bar-self-chat.png`, `g-longpress-overflow-menu-self-chat.png`.
- **Slice 29's questions** (V2-273, 2026-12-06; WhatsApp for Android 2.26.43.75, the same build as above; iOS not
  checked, no iPhone at hand, so every answer below is Android's). The test number had no sender (D8), so a missed call,
  "someone added" and a message from another person into a chat could not be made; since the owner's ruling (H14, the
  Owner line below) the owner's own account is that sender, for (j) and (k). Where an own action stood in for an
  arrival, the line says so. Four member-less groups of my own stood in for a long list, and were deleted after.
  Screenshots are in the main checkout's `docs/scratch/chat-list-whatsapp/`, cropped to the test chats.
- **(h) Pins: answered (Android).**
  - **Order: the newest pin is on top.** I created A, B, C, D (D newest), then pinned B, then D, then A. The list read
    A, D, B, with C below. That is neither creation order (D, C, B, A), nor oldest pin first (B, D, A), nor activity.
    A message sent to B (the oldest pin) changed its time to 10:57 and left it last of the pins. The order held after a
    force-stop and reopen. Pinned chats stay above every unpinned one, whatever its time.
    `h-pin-order-newest-pin-first-after-send-to-oldest.png`.
  - This is `PinChat`'s rule ("lowest rank − 1, so the newest pin is on top"), as the design has it. Slice 9's test
    for 3 pins in another order should expect newest pin first. Observed once with three pins; the same phone made all
    of them, so it does not show what a pin made on another device does (see What is wrong).
  - **The limit is 3, and the refusal is a bottom sheet, not a toast.** A fourth pin (made from the selection bar's Pin)
    pins nothing and opens a sheet with a pin illustration, the title "You can only pin 3 chats", the line "Pin extra
    chats, customize your lists and more when you subscribe to WhatsApp Plus.", the green button "Explore WhatsApp
    Plus", the grey button "Add to list instead", and a close X at the top right. The chat stays selected behind the
    sheet. `h-fourth-pin-refusal-sheet.png`.
  - The limit is for this free account; the sheet says a subscription raises it, so 3 is not a constant of the
    protocol. Slice 7's `TOO_MANY` words must not name 3 or Plus (the core cannot know either).
  - Also seen: archiving a pinned chat unpins it (the row came back with no pin glyph).
- **(i) A draft in the row: answered (Android).**
  - The row's second line becomes the word "Draft:" in green, then the text in the preview's grey, in place of the
    last message and its ticks. `i-draft-row-self-chat.png`.
  - **The row's time becomes the draft's save time** (11:02 PM, where the chat's last message was dated 11/4/26), and
    **the chat moves up with it**: the self chat, which sat below a group last touched at 10:55 PM, rose above it,
    staying under the pinned chats.
  - Clearing the text restored the old preview, the old date and the old place, at once.
  - In a group with no members, where the second line is "Add members to start chatting", a draft changed the time
    (to 11:02 PM) and left that line as it was: the empty-group line wins over "Draft:". Not checked: a long draft
    (truncation), a draft with a reply or a picked file, a draft in a pinned or an archived chat.
  - Slice 20 is therefore not one preview case: WhatsApp's draft also sets the time and the order, so the core's
    sort and `last_activity_at` must follow the draft's time too (see What is wrong).
- **(j) A call or a group event as the newest item: partly answered (Android).**
  - **Not answered:** a missed call (needs another person to call the test number; I would not ring a real contact),
    and "someone added" (needs a real contact in the group). So the words of a call's row and its glyph are unrecorded.
  - **A group event, as far as a member-less group shows it.** I renamed my group. The chat showed a centred line
    'You changed the group name from "zz-v2273-C" to "zz-v2273-C-renamed"' and the row's time went to the event's time
    (10:55 PM to 11:04 PM). The row's second line stayed "Add members to start chatting", so the event's own wording
    in the row is unseen. The chat was already first among the unpinned, so whether an event moves a chat is also
    unseen.
  - To finish, by the owner's ruling (H14): V2-273 adds the owner's account to a test-number group and asks, as one
    Owner step in the digest, for a call to the test number left unanswered and a group event from the owner's side
    (the owner leaving or being added), then records the row's words, glyph and place for each.
- **(k) An archived chat gets a message: partly answered (Android; own actions stand in for an arrival).**
  - The setting is **"Keep chats archived"**, under Settings, Chats, Archived chats ("Archived chats will remain
    archived when you receive a new message"). The archive screen's line is the same switch: with it on the line reads
    "These chats stay archived when new messages are received. Tap to change"; with it off, "These chats are
    unarchived when new messages are received. Tap to change". It was on when I first saw it (I did not see the switch
    before I touched it), so on is the default. `k-keep-chats-archived-setting-off.png`,
    `k-archive-screen-keep-on-own-send-stays-archived.png`.
  - **On:** an own group event (a rename) and an own send into an archived group each left it archived, with its time
    updated. **Off:** the same rename brought the chat back to the main list.
  - Not seen: a message from another person (no sender), an own send with the setting off, and muted chats. The
    owner's account sends that message into an archived test-number group, with the setting on and then off, in
    V2-273's Owner step (H14).
- Slice 7's, 9's and 20's builders build on (h) and (i) as they stand. (j) and (k) wait on the owner's step, and
  slice 27 waits on (j).

## What is wrong

**What I would delete, redesign or stop doing.**
- **A send from this phone neither moves its chat to the top nor reads it.**
  - `SendViaOutbox` (`core/bridge/outbox.go:106`) inserts the pending row and claims it, but never touches `chat`.
    `SendAttachment` goes through the same function.
  - The only writer of `sort_ts` is `NoteMessages` (`queries.sql:109`), which `arrivalWrite.updateChat` calls for
    network arrivals alone. The one trigger on `message` (`message_seq`) moves only `last_seq`. bridgev2 matches the
    echo of our own send to its row, so no arrival is written for it.
  - So after a send the preview changes, but the chat keeps its place and its unread count. WhatsApp puts it on top,
    read (C150).
  - I found this by reading, not on a device. Slice 1 starts with the failing test that proves it.
  - **Built (V2-234).** `writeOwnPart` in `core/bridge/write.go` is the one rule, called from `updateChat` and from
    `SendViaOutbox`. Two things differ from this file's text:
    - The flow test is `core/flows/appsends/chatorder_test.go`, over `network.Connector`, not the WhatsApp fake: the fake
      serves no message from another person, so no chat there can hold unread. `app.ReadInbox` is the harness's read of
      the list.
    - A send reads the received parts up to it too, as an own part from another device already did, so the earlier
      message's row is `read`, not `delivered`. Six outbox expectations changed for it (`expectReadRow`); the card said
      "tests unchanged" and "then the received parts' status", which cannot both hold.
    - The test re-reads the list's snapshot after the send; it does not watch a next update, as the card said.
    - Open: `SendAttachment` shares the write and so moves the chat, untested by a flow of its own.
    - Open, found by a probe (not kept): the send's time is the phone's clock (`time.Now()` in `core/chat/send.go`),
      and the read anchor is that row's position. A send stamped before messages the chat already holds (a phone clock
      behind the network's) counts them unread again: a read chat with one unread arrival went from 1 to 2 after such a
      send. `CountUnreadAfter` counts by position and `ReadChat` writes the count. This is the anchor the card pinned;
      `whatsapp-fidelity`'s slice 13 (a stored read position) is the fix, and a send there should read up to the
      chat's newest part as of the send.
  - Redesign: one rule, "a part the user sent moves the chat and reads it up to the part", promoted from `updateChat`
    and called from both writes in the same transaction (rule of two). It keeps today's anchor. `whatsapp-fidelity`'s
    slice 13 then moves every caller to a stored read position (ruled 2026-12-04), so that slice needs V2-234.
- **The list's actions do nothing.** All four `Set*` commands are unserved, and the outbox they promise ("the outbox
  sends it", `inbox.proto`) holds only message rowids (0012_outbox.sql). They wait on `sending` slice 12 (V2-187).
  Slice 7 builds them on it.
- **Archiving here never reaches WhatsApp.**
  - mautrix-whatsapp's `HandleRoomTag` (`handlematrix.go:655`) sends only `appstate.BuildPin(isFavorite)`.
  - An archive tag from our side therefore sends "unpin" and nothing else, and there is no `BuildArchive` anywhere in
    the connector.
  - That is an upstream gap. The fix is upstream, as a carried patch until it merges (AGENTS.md, "never wrapped").
    Slice 8.
- **The pin order is ours, not WhatsApp's.**
  - bridgev2's `UserLocalPortalInfo` has a tag and no order. The test name says so:
    `TestPinnedChatsSitByWhenEachGotItsPinnedTagNewestFirstSinceBridgev2GivesNoTagOrder`.
  - WhatsApp's history sync carries `optional uint32 pinned` per conversation (`WAWebProtobufsHistorySync.proto:104`),
    and `events.Pin` carries a timestamp. The connector reduces both to the tag. Slice 9 confirms `pinned` is a time.
  - So on a first link, the pins sit in the order app state happened to apply them.
  - `pinned_rank` is also counted per account but sorted across accounts. With two accounts, their pins interleave by
    number, not by time.
  - What WhatsApp itself does (newest pin first, or by activity) is unrecorded. The product steward looks first (slice
    22). Then the order rides upstream as the Matrix tag's own `order`. Slice 9.
  - `history-ring` handed me V2-28's "mautrix-whatsapp keeps the pin time" patch. Slice 9 takes it in, and the lead
    removes it from V2-28 when that ticket closes.
- **Two filters break SP-1.**
  - `INBOX_FILTER_UNREAD` and `INBOX_FILTER_GROUPS` copy WhatsApp's filter chips.
  - SP-1 and C46 say All is the one free view and there are no free filters. CH-14 puts the Space pills where
    WhatsApp's chips sit.
  - No app calls them. Slice 2 deletes both and reserves their numbers.
  - The enum stays, as the views a screen asks for. `settings-and-devices` asked for a muted view for its Muted chats
    page, and I accept it: a settings page is not a pill, and its slice 2 adds `INBOX_FILTER_MUTED = 5` after V2-235.
    I review that slice.
  - This narrows RFC §5.5's `ObserveInbox(filter)` to the views the product has, and needs no new mechanism. Undo is
    one schema commit if the owner ever wants chips.
- **A silent cap of 1000 chats.** `inboxLimit` drops every chat past it, while CH-1 says the order matches the source
  exactly. Ruled: the request's `limit`, grown by `count.inboxPage`. Slice 16 (core) and slices 24 and 25 (the apps).
- **The row actions have no capabilities to read.**
  - `InboxRow` carries none, and `ChatCapabilities` (`sending` slice 11) is per chat and about messages.
  - Pin, archive, mute and mark-unread are per connector: bridgev2 offers each by interface (`TagHandlingNetworkAPI`
    and the others).
  - Decision: they go on the account, as `AccountCapabilities` on `SyncStatusRow`, with `start_chat` among them, and
    the list looks the row's account up.
    - Slices 7 and 11 each add the fields they fill, and whichever lands first creates the message.
    - Both need V2-177, which serves the account rows.
- **Nothing resolves an avatar or draws a badge.**
  - `InboxRow.avatar` and `ContactRow.avatar` are "a media reference the core resolves", and no RPC resolves one.
  - Both rows draw an image "which the screen resolves", and no screen can. Every row shows letters.
  - CH-1 and NF-5 ask for the network's real logo on the avatar. The steward ruled it shows even with one network
    linked (V2-70).
  - Ruled: `FetchMedia(ref)` with no pixel size, and the logo on `bridge.Network`. `linking`'s ruling approves the
    `add-network` step that adds the field.
    - Slice 26 adds the logo and its reference.
    - Slice 17 draws the pictures and the badge.
    - Slice 26 (V2-416) waits on `media-and-chat-info` slice 4 (V2-300); slices 17 and 30 (V2-417, V2-419) on its
      slice 5 (V2-303) and slice 26.
- **`marked_unread` is carried and never drawn.** Both `ChatListRow`s ignore it, so a chat marked unread looks read.
  WhatsApp shows an unread mark with no number. Slice 3.
- **The skeleton row has no caller.** `ChatListRow.skeleton` stands for "a chat still arriving". But the list's
  snapshot is a local read of milliseconds, and the chats a first link brings arrive as real rows (C146).
  `first-run` released it (its Boundaries), so slice 3 deletes it.
- **No list case in the jank harness.** It measures the timeline only, so a list that hitches when a chat rises has no
  number. Slice 19, which also measures the re-reads for the chief architect's Observe ruling.
- **iOS's list keeps the rows in view when a chat moves above them, and WhatsApp keeps the offset.** 22 (e), read on
  Android: a chat that rises to the top while the person is scrolled pushes every row in view down one. SwiftUI's
  `List` instead moves its offset by the new row's height, so the same rows stay in view and the rise goes unseen. A
  hosted test measured it: scrolled to the tenth row, a move from the bottom to the top moved the offset by 52 pt and
  the first row in view from index 8 to 9.
  - What was tried, each in that hosted test:
    - `.scrollPosition($position)` with `ScrollPosition.scrollTo(y:)`, written as the rows changed, and again once the
      shift arrived (`onScrollGeometryChange`). Both writes left the list where it was.
    - Written to the idle list after the motion ended, with no change of rows. Both writes, to the old offset and to
      100 pt, left the offset at 616 pt. So `ScrollPosition` does not drive this `List`, at rest or during a change.
  - Not tried: `ScrollViewReader.scrollTo(id, anchor:)`. It writes by row, as Android's `requestScrollToItem` does,
    but it would need the first visible row and its offset within the view, which `List` does not report.
  - Reaching under SwiftUI to the `UICollectionView` would be a workaround, so I did not.
  - One way through: the list reference module draws a `ScrollView` over a `LazyVStack`, whose offset `ScrollPosition`
    writes, as Android's `LazyColumn` has one writer. Separators, row insets and later swipe actions then come from
    the design system rather than from `List`. This changes what every later list copies, so the decision is the
    owner's. 22 (e) was read on Android's WhatsApp, and iOS's has not been read.
  - Until then the move while scrolled is open on iOS. The hosted test that fails today is kept with V3-04's handoff.
- **`MuteDuration` is WhatsApp's menu in the core's API.** Instagram and Messenger offer other spans.
  - Not urgent while WhatsApp is the only network: the enum stays.
  - When `more-networks` links a second network, its spans come with the account's capabilities. The enum then
    becomes a duration plus the capability's list.
- **V3-04 as one ticket.** Rewritten as slice 5, the iOS list. Its old goal is this file's Outcome, proved by slice 21.
  The rest of its old notes are slices 6, 10 and 12.
- **V3-11 (c)'s chat list dissolves here** as slices 13, 14, 15 and 25. V3-11's notes say so.
- **Carried from V2-96 (moved here by `conversation`):** each goes into slice 3, after the steward's check (slice 22).
  - iOS `ChatListRow.5` mirrors the read ticks in a right-to-left row where Android does not (22 (b)).
  - iOS `SummaryLine` falls back to the short form "0:07" while the long form still fits
    (`ChatListRow.4-largestText`; 22 (c)).
  - The quiet chat's empty second line (22 (d)). Only a real difference from WhatsApp becomes an Owner line.
- **Typing in the row.** WhatsApp shows "typing…" in place of the preview. `whatsapp-fidelity`'s V2-259 brings typing
  to the chat bar, and the row adds it after that, with no slice yet.
- **Calls and events in the row are mine to decide** (the chief architect's ruling on `whatsapp-fidelity`'s kinds
  line). Until slice 27, V2-256 keeps the list unchanged by an event.
  - Decision: the row shows them as WhatsApp's does (C150). I believe WhatsApp's row reads "Missed voice call" with
    its glyph and that the chat moves up, but slice 29 (j) checks first, with the owner's account ringing and acting
    in a group (H14), and slice 27 waits on that answer.
  - V2-254's schema commit gives `MessageSummary` the kind, as that ruling allows.
  - Landed (`whatsapp-fidelity`, 2026-12-10): V2-254 is built on its branch. `MessageSummary.kind` is filled in
    `ListInbox` (`MESSAGE`, `NOTICE`, `CALL`; no `EVENT` writer yet), and a call's summary carries an optional
    `CallStart { medium }` (`CallMedium`: `UNKNOWN`, `VOICE`, `VIDEO`). Its `text` still holds upstream's English
    ("Incoming call. Use the WhatsApp app to answer."), against `MessageSummary`'s "core sends no copy" doc, until
    slice 27 words the row. Every WhatsApp call's medium is `UNKNOWN` until upstream names it (a mautrix-whatsapp
    patch, in `whatsapp-fidelity`'s "What is wrong"), so word an unknown one without a medium; Meta's calls name it. A call and a notice count as unread, as they did; `NOTICE` rows stay searchable, calls do not.
- **Process note, for the lead.** On 2026-12-05 `tickets new` gave V2-256 to this feature and to `whatsapp-fidelity` at
  once, and the other session's body overwrote mine. I left theirs and re-carded mine as V2-267. Two sessions carding
  at the same time can collide.
- **Where WhatsApp's list, as checked on Android, differs from this file** (V2-236; the slices are unchanged, these are
  for the feature's owner). Answered by me on 2026-12-07 under each line. Where WhatsApp on iOS is unchecked, both
  apps build to Android's answer meanwhile, and the iPhone recordings (the Owner line below) revise it as one
  snapshot re-record.
  - Slice 3 draws a muted `marked_unread` grey. WhatsApp Android's dot is green muted or not (a). Counts of a muted chat
    were not checked here, so the Outcome's "muted counts in grey" stands unproved.
    - Answered: slice 3 draws the mark green, muted or not, on both platforms. A muted count stays grey until slice 21
      records otherwise.
  - Slice 3 keeps `SummaryLine`'s long form while it fits and falls back to "0:07" otherwise. WhatsApp Android never
    falls back: it keeps "Voice message (0:07)" and ellipsises it (c).
    - Answered: slice 3 deletes the fallback on both platforms; the long form ellipsises.
  - The design system's row stacks at accessibility sizes. WhatsApp Android never stacks, even at 3.2 (c). iOS was not
    checked.
    - Answered: the stack stays on both platforms until the iPhone recordings show WhatsApp on iOS (C150's reference).
      Slice 3 still must not change the row's height rule.
  - Slice 3's right-to-left ticks: Android does not mirror the glyph and puts it at the leading edge (b), so iOS's
    mirrored ticks differ from it. What WhatsApp on iOS does is unchecked.
    - Answered: slice 3 puts the ticks at the leading edge of the second line, unmirrored, on both platforms.
  - Slice 14's top bar lists Pin, Mute, Archive and Mark unread. WhatsApp Android's bar is Pin, Delete, Mute, Archive
    and More, with Mark as unread inside More (g). Slice 10's iOS swipes have no Android row swipe to copy, since
    Android has none.
    - Answered: slice 14's bar is Pin, Mute, Archive, then More holding Mark as unread (Mark as read on a marked
      chat); inside the archive it is Unarchive, then More. There is no row swipe on Android. Delete joins the bar in a
      slice here once `media-and-chat-info`'s `DeleteChat` (its slice 19, V2-320) is served, since no control is drawn
      before its command.
  - Slice 10's iOS swipes (leading Unread then Pin, trailing Archive then More) came from this file's guess for WhatsApp
    on iOS, and Android could not confirm or refute them: (g) needs checking on an iPhone, as do (a), (b) and (c).
    - Answered: slice 10 builds the guess meanwhile, since the swipes are one model's actions and their order is one
      list to change; the iPhone recordings (Owner line below) confirm or change it. Inside the archive slice 10
      offers no Pin and no Mute, as (g) found on Android.
  - (d) is a group's row with a second line, WhatsApp's own text. Slice 3's quiet row (no time, an empty second line)
    has no match: a chat of ours with no activity should draw WhatsApp's second line and the creation time, not an
    empty one. Whether a chat of ours can have no activity is for the owner of `whatsapp-fidelity` to say.
    - Answered: slice 3 keeps the quiet row's two-line height and draws nothing new; a second line for an empty group
      becomes a slice here only if `whatsapp-fidelity`'s owner says such a chat reaches us.
  - (e) and the Archived count's unit were read on 2026-12-14 (22 (e), (f)). A move while scrolled shifts the visible
    rows one lower; slices 5 and 13 build to that. The Archived number counts chats, as slice 4 is built, so no query
    changes.
- **Where WhatsApp's pins, draft and archive, as checked on Android, differ from this file** (V2-273; the slices are
  unchanged, these are for the feature's owner). Answered by me on 2026-12-07 under each line.
  - **Slice 20 undersells the draft.** WhatsApp's draft is more than a preview case: it also replaces the row's time
    with the draft's save time and moves the chat up to it (i). Slice 20's `InboxPreview.Draft` alone draws "Draft:"
    on a chat that stays where it was, with its old time. The core's `last_activity_at` and the order's `sort_ts` have to
    follow the draft's time, and the draft's removal must put both back. That makes the inbox read the draft table, so
    `Observe` must wake on a draft write (it re-reads on every commit today, so it will). The draft is "one per chat,
    kept in core.sqlite" now, so the data is there.
    - Answered: slice 20 is rewritten to (i), no longer waits on V2-273, and builds the time and the order with the
      preview.
  - **An empty group's line beats the draft** (i): a chat with no activity keeps its second line over "Draft:"; slice 20
    and slice 3's quiet row (d) need one rule for which line wins.
    - Answered: one rule in slice 20: a chat with no activity keeps its own second line, and its draft still sets the
      time and the order.
  - **Slice 7's `TOO_MANY` carries no number and no upsell** (h). The refusal is a sheet whose title says "3 chats" and
    whose body sells WhatsApp Plus; neither is the core's to know. The core has no source of the limit, so slice 7's
    plan (take it from the connector, else refuse nothing) stands, and the apps word the refusal themselves, as a
    plain "You can only pin as many chats as WhatsApp allows" until a connector names it.
    - Answered: `TOO_MANY` carries no number and no upsell (slice 7). The apps word it from the row's `network_name`,
      "You can only pin as many chats as <network> allows", so no network is named in Swift or Kotlin (slices 10
      and 14).
  - **Slice 9 can only test the order of pins made on this phone.** The newest-pin-first order was seen for pins made
    on the phone itself. Whether a pin made on another device, or one that arrives in a history sync, takes the same
    order (by pin time) is the open question slice 9 already holds. Its expected order for three pins pinned
    B, D, A is A, D, B.
    - Answered: slice 9 expects A, D, B for pins made B, D, A, and no longer waits on V2-273, since (h) is answered.
      A pin from another device or a history sync is what its test delivers, by the pin's time.
  - **Our core already keeps an archived chat archived on arrival** (`arrivalWrite.updateChat` never touches
    `archived`), which is WhatsApp's "Keep chats archived" on, its default (k). WhatsApp also has the setting off,
    where an arrival unarchives the chat; our design has no such setting. Whether the product offers it is a call for
    the owner of `settings-and-devices` and me, not a slice yet. Unverified: how the source's own unarchive (setting
    off) reaches us, since no sender could prove it.
    - Answered: no setting of ours yet. (k)'s real arrival, sent by the owner's account (H14), shows whether WhatsApp's
      own unarchive reaches us as app state. If it does, the source's switch already governs our list and we need no
      setting; if not, a slice here makes an arrival follow the source's switch, with `settings-and-devices`' owner.
  - **A pin on an archived chat** is an unknown here: `PinChat` unarchives (`queries.sql:88`), while WhatsApp's
    archive bar has no Pin (g). Slice 7 should not offer Pin inside the archive.
    - Answered: neither app offers Pin or Mute inside the archive (slices 10 and 14). `PinChat`'s unarchive stays for a
      pin that comes from the source.
  - **(j) stays open.** The words of a missed call's row and its glyph, and whether an event moves the chat up, need a
    second sender. Slice 27 builds on this file's belief meanwhile. Slice 29 is not closed on (j) alone.
    - Answered by the owner's ruling (H14): the owner's account is the second sender, in V2-273's Owner step. Slice 27
      no longer builds on belief: it waits on V2-273's (j).

- **Built (V2-238): the archive's counts.** `ObserveInboxCounts` streams one `InboxCount` keyed "archive", from
  `CountArchive` (`core/store/queries.sql`). Three things differ from this file's text:
  - The codegen plugin allows a oneof only as the sole member of its own message (`tools/cmd/codegen/codegen.go`
    `checkMessage`), so `InboxCount` carries `InboxView view = 2`, and `InboxView { oneof view { Archive archive } }`
    holds the case. Slice 18 adds its `Space` case to `InboxView`.
  - The row is always there, with zeros for an empty archive. The apps show the Archived row while `chats > 0`.
  - `unread_chats` counts chats, as WhatsApp's Archived number does (22 (f)).
- **Built (V2-239): the one reader of the Spaces.** `core/store/spaces.go`: `NewSpaces(*GetStateResponse)` builds a
  `Spaces`, as `NewFunded` builds `Funded`. `ListHolding(chatKey)` returns `[]SpaceRef{Key, Name}` in `GetState`'s
  order, and `ListKeys(ctx, q, spaceKey)` returns a Space's chat keys (every chat's through `ListChatKeys` under
  Select All, else the state's named keys as given, as `Funded.ListKeys` does; a Space the state does not name lists
  none). Notes for its callers:
  - Nothing in `core/` read Space assignments before it (grepped `GetSpaces`, `GetChats`, `GetSelectAll`), so there is
    no second reader to convert.
  - No `isChatFunded`-style helper was added: a caller builds `Spaces` from `ReadHeldState`, as `isChatFunded` does for
    `Funded`.
  - The lookup scans the state's own slices, with no index: `server/authz/spaces.go` fills `Space.chats` in query
    order, so the schema does not promise them sorted, and a map would copy the state. `ListHolding` over 1000 keys per
    Space is a scan per row; slice 18's bench decides whether an index is worth it, built once per state read.
- **Built (V2-265): Spaces in the list, the core.** `ObserveInboxRequest.space_key` and `ListInbox`'s `in_space` /
  `space_keys` (a JSON array of the Space's chat keys, read through `store.Spaces` inside the observed read);
  `CountSpace` beside `CountArchive`. Differences from this file's text:
  - `InboxView.Space` carries the name alone: the key is `InboxCount.key`, as the archive's is, so a pill's key is what
    `space_key` takes. A Space's id is a UUID, so it cannot collide with the archive's "archive".
  - `core/inbox` refuses a Space key with `INBOX_FILTER_ARCHIVED` (`errSpaceInArchive`): an archived chat is in the
    archive alone, which the owner ruled on 2026-12-07 (the Owner line below), so the refusal stays.
  - Bench (M4 Pro, first snapshot of 1000 of 3100 chats): All 8.5-9.5 ms, a Space naming 1000 chats one by one
    5.5-5.7 ms, so no table; the counts with that Space 0.8 ms. `Spaces.ListSpaces` was added for the counts' rows.
  - A held state that names a Space the phone has no chats for gives an empty list and a count of zeros.
- **Built (V2-237): slice 3, the row.** Branch `t3/v2-237-the-chat-row-shows-what-whatsapp-s-row-s`, tip b803a8aa7.
  Differences from this file's text, and what a later slice should know:
  - `UnreadBadge(nil)` is the marked-unread dot, at the count's least size (20 on Android's snapshot, the same capsule
    as the count). The ink is the accent whether muted or not. A marked chat with a count draws the count alone.
    The dot's spoken label is "Marked unread" (a new `ds_marked_unread` string on Android).
  - iOS's tick mirroring was `TickShape` flipping in a right-to-left layout, not the row's position (the ticks were
    already at the leading edge). `TickShape` now has a fixed layout direction. The ink also shifts by 0.08 em in a
    right-to-left layout, because the mirror had been giving the gap beside the words and the fixed shape touched the
    text without it. This is at the owning component, so right-to-left bubbles' ticks are unmirrored too (no board
    image of one changed, since none is drawn).
  - `placeholder` is gone from `ChatListRow` on both platforms, not only `skeleton`: its only other caller was the
    ContentSwitch board. That board (both platforms) now shows `BubbleSkeleton` becoming a `Bubble`, on the person's
    own side: a bubble of someone else's, in the largest text, failed the audit's contrast on its time, which a probe
    could not explain (the same bubble passes on the Bubble board).
  - `SummaryLine` no longer picks between the long and the short form. Quote and ReplyStrip share it, so a quoted voice
    note ellipsises at the largest text ("Voice message (0:…") where it showed "0:07". WhatsApp's quote not checked.
  - lint.yml's `dynamicType` keeps (SummaryLine, Quote, ReplyStrip, ChatListRow boards) excused `ViewThatFits`; the
    audit reports no such finding without it, so the section went. `textClipped` keeps stay: they are about two-line
    previews and glyph labels.
  - The art director's pass on the changed images is what the branch waits on (the iPhone recordings may revise the
    right-to-left and the muted-dot answers as one re-record).

Owner: a Space's view of the list (CH-14's pills; the chief architect left what it shows to you) needs two calls. First, each pill's count is (a) its chats with unread, as WhatsApp's chips and Archived row count, or (b) its unread messages. Second, an archived chat assigned to a Space is (a) kept in the archive alone, or (b) shown in the Space's view too. Meanwhile (a) and (a), which V2-265 builds; either change is one query to undo.
  Ruled (owner, 2026-12-07): (1)(a), its count is chats with unread; (2)(a), an archived chat assigned to a Space stays in the archive alone. Both as built (V2-265).

Owner: in the list, the picker and the bar, a chat with no picture shows (a) its initials, which C135's grey and V2-23's look use today, or (b) WhatsApp's grey silhouette; V2-70 left it to you; either costs one `Avatar` change on each platform to undo; meanwhile (a).
  Ruled (owner, 2026-12-07): (a), initials, as built.

Owner: slices 22 (e), (f) and 29 (j), (k) need a second WhatsApp sender into the test number (D8 has none): a message from another person while the list is scrolled, two unread messages into an archived chat, a missed call and a group event from another member; which account sends them?
  Ruled (owner, 2026-12-07, H14): the owner's own WhatsApp account. Its number lives only in the git-ignored owner contacts file in `docs/scratch`, never in a committed file. V2-236 and V2-273 each add it to a test-number group and write what to send, ring or add, and to which chat, as one Owner step under the digest's "Owner actions due", then park on it. V2-236's step is written; V2-273's comes when it runs.

Owner: WhatsApp on iOS is the reference (C150), and 22 (a), (b), (c), (d) and (g) were read on Android only: no iPhone was at hand. Can you screen-record WhatsApp on your iPhone for a chat marked unread (and muted), a right-to-left row's ticks, a voice note at the largest text, and a chat's swipes and long-press? This is the digest's V2-236 line, not a second question. Meanwhile both apps build to Android's answers and slice 10's swipes to this file's guess; each difference the recordings show is one snapshot re-record or one action list to reorder.

Chief architect: avatars, network badges and CH-9's media need one way to turn a media reference into pixels, and none exists; I propose one core command `FetchMedia(ref, max_pixel_size)` answering a file in the core's media cache the user can clear (CH-9), served through bridgev2's direct media (`Network.Download`), which already mints these references, with each network package embedding its logo and `InboxRow` carrying a `network_icon` reference beside `network_name`, so no app bundles a logo; `media-and-chat-info` (also mine) builds it; please rule before slice 17.
  Ruled (chief architect, 2026-12-04): with `sending`'s media line and `linking`'s `app_url`, accepted with a change. `FetchMedia(ref)` answers the network's file, cached in RFC §5.4's `media` table, with no `max_pixel_size`: the app scales with the platform's decoder (`CGImageSource` thumbnails on iOS, `ImageDecoder` on Android), so the core decodes no image, the network's or the user's. The references are already the Matrix side's (`GenerateContentURI`, fetched through bridgev2's direct media). The network's logo is embedded in its package on `bridge.Network`, beside `AppURL`, and `FetchMedia` serves it under a reference of its own; `BridgeName.NetworkIcon` points at maunium.net and is never fetched. RFC §5.5's commands gain `FetchMedia` in its schema commit. The cache comes with its erase: a deleted message, chat or account removes its cached files (`whatsapp-fidelity`'s line), and the security engineer reviews that. `media-and-chat-info`'s `FetchMedia` ruling, which builds the command and the cache, governs their shape.
  Taken (owner, 2026-12-05): slice 26 adds the logo on `bridge.Network` and its reference, and slice 17 draws both; each waits on `media-and-chat-info` slice 4.
  Carded (2026-12-07): slice 26 is V2-416 (needs V2-300); slice 17 is V2-417 on iOS and slice 30 V2-419 on Android, drawing the avatar from V2-303's `avatar_path` and the badge through `FetchMedia`.

Chief architect: proposal 0015 gave the list's size to the core, and `inboxLimit` (1000) silently drops every chat past it while CH-1 asks for the source's whole order; I propose `ObserveInboxRequest.limit`, grown by a `count.inboxPage` token as the reader nears the end, as `conversation` pages its timeline, deleting `inboxLimit`; please rule before slice 16; meanwhile the 1000 stays.
  Ruled (chief architect, 2026-12-04): accepted. It reverses the size half of my ruling on proposal 0015: a silent cut breaks CH-1, and both observed lists page one way, by the request's `limit` grown by a count token. RFC §5.5's `ObserveInbox` row changes in slice 16's schema commit, as slice 2's `archived` changes it. The re-read grows with `limit`, so slice 16's bench at 3000 also feeds the Observe ruling below.
  Taken (owner, 2026-12-05): slice 16 (V2-240) in the core, and slices 24 and 25 (V2-261, V2-263) in the apps. Slice 2 keeps the enum rather than an `archived` flag, for `settings-and-devices`' muted view.

Chief architect: CH-14's Space pills need the phone to know which Space each chat is in and each Space's unread count, and nothing on the phone holds an assignment; I propose the server's assignments reach core.sqlite by §7.8's change feed as a `space_chat` table, `ObserveInboxRequest` gains a Space key, and slice 4's counts carry each Space's unread; ruled with `spaces-and-billing` before slice 18.
  Ruled (chief architect, 2026-12-04): with `history-ring`'s Space line, accepted with a change: no `space_chat` table and no feed. RFC §7.8 deleted the feed, and `GetState`'s `Space` already carries the caller's `chats` and `select_all` (`schema/api/v1/space.proto:183-185`), held whole in `server_state` and read by `store.Funded`. One reader in `core/store` answers which Spaces hold a chat from that held state, beside `Funded` (which reads the server's `funded`, and stays), and serves `ObserveInboxRequest`'s Space key, slice 4's per-Space unread and `history-ring`'s `ChatRow`. A new state is a core.sqlite write, so the observers already wake on it. A table comes only if the Space filter over a 1000-chat key list misses its bench. RFC §5.5's `ObserveInbox` row changes in the schema commit that adds the key; what SP-6 shows is product.
  Taken (owner, 2026-12-05): slice 23 (V2-239) is the reader; slice 18 (V2-265) adds the Space key and each Space's count, with the bench. `spaces-and-billing`'s question, whether a chat may be in two Spaces, is answered by SP-2 ("A chat may be in several Spaces"), so the reader answers a list.

Chief architect (joins `conversation`'s per-chat commit filter line, already in the digest): the inbox watches every chat, so a per-chat filter cannot help it, and during a full sync each commit re-reads and diffs 1000 rows while iOS keeps the list subscribed under a pushed conversation; I would have `Observe` wake the inbox only on commits that wrote a `chat` row or a chat's newest part; slice 19 measures the cost first.
  Ruled (chief architect, 2026-12-04): as one answer with `conversation`'s Observe line, rejected until measured. Slice 19 measures and waits on nothing of mine. A filter lands only if the re-reads during another chat's full sync pass 5% of one core on a test phone, or the jank harness leaves its budget, and then as one mechanism in `store.Observe` for every observed query, derived from what the commit wrote. Measure this one against a full sync: the `message_seq` trigger writes `chat` on every message insert (`core/store/0002_read_model.sql:123`), so "a commit that wrote a `chat` row" may spare the inbox nothing.
  Taken (owner, 2026-12-05): slice 19 (V2-266) carries the bar and the trigger caveat. Its numbers, and slice 16's and 18's benches, go under this line.
  - **Built (V2-240): slice 16's bench.** `BenchmarkInboxOfManyChats` on an M4 Pro (3100 chats of 100 messages, first
    snapshot, 20 runs): one page (500) 22.6 ms, 3000 chats 29.8 ms; the old read (1000 of 1100 chats) on the same
    machine 12.1 ms. The 3.4 ms this file quotes above is stale. The cost follows the chats held more than the limit
    (500 to 3000 rows adds a third), so the first suspect is `ListInbox` sorting and joining every chat before `LIMIT`
    cuts. Nobody has read the query plan; slice 19 should, before it judges the re-reads against its 5% bar.
  - **Built (V2-240): where the refusal lives.** The core has no protovalidate step (no `core/v1` field carries
    `buf.validate`; the dispatcher only unmarshals), so `core/inbox`'s `ObserveInbox` refuses `limit == 0` with
    `errNoLimit` before it reads the store, and the store trusts the limit. `ObserveTimeline` and `ObserveContacts`
    take `limit` with no such check (a 0 gives an empty window); not changed here.
  - **Built (V2-240): callers.** The Go harness's `app.ReadInbox` asks for `app.InboxWindow` (100, beside
    `TimelineWindow`); iOS `InboxModel` asks for `Tokens.Count.inboxPage` (500). Slices 24 and 25 grow it. Android has no
    `observeInbox` caller yet.
- From the maintenance break (V2-429, 2026-12-08):
  - V2-240: `ListInbox`'s cost follows the chats held, not its `LIMIT` (500 rows of 3100 took 22.6 ms, 3000 took
    29.8 ms, `BenchmarkInboxOfManyChats`): read the query plan of `core/store/queries.sql`'s `ListInbox` and index its
    order.
  - V2-234: the fake phone serves only the primary's own messages (`ServePhoneMessage` refuses any other sender), so no
    flow over it shows an unread count; `core/flows/appsends/chatorder_test.go` runs over `network.Connector` for lack
    of a `ServeContactMessage` (a DM from a second JID). The first slice that needs an arrival in a flow adds it to
    `core/harness/phone`.

- **Built (V2-274): slice 20, the draft in the row.** Branch `t3/v2-274-a-chat-s-unsent-draft-shows-in-its-row-a`.
  Differences from this file's text, and what a later slice should know:
  - `ListInbox` returns `activity_ts`, the later of `chat.sort_ts` and the draft's `saved_ts` (migration 0016,
    written by `store.SetDraft` from the core's clock), and `draft`, the text. It joins only a draft that holds text, so
    a reply-only draft changes nothing. Order and `last_activity_at` use `activity_ts`; nothing is written to `chat`.
  - A chat with a message previews the draft; a chat with none keeps `Empty` and takes the draft's time and place. A
    chat with `sort_ts > 0` and no message (none known) would also keep `Empty`.
  - A pinned chat keeps its rank, and its row's time shows the draft's time. Not checked on WhatsApp: a draft in a
    pinned or an archived chat, a long draft's truncation.
  - "Draft:" is `accentFill`, which is near-black or near-white in this palette, not WhatsApp's green (C135).
  - Bench (M4 Pro, machine busy, so noisy): 3000 chats 12.7-15.2 ms before, 15.6-16.8 after. The join is the likely cost;
    `ListInbox` still sorts every chat before `LIMIT` (V2-429's plan-reading item).

## Slices

Every slice reads this file first. Every app slice has the art director judge its changed images (blocking). No slice
puts a page size, a limit, a mute span or a network name in Swift or Kotlin, and none logs a title or a preview.
A slice runs on the small model unless it says "big model" (an upstream patch, or a module others copy).

Build order, as carded: 1, 2, 22, 29, 3, 4, 23, 16, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 24, 25, 18, 19, 27, 20,
then on 2026-12-07 26, 17, 30, 28, 31 and 21, on 2026-12-09 32, and on 2026-12-11 33. On 2026-12-09 slices 13, 14, 15, 25, 30 and 31
merged into 5 and 6, 10, 12, 24, 17 and 28, each built by one session on both apps (owner's platform split). The numbers
are names other files cite, so they never change, and a new slice takes the next number.

**Done, as history:**
- V2-23: the design system's `ChatListRow` and `UnreadBadge` on both platforms.
- V2-70: `ObserveInbox` served from core.sqlite, initials, the shared `MessageSummary`, and a mute that ends by the
  clock.
- V2-96's quiet chat: no time on a chat with no activity (eb22c22db, 0c27ffb3c).
- 74ad60a44: the inbox and contacts served from their own packages.

1. **A send from this phone moves its chat to the top and reads it.** Core, in `sending`'s file. **V2-234**, mautrix
   engineer.
   - Recipe: `add-test`.
   - First, a failing flow test in `core/flows/appsends`, which already drives the app's sends: a chat second in
     `ObserveInbox`, with 2 unread, gets a `Send`. Its next update shows the chat first with `unread` 0.
   - Then move the own-part rule out of `arrivalWrite.updateChat` (`core/bridge/write.go`) into one function. It moves
     `sort_ts` to the part's time and reads the chat up to the part's position, as `writeReadTo` does.
   - Call it from `updateChat` and from `SendViaOutbox`'s write transaction (`core/bridge/outbox.go`).
   - Done when:
     - the flow test passes;
     - `core/bridge` and `core/store` tests pass unchanged;
     - `TestReadsMoveTheChatsUnreadCountAndItsPartsStatus` still holds.
   - Must not change: the outbox claim, the statuses, C130's pace, `CountUnreadAfter`'s rule.
2. **The list or the archive, with no free filters.** Core. **V2-235**, core engineer.
   - Recipe: `add-test`.
   - A schema-only commit first, then `mise run gen`. `InboxFilter` loses `UNREAD` and `GROUPS`, whose numbers and
     names are reserved. `ALL` and `ARCHIVED` stay, and `settings-and-devices` adds `MUTED = 5` later.
   - In `core/store/inbox.go`, `inboxFilters` maps the two that are left, and `ListInbox` loses `unread_only` and
     `groups_only` (`queries.sql`, then sqlc).
   - Call sites:
     - `core/inbox/inbox_test.go`;
     - `core/store/inbox_test.go`'s helper and filter table, which become "the list" and "the archive";
     - `tools/cmd/codegen` fixtures, if one names a deleted value.
   - Done when the tests pass and `mise run check` passes.
   - Must not change: the order, the row's fields, the clock wake, `inboxLimit`.
3. **The row shows what WhatsApp's row shows** (V2-96's minors). Both design systems. **V2-237**, me. Needs V2-144
   (the boards' re-record). 22 (a) to (g) are answered, so it does not wait on V2-236.
   - Recipe: `add-snapshot-test`.
   - Files: `ios/Packages/DesignSystem/Sources/DesignSystem/Lists/ChatListRow.swift` and `UnreadBadge.swift`,
     `Conversation/SummaryLine.swift`, and `android/designsystem/.../ChatListRow.kt` with its `UnreadBadge` and
     `SummaryLine.kt`.
   - Change:
     - `ChatListRow` on both platforms draws `marked_unread` with `unread` 0 as 22 (a) recorded: a dot with no
       number in the unread colour, muted or not;
     - the right-to-left ticks sit at the leading edge of the second line, unmirrored, on both platforms (22 (b));
     - `SummaryLine` keeps the long form at every size and ellipsises it, with no fallback to "0:07" (22 (c));
     - the quiet row keeps the row's two-line height and draws nothing new (22 (d)); the row still stacks at
       accessibility sizes until the iPhone recordings say otherwise.
   - Delete `ChatListRow.skeleton` and `ChatListRowSkeleton`, and their board samples. `first-run` released them.
   - Done when both boards have a sample per change and the art director passed them.
   - Must not change: the row's height rule, the core.
4. **The archive's counts.** Core. **V2-238**, core engineer. Needs V2-235.
   - Recipes: `add-core-service` (a method in `core/inbox`) and `add-test`.
   - Schema commit first: `InboxService.ObserveInboxCounts`, in `ObserveInboxResponse`'s shape, over one row type:
     `InboxCount {key; oneof view {Archive archive}; chats; unread_chats}`. The archive is one row with a fixed key.
     Slice 18 adds a `Space` case to the oneof.
   - `unread_chats` counts archived chats with `unread > 0` or `marked_unread`, as 22 (f) found WhatsApp counts.
     Built so (V2-238).
   - The read goes through `store.Observe` in `core/store/inbox.go`, with a query beside `ListInbox`.
   - Done when store tests cover archive and unarchive, a read, a mark, and an arrival into an archived chat.
   - Must not change: `ListInbox`, `buildInboxRow`.
5. **The chat list, on both apps.** **V3-04**, rewritten. Me, big model, one session for both apps (owner,
   2026-12-09): each app's screen becomes its list reference module.
   - Needs V3-01 (`app-lifecycle` slice 1), V2-197 (`app-lifecycle` slice 4, the core and Chats on Android), V2-235,
     V2-236 (22 (e), read 2026-12-14: a move while scrolled shifts the visible rows), V2-237 and V2-240 (the
     request's `limit`, which it sends as one page).
   - No app-screen recipe exists yet. Follow RFC §6.3 and `InboxList.swift`'s shape.
   - Files:
     - `ios/Packages/Features/Chats/ChatsScreen.swift`;
     - `InboxList.swift`, renamed for what it does if its name stops fitting;
     - a day-and-time formatter in `ios/Packages/DesignSystem/Sources/DesignSystem/Lists/`, or V2-204's day formatter
       extended if it merged first (rule of two).
   - Change:
     - `ChatsScreen` keeps the large title "Chats" (CH-14) and a `List` of `ChatListRow`s from `InboxModel`.
     - Delete the plain `Text` and keep the failure overlay.
     - Each `time` is the time today, "Yesterday", the weekday within a week, else the short date, in the device's
       zone. The list re-formats on `.NSCalendarDayChanged`.
     - Updates apply inside the design system's list motion, so moves animate (`ContentSwitch` owns motion).
     - A move while scrolled behaves as 22 (e) recorded.
     - A tap pushes `Route.conversation(chat_key)` on `app-lifecycle`'s stack.
   - Recipe `add-snapshot-test`: previews over `FakeCoreAPI` for empty, one screen, many rows, failed, and the
     largest text.
   - A model test over the fake shows the request and an applied move. A formatter test covers each label across a
     midnight in a non-UTC zone.
   - Android: `android/feature/chats` (`ChatsScreen.kt`, a new `ChatsViewModel.kt`) and a day-and-time formatter in
     `android/designsystem`. `ChatsViewModel` (`StateFlow`) over `observeInbox`; the `LazyColumn` uses stable keys
     and `animateItem`, inside one lighter container with rounded top corners (CH-14), under a large top app bar
     titled "Chats"; `time` is re-formatted when the date changes; a move while scrolled behaves as 22 (e) recorded;
     the tap as on iOS. View model tests over the generated fake show the request and an applied move, and the
     previews are recorded. Must not change `ChatListRow.kt`'s layout, or the conversation module.
   - Done when the snapshots are recorded, the tests pass, the Simulator shows a started core's list, and the art
     director passed both apps' images.
   - Must not: format anything but `time`, keep rows anywhere but the model, or add a second scroll writer.
6. **The archive, on both apps.** **V2-241**, me, one session for both apps (owner, 2026-12-09). Needs V2-238 and
   V3-04.
   - A schema commit first adds `Route.Archived` (deep link `/chats/archived`) to `routes.proto`.
   - Files: `ChatsScreen.swift` and its model, plus an `ArchivedRow` in the design system's `Lists` if no system row
     fits.
   - Change:
     - the Archived row sits above the list while the archive's `chats > 0`, from `ObserveInboxCounts`, with
       `unread_chats` on its trailing edge as 22 (f) recorded, and pushes `Route.Archived`;
     - the archive screen is the same list asking `ARCHIVED`, titled "Archived".
   - Android: `ChatsViewModel` also observes `observeInboxCounts`, with the same archive route and tap; view model
     tests over the generated fake show the archive's counts.
   - Done when the previews (with and without archived chats, and the archive screen) are recorded on both apps, a
     model test shows both requests, and the art director passed both apps' images.
   - Must not: put the Archived row into the list's rows.
7. **The list's four commands, served.** Core, through `sending`'s door. **V2-243**, mautrix engineer, big model:
   the at-once write meets the source's own state across a restart.
   - Needs V2-187 (`sending` slice 12) and V2-177 (account rows served).
   - A schema commit first:
     - `AccountCapabilities {bool pin; bool archive; bool mute; bool mark_unread;}`;
     - `SyncStatusRow.capabilities`, each field set when the account's connector implements bridgev2's handler.
     - If slice 11 created the message first, this adds its fields.
   - In `core/inbox`, add `SetPinned`, `SetArchived`, `SetMuted` and `SetMarkedUnread`. Each one:
     - writes the chat's state at once with the existing queries (`PinChat`, `ArchiveChat`, `UntagChat`, `MuteChat`,
       `MarkChatUnread`);
     - queues a command whose event is `event.AccountDataRoomTags` (`RoomTagFavourite` or `RoomTagLowPriority`),
       `event.AccountDataBeeperMute` or `event.AccountDataMarkedUnread`;
     - lets the source's later state win, as `TagRoom` writes it.
   - `TOO_MANY`: find where WhatsApp's pin limit is known (whatsmeow, the app state, or the server's refusal), and
     take it from the connector, never from a constant here. If no source names it, write that here, and refuse
     nothing meanwhile.
   - Done when flow tests in `core/flows/chats` over the WhatsApp harness show:
     - each command reaching the fake's app state;
     - the row changing at once;
     - each surviving a core restart before it is sent;
     - a refusal putting the row back;
     - the capabilities on the account's row.
   - Must not: name a network in `core/inbox`, or bypass the door.
8. **WhatsApp archives from a tag** (upstream). **V2-245**, mautrix engineer, big model. Needs V2-243.
   - Write a mautrix-whatsapp patch: `HandleRoomTag` sends `appstate.BuildArchive` with the last message's info
     (`getLastMessageInfo`, as `HandleMarkedUnread` does) when the archive tag is added or removed. It sends
     `BuildPin` only when the pin tag changed.
   - Carry it under `third_party/patches` with the others. Offering it upstream is the owner's to approve (pushing is
     owner-only).
   - Done when the harness's app state shows the archive mutation from `SetArchived`, and a flow test keeps it.
   - Must not change: how pins go.
9. **Pins sit in WhatsApp's order.** **V2-247**, mautrix engineer, big model (it may carry upstream patches). Needs
   nothing: 29 (h) is answered (newest pin on top; pinned B, D, A reads A, D, B).
   - Takes in V2-28's pin-time patch (`history-ring`'s hand-off).
   - Read whatsmeow's history sync and app-state code to confirm `Conversation.pinned` and `events.Pin`'s timestamp
     are the pin's time.
   - Then a flow test in `core/flows/chats` delivers 29 (h)'s three pins in another order and expects WhatsApp's.
   - If it fails, the order rides upstream:
     - mautrix-go's `UserLocalPortalInfo` carries the tag's `order` (Matrix `m.tag` has one);
     - mautrix-whatsapp fills it from the pin's time;
     - `TagRoom` stores it as `pinned_rank`;
     - this deletes `PinChat`'s "lowest − 1".
   - Ranks become comparable across accounts by the same time.
   - Done when the test passes. Must not: invent an order the source did not give.
10. **Row actions, on both apps.** **V2-249**, me (one session, both apps: owner, 2026-12-09). Needs V3-04, V2-241,
    V2-243 and V2-236. Archive reaches WhatsApp after slice 8.
    - Files: `ChatsScreen.swift` and its model; on Android, `ChatsScreen.kt` and `ChatsViewModel.kt`.
    - In this file's guess for WhatsApp on iOS, since 22 (g) found no row swipes on Android; the iPhone recordings
      (Owner line) may reorder it:
      - `.swipeActions`, leading: Unread or Read, then Pin or Unpin;
      - trailing: Archive or Unarchive, then More, a menu with Mute and its spans from `MuteDuration`;
      - `.contextMenu` with the same actions.
    - Inside the archive: Unarchive and Unread or Read only, no Pin and no Mute (22 (g)).
    - An action shows only when the row's account's `capabilities` allow it, read from `ObserveSyncStatus`.
    - Each outcome is switched exhaustively. `TOO_MANY` carries no number, so the app words it from the row's
      `network_name`: "You can only pin as many chats as <network> allows."
    - Android: long-press starts selection mode, as WhatsApp Android does (22 (g)), by the account's capabilities:
      Pin, Mute, Archive, then More holding Mark as unread (or read); inside the archive, Unarchive and More. Delete
      joins in a later slice once `DeleteChat` (V2-320) is served. No row swipes: WhatsApp Android has none.
      `TOO_MANY` is worded as on iOS.
    - Done when model and view model tests over the fakes show each command and outcome, and the snapshots and the
      art director pass.
    - Must not change: `ChatListRow`, the list's motion; on Android, the list's keys or item animation.
11. **The core starts a new chat** (CH-14). Core. **V2-252**, core engineer, big model for custody: the contact key
    is a phone number, and a resolve error can quote it, so every error is wrapped as sensitive. Needs V2-177.
    - `StartChat`, its request and its outcomes are already declared in `contacts.proto`; only the capability is new.
    - A schema commit first: `AccountCapabilities.start_chat`, set when the connector implements contact listing and
      identifier resolution. This creates the message if slice 7 has not.
    - `ContactService.StartChat` in `core/contact/contact.go`, through `provisionutil.ResolveIdentifier` with
      `createChat`. Its refusals are `NOT_ON_NETWORK` and `UNREACHABLE`, classified once.
    - Recipes `add-core-service` and `add-test`.
    - Done when a flow test over the WhatsApp harness starts a chat with a contact who has none, and its row is in
      `ObserveInbox`.
    - Must not: log the contact key, which is a phone number.
12. **The new chat, on both apps.** **V2-253**, me (one session, both apps: owner, 2026-12-09). Needs V3-04, V2-241
    and V2-252.
    - A schema commit first: `Route.NewChat` (deep link `/chats/new`).
    - Files: `ChatsScreen.swift`, and a new `ios/Packages/Features/Chats/NewChat.swift` with its model; on Android,
      `android/feature/chats`, with a new `NewChatScreen.kt` and its view model.
    - Change:
      - a compose button at the top right of Chats, shown while any account has `start_chat`;
      - one such account opens its picker, and several first ask which account, by name and network;
      - the picker lists `ObserveContacts` with a search field (R-6);
      - picking sends `StartChat`, and `Started` replaces the picker with `Route.conversation` (on Android,
        navigates to the conversation).
    - Done when model and view model tests show both outcomes, and the snapshots and the art director pass.
    - Must not: list contacts in the app beyond what the core streams.
13. **Merged into slices 5 and 6** (V2-267, dropped 2026-12-09): one session builds both apps.
14. **Merged into slice 10** (V2-258, dropped 2026-12-09): one session builds both apps.
15. **Merged into slice 12** (V2-260, dropped 2026-12-09): one session builds both apps.
16. **The list's size is the request's.** Core. **V2-240**, core engineer. Needs V2-235.
    - A schema commit adds `ObserveInboxRequest.limit`, `count.inboxPage` in `schema/design/tokens.yaml` (start at
      500), and RFC §5.5's `ObserveInbox` row.
    - The core deletes `inboxLimit`. A request with no limit is refused at the boundary. iOS `InboxModel` asks for one
      page.
    - `BenchmarkInboxOfManyChats` runs at one page and at 3000. Both numbers go in the commit body and under the
      Observe line.
    - Done when a store test shows a grown limit listing more of a 3000-chat list, in order.
    - Must not change: the order or the row.
17. **Pictures and badges, on both apps.** **V2-417**, me (one session, both apps: owner, 2026-12-09). Needs V2-303
    (`media-and-chat-info` slice 5, the row's `avatar_path`), V2-416 (slice 26), V3-04, V2-241 and V2-306
    (`android/media`).
    - Files: the design system's `Avatar` and `ChatListRow`, and the list's model, on each app.
    - The avatar is the row's `avatar_path`; the badge is one `FetchMedia(network_icon)` per network. Each file is
      scaled with `CGImageSource` thumbnails at the avatar's size, through one decode function promoted from
      `ios/Packages/Media`'s `Photo.swift` (rule of two), after the core's pixel cap check (T5).
    - Android: `Avatar.kt` and `ChatListRow.kt` take a decoded image and a badge; `ChatsViewModel` decodes with
      `ImageDecoder` at the avatar's size, through one decode function in `android/media` (the media cells reuse it).
    - Pictures arrive without moving anything (C146): the initials (the owner's ruling) stay until the picture is
      ready. A vanished path or a refused fetch draws the initials, and the next update tries again.
    - Done when the boards (Roborazzi previews on Android) show a picture, a badge and both, a model test and a view
      model test show the swap and one badge fetch per network, and the art director passed them.
    - Must not: bundle a network's logo in an app, keep a second cache, or log a path.
18. **Spaces in the list: the core** (CH-14's pills). **V2-265**, core engineer. Needs V2-238 and V2-239.
    - Schema commit:
      - `ObserveInboxRequest.space_key`, where empty means All;
      - a `Space {key; name}` case in `InboxCount`'s oneof;
      - RFC §5.5's `ObserveInbox` row.
    - With a key, `ListInbox` holds the Space's chats in the list's order, read through slice 23's reader. Archived
      chats stay in the archive alone. `ObserveInboxCounts` adds one row per Space, counting its unread chats by the
      archive row's rule.
    - Bench: a Space of 1000 chats named one by one. If it reads slower than twice the All read, stop and record it.
      A table is the ruled fallback, and I decide on it.
    - Done when store tests show a Space's view, a chat in two Spaces, an unassign dropping a chat at once (C12), and
      the counts.
    - The pills themselves are slices 28 and 31.
19. **The list in the jank harness, and the Observe measurement.** **V2-266**, me. Needs V3-04 and V2-241.
    - Add a list case to `ios/Benchmark` and to `android/benchmark`: 1000 rows, an arrival moving a chat to the top
      every 500 ms, at the top and scrolled halfway.
    - Run it during a full sync of another chat. On a test phone, measure the inbox's re-reads as a share of one core.
    - The ruling's bar: a filter is proposed only past 5% of one core or out of the jank budget. Measure what a
      "wrote a `chat` row" filter would spare, given that the `message_seq` trigger writes `chat` on every insert.
    - Done when both are measured, with the numbers in the commit body and under the Observe line.
    - Must not: change product code to pass it. A miss becomes a slice here.
20. **A chat's draft in its row, its time and its place.** **V2-274**, me. Needs V2-199 (`conversation` slice 3) and
    V2-237; 29 (i) is answered.
    - `InboxPreview` gains a `Draft` case (`SENSITIVITY_CONTENT`) the core fills from the draft table, and both rows
      draw "Draft:" in the accent colour, then the text, with no ticks.
    - The draft table has no time (`revision` is a counter), so a migration adds `saved_ts`, written by `SetDraft`.
      The row's time and the order use the later of the chat's `sort_ts` and `saved_ts`, read in the query and never
      written to `chat`, so clearing the draft restores both. Pinned chats keep their order.
    - A chat with no activity keeps its own second line, and its draft still sets its time and place.
    - Done when store tests show the preview, the move and its undoing, the bench before and after is in the commit
      body, and both boards and the art director pass.
21. **Prove it** (V3-04's old done; the product steward with me). **V3-14**, `gate: G4`, moved off V3-04.
    - Record every item of the Outcome on the owner's iPhone build and an Android device beside WhatsApp, linked from
      the chat parity rows CH-1, CH-2, CH-13 and CH-14. The second sender is the owner's own account (H14), asked for
      as one Owner step in the digest.
    - Done when every row has an evidence link or a slice here for its gap, and the art director passed it.
    - Needs V1-23, `linking`'s V2-398 and V2-399, `sending` slice 16 (V2-193), `conversation`'s V3-05, and slices 1
      to 20 except 18, plus 24 to 27, 29 and 30.
22. **What WhatsApp's list does, checked on the emulator.** **V2-236**, the product steward.
    - Seven questions, (a) to (g), each answered here under Design with its screenshot:
      - (a) the marked-unread mark;
      - (b) ticks in a right-to-left row;
      - (c) a voice note's length at the largest text;
      - (d) a chat with no message;
      - (e) a move while the reader is scrolled;
      - (f) what the Archived row counts;
      - (g) the swipe and long-press actions.
    - Slices 3, 4, 5, 6, 10, 13 and 14 build on the answers. The slower checks are slice 29, so these close quickly.
    - (e) and (f) need a second sender: the owner's own account, by the owner's ruling (H14). V2-236 has set up the
      groups and parks on the owner's send; slices 5 and 13 wait on it, slice 3 no longer does.
23. **One reader of the held state names a chat's Spaces.** Core. **V2-239**, core engineer.
    - In `core/store`, beside `funded.go`, built as `NewFunded` is, over `ReadHeldState`'s `GetStateResponse`.
    - It reads two ways: the Spaces holding a chat, as a list of (key, name) in `GetState`'s order, and a Space's chat
      keys, under Select All too.
    - `history-ring`'s `ChatRow` and `suggestions`' `space_name` read it too; their owners add V2-239 to their
      tickets' needs.
    - Done when L1 tests show two Spaces, Select All, none, and nothing held.
    - Must not: add a table, call the server, or log a key or a name.
24. **The list grows a page at a time, on both apps.** **V2-261**, me (one session, both apps: owner, 2026-12-09).
    Needs V2-240, V3-04 and V2-241.
    - When the last row comes within half a page of view, the model (on Android, `ChatsViewModel`) asks again with
      `limit` grown by `count.inboxPage`. It cancels the old subscription after the new snapshot lands.
    - Done when a 3000-chat fake list grows to its end on each app.
25. **Merged into slice 24** (V2-263, dropped 2026-12-09): one session builds both apps.
26. **The network's logo reaches the row.** Core. **V2-416**, core engineer. Needs V2-300 (`media-and-chat-info`
    slice 4).
    - A `bridge.Network` field holds the package's embedded logo (a PNG), added with its `add-network` step (approved
      by the ruling on `linking`'s `app_url`).
    - `InboxRow.network_icon` carries a reference the core mints per network, which `FetchMedia` serves by writing the
      embedded file once to `<data>/logos/`, outside the media cache: it belongs to no chat, so no `media` row, sweep
      or Clear sees it. `BridgeName.NetworkIcon` is never fetched.
    - Done when a flow test fetches the WhatsApp logo through the row's reference.
    - Must not: change the cache's erase or sweep, or name a network in `core/inbox` or `core/media`.
27. **A call or a group event in the row.** **V2-269**, me. Needs V2-254, V2-256, V2-273 and V2-237.
    - The core takes a `CALL` or `EVENT` row as the preview, and moves the chat for it, where 29 (j) says WhatsApp
      does. `NOTICE` rows stay out.
    - 29 (j) is read from the owner's own account ringing the test number and leaving a group (the owner's ruling,
      H14), so this slice waits on that answer and builds nothing on this file's belief.
    - Both `SummaryLine`s word each kind with WhatsApp's glyph. One event-wording function per platform is shared with
      `conversation`'s slice 18.
    - Done when store tests and both boards show a missed call and a group event, and the art director passed them.
28. **The Space pills, on both apps.** **V2-422**, me (one session, both apps: owner, 2026-12-09). Needs V3-04
    and V2-241; slice 18 is built.
    - `spaces-and-billing`'s "Where a Space is reached" answers what the bar shows: All, each Space, then "+". "+"
      opens New Space, which this slice does not wait for, so "+" is slice 32 and `PillBar`'s add button becomes
      optional; until slice 32 there is no bar with no Space.
    - A `PillBar` (R-7) under the title (the search field joins above it in `search`'s slice), each Space's pill with
      its `unread_chats` (the owner's ruling: chats with unread). No bar with no Space.
    - A tap or a sideways swipe switches the list's `space_key`. The Archived row shows under All only (the owner's
      ruling: an archived chat stays in the archive alone). A selected Space that goes falls back to All (C12).
29. **WhatsApp's pins, drafts, calls and archived arrivals, checked on the emulator.** **V2-273**, the product steward.
    - Four questions, answered as slice 22's are:
      - (h) the pin order and the pin limit's words;
      - (i) a draft in the row;
      - (j) a call or a group event as the newest item;
      - (k) an archived chat getting a message.
    - Slices 7 (the refusal's words), 9, 20 and 27 build on the answers.
    - (h) and (i) are answered, so slices 9 and 20 no longer wait on it. (j) and (k)'s real arrival come from the
      owner's own account (H14): the ticket adds it to a test-number group and asks, as one Owner step in the digest,
      for an unanswered call, the owner leaving a group, and a message into an archived group with "Keep chats
      archived" on and then off. It runs after V2-236, which holds the same emulator for its own send.
30. **Merged into slice 17** (V2-419, dropped 2026-12-09): one session builds both apps.
31. **Merged into slice 28** (V2-423, dropped 2026-12-09): one session builds both apps.
32. **New Space from the pill bar, on both apps.** **V2-535**, me (one session, both apps: owner, 2026-12-09),
    needing V2-447, V2-451 and V2-422 (V2-536 merged into it, dropped 2026-12-09). `spaces-and-billing`'s
    `Route.NewSpace` is its slice 8 (V2-447) and its New Space screens its slice 13 (V2-451, both apps).
    - Both apps: `PillBar`'s "+" last, always shown, also with no Space (then the bar is All and "+"), pushing
      `Route.NewSpace`. This reverses slice 28's "no bar with no Space"; its no-Space preview is re-recorded.
    - With no server (`NO_SERVER`) "+" is not drawn, as Settings draws no Spaces row: New Space cannot create a
      Space without the server. With no Space too, there is no bar.
    - A Space starts free with its link minted (owner, 2026-12-08), so New Space ends on a Space that exists whether
      or not it is upgraded; Chats waits on no purchase. Back in Chats, the selected pill stays as it was and the new
      Space's pill arrives from `ObserveInbox` like any other.
    - Must not: read `ObserveSpaces` or hold a Space in the app; change New Space or what it ends on.
    - Done when previews show All and "+", Spaces then "+", and no server with no Space; a model test shows "+"
      pushing `Route.NewSpace` and no "+" under `NO_SERVER`; the art director passed them.
33. **A liminal Space's view shows the upgrade banner, on both apps.** **V2-546**, me (one session, the core's two
    fields and both apps: owner, 2026-12-09), needing V2-540, V2-440, V2-447, V2-422 and V2-451. `spaces-and-billing`'s
    hand-off of 2026-12-10 (G2): its `UpgradeBanner` is its slice 30 (V2-540), `SpaceUsage` its slice 2 (V2-440), the
    `SpacePlan` route its slice 8 (V2-447) and the Plan screen behind it its slice 13 (V2-451).
    - Schema commit first: `InboxView.Space` gains `needs_upgrade` (the held `SpaceUsage.state` is unpaid) and `owned`
      (the caller's `Space.role` is owner). The core fills both through slice 23's reader (`NewSpaces`, `SpaceRef`)
      into the Space rows of `ObserveInboxCounts`. No usage, or an unspecified state, needs no upgrade. `SpaceRef.Owned`
      is also `history-ring`'s V2-545's: whichever lands first adds it, and the other uses it.
    - Both apps: in a Space's view whose row says `needs_upgrade`, `UpgradeBanner` heads the list (a header, not a
      row) with that one Space; its Upgrade, which the component shows to the owner alone, pushes
      `SpacePlan(space_id)`. Never under All or in the archive. When the Space is upgraded the banner goes and the
      selected pill stays.
    - With no server (`NO_SERVER`) the held state is empty, so there are no pills, no Space view and no banner; no
      `NO_SERVER` branch is added.
    - Must not: read `ObserveSpaces` or hold a Space in the app; write a banner string or an ownership check of its
      own; change `UpgradeBanner`, the pills, "+" or the list's motion.
    - Done when store tests show both fields by state and role, both apps' previews show the owner's and a member's
      banner, a paid Space and All with none, model tests show Upgrade pushing `SpacePlan` and the banner going on an
      upgrade, and the art director passed them.
