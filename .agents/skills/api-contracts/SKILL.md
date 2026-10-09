---
name: api-contracts
description: "Define ArkType HTTP and WebSocket contracts shared by messenger, ingest, suggest, and control."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# api contracts

Read [docs/requirements/ingest.md](../../../docs/requirements/ingest.md) and current decisions before work.

1. Use runtime ArkType schemas as the source of inferred types. Shared contracts must import neither Bun nor React Native nor database drivers.

2. Derive tenant from authentication. Bound identifiers, arrays, strings, frames, and date ranges; include full connection/conversation/message/revision identity.

3. Distinguish scratch received from derived committed receipts, and unknown replyability coverage from no candidates. Errors must not echo raw values.

4. Validate on Bun and the selected Hermes runtime. Add no compatibility flag without evidence and approval. Read the suggestion contract before changing generation state.
