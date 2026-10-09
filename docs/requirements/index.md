# Requirements index

Current working specification for `telephone.computer`. Start with [decisions](decisions.md); later user clarifications override earlier proposals.

**Rebuild in progress (C94).** Work queue: [plan064](../plans/064-production-rebuild.md). How it is built: [target architecture](../architecture/target.md). What not to do: [banned patterns](../architecture/anti-patterns.md). These override plans 001–063, the skills, and mechanism text in the requirement files where they conflict. Requirement IDs keep their product intent.

- [Sprint 1: foundation and feasibility](../plans/003-sprint-1-foundation-and-feasibility.md)
- [Current implementation continuation](../plans/006-sprint-continuation-to-suggestions.md)
- [Current runnable test handoff](../plans/007-current-test-handoff.md)
- [Connector licensing and disclosure scope](connector-licensing.md)
- [Parameter ownership and runtime performance](ownership-and-performance.md)
- [Current ownership/lint revision](../plans/004-ownership-and-runtime-performance.md)
- [Product and release scope](product.md)
- [Tenancy, groups, and chat assignment](tenancy-and-groups.md)
- [Memories, citations, and retention](memories-and-retention.md)
- [OpenAI provider, model and validation policy](ai-provider.md)
- [Exclusive ingest pool and processing](ingest.md)
- [Replyable index, suggestions, and refinement](suggest.md)
- [Device sessions and per-chat upload leases](devices-and-chat-leases.md)
- [Native messenger](messenger.md)
- [Notifications and background sync](notifications.md)
- [Shared WSS context tools](context-tools.md)
- [Whole-history imports](history-import.md)
- [Identity and group billing](identity-and-billing.md)
- [Foundational MVP, scaling, and economics](scaling-and-economics.md)
- [Implementation sprint](../plans/001-implementation-sprint.md)
- [Progress ledger](../plans/ledger.md)

## Requirement authority

Confirmed: see the latest C-series decisions. Later revisions replace server free-tier limits with unlimited local filters, move caches to groups, require per-chat memories and all eligible history, preserve replyability, authorize the push relay, and require a platform recreate before a worker machine is reused (C103). Git initialization and the verb-first sentence-case commit convention are approved.

Latest answers confirm model classification with explicit reply links, first-requesting-group extraction funding, 30-day group recovery, phones-only MVP and automatic regeneration after source edits. Multiple devices use independent source links and notifications; one per-chat upload lock controls streaming for memory summarisation, with no permanent writer role. Android minimum is delegated to native tests. Select All deselection, one draft per chat, no manual invalidation, English UI and sender/message notification previews are settled. Source-native relinking covers MVP phone replacement; custom transfer is not added. Commercial terms/live collection are explicitly deferred to pilot evidence; the storefront billing route follows that choice. C81–C83 now select OpenAI / `gpt-6-luna`, authorize US$5 total initial model validation, and accept standard retention for authorized private-chat tests; production disclosure/residency remains open. The first sprint separates local proofs from device/cloud resource gates. C63 delegates license-scope research and defers public OSS launch effort; C74 stops the direct `whatsmeow` spike and selects the `mautrix` bridge family for the three core networks. C75 keeps connector testing internal until release and requires the exact source/notice delivery review before external distribution, subject to any earlier applicable trigger. **C65 removes the macro dependency and its publication gate, retaining allocation-conscious design through r/re/wr parameter lint, caller-owned output and the runtime-performance skill.** C66–C68 keep Bun and approve strict callback-inclusive parameter lint; D15 has verified that tooling. Native/database, ArkType and actual runtime ownership/performance proofs remain required before dependent feature commitments.

## Research map

| Topic | Evidence |
| --- | --- |
| Connectors and background notification path | [Research](../research/2026-09-27T19-28-00.connector-and-notification-feasibility.md) |
| React Native/Expo/native UI | [Initial research](../research/2026-09-27T19-28-01.mobile-stack-and-native-ui.md), [current native-glass candidate](../research/2026-09-30T08-11-34.expo-native-glass-follow-up.md) |
| Parameter mutability and engine performance | [Current research](../research/2026-09-28T00-52-03.parameter-mutability-and-engine-performance.md) |
| Turso/Kysely/vectors | [Research](../research/2026-09-27T19-28-03.turso-kysely-and-tenant-isolation.md) |
| Fly scratch/pool/recovery | [Research](../research/2026-09-27T19-28-04.fly-scratch-storage-and-recovery.md) |
| AI/media/provenance | [Research](../research/2026-09-27T19-28-05.ai-memory-provenance-and-media.md) |
| OpenAI / GPT-6 Luna selection and validation policy | [Current research](../research/2026-09-30T06-18-12.openai-luna-provider-selection.md) |
| Supplied experiment audit | [Research](../research/2026-09-27T19-28-06.reference-artifact-audit.md) |
| Identity/billing/release policy | [Research](../research/2026-09-27T19-28-07.identity-billing-and-release-gates.md) |
| WhatsApp, Meta, and conditional TikTok scope | [Research](../research/2026-09-27T19-46-29.core-connectors-and-tiktok.md) |
| AI pricing, infrastructure, pool capacity, and unit economics | [Research](../research/2026-09-27T19-46-30.cost-model-and-pool-capacity.md) |
| Malaysia data recipients, transfers, and mobile-store purchase flow | [Research](../research/2026-09-27T19-56-29.malaysia-data-and-store-release.md) |
| Beeper relay and iOS 26 execution model | [Research](../research/2026-09-27T20-52-43.push-relay-and-ios26.md) |
| Simple auth and admin-managed group billing | [Research](../research/2026-09-27T20-52-44.simple-auth-and-group-billing.md) |
| Destructive worker/volume reset | [Research](../research/2026-09-27T20-52-45.fly-worker-volume-reset.md) |
| Android framework baseline versus product floor | [Research](../research/2026-09-27T21-55-35.android-minimum-decision.md) |
| Source-native history and replacement phones | [Research](../research/2026-09-27T22-08-09.source-native-history-recovery.md) |
| Sprint-entry dependency and environment audit | [Research](../research/2026-09-27T22-28-43.sprint-entry-toolchain-and-prerequisites.md); macro-related proposals superseded by C65 |
| Connector reuse, named exceptions and source-disclosure scope | [Research](../research/2026-09-27T22-28-44.connector-reuse-and-source-disclosure.md) |
