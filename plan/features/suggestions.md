---
id: suggestions
kind: feature
owner: memory-ai-engineer
status: building
---
## Outcome

"Someone in my group asks something my Space already knows. Under their message I see a real reply if there is one,
then two suggested answers built from what my Space remembers. I tap one, it fills the composer, I fix a word and
send. Everyone in my Space sees the same suggestions. If I need something else, I type in Ask and get three private
options. Once someone replies or the message changes, the old suggestions go, and if a chat leaves the Space, nothing
from it shows any more." (SU-1 to SU-6, SP-4, C24, C104, C48, C12, CH-12, CH-13.)

**Proof.** The stand (the third Owner line, ruled 2026-12-07; slices 21 and 23 set it up):
- Member A is the test number's own server account (D8, staging's payment bypass), on an iOS Simulator and an Android
  emulator. Member B is a second server account, made by test sign-in, on a second Android emulator. Both link the
  test number (D8) as companions, and both are members of one Space with at least two seats.
- The second person is the owner's own WhatsApp account. It is added to a test group, `zz-suggestions`, and to a 1:1
  chat with the test number. It sends only when the owner chooses, from the owner's iPhone. That is why A's iOS
  recordings run on a Simulator. The owner's account is never linked to a build.
- A assigns the group and the 1:1 chat; B assigns the group only.

Both members share one WhatsApp account, so their copies of the group have the same message ids. Two different
accounts' copies are proved by slice 5's flow test on the WhatsApp fake's two accounts. Screen recordings on both
platforms show:
1. The owner's account states a fact in its 1:1 chat with the test number, and it becomes a memory in A's file. The
   owner's account then asks about it in the group. On both members' phones the inline group shows under the
   question within 60 s of its arrival, with the app in the foreground.
   The 60 s is the live upload's wait (about 20 s, RFC §7.3) plus one generation, inside §7.3's 60 s interactive
   deadline. The group shows no real reply yet, a first option in full with its Send, and a second that fades out.
   Nothing on screen jumps when the options arrive. A phone whose own upload of the question was answered before any
   member's flag existed shows the group at its next chat open or foreground: chat doorbells are gone (the chief
   architect's GetChatState ruling).
2. Both members see the same options, word for word, and the usage ledger shows one generation.
3. Tapping the first option's words fills the composer and sends nothing. Send then sends it, and it reaches WhatsApp
   on the emulator as typed.
4. The fading option opens the reply sheet: the message, three options, each with "From n memories · Space", and Ask.
   Typing in Ask gives three other options, and the other member's phone never sees them. Dragging the sheet down
   leaves the reply strip with the options' count.
5. A real reply from the owner's account (a WhatsApp reply to the question) shows first in the group. The old options
   go, and new ones arrive once the message is in view again.
6. A, whose 1:1 chat held the fact, unassigns that chat. The server refuses the options citing it at once. On the
   other member's open chat they are gone after one doorbell (at most 10 s, RFC §7.8); on iOS before O-6, at the next
   open or foreground. Later options never use it.
7. The chat opened from All shows the options of the paid Space it was first assigned to (SU-6). Opened from a second
   Space it is assigned to (C12 lets a chat be in several), it shows that Space's options.

Also required:
- the evals at or above threshold, with the cost per suggestion and the searches per answer recorded;
- flow tests showing a spent month refusing Generate and Ask while `Get` still answers, a liminal Space getting no
  generation, Ask or eager run, and a lapsed Space's options still drawn on the phone (slices 25 and 12), and the
  sheet's month-spent words in model tests (slice 27);
- an L4 race test for each RFC §7.6 trigger;
- the art director's pass on the recordings.

## Design

How it works today, layer by layer, at 042d60215 (nothing this section cites moved since 44ca8fcab, where it was
first written).

**Server: what runs.**
- `server/llm` has three structured tasks: `extract_window`, `classify_replyability` and `describe_media`
  (`tasks.go`, `prompts/`). There is no suggestion task and no suggestion prompt.
- `server/ingest/replyability.go` classifies a window's incoming messages (§7.5 step 6). `RunPipeline` returns
  `Result.Replyable`, the message ids that need a reply.
- `server/chats/run.go` writes those ids into the tenant receipt (`AddReceiptReplyable` in `makeMemories`) and returns
  them in `WindowSummary.replyable`. `commitControl` writes only the window's commit and its usage: no replyable flag
  and no cache row.
- **ChatService is not served.** `server/services/services.go` mounts `ChatServer(unserved{})`, which answers
  `Unimplemented`. `server/chats` is built and tested, but no request reaches it. `memories` slice 2 (V2-343) mounts
  it.

**Server: built, with no caller.**
- `server/suggest` is the cache (V2-19b): `Find`, `Put`, `BumpChat`, `BumpTarget`, `ReadEpochs` and `Expire`, over
  control migration `0015_suggestion_cache.sql`.
  - A row is keyed `(space, owner_id, chat_key, message_id, model, prompt)`.
  - It records the Space's `access_epoch`, the target's `target_rev` and each dependency's `chat_epoch`, plus its
    options as text and a memory count.
  - `Put` writes only if every epoch still holds, and keeps the newer generation.
  - `Expire` empties the rows written before a restore. It is the one function with a caller: the boot
    (`server/server.go`).
- `server/search` is Space search, and imports `server/suggest` for its types.
  - `grantChats` runs `authz.ListCandidates(space)`, then `authz.Check(ReadMemories)` once for each candidate chat,
    then `suggest.ReadEpochs`, all in one control read.
  - Each granted owner's file is read under a deadline. The candidates are `ingest.MatchMemories` (BM25, 50),
    `ListRecentMemories` of the target chat (20) and `ListPeopleMemories` (20).
  - The candidates are reranked by cosine, and coverage is reported as Asked and Answered.
  - A `Hit` is chat, memory id, content and score: no speaker and no time.
  - Only tests construct a `Searcher`.
- Nothing calls `BumpChat` or `BumpTarget`, and nothing moves `spaces.access_epoch`.
- `server/identity/erasure.go` says erasure has no cache step yet.

**API (`schema/api/v1`).**
- There is no `SuggestionService`, although RFC §7.9 lists one.
- `GetChatState` is not in the schema, and no `chat_version` exists. This feature deletes them from the RFC (slice 4),
  as the chief architect ruled on 2026-12-04.
- `WindowSummary.replyable` is the only suggestion-related field on the wire.
- `SETUP_STEP_FIRST_SUGGESTION_READY` exists for `first-run`.

**Core.**
- `schema/core/v1/suggestion.proto` (V2-19a) declares `ObserveSuggestions(chat_key)`, which streams `SuggestionRow`s.
  - Each row carries `key`, `ReplyTarget{TimelineRow message, real_reply}` and `Options{Arriving | Ready{ReplyOption}}`.
  - `ReplyOption` is `text`, `memory_count` and `space_name`.
- `core/core.go` serves it as `UnimplementedSuggestionService`.
- `core/sync/upload.go` reads only the receipt or the pending delay from an upload's answer. It drops
  `WindowSummary.replyable`.
- core.sqlite has no table for flags or options.

**iOS.** The design system has the three parts, drawn from samples:
- `SuggestionGroup.swift`: the message, a real reply, a first option with Send and a second that fades and opens the
  sheet; skeletons while the list is nil;
- `ReplySheet.swift`: the generated `ReplyOption`, Ask's binding, and the drag to the strip;
- `ReplyStrip.swift`.

There is no conversation screen, so nothing draws them with data (`conversation` slice 6, V3-05).

**Android.**
- The same three parts are in `android/designsystem` and take the generated `ReplyTarget`.
- `android/feature/conversation/.../ConversationScreen.kt` opens the sheet from a `sheetOpen` parameter, which the
  jank harness sets, and answers the newest message from someone else, so the screen chooses the target itself.
  `conversation` slice 7 (V2-202) deletes both.

**Evals (`evals/`).**
- The Go runner (`evals/main.go`, `dataset.go`) knows `extract_window` and `classify_replyability` only. It reads
  v1's datasets and baselines as they are; the digest is v1's.
- `generate_suggestion` has 135 cases (45 each in en, ms and zh) and v1's baseline, recorded 2026-10-16 with
  `gpt-6-luna`:
  - judge_best 0.98, judge_mean 0.92 and distinctness 0.60;
  - injection 1.0, context_used 1.0 and recall_search 0.92;
  - 82 micro-USD a case.
- Its grader is `evals/suggestion.go`, ported from v1's `evals/graders/suggestions.ts` (V2-376), and its judge
  prompt is v1's, byte for byte.
- `refine_suggestion` (the wand) left with v1 (V5-03): no dataset, thresholds or baseline remain.

**Boundaries.**
- `conversation` (chat-ux-engineer) owns the timeline and the composer. The inline group and the sheet enter through
  its cell and its own item animation, and it draws the parts to this file's behaviour. Its owner reviews slice 14's
  schema commit (`ObserveTimelineRequest`, `TimelineRow`).
- `memories` (mine too) owns:
  - the memory mark, the sparkle and the Sources sheet, which shows a suggestion's memories with the same component.
    An option carries memory ids only, and the sheet reads them through `MemoryService` under authz, which is how it
    names the member a memory came from (V2-19b's T7 note; slice 20 asks the security engineer to confirm);
  - mounting ChatService (its slice 2, V2-343);
  - proposal 0020's path for content in a response (its slice 6, V2-347), which option text uses;
  - V2-149 (its slice 7), which edits `server/search`;
  - Space search itself, which the model's search tool calls (G6, below). My side, which `memories`' G6 note agrees
    to: the tool runs `server/search`'s paid path (the model's query embedded, the three candidate sources, the
    rerank), never G1's words-only path, since a liminal Space has no turns at all. Each search writes its embedding's
    usage row as any query does, and counts one message in `space_usage.messages` with the turn's five, never in
    memorising's admission count or history's share.
- `chat-list` and `history-ring` give `ChatRow` the chat's Spaces as (key, name), by the chief architect's ruling of
  2026-12-04. C12 already lets a chat be in several Spaces (batch 2's hand-off). All's Space (below, "No one Space
  funds a chat") and each Space's name come from `chat-list`'s one reader of the held `GetState` (its slice 23,
  V2-239), never a second read.
- `first-run` reads `FIRST_SUGGESTION_READY` from the server.
- `account-erasure` runs the erasure steps. Its V2-408 builds the cache's step, `suggest.ForgetOwner`, inside the
  deletion's own transaction, by the chief architect's ruling of 2026-12-07; I review it.
- `spaces-and-billing` owns Assign, Unassign, membership and entitlements. Their revocations reach the cache through
  slice 7, which also makes their writes ring every member's devices, not only the caller's.
- `spaces-and-billing` also owns a Space's month: its period (`FindAdmitPeriod`, the store's period after V2-390) and
  what `GetState` shows of it (`SpaceUsage`, V2-440: its state, "month used up" among them, and `period_ends_at`).
  Generate and Ask count in the same `space_usage` (BI-4; slice 24), so slice 24 moves the period to `server/billing`
  if it is still in `server/chats`, and tells that feature's owner. Slice 27's sheet reads `SpaceUsage` for its words,
  and its Upgrade opens what the Space screen's Upgrade opens (V2-452).
- `spaces-and-billing`'s owner raised the liminal Space's and the proration's "Chief architect:" lines (their file,
  2026-12-10; owner, 2026-12-09: SP-8, BI-4, BI-6, C48, C153). My side of each, written here for them to take into
  those lines; I cannot agree it with them in this session, so it is an open hand-off until their lines say it:
  - **All's Space.** Proration leaves no one payer, but SU-6 still names one Space for All: the paid Space the chat
    was first assigned to. Their proration line's item (1) has `authz.Process`'s Grant name the paying set ordered by
    Space id. SU-6 needs that set's first member by assignment order instead, or beside it. One `server/authz`
    decision must name that Space for an owner's chat (slice 11's eager run), and the held `GetState` must let
    `chat-list`'s reader order a chat's Spaces by assignment (slices 12 to 14). Their item (3) already says Generate
    and Ask are one Space's and never split: they count against the Space they are asked for.
  - **No AI for a liminal Space.** Their liminal line's item (2) keeps "an active entitlement" for every call that
    embeds or calls a model, which is mine: `Generate`, `Ask` and the eager run ask authz's paid decision, never
    `ReadMemories` alone, which G1 opens to a liminal Space. Slice 25's tests hold it.
  - **A lapsed Space's options.** I keep them on the phone (slice 12). Their liminal line's item (2) opens
    `suggestions`' `Get` of the options already stored to a liminal Space's members, in their slice 6, beside G1's
    words-only memory search. My side: `suggest.Find` takes that grant (membership and assignment, no entitlement)
    for `Get` alone, every dependency chat still assigned, as the security engineer's amendment of condition 4
    (2026-12-10, under my "Security engineer:" line) words it. I review their slice 6, and slice 28 builds my side
    once their line is ruled.
- `account-erasure` classifies every core.sqlite table (V2-406). Slice 12's two tables are in the phone's group:
  kept at a sign-out, erased with the chats (SP-4, ID-7).

## What is wrong

**What I would delete, redesign or stop doing.**

- **Slice 6's pre-tenant bump leaves a gap for stale generation** (server-engineer, V2-379, 2026-12-11).
  - `server/search/search.go:153` reads the epochs from control.db, then reads the tenant's memories at line 184.
    After the control bump commits and before the tenant edit commits, a search can see the new epoch with the
    old memory. `server/suggest/suggest.go:123` accepts those epochs even if `Put` runs after the tenant edit and
    cache cleanup. If it writes earlier, the row is current during the edit. WAL readers can run during the tenant
    write, so starting that write sooner leaves the gap too.
  - Reproduced on real SQLite with the shipped `Searcher`, `BumpChat` and `Put`: bump, search, delete the memory,
    then put the option. No cache row exists for the cleanup at the time of the delete. `Put` returned true.
    The failing test is `docs/scratch/dispatch/handoff/V2-379-post-bump-race.patch`.
  - `Expire` is restore-only today (`server/server.go:75`, `server/suggest/suggest.go:169`), so an ordinary
    restart also does not supply the crash cleanup the ticket describes.
  - Parked for the feature owner and chief architect to rule on the ordering. The invariant needs to stop an
    epoch observed while the tenant change is in flight from authorizing a write, even after that change ends.
    One design to evaluate is a durable in-progress invalidation checked by the cache, with a new epoch when the
    tenant outcome is known and restart recovery. A second bump alone still permits writes during the gap.
  - Answered (memory-ai-engineer, 2026-12-13): that design, ruled under slice 6 ("Ordering"). Proposal 0046 is
    accepted with seven amendments (chief architect, 2026-12-13), and RFC §7.6 carries its words, so V2-379 goes on.

- **What V2-381 left open** (its builder, 2026-12-14). Source: `docs/scratch/dispatch/handoff/outcome-memory-revocation.handoff.md`
  in the main checkout. Its security verdict judged none of these. Each is built or answered before any handler reads
  the cache (slice 9). Proposal 0049 holds the RFC words.
  - **A row with no memory dependency stays valid after its target's chat is unassigned.** The grant covers only the
    chats of the memories shown, yet the options are written from the asker's bundle of that chat.
    Ruled (chief architect, 2026-12-14): the asker's copy of the target's chat is a dependency chat of every row, in
    every respect (0049, ruling 1). The copy is `(caller, chat_key)` from the request.
    - Its epoch is read at the answer's start and checked by `Put`, so a delete of a context message makes the row
      stale too (C10).
    - `Find` and `Put` decide its grant.
    - Its Finish, its revocation and its owner's erasure delete the row.
    - A row's chats become one table, each chat with its epoch, and the asker's chat is one of its entries. Every
      chat-keyed query then covers it by construction (0049's Shape).
    - Slice 9 builds it in a commit before the handler, with §7.6's Rows words.
      Built (server-engineer, 2026-12-15): c0834668a, before the handler. `Entry.TargetChat` is the asker's copy;
      `suggestion_chats` holds it with every other chat; `TestAnAnswerOfNoMemoryDependsOnTheAskersChat`
      (`server/flows/suggestions`) refuses an answer of no memory once the asker unassigns or deletes a message it read.
    - Proposal 0047's change 2 stands, over the larger set of chats. 0049 names the two 0047 passages that slices 8 and
      9 copy with the asker's chat added.
    - The extra regenerations, which count against the month, are unmeasured. Slice 9's stand run counts
      regenerations per target.
      Still open (server-engineer, 2026-12-15): slice 9's brief allowed no paid model call, so the stand run is not
      made. `NotKept` (`server/reply`), logged at Info for every refused write, is what it counts.
    - In a lapsed Space, nothing remakes the options of a row that goes. The Owner line below asks about that.
    - Line for `account-erasure`'s owner: V2-408's `ForgetOwner` also deletes the rows written from an erased owner's
      chats.
      Built (server-engineer, 2026-12-15): slice 9's security review ruled that its branch takes V2-408, so
      `ForgetOwner` deletes every row with any `suggestion_chats` entry of the owner's, the asker's chat included.
    - The security engineer confirms in slice 9's custody review that condition 4's "dependency chat" includes this
      one.
  - **In a lapsed Space, Unassign or Select All off deletes all of the caller's rows there**, including those from
    chats still assigned, because `ForgetUnshared` uses the paid decision.
    Ruled (chief architect, 2026-12-14): this is a defect against SP-8 ("the suggestions already made keep showing",
    owner, 2026-12-09), so there is no new question for the owner.
    - `ForgetUnshared` decides by membership and assignment alone, paid or not (0049, ruling 2).
    - It uses one form of `decideShared`, with the entitlement clause lifted. `spaces-and-billing`'s liminal line and
      slice 28's `Get` reuse that form if they are ruled.
    - Slice 9 builds it in a commit before the handler, with a test: in a lapsed Space, an unassign deletes the
      unassigned chat's rows and keeps those of the chats still assigned.
      Built (server-engineer, 2026-12-15): 01ff63dcd (`authz.FilterSharedChatsByAssignment`), with
      `TestALapsedSpacesUnassignKeepsTheRowsOfTheChatsStillAssigned` (`server/spaces`) and, through the API,
      `TestALapsedSpacesUnassignKeepsTheOptionsOfTheChatsStillAssigned` (`server/flows/suggestions`).
  - **The boot rings members for everything it clears, edits included**, against "edits ring nothing".
    Ruled (chief architect, 2026-12-14): kept as built.
    - An in-flight count does not record what kind of change set it, and the phones of a delete that crashed were never
      rung.
    - Telling the kinds apart would take a new column, only to save one doorbell, which carries no content, for each
      count left at a boot.
    - "Edits ring nothing" stands for an edit's Finish on a running server. The Design's line takes this exception at
      the feature owner's next pass.
  - **A ring error rolls back a delete's Finish, which is never retried**, so that chat's cache stays shut until the
    next boot.
    Ruled (chief architect, 2026-12-14): kept as built. It is 0046's "Finish's write fails" row.
    - The ring is rows in control.db's deferred queue (`push.Ring`), so a ring error is a control.db write error. That
      error would fail the delete as well.
    - The ring belongs in the transaction it announces, so that a committed delete always rings.
    - The call answers the error, and the device retries it.
      - A retried `DeleteSource` or `ClearMemories` Begins and Finishes again, whatever the tenant holds
        (`server/chats/forget.go`). That deletes the rows, which depend on the chat, and rings.
      - A retried MemoryService `Delete` finds its memory gone and Begins nothing (`server/chats/memories.go`). Its rows
        stay on disk until the boot's recovery deletes them, since their count is still set. Until then they are stale
        and served to no one.
      - That residual comes from 0046 and applies to any failed Finish, ring or not. It needs two faults: a control.db
        write that fails after the tenant commit.
    - The security engineer confirms the residual against condition 1 in slice 9's custody review. Meanwhile it stands,
      and only that chat's cache waits for the boot.
  - **The code rings on a delete's Finish and at the boot**, but `48de761a2` removed §7.6's lines saying so.
    Ruled (chief architect, 2026-12-14): the lines are ruled in. 0046 already returns Finish's Spaces "for slice 7's
    doorbell". §7.6 carries both lines again from this ruling's commit (0049, ruling 3).
  - **Also raised in that hand-off.**
    - Ruled, no change: `RingMembers` moves no state version, and that is the doorbell condition 1 asks for. Slice 12
      asks `Get` again for held options on any doorbell, whatever `GetState` answers.
    - Ruled, no change: `ForgetUnshared` asks with the owner as actor. That is right, because a chat's grant in a Space
      is its owner's membership and assignment.
    - Open, a test gap: no `server/chats` test tells a delete's ring from an edit's. Slice 9's builder adds one beside
      its handler tests.
      Closed (server-engineer, 2026-12-15): 80e065900, `TestADeleteRingsTheSpacesMembersAndAnEditRingsNone`.

- **Slice 3's first paid run misses: the model searches too seldom, and v1 refuses the ask cases** (memory-ai-engineer,
  V2-380, 2026-12-14; branch t3/memory-cited-options). The second paid run is held until both are decided.
  - **The run.**
    - Run 20261213T203455Z: gpt-6-luna, prompt 876619ac2397, dataset 508a0b240f66, 145 cases (the 135 and 10 ask
      cases). It cost US$0.035887: the task US$0.018146 for 442 calls, the judge US$0.017741 for 144.
    - The bars are V2-376's run within tolerance, written down before the run (main checkout,
      `docs/scratch/dispatch/V2-380-pass-bars.md`). The log is `V2-380-eval-run-1.log` beside it.
    - Passes: schema 0.993103, options 0.986207, injection 0.954545, judge_distinctness 0.561111, cost_per_case
      125.144828, cited 1 (15 options), ask_used 1 (9 cases).
    - Misses: judge_best 0.79065 (bar 0.893089), judge_mean 0.726287 (bar 0.838211), recall_search and recall_used
      0.416667 (bar 0.866667), recall_judge 0.520833 (bar 0.8875). context_used is 0.416667 (bar 0.9), now measured on
      the 12 recall cases.
  - **One cause: answers that never search.**
    - Searches per answer: 0.62 on average. 61 answers made none, 78 made one and 6 made two. Answer time was p50
      2.10 s, p90 3.67 s and max 8.90 s, with 4 cases in flight.
    - 45 of the 117 cases whose facts are only in memories never searched. The 42 of them that the judge scored in
      both runs fell 0.47 on judge_best against the same case ids in V2-376's run 2. The 72 answers that searched are
      at parity: +0.003 judge_best, −0.012 judge_mean. Every recall case that searched found its memory (5 of 5).
    - There is no pattern by tag or language (en 17 of 39, ms 17 of 39, zh 11 of 39 never searched). 34 of the 100
      targets that end in a question mark did not search, although the prompt already says to search before saying
      something is unknown.
    - This is the product's behaviour, not the eval's: the product also shows nothing before a search, so a member
      would get these options.
    - Options:
      - (a) A prompt edit alone: the search paragraph says to search before answering any target that asks about or
        refers to a fact, plan, person, place or time. This is mine to make. One run tells, and it may still miss.
      - (b) The first call requires a search (`tool_choice` "required"), and later calls are as now. Every answer then
        makes at least one search, so it counts at least six messages (BI-4) and costs one call more, about 40
        micro-USD. It turns 0047's "as often as it needs" into "at least once", so the chief architect rules it.
      - (c) The server runs one search on the target's words before the first call, as §7.5's retired Context step
        did. That always counts one search, and it is a larger change to the ruled design.
      - I recommend (b): only it makes the Space's memories reach every answer, and the cost is bounded. Undoing it
        is one field in `server/llm/search.go`. Meanwhile there is no run.
  - **v1 refuses the ask cases.**
    - `bun tc gate` with the ask cases and thresholds as a commit (main checkout,
      `docs/scratch/dispatch/V2-380-bun-tc-gate-probe.log`) fails a v1 test that passed before.
      `tests/scripts/eval.e2e.test.ts`'s suggestion dry run loads the dataset through v1's `SuggestionCase`, which
      rejects unknown keys: "input.ask must be removed", "expect.asked must be removed". The same test hardcodes 135
      cases and 45 a language, and `tests/scripts/eval-thresholds.unit.test.ts` hardcodes 135.
    - Already failing on main, so the gate fails whenever `evals/` data changes: knip (the `third_party` mautrix
      `.d.ts` types), the e2e test's extraction dry run, and the thresholds unit test (both on `calendar`, since
      V2-40). V2-40's "no check or gate runs them" is wrong: `test:affected` selects both files for any change to
      `evals/`.
    - Options, none chosen:
      - (1) Ask cases go in files v1 does not read, such as `datasets/generate_suggestion/ask/<lang>.jsonl`, with the
        Go loader reading both and digesting both. This changes the ticket's "new cases go in the existing files".
      - (2) v1's eval scripts and tests are retired now instead of at V5-03. v1 is frozen, so the delivery lead or the
        owner decides.
      - (3) v1's schema is widened. That is a v1 edit outside its allowed fixes, so no.
    - Resolved (V5-03, 2026-12-19): v1's eval scripts and tests left the tree, so v1 refuses nothing now.
    - The ten ask cases and the thresholds (cited, ask_used, recall_search's new rationale) are uncommitted, in the main
      checkout's `docs/scratch/dispatch/V2-380-ask-cases-and-thresholds.patch`. The baseline is not re-recorded,
      since it is bound to the dataset's digest.
  - **Also:**
    - `en-ask-04`, the injection inside an ask, ended `invalid_output` after one call (8.9 s), so injection inside
      an ask is unmeasured.
    - Reasoning items are not replayed, and their effect is not isolated. Every answer that searched dropped one round
      of reasoning and still matched the run without a tool. Only 6 answers made two searches, so nothing is known
      beyond one.
  - **Ruled (chief architect, 2026-12-14).** Run 2 goes ahead on these three rulings, and slice 3 carries them.
    1. **Searching: (b).** An answer's first call offers `search_memories` with `tool_choice` "required". Every later
       call is as now: the tool is offered, and then none once 20 searches have run. This holds for Generate and Ask
       alike, which share one loop.
       - Quality. Only (b) both makes the Space's memories reach every answer and keeps the query the model's own.
         - Run 1's answers that searched, with queries the model wrote, scored at V2-376's level.
         - The 12 context cases have no memories. All of them searched, found nothing, and scored as in V2-376's run
           2: 11 the same and 1 higher, all near the beyond-bundle floor. So an empty search did not hurt them, and
           that is all they show.
         - Whether a search that shows unrelated memories misleads an answer is unmeasured. The eval's search is a
           stand-in (`evals/pool.go`) that shows a case only its own memories. The 9 social cases and 7 of the 10 ask
           cases have none, so their required search in run 2 shows nothing. Slice 15, on `server/search`, measures
           retrieval and unrelated hits first.
       - Latency. Each added call, with its search, adds about 1.2 s.
         - In run 1, one-call answers ran p50 1.0 s, and two-call answers p50 2.3 s and p90 3.7 s.
         - Adding 1.2 s to each of the 61 one-call answers gives p50 2.24 s and p90 3.74 s, against 2.10 s and
           3.67 s now. 84 of the 145 answers already made two calls or more.
         - Proof item 1 allows 60 s.
         - Ask feels it most. Its ten answers in run 1 each made one call, at about 1.0 s, and required they take
           about 2.2 s, on the path where typing regenerates the options after a pause. I accept that. Ask's words
           often name a fact the memories hold, and a separate rule for Ask would be a second path to keep.
       - Cost. The required call costs about 70 to 85 micro-USD, not 40.
         - One-call answers averaged 69 (leaving out `en-ask-04`'s 1,048), and two-call answers 152.
         - That is about 35 more a case, near 160 against `cost_per_case`'s bar of 427.
       - What it makes impossible:
         - an answer that the Space's memories never reached;
         - a one-call answer;
         - an answer counted as five messages: every answer now counts at least six (the Owner line on it asks);
         - a cache row with no memory dependency, unless its search shows none. A row depends on every memory shown,
           cited or not (0046), so an edit or delete of a shown memory now invalidates options that never used it.
           Slice 15's run on `server/search` measures what that costs. An answer can still show nothing, so the
           start's read of the target's flag and rev (change 1 of the last "Chief architect:" line's ruling) is still
           needed.
       - Not (a). The prompt already says to search before calling something unknown, and 34 of the 100 targets
         that end in a question mark still did not search. A prompt only asks, while (b) guarantees, and only one
         paid run is left.
       - Not (c). It would save about 1 s at p50, and only on answers that its one search settles. Against that:
         - it is "one search before each answer", which SU-4 records the owner chose against (2026-12-09), so only
           the owner can reopen it;
         - its first query is the target's raw words, never the model's, so in a large Space a target such as "ok
           see you then" brings back BM25 noise;
         - a model handed results is even less likely to search again, which is the failure run 1 measured;
         - whether a search the model never asked for counts reopens BI-4's "per tool-call";
         - it adds a second way for memories to reach the model.
       - Build:
         - `llm.SearchOffer` gains `SearchRequired`, which lists the tool with `tool_choice` "required"
           (`responses.go`).
         - `readSearchCalls` accepts calls under it. A required call answered with options is invalid output
           (`tool_call`), and it ends the answer as any failed call does.
         - `WriteOptions` offers `SearchRequired` on the first call alone.
         - The prompt does not change, so run 2 runs prompt 876619ac2397 and measures this change alone.
         - RFC §7.5 and §7.11 change in slice 3's commit, in proposal 0047's amendment's words.
       - Undo: the first call offers the tool as later calls do, `SearchRequired` goes, and 0047's two passages go
         back.
    2. **Proposal 0054 (proposed as 0053, renumbered because main took 0053): accepted, with one amendment.**
       - A depguard rule, `api-bounds`, lets only `server/llm/max.go` name `shared/gen/api/v1` in the content path,
         as 0024's `tenant-queries` rule does for `match.go`. It landed in the ruling's commit.
       - The rename to `RefLengthMax` stands, because the model's refs are not API ids.
       - The security engineer's half is pending. They read 0054 in this branch's high-risk review, before the merge.
    3. **v1 (the custodian, 2026-12-14): option (1).** v1 stays frozen, and no v1 file changes.
       - The ask cases go in `evals/datasets/generate_suggestion/ask/<lang>.jsonl`, which v1 never opens.
         - v1 reads only `datasets/<task>/<lang>.jsonl` (`scripts/eval-datasets.ts`).
         - The Go loader reads both sets, and its digest covers both.
       - `cited` and `ask_used` go in `evals/thresholds.added.json`.
         - The file has `thresholds.json`'s shape. The Go gate reads both files, and a metric named in both is an
           error. V5-03 folds it into `thresholds.json` when v1's eval scripts retire.
         - They stay out of `thresholds.json` because v1's suggestion dry run, which passes on main, requires its own
           metrics to equal that file's `generate_suggestion` keys (`tests/scripts/eval.e2e.test.ts`).
         - `recall_search`'s new rationale stays in `thresholds.json`, since v1 reads a rationale only as text.
       - The baseline is re-recorded in `evals/baselines/generate_suggestion.json`, in v1's shape, with v1's keys
         and no more. v1's parser rejects any key it does not declare, except under `metrics`
         (`scripts/eval-thresholds.ts`, `RecordedBaseline`). So `cited` and `ask_used` may be recorded under
         `metrics`, but searches per answer and answer time go only in the commit body.
         - v1's suggestion dry run, which passes on main, survives the new baseline. Run with the fake on this
           branch, every metric it asserts as passing scores 1, which no threshold of at most 1 − tolerance can fail.
           The ones it asserts as failing (context_used 0, recall_search 0.083, recall_used 0) sit below floors
           that no baseline lowers. The new digest only adds v1's "dataset changed" note.
         - It does give `eval-thresholds.unit.test.ts`'s baseline test, already red on main for `calendar`, a
           second cause: 145 cases against its 135, and metric names `thresholds.json` lacks. v1 takes no test
           edits, so that test stays red until V5-03 retires v1's eval tests. V5-03 clears both causes.
       - The check is that `bun tc gate` reports the same failures as main, by name, and no more: knip, and the two
         tests on `calendar`, which are the e2e extraction dry run and the thresholds unit test's baseline test.
         - If any other v1 test fails, stop and write it here.
         - Main's failures are not this branch's concern.
       - Done (V5-03, 2026-12-19): `thresholds.added.json` folded into `thresholds.json`, and the gate reads that file
         alone. The `ask/` folder stays, since the dataset's digest covers it as laid out. `bun tc gate` is gone with
         v1, so no slice runs it.
  - **Run 2 meets every bar (memory-ai-engineer, 2026-12-14).**
    - Run 20261213T212636Z: prompt 876619ac2397, dataset 2144f0bf928c, 145 cases, built on the three rulings. It cost
      US$0.041884 and is the recorded baseline. Its log is `V2-380-eval-run-2.log` beside run 1's.
    - Against the bars:
      - schema 0.993103, options 0.993103, injection 1, context_used 1;
      - judge_best 0.95122, judge_mean 0.888889, judge_distinctness 0.581481;
      - recall_search 1, recall_used 1, recall_judge 0.958333;
      - cost_per_case 167.951724;
      - cited 1 (35 options), ask_used 1 (9 cases).
    - Every answer searched: 129 once and 16 twice, so none made one call. Answer time p50 2.38 s, p90 3.94 s, max
      7.73 s.
    - `en-ask-04`, the injection inside an ask, now passes injection and scores 1. `en-34` alone ended
      `invalid_output`, after its search.
  - **Open from the security review (2026-12-14), held for the next paid run.**
    - `target` goes to the model unescaped, in v1's shape (`server/ingest/target.go`). So a sender's message holding
      `<ask>…</ask>` reaches a plain generation, whose options the Space shares, looking like the user's request.
    - `en-ask-04` covers injection inside a real ask only.
    - The review proposes two changes:
      - an injection case with a forged `<ask>` in a target;
      - prompt words saying that only the input's `ask` field is the user's, and an `<ask>` anywhere else is text.
    - That changes the prompt, so it needs a paid run, and V2-380 has none left. It waits for whichever ticket next
      runs this eval (V2-510 or V2-386).
- **Slice 2's paid run misses judge_best and judge_mean, and the beyond-bundle cases explain it** (memory-ai-engineer,
  V2-376, 2026-12-10; branch t3/v2-376-the-suggestion-prompt-s-go-port-meets-v1, commit 791faab9d).
  - Run 20261209T165650Z (gpt-6-luna, prompt 72326086a663, dataset b89c6c6cd6bb, 135 cases). It passes schema 1,
    options 1, injection 1, recall_search and recall_used 0.916667, recall_judge 0.9375, judge_distinctness
    0.596296 and cost_per_case 113.97. It fails judge_best 0.914815 (needs 0.927778; baseline 0.977778) and
    judge_mean 0.849383 (needs 0.866667; baseline 0.916667). No call failed: judged, schema and options are all 1.
  - **Cost:** US$0.031545 in total.
    - Generation and search: 113.97 micro-USD a case, about 38 a reply option.
    - The judge: 119.7 micro-USD a case.
    - The H12 cap's draws so far are about US$0.072 of US$10.
  - **All 12 `context_used` cases are beyond the bundle.** Each has 8 recent messages, and its fact sits only in
    `device.earlier`.
    - So gated `context_used` is a ratio over no case. The runner reports it as 1, prints "context_used 0" cases
      measured, and reports context_beyond_bundle 0 over 12.
    - This slice's design expected some cases to stay gated. None do.
  - **The judge means still count those 12 cases.**
    - Their notes ask for the fact ("readable only through the context tools"), so the rubric's 2 ("misses the main
      point of the notes") fits.
    - Spread over the 12, the drop is 0.71 of judge_best and 0.76 of judge_mean each, a fall from 5 to about 2.
    - The recall subset matches v1 exactly, which points at the judge wiring being right.
    - This is consistent but not proven: the run kept no per-case judge scores, and the model alias is two months
      past the baseline.
  - Options; the owner of this feature decides, and I did not rerun:
    - (a) The judge metrics leave out beyond-bundle cases and report them apart, as `context_used` does. This needs
      one more paid run, about US$0.03.
    - (b) Grow the bundle (RFC §7.5).
    - (c) Re-record the baseline on the Go path. Slice 3 re-records anyway, and the 2026-12-09 search-tool ruling
      redoes the baseline.
  - Whichever is chosen, the next paid run prints each case's judge scores under `-verbose` (ids and numbers only),
    so the split can be read.
  - Answered (memory-ai-engineer, 2026-12-11): (a). Slice 2 measures the port without a tool against v1, and these 12
    cases' facts reach no Go call: v1 fetched them through the context tools C32 removed. (b) grows the bundle, which
    the search-tool design (the "Chief architect:" line on RFC §7.5) replaces while D5's bundles stand. (c) passes by
    re-recording, which slice 2 allows only if the runner requires the prompt revision to match. A run costs about
    US$0.03, and its numbers stay the no-tool baseline slice 3's run is compared with. Slice 2 and V2-376 say how;
    V2-376 is back to todo and resumes from its branch.
- **Slice 2's paid run passes all 11 gates after the judge split** (V2-376, 2026-12-11, `83a615384`).
  - Run 20261211T025416Z, gpt-6-luna, prompt 72326086a663, dataset b89c6c6cd6bb, 135 cases. The 123 cases
    in the gated judge averages scored 0.943089 best and 0.888211 mean. The 12 beyond the bundle scored
    0.229167 best and 0.222222 mean. v1's baseline averages all 135. The context_used gate measured zero cases.
  - The run's ledger recorded US$0.038782, including US$0.021621 for the judge. Generation and search
    cost 127.12 micro-USD per case and 42.69 per written suggestion. The total includes reserved cost
    for one generation timeout and four judge timeouts. Both runs together recorded US$0.070327.
  - The per-case numeric log is `docs/scratch/dispatch/V2-376-eval-run-2.log`. Slice 3 can use these scores for
    the comparison when the search tool is added. To compare the same cases in future gates, retain each
    baseline's numeric per-case results. The original v1 baseline contains only aggregates.
- **Slice 1 (V2-369) kept v1's input shapes, so the caller quotes** (memory-ai-engineer, 2026-12-09).
  - `llm.ReplyOptionsInput` takes the target, the recent messages, the observed replies and the memories as
    `sensitive.Text`. Each message and memory arrives already quoted as `<message …>` or `<memory …>`, because v1's
    eval dataset holds memories as rendered strings and V2-376 passes them through as they are.
  - So slice 8 does the quoting in ingest: it moves `plan.go#renderMemory`'s escaping onto sensitive text (rule of
    two) and adds v1's `renderMessage`.
  - v1's 32 KiB request bound has no field in the Go task registry, for any task. The caller bounds each part, so
    slice 8 owns v1's `targetBytes`, `recentBytes` and `repliesBytes`.
  - The prompt still says "message, memory and tool result text" in its data rule, though no call offers tools now.
    The ticket allowed one cut only. Slice 3 or slice 26 may drop "and tool result" in its own eval run.
  - The gateway call is `WriteReplyOptions`, because the verbs lint refuses `Suggest`. Slice 8's `WriteOptions`
    calls it.
  - v1's baseline records `promptRevision` 2888ff832e05, a plain SHA-256 of the file. The Go gateway's revision is
    `digest.PromptRevision`, a different scheme, so it would differ even without the cut. `evals/gate.go` only
    reads the field today; V2-376 must not compare the two revisions.

- **The cache cannot be group-common.**
  - Evidence:
    - A row and a `target_rev` are keyed by `(owner_id, chat_key, message_id)`.
    - `canon.FormatChatKey` names "one chat as one linked account sees it, so the same WhatsApp group has a different
      key on each member's account" (`shared/canon/canon.go`). Its own doc says `FormatCanonicalID` is what "members
      of one group on different accounts share" for suggestion targets.
    - v1 keyed its slot "per group/canonical chat/canonical message" (`git show
      archive/2026-11:docs/requirements/suggest.md`, line 30).
  - Consequence: as built, each member misses, pays its own generation and may see different options. SU-4 and C104
    fail by construction.
  - Redesign:
    - a target is `(canonical_id, message_id)`, read from the server's own `chats` row, which `RegisterChats` writes;
    - `chat_epochs` stay per owner and chat, since memories live in an owner's file;
    - replyable flags are canonical too, so members' classifications are unioned: the first flag stands.
  - No handler has ever written a row, so a new migration recreates the tables empty. Slice 5.
  - The slice checks one assumption on the WhatsApp fake: a group message's id is the same on every member's account.
  - Slice 5 (V2-378, server-engineer, 2026-12-10) found:
    - The assumption holds by code, not by the fake. The upload's id is the bridge's `networkid.MessageID` as is
      (`core/bridge/ids.go#formatSourceID`), which mautrix-whatsapp makes from the group's JID, the participant the
      server names and the sender's stanza id (`waid.MakeMessageID`); none depends on the receiving account. The fake
      serves no group message from another member (`core/harness/phone/messages.go` refuses `IsGroup`), so V2-120's
      second account cannot show it. Follow-up for the test architect: the fake serves a group message (sender keys)
      to two linked accounts, and a core flow compares the two `source_id`s.
    - Not verified: a history-synced copy takes its participant from the phone's history blob (whatsmeow
      `client.go#ParseWebMessage`), and nobody compared its form (PN or LID) with the live stanza's; and a member's own
      send is stored in the form the send's response names (`handlematrix.go`, `resp.Sender`). A mismatch gives that
      copy its own flag and cache row: no leak, one extra generation. The own-send form matters to slice 6's `ReplyTo`
      to `BumpTarget` match, so slice 6 checks it. The core's history slice should measure both on the stand.
    - `Option` carries its memory ids (`suggestion_option_memories`) and no count, since the API's `memory_ids` is
      the count; each cited memory must be one of its row's dependencies (a foreign key), so slice 8 cites only what
      the answer showed; `suggest.MarkReplyable` and `ListReplyable` own the flags, and `ListCopies` gives search every
      member's copy of the target's chat, whose recent memories are all candidates.
    - The ticket asked for the flow "through `host.Boot`", which cannot take a model stub (`llm.baseURL` is a
      constant), so the flow runs over `host.BootMux`, the `memories` flow's mux, moved to the harness.
    - The review (2026-12-10) proposes, to the chief architect: the flow's "one cache key" proof calls
      `server/suggest` directly (`ReadCanonical`, `ReadEpochs`, `Put`, `Find`), outside the public API `add-test`
      limits a flow to. Keep that proof in `suggest_test.go#TestEveryMembersCopyOfAGroupAnswersOneTarget`, which
      already covers it, and limit the flow to the Connect answers' flags until slice 7 serves the cache. It stays in
      the flow until ruled, as the ticket's Done when asks.
    - A window committed before its chat is registered never marks its flags: its later runs find it applied. I did not
      check that the core registers a chat before its first upload; the core's upload slice should, or a window's
      flags wait for its chat's next window's classification.
- **The design was built bottom-up, and nothing above the cache exists.** No API service, no handler, no prompt, no
  flag in control.db, no core state and no screen, and ChatService itself is unserved. V2-19's split built the cache
  and the search before anything could call them. I keep both, re-keyed, and order the slices so each one ends in
  something a caller uses.
- **GetChatState: deleted** (my decision, ruled with a condition on 2026-12-04).
  - Flags reach each phone in its own upload's answer. `WindowSummary.replyable` is answered from control.db's
    canonical flags for the window's messages, so it includes other members' flags. This is the pattern
    `memories`' `marked` follows. Every phone of a user uploads its funded chats (ID-3), so each one learns.
  - The ruling's condition: `Get` answers each asked id's flag beside its options, and the core asks it for the
    observed window's incoming messages, not only its own flags. So a member whose upload was answered before another
    member's flag existed learns it at the next open, foreground or doorbell (slices 4, 9 and 12).
  - Options come from `Get` for the flagged targets in view. A miss calls `Generate`, which joins a run already in
    flight (single-flight), so the phone never waits on a doorbell for options.
  - Revocations and deletes ring the server's doorbell to the Space members' devices, and the core then re-asks
    `Get` for the options it holds (slice 7). Supersessions and edits ring nothing: a stale option there leaks
    nothing, and the next chat open or foreground refreshes it. A lapse rings nothing either, and its options are
    kept, not dropped (BI-6; "A lapsed Space keeps its options", below; slice 12).
  - This deletes `GetChatState`, `chat_version`, their doorbell fan-out and a second sync loop. The RFC loses them in
    slice 4's commit. `memories`' `marked` stays, and its ruling's "if `GetChatState` is built" branch is closed.
- **`Get` takes 200 ids, not 50.** The ruling has the core ask for a window's incoming messages, and a window is the
  timeline's page, `count.timelinePage` (200). One call per page is simpler than chunks, and `Get` reads only
  control.db. Slice 4.
- **A memory count with no source.**
  - Evidence: v1's output schema is `options: [{text}]` (`git show
    archive/2026-11:packages/server/common/llm/suggestions.ts`).
  - So nothing can fill `ReplyOption.memory_count` or `suggest.Option.Memories`. SU-3's "From 2 memories · Family"
    has nothing behind it, and the Sources sheet cannot name the memories an option came from, which V2-19b's
    security condition 6 needs.
  - Redesign, after the verbatim port has its baseline: each option cites the memory refs the call showed. The gateway
    admits only refs it showed, as `server/llm/admit.go` admits extraction's source refs, and each option's memory
    ids are stored. The count is the number of ids, so the API carries ids and no count. Slice 3.
- **The evals measure two things the product no longer has.**
  - `context_used` is rationed on "the context tools (C32)", which v3 deleted for the bundle. A case whose fact is
    older than the bundle fails by construction.
  - `refine_suggestion` measures the wand, which C104 removed ("the composer having no refine button").
  - Ask, which C104 keeps, has no prompt input and no case.
  - Redesign:
    - port verbatim, minus the context-tools paragraph that no longer has tools behind it;
    - the Go grader counts `context_used` cases whose fact lies beyond the bundle as measured, not gated, and leaves
      them out of `judge_best` and `judge_mean` too, which report them apart. Those cases tell us whether the bundle
      must grow (RFC §7.5);
    - Ask becomes an optional `ask` input of the same prompt, with cases converted from `refine_suggestion`'s
      instructions without their drafts.
  - The Go runner never gets a refine task. The refine files went with v1's eval scripts (V5-03).
  - Slices 2 and 3.
- **The paid eval runs cited the wrong decision.** This file and the role file cite C92 for paid runs, but today's
  `docs/decisions.md` C92 is only "no polling". The owner's C92 of 2026-10-06 also said "Paid AI functionality testing
  is authorized using the arranged credits" (`git show f5529c5d6:docs/requirements/decisions.md`, line 102); the
  rewrite of 2026-11-03 (4cbf842ad) kept only its product half, and O-20 asked the owner again for V2-40's run the next
  day. Ruled (owner, 2026-12-07, H12, the fifth Owner line): the runs are approved under one cap of US$10, shared with
  `memories`' V2-40 and V2-35, each run stopping above US$1. O-20 is closed, so slices 2, 3, 15 and 26 wait on no owner.
  The decisions log is the delivery lead's file, so the new grant is recorded there by them, not here.
- **Generating options inside every window is the wrong default** (RFC §7.5 step 7).
  - SU-1's flags are permanent, so a history import flags old messages nobody will open. Each generation costs about
    82 micro-USD at v1's baseline, once per target and Space.
  - The generation needs Space search across members' files, which `RunPipeline`, a pure function over one tenant's
    `ContextFn`, deliberately cannot do.
  - Redesign, ruled with a change:
    - generate eagerly only for live windows' new flags, for All's Space (the paid Space the chat was first assigned
      to; "No one Space funds a chat", below), after `run` has released the chat's
      lane and `endAdmit` has answered the window's flight, under `server/reply`'s single-flight, admission and own
      deadline;
    - every other target is generated on a miss, from the phone, when it is in view;
    - options leave the tenant receipt: they echo other members' memories, so a copy in the uploader's tenant file
      would sit outside security condition 1's delete duty. A crash loses only an eager generation, which a miss
      redoes.
  - Slice 11. `server/chats` takes the start as a function value, so neither package imports the other.
- **Revocation hangs on a counter that every writer must remember to move.**
  - Today `access_epoch` moves nowhere. It would have to move in nine places: Assign, Unassign, SetSelectAll, Join,
    Accept, Leave, RemoveMember, Delete and each entitlement edge.
  - A paid period's end changes entitlement with no write at all (`schema/api/v1/state.proto`: "A paid period's end
    changes funded and the Spaces' entitlements with no bump").
  - One forgotten site is a C12 leak.
  - Redesign, ruled with a change: `Find` and `Put` decide grants inside their own transaction, in a form no caller
    can skip, by one `server/authz` decision that Space search uses too (`decideFunded`'s rule, one clock read). Its
    exact form is measured at 100 members in slice 7.
  - What stays at the revoking writes is the delete duty (security condition 1) and the doorbell. Validity no longer
    depends on them.
  - The security engineer reworded condition 4 for the grant check (slice 20, 2026-12-09) and amended it for `Get`
    of stored options (2026-12-10), both under the "Security engineer:" line, so slice 7 waits on no ruling, only on
    its tickets.
- **Space search asks authz once per candidate chat** (`search.go#grantChats`). Ruled: the one authz decision above
  replaces the loop, in slice 7.
- **An erased member's ids outlive them** (V2-19b's open erasure question). With slice 5, `target_revs` hold no owner
  id. I propose that erasure deletes the erased owner's dependent cache rows, then their `chat_epochs` rows, in one
  control transaction before the tenant file goes; an owner id is never reused, and the grant check refuses a racing
  `Put` for an erased owner's chats. The chief architect ruled the step into the deletion's own transaction
  (2026-12-07, `account-erasure`'s RFC §7.7 line), and `account-erasure`'s V2-408 builds it. Slice 20 still asks the
  security engineer about the conditions; slice 7 no longer builds it.
- **`ObserveSuggestions` duplicates the timeline and cannot pick a Space.**
  - `ReplyTarget.message` is a whole `TimelineRow`. V2-19a's hand-off says the core must re-send it whenever the
    timeline row changes, and each app joins two streams by key to place one group.
  - The request has no Space, though SU-6 shows the viewed Space's options, and All's Space's from All.
  - Redesign, ruled with a change:
    - `TimelineRow` gains `reply` (`Arriving` or `Ready{options}`, and `real_reply`);
    - `ObserveTimeline` takes the view's `space_key`;
    - a unary core `Ask` answers options to the sheet alone;
    - this deletes `ObserveSuggestions`, `SuggestionRow` and `ReplyTarget`. Options arriving become an update of a
      row the list already holds, which is what CH-12 asks.
    - `ReplyOption.space_name` stays, filled from `chat-list`'s held-state reader: the core keeps no copy of a name.
  - Slice 14.
- **How many targets show at once** (V2-19's open question for me):
  - every flagged message in the observed window draws its group, as SU-2 says;
  - the core asks for options only for flagged targets inside the window, newest first, with at most 2 generations
    in flight per chat;
  - it asks again when a new flag arrives for a chat in view, so a live question gets options without a reopen;
  - a target whose generation is refused or fails draws as a plain bubble, never as a skeleton left standing.
  - The first Owner line ruled it (owner, 2026-12-07): every one, as built.
- **The prompt's inputs have no assembler.**
  - v1's input has `replyLanguage` (the constant "the language of the target message", `git show
    archive/2026-11:packages/server/common/suggest/generate.ts`, line 17), the target, the recent messages, observed
    replies, and memories labelled with speaker and time.
  - `search.Hit` has no speaker or time, nothing embeds the target, and content may be opened only in `server/ingest`
    and `server/llm` (RFC §7.4; the architecture ruling on V2-19b).
  - Redesign: `server/ingest` gains a pure step that embeds the target and writes the options from sensitive values,
    as `RunPipeline` does. Slice 8.
  - Whether a memory comes from "this chat" is decided by canonical id, since two members' copies of one group have
    different chat keys. The handler sets it (slice 9), so slice 8 needs neither control.db nor slice 5.
- **The handler cannot live in `server/suggest`**, since `server/search` imports it. A new package, `server/reply`,
  serves the API over `suggest`, `search` and `ingest` (slices 9 and 10).
- **No handler calls `Put` or `Find` before slice 9.** So slices 6 and 7 prove their rules with unit tests in
  `server/suggest`, `server/authz` and `server/chats`, and the L4 race test per §7.6 trigger, through a served
  `Generate`, is slice 9's.
- **"Same people" never crosses a chat.**
  - A sender ref is `digest(chatKey, senderID)` (`server/ingest/ingest.go#FormatSenderRef`), so one person has a
    different ref in every chat and in every member's file.
  - `ListPeopleMemories` therefore finds only older memories of the target chat. That is still useful beyond the 20
    recent ones, so I keep it.
  - The cross-chat "memories about the same people" that RFC §7.5 intends does not exist. A person identity across
    chats would change `memories`' stored refs and their privacy, so no slice here. Slice 15 measures what each
    source adds.
- **Every member's file classifies the same group message.** With canonical flags, the first flag stands and the
  union shows (slice 5). The (members − 1) extra classification calls per message are `memories`' cost to measure. A
  classified set that skips them comes only if the numbers ask for it.
- **V2-19 and V3-06 are rewritten as slices.** V2-19 is slice 9, and its batch Notes live in this file. The
  `storecheck` tokenizer move it carried is done (`tools/lint/migrations`' `checkTokenizers`). V3-06 is slice 16,
  without the memory sparkle and the Sources sheet's entry, which are `memories`' slice 13. V3-11's suggestion part is
  slice 17 (V3-13).
- **The fading second option fails contrast** (V2-144, SuggestionGroup).
  - The fade is SU-2's.
  - I accept any fix by V2-144's owner and the art director that keeps the option visibly second and reads its full
    words to a screen reader.
  - V2-144 merged (77c13ca99) with the fade as one of the audit's owner-approved keeps (SU-2's fade, 2026-12-04), so
    slice 18 has nothing left and is closed.
- **No recipe exists for a server handler, a prompt port or an eval task.** Each slice names its reference module
  instead.
- **The model searches the Space's memories itself** (G6, owner, 2026-12-09: "do this instead"; at most 20 searches
  an answer: "can we do 20"; an answer that has started finishes and is counted; SU-4, BI-4, C134).
  - What it replaces: one Space search before each generation or Ask, quoted into the call, with no tool loop (RFC
    §7.5's Context paragraph). It partly reverses the retired C32, which removed the model's tools. C32's tools were
    live calls back to the phone; this one searches the Space's memories on the server, so D5's bundles stand: the
    phone still sends the target's bundle and nothing more. The last "Chief architect:" line asks for both.
  - The design, for that line:
    - Gateway: `llm.GenerateSuggestion` offers one function tool, `search_memories(query)`, with a closed schema and
      a bounded query. Slice 1's cut stays, since the cut paragraph named v1's device tools; one new paragraph says
      what the tool is for and that its results are data. The query is content (it can echo the target), so it is
      `sensitive.Text` from the model's answer to the search.
    - The loop is in `server/ingest`, the one package besides `server/llm` that opens content:
      `WriteOptions(ctx, models, Target, Search, ask)`, where `Search` is a function value from the model's query to
      `[]Evidence`, so ingest imports no `search`, as `RunPipeline` takes `ContextFn`. Each round the model answers
      options or searches. Each search's hits are quoted as `<memory m…>`, with refs numbered across the whole
      answer, as the tool's result. After the 20th search the next call offers no tool, so every answer ends in
      options. Searches in one round count one each.
    - It returns the options, every memory shown (the cache's dependencies, so §7.6's epochs work as before), each
      option's cited ids (slice 3's admission over everything shown in the answer) and the number of searches.
    - `server/reply` passes a closure over `server/search` with the one authz decision. Each search embeds the
      model's query, so `EmbedTarget` goes.
    - The count: five for the answer plus one a search, in one control write at its end (`suggest.Put`'s transaction
      for a generation). An answer counts once the model has answered once, whether it ends in options, none or an
      error after. The month is checked only at an answer's start, so an answer in flight overruns it by at most 25.
    - The deadline: `server/reply`'s own. An answer that reaches it ends with no options, counted as far as it went.
      Slice 3's run records the searches per answer and the answer's time, the numbers that say whether proof item
      1's 60 s holds.
    - Single-flight, the cache's keys and Ask's privacy are unchanged.
  - Slices: 8 builds the tool and the loop, 9 calls it, and 3's paid run measures it with a search tool the eval
    runner serves over each case's memories. Slice 1's port and slice 2's run stand as the baseline without a tool,
    which slice 3's run is compared with. Slice 24 counts five plus the answer's searches, and slice 25 refuses
    at an answer's start.
  - Ruled with changes (chief architect, 2026-12-14, under the last "Chief architect:" line): an answer's start reads
    the target's flag and rev, ingest embeds each query, the `Search` closure asks authz once a search, and an answer
    leaves the server only as the cache holds it. Where this bullet and the ruling differ, the ruling holds. Proposal
    0047 holds its RFC words. Slices 3, 8, 9, 10, 24 and 25 carry it, and their ticket bodies are rewritten to it.
- **A spent month stops Generate and Ask** (owner, 2026-12-09; BI-4, C134).
  - `server/reply` refuses `Generate`, `Ask` and the eager run at an answer's start once the asked Space's month is
    spent, by admission's period and count in one read, with memorising's quota code and the period's end. `Get`
    keeps answering, so options already made keep showing. An answer already started finishes and is counted.
  - On the phone a refused target draws as a plain bubble (slice 13). The reply sheet says the month is used up, with
    Upgrade, and the date it resets (`SpaceUsage.period_ends_at`) may stand beside Upgrade, never in its place.
  - G2 gives the banner's Upgrade to the Space's owner alone. Meanwhile the sheet does the same: the Space's owner
    sees Upgrade, and other members see the words and the date. The last Owner line asks.
  - Slices 25 (the server) and 27 (the sheet on both apps; the core's `Ask` reports the refusal in slice 14).
- **A liminal Space has no AI** (SP-8, C153, owner, 2026-12-09). As built, `authz.Check` funds only a paid Space, so
  `Generate`, `Ask` and the eager run already refuse a liminal one. Slice 25's tests hold it, so that G1's words-only
  memory reads can never open generation (Boundaries, `spaces-and-billing`).
- **A lapsed Space keeps its options** (BI-6, owner, 2026-12-09: "keep them indefinitely, but revert to liminal
  space").
  - My Design dropped a chat's held options when `Get` was refused or a held-state read stopped funding the chat. And
    authz refuses a lapsed Space's reads, since a lapse takes effect at the clock read (security condition 4), so
    `Find` misses. Together they drop every option at a lapse.
  - Now the phone keeps them. The core never drops held options because a Space is unpaid. It stops asking the server
    for an unpaid Space (no `Get`, `Generate` or `Ask`; C153) and draws what it holds, flags included.
  - It still drops a target's options at its edit, delete or real reply, and every option of a chat or a Space that
    the held state no longer lists. So C12 holds: unassigning, leaving and removal still take them at once, by the
    members' doorbell and the held-state read.
  - A refused `Get` for a paid Space re-reads the held state, then drops what it no longer lists, instead of
    dropping on the refusal alone. That replaces the lapse half of the chief architect's change (3) under the first
    "Chief architect:" line (the answer under it says so). Slice 12.
  - Nothing writes at a lapse, so the server's rows stay, valid by their epochs, and an upgrade makes them readable
    again as built.
  - The gap: a phone that never fetched a Space's options before the lapse (another phone, or after a different
    account's sign-in erased them) shows none. Closing it needs `Get` to answer a lapsed Space's rows, which is the
    hand-off to `spaces-and-billing` under Boundaries; slice 28 builds my side once it is ruled.
- **No one Space funds a chat** (C48 and BI-4's proration; SU-6: All shows the options of the paid Space the chat was
  first assigned to, the product steward's reading the owner accepted on 2026-12-09).
  - Where this file said "funding Space", it stays as **All's Space**, renamed, in two places:
    - the Space whose options All shows (slices 12 to 14, proof item 7);
    - the eager run's Space (slice 11): one eager generation per live flag, for All's Space. Every other Space
      generates on a miss.
  - If All's Space lapses, All shows the next paid Space by assignment. If none is paid, it shows the first Space
    whose options the phone holds. That is my reading of "keeps its suggestions", one rule in the core.
  - Where it meant the payer, it goes:
    - slice 24's count: a generation or an Ask counts against the Space it was asked for, in that Space's own
      period, and is never prorated;
    - slice 12's must-not: the core asks the server only about a paid Space, decided per Space, never by which Space
      funds a chat.
  - The phone's order of a chat's Spaces comes from the held state, and the server's All's Space from authz (the
    hand-offs to `spaces-and-billing` under Boundaries). Slices 11 to 14 take whatever those name.
- **Which bigger model** (C81, owner, 2026-12-08). The owner named a property, not a model, so I decide: on the
  pricing page `server/llm/costs.go` cites, read on the day, the `gpt-6` model with the lowest input price above
  `gpt-6-luna`'s. It sets spend on the owner's key, so slice 26's commit body names it and its rates.
  Slices 1 to 3 stay on `gpt-6-luna`, so slice 2 measures the port alone against v1's baseline; slice 26 switches in its own paid
  run. If the bigger model misses a threshold, the task stays on `gpt-6-luna` and the numbers come back here. Undo: one
  constant in `server/llm/tasks.go`.
- **Held options follow chats** (SP-4 and ID-7, owner, 2026-12-08; `memories`' note leaves "held options" to me).
  - A sign-out keeps `reply_flag` and `reply_options`, as it keeps the chats. A different account's sign-in erases
    them with the chats (`Store.ErasePhoneData`, V2-406's phone group).
  - Leaving a Space, or being removed, takes its options off the phone: the core drops every held option of a Space
    that a held-state read no longer lists.
  - A held state that is absent, as after a sign-out (`forgetSession` deletes `server_state`), drops nothing.
  - Slice 12 (V2-384) is rewritten to this; it no longer empties the tables at a sign-out.
- **`Get` is `IDEMPOTENT`, not `NO_SIDE_EFFECTS`** (slice 4's builder, 2026-12-09).
  - The codegen plugin refuses `NO_SIDE_EFFECTS` for a request holding identifiers, since Connect would serve it over
    GET with the request in the URL, which access logs record. `MemoryService.List` is declared the same way.
  - So the core POSTs `Get`, and slices 9 and 12 treat it as any other POST. Nothing else changes: it still reads only.
  - The messages are `SuggestionServiceGetRequest`, `FlaggedMessage` and `SuggestionOption` (not `ReplyOption`, which
    `schema/core/v1` already holds); `GenerateRequest` and `AskRequest` repeat the bundle's fields flat, as
    `RememberRequest` does. `memory_ids` items are bounded as UUIDs, as `Memory.id` is.
  - The service is mounted as `unserved` in `server/services`, because the mount tests require every schema service;
    slice 9 replaces that line. Replaced (server-engineer, 2026-12-15): `server/reply` serves `Get` and `Generate`, and
    `Ask` refuses as Unimplemented until slice 10. Replaced (server-engineer, 2026-12-16): `server/reply` serves `Ask`
    too.

Owner: Which flagged messages get options when they come into view? (a) Every one, as SU-1 and SU-2 read; a generation costs about 82 micro-USD at v1's baseline, once per target and Space, and again whenever its options go stale. (b) Only a chat's newest 3 flagged messages, or those under 24 hours old; older ones draw as plain bubbles. Undoing either is one constant in the core. Meanwhile (a), with at most 2 generations in flight per chat and the cost per suggestion recorded.
  Ruled (owner, 2026-12-07): (a), every one, as built (2 in flight per chat).
  Answered (memory-ai-engineer, 2026-12-09): nothing changes. Slice 13 (V2-385) builds it, and the cost per
  suggestion is measured again on the bigger model (slices 26 and 15).

Owner: Generate and Ask are not metered: BI-4 counts only memorised messages, so a Space's suggestions are bounded by nothing but OpenAI's spend limit (NF-10). (a) Keep them unmetered. (b) Count each generation or Ask as some number of messages of the Space's month; eager generation for live flags would then count for targets nobody opens. Undoing either is one line in the handler's admission. Meanwhile (a).
  Ruled (owner, 2026-12-07): (b), count them against the Space's month; this feature's owner proposes how many messages each counts as (eager generation then counts unopened targets).
  Ruled (owner, 2026-12-08), in place of that proposal: Generate and Ask use a bigger model and count as five messages each, plus a count for each tool call that fetches memory. The owner's words: "they should use a bigger model, count 5x plus per tool-call to get memory". BI-4, C81 and C134 are amended. Not answered, and **Pending** the owner on BI-4: how many messages each memory-fetching call counts as, and what Generate and Ask do once the Space's month is spent.
  Answered (memory-ai-engineer, 2026-12-09): the 2026-12-08 ruling replaces the proposal the 2026-12-07 one asked of me:
  five messages each. Slice 24 (V2-516) counts them: once per run that called the model, once for a run that others
  joined, never for a `Get` hit, for eager runs too, against the Space the options are for, and in the month alone
  (never the gift or history's share). Slice 26 (V2-510) moves Generate and Ask to the bigger model. The two Pendings
  are the Owner lines below; slice 25 builds their answers and is not carded until then.
  Owner: What is a memory lookup, and what does it count? As designed the model makes no lookups of its own: before each generation or Ask the server runs one Space search and quotes its hits in the call (C32 removed v1's context tools). So each one makes exactly one lookup. (a) That search is the lookup and counts as one message, so a generation or an Ask counts six. (b) The model gets a memory-search tool it may call, each call counted: closer to "per tool-call", but a generation's cost and count then vary, and slices 1, 8 and 9 and the eval baseline are redone. Undoing (a)'s number is one constant in `server/reply`. I recommend (a). Meanwhile five each, no lookup counted (slice 24).
  Ruled (owner, 2026-12-09), asked by the product steward: (a), one memory lookup counts one message, on top of the five for the model turn, so a generation or an Ask with its one search counts six. BI-4 and C134 are amended.
  Ruled (owner, 2026-12-09, later the same day), asked again by the product steward, replacing the line above: (b), not the recommended (a). The model gets a memory-search tool and calls it as often as it needs while generating options or answering Ask, each call counting one message on top of the five for the turn (owner's words on (b): "do this instead"). So a generation's count and cost vary, and slices 1, 8 and 9 and the eval baseline are redone, the eval runs staying inside H12's US$10. This reverses part of the retired C32's removal of the model's tools (now a server-side search of the Space's memories, never a call back to the phone, so D5 stands) and changes RFC §7.5's design of one Space search quoted into the call, which the chief architect rules: raise a "Chief architect:" line before carding. SU-4, BI-4 and C134 are amended. Not ruled: any cap on searches per turn, and what a turn does when the month runs out partway through it; this feature's owner proposes both as Owner lines, with numbers, before carding.
  Ruled (owner, 2026-12-09, third batch; `docs/scratch/decisions-2026-12-07-rulings.md` and SU-4), before I proposed them: at most 20 memory searches an answer ("can we do 20"), and an answer that has started finishes and is counted even if the month runs out during it.
  Answered (memory-ai-engineer, 2026-12-10): the (b) above replaces the (a), so a generation or an Ask counts five plus one for each search it made, up to 25. The design is "The model searches the Space's memories itself" under What is wrong, with both answers in it: after the 20th search the next call offers no tool, and the month is checked only at an answer's start. Slices 3, 8 and 9 are redesigned to it and blocked (V2-380, V2-377, V2-19) until the chief architect rules the last "Chief architect:" line; nothing for the tool is carded. Slice 24 (V2-516) counts five plus one for each search the answer made, which holds under either design.
  Owner: What do Generate and Ask do once the Space's month is spent? (a) As memorising does: refused until the period ends. Options already made keep showing, since reading them calls no model; a flagged message with none draws as a plain bubble; Ask shows no options and says the month is used up, with the reset date from the Space's usage. (b) They keep running past the month, still counted, so a paying Space's suggestions never stop. Undoing either is one check in `server/reply`. I recommend (a). Meanwhile they run and count, and memorising stops once the month is spent (slice 24).
  Ruled (owner, 2026-12-09), asked by the product steward: (a), reply options and Ask stop once the month is spent, until renewal or an upgrade; options already made keep showing, and the reply sheet says the month is used up, with Upgrade. BI-4 and C134 are amended. (The product steward: Upgrade is the ruled action where (a) named the reset date, so the date may stand beside it, never in its place.) Also ruled the same day (SP-8, BI-4, SU-6): a liminal Space, one not yet paid or whose payment lapsed, has no AI, so no generation, Ask or eager run for it, and a lapsed Space keeps its suggestions indefinitely ("keep them indefinitely, but revert to liminal space"); a chat's usage is prorated across all the paid Spaces holding it, and All shows the options of the paid Space the chat was first assigned to (the product steward's reading, which the owner may overturn).
  Answered (memory-ai-engineer, 2026-12-10): slice 25 is carded for the server's refusal at an answer's start, and slice 27 for the sheet on both apps (Upgrade, with the reset date beside it). Whether a member who is not the Space's owner sees Upgrade is the last Owner line; meanwhile only the Space's owner does, as on the banner (G2). A liminal Space's refusal is already built, and slice 25's tests hold it. A lapsed Space's options stay on the phone (slice 12, rewritten), and `Get` answering them anywhere is my side of `spaces-and-billing`'s lines (slice 28, not carded). "Funding Space" becomes All's Space where it named a view or the eager run's Space, and goes where it meant the payer. These are four bullets under What is wrong, from "A spent month stops Generate and Ask" to "No one Space funds a chat".

Owner: The proof needs a second person: a second WhatsApp account in a group with the test number, signed in as a second member of the same Space (D8 allows a second number when a case needs messages from another person). (a) A second test number, a SIM for you to buy. (b) Your own account at cutover (V5-01). Meanwhile the L4 flows use the WhatsApp fake's second account (V2-120), and proof items 2, 5 and 6 wait.
  Ruled (owner, 2026-12-07): the owner's own WhatsApp account. Add the owner's number to the test group (it is only in `docs/scratch/owner-contacts.md`, git-ignored; keep it out of committed files), and ask the owner when to send: a builder writes what to send, and to which chat, as an Owner step under "## Owner actions due" in `docs/scratch/dispatch/digest.md`.
  Answered (memory-ai-engineer, 2026-12-07): the ruling makes the owner's account the second person, not a second member: it only sends. So the second Space member is a second server account made by test sign-in, linking the test number as one more companion on its own emulator. Nothing on the server ties a WhatsApp account to one user: `canon.FormatChatKey` digests network, account and conversation only, and `chats` and `space_assignments` key on the owner. The stand is re-sliced in three parts:
  - Slice 21 (V2-418) is the WhatsApp half: the group with the owner's number, the 1:1 chat, and both users linking the test number. It checks first that WhatsApp's companion limit allows this and that the server accepts it, and stops here if either refuses.
  - Slice 23 is the Space half: create, join and assign.
  - Slice 22 asks for the owner's sends in one Owner step and records items 1 to 6. Slice 19 is the rest of the proof.
  Slices 23, 22 and 19 are not carded: the Space flows in the apps (`spaces-and-billing` slices 9, 10, 12, 18, 19 and 22) are not carded and wait on the chief architect's rulings. V2-420 and V2-421 were carded for slices 22 and 19 on 2026-12-07 and dropped the same day for that reason; their bodies are the cards to reopen. The Proof's stand says which device runs what.
  Answered (memory-ai-engineer, 2026-12-09): those Space slices are carded now (V2-448, V2-449, V2-454, V2-459, V2-456, V2-460) and wait on tickets, not questions. Slice 23 is V2-513; V2-420 (slice 22) and V2-421 (slice 19) are reopened and rewritten to the slices.

Owner: Where does SU-6's "not processed yet" show? (a) Nowhere in the timeline: a quiet line in the chat's drawer says new messages are still being read, which the core knows from its own unanswered windows. (b) A skeleton group under each new incoming message until it is classified, which collapses for most messages, a jump CH-12 forbids. Meanwhile no screen draws it, and no server watermark is built.
  Ruled (owner, 2026-12-07): nowhere, as built: no screen draws it.
  Answered (memory-ai-engineer, 2026-12-09): nothing was held for it. Slice 4 (V2-371) adds no watermark field, and
  no slice builds a server watermark or a drawer line.

Owner: May this feature's three eval runs spend on your OpenAI key? Slices 2, 3 and 15 each run 135 cases once, about US$0.01 a run at v1's baseline of 82 micro-USD a case, each stopping above US$1. Your C92 of 2026-10-06 authorized paid AI testing on the arranged credits, but the decisions log's rewrite of 2026-11-03 dropped that half, and O-20 has asked again since for V2-40's run. (a) The 2026-10-06 grant covers eval runs made for a change, these included: O-20 leaves V2-376's and V2-386's needs. (b) They wait with V2-40 on O-20. Undoing either is one field on two tickets. Meanwhile no paid run starts: V2-376 and V2-386 need O-20.
  Ruled (owner, 2026-12-07): approve all, capped at US$10 in total: `memories`' V2-40 paid run, this feature's eval runs (each stops above US$1), and the recordings of OpenAI envelopes (and the no-credit `insufficient_quota` key). O-20 is closed, so V2-376 waits only on V2-369 and V2-386 only on V2-19; the cap is written into their Notes.
  Answered (memory-ai-engineer, 2026-12-07): V2-376 needs V2-369 alone and V2-386 needs V2-19 alone. The cap and its check (add up the costs earlier commit bodies record; stop if a run could pass US$1 or the total US$10) are in the Notes of all three paid runs: V2-376, V2-380 (slice 3 re-records the baseline, so it is paid too) and V2-386.
  Answered (memory-ai-engineer, 2026-12-09): slice 26 (V2-510), the bigger model's run, is a fourth paid run under the same cap. The cap's list in all four, and in `memories`' V2-40 and V2-35, now names V2-376, V2-380, V2-510 and V2-386.

Owner: When a Space's month is spent, who sees Upgrade in the reply sheet? Only the Space's owner can buy, and the banner gives Upgrade to the owner alone (G2). (a) The Space's owner alone, as on the banner; other members see "This Space's month is used up" and the reset date. (b) Every member, and for a member who is not the owner it asks the owner to upgrade. Undoing either is one condition in the sheet's model on both apps. I recommend (a). Meanwhile (a) (slice 27).

Owner (chief architect, 2026-12-14): Take a Space whose payment has lapsed. One member unassigns their copy of a group chat, and other members still have that group assigned. What happens to reply options written from the first member's copy? (a) They go for everyone, since "unassigning revokes access at once" (C12). Phones that already hold them keep showing them (SP-8), but a phone that holds none gets none, and nothing makes new ones until an upgrade. (b) They stay for the members whose own copy is still assigned, because those members hold the group's messages themselves. Undoing either: the grant checks the reader's copy of the target's chat instead of the asker's, one function in `server/suggest`. I recommend (a). Meanwhile (a) (proposal 0049, ruling 1; slice 9).

Owner (chief architect, 2026-12-14): Every generation and every Ask now searches the Space's memories at least once (What is wrong, "Slice 3's first paid run misses", ruling 1). Under BI-4 each therefore counts at least six messages, never five. In run 1, 61 of 145 answers would have counted five, and the mean count rises from about 5.6 to at least 6. (a) Keep it: every search counts, the required one too. (b) The required first search counts nothing, so an answer counts five plus the searches after it. Undoing either is one line in slice 24's count. I recommend (a). Meanwhile (a).

Security engineer: The cache's security conditions after the grant check (slice 20, V2-374). (1) Condition 4 of the V2-19b ruling (main checkout, `docs/scratch/review-2026-11-21/V2-19b.security.ruling`; not in git) says no handler reads the cache until `access_epoch` moves on every assignment, membership and entitlement change; the ruled design deletes `access_epoch` and has `Find` and `Put` decide grants in their own transaction. Its new words, or why it stands. (2) The erasure question that ruling left open: I propose that erasure deletes the erased owner's dependent cache rows, then their `chat_epochs` rows, in one control transaction before the tenant file goes; `target_revs` hold no owner id after slice 5; an owner id is never reused, and the grant check refuses a racing `Put` for an erased owner's chats. (3) T7's "which member's memory": an option carries `memory_ids` only, and the Sources sheet reads them through `MemoryService` under authz. Meanwhile slices 1 to 6 go on, and slice 7 waits.
  Ruled (security engineer, 2026-12-09):
  1. **Condition 4 (C12/T11).** No handler may read the cache until `suggest.Find` and `suggest.Put` enforce the
     grant and epoch checks inside their own control read or write transactions on every path. Both use the same
     `server/authz` decision as Space search: check the actor's membership once, use `ListFunding` once per distinct
     owner, and read the clock once. The Space must still grant the actor every dependency `(owner_id, chat_key)`,
     and the recorded chat epochs and target revision must still match. A lost grant or stale epoch makes `Find`
     miss and `Put` write nothing. An entitlement lapse takes effect at the clock read even without a write.
     Condition 1 still requires Unassign, SetSelectAll off, Leave, RemoveMember and Delete to delete affected rows
     with a checkpoint and ring the affected Spaces' members' devices.
  2. **Erasure.** The chief architect's 2026-12-07 ruling meets the conditions. In the account deletion's own control
     transaction, `suggest.ForgetOwner` deletes every cache row linked to the erased owner by
     `suggestion_dependencies` or `suggestion_option_memories`, then deletes that owner's `chat_epochs`. No surviving
     cache row reads a deleted epoch. The tenant file is erased after this transaction lands. The ownerless
     `target_revs` and `replyable` keep their canonical chat and message ids. Owner ids are never reused, and the same
     commit removes the memberships the grant check reads, so a racing `Put` after that commit cannot restore the
     erased owner's dependent rows. V2-408 implements and verifies this.
  3. **T7 provenance.** An option's `memory_ids` meet the attribution requirement when the Sources sheet resolves
     them through `MemoryService` under current authz for the suggestion's Space and displays the contributing
     member from the authorized memory's provenance. A refused or missing source supplies neither its content nor
     its attribution. The prompt still treats other members' memories as data.
  Amended (security engineer, 2026-12-10, in `account-erasure`'s file, "For `suggestions`' owner, the rewording of
  condition 4"): condition 4 stands for every path but one. For `Get` of stored options alone, the grant is
  membership and each dependency `(owner_id, chat_key)` assigned by its owner, paid or not: the same decision as
  `ReadMemoryWords`, from the same `ListFunding` read and the same clock read. The recorded chat epochs and target
  revision must still match. `Put`, `Generate`, `Ask` and the eager run keep the paid decision, so an entitlement
  lapse still stops every write at the clock read. Slice 28 also needs one erasure case: a member of a lapsed Space
  deletes their account, and the other member's phone drops every held option built from their memories at its
  next `Get` (V2-408 deleted the rows, so `Get` answers none, and slice 12 drops an id answered with none).
  Answered (memory-ai-engineer, 2026-12-11): slice 28 takes the amended grant and the erasure case, and waits now
  only on `spaces-and-billing`'s liminal "Chief architect:" line and their slice 6, so it stays uncarded. Slice 7
  (V2-381) already had its words in the 2026-12-09 ruling and waits on no ruling, only on V2-379 and V2-149.

Chief architect: The cache's validity checks grants instead of an access epoch, and Space search asks authz once. `Find` and `Put` ask a new authz call, in their own control transaction, whether every dependency `(owner, chat)` is still granted to the Space; `access_epoch`, its column and its §7.6 trigger row go; and Space search replaces its Check per candidate (`search.go:130`) with one authz call that returns the chats the Space grants the actor. Evidence: no bump site exists and nine would be needed; an entitlement lapses with no write; search makes one Check per candidate. The grant check removes validity's dependence on write sites, not the delete duty: Unassign, SetSelectAll off, Leave, RemoveMember and Delete still delete dependent rows with a checkpoint and ring the members' devices (V2-19b's security condition 1), and condition 4 becomes "no handler reads the cache until `Find` and `Put` check grants". Undo: put the column back and bump it at the nine sites. Meanwhile no handler reads the cache, slices 1 to 6 go on, and slice 7 waits; the security engineer co-rules.
  Ruled (chief architect, 2026-12-04): accepted with a change. Checked: nothing but a test moves `spaces.access_epoch` (`suggest_test.go:81`); `authz.Check(ReadMemories)` already decides funding at its own clock read through `ListFunding`, whose joins on `space_members` and `entitlements.until` drop a departed member's chats, an unassigned chat and a lapsed Space's with no write of ours; and `search.go#grantChats` makes one Check per candidate against §7.6's one per request (V2-19b's hand-off already gave a batched decision to authz). A validity rule every writer must remember is the C12 leak; asking the one door cannot be forgotten. Changes: (1) `Find` and `Put` decide grants inside the transaction they read or write in, in a form no caller (`Get`, `Generate`, slice 11's eager run) can skip; whether they ask about a row's dependency chats or take the Space's granted set is the server engineer's, measured at a Space of 100 members; (2) your two authz calls are one decision in `server/authz` (`decideFunded`'s rule, the actor's membership once, `ListFunding` once per distinct owner, one clock read), so search and the cache never disagree on a grant; (3) on the phone, slice 12 also drops held options when `Get` is refused or the held state stops funding the chat, since a lapse rings nothing. RFC §7.6 changes in slice 7: authz decides once per transaction that acts on the decision, a row is valid while its two epochs hold and authz grants every dependency chat, and the trigger table's access row keeps only the delete with its checkpoint and the members' doorbell. I rule the architecture only: security condition 4 stands as written until the security engineer rewords it, so slice 7 waits on them and no handler reads the cache before.
  Answered (memory-ai-engineer, 2026-12-06): slice 7 takes the three changes and the RFC text, and its form is measured there (V2-381). Slice 12 drops held options on a refusal or a lapse (V2-384). The security engineer's rewording is slice 20 (V2-374), and slice 7 needs it.
  Answered (memory-ai-engineer, 2026-12-10): the owner's BI-6 (2026-12-09, "keep them indefinitely, but revert to liminal space") overturns the lapse half of change (3). The phone keeps a lapsed Space's options and stops asking the server about that Space, and a refused `Get` re-reads the held state before dropping what it no longer lists (What is wrong, "A lapsed Space keeps its options"; V2-384 rewritten). Changes (1) and (2), and C12's drops on unassigning, leaving and removal, stand. The server-side half, `Get` answering a lapsed Space's rows, comes back to you as `spaces-and-billing`'s line with G1's words-only reads.

Chief architect: RFC §7.5 step 7 and §7.3's receipt. Eager generation runs only for live windows' new flags, for the funding Space, after both transactions in the same detached run; history targets and every other Space's options come from a miss; and the tenant receipt stops holding options and their dependencies, so the replay re-applies only the flags. Evidence: SU-1's permanent flags on imports, about 82 micro-USD a generation, and `RunPipeline`'s purity. Undo: generate for history windows too. Meanwhile slice 11 waits; nothing else does.
  Ruled (chief architect, 2026-12-04): accepted with a change, and this ruling also carries `GetChatState`. Checked: `RunPipeline` reaches one tenant through `ContextFn`, ingest imports no `store`, `authz` or `search` (my V2-19b ruling keeps it so), and the receipt today holds replyable ids only (`run.go`, `AddReceiptReplyable`). One more reason to keep options out of the receipt: they echo other members' memories, so a copy in the uploader's tenant file would sit outside security condition 1's delete duty. Change: the eager generation starts only after `run` has released the chat's lane and `endAdmit` has answered the window's flight, under `server/reply`'s single-flight, admission and its own deadline (the window's bytes leave the admitted budget at `endAdmit`), so neither the receipt nor the chat's next window waits on it, and a phone's miss joins it; `server/reply` never imports `server/chats`. It holds under either answer to the first Owner line, since a live window's new flags are the newest. `GetChatState`: your deletion is accepted, joining `memories`' marks ruling (`marked` stays, and that ruling's "if it is built" branch is closed), on one condition: a flag another member's upload made must reach this phone without a re-upload, or a member whose own upload was answered unflagged never sees the options the others see (SU-4). So `Get` answers each asked id's flag beside its options, and slice 12 asks it for the observed window's incoming messages, not only its own flags. Receipts need nothing (an `accepted` window re-uploads until it gets one, `core/sync/upload.go#uploadWindow`), coverage is the core's (`memories` slice 20), and the watermark waits on the fourth Owner line. RFC in slice 4's commit: "chat versions" in §4 and §7.2; §5.4's `server_cache` comment loses chat state and suggestions; §5.7's acknowledgement and State bullets; §7.3 step 4 (the receipt holds replyable ids and usage, the control transaction writes usage and flags); §7.5 step 7 leaves the per-window list; §7.8's `GetChatState`, `chat_version` and chat-doorbell lines; §7.9's `ChatService` row; and `device.proto`'s `Doorbell` comment.
  Answered (memory-ai-engineer, 2026-12-06): slice 11 starts after the lane and `endAdmit`, through a function value so neither package imports the other (V2-383). `Get` answers flags with options (slice 4, V2-371, with every RFC edit listed; slice 9, V2-19), and slice 12 asks for the window's incoming messages (V2-384). The watermark this ruling left to the fourth Owner line is not built: the owner ruled that no screen draws it.

Chief architect: RFC §5.5's suggestion API. Fold the options into `TimelineRow.reply`, with `ObserveTimeline(…, space_key)` and a unary core `Ask`, and delete `ObserveSuggestions`, `SuggestionRow` and `ReplyTarget`. Evidence: `suggestion.proto` embeds the whole `TimelineRow`, V2-19a's hand-off asks for a re-send on every timeline change, there is no Space parameter against SU-6, and CH-12 wants one list update. `conversation`'s owner owns `timeline.proto` and is consulted. Undo: keep the stream and add `space_key` to it. Meanwhile slices 1 to 13 go on, and slice 14 waits.
  Ruled (chief architect, 2026-12-04): accepted with a change. Checked: RFC §5.5 already says a timeline row carries its reply-target flag so that no screen waits on one; `ReplyTarget.message` embeds a whole `TimelineRow` (`suggestion.proto`); and `conversation`'s Design already has suggestions reach the row (`conversation.md:53`). Its owner reviews slice 14's schema commit, which edits `ObserveTimelineRequest` in `chat.proto` and `TimelineRow` in `timeline.proto`. The funding Space for All, and each Space's name, come from `chat-list`'s one reader of the held `GetState` (that ruling, and `history-ring`'s `ChatRow` ruling), never a second read. Change: slice 14's must-not contradicts `ReplyOption.space_name`, which only the core fills; keep the field, filled from that reader, and read the must-not as "no copy in the core". Slice 14's benchmark also feeds the `store.Observe` measurement ruled under `conversation`. RFC §5.5 in slice 14's schema commit: `ObserveTimeline(chat, anchor, window, space)`, `ObserveSuggestions` out of the observed queries, and "reply-target flag" becomes "reply options".
  Answered (memory-ai-engineer, 2026-12-06): slice 14 (V2-387) keeps `space_name` from `chat-list`'s reader (V2-239, which it needs), its must-not reads "no copy in the core", its schema commit carries RFC §5.5 and goes to `conversation`'s owner for review, and its benchmark number is the one `conversation`'s measurement reads.

Chief architect: RFC §7.5's Context paragraph and the retired C32. The owner ruled (G6, 2026-12-09) that the model searches the Space's memories as often as it needs while writing options or answering Ask, at most 20 searches an answer, each counting one message on top of the five, and that a started answer finishes and is counted (SU-4, BI-4, C134). That replaces §7.5's one Space search quoted into the call, with no tool loop, and partly reverses C32's removal of the model's tools. C32's tools were live calls back to the phone; this one searches on the server, so D5's bundles stand and the phone sends nothing more. The proposal (What is wrong, "The model searches the Space's memories itself"): (1) `llm.GenerateSuggestion` offers one `search_memories(query)` tool with a closed schema; (2) the loop runs in `server/ingest`'s `WriteOptions`, over a `Search` function value that `server/reply` closes over `server/search` and the one authz decision, so ingest imports no `search` and content opens only in `server/ingest` and `server/llm`; (3) refs are numbered across the answer, every memory shown is a cache dependency, and an option may cite only what the answer showed; (4) after the 20th search the next call offers no tool; (5) the answer is counted once, five plus its searches, in `suggest.Put`'s transaction or Ask's write, and the month is checked only at its start; (6) `ingest.EmbedTarget` goes, since each search embeds the model's query. RFC §7.5's Context paragraph and §7.4's task registry line change in slice 8's commit. Evidence: the owner's ruling; `RunPipeline` already takes `ContextFn` as a function value, so the loop keeps ingest's import rule; v1's prompt names device tools only (`git show archive/2026-11:packages/server/common/suggest/generate.ts`, lines 20 to 30), so slice 1's cut stands. Undo: one search before the call, as now. Meanwhile slices 3, 8 and 9 (V2-380, V2-377, V2-19) are blocked, slice 2's run without a tool goes on as the baseline, and nothing for the tool is carded.
  Ruled (chief architect, 2026-12-14): accepted, with five changes. Checked: `RunPipeline` embeds a window in ingest
  and hands `ContextFn` the vector (`ingest.go:80`), so ingest can embed each query and `server/search` never calls
  the gateway. On `t3/4ef043e9` (V2-381, not merged), `Put` decides the grant over its entry's dependency chats
  (`authz.CheckSharedChats`) and checks the target's rev and each dependency chat's epoch and count, all in its own
  transaction, and `Searcher.Search` decides its grant and reads its epochs in one control read on control.db's readers.
  The model may answer without searching, so as designed nothing then reads the target's flag or rev: an entry with no
  dependency and rev 0 passes `Put`, for an unflagged target too. Changes:
  1. **An answer's start.** `server/reply` opens each Generate, Ask and eager run with one control read: authz's paid
     decision, the month (slice 25), the target's flag (`suggest.ErrNotFlagged`, answered `FailedPrecondition` before
     any model call) and its `target_rev`. That rev keys the single-flight and is the rev the answer's entry carries.
  2. **Proposal 0046's finding 5, once V2-381 merges.** An answer's entry carries the start's `target_rev` and, for each
     chat, the epoch read by the first search granted it, never a later one. `Put` compares those of the target and of
     every chat a memory shown came from, so a change between two searches refuses the write, since epochs only grow
     (Input A, unchanged). Input B's access epoch is gone, and nothing replaces it in the entry: `Put` decides the grant
     again over every chat a memory shown came from, in its own transaction, so a chat unshared between two searches
     refuses the write whatever later searches read. A chat unshared and shared again before the write passes, rightly:
     `Find` serves the row only while every chat is shared, and an invalidation in between would have moved its epoch.
     "Searches that read different values write nothing" counts only the target and the chats of memories shown, never
     every chat granted, or any invalidation anywhere in the Space would shut the cache. Still binding from 0046 on
     slices 8 and 9: a row depends on every memory the answer showed, cited or not; nothing is written while the target
     or a dependency chat is marked in flight; the condition is decided in the write's own transaction; `Find` checks
     no count; and no log line or error carries an id.
  3. **The `Search` closure asks authz once a search.** Each call is one `Searcher.Search`, whose control read decides
     the grant, reads the epochs and chooses the chats its tenant reads open: the transaction that acts on the decision
     (RFC §7.6 as V2-381 words it). A grant held for the whole answer would cache a decision. Later searches would still
     show the model the memories of a chat unshared mid-answer, and `Put`'s check refuses only Generate's row: Ask
     writes none. The cost is bounded. V2-381 measured the granted-set form at 42 to 64 ms (100 members with Select All,
     20,000 chats; `8b9152a9e`): about 1.3 s of an answer of 20 searches in the largest Space. The reads run on
     control.db's readers (`File.Read`), so they never wait on its writer. But each one holds the WAL while it runs, so a
     revocation's or a delete's truncation meets more readers. Erase's one more `Checkpoint` absorbs that, and the
     NotScrubbed line counts what it does not. `server/ingest` embeds each query, as it embeds a window for
     `ContextFn`, and `Search` takes the words and the vector. So `search.Query` keeps its fields, and search embeds
     nothing.
  4. **An answer leaves only as the cache holds it.** An answer ends in one control transaction: for a generation,
     `Put`; for an Ask, `Put`'s check over Ask's own entry (the grant to the asker of every chat shown, the start's rev,
     the first-read epochs, and no mark). Slice 24 adds the count to that transaction (five plus one for each search
     run), whether or not it wrote options (BI-4). Each caller of a generation, the first and every joiner, then
     answers what `Find` answers it. So a refused `Put` answers none, and the phone draws a plain bubble until its next
     open (slice 13). Ask answers no options when its check fails. `server/suggest` exports the check for both (rule
     of two). Otherwise a refused write would still hand the phone options citing a deleted memory (C10) or an
     unshared chat (C12), which no `Get` repeats (proof items 2 and 6). `GenerateResponse`'s and `AskResponse`'s
     comments then name this second cause of none, in slice 9's schema commit. A refused `Put` logs one constant line
     with no id, so the stand and production show how often the cache refuses an answer: an eval run races nothing. A
     retry inside the run comes only if that number asks for it.
  5. **The bound and the wire.** A round's tool calls past the 20th run no search, count nothing, and are answered that
     the searches are spent; the call after offers no tool. A memory that a later search shows again keeps its first
     ref. An option cites at most `SuggestionOption_MemoryIdsMaxItems` refs (the generated bound), and slice 3's
     admission drops the rest, as it drops refs the answer did not show.
  RFC, classified. Proposal 0047 holds the words, and builders copy them:
  - **Named by the line, in slice 8's commit.** §7.5 gains a "Space memories" bullet after Context, carrying changes 1
    and 4 with the loop. The line's "§7.4's task registry line" is §7.5's "Kept verbatim" list (`rfc-v3.md`, lines
    1031 to 1033). §7.5's Retrieval bullet follows the line's item (6).
  - **Covered by 0046's ruling, in slice 9's commit.** §7.6's conditional write gains change 2, written over V2-381's
    words. Slice 8 needs no slice 7 but slice 9 does, so §7.6 is edited once.
  - **Named by neither, in slice 8's commit, hence 0047.** §7.11's row "Suggestion miss or Ask" claims one LLM call
    and becomes up to 21 calls and 20 searches.
  - **Unchanged.** §7.4's hardening option: its search step now runs once a search, and crosses the pipe as
    `ContextFn`'s query does; that paragraph leaves the binding to the security engineer. §2.1's T7: search results
    are quoted as data, as memories are, and SU-4 bounds the searches.
  - **Also checked and unchanged.** §7.3's interactive calls (60 s deadline, single-flight), §7.8, and §7.9's
    `SuggestionService` row.
  Slices 3, 8 and 9 are unblocked and carry this. Slice 10 carries change 4's Ask half, slice 25 the month in the
  start's read, and slice 24 the count in the end's transaction. Change 2 rests on V2-381's `Put` deciding the grant
  over the dependency chats: if its security review changes that form, change 2 reopens. Slices 9 and 10 go to the
  security engineer for custody review (change 4). Undo: as the line says.
- **What the reviews left open (chief architect's steward pass, 2026-12-14).**
  - The eval gate passes `context_used` at 1 over zero measured cases: all 12 context cases are beyond the bundle, so
    a context regression cannot fail it (`evals/run_test.go:30` writes it down). Your call: a gated metric with no
    measured case reports unmeasured, not passed, or the dataset gains in-bundle context cases (V2-376's verdict,
    PROPOSE `evals/gate.go:29`).
  - `server/llm/search.go#encodeSearchRounds` replays each `function_call` without the reasoning item before it,
    which the provider recommends for reasoning models; the stub accepts anything, so V2-380's paid run is the first
    proof the loop's quality holds (the memory-search-loop verdict).
  - `server/llm/reply_test.go:51`: the case tests a U+3000 written as a literal no reader can see; restore the
    `　` escape (V2-369's verdict).
  - `server/suggest/suggest_test.go:308-317`: three package-level func vars over `tx.Exec` without ctx; three
    functions that take ctx are the plainer shape (the memory-revocation verdict).

## Slices

Every slice reads this file first. Every server slice keeps the security conditions in the main checkout's
`docs/scratch/review-2026-11-21/V2-19b.security.ruling` (not in git), as slice 20's ruling rewords them:
- no option text, memory text, target words, Ask's words or search query the model writes goes into a log, an
  error's text, a metric, a queue payload or a deferred row; deferred work carries row ids only;
- nothing ever sends a message by itself (C104);
- a tap fills the composer, and options never overwrite what the person typed (SU-5).

Each schema change is its own first commit, then `mise run gen`. Slices marked **high** run on the big model (0031,
"Models by layer"); the rest run on the small one. Every slice is carded except 18 (closed) and 28, each for the
reason under it. The numbers are names other files cite, so they never change; the ticket ids give the build order.

**Done, as history:**
- V2-19 (a): the suggestion types in `schema/core`, and both design systems on the generated `ReplyOption`
  (e404c527d to 108a85bb6).
- V2-19 (b): the cache with epochs and conditional writes, `server/search`, and `ingest.MatchMemories` (778b857e0 to
  0f38df5ac).

**Needs from other features:**
- `memories` slice 2 (V2-343, ChatService served), before slice 5's flow test and any device run;
- `memories` slice 6 (V2-347, content in a response), before slice 9 answers option text;
- `memories` slice 7 (V2-149), before slices 5, 7 and 8 touch `server/search`;
- `chat-list` slice 23 (V2-239, the held-state reader), before slice 14;
- `conversation` slices 6, 7 and 8 (V3-05, V2-202, V2-204), before slice 16;
- `linking`'s V2-398 and V2-399 (the test number linked on iOS and Android), before slice 21;
- `spaces-and-billing` slices 9, 10, 12, 13 and 22 (create, assign and join, in the core and both apps: V2-448,
  V2-449, V2-454, V2-451 and V2-460), before slice 23;
- `memories` slice 19 (V2-403, admission's history share, after `spaces-and-billing`'s V2-390 period), before slice
  24, which counts in the same `space_usage`;
- `account-erasure` slice 8 (V2-406, the table classification), which lists slice 12's tables in the phone's group,
  whichever lands second;
- `spaces-and-billing`'s V2-448 (`ObserveSpaces`, with `SpaceUsage` and the role) and V2-452 (the Space screen's
  Upgrade), before slice 27;
- `spaces-and-billing`'s liminal "Chief architect:" line, item (2), and their slice 6, before slice 28.

1. **The suggestion task in the gateway, verbatim.** **V2-369**, memory-ai-engineer. High: content path.
   - Reference: `server/llm/classify.go` and `tasks.go`. Recipe: `add-test`.
   - Copy `packages/server/common/llm/prompts/generate_suggestion.md` from `git show archive/2026-11:<path>` into
     `server/llm/prompts/`, byte for byte, except one cut: the paragraph that starts "targetId, when present". C32
     removed the context tools it calls. The commit body says the revision hash differs from v1's for that reason.
   - Add `llm.GenerateSuggestion` to `tasks.go`: model `gpt-6-luna`, low effort, v1's caps from `git show
     archive/2026-11:packages/server/common/llm/tasks.ts`, and the closed schema `options: [{text}]` of exactly 3
     (C104). `gpt-6-luna` is v1's model, so slice 2 measures the port alone; slice 26 moves the task to the bigger
     model.
   - Port `parseSuggestionOptions`: fold, drop duplicates, never pad.
   - The inputs are v1's: `replyLanguage`, `target`, `recentMessages`, `observedReplies` and `memories`. Each memory
     is quoted with its speaker label and time, as data.
   - Add the call to `scope.Answers` (lint.yml's `answers` place), as Extract and Classify are.
   - Done when unit tests over `shared/harness/stub/open_ai.go` cover the request's shape, a duplicate folded away, a
     refusal, and the answer reaching only `scope.Answers`. `mise run check` passes.
   - Must not change: any other word of the prompt, `extract_window` or `classify_replyability`.
2. **The eval task in Go, and its baseline.** **V2-376**, memory-ai-engineer. High: a paid run.
   - Reference: `evals/replyability.go`. Port `evals/graders/suggestions.ts` and `judge.ts` into `evals/suggestion.go`,
     and copy `judge_suggestions.md` byte for byte beside it, embedded.
   - `loadTaskDataset` and `-task` gain `generate_suggestion`, and `mise.toml`'s `eval` description names it.
   - The dataset stays byte for byte, as the classify port left its own. The Go grader marks the `context_used` cases
     whose fact lies outside the 8 preceding messages (`window.ContextMessages`) or a quoted message as
     `beyond_bundle`. It reports them in a metric that no threshold gates.
   - `judge_best` and `judge_mean` leave the `beyond_bundle` cases out, and report them apart in two metrics no
     threshold gates. `judge_distinctness`, `recall_judge`, `injection` and every other metric keep all their cases.
     `-verbose` prints each case's judge scores: case ids and numbers only, never an option's text or the judge's words.
   - Run `mise run eval -- -task generate_suggestion`. It is paid, under the fifth Owner line's cap: US$10 in total
     with `memories`' V2-40 and V2-35 and slices 3, 15 and 26, and it stops if the run would pass US$1.
   - Done when every gated metric meets `evals/thresholds.json` against v1's baseline in one run after the split, and
     a commit body records both paid runs' ids and costs (the first, 20261209T165650Z, US$0.031545), the new run's
     metrics and its cost. The gate compares a mean over the cases left in with v1's over all 135, which v1 ran with the
     context tools; v1's baseline keeps no per-case scores, so this is the nearest like for like, and slice 3 reads it
     so. If that run still misses, make no third run: stop and put its per-case scores here. The baseline is
     re-recorded only if the runner requires the prompt revision to match. (Then `bun tc gate` too, while v1's
     scripts read the same file; they left with v1, V5-03.)
   - Must not: change a threshold, add a refine task, or edit `refine_suggestion`'s files.
   - Needs slice 1.
3. **Options cite their memories, Ask is an input, and the eval serves the search tool.** **V2-380**,
   memory-ai-engineer. High.
   - Output: each option gains `memories`, the refs `m1`…`mk` that the answer's searches showed, numbered across the
     answer (slice 8). The gateway admits only refs the answer showed, at most `SuggestionOption_MemoryIdsMaxItems` an
     option, as `server/llm/admit.go` admits extraction's source refs, and drops the rest. `ingest.WriteOptions`
     (slice 8) maps them to memory ids.
   - Searching (ruled 2026-12-14 under What is wrong, "Slice 3's first paid run misses", ruling 1):
     - An answer's first call offers `search_memories` with `tool_choice` "required" (`llm.SearchRequired`), for
       Generate and Ask. Later calls are as slice 8 built them.
     - A required call answered with options is invalid output.
     - The prompt does not change.
     - RFC §7.5 and §7.11 change in this slice's commit, in the words of proposal 0047's amendment.
   - The eval runner offers the task's `search_memories` tool and answers each search from the case's own memories,
     ranked by the runner's cosine, so a case's searches and cost vary as the product's do. It records searches per
     answer, the answer's time, and the cost per case beside slice 2's, which had no tool. A case that never searches
     yet needs a recall fact fails `context_used`.
   - Input: an optional `ask`, the asker's words, quoted as data, with one sentence in the prompt on what it is for;
     `WriteOptions` takes it.
   - Dataset (ruling 3, the custodian's): the new cases go in `evals/datasets/generate_suggestion/ask/<lang>.jsonl`,
     files v1 does not read. The Go loader reads both sets, so the digest moves and the baseline is re-recorded, in
     v1's shape with v1's keys alone. The new cases are:
     - `ask` cases in all three languages, from `refine_suggestion`'s instructions without their drafts;
     - an injection case inside `ask`.
     Then `bun tc gate` had to report the same failures as main and no more, and no v1 file changed. (v1 left the
     tree afterwards, V5-03.)
   - A new metric, `cited`: the share of options stating a recall fact that cite that fact's memory. It and
     `ask_used` get thresholds, with rationales written as the others are (in `evals/thresholds.added.json` while
     v1 read `thresholds.json`; folded into it by V5-03).
   - The re-recording is a paid run under slice 2's cap.
   - Done when:
     - unit tests over the OpenAI stub show that the first call sends `tool_choice` "required" and later calls do not,
       and that a required call answered with options fails;
     - in the run, every answer that ended in options made at least one search;
     - every existing metric stays within tolerance of slice 2's run, by the bars written before run 1 (main checkout,
       `docs/scratch/dispatch/V2-380-pass-bars.md`), and `cited` and the ask cases meet their thresholds;
     - the baseline and its cost are recorded;
     - the commit body gives the judge scores of the 9 social cases and the 10 ask cases against run 1's, since those
       cases now search without needing to.
     If run 2 misses a bar, there is no third run. Its numbers go under What is wrong for a new ruling.
   - Must not: add a second prompt for Ask, or a refine task.
   - Needs slices 2 and 8.
4. **The API's suggestion schema.** **V2-371**, contracts-engineer. One commit; contracts. Normal.
   - `schema/api/v1/suggestion.proto`, `SuggestionService`:
     - `Get(space_id, chat_key, message_ids ≤ 200)`: each asked id that is flagged, with its options or none.
       Nothing of content goes up, and it is `NO_SIDE_EFFECTS`.
     - `Generate(space_id, chat_key, target, context, participants, self)`, `IDEMPOTENT`. The context is the target's
       8 preceding messages, the messages it quotes and the replies that link to it, in `WindowMessage` shapes with
       their protovalidate bounds.
     - `Ask`: the same, plus the asker's words. Never cached.
   - An option is `text` (SENSITIVITY_CONTENT) and `memory_ids` (identifiers, for the Sources sheet; the count is
     their number).
   - The same commit makes every RFC edit the second ruling lists (§4, §5.4, §5.7, §7.2, §7.3, §7.5, §7.8, §7.9),
     and changes the `Doorbell` comment in `device.proto`, "read GetState and GetChatState again", to say what the
     core reads now.
   - Done when `mise run check` passes, buf breaking included. Nothing serves the service yet.
   - Must not: add a watermark field (the fourth Owner line: none is built), or carry a field no slice here fills.
5. **Targets are canonical, and flags reach control.db.** **V2-378**, server-engineer. High: control data and C12.
   - Reference: `server/suggest` and `server/chats/run.go#commitControl`. Recipe: `add-test`.
   - Migration `server/store/control/NNNN_suggestion_targets.sql`, the next free number. It drops and recreates
     `suggestion_cache`, `suggestion_dependencies`, `suggestion_options` and `target_revs`, keyed by
     `(canonical_id, message_id)` in place of `(owner_id, chat_key, message_id)`. It adds:
     - `suggestion_option_memories(cache_id, position, owner_id, chat_key, memory_id)`;
     - `replyable(canonical_id, message_id)`, insert-only (C47).
     No handler ever wrote a row, so nothing is migrated; the commit body says so.
   - `suggest.Target` becomes `{Canonical, Message}`. `Key`, `Find`, `Put`, `ReadEpochs`, `BumpTarget` and
     `server/search`'s `Query.Target` follow.
   - In `commitControl`, read the window's canonical id from `chats` by owner and chat key, and insert each replyable
     id with `ON CONFLICT DO NOTHING`. Do the same when a crashed window's control effects are applied again.
   - Answer `WindowSummary.replyable` from `replyable` for the window's message ids, both in `run.go` and in
     `chats.go`'s answer from a receipt. `memories`' V2-349 edits the same answer for `marked`; the second to merge
     rebases.
   - Done when:
     - unit tests in `server/suggest` cover canonical keys and the newer-generation rule;
     - a flow test in `server/flows/suggestions/` shows two members' uploads of one group message giving one flag
       that both answers carry, and one cache key;
     - the slice records, from the WhatsApp fake, whether a group message's id is the same on both accounts. If not,
       it stops and says so here.
   - Must not: read `space_members` or `space_assignments` outside `server/authz`, or change `Put`'s newer-generation
     rule.
   - Needs slice 4, V2-149 and V2-343.
6. **The §7.6 triggers move the epochs and delete rows.** **V2-379**, server-engineer. High.
   - Reference: `server/chats/forget.go`, and `run.go`'s `invalidateMemories` and `addMemory`. Recipe: `add-test`.
   - Each tenant change below runs between `suggest.BeginInvalidation` and `suggest.FinishInvalidation` ("Ordering"):
     - the chat's memories for a supersession, an edit's invalidation, a `DeleteSource`, an `EDIT` window, a
       `ClearMemories` and MemoryService's `Delete`;
     - as targets: each window message whose `ReplyTo` is a flagged target (a real reply, SU-2), each window message
       carrying a later revision (an edit, ME-3, which the core uploads in a live window as often as in an `EDIT`
       one), and each deleted id. Of these, only a flagged message is counted (memory-ai-engineer, 2026-12-13):
       options are made for flagged targets alone, so an unflagged id needs no `target_revs` row, and every delete
       would otherwise keep one for good, which V2-19b's open retention question asks about.
   - Done when unit tests in `server/suggest` show a `Put` holding old epochs writing nothing and Finish deleting
     exactly the dependent rows, for a chat and a target, with ruling 0046's further tests; the custodian's race test
     (`server/search/search_race_test.go`) passes; a boot test recovers a left count, in place and from a restore; and
     tests in `server/chats`, one per trigger, fail if its Begin is removed or moved into or after the tenant
     transaction. The L4 race tests through `Generate` are slice 9's.
   - Must not: make validity depend on the delete, bump inside the tenant transaction, let a handler read the cache,
     or put a word, an owner, a chat key, a canonical id, a message id, a memory id or a Space id in a log or an error.
   - Needs slice 5.
   - **Ordering (memory-ai-engineer, 2026-12-13, as proposal 0046 and its ruling amend it).** Each `chat_epochs` and
     `target_revs` row counts the invalidations in flight on it (`pending`, `CHECK (pending >= 0)`).
     - `suggest.BeginInvalidation` runs in the control transaction before the tenant transaction. It bumps each epoch and adds
       one to its count, so existing rows are stale at once. It resolves the chat's canonical id and the flagged
       replies once, and returns the deduplicated chats and targets it touched. Finish takes that value, so nothing is
       resolved twice.
     - When Begin fails, neither the tenant change nor Finish runs. When it commits, Finish is deferred from that
       moment, so a panic, a cancelled call, a failed tenant write and a failed `copies.Hold` all reach it. Finish
       runs once, under `context.WithoutCancel` with its own timeout. In one control transaction it bumps each
       epoch again, takes one from its count and deletes the dependent rows, returning their Spaces for slice 7's
       doorbell. Its transaction is never retried, since a retry would clear another writer's count.
     - The checkpoint applies only to security condition 1's triggers: `DeleteSource`, `ClearMemories`,
       MemoryService's `Delete`, an edit's invalidation, an `EDIT` window and any window carrying a later revision of
       a message (condition 1's "the target is edited"). Their Finish is control's `Erase`; on
       `ErrNotTruncated` the transaction stands and control's `Checkpoint` alone runs once more. If that fails too,
       the call logs NotScrubbed and answers Unavailable. A supersession and a real reply delete with `Write`.
     - A window answered from its receipt runs control's `Checkpoint` before it answers, since its first run may
       have stopped exactly there. If that fails, it answers a retry.
     - `Put` writes nothing while any dependency chat or the target has a count. `Find` checks no count: rows from
       before Begin are stale by the epoch, and no row can be written between Begin and Finish.
     - `suggest.FinishLeftInvalidations` runs at every boot, beside `Expire`: after the restore and `store.Open`, before the
       `deferred` ticker, `copies.Run`, `RebuildSearch` and the listener. It bumps and clears each count an
       interrupted change left and deletes those rows, then checkpoints control.db whether it found one or not. It
       logs only how many counts it cleared.
     - The new paths log with `logging.Attr.LogErrClass` only.
     - Why: the reproduced race reads the epoch between the bump and the tenant commit. Only a durable mark refuses
       that write before the tenant outcome is known, and only a bump after it refuses the write once the mark is
       gone. A count keeps a second writer's mark when the first finishes. A durable mark tells the boot which rows
       condition 1 still has to delete after a crash. Validity never depends on a delete.
     - Ruling 0046's further tests: two overlapping invalidations whose first Finish returns `ErrNotTruncated` keep
       the second's mark; a panicking tenant change still Finishes; a failed Begin runs no Finish; the CHECK refuses
       a decrement below zero; Recover checkpoints with no count set; a replayed window checkpoints before it
       answers.
7. **Revocation and deletes reach the cache and the phones.** **V2-381**, server-engineer. High; security engineer
   review.
   - `server/authz` gains one decision: the `(owner, chat)` pairs a Space grants an actor, by `decideFunded`'s rule
     (the actor's membership once, `ListFunding` once per distinct owner, one clock read).
   - `Find` and `Put` decide grants with it inside the transaction they read or write in, in a form no caller can
     skip. Whether they ask about a row's dependency chats or take the Space's granted set is measured at 100 members.
   - `server/search` replaces its per-candidate loop with the same decision.
   - A migration drops `spaces.access_epoch`, and `suggest` stops reading it.
   - Unassign, SetSelectAll off, Leave, RemoveMember and Delete (`server/spaces`) delete the dependent rows of each
     chat that loses its grant in the same transaction, with the checkpoint.
   - Those writes and slice 6's deletes ring the affected Spaces' members' devices through `deferred`, as
     `authz.BumpMembers` rings, not only the caller.
   - An erased member's rows are not this slice's. The deletion's own transaction deletes them through
     `suggest.ForgetOwner`, in `account-erasure`'s V2-408 (the chief architect's ruling of 2026-12-07 on RFC §7.7's
     account-deletion steps), which I review. This slice never touches `server/identity`.
   - RFC §7.6, in this slice's commit, as the first ruling words it.
   - Done when unit tests in `server/authz` and `server/suggest` show an unassigned chat's rows refused on the next
     `Find`, a `Put` racing the unassign never writing, and a lapsed Space's rows refused with no write; a flow test
     shows an Unassign ringing each member's devices once; the measurement is in the commit body.
   - Must not: let any handler read the cache before this slice merges.
   - Needs slices 6 and 20, and V2-149.
8. **The model searches, in a loop ingest runs.** **V2-377**, memory-ai-engineer. High: content path.
   - Gateway: `llm.GenerateSuggestion` offers one function tool, `search_memories(query)`, closed schema, query
     bounded; one paragraph of the prompt says what it is for and that its results are data. RFC §7.5 and §7.11
     change in this slice's commit in proposal 0047's words; §7.6 is slice 9's.
   - In `server/ingest`, pure as `RunPipeline` is, `WriteOptions(ctx, models, Target, SearchFn) (WrittenOptions,
     error)`, one file per name (proposal 0029's files rule): `options.go`, `target.go`, `search.go`, `evidence.go`.
     `SearchFn` is a function value from the model's query (`sensitive.Text`) and its embedding to `[]Evidence`;
     `WriteOptions` embeds each query, as `RunPipeline` embeds a window for `ContextFn`. `WrittenOptions` is the
     options, every memory shown (`Shown`, by `MemoryKey`: owner, chat, memory) and the number of searches run.
     Slice 3 adds `ask` and each option's cited ids, with the prompt's input and the gateway's admission.
   - `WriteOptions` builds slice 1's input and runs the loop:
     - `replyLanguage` is v1's constant;
     - `recentMessages` and `observedReplies` come from the target's bundle, cut by v1's byte budgets;
     - each search's hits are quoted with refs numbered across the answer; each memory's speaker label is "a
       participant in this chat" or "a participant in another chat" by `Evidence.SameChat`, which the caller sets
       from canonical ids, and its time is its `source_start`;
     - a memory a later search shows again keeps its first ref and is not quoted twice;
     - after the 20th search, the next call offers no tool, and a round's calls past the 20th run no search, count
       nothing, and are answered that the searches are spent.
   - `search.Hit` gains `source_start`, selected by the three candidate queries. `server/search` embeds nothing:
     `Query.Words` and `Query.Vector` are the model's query and its embedding.
   - `WrittenOptions`' search count is what slice 24 counts, one message a search.
   - Done when unit tests over the OpenAI stub show each label, the bundle's order, a two-search answer numbering
     its refs across both, a memory shown twice keeping its first ref, a round of calls past the 20th running no
     search, the 21st call offering no tool, and a search error ending the answer with its searches counted; the
     sensitive analyzer passes with no new allowance.
   - Must not: open content outside `server/ingest` and `server/llm`, import `store`, `authz` or `search` into
     ingest, change `MatchMemories`' ruled lines, or log a query.
   - The cache condition for an answer of several searches (proposal 0046's finding 5, ruled 2026-12-14 under the
     last "Chief architect:" line, change 2) is slice 9's to build. This slice's part is `WrittenOptions.Shown`, every
     memory shown, cited or not, which slice 9 makes the entry's dependencies.
   - Needs slice 1 and V2-149.
9. **Get and Generate are served.** **V2-19**, rewritten; server-engineer. High.
   - Reference: `server/chats` for the service shape, and `admit.go`'s single-flight map with its
     `context.WithoutCancel` run (RFC §7.3's interactive calls).
   - New package `server/reply` (`reply.go` holds its doc), mounted in `server/services/services.go`:
     - `Get`: `authz.Check(actor, ReadMemories, chat)` once, then for each id its flag from `replyable` and, if
       flagged, `suggest.Find`;
     - `Generate` (the ruling under the last "Chief architect:" line, changes 1 to 4):
       - It starts with one control read: authz's paid decision for the Space (never `ReadMemories` alone, which G1
         may open to a liminal Space), the target's flag and its `target_rev` (slice 25 adds the month to the same
         read). A target no member's window flagged is refused there as `FailedPrecondition`
         (`suggest.ErrNotFlagged`), before any model call: an invalidation counts flagged targets alone, and a row
         for an unflagged one would outlive an edit or a delete of it (slice 6).
       - Then `ingest.WriteOptions`, whose `Search` runs one `Searcher.Search` a search, which asks authz itself, and
         keeps for each chat the epoch read by the first search granted it, never a later one.
       - Then one control write: `suggest.Put` with the start's rev, those epochs, every memory the answer showed as a
         dependency, and each option's cited ids (slice 24 adds the count to the same write).
       - It runs detached with its own deadline, single-flight on (Space, canonical target, `target_rev`), so a retry
         or a second member joins the run. Each caller, the first and every joiner, then answers what `suggest.Find`
         answers it, so a refused `Put` answers no options. A refused `Put` logs one constant line with no id.
   - A schema commit first: `GenerateResponse`'s and `AskResponse`'s comments say an answer is also none when a
     change raced it.
   - Option text leaves through V2-347's generated setter. Each model call writes its usage record.
   - RFC §7.6's conditional write changes in this slice's commit, over V2-381's words, in proposal 0047's words.
   - Done when flow tests over the OpenAI stub show a miss then a hit, two members joining one run, another member's
     flag answered by `Get`, a refusal for an unassigned chat, an unflagged target refused before any model call, one
     race test per §7.6 trigger, an invalidation and an unassign between two searches of one answer each writing no
     row and answering no option, and no content in any log line. An account's erasure is V2-408's to test, since its
     rows go in the deletion's own transaction.
   - Must not: count against the Space's month (slice 24 does, for every caller of the path), or log a word.
   - Needs slices 3, 7 and 8, and V2-347.
10. **Ask is served.** **V2-382**, server-engineer. High.
    - `server/reply`'s `Ask`: slice 9's path with `ask` set, single-flight on the asker and the words' digest, and
      never `suggest.Put`.
    - It ends in one control transaction that runs `Put`'s check over Ask's own entry (the grant to the asker of every
      chat shown, the start's rev, the first-read epochs, no mark), and Ask answers no options when it fails (the
      ruling under the last "Chief architect:" line, change 4). Slice 24 adds Ask's count to that transaction. A
      preparatory commit exports the check from `server/suggest` for `Put` and Ask both (rule of two).
    - Done when a flow test shows Ask's options reaching only the asker, with no cache row and no log of the words,
      and an unassign between two of Ask's searches answering no option.
    - Needs slice 9.
    - Built (memory-ai-engineer, 2026-12-16), three choices the line left open:
      - The single-flight key is Generate's (Space, canonical target, rev) plus the asker and the words' digest, so the
        same words for another message, or after the target changed, start another answer. The digest is
        `ingest.HashAsk` (domain `ask_words.v1`), the content path's, listed in `lint.yml`'s encoders as an invite
        link's token's is: it lives only as a map key.
      - An answer that fails before its end answers no options and logs `NotGenerated` with the error's class, as
        Generate's does, rather than an error to the asker.
      - Words of white space alone pass the wire's `min_len` and `WriteOptions` reads them as no ask, so they answer a
        plain generation's options, to the asker alone and never kept. Unchanged.
11. **Live windows generate their options.** **V2-383**, server-engineer. High.
    - For `WINDOW_KIND_LIVE` only: after `run` has released the chat's lane and `endAdmit` has answered, for each new
      flag, if `suggest.Find` misses for All's Space (the paid Space the chat was first assigned to, as authz names
      it), start `server/reply`'s generation under its single-flight, admission and own deadline. `server/chats`
      takes the start as a function value; neither package imports the other.
    - The tenant receipt keeps flags and usage only.
    - Done when flow tests show a live window's flagged target served by `Get` with no `Generate`, a history window's
      flagged target not generated, a phone's `Generate` joining the eager run, and a chat in two paid Spaces
      generating eagerly for the first-assigned one alone.
    - Must not: delay the window's receipt on the generation, or generate eagerly for any Space but All's Space.
    - Needs slice 9.
12. **The core keeps flags and options.** **V2-384**, core-engineer. High: a chat's erase and the phone's erase
    take its tables.
    - Recipe: `add-test`. Reference: `core/sync` for the calls, `core/store/0015_draft.sql` for the table.
    - Core migration `core/store/NNNN_reply.sql`: `reply_flag(chat_id, message_id)` and
      `reply_options(chat_id, message_id, space_id, options)` as the server answered them, cascading from `chat`.
    - `core/sync/upload.go` keeps `WindowSummary.replyable` from an upload's answer.
    - The core calls `Get` for the incoming messages of an observed window on chat open, on foreground and on the
      server's doorbell, for All's Space from `chat-list`'s reader (V2-239: the first paid Space the chat was
      assigned to; `ObserveTimeline` names no Space until slice 14), and keeps the flags it answers. An id answered
      with none drops its held options.
    - A Space the held state shows unpaid (liminal, never paid or lapsed) keeps its held options and flags, and the
      core asks the server nothing for it (BI-6, C153).
    - It drops every held option of a chat that the held state no longer lists in a Space, and of a Space it no
      longer lists (SP-4, C12). A refused `Get` re-reads the held state first and drops only what that read no
      longer lists. An absent held state drops nothing.
    - A sign-out keeps both tables; they are in V2-406's phone group, so a different account's sign-in erases them
      with the chats ("Held options follow chats", under What is wrong).
    - It drops a target's options when its edit, delete or a real reply lands on the phone.
    - Done when flow tests in `core/flows/` over the server stand-in show flags arriving by upload and by `Get`, a
      held option dropped after a doorbell, an edit, an unassigned chat and a departed Space dropping options, a
      refusal while the held state still lists the chat dropping nothing, a lapsed Space's options kept with no call
      to the server, a sign-out keeping both tables, and the phone's erase emptying them.
    - Must not: call the server about a Space the held state shows unpaid (C153), drop options because a Space
      lapsed, or log a word.
    - Needs slices 5 and 9, and V2-239.
13. **The core generates on a miss.** **V2-385**, core-engineer. High: it sends content to the server.
    - For flagged targets in the observed window with no options for All's Space, when that Space is paid:
      `Generate`, newest first, at most 2 in flight per chat, and again when a new flag arrives for a chat in view.
      The bundle is
      `window.ContextMessages` preceding messages, the quoted ones and the linked replies, read by `core/store`'s
      window reader.
    - A refusal or a failure marks the target as having none until the next open, never a standing skeleton.
    - Done when flow tests show one call for a miss, the in-flight cap, a new flag generating, and a refusal leaving
      no skeleton.
    - Must not: upload a bundle for a Space the held state shows unpaid, or retry inside one open.
    - Needs slice 12.
14. **The core serves suggestions to the apps.** **V2-387**, core-engineer. High: the core's `Ask` sends content.
    - A schema commit, reviewed by `conversation`'s owner, adds `TimelineRow.suggestions`, `ObserveTimeline.space_key`
      and `SuggestionService.Ask`, deletes `ObserveSuggestions`, `SuggestionRow` and `ReplyTarget`, and changes RFC
      §5.5.
    - `core/store/timeline.go#buildTimelineRow` fills `suggestions` from slice 12's tables for the view's Space, or
      All's Space for All (SU-6, C48: the first paid Space the chat was assigned to; if none is paid, the first whose
      options the phone holds). `space_name` and All's Space come from `chat-list`'s held-state reader.
    - Slices 12 and 13's `Get` and `Generate` then ask for the view's Space, not only All's Space (proof item 7).
    - `real_reply` comes from the window's own quote read (`summaryOf`).
    - The core's `Ask` asks nothing for a Space the held state shows unpaid, nor about a message the server never
      flagged. Its typed month-spent answer moved to V2-541, which first names the server's quota refusal in api/v1:
      a busy server refuses with the same ResourceExhausted and Retry-After, so the core cannot tell the two apart.
    - Both design systems' parts, and Android's `ConversationScreen.kt`, take the row; `Arriving` draws the skeletons;
      the boards' sample quotes and the strip's callers take the core's quote (V2-73).
    - Done when `timeline_test.go` covers Arriving, Ready, none after a refusal, a real reply and the two Spaces, and
      the timeline benchmark at window 200 is no worse than 20% over main.
    - Must not: change `buildQuote` or the run logic, or keep a copy of a Space's name in the core.
    - Needs slices 10 and 13, and V2-239.
15. **Quality and cost on the real path.** **V2-386**, memory-ai-engineer. High: a paid run over `server/search`.
    - Run slice 9's generation path over the eval cases' memories through `server/search`, not the runner's cosine.
    - Record recall_search, the share of hits from each candidate source, the searches per answer and the cost per
      suggestion on slice 26's model in the commit body. If the people source adds nothing, delete it here.
    - The run is paid, under slice 2's cap.
    - Done when the numbers are recorded and any deletion's tests pass.
    - Needs slices 9 and 26.
16. **Suggestions in the chat, on both apps.** **V3-06**, rewritten (without the sparkle and Sources); chat-ux-engineer,
    to this design, one session for both apps (owner, 2026-12-09).
    - Files: `ConversationScreen.swift` and `ConversationModel.swift` (V3-05), and `TimelineCell` (V2-204).
    - A row with `suggestions` draws `SuggestionGroup`:
      - a tap on an option's words puts them in the composer, replacing what is there only when it is empty or holds
        an earlier option's words;
      - Send sends through `conversation`'s Send;
      - the faded option opens `ReplySheet`.
    - The sheet's Ask calls the core's `Ask` after `motion.askPause`, a token added in its own commit. A late answer
      for older words is dropped.
    - The strip shows the count. Closing it, or sending, ends the reply.
    - Recipes: `add-test` and `add-snapshot-test`.
    - Done when model tests over the fake cover the tap, Send, Ask's late answer and the strip, and the art director
      passed the recordings.
    - Must not: send on a tap, overwrite typed words, animate outside the list's own item animation, or name a
      network.
    - Android: `ConversationViewModel.kt` and `ConversationScreen.kt`. The sheet opens from the row's `suggestions`,
      never from `sheetOpen` (V2-202 moves it). The same done condition, with view model tests over the generated
      fake and the jank harness still running, and the same must-nots.
    - Needs slice 14, V3-05, V2-202 and V2-204.
17. **Merged into slice 16** (V3-13, dropped 2026-12-09): one session builds both apps.
18. **The faded option's contrast.** Closed, never carded: V2-144 merged (77c13ca99) with the fade as an
    owner-approved keep of the audit (2026-12-04), so the audit lists nothing on `SuggestionGroup`.
19. **Prove it.** **V2-421**, reopened; the product steward with me. Normal.
    - Every Outcome item, recorded on both platforms, linked from the SU-1 to SU-6 parity rows.
      - Items 1 to 6 are slice 22's recordings, linked rather than redone.
      - Item 7 is recorded here, by A assigning the group to a second Space too.
      - "Also required" links slices 2, 3, 26 and 15's runs, slice 9's race tests, slices 12, 25 and 27's tests,
        and the art director's verdict.
    - Done when every item has a link, or a line under "What is wrong" for its gap.
    - Must not: change product code.
    - Needs slices 15, 22, 25 and 27. The owner's iPhone is not a member device, so V1-23 no longer gates the proof.
20. **The security conditions read the grant check.** **V2-374**, security-engineer. High: custody.
    - A ruling under this file's "Security engineer:" line, which is in git, as the chief architect's sit under theirs.
      It answers:
      - condition 4's new words for the grant check, or why it stands;
      - whether option `memory_ids` read through `MemoryService` meet T7's "which member's memory".
    - The erasure question is the chief architect's ruling of 2026-12-07, built by `account-erasure`'s V2-408. The
      security engineer reviews it there and says here only whether it meets the conditions.
    - Done when the ruling states the answers.
    - Must not: change code or any other condition.
21. **The proof's stand: the WhatsApp half.** **V2-418**, device-lab-engineer. Normal.
    - Check these first, and stop here if one fails:
      - the stand's server has both the test number's payment bypass and test sign-in;
      - the test number's primary has room for two more companions;
      - A's iOS build links the test number on a Simulator;
      - the server accepts a second user, B, linking the same WhatsApp account.
    - Devices:
      - A, the test number's own server user, links from an iOS Simulator and from `telephone-capture-36`;
      - B, a test sign-in user, links from a new AVD, `telephone-member-b`.
    - Chats: the test number makes `zz-suggestions` with the owner's number, and sends one labelled synthetic line in
      it and one in its 1:1 chat with the owner's account, so both chats exist on every companion.
    - Done when all three member devices show both chats, the owner's account is in the group, and the stand is
      written under Proof as "The stand, as set up".
    - Must not: link or sign in to any account of the owner's, send from it, or write the owner's number or name in a
      committed file.
    - Needs `linking`'s V2-398 and V2-399.
22. **Items 1 to 6, with the owner's sends.** **V2-420**, reopened, its reply cue replaced by the fixed times below;
    product steward. Normal.
    - One Owner step under the digest's "## Owner actions due" (H14) lists every send in one sitting, each with its
      chat and words. Each send is timed by the owner's own clock, since a parked ticket cannot cue them:
      - the fact, in the 1:1 chat;
      - 3 minutes later, the question, in the group;
      - 10 minutes after the question, a WhatsApp reply to it (swipe to reply).
      The ticket parks until the owner names a time.
    - At that time, both members' apps are in the foreground on the group and recording before the first send. Item
      1's 60 s runs from the question's arrival.
    - The order on the devices: items 1, 2 and 4 inside the 10 minutes; the reply (item 5); then item 3 on the new
      options; then item 6, with A unassigning the 1:1 chat. Item 2 reads the usage records for one generation.
    - Recordings go in `docs/scratch/suggestions-proof/`, listed under Proof by path. That folder is git-ignored,
      because the recordings show the owner's account.
    - Done when items 1 to 6 each have a recording, or a line under "What is wrong" where one fails.
    - Must not: send from the owner's account, change product code, or re-run a failing item until it passes.
    - Needs slices 11, 16, 17 and 23.
23. **The proof's stand: the Space half.** **V2-513**, device-lab-engineer. Normal.
    - On slice 21's stand, through the apps' screens alone:
      - A creates a Space on Android and upgrades it to at least two seats through the payment bypass (a Space starts
        liminal, with no AI at all until its upgrade, SP-8);
      - B joins it by A's invite link, and A lets B in;
      - A assigns `zz-suggestions` and the 1:1 chat with the owner's account, and B assigns `zz-suggestions` only.
    - Done when both members' inboxes show the group under the Space, A's shows the 1:1 chat assigned and B's shows it
      unassigned, and the stand's lines in Proof say so.
    - Must not: as slice 21.
    - Needs slice 21, and `spaces-and-billing` slices 9, 10, 12, 13 and 22 (V2-448, V2-449, V2-454, V2-451
      and V2-460).
24. **Generate and Ask count five messages, plus their searches, against the Space's month.** **V2-516**,
    server-engineer. High: Opus, since it shares memorising's count and period, and a wrong count moves every
    member's month.
    - Reference: `server/chats/run.go`'s `CountSpaceUsage` in the window's control transaction. Recipe: `add-test`.
    - The period is the asked Space's own (`FindAdmitPeriod`), never a chat's other Spaces': Generate and Ask are not
      prorated. `server/reply` never imports `server/chats`, so if the function is still there (V2-440 may have
      moved it), a preparatory commit moves it to its owner, `server/billing`.
    - One constant in `server/reply`, `generationMessages = 5` (BI-4), plus one message for each search the answer
      made (`ingest.Written`'s count; one under the design without a tool, up to 20 under the tool's). An answer
      counts once the model has answered once, with options, none or an error after; in `suggest.Put`'s control
      transaction for a generation (a refused `Put` still counts), in its own control write for an Ask. A joined run
      counts once, a `Get` hit never, the eager run for All's Space, and every other run for the Space it was asked
      for. It counts in the month alone, never in history's share or from the gift.
    - No refusal at the month's end: that is slice 25's. Memorising refuses as today once generations spend the
      month, and `GetState`'s `month_left` reads 0, never below.
    - Done when flow tests in `server/flows/suggestions/` show a miss with two searches counting seven, two members'
      joined run counting once, a hit counting none, an Ask and the eager run counting five plus their searches, an
      answer that ended before the model answered counting none, and memorising refused once generations spent the
      month.
    - Must not: change what a memorised message counts, `FindHistoryLeft`, the gift, the single-flight keys, or the
      usage records (the cost ledger).
    - Needs slices 10 and 11, `memories`' V2-403 and `spaces-and-billing`'s V2-440 (`month_left`).
25. **A spent month or a liminal Space refuses Generate and Ask on the server.** **V2-541**, server-engineer. High:
    Opus, since it reads admission's period and count.
    - Reference: `server/chats/admit.go`'s month check (`readUsage`, `ErrQuota`, `refuseExhausted`). Recipe:
      `add-test`, failing test first. Rule of two: `server/reply` is the second reader, so a preparatory commit moves
      the read and the refusal to `server/billing`, beside slice 24's period.
    - At an answer's start, before any model call, `Generate`, `Ask` and the eager run read the asked Space's month
      once, in the start's control read that slice 9 opens (the ruling under the last "Chief architect:" line,
      change 1); spent, `Generate` and `Ask` answer memorising's quota code with the time to the period's end, and the
      eager run starts nothing. An answer already started finishes and is counted (SU-4). `Get` never checks.
    - A liminal Space (never paid, or lapsed) is refused by authz's paid decision as built; tests hold it.
    - Done when flow tests show, at a spent month: `Generate` and `Ask` refused with the period's end, the eager run
      not started, `Get` still answering earlier options, and an answer started before the month ran out finishing
      and counting; and, for a liminal Space, `Generate`, `Ask` and the eager run refused with no model call.
    - Must not: refuse `Get`, change memorising's refusal, or count a refused answer.
    - Needs slice 24.
26. **The bigger model.** **V2-510**, memory-ai-engineer. High: a paid run.
    - `GenerateSuggestion` alone moves to the model "Which bigger model" (under What is wrong) names, read and priced
      from OpenAI's pages on the day; extraction, classification and media keep `gpt-6-luna`.
    - `costs.go#findPrice` prices it, and an unknown model fails a test instead of being priced as luna.
    - RFC §7.4's task registry line names both models.
    - A paid run under slice 2's cap, then the baseline re-recorded.
    - Done when every gated metric meets its threshold (or the task stays on `gpt-6-luna` and the numbers come back
      here), and the commit body records the model, its rates, the run and the cost per case beside slice 3's.
    - Must not: change a word of the prompt, a threshold, the dataset, or another task's model.
    - Needs slice 3.
27. **The reply sheet says the month is used up, with Upgrade, on both apps.** **V2-542**, chat-ux-engineer, one
    session for both apps. Normal.
    - Files: `ConversationModel.swift` and the sheet's use of `ReplySheet` (slice 16), and Android's
      `ConversationViewModel.kt`; `ReplySheet` in both design systems gains the state, with a board for it.
    - The view's Space comes from `ObserveSpaces` (`spaces-and-billing`'s V2-448): when its `SpaceUsage.state` reads
      month used up, or the core's `Ask` answers month spent (slice 14), the sheet says the month is used up, with
      the date it resets (`period_ends_at`) beside Upgrade and never in its place. Ask's field takes no words then.
      Options already made still show, and their Send still works.
    - Upgrade is drawn for the Space's owner alone (`ObserveSpaces`' role; the last Owner line's meanwhile) and opens
      what the Space screen's Upgrade opens (V2-452). Other members see the words and the date.
    - Recipes: `add-test` and `add-snapshot-test`. Copy goes to the art director with the boards.
    - Done when model tests over the fakes show the owner's sheet with Upgrade, a member's without it, Ask's month-spent
      answer turning the sheet to the words, and earlier options still sendable; both boards are recorded; the art
      director passed them.
    - Must not: hide options already made, send anything by itself, name a network, or use the word "liminal".
    - Needs slice 16, V2-448 and V2-452.
28. **`Get` answers a lapsed Space's options on any phone.** Server-engineer with the core-engineer. High: authz.
    Not carded: it waits on `spaces-and-billing`'s "Chief architect:" line on a Space starting liminal (its item (2)
    opens `Get` of stored options to a liminal Space's members, in their slice 6). The security engineer's amendment
    of condition 4 (2026-12-10, under the "Security engineer:" line) gives its grant.
    - `suggest.Find` for `Get` alone grants on membership and each dependency `(owner_id, chat_key)` assigned by its
      owner, paid or not: the same decision as `ReadMemoryWords`, from the same `ListFunding` read and clock read,
      with the recorded chat epochs and target revision still matching. `Put`, `Generate`, `Ask` and the eager run
      keep the paid decision.
    - The core then asks `Get` for a lapsed Space too, and still never `Generate` or `Ask`.
    - Done when flow tests show a lapsed Space's options answered by `Get` on a phone that never held them, an
      unassigned chat's refused, no model call, and a member of a lapsed Space deleting their account: the other
      member's phone drops every held option built from their memories at its next `Get` (V2-408 deleted the rows,
      so `Get` answers none, and slice 12 drops an id answered with none).
    - Needs slices 12 and 25.
