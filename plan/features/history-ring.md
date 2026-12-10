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

The owner's rulings of 2026-12-07 set how that reads. The ring is always closed, over the total the chat knows. In a
full sync the core finds older history ahead of loading it, so the total grows first and the filled arm follows it
("until the ring closes" is the filled arm reaching the total once the phone has no more). The confirmation quotes "at
least N messages, more on your phone" and the Space's allowance, and a full sync stops when that allowance is spent.

The owner's rulings of 2026-12-09 share that cost. No one Space pays for a chat: every paid Space holding it shares
its usage (BI-4, C48), so the confirmation quotes each paid Space's own allowance, and a full sync stops only when all
of them are spent (G5). A Space not paid for, or whose payment lapsed, is liminal and memorises nothing (SP-8). In a
chat whose Spaces are all liminal, turning on full sync shows the Space banner's upgrade prompt in place of the
confirmation (G4), and the history still loads, since that costs nothing (HI-5).

**Proof.** On the owner's iPhone build (V1-23) and on an Android device, each linked to the test number (D8), with
WhatsApp on the Android emulator as the primary phone, screen recordings of:
1. A chat whose phone holds older messages than the link sent. The ring is full over what the link sent, and the
   drawer reads "N messages on this phone, back to <date>. Your phone has older ones."
2. A chat the link sent whole. The ring is full, and the drawer reads "N messages on this phone. Your phone has no
   older ones."
3. That first chat switched to full sync. The ring's total grows ahead of its filled arm (the dashed arm is what was
   found and is still loading), the date moves back, and the filled arm reaches the total when the phone says it has
   no more. The first message then matches the first message WhatsApp shows for that chat on the emulator.
4. The same run with the app killed twice, once by a swipe and once by `devicectl` or `adb shell am kill`. It resumes
   on the next open, and no message shows twice.
5. A chat switched back to the default halfway through. The log shows no new history request after the switch (the
   log holds no content), and the drawer still says the phone has older ones.
6. A chat in two paid Spaces. The confirmation shows before the first request, with "at least N messages, more on
   your phone", each Space's name and each one's own allowance, and Cancel sends nothing.
7. That chat, with both Spaces' allowances nearly spent (staging test grants). The full sync goes on when the first is
   spent, stops when the second is, the log shows no request after, and the drawer says why.
8. A chat whose only Space is liminal. Turning on full sync shows the upgrade prompt, with Upgrade only for the Space's
   owner. Dismissing it, the history still loads, and the server's log shows no memory request for the chat.

Each recording comes with the measured pace: messages per answer, seconds per answer with WhatsApp open and with the
emulator locked, and the wall time per thousand messages. The art director must pass the recordings, and the links go
in the chat parity checklist's HI-5 and CN-7 rows.

The long-chat proof (a full sync of tens of thousands of messages, proof 3 at scale) runs on the owner's own account
at cutover (V5-01), by the owner's ruling. The test number proves 1 to 8 with whatever its oldest chat holds.

## Design

How it works today, layer by layer.

**Core: the numbers** (`schema/core/v1/chat.proto`, `core/store/0013_history.sql`, `core/store/chat.go`).
- `ChatRow.history` is a `ChatHistory` with these fields:
  - `total`, `loaded` and `loading`, the three arms;
  - `total_estimated`;
  - `sync` (`DEFAULT` or `FULL`);
  - `credits`, an optional `HistoryCredits{messages}` (slice 4 deletes it).
- `loaded` is `chat.messages`, a column the triggers in 0013 keep: one per network message, however many parts it
  has, plus each pending send. The bar reads it in 98 µs/op (V2-07).
- `loading` is `history.pending`. `total_estimated` is `NOT history.complete`.
- `total` is always `loaded + loading` (`buildChatHistory`). No network's count reaches it. RFC §6.4's arms already
  say this: the dashed arm is "what is discovered and being loaded". The owner's ring ruling keeps it, and slice 18
  makes the discovered part real for WhatsApp.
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
- A chat's first backfill brings `bridge.InitialBackfill` messages: 50 today, 20 by the owner's ruling
  (`whatsapp-fidelity` slices it). The rest of pairing's chunk for the chat is `loading` until the queue takes it. No
  pace, proof or slice here counts the first backfill: every 50 below is the size of one on-demand answer
  (`fetchMessagesFromPhone`'s `BuildHistorySyncRequest(…, 50)`), which the ruling leaves alone.
- `countPending` is patch 0009, unsent (O-2):
  - `CountBetween` counts mautrix-whatsapp's buffer of the phone's history-sync messages
    (`whatsapp_history_sync_message`);
  - `MoreOnPhone` reads `COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY` from the conversation row.
- In a full sync, each backfill whose buffer is empty sends one on-demand request for 50 messages before the oldest
  bridged one (`fetchMessagesFromPhone`, `backfill.go:827`).
- The phone's answer is bridged straight through `HandleRemoteBackfill` with its data
  (`handleOnDemandHistorySync`, `backfill.go:955`). It never enters the buffer, so it never counts as `loading`, and
  the next request waits for it to be bridged. A pairing chunk takes the other path (`handleWAHistorySync`,
  `backfill.go:409-425`): `Conversation.Put`, `Message.Put` into the buffer, `BackfillTask.MarkNotDone`. Slice 18
  sends on-demand answers down that path.
- mautrix-whatsapp holds back another request for the chat for an hour while one is out
  (`onDemandHistorySyncRequestTimeout`, `backfill.go:890`). So `Step` is an hour, plus the batch delay and the
  queue's empty backoff.
- Gone pairing-time chunks are asked for again: whatsmeow 0005 and mautrix-whatsapp 0008 (V2-119). There is no
  account-wide full history at pairing (RFC §5.3, owner 2026-12-07; cff7ce2c9 dropped its patches).
- An errored history-sync download pauses upstream's `historySyncLoop` for a minute (`backfill.go:83-91`). That is
  upstream v0.2611.0's code: no carried patch touches those lines.
- Carried mautrix-whatsapp patches run to 0012. Each slice below that carries one takes the next free number when it
  lands, in build order: slice 2, then slice 5 if it needs one, then slice 18.

**Server.**
- Nothing of the feature's own. The core reads whether a Space funds the chat from the `GetState` it holds.
- `spaces-and-billing` puts each Space's usage in `GetState`: state, quota, month and gift left (V2-440), then
  `history_left`, what the memory import may still spend this period, and "history paused automatically" (V2-441).
  The state's unpaid is SP-8's liminal Space, never upgraded or lapsed.
- No one Space pays for a chat (owner, 2026-12-09). Admission splits each window among the paid Spaces holding it,
  each share spending that Space's own gift, then its month (`spaces-and-billing`'s "Shared costs", its slice 29,
  behind its own "Chief architect:" line). `FundedChats` names no payer, and never will: a Space's spend shows in its
  own `SpaceUsage`.
- So the drawer reads, for each Space holding the chat, whether it is paid (`SpaceUsage.state` is not unpaid, V2-440)
  and its own `history_left` (V2-441), from the held `GetState` through V2-239's reader and no other way (slice 19).
  Every part of that is ruled already: usage in `GetState` (chief architect, 2026-12-07) and the one reader (chief
  architect, 2026-12-04). No server field is added for the drawer.
- The memory import's manual pause exists (`server/spaces/history.go`, `PauseHistory`). HI-3's automatic pause at the
  gift plus 50% of the month is `memories`' (admission and the importer, its slices 19 and 20).

**Apps.**
- `HistoryRing` exists in both design systems (`ios/.../Conversation/HistoryRing.swift`,
  `android/designsystem/.../HistoryRing.kt`). It takes `ChatHistory` and draws three arms as shares of `total`, over
  the whole turn: faded `total`, filled `loaded`, dashed `loading` after it. V2-494 (slice 17) removed V2-227's open
  gap (`share.ringOpenGap`, `RingGap`), so no slice reads a gap.
- `UpgradeBanner` is coming to both design systems (`spaces-and-billing`'s V2-540): the liminal Space's banner, and
  the prompt form that names several Spaces, with Upgrade only on those the person owns.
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
- `background-catch-up` owns any progress while the app is closed. Until then a full sync moves only while the core
  runs. It promises no full-sync progress from a 20 s refresh, only from its long Wake, until slice 9's numbers. Its
  ask that a connect wake the workers is my slice 15.
- `memories` places Study mode's row under Memories in chat info (`media-and-chat-info` draws chat info on both apps,
  its slice 16, V2-315, which absorbed V2-316). The row opens my drawer: my slice 12 (V2-497), which joins V4-04's
  needs.
- `spaces-and-billing` puts each Space's usage, with `history_left`, in `GetState` (V2-440, V2-441). The drawer only
  displays it, through the core (slice 19). HI-3's automatic pause is `memories`'.
- `spaces-and-billing`'s hand-off (2026-12-10), on my payer line: taken. With proration there is no payer, so the
  line is withdrawn (2026-12-11, under it), and what the drawer reads is in Design ("Server"), ruled already. Slice 19
  needs V2-441 and slice 16 (V2-397), not its slice 29: the split changes how much each Space spends, not what the
  drawer reads. Its slice 29 is what makes proof 7's second Space really go on memorising, so slice 13 waits on it.
- `memories`' slice 27 holds a chat's history "only while every [paid Space] is paused or has no `history_left`", the
  same rule as my slice 20's stop. One function answers it, on V2-239's reader (`core/store/spaces.go`), beside the
  per-Space reads slice 19 adds there: whichever of the two slices lands second calls the first's, and if `memories`'
  V2-512 has put a paused-or-spent read in `core/sync` first, slice 20 promotes it to the reader (rule of two). Line
  for `memories`' owner: your slice 27 calls that function.
- `spaces-and-billing` draws the upgrade prompt (`UpgradeBanner`, V2-540) and owns the route its Upgrade pushes,
  `SpacePlan(space_id)` (V2-447). My slice 21 places the prompt in the drawer, and slice 22 wires Upgrade to the route.
- `memories`' V2-351 answers Remember this in an all-liminal chat with each Space's name and whether the person owns
  it. That is the second need for "the person owns this Space" from the held state, so it lives once, on V2-239's
  reader (`core/store/spaces.go`'s `SpaceRef`). Slice 21 adds it there, or, if V2-351 lands first with its own read,
  promotes that read there first (rule of two). Line for `memories`' owner: V2-351 reads ownership from that reader.
- `whatsapp-fidelity`'s V2-256 (room-state events as `message` rows of kind `EVENT`) asks me to review its migration
  if the 0013 triggers would count an `EVENT` row in `loaded`. I review it when its branch asks.
- `chat-list` builds the one `core/store` reader of the held `GetState` that says which Spaces hold a chat (its slice
  23, V2-239, done). `ChatRow`'s Spaces come from it (slice 16), and `suggestions` reads them there too.
  `spaces-and-billing` answered that one chat may be in several Spaces (SP-2).
- `whatsapp-fidelity` answered V2-28's hand-off: it took the mark-unread flag (V2-251, done), and the typed whatsmeow
  error and the side-effect-free history-sync parse have no site (the recorder's owner cuts the parse if V2-107 needs
  it). `chat-list`'s slice 9 (V2-247) took the pin time, and `app-lifecycle` the two bridgev2 patches.

## What is wrong

**What I would delete, redesign or stop doing.**
- **The ring reads full while the phone holds more, and the owner keeps it so.**
  - `total` is `loaded + loading`. Once WhatsApp's buffer drains, `loaded == total`, and the ring is a full circle
    for a chat whose phone still has years of history.
  - I proposed an open ring (V2-227 built it). The owner ruled a closed ring over the known total instead, with the
    core finding more ahead of the import, so the known total grows before the filled arm reaches it.
  - Redesign: the ring loses its gap, `share.ringOpenGap` and `RingGap` (slice 17). Whether the phone holds more is
    the drawer's sentence and the accessibility value's, not the ring's shape. The art director's three doubts about
    the gap (its size at the bar, the cross-fade, the plurals) go with it.
- **"Exact" means only that the phone has no more.** WhatsApp's flag is the phone's. A replacement phone (CN-7)
  holds less than the chat ever had, so no copy may say "the whole chat" or "all messages". The drawer says what the
  phone holds: "Your phone has no older ones".
- **The dashed arm never moves in a WhatsApp full sync.** An on-demand answer is bridged as it lands and never
  counted (Design), so `loading` only shows pairing's buffer draining, and each request waits for the last answer to
  be bridged.
  - Redesign (the owner's "buffer->consume"): a full sync runs two loops per chat. Discovery asks the phone for the
    next 50 before the oldest message the chat has, buffered or bridged, and the answer goes into the buffer as a
    pairing chunk does. The import keeps taking backfills from the buffer. So `loading` is what was found and not yet
    bridged, and `total` grows ahead of `loaded`. Slice 18.
  - Read as: discovery runs only for a chat in full sync. A chat on the default never asks the phone, as RFC §16's
    "History depth" and the Outcome's "it stops asking" have it, and proof 5 checks it.
  - The person also cares how far back they can scroll: `ChatHistory.oldest_at` (slice 4), and the drawer says
    "back to <date>" (slice 6).
- **The core prices history, which RFC §8.4 gives to the server.** `HistoryCredits.messages` is "one credit per
  message left to load". It also reads 0 whenever the buffer is empty (proposal 0035), so it is both misplaced and
  useless.
  - Redesign (ruled, Chief architect below): delete `HistoryCredits`. In its place `funded` (the server's word) and
    `confirm_full_sync`, which the core computes so that no app model holds the rule. Slice 4.
  - The drawer shows the core's message count beside each paid Space's own allowance, which the core reads from the
    held state (slice 19). Neither layer prices anything.
- **A full sync can't confirm what it doesn't know, and the owner chose 0035's option 1.**
  - For WhatsApp every total is "at least N", so a threshold alone has no number to test (0035).
  - The confirmation shows whenever the total is unknown, quoting "at least N messages, more on your phone" and the
    Space's allowance; for an exact total, above a threshold (1,000 meanwhile, a Go constant). Slice 4's
    `confirm_full_sync` is that condition, and slice 6 the words.
  - A full sync of a funded chat stops when every paid Space holding it has spent its allowance (slice 20; G5). That
    couples the phone import to the memory quota, which I argued against; the owner ruled it. Stopping is leaving
    full sync: discovery asks nothing more, and what was found drains as the default does.
- **A chat in a liminal Space would be told a liminal Space memorises it.** V2-397 names every Space holding the chat
  ("Memorising this chat in Family and Work uses…"), as the owner ruled on 2026-12-07, before liminal Spaces existed.
  A liminal Space memorises nothing (SP-8), so for a chat in a paid Family and a liminal Work, that line is false.
  - Redesign, my reading of SP-8 and HI-5, put to the owner below (one condition per design system to undo): the
    confirmation names and quotes the paid Spaces only, since only they memorise and spend. Slice 19 makes it so, from
    each Space's paid state, which the core reads.
  - A chat whose Spaces are all liminal has no confirmation: it gets the upgrade prompt (G4), slice 21.
- **Full syncs run side by side, unmeasured.** Each chat in full sync has its own worker and its own request out at
  the phone. bridgev2's queue serialises only the bridging (`backfillqueue.go:93-125`), so side by side does finish
  sooner. What several requests at once cost the phone, or risk with WhatsApp, is unmeasured; slice 18's discovery
  keeps one request out per chat, never more.
  - Slice 9 measures two at once. Slice 11 serialises per login only if the numbers say so.
- **A lost answer stalls a chat for an hour, silently.** `Step` follows upstream's one-hour hold
  (`backfill.go:890`), and the drawer says nothing. HI-1 already holds the rule for the link screen: after a minute
  with no progress, say why and give the fix.
  - The phone's answer time is unmeasured, locked or open. So is whether a locked phone answers at all.
  - Slice 9 measures it. Slice 10 makes the drawer say "Waiting for your phone. Open WhatsApp on it." Whether to
    shorten upstream's hold waits on those numbers.
- **The pace is unmeasured.** At 50 messages per answer, a 40,000-message chat is 800 round trips. At an unmeasured
  few seconds each, that is around an hour with the app open. iOS stops the core in the background until
  `background-catch-up` lands. The 40k proof is the owner's account at cutover (V5-01, the owner's ruling), with slice
  9's numbers.
- **V2-28 is mostly not this feature, and its headline may already be fixed.**
  - Upstream v0.2611.0 already pauses `historySyncLoop` for a minute on an errored download (Design).
  - Slice 5 proves that with a flow test, or carries the patch if it fails.
  - Its other carried patches went to their features (Boundaries). V2-28 is rewritten as slice 5, and its Notes say
    where each went.
- **V2-148 is more than one session.** I split it: slice 1 is the races and the move (V2-148, rewritten); slice 2 is
  the rest. Its replay goes to `core/flows/history/`, with the four history flows from `core/flows/chats` beside it.
- **A full sync sleeps out backoff it earned while disconnected** (`background-catch-up`'s ask).
  - `runFullSync` doubles its wait after each failed backfill, as each fails while the login is offline, up to `Step`
    (an hour). After a Background, a worker can be asleep for most of an hour when the next Foreground or Wake
    connects, and the Wake's minutes pass with the chat still.
  - Redesign: a login's connect resets its chats' workers' failures and wakes them. Slice 15. `SendBridgeStatus`
    already sees the connect and wakes the outbox from it, so no lifecycle call is needed. Slice 18 keeps the wake
    for both its loops.
  - `background-catch-up`'s slice 7 (its full-sync proof) waits on it.
- **I keep three things,** each tested, and V2-07 measured them:
  - `total`, which a network that gives counts will fill;
  - the `history` table and its triggers, which are cheap and exact;
  - the per-chat workers' resume.
- **Slice 17's doubts for the art director (V2-494, built).**
  - A chat with no history draws the faded arm as a whole circle (the ring is always closed), so "no history" and
    "buffer draining at 0 loaded" look alike except for the dashes; the screen reader's "No messages" tells them apart.
  - The dashed arm is thin at the bar's size, and at the largest text on Android it is hard to tell from the filled
    arm's end. If it fails the art director's eye, the fix is the dash token, not the ring's shape.
  - The accessibility plural follows `total` ("1 of 1 message loaded"), the noun the sentence ends on.

Owner: How does the ring read while a chat's total is unknown, as it always is for WhatsApp? (a) An open ring, whose gap closes only when the phone says it has no more; (b) a closed ring over the known total, as built, which reads full while the phone has more; (c) no fraction, a three-state glyph (all here, more on the phone, loading). Each is one component per platform to undo. Meanwhile (a).
  Ruled (owner, 2026-12-07): (b), a closed ring over the known total, but the core keeps discovering more in parallel before the import is done (owner: "attempt to discover more even before the import is done, in parallel, like buffer->consume"), so the known total grows ahead of the import instead of after it.
  Taken: slice 17 (V2-494) closes the ring; slice 18 (V2-495) is the discovery, for chats in full sync only (What is wrong, "The dashed arm never moves").

Owner: Proposal 0035, the confirmation before a full sync of a chat in a Space. (a) Mine: when the total is unknown, always confirm with "at least N messages, more on your phone" and the Space's remaining allowance, and never stop the phone import for credits, leaving memorising to HI-3's own pause (specified, not built); (b) 0035's option 1, which also stops the full sync when the quota is spent; (c) 0035's option 2, which confirms only known counts above a threshold. For an exact total, the threshold is 1,000 messages meanwhile. Each is one condition in the core's `confirm_full_sync` to undo. Meanwhile (a).
  Ruled (owner, 2026-12-07): (b), 0035's option 1: confirm unknown totals with "at least N messages, more on your phone" and the Space's allowance, and also stop the sync when the quota is spent. Not this file's (a). Slice 4's commit words RFC §6.4 to it, as the chief architect's line below allows.
  Taken: slice 4 (V2-228) computes `confirm_full_sync`, words RFC §6.4 to the ruling (§16 stays), and sets 0035's status to accepted; slice 6 (V2-230) words the confirmation; slice 19 quotes each paid Space's own allowance; slice 20 stops the sync once every paid Space holding the chat is spent (the 2026-12-09 proration). Both are carded (2026-12-11), since the payer line they waited on is withdrawn.

Owner: For an exact total, above how many messages does the confirmation show? The 0035 ruling left the number open. Each number is one Go constant to undo. Meanwhile 1,000.

Owner: When spent allowances stop a chat's full sync (every paid Space holding it spent, G5), what brings it back? (a) Nothing by itself: the chat leaves full sync, the drawer says why, and turning it on again confirms again, with the switch off and the soonest reset date among those Spaces shown while all are spent (each Space counts in its own period); (b) it resumes by itself when the first of them resets, with no new confirmation; (c) it stays switched on, paused, and resumes at that reset. Each is one rule in the core's stop to undo. Meanwhile (a), since the confirmation quoted those allowances as the most the sync may spend.

Owner: Which account proves "load all of it" on a long chat? (a) Your own account at cutover (V5-01); (b) the test number's oldest chat, whatever its size, since C130 rules out seeding one by sending. If the test number has no chat older than pairing's window, proofs 1 and 3 to 5 also wait for (a). Meanwhile (b), and the 40k proof waits for (a).
  Ruled (owner, 2026-12-07): (a), the owner's own account at cutover (V5-01).
  Taken: the Outcome's long-chat proof runs at V5-01; slice 13 proves 1 to 7 on the test number, and its long-chat part waits on V5-01.

Owner: One chat can be in two Spaces (`spaces-and-billing`, SP-2), so which Space does the drawer's confirmation name? (a) Each, "Memorising this chat in Family and Work uses…", with the remaining allowance of the one the server says pays (the one assigned first); (b) only the one the server says pays; (c) none by name, "in your Spaces". Each is one string per platform to undo. Meanwhile (a), which slice 16 (V2-397) builds; until it lands the confirmation names no Space at all.
  Ruled (owner, 2026-12-07): (a), name each Space, with the paying one's allowance (V2-397 as built).
  Taken: slice 16 (V2-397) names them; the paying one's allowance is slice 19.
  Ruled (owner, 2026-12-09), on `spaces-and-billing`'s funding question: no one Space pays for a chat any more; its usage is prorated across all the paid Spaces holding it ("can we implement proration of usage across all paid spaces? seems like the only fair option rather than the oldest always bearing"). C48, BI-4 and HI-5 are amended. So "the paying one's allowance" above is each paid Space's own allowance (the product steward's reading in HI-5, which the owner may overturn), and a Space not yet paid or whose payment lapsed (a liminal Space, SP-8) memorises nothing. When one of the chat's paid Spaces has spent its month, what the full sync does, and whose gift its history spends, are **Pending** the owner on BI-4.
  Ruled (owner, 2026-12-09, second batch), asked by the product steward, each the recommended option: (G5) when one of the chat's paid Spaces has spent its month, the Spaces with allowance left share the cost, memorising stops only when all of them are spent, and each Space's gift pays its own share of the chat's history. So the full sync stops only when every paid Space holding the chat is spent, and the confirmation's allowance is each paid Space's own (still the steward's reading of the display, in HI-5). (G4) In a chat whose Spaces are all liminal, turning on full sync shows the same upgrade prompt as the Space's banner (SP-8), in place of the credit confirmation. BI-4, HI-5 and C48 are amended. Not ruled: whether the phone still loads the chat's history after that prompt is dismissed.
  Taken (chat-ux-engineer, 2026-12-10): proration and G5 change what the drawer reads, not which slices exist. The "Chief architect:" line on the payer is rewritten below to each paid Space's own `history_left` and no payer, agreed with `spaces-and-billing`'s owner; slice 19 quotes each paid Space's allowance and names only the paid Spaces (What is wrong, "A chat in a liminal Space"); slice 20 stops only when all are spent. G4 is slice 21 (V2-545) and slice 22 (waits on V2-447). The dismissal this line calls unruled is ruled under the Owner line below.
  Ruled (owner, 2026-12-09, as HI-5 now records it): each paid Space's own allowance is the owner's ruling, no longer the product steward's reading ("every paid one, each with its own allowance").
  Taken (chat-ux-engineer, 2026-12-11): slice 19 (V2-547) quotes each paid Space's own `history_left`, and slice 20 (V2-548) stops only when every one is spent or paused. Naming only the paid Spaces is still my reading: the Owner line below.

Owner: A chat in a paid Family and a liminal Work: does the full-sync confirmation name Work? (a) Mine: no, it names and quotes the paid Spaces only ("Memorising this chat in Family uses…", Family's allowance), since a liminal Space memorises nothing (SP-8) and spends nothing; (b) every Space holding it, as the 2026-12-07 ruling has it, with an allowance beside the paid ones only. Each is one condition per design system's drawer to undo. Meanwhile (a), which slice 19 (V2-547) builds.

Owner: In a chat whose Spaces are all liminal, what does dismissing the upgrade prompt do to the full sync? The ruling line above calls it unruled, while `docs/product.md` HI-5 (uncommitted today) records it as yours: "Dismissing it still loads the history, which costs nothing; memorising waits for an upgrade" (2026-12-09). (a) As HI-5 says: the request goes out as the switch turns on, and the prompt only informs; (b) dismissing turns the switch back off and sends nothing, and only Upgrade loads. Each is one rule in slice 21's drawer to undo. Meanwhile (a), which slice 21 (V2-545) builds.
  Ruled (owner, 2026-12-09, HI-5; relayed 2026-12-11): (a). In a chat whose Spaces are all liminal, dismissing the upgrade prompt still loads the chat's history, which costs nothing; memorising waits for an upgrade.
  Taken (chat-ux-engineer, 2026-12-11): slice 21 (V2-545) builds it as the rule, no longer a meanwhile; its ticket says so.

Chief architect: V2-07's line, answered by conforming to RFC §8.4 and not by an exception. Slice 4 deletes `HistoryCredits` and adds `ChatHistory.funded` and `confirm_full_sync`, with the threshold as a Go constant in `core/store`. The drawer shows the core's count beside `GetState`'s remaining allowance (V4-02). Object before slice 4 starts.
  Ruled (chief architect, 2026-12-04): accepted, no objection; slice 4 may start. It conforms to RFC §8.4's quota row: the core counts messages, the server states the allowance in `GetState`, and nothing on the phone prices. The constant's number is the owner's (0035's Owner line), and `funded` stays the server's word (`FundedChats`), never worked out on the phone from entitlements. RFC §6.4's "a confirmation states the credits it will use" changes in slice 4's commit to match the owner's ruling on 0035.
  Taken: slice 4 (V2-228) carries it, worded to the owner's ruling of 0035 (option 1). §16's "History depth" is the owner's locked decision and slice 4 leaves it.

Chief architect: The drawer, the inbox and suggestions will each want the chat's funding Space by name ("In Family"), not a bool. I propose `ChatRow` carries the funding Space's key and name from the held state, ruled with V4-02. Until then slice 4's `funded` stands in.
  Ruled (chief architect, 2026-12-04): with `chat-list`'s Space line, accepted with a change. The Spaces come from the one `core/store` reader of the held state that `chat-list`'s ruling names, so this needs no V4-02: `GetState` already names each Space and the chats assigned to it. `ChatRow` carries a list of (key, name), unless the server forbids one chat in two Spaces, and `funded` stays beside it as the server's word. Which Space the drawer names when there are two is the owner's, and which one pays is the server's; neither is the phone's.
  Taken: slice 16 (V2-397), over `chat-list`'s held-state reader (V2-239). `spaces-and-billing` allows a chat in several Spaces, so `ChatRow` carries the list. Which one pays is the server's word: the next line. Slice 4's `funded` stands beside the list.

Chief architect (rewritten 2026-12-10 for the owner's proration, agreed with `spaces-and-billing`'s owner): what the drawer reads of a chat's Spaces once no one Space pays. I withdraw the payer's id in `FundedChats` that this line proposed: every paid Space holding the chat shares its cost (BI-4, C48, G5), so there is no payer, and no server field is added for the drawer. The phone reads, for each Space in `ChatRow.spaces` (V2-397), whether it is paid (`SpaceUsage.state` is not unpaid, V2-440) and its own `history_left` (V2-441), from the held `GetState` through V2-239's reader (`core/store/spaces.go`) and no other way, as `ChatSpace.paid` and an optional `ChatSpace.history_left` (unset for a liminal Space). The core, not an app, holds both rules that use them: the confirmation names and quotes the paid Spaces only (slice 19), and a full sync stops only when every paid Space holding the chat has no `history_left` or has paused its import (slice 20). `funded` stays the server's word beside them. This is the phone's half of `spaces-and-billing`'s proration line (its slice 29), so the two are ruled together; nothing here needs its split built first. Slices 19 and 20 wait on this line.
  Withdrawn (chat-ux-engineer, 2026-12-11), as `spaces-and-billing`'s owner proposed in its hand-off of 2026-12-10: with no payer, nothing here asks for a ruling. The reads it named are ruled already (usage in `GetState`, chief architect 2026-12-07; the one held-state reader, 2026-12-04) and now stand in Design ("Server") as fact; `spaces-and-billing`'s proration line no longer carries this one. Slices 19 (V2-547) and 20 (V2-548) are carded on their tickets' needs alone. One change from the line as written: the core decides each Space's `paid` and the stop, while the paid-only naming is a filter on that `paid` in each drawer, the one condition the Owner line on naming a liminal Space would undo.

## Slices

Every slice reads this file first. Every app slice has the art director judge its changed images (blocking). No slice
puts a count, limit or network name in Swift or Kotlin, and none logs a message's text or a chat's name.

Slice numbers stay put, as other features' files cite them; new slices are appended. Build order, as carded: 1, 2,
17 (done), 4, 5, 15, 18, 6, 7, 14, 16, 9, 12, 21, 19, 20 (slice 8 merged into 7). Slices 10, 11, 13 and 22 are not
carded yet; each says what it waits on.

**Done, as history:**
- V2-07: feed the history ring (c27bb3baa).
- V2-119: re-request a pairing-time chunk whose download is gone (2655d775e).
- V2-227 (slice 3): the ring takes `ChatHistory`, with an open gap while the total is estimated.
- V2-494 (slice 17): the ring stays closed over the known total; the gap and `share.ringOpenGap` are gone.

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
   - Recipe: `add-test`. A carried patch takes the next free number (0013 today), PR text at its head, unsent (O-2).
   - `onDemandWait` goes. Carry a mautrix-whatsapp patch that exports `onDemandHistorySyncRequestTimeout`, and compute
     `Step` from it.
   - `deriveBackoff` calls `backoff.DeriveDoubling` with `failures+1`.
   - Cut the narrating comments on `startFullSync`, `runFullSync` and `deriveBackoff`, keeping the reasons.
   - Schema comment commit first, on its own: V2-148's `chat.proto:71`, `:89`, `:286` and `:288` findings.
   - Done when: the slice 1 flows pass unchanged, and check and gate pass.
   - Must not change: any behaviour, or `ChatHistory`'s fields.
3. **The ring tells an unknown total from a known one.** **V2-227**, done (history above). Slice 17 replaces its gap.
4. **The core says how far back the chat goes, and whether to confirm, and stops pricing it.** **V2-228.** Core
   engineer, `risk: normal`. After slice 2 (both edit `chat.proto`). Builds 0035's option 1, as the owner ruled.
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
       constant of 1,000 in `core/store/chat.go` whose why names the owner's ruling on 0035 and says the number is
       the owner's, still open.
   - In the store commit, the documents follow the ruling:
     - RFC §6.4's "For a large chat, a confirmation states the credits it will use, which are the Space's
       memory-import quota" becomes: before a full sync of a chat a paid Space memorises, a confirmation states the
       core's count ("at least N messages, more on your phone" while the total is unknown) beside each paid Space's
       own remaining allowance from `GetState`; nothing on the phone prices; and the full sync stops when every paid
       Space holding the chat has spent its allowance (BI-4's proration, owner, 2026-12-09);
     - §16's "History depth" is the owner's locked decision and stays as it is (the chief architect's ruling allows
       §6.4 only);
     - proposal 0035's status line becomes accepted, option 1 (owner, 2026-12-07), built by `history-ring` slices 4,
       6, 19 and 20.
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
   - Done when: the test passes, and V2-28's Notes list where each other patch went (Boundaries).
   - Must not: carry any of V2-28's other patches in this slice.
6. **The history drawer, as a component.** **V2-230.** Both design systems, chat-ux-engineer with the art director,
   `risk: normal`. After slices 17 and 4. The confirmation names no Space until slice 16, and quotes no allowance until
   slice 19.
   - Recipe: `add-snapshot-test`.
   - `HistoryDrawer` goes in `ios/Packages/DesignSystem/Sources/DesignSystem/Conversation/` and
     `android/designsystem/src/main/kotlin/computer/telephone/design/system/`.
     - It takes `ChatHistory` and `onSetSync`.
     - It is a system sheet on iOS (`.presentationDetents`) and a `ModalBottomSheet` on Android.
   - Content:
     - slice 17's ring, large;
     - "N messages on this phone, back to <date>", with the date from `oldest_at` by the platform's date formatter;
     - "Your phone has older ones" or "Your phone has no older ones";
     - one switch, "Load everything from your phone", bound to `sync`.
   - The confirmation shows when the switch turns on and `confirm_full_sync` is set:
     - "Memorising this chat in your Space uses its allowance, one message for each message";
     - "At least N messages, more on your phone" while estimated (N is `total`), "N more messages to load" when exact
       (N is `total - loaded`);
     - Load, and Cancel.
   - Boards:
     - each slice 17 state, with and without `funded`;
     - the confirmation estimated and exact.
   - Done when: recorded on both platforms, the audits pass, and the art director passed it. The product steward
     checks the copy against WhatsApp's own wording.
   - Must not: call the core, or decide whether to confirm. It reads `confirm_full_sync`.
7. **The ring in the bar and the drawer behind it, on both apps.** **V2-231.** chat-ux-engineer with the art
   director, `risk: normal`, one session for both apps (owner, 2026-12-09). After conversation slices 6 and 7 (V3-05,
   V2-202) and slice 6 here.
   - Recipes: `add-test` and `add-snapshot-test`.
   - In `ios/Packages/Features/Conversation/ConversationModel.swift`:
     - add `history` from `ObserveChat`, and `setSync(_:)`;
     - the confirmation shows before `SetHistorySync(FULL)` when `confirm_full_sync` is set, and Cancel sends
       nothing;
     - a failed call keeps the switch where it was and shows the error's line.
   - In `ConversationScreen.swift`:
     - the bar's glass button holds `HistoryRing`, left of search, and opens `HistoryDrawer`;
     - the drawer is exposed as one entry that takes a chat key, for Study mode (slice 12).
   - Android: `android/feature/conversation/.../ConversationViewModel.kt` gains `history` and `setSync`, with the same
     confirm, cancel and failure rules. `ConversationScreen.kt`'s bar draws `HistoryRing` in a `FilledIconButton`
     before search, opening `HistoryDrawer`. The drawer is one entry that takes a chat key.
   - Done when:
     - model tests over `FakeCoreAPI`, and view-model tests over the generated fake, cover confirm, cancel and
       failure;
     - each app's screen previews show the ring in each slice 17 state;
     - the art director passed them.
   - Must not: keep any history state outside the model (view model), or touch Android's `Timeline.kt` scroll effect.
8. **Merged into slice 7** (V2-232, dropped 2026-12-09): one session builds both apps.
9. **Measure full syncs on the test number.** **V2-496.** Mautrix engineer with the device-lab engineer,
   `risk: high`. After slices 18 and 7 and `linking`'s Simulator link (its slice 10, V2-398).
   - Set up: the Simulator linked to the test number, with WhatsApp primary on the emulator.
   - Full-sync its oldest chat four times:
     - with WhatsApp open;
     - with the emulator locked;
     - with the emulator offline for 5 minutes mid-run;
     - with two chats at once.
   - Record from the core's log, counts and times only:
     - messages per answer;
     - seconds from request to answer;
     - how far discovery runs ahead of the import (the buffer's count over time);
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
      - discovery sets it when its request has been out longer than slice 9's threshold, a Go constant in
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
      - discovery queues the chat per login, and a login runs one chat's discovery at a time, in the order the chats
        were switched;
      - a chat switched back to the default leaves the queue;
      - a waiting chat's drawer says it waits its turn. Add a `queued` state only if `ChatHistory` cannot say it.
    - Done when: a `core/flows/history` test switches two chats of one login to full. The phone harness sees the
      second chat's first request only after the first chat completes, and both resume in order after a restart.
    - If slice 9 shows that two at once cost nothing, this slice is dropped, and the drop is recorded here.
    - Must not change: slice 1's cancellation and hand-over rules, or `Step`.
12. **Study mode opens the drawer.** **V2-497.** chat-ux-engineer with the art director, `risk: normal`. After
    `media-and-chat-info`'s chat info (V2-315, both apps) and slice 7. It is V4-04's former (d),
    and in V4-04's needs.
    - Recipes: `add-test` and `add-snapshot-test`.
    - Chat info's Memories section, on both platforms, gets one row, "Study mode", which calls the drawer's entry from
      slice 7 with the chat key. No new screen.
    - Done when: a model test on each platform shows the row opens the drawer for its chat, chat info's previews show
      the row, and the art director passed them.
    - Must not: copy the drawer or its confirmation rule.
13. **Prove it.** With the product steward and the device-lab engineer, `risk: normal`. After slices 1 to 12 and 14
    to 22, and `spaces-and-billing`'s slice 29 (proration in admission), without which proof 7's second Space
    memorises nothing once the first is spent. Not carded: it waits on the uncarded slices. Its long-chat part waits
    on V5-01 (the owner's account).
    - Make the Outcome's eight recordings on both platforms, with slice 9's numbers.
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
    held-state reader, its slice 23, done) and slice 6 (V2-230, the drawer it changes).
    - Recipes: `add-test` and `add-snapshot-test`.
    - `ChatRow` gains the Spaces that hold the chat, as (key, name), from that reader. It is a list, in `GetState`'s
      order: a chat may be in several Spaces (SP-2). `ChatHistory.funded` stays beside it as the server's word.
    - The drawer's confirmation names every Space, by the owner's ruling (a), in both design systems; with none it
      keeps slice 6's "in your Space".
    - Done when: a `core/store` test reads a chat's Spaces from a held state with no Space, one, two and Select All,
      and with nothing held; the drawer's boards gain the confirmation naming one Space and two; and the art director
      passed them.
    - Must not: read `GetState` a second way, or tell paid Spaces from liminal ones (slice 19 does, in the core).
17. **The ring stays closed over the known total.** **V2-494**, done. Both design systems, chat-ux-engineer with the
    art director, `risk: normal`. Builds the owner's ring ruling; undoes V2-227's gap.
    - Recipe: `add-snapshot-test`.
    - `HistoryRing.swift` and `HistoryRing.kt`: the arms are shares of `total` over the whole turn, always. Delete
      `RingGap` and the span it sets, the "asking" dashes and the `ContentSwitch` between gaps. The dashed arm after
      the filled one stays: it is what was found and is still loading, and slice 18 makes it move.
    - Last commit: delete `share.ringOpenGap` from `schema/design/tokens.yaml`, then `mise run gen`.
    - Accessibility value, one string per platform, with the platform's number formatter and plurals:
      - "%1$s of %2$s messages loaded, your phone has older ones" while estimated;
      - "%1$s of %2$s messages loaded, your phone has no older ones" when exact;
      - "No messages" with none.
    - Boards, each built from `ChatHistory` with `total == loaded + loading`:
      - no history;
      - pairing's buffer draining (estimated, loading > 0);
      - drained with more on the phone (estimated, loaded == total: a full ring);
      - full sync finding more (estimated, `FULL`, loading > 0);
      - complete (exact).
    - Done when: both boards are recorded in light, dark and the largest text, the audits pass, and the art director
      passed them.
    - Must not change: `ringArm`, the standalone-icon sizing, `ChatHistory`, or the core.
18. **A full sync finds older history ahead of loading it** (the owner's "buffer->consume"). **V2-495.** Mautrix
    engineer, Opus, `risk: high`: it carries an upstream patch and splits the workers slice 1 fixed. After slices 1,
    2, 4, 5 and 15 (they edit the workers, the patches' numbers and the replay's expectations).
    - Recipe: `add-test`. The flow tests first, failing.
    - The carried mautrix-whatsapp patch, the next free number, PR text at its head, unsent (the owner carries patches
      until the app is built):
      - an on-demand answer is stored as `handleWAHistorySync` stores a pairing chunk: its messages into the buffer
        (`Message.Put`), the conversation's end-of-history type updated (what `MoreOnPhone` reads; no other field of
        the conversation row changes), and `BackfillTask.MarkNotDone`, instead of `HandleRemoteBackfill`. Behind a
        config option, so upstream's default stays; `config.go` turns it on;
      - an exported method sends one on-demand request for the chat, anchored at the oldest message it has, buffered
        or bridged, through `startOnDemandHistorySyncRequest`'s one-in-flight guard, and says whether it sent.
    - `bridge.History` gains `Discover` (one request for the chat's older history; false when one is out already).
      WhatsApp's `history` sets it to the patch's method.
    - `core/bridge/history.go#runFullSync`: a chat in full sync runs two loops. Discovery asks, waits for the answer
      (the chat's refresh after it lands) or `Step`, and asks again until the network says the phone has no more.
      The import takes `ManualBackfill`s from the buffer as today, and waits on discovery when the buffer is empty.
      A chat on the default never discovers.
    - Keep for both loops: slice 1's cancellation and hand-over, the per-chat resume after a restart, slice 15's
      connect wake, `Step` from upstream (slice 2), the backoff, and `complete`'s meaning (the phone has no more).
      The import ends when the chat is complete and the buffer is empty.
    - Done when:
      - a `core/flows/history` test in `synctest`, with `core/harness/phone` answering each request with 50 older
        messages: after the first answer `total` exceeds `loaded` before the import takes it; the second request goes
        out before the first answer is bridged; the chat completes when the phone says no more, with every message
        once and the first message the phone's first;
      - switched to the default mid-run, the harness sees no request after the switch, and what was found drains as
        the default does;
      - killed mid-run, it resumes on restart with no message twice;
      - the replay's expectations say the total grows ahead of the filled arm, and it passes;
      - check and gate pass.
    - Must not change: `ChatHistory`'s fields, `total == loaded + loading`, the `history` table or its triggers, `Step`,
      or what a chat on the default does. No log line names a chat or holds content.
19. **The drawer quotes each paid Space's own allowance.** **V2-547.** Core engineer and both design systems,
    `risk: normal`. After V2-441 (`history_left` in `GetState`), slice 16 (V2-397) and slice 21 (V2-545), which edits
    the same `ChatSpace`, `SpaceRef` and drawer input first. It does not wait on `spaces-and-billing`'s slice 29: the
    split changes what each Space spends, not what the drawer reads.
    - Recipes: `add-test` and `add-snapshot-test`.
    - Schema commit: `ChatSpace` (V2-397) gains `bool paid` (`SpaceUsage.state` is not unpaid) and an optional
      `history_left`, the Space's own, from the held state through V2-239's reader, unset for a liminal Space.
      `SpaceRef` gains both, read in `NewSpaces`.
    - The drawer's confirmation names the Spaces the core marks paid, and only them (the Owner line on naming a
      liminal Space, meanwhile (a)), and adds each one's "<allowance> left in <Space> this month" (the product
      steward writes the copy). A paid Space with nothing left is still named, with nothing left.
    - Done when: a `core/store` test reads it with no Space, one paid Space, two paid, a paid one with no
      `history_left` left, one paid and one liminal, and nothing held; the confirmation boards gain one and two
      allowances, a spent one, and a paid Space beside a liminal one; the art director passed them.
    - Must not: work out paid from entitlements or an allowance or share on the phone, or name a payer.
20. **Spent allowances stop the full sync.** **V2-548.** Mautrix engineer, Opus, `risk: high`: it stops the workers
    slice 1 fixed. After slices 18 (V2-495) and 19 (V2-547). Builds the meanwhile (a) of the Owner line on what brings
    a stopped sync back, as one rule to undo.
    - Recipes: `add-test` and `add-snapshot-test`.
    - When the held state says that every paid Space holding a funded chat has no `history_left` or has paused its
      import (G5), the core takes the chat out of full sync, as a switch to the default does, and sets
      `ChatHistory.stopped_by_allowance` (schema commit first), kept in a new `history.stopped` column so it outlives
      a restart. It clears when the held state gives any of those Spaces room again, with the switch still off. One
      paid Space spent while another has room changes nothing; a paused Space pays nothing while others have room
      (`memories`' meanwhile (a) on its paused-Space Owner line).
    - That predicate is one function on V2-239's reader, which `memories`' slice 27 is asked to call (Boundaries). A
      pause is the held state's, read as `memories`' V2-512 reads it; if V2-512 already reads it in `core/sync`,
      promote that read to the reader first (rule of two). The bridge wakes on the held state's commits through
      `store.Observe`, never by importing `core/sync`.
    - Discovery checks before each request, and a new held state checks every chat in full sync.
    - The drawer says the Spaces' allowances for this month are used (the product steward writes the copy), and while
      they are spent the switch is off and shows the soonest of those Spaces' `period_ends_at`, which the core puts in
      `ChatHistory.allowance_resets_at`. The switch is disabled while stopped, and the core answers a switch on then
      with `FailedPrecondition` and sends nothing.
    - Done when: a `core/flows/history` test with `core/harness/backend` and a chat in two paid Spaces spends the
      first's allowance mid-run and sees requests go on, then the second's and the phone harness sees no request
      after; the drawer boards have the state; the art director passed them.
    - Must not: stop a chat no Space funds, stop while one paid Space has room, or price anything on the phone.
21. **A chat whose Spaces are all liminal shows the upgrade prompt when full sync turns on** (SP-8, HI-5, G4).
    **V2-545.** Core engineer and both design systems, `risk: normal`. After slice 4 (V2-228, `funded`), slice 16 (V2-397,
    `ChatRow.spaces`) and `spaces-and-billing`'s V2-540 (`UpgradeBanner`).
    - Recipes: `add-test` and `add-snapshot-test`.
    - Schema commit, additive, in `schema/core/v1/chat.proto`: `ChatSpace` gains `bool owned` (the person owns that
      Space); `ChatHistory` gains `bool upgrade_before_full_sync`.
    - The store: `core/store/spaces.go`'s `SpaceRef` gains `Owned`, from the held `Space.role == ROLE_OWNER`, the one
      place both this and `memories`' V2-351 read it (Boundaries). `core/store/chat.go` fills `ChatSpace.owned`, and
      sets `upgrade_before_full_sync` when at least one Space holds the chat and `funded` is false: every Space
      holding it is liminal, and `funded` is the server's word for "a paid Space holds it".
    - The drawer, in both design systems: it takes each Space as (id, name, owned) and an optional
      `onUpgrade(spaceId)`. When the switch turns on with `upgrade_before_full_sync` set and `onUpgrade` given, it
      calls `onSetSync(FULL)` at once (HI-5: dismissing still loads, which costs nothing; the owner ruled it,
      2026-12-09) and shows `UpgradeBanner`'s
      prompt in place of the confirmation, naming those Spaces; closing it leaves the sync on. With no `onUpgrade`
      (every call site until slice 22) it shows no prompt and sends at once.
    - Done when: a `core/store` test covers no Space, one liminal Space owned and not owned, two liminal with one
      owned, a paid beside a liminal (false), Select All in a liminal Space, and nothing held; the drawer's boards gain
      the prompt with one Space owned, one not owned, and two with one owned; a Robolectric compose test sees the
      switch call `onSetSync(FULL)` once and Upgrade call back with its Space's id; the art director passed them.
    - Must not: change `UpgradeBanner`'s words or API, `confirm_full_sync`'s rule or `funded`; read `GetState` a second
      way; tell paid from liminal in Swift or Kotlin; log a Space's key or name.
22. **The drawer's Upgrade opens the Space's plan, on both apps.** chat-ux-engineer, `risk: normal`, one session for
    both apps. After slices 7 (V2-231) and 21, and `spaces-and-billing`'s V2-447 (the `SpacePlan(space_id)` route).
    Not carded: V2-447 waits on V2-446, which is blocked on `spaces-and-billing`'s liminal Space "Chief architect:"
    line.
    - Recipe: `add-test`.
    - `ConversationScreen` on each app passes the drawer `onUpgrade`, which pushes `SpacePlan(space_id)`, and the
      chat's Spaces as (id, name, owned) from `ChatRow.spaces`.
    - Done when: a model test on iOS over `FakeCoreAPI` and a view-model test on Android over the generated fake see
      switching on in an all-liminal chat send `SetHistorySync(FULL)` once, and Upgrade push that Space's route.
    - Must not: decide in the model whether to prompt; it reads `upgrade_before_full_sync`.
