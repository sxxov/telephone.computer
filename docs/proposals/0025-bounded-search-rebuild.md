# 0025 · Rebuild the search index in bounded steps

**Status.** Accepted 2026-11-22. **Author.** Core engineer. **Ticket.** V2-66.
The implementation realises steps 1–9 of the chief architect’s V2-66 ruling.

## Problem
Migrations 0004 and 0007 rewrite all message postings during `Open`. The ticket assumes no shipped history predates
0007. Keep both checksum-locked and use 0007’s format as the starting point for upgrades with history.

## Proposal
The migration number names each format. `shared/searchtext` retains its encoder and query plan. Both stores pin
`searchtext_index` to format 7, and both register `searchtext_index_as`. Format 7 is the only production format.
The server rebuilds its memory_fts the same way, from tenant migration 0005, and both stores run their steps through
`shared/searchtext/rebuild`. memory_fts keeps its own text, so its step deletes by rowid, and a new memory takes the
format of the range its rowid falls in, as memories has no AUTOINCREMENT.

The singleton `search_rebuild` row holds source, target, desired, cursor and high-water. A format migration sets
`desired` to its own number and names both digests. An idle request starts the transition in the migration transaction
with cursor zero and high-water from `sqlite_sequence`. An active request records desired until the current step
exhausts its range and opens the next one atomically. Cursor equal to high-water means all rows are in target format.

A quiet writer transaction seeks up to 128 rows in `(cursor, high-water]`, replaces their nonempty postings, and commits
the cursor with the postings. A process kill leaves the last committed cursor to resume. Foreground runs one paced
worker after `Open`. Background and Close cancel and join it.

In one WAL snapshot `SearchMessages` uses `UNION ALL` to match `(cursor, high-water]` with the source plan and the
outside ranges with the target plan. Each branch applies its confirmations and skips empty MATCH expressions. The
query orders and limits the union once, using rowid to break ties. AUTOINCREMENT puts new inserts above high-water.

The rebuild step and edit/delete triggers regenerate the old encoding for FTS5 `delete` under secure-delete. Edits
keep the row’s format. `Store.Erase` truncates the WAL. Tests compare both corpus digests for every retained format.
A SQLite tokenizer change needs a separate proposal for a second table.

## Cost
One content-free row and a second MATCH plan during conversion. A 50,000-message file opens with zero encoder calls.
Tests cover SIGKILL inside and between steps, unchanged ordered matches and limits, a chained bump, target inserts,
and edit, delete-for-everyone and cascade erasure across both ranges. The host benchmark measures each step’s p95.

## Considered
- Rebuilding at open locks the writer for the whole history. Scanning pending text shifts that cost to every search.
