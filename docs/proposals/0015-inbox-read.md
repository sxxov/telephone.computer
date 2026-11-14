# 0015 · The core's inbox read, and the initials its rows carry

**Status.** Accepted 2026-11-10 by the chief architect: points 1, 3, 5 and 6 as proposed, 2 with a lookup the core
builds from its connectors, 4 as V2-03's. The steward's answers are on V2-70's card. **Author.** Core engineer, for
the chief architect (design) and the product steward (behaviour). **Ticket.** V2-70, which V2-52 folds into.

## Problem

V3-04 draws the chat list from `ObserveInbox`, but the core serves only `ObserveTimeline`: `InboxService` is still
the generated `UnimplementedAPI`, and no ticket builds it. `initials` waits for it, since code with only a test caller
is a test hook. `ObserveChat` and `ObserveContacts` are unbuilt too.

## Proposal

`Store.ObserveInbox` in core/store, in `ObserveTimeline`'s shape: one sqlc query (the filter, then pinned chats by
rank and the rest by `sort_ts`, to a page size the core owns), one `inboxRow` mapping that sets `Title` and
`Initials: initials(title)` together, and `core.ObserveInbox` beside `core.ObserveTimeline`. L1 tests: the order,
each filter, each field, and the initials cases on rows. Six points need a ruling first:

| Point | Recommendation | Rests on | WhatsApp on iOS (C150) | Call |
| --- | --- | --- | --- | --- |
| 1. Account key | A digest of the login's network and id, made in `shared/chatkey` beside `Of`. It stays the same through a relink and never carries the JID, which is a phone number. Not `account.id`, which SQLite may reuse after a delete | §8.4 (digests have one owner); `account_key` (CN-6) is named in the schema and defined nowhere | One account per app; nothing to match | Architect |
| 2. Network name | bridgev2's `BridgeName.DisplayName`, read from the running connector by the account's `network` (its `NetworkID`) as the row is built. No column: the connector ships with the build and is the one source | §5.5 (no network name copied into the apps); §5.3 | No badge, one network. Beeper badges the avatar with the network's icon | Architect; steward: a badge with one network linked? |
| 3. Mute expiry | The read also returns the next instant a row changes by the clock (the earliest `muted_until` ahead), and `Observe` waits for the next commit or that instant, whichever is first. `muted` stays a bool the core works out; sending `muted_until` would make each app compare clocks | §5.5 (no screen holds flags); §8.4; §5.6 (Foreground re-reads) | The muted glyph and the grey count go when the mute ends, with the list open | Architect: it changes `Observe`, the reference |
| 4. A direct chat's title | Turn on bridgev2's `private_chat_portal_meta` in the product's bridge config (V2-03), so a DM room takes the person's name and avatar from their ghost and follows them (`UpdateInfoFromGhost`). The read takes `chat.title` alone, with no second name rule | §5.3; `0003_bridge_rows.sql` (the connector's template is the one place a name is chosen); C122 | An unsaved contact is listed by their number; their own name shows as ~name in the chat | Architect, with the mautrix engineer; steward: number or own name? |
| 5. Preview | `InboxPreview.Message` and `TimelineRow.Quote.Message` become one message summary (rule of two). It gains a closed media kind, from the part's Matrix content in `media_json` (photo, video, GIF, sticker, voice and its length, audio, file and its name, location), and `deleted`, with `text` then empty. Each app draws the glyph and its own localized word; the core sends no copy | §5.5 (a row carries all its cell needs); §8.1; V2-23's security note (a deleted quote has no text) | A glyph and its word ("Photo"), or a glyph and the caption; a mic and the length for voice; "This message was deleted", or "You deleted this message" | Steward: the kinds and words; contracts engineer: the type |
| 6. `ChatRow`, `ContactRow` | Each gains `initials` with its own read, in that read's schema commit, filled by `initials`; not in this ticket. A field nothing fills would show everyone the symbol | The ruling above (code lands with its first product caller); §8.1 (schema first) | A grey silhouette in the list, the bar and the picker alike; our letters are C135's | Architect, contracts engineer |

## Open questions

- **Steward:** points 2, 4 and 5 above. Initials (c747ae8f6): a name of only emoji shows the person symbol, keeping
  C135's one grey, or the emoji? Two Arabic initials join ("محمد علي" gives "مع", which reads as a word): draw them
  apart, with a zero-width non-joiner between? First two words ("Nur Aisyah binti Rahman" gives "NA") or first and
  last ("NR")?
- **Architect:** points 1, 3 and 6, and point 5's shared type with the contracts engineer.

## If declined

V3-04 has no stream to draw. Whichever ticket serves `ObserveInbox` answers these six points, and c747ae8f6 goes
with it.
