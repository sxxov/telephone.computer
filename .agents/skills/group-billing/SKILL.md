---
name: group-billing
description: "Implement admin-managed paid-group billing, entitlements, paid-group creation and suspended recovery."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# group billing

Read [requirements](../../../docs/requirements/identity-and-billing.md) and current decisions before work.

1. Paid group owns its subscription/card references. Verify admin/owner authority server-side before provider Checkout/Portal session creation; never store card details.

2. Stripe is preferred for the reviewed eligible storefront/sales route. Do not infer mobile-store exemptions from a B2B label.

3. Final prices, included allowances and live collection follow pilot cost/quality evidence. Pilot grants are explicitly operator-authorized and checked server-side; no client bypass or retroactive charge for test usage. Verify webhook signatures and deduplicate/reconcile state changes. Free local filters create no subscriptions or AI tenant DBs.

4. Create new paid groups idempotently; never convert All Chats or local filters in place. Downgrade pauses AI/sharing for 30 days; expiry disposes group cache/membership/assignment state, not owner memory history. Test recovery/expiry races and repeated disposal.

5. Atomically bind each tenant-scoped deduplicated extraction job to its first requesting paid group. Other authorized groups reuse it without another extraction charge; never deduplicate across tenant authority. Test forged/duplicate/out-of-order events and access revocation.
