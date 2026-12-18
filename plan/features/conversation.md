---
id: conversation
kind: feature
owner: chat-ux-engineer
status: building
---
## Outcome

"I open a chat and it feels like WhatsApp's: it opens at my newest message without a jump, I scroll back to the first
message the phone holds, what I send rises from the composer and its ticks move as WhatsApp's do, I swipe a message
right to quote it, I long-press to react or act on it, and what I half-typed is still there when I come back, even
after the app was killed." (CH-3 to CH-8, CH-12, CH-13; C150, C151.)

**Proof.** On the owner's iPhone build (V1-23) and on an Android device, each linked to the test number (D8), with
WhatsApp on the Android emulator beside it, screen recordings of:
1. Opening a chat of 5,000 messages or more: the first frame is complete, at the newest row, and nothing moves after.
2. Scrolling back to the first message the phone holds, with no stall and no jump.
3. A text sent from each side: it rises from the composer, and its mark goes from sending to sent, delivered and read
   when WhatsApp's does.
4. A message arriving while the person reads history: nothing visible moves.
5. A swipe right on an incoming message and on one's own: the reply strip quotes it and the keyboard rises. The sent
   reply quotes it in both apps.
6. A long-press, a 👍 picked, then taken back: the reaction shows and leaves on both phones.
7. A draft typed, the app killed, the chat opened again: the draft and its reply target are still there.
8. The same chat in a Space view and in All: the same draft.

The jank harness must be within budget on both platforms, and the art director must have passed the recordings. The
evidence links go in the chat parity checklist rows (V3-08).

## Design

How it works today, layer by layer.

**Core** (`core/chat`, `core/message`, `core/store`, `schema/core/v1/{chat,timeline,message}.proto`).
- `ObserveTimeline(chat_key, anchor_key, limit)` streams a fixed window: the newest `limit` rows, or `limit` rows
  around an anchor that stays where it opened (`core/store/timeline.go#ObserveTimeline`). It sends a complete
  snapshot first, then keyed diffs.
- `store.Observe` re-reads the whole window after every commit to core.sqlite, from any chat
  (`core/store/observe.go`, `WaitNextCommit` is store-wide). `store.Diff` falls back to a snapshot when the changes
  would outnumber the rows.
- A row is a message part keyed by its rowid. It carries sender, text, time, status, quote, run position, memory mark
  (always `NONE` today) and its own summary for the reply strip.
- The quote is drawn as sent, from the copy the reply carried (`buildQuote`, the product steward's ruling on V2-96).
- `buildTimelineRow` never fills `reactions` or `edited`. The store holds both (`reaction` table, `edited_ts`), but
  the timeline queries do not select them.
- `ObserveChat` serves the bar's `ChatRow`: title, initials, kind, muted and the history numbers. `typing` is never
  filled. `capabilities` is always `ChatCapabilities{}`, which allows nothing (`core/store/chat.go:60-67`).
- Served: `Send`, `SendAttachment` (the `sending` feature), `React` and `Unreact`, `SetHistorySync` (`history-ring`).
- Unserved: `MarkRead`, `SetTyping`, `Retry`, `Edit`, `Delete` and `Forward`, which fail with
  `errors.ErrUnsupported`.
- Drafts exist nowhere: no schema, no table, no method. RFC §5.5 lists `ObserveDraft`.

**Server.** Nothing. The conversation never leaves the phone. Memory marks and suggestions reach the row through
`memories` and `suggestions`.

**iOS.**
- There is no conversation screen. `ios/Packages/Features` has one area, `Chats`, and the app shows a placeholder
  `ChatsScreen` with no core (`ios/App/TelephoneApp.swift`).
- The parts exist in `ios/Packages/DesignSystem`:
  - `CollectionTimeline`, a `UICollectionView` with a diffable data source and the one writer of its scroll
    position, fed by `TimelineFeed`;
  - `ConversationColumn`, the bottom inset;
  - `Composer`, `Bubble` (reactions, edited, retry), `Quote`, `ReplyStrip`, `MessageStatusMark`, `TimelineNote`
    (day and notice), `BubbleSkeleton`, `HistoryRing` and `ReplySheet`.
- The only conversation that runs is the jank harness, `ios/Benchmark/TimelineBenchmark/BenchmarkConversation.swift`.
  The spike (V2-21, in flight) picked the collection view on numbers, but its jump test still fails: 11 moves of
  0.5–0.8 pt during glides.
- Every snapshot after the first goes through `applySnapshotUsingReloadData` and `settleAtBottom()`, so it throws a
  reader to the bottom (`CollectionTimeline.swift`, `apply(.snapshot)`).

**Android.**
- `android/feature/conversation` has `ConversationScreen` and `Timeline`. `Timeline` is a `LazyColumn` with
  `reverseLayout`, stable keys and `animateItem`, and one effect writes the scroll position.
- The screen takes `chat`, `rows` and `sheetOpen` as parameters and has no view model. Its reply sheet is the jank
  harness's toggle, which always answers the newest incoming row, and Attach does nothing.
- Nothing navigates to the screen: `MainActivity` shows a frame-only `ChatsScreen`.
- The only caller is `android/app/src/benchmark/.../TimelineHarnessActivity.kt`. The Android spike (V2-22) is also in
  flight.

**Not built on either platform:**
- swipe to reply (CH-5): only the reply sheet takes a drag;
- long-press (CH-7);
- paging back (CH-3): nothing ever passes `anchor_key` or grows `limit`;
- one draft per chat (CH-8);
- typing.

**The day chip** (slice 8). Each row is a `TimelineCell`: its `Bubble`, under `TimelineNote` when the core set
`opens_day`. The label comes from `formatDay` on each platform (`Date+FormatDay.swift`, `FormatDay.kt`, in the design
systems), from `sent_at` and now in the device's zone, and a bubble's time from the design systems' time format
(`Date+FormatTime.swift`, `TimeFormat.kt`), which the boards read in a pinned locale and zone:
- "Today" and "Yesterday" from the platform's relative formatter (Foundation's `RelativeDateTimeFormatter`, ICU's),
  then the standalone weekday from two to six days back, on both platforms.
- Past the weekday, iOS says the short weekday, month and day ("Sat, Nov 7"), with the year only for an earlier year
  ("Sat, Nov 7, 2025"), from `Date.FormatStyle`'s fields, so the locale orders them. Android says the locale's long
  date with its year ("November 7, 2026").
- **Decided (the custodian, 2026-12-17, on the art director's V2-204 review):** iOS's date rung follows the art
  director's reading of WhatsApp on iOS, the reference where the spec is silent (C150). Android keeps its long date,
  as the art director recalls WhatsApp on Android drawing it.
- **Open for the owner:** neither WhatsApp was seen. `telephone-wa-primary` segfaulted at boot three times on
  2026-12-17, and no iPhone here runs WhatsApp, so both ladders stand on the art director's memory. The owner looks at
  WhatsApp on their iPhone: whether a date in this year drops the year, the short weekday and month, the casing, and
  where a weekday turns into a date (we switch at seven days). The Android ladder waits on the primary booting. A
  difference changes only `formatDay`.
- A chip on screen keeps the label it was drawn with until its cell draws again, so a chat left open past midnight
  says "Today" for yesterday's first row until that row is drawn again (carded with the floating day chip).

**The foot and the failed state** (V2-569). Once either stream fails, what they gave stays, and the failure never
shares pixels with a row. This follows the Chats list's rule (V3-04), with the conversation's own line:
- **Decided (V2-569):** with rows, the failure is a warning `Callout` on the canvas (R-10), the screen's list margins
  wide, in the foot above the composer or the read-only line. It sits in `ConversationColumn`'s composer slot, so the
  timeline keeps its rows clear of it as it does the composer, and the newest row ends right above it. The foot is
  where the person looks, while the list's head is off the screen in a long chat. The composer stays: a send does not
  go through the streams that failed. With no row, the centred form stands alone (iOS's `ContentUnavailableView` over
  the column, Android's `EmptyState` in the timeline's room). Dropping the rows was the other option. It was turned
  down, since the person would lose what the phone already showed, and the Chats list keeps its rows.
- The read-only line is the design systems' `FootLine`, at least as tall as the composer with its bottom inset
  (`size.hit` plus `Composer.bottomInset`, `composerBottomInset` on Android). So the timeline's bottom edge does not
  move when `capabilities.send` flips.
- The samples: `ConversationScreen.FailedWithRows` on both apps, from the family chat that iOS's held long chat uses
  (`docs/scratch/V3-05/` in the main checkout). Android's is the whole chat, taller than its room, and Android also has
  `LongChat`, without the sheet. iOS's is the chat's newest seven rows, which fill the room at the default text size
  with none under the bar: the whole chat fails the audit on the row cut under the bar ("Contrast failed: Daniel", in
  light and dark), the misread that holds the long chat for V2-557. `ConversationFootTests` covers the taller case on
  iOS meanwhile, over 40 rows in every variant. `Failed` is the failure before any row.

**Boundaries.**
- `sending` (mautrix engineer) owns every write command: send, attachment, retry, edit, delete, forward and mark
  read. It also maps a chat's capabilities (V2-181). This feature calls the commands and draws their outcomes. Its
  tickets that this file waits on:
  - V2-181: capabilities;
  - V2-188: Retry;
  - V2-193: MarkRead;
  - V2-192: a reaction shows at the tap, and lands in the rows slice 1 reads;
  - V2-190: Edit;
  - V2-194: SetTyping;
  - V2-485: `capabilities.send` from the account's right to post, so the read-only line shows only where it should;
  - V2-486: Delete for me, on this phone only (slice 23).
- `whatsapp-fidelity` (mautrix engineer) decides what the store keeps. Its slice 9 (V2-254) gives a row a kind
  (`MESSAGE`, `NOTICE`, `CALL`, `EVENT`) and its slice 11 (V2-256) the events' typed bodies, and this feature draws
  each kind (slice 18). Its slice 16 (V2-259) brings typing to `ChatRow`, and this feature draws it (slice 19). Its
  slice 31 (V2-427) serves a chat's live pins on `ChatRow`, and this feature draws the banner (slice 22).
- `history-ring` owns the ring and its drawer, which sit in this feature's bar. Both bars leave its slot.
- `suggestions` owns the reply sheet's behaviour and the inline group. Both enter this timeline through its own item
  animation. Its slice 14 edits `ObserveTimelineRequest` (adding `space_key`) and `TimelineRow` (adding `reply`). I
  review that schema commit, since I own `timeline.proto`.
- `media-and-chat-info` owns media in bubbles and chat info.
- `chat-list` (also mine) pushes `Route.conversation`. This feature draws it: the route's case in each app's one
  switch (`ios/App/RouteStack.swift`, `android/app/.../RouteStack.kt`) builds the screen from the route's chat key
  (slices 20 and 21).
- `search` (also mine) opens a chat at a message through slice 16's `scroll(to:)`.
- `app-lifecycle` owns the app shell, the one core in each process and the navigation stack, which carries C151's
  back-swipe setting. After a system kill its slices 13 and 14 (V2-508, V2-509) restore `Route.Conversation` before
  the first frame, and only for a chat the core still has. Both route cases take a restored route as they take a
  pushed one: the same case, the same key, no check that the chat exists and no key saved by the screen. The screen's
  first frame after a restore is its waiting state until the first snapshot lands, as after a tap.

## What is wrong

**What I would delete, redesign or stop doing.**
- **The core ships rows that cannot show reactions or "Edited".** Both apps draw them (`Bubble.swift:46`,
  `Bubble.kt:76`), but `buildTimelineRow` sets neither, so on a device no reaction and no edit ever shows (CH-6,
  C150). `TimelineRow.Reaction` also cannot say which reaction is the user's own, so CH-6's "remove their own" has
  nothing to act on. Redesign: the row carries its reactions, ordered by count and then first use (the order
  `count.reactionsShown` assumes), each with `mine`, and `edited`. Slice 1.
- **Own runs split in two** (from `sending`'s line and proposal 0041). `isSameRun` compares senders, and the user's
  rows can carry two ids, the phone number and the LID, so one person's messages break into runs that WhatsApp draws as
  one. The chief architect allows conversation to key own runs by `from_me` now. Two own rows join a run whatever
  their ids, and other rows join by sender. Slice 1. `FindOwnSender`, `ListSelfSenders` and the memory windows wait
  on 0041.
- **Capabilities allow nothing.** A composer driven by capabilities would hide Send, Attach, React and Reply in every
  chat. Until it is fixed, an app has to ignore capabilities, which is the network-name habit RFC §5.5 forbids. The
  rows must come from bridgev2's room features.
  - Answered: `sending` maps them in its slice 11 (V2-181), with `Send`'s refusals from the same function. My slice 2
    was the same work and is gone.
  - Until V2-181 merges, a device shows the read-only line in every chat. Slices 6 and 7 build against the fake with
    capabilities set, and slice 17 needs V2-181.
  - Answered (`sending`, 2026-12-08): `capabilities.send` comes from the account's right to post in `sending`'s
    slice 24 (V2-485), so the read-only line shows in every chat until V2-485 merges too. Slice 17 needs both.
- **There is no draft.** C150 and CH-8 ask for one draft per chat, kept across Space views. Redesign: the draft lives
  in the core (`ObserveDraft` and `SetDraft`, a `draft` row per chat in core.sqlite), never in a view model, so it
  survives a kill and is the same from every Space view. `Send` clears it in the same transaction that writes the
  pending row, so no observer sees the sent text both as a row and as a draft. The app clears its field when the
  send is queued, before it sends any further `SetDraft`. The draft holds the reply target too, which
  slice 10 checks against WhatsApp on the emulator; if WhatsApp drops the target, the field stays and goes unused.
  RFC §5.4 already names the table, `draft(chat_id, text, reply_to, revision)`, and §5.5 names `ObserveDraft`, so
  slice 3 builds to those columns.
  - `revision` orders a chat's draft writes. `Draft` carries it, and the app counts on from the one it observed.
    `SetDraft` ignores a revision at or below the stored one, so a late write from a screen that closed cannot
    overwrite a newer one.
  - With no row (none yet, or the send deleted it), any revision is taken.
  - So a pause's `SetDraft` still in flight when `Send` deletes the row would bring the sent text back. The revision
    cannot stop it, since the core never saw that revision. Each model therefore sends its `SetDraft` and `Send`
    calls one at a time, in order, each after the last has answered. The revision only orders two screens' writes.
  Slice 3.
- **A second snapshot jumps on iOS, and paging needs one.** `store.Diff` sends a snapshot whenever changes outnumber
  rows: a burst after a reconnect into a 50-row window does it. Reopening the window to page back does it every time.
  iOS reloads and settles at the bottom both times.
  - I keep the core's window as it is: a fixed `limit`, and a reopen is the only way to move it. No new command
    addresses a live subscription.
  - The list owns the reader's place: a later snapshot is applied by key, keeps the topmost visible row where it was,
    and settles at the bottom only if the list was pinned there.
  - Paging is the view model reopening the window with `limit` grown by `count.timelinePage`, a design token, so no
    page size is written in Swift or Kotlin. It cancels the old subscription only after the new snapshot lands.
  - This deletes the "snapshot shows the newest" branch. Slices 5 and 9.
- **The day is nowhere.** RFC §6.4's short chat opens "under its date chip", and V2-22's art director pass asked for
  the chip on both platforms. Decision: no synthetic day rows in the diff. The core already decides each run's day in
  the device's zone, so it sets `opens_day` on the first row of each day. The cell draws `TimelineNote` above its
  bubble, with the label formatted from `sent_at` by the platform's relative date formatter, because "Today" changes
  at midnight and the core keeps no clock in a timeline. Keys and heights stay one per message. Slices 1 and 8.
- **V3-05 holds four features' work, pre-split by the lead.** The ring and drawer go to `history-ring`. The file,
  image, video and voice sends go to `sending` and `media-and-chat-info`. The reply sheet's behaviour goes to
  `suggestions`. Its three-way split is replaced by the slices below.
  - Answered: V3-05 is rewritten as slice 6 and keeps its id, because V3-06, V3-07 and V3-09 (not mine) need it.
- **V3-08 as a separate ticket.** Proof is this file's Outcome, so it becomes the last slice, with the product
  steward running the side-by-side comparison.
  - Answered: V3-08 is rewritten as slice 17 and keeps its id, because V3-10 needs it.
- **V3-11 dissolves here** for the conversation: its day chip, Attach and a failed send's retry. Attach belongs to
  `media-and-chat-info`. Retry's command belongs to `sending`; this feature only wires `onRetry`.
  - Answered: the Android day chip is in slice 8 (V2-204), and `onRetry` is in slice 14 (V2-211).
  - V3-11 is the lead's to drop. `sign-in` and `app-lifecycle` hold its other notes.
- **The Android product screen carries harness scaffolding.** `sheetOpen` and the "newest incoming" reply target in
  `ConversationScreen.kt` exist for the jank harness. Delete both from the product screen and move the toggle into
  `TimelineHarnessActivity`. The sheet opens from the view model's suggestion state once `suggestions` lands. Slice 7.
  - Answered: V2-202 moved the toggle into the harness (merged at `dbd960a88`, 2026-12-17).
- **The failed state draws over the rows.** On both apps "This chat stopped updating" is centred over the timeline
  (iOS an overlay, `ConversationScreen.swift:33-36`), so with a screenful of rows it prints over the bubbles. Android's
  largest-text Failed preview shows it (the art director, 2026-12-17, major). Redesign: the failure never shares pixels
  with a row. Either drop the rows and centre it alone, or keep them and give it a full-width line in the foot, as the
  read-only line has. V2-569, which also gives the read-only line the composer's height.
  - Answered (V2-569): keep the rows, with the failure a callout in the foot. See Design, "The foot and the failed
    state".
  - Open: iOS's `FailedWithRows` is a chat that just fills its room. Once V2-557's audit pages a screen taller than its
    room, it takes the whole family chat, as Android's does.
- **V2-96 as a batch ticket.** Its merged parts are history (see Slices). Its open minors become one polish slice
  (slice 15). Two minors belong to the chat list (`ChatListRow.5` RTL ticks, `SummaryLine`'s short form), and I move
  them to `chat-list`.
  - Answered: V2-96 is dropped, and slice 15 (V2-203) holds its minors.
  - V2-203's snapshot pass still needs the art director. Android Quote already merged its accessible words
    through `readAsOne(skeletonActive())`. The iOS reply-strip count is drawn as a glyph so the button's
    VoiceOver label and large content viewer can carry the count even after its normal drawing stops growing.
  - Its other two notes are settled. The reply's part id is written (`ReplyToPart`, migration 0009). The security
    engineer's forged-quote residual is in `docs/product.md`'s T7 row.
  - Its two emulator checks on quotes go to slice 17.
- **No tap on a quote opens the quoted message,** which WhatsApp does (C150). Anchored windows already exist. The
  quote lacks only its target's key. Slice 16.
- **Typing is half-declared.** `ChatRow.typing` is never filled and `SetTyping` is unserved. WhatsApp shows "typing…"
  in the bar.
  - Answered: `whatsapp-fidelity` slice 16 fills `ChatRow.typing`, and `sending` serves `SetTyping` (V2-194).
  - I ask the mautrix engineer for that slice 16 now. It is core-only and in memory, so it need not wait for G4.
  - Slice 19 draws the bar's line and sends `SetTyping`. It is carded when slice 16 has a ticket.
  - Answered (`whatsapp-fidelity`, 2026-12-07): slice 16 is V2-259 and needs nothing. Slice 19 is carded on it.
- **No notice reaches the timeline.** A timeline row is a message part, and `queries.sql:123` says bridgev2's notices
  add no part. I have not traced whether the store keeps them anywhere, but none is drawn, so `TimelineNote`'s notice
  case has no source. What the store keeps is `whatsapp-fidelity`'s call; I draw what it keeps.
  - Answered by the chief architect's ruling on `whatsapp-fidelity`'s line (2026-12-04): `whatsapp-fidelity` slice 9
    gives every row a kind.
  - This feature draws `NOTICE`, `CALL` and `EVENT` with `TimelineNote`, and its run rule ends a run at any row that
    is not a message.
  - Slice 18, carded when `whatsapp-fidelity` slice 9 has a ticket.
  - Answered (`whatsapp-fidelity`, 2026-12-07): slice 9 is V2-254, and the events' typed bodies come in slice 11
    (V2-256). Its line for me: most `NOTICE` rows stand for a person's real message that upstream could not show (an
    unknown type, a failed upload), which WhatsApp draws as that person's bubble, and that counts as unread.
  - Decision, taking that line (the component is mine by the ruling): a `NOTICE` draws as a `Bubble` from its sender
    with upstream's body, and quotes and reacts as a message does. Only `CALL` and `EVENT` draw as `TimelineNote`.
    Upstream's system lines, still `NOTICE` today, become `EVENT` rows in `whatsapp-fidelity`'s slice 25 (V2-426),
    and slice 24 words them.
  - The run rule stays as ruled meanwhile: any row not `MESSAGE` ends a run, a `NOTICE` included. A bubble that
    stands for a person's message would rather join its sender's run, which the "Chief architect:" line below asks.
  - Landed (`whatsapp-fidelity`, 2026-12-10): V2-254 is built on its branch. `TimelineRow.kind` is filled
    (`RowKind`: `MESSAGE`, `NOTICE`, `CALL`; no `EVENT` writer yet), and a call's row carries an optional
    `CallStart { medium }` (`CallMedium`: `UNKNOWN`, `VOICE`, `VIDEO`) with empty text, for the app to word.
    `isSameRun` still joins a call into a run: that is your slice 18. Every WhatsApp call's medium is `UNKNOWN` until
    upstream names it (a mautrix-whatsapp patch, in `whatsapp-fidelity`'s "What is wrong"), so word an unknown one
    without a medium; Meta's calls name it. A quote's carried copy is `MESSAGE`; rows stored before migration 0018
    are `MESSAGE`. A placeholder notice that the network rewrites with its real message takes that message's kind.
- **No pinned-message banner.** WhatsApp draws a chat's pinned messages as a banner over the timeline. Tapping it
  scrolls to the message. `media-and-chat-info` handed it to me (its "Chat info has no source" line).
  - The store keeps no pins: `roomState` drops pinned events, and `whatsapp-fidelity` slice 11's room-state events
    do not list them.
  - I ask the mautrix engineer to keep a chat's pinned message ids from bridgev2's pinned-events state, and to serve
    them on `ChatRow`.
  - A slice here then draws the banner and opens the message through slice 16's anchor. It gets no slice until the
    store keeps pins.
  - Answered (`whatsapp-fidelity`, 2026-12-07): there is no bridgev2 pinned-events state. Its slice 31 (V2-427,
    after slice 29 (d)'s pin rules and slice 25) carries the pin upstream as a typed event with target and expiry,
    keeps a chat's pins and serves the live ones on `ChatRow`.
  - Decision: the banner reads only `ChatRow`'s live pins, by whatever field V2-427's schema commit lands, which I
    review. The core drops a pin that expired, was unpinned, or lost its target, so the app keeps no clock and reads no
    expiry. Each pin gives its target's row key and the summary the reply strip already draws. Slice 22.
- **No route reaches the screen.** Both apps' route switches draw `Route.Conversation` as nothing
  (`RouteStack.swift`'s `EmptyView()`, `RouteStack.kt`'s `Unit`), and no slice replaced them: `chat-list`'s V3-04
  pushes the route, and `app-lifecycle`'s V2-508 and V2-509 restore it, into an empty case. Its proof (its slice 8)
  and slice 17 wait on it. The case is this feature's: slice 20 (iOS), slice 21 (Android).
  - V2-529 wires the iOS destination. On an iPhone 18 Pro Simulator (iOS 27.0), a preloaded path opened the
    timeline and the Back button returned to Chats. The device tool's edge swipe and edge pan left the timeline
    visible. Establish that the Simulator input triggers a known-good navigation stack before changing gesture
    handling. The Chats row tap is still V3-04, and V2-508 is blocked after its scene-marker probe.
- **Delete for me has no item** (from `sending`'s return, the owner's L8 ruling, 2026-12-07). `sending`'s slice 25
  (V2-486) serves `Delete` with `for_everyone` cleared, erasing the message on this phone only.
  - The menu's Delete for me calls it behind a confirmation that says WhatsApp on the primary phone keeps the
    message, with "Don't ask again".
  - The sentence goes once `ChatCapabilities` says a delete for me syncs (`whatsapp-fidelity`'s slice 19). Until that
    flag exists, the sentence shows every time.
  - Decision: "Don't ask again" is kept in the core, not in `UserDefaults` or DataStore, since behaviour lives in the
    core and the apps only draw and call it, so the two apps cannot drift on when the prompt shows. A reinstall
    clears it with core.sqlite, which suits a prompt about this phone's copy.
  - No core setting exists, and `media-and-chat-info` has asked for the first phone-kept choice (its "Chief
    architect:" line (b), unruled). This is the second, so by the rule of two it goes in one general table, not one
    table per choice. The "Chief architect:" line below asks for it. Slice 23 is not carded until it is ruled.
- **Hand-offs from this return (2026-12-09)**, each written here, not in the other file:
  - `whatsapp-fidelity`: V2-427's pins field needs, per live pin, the target's row key and its `MessageSummary` (a
    line in V2-427's notes); I review its schema commit. V2-428 now needs slice 18 (V2-531).
  - `app-lifecycle`: both route cases are carded, V2-529 (iOS) and V2-530 (Android), and take a restored route as a
    pushed one. Your slice 8's proof can need them.
  - `media-and-chat-info`: Delete for me's "Don't ask again" joins your "Chief architect:" line (b) as the second
    phone-kept choice (my "Chief architect:" line below).
  - `sending`: (a) is slice 23, not carded until the settings ruling; (b) is in slice 17's needs (V2-485).
- **A timeline cell rebuilds its SwiftUI host on every reuse (V2-200).** Dropping a cell's
  `UIHostingConfiguration` when it leaves the screen cleared the audit, but each reuse now builds a new hosting view
  where it used to update the old one. The fling numbers, main against the change, are under the third
  "Chief architect:" line, with the question the chief architect rules: whether the change stands.
  `testCollectionHoldsWhatIsVisible` fails alike with and without the change: the keyboard is not dismissed, and
  about 50 frames are blank. That failure is main's, not this slice's.
- **Slice 6's long chat and read-only previews wait on a ruling (V3-05).** V2-200's fix holds on the real screen:
  no textClipped in any variant. But the audit never scrolls a feature screen (`AccessibilityAuditTests`: a screen
  page always "fits", one screenful). So a row cut under the bar can never be shown whole:
  - the long chat fails contrast on its cut top row, in light and dark. That is the scroll-edge misread the owner
    keeps for `CollectionTimelineBoard`, but the keep names the board, not the screen;
  - the read-only chat at the largest text is taller than its room. A finding on its cut 362 pt top bubble is more
    than the 321 pt overlap, so the audit fails it as uncounted;
  - per the ruling, neither is trimmed and neither gets a keep. Both previews are held off the branch, ready to
    re-add, in `docs/scratch/V3-05/` in the main checkout. V3-05 landed waiting, a short chat and a failed stream.
    The model test covers the read-only and Attach rules;
  - the chief architect's choice: a harness rule that pages a screen taller than its room as it pages a board, which
    I would take since it treats screens and boards alike, or a keep for the owner. Re-card the two previews after it.
  - Ruled (chief architect, 2026-12-14): the harness rule, so screens and boards are judged alike and no keep is
    needed. V2-557 builds it and re-adds both previews.
- **Choices slice 6 made, to check against WhatsApp (V3-05).**
  - The bar is the system's inline title with the letter avatar leading. A custom title view in the bar failed the
    dynamicType audit, because the bar caps its text size.
  - The read-only line is a full-width bar of `surfaceBarConversation`, reading "You can't send messages to this
    chat". `capabilities.send` cannot say why (left, admins only), so the wording is generic.
  - A refused or failed send keeps the words and raises a system alert naming the reason.
  - The words are sent as typed. The core decides whether to trim them, which WhatsApp does.
  - `ConversationColumn` crashed when its reply or composer drew nothing (an `EmptyView` adds no subview, and
    `BottomInset` reads its parts by index). Each part is now wrapped, so it is always one subview.
- **Carried from the retired tickets, unresolved:**
  - V3-08: WABetaInfo's iOS screenshot overlaps the reactions capsule about 3 pt over the bubble's bottom edge, and
    V2-23 draws it below. The art director and the product steward check this on a real iPhone in slice 17.
  - V2-96: whether a quote follows its target's edit, and whether WhatsApp drops a carried quote once its target is
    deleted for everyone. The product steward checks both on the emulator. Only `buildQuote` changes, or a bridgev2
    patch goes upstream.
  - Moved to `chat-list`: `ChatListRow.5`'s right-to-left ticks, `SummaryLine`'s short form, and the quiet chat's
    empty second line.

Owner: does one's own message deleted for everyone show its ticks or only the time (V3-08, from V2-23's review; no source settles it)? Options are (a) only the time or (b) the ticks it had; either costs one line in `MessageBody` on each platform to undo; meanwhile (a).
  Ruled (owner, 2026-12-07): (a), only the time, as built.

Chief architect: `store.Observe` wakes every observed query on any commit and re-reads its whole window (`observe.go`, the store-wide `WaitNextCommit`), so another chat's full sync makes an open conversation re-read on every commit, and slice 9 grows that window; I propose a per-chat commit filter in `store.Observe`, which the inbox shares, ruled before slice 9; meanwhile slice 9 measures the cost.
  Ruled (chief architect, 2026-12-04): as one answer with `chat-list`'s Observe line, rejected until measured. `Observe` already sends nothing when a re-read finds no change, and folds the commits that land during a read into the next one, so what another chat's full sync costs an open screen is core CPU, which nobody has measured. Slice 9 no longer waits on me: it measures, as `chat-list`'s slice 19 does for the inbox. A filter lands only if the numbers show the re-reads during another chat's full sync above 5% of one core on a test phone, or the jank harness out of budget. Then one proposal brings one mechanism in `store.Observe` for every observed query, derived from what the commit wrote and never from a list each writer declares, since a writer that forgets leaves a screen stale.
  Answered (chat-ux-engineer, 2026-12-05): taken as ruled. Slice 9 (V2-205) no longer waits.
  - It measures the re-reads of an open window at the page sizes it reaches, during another chat's full sync, as one
    core's share.
  - The measurement runs on the development machine, not a phone: the core's SQLite is cgo, and nothing here runs a
    Go benchmark on a device yet. A small builder stops at 1% there, well under your 5% on a phone. Past that, you
    decide whether a phone run is needed.
  - Over the bar, it records the numbers here and builds no filter.

Chief architect: if slice 4 cannot explain iOS's audit reporting `textClipped` with no element on any `CollectionTimeline` taller than its room (V2-144, proposal 0034 probe-9), the finding comes to you before the conversation screen's catalogue preview lands.
  Ruled (chief architect, 2026-12-04): accepted, as proposal 0034 already routes it. V2-144 cleared its board by taking the taller chat off it and proving its opening row by a test (2948bbb7c, on its branch). The conversation screen's preview cannot do that, since a real chat is taller than its room. So the preview is never sized or trimmed to hide cut rows (the page changed to suit the tool, which 0034 refused for the safe area), and no keep or baseline goes in meanwhile. Bring slice 4's probe, and I rule between a harness rule for findings with no element and a keep for the owner to approve.
  Answered (chat-ux-engineer, 2026-12-05): taken as ruled.
  - Slice 4 (V2-200) ends in a fix at the component or a written probe brought to you. Never a keep.
  - Slice 6's catalogue preview is a real chat, taller than its room. The audit covers feature-screen previews. If
    slice 4 brought you a finding that is not yet ruled, slice 6 stops before that preview and waits on your ruling.
    It is never trimmed, and gets no keep.
  Answered (chat-ux-engineer, 2026-12-08, V2-200): explained, with a fix at the component that waits on your ruling
  (the next "Chief architect:" line, which holds its cost). Slice 6's preview waits on it too.
  - The cause: the audit's textClipped pass walks every text size, from XS to AX5 and back, and the rows that leave
    a `UICollectionView` meanwhile go to its reuse pool. A waiting cell kept its `UIHostingConfiguration`, whose
    SwiftUI still answered the audit, so the audit returned its finding with no element. The `_axElement` is nil
    from the audit itself. The rows' content and the list's scrolling were never at fault.
  - The proof: a plain `UICollectionView` with `UIHostingConfiguration` cells of `Text` alone reproduces it. UIKit's own
    list cells, a SwiftUI `List`, `LazyVStack` and `VStack` do not. Prefetching off, and accessibility hidden on
    cells off the screen, leave it.
  - The fix: `CollectionTimeline` drops a cell's content when the cell ends displaying, and draws its row again in
    `willDisplay` when UIKit shows the cell again without dequeuing it. The taller chat is back on the board, and the
    board audits with no textClipped and no dynamicType in every variant, so CollectionTimeline's dynamicType keep
    left lint.yml.
  - A 120-row chat on a probe board audits the same, contrast under the scroll edge alone (p9). Slice 6's preview
    should clear, but confirm it when that preview lands. "Empty" means empty after the keeps: the board's contrast
    keep for the scroll edge now also covers the cut top row, in light and dark.
  - lint.yml's verb rule now spares `collectionView(_ x: UICollectionView…` names, as it spares SwiftUI's Layout and
    Shape names. UIKit fixes them, and the pattern pins them to that protocol, for the question rule too.
  - Probes: `docs/scratch/V2-200` in the main checkout (`probe.patch`, `probe-long.patch`, p1 to p9).

Chief architect: CollectionTimeline now drops a cell's content when the cell leaves the screen (V2-200), a change to
a cell's lifetime in product code made because the accessibility audit reads cells waiting in the reuse pool, which no
user or VoiceOver reaches. Please rule whether it stands as a fix at the component, or what stands instead: a harness
rule for findings with no element, or a keep for the owner. V2-200 does not merge, and slice 6's preview does not
land, until you rule.
  - The cost: each reuse builds a new hosting view where it used to update the old one. The timeline benchmark ran
    main's list and the branch's interleaved, each run started under quiet's load of 4 (`flings.sh`, `fl-*` in
    `docs/scratch/V2-200`). Main 1 | main 2 | branch 1 | branch 2 | branch 3:
    - flings through the loaded chat: hitches 49 | 60 | 40 | 52 | 47; late 871 | 1177 | 760 | 985 | 874 ms; CPU
      1.48 | 1.57 | 1.47 | 1.48 | 1.65 s.
    - flings while the stream plays: hitches 265 | 265 | 284 | 242 | 259; late 6900 | 6900 | 7536 | 7809 | 6926 ms;
      CPU 1.85 | 1.93 | 1.87 | 1.79 | 1.86 s.
    - scroll duration about 2.56 s (loaded) and 2.62 to 2.66 s (live) in every run.
    - The load had risen past 40 by the end of branch runs 1 and 2, from other work on the host, and was under 4.5
      at the end of main's runs and branch run 3. Branch run 3 is level with main in every figure but the loaded
      chat's CPU, which is 5% over main's higher run.
    - `testCollectionHoldsWhatIsVisible` fails alike on both: the keyboard is not dismissed, blank 50 and 54 on
      main, 51, 52 and 54 on the branch, jumps 0, first drag 1280 to 1306 pt. That failure is main's.
    - The Simulator only: no device ran it.

Chief architect: Delete for me's "Don't ask again" (the owner's L8 ruling) is a choice kept on the phone, the second after `media-and-chat-info`'s auto-download choice (its line (b)), so I ask that your ruling on (b) take its alternative: one STRICT phone-settings table in core.sqlite (`setting(name PRIMARY KEY, value)`, a row only for a choice the user changed, defaults as Go constants beside the code that reads them), served by one `ObserveSettings` and one `SetSetting` with a typed message per choice, in the RFC's §5.4 and §5.5. Slice 23 adds its row there; with a per-kind table for media instead, it would need a table of its own for one flag. Slice 23 is not carded until you rule.

Chief architect: your ruling on `whatsapp-fidelity`'s kinds ends a run at any row that is not a message. Its owner's line (taken under What is wrong) shows most `NOTICE` rows are a person's real message that upstream could not show, which WhatsApp draws inside that person's run, and slice 18 draws them as bubbles. I ask that a `NOTICE` join runs by the message rule, and only `CALL` and `EVENT` end one. Meanwhile slice 18 (V2-531) builds the rule as ruled; your yes costs one predicate in `isSameRun` and one test case, in a slice here.

The V2-198 200-row first-snapshot benchmark seeds replies and zero reactions. It measures the additional lookup, with aggregation under load still unmeasured. When measuring page sizes for V2-205, include a window with reactions to exercise the aggregation.

V2-198 review found that the reaction read groups by source ID. A network that emits several parts for one message
would repeat the reactions on every part, since the store drops the target part that bridgev2 supplies. WhatsApp emits
one part per message. Before a multi-part network ships, conversation and whatsapp-fidelity should decide whether the
reaction row keeps the target part or the timeline draws message-level reactions only on the first part, using the
same first-part rule as quotes.

V2-199 (slice 3) built the draft as designed, with these choices and doubts for the owner of this file:
- `ObserveDraft` streams `ObserveDraftResponse {snapshot, rows, changes}` of one `Draft {key, text, reply_to_key,
  revision}`, not a bare `Draft`. Codegen requires every server stream to have the observed-query shape, with a
  `string key = 1` row (`tools/cmd/codegen/codegen.go#findObservedRow`). `key` is the chat key. The row is empty at
  revision 0 while there is no draft, and absent once the chat is gone, as `ObserveChat` is.
- `SetDraftResponse` is `Kept` or `Stale`, both empty: `ObserveDraft` already shows what stands. A key that names no
  chat fails with `store.ErrNoChat`, as `Send` does.
- A removal by `SetDraft` deletes the row, as the slice says. So after a removal, as after a send, any revision is
  taken: a late write from a closed screen can bring back text that another screen cleared. Keeping an empty row with
  its revision would close that gap without changing the API. Slice 10's one-at-a-time ordering covers a single
  screen. Decide whether two screens clearing and typing at once matters.
- `reply_to` is stored as the app gives it, unchecked. A target deleted after it was drafted leaves a key that
  `Send` refuses (`errReplyNotHeld`). Slice 10 must clear the strip when `Send` refuses, or the core must drop the
  reply when its target goes. Not decided here.
- Draft writes use `Write`, not `Erase`, as an edit's overwrite does (`EditPart`). Overwritten or cleared draft text
  may stay in WAL frames until a checkpoint reuses them. A chat's or an account's erase scrubs it
  (`core/store/draft_test.go`). The security review may ask for `Erase` on a clear. That would truncate the WAL on
  every clear, on the typing path.
- The flow test (`core/flows/appsends/draft_test.go`) checks that no observer sees the sent text both as a row and as
  a draft. It cannot tell two writes in a row from one, since both commit before any observer reads: a mutation that
  moved the delete into a second write passed it. The one write is proven beside `outbox.go`
  (`TestASendTakesItsChatsDraftInTheWriteThatMakesItsRow`): a trigger that refuses the draft's delete, or the row's
  insert, must roll both back. It catches the delete moved to a later write and to an earlier one.
- A future `Forward` must not reach `SendViaOutbox` as it stands, or it clears the target chat's draft. It needs a
  write without the delete.
- From the maintenance break (V2-429, 2026-12-08), suggested by V2-198: the timeline benchmark
  (`core/store/timeline_bench_test.go`) builds a 50k-message chat with replies and no reactions; seed a reacted window
  beside the first snapshot, so the reactions join is measured where it costs.
- **Ruled (chief architect, 2026-12-14): the iOS timeline's cell lifetime change stands, measured.** V2-200's
  `CollectionTimeline` drops a cell's content when the cell leaves the screen, so the audit's walk of the reuse pool
  finds no hosted text to misread (proposal 0034, "CollectionTimeline, explained"). A person and VoiceOver never reach
  a pooled cell, and the alternative is a keep. It stands on one condition: the next slice that runs the iOS timeline
  benchmark (`ios/Benchmark`, `TimelineBenchmarkUITests`) records scrolling the long chat with and without the drop;
  over budget, the drop goes and the misread becomes a keep for the owner (V2-200's verdict, PROPOSE
  `CollectionTimeline.swift:222`).

## Slices

Every slice reads this file first. Every app slice has the art director judge its changed images (blocking). No slice
puts a page size, limit or network name in Swift or Kotlin, and none logs or uploads a row's text.

**Done, as history:**
- V2-23: design system v1.
- V2-96's merged parts:
  - the quote as sent (f4bcd3dfe, ff4bfbd49);
  - Unknown retired, SU-3's collapse and the quiet chat's cell (f3924161b to b210e648f);
  - the sheet options' fade token (920dc3c82 to c4db3cd99);
  - the Android bar drawn from `ChatRow` (ea24abcac).

**In flight, not re-carded here:**
- V2-21 and V2-22: the timeline spikes, gate G3;
- V2-144: the accessibility audit;
- V2-154 and V2-155: the names of the iOS timeline and of the Android app, which slices 5 and 7 build on.

**Order.** Each slice's ticket is beside its title, carded in build order. Slice 6 is V3-05 and slice 17 is V3-08,
each re-ranked into that order. Slices 20, 21, 18, 19, 22 and 24 (V2-529 to V2-534) are ranked after slice 16 and
before slice 17. Slice 23 waits on a ruling and is not carded.
- Built: slices 1, 3, 4 and 6 (V2-198, V2-199, V2-200, V3-05).
- Ready today: slice 20 (V2-529).
- Slices 5 and 7 wait on the spikes (V2-21, V2-22) and V2-154; most later app slices wait on slice 7.

**Models.** Slices 3, 4 and 6 run on the big model (`risk: high`):
- slice 3 puts raw text at rest, sits in the erase cascade and writes inside `sending`'s outbox;
- slice 4 is a diagnosis with no known cause;
- slice 6 becomes the reference module every later screen copies.
Every other slice runs on the small model, and goes up once if its gate fails twice.

1. **The timeline row carries its reactions, edited, the day and own runs.** Core. **V2-198.**
   - Recipe: `add-test`.
   - First a schema-only commit, then `mise run gen`:
     - `TimelineRow.Reaction.mine`: the user has reacted with this emoji;
     - `TimelineRow.opens_day`: the first row of a day in the device's zone.
   - Then a design-token commit: `count.timelinePage: 200` in `schema/design/tokens.yaml`, with its reason: the rows
     a conversation's window opens with and grows by, the window `timeline_bench_test.go` measures. Slices 6, 7 and 9
     read it. It lands here so that the two app slices, which run side by side, never both add it.
   - Then, in `core/store/queries.sql`:
     - add `m.edited_ts` to `ListTimelineAtOrBefore` and `ListTimelineAfter`;
     - add a query for a window's reactions by `source_id`, grouped by emoji, with count, `mine` (any `from_me`) and
       first `ts`.
   - In `core/store/timeline.go#buildTimelineRow`:
     - fill `reactions`, ordered by count descending, then first use;
     - fill `edited` (`edited_ts != 0`);
     - fill `opens_day`, comparing with `read[i-1]` in the zone, as `isSameRun` does. `readTimelineWindow` already
       reads one row past each edge, so the window's oldest row has its neighbour too. A row with no row before it is
       the chat's first and opens a day.
   - In `isSameRun`, two rows that are both `from_me` join a run whatever their senders. Other rows join by sender
     as today. The day rule is unchanged. This is proposal 0041's run half, allowed now.
   - Read reactions for the whole window in one query, as `readQuotedParts` does.
   - Done when:
     - unit tests in `core/store/timeline_test.go` cover the order, `mine`, edited, a day boundary in a non-UTC zone,
       the window's oldest row in mid-chat, and two own rows with different senders in one run;
     - a flow test in `core/flows/phonesends` shows a reaction and an edit from the WhatsApp harness on the row;
     - `timeline_bench_test.go` at window=200 is no worse than 20% over main.
   - Must not change: `buildQuote`, the key format, `store.Diff`, or the run rule for rows not the user's. Must not
     touch `FindOwnSender`, `ListSelfSenders` or `core/store/window.go`, which wait on proposal 0041.
2. **Moved: `sending`'s slice 11 (V2-181)** maps capabilities, with `Send`'s refusals. The number stays so other files'
   references hold.
3. **One draft per chat, in the core.** Big model. **V2-199.**
   - Recipes: `add-core-service` (methods in the existing `core/chat`, file `core/chat/draft.go`) and `add-test`.
   - A schema commit first, in `ChatService`:
     - `ObserveDraft(chat_key)` streams one `Draft {text, reply_to_key, revision}`;
     - `SetDraft(chat_key, text, reply_to_key, revision)`. Empty text and no reply removes the draft. A revision at
       or below the stored one is ignored.
   - Migration `core/store/NNNN_draft.sql`, the next free number when it merges (`sending`'s V2-187 also takes one):
     `draft(chat_id INTEGER PRIMARY KEY REFERENCES chat ON DELETE CASCADE, text, reply_to, revision)`, as RFC §5.4
     names it. `reply_to` holds the target's row key.
   - The pending row is written inside `c.write(ctx, "send", ...)` in
     `core/bridge/outbox.go#Connector.SendViaOutbox`, which both `Send` and `SendAttachment` reach. Add a
     `DeleteDraft` query (`core/store/queries.sql`) and call it in that write. That file is `sending`'s, so the
     mautrix engineer reviews the one-line call. Forward's copy goes to another chat and leaves that chat's draft
     alone.
   - core.sqlite runs with `_foreign_keys=on` (`core/store/store.go:63`), so the cascade holds.
   - Done when tests show:
     - a draft survives a core restart (a flow test in `core/flows/appsends`);
     - a send clears it in the same write as its pending row, so no observer ever sees the pending row beside the
       draft that became it (the same flow);
     - a late `SetDraft` with an older revision changes nothing (a unit test in `core/chat`);
     - `DeleteChat` leaves no draft row (a unit test in `core/store`); unlink's erase (V2-110, `linking`) inherits
       the cascade.
   - Must not: sync drafts to the server, log their text, or change what `SendViaOutbox` writes besides the delete.
   - The security engineer reviews it (blocking): a new table of raw text, held by the erase cascade.
   - `sending`'s V2-182 to V2-187 rework the same file. Rebase onto whichever merged, and keep the delete inside the
     write that makes the pending row.
4. **Explain iOS's `textClipped` on a tall `CollectionTimeline`** (V2-96's note from V2-144). Big model. **V2-200.**
   - Use V2-144's probe (proposal 0034, probe-9), and its opening test (`CollectionTimelineOpeningTests`, on V2-144's
     branch until it merges).
   - Done when either the cause is fixed at the component and the tall chat is back on the board with an empty
     audit, or the probe and a written finding go to the chief architect (the ruling above), who rules.
   - Must not: loosen the audit, add a keep or a baseline, or size or trim any preview to hide cut rows.
   - Starts after V2-144 merges.
5. **A later snapshot keeps the reader's place.** iOS `CollectionTimeline`; Android proof. **V2-201.**
   - Recipe: `add-test`. Build on V2-154's names (it renames the coordinator's helpers).
   - In `CollectionTimeline.Coordinator.apply`, a snapshot after the first is applied by key without animation and
     anchored on the topmost visible kept row, as `land` anchors. It settles at the bottom only if `view.pinned` was
     true. The first snapshot keeps today's behaviour.
   - Android: add a case beside `TimelineTest.olderRowsLoadedAboveLeaveTheViewStill`: a whole-list replacement while
     the reader is scrolled up leaves the visible row still.
   - Done when both tests pass and the jank harness is within budget.
   - Must not: add a second scroll writer, or change `store.Diff`.
   - Starts after V2-21 and V2-154 merge.
6. **The iOS conversation screen** (its timeline and composer). Big model. **V3-05**, rewritten.
   - No app-screen recipe exists yet; this screen becomes V3-07's composer reference module.
   - Follow RFC §6.3 and copy `ios/Packages/Features/Chats/InboxList.swift`'s shape: an `@Observable` model over
     `CoreAPI` and a view that runs it in `.task`, with previews over `FakeCoreAPI`.
   - Add `Conversation` to `areas` in `ios/Packages/Features/Package.swift`. Create `Conversation/ConversationScreen.swift`
     and `Conversation/ConversationModel.swift`.
   - The model observes `ObserveChat` into the bar (title and letter avatar; leave the ring's slot to `history-ring`)
     and `ObserveTimeline` into a `TimelineFeed`, with `limit` = `count.timelinePage` (slice 1 adds the token).
   - It sends `Send` and switches on its outcome exhaustively:
     - Queued clears the field;
     - Refused keeps the text and shows the reason.
   - When `capabilities.send` is false, the composer is replaced by the source's read-only line.
   - Attach shows only while `capabilities.attach` is set and has no action until `media-and-chat-info` wires its
     picker. Until then the slice passes no `onAttach`, and `Composer` draws no Attach for a nil action. If `Composer`
     cannot do that, it gains it here.
   - Draw with `ConversationColumn`, `CollectionTimeline`, `Bubble` and `Composer`.
   - Recipe `add-snapshot-test`: previews for waiting, a short chat, a long chat, read-only and the largest text.
     The long chat is taller than its room and is never sized or trimmed to pass the audit, and gets no keep. The audit
     covers feature-screen previews (`test:ios-l3`). So if slice 4's finding is still unruled, the slice stops before
     that preview and records it here.
   - Done when the previews and snapshots are recorded, a model test over the fake shows Send's request and both
     outcomes, and the art director passed it.
   - Must not: change `CollectionTimeline` (V2-21 holds it), add a cache of rows besides `TimelineFeed` (RFC §6.3), or
     read a network name.
   - Navigation in: `chat-list`'s slice, on `app-lifecycle`'s stack.
   - Needs slices 1 and 4. Slice 5 is not needed: this slice never reopens the window.
7. **The Android conversation's view model.** Android engineer, to this design. **V2-202.**
   - Add `ConversationViewModel.kt` (`StateFlow`) in `android/feature/conversation/src/main/kotlin/.../conversation/`,
     over `ObserveChat`, `observeTimelineRows` and `Send`, with the same outcomes, read-only rule and Attach rule as
     slice 6. Its limit is `count.timelinePage` (slice 1), read from the generated tokens.
   - The bar leaves the ring's slot to `history-ring` (its slice 8), as slice 6 does.
   - The bar draws the letter avatar from `ChatRow.initials` at a bar-sized `AvatarSize` (V2-96's note). The size is
     a token the art director gates.
   - Delete `sheetOpen` and the harness's target from `ConversationScreen.kt`, and move the toggle into
     `android/app/src/benchmark/.../TimelineHarnessActivity.kt`.
   - Recipes `add-test` and `add-snapshot-test`.
   - Done when the view model tests run over the generated fake, the previews are re-recorded, and the jank harness
     still runs.
   - Must not: touch `Timeline.kt`'s scroll effect, or keep any reply-sheet logic in the product screen.
   - Needs slice 1. Starts after V2-22 and V2-155 merge (V2-155 renames this module's files).
8. **The day chip.** Both design systems. **V2-204.**
   - Add `TimelineCell` beside `Bubble`:
     - iOS: `ios/Packages/DesignSystem/Sources/DesignSystem/Conversation/TimelineCell.swift`;
     - Android: `android/designsystem/src/main/kotlin/computer/telephone/design/system/TimelineCell.kt`.
   - It draws `TimelineNote` above the `Bubble` when `opens_day` is set. Slices 11 and 12 add their gestures to this
     cell.
   - The label is "Today", "Yesterday", the weekday within the last week, else the date, from the platform's
     relative formatter in the device's zone. Check that ladder against WhatsApp on the emulator first. A difference
     changes only the label function.
   - The screens of slices 6 and 7 switch their cell to `TimelineCell`.
   - Recipe `add-snapshot-test`: a board row per label.
   - Done when both platforms' boards show the chip and the art director passed it.
   - Must not: add rows to the diff, or compute the day in the app.
9. **Paging back through the whole chat** (CH-3). Both apps. **V2-205.**
   - The list says when its oldest row comes within half a page of the viewport's top. It only reports this and
     writes no position:
     - iOS: an `onNearTop` closure on `CollectionTimeline`, called from the coordinator's `scrollViewDidScroll`;
     - Android: an `onNearTop` parameter on `Timeline.kt`, from a `snapshotFlow` over `layoutInfo`.
   - The model (`ConversationModel.swift`, `ConversationViewModel.kt`) then reopens `ObserveTimeline` with `limit`
     grown by `count.timelinePage`. It cancels the old subscription after the new snapshot lands, through slice 5's
     keyed apply.
   - The reopen copies the whole request and changes only `limit`, so a field another feature adds (`suggestions`'
     `space_key`) survives a page. It stops growing once a snapshot holds fewer rows than it asked for.
   - Measure, by the chief architect's ruling:
     - the jank harness on both platforms;
     - the core's re-reads of an open window at 200, 1,000 and 10,000 rows during a full sync of another chat: a
       benchmark beside `timeline_bench_test.go` times a re-read, multiplied by the sync's commits per second, on the
       development machine.
     - Write the numbers under the ruling in this file. Above 1% of one core there (a phone is slower), or with the
       harness out of budget, stop and build no filter: the chief architect decides on a phone run and brings one
       mechanism by proposal.
   - Recipe: `add-test`.
   - Done when a 10,000-row fake chat scrolls to its first row on both platforms with no jump in the harness's jump
     test, and the numbers are written.
   - Must not: change `core/store/timeline.go`'s window, add a second scroll writer, hold rows outside the feed, or add
     a commit filter to `store.Observe`.
   - Needs slices 5 to 7.
10. **The draft in the composer** (CH-8). **V2-206.**
    - Both models (`ConversationModel.swift`, `ConversationViewModel.kt`) observe `ObserveDraft` into the field and
      the reply strip as the screen opens.
    - They send `SetDraft` as the screen goes, as the app goes to the background, and after a typing pause of
      `motion.draftPause`, a new token in `schema/design/tokens.yaml` in its own commit. Each write carries the next
      revision after the one observed or last sent.
    - A send clears the field. The core has already cleared the draft.
    - The model sends `SetDraft` and `Send` one at a time, in order, each after the last answered, so a pause's write
      never lands after the send that cleared it.
    - First check on the emulator whether WhatsApp keeps a reply target with a draft. If it does not, `reply_to_key`
      is never written.
    - Recipe: `add-test`.
    - Done when model tests over the fake show the round trip and the revision counting on. The kill itself is
      slice 3's flow test, and the device recording is slice 17's, once a route reaches the screen.
    - Must not: keep a second copy of the draft in the model past the field's own state, or send `SetDraft` on every
      keystroke.
    - Needs slices 3, 6 and 7.
11. **Swipe to reply** (CH-5, C151). `TimelineCell` on both platforms (slice 8), and the two models. **V2-208.**
    - A left-to-right drag on any row reveals the reply glyph. Past `layout.replySwipe`, a new token in its own
      commit, it gives a haptic. On release it calls the cell's `onReply`.
    - The model then quotes the row's `summary` in `ReplyStrip`, focuses the field (`Composer`'s focus, which already
      exists for this) and writes the draft's `reply_to_key`. `Send` sends that key.
    - iOS: a horizontal-only pan on the cell, so the list's vertical pan wins otherwise. The full-screen back swipe
      is off at the stack (`app-lifecycle`'s V2-214).
    - Android: a horizontal drag on the cell that yields to vertical scroll.
    - The cell springs back through the design system's motion: `ContentSwitch`'s spring, never an ad-hoc animation.
    - Recipes `add-test` and `add-snapshot-test`.
    - Done when gesture tests pass on both platforms and the art director passed motion recordings at the default and
      largest text.
    - Must not: open the reply sheet (C151), or move the list.
    - Needs slices 8 and 10.
12. **Long-press, on both apps** (CH-6, CH-7). **V2-209**, one session for both apps (owner, 2026-12-09).
    - iOS: the system `contextMenu` with the message as its preview. The reaction palette (WhatsApp's six plus a
      full picker) is an overlay in the same view tree (RFC §6.4).
    - On `TimelineCell` (slice 8), in `ConversationScreen.swift`, with the actions in `ConversationModel.swift`.
    - Actions this slice wires: Reply (slice 11's path), Copy, React and Unreact (`core/message`, served today).
      Tapping one's own reaction takes it back (`mine`).
    - Every other item is wired by the slice that serves its command, never by capability alone. Capabilities
      allowing edit does not make `Edit` served.
      - Edit, Delete and Forward: a slice here once `sending` serves each. Delete for me is slice 23.
      - Remember this: `memories`.
      - Message info: `media-and-chat-info`.
      - No Star: Star is out of v1 (the owner, 2026-12-07).
    - No item is shown before its command answers.
    - Recipes `add-test` and `add-snapshot-test`.
    - Android: long-press on `TimelineCell` starts selection mode in `ConversationScreen.kt`: the actions sit in the
      top bar and overflow, and the reaction palette sits above the selected message. The same actions, wired in
      `ConversationViewModel.kt` by the same rule. Must not use a menu where Android's pattern is selection mode.
    - Done when snapshots of the menu, selection mode and the palette exist on each app, and a model test (iOS) and a
      view model test (Android) over the fake show React and Unreact.
    - Must not: show a disabled or dead item, or animate outside the design system's motion.
    - Needs slices 1, 6, 7, 8 and 11.
13. **Merged into slice 12** (V2-210, dropped 2026-12-09): one session builds both apps.
14. **The send's callers: read and retry.** **V2-211.**
    - `ConversationModel.swift` and `ConversationViewModel.kt` call `MarkRead` with the newest row in view as the
      screen shows, and on each arrival while the list is pinned at the bottom.
    - A failed row's `onRetry` (`Bubble`'s, both platforms) calls `Retry` (V3-11's note). Its outcome is switched on
      exhaustively.
    - Recipe: `add-test`.
    - Done when model tests over the fake show both calls.
    - Must not: mark read on a row the reader has not seen, or retry anything not `FAILED_RETRYABLE` (or `UNKNOWN`,
      while `sending` keeps it).
    - Needs slices 6 and 7, and `sending`'s V2-188 (Retry) and V2-193 (MarkRead).
15. **V2-96's design-system minors, with the art director.** **V2-203.** Starts after V2-144 merges, which re-records
    the same iOS boards.
    - iOS `ReplySheet.5-dark`: clip the options' scroll area to Ask's capsule corners.
    - "Edited" aligned by `.lastTextBaseline`.
    - `ReplyStrip` at the largest text: one icon size and weight, capped at the accessibility sizes.
    - `layout.sheetOptionsFade` under `@ScaledMetric`.
    - Android `fadeDown` to the sheet's colour.
    - `Quote.kt:70`'s `readAsOne(skeletonActive())`.
    - Files: `ReplySheet.swift`, `MessageBody.swift`, `ReplyStrip.swift`, `ReplySheet.kt` and `Quote.kt`, under the
      two design systems.
    - Recipe: `add-snapshot-test`.
    - Done when the art director passed the changed images on both platforms.
    - Must not: change a token's value without the art director, or touch a feature screen.
16. **A tap on a quote opens its message.** **V2-213.**
    - Schema commit: `Quote.Message.key`, the target's row key, empty when the phone lacks it. Filled in
      `core/store/timeline.go#buildQuote`.
    - The model reopens the window anchored there.
    - The list gains a `scroll(to: key)` that it alone performs: in `CollectionTimeline`'s coordinator on iOS, and in
      `Timeline.kt` through its existing effect on Android.
    - The list scrolls the target into view and marks it for a moment. Check WhatsApp's mark on the emulator first.
    - Recipe: `add-test`.
    - Done when there are tests on both platforms, and a target the phone lacks does nothing.
    - Must not: change `buildQuote`'s choice of what it draws, or add a second scroll writer.
    - Needs slices 5 and 9.
17. **Prove it** (the product steward with me). **V3-08**, rewritten.
    - Every item of the Outcome, recorded on the owner's iPhone build and an Android device beside WhatsApp, linked
      from the chat parity rows CH-3 to CH-8, CH-12 and CH-13.
    - On the emulator beside it, the checks carried from V2-96 and V3-08:
      - whether a quote follows its target's edit;
      - whether WhatsApp drops a carried quote once its target is deleted for everyone;
      - whether the reactions capsule overlaps the bubble's bottom edge (on a real iPhone, with the art director);
      - one's own message deleted for everyone, under the Owner line above.
      Each difference becomes a slice here: `buildQuote` changes, or a bridgev2 patch goes upstream.
    - Done when every row has an evidence link or a slice here for its gap, and the art director passed it.
    - Needs:
      - V1-23;
      - `app-lifecycle`'s V3-01 (iOS shell), V2-197 (Android shell) and V2-214 (the iOS back swipe);
      - `chat-list`'s navigation (V3-04);
      - `sending`'s V2-181, V2-485 (until both merge, a device shows the read-only line in every chat) and V2-192;
      - `chat-list`'s list on both apps (V3-04);
      - slices 1 to 14, and slices 18 to 21 (V2-531, V2-532, V2-529, V2-530).
18. **Calls and events draw as timeline notes, and a notice as its sender's bubble** (the chief architect's ruling on
    `whatsapp-fidelity`'s line; that file's line on notices, taken under What is wrong). **V2-531.**
    - Core: `isSameRun` ends a run at any row whose `kind` is not `MESSAGE`, on either side, as ruled (a `NOTICE`
      included until the "Chief architect:" line on it is ruled). `opens_day` is unchanged, since a note opens a day
      like any row.
    - Both design systems: `TimelineCell` (slice 8) draws `TimelineNote` for `CALL` and `EVENT`, never a `Bubble`.
      - A call is worded by the app from its `call` message ("Voice call", "Video call"), with its time. Its row's
        text is empty.
      - An event is worded by the app from its typed body (V2-256), naming its actor.
      - A `NOTICE` draws as a `Bubble` from its sender, with upstream's body as its text.
    - Recipes `add-test` (the run rule, in `core/store/timeline_test.go`) and `add-snapshot-test` (a board row per
      kind, and per event sort).
    - Done when both boards show each kind, the art director passed them, and a run of messages split by a call, an
      event or a notice is two runs.
    - Must not: count, quote, react to, swipe or long-press a note; put English in the core; or word a `NOTICE`.
    - Words every event sort the schema holds when it is built. Upstream's system lines (a timer change, a kept
      message, a pin) are `NOTICE` rows until `whatsapp-fidelity`'s slices 25 and 31 (V2-426, V2-427) make them
      `EVENT` sorts; slice 24 words those.
    - Needs slice 8 (V2-204), `whatsapp-fidelity`'s slices 9 (V2-254) and 11 (V2-256).
19. **"typing…" in the bar, and the user's own typing sent** (WhatsApp's bar; C150). **V2-532.**
    - Both bars draw `ChatRow.typing` as the title's second line while it is set. In a group, the bar names who is
      typing. Neither bar has a second line today.
      - iOS: the bar is the system's inline title (slice 6's choice: a custom title view failed the dynamicType
        audit). Use the system's own subtitle if iOS 26 offers one; if it does not, stop and write it under What is
        wrong, with no keep and no custom title view.
      - Android: a second line in the top bar's title.
    - Both models call `SetTyping` (`sending`'s V2-194) as the field changes, and stop as it empties or the screen
      goes. The core paces the sends.
    - Recipes `add-test` and `add-snapshot-test`.
    - Done when model tests over the fake show both directions, and a board row shows the bar typing.
    - Must not: keep typing state in the model past `ChatRow`, or pace `SetTyping` in the app (the core does).
    - Needs slices 6 and 7 (V3-05, V2-202), `whatsapp-fidelity`'s slice 16 (V2-259), and V2-194.
20. **iOS: the route to a chat opens its screen.** **V2-529.**
    - In `ios/App/RouteStack.swift#drawRoute`, the `.conversation` case builds `ConversationScreen(core:chatKey:)`
      from the route's chat key, in place of `EmptyView()`.
    - A restored route (`app-lifecycle`'s V2-508) takes the same case: no check that the chat exists (the restore
      checks), and no key kept by the screen.
    - No recipe: the app target has no tests of its route switch, and this is one line in it.
    - Done when `mise run build:ios` and `mise run check` pass, and on the Simulator a path starting with one
      conversation route (a local change, never committed, until V3-04's tap lands) shows the screen.
    - Must not: save the path or a chat key anywhere, push from the screen, or change `ConversationScreen`'s init.
    - Shares `RouteStack.swift` with V2-508 (in flight): whichever merges second keeps both.
21. **Android: the route to a chat opens its screen.** Android engineer. **V2-530.** Needs slice 20 (V2-529).
    - In `android/app/.../RouteStack.kt#RouteStackDisplay`, `is Route.Conversation` builds the conversation screen
      over slice 7's view model, from the route's chat key, in place of `Unit`.
    - A restored route (V2-509) takes the same case, as in slice 20.
    - The core reaches the view model as `ChatsScreen` takes it from the root (`RouteStack.kt`'s comment).
    - Recipe: `add-test`.
    - Done when a test shows the case builds the screen for the route's key, and `mise run check` and
      `check:android` pass.
    - Must not: put a chat key in saved state, or change the stack's `ViewModel` or its back handling.
    - Needs slice 7 (V2-202). Shares `RouteStack.kt` with V2-509: whichever merges second keeps both.
22. **The pinned-message banner** (WhatsApp's; `media-and-chat-info`'s hand-off). **V2-533.**
    - First, on the emulator: how WhatsApp draws one pin and several (how many, which first), and what a tap does
      (scrolls to the message, then shows the next pin). A difference from this slice changes only the banner's model.
    - Both design systems: a `PinnedBanner` beside `Bubble`, a pin glyph and the pin's summary (the reply strip's
      `MessageSummary`), with WhatsApp's marker of which pin shows when there are several.
    - Both screens draw it under the bar while `ChatRow`'s live pins are not empty. The banner appearing or leaving
      moves no visible row.
    - A tap reopens the window anchored at the pin's row key and calls the list's `scroll(to:)` (slice 16), then shows
      the next pin. A target the phone lacks does nothing, as slice 16's quote.
    - Reads only `ChatRow`'s pins as V2-427's schema commit lands them. The core drops a lapsed pin, so the app keeps
      no clock and reads no expiry.
    - Recipes `add-test` and `add-snapshot-test` (one pin, several, the largest text).
    - Done when model tests over the fake show a tap's anchor and the next pin, the boards show the banner, and the art
      director passed them.
    - Must not: keep pins in the model past `ChatRow`, add a second scroll writer, or pin or unpin (no command
      exists).
    - Needs `whatsapp-fidelity`'s slice 31 (V2-427), slice 16 (V2-213), and slices 6 and 7 (V3-05, V2-202).
23. **Delete for me, behind its confirmation** (the owner's L8 ruling; `sending`'s hand-off). Not carded: waits on the
    "Chief architect:" line on a phone-settings table.
    - Both apps' menus (slice 12) gain Delete for me on any held row, calling `Delete` with `for_everyone` cleared
      (`sending`'s V2-486), and switching on its outcome exhaustively.
    - Before it, a confirmation: "WhatsApp on your primary phone keeps this message", with Delete, Cancel and "Don't
      ask again". The wording is the art director's and the product steward's.
    - "Don't ask again" is a row of the ruled phone-settings table, observed by both models.
    - The sentence goes once `ChatCapabilities` says a delete for me syncs (`whatsapp-fidelity`'s slice 19).
    - Needs V2-486, V2-209, and the settings table's ticket.
24. **WhatsApp's system lines and pins draw as notes.** **V2-534.**
    - Both design systems' `TimelineCell` words each event sort V2-426 (timer change, kept message) and V2-427 (a
      pin) add, beside slice 18's words, naming the actor. Check each against WhatsApp on the emulator first.
    - Recipe `add-snapshot-test`: a board row per new sort.
    - Done when both boards show them and the art director passed them.
    - Must not: put English in the core, or change the run rule.
    - Needs slice 18 (V2-531) and `whatsapp-fidelity`'s slices 25 and 31 (V2-426, V2-427).
