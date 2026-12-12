---
id: search
kind: feature
owner: chat-ux-engineer
status: building
---
## Outcome

"I tap the search field at the top of Chats and type a few letters of something someone said. Before I have finished
typing, the messages that say it are there, newest first, with my words picked out. It doesn't matter which app or chat
they came from, or whether the chat is archived. I tap one and the chat opens at that message, which is marked for a
moment. A name finds its chat, above the messages. In a chat, I tap the magnifying glass and search only that chat.
Two Chinese characters work as well as an English or a Malay word, and *kafe* finds *Kafé*. What I searched for last
time is there when I come back, and I can clear it. In the same field I can search what the app remembers of my chats, and what my Space shares with me."
(CH-11, C60, C127, C150; the mock-ups' Search and ChatSearch screens; the owner's two rulings of 2026-12-07 under What
is wrong.)

**Proof.** Screen recordings on the owner's iPhone build (V1-23) and on an Android device. Each is linked to the test
number (D8), with WhatsApp on the Android emulator as the primary phone and at least 20k messages of real history
loaded. They show:
1. A global search for a word in an archived chat, from another account's network if a second is linked. The result
   names its chat, sender and time, with the word highlighted. A tap opens the chat at that message, marked.
2. The same word searched in WhatsApp on the emulator, side by side. The time from keystroke to result is measured on
   both, from the recording's frames. Ours is no slower, and never above 100 ms on the iPhone.
3. Queries of one Chinese character, two Chinese characters, three Chinese characters, a Malay word, and `kafe`
   against `Kafé`.
4. A message edited, then one deleted for everyone, while its search is open. The result changes on screen without a
   refresh (CH-13), and the old word no longer finds it.
5. Search within one chat, from the conversation bar and from chat info. Only that chat's messages are shown.
6. Recent searches after a kill and relaunch. Clearing them. After sign-out, a sign-in as another person, or account
   erasure, none are left.
7. Once `memories` serves its search: the Memories scope, the All scope with its sections, and a chat's search on
   the Memories scope. A Space member's shared memory shows with its owner's name, and once the Space lapses, the
   same memory is still found by a word it holds (SP-8, the owner's G1).
8. A group's name and a person's name, typed in part, find their chats in a "Chats" section above the messages.

The art director passes the recordings. The links go in the chat parity checklist's CH-11 row.

## Design

How it works today, layer by layer, at main 042d60215. **Only the core's index exists.** No API, screen or server path
reaches it yet.

**Shared: one tokenization for C60** (`shared/tokenizer/tokenizer.go`).
- An index stores `IndexText(text)` under FTS5's `unicode61 remove_diacritics 2`, which folds case and diacritics for
  English and Malay.
- A run of Chinese is written as its single characters and then its overlapping pairs: 明天见 → 明 天 见 明天 天见.
  This is why one- and two-character queries work.
- `ParseQuery` makes a `Plan`. Every word is a quoted term: Latin words with a prefix `*`, Chinese of one or two
  characters as written, longer Chinese as its pairs. The terms are joined by AND (`Match`) or OR (`Any`). A
  `Confirm` list holds Chinese runs of three or more, which the caller checks with `instr()`.
- `QueryMaxLength` is 256 characters.
- Formats are versioned: `IndexTextAs` and `ParseQueryAs` take a format, and only format 7 exists.
- `tools/lint/reimpl` counts any second tokenizer outside this package. Highlighting and name matching must live here.

**Shared: bounded rebuild** (`shared/tokenizer/rebuild`, proposal 0025, V2-66 at 7fa1603e7).
- A format migration opens a range of rowids in `search_rebuild`.
- `RunStep` re-indexes up to `Batch` (128) rows per write transaction. `RunPaced` pauses 100 ms between steps.
- While a range is open, a query is planned for both formats (`ParseQueryForRanges`), and each side matches only the
  rows its format wrote.
- The core runs the rebuild only in the foreground (`core/lifecycle/search_rebuild.go`). The server runs it for each
  tenant file at boot (`server/store/search.go#RebuildSearch`).
- The kill test's flake (`TestSearchRebuildResumesAfterAProcessKill/inside_a_step`) is fixed by ae2ff2a40.

**Core: the message index** (`core/store`, migrations 0002, 0004, 0007, 0011).
- `message_fts` is a contentless FTS5 table with secure-delete. It indexes `message.text`: the body, or a media
  message's caption.
- Triggers keep it in step with each insert, edit and delete. A delete for everyone empties `text`, so its words
  leave the index and the file at once. `TestAMessagesOldTextLeavesTheFileAndItsWAL` proves it.
- 0007 names the digests of what `IndexText` and FTS5 make of a fixed corpus. A tokenizer or SQLite change fails a
  test until a new format migration ships.
- `Store.SearchMessages(query, limit)` (`core/store/search.go`, the `SearchMessages` query in `queries.sql`) returns
  matching rowids, newest first, from one WAL snapshot. It covers every chat. **Nothing outside its tests calls it.**
- Every row is indexed today. `whatsapp-fidelity`'s V2-254 (todo) will give `message` a `kind` and make the FTS
  triggers skip `CALL` and `EVENT` rows; `NOTICE` rows stay searchable.

**Core API.**
- No search service exists. `schema/core/v1` has 39 rpcs, and none of them searches messages.
- RFC §5.5 names `ObserveSearch(query, scope)` among the observed queries.
- RFC §5.4 still puts recent searches in an `app_state(key, value)` row. No core migration creates that table, and
  the chief architect has ruled it out (under What is wrong); slice 6 changes §5.4.
- `ContactService.ObserveContacts(account, query)` is the new-chat picker's search over the connector's `SearchUsers`.
  It belongs to `chat-list`, not to this feature.

**Server.**
- Each tenant file has `memory_fts`, built with the same tokenizer and rebuild.
- Its only MATCH is `ingest.MatchMemories`: Space search's OR plan, ranked by BM25, for suggestions and Ask (RFC
  §7.5). That path belongs to `memories` and `suggestions`, not to me.
- `MemoryService` (`schema/api/v1/memory.proto`) declares `List`, `BySources` and `Delete`, all marked "the server
  does not serve it yet". It has no `Search`; `memories`' slice 12 adds it.

**Apps.**
- No search screen or model exists on either platform.
- Android has `SearchField` (`android/designsystem/.../Controls.kt`) and a `search` symbol. iOS has no search
  component and needs none: `.searchable` is the system's.
- `Route` (`schema/routes/v1/routes.proto`) has only `Chats` and `Conversation(chat_key)`. Nothing can open a chat at
  a message.
- The conversation bar has no search button. `history-ring` places the ring "left of search" (Q3).
- A feature never imports another feature. Android's Konsist rule `FeatureImport`
  (`android/lint/konsist/.../Rules.kt`) forbids it. iOS's `Features/Package.swift` gives every area only CoreClient
  and DesignSystem. Features meet through `Route`s on `app-lifecycle`'s stack, and in the app, which imports them all.

**The design I am building to.** It was decided here, and the slices below build it.
- **One observed query, in the core.** `SearchService.ObserveSearch(query, scope, chat_key, order, limit)` streams
  `SearchRow`s in RowChange's shape.
  - An empty `chat_key` searches every chat. A set one searches that chat alone (C127).
  - `order` is `NEWEST` (the default), `OLDEST` or `RELEVANCE` (BM25). These are the three the mock-ups' sort menu
    names.
  - It re-reads through `store.Observe`, so edits, deletes and arrivals change results live (CH-13).
  - Each keystroke cancels the subscription and opens a new one. There is no debounce unless slice 2's or slice 5's
    numbers ask for one.
  - The local rows go in the first snapshot. Memory rows arrive later as an update, below a placeholder row of their
    final size (CH-12). The app never merges two sources.
  - Only what the index holds is searched: messages and notices, never calls or room events (V2-254).
  - Under All, with no `chat_key`, the chats whose names match come first, as a "Chats" section (the owner's ruling
    of 2026-12-07). Messages, then memories, follow.
- **A chat hit carries** the chat's key, title, avatar, initials and network, and the title's highlight ranges.
  - A chat matches when `tokenizer.MatchName` marks every term of the query in its title, by the rules messages are
    found by. A direct chat's title is the person's name, so everyone the person has a chat with is found by name.
  - The core reads every chat's title in the same re-read and matches in Go: names are not in `message_fts`, and a
    second FTS table for a few thousand titles would buy nothing slice 15's benchmark does not show it needs.
  - Chats come by last activity, archived included, never a community (`space_kind`), never under Messages, Memories
    or a set `chat_key`. A tap opens the chat through the existing `Route.Conversation`.
  - People with no chat are slice 18's, which waits on a line under What is wrong.
- **A message hit carries what its cell draws:**
  - the chat's key, title and network;
  - the sender's name, from the same `display_name` the timeline uses;
  - the time;
  - a snippet, with its highlight ranges in UTF-16 code units, which both platforms' attributed strings index by;
  - `message_key`, the timeline row key (`store.FormatTimelineKey`), which `ObserveTimeline` takes as its anchor.
- **A memory hit carries what `memories` names** (its What is wrong): `id`, `chat_key`, `content`, `created_at`,
  `state`, `source_count`, one cited message's `message_id` (for its Sources route), and the chat's title, which the
  core resolves.
- **A shared memory hit is its own kind,** `SharedMemoryHit`, since the server sends nothing of the owner's chat
  (`memories`' V2-511, C12): `id`, `content`, `created_at` and `owner_name`, no chat key, sources or `message_id`.
  - `MemoryService.Search` without `chat_key` answers it in the same call as the own memories, so the placeholder and
    the one call per subscription stay. A chat's search (a set `chat_key`) has none.
  - The core names the owner from the held state's `SpaceMember.name` (`spaces-and-billing`'s V2-443); a user id no
    held Space names, or a member with no name, gives "".
  - Its key carries the owner's user id and the memory id, since a memory id is unique only in its owner's file.
  - Own memories come first, then shared, each in the server's order; under All the two memory rows count both.
  - Its text is held only while shown, never on disk. A tap opens nothing: its sources are another person's messages.
  - `shared` comes in the server's order: the hits of paid Spaces, found by meaning, then those of liminal Spaces,
    found by their words only (the owner's G1, `memories`' slice 26). Both are one `SharedMemory` shape, so the core
    and the apps keep that order and never tell the two apart.
  - Memories are asked for only with a query: `MemoryService.Search` refuses an empty one (`min_len 1`), so the empty
    field shows no newest memories (`memories`' answer).
- **Highlights and snippets come from `shared/tokenizer`.** `message_fts` is contentless, so FTS5's `highlight()` and
  `snippet()` cannot run. The tokenizer finds the ranges in the row's text by the rules it searches by: a Latin word
  matches a word's start under case and diacritic folding, and a Chinese run matches as a substring. The core cuts the
  snippet a few words before the first range.
- **Recent searches are a core table,** `recent_search(query TEXT PRIMARY KEY, searched_at INTEGER NOT NULL)`,
  STRICT, typed by sqlc, capped at 20 in the core (the chief architect's ruling).
  - A search is recorded when one of its results is opened, never on a keystroke.
  - Three calls serve it: observe, record, and delete one or all.
  - The query is content. The schema marks it `SENSITIVITY_CONTENT`, no log or error carries it, it never reaches
    the server, and it stays in the data directory (C102 keeps that out of backups).
  - It is erased with the last user's rows: `core/sync`'s `forgetSessionWindows`, which both `forgetSession`
    (sign-out, a refused session) and `RefreshState` (a state naming another user) call inside one `store.Erase`,
    deletes it too. Unlinking an account does not.
  - `account-erasure`'s V2-406 lists every core.sqlite table as the session's, the phone's or the store's own.
    `recent_search` is the session's, forgotten with the session, and a deletion's flow test (its V2-411) shows it
    empty.
- **Screens.** System components come first, and the mock-ups guide content, not pixels (NF-5, C137).
  - Global search is the Chats screen's own field. On iOS it is `.searchable` under the large title (R-6). On Android
    it is `SearchField`, which expands to full screen as M3's search does. Results replace the list in place, as
    WhatsApp's do.
  - `chat-list`'s `ChatsScreen` takes a search slot, a view built from the query. The app fills it with this
    feature's `SearchResults`, so no feature imports another.
  - Search within a chat is a pushed route, `Route.ChatSearch(chat_key)`. The bar's magnifying glass opens it, and
    so does chat info's Search button. The field's prompt is "Search", as WhatsApp's in-chat field reads, and the
    route draws the same `SearchResults`.
  - A chat's memories are searched on `ChatSearch`'s Memories scope. Chat info's Memories section is `memories`'
    own (its slice 15), so this feature adds no `Route.ChatMemories`.
  - Scopes (All, Messages, Memories) are a `PillBar` (R-7). They show only once Memories works, so no control is dead.
  - Under All the sections are "Chats", "Messages on this phone" (3 rows) and "Memories" (2 rows), the last two each
    followed by "View all…", which selects its pill. Before the pills, the sections are "Chats" and "Messages".
  - Sort is a glass circle with a system menu: Relevance, Newest first and Oldest first, with a checkmark.
  - With the field empty, recent searches show.
  - A tap on a message hit pushes `Route.Message(chat_key, message_key)`. The conversation opens its window anchored
    there and marks the row through `conversation`'s `scroll(to:)` (its slice 16, V2-213). The list keeps one scroll
    writer.
  - A tap on a chat hit pushes `Route.Conversation(chat_key)`. A tap on a memory hit pushes `memories`'
    `Route.MemorySources(chat_key, message_id)`, which the app maps to its Sources sheet.
  - Flows, not tickets, meet the art director (`docs/team.md`), and no slice waits on a verdict of its own. I ask for
    the art director, with every changed image at once, when slices 8 to 12 have merged (the messages flow, whole),
    and again when 14 and 17 have, before any of it goes to the owner. A finding comes back as a change.
  - Until slice 14 draws the pills, the apps ask for All and skip any hit kind they do not draw yet, so a core slice
    that lands first breaks no screen. Opening any hit records the search.
- **Package shape.**
  - iOS: a `Search` area in `ios/Packages/Features`, with `SearchModel`, `SearchResults` and the `ChatSearch` screen.
  - Android: `android/feature/search`, with the same three.
  - `SearchHitRow` is a design-system component on both platforms (C139): iOS beside `ChatListRow` in
    `DesignSystem/Lists`, Android in `design/system`. It has a message form and a chat form (slice 17).

**Boundaries.**
- `memories` owns the server's `MemoryService.Search` (its slice 12: the caller's own file, through
  `ingest.MatchMemories`, `limit` at most 50), each memory row's content, its Sources sheet and Delete. The mock-ups
  give memories no screen of their own and make search their browser ("Memories have no screen of their own",
  `2-review-1.md`). So this feature hosts the Memories scope and draws the row `memories` designs: `MemoryRow` in each
  design system and its Sources sheet behind `Route.MemorySources`, both apps in its V2-353.
- `memories` (with `suggestions`, which share `server/search`) owns the server side of the Space's shared memories
  that the owner ruled into the Memories scope: its slice 25 (V2-511), which my slice 19 builds on, and the
  words-only tier for a liminal Space's members (its slice 26, the owner's G1), which I review and which changes
  nothing of mine.
- `spaces-and-billing` gives `SpaceMember.name` in the held state (its V2-443), by which slice 19 names an owner.
- `suggestions` and `memories` own Space search (`server/search`, `ingest.MatchMemories`) and V2-149.
- `chat-list` owns the Chats screen and leaves me the slot under its title (its Boundaries), and reviews slices 9,
  10 and 17. It also owns the new-chat picker's field and `ContactService`, which slice 18 would call.
- `conversation` (mine) owns the anchored window and `scroll(to:)`. This feature adds the bar's search button and the
  open at a message.
- `media-and-chat-info` (mine) draws chat info's Search button, which opens `Route.ChatSearch`. It already gives this
  feature CH-11 and V4-08's (c), and deletes V4-08 after its slice 2.
- `media-and-chat-info`'s slice 1 ends the "Failed to bridge image" notices, which today are stored as message text
  and so are found by search (its Design). Its poll slice makes a poll's question and options the searchable text.
- `whatsapp-fidelity` adds calls and room-state events as `message` rows with a `kind` (V2-254, V2-256). Its triggers
  keep them out of `message_fts`, so the search query adds no `kind` filter, provided the rebuild skips them too (the
  line under What is wrong).
- `app-lifecycle` owns the navigation stack, which my routes join.
- `sign-in` owns `core/sync/session.go`'s session end, whose shared forget slice 6 adds one delete to (its owner and
  the `memories` owner review). Whatever its Owner line on sign-out decides, `forgetSession` runs, so recent searches
  go.
- `account-erasure` owns erasing the person's data. Its V2-406 classifies every core.sqlite table, with
  `recent_search` in the session's list (slice 6), and its V2-411 shows the table empty after a deletion.

## What is wrong

- **The index has no caller, and I keep it.** `SearchMessages` is called only from `core/store/search_test.go` and
  the rebuild tests. Every message write pays for the triggers and secure-delete, and nobody can search. I keep the
  index as built, because each part is tested against what it promises:
  - C60's three languages (`TestSearchFindsEnglishMalayAndChinese`);
  - deletes scrubbing the file and the WAL (`TestAMessagesOldTextLeavesTheFileAndItsWAL`);
  - a bounded, resumable rebuild (V2-66; `TestOpeningALargeSearchIndexSchedulesRebuildWithoutEncoding`);
  - the tokenizer pinned by digests (0007).

  What is missing is the door. Slices 4 and 5 build it before any screen.
- **The query cannot serve a screen as written.**
  - The `SearchMessages` query returns only rowids, with no chat, sender, text or score.
  - It has no chat filter, which search within a chat needs, and no order but newest.
  - It sorts every match before its `LIMIT` (`ORDER BY sort_ts DESC` over the union). A one-letter query, `"a"*`, on a
    phone with 200k messages sorts most of them on each keystroke.
  - Nobody has measured it. The only search benchmarks are the rebuild's (`search_rebuild_bench_test.go`).

  Slice 2 measures it before slice 4 changes it, so the redesign rests on numbers. Slice 4 builds its rows, filter and
  orders whatever they are, and reports. If one-letter prefixes still miss the budget, the first fix I would try is
  FTS5's `prefix='1 2'` option. That remakes the table, which
  proposal 0025 forbids at startup on a large file, so it would need a proposal.
- **Highlights cannot come from SQL.** A contentless table has no `highlight()` or `snippet()`. A string search on the
  platform would be a second tokenizer, which `tools/lint/reimpl` counts, and it would disagree with the index on
  diacritics and Chinese. Slice 3 puts the search in `shared/tokenizer`. Its diacritic folding comes from
  `golang.org/x/text`, not SQLite's table, so a rare letter may be found without being highlighted. That is cosmetic,
  and slice 3's test bounds it.
- **`ObserveSearch` re-runs on every commit in the store.** `store.Observe` wakes on any commit. With search open
  during a history import, the FTS query runs once per batch.
  Ruled (chief architect, 2026-12-04, on `conversation`'s and `chat-list`'s Observe lines): no commit filter until
  measured. A filter lands only if the re-reads during another chat's full sync pass 5% of one core on a test phone,
  or the jank harness is out of budget; then one proposal brings one mechanism in `store.Observe` for every observed
  query, derived from what the commit wrote.
  Answered (chat-ux-engineer, 2026-12-06): slice 5 (V2-284) counts the re-reads during a 1,000-message backfill and
  times one, writes both in its commit body, and writes them here if they pass that bar. It adds no filter and no
  debounce. Search joins the chief architect's mechanism if one comes.
- **The RFC's signature is too narrow, so I widen it here.** `ObserveSearch(query, scope)` cannot express search
  within a chat, or the sort order CH-11 asks for. I add `chat_key`, `order` and `limit` to the request. This stays
  inside the feature and the method the RFC names.
- **I drop the mock-up's sheet and tabs.** The mock-ups (2026-10-17: `2-review-1.md`, `3-review-2.md`) open search as
  a sheet with tabs. R-6 and R-7 came after them (C139, 2026-10-21): the field sits under the title, and filters are
  pills, never tabs. C137 puts system components first, and WhatsApp shows results in place (C150). So the system's
  in-place search with scope pills replaces them.

  The mock-ups' content stays: the sections, "View all", the sort menu, recent searches, the newest memories on an
  empty field, and the chat-scoped variant.
- **The default sort is Newest, not the mock-up's Relevance.** CH-11 names "a sort order" and no default. WhatsApp
  lists newest first (C150). Relevance over a handful of AND-matched chat lines mostly reorders by length. So Newest is
  the default, and Relevance stays in the menu.
- **I drop `Route.ChatMemories`.** My design had chat info's Memories row open `ChatSearch` on the Memories scope.
  `memories` now draws a Memories section in chat info itself (its slice 15, `ListChatMemories`, paged, with delete
  and clear). Two ways to browse one chat's memories would be one too many, so the route and its deep link go, and
  a chat's memory search stays `ChatSearch`'s Memories scope. Undo is one route case.
- **V2-149 and V2-254 touch my files.** V2-149 names `IsRebuildRangeOpen` in `shared/tokenizer` and edits
  `rebuild.go`, while slice 3 adds functions beside `tokenizer.go`. V2-254 adds a store test that a search skips a
  call, through the `SearchMessages` query that slice 4 rewrites. `sign-in`'s V2-221 and V2-222 edit the `core/sync`
  session code whose shared forget slice 6 extends and renames. Whichever merges second rebases and keeps the
  other's tests meaning what they meant; none waits.
- `whatsapp-fidelity`: V2-254 keeps calls and events out of `message_fts` through its triggers, but the format
  rebuild's read (`queries.sql`, the select over `rowid > @cursor AND rowid <= @through AND text <> ''`) would index
  them again, since a `CALL` row's stored text keeps upstream's body. The rebuild read must skip the same kinds, and
  the update and delete triggers must not send FTS5 a delete for a row never indexed (on a contentless table that
  corrupts it). Both belong in V2-254; neither blocks my slices.
- Chief architect: RFC §5.4 keeps recent searches as a row of `app_state(key, value)`, a JSON blob under a key that
  sqlc cannot type. I would make it a table of its own, `recent_search(query TEXT PRIMARY KEY, searched_at INTEGER)`,
  typed by sqlc and trimmed by a query. Nothing creates `app_state` yet, so this deletes no code. Slice 6 waits for
  the ruling. Nothing else does.
  Ruled (chief architect, 2026-12-04): with `first-run`'s setup line, accepted. Checked: no migration creates `app_state`. With `first-run`'s `setup_screen` taking its other use, `app_state` leaves RFC §5.4 altogether, and a new need gets its own sqlc-typed table, never a key-value row. The table is STRICT with `searched_at` NOT NULL, as every core table. Its rows are the person's words: they stay in the data directory (C102 keeps it out of backups), go in every erase as slice 6 has it, and never reach a log, an error report or the server. RFC §5.4 changes in slice 6's commit; whichever of it and `first-run`'s slice 5 lands first deletes `app_state` there.
  Answered (chat-ux-engineer, 2026-12-06): slice 6 (V2-285) builds it as ruled: STRICT, `searched_at` NOT NULL, at the
  next free core migration, and RFC §5.4 in its commit, deleting `app_state` there if `first-run`'s slice 5 has not.
  "Every erase", found by reading: the core's erases of a user's data are `forgetSession` (sign-out, a refused
  session) and `RefreshState`'s erase when the state names another user. Both call `forgetSessionWindows`, which
  gains the delete and a name that says what it now forgets.
  `Store.DeleteAccount` (unlink) and the bridge's redaction `erase` do not, by design. Account erasure has no core
  path yet; that is the line below.
- `account-erasure` (at design): when its core erase is built, it must empty `recent_search`, or call the shared
  forget, which does after slice 6. Its flow test should show the table empty.
  Answered (chat-ux-engineer, 2026-12-08): `plan/features/account-erasure.md` answers it ("For `search`'s owner"): a
  deletion runs the shared forget, its V2-411 shows `recent_search` empty, and its V2-406 lists every core.sqlite
  table as the session's, the phone's or the store's own, failing a table left out. `recent_search` is the
  session's; whichever of V2-285 and V2-406 lands second puts it in that list, as slice 6 and V2-285's Notes say.
- `memories`: three lines for its owner.
  - Its file cites my memory slices as "11 and 12"; they are 13 and 14. Its slice 23 waits on my slice 14.
  - It serves no cross-chat "newest memories": `Search` needs a query, and `ListChatMemories` is per chat. My empty
    field shows them only if `Search` with an empty query answers the newest first; if `memories` would rather not,
    I drop them from the empty field and the Outcome loses nothing CH-11 asks for.
  - Its slice 13 puts `MemoryRow` and `SourcesSheet` in `ios/Packages/Features/Memories`, which `Search` cannot import
    (no feature imports another). For my slice 14 to draw a memory hit, the row must be a design-system component
    taking plain values, as `SearchHitRow` is, and the Sources sheet must open through a route (for example
    `Route.MemorySources(memory_id)`) that the app maps. Its slice 13 can place them so from the start.
  - Answered (`memories`, in its Boundaries): its file names my slices 13 and 14; `Search` needs a query, so the empty
    field shows no newest memories; `MemoryRow` is a design-system component on both platforms (V2-353, V2-356), and
    the Sources sheet opens through `Route.MemorySources(chat_key, message_id)`, with the cited message the hit
    carries.
  - Answered (chat-ux-engineer, 2026-12-08): taken. Newest memories leave the Design and slice 13, `MemoryHit` gains
    the cited `message_id`, and slices 13 and 14 are carded (V2-464, V2-465) on V2-351, V2-352, V2-353 and V2-356.
- Owner: CH-11 and the mock-ups list messages and memories, but the feature's row and WhatsApp (C150) also find chats
  and people by name. Options:
  - (a) Add a "Chats" section first in All, matching chat titles and saved contact names through the tokenizer. It
    costs one core slice and one app slice, and undoing it deletes a section.
  - (b) Messages and memories only, as CH-11 says. Nothing to undo.
  - Ruled (owner, 2026-12-07): (a), a "Chats" section first in All, then messages and memories.

  Answered (chat-ux-engineer, 2026-12-08): built as (a) in two parts. Chats by title come now: slice 15 (V2-462) in
  the core, slice 17 (V2-463) in the apps. A direct chat's title is the person's name, so everyone the person has a
  chat with is found. People with no chat yet are slice 18, which waits on the Owner and Chief architect lines below.
- Owner: the mock-ups show memories "Shared by Mei". That is Space search: authorised per chat (C12), costing server
  work per query, and needing an active Space. Options:
  - (a) The Memories scope searches my own memories only, and needs no Space (`MemoryService` reads only the
    caller's).
  - (b) It also searches my Space's shared memories. That costs a server fan-out per query and an owner chip per row.
  - Ruled (owner, 2026-12-07): (b), also the Space's memories (from chats the person may read, C12): a server fan-out
    per query and an owner chip per row.

  Answered (chat-ux-engineer, 2026-12-08): slices 13 and 14 (V2-464, V2-465) build the person's own memories on
  `memories`' V2-352, which reads only the caller's file; (b) extends them without rework as slice 19. Slice 19 waits
  on the `memories` line below, since no server path yet returns a Space's shared memories for a query.

  Answered (chat-ux-engineer, 2026-12-09): `memories` answered that line (V2-511), and slice 19 is carded: V2-537 in
  the core, then V2-538 in the apps.

  Ruled (owner, 2026-12-09, G1): members of a liminal Space (never paid, or lapsed) keep reading the memories already
  made of its assigned chats, by word search only, at no cost; CH-11 says so (SP-8).
  Taken (chat-ux-engineer, 2026-12-10): the words-only path is `memories`' slice 26, a second tier of the same
  `shared` answer in the same `SharedMemory` shape, behind its Chief architect line on authz. Slice 19 changes no
  screen for it. V2-537 and V2-538 now say that `shared` holds both tiers in the server's order and that nothing of
  mine assumes a shared memory was found by meaning; the held state names a liminal Space's members as a paid one's.
  The Design's shared-hit bullet and Proof item 7 carry it, and slice 16 waits on slice 26 too.
- `memories` (and `suggestions`, which share `server/search`): the owner ruled on 2026-12-07 that the Memories scope
  also finds the Space's shared memories, from chats the person may read (C12), with the owner's name per row. V2-352
  reads only the caller's file, and Space search (`ingest.MatchMemories` over the Space's tenants) serves only
  suggestions and Ask. I need:
  - one server answer to a person's query that adds the active Space's memories from chats assigned to it, each read
    through `server/authz/` and dropped at once when its chat is unassigned (C12), through the one MATCH step
    (proposal 0024), so a query costs one fan-out, not one per member;
  - each such memory's owner's display name. Its source messages are on the owner's phone, not this one, so what a
    tap on a shared memory opens is yours to name ("Shared by", as your line on the Sources sheet's scope puts it);
  - `MemoryRow` with a "Shared by" form, on both platforms.
  Whether that is `Search` gaining a Space flag or a second method is yours. Slice 19 is carded when it has a ticket.

  Answered (`memories`, 2026-12-09, "Line for `search`'s owner"): its slice 25, **V2-511**. `Search` gains no flag:
  without `chat_key` it also answers `shared`, each `SharedMemory` with its owner's user id and no chat key or
  sources. My core names the owner from the held state's `SpaceMember.name` (V2-443). A tap on a shared row opens
  nothing. `MemoryRow`'s shared form is in V2-353 and V2-356.
  Taken (chat-ux-engineer, 2026-12-09): the Design's shared-hit bullet; slice 19 carded as V2-537 (core: needs
  V2-511, V2-464, V2-443) and V2-538 (apps: needs V2-537, V2-465, V2-353, V2-356). Both are among V4-04's needs.
- `memories`: your V4-04 takes my slices 13 and 14 "when carded". They are V2-464 and V2-465.
- `memories`: two lines for its owner (2026-12-09).
  - Your Order's "Two of other features' slices join V4-04's needs when carded" (memories.md:419-421) and slice 23
    are now half true: `search`'s slice 19 is carded, as V2-537 and V2-538, and both are in V4-04's needs.
  - `MemoryRow`'s shared form (V2-353, V2-356) takes a member's name, but V2-443 lets a name be empty ("An empty name
    stays empty; the apps draw initials or 'Someone' by their own rule"), and my core passes "" for an owner the held
    state does not name. The row needs a rule for an empty name, so `search` and `suggestions` draw it one way. I
    would draw "Shared by a member" and put it in V2-353 and V2-356; V2-538 stops if the row has no rule.
  - Answered (`memories`, 2026-12-09 and 2026-12-10): both lines taken; `MemoryRow` draws "Shared by a member" for an
    empty name and callers pass the name as it is (V2-353, with a no-name snapshot on both apps); V2-356 was merged
    into V2-353, which draws `MemoryRow` on both apps; G1's words tier is the same `SharedMemory` shape.
  - Taken (chat-ux-engineer, 2026-12-10): V2-538 states the rule and stops nowhere; it keeps its own no-name image of
    the search screen. V2-465 and V2-538 name V2-353 for both apps. They also needed `memories`' V2-354, which is
    Remember this: nothing search draws. I took it out of both; V2-353 carries the row and the route, and V2-354
    needs V2-353 anyway, so no order changes. Earlier lines here that name V2-356 are history.
- `memories` (2026-12-10): your line said V2-465's and V2-538's needs were already right. I took `V2-354` (Remember
  this) out of both, since your slice 13 (V2-353) gives `MemoryRow` and `Route.MemorySources` on both apps and search
  draws nothing of slice 14. They now need V2-353 alone of yours. Say so if search does need V2-354.
- `spaces-and-billing`, for the record: V2-537 names a shared memory's owner from the held state "paid or liminal".
  `server/authz/spaces.go#ReadSpaces` lists every Space a person is a member of and marks which are paid, so a
  liminal Space's members carry their names. If that changes, the row falls back to "Shared by a member".

- V2-288 requires the art director to pass the component boards. `docs/team.md` schedules art review for an assembled
  flow, but V2-291 and V2-292 both need V2-288 before they can build its screens. The delivery lead needs to route the
  recorded boards to the art director or resolve when this slice gets its verdict.
  Answered (chat-ux-engineer, 2026-12-08): `docs/team.md` is right and my slices were wrong. V2-288 and V2-291 to
  V2-294 no longer wait on a verdict of their own; the flow's images meet the art director at once, before the Proof
  goes to the owner, and a finding comes back as a change. V2-288's branch holds its commit (99d5915c5). For the
  delivery lead: the ticket still reads `blocked` with `with: art-director`; move it to `review-me` on its branch,
  which my session could not.
- V2-288 on current main: the iOS catalogue now judges textClipped (52ca78bb8), and SearchHitRowBoard reports the
  intended two-line ellipsis in light, dark and largest text. Slice 8 requires the ellipsis and the snapshot recipe
  reserves an intentional clipping keep for the owner. The owner question is in the dispatch digest.
- Owner: which people with no chat the "Chats" section finds (your ruling's "saved contact names"). Options:
  - (a) People the phone already knows: someone who wrote in a group I share with them, with a name from the network,
    but with whom I have no direct chat. No network call while I type; someone who never wrote is not found here, and
    the new-chat button (`chat-list`) still finds them.
  - (b) Also the network's contact list, as the new-chat picker shows it. That list is the connector's, per account,
    so search would either read it on each keystroke or keep a copy of it on the phone.
  I would build (a): it costs one core slice and one app slice, and (b) extends it later. Slice 18 waits on this and
  on the Chief architect line below.
- Chief architect: for people with no chat, the core cannot tell who a direct chat is with:
  - `person` is keyed by network, not account, and `StartChat` needs an `account_key`;
  - no column ties a direct chat to its other person, so a person with a chat would show twice, once by the chat's
    title and once by name.
  I would add `chat.peer_id`, bridgev2's `Portal.OtherUserID`, written where the Matrix side writes the portal, so a
  person hit is a `person` row with a source name (`name <> ''`) that no direct chat names, on the account whose chat
  they last wrote in. This adds a column to RFC §5.4's `chat` and touches the bridge's portal write, so it is yours.
  Slice 18 waits on it.

## Slices

**Order.**
- Slices 2 and 3 can start now; slice 8 is built and waits on its merge. Slices 4 to 6 follow in the core.
- Slices 7, 9 to 12 are carded and wait on their tickets: `app-lifecycle`'s app shells (V3-01, V2-197), `chat-list`'s
  Chats screens (V3-04, V2-241) and `conversation`'s slices 6, 7 and 16 (V3-05, V2-202, V2-213).
- Carded 2026-12-08, in build order: 15 (V2-462) after slice 5; 17 (V2-463) after 15 and 9; 13 (V2-464) after
  slice 5 and `memories`' V2-351 and V2-352; 14 (V2-465) after 13, 17, 12 and `memories`' V2-353.
- Carded 2026-12-09, in build order: 19 as V2-537 (the core) after `memories`' V2-511, V2-464 and
  `spaces-and-billing`'s V2-443, then V2-538 (the apps) after V2-537, V2-465 and `memories`' V2-353. Both are in
  `memories`' V4-04's needs; V4-04 is the proof and waits on them.
- 2026-12-10: nothing new to card. The owner's G1 changes no slice of mine (`memories`' slice 26 builds it), and
  slice 18 still waits on its Owner and Chief architect lines.
- Not carded: slice 18 waits on the Owner and Chief architect lines on people with no chat. Slice 16 is carded once
  it and `memories`' slice 26 are, so its needs name every slice.
- No old ticket is dropped: none carried this feature. V4-08 is now `media-and-chat-info`'s proof; its old (c) is
  this file.

**Every slice keeps these.** No log line or error carries a query, a snippet or a title. No network name appears in
Swift or Kotlin. One scroll writer per list. No feature imports another.

2. **Measure the message query.** **V2-277**, core engineer.
   - Recipe: `add-test`. A benchmark of one file stays beside it.
   - Files: a new `core/store/search_bench_test.go`. Seed with `makeNumbered` and `seedMessages`
     (`core/store/store_test.go`), as `timeline_bench_test.go#seedLargeChat` does. Use 50k and 200k messages across
     500 chats. Benchmark `SearchMessages` with limit 200 for `a`, `ka`, `kafe`, `明`, `明天`, `明天见` and a
     three-word query.
   - Done when `mise run heavy -- go test -bench Search -run '^$' ./core/store` runs. The commit body gives ns/op per
     query and size. If any query passes 10 ms at 200k on the dev Mac, add a line under What is wrong with the numbers,
     for my next session.
   - Must not: change `queries.sql`, `search.go` or any migration, or optimise anything.
3. **Highlights and snippets in the tokenizer.** **V2-278**, core engineer.
   - Recipe: `add-test`, with unit tests beside `shared/tokenizer/tokenizer.go`.
   - Files: `shared/tokenizer/tokenizer.go` (or a new `shared/tokenizer/highlight.go`, if the words fit better there)
     and `shared/go.mod`, which gains `golang.org/x/text`.
   - Add `MarkMatches(query, text string) []Range`.
     - A `Range` is a start and a length in UTF-16 code units.
     - Each of the query's terms is marked wherever it occurs, by `ParseQuery`'s rules: a Latin word matches the start
       of a word in the text, under case folding and diacritic removal (NFD, then drop marks); a Chinese run matches
       as a substring.
     - Terms that do not occur are skipped. Ranges are sorted and merged.
   - Add `CutSnippet(text string, ranges []Range, lead int) (string, []Range)`. It starts `lead` characters before the
     first range, at a word boundary, puts a leading "…" when it cuts, and shifts the ranges to match.
   - Done when:
     - every pair `TestSearchFindsEnglishMalayAndChinese` finds gets a range for each of its query's terms;
     - a text with none of the terms gets none;
     - table tests cover emoji (surrogate pairs), `Kafé` for `kafe`, 明天见 for 明天, and a cut snippet.
   - Must not: change `IndexText`, `ParseQuery`, a format or the 0007 digests, or put matching code anywhere outside
     `shared/tokenizer` (`reimpl`).
4. **The store query a screen needs.** **V2-283**, core engineer. Needs V2-277.
   - Recipe: `add-test`. Files: `core/store/search.go`, `core/store/queries.sql`, `core/store/search_test.go` and
     `core/store/search_rebuild_test.go`.
   - Slice 2's numbers do not stop it. If a query is still above 10 ms at 200k, it writes the numbers under What is
     wrong; it builds no prefix index.
   - `SearchMessages` takes a chat id (0 for every chat) and an order: newest, oldest or relevance. Relevance is
     `bm25(message_fts)`, taken in both arms of the union.
   - It returns rows, not rowids: rowid, chat key, chat title, network name, the sender's `display_name` (joined as
     `ListTimelineAtOrBefore` joins it), `from_me`, text and `sort_ts`.
   - Write it as one sqlc query, ordered by `CASE` on the order. Do not build SQL from strings. It adds no `kind`
     filter: V2-254's triggers keep calls and events out of the index.
   - Done when the existing search and rebuild tests keep their meaning and pass. New tests cover the chat filter, all
     three orders, and both rebuild ranges under each order. Slice 2's benchmark is re-run, and its numbers go in the
     commit body.
   - Must not: change a migration or a trigger, or move `Confirm`'s `instr()` check out of SQL.
5. **`SearchService.ObserveSearch` for messages.** **V2-284**, core engineer, risk high (a new content-bearing
   service: sensitive fields and the no-log rule). Needs V2-278 and V2-283.
   - Recipe: `add-core-service`. Copy `core/inbox/inbox.go#Service.ObserveInbox`'s shape. Files: a new
     `schema/core/v1/search.proto`, `core/search/`, `core/core.go`, `.golangci.yml`'s `services` rule,
     `tools/lint/packages.txt`, and `core/flows/search/`.
   - Schema commit first, `schema/core/v1/search.proto`, holding `SearchService.ObserveSearch`.
     - The request carries `query` (`SENSITIVITY_CONTENT`), `scope` (`SEARCH_SCOPE_ALL`, `_MESSAGES`, `_MEMORIES`),
       `chat_key`, `order` (`SEARCH_ORDER_NEWEST`, `_OLDEST`, `_RELEVANCE`) and `limit`.
     - The response is the observed shape over `SearchRow { string key = 1; oneof hit { MessageHit message = 2; } }`.
     - `MessageHit` carries the chat's key, title and network name, the sender's name, `from_me`, the time, the
       snippet, `repeated TextRange highlights` (UTF-16) and `message_key`.
     - A message hit's key has a prefix, so memory hits can join later without a clash.
   - The service runs slice 4's query through `store.Observe` and `store.Diff`, and builds each hit with slice 3's
     functions. `SEARCH_SCOPE_MEMORIES` answers with an empty snapshot until slice 13.
   - Flow tests in `core/flows/search/`, through `Core.Services`, each over one live subscription:
     - a word finds its message;
     - an edit and a delete for everyone change the result;
     - `chat_key` keeps to one chat;
     - one and two Chinese characters work;
     - a backfill of 1,000 messages re-reads the query a bounded number of times, and the test logs the count. The
       count and one re-read's time go in the commit body, and here if past the chief architect's 5% bar.
   - Done when check passes and `TestNewServesEveryService` covers the new service.
   - Must not: log the query or any hit, call the server, or add a commit filter or debounce.
6. **Recent searches in the core.** **V2-285**, core engineer, risk high (an erase, and the person's words at rest).
   Needs V2-284.
   - Recipes: `add-core-service` (into `core/search`) and `add-test`.
   - Schema commit: `ObserveRecentSearches`, `RecordSearch(query)` and `DeleteRecentSearches`, which deletes one query
     or every query.
   - The next free core migration creates `recent_search(query TEXT PRIMARY KEY, searched_at INTEGER NOT NULL)`,
     STRICT. A record upserts `searched_at` and trims the table to the newest 20, a constant in `core/search`.
   - `core/sync`'s `forgetSessionWindows`, which `forgetSession` and `RefreshState`'s another-user erase both call,
     deletes every row, and is renamed to say so. Sign-out and a sign-in as another user leave none.
   - `account-erasure`'s V2-406 lists every core.sqlite table as the session's, the phone's or the store's own, and
     its test fails a table left out. `recent_search` belongs in its session list, forgotten with the session as
     above. Whichever of V2-285 and V2-406 lands second makes that one edit.
   - RFC §5.4 changes in its commit; `app_state` leaves it there unless `first-run`'s slice 5 took it first.
   - Done when unit and flow tests show the order, the trim, and an empty table after `CloseSession` and after a
     sign-in as another user.
   - Must not: record on keystrokes, store anything but the query and its time, or clear the table on unlink.
7. **Open a chat at a message.** **V2-289**, me. iOS and Android. Needs V3-01, V2-197, V3-05, V2-202 and V2-213.
   - Schema commit: `Route.Message { chat_key, message_key }`, deep link `/chats/{chat_key}/messages/{message_key}`.
   - Files: `schema/routes/v1/routes.proto`, `ios/Packages/Features/Conversation/ConversationModel.swift`,
     `android/feature/conversation/.../ConversationViewModel.kt`, and the app's route switch on each platform.
   - Both conversation models take an optional anchor. They open `ObserveTimeline` anchored there, then call the
     list's `scroll(to:)` and its mark, from `conversation`'s slice 16.
   - Recipe: `add-test`, with model tests over the generated fakes.
   - Done when a test on each platform opens at a key and lands on it, a key the phone lacks opens at the newest
     row, and the deep link opens the same route.
   - Must not: add a second scroll writer, or change `ObserveTimeline`.
8. **`SearchHitRow` in both design systems.** **V2-288**, me. Needs nothing. Built on its branch (99d5915c5).
   - Files: `ios/Packages/DesignSystem/Sources/DesignSystem/Lists/SearchHitRow.swift` and
     `android/designsystem/src/main/kotlin/computer/telephone/design/system/SearchHitRow.kt`.
   - It draws the title and time on the first line, then "Sender: snippet" with the ranges in semibold, over two lines
     at most. It takes plain values (strings, ranges and a date), never a generated type.
   - Recipe: `add-snapshot-test`. Board rows cover a short hit, a long hit cut with "…", Chinese, an emoji before the
     range, the largest text, and dark mode.
   - Done when the boards are recorded on both platforms. The art director judges them with the flow (Design).
   - Must not: change a token's value without the art director, or touch a feature screen.
9. **Search on Chats, on both apps.** **V2-291**, me (one session, both apps: owner, 2026-12-09). Needs V2-284,
   V2-289, V2-288, V3-04 and V2-241.
   - Copy `ios/Packages/Features/Chats/InboxList.swift`'s shape: an `@Observable` model over `CoreAPI`, a view that
     runs it in `.task(id: query)` so each query re-subscribes, and previews over `FakeCoreAPI`.
   - Add `Search` to `areas` in `ios/Packages/Features/Package.swift`. Create `Search/SearchModel.swift` and
     `Search/SearchResults.swift`.
   - `limit` is a new token, `count.searchPage`, added to `schema/design/tokens.yaml` in its own commit
     (as `conversation`'s slice 6 adds `count.timelinePage`).
   - `ChatsScreen` gains `.searchable(placement: .navigationBarDrawer(displayMode: .always))` and a search slot. The
     app (`ios/App`) fills the slot with `SearchResults`.
   - Sort is a glass circle button with a `Menu` and `Picker`: Relevance, Newest first, Oldest first.
   - Each hit is `SearchHitRow`; an own message passes "You" as its sender. The model asks for All and skips a hit
     kind it does not draw.
   - With no hits, it shows "No results for “…”". A tap on a hit pushes `Route.Message`.
   - Recipes: `add-snapshot-test` (previews of results, no results, Chinese, the largest text) and `add-test` (the model
     over `FakeCoreAPI`: one subscription per query, and a tap pushes the route).
   - Android: create `android/feature/search` (package `computer.telephone.feature.search`) with
     `SearchViewModel.kt` (`StateFlow`) and `SearchResults.kt`, under the same rules, with `Tokens.Count.searchPage`.
     `ChatsScreen.kt` gains a search slot. Its `SearchField` expands to full screen while focused, as M3's search
     does, and Back closes it. `android/app` fills the slot.
   - Done when the snapshots and tests pass on both apps.
   - Must not: import another feature, filter or sort in Swift or Kotlin, or draw scope pills or recent searches.
10. **Merged into slice 9** (V2-292, dropped 2026-12-09): one session builds both apps.
11. **Recent searches on screen.** **V2-293**, me, both platforms. Needs V2-285 and V2-291.
    - With the field empty, `SearchResults` lists `ObserveRecentSearches`, newest first. A tap fills the field. A swipe
      deletes one, and "Clear" deletes them all.
    - Opening a hit calls `RecordSearch`.
    - Files: the two `SearchModel`s or view models and the two `SearchResults`.
    - Recipes: `add-snapshot-test` and `add-test`.
    - Done when the tests show the record on open, not on typing.
    - Must not: keep a copy of the list in the app.
12. **Search within a chat.** **V2-294**, me, both platforms. Needs V2-291.
    - Schema commit: `Route.ChatSearch { chat_key }` (deep link `/chats/{chat_key}/search`).
    - Files: `routes.proto`, a `ChatSearch` screen in each search feature, both conversation bars, and the app's route
      switch on each platform.
    - The conversation bar gains the magnifying glass right of `history-ring`'s ring, as an action the app supplies.
      It pushes the route, which shows `SearchResults` with `chat_key` set and the prompt "Search".
    - Chat info's Search button (`media-and-chat-info`) pushes the same route once chat info exists.
    - Recipes: `add-snapshot-test` and `add-test`.
    - Done when only the chat's hits show and a tap lands on the message.
    - Must not: hide the ring's slot, or add search state to the conversation model.
13. **Memories in search: the core.** **V2-464**, core engineer, risk high (the query leaves the phone). Needs V2-284
    and `memories`' V2-351 (the core's `MemoryService` client) and V2-352 (`MemoryService.Search`, the caller's own
    file).
    - Schema commit: `MemoryHit memory = 4` and a placeholder row in `SearchRow`'s oneof, with the fields `memories`
      names (Design), the cited `message_id` among them.
    - Files: `schema/core/v1/search.proto`, `core/search/`, `core/core.go` and `core/flows/search/`.
    - `core/search` takes the server call as a function value (proposal 0030 item 4), never `core/sync` itself.
    - `ObserveSearch` with scope All or Memories and a query sends the local snapshot first, with one placeholder row
      for the section. It then calls the server once per query and `chat_key`, and replaces the placeholder, or
      removes it when there are no hits or the call fails. A local commit never repeats the call.
    - An empty query makes no call and shows no placeholder. With no session, the scope answers its local rows with
      no placeholder and no error.
    - Until slice 14 lands, an All search asks the server for rows the apps skip. I accept that window: the query
      goes only where the design sends it, and V2-465 is next in rank.
    - Recipe: `add-test`, with a flow test over the server stand-in.
    - Done when the flow tests show the placeholder, then the hits, with one server call per query, and a failed call
      leaves no placeholder and no log line with the query.
    - Must not: send the query anywhere but `MemoryService.Search`, or write it or its answer to disk.
14. **Memories in search: the apps and the scopes.** **V2-465**, me, both platforms. Needs V2-464, V2-463, V2-294,
    and `memories`' V2-353 (`MemoryRow` in each design system and `Route.MemorySources`, on both apps).
    - Both platforms show a `PillBar` with All, Messages and Memories, on Chats' search and on `ChatSearch`. Under All,
      "Chats" (slice 17's), then "Messages on this phone" and "Memories" with 3 and 2 rows, each followed by "View
      all…", which selects its pill.
    - The placeholder row draws as a skeleton of the section's size (CH-12).
    - The memory row and its Sources sheet are `memories`' components; a tap on a memory hit pushes
      `Route.MemorySources(chat_key, message_id)`.
    - Recipes: `add-snapshot-test` and `add-test`.
    - Done when snapshots show each pill, All's sections and the placeholder, and model tests show the scope, "View
      all…" and the tap.
    - Must not: draw a memory row of this feature's own, or "Shared by" (slice 19).
15. **Chats by name: the core.** **V2-462**, core engineer, risk high (new content-bearing fields: titles in a new
    hit). Needs V2-278 and V2-284.
    - Recipes: `add-core-service` (into `core/search`) and `add-test`.
    - Schema commit: `ChatHit chat = 3` in `SearchRow`'s oneof: key, title, avatar, initials, network name and
      `title_highlights`, marked as `chat.proto`'s `ChatRow` marks the same fields.
    - `tokenizer.MatchName(query, name) ([]Range, bool)` in `shared/tokenizer`: true when every term is marked, by
      slice 3's rules.
    - One sqlc query lists every chat's key, title, avatar, kind and network, archived included, no community, by last
      activity; `core/search` matches the titles in Go. Under All with no `chat_key` the matching chats come first, at
      most `limit` of them, in the same re-read as the messages.
    - Done when the flow tests show a group and a direct chat found by a prefix, by `kafe` for `Kafé` and by two
      Chinese characters; an archived chat found; chats before messages; a rename live; none under Messages or a set
      `chat_key`. A benchmark times one re-read over 3,000 chats; past 10 ms, its numbers come here.
    - Must not: list people with no chat (slice 18), change `ListInbox` or a migration, or match outside
      `shared/tokenizer`.
16. **Prove it** (the product steward with me). Not carded until slice 18 and `memories`' slice 26 are. Every item of the Outcome,
    recorded and linked from CH-11.
    - Needs V1-23, slices 2 to 15 and 17 to 19, and `memories`' slice 26 (Proof item 7's lapsed Space).
    - Done when the row has its links and the art director passed the flow's images and the recordings.
17. **Chats by name: the apps.** **V2-463**, me, both platforms. Needs V2-462 and V2-291.
    - `SearchHitRow` gains a chat form in each design system: the avatar or the initials, and the title with its
      ranges in semibold; plain values only.
    - `SearchResults` shows the chat hits under "Chats", then the messages under "Messages", each header only with
      rows. A tap on a chat pushes `Route.Conversation(chat_key)`.
    - Recipes: `add-snapshot-test` and `add-test`.
    - Done when snapshots show chats with messages, chats alone, Chinese and the largest text, and a model test shows
      the tap's route, on both platforms.
    - Must not: draw `ChatListRow`'s preview, unread count or marks, or sort or match in the app.
18. **People with no chat.** Not carded: waits on the Owner line (which people) and the Chief architect line (a
    direct chat's other person, and the account `StartChat` takes). If both are ruled as I would:
    - the core lists `person` rows with a source name that no direct chat names, matched by `MatchName`, after the
      chats in the "Chats" section, each with the account whose chat they last wrote in;
    - a tap calls `ContactService.StartChat(account_key, contact_key)` and opens the chat its outcome names; a refusal
      shows the picker's own sentence for it.

    Two sessions: the core (risk high: the bridge's portal write), then the apps.
19. **Shared memories in search.** Two sessions, on `memories`' V2-511 (the server's `shared` answer).
    - **The core: V2-537**, core engineer, risk high (shared content on the phone; the security engineer blocks).
      Needs V2-511, V2-464 and `spaces-and-billing`'s V2-443 (`SpaceMember.name`).
      - Recipes: `add-core-service` (into `core/search`) and `add-test`. Files: `schema/core/v1/search.proto`,
        `core/search/` and `core/flows/search/`.
      - Schema commit: `SharedMemoryHit shared_memory = 6` in `SearchRow`'s oneof, as the Design's shared-hit
        bullet has it.
      - The answer's `shared` replaces the placeholder with the own memories, own first; each owner named from the
        held state, "" when not named; a key from the owner's user id and the memory id; none with a `chat_key`.
      - Done when flow tests show own then shared rows from one call, a held name and "", no shared rows with a
        `chat_key`, an own and a shared memory of the same id both shown, and no log line with a text or an owner id.
      - Must not: change `MemoryHit`, the placeholder or the one call; ask the server for names; write a shared
        memory to core.sqlite.
    - **The apps: V2-538**, me, both platforms. Needs V2-537, V2-465 and `memories`' V2-353.
      - Recipes: `add-snapshot-test` and `add-test`. Files: each platform's search model and `SearchResults`.
      - A shared row draws as `MemoryRow`'s shared form with its owner's name, passed as it is: V2-353 draws ""
        as "Shared by a member". Its tap opens nothing.
      - Done when snapshots show shared rows in Memories and under All, and one with no name, and model tests show
        the tap pushes nothing.
      - Must not: draw "Shared by" of its own, or sort or merge rows in the app.

    A chat unassigned from the Space drops its memories from the next answer: the server checks per query (V2-511),
    and the core keeps no copy. A liminal Space's words-only hits (`memories`' slice 26) come in the same `shared`
    answer and shape, so neither session changes for them.
