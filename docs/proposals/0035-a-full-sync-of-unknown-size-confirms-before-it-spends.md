# 0035 · A full sync of unknown size confirms before it spends

**Status.** Stub, proposed 2026-12-04, for the owner (a product call). **Author.** Chief architect, from the
2026-12-02 sweep (sweep-schema.verdict, chat.proto:93). **Ticket.** None yet; V2-148 fixes the full sync's races.

## Problem

HI-5 (C155) says a large chat confirms the credits a full sync will use before it starts. The contract cannot say
when that is. While `ChatHistory.total_estimated` is set, `total` is only loaded plus loading, so
`HistoryCredits.messages` (total less loaded) is what is loading right now. Between batches, or before the first
request, it is 0 for a chat whose history on the network may be any size. The app can't tell "free" from "unknown",
and "large" has no number.

## Options

1. **Unknown confirms.** When the total is estimated, the drawer always confirms. It quotes "at least N" and the
   Space's remaining monthly quota (C134) as the most a full sync can spend, and the full sync stops when that quota
   is spent. When the total is exact, it confirms above a threshold the owner sets.
2. **Unknown is small.** Only known credits above the threshold confirm. One tap can spend a Space's month of
   quota, with no warning.
3. **Ask the network for a total first.** WhatsApp gives none, and bridgev2's backfill has no such call, so this
   isn't possible today.

## Recommendation

Option 1. Nothing new on the wire: `total_estimated` already means "at least". What changes is HI-5's rule, the
drawer, and a full sync that stops at the Space's quota. The owner decides option 1 or 2, and the threshold for an
exact total. Then the `history-ring` owner (the chat UX engineer) cuts the slice.

## Owner question

When a chat's history size is unknown, should the full-sync drawer always confirm, quoting "at least N credits",
and stop the sync when the Space's monthly quota runs out?
