---
name: history-imports
description: "Implement large available-history pagination, resumable manifests, bounded jobs and fair live processing."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# history imports

Read [requirements](../../../docs/requirements/history-import.md) and current decisions before work.

1. Page source history into bounded chat-day chunks; distinguish discovered/fetched/processed/unavailable coverage. Never promise history a connector cannot expose.

2. Persist content-free checkpoints/receipts outside scratch; retain device replay until derived commit and deduplicate live/import overlap.

3. Use bounded reservations and fresh worker/volume replacement; do not hold one worker for the entire history. Preserve live-work priority and visible pool-exhaustion retry.

4. Support pause/cancel/resume, OS termination and missing media. Free-group filtering never authorizes server AI upload.

5. Measure staged 100k/1M-message synthetic workloads, memory/disk, progress, fairness and token/media cost before claiming scale.
