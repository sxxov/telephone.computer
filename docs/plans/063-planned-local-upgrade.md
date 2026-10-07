# Plan063: one planned upgrade of the retained local run

Status: **One-shot retained upgrade and normal Simulator signing correction completed; Plan062 B user flow and subsequent natural replacement verified.** 2026-10-08, Asia/Kuala_Lumpur. Retained parent24940 remains running; the handoff claim stays consumed.

## Completed downstream proof — 2026-10-08

The normal-signing app preserves all native tables and ordinary same-actor auth. Principal selected the exact internal Expo metadata exception documented in Plan062; no generated project/dependency/artifact patch was applied. The exact B continuation now completes through original terminal/native ACK, two-memory common suggestion, unedited quoted Send/Web Read and relaunch. Generation6 naturally retired into verified available generation7, and the historical B lookup matches after retirement. Run6known/0unknown/0in-flight/6remaining; no second handoff or backend restart occurred. [Plan060](060-whatsapp-live-local-handoff.md#completed-retained-user-flow-proof--2026-10-08) records the precise proof boundaries.

## Historical upgrade checkpoint — 2026-10-08

Immediate preflight matched the frozen snapshot. Captured parent68203 stopped through its existing command and exited0; the exact captured owner root was absent. The exclusive handoff/claim executed once, applied control017/018 and tenant016, verified owner registry15→16, and published clean generation6 before new parent24940 started the original control origin. Journal and B evidence remain unchanged:5known/0unknown/0in-flight/7remaining, no B terminal or suggestion dispatch. The new parent stays running; the consumed claim cannot be retried.

In-place app installation relocated its Simulator data container. Authoritative container lookup and full ten-table equality establish preservation, independently of the changed path. The app retains one linked account, two chats and Bsequence18. Same-actor sign-in is currently blocked by a Simulator packaging regression: captured-app security diagnostics report−34018, the installed executable lacks simulated entitlement sections, and its build disabled Xcode signing. The working Plan057 executable embeds the existing application identifier. Sol independently verifies this difference. Principal selected the normal-signing correction and conditionally approved installation after the gates below; no application source, Keychain access-group, credential or source-state change is included.

### Approved build-only correction

1. Keep retained parent24940 and its owner/manager running. Do not rerun the consumed handoff. Verify the already-upgraded published record, registry16, available generation6, original B and unchanged5/0/0/7 journal.
2. Rebuild the identical frozen Release source and native framework, removing only the prior `CODE_SIGNING_ALLOWED=NO` override. Preserve the original `EXPO_PUBLIC_CONTROL_URL=https://localhost:52569` build input. Only the verified disposable task-owned Go build cache may be removed for space; preserve artifacts, framework and live evidence.
3. Copy the result to the distinct private signed-action candidate. Require embedded XML/DER semantics to match the working artifact's sole `application-identifier=98RTH74GX6.computer.telephone.messenger`, no new access groups, same JS/native code/resources and strict signature. Freeze the expected executable/link/signature differences and candidate hashes. A different identity or unexplained code/resource difference stops installation.
4. Capture a fresh complete native ten-table baseline immediately before exact-app termination and in-place installation. Rediscover the authoritative container afterward and compare the same full projection and named B. Do not uninstall, reset, relink, delete Keychain items or inject the diagnostic HTTP session.
5. Launch and sign in normally as the same actor. Only after app login and preservation pass, use the already-approved exact saved-B continuation and at most one missing real suggestion call. Then prove original terminal/native ACK, common Show/Use, explicit quoted Send, Web delivery/read and relaunch without duplicates.

```sh
EXPO_PUBLIC_CONTROL_URL=https://localhost:52569 xcodebuild \
  -workspace messenger/ios/telephonecomputer.xcworkspace \
  -scheme telephonecomputer -configuration Release -sdk iphonesimulator \
  -destination 'platform=iOS Simulator,id=E3B3901E-53F6-4523-BD8F-3720FE30AD52' \
  -derivedDataPath /private/tmp/telephone-plan047-native016 \
  ONLY_ACTIVE_ARCH=YES build
```

## Goal and scope

Add one explicit, owner-controlled upgrade path for the existing Plan060 local run. It may replace the currently owned, unreserved generation 5 worker in the same fixed slot after the exact old parent closes, while preserving the original actor, paid group, tenant database, run directory, provider journal, real-mode marker, and unresolved native upload obligation. This is a process/resource handoff only. It does not repair or complete 060B, settle its old upload, create another reservation, or make another provider call.

The strict Plan060 sidecar preflight must capture the actual journal snapshot; the currently reviewed snapshot is 5 known, 0 unknown/in-flight, and 7 remaining calls. The durable migration enforces bounded nonnegative counts rather than those run-specific values. The real-mode marker is enabled and remains one-way; generation 5 is clean and AVAILABLE with no reservation or unfinished replacement; the original 060B batch remains without a committed terminal. The run path already contains `NON-RESUMABLE-EVIDENCE-ONLY.json`. Read the original journal inode and exact bytes/prefix, marker bytes, slot tuple, actor/group/tenant IDs, and current run ID from the retained run and record them at handoff. Do not copy example values or infer them from a PID, port, process listing, database filename, or discovery scan.

## Repository seams and proposed files

Current control migrations 016–018 and tenant migrations 015–016 must be integrated in their existing order. Current schema migration 016 constrains `ingest_worker_slots.state` to `available`, `reserving`, `active`, `quarantined`, or `replacing`. `IngestReservationService` selects only `available` slots. `IngestRecycleManager` is specifically for an existing quarantined reservation and records reservation terminal, old-resource destruction, candidate verification, then publishes the successor. Generation 5 has no reservation, so creating a fake reservation or calling the existing replacement manager would misstate history.

Keep the ordinary reservation/recycle flow unchanged. Reuse the existing `quarantined` slot state as the admission block and add a narrow durable planned-upgrade record; do not rebuild the slot table or add a new state enum:

| Path                                                                                                                                                                           | Proposed change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/storage/migrations/control/017-planned-local-slot-upgrades.ts`                                                                                                       | Add the one-time upgrade table, phase/immutable-column constraints, and no account/group/tenant foreign keys. Leave the existing slot-state CHECK unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `packages/storage/src/control.ts`                                                                                                                                              | Add the matching row type, including the explicit upgrade phase.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `packages/storage/src/migrate.ts`                                                                                                                                              | Integrate control migrations 017 and 018 after 016 and tenant migration 016 after 015; keep catalog checks and normal reopen behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `packages/control/src/tenants.ts`                                                                                                                                              | Use the existing tenant readiness seam to verify the ready manifest and owner-registry schema-version transition from 015 to 016 after tenant migration and before service admission.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `tests/fixtures/planned-local-slot-upgrade.ts`                                                                                                                                 | Add a test-only, typed coordinator for exact compare-and-set, durable phase updates, and final publication. It does not create or settle reservations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `tests/fixtures/ingest-local-lifecycle.ts`                                                                                                                                     | Add typed `startUnreservedSuccessor(resource)` and `verifyUnreservedSuccessor(resource, candidate)` owner methods backed by captured child handles. No fake lifecycle operation or reservation is fabricated.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `tests/fixtures/planned-local-upgrade-parent.ts`                                                                                                                               | Add the typed synthetic JSON-lines stdio lifecycle proxy and actual parent entrypoint. The captured parent owns the existing lifecycle object/child handles; the child emits one ready frame after installing its stdin reader, then handles one correlated request at a time. Both directions enforce a 64 KiB UTF-8 frame bound while scanning chunks. The parent bounds every request, rejects and clears all pending work on protocol/timeout/EOF/exit, and awaits exact-child teardown on startup failure. Stop succeeds only after a valid stop reply, real owner close, exact empty-root removal, exact child exit 0, and independent root-absence check. |
| `docs/scratch/plan063-local-upgrade-handoff.ts`                                                                                                                                | Validate the explicit run snapshot and create the exclusive exit-witness record from the calling controller's captured session result and fixed pre-captured owner-root path. It must not discover processes or ports.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `docs/scratch/plan060-retained-local.ts`                                                                                                                                       | Branch on `--planned-upgrade <exact-run-directory>` before importing or executing the fresh-run initializer, which otherwise creates a run directory, marker, and databases at top level. Validate and consume the one-shot claim before opening or migrating a database. Reject an invalid/reused handoff; never fall back to fresh setup or generic resume.                                                                                                                                                                                                                                                                                                    |
| `tests/storage/planned-local-slot-upgrades-migration.test.ts`, `tests/storage/admitted-upload-continuations-migration.test.ts`, `tests/integration/observed-work-path.test.ts` | Use existing old-catalog migration tests for migration/reopen preservation and the existing integration fixture for actual captured-parent stop, current-catalog reopen, CAS, child verification/publication and crash-cut refusal.                                                                                                                                                                                                                                                                                                                                                                                                                              |

### Private parent transport

Use captured child stdin/stdout pipes with newline-delimited JSON. Do not use Bun's `ipc` socket: the focused integration child reported `Unable to start IPC socket`, had `process.send === undefined`, and exited before its first request, while a standalone smoke could initialize. The resolved protocol keeps the existing typed lifecycle command/reply variants and adds one session-bound ready frame:

```ts
type ReadyFrame = { kind: "ready"; sessionId: string };
type CommandFrame = Command & { requestId: string };
type ReplyFrame = Reply & { requestId: string };
```

A frame is UTF-8 JSON plus one newline; its encoded JSON body may be exactly 65,536 bytes, excluding the newline. Scan each incoming chunk before appending it to retained data so oversized frames never accumulate or parse. Assemble at most one bounded raw frame, then decode it with fatal UTF-8 validation; this accepts multibyte sequences split across chunks and multiple complete lines in one chunk. Reject invalid UTF-8/JSON/schema, missing final newline, duplicate/unknown/mismatched request IDs, and any frame over the bound. Encode and size-check every outbound frame too; await stream-writer readiness and completion after flushing before considering a write complete, especially for stop. Only one child command may be in flight; reject a second rather than keeping an unbounded queue. Readiness, each request, and stop waits are finite. Any timeout, malformed protocol, EOF, or child exit rejects and clears all pending state; timed-out mutations are never retried. Protocol stdout carries frames only; errors remain sanitized and never echo argv, keys, request bodies, or config values.

Migration 017 adds one `planned_local_slot_upgrades` row per `run_id` and per `slot_id`. Store actor/group/tenant IDs as immutable values without foreign keys so account erasure and 30-day group cleanup are never blocked. No FK is needed for the local `slot_id`; the coordinator compares it with the exact slot row before transition. Columns: `upgrade_id` primary key; run/actor/group/tenant/owner-database/slot identifiers; constrained `phase`; exact old resource payload, origin, WSS path, authority ID, credential digest, clean receipt and verified time; parent session ID, exit code constrained to 0, `owner_close_completed=1`, handoff SHA-256, one-shot claim SHA-256, exact pre-captured owner-root, journal and mode-marker paths and `owner_root_absent=1`; journal device, inode, byte length, prefix SHA-256; marker SHA-256; old and new owner-registry digests for the guarded tenant schema15→16 transition; shared-SQL provider call cap and known/unknown/in-flight/remaining counts bounded by safe nonnegative integers, with their sum equal to the cap and unknown/in-flight equal to zero; exact historical control-database accepted terminal `acceptance_id` set (at most128 IDs, canonical JSON payload at most16KiB) and binding digest; pending 060B batch ID/body SHA-256 and complete content-free immutable evidence projection SHA-256; nullable candidate resource payload, worker origin, control origin, WSS path, lifecycle authority ID, credential digest and creation receipt; nullable verified clean receipt, verification digest and verified time; captured original control origin and configured shared TLS CA and separate control/worker leaf DER SHA-256 identities; `created_at` and nullable `published_at`. Candidate identity/creation fields are all absent in `slot_quarantined` and all present from `candidate_created`; clean/verification fields are absent through `candidate_created` and all present in `candidate_verified` and `published`; `published_at` is present exactly when phase is `published`. Use SQLite integer checks for nonnegative device/byte/count values and positive inode; validate SHA-256 fields as 64 lowercase hex characters. Database triggers reject changes to recorded evidence and old/candidate identity fields; only the coordinator's monotonic phase/candidate verification publication fields may be updated. A named account/group erasure operation may delete matching history explicitly before identity cleanup. Store no message content, provider request/response bodies, keys, cookies, or full process environments.

```ts
type PlannedUpgradePhase =
  "slot_quarantined" | "candidate_created" | "candidate_verified" | "published";

interface Plan060UpgradeHandoff {
  version: 1;
  runId: string;
  parentSessionId: string;
  parentExitCode: 0;
  ownerCloseCompleted: true;
  ownerRootPath: string;
  journalPath: string;
  modeMarkerPath: string;
  ownerRootAbsent: true;
  actorId: string;
  groupId: string;
  tenantId: string;
  ownerDatabaseName: string;
  oldResourcePayload: string;
  oldWorkerOrigin: string;
  oldWssPath: string;
  oldLifecycleAuthorityId: string;
  oldCredentialDigest: string;
  oldCleanReceiptId: string;
  oldVerifiedAt: string;
  unresolvedBatchId: string;
  unresolvedBatchBodySha256: string;
  unresolvedBatchEvidenceSha256: string;
  unresolvedBatchTerminalAbsent: true;
  historicalControlAcceptanceIds: string[];
  historicalControlAcceptanceBindingsSha256: string;
  oldOwnerRegistryDigest: string;
  newOwnerRegistryDigest: string;
  controlOrigin: "https://localhost:52569";
  tlsCaDerSha256: string;
  controlTlsLeafDerSha256: string;
  workerTlsLeafDerSha256: string;
  journalDevice: number;
  journalInode: number;
  journalByteLength: number;
  journalPrefixSha256: string;
  modeMarkerSha256: string;
  knownCalls: number;
  unknownCalls: 0;
  inFlightCalls: 0;
  remainingCalls: number;
  providerCallCap: number;
}

interface PlannedLocalWorkerCreatedCandidate {
  resource: IngestResource;
  resourcePayload: string;
  workerOrigin: string;
  wssPath: string;
  controlOrigin: "https://localhost:52569";
  tlsCaDerSha256: string;
  controlTlsLeafDerSha256: string;
  workerTlsLeafDerSha256: string;
  credentialDigest: string;
  lifecycleAuthorityId: string;
  creationReceiptId: string;
}

interface PlannedLocalWorkerVerifiedCandidate extends PlannedLocalWorkerCreatedCandidate {
  cleanReceiptId: string;
  verificationDigest: string;
  verifiedAt: string;
}

interface PlannedLocalWorkerOwner {
  startUnreservedSuccessor(
    resource: IngestResource,
  ): Promise<PlannedLocalWorkerCreatedCandidate>;
  verifyUnreservedSuccessor(
    resource: IngestResource,
    candidate: PlannedLocalWorkerCreatedCandidate,
  ): Promise<PlannedLocalWorkerVerifiedCandidate>;
}

interface PlannedLocalSlotUpgrade {
  begin(handoff: Plan060UpgradeHandoff): Promise<{ upgradeId: string }>;
  recordCandidateCreated(
    upgradeId: string,
    candidate: PlannedLocalWorkerCreatedCandidate,
  ): Promise<void>;
  verifyCandidate(
    upgradeId: string,
    candidate: PlannedLocalWorkerVerifiedCandidate,
  ): Promise<void>;
  publish(
    upgradeId: string,
    candidate: PlannedLocalWorkerVerifiedCandidate,
  ): Promise<void>;
}
```

The control and worker certificates are distinct hostname-bound leaves under the same CA. Record and compare both DER fingerprints separately; never compare the worker leaf against the control leaf. The strict Plan060 sidecar requires providerCallCap12 and the reviewed exact5/0/0/7 counts; shared SQL records the actual bounded cap/count snapshot without those fixture literals.

`Plan060UpgradeHandoff` is a strict parsed record, not arbitrary caller options. The declaration shows the required data shape. Before the control CAS, the coordinator opens the control database and, in a control read transaction, requires the exact sorted historical accepted `acceptance_id` values and canonical binding digest to equal the handoff. Separately, it opens the tenant database and reads batch, candidate, member, and work/receipt evidence for 060B, matching the batch ID/body digest and proving there is no terminal receipt or terminal row. This check is read-only and finishes before listener creation; no cross-database atomicity is claimed. `begin(handoff)` then reads control slot/reservation/replacement state plus journal/marker identities and refuses any mismatch. It does not accept a caller-supplied current-slot value to compare against itself.

`handoff_ready` belongs only to the sidecar handoff record; the database row is inserted atomically with the `available`→`quarantined` compare-and-set. `IngestReservationService` cannot select that slot, and `reconcilePersistedReservations()` has no reservation to recover. If crash evidence is incomplete after that CAS, leave the row in its last durable phase and the slot `quarantined`. There is no automatic resume/reconcile path for this one-shot record.

## Handoff record and command ownership

### Resolved schema transition and entrypoint dispatch

`packages/control/src/tenants.ts` adds internal `advanceLocalTenantSchema16(controlDb, tenantDb, { tenantId, databaseName, oldRegistryDigest, newRegistryDigest }): Promise<void>`. This is the narrow local readiness seam specified above, without an HTTP route. First verify exact `tenant_identity` and `hasCurrentTenantManifest`. In a CONTROL-only transaction, select the same operation-plus-tenant projection used by the coordinator, require `ready=1`, operation `state=ready`, schema15, exact database/tenant and old SHA-256 of `JSON.stringify(registry)`. Compare-and-set only `tenants.schema_version` from15 to16 with one affected row; do not change timestamps or provisioning history. Reread that exact projection and require the precomputed new digest, or throw to roll back. Schema16 is not an idempotent success. The caller owns the one-shot/stopped-parent/no-listener guarantees. Synthetic old-catalog tests cover this transition separately from the current-catalog actual-parent integration.

```ts
await advanceLocalTenantSchema16(controlDb, tenantDb, {
  tenantId: handoff.tenantId,
  databaseName: handoff.ownerDatabaseName,
  oldRegistryDigest: handoff.oldOwnerRegistryDigest,
  newRegistryDigest: handoff.newOwnerRegistryDigest,
});
```

The ignored `plan060-retained-local.ts` becomes a small exclusive dispatcher: no arguments dynamically imports the unchanged fresh initializer in ignored `plan060-retained-local-fresh.ts`; exact `--planned-upgrade <run-directory>` dynamically imports the one-shot upgrade module. Invalid arguments throw. The existing ignored initializer stays in scratch; no ignored artifact becomes tracked. The dispatch occurs before fresh initializer imports/effects, so an invalid or consumed handoff cannot fall through into signup, marker/journal creation or worker startup.

Only the current Plan060 parent interactive session captured by the strict sidecar preflight (currently session **68203**) owns the live harness input and lifecycle-owner object. The running process recognizes `stop` (not a newly added `upgrade` command); editing the on-disk script does not change that process. Before stopping it, capture the exact old slot/resource tuple and exact owner root `runDirectory/worker-resources`. Send only the existing `stop` command through the captured session ID. Its shutdown stops the control listener, drains/closes the service and attached manager, closes the owner so its captured child handles are destroyed and waited, removes that exact owned scratch root, then closes database handles and exits. `lifecycleOwner.close()` resolves `void`, with no per-child destruction receipt; the evidence is its successful completion, the parent session's exit code 0, and absence of the pre-captured root after exit. The retained harness signals exit code 1 if shutdown fails. Do not invent a destruction receipt from a void return or enumerate unrelated directories.

The controller that owns the actual session handle is the only exit witness: proceed only after the exact captured session ID completes with exit code 0. After observing it, the controller writes the exclusive content-free `PLANNED-UPGRADE-HANDOFF.json`; the record includes the exact run ID, session ID/exit result, successful owner-close and fixed-root-removal observations, old slot/resource tuple, and identity digests/counts captured before stop. The controller must not substitute process-ID lookup, port probing, `lsof`, arbitrary scratch-directory discovery, or an operator assertion for the captured owner and session result. If the session does not provide that witness, leave the run stopped and do not launch a replacement; retain its state for evidence.

The handoff file is created once (`wx`, mode 0600), file-fsynced, then its directory is fsynced. Before opening or migrating either database, the accepted one-shot invocation must also create `PLANNED-UPGRADE-CLAIM.json` with exclusive creation and the handoff digest; fsync the file and run directory. This claim consumes the handoff even if the process crashes before the database CAS. No later invocation may retry or auto-resume it. The new one-shot upgrade invocation must match its run ID, the captured session ID exit witness, exact run path, identity digests, and count snapshot. It does not edit or remove the original non-resumable marker. A second invocation, existing claim, absent witness, changed journal inode/prefix, changed mode marker, any unknown/in-flight provider call, any mismatch from the count snapshot captured by the strict Plan060 sidecar preflight, or altered actor/group/tenant binding is refused.

`createControlAuth` currently receives an in-memory random secret, so a process restart cannot preserve the existing Better Auth session cookie. Keep the same verified synthetic user row and credentials; the app may need ordinary sign-in after the service returns. This does not authorize account recreation, source relinking, or a native reset. Do not place the password or auth secret in the handoff record.

## Planned transition

1. While the original service is still the owner, capture a read-only content-free snapshot of the exact synthetic actor/group/tenant, slot tuple, unresolved 060B native obligation, provider journal, and marker. Confirm the exact known/unknown/in-flight/remaining count snapshot; the current reviewed snapshot is 5/0/0/7. This captures evidence only; it does not process the old batch or alter app/native state.
2. Send only the existing `stop` command through the captured session ID. The current process drains service/manager and closes the lifecycle owner. The controller observes exit code 0 and absence of the exact pre-captured `runDirectory/worker-resources` root, then creates the fsynced handoff record. No custom command is injected into the already-running process.
3. The planned-upgrade entrypoint branches before importing or executing the fresh-run initializer, accepts only that handoff record, creates and fsyncs the exclusive one-shot claim, then opens the existing `control.db` and owner `.db` from the exact run path. Run control migrations 017 and 018 after 016 and tenant migration 016 after 015, close and reopen through normal openers, then verify through `packages/control/src/tenants.ts` that the tenant ready manifest and owner-registry schema version transition from 015 to 016. Before any listener or admission, verify actor/group/tenant, control acceptance bindings, tenant batch/candidate/member/work/receipt proof, unresolved batch hash, slot tuple, journal metadata, real marker, exact original control origin `https://localhost:52569`, and configured TLS CA and leaf DER SHA-256 digests. Never call signup, group creation, tenant provisioning, or the fresh-run initializer. Do not replace or rewrite the journal or marker. If process loss happens before the quarantine CAS, the persisted slot may remain AVAILABLE; the consumed claim and non-resumable run marker still prohibit starting a listener or admitting work.
4. Before creating any worker listener, and only after every migration, manifest, and registry check succeeds, one control-database transaction inserts the unique planned-upgrade row and compares-and-sets the exact generation 5 slot from `available` to `quarantined`. Match the entire old slot tuple, lifecycle authority, origin, WSS path, credential digest, clean-receipt ID and verification timestamp; also require no active/reserving/quarantined reservation for this slot or tenant and no unfinished replacement. Insert no reservation. A lost CAS, duplicate upgrade, stale tuple, or any existing upgrade row refuses without opening a listener. Existing reservation selection ignores `quarantined`; `reconcilePersistedReservations()` and `IngestRecycleManager` have no reservation from which to create a candidate.
5. Create a genuinely fresh generation 6 resource for the same slot ID and tenant/owner registration. Use the existing local TLS CA and actual child entrypoint, a fresh `credentialSecret`, fresh `lifecycleAuthorityId`, and empty scratch. Preserve the exact original control origin `https://localhost:52569` and configured shared TLS CA and separate control/worker leaf DER SHA-256 identities, including the existing port; bind those identities into preflight and verification. The test-only stable owner starts it through `startUnreservedSuccessor(resource)`, captures its direct child handle, and returns a `PlannedLocalWorkerCreatedCandidate` containing resource identity, fresh lifecycle authority ID, and creation receipt only. Record `candidate_created` with those fields; clean receipt and verification fields remain absent. Then call the exact owner seam `verifyUnreservedSuccessor(resource, candidate)` with that created candidate. It independently verifies exact resource/origin, clean scratch, TLS trust, and live unreserved response, returning a distinct `PlannedLocalWorkerVerifiedCandidate` with clean receipt, verification digest, and time before advancing to `candidate_verified`. The provider mode stays real, but no provider call is dispatched as part of upgrade. Child startup validates the same journal/run identity and mode before listening. The parent independently verifies exact retained journal identity, bytes/prefix and parsed known/unknown/in-flight/remaining counts before creation and after clean HTTPS verification, before publication/admission. These counts are parent-verified, not child-reported. Preserve one-way real mode, zero startup/provider egress and the single child journal writer; never recreate the journal or normalize counts.
6. After verification, one transaction compares the slot against the exact quarantined generation 5 tuple and durable upgrade phase; it publishes generation 6's exact tuple, new credential digest, fresh lifecycle authority ID, verified clean receipt/time and `available`, and marks the one-time record `published`. The new lifecycle authority ID replaces the old authority for all new operations; the old authority ID remains only as immutable CAS history. Only then start the control listener and attach ordinary reservation admission. If the process dies after this commit but before listener/owner handoff is complete, the slot can persist as AVAILABLE without a process owner; the one-shot entrypoint must still refuse automatic restart. The existing unresolved 060B batch, body/digest, native terminal absence and cursor remain byte-for-byte/identity-for-identity unchanged.
7. Report only the new generation 6 slot state, same actor/group/tenant/run IDs, journal inode/prefix digest and paid-call counts. Keep the original mode marker and non-resumable history. Do not send a source message, reserve a slot, dispatch to OpenAI, or claim 060B completion.

## Crash cuts and fail-closed behavior

Maintain a seven-cut evidence matrix: handoff file creation; one-shot claim creation; migration; the `available`→`quarantined` transaction; candidate creation; candidate verification; and final publication. After handoff creation but before claim creation, no claim is consumed: the slot remains `available` and an explicitly authorized first invocation is distinct from automatic recovery. From durable claim creation onward, the slot may still remain `available` before CAS, but the consumed claim prohibits listener startup or automatic retry. After the CAS and before publication, the slot stays `quarantined`. After publication, it may be `available` without an owner; the claim and published database row still prohibit restart. Never claim the slot is durably quarantined at cuts where the CAS did not commit. Candidate-process exit/destruction uncertainty is recorded as uncertainty, not inferred from absence of a PID or port. Recovery requires a separately reviewed exact-owner procedure.

## Synthetic/no-egress acceptance before any live use

Register the new control continuation HTTP, both migration suites, and private lifecycle transport/parent suites in `package.json`'s existing explicit test-file list. This keeps the canonical Bun test command covering the new reviewed boundaries. Ignored sidecar smoke tests remain a separate local command; tracked tests do not depend on scratch files.

- Control migrations 017/018 and tenant migration 016 apply to copied synthetic databases in order, pass integrity/foreign-key/catalog checks, close/reopen, and preserve every existing row and exact unresolved-batch hash. Readiness manifest and owner-registry schema version transition from 015 to 016 before admission. Rollback leaves the original database unchanged.
- The CAS refuses each stale field independently, duplicate upgrade IDs, live reservations, unfinished replacements, a changed run/actor/group/tenant, changed journal inode/prefix, changed marker, wrong paid counts, unknown/in-flight calls, and any operation lacking the the captured session ID exit-0 witness.
- Reservation selection cannot see `quarantined`. A killed upgrade before its CAS can leave the old slot `available`, but the consumed claim forbids a listener or retry. A killed upgrade after its CAS leaves the slot `quarantined` until final publication. A killed upgrade after publication may leave the new slot `available`, but startup still refuses automatic resumption. A completed synthetic upgrade exposes only generation 6 with its fresh credential, lifecycle authority ID, clean receipt, and preserved control origin/TLS identities.
- Keep the two evidence boundaries explicit: existing old-catalog control/tenant migration tests prove the schema015→016 transition and preservation; the actual-parent integration fixture starts on the current catalog and proves stop→exit0/root absence→reopen→CAS→child→publication. Its migration calls are no-ops and do not establish an integrated old-schema migration sequence. Do not downgrade a fixture or rewrite migration history to manufacture that claim.
- Actual-child tests use synthetic provider responses and prove exact-child lifecycle, empty fresh scratch, existing CA hostname binding, no inherited key outside the explicit child allowlist, unchanged journal bytes/inode through both child generations, zero provider egress, and exact captured child destruction on normal close.
- Reopen tests prove the original actor/group/tenant and unresolved 060B native batch survive unchanged. The one-shot record cannot be applied twice, and a missing/corrupt/duplicate record never falls through to fresh setup.

These tests are necessary but do not authorize running this upgrade. Principal and Sol must review the implementation diff and the synthetic crash-cut evidence before any live-run action. No Fly/Turso infrastructure, native reset/relink, provider call, source send, Android/physical-device action, external publication, commit, or new Plan060 acceptance claim is included.

## Resolved crash-process validation extension — 2026-10-08

The principal approves this targeted no-egress test extension after Sol review. Live actions remain outside this approval.

1. Add `tests/fixtures/planned-local-upgrade-coordinator.ts`: one narrow subprocess entrypoint and its captured controller. Reuse `JsonLineFrameDecoder`, `encodeJsonLineFrame`, `writeJsonLineFrame` and `CorrelatedReplyLedger` from the existing transport fixture, with strict typed command/reply variants and the same64KiB UTF-8 limit. The controller keeps the real lifecycle owner and direct worker handles; the coordinator subprocess owns only its database handles and in-memory handoff map. Two bounded nested owner commands call the controller's existing `startUnreservedSuccessor` and `verifyUnreservedSuccessor` methods. No PID lookup, worker discovery, production crash flag or source/provider call is introduced.
2. Reuse the already explicitly registered `tests/integration/observed-work-path.test.ts` for the four coordinator cuts. Factor its existing planned-upgrade prelude into a test fixture used by the happy path and each distinct disposable cut run. The child acknowledges only after the real coordinator `begin`, `createAndRecordCandidate`, `verifyCandidate` or `publish` method has returned after its committed transaction, then waits for another explicit command. The controller SIGKILLs and awaits that exact captured child after the correlated acknowledgement. It never treats process death as an owner-close witness.
3. Reopen exact control/tenant files through normal openers; check integrity/FKs, exact slot tuple/phase, historical/pending batch projection, journal inode/bytes and mode marker. A fresh coordinator with a counting/rejecting owner must refuse create/verify/publish because it does not own the original handoff, with zero owner calls; duplicate begin also refuses. Before cleanup, show any candidate still belongs to the surviving captured lifecycle owner. Cleanup follows assertions and uses that exact owner only; uncertainty cannot be converted into success.
4. Keep private pre-CAS evidence in ignored `docs/scratch/plan063-sidecar-smoke.test.ts` and a narrow ignored startup test of the actual `plan060-live-worker.ts` entrypoint. Label real captured-process termination separately from ordinary exceptions and close/reopen simulation. Test valid synthetic retained journal/mode startup with blocked provider transport and unchanged journal; reject wrong run/device/inode, malformed journal and changed mode before listening. Do not add a health/count endpoint. Register any additional tracked transport test in the existing canonical explicit test-file list; the reused integration file is already listed.

```ts
const child = await startPlannedLocalUpgradeCoordinatorProcess({
  controlDatabaseUrl,
  tenantDatabaseUrl,
  handoff,
  owner: successorOwner,
});
await child.begin(); // reply follows the committed slot_quarantined transaction
await child.createAndRecordCandidate(); // reply follows candidate_created commit
await child.killAndWait(); // only this captured coordinator; owner survives
// Reopen, verify exact persisted evidence, then test fresh-coordinator refusal.
```

The seven named cuts remain separate rows: handoff-file, durable claim, migration, slot_quarantined, candidate_created, candidate_verified, published. Do not claim seven SIGKILL cuts unless all seven actually run that way. Post-create acknowledgement covers loss after phase recording, not every instant between child creation and recording. Coordinator death with the lifecycle owner surviving does not prove host/power loss, lifecycle-owner death, physical erasure or recovery of an ownerless published worker. Current-catalog process integration remains separate from genuine old-catalog migration evidence.

The final publication compares and CAS-matches all old resource and metadata fields, including origin, WSS path, lifecycle authority, credential digest, clean receipt and verification time. CONTROL full grant/declaration JSON is parsed through the existing schemas and projected with `receivedGrantKey`/`receivedDeclarationKey` before comparison with TENANT canonical tuple evidence; raw representations are not interchangeable. The current-catalog fixture derives its credential from its actual selected resource generation. These corrections change no live row or source identity.

## Validation checkpoint — 2026-10-08

Sol's final integrated source review finds no remaining concrete correctness issue. Focused created/verified coordinator cuts exit naturally0 with93/94 assertions; all four coordinator cuts now pass in the running canonical suite; its happy path also passes. The actual canonical footer is909pass/11fail/11689assertions/107files; the11 fixture failures and corrective reruns are recorded below. Private actual-worker startup passes2/62 with blocked provider fetch, valid unchanged journal/mode and six before-listen refusals. Private sidecar smoke passes3/24: a captured synthetic writer fsyncs handoff/claim, signals readiness, is SIGKILLed and awaited; the actual dispatcher then refuses its consumed claim without opening a database. This is not a kill at the actual live sidecar claim write.

| Cut                | Evidence boundary                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Handoff file       | Validation exceptions; no isolated process kill. File creation alone does not consume the claim.                                |
| Durable claim      | Synthetic durable-claim writer SIGKILL plus actual dispatcher restart refusal.                                                  |
| Migration          | Genuine old-catalog15→16 migration/registry close-reopen4/51; no migration-process kill.                                        |
| slot_quarantined   | Actual coordinator committed ACK, captured SIGKILL, normal reopen/refusal; case passes in the running canonical suite.          |
| candidate_created  | Same coordinator boundary; focused1/93 natural exit0 and canonical case pass, surviving owner verifies candidate through HTTPS. |
| candidate_verified | Same coordinator boundary; focused1/94 natural exit0 and canonical case pass, surviving owner verifies candidate through HTTPS. |
| published          | Actual coordinator committed ACK, captured SIGKILL, normal reopen/refusal; case passes in the running canonical suite.          |

The retained live preflight remains5/0/0/7 with terminal-absent exact B evidence. Live handoff/upgrade is unexecuted and not cleared by these checks.

### Completed validation and corrective evidence

The canonical run finishes909pass/11fail/11689assertions across107files (1377.4s), with all four coordinator cuts and direct happy path passing. It is not a green canonical run. Six initially reported catalog/pending-mock failures are corrected and their whole six files pass39/545 on pinned Bun1.4.2. Four later exact016 migration tests had accidentally called the latest catalog through018; six call sites now use the existing through016 provider, preserving all frozen fingerprints and assertions. That whole file passes6/58. One source-event test expected the bare old binary log; its corrected assertion binds exactly one captured binary digest/byte count to actual persisted staged bytes. Its full isolated scenario passes1/49, including native terminal recovery, second-group extraction/classification reuse and funding preservation. No shared helper or production change follows the canonical run. Sol reviews all corrections. Principal acceptance of this explicit combined evidence remains pending before the reviewed live sequence.
