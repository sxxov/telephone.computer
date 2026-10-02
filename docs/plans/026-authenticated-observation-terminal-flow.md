# Authenticated observations through terminal processing

Status: section1/device prerequisite approved for implementation by senior/planning-sibling consensus under C72/C77, 2026-10-01, Asia/Kuala_Lumpur. Sections2–6 remain proposals requiring their own resolved review; this is not blanket implementation approval. No new owner decision is needed for the device slice. Preserve [the continuation scope](006-sprint-continuation-to-suggestions.md), [current decisions](../requirements/decisions.md), [ingest requirements](../requirements/ingest.md) and [test handoff](007-current-test-handoff.md).

## Current route and acceptance boundary

The actual application obtains a Better Auth session in `messenger/App.tsx::AuthenticatedChats` and renders `MessengerHome`. Its paid view intersects a bounded native sample with bounded assignments; neither is an account census or an authorization oracle. A provisioning group is navigable but cannot fund processing.

`messenger/src/connectors/runtime.ts::readConnectorEvents` calls `Runtime.ReadEvents` and `Store.ReadEvents`. These are display readers. Their removal suppression hides old originals, so their next cursor cannot identify every upload obligation. Native connection ID is persisted per local installation; runtime generation changes on every open. Neither is a server identity or source chronology proof.

`packages/control/src/http.ts` authenticates actual Better Auth cookies and serves identity/group routes. It has no device registration, worker reservation or ticket route. `packages/ingest/src/chat-leases.ts` accepts an already supplied `AuthenticatedDevice`, creates scratch leases and stages exact v2 bytes. No server derives that identity today. Scratch manifests await normalization. There is no ingest entrypoint or messenger uploader.

Owner `source_change_intents`, `processing_receipts` and replyability rows exist, but do not link to a native observation/window/batch. `candidate:null` is not a receipt; `source_change_intents.processed_at` is never advanced. A temporary `received`, valid v2 body, local sequence gap, suppressed row or successful provider response cannot establish terminal processing.

The required caller chain is:

```text
AuthenticatedChats -> active paid owner-chat action in MessengerHome
  -> protected native account window + local eligibility bookkeeping
  -> real cookie-authenticated control registration/reservation
  -> scoped worker ticket -> authenticated WSS upgrade/admission
  -> chat lease -> exact v2 scratch bytes (temporary received)
  -> source admission + durable observation/job/funding metadata
  -> actual fenced source, memory/no-memory and classification writes
  -> required control cache-barrier settlement
  -> exact durable observation/batch disposition
  -> local retry removal and eligibility-scoped completion
```

Tests must enter the actual messenger request builder and HTTP/WSS handlers with a real disposable Better Auth session and operator pilot entitlement. They must not inject `AuthenticatedDevice`, an extraction packet or a terminal success in the middle and call that full-flow proof. A deterministic fake **external provider transport** and fixed finite **external resource lifecycle** are permitted synthetic boundaries. Separately label Go/native producer, Bun, actual TLS/WSS, Hermes, simulator, real source, physical device and Fly evidence.

## 1. Control authority and stable source identity

Derive actor and session ID from `auth.api.getSession({headers})`. Extend `ControlAuthBoundary` with `session: {id: string}`; never read a client tenant/session field. Existing pinned Better Auth 1.7.6 uses its database session lookup with no configured cookie cache or secondary storage. A senior disposable real-auth probe observed SQLite `session.expiresAt` as UTC millisecond ISO TEXT, API expiry as `Date`, and row deletion on sign-out. Type only the required control-owned session columns and validate finite expiry before comparing it to server time. Preserve the actual Better Auth cookie protocol; do not call its private adapter or parse cookies ourselves.

Device registration has a natural key `(authenticated actor, protected installationId)`. It returns one server-generated opaque registration ID and supports lost-response replay, including a later authenticated session. Do not make the device exclusively owned by one session: multiple live sessions must not repeatedly steal its registration, and an expired session with a lost first response must not strand it. Every worker ticket is separately bound to the actual session ID; expiry, sign-out or password-reset deletion invalidates that ticket. A registration ID without live owner authentication conveys no authority. A supplied existing registration ID must match both actor and installation; reject foreign IDs without revealing their owner. Installation IDs are opaque local identifiers, not physical-device attestation.

First conventional slice:

```ts
// packages/contracts/src/control.ts; runtime schemas remain platform-independent.
export const RegisterIngestDevice = type({
  "+": "reject",
  installationId: OpaqueId,
  "registrationId?": OpaqueId,
});
export const RegisterIngestDeviceResult = type({
  "+": "reject", kind: "'registered'", registrationId: OpaqueId,
}).or({ "+": "reject", kind: "'registration_conflict'" });

// Actual session is supplied by createControlHandler, never by the request body.
registerIngestDevice(db, session.user.id, session.session.id, input);
```

`POST /v1/ingest/devices` counts at most 4096 actual streamed UTF-8 bytes before decoding/JSON parsing, irrespective of absent/false Content-Length. Cancel overflow/aborted reads and a 5000 ms whole-body deadline; invalid UTF-8, JSON, schema or extra keys returns 400 without echoing inputs. Keep the bounded reader inline in this actual route. Authentication uses the real API; both creation and existing-ID return recheck exact session ID/owner and finite stored expiry in the write transaction. Sample server time at that row check after acquiring the transaction; never authorize with a pre-lock clock. Missing/malformed expiry is denial. A signout/reset committed before the check denies; signout ordered after registration leaves an inert row whose old-session future ticket is denied. Success is HTTP 200; conflict 409, invalid body 400 and missing/revoked session 401. The public response contains no session token.

Without a supplied registrationId, create once or return the existing nonrevoked natural-key row. With one, require an already existing nonrevoked exact owner/installation/ID match; a missing, foreign or mismatched ID performs no insert/rebinding. Any revoked natural-key row returns the same content-free conflict. Unique(user_id,installation_id) resolves the winner; use targeted insert-on-conflict, never catch arbitrary insert errors as duplicates. A selected new installation ID is not physical attestation or a hardware ban.

Snapshot request primitives before await. A single forward `control/008-ingest-devices.ts` creates `ingest_devices(id,user_id,installation_id,created_at,revoked_at)` with owner FK to Better Auth `user` ON DELETE CASCADE, unique `(user_id,installation_id)` and bounded identity checks. Registration does not create a paid group, tenant DB or free AI entitlement. No operationId, secret, general revocation API or separate replay table is necessary. Add required session/device types without changing historical auth migration. Mount through the existing handler; no index edit is needed. The messenger builder serializes before cookie retrieval, uses only validated configured HTTPS/loopback control origin with redirect rejection and explicit cancellation/currentness checks after body parsing, and verifies exact status-to-contract pairs. Protected installation provisioning and a paid UI/worker consumer are later prerequisites, not proved by these tests.

New source links resolve two distinct identities:

| Mapping | Authority and use |
| --- | --- |
| `(actor, network, accountId)` -> server canonical owner connection ID | Stable owner-source identity for tenant source/job writes across devices. Never pick the first phone's arbitrary native connection as canonical. |
| `(actor, registrationId, localConnectionId, durableLinkEpoch)` -> canonical owner connection ID | First-party native linked-account registration, scoped to that installation/link. Native runtime generation is a separate ephemeral read handle. |

The source-link registrar verifies real session/device owner and a current linked native account; server binding represents trust in the reviewed pinned native producer, not independent source-account attestation. Do not add a source-access approval flow or grant peers raw access. Relink retires the old link epoch and tickets; other devices on the canonical owner connection may remain active. A new epoch cannot reinterpret old observations. The exact native epoch hook and legacy handling are a prerequisite for this slice, described in section3.

## 2. Fixed reservation and worker transport

Proposed control `010-ingest-reservations.ts` (009 is now the implemented exact source-time migration) contains canonical owner connections, device source links, fixed slots, reservations and ticket grants. Each fixed slot records exact worker/Machine ID, volume ID, clean-resource generation and verified lifecycle state. A tenant has at most one active exclusive whole-worker reservation; several authenticated devices may join it, while each chat upload remains protected by the existing independent lease. No auto-expansion, unbounded wait queue or worker self-report that unlocks a slot.

| State | Admission | Transition authority |
| --- | --- | --- |
| available | May reserve exactly this verified clean slot. | Control, after external fresh-resource verification. |
| reserving | Denied until tenant fence and scratch activation agree. | Control reconciles bounded partial activation. |
| active | Only matching tenant, device/link, slot/resources/fence and unexpired session/ticket. | Control grant plus worker admission checks. |
| terminal / quarantined | Denied; old callbacks and sockets are fenced. | Durable terminal/replay metadata followed by control lifecycle. |
| replacing | Denied until old Machine/volume absence and a verified fresh pair. | External lifecycle results reconciled by control. |

`POST /v1/ingest/source-links`, `/v1/ingest/reservations` and `/v1/ingest/tickets` are proposed. Reservation input is bounded device/link/group/chat plus idempotent operation ID; the actor/session, canonical connection, resources and worker fence are server derived. Check exact active owner membership, entitlement, assignment epoch, group access revision and ready tenant. Provisioning/paused/unassigned requests are denied. All-mode future chats must first obtain an authoritative owner binding/assignment; a local feed sample is insufficient. Pool exhaustion returns 503 immediately, separate from per-chat lease conflict 409.

The response is `{reservationId, workerUrl, ticket, expiresAt}`. `workerUrl` comes from trusted fixed inventory, not a client URL. The opaque ticket is generated with cryptographic randomness, stored by SHA-256 digest, and scoped to actor, actual session, registration/link, allowed chat/group/assignment, canonical connection, reservation/fence and exact worker/volume/resource generation. Ticket issue requires real cookie authentication. Initial ticket duration is 60 seconds, socket/lease duration 30 seconds with explicit renewal, and reservation deadline 120 seconds; these are finite initial operating bounds to measure, not guaranteed completion times. A fresh ticket is obtained for reconnect; redemption consumes the grant atomically. Never put a Better Auth cookie or ticket into a URL/query.

The installed React Native `WebSocket` constructor forwards `{headers}` to its native module. `messenger/src/data/ingest.ts` presents only `Authorization: Bearer <ticket>` to the returned trusted WSS origin. It checks protocol/origin/path and bounded response contracts. HTTPS control cookie remains confined to the configured control origin, with explicit loopback development origin rules from the existing auth client. Actual TLS is required for a WSS claim; plain WS fixtures must be labelled plain WS.

The worker calls protected control `/internal/ingest/redeem` and `/internal/ingest/check` using a server-only ingest-RPC credential and exact configured control origin over TLS. That credential is scoped to these worker checks, never a Fly lifecycle credential or source secret; no public auth route accepts it. Control matches exact registered worker resources and fence, ticket/session row, device/link, group/assignment and deadline. Workers cannot choose arbitrary tenants. No private Better Auth API is used. Rotation replaces the server credential and closes old admissions; resource/session/link revocation still checks DB state. Resolve credential custody and entrypoint construction before this transport slice. Tests inject a finite external-resource fixture, not an auth bypass or product local reset mode.

`packages/ingest/src/server.ts` performs check **before upgrade and every lease/admission**. It derives `AuthenticatedDevice` from control's validated result, constructs `UploadBinding` itself, and invokes `acquireChatLease`/`admitStagedBatch`. Client lease/frame identities may identify an already granted lease; they cannot supply worker/tenant authority. Bounded frames are lease request, one batch declaration with exact v2 body, renewal/cancel and terminal lookup; retain the 1 MiB / 100 observation / 64 batch / 16 MiB scratch limits. One outstanding batch per socket supplies backpressure; oversized/invalid frames close without raw error echo. Bound outstanding control RPCs and cancellation. Recheck current control authorization before inference and derived publication; a disconnect/expiry stops new admission without rewriting an earlier receipt as success or failure.

## 3. Native closed windows and local eligibility

Use an unfiltered account observation union rather than the display reader. In one actual SQLite transaction, close at most 100 existing ordered identities after the supplied account cursor and persist one metadata-only window row:

```text
windowId, localConnectionId, network, accountId, durableLinkEpoch,
after, through, memberCount, identitySetDigest, closedAt
```

[Plan029](029-native-observation-windows.md) implements native migration009 and `Store.OpenUploadWindow/ReadUploadWindow/ListUploadWindows` as the reviewed Store-only prerequisite. Guarded Runtime/Expo/shared-schema readers and the actual uploader remain unimplemented. Its versioned digest uses ordered immutable sequence/event/source identity/kind fields. Event part/revision are exact present stored strings, including empty and `0`; the earlier absent-versus-empty distinction cannot be reconstructed. Removal part/revision are NULL. It excludes text/media, later qualified original time, observation time and a later tombstone successor. Re-query the exact interval and verify count/digest on restart. Current `SaveInbound` inserts identity or binds qualified time; `SaveRemoval` inserts a new shared sequence and scrubs text/media while retaining original identities. Prove every production deletion/rewrite path before relying on this one-row invariant. If identities disappear or change, return unknown coverage rather than false completion. Do not add a duplicate member archive unless that invariant demonstrably fails and the revised design is reviewed.

An original suppressed from display is still an obligation. Resolve its exact durable parent removal successor, even if that successor is later than the window, and require corresponding server invalidation/barrier outcome before terminalizing an accepted original. Missing row is never deletion evidence. Bodies/media remain scrubbed; no raw retry backup is introduced. A global SQLite sequence gap can belong to another account and proves no completeness.

**Epoch gate:** native pairing persists a Bridge login before Runtime receives its completed step. Plan027 now captures a restricted first-pair marker and stamps new Store writes transactionally; Plan029 closes retained identities under their historical row epoch. Neither marker nor saved login certifies a current source connection. Runtime still has no reviewed unlink/retirement path, and later callbacks after login deletion can inherit an old retained epoch. Specify the actual guarded producer/read lifecycle and login retirement before registering production source links. Existing/legacy rows without proved link provenance remain unknown. No dependency patch, extra deprecated accessor, invented logout hook or inferred chronology is approved. This gate does not block the session/device slice.

Read-only lifecycle review found a SQLite user_login INSERT/DELETE trigger could observe new persisted links atomically, but startup reconnect precedes installation and pinned remote WhatsApp logout does not delete that row. Trigger adoption is not approved and would not resolve logout/currentness. Keep this as an alternative needing a complete lifecycle design.

Native closed-window discovery and AI completion are distinct. App `messenger/src/data/ingest-pending.ts` uses a protected local SQLite metadata table scoped to configured control origin, authenticated owner, installation/link, window, eligibility revision and batch. It stores no raw body or attachment backup. Opening a native window commits first; on crash before app bookkeeping, `ListUploadWindows` recovers it. App discovery advances only after bounded per-member eligibility/pending bookkeeping is durable. Free/unassigned/unsupported observations remain local deferred entries; no free/unselected content **or identifiers** are uploaded for a census. New paid selection re-enumerates retained observations for that chat from a proved bound or zero under the new assignment revision. No permanent exclusion or account-wide AI watermark follows from local deferral.

Pending eligible records freeze encoder version, observation identity set, batch ID and expected byte digest. Current qualified original data is encoded as the existing v2 body. A changed encoding/time binding requires a new batch ID and exact reconciliation; never replay different bytes as the same batch. A deleted body is replaced by its proved successor/invalidation disposition, never restored. A terminal receipt clears only the exact owner's origin/link/window/batch record; a late group result cannot overwrite the owner/chat composer.

## 4. Source admission policy and cross-device replay

| Observation | First policy | Limit |
| --- | --- | --- |
| Ordinary WhatsApp text first message with qualified `originalMessageAt` | Eligible candidate after exact owner/account/chat/part mapping and source claim. | Pinned `sourceOriginalMessageAt` checks ordinary raw callback, matching wrapped IDs/time/addressing and rejects history/edit/unavailable/newsletter. This is tested synthetic producer provenance, not real-source currentness or whole-history proof. |
| WhatsApp original time null, history or ambiguous late part | Local deferred/nonterminal. | Never invent time from `observedAt`, local order, Bridge original-target time or CAS generation. |
| Observed WhatsApp DeleteForMe with exact mapped native target | Owner/account-local whole-parent tombstone candidate. | Not global revoke or part deletion. Public queue can lose unknown targets/failed writes; full-sync/action provenance is not retained. Unsupported/relink ambiguity remains unresolved. |
| WhatsApp edits, Meta, media and unexpected native variant | Deferred/nonterminal pending their reviewed producer/preprocessing semantics. | Valid v2 contract is not a capability. Current ReadEvents emits message/edit/delete; contract-permitted status/coverage is not a current emitted obligation. |

Canonical source revision identity is separate from exact CAS operation identity. Existing CAS payload contains local connection, fence, expected generation, sourceRef and observedAt; another device's operation can differ despite observing the same source. Introduce one tenant `source_revision_claims` key over canonical owner connection, full chat/message/absent-or-exact part/revision/kind. The unique claim identity excludes the fixed normalized semantic digest: that separate value checks equality or conflict for one identity, so different content cannot create two accepted claims for the same revision. [Plan034](034-first-original-source-admission.md) resolves the selected first-original specialization and its exact replay requirements. Claim and source CAS result are atomic; replay links another device's observation to that exact source result without applying the mutation again. Same revision key with conflicting admitted fields stays unresolved; do not invent a revision or choose an arrival winner as newer. A digest detects equality/conflict, not source authorship, chronology or confidentiality against guessed short messages. No raw transcript enters durable metadata.

Preserve [Plan025](025-source-change-owned-input.md)'s owned snapshots, validation precedence and exact existing operation payload. For a delete-first/late-original/changed-part case lacking source ordering proof, do not reactivate or ACK by local arrival. Per-network/currentness review gates those jobs. A supported deletion is scoped to the owner's evidence and existing memory invalidation semantics, never a claim that peers' source messages vanished.

**Precision prerequisite:** [Plan028](028-source-time-precision.md) now preserves exact nine-digit source instants in tenant intents/heads and control cache barriers, comparing payload and exact time through replay and settlement. Legacy NULL precision remains unknown and strict replay can conflict. Existing millisecond day projections and payload bytes remain unchanged. Future source-claim metadata still needs its reviewed semantic digest/currentness/chronology producer; this storage prerequisite does not qualify native observations or broaden CanonicalUtcInstant.

## 5. Durable required work and terminal disposition

Use forward tenant migrations, keeping historical migrations intact. Reuse existing source/processing receipts rather than a second generic event framework. Exact schema review must settle these relationships before this slice:

| Durable relation outside scratch | Key / required fields |
| --- | --- |
| Source claim | Canonical revision key, semantic digest, exact source-change operation/result ref and parent generation. Atomic with actual source mutation. |
| Observation obligation | Device/link/window/event and exact sequence; canonical source claim, batch relation, metadata digest, pending/terminal disposition. Different devices retain separate ACK obligations. |
| Batch membership | Batch ID, native window and fixed ordered member digest; bounded member links. No raw body. |
| Required work | Observation/job/kind many-to-many; frozen admitted source revision set, source-day bounds, extraction/classification/regeneration version. Zero/one/many jobs per observation and many observations per job. |
| Funded job and attempt | Tenant-deduplicated deterministic job key, first authorized funding group and assignment/access revision, exact input/model/prompt versions, pre-dispatch claim, bounded attempt/deadline and known/unknown usage outcome. |
| Terminal disposition | Observation + exact required receipt references; batch receipt only when every declared member is terminal and control barriers are settled. Zero required model jobs still requires the actual source/invalidation outcome. |

First funding claim precedes inference. `processing_receipts.funding_group_id` after inference is insufficient. Select the requesting active assigned group's claim transactionally and freeze it; do not transfer charge after revocation. Concurrent reuse must follow tenant claim identity, not group-owned extraction copies. Keep aggregate usage accounting without retroactive billing. Bound attempts; an unknown provider result does not trigger an automatic fresh paid call. No paid call is necessary for this plan's synthetic integration.

Required-work sealing distinguishes a known zero-job observation from one whose jobs have not been enumerated. Replyability is a mutable current projection, not an immutable classification receipt; its write and terminal job outcome need atomic linkage. The authoritative funding claim belongs in control alongside current group authorization; owner attempts/receipts reference its exact winner across the separate DB boundary. Do not repurpose the transaction-local processing_receipts pending row as a durable pre-inference attempt. Resolve these write points before the terminal slice.

The executor constructs evidence from admitted current refs and authorized transient text, freezes an exact bounded source-revision-set job, resolves actual previous/next/offset/ID/search/date/date-range context through the shared bounded WSS toolset, and checks complete-for-job coverage. A chunk is not an entire source day/history claim. Missing context, media normalization, unsupported chronology or unassembled prior memory/calendar heads gates that job. Do not inject a ready packet or hard-code a deterministic result in production. Existing `admitMemoryExtractionPacket`, `extractOpenAIMemory`, validation, `TenantWriter.commitMemory/commitNoMemory` and `recordReplyability` must be called; fake provider transport returns protocol responses only. Memory/no-memory outcomes and positive/negative classification must have actual committed metadata. A memory candidate may require more than one extraction job/receipt; preserve declared cardinality rather than equate one batch with one memory.

`prepareSourceCacheBarrier -> TenantWriter.commitSourceChange -> settleSourceCacheBarrier` crosses two DBs and stays fail closed. Source claim/observation links must commit with the source receipt or reconcile by exact durable IDs before subsequent work. After tenant commit but before control settlement, shared reads remain denied. [Plan031](031-source-change-rejection-recovery.md) now implements the reviewed narrow rejection rule: only a provably final CAS denial recorded in the decisive tenant transaction can settle the exact barrier as rejected. Exact replay proves one matching committed or rejected receipt and terminal-state parity. No-receipt, future-generation and stale-fence outcomes remain pending/quarantined without ACK; broader abort/handoff remains gated. A rejected barrier conveys no observation/job terminal outcome. Actual no-memory and classification writes are still source/fence checked. Late source changes invalidate old jobs/results and schedule authorized corrected work with a new exact job identity.

Terminal lookup survives destroyed scratch: control authenticates exact owner/device/link, resolves the registered owner DB and reads its metadata through a bounded service. Never let caller choose DB URL. Verify batch digest, member identities, required source/derived/classification receipts and settled control barriers. Return committed only after these checks; otherwise pending, reupload_required, unsupported or unknown coverage as appropriate. Expired upload capability does not invalidate a previously durable receipt. Lost ACK returns the same terminal result without inference or mutation replay.

## 6. Failure and lifecycle table

| Failure | Required state / recovery |
| --- | --- |
| Wrong/revoked session, actor/device/link, provisioning/paused group, unassigned chat | Deny before raw admission. Preserve local eligibility/pending metadata for recheck. |
| Pool exhausted, chat locked, expired lease, stale worker/volume/fence | Bounded distinct refusal; preserve pending replay. No implicit queue or authority from client fields. |
| Disconnect / temporary received / lost staging response | No terminal ACK. Replay exact bytes if available, or request reupload on fresh scratch. |
| Suppressed original after durable owner-local removal | Exact successor + actual invalidation/barrier outcome; no body backup or missing-row success. |
| Unsupported variant, unknown time, legacy/relink ambiguity, changed window digest | Unknown/deferred; discovery can continue after durable local bookkeeping, eligible AI completion stops. |
| Prepared barrier + rejected CAS without source receipt | Pending barrier/quarantine; no invented rejection receipt, unsafe settle or ACK. |
| Provably final CAS denial + exact durable tenant rejection | Plan031 settles only the matching barrier as rejected after receipt verification; no observation/job ACK or restoration of purged suggestions. |
| Partial required jobs, stale source, candidate:null without commit, unknown attempt | Nonterminal; source/currentness reconciliation and bounded attempt policy required. |
| Tenant receipt committed, control settle/terminal result lost | Reconcile exact IDs/digests, keep shared reads denied until settled, then return exact original disposition. |
| Success/fatal/crash or partial activation | Fence old generation, cancel/close admission, preserve content-free outcome/replay state, quarantine old resources. |
| Destroy/recreate uncertainty or late callback | Remain unavailable. Only exact old Machine+volume destruction and verified fresh pair can unlock production slot. |

Synthetic finite external lifecycle tests may drive actual control/tenant/scratch transitions and fail each boundary. They do not prove production Fly destruction, local SQL/file erasure or a clean resource reset. No product local-worker/fallback mode, worker self-certification or indefinite retention is allowed. C73 keeps Fly provisioning/reset proof unrun. Production entrypoint activation/recycle remains gated until its real lifecycle adapter and resource proof exist.

The existing independent-handle libSQL failed-BEGIN/COMMIT race remains an unchanged acceptance failure under C88. Serialized single-handle passing fixtures cannot establish contended exactly-once guarantees. Do not add a hidden serialization flag, replace the client, weaken the test or patch a dependency. Mark affected concurrency claims open.

## Resolved implementation order and files

1. **Real-session device prerequisite.** Add bounded ArkType registration schemas in `packages/contracts/src/control.ts`; forward migration008 and typed session/device rows in `packages/storage/src/control.ts`/`migrate.ts`; implement owned-input registration in `packages/control/src/ingest-devices.ts`; mount the actual route in `http.ts`/`index.ts`; add the cookie request builder to `messenger/src/data/control.ts`. Real-auth tests use captured synthetic email, exact public client and actual handler, including expiry/reset/signout/foreign registration/body bounds/lost-response replay. This is contract/service evidence, not a completed UI ingest milestone. Do not add eager sign-in registration or a premature UI flag.
2. **Native source-link/window prerequisite.** Settle actual epoch hooks and immutable-row invariant first. Implement native forward schema/methods, runtime guards, `messenger/modules/connector-runtime/index.ts`, `messenger/modules/connector-runtime/ios/ConnectorRuntimeModule.swift` and `messenger/modules/connector-runtime/android/src/main/java/com/telephone/connectors/ConnectorRuntimeModule.kt` and shared connector contracts, then the actual `messenger/src/connectors/runtime.ts` reader. Go tests exercise real SaveInbound/SaveRemoval, restart, scrub, replay, late writes and page size. Epoch ambiguity gates links rather than blessing legacy evidence.
3. **Actual paid action and control reservations.** Implement reviewed source-link/slot/ticket schema and `packages/control/src/ingest-reservations.ts` with real handler wiring. Add metadata-only pending data and `messenger/src/data/ingest.ts`; compose only an active paid owner-chat action in `MessengerHome`. Free/unselected IDs remain local; later assignment re-enumerates. Actual App session/origin and native current handle feed this caller. Reject stale actor/group responses without modifying the composer.
4. **Authenticated worker.** Add `packages/ingest/src/server.ts`, config and entrypoint only with concrete fixed-resource/controller construction; no unused coordinator or always-fail provider. Connect real ticket redemption/checks, scratch initialization and existing leases/staging. Actual local TLS/WSS test enters the messenger transport. Test two devices same chat, distinct chats one reservation, wrong actor/link/resources/fence, capacity, cancellation, reconnect and frame bounds.
5. **Source/job/terminal writers and executor.** Add reviewed forward tenant schema, narrowly typed owned transactions, source claim normalization and exact required-work declarations. Connect existing memory/replyability/context/provider transport and source-cache barriers with actual writer receipts. Test zero/one/many jobs, shared jobs, source conflict/deletion, no-candidate, classifications, funding-before-dispatch, revocation, unknown attempt, stale result and lost ACK.
6. **Lifecycle and evidence.** Fixed finite external lifecycle test proves partial activation, crash, old callback rejection, quarantine and exact receipt/reupload recovery. Actual production activation/reset stays gated by C73. Run focused Go, Bun, TLS/WSS, shared Hermes and iOS 26.5 simulator cases, required lint/typecheck/lint tests/builds and canonical tests; preserve the strict libSQL failure. Restore the normal signed app after any synthetic harness.

For each slice, record its reviewed snippets, exact filenames and evidence before proceeding to the next dependency. Native epoch/source chronology, shared context, attempt/terminal schema and real lifecycle remain explicit implementation prerequisites; their open review does not block the independent device slice. Consult the senior first, then the planning sibling with concrete pickable proposals. Owner decisions are required only for an actual architectural contradiction, unusual workaround/patch, custody change, additional raw retention, production local reset, unsupported native accessor or action outside source/cloud/money authorization. Send remains gated under [Plan024](024-native-send-route-proof.md); this plan introduces no source-send feature.

## Device prerequisite execution

Implemented section1 after senior/planning-sibling review. Migration008, typed pinned session/device rows, the real handler route, owned transactional registration and the cookie client are wired. Existing handler database parameter now declares write intent because it performs the registration transaction; no index edit was required. Stored expiry must round-trip to the pinned millisecond ISO representation and be finite/future at the post-read server clock. Natural-key creation uses targeted conflict handling; supplied unknown/foreign/revoked identities cannot create or reactivate. Body reads use actual byte count, fatal decoding, cancellation and the whole-body deadline. Abort after admission may still commit an inert row; natural-key retry recovers it.

Real Better Auth service tests cover first/lost-response/new-session replay, two live sessions, mismatched/foreign/missing identities, revoked rows, expiry held across a transaction read, malformed/deleted sessions, password-reset/signout denial, caller mutation during awaits and streamed overflow/invalid UTF-8/abort. Client tests cover cookie/origin/redirect policy, exact status/schema pairs and cancellation/owner switch after parsing. Migration upgrade preserves prior auth/control rows/history, FK integrity and unique owner/installation identity; owner deletion cascades.

Canonical local suite: **355 pass / 1 unchanged strict libSQL failure, 3381 assertions across 54 files**. Required lint, root/mobile types, six lint tests/192 assertions, formatting/diff, contracts/backend builds and built smoke1/5 pass. The new tests are registered in the explicit canonical command; no paid runner was added. Actual signed iOS26.5 Hermes harness passed **4 valid / 10 invalid** schemas. Normal app rebuilt/restored/launched as PID68550; Chats, zero accounts and absent harness verified. No native export, dependency, provider/source/cloud action or allowance change occurred.

This proves real-auth registration service/client contracts. It does not prove protected installation provisioning, a paid uploader/UI consumer, native link lineage, WSS, source normalization, job terminality or production reset. Sections2–6 remain proposals; next senior work is a narrower fresh-first-pair lineage boundary and exact source precision. Canonical suggestion resolution remains open: raw group JID alone is insufficient while sender PN/LID and part equivalence across receivers are unproved. No client-authored target mapping, account-specific cache fallback or cosmetic suggestion status was adopted.
