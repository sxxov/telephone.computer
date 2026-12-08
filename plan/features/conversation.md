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
- the day chip: `TimelineNote` exists but no row says where a day starts;
- paging back (CH-3): nothing ever passes `anchor_key` or grows `limit`;
- one draft per chat (CH-8);
- typing.

**Boundaries.**
- `sending` (mautrix engineer) owns every write command: send, attachment, retry, edit, delete, forward and mark
  read. It also maps a chat's capabilities (V2-181). This feature calls the commands and draws their outcomes. Its
  tickets that this file waits on:
  - V2-181: capabilities;
  - V2-188: Retry;
  - V2-193: MarkRead;
  - V2-192: a reaction shows at the tap, and lands in the rows slice 1 reads;
  - V2-190: Edit;
  - V2-194: SetTyping.
- `whatsapp-fidelity` (mautrix engineer) decides what the store keeps. Its slice 9 gives a row a kind (`MESSAGE`,
  `NOTICE`, `CALL`, `EVENT`), and this feature draws each kind (slice 18). Its slice 16 brings typing to `ChatRow`, and
  this feature draws it (slice 19).
- `history-ring` owns the ring and its drawer, which sit in this feature's bar. Both bars leave its slot.
- `suggestions` owns the reply sheet's behaviour and the inline group. Both enter this timeline through its own item
  animation. Its slice 14 edits `ObserveTimelineRequest` (adding `space_key`) and `TimelineRow` (adding `reply`). I
  review that schema commit, since I own `timeline.proto`.
- `media-and-chat-info` owns media in bubbles, chat info and Star.
- `chat-list` (also mine) pushes `Route.conversation`.
- `search` (also mine) opens a chat at a message through slice 16's `scroll(to:)`.
- `app-lifecycle` owns the app shell, the one core in each process and the navigation stack, which carries C151's
  back-swipe setting.

## What is wrong

**What I would delete, redesign or stop doing.**
- **The core ships rows that cannot show reactions or "Edited".** Both apps draw them (`Bubble.swift:46`,
  `Bubble.kt:76`), but `buildTimelineRow` sets neither, so on a device no reaction and no edit ever shows (CH-6,
  C150). `TimelineRow.Reaction` also cannot say which reaction is the user's own, so CH-6's "remove their own" has
  nothing to act on. Redesign: the row carries its reactions, ordered by count and then first use (the order
  `count.reactionsShown` assumes), each with `mine`, and `edited`. Slice 1.
- **Own runs split in two** (from `sending`'s line and proposal 0036). `isSameRun` compares senders, and the user's
  rows can carry two ids, the phone number and the LID, so one person's messages break into runs that WhatsApp draws as
  one. The chief architect allows conversation to key own runs by `from_me` now. Two own rows join a run whatever
  their ids, and other rows join by sender. Slice 1. `FindOwnSender`, `ListSelfSenders` and the memory windows wait
  on 0036.
- **Capabilities allow nothing.** A composer driven by capabilities would hide Send, Attach, React and Reply in every
  chat. Until it is fixed, an app has to ignore capabilities, which is the network-name habit RFC §5.5 forbids. The
  rows must come from bridgev2's room features.
  - Answered: `sending` maps them in its slice 11 (V2-181), with `Send`'s refusals from the same function. My slice 2
    was the same work and is gone.
  - Until V2-181 merges, a device shows the read-only line in every chat. Slices 6 and 7 build against the fake with
    capabilities set, and slice 17 needs V2-181.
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
- **No notice reaches the timeline.** A timeline row is a message part, and `queries.sql:123` says bridgev2's notices
  add no part. I have not traced whether the store keeps them anywhere, but none is drawn, so `TimelineNote`'s notice
  case has no source. What the store keeps is `whatsapp-fidelity`'s call; I draw what it keeps.
  - Answered by the chief architect's ruling on `whatsapp-fidelity`'s line (2026-12-04): `whatsapp-fidelity` slice 9
    gives every row a kind.
  - This feature draws `NOTICE`, `CALL` and `EVENT` with `TimelineNote`, and its run rule ends a run at any row that
    is not a message.
  - Slice 18, carded when `whatsapp-fidelity` slice 9 has a ticket.
- **No pinned-message banner.** WhatsApp draws a chat's pinned messages as a banner over the timeline. Tapping it
  scrolls to the message. `media-and-chat-info` handed it to me (its "Chat info has no source" line).
  - The store keeps no pins: `roomState` drops pinned events, and `whatsapp-fidelity` slice 11's room-state events
    do not list them.
  - I ask the mautrix engineer to keep a chat's pinned message ids from bridgev2's pinned-events state, and to serve
    them on `ChatRow`.
  - A slice here then draws the banner and opens the message through slice 16's anchor. It gets no slice until the
    store keeps pins.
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
each re-ranked into that order. Slices 18 and 19 wait on `whatsapp-fidelity` tickets that do not exist yet.
- Ready today: slices 1 and 3 (core).
- Every app slice waits on the spikes and on slice 6:
  - slice 6 needs slice 4, which waits on V2-144, which is blocked;
  - slices 5 and 7 wait on V2-21, V2-22, V2-154 and V2-155.
- V2-144 is the critical path for this whole feature's screens.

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
     as today. The day rule is unchanged. This is proposal 0036's run half, allowed now.
   - Read reactions for the whole window in one query, as `readQuotedParts` does.
   - Done when:
     - unit tests in `core/store/timeline_test.go` cover the order, `mine`, edited, a day boundary in a non-UTC zone,
       the window's oldest row in mid-chat, and two own rows with different senders in one run;
     - a flow test in `core/flows/phonesends` shows a reaction and an edit from the WhatsApp harness on the row;
     - `timeline_bench_test.go` at window=200 is no worse than 20% over main.
   - Must not change: `buildQuote`, the key format, `store.Diff`, or the run rule for rows not the user's. Must not
     touch `FindOwnSender`, `ListSelfSenders` or `core/store/window.go`, which wait on proposal 0036.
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
12. **iOS long-press** (CH-6, CH-7). **V2-209.**
    - The system `contextMenu` with the message as its preview. The reaction palette (WhatsApp's six plus a full
      picker) is an overlay in the same view tree (RFC §6.4).
    - On `TimelineCell` (slice 8), in `ConversationScreen.swift`, with the actions in `ConversationModel.swift`.
    - Actions this slice wires: Reply (slice 11's path), Copy, React and Unreact (`core/message`, served today).
      Tapping one's own reaction takes it back (`mine`).
    - Every other item is wired by the slice that serves its command, never by capability alone. Capabilities
      allowing edit does not make `Edit` served.
      - Edit, Delete and Forward: a slice here once `sending` serves each.
      - Remember this: `memories`.
      - Star and Message info: `media-and-chat-info`.
    - No item is shown before its command answers.
    - Recipes `add-test` and `add-snapshot-test`.
    - Done when snapshots of the menu and palette exist and a model test over the fake shows React and Unreact.
    - Must not: show a disabled or dead item, or animate outside the design system's motion.
    - Needs slices 1, 6, 8 and 11.
13. **Android long-press: selection mode** (CH-7). Android engineer. **V2-210.**
    - Long-press on `TimelineCell` starts selection mode in `ConversationScreen.kt`: the actions sit in the top bar
      and overflow, and the reaction palette sits above the selected message. The actions are slice 12's, wired in
      `ConversationViewModel.kt` by the same rule.
    - Recipes `add-test` and `add-snapshot-test`.
    - Done when snapshots of selection mode and the palette exist, and a view model test over the fake shows React
      and Unreact.
    - Must not: show an item whose command is unserved, or use a menu where Android's pattern is selection mode.
    - Needs slices 1, 7, 8 and 11.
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
      - `sending`'s V2-181 and V2-192;
      - slices 1 to 14.
      - Slices 18 and 19, and `chat-list`'s Android list, join its needs when they are carded.
18. **Calls, events and notices draw as timeline notes** (the chief architect's ruling on `whatsapp-fidelity`'s line).
    Not carded: needs `whatsapp-fidelity` slice 9's ticket.
    - Core: `isSameRun` ends a run at any row whose `kind` is not `MESSAGE`. `opens_day` is unchanged, since a note
      opens a day like any row.
    - Both design systems: `TimelineCell` draws `TimelineNote` for `NOTICE`, `CALL` and `EVENT`, never a `Bubble`.
      - A call is worded by the app ("Voice call", "Video call"), with its time.
      - An event's typed body is worded by the app.
      - A notice shows its body as upstream wrote it.
    - Recipes `add-test` (the run rule, in `core/store/timeline_test.go`) and `add-snapshot-test` (a board row per
      kind).
    - Done when both boards show each kind, the art director passed them, and a run of messages split by a call is
      two runs.
    - Must not: count, quote or react to a note, or put English in the core.
    - Needs slice 8 and `whatsapp-fidelity` slice 9.
19. **"typing…" in the bar, and the user's own typing sent** (WhatsApp's bar; C150). Not carded: needs
    `whatsapp-fidelity` slice 16's ticket.
    - Both bars draw `ChatRow.typing` in place of the subtitle while it is set. In a group, the bar names who is
      typing.
    - Both models call `SetTyping` (`sending`'s V2-194) as the field changes, and stop as it empties or the screen
      goes. The core paces the sends.
    - Recipes `add-test` and `add-snapshot-test`.
    - Done when model tests over the fake show both directions, and a board row shows the bar typing.
    - Must not: keep typing state in the model past `ChatRow`, or pace `SetTyping` in the app (the core does).
    - Needs slices 6 and 7, `whatsapp-fidelity` slice 16, and V2-194.
