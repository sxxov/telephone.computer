---
name: ingest-processing
description: "Implement worker jobs: claim, device streaming, validation, extraction pipeline and fenced commits."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# ingest processing

Read [target](../../../docs/architecture/target.md) §4.1, §4.3–§4.5 and §5.1–§5.4, then [ingest requirements](../../../docs/requirements/ingest.md) for product intent.

1. A worker job (`window`, `history`, `source_change`, `suggest`, `refine`) runs alone on a machine the platform recreated for it (C103). When capacity runs out, jobs wait in the queue and show their position; enqueue rejects with `capacity_exhausted` only past `MAX_QUEUED_JOBS` (C97).
2. The worker claims its own job with its capability and keeps the lease alive by heartbeat. A fencing job (`window`, `history`, `source_change`) bumps the chat's write fence at claim, and only one fencing job per (tenant, chat) is leased at a time.
3. Raw content lives only in worker memory and `SCRATCH_DIR`. It is never in API requests, logs, the control DB or tenant DBs. Calls to the API carry derived results and embeddings only.
4. Validate the device stream once at the boundary, then run the pipeline and send one commit per window: the commit guard, the receipt and the rows go in one tenant batch, then the control batch. Replays are no-ops through receipts.
5. Every exit path clears scratch, then exits. Test `kill -9` of the worker and the API at each boundary, and check that a stale lease or fence is rejected.
