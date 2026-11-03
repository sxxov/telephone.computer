# 0003 · core.sqlite's rows name their chat by a local id

**Status.** Built in V2-01, awaiting the chief architect. **Author.** core engineer. **Changes.** RFC §5.4's schema.

## Problem

RFC §5.4 gives `message`, `reaction`, `receipt`, `draft`, `history` and `upload` a `chat_key` column. A chat key is
`shared/chatkey.Of`: 64 hex characters. A message row repeats it, and so does each of the two indexes that make the
timeline and the source-id lookup fast, so every message carries the key three times.

## Evidence

`core/store`'s `BenchmarkOpenThenFirstSnapshotOfA50kMessageChat` writes one chat of 50,000 messages, each with a
20-character network id and about 50 characters of text (Apple M4 Pro, 2026-11-04):

| `message` names its chat by | core.sqlite | per message |
| --- | --- | --- |
| `chat_key TEXT` (RFC §5.4) | 22.9 MB | 457 bytes |
| `chat_id INTEGER` | 12.1 MB | 242 bytes |

The first snapshot of that chat takes the same time either way (78 µs for 50 rows). A heavy WhatsApp account holds a
million messages or more, so the key alone would cost about 200 MB of the phone's storage.

## Proposal

- `chat` gets `id INTEGER PRIMARY KEY`, and its `key` becomes `TEXT NOT NULL UNIQUE`.
- The tables of chat rows name their chat by `chat_id INTEGER REFERENCES chat (id)`. V2-01 does this for `message` and
  `reaction`. The rest follow when their tickets add them.
- The core API and the server keep naming chats by key. A query resolves the key once through `chat`'s unique index,
  so no caller outside `core/store` sees a chat id.

## Cost

One join or subquery on `chat` per query that starts from a key. The ids are local to one file and never leave the
device, so nothing has to agree on them.

## If declined

Rename the column back in `0002_read_model.sql` before anything ships (D14). That is about 20 lines in
`core/store`, and nothing else changes.
