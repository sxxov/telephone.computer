# 0025 · Rebuild the search index in bounded steps

**Status.** Proposed 2026-11-22. **Author.** Core engineer. **Ticket.** V2-66.

## Problem
Migrations 0004 and 0007 rewrite all message postings during `Open`. The ticket assumes no shipped history predates
0007. Keep both checksum-locked and use 0007’s format as the starting point for upgrades with history.

## Proposal
Keep 0007’s corpus digests for `IndexText` and FTS5 tokens as build-time guards. An `IndexText` change ships with a
numbered migration setting the desired format in a singleton `core.sqlite` row and versioned encoders and query plans
in `shared/searchtext`. Pin the legacy SQL function to 0007’s encoder. The singleton holds the active source and target
formats, the last processed rowid, and the high-water rowid. With no format change, it starts idle.

Start a transition by recording the largest rowid through the primary key in the writer transaction. Until then writes
use the complete format. Each step seeks up to 128 rows in `(cursor, high-water]` in rowid order, including empty rows.
One `Store.Write` transaction replaces postings and advances the cursor or marks the target complete at exhaustion.
A single paced worker runs on `Foreground` after `Open`, yields between commits, and stops and joins on `Background` or `Close`.

In one WAL snapshot, search the pending range `(cursor, high-water]` with the source plan and the two outside ranges
with the target plan. Apply each plan’s text confirmations and chat scope, then order and limit the disjoint union once.
AUTOINCREMENT puts new messages above the high-water mark. Both plans must preserve C60’s search contract.

Keep one contentless FTS table with FTS5 secure-delete enabled. Each step and edit/delete trigger issues `delete` with
the exact encoding of the prior text for that row’s format. Edits keep that format and skip inserting empty text. Triggers
cover cascades and delete-for-everyone. `Store.Erase` truncates the WAL. Verify the source and target token digests under
the current SQLite build to require a tokenizer compatible with the old postings.

The postings and cursor commit together, so `kill -9` leaves either the whole step or none of it. Foreground resumes from
that cursor. An upgrade that lands mid-rebuild records the latest desired format and finishes the active transition before
starting another, so every row’s format remains recoverable from the same boundaries.

## Cost
One content-free state row and a second MATCH plan during conversion. Test a large 0007-format file through `Open` with
a format bump and count conversions at the encoder boundary: zero during open, at most 128 candidates per step. Use
`killtest.Killed` between commits and inside a step to prove resume and rollback. Check ordered, unique matches on both
sides and verify with `logtest.Sentinel` that edits and deletes leave no stale matches or words in the segments or WAL.

## Considered
- Rebuilding at open locks the writer for the whole history. Scanning pending text shifts that cost to every search.
