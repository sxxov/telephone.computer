---
name: fly-operations
description: "Operate fixed Fly ingest pools, worker/volume replacement and content-free recovery evidence."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, scratch volumes, continuations or sagas describes `legacy/`.

# fly operations

Read [requirements](../../../docs/requirements/ingest.md) and current decisions before work.

1. Pool slots are exclusive and fixed-capacity; exhausted slots error. Replacement restores an existing slot, not expansion.

2. Control-plane reset fences work, destroys exact old Machine/volume IDs, reconciles deletion, provisions fresh resources, verifies clean boot, then unlocks. Never destroy unrelated storage.

3. Keep infrastructure encryption; no app scratch encryption. Explicitly disable and verify raw-volume automatic snapshots on every replacement.

4. Retain content-free lifecycle/checkpoint state outside scratch; reconcile uncertain create/delete responses to avoid orphan resources. Failed reset stays unavailable.

5. Deploy pinned, typechecked/linted Bun artifacts only within authorized scope. Prove routing/replay/destruction/clean replacement on staging; config inspection is not runtime evidence.
