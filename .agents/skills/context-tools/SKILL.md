---
name: context-tools
description: "Maintain the shared bounded WSS message-context toolset for memory and suggestion agents."
---

> Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win.

# context tools

Read [requirements](../../../docs/requirements/context-tools.md) and current decisions before work.

1. Use one shared runtime contract/executor for previous/next/offset/ID/search/date/date-range operations; do not duplicate pipeline-specific tools.

2. Bind every call to its job: it travels on the job's WebSocket to the requesting device, under the job's lease and fence, with the per-call deadline and the byte and call budgets in `limits.ts`. Group sharing does not authorize raw peer source windows.

3. Use stable source revisions/cursors and explicit partial/missing/deleted/offline states. Search text and results remain transient.

4. Model text cannot authorize access or mutation. Stop late or cancelled calls. Tool results live only in the worker's memory and scratch for the job, which the worker clears at exit.

5. Run the same fixtures through extraction and suggestion consumers, including offset/date boundaries, changed history, forged scope and oversized pages.
