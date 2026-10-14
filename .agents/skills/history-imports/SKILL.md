---
name: history-imports
description: "Implement large available-history pagination, resumable manifests, bounded jobs and fair live processing."
---

> Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win.

# history imports

Read [requirements](../../../docs/requirements/history-import.md) and current decisions before work.

1. Page source history into bounded chat-day chunks; distinguish discovered/fetched/processed/unavailable coverage. Never promise history a connector cannot expose.

2. Persist content-free checkpoints/receipts outside scratch; retain device replay until derived commit and deduplicate live/import overlap.

3. Enqueue one `history` job per run of windows, bounded by a time or token budget, each on a machine the platform recreated for it (C103); do not hold one worker for the entire history. Live windows go first (heartbeat `yield`, `LIVE_QUEUE_SHARE`), and when the pool is full, jobs wait in the queue with a visible position instead of being refused (target §4.4, §4.5).

4. Support pause/cancel/resume, OS termination and missing media. Free-group filtering never authorizes server AI upload.

5. Measure staged 100k/1M-message synthetic workloads, memory/disk, progress, fairness and token/media cost before claiming scale.
