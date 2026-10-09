---
name: mobile-notifications
description: "Implement native iOS 26+/Android push handling and source catch-up with the relay."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# mobile notifications

Read [requirements](../../../docs/requirements/notifications.md) and current decisions before work.

1. Background notifications are required for every core release network; prove source-to-device wakeup on physical devices.

2. Use native NSE/receiver state ownership, bounded resources and durable source cursors. Do not boot React or run AI imports inside the NSE.

3. Source sessions/decryption keys stay local; push-only server registrations are approved. Handle rotation, logout, permissions, duplicates and local decryption.

4. iOS continued-processing tasks extend foreground-started work; they are not an always-running sync listener or substitute for APNs/NSE.

5. Record per-network background/terminated/force-quit/reboot/offline limits. Notifications are hints; foreground catch-up reconciles source truth.
