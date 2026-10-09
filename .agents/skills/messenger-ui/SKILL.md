---
name: messenger-ui
description: "Build group filters, native conversation layout, common suggestions and private composer refinement."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# messenger ui

Read [requirements](../../../docs/requirements/messenger.md) and current decisions before work.

1. Preserve sidebar/drawer, mixed-network chat list, native conversation/composer, no bottom bar and no calls. iOS 26+ glass and Android Material need accessibility checks. Phones only; English UI first, multilingual message/AI support remains required.

2. All Chats is undeletable/local and cannot upgrade or invite. Paid groups are created separately. Unlimited free filters stay local; Select All includes future chats; deselecting switches to explicit selection and stops future inclusion. AI belongs to paid groups.

3. Render actual replies before the common suggestion options (C104). Persistent replyability is not an unanswered-only condition.

4. Keep one owner/chat draft across group views. Tap fills composer; wand refinement binds group/context and draft revision, never overwriting newer edits or a switched group. Sending and source account routing remain explicit.

5. Reserve suggestion geometry and distinguish unknown coverage from no candidates. Test late/failure/long/font-scaling results on real devices.
