# 0041 · The user's own messages are known by from_me, never by a sender id

**Status.** Accepted with changes by the chief architect, 2026-12-07, on the memory and AI engineer's answer
(`plan/features/memories.md`, What is wrong): steps 1 and 3 below carry the changes. Proposed 2026-12-04.
**Author.** Chief architect, from `sending`'s line on own rows (mautrix engineer). The contracts engineer shapes the
schema. **Tickets.** V2-346 (`memories` slice 24: steps 1, 3 and 4 and the window half of step 2); `sending` cards
the rest of step 2.

## Problem

- A send from this phone takes its sender from the chat's latest own row (`FindOwnSender`, `core/bridge/outbox.go:127`).
  In a chat with no message of the user's from another device there is none, and the row keeps "" once the network
  answers, since `MarkPartSent` sets no sender.
- A memory window holding that row sends `WindowMessage.sender` "", which its `min_len: 1`
  (`schema/api/v1/chat.proto:150`) refuses, so the window never uploads. Found by reading; step 4 proves it.
- Runs compare senders (`core/store/timeline.go#isSameRun`), and one user's rows can carry two ids, the phone number and
  the LID (`ListSelfSenders`), so own rows split into runs.
- The server tells the owner's messages by comparing each sender with a `self` list (`UploadWindowRequest.self` and
  `RememberRequest.self`; read in `server/ingest/ingest.go:187`, `participants.go:23`,
  `replyability.go:99`, `server/chats/chats.go:317`). RFC §5.3 gives that decision to bridgev2, as the row's
  `from_me`, and says no code of ours compares ids.

## Proposal

1. Schema commit: `WindowMessage`'s type says whether a message is the user's own. An own message carries no sender
   id, any other carries one (min 1), and no message can be written as both. The type holds this, not a CEL rule:
   `check:sensitivity` refuses a message-level CEL rule on `WindowMessage`, which holds `WindowPart`'s content (RFC
   §8.1). A sender left empty alone is not enough either, since it would read any sender-less row as the owner's.
   `UploadWindowRequest` and `RememberRequest` gain `owner_name` (content, may be empty, at most `Participant.name`'s
   length). Both `self` fields go, their numbers and names reserved (`buf breaking` runs WIRE_JSON).
2. Core: `BuildWindowMessages` copies `from_me`; `ListSelfSenders` goes. `isSameRun` joins two own rows by `from_me`
   whatever their ids, and other rows by sender. `SendViaOutbox` writes no sender, so `FindOwnSender` goes.
3. Server: ingest, participants, replyability and Remember read the own case where they read `self`. An own
   message's speaker is one ref per chat (`FormatSenderRef(chatKey, "")` under a named constant), the owner's
   participant is named by `owner_name`, and an own message is never a reply target.
4. Test first: in `core/flows/appsends`, a send in a chat with no other-device message of the user's, then its window
   uploaded to the backend harness. Today it is refused; after this it is accepted and marked the owner's.

**Deletes.** `FindOwnSender`, `ListSelfSenders`, two `self` fields and the server's reads of them, and the refusal of
an own message for its empty sender as a class. **Considered.** Filling an own send's sender from bridgev2's record
of the send: it keeps ids, but reads back the connector's choice of number or LID after every send, keeps the server
comparing ids, and leaves runs split between the two. A CEL rule tying `from_me` to an empty sender: the check above
refuses it.

**Where it stands.** `conversation`'s slice 1 joins own runs by `from_me` (step 2's first half). V2-346 builds steps
1, 3 and 4 and the window half of step 2; `sending` deletes `FindOwnSender` and the outbox's sender in a slice of its
own, which nothing else waits on.
