---
name: memory-history
description: "Implement per-chat immutable memories, citations, supersession and one-to-many source invalidations."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# memory history

Read [requirements](../../../docs/requirements/memories-and-retention.md) and current decisions before work.

1. Every new durable memory belongs to one tenant/connection/chat. Validate citations against admitted source IDs/revisions; presence is not semantic grounding.

2. Keep trusted source processing bounds and recorded time distinct from mentioned calendar time. Memories have no fact-effective date column (C84). Append linked calendar date/instant/range/cancel history in the memory transaction; preserve date-only precision and require cited explicit timezone evidence for timed entries (C86/C87). Append supersession and invalidation history; active/vector projections may change without mutating original events. Source invalidation never asserts a calendar cancellation or resurrects an earlier range.

3. Use one-to-many FK invalidation rows. A source deletion affects only memories citing that full source identity; preserve metadata tombstones and invalidate dependent group caches. Source edits invalidate old evidence and automatically regenerate; reject stale revision results. Do not add manual memory invalidation in MVP.

4. Show superseded history struck through with replacement links. Source-invalid reasons are distinct; ordinary retrieval excludes invalid/superseded records.

5. Commit memory/provenance/projection/receipt atomically under the current fence. Account deletion permits erasure. Never persist a raw transcript as memory.
