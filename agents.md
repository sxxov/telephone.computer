# Agent instructions — telephone.computer

This is a specification-driven project. Read [the current decisions](docs/requirements/decisions.md), [implementation plan](docs/plans/001-implementation-sprint.md), and [ledger](docs/plans/ledger.md) before changing application code. This file is named `agents.md` as requested by the project owner; if a tool does not discover it automatically, load it explicitly.

**Current implementation style (C65–C68):** plain TypeScript, explicit parameter mutability, caller-owned output preference and measured allocation/deoptimization guidance replace the former macro toolchain. Bun remains the backend runtime; strict canonical intent includes reference callbacks. Run `bun run lint`, `bun run typecheck`, and `bun test tests/lint`. The old publication gate is superseded. [Plan 004](docs/plans/004-ownership-and-runtime-performance.md) defines the ownership/lint policy; C77 authorizes the reviewed [continuation plan](docs/plans/006-sprint-continuation-to-suggestions.md). Continue independent approved work while individual gates remain open; keep [the test handoff](docs/plans/007-current-test-handoff.md) current.

## Working agreement

1. Ask questions to clarify requirements. Distinguish confirmed user decisions from proposals and research findings.
2. Inspect actual files and project conventions. Present a full step-by-step implementation plan with resolved file paths and code snippets showing fit before writing application code.
3. Get explicit approval for any out-of-convention code, even when the user requested the outcome. Do not infer approval from silence or elapsed time.
4. Simplify first. Every changed code hunk needs a concrete reason. Avoid single-use abstraction helpers, blind casts/checks, escape hatches, compatibility flags, or speculative frameworks. Ask before adding them.
5. Implement only the reviewed scope. Pause on an architectural contradiction; record the blocking fact and alternatives instead of silently changing requirements.
6. Update the ledger as work progresses. Separate static/source evidence from runtime, physical-device, staging, and production evidence.

## Repository documentation

| Path | Purpose | Update rule |
| --- | --- | --- |
| `docs/scratch/` | Ignored notes, experiments, temporary validation artifacts | Never force-add, relocate to bypass ignore, or make production code depend on it. Preserve user-supplied artifacts. Never put credentials or private conversations in tracked files. |
| `docs/requirements/` | Current core product/system requirements | Update after user decisions; preserve stable IDs and decision status; link affected stories. |
| `docs/research/` | Cited research snapshots | New filename `YYYY-MM-DDTHH-mm-ss.research-title.md` in Asia/Kuala_Lumpur, with date/timezone, primary-source URLs, facts, inferences, uncertainties, and validation boundaries. Correct errors visibly; create a new dated note for material refreshes. |
| `docs/plans/` | Discovery/implementation sprints and progress ledger | Keep current statuses, acceptance criteria, dependencies, blockers, and evidence. Never mark blocked work done. |
| `.agents/skills/` | Lean domain workflows | One focused folder and `SKILL.md` per capability, with YAML name/description. Link authoritative requirements; avoid copying them wholesale. Add only when a distinct workflow merits it. |
| `agents.md` | Shared conventions and workflow | Change when an approved decision changes how agents should work. |
| `readme.md` | Requested title-only README | Keep exactly the project title unless the user requests expansion. |

The supplied experiment under scratch is an unaudited reference with recorded failed checks, not the application scaffold. Research [audit](docs/research/2026-09-27T19-28-06.reference-artifact-audit.md) describes relevant differences.

## Confirmed implementation boundaries

- React Native on iOS 26+ and Android phones for MVP; tablets later. Multiple devices link directly to sources where supported and receive notifications. One per-chat upload lock controls streaming for memory summarisation; it is not a permanent writer role or a send restriction. Keep it separate from the exclusive tenant worker reservation. TypeScript backend on Bun; ArkType contracts; Kysely; per-user Turso memories; Fly.io.
- Unlimited free groups are local chat filters with no server AI or server group record. All Chats is undeletable and local, with no upgrade/invitation/AI-cache identity. Paid groups must always be newly created with selected chats or Select All including future chats; never convert a local filter in place. Do not restore the original one-free-group constraint.
- Paid groups share eligible historical memories from assigned chats across members. Raw chats/sending remain owner-local; assignment removal revokes access and cache dependencies. Each memory belongs to one chat; all contributing chats must be assigned.
- Suggestion caches are group-owned, never tenant-owned. Only group-assigned target chats may have entries. Same account/group-chat views show one common suggestion; group membership/entitlement and assignment authorize reads; client IDs only match display locations. Do not add a source-access proof/approval flow.
- Memories/vectors remain in owner DBs; no group memory DB. No maximum group size is defined. Bound work and expose retrieval coverage without inventing a membership cap.
- Malaysia first: English, Chinese, Malay; WhatsApp/Instagram/Facebook Messenger core; TikTok conditional. Entire available history must import resumably with bounded chunks. Pricing remains undecided; admins manage the paid group's card and Stripe is preferred. The first requesting group funds each tenant-scoped deduplicated extraction; other authorized groups reuse without another extraction charge. Paused paid-group state is recoverable for 30 days, then its cache/membership state is deleted; owner memory history stays separate.
- C76 makes WhatsApp phone-number/device-code pairing the primary flow, with the transient code displayed in ordinary React Native UI. Do not restore dedicated native QR isolation, PNG APIs/cache or custom pairing views. Reconcile prior QR work under plan 005; the actual connector and persistent session/key storage remain on-device.
- Source sessions/decryption keys stay on-device; server push-only credentials are approved. Background notifications are required. Use the proposed notifications package; iOS continued-processing tasks do not replace a push relay/NSE.
- No application encryption for ingest scratch; retain infrastructure encryption. Every completed/fatal/crashed reservation destroys its old worker and scratch volume. Verify a fresh clean replacement before unlock. No raw logs, snapshots, durable queues or transcript archives.
- Whole-machine exclusive ingest pool; exhausted capacity errors. Replacement restores existing capacity and is distinct from unauthorized expansion. Only exact owned scratch resources may be destroyed by the future implementation.
- Memories are immutable with citations/supersession and one-to-many FK invalidations. Source deletion invalidates associated memories only. Source edits invalidate old evidence and automatically regenerate corrected memories through the authorized processing flow; retain history and reject stale revision results. Account deletion permits erasure. Superseded history is struck through with replacement links.
- Model-classified replyability persists after replies/age. Use only explicit connector reply-to links for actual replies; show them before one suggestion; tap fills composer; wand refines; send is explicit. Cache staleness is different from replyability.
- Deselecting after Select All switches to explicit chat selection and stops future inclusion. Keep one local composer draft per owner/chat across group views; late group-specific AI output must not overwrite it. No manual memory invalidation in MVP.
- Android minimum comes from native-stack tests. Keep fetched text locally and attachments in an on-demand removable cache, with pending send/upload files protected. English UI first; English/Chinese/Malay message and AI support from launch. Notifications default to sender/message preview under OS privacy and user settings. Replacement phones use source-native relinking/history; no custom transfer/export feature in MVP.
- Final pricing, included AI allowances and live collection are deferred until pilot evidence. Pilot test entitlements are explicitly operator-granted and server-authorized; retain group/job usage accounting without retroactive billing.
- Memory/suggestion pipelines share bounded read-only WSS previous/next/offset/ID/search/date/date-range tools. Raw peer chats are not made accessible by a shared-memory grant. Media preprocessors may inspect attachments; memory/reply LLMs see normalized text.
- C81–C83 select OpenAI with `gpt-6-luna` for reasoning and standard retention for authorized private-chat tests. C92 authorizes paid WhatsApp-flow validation using arranged credits and supersedes the historical initial US$5 approval gate; keep calls bounded and account for known/unknown usage across agents. Start synthetic; follow [provider policy](docs/requirements/ai-provider.md). Bounded synthetic Luna, embedding and transcription probes have verified the tested access/request shapes; see the [test handoff](docs/plans/007-current-test-handoff.md). Production specialized-model adoption, general quality and production residency/disclosure still need evidence. Infrastructure no-spend and Fly deferral remain. Better Auth/Expo and owner/admin/member roles remain the auth direction.
- C74 stops the unexecuted direct `whatsmeow` spike and selects on-device `mautrix/whatsapp` plus `mautrix/meta` candidates for the three core networks. C75 keeps connector tests internal until release and defers the exact source/notice delivery boundary to review before external distribution. Read [licensing requirements](docs/requirements/connector-licensing.md); Beeper-specific exceptions are not ours, and an earlier applicable obligation remains a stop gate. No repository publication is authorized.
- Prefer caller-owned output and explicit parameter read/write intent. Reuse must respect async lifetimes, reentrancy and tenant isolation. Allocation reduction is a measured target; no promise of allocation-free network/provider/library internals. See the current ownership/performance revision for enforcement scope.

## Skills routing

Load only the skill relevant to the work:

- `requirements-research`: requirements changes, current-source research, decision/ledger updates.
- `api-contracts`: ArkType HTTP/WebSocket/native boundary shapes.
- `tenant-groups`: identity, membership, roles, entitlements, tenant authorization.
- `mobile-connectors`: native source-network integrations and credential custody.
- `messenger-ui`: navigation, composition, media, accessibility, reply slots.
- `mobile-notifications`: native background delivery and recovery evidence.
- `ingest-processing`: leases, scratch, day jobs, receipts, replay.
- `media-normalization`: text normalization from media/location evidence.
- `memory-history`: citations, append-only events, supersession, invalidation.
- `tenant-retrieval`: Kysely/Turso, vectors, migrations, authorized group search.
- `reply-suggestions`: replyability index, context, cache, generation state.
- `runtime-performance`: parameter mutability, caller-owned outputs, V8 traps, target-runtime measurements and lifetime safety.
- `fly-operations`: placement, scratch retention, deployment and recovery.
- `acceptance-evidence`: cross-service/privacy/mobile acceptance and claims.
- `context-tools`: shared WSS context RPC and source authorization.
- `history-imports`: whole-history pagination, checkpoints, coverage and fair scheduling.
- `notification-relay`: backend source-push custody, routing and delivery.
- `group-billing`: admin-managed payments, entitlement changes and suspended recovery.

## Git and scope

Check actual Git status/branch before edits and preserve unrelated work. Before any commit, inspect repo-local history. The user-selected convention is a simple sentence-case subject beginning with a verb, such as “Add group memory requirements”. Do not stage/commit/change history without authorization. Never force-add or move ignored files to make them tracked.

Git was initialized on `main` by explicit user request. Scratch ignore behavior was verified. C79 subsequently authorized the implementation agent to stage and commit local sprint work; preserve ignored/private files and unrelated changes. External publication remains unauthorized.

Do not add documentation to a project without a docs folder; this project already has one. Adjacent repositories are read-only references unless modification is expressly authorized.
