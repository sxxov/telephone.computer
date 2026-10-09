---
name: reply-suggestions
description: "Implement permanent replyability, group-owned common suggestions, refinement and cache invalidation."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# reply suggestions

Read [requirements](../../../docs/requirements/suggest.md) and current decisions before work.

1. Fast replyable lookup never waits for an LLM. Model classification flags messages where a reply would be useful. Positive replyability survives replies/read/age and later negative classifications; source availability and cache staleness are separate states.

2. Cache ownership is the paid group, not tenant. Use canonical source identity and dependency revisions; all authorized group members can read, with client IDs matching UI locations.

3. Only group-assigned chats have cache entries. One common set of suggestion options per target (C104); personal chats need a separately created paid group; All Chats/free filters have no AI cache. Invalidate on source/memory/access changes without clearing replyability.

4. Use the same bounded WSS context tools as memory generation; raw access stays owner-only. No raw history fallback after scratch reset.

5. Actual replies use explicit connector reply-to links only and precede the suggestion options; never infer associations from chronology or content. Tapping an option fills the composer; wand refinement preserves draft revision and explicit send. Do not overwrite another member's common cache with private composer edits.

6. Test cross-group denial, assignment revocation, cache reuse across matching clients, missing context, duplicate generation, prompt injection and late composer output.
