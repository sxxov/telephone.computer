# Decisions and open questions

Updated: 2026-09-30. This is the authority for decision status; research recommendations are not approvals. Implementation approval is separate from accepting an individual requirement.

**Current revision: C84 moves mentioned date ranges into a companion calendar table and rejects a memory effective-date column; C86/C87 preserve date-only mentions and require explicit timezone evidence for timed entries.** C85 approves the scoped offline WhatsApp test accessor; its synthetic routing fixture now passes. [Plan 008](../plans/008-ingest-calendar-history.md) is reviewed for conventional private implementation under C72/C77; work is in progress. C81–C83 retain OpenAI / `gpt-6-luna`, the shared US$5 initial validation allowance and accepted standard retention for authorized private-chat testing. C78 retains the no-patch redesign; C80 removes Turso allowance checks while preserving infrastructure no-spend. C77 continues implementation toward the first suggestion flow. See the [test handoff](../plans/007-current-test-handoff.md). General quality and live product-flow evidence remain open. Fly remains deferred.

## Confirmed

| ID | Decision | Evidence |
| --- | --- | --- |
| C01 | Release iOS and Android together | User answer, 2026-09-27 |
| C02 | Superseded by C12: initial answer allowed all memories to fellow group members | Initial answer retained for decision history; later clarification narrows sharing |
| C03 | Temporary raw ingest storage is unencrypted | User answer: “stored temp, unencrypted” |
| C04 | Historical macro framing superseded by C65; retain the bounded allocation target to safe synchronous, non-reentrant internal work; prefer safe out parameters; measure on Bun | Explicit user answer, 2026-09-27 |
| C05 | Specialized preprocessing models may see raw media; memory/reply LLMs receive text | Explicit user answer, 2026-09-27 |
| C06 | Source deletes mark derived memories invalid; account deletion permits erasure | Explicit user answer, 2026-09-27 |
| C07 | Frontend React Native; backend TypeScript on Bun (macro dependency removed by C65); ArkType contracts; Kysely; Turso per user; Fly.io | Initial request |
| C08 | One user is one tenant; roles vary by group. Original server free-group cardinality rules are superseded by C29 | Initial request, revised by latest answer |
| C09 | Separate ingest, suggest, and messenger packages; no calls | Initial request |
| C10 | Dated immutable memories with source citations, supersession links, and per-tenant vectors | Initial request |
| C11 | Each ingest lease reserves a whole Fly.io server from a pool; exhaustion returns an error | User answer: “whole server reserved, fly.io will have a pool. throw error if we run out of pool” |
| C12 | Raw chats/sending stay private. User assigns personal chats to other groups; relevant memories follow. Group selection shows only assigned personal chats. The original default-personal-group lifecycle is superseded by All Chats in C46. | Latest user clarification; supersedes C02 |
| C13 | One suggestion; tapping fills the composer. A magic-wand button accepts a further prompt to revise it. | Latest user clarification |
| C14 | Malaysia first; English, Chinese, Malay. Core networks: WhatsApp, Instagram, Facebook Messenger; TikTok if feasible. Start small with a strong foundation and documented scale expansion points. | User operating-envelope answer |
| C15 | A personal chat may be assigned to multiple non-personal groups | Explicit user answer |
| C16 | Removing a chat assignment revokes future shared-memory access and invalidates dependent suggestion caches | Explicit user answer |
| C17 | Members may browse shared memories; memories remain in owner tenant databases, with no separate group memory database | Clarification of “groups just need to cache suggestions” |
| C18 | Suggestions may use authorized memories across members of the active group | Explicit user answer |
| C19 | Leave maximum group size undefined. Keep cost low and scale with users; compare $20/user/month B2C and $200/group/month up to five users B2B without choosing either yet | User operating-envelope answer; offers are candidates, not approved prices |
| C20 | Suggestion caches belong to and are scoped by groups, not tenant databases | Latest explicit correction; supersedes prior cache-placement proposal |
| C21 | Server may hold push-only registration credentials; source sessions/decryption keys stay on-device | Q05: yes |
| C22 | Delete all temporary content before unlocking. Unlock after processing completes or fatal failure; no other tenant runs on a machine containing prior temporary data | Q07 answer; time-based raw TTL proposal superseded |
| C23 | No application encryption of ingest scratch; retain infrastructure encryption | Q08: no app encryption |
| C24 | Replyable messages remain replyable after replies and over time. UI shows actual replies before the suggested reply | Q14; initial classification and explicit reply links confirmed by C47 |
| C25 | Support imports of entire available chat histories with bounded/resumable processing; minimize pilot spend without a hard overall cap | Q15 |
| C26 | Select a simple established auth/role approach, preferably free to set up | Q16 delegates selection; recommendation documented separately |
| C27 | Group admins manage billing against the card linked to that group; Stripe preferred | Q17; extraction attribution confirmed by C48; mobile-store route remains a release decision |
| C28 | Minimum iOS 26; Android still included in first release | Q18; iOS task API assumptions require separate feasibility proof |
| C29 | Unlimited free groups are on-device-only chat filters with no server AI backing. Same chat picker; unselected chats hidden. Upgrade portion superseded by C46 | Q19 supersedes original one-free-group/server-free-tier rules |
| C30 | Historical provider-policy placeholder; C81 selects OpenAI and C83 resolves retention for authorized private-chat tests. Production disclosure and residency remain open | Q20; superseded in part by C81–C83, not authorization for arbitrary private-data inference |
| C31 | Assignment/join exposes all eligible historical memories. Superseded memories display struck through with links to their replacements | Q21; supersession is distinct from source invalidation |
| C32 | Memory and suggestion agents use the same read-only WSS context toolset: previous/next/offset/ID/search term/date/date range | Q22 approved |
| C33 | A memory can have multiple invalidation records with FK relationships. Source deletion invalidates only memories citing that source | Q23; retain memory history, precise source identity |
| C34 | Initialize Git. Commit subjects use sentence case and begin with a verb | Q24; no commit requested |
| C35 | Durable memories are per chat. Sharing requires every contributing chat to be assigned; multiple chats combine at retrieval/generation | Q26/Q31 |
| C36 | Background notifications are an MVP requirement; plan a Beeper-style push relay and native notification handling | Q30; no foreground-only scope reduction accepted |
| C37 | Destroy scratch volumes and replace worker instances after success, fatal failure or crash; use the same reset path | Follow-up to Q33 |
| C38 | Paid downgrade pauses AI/sharing and retains state for a defined recovery period | Q34; 30-day period and disposal confirmed by C49 |
| C39 | Group cache entries require a chat linked to that group; former personal-only default-cache destination superseded by C46 | Cache-scope clarification |
| C40 | Members using the same source account or network group chat see its cached suggestion within the same application group | Q32 example; matching behavior clarified by C45 |
| C41 | Superseded by C46: personal AI formerly required upgrading the default group | Retained decision history |
| C42 | One common suggestion across qualifying members; no sender-specific variants | Explicit follow-up |
| C43 | Superseded in naming/lifecycle by C46: personal group cannot add members; create a separate group | Retained decision history |
| C44 | Chat selection has a Select All mode that includes current and future chats | Latest Q37 clarification; explicit ongoing sharing selection |
| C45 | All group members may read the group's cached suggestions; client-supplied chat IDs only match display locations | Latest Q38 answer; no extra source-access proof/approval flow |
| C46 | Replace personal/default group with an undeletable local All Chats view. It cannot upgrade. Paid groups must always be newly created; no in-place free-filter conversion | Latest explicit correction; supersedes upgrade portions of C29/C39/C41/C43 |
| C47 | A model initially flags messages where a reply would be useful; the replyable flag then stays set. Actual replies use explicit connector reply-to links, not inferred response associations | Q35: confirmed |
| C48 | The first requesting paid group funds each deduplicated memory-processing job. Other authorized groups reuse its owner-held memories without another extraction charge | Q36: confirmed; deduplication remains tenant-scoped |
| C49 | Retain paused former-paid group state for 30 days, then delete its group cache/membership state. Group expiry does not erase owner memory history | Q34: selected 30 days; C06 still governs memory erasure |
| C50 | MVP supports iPhone and Android phones; tablet layouts are deferred | Guided review answer: phones only, tablets later |
| C51 | Source edits invalidate memories citing the old revision and trigger automatic regeneration; retain old history and invalidate affected suggestions | Guided review answer: automatic memory regeneration |
| C52 | Multi-device direction is “many read, one write. many notifications” | Exact initial wording; clarified by C53/C54 |
| C53 | “Write” means streaming a particular chat for memory summarisation. Only one device may hold that chat-upload lock at a time; this is a lock, not a permanent device role or restriction on message sending | Q40 clarification |
| C54 | Each device links directly to the source network for raw history where supported; multiple devices receive notifications | Q40 clarification; no raw-history relay selected |
| C55 | Deselecting after Select All switches to an explicit chat selection; future chats stop automatically joining | Q41 answer |
| C56 | Keep one composer draft per owner/chat across application-group views | Q42 answer; suggestions still use the active group |
| C57 | No manual memory invalidation in the MVP | Q43 answer; source-edit/deletion invalidations remain supported |
| C58 | Delegate the Android minimum to native-stack testing | Q18 answer; iOS 26 and phones-only scope stay fixed |
| C59 | Keep fetched text history on-device; download/cache attachments on demand with removable cache | Q44 storage answer; recovery/transfer follows separately |
| C60 | Launch with an English interface; localize later. Message understanding/reply generation still supports English, Chinese and Malay | Q45 answer |
| C61 | Default notifications show sender and message preview, respecting OS privacy settings; users can change the app setting | Q46 answer |
| C62 | Defer final pricing, included AI usage allowances and live payment collection until pilot cost/quality measurements. Pilot uses explicitly granted test entitlements; retain group billing architecture and usage accounting | Q47 answer; no live collection authorized |
| C63 | Audit connector reuse terms and map required versus optional open-source scope now; defer actual public OSS launch effort until full release | User licensing answer; applicable license-triggered source/notices duties are tracked separately from launch polish |
| C64 | Superseded by C65: previously paused execution for a TypeScript 7-compatible Jiewo release | Historical instruction retained; publication is no longer a project dependency |
| C65 | Remove Jiewo entirely from current tooling/design while retaining its principles: Tielot-style r/re/wr parameter intent with lint, caller-owned out parameters preferred, and a comprehensive runtime/deoptimization skill | User instruction, 2026-09-28; enforcement/delivery resolved by C66–C68 |
| C66 | Keep Bun for the backend; distinguish JavaScriptCore production evidence from V8 guidance and Hermes mobile evidence | Explicit answer “keep bun”, 2026-09-28 |
| C67 | Require canonical r/re/wr intent for reference-capable parameters, including callbacks; ordinary primitives may stay plain | Accepted recommended strict policy, 2026-09-28 |
| C68 | Implement and test the narrow canonical-type/lint tooling slice now, following plan 004; unrelated product stories remain separate | Accepted recommended implementation scope, 2026-09-28 |
| C69 | Replace the S1-03 `kysely-turso@0.1.1` adapter with pinned `kysely-libsql@0.7.1` for the approved libSQL lane | Explicit “adapter switch ok”, 2026-09-28; strict TS6 and local file-transaction probe recorded before approval; hosted proof remains open |
| C70 | Supplied Turso group and Fly app tokens may be used carefully for sprint work, with no money spent | Explicit user instruction, 2026-09-28; read-only inventory is authorized, while resource creation still requires a verified zero-cost path and S1-06 ownership/cleanup gates |
| C71 | Fly and Turso resources may be provisioned as needed only within verified free limits; no money may be spent | Explicit user clarification, 2026-09-28; the current Fly paid-plan flag and inaccessible Turso billing state do not establish a free path |
| C72 | Implement new APIs inline with the reviewed implementation plan; consult the sibling “Plan API messaging copilot” chat for a divergence or API change outside that plan, and report only if consensus fails or user approval is required | Explicit user authorization and workflow direction, 2026-09-28; includes the already specified S1-03 `TenantWriter` |
| C73 | Punt Fly.io provisioning and worker-reset proof for now; continue the Turso hosted proof within C70–C71's no-spend/free-limit boundary | Explicit “punt fly.io, continue with turso”, 2026-09-28; the disposable hosted Turso proof passed and its databases were removed, while Fly remains unrun |
| C74 | Stop the proposed direct `whatsmeow`/`gomobile` spike. Use the maintained `mautrix/whatsapp` and `mautrix/meta` bridge family as the connector direction for WhatsApp, Instagram and Facebook Messenger, preserving on-device source sessions and keys. This selects candidates, not a hosted Matrix deployment or a proven mobile integration. | Explicit user direction, 2026-09-28; S1-05/F01 must resolve the native build, per-network capabilities and C63/L01–L07 obligations before adoption or distribution |
| C75 | Keep connector testing internal until release. Defer the exact corresponding-source and notice delivery boundary to release review before any external app/pilot distribution; keep current dependency/license research and stop earlier if actual integration creates an applicable network-use or recipient obligation. | Explicit answer to the license-timing clarification, 2026-09-28; narrows C63's public-launch deferral without assuming that a later review excuses an earlier license trigger |
| C76 | Make WhatsApp device-code pairing the primary onboarding flow: enter a phone number, obtain the linked-device pairing code, and display it in ordinary React Native UI for entry in WhatsApp. Remove dedicated native QR isolation/rendering requirements, native-only QR/PNG APIs and presentation machinery from the active plan. Transient pairing presentation may cross the typed native-to-JS boundary; persistent source sessions and private keys retain the existing on-device storage policy. | Explicit user correction, 2026-09-29; supersedes the C72 reviewer recommendations for QR isolation and directs the implementation agent to reconcile |
| C77 | Continue implementation across the first suggestion flow as far as independent local/iOS Simulator evidence permits while the user obtains real WhatsApp, Instagram and Messenger accounts. Record decisions and verification gates. The former model-provider credential/policy blocker was superseded by C81–C83 and bounded synthetic calls; source-account and full-flow proof remain separate. Ask the sibling plan chat about nonblocking architecture/API changes and report only unresolved consensus or a required user decision. Keep the Fly punt, iOS Simulator-only and internal-test boundaries; C82 replaces the former $0 model-test limit within its shared US$5 allowance. | Explicit user direction, 2026-09-29; [continuation plan](../plans/006-sprint-continuation-to-suggestions.md) |
| C78 | Decline all pending patch requests for pinned BridgeV2, Meta Bloks, native history dependencies, Nodemailer declarations and the generated CocoaPods copy script. Investigate simpler, source-supported designs and current configuration before proposing more edits; keep working on independent sprint slices and record true design gates. This does not revoke the previously approved, already applied ArkType patch. | Explicit user correction, 2026-09-30; [revised continuation plan](../plans/006-sprint-continuation-to-suggestions.md) |
| C79 | Local Git staging and commits are authorized at the implementation agent's discretion. External repository publication remains outside that authorization. | Explicit user direction, 2026-09-30; supersedes the earlier no-commit instruction, while ignored/private artifacts stay excluded |
| C80 | Remove Turso free-tier enforcement from application code. Prefer local databases for tests; Turso may be used when needed, and no money may be spent. Fly provisioning remains deferred. | Explicit user direction, 2026-09-30; supersedes C71's Turso code-side allowance preflight, not the no-spend boundary |
| C81 | Select OpenAI for all project model services, with `gpt-6-luna` the default reasoning model. The user reports adding account credits. Use specialized OpenAI models where the task requires transcription or embeddings; evaluate exact selections without silently replacing Luna for reasoning. | Explicit provider/model direction, 2026-09-30; [provider requirements](ai-provider.md); capabilities and account access remain evidence, not inferred from credits |
| C82 | Authorize up to US$5 total for the first live OpenAI validation, starting with synthetic data. Share this allowance across agents, models and retries; no automatic top-up or per-run reset. | Explicit answer, 2026-09-30; supersedes the earlier $0 model-test restriction only; Turso/infrastructure no-spend and Fly deferral remain |
| C83 | Accept standard OpenAI retention for authorized private-chat testing, including the disclosed distinction between `store: false` and Zero Data Retention. | Explicit answer, 2026-09-30; resolves C30's provider/testing-retention placeholder; real source access and production disclosure/residency remain separate |
| C84 | Do not add a fact-effective date column to memories. Add a companion calendar table in each owner DB for ingest-generated mentioned date/time ranges linked to memories, using the same transactional history semantics. Deletion is represented by null range timestamps pointing to an earlier calendar range; updates append revised ranges linked to new memories. | Explicit user direction, 2026-09-30; discuss concrete null/range/link and lifecycle design with the planning sibling before application code. Source-day processing and provenance remain distinct from mentioned calendar time |
| C85 | Approve one offline test-only use of pinned `DangerousInternals().DispatchEvent` for the Q50 real-Mautrix WhatsApp routing fixture. | Explicit user approval, 2026-09-30; confined to the [reviewed single-file fixture](../research/2026-09-30T08-39-47.whatsapp-offline-event-fixture-seam.md), with no source connection, dependency patch, production accessor or timestamp admission |
| C86 | Preserve date-only mentions as calendar dates labelled “time unspecified”; do not invent a midnight timestamp. | Explicit owner answer to Q51 in the planning chat, 2026-09-30; calendar schema/implementation remains under plan review |
| C87 | Timed calendar entries require an explicit timezone in the source evidence; do not assume the owner's or device's timezone. | Explicit owner answer to Q52 in the planning chat, 2026-09-30; unresolved local times remain unresolved rather than receiving an invented instant |

## Open architectural questions

| ID | Question / proposed answer | Why it matters / blocked work | State |
| --- | --- | --- | --- |
| Q04 | WhatsApp, Instagram, Facebook Messenger core; TikTok if feasible | Resolved by C14; C74 selects the `mautrix` bridge family for the three core networks | Answered |
| Q05 | Push-only server credential custody allowed | C21 | Answered |
| Q06 | Suggestions may use authorized memories across active-group members | Resolved by C18; no cross-group union | Answered |
| Q07 | Completion/fatal failure triggers cleanup before unlock; never reuse a dirty machine | C22; abandoned/crashed work handling is Q33 | Answered |
| Q08 | No application encryption; preserve infrastructure encryption | C23 | Answered |
| Q12 | Whole-Machine exclusive pool reservation | Resolved by C11; sizing remains Q15 | Answered |
| Q13 | Owner-private raw chats/sending and assigned-chat group views; undeletable local All Chats replaces the former default group | C12/C46 | Answered |
| Q14 | Permanent replyability, model classification, explicit reply links and replies before suggestion | C24/C47 supersede unanswered-turn/age-expiry proposal | Answered |
| Q15 | Entire histories, low pilot spend, no hard total cap | C25; measured bounded batch sizes belong to F04/H01 | Answered |
| Q16 | Simple conventional auth/roles delegated; recommend Better Auth plus owner/admin/member | C26; exact adapter/native integration needs F02/F03 proof | Recommendation ready |
| Q17 | Admins manage group card; Stripe preferred; initiating group funds deduplicated extraction | C27/C48/C49; storefront route remains a release decision | Answered; release gate remains |
| Q18 | iOS 26 and phones-only MVP; Android minimum delegated to native-stack tests | C28/C50/C58; record the tested floor in F01 | Answered; engineering proof pending |
| Q19 | Unlimited local free filters plus undeletable All Chats; paid groups always newly created | C29/C46 supersede earlier upgrades | Answered |
| Q20 | OpenAI selected; standard retention accepted for authorized private-chat testing | C81–C83 supersede C30 for provider/testing policy; production disclosure/residency remain open | Testing direction answered |
| Q21 | All eligible history visible; superseded records struck through and link replacements | C31; source-invalid presentation kept distinct | Answered |
| Q22 | Same bounded WSS source-context tools for memory and suggestion agents | C32 | Answered |
| Q23 | One-to-many invalidations; source deletion affects only linked memories; source edits invalidate old evidence and automatically regenerate | C33/C51; preserve history and reject stale results | Answered |
| Q24 | Git initialization authorized; sentence-case verb-first commit subjects | C34; repository initialized on main, no commit | Complete |
| Q25 | One chat may be assigned to multiple non-personal groups | Resolved by C15 | Answered |
| Q26 | All contributing chats must be assigned | C35; per-chat extraction makes this normally one chat | Answered |
| Q27 | Chat removal revokes future shared-memory access and invalidates dependent suggestion caches | Resolved by C16 | Answered |
| Q28 | Members may browse shared owner-held memories; there is no group memory database | Resolved by C17 | Answered |
| Q30 | MVP must support background notifications using the Beeper-style relay direction | C36; prove each core network on devices, do not downgrade scope | Answered |
| Q31 | Per-chat durable memories | C35 | Answered |
| Q32 | Same linked account/network group-chat members see one common group-cached suggestion | C39/C40/C42; Q38 separates display matching from authorization | Answered |
| Q33 | Terminal workers get destroyed scratch volumes and fresh instances before reuse | C37; failed replacement stays unavailable | Answered |
| Q34 | Pause AI/sharing; retain group state for 30 days, then delete group cache/membership state | C38/C49; keep owner memory retention separate | Answered |
| Q35 | Model classifies useful-to-reply messages; flag persists; actual replies use explicit connector links | C47; no inferred reply associations | Answered |
| Q36 | First requesting group funds each deduplicated ingest job; other authorized groups reuse without another extraction charge | C48; preserve tenant ownership and authorization | Answered |
| Q37 | All Chats cannot invite/upgrade; create a separate paid group. Select All includes future chats | C44/C46 | Answered |
| Q38 | Group membership authorizes group cache; client IDs only match display | C45; no source-access proof/approval flow | Answered |
| Q39 | One common suggestion rather than sender variants | C42 | Answered |
| Q40 | One per-chat memory-upload lock; devices link directly to sources and receive notifications independently | C52–C54; no permanent writer role; lease/fencing and connector support need engineering proof | Answered |
| Q41 | Deselecting after Select All switches to explicit selection and stops future inclusion | C55 | Answered |
| Q42 | One owner/chat composer draft across group views | C56; retain original text on group switch | Answered |
| Q43 | No owner-triggered manual memory invalidation in MVP | C57; preserve automated source-change invalidations | Answered |
| Q44 | Keep fetched text and cache attachments on demand; use the selected direct source linking/history mechanisms on new phones | C59/C54; custom transfer is not required by the MVP baseline; researched limits documented | Resolved planning scope; connector proof pending |
| Q45 | English interface first; localize later; English/Chinese/Malay message and AI support | C60 | Answered |
| Q46 | Sender and message preview by default, subject to OS privacy and user settings | C61 | Answered |
| Q47 | Defer final prices, included usage and live payment collection; pilot test entitlements with usage accounting | C62; no commercial offer selected yet | Answered; commercial terms explicitly deferred |
| Q48 | Research reuse terms and map disclosure scope; keep tests internal and defer exact source/notice delivery to release | C63/C75; named Beeper exceptions do not extend to this app; actual combined-work scope needs native linkage evidence | Answered; earlier license triggers remain a stop gate |
| Q49 | Should memory history use the source-message date, with a separate fact-effective date when the message describes another day? Example: Wednesday's message says the meeting is next Monday | C84 rejects a memory effective-date column and directs a companion append-only calendar table linked to memories; [plan 008](../plans/008-ingest-calendar-history.md) is reviewed under C72/C77 | Answered; private kernel implemented, live generation and calendar serving gated |
| Q50 | Permit one offline test-only use of the pinned upstream `DangerousInternals().DispatchEvent` accessor to exercise real WhatsApp event routing, or wait for an authorized real account? | C85 approves the deprecated accessor only in the [concrete offline fixture scope](../research/2026-09-30T08-39-47.whatsapp-offline-event-fixture-seam.md); no production accessor, dependency patch, source connection or server timestamp admission | Answered; real offline routing passes, followed by the separately reviewed [native qualifier](../plans/009-whatsapp-original-message-time.md) |
| Q51 | Preserve a date-only mention as a calendar date labelled “time unspecified”, or keep it only in memory text until a time is known? | C86 preserves the calendar date with time unspecified, without inventing midnight | Answered |
| Q52 | Resolve an unzoned local time using the owner's chosen timezone, or require an explicit timezone in the evidence? | C87 requires explicit timezone evidence; no owner/device default | Answered |

Q01–Q03 were the first three discovery questions, resolved by C01–C03. Q09–Q11 were resolved by C04–C06. Q12/Q13 are resolved by C11/C12; the interaction part of Q14 is resolved by C13.

## Decision sequence

1. Reconcile confirmed revisions throughout the documents and skills; initialize Git as authorized. No application implementation is implied.
2. Cache matching/common text, destructive reset and paused downgrade are confirmed. Undeletable All Chats/new paid groups, Select All future sharing and group-cache authorization are confirmed. Model replyability/explicit reply links, first-requesting-group extraction funding and 30-day group recovery are also confirmed.
3. Apply C81–C83 and [provider requirements](ai-provider.md); validate OpenAI access/quality within the shared US$5 allowance. Retain production disclosure/residency and native/source/remote-database evidence gates.

## Proposed selections requiring plan review

- Expo development builds with native modules; first coordinated candidate versions are recorded in [Sprint 1](../plans/003-sprint-1-foundation-and-feasibility.md), subject to actual feasibility checks.
- Plain TypeScript on the selected runtime, with compatible typed lint and explicit mutability contracts; no macro transformer or publication gate (C65).
- Connector disclosure scope follows [the licensing requirements](connector-licensing.md); C75 keeps tests internal and schedules the exact source/notice delivery review before release distribution.
- A control database in addition to one Turso database per user.
- Native embedded `mautrix` bridge candidates for the three C14 core networks, plus a dedicated notifications relay; native build/license/per-network push proof required. No hosted Matrix deployment selected (C74).
- Server-mediated group memory retrieval with bounded cross-database fan-out and assigned-chat provenance checks.
- Group-owned suggestion cache tables in the shared control database, keyed by group and target source/context. No tenant-local suggestion cache is authoritative. One common suggestion, assigned target chats only. Current group membership/entitlement plus target assignment authorizes reads; client IDs only match display locations. No separate proof flow.
- Better Auth self-hosted with Expo integration, subject to Kysely/Turso control-adapter proof; email/password with verification/reset and owner/admin/member roles. No custom password/session implementation. See identity research.
- Content-free durable receipts and job metadata; temporary raw scratch jobs with client replay.
- Plain Bun HTTP/WebSocket handlers first; no broker, universal helper framework, or generic repository layer without a demonstrated need.
- Typed package-specific contracts and direct domain functions; no speculative packages.
- HTTP polling for generation status initially, with transport choice finalized in the contract story.

## Approval record

The [remaining decision review](../plans/002-decision-review.md) separates pending product answers, delegated engineering proof, and intentionally deferred provider/commercial choices.

Documentation/research scaffolding and Git initialization are authorized. The user authorized Sprint 1 local implementation on 2026-09-28 and approved the narrow S1-03 adapter change in C69. Later C70–C73 authorized careful credential use and the disposable Turso hosted proof while deferring Fly provisioning; C80 removes Turso's code-side allowance preflight while retaining infrastructure no-spend. C81–C83 select OpenAI / Luna, authorize US$5 aggregate initial model validation starting with synthetic data, and accept standard retention for authorized private-chat testing. C74/C75 change connector direction and license timing; they do not approve an external pilot or publication. C79 authorizes local Git staging and commits. The owner's latest direction is to continue all unblocked work toward a testable handoff; it does not waive unresolved architecture or evidence gates.
