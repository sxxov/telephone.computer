---
name: notification-relay
description: "Implement the Bun source-push relay, approved credential custody and APNs/FCM delivery."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# notification relay

Read [requirements](../../../docs/requirements/notifications.md) and current decisions before work.

1. Keep persistent source listeners in notifications, independent of exclusive ingest and group AI lifecycle.

2. Server stores only approved push registration secrets; full source sessions/decryption keys stay on-device. Inventory actual per-network privileges/payloads.

3. Forward payloads transiently, rotate/revoke registration and device routes, deduplicate with bounded content-free metadata; no durable raw push archive.

4. Prove native delivery with each connector. If reuse requires another backend runtime or full session custody, raise the concrete conflict before implementing it.

5. Do not infer unlimited iOS execution from the deployment target; coordinate with native NSE/receiver contracts.
