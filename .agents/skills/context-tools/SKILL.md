---
name: context-tools
description: "Maintain the shared bounded WSS message-context toolset for memory and suggestion agents."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# context tools

Read [requirements](../../../docs/requirements/context-tools.md) and current decisions before work.

1. Use one shared runtime contract/executor for previous/next/offset/ID/search/date/date-range operations; do not duplicate pipeline-specific tools.

2. Bind every call to authenticated owning device/source, reservation/fence, deadline and byte/token/call budgets. Group sharing does not authorize raw peer source windows.

3. Use stable source revisions/cursors and explicit partial/missing/deleted/offline states. Search text and results remain transient.

4. Model text cannot authorize access or mutation. Stop late/revoked calls and destroy tool results with reservation scratch.

5. Run the same fixtures through extraction and suggestion consumers, including offset/date boundaries, changed history, forged scope and oversized pages.
