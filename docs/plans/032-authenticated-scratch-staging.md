# Authenticated scratch staging

Status: implemented after principal approval of the conventional staging slice and explicit boundaries under C72/C77, 2026-10-02, Asia/Kuala_Lumpur. Senior reviewed the incorporated clarifications and implementation diff. Local evidence is recorded below; C88 and Mac UI proof remain open. [Plan026](026-authenticated-observation-terminal-flow.md) remains the enclosing caller/terminal plan. The completed Plan030 preparation and Plan031 rejection recovery are prerequisites, not upload authority.

## Outcome and boundaries

Implement one explicit active paid owner-chat action through real Better Auth control, an exact exclusive resource reservation, a one-use ticket, authenticated WSS, a guarded native producer and the existing scratch lease/staging transaction. The result is temporary `received`, with **“Received temporarily. AI processing is unavailable.”** It cannot clear an observation obligation or advance an eligible AI watermark. Raw source values never enter React state, control storage, logs or a durable device backup.

Product inventory starts empty. There is no inventory seed route, local pool mode, reset substitute or timeout-to-available transition. Product activation remains closed until the actual external resource/lifecycle authority can verify fixed resources and perform I13 destruction/replacement. Named integration tests may construct one finite external-resource fixture and seed its verified metadata. Fixture shutdown/file cleanup is not Fly or physical-media evidence.

No provider/source/cloud action or spending is required. Canonical suggestion identity, source normalization/CAS claims, funded jobs, inference, classification, terminal receipts, source ACKs, shared context tools and Fly reset are later increments. C88's independent-handle transaction failure remains unchanged.

## 1. Resolved files and order

| Order | Files | Concrete consumer |
| --- | --- | --- |
| 1 | `packages/contracts/src/control.ts`, `packages/contracts/src/ingest.ts`, `packages/contracts/src/upload.ts` | Real control handler, worker and messenger request builder validate the same bounded shapes. The pure upload module owns the byte cap/SHA shape shared with native envelopes, avoiding an ingest↔connector import cycle. |
| 2 | `packages/storage/migrations/control/012-ingest-reservations.ts`, `packages/storage/migrations/tenant/010-ingest-fence-claims.ts`, `packages/storage/src/control.ts`, `tenant.ts`, `migrate.ts`, `packages/control/src/tenants.ts` | Actual reservation activation establishes an idempotent owner fence and preserves exact crash recovery metadata. |
| 3 | `packages/control/src/ingest-reservations.ts`, `ingest-worker-credentials.ts`, `config.ts`, `http.ts`, `index.ts` | Public reservation/ticket and protected activation/redemption/admission handlers; actual constructors use server-owned configuration and Turso/openTenantDatabase. |
| 4 | `packages/ingest/src/config.ts`, `server.ts`, `index.ts`, `scratch.ts`, `chat-leases.ts`, `packages/ingest/migrations/004-authenticated-staging.sql` | Actual worker activation, authenticated WSS and atomic lease/staging/replay. Build the real ingest entrypoint through root scripts. |
| 5 | `messenger/modules/connector-runtime/go/mobile/whatsapp_source.go`, `paid_chat_upload.go`, `runtime.go`; `go/localmatrix/paid_chat_upload.go`, `upgrades/011-paid-chat-upload.sql` | The actual uploader consumes bounded native body bytes only after reservation/ticket/lease; persist only batch identity/replay metadata. |
| 6 | `packages/contracts/src/connector.ts`, `messenger/modules/connector-runtime/index.ts`, `ios/ConnectorRuntimeModule.swift`, `android/src/main/java/com/telephone/connectors/ConnectorRuntimeModule.kt`, `messenger/src/connectors/runtime.ts` | Consumed typed native read and local pending-result operations, with platform signature parity. Android source changes receive static review only. |
| 7 | `messenger/src/data/ingest.ts`, `messenger/src/features/chats/MessengerHome.tsx`, `messenger/src/features/conversation/RecentConversation.tsx` | Explicit Upload action, finite cancellation, temporary state and metadata recovery; no navigation warming. |
| 8 | Existing contract/control/ingest/native/messenger suites plus `tests/integration/authenticated-staging.test.ts`; root canonical/build scripts | Real-session and TLS WSS composition, separately labelled native fixture and simulator evidence. |

Actual constructor fallout includes `tests/control/http.test.ts`, `auth.test.ts`, `ingest-devices.test.ts`, `ingest-source-links.test.ts`, `config.test.ts`, messenger composition fixtures and `tests/toolchain/backend-smoke.test.ts`: pass the concrete reservation service/private configuration, never an optional or always-deny substitute. Update all actual three-argument handler callers. Control uses the existing `TURSO_ORGANIZATION`, `TURSO_GROUP`, `TURSO_GROUP_API_TOKEN` configuration names plus distinct `INGEST_RPC_SECRET`; no provider credential aliases.

Do not expose a native raw API in UI before the worker staging consumer is present. Each code hunk serves an actual route, state transition, producer or caller. No new generic coordinator, compatibility flag or test-only product accessor.

## 2. Control authority and immutable resource credentials

The public request snapshots all values before awaiting. Actor/session derive from the real cookie, never input. Recheck the persisted exact session/owner and canonical finite expiry after entering the transaction, then the nonrevoked protected device registration, exact source link and owner connection, active paid group/entitlement/membership, exact owner assignment and access/rule/assignment revisions, and both ready tenants. Preparation links remain inert declarations; the trusted native producer separately performs currentness before raw emission.

`upload.ts` holds `MAX_UPLOAD_BATCH_BYTES` and strict `HexSha256`; both ingest and connector import them directly. Ingest re-exports the existing cap for current callers. It imports native cursor/text bounds as today, while connector never imports ingest; this prevents a top-level schema initialization cycle. No runtime/library/dependency switch.

Reservation and ticket issuance are separate:

```ts
// packages/contracts/src/control.ts; ArkType supplies inferred types.
export const ReserveIngest = type({
  "+": "reject", operationId: OpaqueId,
  registrationId: OpaqueId, sourceLinkId: OpaqueId,
  groupId: OpaqueId, chat: CanonicalChatRef,
  connectionGeneration: LocalSourceInstanceId,
  expectedAccessRevision: SafeNonnegativeRevision,
  expectedRuleRevision: SafeNonnegativeRevision,
  assignmentId: OpaqueId, assignmentEpoch: SafeNonnegativeRevision,
});
// IssueIngestTicket repeats the exact scope and adds reservationId.
// It returns a new random bearer, never a persisted/plaintext prior ticket.
```

`POST /v1/ingest/reservations` has an 8192-byte streamed fatal-UTF-8/JSON bound and 5-second body deadline. It returns strict `reserved`, `reservation_pending`, `not_authorized`, `access_changed`, `operation_conflict`, `reservation_unavailable` or `ingest_pool_exhausted`. HTTP pairs: success200, pending/conflict/unavailable409, authorization403, exhaustion503; missing/revoked authentication401, malformed input400. `reserved` echoes the exact authorized scope and reservation deadline/resources/fence metadata, but contains no ticket. Do not echo private input in errors.

First resolve the tenant's existing reserving/active/quarantined reservation; a busy chat never allocates another worker. A random client operation ID is bound to the exact owned request payload. Lost response returns the same reservation identity without extending its original deadline. A changed payload conflicts. An expired/quarantined reservation cannot be bypassed by changing operation ID. No indefinite queue/retry.

Control012 adds `ingest_reservation_requests`: unique `(actor_id,operation_id)`, exact owned request payload, reservation FK and creation time. Each accepted session/device/group/chat request retains its own scope and maps to the same occupied tenant reservation; never overwrite the first request when a second authorized request joins. Same operation/payload replays; changed scope conflicts. Joining allocates no worker and extends no deadline. Recheck each request's current authority for its ticket/admission; the reservation is not permanently limited to its first group/chat/session.

Hard work bounds: at most128 total accepted request/ticket/stage-admission rows per reservation, with subcaps32 distinct requests,64 tickets and64 stage admissions. A monotone reservation counter is checked/incremented in the same transaction as each new row; exact idempotent row replay does not increment. Consumed/expired rows still count. Socket identity stays on its one-use ticket row, so reconnect cannot create an uncounted history relation. Scratch caps lease operations64 and admission claims64 per reservation; native pending batch identities64 per reservation (each at most100 member metadata rows). Exhaustion returns `attempts_exhausted`, preserves pending obligations, and has no automatic retry loop. These are initial operating work bounds, not group/member/device limits.

Control012 stores:

- Fixed slots: slot/worker/Machine/volume IDs, resource generation, exact trusted HTTPS worker origin/WSS path, independently verified clean-resource receipt/time, lifecycle authority identity, credential digest and state `available|reserving|active|quarantined|replacing`. No product insert path in this slice.
- Reservations: ID, tenant, operation/request identity, exact slot/resource tuple, state `reserving|active|quarantined`, nullable fence until owner claim, created/deadline times and activation receipt. Unique occupied tenant and slot; no expired row becomes available automatically.
- Scope grants/tickets: exact actor/session/device/link/canonical connection/group/chat/revisions/native connection-generation and reservation/resource/fence snapshot, random ticket SHA-256, absolute expiry, nullable consumed socket ID/time. Never store plaintext bearer.
- Stage admissions: immutable exact operation declaration, trusted grant/socket/resources/lease, source-window/subset/encoder identity, body SHA-256/length/count, issuance and absolute deadline. No raw text/media/search/provider values.

The actual control constructor requires a separate `INGEST_RPC_SECRET` master, not AUTH_SECRET, source or Fly credentials. HMAC-SHA256 input is UTF-8 `JSON.stringify(["telephone.ingest-worker.v1",slotId,workerId,machineId,volumeId,resourceGeneration])`, output lowercase64 hex. Only that derived value enters the corresponding worker's private immutable configuration. Control matches its SHA-256 to a server-held slot-generation row, compares the current derived value in constant time, and derives resources from that row. Caller fields only assert a match; they do not choose another tuple. Rotation/replacement invalidates the old credential; no grace flag. The helper has actual outbound-activation and inbound-RPC consumers.

Actual constructor fit:

```ts
// packages/control/src/index.ts; values are validated private configuration.
const provider = createTursoProvider(config.turso);
const ingest = new IngestReservationService(
  db, provider, config.turso, config.ingestRpcSecret,
  (database: r<TursoDatabase>, token: string) =>
    openTenantDatabase(`libsql://${database.hostname}`, token),
  fetch, config.baseURL,
);
const handle = createControlHandler(auth, db, new GroupService(db), ingest);
```

The service always queries real control012 rows; it does not receive an always-unavailable resource provider. `config.turso` requires the existing fixed organization/group/management-token fields; the server DB opener is never supplied by a public request. The future separate Fly manager alone may insert/refresh `lifecycleAuthorityId`, independent verification receipt and exact verified slots. This slice adds no manager/seed route and performs no Fly operations. Empty inventory is a functioning finite exhaustion path in the actual executable service, not an enable flag. A missing verified lifecycle receipt makes a slot ineligible. The production received path therefore stays closed under C73; the named external-resource fixture can exercise the same real service/transports with its finite verified row.

Authenticated empty-inventory exhaustion and registry mismatch precede provider inspection/mint/open, owner-fence CAS and native raw access; physical mismatch precedes slot allocation/fence CAS. The resolver never invokes provider.create. Coalesce activation/reconciliation for one exact reserving tuple into one bounded server-owned in-process promise, with the persisted exact control state as authority; caller cancellation does not cancel that reservation attempt or multiply work. The reservation deadline and phase timeout fence every awaited result before any later control dispatch/write. A timed-out result cannot mark control active. Local HTTP cancellation cannot prove that a sent activation failed to reach its worker: the worker rechecks the exact control reserving tuple and absolute deadline immediately before opening scratch, and an uncertain/lost result stays reserving or quarantined for exact resource reconciliation. Process restart reconciles persisted metadata or quarantines, not a promise cache. No remote-stop/erasure claim follows from cancellation.

Order for first allocation: transaction checks current scope, registry10 and a verified available candidate without taking it; empty inventory exits with zero provider calls. Resolve and verify the physical owner DB before the decisive control slot/reservation CAS, then recheck scope/registry/candidate in that transaction. A physical schema9/registry10 mismatch denies before slot allocation or fence advancement; registry9/physical10 denies before provider access. The existing occupied reservation path rechecks its own exact state separately.

The worker constructor is similarly concrete: `readIngestConfig(process.env)` validates immutable worker/Machine/volume/resource-generation, scratch directory, derived credential, exact TLS control origin and server TLS key/certificate file paths; `createIngestServer(config, fetch)` builds the real activation/WSS handlers. `packages/ingest/src/index.ts` starts that server unassigned, handles SIGINT/SIGTERM/absolute reservation expiry, closes all sockets/DB references and emits only a content-free listening/startup result. It never obtains Fly or user/source credentials, chooses a tenant from environment, registers capacity or reopens nonempty old scratch. No product local-worker fallback.

Worker RPC uses Authorization header, exact configured TLS control origin/path, redirect rejection, finite byte/time bounds and content-free failures. No secret or grant enters a URL, error, log, native store or UI state. Public cookie routes never accept this credential.

## 3. Owner fence, activation and crash reconciliation

The ordering is mandatory: **control reserving → owner fence → scratch activation → control active**. Ingest requirements explicitly require the owner generation before uploads. Do not substitute the provisioning claim fence or defer owner activation to a future executor.

The service's actual server-only owner resolver reads the ready `tenants` registry and matching committed provisioning receipt. It uses the existing fixed-org/group Turso provider to inspect that exact registered name and mint its short-lived SQL credential; validate provider ID/name/hostname/group and registry receipt. Open the resulting trusted libsql URL with `openTenantDatabase`, then verify exact `tenant_identity` and physical schema/manifest. No caller URL/name/token is accepted. A named integration fixture supplies only the external provider transport and trusted local DB opener; identity/manifest/CAS paths stay real.

Tenant010 adds immutable fence claims keyed by reservation ID, containing exact tenant/database/resource tuple, allocated generation and recorded time, with generation uniqueness. In the decisive owner transaction, require its identity, replay the same exact claim only if the live fence still equals its generation, otherwise conflict. For a new claim CAS current `worker_fence` to its safe-integer successor and insert the full claim in the same commit. Different tuple with same reservation conflicts. No decrement/reuse/rollback claim. Append migration010 and exact readiness version10/manifest; physically downgraded nine is not ready.

Existing ready schema9 tenants have no implicit upgrade route: the provisioning runner returns `already_ready` before opening their DB, and readiness confirmation accepts only pending tenants. This slice denies reservation/upload when the control registry is not version10, even if an operator has physically migrated that owner DB. Fresh pending provisioning uses version10 normally. An explicit serialized ready-tenant upgrade/manifest-refresh operation is a recorded follow-up gate; do not silently migrate or stamp an existing ready tenant from the reservation resolver. This keeps the staging slice bounded until that separate operation is reviewed.

```ts
// Consumed by IngestReservationService activation, not a free helper API.
const claim = await establishIngestFence(ownerDb, ownedReservation);
// Re-read control exact reserving state, scope and remaining deadline.
await recordExactFence(controlDb, ownedReservation, claim);
const activation = await activateExactWorker(ownedReservation, claim);
// Only then transactionally recheck all authority and receipt before active.
```

These snippets show ordering; the implementation stays within the resolved reservation service and actual HTTP transport. It must not imply a distributed transaction. Every external call uses copied values; every later control step rechecks the same reservation/resource tuple, session/scope and deadline.

The worker starts unassigned. Its constructor captures exact worker/Machine/volume/generation, dedicated scratch directory, derived generation credential and TLS/control origin. `/internal/activate` validates that credential and obtains an exact control-confirmed reserving activation before touching scratch. Require the configured scratch directory to be fresh/empty and all scratch artifacts to remain within it; no deletion to manufacture cleanliness. Existing same-fence active scratch is not a fresh-volume proof. The first activation opens the real database; an exact in-process lost-response replay returns only that same verified activation metadata. After process restart, nonempty scratch refuses new activation. External clean-resource proof remains control-owned, never worker self-certification.

| Crash cut | Recovery |
| --- | --- |
| Before control slot CAS | No allocation. |
| After control reserving, before owner claim | Reconcile same operation/tuple; no grant. |
| After owner CAS, before control fence record | Read exact immutable owner claim/current fence; record only same tuple or quarantine. No fence rollback. |
| After scratch open, before activation response | Bounded exact in-process activation lookup; if unknown/restarted/mismatched, quarantine. Never open old scratch as clean. |
| After activation receipt, before control active | Recheck exact owner claim, scratch/resource receipt, scope and deadline; otherwise quarantine. |
| After active, before public response | Recover same reservation; issue a separate fresh ticket. |
| Missing/expired worker, failed or uncertain activation | Deny admission, quarantine exact resources and retain content-free recovery metadata. No unlock without I13. |

Reservation duration120 seconds is absolute from first allocation, never extended by reconnect/tickets. At expiry the worker closes admissions/sockets and terminates its process; control quarantines independently if unreachable. This is stopping admission, not completed resource destruction or raw erasure. Product remains unavailable without a real lifecycle authority that can destroy the exact Machine/volume and verify replacement. Tests use a bounded external fixture lifecycle and retain that limitation visibly.

## 4. Ticket, socket, lease and stage admission

`POST /v1/ingest/tickets` rechecks the full actual session/scope/active reservation/owner-fence agreement. Generate 32 cryptographically random bytes, encode lowercase64 hex, hash for storage. Ticket duration60 seconds capped at reservation deadline. Redemption atomically consumes one grant and creates a server-generated socket ID; a spent/lost upgrade ticket is abandoned, followed by a fresh cookie-auth ticket. Ticket issuance never reallocates or extends the reservation. Initial bounds: eight outstanding unconsumed grants and four live sockets per reservation, one RPC/frame operation per socket, no unbounded waits. These are operating work limits, not group/member limits.

WSS worker origin/path comes only from fixed verified inventory. Require hostname distinct from control auth hostname; pinned Better Auth configuration uses host-only cookies. The worker rejects any Cookie header before upgrade. Messenger supplies only native WebSocket Authorization bearer, never control cookie/query ticket. Validate origin/path/protocol, scope echoes and certificate trust; no bypass. Socket duration30 seconds capped at reservation deadline. This slice uses fresh sockets/tickets for reconnect instead of indefinite socket renewal.

The worker derives `AuthenticatedDevice` and chat/binding from the trusted redeemed control grant. Frames can identify/match a lease or batch; never provide actor/tenant/resource authority. Before upgrade and each lease/stage operation, use protected control RPC. The real Bun handler enforces HTTP1 upgrade, payload/in-flight/backpressure limits and finite deadlines before decoding; invalid/oversize/binary-in-wrong-state closes without raw echo.

```ts
// packages/contracts/src/ingest.ts: declarations are metadata, not authority.
export const StageDeclaration = type({
  "+": "reject", version: "1", kind: "'declare'",
  operationId: OpaqueId, batchId: OpaqueId,
  leaseId: OpaqueId, leaseGeneration: SafeNonnegativeRevision,
  scopeId: LocalPreparationCursor, windowId: LocalRecentSequence,
  windowAfter: LocalPreparationCursor, windowThrough: LocalRecentSequence,
  windowIdentityDigest: HexSha256,
  subsetAfter: LocalPreparationCursor, subsetThrough: LocalRecentSequence,
  encoderVersion: "1", bodySha256: HexSha256,
  bodyBytes: type("number.integer > 0").atMost(MAX_UPLOAD_BATCH_BYTES),
  observationCount: type("number.integer > 0").atMost(100),
});
// Control derives grant/socket/tenant/resources/chat/native generation;
// its returned StageAdmission also echoes every exact declaration field.
```

Use positive native scope/window IDs; the snippet's reusable cursor type is narrowed to positive for `scopeId`, never accept zero there. `HexSha256` is a strict lowercase64-character lexical schema, including exact length to reject trailing newline. WSS control frames have a16KiB UTF-8 bound and reject extra fields; body is one binary frame≤1MiB. `connected` echoes trusted grant/socket/reservation/scope; `lease` echoes winning ID/generation/expiry; `ready_for_body` echoes exact batch/digest and stage deadline; final response is the existing strict `IngestReceipt.received` only. Denials have enumerated content-free kinds and no body. Control RPC parses at most32KiB with fatal UTF-8, strict JSON/schema, 5-second deadline and redirect rejection.

Protocol order:

```text
redeemed socket → lease request(operationId)
  → exact lease or chat_upload_locked/lease_expired
  → bounded declaration(batch/window/subset/encoder/digest/bytes/count)
  → control stage-admission transaction
  → one exact binary UTF-8 v2 body
  → immediate scratch lease/fence/permit check + payload/manifests/claim commit
  → temporary received(batchId,workerFence,reservationUntil)
```

Acquire is idempotent by actual session/device/chat/reservation and request ID. Scratch004 stores the winning lease operation in the same immediate transaction as acquisition. Same operation recovers that exact live lease; changed scope conflicts, expired old operation returns `lease_expired` and requires a new explicit operation ID. Lost acquire response must not silently strand or reacquire an unknown lease. A busy lock remains distinct from pool exhaustion.

### Authorization linearization

The control transaction approving **one exact frozen declaration** is the authorization event for that stage. It samples current time after entering the decisive transaction, rechecks full session, scope, resources and current fence, then inserts the immutable content-free claim bound to this socket, request, lease and body/window/subset digest/length/count. Use a 5-second claim lifetime capped at live session/socket/reservation authority deadlines and the worker-supplied bounded remaining lease lifetime; no generic grace period or future-batch authority. The response includes trusted `remainingMs` (0..5000) computed at issuance; the worker derives a conservative monotonic deadline from its time before that RPC plus this duration, never subtracting clocks from different machines. Local socket/lease deadlines are checked independently. Delay in transit consumes that budget. Replay/duplicate/new socket/result recording never restarts a prior admission lifetime; a fresh current control claim needs fresh authorization.

Revocation committed before this transaction denies. Revocation committed after it denies new claims and all later job/funding/inference/publication; only the already-admitted exact bytes may finish within this bounded stage. This exception must receive principal review as stated, rather than silently assuming a cached permission. No grant/ticket/preparation is this admission event. Control and scratch commits are distinct; no distributed atomicity is claimed.

The synchronous immediate scratch transaction checks its own current worker state/fence, exact device/session/chat lease, lease expiry and trusted immutable claim tuple/deadline, then stages exact validated bytes and manifests with the claim consumption. Sample the worker clock after acquiring the write lock and again after staging work. A denial after any writes THROWS the transaction's private rollback signal; catch it outside and return the finite denial. Returning a denial inside a successful Bun transaction would commit and is forbidden. No control RPC occurs under a scratch write lock. Terminal scratch fencing and stage commit serialize in this same authority. A previously issued permission cannot override a terminal scratch generation or expired lease. Control starts quarantine/draining by denying new admissions; it must not claim completed terminal fencing/destruction while previously admitted work could still execute. Actual I13 stop/destroy verification remains the final terminal boundary. Controlled lock-delay/clock-skew/expiry-after-insert tests must prove no received and no payload/manifest/claim-consumption change, while retaining the distributed limitation.

Scratch004 records claim ID/immutable binding/digest against the admitted batch within the actual payload/manifest transaction. One claim cannot authorize another batch. Reconnect with the same known live lease uses a fresh current socket/grant/admission claim and the same transport batch ID/bytes; multiple matching admission claims can identify the same staged batch, without redoing normalization. New lease/fence/native runtime generation means a new transport batch ID. Observation IDs remain exact native evidence; transport IDs are not semantic deduplication or terminal jobs.

Represent those attempts in separate immutable `scratch_stage_claims` rows keyed by claim ID and foreign-keyed to `(tenant_id,batch_id)`, with exact resource/socket/digest/deadline metadata. An exact duplicate batch can attach its new claim in the same immediate transaction without overwriting prior claims or its payload/manifests. Same claim with a changed batch conflicts.

The existing 1MiB body, 100 observation, 25-per-manifest/262144-byte manifest, 64 batch and 16MiB scratch bounds remain. Zero-observation v2 bodies are forbidden. One outstanding declared body per socket supplies backpressure. Failed hashes/bytes/schema/lease/capacity never emit received. Duplicate requires exact bytes/binding and a currently authorized matching replay, not just a remembered batch ID.

## 5. Native capture and exact encoder

### Reachable quiescent capture

Pinned Bridge first startup load constructs a fresh UserLogin with nil Client, calls the wrapped loader, then publishes it in caches. Fresh phone NewLogin does the same under cacheLock; the WALogin pairing client is separate. SQLStore.GetDevice materializes a fresh Device object. Therefore only a first **unpublished** login in this Runtime can safely freeze public Device/JID/metadata fields before Connect.

Add owned seen-account metadata under the wrapper's existing load mutex. Require unseen account and initial nil outer Client before any identity snapshot. At first load validate exact owner/bridge/account, parsed login ID/WADeviceID, Device JID/nondeleted state, exact inner Store/Device pointers and canonical account round-trip; save copied immutable scalars/owned client/login/version. Never read mutable Device.ID/Deleted/metadata after publication.

Every subsequent existing/recreate load invalidates the capture, delegates normal connector behavior and publishes no new capture. It remains unavailable for raw reads until a fresh Runtime/Bridge. No event latch, automatic reopen, compatibility flag or false source status is introduced. Pinned Delete can race same-ID reuse, so loadMu/cacheLock alone does not justify recapture. This is a documented currentness/usability gate for authentic tests.

Only after real reservation/ticket/lease, obtain the exact owned capture under a short runtime lock, release all runtime/source/store locks and call `inner.TryFetchPrivacySettings(ctx,true)` once. Ignore returned settings, sanitize errors, and never use cached/empty-struct GetPrivacySettings. A fresh successful IQ is connection evidence for this credential-bound client at that operation, not chronology or independent account attestation.

Expose `readPaidChatUpload(connectionId,generation,encodedScope,windowId,subsetAfter,encodedTransport)` through each native bridge. Swift copies the Runtime reference under `runtimeQueue.sync`, leaves that queue, then invokes Go; Android obtains the Runtime under `synchronized(runtimes)`, leaves that block, then invokes Go. Follow the existing login bridge pattern, not the current preparation method's long enclosing lock. Concurrent Close must reach Runtime's own closed/capture fence while the IQ is outstanding, and a late return must emit no body. Keep write-back pending metadata under bounded Runtime/SQL guards.

`encodedTransport` is strict bounded metadata `{version:1,sessionId,reservationId,grantId,socketId,leaseId,leaseGeneration,workerFence}`. Native binds it to replay metadata; it does not assert that those values are server authorization. Go creates the random transport batch ID in the same transaction as pending metadata. An exact natural key `(scope,window,subsetAfter,encoderVersion,connectionGeneration,sessionId,reservationId,workerFence,leaseId,leaseGeneration)` recovers that same batch ID/digest; a fresh socket/grant does not change the bytes or transport identity while the same lease stays current. Caller cancellation/restart cannot lose an ID and silently reuse another one on that same key. A changed transport tuple creates a new ID and leaves the old observation obligation nonterminal. The consumed ready envelope is:

Grant/socket stay only in the uploader's owned invocation, attached by that caller to the declaration; the native ready/empty/unreplayable envelope does not echo them and never recovers them from storage. The caller compares its immutable invocation with the active connected/lease/declaration responses before sending. A fresh ticket/socket retry recovers the same batch ID/body digest from the stable tuple, then binds its current attempt identity through control's StageAdmission. Scratch verifies that exact claim. Do not overwrite an old batch row with a new grant/socket or require the old attempt to remain live.

```ts
// packages/contracts/src/connector.ts; pure shared runtime schema.
export const LocalPaidUploadReady = type({
  "+": "reject", version: "1", kind: "'ready'",
  connectionId: LocalSourceInstanceId, generation: LocalSourceInstanceId,
  scope: LocalPaidPreparationScope,
  scopeId: LocalRecentSequence, windowId: LocalRecentSequence,
  windowAfter: LocalPreparationCursor, windowThrough: LocalRecentSequence,
  windowIdentityDigest: HexSha256,
  subsetAfter: LocalPreparationCursor, subsetThrough: LocalRecentSequence,
  encoderVersion: "1", batchId: OpaqueId,
  bodyJson: type("string > 0").atMostLength(MAX_UPLOAD_BATCH_BYTES),
  bodySha256: HexSha256,
  bodyBytes: type("number.integer > 0").atMost(MAX_UPLOAD_BATCH_BYTES),
  observationCount: type("number.integer > 0").atMost(100),
  pending: type("number.integer >= 0").atMost(100),
  deferred: type("number.integer >= 0").atMost(100),
});
```

Native returns one exact v2 JSON **string** in `bodyJson`; the uploader sends `TextEncoder(bodyJson)` without parsing/restringifying for transport. It separately validates every v2 connection/chat/count/after/through and observation binding against the exact declared subset, plus scope/ranges/echo/count/hash, in transient locals; any mismatch rejects partial writes. Go bounds body≤1MiB and the complete encoded bridge envelope≤3MiB; the outer bound accounts for JSON escaping plus bounded scope/member metadata. No body exists on strict `empty|unreplayable` variants, which carry only the same scoped subset/reason/count metadata. Hermes fixtures verify quote/backslash/Unicode/control-character round-trip and byte/digest identity. Persisted status updates use `recordPaidChatUploadResult(connectionId,generation,encodedScope,batchId,bodySha256,encodedTransport,encodedResult)`; match the complete immutable session/reservation/fence/lease/runtime tuple and scope/batch/digest before pending→temporary received/unreplayable, never terminal/AI state. A late action/scope cancellation skips writeback/UI dispatch and clears no obligation.

Native source context5 seconds can encounter the pinned additional5-second reconnect wait; the honest bound is that dependency wait plus the context deadline, not a strict5-second method guarantee. Recheck cancellation immediately after return. Serialize raw reads with a TryLock busy denial; no queued/detached goroutine workaround. After return reacquire runtime custody and verify owned capture/version, cache pointer, exact protected persisted login/lineage and safe predicates before one SQL snapshot, then check capture/cancellation immediately before emitting bytes.

### One persisted window, bounded subset

Consume Plan030 scope/window/member dispositions and Plan029 census in one actual SQLite transaction. Verify exact scope, window ID/range/count/digest, every stored member identity/disposition and historical epoch. Do not query display ReadEvents or rebuild a second census. Join selected source rows by exact sequence/event ID plus owner/account/portal/receiver/message/part/revision; validate removal successors in the same snapshot. No free/other-chat identifiers leave native storage.

Preflight SQL typeof and CAST-to-BLOB byte lengths before loading text/IDs/time/media fields. Load only bounded values, then validate UTF-8, NUL restrictions, canonical nanosecond instants and schema lengths in Go. Eligibility requires the stored independently qualified ordinary WhatsApp original time and exact identity; empty/zero revision alone does not qualify. History/edit/Meta/media/unknown provenance/removed cases stay local nonterminal dispositions. Preserve existing stored empty/zero part/revision distinctions; do not reconstruct absent identity.

Use a deterministic native JSON encoding version1 for exact UploadObservationBody v2 fields. Message observedAt/originalMessageAt are explicit string-or-null, not omitempty; the first eligible subset requires qualified originalMessageAt equal to sourceTimestamp. The base message carries no invented revisionId/source CAS head. Include source part identity exactly as stored and only already supported reply links. Reject a text/media variant that cannot faithfully map; never truncate.

The 100-member window may exceed1MiB. Persist local metadata for every selected/deferred obligation; encode a contiguous ordered subset of eligible members, stopping **before** the next complete observation would cross1MiB. Max100; no zero body. Metadata identifies selected sequence/event IDs, full window digest, encoder version, subset offset/range, transport batch ID, exact body digest/byte length and its lease/fence/runtime binding. The remaining eligible subset stays pending for an explicit next upload. Unsupported obligations stay deferred, never skipped as complete. Each v2 body has `after` equal to the prior emitted selected cursor (first subset starts at window.after) and `through` equal to its last included observation.sequence. The full window through/digest stays separately in the declaration/local metadata; it is never inferred from a split body range. Neither subset range nor window range is all-account or AI completion.

Native schema011 stores only batch/member/disposition/replay metadata. No body backup. Before replay re-read the same snapshot and reproduce exact encoded bytes/digest; changed scope/body/qualification/runtime/lease refuses reuse of that transport identity. Lost received response under the same known live tuple replays exact bytes. A changed transport tuple creates a new transport batch while retaining old nonterminal obligation metadata. Source removal/scrub can make exact bytes unavailable; mark unreplayable/unknown and preserve the successor obligation. Never restore deleted text or clear it based on temporary received.

## 6. Actual messenger action and lifetime

Resolved messenger implementation:

1. `messenger/src/data/control.ts`: cookie-only reserve/ticket POSTs using existing `expo/fetch` for real native streaming, bounded 32KiB streamed JSON, linked request abort and currentness checks after each await, strict result/status validation. `ingest.ts` compares successful scope/resource/reservation echoes against its immutable invocation before using them. Neither function sends raw messages.
2. `messenger/src/connectors/runtime.ts`: bounded six/seven-string read/writeback wrappers, exact preparation/window/connection echoes, no raw persistence or logging.
3. `messenger/src/data/ingest.ts`: `uploadPaidChat(client, {sessionId, preparation, subsetAfter}, recovery, signal, isCurrent)` owns the only transient body. Caller-owned recovery holds exact origin/installation/selection-mode plus the full IngestScope identity tuple, reservation/acquire operation IDs, reservation/lease and conservative local deadlines; it holds no body. The reservation/chat lease can cover successive explicitly prepared windows under the same authority tuple, while each invocation separately snapshots its exact window/subset and the view action guard. Obtain current reservation/ticket/connected grant/lease before native read. Validate exact v2 schema, bindings, ranges/order, bytes and native Expo SHA-256; send the original UTF-8 string bytes after an exact admitted declaration. Return metadata only. Fresh socket retries retain the original acquire operation while its tuple is live. Explicit user Cancel releases the exact lease if that socket remains open; a transport loss does not release or retry automatically.

```ts
export interface PaidChatUploadRecovery {
  identity: string;
  reservationOperationId: string;
  leaseOperationId: string;
  reservation: Extract<ReserveIngestResult, {kind: "reserved"}> | null;
  reservationDeadline: number;
  lease: IngestLease | null;
  leaseDeadline: number;
}
// Owned by the current selected chat view, metadata only.
const recovery = useRef<PaidChatUploadRecovery | null>(null);
// The data-layer result has received/empty/unreplayable counts only when known.
// No ready/body result is returned to React.
```

4. `MessengerHome.tsx` retains the prepared scope/window metadata and subset cursor, invalidates it on the existing view/access/native/foreground scope changes, and uses its existing one-action/AbortController guard. `RecentConversation.tsx` adds explicit Upload/Upload next subset alongside Prepare/Next/Cancel. The status says temporary receipt, never AI completion.
5. Root `package.json` adds the concrete worker build at `.build/ingest/src/index.js` and copies the four SQL migrations to `.build/ingest/migrations`; the existing import.meta-relative path then remains correct. Register focused suites and add actual built-worker smoke proof.

### Local worker close boundary

Senior's four-mode installed Bun1.3.9 probe left TLS WSS `stop(true)` pending at the measured two-second deadline after client close or server termination, although close callbacks ran, later new TLS connections failed, and the probe exited naturally. Plain WS resolved. Upstream cause is not established. Ignored probe/evidence remains in scratch. Principal approved the narrow local-close contract on 2026-10-02: synchronously seal late/new activation, upgrade, lease and staging; clear owned timers/admissions; terminate exact owned sockets; attempt durable terminal scratch marking and close its DB handle in finally; invoke stop once and observe its rejection without awaiting completion. Promise fulfillment describes those local steps and stop initiation only. Local cleanup failure remains failure on repeated close. Signal/expiry callers observe failure. No library patch or compatibility flag is introduced. Tests must separately verify late RPC/frame inactivity, new TLS connection refusal and actual built SIGTERM/expiry exit. None establishes destruction, erasure, terminal work or available capacity.

Principal review, 2026-10-02: add a strict `attempts_exhausted` native upload result with only the verified version, connection/generation, scope, scope/window IDs and window range/digest, and subsetAfter. Counts are unknown at this boundary and must be absent, together with batch/body/subsetThrough/encoder fields. The Store checks prior natural-key replay before its 64-identity cap; a new identity at the cap returns before raw qualification or batch/member/disposition writes. Existing identities retain their actual replay checks. The uploader stops without declaration, raw dispatch, writeback, progress advancement or automatic retry. Invalid scope/window still fails first. Other variants retain required pending/deferred counts, including zero.

Keep Plan030 Prepare/Next/Cancel semantics. Add Upload only for its exact current prepared selected scope, active paid owner-local WhatsApp chat. The action obtains current capacity/ticket/lease **before** calling raw native output. An empty pool exits before any raw read. Whole upload-action deadline90 seconds from Upload tap through control/native/transport phases; the preceding separate Prepare action retains its own 30-second deadline. Upload consumes that exact prepared window and does not prepare another implicitly. No automatic scan/retry. Native, RPC and socket deadlines remain independently enforced.

After every await and before each dependent dispatch, check abort/action generation, origin/actor/session/group/access/rule/assignment, exact selected chat/native handle/epoch, refresh/foreground/Close. Keep raw bytes in the data-layer operation only, never React state/storage/console/analytics. WSS closes on any exit; release lease on observable Cancel if that exact socket is still open; server verifies its authority. Late native or network result cannot dispatch bytes or overwrite composer/status. Cancellation before result writeback skips that dispatch; an already in-flight native metadata writeback can still finish after its own custody/SQL guards, followed by a rejected JS action check and no UI update. It records only temporary received metadata, never terminal progress. One action per view; repeated taps do not multiply work. Release references on operation exit without claiming JavaScript heap zeroization.

Response display contains bounded metadata only: temporary received, pending/deferred/unreplayable, capacity/busy/unavailable. UI never says synced/processed/AI-ready. One owner-chat composer draft still spans group views, and no AI text or terminal watermark is invented.

Reconnect under the same live session/device/chat/reservation reuses the original lease acquisition operation ID to recover its known lease before replaying the batch. Keep that content-free request/lease/pending metadata in the owned uploader recovery state, distinct from React raw state. Disconnect/lost ready/lost received is not user Cancel and does not release the known lease. An explicit Cancel may release it; a subsequent expired/new lease or fence/runtime gets a new transport identity. Fresh tickets do not imply fresh acquisition operations or extend either lifetime. Consumed integration tests prove lost lease/ready/received recovery, socket caps and no automatic retry loop.

## 7. Finite acceptance and current proof

1. Real migrations preserve prior control/tenant/native data, exact-time/FK/index/history semantics and refuse down after captured authority/replay history. Genuine physical tenant9 is not ready; normal migration10 activation is. Preserve C88 rather than replacing/serializing its client.
2. Actual owner resolver/fence/service tests verify two tenants/devices/sessions, exact resource credentials, caller mutation, wrong DB identity/manifest, lost responses, each activation crash cut, no fence reuse/decrement, finite exhaustion and quarantined capacity.
3. Actual cookie HTTP and real TLS WSS test enters the messenger builder and real handlers; only native protocol and finite external resource/provider transports are fixtures. Assert no worker Cookie, no bearer URL/redirect/log, trusted certificate validation, one-use redemption/reconnect, lease-operation replay, byte/hash/frame/in-flight limits and exact scratch payload/manifests/claims.
4. Controlled interleavings cover revoke before/after control admission, lease expiry/fencing before scratch, lost scratch ACK, cancellation/unload and no late send. Distinguish the bounded already-admitted stage from inference/publication and terminal destruction.
5. Offline Go proves first unpublished capture and no recapture after reuse/recreate, exact source-window encoding/subsets/qualification/UTF8 bounds/removal/replay metadata. Negative Runtime paths prove no source query/raw read when local gates fail. No fixture positive flags certify real WhatsApp IQ.
6. Actual iOS26.5/Hermes action checks cover schemas, capacity/denial/cancel/temporary states separately. The Mac is currently locked. A native positive WSS connection requires a trusted server/certificate; no untrusted-CA bypass or silent simulator trust installation. Restore the normal signed app after harness work.
7. Required root/mobile typecheck, lint/lint tests, format/diff, contract/control/ingest builds, focused/canonical and built smoke. Stop optional reruns after sufficient evidence; preserve the strict libSQL failure.

Local API-shape probe, 2026-10-02: installed Bun1.3.9 completed a loopback WSS pong with Authorization header, no Cookie and explicit temporary CA validation. It rejected the same untrusted certificate with default validation (socket never opened). Bun uses its second constructor options argument; the RN third-options constructor shape failed in Bun. Integration tests therefore use an explicit test-only RN constructor shim to Bun TLS, while native iOS transport proof remains separate. This probe used no application receipt, auth bypass, source account, provider/cloud or budget.

Pinned source references for review: [Bridge login loading/deletion](https://github.com/mautrix/go/blob/v0.31.0/bridgev2/userlogin.go), [WA loader](https://github.com/mautrix/whatsapp/blob/v0.2609.0/pkg/connector/client.go), [fresh privacy IQ](https://github.com/tulir/whatsmeow/blob/2375e1751bbd/privacysettings.go), [IQ correlation/reconnect](https://github.com/tulir/whatsmeow/blob/2375e1751bbd/request.go), [Noise handshake](https://github.com/tulir/whatsmeow/blob/2375e1751bbd/handshake.go), [saved-device payload](https://github.com/tulir/whatsmeow/blob/2375e1751bbd/store/clientpayload.go). Findings are from the exact locally installed pinned source; remote line numbers may differ.

## Review gates and proof boundaries

- Principal accepted the precise bounded already-admitted stage/revocation and terminal boundary, resource activation/owner-fence ordering, first-unpublished-only capture and ready-schema9 exclusion. Incorporated replay/clock/rollback/cap clarifications receive senior review and implementation proceeds without another principal cycle unless a contradiction appears.
- Senior reviews the resolved file/snippet plan and actual changed diff. Constructors use actual DB/provider/HTTPS services with empty verified inventory, and no production lifecycle authority is invented.
- Authentic first pairing/IQ/reload recovery, native trusted TLS, GUI unlock, C88, funded executor/source semantics/canonical suggestions and production Fly reset remain verification/dependency gates. Continue independent approved implementation; no owner question is needed for the selected direction.

## Implementation and local evidence — 2026-10-02

The selected staging path is implemented across the resolved contracts, control reservation/fence service, ingest worker, native uploader and messenger action. Product constructors remain lifecycle-closed with empty inventory; temporary `received` records staging only and does not establish source completion, job admission, terminal progress or AI output. No source/provider/cloud request, Fly operation or spending occurred.

Required lint, root and mobile typechecks, format/diff checks and contracts/control/ingest builds pass. TLS composition passes **7 tests/268 assertions**; focused authenticated staging passes **50 tests/1,005 assertions**; both offline Go packages pass. The built-worker SIGTERM/expiry smoke passes **2 tests/28 assertions**. The final permitted canonical run passes **474 tests, with one unchanged C88 failure, 5,183 assertions across 69 files**. The failure is the independent-handle strict no-memory `SQLITE_BUSY` race. The first sandbox run (447/28) lacked loopback permission and is not runtime-pass evidence; the corrected-environment run is the only completed rerun and was not repeated.

The fresh Apple framework and normal signed iOS 26.5 app build pass; read-only schema inspection reports native schema11 and zero upload rows. An ignored iOS 26.5 harness installed and launched (PID 31526) and reported one passing Hermes contract, Expo SHA-256 over a 657-byte UTF-8 body, and native malformed-scope guards on actual read/record calls. Two native bridge probes passed. Actual `preparePaidChat` → `uploadPaidChat` composition with real Better Auth, control and Expo fetch reached `poolExhausted` once, made one reservation and recorded `rawReadCount=0`. This fixture proves the empty-pool denial path only; it uses synthetic native preparation and does not prove real WhatsApp currentness, a source-positive path or native positive TLS. The fixture is stopped. The Mac remains locked, so Prepare/Upload/Cancel/Next manual interaction is unproved; the final standard entry app rebuilt, installed and launched as PID32033; all three connector databases report schema11 and zero upload batches. Authentic positive source/IQ behavior, native trusted TLS, C88, executor/terminal processing and production Fly lifecycle proof remain separate gates. Plan033 has principal application approval under C72/C77 with concrete atomic-conflict, semantic-replay, request-bound and handle-lifetime corrections being incorporated by senior before implementation; no Plan033 application change is included in this evidence.
