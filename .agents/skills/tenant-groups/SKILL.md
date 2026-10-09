---
name: tenant-groups
description: "Implement local free filters, personal/paid groups, assignments and group-authorized derived data."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# tenant groups

Read [requirements](../../../docs/requirements/tenancy-and-groups.md) and current decisions before work.

1. Free groups are unlimited on-device filters with no server AI rows. All Chats is undeletable and local, with no upgrade/invitation/AI-cache identity. Paid groups must be newly created; do not convert local filters in place.

2. Select All includes current and future chats. Persist that per-owner selection mode and advance assignment epochs as new chats resolve; do not treat it as a one-time checkbox expansion.

3. Paid membership/entitlement and target assignment authorize shared memories and group caches. Client IDs only match display locations; add no source-access proof/approval flow.

4. Memories/vectors remain owner-held and per chat. Group caches belong to the group. Sharing is non-transitive; removal fences in-flight results and invalidates dependencies.

5. Use simple group roles and current lifecycle decisions. No membership cap is defined; bound request resources and disclose coverage.
