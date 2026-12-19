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
   right after a relaunch (ME-6). In a chat whose Spaces are all liminal, Remember this makes no memory and shows
   the Space banner's upgrade prompt (ME-5, SP-8).
6. Search, Memories scope: "wine" finds memory 1, and tapping it opens its Sources sheet (CH-11). On a second
   member's phone in the same Space, "wine" finds it "Shared by" the first member; once the Space lapses, "wine"
   still finds it, by its words, with no model call in staging's usage records (SP-8); once the chat is unassigned,
   it does not (C12).
7. A chat of 5,000 or more messages is added to the Space. The memory import shows "n of m messages read" rising. It
   pauses and resumes from the Space screen, and it survives two app kills (HI-2, HI-4). A Space past its history
   share shows "automatically paused to save usage" with Continue (HI-3).
8. Signing out and in again on the same phone keeps every mark, with no model call (staging's usage records show
   none), and a message deleted while signed out loses its memories once signed back in.
9. Evals: `mise run eval` for `extract_window` and `classify_replyability` passes at `evals/thresholds.json`. The
   cost per 1,000 messages from staging's usage records is in the commit body (V2-40).

## Design

As built on main on 2026-12-04, layer by layer, and checked again on 2026-12-06 and 2026-12-10. Since then V2-342 (the
usage ledger), V2-149 (Space search's single read) and V2-343 (the services served) merged; the server paragraphs
below say so, and the rest is unchanged.

**Server: the pipeline (built and tested; served since 2026-12-10, below).**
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
  `suggestions` (RFC §7.6). V2-149 tidied it (72dd56c63).
- **Served since V2-343 (267ec9370, 2026-12-10), dark on staging.** `server.Run` builds the gateway over
  `chats.NewLedger` and `BuildMux` mounts both services; `OPENAI_API_KEY` is required outside dev, so staging serves
  them once the Owner line's secret is set.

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
- Both tasks pass at today's thresholds on V2-40's branch (2026-12-12, at review), and extraction no longer writes
  calendar entries: 90.9 micro-USD a window, 104.1 a classification. The runs' costs are in V2-40's commit bodies.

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
  - "n of m messages read", per Space: m is the message and notice parts on the phone of the chats that Space holds
    while it is paid, and n those in windows with a receipt. A chat in two paid Spaces counts in both, since both pay
    for it (BI-4's proration, owner, 2026-12-09) and its reading is the same windows. A liminal Space has no count:
    its status is none. Failed and unavailable come from the receipt's summary.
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
  - Generate and Ask (five messages each, plus one for each memory search the model makes, at most 20 an answer;
    owner, 2026-12-08 and 2026-12-09, G6) spend the month as a live window does: `space_usage.messages`, never
    `history`. So `FindHistoryLeft`'s inputs and formula are unchanged: their spend lowers history's room only
    through "never past the quota", as live usage does. Their admission, and their stop once the month is spent, are
    `suggestions`' (mine too), whose Pendings are answered.
  - `FindHistoryLeft` is one Space's, and stays so under proration: a Space's share of a window is checked against
    its own room (next bullet).
- **A chat's processing is shared by its paid Spaces** (BI-4, C48; owner, 2026-12-09, replacing the oldest Space).
  - `authz.Process`'s Grant names every paid Space of the actor's that holds the chat, in assignment order, not only
    the first. The first stays named, for `suggestions`' All (C48: the first assigned paid Space's options).
  - Admission splits a window's messages into equal shares over the named Spaces that have room for it, by
    `spaces-and-billing`'s split ("Shared costs", its slice 29: n div k each, the remainder one each to the Spaces
    with the most month left, ties by id; a share larger than a Space's room takes the room and the rest re-splits).
    Room is mine: for a live or edit window, the month left; for a history window, the Space's `FindHistoryLeft`,
    which spends its own gift first, and none while it is paused. A window is refused only when the named Spaces'
    rooms together cannot hold it, so memorising stops only when all are spent (G5).
  - The reservation holds each Space's share apart, and `commitControl` counts each share in its Space's
    `space_usage` (and `history`, after its gift) in the one control transaction, idempotent on `committed_windows`
    as today. The usage ledger stays without user or Space; the shares are in `space_usage`.
  - A Space that paused its import pays no history share; history goes on under the others, as a spent Space's does
    (HI-3's third bullet). This is mine to decide meanwhile; it is under What is wrong as an Owner line.
  - The core gates history per chat on all its paid Spaces: it holds a chat's history only while every one is
    paused or has no `history_left`.
- **A liminal Space has no AI** (SP-8, C153; owner, 2026-12-09).
  - Nothing of a chat whose Spaces are all liminal is processed: `authz.Process` already refuses it (no paid Space,
    `ErrNotFunded`), so the planner, which plans only funded chats, plans nothing.
  - Remember this there makes no call: the core sees from the held state that the chat's Spaces are all liminal, and
    answers them (each with whether the person owns it), so the app shows the banner's upgrade prompt, listing the
    ones the person owns (ME-5, SP-8, G4).
  - A person's own search is words only and makes no model call (slice 12), so it serves them whatever their
    Spaces' state, as `List` and `BySources` do (ME-7).
  - Members read the memories already made of a liminal Space's assigned chats by their words only (G1, NF-4, CH-11):
    a second tier of the shared search. `server/authz` gains a read, `ReadMemoryWords`: members, and the chat
    assigned by its owner, paid or not; `spaces-and-billing`'s slice 6 builds it. `ReadMemories` stays paid only, so
    suggestions and Ask never read a liminal Space's memories. A chat granted only by `ReadMemoryWords` is searched by `ingest.MatchMemories`' BM25 candidates with no
    embedding and no rerank; its hits follow the meaning-ranked ones in `shared`, interleaved across files by their
    rank in each file, newest first on a tie, since BM25 scores of different files do not compare. A memory granted
    both ways is in the first tier. A search granted only words makes no model call.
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
    comes with it in slice 13 (both apps).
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
  `PauseHistory`, `ResumeHistory` and `ContinueHistory` (V2-449). Slice 21 fills the slot on both apps.
  - It owns the liminal Space's banner and upgrade prompt, `UpgradeBanner` in each design system (its slice 30,
    V2-540; SP-8, G2, its words drafted for the owner), whose Upgrade opens `SpacePlan(space_id)` (its V2-447). Slice
    28 (V2-544) shows it from Remember this in an all-liminal chat.
  - It owns `server/authz`'s liminal reads (its slice 6, which adds the words-only read slice 26 searches through)
    and proration's split (its slice 29, in admission, which I review). I own room per Space (`FindHistoryLeft`,
    V2-403) and the core's side (slice 27). Lines for it and the chief architect are under What is wrong.
- `suggestions` (mine too) shares `server/search`, `ingest.MatchMemories`, the receipt's replyable ids and V2-149.
  - Its model's memory-search tool (G6; `suggestions`' Design, "The model searches the Space's memories itself", and
    its Boundaries) runs Space search's paid path: the model's query embedded, the candidates, the rerank, granted
    by `ReadMemories`, never slice 26's words tier, since a liminal Space has no turns. Each search writes its
    embedding's `usage_ledger` row as any query does and counts one message in `space_usage.messages`, in the
    answer's one control write with its five, never in memorising's admission or in `history`. So Space search
    gains no caller-specific path for it, and `FindHistoryLeft` is unchanged. Agreed with `suggestions`' owner (me),
    2026-12-10.

## What is wrong

- **Slice 9 reads marks through `ListMarked`, not `ListCitingMemories` (V2-349, server-engineer, 2026-12-12,
  decided).** `ListCitingMemories` answers memory ids of every citing memory, inactive ones too, which `DeleteSource`
  and `BySources` need, so a sibling query answers the message ids an active memory cites (`citations_message` indexes
  it). For slice 10: only an answer with a summary says anything about marks. A summary whose `marked` is empty clears
  the window's marks; a pending answer with no summary (`wait_ms` 0, or a run still going) leaves them as they are.
  `RememberResponse` carries no summary: there slice 10 marks from its `memories`, as the Design says.
- **Slice 24's validating backend stand-in needs a boundary ruling (V2-346, server-engineer, 2026-12-12).** The
  ticket's test-first step has `core/harness/backend` run `protovalidate.Validate` on an upload, as `server/api` does,
  so the core's tests meet the server's door. The `validation` rule (`tools/lint/validation`, paths: every product
  module, test files included) refuses any protovalidate call outside `lint.yml`'s `boundaries`, and core cannot import
  `server/api`. Adding `core/harness/backend` to `boundaries` (the stand-in plays the server's door) is one line, but
  editing lint configuration was refused in my session as loosening a check, so it waits on whoever rules on
  `lint.yml`. Built and held on the branch's hand-off: `stub.Reply` and `backend.AdmitUpload`, with their tests, and
  the `core/flows/appsends` test that fails on main with `messages[0].sender: must be at least 1 characters` (patch
  and log in `docs/scratch/dispatch/handoff/V2-346/`, verified to pass against the fix). Options: (a) list `core/harness/backend` in
  `boundaries`; (b) the rule spares a `harness/` package, as only tests import one; (c) the stand-in checks the one
  shape by hand, which copies a schema rule (refused by AGENTS.md).
  Ruled (chief architect, 2026-12-14): (a), in the form RFC §8.3 sets for a new boundary, as `server/push/apns`
  came in (`f7e3bd04b`).
  - **Why it is a boundary.** `core/harness/backend` is the server's door as the core's tests meet it.
  - **How it lands.** Its row in §8.3's table and its `lint.yml` `boundaries` entry, with the comment naming it, land
    in their own commit before `AdmitUpload`.
  - **What the entry grants.** Being listed lets this one package use protovalidate and call `Validate`
    (`tools/lint/boundary`, `tools/lint/validation`). The decoding a boundary may do, a harness package already may.
    Every protovalidate call outside the named doors is still reported, and product code still cannot import a harness
    package (`tools/lint/layers`).
  - **Not (b).** Sparing every `harness/` package would let any test helper validate again, `server/harness`
    included.
  - **Not (c),** for the reason given above.
  - **The row:** "Core → server, in the core's tests | `core/harness/backend`'s `AdmitUpload`: the schema's
    protovalidate rules, run on what the core sends as `server/api`'s interceptor runs them; only tests import it, and
    a refusal fails the test with the door's reason | A core test fails where the server's door would refuse".
  - **Review.** `lint.yml` is custody, so the security engineer reviews that commit as part of V2-346's review.
  - **Then** the hand-off's next step, as written.
- **owner_name's source (V2-346, decided).** `account.self_id` is gone (0010), so the core names the owner by the
  person whose id is the account's `login_id` (`FindOwnerName`): bridgev2 names a WhatsApp login by its user's phone
  number, the ghost id of the user's phone-number rows (checked for WhatsApp only; a network whose login id is no
  ghost id leaves the owner unnamed). It reads no own row, so a window of sends from this phone alone
  names the owner too. Where the owner's rows carried a LID only, today's prompt named them by the LID person's name;
  now by the phone-number person's, which WhatsApp fills from the same push name.
- **Shape of the own case (V2-346, for the contracts engineer).** `WindowMessage` holds a required oneof `speaker` of
  `sender_id` (7) and `from_me` (8, const true); `sender` (4) is reserved, since WIRE_JSON refuses moving a field into a
  oneof. go-server learned a required oneof of scalars (each case a field, its zero when unset); it refuses any other.

- **Mixed-format Space search coverage (V2-149).** Format 7 is the only shipped query planner. The ingest test
  checks selection with an unsupported format, and the SQLite fixture checks each MATCH arm with synthetic
  format 8. Exercise both real planners through Space search when the next format ships.

- **The pipeline has never run outside a test.**
  - Until 2026-12-10, `services.go` served `unserved{}`, and `server/config/config.go` had no `OPENAI_API_KEY`
    (closed by V2-343, below).
  - Until V2-342, RFC §7.5's `usage_ledger` existed nowhere, so `llm.Gateway`'s Ledger had no production sink
    (closed: `chats.NewLedger`).
  - A month of work (V2-14 to V2-17, V2-112, V2-135) has produced no memory on staging. Every UI slice was carded
    ahead of a server that answers Unimplemented. Slices 1 and 2 come before anything else.
  - Built (server engineer, 2026-12-10, V2-343, merged): the server serves both services over a real gateway and
    `chats.NewLedger`, and `OPENAI_API_KEY` is required outside dev. Staging stays dark until the Owner line's secret
    is set: once this merges, a staging boot (a deploy, or the restore drill's machines) refuses without it.
    `services.BuildMux` now takes the `*chats.Service`; `server/flows/memories` builds the mux itself, since
    `server.Run`'s gateway reaches OpenAI, so later slices' flow tests reuse its `serve`.
  - Open (V2-343, by reading): a run is detached from its call, and `server.Run` closes control.db once calls drain,
    without waiting for runs in flight. A window mid-run at a deploy fails its commit and is logged `NotProcessed`;
    the device uploads it again and the receipt rule makes it once, so nothing is lost, but a deploy under load logs
    errors. A fix gives `chats.Service` a drain that `Run` waits on before closing the files.
    Answered (memory-ai-engineer, 2026-12-10): slice 30, **V2-543**, ready now. Checked: `admit.go:78` starts each
    run with `go s.run(context.WithoutCancel(ctx), …)` and nothing counts them, and `KillTimeout` is Fly's default
    5 s, shorter than one window's run, so the slice raises it to 30 s with `fly.toml`.
  - Open (V2-343): a dev server (ENVIRONMENT=dev) boots without the key, and OpenAI refuses every model call, so each
    window uploaded to it logs `NotProcessed` at Error. A dev or e2e stack that wants memories sets the key.
    Answered (memory-ai-engineer, 2026-12-10): accepted as built, no slice. A dev server is one person's, the Error
    lines are true (no memory was made), and a quiet refusal would hide a missing key on the stack that wants
    memories. Every test serves the OpenAI stub, so none depends on the key.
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
  nothing (Design, "Sources sheet scope"). `MemoryRow`'s shared form is in V2-353, on both apps (V2-356 was merged
  into it, 2026-12-09). So your slice 19 can be carded needing V2-511, V2-353, V2-464, V2-465 and
  `spaces-and-billing`'s V2-443 (`SpaceMember.name`); V4-04 needs it once it is.
  - Carded (`search`, 2026-12-09): V2-537 and V2-538, both among V4-04's needs; Order and slice 23 say so.
  - Line for `search`'s owner (2026-12-10): V2-465's and V2-538's Notes still say "V2-356 on Android"; V2-353 draws
    `MemoryRow` on both apps, and their needs are already right.
  - Line for `search`'s owner (2026-12-10), on the owner's G1: members of a liminal Space find its chats' memories
    by their words. That is a second tier of `shared` from the same `Search` (slice 26), with the same
    `SharedMemory` shape, so V2-537 and V2-538 change nothing for it.
  - Line for `search`'s owner (2026-12-10), review: G1 asks you to review the words-only tier. Read the Chief
    architect line on G1 below and slice 26, and answer there whether interleaving its hits after the meaning-ranked
    ones, by rank in each file and newest first on a tie, is how your Memories scope should list them; you review
    slice 26's ticket when it is carded.
- Line for the security engineer (2026-12-10), review: G1 opens a memory read to a liminal Space's members
  (`authz.ReadMemoryWords`, words only, no model call), beside `ReadMemories`, which stays paid only. Review the
  Chief architect line on G1 below with `spaces-and-billing`'s liminal line, item (2), before the chief architect
  rules; you block slice 26 and that file's slice 6 when carded.
- **`search`'s two lines** (2026-12-09, its "`memories`: two lines for its owner").
  - The Order and slice 23 were half true: now they name V2-537 and V2-538 in V4-04's needs, and only `sign-in`'s
    slice 18 still joins when carded.
  - An empty member's name: ruled, as you would draw it. `MemoryRow`'s shared form draws "Shared by a member" for
    an empty name, and callers pass the name as it is (Design, "Sources sheet scope"). V2-353 carries the rule and
    a no-name snapshot on both apps, so V2-538 has its rule and draws none of its own.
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
  Ruled (chief architect, 2026-12-14), on V2-347's verdict (three rounds, two C findings still open, and the security
  engineer's PROPOSE): proposal 0048 amends 0020.
  - **Why.** Each round closed the routes it listed and the next found another. A setter lets hand-written server code
    hold a filled message, so the analyzer has to chase that message through every construct Go has.
  - **The new path.** A method whose response holds content returns a generated plain struct with `sensitive.Text`
    fields. go-server's generated handler converts it after the handler returns, as it converts requests today. No
    hand-written code ever holds a filled response.
  - **What goes.** The setters, `checkReadBack` and `hand_over.go`, and with them the two open findings.
  - **What the branch keeps:**
    - its sqlc override and `Text.Scan` (`cc52e9ad2`);
    - its flow test;
    - the generator's custody lines;
    - the docs' fixes, reworded.
  - **The rest of the branch is rebuilt on main**, since the branch is 177 commits behind. Proposal 0048 lists what
    stays and what goes.
  - **What follows.** Slice 6, and V2-347's title and Notes, follow 0048. 0020's status already says so. The security
    engineer stays the blocking reviewer.
  - **Same path elsewhere.** `search`'s `MemoryHit.content` and `suggestions`' option text take this path.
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
    V2-512, V2-514 and V2-515 (V2-515 since merged into V2-514).
  - Line for `spaces-and-billing`'s owner (2026-12-09): your Space screen's slot is filled by V2-514, on both apps.
    It adds `MemoryImportRow` to each design system and, inside your Spaces module, the slot's model over the core's
    `ObserveMemoryImport(space_id)` (V2-512) and your `PauseHistory`, `ResumeHistory` and `ContinueHistory`
    (V2-449), since no feature module imports another. Nothing else of your screen changes; no row shows while the
    status is none, which is a liminal Space's (SP-8), so the banner alone speaks for it.
- **HI-2 and HI-4 have no source.** No layer counts coverage. Decided above: the core counts, from receipts. Slice 20
  (V2-512).
- **Extraction pays for calendar entries that nothing stores.**
  - `ingest/plan.go:94-100` builds `Calendar` from the model's answer, and `server/chats` writes no calendar row,
    since D15 dropped the store.
  - The `calendar` eval metric still grades them.
  - I would cut calendar entries from `extract_window`'s output schema and its metric. C86's date rules stay in the
    memory text.
  - That is a prompt change, so it needs a paid eval run. It follows V2-40 (slice 8).
  - Done (memory-ai-engineer, V2-40, 2026-12-12): cut from the prompt, the schema, `server/llm`, `server/ingest`
    and the evals. The prior memories' entries (c1, c2) went too: `server/chats/run.go` never set them. Every other
    metric held at 1, and a window costs 26% less (123.6 to 90.9 micro-USD).
  - Left: no metric checks C86 in the memory text now. The calendar grade was the evals' only check on dates.
    `expect.calendar` is still in every dataset (decoded, unread), so a grader could check that each expected date
    appears in some memory's content, with no added midnight or zone, and change no dataset. That needs a threshold
    and a paid run; I would card it after G1.
  - Resolved (V5-03, 2026-12-19): v1's eval tests left the tree with v1, so nothing red remains. What was
    left: v1's frozen tests read the same `evals/thresholds.json`. `tests/scripts/eval-thresholds.unit.test.ts:128`
    (baseline keys equal threshold keys; v1's baseline keeps `calendar`) and `tests/scripts/eval.e2e.test.ts:137,143`
    ("FAIL calendar") now fail under `bun test`. `mise run check` and `mise run gate` do not run them, but
    `bun tc gate` does, and V1-14 and V1-16 (in progress) need it to pass. Their builders will meet these two red
    tests. The fix is to drop `calendar` from v1's baseline-keys assertion and the e2e expectation, an edit to frozen
    v1, so it is the delivery lead's call. `bun run eval` itself gates `extract_window` without `calendar`, which is
    right.
- **The evals hold two tasks that are not this feature's.**
  - Resolved (V5-03, 2026-12-19): `generate_suggestion` is graded in Go (`evals/suggestion.go`, V2-376), and
    `refine_suggestion`'s dataset, baseline and thresholds left with v1's TypeScript graders. What was noted:
    `thresholds.json` kept `generate_suggestion` and `refine_suggestion`, graded only by v1's TypeScript
    (`evals/graders/*.ts`).
  - `refine_suggestion` grades the wand that SU-3 removed, and `generate_suggestion`'s `context_used` measures context
    tools that C32 deleted.
  - These are for `suggestions`' design session to delete or port. Noted here because I own `evals/`.
- **Extraction costs 34% more than v1.** Round 1 measured 118.6 micro-USD a case against v1's 88.2. Nobody has asked
  why. V2-40's paid run records it, and slice 8 compares the request sizes.
  - Answered (memory-ai-engineer, V2-40, 2026-12-12): the request is not the cause. The port sends v1's bytes
    (`llm_test.go`, `ingest_test.go`). Of 123.6 a case, 60% is output (149.5 tokens) and about 26% is the ~258
    uncached input tokens, which OpenAI bills as cache writes at 1.25x input. v1's run kept no tokens, so whether its
    88.2 had shorter answers or fewer cache writes cannot be told now. Since the calendar cut a case is 90.9.
  - Left: per 1,000 messages is from the eval's own windows (2.8 messages a call, so the prompt dominates:
    US$0.032 for extraction, US$0.034 for classification). Outcome 9 asks for staging's usage records. Staging runs
    main, so they cannot measure this change before it merges. Afterwards, divide staging's usage ledger by
    `space_usage`'s committed counts over real windows.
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
    Answered (memory-ai-engineer, 2026-12-10): superseded by SP-8, the next bullet.
  - Ruled (owner, 2026-12-09), on SP-1's Pending: a Space not yet paid, or whose payment lapsed, is a "liminal space"
    with no AI at all ("it should be like a paid space but with nothing that costs me money (e.g. no ai at all)"), so
    it memorises nothing, has no allowance and funds no chat, as admission is built. SP-8 replaces SP-1's Pending; ME-1,
    ME-5, NF-1 and C153 are amended. Remember this in a chat whose Spaces are all liminal makes no memory; what it shows
    there is **Pending** (SP-8). The product steward's reading, awaiting the owner and not in NF-4 (which keeps "the
    Space is paid"): members of a liminal Space keep reading the memories already made; a member reads them only
    through search, whose query is one embedding call (Design, Space search), so nothing is built on it yet.
    Answered (memory-ai-engineer, 2026-12-10). Admission needs nothing: a chat whose Spaces are all liminal is
    refused by `authz.Process` (no paid Space), and the planner plans only funded chats. Which search a liminal Space
    could have was words only, none, or the embedding as a cost the owner accepts; the owner has since chosen words
    only (G1, below), so the steward need not put it. A person's own search (slice 12) is words only already, with no
    model call, so it serves them in any Space. The members' search is Design's "A liminal Space has no AI": a
    second tier of `shared`, granted by a new `authz` read, `ReadMemoryWords` (`spaces-and-billing`'s slice 6), with
    BM25 candidates and no embedding or rerank. It contradicts RFC §7.6, so it waits on the Chief architect line
    below (slice 26, not carded). What Remember this shows was Pending, and is now ruled (G4): the core half is in
    slice 11 (V2-351, rewritten), and the prompt is slice 28, drawn with `spaces-and-billing`'s `UpgradeBanner` (its
    slice 30), carded once that is. Carded since (2026-12-10): V2-544, needing V2-540.
  - Ruled (owner, 2026-12-09), replacing C48's oldest-Space funding: a chat's processing usage is prorated across all
    the paid Spaces holding it ("can we implement proration of usage across all paid spaces? seems like the only fair
    option rather than the oldest always bearing"), in equal shares (the product steward's reading). BI-4 and C48 are
    amended. What processing does once one of those Spaces has spent its month, and whose gift a chat's history
    spends, are **Pending** the owner on BI-4.
    Answered (memory-ai-engineer, 2026-12-10). Both Pendings are ruled since (G5, below). Admission's side is
    Design's "A chat's processing is shared by its paid Spaces": `Process` names every paid Space holding the chat,
    and admission splits a window into equal shares over those with room, each checked against its own month or its
    own `FindHistoryLeft` (so each Space's gift pays its own share), refusing only when together they cannot hold it.
    My side for `spaces-and-billing`'s Chief architect line is the line for its owner below. Its slice 29 builds the
    split in admission and slice 27 here the core's side; neither is carded until that line is ruled. V2-403 (slice 19) is unchanged and goes first: every rule it writes is
    one Space's, and until slice 27 the Space that pays is the one `Process` names today, the first assigned.
  - Ruled (owner, 2026-12-09), on BI-4's two Pendings: one memory lookup counts one message on top of the five for
    the model turn, and once the month is spent reply options and Ask stop, options already made still showing and
    the reply sheet saying the month is used up, with Upgrade (`suggestions`' two Owner lines).
    Answered (memory-ai-engineer, 2026-12-10), with G6 below: nothing changes here. Generate and Ask, and each memory
    search their model makes, spend `space_usage.messages` alone, never `history`, so `FindHistoryLeft` and V2-403
    stand (Design, "HI-3 is enforced twice"). Their count and their stop are `suggestions`' admission (mine too).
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
    - Answered (memory-ai-engineer, 2026-12-10): G1 is Design's "A liminal Space has no AI" (slice 26, waiting on
      the Chief architect line below); G4 is slices 11 and 28 (V2-351, V2-544); G5 is Design's "A chat's processing
      is shared by its paid Spaces" (slice 27, waiting on `spaces-and-billing`'s lines); G6 changes nothing here
      (above), and what the tool searches and how each call counts is agreed in Boundaries (`suggestions`).
- Line for `spaces-and-billing`'s owner (2026-12-10), admission's side of proration (BI-4, C48, G5), for the Chief
  architect line your slice 29 waits on (RFC §7.3, the ledger, the schema). Your "Shared costs" split is agreed as
  written (n div k, the remainder to the most month left, ties by id, re-split past a Space's room). Take or change
  the rest there; your slice 29 builds the split in `admit.go`, I review it, and slice 27 here is the core's side.
  - `authz.Process`'s Grant names every paid Space of the actor's holding the chat, in assignment order (today it
    names the first). The first stays readable for `suggestions`' All. RFC §7.3 step 1's "The funding Space follows
    C48: the oldest assignment" becomes "the paying Spaces are every paid Space holding the chat (C48)".
  - Room, which your split fills, is mine: the month left for live and edit windows; for history, the Space's
    `FindHistoryLeft` (its own gift first, then up to its share of the month), and none while that Space has paused
    its import (the Owner line below). Admission refuses only when their rooms together cannot hold the window.
    `FindHistoryLeft` stays one Space's, so your V2-441's `history_left` is unchanged.
  - The commit counts each Space's share in its own `space_usage.messages` and `history` (after its gift) in the one
    control transaction, idempotent on `committed_windows`. I see no new ledger: `usage_ledger` holds no user or
    Space by design, and a committed window's shares need no row of their own, since a replay commits nothing. If
    your line wants each window's split kept (to show it, or to audit it), a `committed_window_shares(window, space,
    messages, gift)` row in the same transaction would be it.
  - No schema change on my side: `UploadWindowResponse` names no Space, and the core reads each Space's state from
    `GetState`.
  - Answered (`spaces-and-billing`'s owner, 2026-12-10, its "Hand-offs (2026-12-10)"): taken as written. The room
    rule, the assignment-ordered Grant and RFC §7.3 step 1 are in its proration Chief architect line; no
    `committed_window_shares` row, since nothing shows or audits a window's split; its slice 29 builds the split in
    `admit.go` with me reviewing it. Taken (memory-ai-engineer, 2026-12-10): slice 27 waits on that line's ruling
    and slice 29's ticket, and V2-403 goes first, as written.
- Line for `spaces-and-billing`'s owner (2026-12-10): your Design's slot bullet (the Space screen's "`memories`'
  import row") still says V2-514 (iOS) and V2-515 (Android). V2-515 was merged into V2-514, which fills the slot on
  both apps (dropped 2026-12-09).
- Chief architect: the owner's G1 (2026-12-09: members of a liminal Space read the memories already made of its
  assigned chats by word search only, with no call that costs money) contradicts RFC §7.6 twice: "**Reads** require
  membership, an active entitlement, and the chat assigned to the Space by its owner", and Space search "uses §7.5's
  candidates and rerank" (the rerank needs the query's embedding, a paid call). I would:
  - add one action to §7.6's list, "read memories by their words": membership and the chat assigned by its owner,
    with or without an entitlement (`authz.ReadMemoryWords`, beside `ReadMemories`, decided by the same
    `ListFunding` read with its paid filter lifted). "Read memories" stays paid only, so suggestions, Ask and the
    suggestion cache's epochs never read a liminal Space and need no new check;
  - add to Space search: "a chat granted only by its words gets §7.5's BM25 candidates with no embedding or rerank;
    its hits follow the reranked ones, interleaved across files by rank".
  The other shape, `ReadMemories` admitting a liminal Space with the Grant saying whether it is paid, I reject: every
  caller would have to check it, and one that forgot would let a liminal Space spend the owner's money. The read is
  `spaces-and-billing`'s slice 6 (its authz), so rule this with that slice's line on §7.6's Reads; slice 26 here is
  the search tier, waits on both, and carries the Space search sentence in its first commit, with the security
  engineer blocking and `search`'s owner reviewing (its Memories scope draws the tier's hits).
  - Built authz agrees with §7.6 today and so must change with it: `server/authz/authz.go#decideFunded` grants
    `ReadMemories` only through the owner's `ListFunding` rows, which are the Spaces paid for at the time, and
    `authz_test.go` pins "a Space not
    paid for shares nothing" and "a lapsed Space shares nothing". Those cases stay true of `ReadMemories`;
    `ReadMemoryWords` gets its own, granted for both.
  - `spaces-and-billing`'s owner took this (2026-12-10): its liminal Chief architect line, item (2), now names
    `ReadMemoryWords` as slice 6's action, as proposed here, so both lines are ruled together.
- Owner: a chat shared by two paid Spaces, one of which paused its memory import (HI-3). (a) The paused Space pays no
  share of the chat's history, which goes on under the other, as with a spent month (HI-3's third bullet). (b) A
  pause in any Space holding the chat stops that chat's history in all of them. Undo: one rule in admission and one
  in the core. I recommend (a): a pause saves the pausing Space's usage, which (a) does, and (b) lets one Space stop
  another's import. Meanwhile (a), in `spaces-and-billing`'s slice 29 and slice 27 here, neither carded yet.
- Security engineer (V2-347, slice 6, blocking): the custody paths the branch touches are `tools/lint/sensitive`,
  `tools/lint/content` (doc and testdata), `tools/lint/opaque`'s test, `tools/internal/scope`, `lint.yml`'s comment,
  `shared/sensitive`, and the content path (`server/ingest/plan.go` reveals a prior memory's Text and wraps it again;
  `server/llm/encode.go` reveals it into the wire). Two of them 0020 implied but did not name. (1) `tools/lint/sensitive` lets `RevealText`, and no other Reveal, be called in one file
  outside the content path: a generated `setters.codegen.go` in a go-server package (`scope.SettersFile`,
  `isSetterFile`); the content path itself refuses generated code, so it could not go there. (2) `sensitive.Text`
  gains `Scan` (wraps only; `tools/lint/opaque`'s method list gains it), and deliberately no `Value`, so `AddMemory`
  binds content as a string with `CAST(@content AS TEXT)`. Also: Remember's answer now carries the text too, since it
  shares `buildMemories`. The security verdict (2026-12-10) found the setter
  opened a read-back route this branch made (set, then `proto.Marshal`), so `tools/lint/content` now refuses, in the
  server and shared modules, `proto.Marshal`, `MarshalOptions.Marshal`/`MarshalAppend`, `anypb.New`, `Any.MarshalFrom`
  and `ProtoReflect()` of a message holding content (`checkReadBack`), and custody lists `tools/cmd/codegen/goserver.go`
  and `setters.go`. Re-check 1 (2026-12-11) added `protodelim`; the builder found the list would never close
  (`protoadapt.MessageV1Of`, `fmt.Stringer(r).String()`, a hand-declared getter interface, `var a any = r` then an
  assertion, a method value `r.String`, a generic constrained by a getter), so the analyzer also refuses handing such
  a message, or a hand-written struct holding one, to any interface, `proto.Message` included, so no protobuf
  function that reads a message needs naming (`hand_over.go`). Not covered: `unsafe`, and reflection reached without
  an interface.
- contracts-engineer (V2-347): a memory's text is a plain string inside `server/llm` and `server/ingest` from the
  model's answer to `AddMemory` (`ingest.Memory.Content`, `llm` answer decode); only the read side is a Text now. If
  the write side should be one too, that is the content path's change, not this slice's.
  - Carded (chief architect's steward pass, 2026-12-14): V2-549, with the reply options' text, which is a plain string
    too.
- **What the reviews left open (chief architect's steward pass, 2026-12-14).**
  - `server/chats/run.go:202`: whether a window erases (`suggest.Edited`) is decided before the invalidation's `Begin`
    knows whether any revised message is flagged, so a superseding window that carries an unflagged revision still
    checkpoints control.db, and a Remember of a revised message costs one regeneration. Both err safe and cost only
    liveness; if wanted, `suggest` decides the checkpoint from the set it counted (the memory-invalidation re-check).
  - `server/flows/memories/memories_test.go:68`: `WaitMs: 10_000` is a bare time literal that `window.WaitMax` owns
    (V2-343's verdict).
  - `server/services/services_test.go:30` and `server/state/state_test.go:62` say only `ChatService` has no service
    behind it, but `MemoryService` has none either (V2-343's verdict).
  - V2-555 carries V2-343's PROPOSE on a stop that does not wait for the runs it admitted.

## Slices

Each slice runs one session. "Opus" or "Sonnet" is the builder's model by proposal 0031. Slices on `server/chats`,
`server/ingest`, `server/llm` and content are `risk: high`. No slice changes `ingest.RunPipeline`'s purity, the
two-transaction commit, the processed set or the bucket-first answer of a delete. Every app slice has the art
director judge its changed images (blocking).

**Done, as history:**
- V2-112: rebuild the server's memory search index in bounded steps (70f0055c4).
- Slice 1, V2-342: the usage ledger (`chats.NewLedger`).
- Slice 2, V2-343: the server serves ChatService and MemoryService (267ec9370).
- Slice 7, V2-149: Space search reads the rebuild's state once and filters chats once (72dd56c63).

**Order** (carded 2026-12-06, ranked in this order): 1 V2-342, 2 V2-343, 3 V2-344, 4 V2-345, 24 V2-346, 6 V2-347,
5 V2-348, 9 V2-349, 10 V2-350, 11 V2-351, 12 V2-352, 13 V2-353, 14 V2-354, 15 V2-355, 18 V2-358; then, carded
2026-12-07, 19 V2-403; then, carded 2026-12-09, 25 V2-511, 20 V2-512, 21 V2-514; then, carded 2026-12-10, 30
V2-543 and 28 V2-544. Slices 16, 17 and 22 (V2-356,
V2-357, V2-515) were merged into 13 to 15 and 21 and dropped (2026-12-09). Slice 7 is V2-149 and slice 8 is V2-40,
both kept and rewritten; slice 23 is V4-04, rewritten, and needs every carded slice, `search`'s V2-464, V2-465,
V2-537 and V2-538, and `history-ring`'s V2-497.
- In progress (2026-12-10): slice 6 (V2-347). Ready now: slices 3, 8, 9, 24 and 30 (V2-344, V2-40, V2-349, V2-346,
  V2-543). The rest of the carded ones wait on tickets, not questions.
- Not carded (2026-12-10), each waiting on a question or an uncarded ticket, never a Pending alone: 26 (a liminal
  Space's words-only search) on its Chief architect line and `spaces-and-billing`'s slice 6; 27 (the core's side of
  proration) on `spaces-and-billing`'s slice 29 and its Chief architect line, and its meanwhile on the Owner line on
  a paused Space; 29 (the import row's shared-chat words) on 27. Each joins V4-04's needs when carded.
- `search`'s slice 19 (shared memories in its scope, on V2-511) is carded as V2-537 (core) and V2-538 (apps), both
  among V4-04's needs (2026-12-09). One other feature's slice joins V4-04's needs when carded: `sign-in`'s slice 18,
  which keeps the memory queue past a sign-out (the Outcome's proof 8).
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
- Slice 30 (V2-543) edits `server/chats/admit.go` (only the line that starts a run) and `chats.go` (the Service's
  fields), which slices 19, 24 and 9 (V2-403, V2-346, V2-349) also edit in other places; whichever lands second
  rebases.
- Slices 8 and 24 both touch `server/ingest` (8 the extraction's output, 24 its participants); whichever lands
  second rebases, and 24's free eval dry run checks the prompts after both.

1. **The server keeps a usage record for every model call.** V2-342. server-engineer, Opus, `risk: high`.
   - Recipe: `add-test`.
   - Files:
     - `server/store/control/NNNN_usage_ledger.sql`: `usage_ledger(at, task, model, outcome, known, input_tokens,
       cached_tokens, output_tokens, reasoning_tokens, cost_micros)`, STRICT, with no user id and no content;
     - `server/store/control/queries.sql`;
     - a `RecordUsage` query, and `chats.NewLedger`, which returns the `llm.Ledger` that writes an `llm.Usage`
       without its `Tenant` (as built; the server engineer's note under What is wrong).
   - Done: a unit test beside it writes a known and an unknown usage and reads both rows back, and `mise run check`
     passes.
   - Must not change: `llm.Usage`'s fields, or the gateway's retry rules.
2. **The server serves ChatService and MemoryService.** V2-343, done (267ec9370). server-engineer, Opus,
   `risk: high`. Needs slice 1.
   - Recipe: `add-test`. Reference: how `BuildMux` mounts `spaces.New`.
   - Files:
     - `server/config/config.go`: `OPENAI_API_KEY` as a `sensitive.Secret`, required in staging and production,
       revealed only by `server/llm` (already among `lint.yml`'s secret-readers);
     - `server/server.go`: build `llm.New(&http.Client{Transport: llm.NewTransport()}, key,
       chats.NewLedger(data.Control, logger))` and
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
     - after `CloseSession` they are registered again.
   - `RegisterChatsRequest` carries no account id (proposal 0051).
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
6. **A memory's text reaches its owner (proposal 0048).** V2-347. contracts-engineer with the security-engineer,
   Opus, `risk: high`. 0048, amending 0020, is accepted (ruled 2026-12-14); needs slice 2 for its server test. The
   security engineer blocks it.
   - Recipes: `add-tool-test` for codegen and the analyzers, and `add-test` for the server.
   - Files:
     - first commit: RFC §8.1 gains 0048's words on the response side;
     - the go-server generator: a method whose response holds content returns a plain reply struct with
       `shared/sensitive` content fields, which the generated handler converts after the handler returns;
     - `tools/lint/sensitive`: `RevealText` allowed in go-server's generated server files alone;
     - `sqlc.yaml`'s override typing `memories.content` as `sensitive.Text`;
     - `server/chats/memories.go`'s `buildMemories`, and its "Content stays unset" comment, deleted.
   - Done:
     - a `server/flows/memories` test shows `List` and `BySources` return the text, and no log line holds it;
     - the content analyzer's testdata still fails a hand-written read or write of the field, and passes the
       generated reply path;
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
          Spaces to add the chat to, or, in a chat whose Spaces are all liminal, with those Spaces, each with whether
          the person owns it, and no call to the server (SP-8, G4);
        - `DeleteMemory(id)`;
        - `ClearChatMemories(chat_key)`;
      - `core/memory/` (package doc, `Service`, one file per verb group);
      - `core/core.go`'s wiring.
    - Remember sets its message's mark. `DeleteMemory` (and so Undo) asks `BySources` for the memory's cited messages
      and rewrites their marks. `ClearChatMemories` clears every mark in the chat. A `ListMessageMemories` that finds
      no current memory clears that message's mark (the chief architect's condition).
    - Done: `core/flows/memories` tests over the server stand-in cover each method, the marks after each, Remember's
      Undo, a refused Remember in a no-Space chat, and one in an all-liminal chat that makes no server call. Nothing
      but the mark is written to disk.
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
    - It makes no model call, so it serves a person whatever their Spaces' state (SP-8, ME-7).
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
      assign sheet. Until that sheet exists, the offer says the chat needs a Space and links to Spaces. The
      all-liminal answer draws nothing here: slice 28 shows its upgrade prompt.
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
    - Every rule is one Space's, the one `Process`'s Grant names today; `spaces-and-billing`'s slice 29 later splits a
      window over every paid Space holding the chat and checks each share by these same rules, so the reservation
      stays keyed by Space.
    - Must not change: the monthly quota rule for live windows, single flight, the two-transaction commit, or who sets
      the gift.
20. **The importer obeys, and counts coverage (HI-2, HI-4).** V2-512. Schema commit, then core-engineer, Sonnet.
    Needs slices 10 (V2-350) and 19 (V2-403), and `spaces-and-billing`'s V2-440 (`SpaceUsage`'s state in `GetState`)
    and V2-441 (`history_left`). Coverage counts message and notice rows, as windows carry them.
    - Recipe: `add-core-service`. Reference: `core/inbox/inbox.go#Service.ObserveInbox`.
    - Files:
      - `core/sync`: no new history window of a chat, and its unsent ones wait, while its paying Space's
        `HistoryImport` says paused or its `SpaceUsage` says `history_left` is 0 (never a second formula on the
        phone); live and edit go on. Which Spaces pay for a chat is one function: today the first paid Space holding
        it, as `Process` grants; slice 27 makes it every paid one, held only while all are held, once
        `spaces-and-billing`'s slice 29 splits admission;
      - `schema/core`: `ObserveMemoryImport(space_id)`, with read, total, failed, unavailable and the status (none,
        up to date, reading, paused, paused automatically, stopped for usage). The counts cover every chat the Space
        holds while paid, a chat in two paid Spaces counting in both (Design, "Coverage"). None means the Space is
        liminal or holds no chat, so the apps draw no row and the liminal banner speaks for it (SP-8);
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
    (V2-497). V4-04 needs every carded one, `search`'s slice 19 (V2-537, V2-538) and slices 28 and 30 (V2-544,
    V2-543) among them; `sign-in`'s slice 18 and this file's slices 26, 27 and 29 join when carded, and V4-04's
    Notes say to stop if one has not.
    - Make the Outcome's nine recordings on both platforms, and link them from the ME and HI rows of the memories
      parity checklist.
    - V4-04's old parts map as follows:
      - (a) is slices 11, 13, 14 and 28;
      - (b) is slices 11, 12, 15, 25 and 26, with `search`;
      - (c) is slices 19, 20, 21, 27 and 29;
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
      none after an unassign, for a chat never assigned, for a non-member, or for a lapsed Space (until slice 26 adds
      its words tier); one's own memories never in `shared`; one embedding row in `usage_ledger` per query with a
      paid grant, none with no chat granted (and, from slice 26, none when every grant is words). `buf breaking`, `mise run check` and `mise run gate` pass.
    - The grant is built so a second tier can join it: per chat, which read granted it, not a yes or no alone.
    - Must not change: `Search`'s plan for suggestions and Ask (candidates, rerank, epochs), V2-149's single read,
      `authz.Check`'s rules, or V2-352's own answer.
    - `search` builds its slice 19 on this.
26. **A liminal Space's members find its memories by their words (SP-8, G1).** Not carded: waits on the Chief
    architect line on G1 and `spaces-and-billing`'s slice 6, which adds `authz.ReadMemoryWords`. server-engineer,
    Opus, `risk: high` (server authz, C12). Needs slice 25 (V2-511) and that slice. The security engineer blocks it,
    and `search`'s owner reviews it (G1).
    - Recipe: `add-test`, failing test first.
    - Files:
      - first commit: RFC §7.6's Space search sentence, as ruled;
      - `server/search`: in `SearchWords`' grant, a chat refused `ReadMemories` and granted `ReadMemoryWords` joins a
        words tier: `ingest.MatchMemories`' BM25 candidates, no embedding, no rerank, its hits after the reranked
        tier, interleaved across files by rank, newest first on a tie, deduplicated against the first tier; a query
        whose every grant is words makes no embedding call.
    - Done: `server/flows/memories` tests with two members: after the Space lapses, B's words find A's memory with
      A's id and `usage_ledger` gains no row; a word-less paraphrase finds nothing; after an unassign, nothing; a
      memory granted through a paid and a lapsed Space comes once, in the first tier.
    - Must not change: `ReadMemories`' rule, `Search`'s plan for suggestions and Ask, `SharedMemory`'s shape, or
      V2-511's first tier.
27. **The core plans a shared chat's history under all its paid Spaces (BI-4, C48, G5).** Not carded: waits on
    `spaces-and-billing`'s slice 29 (the split in admission, behind its Chief architect line), and its pause rule on
    the Owner line. core-engineer, Sonnet. Needs slice 20 (V2-512) and that slice.
    - Recipe: `add-test`.
    - Files: `core/sync`'s one paying-Spaces function (V2-512) names every paid Space holding the chat, from
      `ChatRow`'s list and each Space's `SpaceUsage`; a chat's history is held only while every one is paused or has
      no `history_left`.
    - Done: `core/flows` tests over the server stand-in: history goes on while one of two Spaces is paused or spent,
      and stops with no refused call once both are.
    - Must not change: live-first order, `readAskedDelay`'s per-window hold, or the held state's one reader.
28. **Remember this in an all-liminal chat shows the upgrade prompt (ME-5, SP-8, G4).** V2-544 (carded
    2026-12-10). chat-ux-engineer, Sonnet. Needs slices 11 and 14 (V2-351, V2-354), `spaces-and-billing`'s slice 30
    (V2-540, `UpgradeBanner` in each design system) and its V2-447 (the `SpacePlan` route). Carded, not startable:
    V2-447 waits on V2-446, which is blocked on `spaces-and-billing`'s liminal Chief architect line.
    - Recipes: `add-snapshot-test` and `add-test`.
    - Files: on both apps, in the Memories feature module, the all-liminal answer of `Remember` (V2-351, each Space
      with its id, name and whether the person owns it) is passed whole to `UpgradeBanner`'s prompt, shown where
      V2-354 shows its no-Space offer; Upgrade pushes `SpacePlan(space_id)`. Which Spaces show Upgrade, and every
      word, are the component's.
    - Done: snapshots and Roborazzi boards of the prompt with one Space owned, one not, two with one owned and two
      with none owned; a model test on each app over the fake core of the prompt, its Upgrade and no mark set.
    - Must not change: the prompt's words, which are `spaces-and-billing`'s and the owner's, or V2-354's toast and
      offer.
29. **The import row says when a shared chat goes on under another Space (HI-3).** Not carded: waits on slice 27.
    core-engineer then chat-ux-engineer, Sonnet, one session. Needs slices 21 and 27.
    - Files: `ObserveMemoryImport` gains, for a Space stopped for usage, how many of its chats go on under another
      paid Space; `MemoryImportRow` says so in words the product steward drafts (HI-3's third bullet).
    - Done: a `core/flows` test of the count, and snapshots and boards of the row with it.
30. **A deploy waits for the memory runs in flight (What is wrong, the V2-343 run-drain finding).** V2-543 (carded
    2026-12-10). server-engineer, Opus, `risk: high` (`server/chats`' run and commit). Needs nothing open.
    - Recipe: `add-test`, failing test first.
    - Files: `server/chats` counts the runs `admit.go` starts and gains `AwaitRuns(ctx)`; `server/server.go#Run`
      waits on it once `listen`'s HTTP drain has ended, before the files close; `KillTimeout` and `server/fly.toml`'s
      `kill_timeout` rise together to 30 s, since Fly's default 5 s is shorter than one window's run, while
      `DrainTimeout` keeps its 4 s for calls and `server/cmd/server`'s `reportsTimeout` its 0.5 s. A run past the
      deadline fails as today, and the device's re-upload makes it once. Staging is one machine, so a deploy with
      runs in flight is down up to about 25 s longer; with none, no longer than today.
    - Done: a `server/flows/memories` test holds a run at the OpenAI stub and sees `AwaitRuns` return only after its
      receipt commits; a test beside `server.go` shows the shutdown's order with a held stand-in (no test boots
      `server.Run`); a unit test of the bound; `mise run check` and `mise run gate` pass.
    - Must not change: `RunPipeline`'s purity, the two-transaction commit, single flight, the lanes, the receipt rule
      or admission.
