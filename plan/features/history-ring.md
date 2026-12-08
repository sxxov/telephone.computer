---
id: history-ring
kind: feature
owner: chat-ux-engineer
status: building
---
## Outcome

"When I open a chat, I can tell at a glance whether everything my phone has of it is on this phone. If it isn't, I tap
the ring and it tells me how far back I have and that my phone holds older messages. I switch the chat to load
everything and watch the date go further back until the ring closes, even if I leave the app or it dies on the way.
If the chat is in a Space, I'm told first that memorising it uses my Space's allowance. If I switch it back, it stops
asking." (HI-5, C155, the owner's Q3; CN-7's "missing history shown honestly".)

**Proof.** On the owner's iPhone build (V1-23) and on an Android device, each linked to the test number (D8), with
WhatsApp on the Android emulator as the primary phone, screen recordings of:
1. A chat whose phone holds older messages than the link sent. The ring is open, and the drawer reads "N messages on
   this phone, back to <date>. Your phone has older ones."
2. A chat the link sent whole. The ring is closed, and the drawer reads "N messages on this phone. Your phone has no
   older ones."
3. That first chat switched to full sync. The date moves back, and the ring closes when the phone says it has no
   more. The first message then matches the first message WhatsApp shows for that chat on the emulator.
4. The same run with the app killed twice, once by a swipe and once by `devicectl` or `adb shell am kill`. It resumes
   on the next open, and no message shows twice.
5. A chat switched back to the default halfway through. The log shows no new history request after the switch (the
   log holds no content), and the ring stays open.
6. A chat in a Space. The confirmation shows before the first request, and Cancel sends nothing.

Each recording comes with the measured pace: messages per answer, seconds per answer with WhatsApp open and with the
emulator locked, and the wall time per thousand messages. The art director must pass the recordings, and the links go
in the chat parity checklist's HI-5 and CN-7 rows.

## Design

How it works today, layer by layer.

**Core: the numbers** (`schema/core/v1/chat.proto`, `core/store/0013_history.sql`, `core/store/chat.go`).
- `ChatRow.history` is a `ChatHistory` with these fields:
  - `total`, `loaded` and `loading`, the three arms;
  - `total_estimated`;
  - `sync` (`DEFAULT` or `FULL`);
  - `credits`, an optional `HistoryCredits{messages}`.
- `loaded` is `chat.messages`, a column the triggers in 0013 keep: one per network message, however many parts it
  has, plus each pending send. The bar reads it in 98 µs/op (V2-07).
- `loading` is `history.pending`. `total_estimated` is `NOT history.complete`.
- `total` is always `loaded + loading` (`buildChatHistory`). No network's count reaches it.
- `credits.messages` is `loading`, set when the held `GetState` funds the chat (`store.Funded`).
- `ObserveChat` re-reads the bar on every commit through `store.Observe`. A per-chat commit filter was rejected until
  measured (the chief architect's ruling on `conversation`'s line). `conversation`'s V2-205 benchmarks re-reading an
  open chat during another chat's full sync, and that number decides it.

**Core: the Matrix side** (`core/bridge/history.go`, `core/bridge/bridge.go:313`).
- Each `BatchSend` marks its chat for refresh. Opening `ObserveChat` marks it too (`RefreshHistory`).
- `RunHistory` refreshes the marked rows. `refreshHistoryRow` asks the network's `History.Pending` for two things:
  - the buffered messages older than the chat's oldest (`ReadHistory.oldest`);
  - whether the phone keeps more.
- It writes `pending` and `complete`. `complete` is set once bridgev2's backfill task `IsDone` or the network says
  it has no more.
- `SetHistorySync` writes `history.sync`. A switch to `FULL` starts a worker per chat, `runFullSync`, which loops:
  - one `bridgev2.ManualBackfill` at a time;
  - each waits for its `DoneCallback` or for `History.Step`;
  - after a failure it backs off, doubling up to `Step`.
- The worker ends at the chat's start or when the chat leaves full sync. `RunHistory` resumes every `FULL` chat that
  is not complete when the core starts (`ListFullSyncs`).
- A manual backfill skips the queue's batch delay. The wakeup takes it at once (`backfillqueue.go:101-112`).

**Core: WhatsApp** (`core/networks/whatsapp/history.go`, `config/config.go`).
- `BackwardsOnDemand` is on. The queue is `Manual`, 100 per batch, 20 s apart, with no cap. The default sync
  therefore drains what the phone sent at pairing and never asks the phone for more.
- `countPending` is patch 0009, unsent (O-2):
  - `CountBetween` counts mautrix-whatsapp's buffer of the phone's history-sync messages;
  - `MoreOnPhone` reads `COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY`.
- In a full sync, each backfill whose buffer is empty sends one on-demand request for **50** messages before the
  oldest (`fetchMessagesFromPhone`, `backfill.go:856`).
- The phone's answer is bridged straight through `HandleRemoteBackfill` with its data (`portal.go:4340-4345`). It
  never enters the buffer, so it never counts as `loading`.
- mautrix-whatsapp holds back another request for the chat for an hour while one is out
  (`onDemandHistorySyncRequestTimeout`, `backfill.go:884`). So `Step` is an hour, plus the batch delay and the
  queue's empty backoff.
- Gone pairing-time chunks are asked for again: whatsmeow 0005 and mautrix-whatsapp 0008 (V2-119). Account-wide full
  history at pairing is patch 0007 plus whatsmeow 0002. That is linking's Owner line.
- An errored history-sync download pauses upstream's `historySyncLoop` for a minute (`backfill.go:83-91`). That is
  upstream v0.2611.0's code: no carried patch touches those lines.

**Server.**
- Nothing of the feature's own. The core reads whether a Space funds the chat from the `GetState` it holds.
- No remaining-quota count exists yet (V4-02).
- The memory import's manual pause exists (`server/spaces/history.go`, `PauseHistory`). HI-3's automatic pause at the
  gift plus 50% of the month is specified, not built: no server code names the gift or the history share. `memories`
  took admission and the importer (its slices 19 and 20), and `spaces-and-billing` the gift's number.

**Apps.**
- `HistoryRing` exists in both design systems (`ios/.../Conversation/HistoryRing.swift`,
  `android/designsystem/.../HistoryRing.kt`). It takes three `Int`s and draws three arms: faded `total`, filled
  `loaded`, dashed `loading` after it.
- Nothing calls the ring outside its own board. Neither conversation bar draws it.
- No drawer, confirmation or `SetHistorySync` call exists on either platform.

**Tests.**
- `core/networks/whatsapp/history_test.go#TestTheHistoryRingFollowsAFullSyncOfAChatToItsStart` is the replay. It still
  calls the bridge directly (slice 1 moves it).
- `core/flows/chats` has four history flows: the queue fetches older history, a full sync resumes after a restart, a
  chat with no history shows an exact total, and a full sync backs off.
- `core/store/chat_test.go#TestTheBarCountsTheChatsHistory`.

**Boundaries.**
- `conversation` gives me the ring's slot in its bar, left of search, on both platforms (its slices 6 and 7).
- `first-run` owns HI-1's import progress at link, wholly (its slices 2, 4, 6 and 8; `linking` has no slice for it).
  `linking` owns account-wide full history at pairing.
- `background-catch-up` owns any progress while the app is closed. Until then a full sync moves only while the core
  runs. It promises no full-sync progress from a 20 s refresh, only from its long Wake, until slice 9's numbers. Its
  ask that a connect wake the workers is my slice 15.
- `memories` places Study mode's row under Memories in chat info (`media-and-chat-info` draws chat info, its slices 16
  and 17). The row opens my drawer. V4-04 (d) is that row and nothing more: my slice 12.
- `spaces-and-billing` (V4-02) adds the Space's remaining allowance to `GetState`. The drawer only displays it.
  HI-3's automatic pause is `memories`' (Server).
- `chat-list` builds the one `core/store` reader of the held `GetState` that says which Spaces hold a chat (its slice
  23, V2-239). `ChatRow`'s Spaces come from it (slice 16), and `suggestions` reads them there too. `spaces-and-billing`
  answered that one chat may be in several Spaces (SP-2), and that the Space that pays is the one assigned first, the
  server's word.

## What is wrong

**What I would delete, redesign or stop doing.**
- **The ring reads full while the phone holds more.**
  - `total` is `loaded + loading`. Once WhatsApp's buffer drains, `loaded == total`, and the ring is a closed full
    circle for a chat whose phone still has years of history.
  - The replay expects exactly that: `Total: sent, Loaded: sent, TotalEstimated: true` after the queue, during the
    full sync, and after each answer (`history_test.go:557-582`).
  - Neither app reads `total_estimated` or `sync`, and the accessibility value reads "1,240 of 1,240 messages".
  - Three of the four board samples (`5000/1200/1800`, `5000/3600/0`, `5000/0/600`) are states the core can't emit
    for WhatsApp.
  - Redesign: the ring takes `ChatHistory` itself. While `total_estimated` is set it is **open**: the arms end short
    of a gap at the top, `share.ringOpenGap`, a token the art director sets. The gap closes through `ContentSwitch`'s
    spring when the total becomes exact.
  - While the chat is in full sync and still open, the gap is drawn dashed: "asking for more".
  - This deletes the boards' impossible samples and the `Int` parameters. Slice 3. How the ring reads is the
    owner's call (below).
- **Slice 3's open ring, as built (V2-227), has three doubts for the art director.**
  - At the bar's size the "asking" gap holds about one dash, and the filled arm's round caps eat into the 0.12 gap, so
    open and asking are hard to tell apart. `share.ringOpenGap` and the dash are the art director's to set.
  - The open-to-closed change is a cross-fade of two rings through `ContentSwitch`, not the gap sweeping shut.
  - Android's accessibility value is two plurals, not the one string the ticket names (a count of one reads "1 message");
    iOS builds the same words inline, since the package has no string resources.
- **"Exact" means only that the phone has no more.** WhatsApp's flag is the phone's. A replacement phone (CN-7)
  holds less than the chat ever had, so no copy may say "the whole chat" or "all messages". The drawer says what the
  phone holds: "Your phone has no older ones".
- **The dashed arm never moves in a WhatsApp full sync.** An on-demand answer is bridged as it lands and never
  counted (Design), so `loading` only shows pairing's buffer draining. A full sync's progress therefore has to show
  as something other than a fraction, and the person cares how far back they can scroll.
  - Redesign: `ChatHistory.oldest_at`, from the `min(sort_ts)` that `ReadHistory` already reads.
  - The drawer says "back to <date>" and moves while the sync runs.
  - Slice 4 adds it, slice 6 draws it.
- **The core prices history, which RFC §8.4 gives to the server.** `HistoryCredits.messages` is "one credit per
  message left to load" (V2-07's line, now ruled: see Chief architect below). It also reads 0 whenever the buffer is empty (proposal 0035), so it
  is both misplaced and useless.
  - Redesign: delete `HistoryCredits`. In its place:
    - `funded`, the held state's display, as `store.Funded` reads it today;
    - `confirm_full_sync`, which the core computes so that no app model holds the rule: funded and (estimated, or an
      exact count left above a Go constant).
  - The drawer composes the core's message count with the Space's remaining allowance from `GetState` (V4-02).
    Neither layer prices anything. `schema/core` is outside `buf breaking` (`buf.yaml`), so the delete is free.
  - Slice 4.
- **A full sync can't confirm what it doesn't know.** For WhatsApp every total is "at least N", so "a large chat
  confirms" has no number to test (0035).
  - A full sync onto the phone spends nothing itself. Memorising spends. `product.md` calls them "two separate
    imports", and HI-3 specifies the memory import's own pause at the gift plus 50%, though it isn't built yet.
  - 0035's option 1 also stops the phone import when the quota runs out. That couples the two imports, and keeps
    history off the phone that the person asked for. I keep them apart, and the confirmation is honest that the
    allowance is the limit. Owner line below.
- **Full syncs run side by side, unmeasured.** Each chat in full sync has its own worker and its own request out at
  the phone. bridgev2's queue serialises only the bridging (`backfillqueue.go:93-125`), so side by side does finish
  sooner. What several requests at once cost the phone, or risk with WhatsApp, is unmeasured.
  - Slice 9 measures two at once. Slice 11 serialises per login only if the numbers say so, and a waiting chat then
    shows its gap empty, not "asking".
- **A lost answer stalls a chat for an hour, silently.** `Step` follows upstream's one-hour hold
  (`backfill.go:884`), and the ring keeps saying "asking". HI-1 already holds the rule for the link screen: after a
  minute with no progress, say why and give the fix.
  - The phone's answer time is unmeasured, locked or open. So is whether a locked phone answers at all.
  - Slice 9 measures it. Slice 10 makes the drawer say "Waiting for your phone. Open WhatsApp on it." Whether to
    shorten upstream's hold waits on those numbers.
- **The pace is unmeasured, and the illustration's proof assumes it.** At 50 messages per answer, a 40,000-message
  chat is 800 round trips. At an unmeasured few seconds each, that is around an hour with the app open. iOS stops the
  core in the background until `background-catch-up` lands. I don't promise a 40k proof until slice 9 has numbers.
- **V2-28 is mostly not this feature, and its headline may already be fixed.**
  - Upstream v0.2611.0 already pauses `historySyncLoop` for a minute on an errored download (Design).
  - Slice 5 proves that with a flow test, or carries the patch if it fails.
  - Its other carried patches go to their features: pin time to `chat-list`; the mark-unread flag, the typed
    whatsmeow error and the history-sync parse with no side effects to `whatsapp-fidelity`; `RunOnce` per login and
    the repeatable `UserLogin` disconnect to `app-lifecycle`, which has taken them (`app-lifecycle.md`, "Two carried
    bridgev2 patches come here from V2-28").
  - V2-28 is rewritten as slice 5, and its Notes list where each went. `chat-list`'s slice 9 takes the pin time.
    `whatsapp-fidelity`'s file does not name its three yet, so they stay offered, with their pointers, in V2-28.
- **V2-148 is more than one session.** It holds four races, a carried patch, a replay move, a schema commit and
  comment cuts. I split it:
  - slice 1 is the races and the move (V2-148, rewritten);
  - slice 2 is the rest.
  - Its replay goes to `core/flows/history/`, with the four history flows from `core/flows/chats` beside it.
- **V2-155's ring line** (`HistoryRing.kt:29`, `Int`s where the core sends `Long`s) moves into slice 3, which takes
  `ChatHistory` on both platforms. V2-155 closed (334c2b855) without it, and `HistoryRing.kt` still takes three `Int`s.
- **V2-07's other follow-up was `search`'s.** `TestSearchRebuildResumesAfterAProcessKill/inside_a_step`'s flake is
  fixed there (ae2ff2a40).
- **A full sync sleeps out backoff it earned while disconnected** (`background-catch-up`'s ask).
  - `runFullSync` doubles its wait after each failed backfill, as each fails while the login is offline, up to `Step`
    (an hour).
  - After a Background, a worker can be asleep for most of an hour when the next Foreground or Wake connects, and the
    Wake's minutes pass with the chat still.
  - Redesign: a login's connect resets its chats' workers' failures and wakes them. Slice 15. `SendBridgeStatus`
    already sees the connect and wakes the outbox from it, so no lifecycle call is needed.
  - `background-catch-up`'s slice 7 (its full-sync proof) waits on it.
- **I keep three things,** each tested, and V2-07 measured them:
  - `total`, which a network that gives counts will fill;
  - the `history` table and its triggers, which are cheap and exact;
  - the per-chat workers' resume.

Owner: How does the ring read while a chat's total is unknown, as it always is for WhatsApp? (a) An open ring, whose gap closes only when the phone says it has no more; (b) a closed ring over the known total, as built, which reads full while the phone has more; (c) no fraction, a three-state glyph (all here, more on the phone, loading). Each is one component per platform to undo. Meanwhile (a).
  Ruled (owner, 2026-12-07): (b), a closed ring over the known total, but the core keeps discovering more in parallel before the import is done (owner: "attempt to discover more even before the import is done, in parallel, like buffer->consume"), so the known total grows ahead of the import instead of after it.

Owner: Proposal 0035, the confirmation before a full sync of a chat in a Space. (a) Mine: when the total is unknown, always confirm with "at least N messages, more on your phone" and the Space's remaining allowance, and never stop the phone import for credits, leaving memorising to HI-3's own pause (specified, not built); (b) 0035's option 1, which also stops the full sync when the quota is spent; (c) 0035's option 2, which confirms only known counts above a threshold. For an exact total, the threshold is 1,000 messages meanwhile. Each is one condition in the core's `confirm_full_sync` to undo. Meanwhile (a).
  Ruled (owner, 2026-12-07): (b), 0035's option 1: confirm unknown totals with "at least N messages, more on your phone" and the Space's allowance, and also stop the sync when the quota is spent. Not this file's (a). Slice 4's commit words RFC §6.4 to it, as the chief architect's line below allows.

Owner: Which account proves "load all of it" on a long chat? (a) Your own account at cutover (V5-01); (b) the test number's oldest chat, whatever its size, since C130 rules out seeding one by sending. If the test number has no chat older than pairing's window, proofs 1 and 3 to 5 also wait for (a). Meanwhile (b), and the 40k proof waits for (a).
  Ruled (owner, 2026-12-07): (a), the owner's own account at cutover (V5-01).

Owner: One chat can be in two Spaces (`spaces-and-billing`, SP-2), so which Space does the drawer's confirmation name? (a) Each, "Memorising this chat in Family and Work uses…", with the remaining allowance of the one the server says pays (the one assigned first); (b) only the one the server says pays; (c) none by name, "in your Spaces". Each is one string per platform to undo. Meanwhile (a), which slice 16 (V2-397) builds; until it lands the confirmation names no Space at all.
  Ruled (owner, 2026-12-07): (a), name each Space, with the paying one's allowance (V2-397 as built).

Chief architect: V2-07's line, answered by conforming to RFC §8.4 and not by an exception. Slice 4 deletes `HistoryCredits` and adds `ChatHistory.funded` and `confirm_full_sync`, with the threshold as a Go constant in `core/store`. The drawer shows the core's count beside `GetState`'s remaining allowance (V4-02). Object before slice 4 starts.
  Ruled (chief architect, 2026-12-04): accepted, no objection; slice 4 may start. It conforms to RFC §8.4's quota row: the core counts messages, the server states the allowance in `GetState`, and nothing on the phone prices. The constant's number is the owner's (0035's Owner line), and `funded` stays the server's word (`FundedChats`), never worked out on the phone from entitlements. RFC §6.4's "a confirmation states the credits it will use" changes in slice 4's commit to match the owner's ruling on 0035.
  Taken: slice 4 (V2-228) carries it. Until the owner rules on 0035, §6.4 is worded to the meanwhile (a): the confirmation states the core's count and the Space's remaining allowance, and nothing on the phone prices. §16's "History depth" is the owner's locked decision and slice 4 leaves it.

Chief architect: The drawer, the inbox and suggestions will each want the chat's funding Space by name ("In Family"), not a bool. I propose `ChatRow` carries the funding Space's key and name from the held state, ruled with V4-02. Until then slice 4's `funded` stands in.
  Ruled (chief architect, 2026-12-04): with `chat-list`'s Space line, accepted with a change. The Spaces come from the one `core/store` reader of the held state that `chat-list`'s ruling names, so this needs no V4-02: `GetState` already names each Space and the chats assigned to it. `ChatRow` carries a list of (key, name), unless the server forbids one chat in two Spaces, and `funded` stays beside it as the server's word. Which Space the drawer names when there are two is the owner's, and which one pays is the server's; neither is the phone's.
  Taken: slice 16 (V2-397), over `chat-list`'s held-state reader (V2-239). `spaces-and-billing` allows a chat in several Spaces, so `ChatRow` carries the list. The drawer's naming is the Owner line above, built to its meanwhile (a). Slice 4's `funded` stands beside the list.

## Slices

Every slice reads this file first. Every app slice has the art director judge its changed images (blocking). No slice
puts a count, limit or network name in Swift or Kotlin, and none logs a message's text or a chat's name.

Slice numbers stay put, as other features' files cite them; new slices are appended. Build order, as carded: 1, 2, 3,
4, 5, 15, 6, 7, 8, 14, 16. Slices 9 to 13 are not carded yet; each says what it waits on.

**Done, as history:**
- V2-07: feed the history ring (c27bb3baa).
- V2-119: re-request a pairing-time chunk whose download is gone (2655d775e).

1. **V2-148, first half: a full sync stops when switched off, restarts when switched on, and ends with its chat.**
   **V2-148**, rewritten. Mautrix engineer, Opus, `risk: high`: four races across bridgev2's queue and the workers.
   - Recipe: `add-test`. Each race gets a failing test first, through `core/chat`'s `ChatService`.
   - The races are V2-148's `history.go:235`, `:162`, `bridge.go:313` with `history.go:266`, and `history.go:193`
     findings, each fixed as the ticket says.
   - Move `TestTheHistoryRingFollowsAFullSyncOfAChatToItsStart` to `core/flows/history/`, driving `SetHistorySync`
     and `ObserveChat` through `ChatService` with `core/harness/phone`.
   - Move `chats_test.go`'s four history flows there too (`TheBackfillQueueFetches…`, `AFullSyncResumes…`,
     `AChatWithNoHistory…`, `AFullSyncBacksOff…`).
   - Done when: each race test failed before its fix and passes after, the replay and the four flows run from
     `core/flows/history`, and check and gate pass.
   - Must not change: `ChatHistory`'s fields, the `history` table, or the per-chat resume.
2. **V2-148, second half: the hold comes from upstream, and the comments say why.** **V2-226.** Mautrix engineer,
   `risk: high`: it carries an upstream patch. After slice 1.
   - Recipe: `add-test`. A carried patch follows V2-28's Notes: next number, PR text at its head, unsent (O-2).
   - `onDemandWait` goes. Carry a mautrix-whatsapp patch that exports `onDemandHistorySyncRequestTimeout`, and compute
     `Step` from it.
   - `deriveBackoff` calls `backoff.DeriveDoubling` with `failures+1`.
   - Cut the narrating comments on `startFullSync`, `runFullSync` and `deriveBackoff`, keeping the reasons.
   - Schema comment commit first, on its own: V2-148's `chat.proto:71`, `:89`, `:286` and `:288` findings.
   - Done when: the slice 1 flows pass unchanged, and check and gate pass.
   - Must not change: any behaviour, or `ChatHistory`'s fields.
3. **The ring tells an unknown total from a known one.** **V2-227.** Both design systems, chat-ux-engineer with the
   art director. `risk: normal`. Builds the first Owner line's meanwhile (a).
   - Recipe: `add-snapshot-test`.
   - First commit: add `share.ringOpenGap` to `schema/design/tokens.yaml` with a why comment (start at 0.12 of a
     turn; the art director sets it), then `mise run gen`.
   - `HistoryRing.swift` and `HistoryRing.kt` take one `ChatHistory` (the generated type from `CoreClient` and
     `computer.telephone.core.client`), not three `Int`s.
     - Keep its width: `UInt64` on iOS, `Long` on Android. This absorbs V2-155's `HistoryRing.kt:29` line.
   - The arms:
     - shares are of `total`;
     - while `total_estimated` is set, the arms fill `1 - ringOpenGap` of the turn, and the gap is empty;
     - with `sync == FULL` as well, the gap is drawn dashed in the dashed arm's colour.
   - The open-to-closed change animates through `ContentSwitch`'s spring, never an ad-hoc animation.
   - Accessibility value, one string per platform:
     - "%1$s messages on this phone, more on your phone" while estimated;
     - "%1$s messages on this phone, all your phone has" when exact.
   - Boards, each built from `ChatHistory` with `total == loaded + loading`:
     - no history;
     - pairing's buffer draining (estimated, loading > 0);
     - drained with more on the phone;
     - full sync asking;
     - complete.
   - Done when: both boards are recorded in light, dark and the largest text, the audits pass, and the art director
     passed them.
   - Must not change: the arm token `ringArm`, the standalone-icon sizing, or the core.
4. **The core says how far back the chat goes, and whether to confirm, and stops pricing it.** **V2-228.** Core
   engineer, `risk: normal`. After slice 2 (both edit `chat.proto`). Builds 0035's meanwhile (a).
   - Recipe: `add-test`.
   - Three commits, each passing check: an additive schema commit, then the store, then the schema's delete.
     In `ChatHistory`:
     - add `optional google.protobuf.Timestamp oldest_at`, the oldest message the network gave, unset for none;
     - add `bool funded = 7`, which says a Space the held state names memorises this chat;
     - add `bool confirm_full_sync = 8`;
     - last, once nothing sets it: remove `credits = 6`, reserve 6 and `"credits"`, and delete `HistoryCredits`.
       `schema/core` is outside `buf breaking`.
   - The store:
     - `core/store/queries.sql#ListChatBar` selects the oldest network message's `sort_ts`, as `ReadHistory` does;
     - `core/store/chat.go#buildChatHistory` fills `oldest_at` and `funded`;
     - it sets `confirm_full_sync` when funded and (`total_estimated` or `total - loaded` > `fullSyncConfirmAbove`), a
       constant of 1,000 in `core/store/chat.go` with its why: the owner's meanwhile in the 0035 line.
   - RFC §6.4's "a confirmation states the credits it will use" changes in the same commit (the chief architect's
     ruling): the core's count beside the Space's remaining allowance, and nothing on the phone prices. §16's "History
     depth" is the owner's locked decision and stays.
   - Fix what breaks:
     - `core/store/chat_test.go:255-266`, the three `Credits` expectations;
     - the replay's `checkDraws` expectations, which compare whole `ChatHistory` values. Compare the arms, `sync` and
       `total_estimated`, and check `oldest_at` on its own.
   - Done when:
     - `TestTheBarCountsTheChatsHistory` covers `oldest_at`, `funded` and each `confirm_full_sync` case;
     - the replay sees `oldest_at` move back after each answer;
     - `chat_bench_test.go`'s bar read is no worse than 20% over main.
   - Must not change: `total`, `loaded`, `loading` or `total_estimated`, or the triggers.
5. **V2-28, re-scoped: the history loop rests after a failed download.** **V2-28**, rewritten. Mautrix engineer,
   `risk: high`: it may carry an upstream patch. After slices 1 and 2, so its patch, if any, numbers after slice 2's.
   - Recipe: `add-test`.
   - In `core/flows/history/`, with `core/harness/phone`, run in `synctest`: a pairing chunk whose download answers
     500 (neither gone nor fine).
   - Assert that the phone harness sees one download a minute, not a spin, and that the chunk lands once the download
     succeeds.
   - If it passes on v0.2611.0, V2-28 closes with that test and no patch. If it fails, carry the fix as the next
     mautrix-whatsapp patch, with its PR text (O-2).
   - Done when: the test passes, and V2-28's Notes list where each other patch went (What is wrong).
   - Must not: carry any of V2-28's other patches in this slice.
6. **The history drawer, as a component.** **V2-230.** Both design systems, chat-ux-engineer with the art director,
   `risk: normal`. After slices 3 and 4. The confirmation names no Space until slice 16.
   - Recipe: `add-snapshot-test`.
   - `HistoryDrawer` goes in `ios/Packages/DesignSystem/Sources/DesignSystem/Conversation/` and
     `android/designsystem/src/main/kotlin/computer/telephone/design/system/`.
     - It takes `ChatHistory`, the Space's remaining allowance as an optional count (absent until V4-02), and
       `onSetSync`.
     - It is a system sheet on iOS (`.presentationDetents`) and a `ModalBottomSheet` on Android.
   - Content:
     - the ring, large;
     - "N messages on this phone, back to <date>", with the date from `oldest_at` by the platform's date formatter;
     - "Your phone has older ones" or "Your phone has no older ones";
     - one switch, "Load everything from your phone", bound to `sync`.
   - The confirmation shows when the switch turns on and `confirm_full_sync` is set:
     - "Memorising this chat in your Space uses one message of its allowance for each message";
     - "at least N" while estimated;
     - the remaining allowance when known;
     - Load, and Cancel.
   - Boards:
     - each slice 3 state, with and without `funded`;
     - the confirmation estimated, exact, and without an allowance.
   - Done when: recorded on both platforms, the audits pass, and the art director passed it. The product steward
     checks the copy against WhatsApp's own wording.
   - Must not: call the core, or decide whether to confirm. It reads `confirm_full_sync`.
7. **iOS: the ring in the bar and the drawer behind it.** **V2-231.** chat-ux-engineer with the art director,
   `risk: normal`. After conversation slice 6 (V3-05) and slice 6 here.
   - Recipes: `add-test` and `add-snapshot-test`.
   - In `ios/Packages/Features/Conversation/ConversationModel.swift`:
     - add `history` from `ObserveChat`, and `setSync(_:)`;
     - the confirmation shows before `SetHistorySync(FULL)` when `confirm_full_sync` is set, and Cancel sends
       nothing;
     - a failed call keeps the switch where it was and shows the error's line.
   - In `ConversationScreen.swift`:
     - the bar's glass button holds `HistoryRing`, left of search, and opens `HistoryDrawer`;
     - the drawer is exposed as one entry that takes a chat key, for Study mode (slice 12).
   - Done when:
     - model tests over `FakeCoreAPI` cover confirm, cancel and failure;
     - the screen's previews show the ring in each slice 3 state;
     - the art director passed them.
   - Must not: keep any history state outside the model.
8. **Android: the ring in the bar and the drawer behind it.** **V2-232.** Android engineer with the art director,
   `risk: normal`. After conversation slice 7 (V2-202) and slice 6 here.
   - Recipes: `add-test` and `add-snapshot-test`.
   - `android/feature/conversation/.../ConversationViewModel.kt` gains `history` and `setSync`, with slice 7's
     confirm, cancel and failure rules.
   - `ConversationScreen.kt`'s bar draws `HistoryRing` in a `FilledIconButton` before search, opening `HistoryDrawer`.
     The drawer is one entry that takes a chat key.
   - Done when: view-model tests over the generated fake cover confirm, cancel and failure; the screen previews are
     re-recorded in each slice 3 state; and the art director passed them.
   - Must not: touch `Timeline.kt`'s scroll effect, or keep history state outside the view model.
9. **Measure full syncs on the test number.** Mautrix engineer with the device-lab engineer, `risk: high`. After
   slice 7 and `linking`'s Simulator link (its slice 10). Not carded: `linking` slice 10 has no ticket yet. Carded
   when it does.
   - Set up: the Simulator linked to the test number, with WhatsApp primary on the emulator.
   - Full-sync its oldest chat four times:
     - with WhatsApp open;
     - with the emulator locked;
     - with the emulator offline for 5 minutes mid-run;
     - with two chats at once.
   - Record from the core's log, counts and times only:
     - messages per answer;
     - seconds from request to answer;
     - whether a locked or offline phone answers later or loses the request;
     - wall time per thousand messages;
     - what two at once does to each.
   - Done when the numbers are in this file's Design, and slices 10 and 11 are rewritten from them.
   - Must not: change code, send a message, or log content.
10. **A stalled full sync says why.** Core and both apps, `risk: normal`. After slice 9. Not carded: slice 9's numbers
    rewrite it.
    - Recipes: `add-test` and `add-snapshot-test`.
    - Schema commit:
      - `ChatHistory.waiting_since`, an optional `google.protobuf.Timestamp`;
      - `runFullSync` sets it when a request has been out longer than slice 9's threshold, a Go constant in
        `core/bridge/history.go` with its why, and clears it on the answer.
    - `HistoryDrawer` shows "Waiting for your phone. Open <network> on it to keep loading." The product steward
      writes the copy.
    - Done when:
      - a `core/flows/history` test with an unanswered request sees `waiting_since` set, then cleared on the answer;
      - the drawer boards have the state;
      - the art director passed them.
    - Must not: name a network in the core's state. The copy takes `ChatRow.network_name`.
11. **One full sync at a time per login, if slice 9 says so.** Mautrix engineer, Opus, `risk: high`: it reorders the
    workers slice 1 fixed. After slice 9. Not carded: slice 9's numbers decide whether it exists.
    - Recipe: `add-test`.
    - In `core/bridge/history.go`:
      - `startFullSync` queues the chat per login, and a login's worker runs its queue in the order the chats were
        switched;
      - a chat switched back to the default leaves the queue;
      - a waiting chat's ring shows its gap empty. Add a `queued` state only if slice 3's states cannot say it.
    - Done when: a `core/flows/history` test switches two chats of one login to full. The phone harness sees the
      second chat's first request only after the first chat completes, and both resume in order after a restart.
    - If slice 9 shows that two at once cost nothing, this slice is dropped, and the drop is recorded here.
    - Must not change: slice 1's cancellation and hand-over rules, or `Step`.
12. **Study mode opens the drawer.** With `memories` (V4-04 (d)) and `media-and-chat-info` (V4-08), once chat info
    exists. `risk: normal`. Not carded: chat info is `media-and-chat-info`'s slices 16 and 17, which have no tickets
    yet. Carded when they do; `memories`' owner then drops (d) from V4-04.
    - Recipes: `add-test` and `add-snapshot-test`.
    - Chat info's Memories section, on both platforms, gets one row, "Study mode", which calls the drawer's entry from
      slices 7 and 8 with the chat key. No new screen.
    - Done when: a model test on each platform shows the row opens the drawer for its chat, chat info's previews show
      the row, and the art director passed them.
    - Must not: copy the drawer or its confirmation rule.
13. **Prove it.** With the product steward and the device-lab engineer, `risk: normal`. After slices 1 to 12, 15 and
    16. Not carded: it waits on the uncarded slices, and the 40k proof on the third Owner line.
    - Make the Outcome's six recordings on both platforms, with slice 9's numbers.
    - The links go in the chat parity checklist's HI-5 and CN-7 rows, and the art director passes the recordings.
    - Done when the Outcome holds on both devices.
    - Must not: change code. A finding comes back to this file under What is wrong.
14. **Record a gone pairing-time chunk on the test number.** **V2-233.** Mautrix engineer, `risk: high`: a real
    account through the recorder and its scrubber. After V2-107 (devclient's recorder) and slice 1 (the replay's move).
    - Recipe: `record-a-replay-case`.
    - V2-119's review asked for the real phone's answer to a gone pairing-time chunk.
    - Done when the recording replaces the scripted 410 answer in the history replay, and passes.
    - Must not: change patches 0008 or 0005 unless the recording disagrees with them. A disagreement comes back here
      first.
15. **A login's connect wakes its chats' full syncs** (`background-catch-up`'s ask). **V2-229.** Mautrix engineer,
    `risk: normal`. After slice 2 (both edit `runFullSync`'s wait); builds after slice 5.
    - Recipe: `add-test`.
    - `SendBridgeStatus` already tells a connect and wakes the outbox from it. Wake the connected login's full-sync
      workers from the same place: the worker map gains a wake per chat, and a wake resets `failures` and refreshes at
      once. A worker mid-backfill is not interrupted.
    - Done when: a `core/flows/history` test in `synctest` takes an offline login's worker to a wait near `Step`,
      connects the login, and sees the next request within one `BackfillQueueErrorBackoff`; another login's connect
      wakes nothing of it.
    - Must not change: `Step`, the backoff's curve, slice 1's hand-over and cancellation rules, or the outbox's wake.
16. **`ChatRow` names the chat's Spaces.** **V2-397.** Core engineer, `risk: normal`. Needs V2-239 (`chat-list`'s
    held-state reader, its slice 23) and slice 6 (V2-230, the drawer it changes).
    - Recipes: `add-test` and `add-snapshot-test`.
    - `ChatRow` gains the Spaces that hold the chat, as (key, name), from that reader. It is a list, in `GetState`'s
      order: a chat may be in several Spaces (SP-2). `ChatHistory.funded` stays beside it as the server's word.
    - The drawer's confirmation names every Space, by the fourth Owner line's meanwhile (a), in both design systems;
      with none it keeps slice 6's "in your Space".
    - Done when: a `core/store` test reads a chat's Spaces from a held state with no Space, one, two and Select All,
      and with nothing held; the drawer's boards gain the confirmation naming one Space and two; and the art director
      passed them.
    - Must not: read `GetState` a second way, or decide which Space pays.
