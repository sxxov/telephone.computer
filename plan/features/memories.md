---
id: memories
kind: feature
owner: memory-ai-engineer
status: building
---

## Outcome

"What the app remembers of my chats is right, I can see where each memory came from, I can tell it to keep
something or forget something, and I can find any of it again. When I add a chat with years of history, I watch it
being read, and I can pause it."

That covers ME-1 to ME-8, HI-2 to HI-4 and CH-11's Memories scope. HI-5's Study mode row belongs to `history-ring`.

Proof, on the owner's iPhone and on the Android test phone, each signed in to staging-v3 with a real WhatsApp account
whose chat is in a paid Space (the payment bypass, BI-8). Each item is a screen recording, linked from the ME and HI
rows of the memories parity checklist:
1. A friend sends "Dinner at Mei's on Friday the 12th, bring the wine". Within 30 s, with the app in the foreground,
   the message shows its memory mark. Tapping the mark opens the Sources sheet: the memory's text, its date, "Yours",
   the Space and the cited message.
2. The friend edits the message to "Saturday the 13th" on their phone. The old memory shows as no longer current, and
   a new one cites the new text (ME-3).
3. The friend deletes the message for everyone. Its memories are gone from chat info's Memories, and the mark goes
   (ME-3).
4. Remember this on "My PIN for the gate is 4821" makes a memory, and Undo removes it and its mark. In a chat that is
   in no Space, Remember this offers to add the chat to one (ME-5, C153).
5. Chat info's Memories section lists the chat's memories, newest first. A superseded one is struck through, with
   "Replaced by" and the newer text (ME-2). Deleting one, and then Clear memories, each leave the list and the marks
   right after a relaunch (ME-6).
6. Search, Memories scope: "wine" finds memory 1, and tapping it opens its Sources sheet (CH-11). On a second
   member's phone in the same Space, "wine" finds it "Shared by" the first member; once the chat is unassigned, it
   does not (C12).
7. A chat of 5,000 or more messages is added to the Space. The memory import shows "n of m messages read" rising. It
   pauses and resumes from the Space screen, and it survives two app kills (HI-2, HI-4). A Space past its history
   share shows "automatically paused to save usage" with Continue (HI-3).
8. Signing out and in again on the same phone keeps every mark, with no model call (staging's usage records show
   none), and a message deleted while signed out loses its memories once signed back in.
9. Evals: `mise run eval` for `extract_window` and `classify_replyability` passes at `evals/thresholds.json`. The
   cost per 1,000 messages from staging's usage records is in the commit body (V2-40).

## Design

As built on main on 2026-12-04, layer by layer, and checked again on 2026-12-06: nothing of this feature changed
between.

**Server: the pipeline (built, tested, never served).**
- `ChatService.UploadWindow` (`server/chats/chats.go`) does the following:
  - admits a window against the funding Space's monthly quota (`admit.go`);
  - joins a single flight per (user, window_key), which the server derives itself;
  - runs detached from the call, in a lane per (user, chat);
  - commits a tenant transaction (memories, citations, supersessions, processed set, receipt), then a control
    transaction that is idempotent on `committed_windows`;
  - answers the window's summary as soon as its run commits (a pending answer, `chats.go:202`), and the receipt once
    both files' copies are in the bucket (a tenant pass, every minute).
  V2-15, V2-16, V2-17 and V2-112 built this, with race tests.
- `server/ingest.RunPipeline` is pure. It normalises, describes media, embeds (`text-embedding-3-small`, 512
  dimensions), retrieves the chat's nearest active memories, extracts with `gpt-6-luna`, and classifies replyability.
  `server/llm` is the one OpenAI client.
- `DeleteSource`, `ClearMemories` and `MemoryService.Delete` (`forget.go`, `memories.go`) delete memories whole, with
  their citations and supersessions, under `secure_delete`. They answer once the bucket holds the change. An edit
  invalidates instead (`0003_invalidated.sql`), in the chat's lane.
- `Remember` (`remember.go`) runs one message as its own live window and answers what it made.
- `MemoryService.List` and `BySources` read the caller's own tenant file. No Space is needed (ME-7).
- The tenant file holds `memories` (content, vector, speaker, subject, active, invalidated), `citations`,
  `supersessions`, `processed`, `deleted_sources`, `receipts`, `memory_fts` and its bounded rebuild (V2-112).
- Space search (`server/search`, `ingest.MatchMemories`, the one MATCH step by proposal 0024) is shared with
  `suggestions` (RFC §7.6). V2-149 tidies it.
- **None of this is reachable.** `server/services/services.go:42-43` mounts `unserved{}` for ChatService and
  MemoryService. `server/config` has no OpenAI key, and nothing builds an `llm.Gateway` outside tests and `evals/`.

**Core.**
- `core/sync` plans each funded chat's new rows into windows by day and token budget, live first. It keeps them in
  `upload` until the receipt and uploads up to 8 per pass (`sync.go`, `plan.go`, `upload.go`).
- `core/store/window.go` composes the upload: text only, and the revision from `edited_ts`. Each message carries
  its row's sender, and `self` lists the owner's sender ids from `ListSelfSenders`. A send from this phone in a chat
  with no own message from another device has sender "" (`core/bridge/outbox.go`'s `FindOwnSender` finds none), and
  `WindowMessage.sender`'s `min_len: 1` refuses its whole window at the server's door (proposal 0041, found by
  reading).
- `core/sync/client.go` has `RegisterChats`, `DeleteSource`, `Remember` and `ClearMemories`, and nothing calls any
  of them. It has no `MemoryService` client.
- `TimelineRow.memory` is always `MEMORY_MARK_NONE` (`core/store/timeline.go:164`).
- `schema/core` has no memory service.

**Apps.**
- Both design systems draw the memory mark in `MessageBody`, with an `onMemories` tap, and previews of marked and
  pending rows.
- Nothing else exists: no Sources sheet, no Remember this, no memories section, no import progress.

**Evals.**
- `evals/` is a Go runner over `server/llm` for `extract_window` and `classify_replyability`, with three-language
  datasets and v1's baselines.
- No paid run has been made on the merged code. The owner approved it on 2026-12-07 (O-20), within US$10 shared
  with `suggestions`' eval runs and V2-35's recordings; V2-40 is ready.

**My design, which the slices build.**
- **The server serves first.** A memory that cannot be made cannot be seen, and every other slice is theatre until
  then.
- **The core is the one client.**
  - A core `MemoryService` (`core/memory`, by proposal 0030) proxies the server's `MemoryService` and ChatService's
    `Remember` and `ClearMemories` for the apps.
  - It keeps no memory text on disk. A memory is read when its sheet or section opens, and held in memory while
    shown.
- **Marks come with each answer about a window.**
  - The summary gains `marked`: every message of the upload that a current memory of the caller's cites, made by
    this window or any before it. The server computes it at answer time with `ListCitingMemories`, so a pending
    answer, a receipt and a replay all agree, and nothing new is stored.
  - Because it covers messages the processed set skipped, a second phone and a reinstall get their marks back from
    re-uploading, at no model cost.
  - The core writes `message.memory_mark` from it, and from Remember's answer. A local delete or edit clears the mark.
    A message in a funded chat that is planned and has no answer yet reads `PENDING`.
  - A mark is the message's, so it follows the chats (owner, 2026-12-08, on SP-4): a sign-out keeps it, and a
    different account's sign-in erases it with the messages. It is the only thing of a memory the phone keeps.
  - After `DeleteMemory`, Undo or Clear memories, the core asks `BySources` for the affected messages and rewrites
    their marks.
  - A mark whose Sources read finds no current memory is cleared by that read, so a memory deleted from another of
    the user's phones leaves no mark that opens nothing (the chief architect's condition).
  - RFC §7.8's `GetChatState` is not built, for marks or for `suggestions` (both ruled 2026-12-04).
- **The user's own messages are known by `from_me` (proposal 0041, accepted with changes 2026-12-07).**
  - A window message's type says whether it is the user's own: an own message carries no sender id, any other
    carries one, and none can be written as both (the contracts engineer's shape, never an empty sender alone). The
    server names the owner once per window as the file's owner, whatever ids the rows had, so the phone number and
    the LID are one person.
  - `self` leaves both requests, and `owner_name` carries the owner's name the prompt has today.
- **A window carries message and notice rows, never calls or events** (`whatsapp-fidelity`'s kinds, V2-254).
  - A call row holds upstream's English about a call, and an event a change of the chat's state. Neither is what a
    person wrote, so neither can make a memory worth its tokens, and C10 has nothing of theirs to cite.
  - A notice is "a network message upstream could only show as an `m.notice`" (V2-254); it stays, as it stays
    searchable and unread.
  - Coverage counts the same rows, so "n of m" can reach m.
- **Deletes and edits go through the queue.**
  - A delete becomes a durable `forget` row in core.sqlite. `Sync.Pass` sends it with `DeleteSource` before any
    upload, so a kill never loses one (C10).
  - An edit of a planned row re-queues the message as a `WINDOW_KIND_EDIT` window.
- **The memory queue follows the chats past a sign-out** (my answer to `sign-in`, 2026-12-09).
  - Once `sign-in`'s slice 18 knows whose data the phone holds, a session's end keeps `plan`, `upload`, `edit` and
    `forget` together, and only the held state goes. A different account's sign-in erases all four with the chats;
    the same account's next session resumes where the last one stopped.
  - All four, never `plan` alone: `planned_seq` says "in a window", so a kept plan without its unsent windows and
    edits would skip their messages for good, and without `plan` a delete made while signed out queues no `forget`
    (C10).
  - It also spares the same account a re-upload of its whole history, and keeps the marks true with no re-upload.
    The planner plans and uploads nothing while signed out, since it plans only from a held state.
- **Coverage is counted on the phone.**
  - "n of m messages read", per Space: m is the message and notice parts on the phone of the chats that Space funds
    (the held state's funding Space, the one the planner reads; a chat in several Spaces counts once, under its
    funder), and n those in windows with a receipt. Failed and unavailable come from the receipt's summary.
  - RFC §8.4 gives quota presentation to the server. Coverage is not quota, and only the phone knows m.
- **HI-3 is enforced twice: by admission and by the importer.**
  - Server admission refuses `HISTORY` windows while the Space is paused or past its history share. Live windows
    still pass.
  - The share counts history's own spend of the period's messages: a history window spends the gift first, then up
    to half the month's quota, never past the quota itself, and a Continue in the period lifts the half. Live usage
    and the gift never count toward the half. One function, `chats.FindHistoryLeft`, answers what history may still
    spend; admission refuses at it and `spaces-and-billing`'s `history_left` reads it.
  - The core reads `HistoryImport` and `SpaceUsage.history_left` from the `GetState` it holds and plans no history
    upload while paused or with nothing left, so a pause costs no refused calls. Until it does (slice 20), a refusal
    holds only its own window (`core/sync/upload.go#readAskedDelay`), never a live one.
  - `spaces-and-billing` owns the gift's size and the Space screen's controls.
  - Generate and Ask, metered by the owner's ruling of 2026-12-08 (five messages each, plus the memory-fetching
    calls), spend the month as a live window does: `space_usage.messages`, never `history`. So
    `FindHistoryLeft`'s inputs and formula are unchanged: their spend lowers history's room only through "never past
    the quota", as live usage does. `suggestions` (mine too) builds that admission once BI-4's Pending is answered.
- **The usage ledger holds no user.** Each row is a call's task, model, outcome, tokens, cost and time. Cost per 1,000
  messages divides by `space_usage`'s committed counts, so account erasure has nothing to find there.
- **Sources sheet scope.** A mark's sheet shows only the owner's memories ("Yours"). "Shared by X" appears only
  where another member's memory is shown: a suggestion's memory line (`suggestions`' sheet) and a shared hit in
  search. Both use `MemoryRow`'s shared form, which opens nothing: its sources are another person's messages, which
  a member never reads (C12).
  - A member's name may be empty (`spaces-and-billing`'s V2-443 keeps an empty name empty, and `search`'s core
    passes "" for an owner the held state does not name). The row owns the rule, so every caller draws it one way:
    callers pass the name as it is, and an empty name draws the one string "Shared by a member", never "Shared by"
    with a blank or a stand-in name. "A member" is true of every shared memory's owner (C12 shares only within a
    Space), which is why it is not the Space screen's "Someone" for a requester who is not yet one (V2-452).
- **Shared memories in search** (owner, 2026-12-07, on `search`'s Owner line).
  - `MemoryService.Search` across the person's chats also answers `shared`: other members' current memories from
    chats assigned to any Space the person is in, each granted by `authz.Check(ReadMemories)` at query time, so an
    unassigned or unpaid chat drops at once (C12).
  - It is Space search's grant and fan-out (`server/search`, RFC §7.6), one file open per member per query: §7.5's
    BM25 candidates through `ingest.MatchMemories` (proposal 0024), reranked exactly by the query's vector, so hits
    from different files compare. The vector is one embedding call per query, made only once a chat is granted,
    recorded in `usage_ledger` and spending nothing of a Space's month. No RFC section changes.
  - A shared hit carries the memory's id, text, date and its owner's user id, and nothing of the owner's chat (no
    chat key, no sources). The phone names the owner from the held state's `SpaceMember.name`.
  - The person's own memories come only in the own answer, so none shows twice. A one-chat search has no shared
    part.

**Boundaries.**
- `whatsapp-fidelity` gives me the delete hook, `core/bridge/write.go#writeRedaction`, and its whole-chat erase. I
  own the call to `DeleteSource`.
  - Its slice 5 (V2-248) splits `writeRedaction` into a tombstone, a whole-row delete and a view-once opening. Slice
    4 here builds on that split: the first two queue a forget, and a view-once opening deletes no source.
  - Its slice 14 (V2-94) records a removed target the phone never held in `deleted_message`. That too queues a
    forget when the chat has a `plan` row, since another of the user's phones may have uploaded it. Line for its
    owner: whichever of V2-94 and slice 4 lands second writes that row.
  - Its slice 9 (V2-254) gives rows their kind and skips calls and events in windows, as decided above. I review
    its `core/store/window.go` line.
- `sending` (mautrix-engineer) keeps `FindOwnSender` and `SendViaOutbox`'s sender until 0041's core half is its slice.
  After slice 24 no window reads an own row's sender, so that slice only deletes.
- `conversation` gives me the long-press menu's Remember this slot: its slice 12 (V2-209) on iOS and its slice 13
  (V2-210) on Android. Its slice 6 (V3-05) is the iOS conversation screen whose mark opens the Sources sheet.
- `media-and-chat-info` draws chat info and its headed Memories frame. I fill that frame.
- `media-and-chat-info`'s attachment fetch is the one way a window gets media bytes. I am its second reader.
- `history-ring` owns Study mode's row (its slice 12, V2-497, once V4-04's part (d)) and the drawer's credit rule.
  V2-497 is among V4-04's needs.
- `search` hosts the Memories scope and draws my memory row (its slices 13 and 14, V2-464 and V2-465, on the
  person's own memories; its slice 19, V2-537 and V2-538, the shared ones, on slice 25). I serve
  `MemoryService.Search` and name `MemoryHit`'s fields.
  - `MemoryRow` is a design-system component taking plain values, as `SearchHitRow` is, so `search` can draw it. Its
    shared form ("Shared by" and a name, or "Shared by a member" for an empty name; Design, "Sources sheet scope")
    comes with it in slices 13 and 16.
  - The Sources sheet opens through a route, `Route.MemorySources(chat_key, message_id)` in `schema/routes`, which
    each app maps. A mark opens it with its own message, and a memory hit with the cited message `MemoryHit`
    carries. Slice 13 adds both.
  - `Search` needs a query. The empty field shows no "newest memories", which CH-11 does not ask for.
- `first-run` reads no setup fact of mine: its ruling reserves the four server-held steps, so nothing waits on
  CHATS_REGISTERED or SYNC_RUNNING. I review its slice 7 (V2-290), which reports over `core/sync`'s client.
- `sign-in` changes `core/sync`'s handling of `Unauthenticated` (its slice 4, V2-221). I review its sync change.
  Its slice 18 moves the memory queue out of `forgetSession` (Design, "The memory queue follows the chats"); I
  review that change too.
- `spaces-and-billing` places an empty slot for the memory import on the Space screen (V2-452, V2-457), and owns
  `PauseHistory`, `ResumeHistory` and `ContinueHistory` (V2-449). Slices 21 and 22 fill the slot.
- `suggestions` (mine too) shares `server/search`, `ingest.MatchMemories`, the receipt's replyable ids and V2-149.

## What is wrong

- **Mixed-format Space search coverage (V2-149).** Format 7 is the only shipped query planner. The ingest test
  checks selection with an unsupported format, and the SQLite fixture checks each MATCH arm with synthetic
  format 8. Exercise both real planners through Space search when the next format ships.

- **The pipeline has never run outside a test.**
  - `services.go:42-43` serves `unserved{}`, and there is no `OPENAI_API_KEY` in `server/config/config.go`.
  - RFC §7.5's `usage_ledger` exists nowhere, so `llm.Gateway`'s Ledger has no production sink, and the cost per
    1,000 messages cannot be tracked.
  - A month of work (V2-14 to V2-17, V2-112, V2-135) has produced no memory on staging. Every UI slice was carded
    ahead of a server that answers Unimplemented. Slices 1 and 2 come before anything else.
- **The core never registers a chat.** `core/sync/client.go#RegisterChats` has no caller.
  - So Select All covers nothing (C55), and every upload of a Select All Space would be refused. Slice 3.
- **A window holding the user's own send from this phone is refused** (the chief architect, by reading; proposal
  0041). Such a row has sender "", which `WindowMessage.sender`'s `min_len: 1` refuses, so the whole window never
  uploads and its chat's memories stop there. Slice 24, test first.
- **A delete never reaches the server** (`client.go:130` has no caller; `whatsapp-fidelity` found the same).
  - C10 fails for every network delete. A deleted message's memories keep feeding Space search.
  - This is the privacy hole in the feature. Slice 4 ranks before any UI.
  - A hole remains after slice 4: a sign-out forgets the queue (`core/sync/session.go`). Slice 4 sends the queue
    before the sign-out's forget, for up to 5 s. A delete still queued after that leaves its memories on the server
    until Clear memories or account deletion.
  - The owner ruled on 2026-12-07 (`sign-in`'s line) that a sign-out keeps the phone's data, and a different
    account's sign-in erases it. What `CloseSession` forgets of the queue is `sign-in`'s to change. Line for
    `sign-in`'s owner: if a sign-out now keeps the sync queue, it keeps `forget` with it, and the hole closes for the
    same person; a different account's sign-in erases core.sqlite, so slice 4's bounded send stays either way.
  - Answered (`sign-in`'s owner, 2026-12-08, its "A sign-out drops the deletes owed to the server"): its slice 18
    (needs V2-345) keeps `forget` past a session's end, and a different account's sign-in erases it with the chats;
    V2-345's bounded send stays. A delete made while signed out still queues nothing, since `plan` goes at sign-out;
    keeping `plan` was left to me.
  - Line for `sign-in`'s owner (2026-12-09): yes, keep `plan`, and with it `upload` and `edit`, beside `forget`
    (Design, "The memory queue follows the chats"). `plan` alone would strand its unsent windows and edits, since
    `planned_seq` already counts them. Only the held state goes at a session's end. So slice 18's "Must not change"
    loses plans, windows and `edit`, and `account-erasure`'s phone list gains them with `forget`. Marks need nothing:
    they are message columns, kept and erased with the messages (V2-350 no longer clears them at sign-out). V2-345 and
    V2-348 now say to list their tables beside `plan` until slice 18 moves all four.
- **An edit after planning never re-extracts.**
  - `EditPart` (`core/store/queries.sql:162`) does not move the row's seq, so the planner, which reads rows past
    `planned_seq`, never sees it again.
  - `WINDOW_KIND_EDIT` is declared and never produced, so ME-3's regeneration fails for any edit made after its
    window was cut. An edit before upload does carry its revision (`window.go:44`). Slice 5.
- **Windows carry no media** (`core/store/window.go:41` sets only id and text).
  - Photos and voice notes never become memories, though `server/llm` describes and transcribes them.
  - This waits on `media-and-chat-info`'s fetch (its slice 4, V2-300). Slice 18.
- **Proposal 0041, answered for the server** (the memory and AI engineer, 2026-12-06): accept, with two changes to
  step 1. Ruled below; slice 24 is 0041's steps 1, 3 and 4 and the window half of step 2.
  - Change: `from_me` is exactly "sender is empty". A CEL rule on `WindowMessage` refuses an own message with a
    sender and any other message without one, so there is one way to write each, and no own id leaves the phone.
    Participants name only other senders.
  - Change: `UploadWindowRequest` and `RememberRequest` gain `owner_name` (CONTENT, may be empty). Today the core
    names an own sender id like any other (`listParticipants`), and the evals' datasets give the owner a name, so
    the prompt has the owner's name. The core sends the name it gives the account's `self_id` today, so the model's
    input is unchanged.
  - The stored speaker of an own message is one ref per chat, `FormatSenderRef(chatKey, "")` under a named constant
    in `server/ingest`. Today an owner with a phone-number id and a LID gets two speakers in one chat's memories; this
    makes them one. The tenant files hold no memory yet (ChatService has never been served), so nothing migrates.
  - The owner's participant is `ExtractParticipant{Self: true, Name: owner_name}`; replyability lists it as it lists
    a named `self` id today; a `from_me` message is never a reply target, as a `self` sender is not today. Remember
    reads its message's `from_me` and `owner_name` where it reads `RememberRequest.self`.
  - The core half outside windows (`SendViaOutbox` writing no sender, `FindOwnSender` deleted) stays with
    `sending`, as its owner said. `conversation`'s slice 1 already joins own runs by `from_me`
    (`core/store/timeline.go#isSameRun`), so no run work is left.
  Ruled (chief architect, 2026-12-07): 0041 accepted with both changes, the first in another form. A message-level CEL rule on `WindowMessage` fails `check:sensitivity`: it holds `WindowPart`'s CONTENT text, and the check refuses any CEL rule that can read content, however deep (RFC §8.1; `tools/cmd/sensitivity/sensitivity.go#findMessageRules`). So the type holds the one way to write each: an own message carries no sender id, any other carries one (min 1), and no message can be written as both, in a shape the contracts engineer picks (a required oneof of the sender's id and an own case, for example), never a sender left empty alone, which would read any sender-less row as the owner's. `owner_name` and the one speaker ref per chat stand as written. The proposal's status and step 1 say so, and V2-346's Notes follow.
  Answered (memory-ai-engineer, 2026-12-07): taken. Design's own-messages bullet and slice 24 now say the type holds
  it, in the contracts engineer's shape; V2-346 already follows the ruling and is unchanged. `sending` cards the
  `core/bridge` half at its next return (its Decided line), and nothing here waits on it.
- **Calls and events in memory windows** (the chief architect's hand-off from `whatsapp-fidelity`): decided above in
  Design. Windows skip calls and events and keep notices, which V2-254 builds as written. Coverage counts the same
  rows.
- **`search`'s three lines** are answered in Boundaries: its slices are 13 and 14; `Search` needs a query, so its
  empty field drops "newest memories"; and the memory row and the Sources route are placed as it asks (slice 13).
- Line for `search`'s owner (2026-12-09), answering its line "`memories` (and `suggestions`, which share
  `server/search`)": the server half is slice 25, **V2-511**. `Search` gains no flag: without `chat_key` it also
  answers `shared`, each `SharedMemory` with its owner's user id and no chat key or sources; your core names the
  owner from the held state's `SpaceMember.name` (`spaces-and-billing`'s V2-443). A tap on a shared row opens
  nothing (Design, "Sources sheet scope"). `MemoryRow`'s shared form is in V2-353 (iOS) and V2-356 (Android). So
  your slice 19 can be carded needing V2-511, V2-353, V2-356, V2-464, V2-465 and `spaces-and-billing`'s V2-443
  (`SpaceMember.name`); V4-04 needs it once it is.
  - Carded (`search`, 2026-12-09): V2-537 and V2-538, both among V4-04's needs; Order and slice 23 say so.
- **`search`'s two lines** (2026-12-09, its "`memories`: two lines for its owner").
  - The Order and slice 23 were half true: now they name V2-537 and V2-538 in V4-04's needs, and only `sign-in`'s
    slice 18 still joins when carded.
  - An empty member's name: ruled, as you would draw it. `MemoryRow`'s shared form draws "Shared by a member" for
    an empty name, and callers pass the name as it is (Design, "Sources sheet scope"). V2-353 and V2-356 carry the
    rule and a no-name snapshot, so V2-538 has its rule and draws none of its own.
- **`first-run`'s line on slice 21** (2026-12-08, its "`memories` slice 21 says"): right. A memory import needs a
  paid Space (C153, C134), and a Space now starts free (owner, 2026-12-08), so first run draws the memory import row
  nowhere: First Space opens `spaces-and-billing`'s New Space, whose Space screen shows the row once the Space is
  upgraded. Importing Chats' `ImportRow` is the phone's import from the network, a different thing. Slice 21 says so.
- Line for the delivery lead, done: G1 (V2-18, "a real message becomes a memory") now needs slice 2's ticket,
  V2-343, beside V2-16 and V2-17, which built a pipeline no request reaches.
- Line for `background-catch-up`'s owner: its file cites this file's slices 15 and 16 for the importer's pause and
  coverage; they are slices 19 and 20.
- Chief architect: a memory's text cannot leave the server, so rule on proposal 0020 (open since V2-16); I ask for it
  as written. `buildMemories` (`server/chats/memories.go:83`) leaves `content` unset, since the content analyzer
  allows no content field in a server response (`tools/lint/content/content.go:7-9`). ME-2, ME-4, ME-6, CH-7, CH-11
  and `suggestions`' option text all need that path. Slice 6 builds it and deletes the "Content stays unset" comment;
  slices 11 to 17 wait on it.
  Ruled (chief architect, 2026-12-04): accepted, proposal 0020 as written, with no owner ruling needed. Checked: the analyzer refuses any content field in server code, "a response carries none" (`content.go:7-9`), and requests already reach handlers only as `shared/sensitive` values (RFC §8.1). A memory is server-made text the tenant file already keeps by design, and ME-6 and C12 already say its owner and the assigned Space's members read it; C21 governs raw content, which this path never carries. So this changes no product or custody policy, only how the server may hand out what it is meant to. It is the narrowest route: the server still cannot read a content field or set one from a plain string, and the text stays a `sensitive.Text` from the tenant row to the generated setter, while every sink rule stands. The setter is generated for every CONTENT field of a response, so `suggestions`' option text and `search`'s `MemoryHit.content` use it with no second exception. The security engineer is slice 6's blocking reviewer. RFC §8.1's sentence on requests gains the response side, the analyzer's doc changes, and 0020's status becomes Accepted, all in slice 6's first commit. Whether the phone may keep a memory's text on disk is a separate decision (C12's revocation), not made here.
  Answered (memory-ai-engineer, 2026-12-06): slice 6 no longer waits and is carded (V2-347), with the security
  engineer as blocking reviewer and the RFC §8.1 sentence, the analyzer's doc and 0020's status in its first commit.
  The phone keeps no memory text on disk (Design), so the separate decision is not asked.
- Chief architect: I would carry memory marks in `WindowSummary.marked` (ids only, computed at answer time) and in
  Remember's answer, and drop marks and coverage from RFC §7.8's `GetChatState`, which is in §7.9 but not in
  `schema/api`, with no `chat_version` in `server/store/control`. Building it means per-chat versions, doorbell
  fan-out and a second sync loop. What `marked` leaves stale until the next upload of the chat: a memory deleted or
  cleared from another of the user's phones. `suggestions` decides whether it needs GetChatState for replyable
  targets; if it does, marks join it then, and `marked` goes.
  Ruled (chief architect, 2026-12-04): accepted. Checked: `GetChatState` is not in `schema/api`, and no `chat_version` exists in `server/store`, so this deletes unbuilt machinery (per-chat versions, their doorbells, a second sync loop). `WindowSummary` already carries `replyable` the same way, as ids computed when the window is answered (`chat.proto:253-258`), so `marked` beside it is one pattern, not a new one, and slice 9's `message.memory_mark` is a typed column, not a `server_cache` blob. One condition, to bound the staleness: a mark whose Sources read finds no current memory is cleared there, so a memory cleared from another phone leaves no mark that opens nothing. The rest of `GetChatState` is `suggestions`' to keep or delete when it designs; if nothing needs it, it leaves RFC §7.9 altogether in that commit, and if it is built, marks move into it and `marked` goes, so each fact keeps one route. RFC §7.8 loses marks and coverage, and §5.4's `server_cache` line loses "memory marks", in slice 9's schema commit.
  Answered (memory-ai-engineer, 2026-12-06): slice 9 carries the RFC changes in its schema commit, and slice 11's
  Sources read clears a mark that finds no current memory. `suggestions` deleted `GetChatState` too (its ruling of
  the same day), so the "if it is built" branch is closed and `marked` stays.
- **RFC §7.9's `MemoryService.Search` is missing from `schema/api/v1/memory.proto`.**
  - `search`'s slice 11 waits on it. Slice 12 here adds it, reading only the caller's file (`search`'s Owner line,
    option (a)), through `ingest.MatchMemories` so that 0024's one MATCH step stays one.
  - `MemoryHit` carries: `id`, `chat_key`, `content`, `created_at`, `state`, `source_count`, one cited message's id
    (from `Memory.sources`, which has no order), for the Sources route, and the chat's title, which the core
    resolves.
- **HI-3 is not enforced anywhere.**
  - `admit.go:62-74` checks only the month's quota. No gift, no history share, no pause.
  - `HistoryImport.paused` is written by `server/spaces/history.go` and read by no one. The core never reads it.
  - `history-ring` left it to me or `spaces-and-billing`. I take admission and the importer (slices 19 and 20).
    `spaces-and-billing` takes the gift's number and the Space screen's buttons.
  - `spaces-and-billing` has designed the gift (its slice 1, V2-390: `spaces.gift_left`, set once, and the store's
    period), so slice 19 is carded (V2-403), needing it. Line for `spaces-and-billing`'s owner: V2-403 writes
    `chats.FindHistoryLeft`, which your slice 2's `history_left` ticket calls; the share is history's own spend of the
    month, past the gift (Design).
  - Answered (`spaces-and-billing`'s owner, 2026-12-08, its "Hand-offs answered"): V2-441 is that ticket and calls
    `FindHistoryLeft` alone; usage is V2-440, and the Space screens V2-452 and V2-457. So slices 20 to 22 are carded:
    V2-512, V2-514 and V2-515.
  - Line for `spaces-and-billing`'s owner (2026-12-09): your Space screen's slot is filled by V2-514 (iOS) and V2-515
    (Android). Each adds `MemoryImportRow` to its design system and, inside your Spaces module, the slot's model over
    the core's `ObserveMemoryImport(space_id)` (V2-512) and your `PauseHistory`, `ResumeHistory` and
    `ContinueHistory` (V2-449), since no feature module imports another. Nothing else of your screen changes; no row
    shows while the status is none, so SP-1's answer changes no app.
- **HI-2 and HI-4 have no source.** No layer counts coverage. Decided above: the core counts, from receipts. Slice 20
  (V2-512).
- **Extraction pays for calendar entries that nothing stores.**
  - `ingest/plan.go:94-100` builds `Calendar` from the model's answer, and `server/chats` writes no calendar row,
    since D15 dropped the store.
  - The `calendar` eval metric still grades them.
  - I would cut calendar entries from `extract_window`'s output schema and its metric. C86's date rules stay in the
    memory text.
  - That is a prompt change, so it needs a paid eval run. It follows V2-40 (slice 8).
- **The evals hold two tasks that are not this feature's.**
  - `thresholds.json` keeps `generate_suggestion` and `refine_suggestion`, graded only by v1's TypeScript
    (`evals/graders/*.ts`, frozen).
  - `refine_suggestion` grades the wand that SU-3 removed, and `generate_suggestion`'s `context_used` measures context
    tools that C32 deleted.
  - These are for `suggestions`' design session to delete or port. Noted here because I own `evals/`.
- **Extraction costs 34% more than v1.** Round 1 measured 118.6 micro-USD a case against v1's 88.2. Nobody has asked
  why. V2-40's paid run records it, and slice 8 compares the request sizes.
- **product.md said "invalidates" where the code deletes.** Closed: the owner ruled (a) below, and ME-3 and ME-6 now
  say "outright" (the product steward's wording). Edits invalidate and keep history, as ME-3 says.
- Owner: is a deleted source's memory (a) deleted outright, as built, which keeps nothing of the message on the server
  (stronger for C21) and changes ME-3 and ME-6's wording, or (b) kept as invalidated history, struck through for its
  owner, which keeps derived text of a message the user deleted? Undoing (a) later is a migration plus one query;
  undoing (b) means purging rows. I build (a) meanwhile.
  Ruled (owner, 2026-12-07): (a), deleted outright, as built.
  Answered (memory-ai-engineer, 2026-12-09): taken; nothing to build. ME-3's and ME-6's wording is the product
  steward's, and product.md already says "outright".
- Owner: O-20, asked 2026-11-04: (a) approve V2-40's paid eval run, a few dollars on your key; or (b) defer it,
  so slices 1 to 7 still land but no prompt change (slice 8's calendar cut) can merge, and G1 has no quality
  evidence. Nothing else here waits on it.
  Ruled (owner, 2026-12-07): approve all, capped at US$10 in total: V2-40's paid run, `suggestions`' eval runs (each
  stops above US$1), and the recordings of OpenAI envelopes (and the no-credit `insufficient_quota` key). O-20 is
  closed; the cap is written into V2-40's, V2-35's, V2-376's and V2-386's Notes.
  Answered (memory-ai-engineer, 2026-12-07): slice 8 (V2-40) is ready. Before each run its builder adds up the costs
  in the commit bodies of V2-40, V2-376, V2-386 and V2-35, and stops here, under What is wrong, if the run could take
  the total past US$10. Nothing else here waited on O-20.
- Note (server engineer, 2026-12-09, V2-342), for slice 2 (V2-343): the ledger is `chats.NewLedger(data.Control,
  logger)`, which returns the `llm.Ledger`, not a bare `RecordUsage`: a function that returns a ledger records nothing
  (proposal 0029's verb rule), and `RecordUsage` is the query's name. So `server.go` builds
  `llm.New(client, key, chats.NewLedger(data.Control, logger))` before `chats.New`. A failed insert is logged by its
  SQLite result code (`sqlite_code`, through the new `store.ReadSQLiteCode` and `logging.Attr.LogSQLiteCode`), or
  the error's class when no statement failed. Rows go through `WriteQuiet`, so the deferred ticker is not woken
  once per model call.
- Owner: put `OPENAI_API_KEY` on staging-v3 as a Fly secret. C133 already authorizes staging's spending on your key;
  setting the secret is an account action. Slice 2 makes the key required outside dev, so the staging deploy waits on
  it.
- Note (product steward, 2026-12-08), for admission (`admit.go`, slice 19), which counts the Space's month:
  - Ruled (owner, 2026-12-08), on `suggestions`' metering line: Generate and Ask use a bigger model and count as five
    messages each, plus a count for each tool call that fetches memory ("they should use a bigger model, count 5x
    plus per tool-call to get memory"). BI-4 and C134 are amended; how many messages one memory-fetching call counts
    as, and what Generate and Ask do once the month is spent, are **Pending** the owner on BI-4.
  - Ruled (owner, 2026-12-08), from the steward's SP-4 question: a Space's shared memories on the phone follow its
    chats: kept at sign-out, removed when a different account signs in ("lifecycle follows chats, removed if
    different account signs in"). SP-4 and ID-7 are amended. This file's Design keeps no memory text on disk, so what
    "kept" covers on the phone (marks, held options) is the owners' to say, with `sign-in` and `account-erasure`.
  - Answered (memory-ai-engineer, 2026-12-09), on metering: Generate and Ask spend `space_usage.messages`, never
    `history`, so admission's `FindHistoryLeft` and V2-403 are unchanged (Design, "HI-3 is enforced twice"); agreed
    with `suggestions`' owner, who is me. Their own admission waits on BI-4's Pending, in `suggestions`.
  - Answered (memory-ai-engineer, 2026-12-09), on SP-4: of memories, the phone keeps only marks, which are message
    columns: kept at sign-out, erased with the messages when a different account signs in (V2-350). The memory
    queue follows too (Design). Shared memories reach the phone only in a search's answer, held in memory while shown,
    so nothing of them is on disk to keep. Held options are `suggestions`' to say at its next return.
  - Ruled (owner, 2026-12-08): a Space starts free and the plan only upgrades it (`spaces-and-billing`'s first Owner
    line). Whether a free Space is memorised, and with what allowance, is **Pending** the owner on SP-1; until then
    admission funds only a paid Space, as built. Nothing here waits on it: `authz.Check` decides what is funded, and
    the import row shows only when the core's status is not none (slices 20 to 22), so the answer changes no app.
  - Ruled (owner, 2026-12-09), on SP-1's Pending: a Space not yet paid, or whose payment lapsed, is a "liminal space"
    with no AI at all ("it should be like a paid space but with nothing that costs me money (e.g. no ai at all)"), so
    it memorises nothing, has no allowance and funds no chat, as admission is built. SP-8 replaces SP-1's Pending; ME-1,
    ME-5, NF-1 and C153 are amended. Remember this in a chat whose Spaces are all liminal makes no memory; what it shows
    there is **Pending** (SP-8). The product steward's reading, awaiting the owner and not in NF-4 (which keeps "the
    Space is paid"): members of a liminal Space keep reading the memories already made; a member reads them only
    through search, whose query is one embedding call (Design, Space search), so nothing is built on it yet.
  - Ruled (owner, 2026-12-09), replacing C48's oldest-Space funding: a chat's processing usage is prorated across all
    the paid Spaces holding it ("can we implement proration of usage across all paid spaces? seems like the only fair
    option rather than the oldest always bearing"), in equal shares (the product steward's reading). BI-4 and C48 are
    amended. What processing does once one of those Spaces has spent its month, and whose gift a chat's history
    spends, are **Pending** the owner on BI-4.
  - Ruled (owner, 2026-12-09), on BI-4's two Pendings: one memory lookup counts one message on top of the five for
    the model turn, and once the month is spent reply options and Ask stop, options already made still showing and
    the reply sheet saying the month is used up, with Upgrade (`suggestions`' two Owner lines).
  - Ruled (owner, 2026-12-09, second batch), asked by the product steward, each the recommended option unless said:
    - (G1) Members of a liminal Space read the memories already made of its assigned chats by word search only, with
      no call that costs money, and nothing new is made. This replaces the steward's reading above. Space search
      (Design) needs a words-only path for a liminal Space, with no embedding call and so no vector rerank; its design
      is this feature's. SP-8, NF-4, CH-11 and C153 are amended.
    - (G4) Remember this in a chat whose Spaces are all liminal makes no memory and shows the same upgrade prompt as
      the Space's banner (ME-5).
    - (G5) A chat shared by paid Spaces when one has spent its month: the Spaces with allowance left share the cost,
      memorising stops only when all are spent, and each Space's gift pays its own share of the chat's history (BI-4,
      C48), so admission refuses a shared chat only once every paid Space holding it is spent.
    - (G6, not the recommendation) The model gets a memory-search tool for reply options and Ask and calls it as often
      as it needs, each call counting one message on top of the five (`suggestions`' lookup line). The "one lookup,
      six messages" above is replaced; admission counts what each turn's calls add.

## Slices

Each slice runs one session. "Opus" or "Sonnet" is the builder's model by proposal 0031. Slices on `server/chats`,
`server/ingest`, `server/llm` and content are `risk: high`. No slice changes `ingest.RunPipeline`'s purity, the
two-transaction commit, the processed set or the bucket-first answer of a delete. Every app slice has the art
director judge its changed images (blocking).

**Done, as history:**
- V2-112: rebuild the server's memory search index in bounded steps (70f0055c4).

**Order** (carded 2026-12-06, ranked in this order): 1 V2-342, 2 V2-343, 3 V2-344, 4 V2-345, 24 V2-346, 6 V2-347,
5 V2-348, 9 V2-349, 10 V2-350, 11 V2-351, 12 V2-352, 13 V2-353, 14 V2-354, 15 V2-355, 16 V2-356, 17 V2-357,
18 V2-358; then, carded 2026-12-07, 19 V2-403; then, carded 2026-12-09, 25 V2-511, 20 V2-512, 21 V2-514,
22 V2-515. Slice 7 is V2-149 and slice 8 is V2-40, both kept and rewritten; slice 23 is V4-04, rewritten, and needs
every carded slice, `search`'s V2-464, V2-465, V2-537 and V2-538, and `history-ring`'s V2-497.
- Ready now: slices 1, 3, 7 and 8 (O-20 closed 2026-12-07). The rest wait on tickets, not questions.
- Every slice is carded. `search`'s slice 19 (shared memories in its scope, on V2-511) is carded as V2-537 (core)
  and V2-538 (apps), both among V4-04's needs (2026-12-09). One other feature's slice joins V4-04's needs when
  carded: `sign-in`'s slice 18, which keeps the memory queue past a sign-out (the Outcome's proof 8).
- Files shared between slices are sequenced by needs: 3 then 4 (`Pass`, `session.go`, migrations), 2 before 24 and
  9 (`chat.proto`; 24 and 9 edit different messages), 24 before 18 (`window.go`), `spaces-and-billing`'s V2-390
  before 19 (`admit.go`, the control migrations), and every slice whose test lives in `server/flows/memories` after
  2, which creates it.
- Reviewers: tickets naming the security engineer carry `with: security-engineer (blocking)`, and app tickets the art
  director.
- No old ticket is dropped: V2-40, V2-149 and V4-04 are slices, rewritten. No open ticket of another feature, or
  of none, holds this feature's work (bodies read 2026-12-07, and again 2026-12-09 for the import, "Shared by" and
  HI-2 to HI-4): V3-06's memory sparkle and Sources entry point to slice 13, V3-11 holds no memories part, and
  first run's `ImportRow` (V2-279) is the network import, not this one.
- Slice 25 (V2-511) and V2-352 both edit `server/chats/memories.go` and `memory.proto`; V2-511 needs V2-352.
- Slices 8 and 24 both touch `server/ingest` (8 the extraction's output, 24 its participants); whichever lands
  second rebases, and 24's free eval dry run checks the prompts after both.

1. **The server keeps a usage record for every model call.** V2-342. server-engineer, Opus, `risk: high`.
   - Recipe: `add-test`.
   - Files:
     - `server/store/control/NNNN_usage_ledger.sql`: `usage_ledger(at, task, model, outcome, known, input_tokens,
       cached_tokens, output_tokens, reasoning_tokens, cost_micros)`, STRICT, with no user id and no content;
     - `server/store/control/queries.sql`;
     - a `RecordUsage` function in `server/chats`, beside `New`, which writes an `llm.Usage` without its `Tenant`.
   - Done: a unit test beside it writes a known and an unknown usage and reads both rows back, and `mise run check`
     passes.
   - Must not change: `llm.Usage`'s fields, or the gateway's retry rules.
2. **The server serves ChatService and MemoryService.** V2-343. server-engineer, Opus, `risk: high`. Needs slice 1.
   - Recipe: `add-test`. Reference: how `BuildMux` mounts `spaces.New`.
   - Files:
     - `server/config/config.go`: `OPENAI_API_KEY` as a `sensitive.Secret`, required in staging and production,
       revealed only by `server/llm` (already among `lint.yml`'s secret-readers);
     - `server/server.go`: build `llm.New(&http.Client{Transport: llm.NewTransport()}, key, RecordUsage)` and
       `chats.New(data.Control, data.Tenants, boot, models, copies, logger)`;
     - `server/services/services.go`: mount `chats.Service` and `chats.NewMemories`, and delete `unserved` and
       `refuseUnserved`;
     - the "The server does not serve it yet" lines in `schema/api/v1/chat.proto` and `memory.proto`, in a schema
       commit of their own.
   - Done:
     - a `server/flows/memories` test through `BuildMux`: sign in, create a bypass Space with the chat, upload a
       window over the OpenAI stub, `List` shows the memory, `DeleteSource` removes it, and `usage_ledger` holds one
       row per model call of the run;
     - `mise run check` and `mise run gate` pass.
   - Then deploy to staging-v3 by `mise run deploy:staging`, once the Owner line's secret is set. The ticket ends at
     the gate; the deploy is not in it.
   - Must not change: admission, the receipt rule, or `server/llm`'s transport.
3. **The core registers its chats.** V2-344. core-engineer, Sonnet. Independent of 1 and 2, since it runs against
   the server stand-in.
   - Recipe: `add-test`.
   - Files:
     - `core/store/NNNN_chat_registered.sql`: `chat.registered_at`;
     - `core/store/queries.sql`;
     - `core/sync/register.go`: in `Pass`, before planning, one `RegisterChats` per linked account for the chats with
       no `registered_at`, at most 1000 a call;
     - `core/sync/session.go`'s forget list.
   - Done: `core/flows` tests show that:
     - a linked fake account's chats are registered once;
     - a new chat is registered on the next pass;
     - after `CloseSession` they are registered again;
     - only a staging build sends `account_id`.
   - Must not change: the pass's upload order, or `GetState`'s max-age rule.
4. **A delete reaches memories, even across a kill.** V2-345. core-engineer, Opus, `risk: high` (C10, C12). Needs
   slice 3 and `whatsapp-fidelity`'s slice 5 (V2-248), which splits `writeRedaction`.
   - Recipe: `add-test`; a replay case by `record-a-replay-case` once `core/cmd/devclient` exists.
   - Files:
     - `core/store/NNNN_forget.sql`: `forget(chat_id, source_id)`, written in the removal's transaction by
       `writeRedaction`'s tombstone and whole-row delete (never a view-once opening) and by `deleted_message`'s write
       (V2-94), for any message of a chat that has a `plan` row, whether or not that message was planned, since
       another phone may have uploaded it;
     - `core/sync/forget.go`: in `Pass`, before uploads, send the due `forget` rows with `DeleteSource`, 500 a call,
       and delete them on success, with the upload's backoff;
     - `core/sync/session.go`: before the sign-out's forget, one bounded send of the queue (5 s);
     - `core/bridge/write.go`.
   - Done: `core/flows` tests show that:
     - a delete for everyone on the fake network ends in `DeleteSource` with its id, after a core restart between
       the delete and the pass;
     - a delete in a chat with no `plan` row sends nothing;
     - an Unavailable answer keeps the row;
     - a sign-out sends a queued delete first.
   - Must not change: `writeRedaction`'s erase of the local row, or the forget-then-token order on sign-out.
5. **An edit re-extracts.** V2-348. core-engineer, Sonnet. Needs slice 4's merge, since the same files move, and
   slice 2 for its server test.
   - Recipe: `add-test`.
   - Files:
     - `core/store/queries.sql`: `EditPart` and `EditMessage` also write an `edit(chat_id, source_id)` row when the
       chat's `planned_seq` is past the row's seq;
     - `core/sync/plan.go`: cut those messages into `WINDOW_KIND_EDIT` windows, each carrying its message at its new
       revision;
     - `core/sync/session.go`: the sign-out's forget empties the `edit` queue;
     - the migration.
   - Done:
     - `core/flows` tests show that an edit after a window's receipt uploads one EDIT window with the new revision,
       and that an edit before planning uploads nothing extra;
     - a `server/flows/memories` test shows the old memory as `MEMORY_STATE_INVALIDATED` and a new one current.
   - Must not change: `window.DeriveKey`, or live-before-history order.
6. **A memory's text reaches its owner (proposal 0020).** V2-347. contracts-engineer with the security-engineer,
   Opus, `risk: high`. 0020 is accepted (ruled 2026-12-04); needs slice 2 for its server test. The security engineer
   blocks it.
   - Recipes: `add-tool-test` for codegen, and `add-test` for the server.
   - Files:
     - first commit: RFC §8.1's sentence on requests gains the response side, the analyzer's doc changes, and 0020's
       status becomes Accepted;
     - the go-server generator: `SetMemoryContent(m *apiv1.Memory, t sensitive.Text)`, one setter per CONTENT field
       of a response;
     - `sqlc.yaml`'s override typing `memories.content` as `sensitive.Text`;
     - `server/chats/memories.go`'s `buildMemories`, and its "Content stays unset" comment, deleted.
   - Done:
     - a `server/flows/memories` test shows `List` and `BySources` return the text;
     - the content analyzer's testdata still fails a hand-written read or write of the field;
     - `mise run check` passes.
   - Must not change: the rule against reading content in the server, or any sink rule.
7. **V2-149: Space search reads the rebuild's state once, and filters chats once.** server-engineer, Opus,
   `risk: high`. The ticket's Notes are this slice, unchanged but for a pointer here. Needs nothing above.
8. **V2-40: the paid eval run, then the calendar cut.** memory-ai-engineer, Opus, `risk: high`. Ready: the owner
   approved it (O-20, 2026-12-07). The ticket is rewritten to this slice.
   - The cap: US$10 in total across this slice's runs, `suggestions`' eval runs (V2-376, V2-386; each stops above
     US$1) and V2-35's envelope recordings. Each run's cost goes in its commit body; before a run, add up those
     tickets' commit bodies (`git log --grep`), and if the run could pass the cap, stop and say so under What is
     wrong. A dry run, which is free, comes first.
   - Run `mise run eval -- -task extract_window` and `-task classify_replyability` at today's thresholds. Record the
     cost per case and per 1,000 messages. Compare one window's request tokens with v1's, to explain the 34%.
   - Then, in a second commit: delete `Calendar` from `extract_window`'s output schema, from `ingest/plan.go` and
     from `ingest.Entry`, and delete the `calendar` metric from `thresholds.json` and the runner. Run it again: the
     cost must fall and every other metric hold.
   - Done: both runs are in the commit bodies, and `mise run check` passes.
   - Must not change: the datasets, the other thresholds, or the model (C81).
9. **The server answers each upload's marked messages.** V2-349. Schema commit, then server-engineer, Opus,
   `risk: high`. Needs slice 2.
   - Recipe: `add-test`.
   - Files:
     - `schema/api/v1/chat.proto`: `WindowSummary.marked`, message ids, SENSITIVITY_IDENTIFIER, at most the upload's
       messages; in the same commit RFC §7.8 loses marks and coverage, and §5.4's `server_cache` line loses "memory
       marks" (the ruling);
     - `server/chats/chats.go`: `addSummary` reads `ListCitingMemories` for the upload's message ids, active memories
       only, in the read it answers from.
   - Done: `server/flows/memories` tests show the following:
     - a window's answer names the messages its memories cite;
     - a second device's upload of the same messages, all skipped as processed, names them too;
     - after `DeleteSource`, a re-upload names none.
   - Must not change: the receipt's stored fields, or the processed set.
10. **The core keeps memory marks.** V2-350. core-engineer, Sonnet. Needs slices 5 and 9, and `chat-list`'s held-state
    reader (V2-239), from which "funded" is read.
    - Recipe: `add-test`.
    - Files:
      - `core/store/NNNN_memory_mark.sql`: `message.memory_mark`;
      - `core/sync/upload.go`: set and clear marks from an answer that carries a summary (its `marked`); an answer
        without one changes no mark, so its rows stay `PENDING`;
      - `core/store/queries.sql`: `forget` and `edit` rows clear the mark;
      - `core/store/timeline.go:164`: read the column, with `PENDING` for a planned row of a funded chat with no
        answer yet.
    - A mark is the message's: a sign-out keeps it, and `forgetSession` never touches it (Design).
    - Done: a `core/flows` test over the server stand-in shows marked, pending and cleared rows. A sign-out keeps the
      marks, and a sign-in again's re-upload clears one whose memory went meanwhile.
    - Must not change: what `TimelineRow` diffs emit for unchanged rows (CH-12).
11. **The core's MemoryService.** V2-351. Schema commit, then core-engineer, Opus, `risk: high` (memory text crosses
    the core in CONTENT fields). Needs slices 6 and 10.
    - Recipe: `add-core-service`. Reference: `core/inbox/inbox.go#Service.ObserveInbox`.
    - Files:
      - `schema/core/v1/memory.proto`, with these methods:
        - `ListChatMemories(chat_key, after)`;
        - `ListMessageMemories(chat_key, message_id)`: the Sources sheet, each memory with its cited messages
          resolved from core.sqlite, or "deleted from the phone";
        - `Remember(chat_key, message_id)`, which answers the memories made, or `FAILED_PRECONDITION` with the
          Spaces to add the chat to;
        - `DeleteMemory(id)`;
        - `ClearChatMemories(chat_key)`;
      - `core/memory/` (package doc, `Service`, one file per verb group);
      - `core/core.go`'s wiring.
    - Remember sets its message's mark. `DeleteMemory` (and so Undo) asks `BySources` for the memory's cited messages
      and rewrites their marks. `ClearChatMemories` clears every mark in the chat. A `ListMessageMemories` that finds
      no current memory clears that message's mark (the chief architect's condition).
    - Done: `core/flows/memories` tests over the server stand-in cover each method, the marks after each, Remember's
      Undo, and a refused Remember in a no-Space chat. Nothing but the mark is written to disk.
    - Must not change: `core/sync`'s client deadlines (`rememberWait`).
12. **MemoryService.Search on the server.** V2-352. Schema commit, then server-engineer, Opus, `risk: high`. Needs
    slices 6 and 7.
    - Recipe: `add-test`.
    - Files:
      - `schema/api/v1/memory.proto`: `Search(query SENSITIVITY_CONTENT min_len 1, chat_key optional, limit at most
        50)`, returning `repeated Memory`;
      - `server/chats/memories.go`: calls `ingest.MatchMemories` on the caller's own file, with the caller's chats
        (or the one chat) as its chat filter. No second MATCH function (proposal 0024).
    - Done: `server/flows/memories` tests show an English query, a Chinese two-character query, a Malay query and a
      chat filter, with only current memories.
    - Must not change: Space search's plan, or V2-149's single read.
    - `search` builds its slices 13 and 14 on this.
13. **The Sources sheet opens from the mark, on both apps.** V2-353. chat-ux-engineer, Sonnet. Needs slice 11,
    `conversation`'s slice 6 (V3-05, the iOS conversation screen) and its V2-202 (Android's view model).
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files:
      - a schema commit: `schema/routes/v1/routes.proto` gains `MemorySources(chat_key, message_id)`;
      - `ios/Packages/DesignSystem`: `MemoryRow` taking plain values (current; superseded, struck through with
        "Replaced by"; invalidated; shared, "Shared by" and a name, or "Shared by a member" when the name is empty,
        opening nothing), which `search` and `suggestions`' sheet draw too, passing the name as it is;
      - `ios/Packages/Features/Memories/` with `SourcesSheet` and `SourcesModel`, which the app maps from the route.
        `MessageBody`'s `onMemories` pushes it.
      - Android: `android/designsystem`'s `MemoryRow` with the same states and shared form, and
        `android/feature/memories/`'s Sources sheet and model, mapped from the generated `Route.MemorySources`.
    - Done: snapshots and Roborazzi boards of each row state (the shared form with a name and with an empty one
      among them) and of a deleted source, at the largest text size; a model test over the fake core on each app.
    - Must not change: the design system's mark.
14. **Remember this, with Undo and the Space offer, on both apps.** V2-354. chat-ux-engineer, Sonnet. Needs slice 13
    and `conversation`'s slice 12 (V2-209, the long-press menu), V2-202 (Android's view model); slice 12 holds Android's
    selection mode too.
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files: the menu's Remember this action, an Undo toast, and the no-Space offer, which opens `spaces-and-billing`'s
      assign sheet. Until that sheet exists, the offer says the chat needs a Space and links to Spaces.
      - Android: in `android/feature/memories/`, Remember this sits in selection mode's top bar or overflow (CH-7),
        with an Undo snackbar and the same offer.
    - Done: snapshots and boards, and a model test on each app showing Remember, Undo and the offer.
    - Must not change: the menu's item order (CH-7), or Android selection mode's other actions.
15. **Chat info's Memories section, on both apps.** V2-355. chat-ux-engineer, Sonnet. Needs slice 13 and
    `media-and-chat-info`'s slice 16 (V2-315, both apps).
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files: `ChatMemoriesSection`: newest first, paged by `ListChatMemories`, swipe to delete, and "Clear memories"
      with a confirmation.
      - Android: the section in `android/feature/memories/`, with swipe or long-press to delete as the platform does.
    - Done: snapshots and boards of empty, a page and a superseded row; a model test on each app of delete and clear.
    - Must not change: chat info's frame, which `media-and-chat-info` draws.
16. **Merged into slices 13 and 14** (V2-356, dropped 2026-12-09): one session builds both apps.
17. **Merged into slice 15** (V2-357, dropped 2026-12-09): one session builds both apps.
18. **Media reaches memories.** V2-358. core-engineer, Opus, `risk: high` (a contact's raw media leaves the phone).
    Needs `media-and-chat-info`'s slice 4 (V2-300, the cache and `FetchMedia`) and slice 24 (both edit
    `core/store/window.go`).
    - Recipe: `add-test`.
    - File: `core/store/window.go` sets `WindowPart.media` from the cached bytes, within `window.MediaBytesMax`. A
      part whose bytes are not cached yet holds its window for at most one fetch pass.
    - Done: a `core/flows` test shows an image part carrying its bytes and type. A server test of a described image
      exists already.
    - Must not change: the window's token budget.
19. **Admission enforces the memory import's gift, share and pause (HI-3).** V2-403. server-engineer, Opus,
    `risk: high`. Needs `spaces-and-billing`'s slice 1 (V2-390: `spaces.gift_left` and the store's period, both in
    the files below) and this file's slice 2 (V2-343, since its flow test lives in `server/flows/memories`).
    - Recipe: `add-test`, failing test first.
    - Files:
      - a control migration, `space_usage.history`, and `server/store/control/queries.sql`;
      - `server/chats/admit.go`: `FindHistoryLeft`, the one formula (Design). A `HISTORY` window is refused while
        `history_paused` (`ErrHistoryPaused`) and past `FindHistoryLeft` (`ErrHistoryShare`); the reservation keeps
        history in flight and month in flight apart, so a gift-funded window never refuses a live one;
      - `server/chats/run.go#commitControl`: once `CommitWindow` inserts, a history window spends the gift first and
        counts the rest in `messages` and `history`, in the same control transaction;
      - `server/chats/chats.go`: the two errors beside `ErrQuota`, answered by `refuseExhausted`. No schema change:
        the core tells them apart by its held state (slice 20).
    - Done: `server/flows/memories` tests show the gift spent first; a used-up month admitting gift-funded history
      and refusing a live window; a pause refusing history and admitting live; the share refusing, and a Continue
      lifting it to the quota and no further; and a replayed window spending the gift once. A unit test pins
      `FindHistoryLeft`'s edges.
    - Must not change: the monthly quota rule for live windows, single flight, the two-transaction commit, or who sets
      the gift.
20. **The importer obeys, and counts coverage (HI-2, HI-4).** V2-512. Schema commit, then core-engineer, Sonnet.
    Needs slices 10 (V2-350) and 19 (V2-403), and `spaces-and-billing`'s V2-440 (`SpaceUsage`'s state in `GetState`)
    and V2-441 (`history_left`). Coverage counts message and notice rows, as windows carry them.
    - Recipe: `add-core-service`. Reference: `core/inbox/inbox.go#Service.ObserveInbox`.
    - Files:
      - `core/sync`: no new history window, and unsent ones wait, while the held state's `HistoryImport` says paused
        or its `SpaceUsage` says `history_left` is 0 (never a second formula on the phone); live and edit go on;
      - `schema/core`: `ObserveMemoryImport(space_id)`, with read, total, failed, unavailable and the status (none,
        up to date, reading, paused, paused automatically, stopped for usage). None means the Space funds no memory
        now, so the apps draw no row, and SP-1's Pending changes no app;
      - `core/memory/import.go`, wired in `core/core.go`.
    - Done: `core/flows` tests show a paused or spent Space uploading live and no history with no refused call, the
      counts across a kill, a pause and a resume, and each status. The status follows the held state with no poll
      (C92).
    - Must not change: live-first order, `readAskedDelay`'s per-window hold, or the held state's one reader.
21. **The memory import's row, on both apps.** V2-514. chat-ux-engineer, Sonnet. Needs slice 20 and
    `spaces-and-billing`'s V2-452 (the Space screen on both apps and its empty slot) and V2-449 (`PauseHistory`,
    `ResumeHistory`, `ContinueHistory`).
    - Recipes: `add-snapshot-test` and `add-test`. Reference: slice 13's `MemoryRow`.
    - Files: `ios/Packages/DesignSystem`'s `MemoryImportRow` over plain values: "n of m messages read", a bar, the
      status in words and the one action the caller passes; and in `ios/Packages/Features/Spaces`, the slot's model
      over `ObserveMemoryImport(space_id)` and `SpaceService`, drawing no row while the status is none. It is not
      first run's `ImportRow`.
      - Android: `android/designsystem`'s `MemoryImportRow` and `android/feature/spaces`' slot model, the same.
    - The row shows on the Space screen only, and first run draws it nowhere: a memory import needs a paid Space
      (C153, C134), a Space is liminal, with no AI, until its upgrade (SP-8, owner, 2026-12-09), and first run's
      First Space opens New Space, whose Space screen shows the row once the Space is upgraded. Importing Chats'
      `ImportRow` is the phone's import from the network, a different thing.
    - Done: snapshots and Roborazzi boards of each status as owner and member, and a model test on each app of Pause,
      Resume, Continue and a hidden row over the fake core.
    - Must not change: the Space screen's layout, which `spaces-and-billing` owns.
22. **Merged into slice 21** (V2-515, dropped 2026-12-09): one session builds both apps.
23. **Prove it.** V4-04, rewritten. memory-ai-engineer with the device-lab-engineer and the product-steward. After
    every other slice, `search`'s slices 13, 14 and 19, `sign-in`'s slice 18, and `history-ring`'s slice 12
    (V2-497). V4-04 needs every carded one, `search`'s slice 19 (V2-537, V2-538) among them; `sign-in`'s slice 18
    joins when carded.
    - Make the Outcome's nine recordings on both platforms, and link them from the ME and HI rows of the memories
      parity checklist.
    - V4-04's old parts map as follows:
      - (a) is slices 11, 13, 14 and 16;
      - (b) is slices 11, 12, 15, 17 and 25, with `search`;
      - (c) is slices 19 to 22;
      - (d) is `history-ring` slice 12.
24. **A window holding the user's own send is accepted: own messages are known by `from_me` (proposal 0041).**
    V2-346. server-engineer with the contracts-engineer (schema), Opus, `risk: high` (content path). Needs slice 2
    (both edit `chat.proto`, and its server test lives in `server/flows/memories`). 0041 is accepted with changes
    (2026-12-07), and the ticket follows the ruling.
    - Recipe: `add-test`.
    - Test first: `core/harness/backend` gains an upload exchange that validates the request as the server's door
      does (`protovalidate`), since the strict stub matches bodies only; then a `core/flows/appsends` test: a send in a
      funded chat with no other own message, its window uploaded. It fails today on the empty sender; its failure on
      main goes in the commit body, and it lands with the fix.
    - Files:
      - `schema/api/v1/chat.proto`: `WindowMessage`'s type holds own or another's (an own message has no sender id,
        any other has one, never both; the contracts engineer's shape, no CEL rule and no empty sender alone),
        `owner_name` on both requests, both `self` fields reserved;
      - `core/store/window.go` and `queries.sql`: `from_me` copied, no sender for an own row, `owner_name` from the
        name the account's `self_id` has today, `ListSelfSenders` gone;
      - `server/ingest` (`ingest.go`, `participants.go`, `replyability.go`) and `server/chats/chats.go` (Remember), by
        the answers in What is wrong.
    - Done: the test passes; `server/ingest` tests show one owner speaker whatever the own ids, and no reply target
      among own messages; a `server/flows/memories` upload with a `from_me` message is answered; `buf breaking`,
      `mise run check` and `mise run gate` pass.
    - Must not change: `RunPipeline`'s purity, `window.DeriveKey`, `llm.ExtractParticipant`'s shape, the evals'
      datasets, or `core/bridge` (`sending`'s).
25. **Search also finds the Space's shared memories, each with its owner.** V2-511. Schema commit, then
    server-engineer, Opus, `risk: high` (server authz, content in a response). Needs slice 12 (V2-352, which it
    extends; V2-149 through it). The security engineer blocks it.
    - Recipe: `add-test`.
    - Files:
      - `schema/api/v1/memory.proto`: `MemoryServiceSearchResponse.shared`, `repeated SharedMemory` (id, content,
        created_at, owner `user_id`; no chat key, no sources);
      - `server/search`: `SearchWords(ctx, actor, words, limit)` sharing `Search`'s grant, fan-out and exact rerank
        (Design, "Shared memories in search"), over every Space of `authz.ReadSpaces(actor)`, the actor's own chats
        left out, one file open per member, the query embedded once through `server/llm`, and no epochs;
      - `server/chats/memories.go`: `Search` without `chat_key` fills `shared` through a function value
        `NewMemories` takes (proposal 0030), wired in `server/server.go`.
    - Done: `server/flows/memories` tests with two members show a shared hit with its owner's id and no chat key;
      none after an unassign, for a chat never assigned, for a non-member, or for a lapsed Space; one's own memories
      never in `shared`; one embedding row in `usage_ledger` per query, none with no chat granted. `buf breaking`,
      `mise run check` and `mise run gate` pass.
    - Must not change: `Search`'s plan for suggestions and Ask (candidates, rerank, epochs), V2-149's single read,
      `authz.Check`'s rules, or V2-352's own answer.
    - `search` builds its slice 19 on this.
