# Foundational MVP, scaling, and economics

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: OpenAI / `gpt-6-luna` is selected under C81. C82 authorizes US$5 total initial validation; commercial pricing and ongoing operating budgets remain proposals.

## Confirmed direction

- Malaysia first; English, Chinese, Malay. Include code-switching in test data; Chinese script/dialect choice remains to refine.
- Launch interface is English, with localization later; multilingual message/AI support is independent of UI translation. Record script/dialect coverage in model/media evaluation instead of claiming universal Chinese audio support.
- Core networks: WhatsApp, Instagram, Facebook Messenger. TikTok only if feasible.
- Start small with a strong foundation and documented expansion points.
- No product maximum group size is defined now. Do not invent a fixed membership limit.
- Compare $20/user/month B2C with $200/group/month up to five users B2B; neither commercial choice is finalized.
- Chats can be assigned to multiple groups; removing an assignment revokes future access and invalidates dependent suggestions.
- Paid-group members can browse all eligible historical memories; suggestions can use authorized memories across active-group members. No separate group memory database exists.
- Unlimited free groups are local filters, with no server AI. Group-owned suggestion caches require assigned target chats.
- Support entire available chat histories with resumable bounded imports; keep pilot cost low without a hard overall spend ceiling.
- The first OpenAI validation has a separate US$5 aggregate execution allowance, starting with synthetic fixtures. This is neither an ongoing product quota nor infrastructure spending authorization; see [provider policy](ai-provider.md).

## Expansion points with triggers

| Area | MVP foundation | Expansion trigger and action |
| --- | --- | --- |
| Connector breadth | Approved capability contract; C74 selects the `mautrix` family for all three core networks | Accept each network only after native/credential/license/notification proof; extend adapters, not domain identity |
| Ingest concurrency | Fixed/manageable exclusive pool; explicit exhaustion error; destroy/recreate worker and scratch volume after every completed/fatal reservation | Measured rejection/holding times justify a separately approved larger pool |
| Group size | Indexed memberships/assignments; bounded fan-out concurrency and request resources | Larger groups use pagination, asynchronous retrieval, and explicit partial/progress status; never silently claim complete results |
| Retrieval accuracy | Owner-held vectors and provenance-filtered current projection | Measure recall/latency before changing index strategy; do not copy memories into a group DB |
| Group suggestions | Group-owned cache in control storage; key by group + target source identity + dependency revisions | Invalidate by membership/assignment/memory changes; avoid O(every cache entry) purge on each change by using access epochs |
| Tenant fleet | Explicit provisioning/migration status with canary and resume | More tenants increase controlled migration/provisioning concurrency; never one unbounded startup migration |
| Model changes | Versioned prompt/model/embedding IDs, evaluation fixtures | Re-evaluate multilingual quality and budget; rebuild vectors separately without mutating memory history |
| Message volume | Stable source IDs, incremental bounded chunks, per-tenant receipts | Resumable full-history manifests, fair chunks, live priority and progress; avoid reprocessing full history after every new message |
| Geography | One measured low-latency Fly/Turso region pairing proposed | Residency/latency requirement may justify additional regional tenant placement; Malaysia audience is not a Singapore-residency approval |
| Cost | Content-free usage meter per tenant/group/job and provider | Approved quotas/entitlements and pool size evolve from observed cost; no implicit free-user unlimited subsidy |

No defined group-size cap is different from unbounded processing. Bound concurrency, output page size, token budget, deadline, and candidate count; expose coverage. An internal request cap must not become an undocumented restriction on group membership.

## Commercial and quota decisions explicitly deferred

C62 selects a pilot with explicitly granted test entitlements and measured group/job usage. Final prices, included allowances and live collection follow pilot evidence. The B2C/B2B offers remain comparison scenarios, not selected products; no retroactive charges for test usage.

Admins manage each paid group's linked card, with Stripe preferred. Suggestions/refinements are charged to the active group. The first requesting group funds each tenant-scoped deduplicated extraction job; other authorized groups reuse the resulting owner-held memories without another extraction charge. Never duplicate a memory extraction merely to charge each group.

Free groups have no AI allowance or server history ingestion. Define paid import/retry/refinement budgets and billing period. Downgrade pauses AI/sharing and retains group state for 30 days before group-state disposal; owner memories follow their separate retention rule. A five-seat commercial offer does not set a universal group-size limit; offers above five seats remain undefined.

[Historical cost research and arithmetic](../research/2026-09-27T19-46-30.cost-model-and-pool-capacity.md) proposes ~$40–100/month pilot infrastructure plus roughly $0.60 light / $5 moderate / $48 heavy AI usage per active user. Those model profiles predate the OpenAI / Luna selection and are not current Luna forecasts. Recalculate from measured full-workflow usage and [current provider research](../research/2026-09-30T06-18-12.openai-luna-provider-selection.md). Worker/volume replacement also adds provisioning time and potential storage minimums to the pool model. These estimates authorize no spending; C82 separately authorizes the bounded initial model validation.

The [updated OpenAI scenarios](../research/2026-09-30T06-47-55.openai-cost-scenarios.md) provide explicit token/audio assumptions and arithmetic: approximately $0.525 light, $5.24 moderate and $26.20 heavy model-only usage per month at the sampled base rates. They exclude infrastructure and several other costs, and are not measured forecasts or selected plan allowances. Use them as a worksheet while collecting pilot usage.
