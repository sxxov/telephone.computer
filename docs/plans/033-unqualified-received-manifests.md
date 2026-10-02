# Unqualified received manifests

Status: implemented under the principal's C72/C77 approval on 2026-10-02, Asia/Kuala_Lumpur. The actual diff has passed senior review. [Plan032](032-authenticated-scratch-staging.md) supplies authenticated temporary scratch staging; [Plan026](026-authenticated-observation-terminal-flow.md) remains the source, job and terminal plan.

## Outcome and limits

After a real authenticated worker has atomically committed an exact v2 batch and its stage claim in scratch, record an **unqualified private metadata** copy of its immutable batch identity and ordered observation identities in the owner tenant DB. Source IDs, chat IDs and timestamps may contain phone numbers, usernames or other identifying information. Keep them in the authorized owner DB, out of control rows, logs and public responses, and retain no message text or media in this metadata. Return the existing `received` frame only after this metadata write and a final current-authority check. A failed, lost or uncertain write leaves the native batch pending for exact retry. The metadata survives scratch destruction but proves only that this worker received these bytes under that historical claim. It does not prove source account currentness, chronology, complete history, a source mutation, a processing job or a terminal result.

No source account, provider, Fly resource, production reset, money, AI-ready UI or Send action is introduced. The product pool stays empty until its separate lifecycle gate. The named finite TLS/WSS fixture exercises the actual worker, control and owner DB paths; it is not production activation or clean-worker replacement evidence. C88's independent-handle libSQL contention failure stays open, with no global serializer or exactly-once claim.

## Resolved file tree and order

| Order | File | Required change and consumer |
| --- | --- | --- |
| 1 | `packages/contracts/src/ingest.ts` | Add the strict **private** received-manifest request/result and four identity-only observation variants below. They reuse `StageDeclaration`, `IngestSocketGrant`, `SourceMessageRef` and the shared 1 MiB body cap. They add no public/mobile receipt or client-authored member list. |
| 2 | `packages/ingest/src/chat-leases.ts` | Add a narrow read of the **committed** scratch stage claim, admitted batch and payload under the active reservation/fence. Verify their exact joins, original digest/length/count and ordered v2 body, then return copied identity-only private metadata to the worker caller. The caller cannot supply member metadata. |
| 3 | `packages/storage/migrations/tenant/011-received-manifests.ts`, `packages/storage/src/tenant.ts`, `packages/storage/src/migrate.ts` | Append immutable batch/member and stage-attempt tables plus typed rows. Migration down refuses nonempty history; actual physical schema/FK checks and rollback behavior are tested. |
| 4 | `packages/storage/src/received-manifests.ts` | One owner transaction checks tenant identity, live worker fence and the matching immutable reservation/resource fence claim; inserts or exactly replays the batch, all ordered members and a stage attempt. No source head, memory, replyability or job mutation. |
| 5 | `packages/control/src/ingest-reservations.ts`, `packages/control/src/http.ts`, `packages/control/src/tenants.ts` | Add one protected worker RPC. Resolve resource authority from the per-resource credential and current control rows, obtain the existing trusted owner handle, check the historical stage-admission identity and current grant/socket/reservation, call the owner writer, then check current authority before returning exact metadata acknowledgment. Set the readiness manifest/version to 11. |
| 6 | `packages/ingest/src/server.ts` | In the binary-frame branch, call the scratch read after `stage` returns `received`, send its copied metadata through the new protected RPC, validate its exact echo and current socket/deadline, then send the existing `received` frame. Keep the socket busy until resolution. |
| 7 | `tests/storage/received-manifests.test.ts`, `tests/control/ingest-reservations.test.ts`, `tests/control/provisioning-runner.test.ts`, `tests/ingest/authenticated-staging.test.ts`, `tests/integration/authenticated-staging.test.ts`, contract tests | Prove actual scratch-to-owner composition, immutable replay, maximum valid size, cut points, readiness and absence of derived writes. Update only expectations affected by the forward schema. |

There is no additional generic coordinator, shared raw store, public endpoint or UI state. Existing Plan032 constructors and routes remain the only real consumers. Implementation must preserve the repository's explicit `r`/`re`/`wr` parameter intent and own all mutable input before an `await`.

## 1. Immutable identity and private shape

The **batch** is the native `batchId` plus the exact first committed batch tuple: the **full** validated `IngestScope` (actor/session/registration/source-link/owner connection/native connection and generation/link epoch/group/chat/access revision/rule revision/assignment ID and epoch), source-window and subset cursors/digest, encoder version, body SHA-256/bytes/count, original reservation/resource tuple, original worker fence and original lease ID/generation. Its ordered member rows retain index, sequence, `(kind,eventId)`, exact source message/part/revision identity and the claimed observation/source/original times when present. These are **unqualified private metadata** copied from the validated v2 body. Do not store text, sender text, media, reply target, raw body, a guessed chronology, or a model-ready source head. The body digest binds the complete original bytes, including content omitted from the durable metadata.

The first stage claim fixes the batch tuple. A different byte digest, member order/identity, window/subset, native connection, session/device, lease, reservation, resource or fence with the same batch ID is `batch_conflict`. A new reservation, resource, fence, lease, native generation or session must use a **new batch ID** and exact new body; there is no semantic deduplication between batches. Later exact scratch claims under the same frozen tuple may use a fresh current grant/socket and stage `claimId`; each is an append-only attempt associated with that same batch. An exact replay of one claim returns its original attempt without extending any deadline. The finite Plan032 caps on native pending batches, scratch claims and control admissions remain in force.

The worker's private request contains the current grant and historical claim ID, exact `StageDeclaration` (which includes body SHA-256/length/count), and a bounded ordered projection of the committed v2 observations. The grant/claim/declaration values are assertions for comparison with control and scratch state; they are not authority to choose an owner DB, tenant, resource or source outcome. The worker constructs this request **only** from its own committed scratch rows and their immutable raw payload. It must not use a client-supplied identity list, the still-live incoming `Buffer`, a decoded precommit body, a previous callback's cached object, or a claim that merely passed stage admission.

The exact strict ArkType contract shape, using existing `ObservationIdentity`, `NativeUtcInstant`, `LocalRecentSequence`, `OpaqueId` and `MAX_OPAQUE_ID_LENGTH` definitions in `packages/contracts/src/ingest.ts`, is:

```ts
const ReceivedIdentity = ObservationIdentity.merge({ "+": "reject" });
const ReceivedMessage = ReceivedIdentity.merge({
  "+": "reject", kind: "'message'",
  source: SourceMessageRef.omit("revisionId"),
  sourceTimestamp: NativeUtcInstant,
  originalMessageAt: NativeUtcInstant.or("null"),
}).narrow((event: r<{
  source: { chat: { network: string } };
  sourceTimestamp: string; originalMessageAt: string | null;
}>) => event.originalMessageAt === null ||
  (event.source.chat.network === "whatsapp" &&
    event.originalMessageAt === event.sourceTimestamp));
export const ReceivedMember = ReceivedMessage.or(ReceivedIdentity.merge({
  "+": "reject", kind: "'edit'",
  source: SourceMessageRef.merge({ "+": "reject", revisionId: OpaqueId }),
})).or(ReceivedIdentity.merge({
  "+": "reject", kind: "'delete_part'",
  source: SourceMessageRef.omit("revisionId").merge({
    "+": "reject", partId: type("string").atMostLength(MAX_OPAQUE_ID_LENGTH),
  }),
})).or(ReceivedIdentity.merge({
  "+": "reject", kind: "'delete_message'",
  source: SourceMessageRef.omit("partId", "revisionId"),
}));
export type ReceivedMember = typeof ReceivedMember.infer;
const CanonicalReceivedGrant = IngestSocketGrant.narrow((grant: r<{
  reservationUntil: string; socketUntil: string;
}>) => [grant.reservationUntil, grant.socketUntil]
  .every((value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)));
export const RecordReceivedManifest = type({
  "+": "reject", claimId: OpaqueId,
  grant: CanonicalReceivedGrant, declaration: StageDeclaration,
  members: ReceivedMember.array().atLeastLength(1).atMostLength(100),
});
export type RecordReceivedManifest = typeof RecordReceivedManifest.infer;
export const RecordedReceivedManifest = type({
  "+": "reject", kind: "'recorded' | 'duplicate'",
  batchId: OpaqueId, claimId: OpaqueId,
  bodySha256: HexSha256,
  workerFence: NonnegativeSafeInteger.atLeast(1),
});
export type RecordedReceivedManifest = typeof RecordedReceivedManifest.infer;
// The private handler returns RecordedReceivedManifest.or(IngestDenial).
```

The projection drops `senderId`, `text`, `mediaHandle` and `replyTo`. It preserves all four existing kind variants, source-part presence and `revisionId` rules; `delete_part.partId` may be the explicit empty string under the existing source contract. The message variant repeats the existing `originalMessageAt === sourceTimestamp` constraint when non-null. The worker copies only validated members in their original order and checks the exact v2 `after`, `through`, count and digest against the committed declaration. Claimed times preserve the native up-to-nine-digit lexical precision; a timestamp is not a source-currentness assertion. The narrowed grant dates match the current control producer's canonical `new Date(...).toISOString()` 24-character output; plain `IngestSocketGrant` currently accepts broader ISO spellings. Assert `CanonicalReceivedGrant` on the stage admission's grant **before** scratch stage, so a valid staged batch cannot become unrepresentable solely when the metadata RPC is built.

Code-fit sketch, with final type spelling resolved against the existing strict ArkType contracts:

```ts
// packages/ingest/src/server.ts, binary-frame branch.
const staged = scratch.stage(admitted, message, state.stageDeadline);
if (staged.kind !== "received") { send(socket, staged); return; }
const manifest = scratch.readCommittedReceived(admitted.claimId);
if (manifest === null || !live(state)) { socket.close(1008); return; }
const acknowledged = ReceivedManifestResult.assert(
  await rpc("received", manifest),
);
if (!live(state) || !exactReceivedEcho(manifest, acknowledged)) {
  socket.close(1008);
  return;
}
send(socket, staged);
```

The sketch shows ordering, not a new broad helper interface. If exact equality fits directly in the handler, keep it there. The scratch read must query the committed `scratch_stage_claims`, `admitted_batches` and `staged_batch_payloads` with the original claim, tenant, batch, lease and fence, recalculate the stored raw SHA-256 and decoded observation projection, and reject an absent/terminal/mismatched row. A stage duplicate without its exact committed claim is not a manifest source.

## 2. Bounded protected transport

The current protected routes use a 32,768-byte request limit. One valid 1 MiB v2 batch can contain 100 near-limit source identities; 32 KiB is insufficient. Do not truncate members, accept a partial list or stage a valid batch that the next step can never represent.

Give **only** `/internal/ingest/received` a `MAX_RECEIVED_METADATA_BYTES = MAX_UPLOAD_BATCH_BYTES + 262_144` (1,310,720-byte) request cap, rather than raising the cap for activation, redemption, socket or stage. Under the exact `RecordReceivedManifest` shape above, each member copies a subset of fields already present once in its v2 observation. `JSON.stringify` of those same validated scalar values cannot require more bytes than their valid representation in the original raw JSON, apart from new wrapper/key bytes: JSON control characters already require escaping in the original, and a source identity is copied only once per member. The fixed envelope has at most 21 ordinary `OpaqueId` occurrences across grant/declaration/claim; each is at most 256 UTF-16 code units and at most six escaped UTF-8 bytes per unit, or 32,256 bytes total. Three 48-character hex source-instance fields, finite integer fields, two exactly 24-byte canonical grant dates, fixed keys/brackets and 100 small member wrappers fit below the remaining 229,888-byte margin. This is an intentionally loose upper bound, not a guess based on `OpaqueId` character count. Prove the actual serializer bound with adversarial maximal 100-member fixtures, 256-character IDs including control characters, high Unicode, absent/explicit-empty part and revision, and the largest bounded grant/declaration. If the proof fails, change the exact shape or add a reviewed pre-stage budget **before** application code; never stage a valid body that the next step cannot represent or truncate a member. The worker checks the actual serialized UTF-8 byte length before dispatch and never sends raw body/text. Control applies streamed byte counting, a five-second body deadline, fatal UTF-8 decoding, strict JSON/ArkType validation and a bounded no-content error response. The existing 32 KiB response bound is adequate for a small exact echo and remains unchanged.

The five-second **stage-admission** expiry is only the historical condition under which scratch accepted the raw claim; it is not restarted for metadata publication. The control RPC independently requires a current resource credential, active reservation, live grant/socket/session/scope and an absolute bounded request deadline. A committed historical claim may be published after its original five seconds if that separate current authority still holds and the worker can prove the exact committed scratch row. If current authority expires, leave the native batch pending. No invisible retry loop or extended reservation follows.

## 3. Owner transaction and two-database ordering

Tenant011 uses three narrow relations. `received_batches` has `batch_id` as its owner-DB primary key and explicit `tenant_id` and `database_name` columns, plus exact canonical `scope_payload` (the **entire** validated `IngestScope`, including all group, source-link and access/assignment revisions), `scope_id`, `window_id`, `window_after`, `window_through`, `window_identity_digest`, `subset_after`, `subset_through`, encoder version, body SHA-256/bytes/count, original reservation ID/resource payload/worker fence, original lease ID/generation, and recorded time. The canonical scope payload serializes this fixed ordered tuple: `(actorId,sessionId,registrationId,sourceLinkId,ownerConnectionId,connectionId,connectionGeneration,linkEpoch,groupId,(chat.network,chat.accountId,chat.realmId|null,chat.conversationId),accessRevision,ruleRevision,assignmentId,assignmentEpoch)`. It is built after strict `IngestScope` validation; replay compares the exact owned tuple, not client object key order or an unqualified owner/chat placeholder.

`received_batch_members` has `(tenant_id,database_name,batch_id,member_index)` as primary key, exact FK to the batch's `(tenant_id,database_name,batch_id)`, and exact `sequence`, `kind`, `event_id`, canonical validated source identity payload, and nullable claimed observation/source/original timestamps. It has unique `(tenant_id,database_name,batch_id,sequence)` and unique `(tenant_id,database_name,batch_id,kind,event_id)`; the same event ID in different kinds remains representable. Its canonical source payload is a fixed tuple `(network,accountId,realmId|null,conversationId,messageId,partTag,revisionTag)` where `partTag` is `[0]` for absent and `[1,partId]` for present, and `revisionTag` uses the same tagged presence form. Thus absent part/revision never collapse into explicit empty strings. `received_stage_attempts` has `claim_id` as primary key, explicit `tenant_id,database_name,batch_id` with the same exact parent FK, and exact `grant_id`, `socket_id`, stage `operation_id`, validated canonical full historical `grant_payload`/`declaration_payload` assertion, and recorded time. Add the batch's composite unique `(tenant_id,database_name,batch_id)` parent key for these FKs. `batch_id` is globally opaque within one owner DB and cannot be reused for a different frozen tuple. Control persists no member/source IDs; the private RPC transiently conveys them to that owner's DB.

All three tables have the needed nonempty/length, count 1–100, lowercase SHA-256, body bytes 1–1,048,576 and bounded JSON-length `CHECK`s. The original worker fence is positive because an `ingest_fence_claims` generation starts at one; `lease_generation` follows the existing `StageDeclaration` nonnegative safe-integer contract rather than an invented positive contract. The batch has an exact FK to `ingest_fence_claims` for its original `(reservation_id,tenant_id,database_name,resource_payload,generation)` tuple; tenant011 adds precisely the corresponding composite unique parent index. Child tenant/database columns, FKs and unique keys enforce membership/attempt ownership even when a caller proposes another owner. `BEFORE UPDATE` immutability triggers on all three received tables prevent rewriting original claims or attempts; deletion remains reserved for a separately reviewed erasure lifecycle, never a stage retry. The migration down checks all three tables empty inside one transaction, then drops child/attempt tables, batch table, their triggers and the added parent composite index. A populated down refuses. The migration's physical table/index/trigger/FK checks are part of the reviewed implementation, without a second generic event framework.

Control derives an owned writer input from the currently authenticated slot, reservation, verified owner registry and `#socketGrant` result. It does not pass an untrusted owner/database/resource selection through the worker request. The private writer shape is:

```ts
interface OwnedReceivedManifest {
  tenantId: string; databaseName: string;
  reservationId: string; resourcePayload: string; workerFence: number;
  grant: IngestSocketGrant; // control's exact verified grant, not request input
  claimId: string; declaration: StageDeclaration;
  members: ReceivedMember[];
}
type RecordReceivedResult =
  | { kind: "recorded" | "duplicate"; batchId: string;
      claimId: string; bodySha256: string; workerFence: number }
  | { kind: "batch_conflict" | "stale_fence" | "identity_mismatch" };
```

`recordReceivedManifest` copies all scalars, full scope and ordered members before its first await. Its decisive tenant transaction:

1. Reads `tenant_identity` and requires the exact owner tenant and registered database name.
2. Fences the transaction with the current `worker_fence` generation and reads `ingest_fence_claims` for the **same original reservation**, exact tenant/database, immutable resource payload and generation. A control precheck alone cannot authorize this write. A stale/changed claim or fence rejects, including exact replay from an old worker.
3. Reads **both** existing `batch_id` and existing `claim_id` before any insert. If the batch exists, compares the entire frozen tuple and exact count/order/contents of every member, not just body hash or row count. If the claim exists, compares the exact batch, full grant and declaration semantics. Any conflict before mutation returns `batch_conflict`; a claim owned by a different batch cannot leave a newly inserted batch/member row. The batch's immutable declaration excludes the per-attempt `operationId`, which belongs in the claim. An absent batch is inserted with **all** ordered members in the same transaction; no zero-member or partial batch can commit.
4. Inserts the stage attempt only when its `claim_id` is new. A new claim on an existing exactly matching batch is a newly persisted attempt; an exact existing claim is replay. If a conflict is detected after any insert (including an insert race), throw inside the transaction so every prior batch/member/attempt insert rolls back. A returned conflict may never commit partial rows. The transaction has no source, processing, memory, replyability, funding, cache, terminal or group projection write.
5. Returns `recorded` for any newly persisted attempt, including a new claim against an existing batch; returns `duplicate` only for the exact existing claim. Both carry exact `(batchId,claimId,bodySha256,workerFence)` echo after commit. A commit error or unknown outcome is not converted to success.

```ts
// packages/storage/src/received-manifests.ts, consumed by control only.
export async function recordReceivedManifest(
  db: wr<Kysely<TenantSchema>>,
  proposed: r<OwnedReceivedManifest>,
): Promise<RecordReceivedResult> {
  const owned = { ...proposed,
    grant: { ...proposed.grant,
      resource: { ...proposed.grant.resource },
      scope: { ...proposed.grant.scope,
        chat: { ...proposed.grant.scope.chat } } },
    declaration: { ...proposed.declaration },
    members: proposed.members.map((member) => ({
      ...member, source: { ...member.source, chat: { ...member.source.chat } },
    })) };
  return db.transaction().execute(async (trx: wr<Transaction<TenantSchema>>) => {
    // Exact tenant identity, live fence and original ingest_fence_claims tuple.
    // Compare/insert immutable batch and every ordered member.
    // Compare/insert one exact stage claim; return exact echo only after commit.
  });
}
```

The sketch uses the actual private fields and returned exact echo. In the implementation, validate each copied object through the strict schema before the transaction; do not use a blind cast or an unscoped helper to make the sketch compile. The live fence and immutable claim are read **inside** the same tenant transaction as the inserts. Use the same current-fence update/check convention as the existing writers, and reject if the owner handle has closed or its reservation identity changed before commit. No global mutex or single-handle serialization may mask C88's independent-handle race.

Control resolves the worker credential to one fixed current slot/resource, then checks the current grant/socket/reservation and persisted `ingest_stage_admissions` row for the historical claim ID, exact declaration and original grant. Scratch stores the claim as `[grant,operationId,batchDeclaration]`, while control stores `JSON.stringify(declaration)` and `JSON.stringify(grant)` separately. Reconstructed object key order may differ legitimately. Parse and strictly validate each, compare **every semantic field** including optional-field presence, then persist one canonical fixed-order assertion: grant `(full canonical scope tuple,ingestResourceKey(resource),reservationId,reservationUntil,workerFence,grantId,socketId,socketUntil)` and declaration `(version,kind,operationId,batchId,leaseId,leaseGeneration,scopeId,windowId,windowAfter,windowThrough,windowIdentityDigest,subsetAfter,subsetThrough,encoderVersion,bodySha256,bodyBytes,observationCount)`. The batch's frozen declaration excludes only per-attempt `operationId`; the attempt includes it. Do not compare raw JSON strings from the two stores, silently discard fields, or rewrite an old claim. Compare ordered members separately. Add key-order-only replay and changed-order/content-conflict fixtures. The stage row's elapsed `expires_at` is historical evidence, not current authority.

Control obtains the already verified owner handle attached to that exact reservation; the worker cannot supply DB URL/name/token. Control makes a prewrite authorization check, performs the owner transaction, then rechecks exact slot/resource/reservation/grant/socket/session/scope/owner registry and deadline before returning success. Never hold a control transaction open across the owner DB transaction. These are two databases, not an atomic distributed commit: a revocation after precheck may leave an **inert** owner manifest, and a failed postcheck suppresses `received` without compensating/deleting it. The next authorized exact retry reconciles it. Control maps writer `stale_fence` or `identity_mismatch` to existing `reservation_unavailable`, and immutable batch/claim conflict to existing `batch_conflict`; an ambiguous DB failure yields an unsuccessful/pending path with no `received` frame. The successful private response is exactly `RecordedReceivedManifest`, with `recorded` for a new attempt and `duplicate` for the same claim; the worker compares batch/claim/digest/fence before sending public `received`.

Pin the exact reservation and owner handle **synchronously before the first await** in this RPC. Retirement/close/quarantine marks that tuple retiring and rejects new pins; it destroys the handle only after **all captured borrower promises actually settle**. Advancing the fence or timing out the HTTP request does not stop an already sent owner DB operation. If no supported bounded DB cancellation exists, keep the bounded captured operation and handle quarantined until settlement; do not detach it to a replacement or claim cleanup complete on a timeout. Existing claim/RPC caps bound retained operations. This is per-reservation handle lifetime accounting, not a global serialization mutex or C88 workaround.

The stage-to-owner gap has explicit outcomes:

| Cut or outcome | Result |
| --- | --- |
| Before scratch commit | No owner row; native remains pending. |
| Scratch committed, owner call not sent or rejected | Only temporary scratch evidence; no `received` frame from this path; native remains pending. |
| Owner commit succeeded, response lost/worker or socket closed | Inert exact owner metadata persists; native remains pending; exact current retry returns the saved metadata result. |
| Authority revoked between control precheck and owner commit | Owner may retain inert metadata; postcheck denies response. No source/job/ACK implication. |
| Worker closes before scratch extraction/metadata dispatch | No metadata RPC is sent; native remains pending. |
| Worker/socket closes or scope is revoked **after** control precheck | If the original owner fence is still live, the owner transaction may commit inert metadata. Control postcheck and worker local guards suppress `received`; there is no atomic cancellation promise. |
| Owner fence changes before the decisive owner transaction | Tenant transaction rejects the stale fence/claim; new resource/fence tuple requires a new batch identity. |
| Same batch ID with changed body/member/frozen tuple | Conflict, no overwrite or guessed semantic dedup. |
| Scratch destroyed after owner manifest | Manifest alone cannot regenerate raw evidence; any later processing needs an exact current reupload or durable derived receipt. |

## 4. Readiness and migration boundary

Append tenant011 to `packages/storage/src/migrate.ts` and the exact physical manifest/readiness check in `packages/control/src/tenants.ts`; set `TENANT_SCHEMA_VERSION` to 11. Fresh pending provisioning uses 11. A ready10 control registry **denies** reservations even if an operator physically ran tenant011; physical11 with registry10 also denies. The existing ready-tenants path has no implicit upgrade and must not stamp readiness based on a migration row alone. A separate reviewed serialized ready-tenant upgrade/registry-refresh operation is needed before existing ready10 owners can use this slice. Keep earlier readiness gates for schema9 and below.

The tenant011 migration is forward-only for populated manifest history. `down` must refuse to remove nonempty batch/member/attempt rows. Tests must verify real physical tables, indexes, FKs, constraints, populated-row preservation and rollback on injected DDL failure; a migration-journal row alone is not physical proof. No old scratch rows are backfilled into the owner DB because their workers may already be gone and they lack a verified current claim.

## 5. Focused proof and next gate

Use a finite named fixture with a real Better Auth owner session, paid group/chat assignment, registered protected device and source link, control reservation/ticket, trusted TLS WSS worker, actual scratch stage, protected received RPC and actual disposable owner DB transaction. No direct fabricated owner insert stands in for the integration proof. Exercise all 100 ordered members at the maximum valid request size, escaped/near-limit identity strings and the strict endpoint cap; prove no accepted v2 body becomes unrepresentable after stage. Confirm raw text/media/sender content is absent from control requests, tenant rows, logs and returned frames.

Inject failures before/after scratch commit, before/after owner commit, between control precheck/write/postcheck, after response loss, at session/revision revocation, reservation expiry, worker terminal/close and owner-handle teardown. Test retirement before pin, during an outstanding owner write, and after an unknown HTTP outcome; destroy only after the captured DB operation settles, without a late callback using a destroyed or newly attached handle. Test exact same-claim `duplicate`, fresh current grant/socket/claim `recorded` under the same frozen batch, and new lease/reservation/fence/resource/native generation/session requiring a new batch. A new batch with an already conflicting claim leaves **zero** new batch/member/attempt rows; inject failure after member inserts and verify rollback. Reconstruct the same semantic grant/declaration with different JSON key order and prove replay, then change one semantic field and prove conflict. Test stale-fence/identity denials as `reservation_unavailable`, immutable conflicts as `batch_conflict`, and ambiguous owner failures as unsuccessful with no `received`. Reopen the owner DB and compare every ordered member and attempt. Assert no source heads/refs, memories, calendars, replyability, funded jobs, suggestion caches or terminal receipt were created; the client still shows temporary `received` and retains its native pending obligation.

Run focused contract/storage/control/ingest/integration tests, `bun run lint`, `bun run typecheck`, `bun test tests/lint`, relevant builds and the existing strict C88 test without weakening it. Native Go/iOS code is unchanged by this metadata slice; if an implementation change becomes necessary there, return to review with its exact reason. Real source-currentness and chronology, canonical cross-device claims, durable required jobs/funding/attempts, bounded context tools, provider outcomes, terminal ACK and clean resource replacement remain separate gates. Plan033 authorizes no source mutation or inference.

## Review decision

The principal approved this conventional implementation under C72/C77 after these six corrections were recorded: inert post-precheck writes; atomic conflict/rollback; full tenant/database FK and semantic canonical comparison; exact handle pin/retirement; a worst-case serializer bound; and precise denial/echo mapping. Senior verified the actual diff against these corrections. A new contradiction, credential custody change, raw retention, product inventory/source authorization change, implicit ready-tenant upgrade or C88 workaround returns for explicit decision.

## Implementation and evidence — 2026-10-02

The implementation adds strict private received-manifest contracts, a physical tenant011 manifest/attempt schema, atomic immutable owner-DB persistence, readiness schema11, and the protected worker RPC called after committed scratch staging. The real TLS fixture exercised the route with the maximum 100-member body (>900 KB) and >32 KB private metadata, plus replay/conflict, revocation, malformed and oversize requests, missing frames and lost acknowledgements. It returned only temporary `received` metadata and created no source, job, memory, replyability, AI or terminal state. Focused contract/storage/control/ingest/integration checks passed: storage 4/43, migration 3/44, contracts 3/33, control 21/633, ingest 10/174, and integration 10 tests.

The final canonical suite reported 498 passed and zero failed, with 5,603 assertions across 72 files. Lint, root/mobile typechecks, formatting/diff checks and relevant contracts/control/ingest builds passed; built-worker smoke passed 2/28. The unchanged strict C88 independent-handle no-memory contention failure remains open; this run does not claim it repaired. The ignored iOS 26.5 harness (PID38078) passed the four-kind `Received` contract, canonical date/private-extra negative checks, Expo SHA-256 over the 657-byte body and two actual-native negative guard probes. Its real empty-pool request performed zero raw native reads (`rawReadCount=0`). The fixture is stopped. The standard-entrypoint Release app was rebuilt, installed and launched as PID40233; read-only metadata confirms native schema11 and zero upload batches in all three connector databases. Manual UI interaction, native positive TLS, authentic WhatsApp source currentness, C88, terminal/job/provider outcomes and clean production worker replacement remain unproved. No source/cloud/provider/Fly operation or spending occurred.
