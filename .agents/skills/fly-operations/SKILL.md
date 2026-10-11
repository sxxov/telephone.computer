---
name: fly-operations
description: "Run the worker machine pool on the Fly Machines API: assign by recreate, destroy, reconcile."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# fly operations

Read [target](../../../docs/architecture/target.md) §4.1, §4.5, §5.1 (`worker_machines`) and §11, plus decisions C96 and C103.

1. Only the machine manager in `packages/server/api` calls the Machines API, through `packages/server/api/src/adapters/fly-machines.ts`. Workers never hold `FLY_*` tokens.
2. Assign a job by updating an `idle` or `dirty` machine with the job's environment. The update reboots it with fresh memory and a fresh root filesystem (`persist_rootfs: "never"`, no volumes). Create a machine only when none is free and the pool is below `MAX_WORKER_MACHINES`. Never start a `dirty` machine without an update.
3. Destroy machines that fail a recreate, miss the start timeout or idle past their TTL. Reconcile `list()` against `worker_machines` and destroy orphans.
4. No real Fly calls, deploys or provisioning until the owner lifts C73. Tests and local development use `local-machines.ts`.
5. Evidence types are distinct: local-machines tests are CI evidence, not Fly evidence. A Fly claim needs a live run against a real app.
