# Implementation plan — telephone.computer

Status: **baseline implementation backlog; current approved execution and evidence are tracked in plans 006/007 and the ledger**. Prepared 2026-09-27. C65 replaces the macro toolchain with plain TypeScript, parameter lint and runtime-performance guidance. This is a sprint-shaped backlog with explicit entry gates, rather than a claim that the entire product fits one sprint.

Read [decisions](../requirements/decisions.md), [product](../requirements/product.md), and [planning ledger](ledger.md) first. Confirmed answers are requirements. Proposed choices, estimates, and numerical budgets remain reviewable.

The executable first-sprint breakdown is [003: foundation and feasibility](003-sprint-1-foundation-and-feasibility.md). It supersedes the earlier ordering that required feasibility before creating its own harness. Product decisions are sufficient for that scope; the former upstream publication dependency has been removed by C65. [Plan 004](004-ownership-and-runtime-performance.md) defines the implemented ownership/lint policy. Current execution follows the C77-approved [continuation plan 006](006-sprint-continuation-to-suggestions.md); [handoff 007](007-current-test-handoff.md) identifies testable surfaces and remaining proof boundaries.

## Outcome and sprint boundaries

The first implementation sprint creates the minimal harness and proves the compiler, contracts, persistence, leases and native path as detailed in 003. After those gates pass, the next vertical-slice milestone must prove a single-network flow on physical iOS and Android devices: connect locally, receive and send, ingest temporary content, create cited memories in the owner's Turso DB, retrieve authorized group memories, display a stable inline reply slot, and explicitly send an edited suggestion.

**Validation schedule (updated 2026-09-30):** current validation is iOS Simulator-only. Android simulator and all physical-device proofs are deferred to later sprints; Android remains in the iOS-and-Android MVP. The [ledger](ledger.md) records the latest iOS 26.5 Release checks; the earlier [simulator and ArkType evidence](../research/2026-09-28T18-53-22.ios-release-arktype-hermes-gate.md) remains historical.

The production release then extends that verified slice to WhatsApp, Instagram, Facebook Messenger, all media types, subscription lifecycle, deletion, recovery, scale, and store delivery. TikTok remains conditional on a viable authorized connector. Each network has an explicit tested capability matrix; a foreground-only demo does not prove background notification support. Background notifications are required; foreground-only Meta delivery does not satisfy MVP scope.

## Locked inputs

- C76: WhatsApp onboarding primarily uses phone-number/device-code pairing in ordinary React Native UI. Remove dedicated native QR isolation, QR/PNG view APIs and presentation machinery; retain the actual on-device connector/session store. See [current adapter plan](005-mautrix-mobile-adapter.md#whatsapp-device-code-pairing--c76).

- Native React Native app; iOS 26+ and Android phones together, tablets later; Apple-led UI, sidebar, no bottom bar, no calls. Multiple devices link directly to sources and receive notifications; a per-chat upload lock permits one device at a time to stream for memory summarisation. Reading and sending are not restricted by that lock.
- One user = one tenant. Unlimited free groups are on-device filters without server AI; All Chats is undeletable/local; paid groups are always newly created.
- All Chats shows all owner chats and cannot delete, upgrade or invite. Paid groups are created separately; Select All includes future chats. Other groups show assigned owner chats and share their relevant memories; raw chats and sending stay private.
- Chats may be assigned to multiple groups. Removing an assignment revokes future memory access and invalidates dependent suggestions.
- Paid members browse all eligible historical memories. Per-chat memories remain in owner tenant databases; no group memory DB. Group-owned caches show one common suggestion to all entitled group members; client chat IDs match it to the same underlying account/chat in the UI.
- Malaysia first: English, Chinese, Malay. Start small with documented scaling paths; no maximum group size is defined. Candidate offers are $20/user B2C and $200/group up to five users B2B, with neither selected yet.
- Model-classified replyable messages stay replyable. Explicit connector reply-to links identify actual replies, which precede one suggestion; tap fills the composer and a magic-wand prompt refines it.
- Ingest reserves a whole Fly server from a fixed pool; exhaustion errors. Success, fatal failure and crash destroy the old worker/volume; unlock only after fresh clean replacement.
- Backend TypeScript on Bun, ArkType contracts, Kysely, Turso per user, Fly.io.
- Temporary raw scratch with no app encryption and normal infrastructure encryption; persistent derived memories with citations and supersession.
- Specialized preprocessing models may receive media.
- Source deletion adds one-to-many FK invalidations only to associated memories; source edits invalidate old evidence and automatically regenerate corrected memories. Account deletion permits erasure. Superseded history displays strikethrough and replacements.
- Shared WSS tools support previous/next/offset/ID/search/date/date range; entire available histories use resumable bounded imports.
- Push-only server credentials are approved; a notifications relay and background delivery are MVP requirements.
- All Chats/free filters own no AI cache; use a separately created paid group for AI. Downgrade pauses AI/sharing for 30-day recovery, then disposes group state while preserving owner memory history. The first requesting group funds each deduplicated extraction; authorized reuse has no second extraction charge. Stripe preferred; admins manage the group card. C81–C83 select OpenAI and testing retention; production disclosure and residency remain open.
- Explicit r/re/wr parameter intent and lint replace the macro toolchain. Prefer safe caller-owned out parameters; measure allocation and latency on the actual runtime. The runtime-performance skill distinguishes V8 from Bun/JavaScriptCore and Hermes.
- Android minimum is delegated to native testing. English UI first; English/Chinese/Malay messages and AI. Keep fetched text locally and cache attachments on demand. Select All deselection switches to explicit selection; one draft per chat follows group views. No manual memory invalidation in MVP.
- Sender/message notification previews by default, under OS/user privacy. Replacement phones use source-native history linking; no custom transfer/export feature. Pilot uses explicit test entitlements with group/job usage; final prices, allowances and live collection follow measured cost/quality.

## Decisions and evidence needed before dependent code

| Gate | Required decision / evidence | Affected stories |
| --- | --- | --- |
| G1 | Core networks/push custody/iOS 26/background delivery confirmed; native build/license and per-network relay proof required | F01, N01, N02 |
| G2 | Prove destruction/replacement, fresh volume identities, fencing, fixed pool behavior and bounded job deadlines | F03, I01/I02, H01, O01 |
| G3 | Per-chat memories/historical sharing confirmed; canonical chat normalization, undeletable local All Chats invariant and ongoing Select All assignment behavior required | C01/C02, M02, S01, U01 |
| G4 | Confirmed: model-classified permanent replyability, explicit connector reply links, replies before suggestion; evaluate classifier and connector coverage | I03, S01, U01 |
| G5 | Whole-history/low-cost direction confirmed; OpenAI / Luna and standard retention for authorized private-chat tests selected by C81–C83. Measure chunk budgets within the shared US$5 validation allowance; production disclosure/residency remains open | F04, M01, H01, O01, R01 |
| G6 | Better Auth/simple roles direction; first-requesting-group funding, 30-day recovery, All Chats/new paid-group lifecycle confirmed. Storefront route and commercial offer remain release decisions | C01, B01 |
| G7 | Prove compatible plain TypeScript/parameter lint, ownership/runtime behavior and Kysely/Turso transactions | F02–F03, foundation and persistence stories |
| G8 | Per-chat summarisation upload lock, independent source links and notification fan-out confirmed. Prove lease expiry/fencing, source multi-device support and no duplicated ingestion | F01, C01, N01, I01, N02 |

Answering a question removes only its associated uncertainty. Before writing application code, present the updated file-level plan and receive the user's implementation approval under the SDD workflow. Stop on a failed gate; record alternatives and ask before changing a requirement.

## Proposed architecture

1. **Messenger** operates the owner's network sessions on-device through native connector modules. Local SQLite owns raw history/cursors and the upload/send outboxes.
2. **Control** handles identity, paid roles/billing/assignments/canonical bindings, lazy tenant provisioning, group-owned cache storage, and pool replacement management.
3. **Ingest** reserves a whole pooled Machine under a fenced lease, accepts WSS events, writes unencrypted temporary SQLite/files, processes bounded conversation-day jobs, and commits validated derived records.
4. **Suggest** serves the replyable index and cached/new drafts. It requests ephemeral client context when needed and evaluates group access before releasing results.
5. **Tenant DB** stores per-chat memories, source metadata/citations, supersession/one-to-many invalidations, vectors, permanent replyable references and lease/receipt metadata. It does not own suggestion caches.
6. **Control DB** stores identity, paid membership/assignment/binding/entitlement/routing metadata and group-owned derived caches. Free filters live only on-device. No raw messages live here.
7. **Notifications** independently relays source pushes to APNs/FCM; native clients fetch/decrypt locally. Listeners are independent of ingest reservations and AI entitlements.
8. **Context** is the shared bounded WSS tool executor, not a separate service; raw results remain inside ingest scratch.
9. **External processors** use OpenAI under C81–C83, with Luna for reasoning and specialized transcription/embedding candidates. Standard retention is accepted for authorized private-chat tests; production disclosure/residency and workflow acceptance remain separate.

```mermaid
flowchart LR
  Phone[Messenger: local keys and raw history] -->|identity and chat assignments| Control[Control: membership and pool metadata]
  Phone -->|bounded WSS upload| Ingest[Exclusively reserved ingest Machine: temporary raw scratch]
  Ingest -->|media or normalized text| Models[Approved external processors]
  Ingest -->|validated memories and citations| Owner[Owner tenant DB]
  Phone -->|active group and message references| Suggest[Suggest service]
  Control -->|current authorization| Suggest
  Owner -->|eligible owner memories| Suggest
  Peers[Other member tenant DBs] -->|eligible assigned-chat memories only| Suggest
  Suggest -->|text context| Models
  Suggest -->|group-owned derived cache| Control
  Suggest -->|one editable suggestion| Phone
```

There is no group memory database. Group-owned caches in control storage require an assigned target chat and canonical source identity, with full memory/source/access dependencies. Personal chats need a separately created paid group for suggestions; qualifying same-account/group-chat members see one common suggestion. Another member's raw chat is never a source-window tool input: group membership authorizes eligible memories only. Peer memories are read server-side and are not replicated as new owner facts.

Control owns identity, paid groups, cache storage and pool lifecycle; notifications owns persistent source-push connections. Neither belongs inside an exclusive ingest reservation. Deployment may colocate process capacity after measurement; package separation does not require one Machine per module. Its addition requires plan review.

C74 selects on-device reuse of the maintained `mautrix/whatsapp` and `mautrix/meta` bridge family for feasibility and intended integration, conditional on F01. No full Matrix federation/homeserver deployment is selected. Do not deploy source credentials merely to avoid mobile integration work. The direct `whatsmeow` spike is stopped.

## Resolved proposed file structure

Existing planning files are real; the following application layout is **proposed, not created**. Introduce each package only in the story that uses it.

```text
telephone.computer/
  agents.md
  readme.md
  .gitignore
  package.json                   Bun workspaces and explicit commands
  bun.lock                       one committed dependency lock
  tsconfig.base.json             shared strict options, no runtime mixing
  docs/
    scratch/                     ignored research/spike artifacts
    requirements/                current normative requirements
    research/                    timestamped cited evidence
    plans/                       sprint plans and progress ledger
  .agents/skills/                focused workflows
  packages/
    contracts/
      src/{source,groups,assignments,ingest,memories,suggestions,context,notifications}.ts
    control/
      src/{index,auth,groups,assignments,bindings,tenants,pool,recycle,billing}.ts
    ingest/
      src/{index,lease,chat-leases,socket,scratch,jobs,context,cleanup}.ts
      migrations/                local scratch schema
    notifications/
      src/{index,register,upstream,dispatch,devices}.ts
    context/
      src/{tools,authorize,execute}.ts
    suggest/
      src/{index,replyable,generate,refine,cache,context}.ts
    storage/
      src/{control,tenant,provision,migrate}.ts
      migrations/{control,tenant}/
    memory/
      src/{extract,validate,retrieve,project}.ts
    media/
      src/{process,image,audio,video,document,location}.ts
    messenger/
      app/                       native navigation routes
      src/
        features/{groups,chats,conversation,composer,memories,settings}/
        data/{database,groups,bindings,imports,outbox,replyable,suggestions}.ts
        connectors/{runtime,normalize,send}.ts
      modules/connector-runtime/ selected native bridge + typed interface
      ios/                       native extension/shared-container targets
      android/                   native receiver/lifecycle integration
  tests/
    fixtures/                    synthetic/consented fixtures only
    integration/                 data/auth/lease/replay assertions
    mobile/                      physical-device/E2E scenarios
  deploy/
    fly/{control,ingest,suggest,notifications}.toml
    Dockerfile                   ordinary pinned Bun runtime artifact
```

Names are concrete ownership boundaries, not instructions to create empty files. Small modules can remain in a single file until they have separable responsibilities. No general `core`, `utils`, repository factory, DI framework, multi-provider orchestration framework, or message broker is justified yet.

Shared contracts must import neither Bun nor React Native. Native connector code is the justified exception to backend TypeScript: it lives in the mobile module, not a second backend runtime. Backend production uses ordinary Bun-compatible build artifacts; frontend Metro consumes compatible shared contracts. Erased mutability types add no compiler transform or runtime dependency.

## Contract sketches showing code fit

These snippets document intended shape, not a compiled implementation. Final formats/limits are part of F02/P01.

`packages/contracts/src/source.ts`:

```ts
import { type } from "arktype";

export const MessageRef = type({
  connectionId: "string",
  connector: "string",
  conversationId: "string",
  messageId: "string",
  sourceRevision: "string",
});

export type MessageRef = typeof MessageRef.infer;
```

Connector/source IDs remain opaque; validate bounded nonempty lengths and the approved connector set at the boundary. Derive tenant from authenticated ownership. Source revisions need a connector-specific ordering/capability policy; do not impose invented numeric monotonicity on every network.

`packages/contracts/src/ingest.ts`:

```ts
export type IngestReceipt =
  | { kind: "received"; batchId: string; workerFence: number; reservationUntil: string }
  | { kind: "committed"; batchId: string; receiptId: string }
  | { kind: "reupload_required"; batchId: string }
  | { kind: "failed"; batchId: string; retryable: boolean };
```

The production runtime ArkType schema must define this union, with types inferred from it rather than duplicating an unchecked interface. Upload envelopes also carry canonical chat ID, device-bound chat lease ID/generation, and worker fence, validated under [the device/lease contract](../requirements/devices-and-chat-leases.md). A chat-lease expiry stops further raw admission; already accepted jobs may finish under the valid worker fence and source revision checks. A batch may cover multiple jobs; `committed` applies only once every required derived result is durably resolved, including an explicit valid empty result. Partial progress needs job-level receipts.

`packages/contracts/src/suggestions.ts`:

```ts
export type SuggestionState =
  | { kind: "ready"; suggestionId: string; text: string; revision: string }
  | { kind: "pending"; requestId: string }
  | { kind: "context_required"; requestId: string; contextRequestId: string }
  | { kind: "unavailable"; reason: "source_offline" | "expired" | "not_replyable" };
```

Runtime schema also includes citation/owner references and scope version when ready; omission above keeps the lifecycle example focused. Context replies are authenticated, bounded, single-purpose, and temporary.

Additional group-cache contract sketch in `packages/contracts/src/suggestions.ts`:

```ts
export const GroupSuggestionTarget = type({
  groupId: "string",
  canonicalChatId: "string",
  canonicalMessageId: "string",
  sourceRevision: "string",
});
```

Normalize client source IDs for matching. Server-side group membership, entitlement and target assignment authorize cache reads; client IDs are not source-access proof and no separate proof flow is required. Include context/memory/access/model revisions in cache identity. There is one common suggestion for qualifying viewers; no tenant-owned cache or sender-specific variant. Canonical matching and group authorization are story C02.

`packages/memory/src/extract.ts`, design-only out-parameter pattern:

```ts
type BatchRange = { first: number; last: number; count: number };

function inspectBatchRange(
  timestamps: r<number[]>,
  out: wr<BatchRange>,
): void {
  let first = 0;
  let last = 0;
  let count = 0;
  for (const timestamp of timestamps) {
    first = count === 0 ? timestamp : Math.min(first, timestamp);
    last = count === 0 ? timestamp : Math.max(last, timestamp);
    count++;
  }
  out.first = first;
  out.last = last;
  out.count = count;
}
```

This illustrates synchronous range inspection with ordinary local scalars and a caller-owned output. Empty input resets all fields to zero. F02 must test the selected mutability types and output lifetime; the sketch is not proof of zero allocation or unique ownership. No compiler macro or shared singleton scratch is involved.

Persistence order, expressed as transaction pseudocode:

```text
tenant transaction:
  conditionally confirm/update current ingest fence and unexpired lease
  reject if the expected lease was not matched
  reject or return existing unique processing receipt for the input revision key
  insert immutable memory events, citations, supersession/invalidation edges
  update rebuildable active/vector/replyable projections
  insert commit receipt
commit
acknowledge derived persistence; terminal reservation destroys worker/scratch volume
verify fresh replacement before unlocking pool slot
```

No distributed transaction between control DB, scratch SQLite, and tenant DB is assumed. Content-free receipts, explicit states, client replay, and reconciliation provide recovery.

## Ordered sprint backlog

Story sizes S/M/L are relative effort, not calendar promises. The unknown connector work dominates estimates. The user authorized beginning Sprint 1 on 2026-09-28; [the ledger](ledger.md) records story status and evidence.

### Feasibility backlog — sequenced by Sprint 1 in 003

S1-00 is verified through D15/C68: canonical types, strict parameter lint, supported locked dependencies and real fixture checks. S1-01 created the local runnable harness after the user's sprint authorization; [local evidence](../research/2026-09-28T03-04-50.sprint-1-local-build-evidence.md) does not close F02/F03. P01 expands proven pieces later; it is not a prerequisite to authoring these proofs.

**F01 — Prove selected connector and notification path (L)**

- Inputs: C14/C21/C28/C36/C74/C75; [focused connector research](../research/2026-09-27T19-46-29.core-connectors-and-tiktok.md).
- Work: inspect pinned `mautrix/whatsapp` and `mautrix/meta` source/package boundaries, licenses/dependencies and provisional [disclosure scope](../requirements/connector-licensing.md); resolve their required `bridgev2` Matrix-side API against the local messenger architecture; then plan and compile the on-device native module on both OSes. Connect approved internal test accounts; receive/send text and a file per network; demonstrate history cursors; inventory key material and push registration.
- Files: reproducible proof in `messenger`/`tests` under S1-05; temporary observations in scratch. Pin the actual connector module and its native targets before adoption.
- Acceptance: physical-device foreground/background/terminated behavior recorded per network; no server session/decryption keys; push-only material exactly documented; all network gaps visible. Internal testing only until C75's release review.
- Stop: no viable on-device wakeup, incompatible distribution license, undocumented dependency on hosted raw storage. Ask for scope/custody/platform decision rather than substitute.
- Depends on: G1.

**F02 — Prove parameter lint, Bun/ArkType and ownership/allocation boundaries (M)**

Parameter lint/type effects are verified through D15. The persistent ArkType Hermes fix is user-approved, tracked, and verified by frozen reinstall and iOS Release simulator checks. Runtime-performance evidence and full source-network/device acceptance remain bounded by their separate criteria; do not infer them from the local connector smoke.

- Work: lock compatible compiler/parser/lint/runtime versions; enforce the selected parameter-mutability policy; test caller-owned output, reset/error paths and overlapping tenants; execute contracts in Hermes and Bun.
- Files: root build config, `packages/contracts` and tracked `tests/toolchain`; temporary measurement logs in scratch. Follow S1-00–02 and the current ownership/performance requirements.
- Acceptance: strict typecheck and actual lint/type acceptance fixtures, ordinary deployable build, independent overlapping-request results; measured warm recurring allocations for selected routines; no JIT compatibility flag added without demonstrated need/approval.
- Stop: compiler/lint integration or ownership semantics fail. Do not silence unsupported-version/type errors or weaken the selected rule as a workaround.
- Depends on: the policy in 004, implementation approval and S1-01. C65 removes the former macro/publication requirement; the bounded allocation goal remains.

**F03 — Prove Turso transactions, vector queries, and ingest placement (M)**

- Work: pick hosted Turso engine explicitly; test Kysely dialect, migration, atomic fence/receipt commit, duplicate insert, rollback, vector dimensions/filtering, restart/routing/re-upload.
- Files: `packages/storage`, `packages/ingest` and tracked persistence/lease tests under S1-03/04; hosted evidence under S1-06. Scratch holds temporary observations only.
- Acceptance: stale fenced owner cannot commit after transfer; duplicate jobs produce one receipt; active vector results exclude invalid records; reserved worker receives upload or requests replay; destruction/recreation verifies new clean resource IDs before unlock.
- Stop: remote consistency/transaction behavior does not meet ownership requirements; present alternatives.
- Depends on: G2/G7.

**F04 — Validate OpenAI / Luna and select specialized OpenAI models (M)**

- Work: C81 selects OpenAI with `gpt-6-luna` for reasoning. Evaluate English/Chinese/Malay and code-switching for memory quality, tool correctness, suggestions and refinement; select specialized OpenAI transcription/embedding models and media preprocessing. Start synthetic and follow [C82/C83 provider policy](../requirements/ai-provider.md). Separate history-import cost from incremental usage.
- Acceptance: valid citations, bounded calls/context, measured quality/latency, endpoint-retention evidence and content-free usage/cost records. Initial live validation is capped at US$5 total across agents/retries. Standard retention is accepted for authorized private-chat testing; do not claim zero retention. Production residency/disclosure remains open.
- Files: timestamped research and evaluation evidence under scratch; approved contract decisions in requirements.
- Depends on: G5; media access C05 is approved.

Exit 1A: failures resolved by user decisions; exact native/compiler/DB/provider choices reviewable. No production infrastructure or private account linking without authorization.

### Foundation promotion and following vertical slice

**P01 — Scaffold the approved workspace and CI checks (S)**

- Files: root package/lock/tsconfig, `contracts`, selected service entrypoints, initial mobile app.
- Work: Bun workspaces, strict TypeScript, ArkType boundary schemas, ordinary backend build with parameter lint, package-specific tests, formatter/linter chosen consistently after compiler compatibility review.
- Acceptance: clean checkout install/build/typecheck; backend uses emitted artifact; mobile consumes contracts without server-only imports; no empty speculative packages.
- Depends on: S1-01–04 local foundation and implementation approval. Promote native and hosted pieces only after their respective F01/F02-Hermes/F03-hosted proofs; unrelated local work must not wait on those proofs. C65 removes the former publication dependency; product implementation approval remains separate.

**C01 — Identity, groups, and tenant provisioning (M)**

- Files: `control/{auth,groups,assignments,tenants}.ts`, control/tenant migrations.
- Work: Better Auth native sessions; simple roles; unlimited local filters/All Chats; idempotent new paid-group creation; lazy tenant provisioning; paid assignments/access epochs, All Chats immutability and Select All current/future mode. Include server-authorized operator pilot grants with real usage accounting; users cannot self-grant paid capabilities.
- Acceptance: offline filters create no server AI state; concurrent retries create one new paid group; local views remain unchanged; forged tenant/group rejected; partial provisioning recovers; invitations do not grant access prematurely; All Chats cannot delete/upgrade/invite; separate group creation offers Select All including future chats; one chat can join several groups; deselection switches Select All to explicit selection and stops future inclusion; assignment removal fences dependent in-flight reads/caches while preserving access through other valid assignments.
- Depends on: P01, G3/G6. Requirements P02–P04, T01–T11 and identity/billing contract.

**C02 — Canonical conversation matching and group cache scope (M)**

- Files: `control/bindings.ts`, source/assignment contracts, messenger matching metadata.
- Work: normalize connector/account/chat/message identity across owner-local connections; client IDs match display locations. Group membership/entitlement and assigned target chat authorize common cache reads. No separate network-account proof or owner-approval flow.
- Acceptance: two views of the same source conversation in one group reuse one common suggestion. Different groups and unassigned targets never share. Authorized group members may read group cache regardless of local source login; matching IDs confer no access outside the group. Handle account-scoped IDs/revisions/collisions deterministically.
- Depends on: F01 source identifier semantics and C01 group authorization.

**N01 — Local connector store, sending, and resumable outbox (L)**

- Files: native module, `messenger/connectors`, local database/outbox.
- Work: persist cursor and normalized source identity; stable commands and echo reconciliation; retry upload until commit; expose source capabilities.
- Acceptance: offline/restart recovery without duplicate user sends; same source account linked twice deduplicates consistently; unavailable history is visible.
- Device/storage acceptance: direct source links on multiple phones, per-chat upload contention, fetched text retained, disposable media cache removable, pending sends/uncommitted upload files preserved, and unavailable historical media reported.
- Depends on: F01, P01, G8. Requirements P05/P09, U04/U05/U08/U09/U14.

**I01 — Lease and bounded WSS scratch ingestion (M)**

- Files: `ingest/{lease,chat-leases,socket,scratch,cleanup}.ts`, scratch migrations.
- Work: exclusive whole-Machine pool reservation and exhaustion error, fence binding, authentication, bounded frames/attachments, scratch/job transaction, receipt states, terminal replacement protocol and client replay; device-bound chat-upload leases within the tenant reservation. Claim each tenant-scoped deduplicated job's first requesting paid group before inference; add content-free usage receipts now, with payment-provider settlement in B01.
- Acceptance: competing devices/groups, lost connection, disk full, abandoned session, pool exhaustion, fresh Machine/volume before reuse, duplicate chunks, and worker loss behave as specified; one funding claim survives replay and cross-group reuse without another extraction charge; two devices cannot upload the same canonical chat concurrently, while different chats can use different devices on the same tenant worker. Expired leases reject new uploads but do not discard accepted jobs; reset invalidates every chat lease. No raw content in logs.
- Depends on: F03, N01, C01, G2. Requirements I01–I06/I13–I17 and the device/lease contract.

**M01 — Media-to-text and append-only memory extraction (L)**

- Files: selected `media` processors, `memory/{extract,validate,project}.ts`, tenant migrations.
- Work: bounded chat-day chunks; text/location/media evidence; provider output schemas; citation validation; supersession and invalidation events; receipt deduplication; automatic regeneration after source edits.
- Acceptance: normal and adversarial fixtures; late arrivals; source delete invalidation; account deletion during callback; per-chat boundary; multiple FK invalidations; only cited-source memories invalidated; raw destroyed on terminal reset. Repeated/concurrent edits deduplicate, invalidate immediately, reject obsolete callbacks and preserve history; offline/capacity/failure delays must not reactivate stale memories or suggestions.
- Depends on: I01, F04. Requirements M01–M11, I07/I09–I12; source-edit behavior confirmed by C51.
- Scope: no manual memory-invalidation endpoint or UI in MVP (C57).

**I02 — Recovery and retention evidence (M)**

- Files: ingest jobs/cleanup, storage receipt paths, integration tests.
- Work: fail before/after each persistence boundary; replay from device; reconcile committed-but-not-reset state; reject stale callbacks; destroy/recreate Machine and volume; inspect raw snapshots/files/provider artifacts and orphan resources.
- Acceptance: no lost accepted obligation; no duplicate memory events; no raw snapshots/logs; explicit unrecoverable source-offline status; replacement evidence survives manager restart; failed destruction never unlocks capacity.
- Depends on: M01. Requirements I05/I06/I11–I15, retention table.

**H01 — Resumable whole-history imports (L)**

- Files: `messenger/data/imports.ts`, ingest scheduling, content-free manifests/receipts.
- Work: source pagination, bounded chat-day chunks, live/history deduplication, pause/resume/cancel, progress/coverage and cost. Recycle each completed reservation and prioritize live work fairly.
- Acceptance: synthetic 100k then 1M-message workloads, huge days, years of history, missing media, app termination and worker replacement. Bounded memory/disk, no duplicate memories, visible unavailable history, no worker monopoly.
- Depends on: N01, I02. See [history import requirements](../requirements/history-import.md).

**M02 — Tenant vectors and authorized group retrieval (M)**

- Files: `memory/retrieve.ts`, vector projection, control group reads.
- Work: same embedding space, current-memory projection, shared-memory browsing and cross-member retrieval; bounded per-member fan-out filtered by approved chat provenance, membership/assignment authorization before and after retrieval, explicit coverage and revocation. No separate group memory store or invented membership cap.
- Acceptance: A–B/B–C sharing is non-transitive; deleted/invalid records excluded; model version mismatch detected; large-group cost measured; source ownership shown.
- Depends on: C01/M01, G3/G5. Requirements T02/T03/T06, M05/M08/M10.

**I03 — Live replyability index (M)**

- Files: ingest jobs/classification, `suggest/replyable.ts`, tenant replyable schema.
- Work: model-classify messages where replying would be useful promptly; latch positive replyability permanently; track source revisions/availability and explicit connector reply-to links only; paginate dates with stable cursor and completeness watermark.
- Acceptance: sent/read/age never remove replyability; source changes invalidate stale suggestion text; actual replies precede suggestions; history queue cannot starve live index; no LLM call on index read; later negative classification cannot clear a positive flag; unsupported/missing reply links never become inferred associations; labeled precision/recall report.
- Depends on: I01, G4. Requirements S01–S03/S11/S12/S14.

**S01 — Cached/new suggestions with context retrieval (M)**

- Files: `suggest/{generate,refine,cache,context}.ts`, contracts, messenger context responder.
- Work: group-owned common cache/canonical source identity; shared WSS context tools; bounded authorized memory tools; single-flight jobs; authorized provider output; generation status/cancellation; magic-wand refinement bound to current composer revision.
- Acceptance: purged-context cache miss succeeds only with authorized client context; offline yields unavailable; late generation/refinement cannot cross group/canonical-chat access or override newer drafts; entitled group members see one common suggestion, matched to local chats by source IDs; no autonomous send tool.
- Depends on: C02, M02, I03 and approved shared context tools; canonical matching and group authorization must be tested. Requirements S04–S10/S13.

**U01 — Native messenger layout and stable inline replies (L)**

- Files: messenger routes/features/data caches.
- Work: sidebar/drawer, mixed chat list, conversation, composer with magic-wand refinement, attachment capabilities, shared-memory browser/provenance, reserved slots, loading/error/empty states. Preserve one owner chat/send state and one composer draft across group views while changing suggestion scope. English interface first; Chinese/Malay/English message input and AI output remain supported.
- Acceptance: both physical OSes; no bottom bar/calls; known source account for each send; row-coordinate stability with long text/font scaling/late data; one suggestion to composer, prompt refinement, then explicit send; no late overwrite after typing or switching groups; no manual memory-invalidation action.
- Depends on: N01, S01, G3/G4. Requirements U01–U07/U12–U16.

**N02 — Notifications and resumed catch-up (L)**

- Files: `notifications/{register,upstream,dispatch,devices}.ts`, contracts, native extension/receiver and registration.
- Work: implement F01-proven route; coordinate native shared state; handle rotated/revoked tokens and unavailable networks; resume from cursors.
- Acceptance: per-network real-device state matrix, bounded extension work, no raw content in backend push metadata/logs, correct tap destination and membership state. Multiple registered phone destinations receive notifications independently; revoked devices do not; notification eligibility is independent of chat-upload lock ownership; per-network direct-link limitations are recorded under G8. Default sender/message previews obey OS and app privacy settings.
- Depends on: F01, N01, C01; server push-only custody is approved. Requirements P11/U10/U11.

Exit 1B: demonstrate the full slice on both platforms and audit tenant/privacy/recovery invariants. Failed tests keep stories open; source compilation is not product acceptance.

### Sprint 2 — release completion

**B01 — Paid entitlements and group lifecycle (M)**

- Entry: pilot cost/quality evidence and a reviewed commercial/storefront decision. Live collection and final allowances are deferred by C62; C01 supplies explicit test entitlements for the pilot.

- Use Stripe for the reviewed eligible sales route; admins manage the group card. Implement verified/idempotent group entitlements/usage, refund/cancel/restore, 30-day paused recovery and idempotent group-state disposal. Atomically assign each tenant-scoped deduplicated extraction to its first requesting paid group; reuse in other authorized groups carries no second extraction charge.
- Acceptance: entitlements cannot be forged; repeated webhooks/receipts do not duplicate effects; no silent member eviction or active AI for a free group; local filters remain usable; recovery/expiry races and repeated disposal preserve owner memories; concurrent cross-group ingest requests claim one paying group and do not duplicate extraction charges.
- Files: control entitlements/subscription domain added when approved; client billing settings.
- Depends on: C01/G6.

**O01 — Fly deployment, limits, and observability (M)**

- Build pinned, typechecked/linted Bun image; configure fixed/manageable ingest pool capacity, exclusive reservations/exhaustion errors, region/routing, destructible volumes without raw snapshots, fresh replacement before unlock, graceful drain, content-free telemetry, health and queue/disk/provider alerts.
- Set per-request/paid-group resource budgets from measured workload; no overall pilot spend ceiling is invented. Meter messages, media duration/bytes, inference tokens, vectors, group fan-out, and storage without logging content.
- Acceptance: scratch-loss/replay, drain/restart, overload/backpressure, tenant fairness, and membership/assignment/lease consistency demonstrated on authorized staging.
- Depends on: I02/S01/N02, G2/G5. No production readiness claim from TOML review.

**R01 — Privacy deletion, release evidence, and connector expansion (L)**

- Complete the approved connector capability matrix and all media tests. Implement account deletion across control/tenant/scratch/provider/push/cache artifacts; source deletes remain invalidations.
- Confirm store-facing privacy/sharing language, provider retention, licenses, billing, accessibility, minimum OSes, backup/restore deletion behavior, and incident procedures. C75 keeps connector testing internal until release and schedules exact source/notice delivery review before external distribution; stop for an earlier applicable modified-service or recipient obligation if actual integration creates one.
- Produce the Malaysia data-recipient/transfer and iOS/Android purchase-flow review using [current primary-source research](../research/2026-09-27T19-56-29.malaysia-data-and-store-release.md); product decisions are not legal or store-approval evidence.
- Acceptance: consented end-to-end tests, lost-device/account deletion evidence, recovery exercise, measured target load and cost, no unsupported network claims.
- Depends on: all prior release stories.

## Proposed verification matrix

| Area | Evidence required |
| --- | --- |
| Contracts | Invalid IDs/ranges/oversized payloads rejected; server derives tenant; schemas execute in Bun and Hermes |
| Allocation | Parameter lint/type fixtures plus Bun measurements of selected reusable internal routines; async isolation tests |
| Groups | Offline local filters, idempotent new paid creation, non-transitive sharing, roles, per-chat provenance, canonical display matching, group cache authorization and revocation |
| Persistence | Real selected Turso engine, Kysely transactions, vectors, migration interruption/retry, stale fence rejection |
| Raw retention | Worker/volume destruction, fresh replacement, no raw snapshots/logs; manager crash at every lifecycle boundary |
| Memories | Grounded citations, date/timezone behavior, supersession, edits/deletes, no raw transcript archive |
| Suggestions | Replyable fast path; cache scope/invalidation; missing context; injection tests; row geometry and draft safety |
| Mobile | Physical iOS/Android network/lifecycle matrix, accessibility, notifications, media send/receive |
| Operations | Staging routing/drain/load/provider failure/cost and account deletion/restore exercise |

Use focused unit/integration tests for real invariants. Do not add tests merely to match function implementations or Markdown wording. Synthetic fixtures can be committed; real conversations stay outside the repository.

## Proposed operating budgets for review

Do not claim these are measured or approved: warm index p95 150 ms, cached suggestion p95 200 ms (both server time, in-region). No product maximum group size is defined. Bound request concurrency, page size, retrieval candidates, tokens, and deadlines; expose coverage rather than claiming an incomplete large-group search is exhaustive. Select numerical message/media/token/queue limits after F04 and measured source workloads. Raw lifecycle ends with confirmed worker/volume destruction before unlock; measured execution deadlines do not replace reset.

Estimate total recurring cost as: active Machine time + scratch storage + Turso databases/storage/rows + preprocessing media usage + memory input/output tokens + suggestion input/output tokens + embedding usage + egress/push. Avoid quoting prices without a timestamped provider/region/model snapshot.

[Preselection cost research](../research/2026-09-27T19-46-30.cost-model-and-pool-capacity.md) modeled a ~$40–100/month pilot infrastructure allowance and ~$0.60 light / $5 moderate / $48 heavy AI usage per active user using earlier provider assumptions. Those are historical scenarios, not observed bills or approved quotas; the [OpenAI scenarios](../research/2026-09-30T06-47-55.openai-cost-scenarios.md) use the selected provider. B2C/B2B comparison must account for free users, store fees, group billing attribution, and heavy users. [Scaling requirements](../requirements/scaling-and-economics.md) specify expansion triggers for the pool, tenant fleet, retrieval, networks, models, and regions.

## Current ledger and readiness

This page remains the architecture backlog. S1-01 passed local acceptance; later local database, native iOS 26.5 and disposable hosted Turso proofs are recorded in the [ledger](ledger.md). Plans040/042 verify saved WhatsApp restoration and naturally arriving messages; Plan045 verifies the retained Simulator's first common fake-model suggestion and explicit draft fill. [Plan046](046-bounded-multi-member-observed-work.md) completes the approved bounded local multi-member continuation with736 canonical passes/zero failures. The current execution scope and remaining proof boundaries are in [plan 006](006-sprint-continuation-to-suggestions.md) and [the test handoff](007-current-test-handoff.md). Fly deployment and full product acceptance remain deferred or unproved.

Review [open decisions](../requirements/decisions.md), the original [Sprint 1](003-sprint-1-foundation-and-feasibility.md) gates and the later continuation plan. Do not create flags or fallback architectures to make unresolved gates appear passed.
