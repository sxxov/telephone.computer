---
name: ingest-processing
description: "Implement exclusive ingest reservations, bounded scratch jobs, destructive reset and replay receipts."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, scratch volumes, continuations or sagas describes `legacy/`.

# ingest processing

Read [requirements](../../../docs/requirements/ingest.md) and current decisions before work.

1. Reserve a whole clean worker for one tenant. Pool exhaustion errors; do not silently queue, share across tenants or auto-expand. Authenticated devices of the same tenant may use its reservation.

2. Bind worker, volume and generation; verify the fence in the final tenant commit transaction. Scratch receipt is not a durable derived commit. Use separate per-chat device upload leases; reject stale uploads, but allow valid already-admitted jobs to finish under the worker fence. Read the device/lease contract before changing concurrency.

3. Success, fatal failure and crash use the same control-managed destruction of old Machine and scratch volume. Verify a fresh clean replacement before unlock; failed/uncertain reset stays quarantined.

4. Bound upload, media, context, jobs and retries. Checkpoint large histories outside scratch and retain client replay until commit.

5. No app encryption, normal infrastructure encryption, no raw snapshots/logs. Test crashes at every commit/destroy/create boundary and reject stale callbacks.
