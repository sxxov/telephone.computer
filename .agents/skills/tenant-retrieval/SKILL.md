---
name: tenant-retrieval
description: "Work on Kysely/Turso migrations, tenant vectors, and authorized group memory retrieval."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# tenant retrieval

Read [docs/research/2026-09-27T19-28-03.turso-kysely-and-tenant-isolation.md](../../../docs/research/2026-09-27T19-28-03.turso-kysely-and-tenant-isolation.md) and current decisions before work.

1. Use the selected Turso engine and proven Kysely dialect. Local-file db-tier tests are CI evidence. Claims about hosted Turso behaviour need a live-tier test against a hosted database; the two are not interchangeable.

2. Keep vectors in the owner DB. Fan out only to current authorized members and eligible assigned-chat memories with bounded concurrency.

3. Store embedding model/version/dimensions and enforce active/invalidation/assignment filters before exposing results. Test filtered recall and score comparability.

4. Use explicit migration versions, canaries, and recovery state; deprecated Multi-DB Schemas/attach are not the architecture.

5. Recheck membership and assignment epochs before return. Never accept a client DB URL/token as authority; expose partial failures.
