# Preserve reservation history and replace exact local resources

Status: **Approved partial local lifecycle implemented and verified**. 2026-10-07, Asia/Kuala_Lumpur. The principal explicitly approved the resolved files, references, migrations, internal contracts, direct manager association and test-only actual local adapter after senior review. Canonical checkpoint:834tests/9881assertions, zero failures; the final fixture ordering correction has separate passing process checks. Production/hosted lifecycle and whole-reservation reporting remain open.

## Scope and approved references

Implement historical reservations and the control-owned exact-resource lifecycle locally. Keep one fixed slot, the same synthetic control/tenant files and fixture identity across two reservations. Preserve old reservation IDs, immutable resource/fence/activation bindings, requests, tickets, admissions, context authority and observed-work/terminal evidence. Quarantine stays exclusive until destruction and independent clean replacement are verified. Only then retire the old reservation and publish fresh capacity in that same slot.

The approved references are control migrations [012](../../packages/storage/migrations/control/012-ingest-reservations.ts), [014](../../packages/storage/migrations/control/014-context-read-grants.ts), current [ControlSchema](../../packages/storage/src/control.ts), [migration runner](../../packages/storage/src/migrate.ts), [IngestReservationService](../../packages/control/src/ingest-reservations.ts), actual [worker server/close](../../packages/ingest/src/server.ts), [ingest requirements](../requirements/ingest.md) I01/I02/I06/I12–I17 and terminal reset, and the ingest-processing/fly-operations/api-contracts/acceptance-evidence workflows. Use current plain TypeScript, canonical parameter intent, ArkType boundary validation and explicit async ownership. No generic provisioning framework is proposed.

This slice uses no Fly operation, paid provider, new source message, retained-device migration or production/host service installation. The local adapter is test-only. Persistent local handoff, whole-reservation worker reporting, never-admitted/admitted-incomplete replay, general AI quality and Fly resource proof remain separate reviewed scopes.

## Current causal findings

1. Migration012 has inline unconditional UNIQUE tenant and slot constraints and a three-state reservation CHECK. Migration014's unique `(id,resource_payload,worker_fence)` key is a parent of context-ticket FKs. Removing an index cannot remove the inline constraints or extend that CHECK.
2. `#select`, `#join` and the allocation transaction in `#reserveOwned` select a tenant reservation without a state filter. With history, each must distinguish live ownership from a retired row. Quarantined rows remain live for allocation exclusivity.
3. `#select` compares an old request's payload but then ignores its saved reservation ID. An old operation may reach a newer reservation; today a later PK conflict rolls allocation back. Resolve the historical request before selecting capacity and recheck it before allocation CAS.
4. `#quarantine` changes control state and drains/closes its owner. It does not terminalize the tenant's persisted write authority or delete/replace resources. The worker's actual `close()` drains sockets/tasks and closes SQLite, leaving the destructible files in place. Startup only finds active/reserving rows; persisted quarantine is never replaced.
5. Accepted terminal lookup is deliberately independent of live reservation authority. Missing acceptance returns pending and supplies no proof that processing was never dispatched. Keep that contract unchanged.

## State and authority

Reservation transitions are `reserving → active → quarantined → retired`, or `reserving → quarantined → retired` on failed activation. No transition leaves `retired`; it authorizes no activation, socket, admission, context/provider work or new derived commit. Historical receipt reads remain possible.

Slot transitions are `available → reserving → active → quarantined → replacing → available`, with `reserving → quarantined` on failed activation. The old resource binding remains in the slot through quarantine/replacing. Every uncertain phase leaves both capacity and tenant allocation unavailable. Resource generation increments exactly once at the final verified replacement transaction; overflow refuses replacement.

```sql
CREATE UNIQUE INDEX ingest_reservations_live_tenant
  ON ingest_reservations(tenant_id)
  WHERE state IN ('reserving','active','quarantined');
CREATE UNIQUE INDEX ingest_reservations_live_slot
  ON ingest_reservations(slot_id)
  WHERE state IN ('reserving','active','quarantined');
CREATE UNIQUE INDEX context_reservation_resource
  ON ingest_reservations(id,resource_payload,worker_fence);
```

Retirement releases those live uniqueness entries only after clean replacement. A quarantined tenant cannot borrow another available slot. Retired rows retain the original resource_payload, worker_fence, activation_receipt, dates, metadata count and all inbound references; only state changes.

### Request ownership

Authenticate/rederive current scope first. In both selection and joining, resolve `(actor_id,operation_id)` before a tenant's current reservation. Changed payload remains operation_conflict. Matching historical payload resolves only its saved reservation ID: retired/quarantined/expired or no longer authorized returns reservation_unavailable, without joining/allocating another reservation. A valid matching live request may replay its original authority. An absent request may select only live states or fresh available capacity.

The allocation transaction rechecks prior request ownership and live tenant ownership before slot CAS or inserts. A concurrent old request therefore cannot briefly allocate a candidate, consume metadata or open activation. Independent services rely on transaction/CAS plus live unique indexes; process-local `#starting` remains an optimization. Its direct `#join` path uses the same historical ownership rule.

## Tenant terminal fencing

Add tenant015 `ingest_fence_terminals`: immutable reservation_id PK, tenant/database/resource identity, nullable generation, terminal timestamp, and unique nonnull generation. The null case records an activation that never established a claim. For a control row with worker_fence null but a persisted matching tenant claim, derive and record that exact claim generation; never guess absence from control metadata.

```ts
terminalizeIngestFence(
  input: r<IngestFenceTerminalInput>,
): Promise<
  | { kind: "terminal"; generation: number | null }
  | { kind: "identity_mismatch" | "fence_conflict" }
>;
```

This is a TenantWriter-owned operation with a direct exported storage function for independent-handle tests. In one tenant transaction: verify tenant/database, resolve the exact historical claim, verify resource/expected control fence, recognize only exact existing tombstone replay, and insert the terminal. Preserve the existing worker_fence value and claims; do not consume another generation or require an increment at the maximum value. A fresh reservation subsequently establishes its normal next generation and still refuses overflow.

`establishIngestFence` rejects a tombstone before returning an old claim or creating a new claim, including the no-claim tombstone case. Every mutation that currently checks a worker generation adds a terminal exclusion inside that same tenant transaction. For generation-only commits, the existing unique claim generation maps to the terminal generation:

```ts
.where(
  sql<boolean>`NOT EXISTS (
    SELECT 1 FROM ingest_fence_terminals
    WHERE generation=${input.workerFence}
  )`,
)
```

Audit memory/no-memory, received manifests, first-original proposal/commit, source-change decisions, observed-work/snapshot/context/attempt/result/terminal writes and `checkIngestFence`; do not limit the change to six convenient CAS sites. Existing exact read-only receipt replay may return historical evidence without a new write. A commit and terminalization serialize in the tenant DB: commits before the terminal transaction are retained; later new writes reject. Control quarantine alone is not this final persistence fence.

The guard audit includes the seventh final CAS in `packages/suggest/src/replyable.ts`. `resolveOrSealRequiredWork` and write consumers of `checkObservedWorkSources` obtain a transaction-local writer CAS before mutation; a generation/tombstone SELECT alone is insufficient. `ObservedAttemptSettlement` adds the authenticated control grant's workerFence to its internal input; extraction/classification settlement guards pending→settled with that fence, preserving exact already-settled duplicate reads. This changes no worker/native wire shape.

Control records quarantine/replacement intent first, rejects new admissions and marks captured owners retiring. Split current `#quarantine` from its unconditional finally-close: terminalize the exact tenant authority before drain/close and destructive work. An expected nonnull control fence must match the derived tenant claim; a null control fence permits only the exact matching tenant claim or a proved no-claim tombstone. Restart opens only the verified historical owner registry/identity; unavailable or changed ownership leaves cleanup blocked. No distributed SQL transaction is implied. No I/O occurs while a control retirement transaction is open. A saturated original tenant fails a fence-capacity preflight before allocating another clean slot; verified replacement capacity can still serve other tenants.

Tenant015 requires the normal migration registry and ready-manifest/version checks to move together. Only disposable synthetic stores are upgraded in this slice; existing hosted/retained stores require a separately reviewed upgrade/handoff. An older executable cannot serve those upgraded stores concurrently with this terminal-fence policy.

## Durable replacement operation and manager

Add control016 `ingest_replacements`, outside scratch. Each row has an immutable operation ID and old reservation/slot/tenant/resource/generation/credential/lifecycle-authority binding; original worker/machine/volume IDs; owner registry identity; reason; phase; create correlation ID recorded before dispatch; dispatch/evidence timestamps; exact candidate resource IDs when known; candidate endpoint/credential digest/clean receipt; and a bounded manager claim ID/fence/deadline. There is one unfinished operation per old reservation and fixed slot. Completed rows remain content-free history.

The proposed row uses these concrete field groups, rather than an untyped lifecycle log:

| Fields                                                                                                                                         | Constraint and purpose                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`, `reservation_id`, `slot_id`, `tenant_id`                                                                                                 | Opaque256-character IDs; PK and existing parent FKs. The old reservation is retained.                                                                                          |
| `old_resource_payload`, `old_worker_fence`, `old_resource_generation`, `old_credential_digest`, `owner_database_name`, `owner_registry_digest` | Immutable exact resource/tenant binding. Preserve nullable activation fence; positive safe generation; lowercase64-character digests; bounded verified registry database name. |
| `lifecycle_authority_id`, `candidate_operation_id`                                                                                             | Immutable owner and globally unique create-correlation IDs. The serialized old resource supplies its original worker/machine/volume IDs; candidate identity is recorded below. |
| `reason`, `phase`, `created_at`, `updated_at`                                                                                                  | Checked terminal reason and five-phase enum; canonical UTC timestamps.                                                                                                         |
| `fenced_at`, `destroy_dispatched_at`, `destroy_verified_at`, `create_dispatched_at`, `completed_at`                                            | Nullable canonical timestamps; later phases require their preceding evidence. Persist dispatch intent before external I/O.                                                     |
| `old_destruction_receipt_id`, `old_destruction_verification_digest`                                                                            | Paired nullable bounded ID/digest, required with `destroy_verified_at`; derived from independent exact-old absence inspection.                                                 |
| `candidate_resource_payload`, `candidate_worker_origin`, `candidate_wss_path`, `candidate_credential_digest`, `candidate_creation_receipt_id`  | All-null until candidate identity is known, then one validated bounded group. Exact distinct resource IDs and next generation remain inside `IngestResource`.                  |
| `candidate_clean_receipt_id`, `candidate_verification_digest`, `candidate_verified_at`                                                         | All-null until independent verification, then one checked evidence group. Required for complete.                                                                               |
| `claim_id`, `claim_fence`, `claim_expires_at`, `failure_code`                                                                                  | Claim ID/deadline are paired nullable values; fence starts0 and is safe/monotone. Failure code is a bounded content-free enum, never an exception message.                     |

The immutable resource payloads use the existing validated4096-character bound. Candidate origins/paths use the current512/256 bounds. Use canonical timestamp validation and existing digest/ID constraints. Require complete to have fenced/destruction/create/candidate/verification evidence, and unfinished phases to have no completed timestamp. Failure codes are `owner_unavailable`, `identity_mismatch`, `destroy_unknown`, `create_unknown`, `candidate_invalid`, `deadline_exceeded` and `generation_exhausted`; stale claims return without overwriting another manager's code. Exact relational/resource validation and phase CAS remain necessary beyond SQL column checks.

`owner_registry_digest` hashes the full verified registry serialization already produced by `#ownerRegistry`/compared by `#sameOwner`: provider database ID/name/hostname, organization/group, operation generation/state and readiness/schema identity. It contains no credential/token. Restart recomputes and matches it before opening the old tenant for terminalization; a matching database name alone cannot authorize cleanup against a changed registry.

Add `tenant_terminal_generation` (nullable positive safe integer), `tenant_terminal_at` and `tenant_terminal_digest` (paired canonical timestamp/HexSha256). These are the exact durable tombstone evidence required before destroying; NULL generation represents the proved pre-claim terminal, not missing evidence. An uncertain tenant COMMIT never establishes absence: close/reopen the exact verified tenant and reconcile the same terminal identity before publishing this evidence or deleting resources.

```sql
CREATE UNIQUE INDEX ingest_replacements_unfinished_reservation
  ON ingest_replacements(reservation_id) WHERE phase<>'complete';
CREATE UNIQUE INDEX ingest_replacements_unfinished_slot
  ON ingest_replacements(slot_id) WHERE phase<>'complete';
```

Reasons are control-owned completed/fatal/expired/crashed/startup outcomes. Phases are fencing, destroying, creating, verifying, complete. Unknown results do not advance a phase; keep a bounded content-free failure code. No raw request bodies, messages, model outputs, stack dumps or scratch copies enter this record. Null candidate IDs distinguish no known candidate from verified absence; they never authorize another create.

Proposed production signatures, with no new user/worker HTTP route:

```ts
// IngestReservationService: trusted control-owned caller, not an upload lease.
requestReplacement(
  expected: r<IngestReservationIdentity>,
  reason: IngestTerminalReason,
): Promise<ReplacementRequestResult>;
fenceReplacement(replacementId: string): Promise<ReplacementFenceResult>;
connectReplacementManager(manager: wr<IngestRecycleManager>): void;
disconnectReplacementManager(manager: wr<IngestRecycleManager>): void;

// packages/control/src/recycle.ts
class IngestRecycleManager {
  constructor(
    db: wr<Kysely<ControlSchema>>,
    reservations: wr<IngestReservationService>,
    lifecycle: wr<IngestWorkerLifecycle>,
    credentialSecret: string,
  );
  runReplacement(replacementId: string): Promise<ReplacementRunResult>;
  reconcilePendingReplacements(
    afterId: string,
    throughId: string,
  ): Promise<ReplacementPageResult>;
  close(): Promise<void>;
}
```

Use ArkType in new shared `packages/contracts/src/ingest-lifecycle.ts` for bounded exact identity/reason/provider-result/evidence shapes; types are inferred. No Bun, database or React imports. Existing public reservation, upload, terminal lookup and native contracts are unchanged. Internal result kinds distinguish completed, unavailable, stale claim, unknown lifecycle result and invalid evidence without echoing identifiers/content in errors.

The core input schemas fit the existing strict control resource convention:

```ts
export const IngestReservationIdentity = type({
  "+": "reject",
  reservationId: OpaqueId,
  tenantId: OpaqueId,
  resource: IngestResource,
  workerFence: SafeNonnegativeRevision.atLeast(1).or("null"),
});
export const IngestTerminalReason = type(
  "'completed' | 'fatal' | 'expired' | 'crashed' | 'startup'",
);
export const IngestLifecycleOperation = type({
  "+": "reject",
  replacementId: OpaqueId,
  old: IngestReservationIdentity,
  lifecycleAuthorityId: OpaqueId,
  candidateOperationId: OpaqueId,
  nextResourceGeneration: SafeNonnegativeRevision.atLeast(1),
});
```

The concrete adapter interface is:

```ts
interface IngestWorkerLifecycle {
  readonly authorityId: string;
  inspectOld(
    input: r<IngestLifecycleOperation>,
    signal: r<AbortSignal>,
  ): Promise<OldResourceInspection>;
  destroyOld(
    input: r<IngestLifecycleOperation>,
    signal: r<AbortSignal>,
  ): Promise<OldResourceDestruction>;
  inspectCandidate(
    input: r<IngestLifecycleOperation>,
    signal: r<AbortSignal>,
  ): Promise<CandidateInspection>;
  createCandidate(
    input: r<IngestLifecycleOperation>,
    signal: r<AbortSignal>,
  ): Promise<CandidateCreation>;
  verifyCandidate(
    input: r<IngestLifecycleOperation>,
    candidate: r<IngestReplacementCandidate>,
    signal: r<AbortSignal>,
  ): Promise<CandidateVerification>;
}
```

Each result schema rejects extra fields and echoes replacement/correlation/resource identity. Old inspection distinguishes present, verified absent with a bounded destruction receipt, and unknown. Destroy distinguishes acknowledged from unknown; acknowledgment alone does not replace independent absence inspection. Candidate inspection distinguishes not-dispatched, known candidate, in-progress and unknown; absence after an unknown create is not not-dispatched. Creation returns the known candidate or unknown; its exact candidate contains IngestResource, bounded HTTPS workerOrigin (512), wssPath (256), HexSha256 credentialDigest and OpaqueId creationReceiptId. Verification returns exact candidate plus OpaqueId cleanReceiptId, HexSha256 verificationDigest and canonical verifiedAt, or invalid/unknown. The local adapter must derive these receipts from actual independent inspection; accepting schema-valid values alone supplies no lifecycle evidence.

The narrowly scoped lifecycle interface inspects/destroys the exact old resource, inspects/creates the candidate under one durable correlation identity, and independently verifies the candidate. Its input is an owned snapshot of the exact operation and an AbortSignal. Returned resources/evidence are runtime validated. No callback may replace a mutable row or choose an unrelated deletion target. Each I/O step has an original bounded deadline; manager claim checks precede dispatch and every result persistence. Adapter operations must reconcile the same operation identity, including a response lost after creation, rather than blindly create again.

For local proof, one manager run has a30second original deadline and each adapter call at most5seconds; at most one creation dispatch is recorded for a correlation identity. Manager claims have a monotone bounded fence and a30second deadline; renewal never extends the run or worker authority. A claim expiry/CAS failure prevents stale publication but cannot undo an external call already in flight. It therefore never authorizes a second create: the lifecycle owner serializes/idempotently reconciles the original correlation identity, including its late first result. Missing authoritative provider/owner capability stays unknown and unavailable. Close aborts and drains its owned operations; no losing promise is discarded to report clean shutdown.

### Phase execution

1. **Fencing:** CAS quarantine and create intent against exact old reservation/slot/resource, preserving old bindings. Establish the tenant tombstone and close/drain the owned handles. If activation/commit and termination race, reconcile exact terminal/claim evidence. Record completed fencing before destruction.
2. **Destroying:** persist destroy intent, stop/cancel/drain when reachable, then destroy the exact worker process and scratch boundary. A crashed/unreachable worker cannot veto control-owned deletion. Inspect absence independently; failed/unknown deletion stays unavailable. Do not provision while old resources may survive.
3. **Creating:** record correlation identity and next generation before create dispatch. Inspect that identity first. Reconcile any dispatched/unknown operation; only a provider-proven new operation may dispatch. Store candidate IDs before subsequent work. Failed or ambiguous creation stays unavailable; no capacity expansion or old directory reuse.
4. **Verifying:** independently verify distinct worker/machine/volume IDs, expected next generation and lifecycle authority, credential binding, clean startup and an empty fresh scratch boundary. Reject old resources, symlink/path collision, changed slot, bad endpoint/credential, failed boot or ambiguous process identity. Persist bounded evidence before publication.
5. **Complete:** one control transaction verifies the exact quarantined old reservation/resource/fence, replacing old slot/generation/IDs/credential, current operation phase/claim and candidate proof. Set old reservation retired, replace that same slot's resource/endpoints/credential/clean receipt with fresh values and state available, and mark operation complete. Any stale expectation rolls back all three updates. No network/process I/O occurs in this transaction.

Crash before final commit leaves the durable verifying record and unavailable old slot; reconciliation reinspects exact candidate evidence. Crash after commit finds complete and the fresh slot; old callbacks cannot touch it. Claim/fence overflow refuses work. A stale manager may only reconcile its immutable old operation; stale results cannot publish capacity. Deletion targets always remain exact old/candidate identities, even if a newer manager has completed.

Pending discovery uses indexed unfinished operations plus quarantined/replacing slots. Snapshot a high-water ID and page at most64 rows with bounded concurrency; completed historical rows do not enter the scan. Resume operation intents rather than merely rescan active/reserving reservations. Startup first quarantines old active/reserving authority, then discovers pending replacement work. Uncertain work does not block unrelated verified slots from serving and does not make the affected slot available.

### Trigger boundary

Existing expiry and activation-failure paths record the same replacement request; startup discovers persisted active/reserving/quarantined/replacing state and incomplete operations. Local process exit/watchdog evidence can request crashed against the exact current resource. Control-owned completed/fatal triggers are exercised directly for the known bounded fixture unit.

The service has one direct manager association; connecting a second manager rejects. The existing expiry timer remains the terminal producer. After durable intent and tenant fencing/drain, the producer schedules the associated manager's deduplicated `runReplacement(id)`; the manager owns that task and shutdown. If it is closing or absent, the committed intent remains pending for startup discovery. Scheduling failure does not undo quarantine or masquerade as a fencing failure.

`close()` synchronously marks the manager closing before admitting any new task, aborts/drains all registered tasks and returns the same close promise on repeats. Keep the exact association until that drain actually finishes, then disconnect it; a replacement manager cannot attach while old tasks are still running. `runReplacement` rejects before registration once closing begins. This needs no event bus, detached service task or additional closing-barrier field. Startup scans the bounded persisted unfinished set; there is no periodic work polling.

There is currently no safe whole-reservation success signal. A single batch ALL or a chat lease release cannot establish that every participating device/chat has finished. This slice introduces no guessed completion rule or worker reporting API. Automatic normal-success/fatal reporting needs a separate reviewed whole-reservation contract; B proves their common reset transition through exact trusted control calls. The production Fly adapter and watchdog remain deferred.

**Principal approves A:** automatic expiry/activation-failure/startup plus trusted fixture completed/fatal/crash triggers; separate future whole-reservation reporting. The existing production entrypoint remains unbound and fail-closed while Fly is deferred; this does not close production I13/watchdog or repeated mobile use past unresolved obligations.

The exact slot quarantined→replacing transition is a control transaction after tenant terminal evidence and owner drainage: CAS the same operation in fencing, old quarantined reservation/resource/fence and old quarantined slot/IDs/generation/credential; record tenant evidence/fenced timestamp, change phase to destroying and change only that slot to replacing. Failure rolls back every update. Destruction is forbidden until that durable transaction is independently observed. An activation/tenant COMMIT failure is reconciled through exact reopened state; a caught error is not evidence of absence.

Composition shuts down manager before reservation service authority is disabled. `service.close()` publishes its existing close promise first, refuses new source admissions, awaits its attached manager's real close/drain while internal terminal operations remain usable, then marks service closed and drains its normal operations/owners. The manager disconnects only after actual task settlement; no second manager may attach during that interval or after service shutdown begins. A producer already running during close may persist a discoverable intent; it never reverses quarantine when the closing manager declines scheduling. Tests include repeat close, expiry/startup arrivals, late fencing failure and reconnection only after full manager drain while the service remains open.

The stable test lifecycle owner owns each correlated child independently of manager-run AbortSignals. Register correlation/path ownership before asynchronous create. Aborting a stale run stops its wait but cannot kill/delete a child another valid run publishes. After publication, only that successor's own exact lifecycle transition or explicit fixture teardown destroys it. Held create/verify results after takeover/final publication must leave the successor alive and its directory intact.

## Migration strategy and finite feasibility gate

Control016 changes the parent CHECK/inline uniqueness by rebuilding the full connected graph in one explicit transaction with FKs already ON. Keep slots and observed saga tables canonical; the latter's reservation IDs are scalar historical evidence. Preserve all columns and existing checks/unique keys/defaults/cascades. Shadow child FKs point to shadow parents, with parent composite unique keys present before copying.

Copy parent→leaf: reservations, requests, tickets, stage admissions, context usage, context tickets, context calls. Compare old and shadow tuples in both directions before dropping anything. Drop old leaves→root: calls, stage admissions, context tickets, context usage, tickets, requests, reservations. Rename shadow roots→leaves to canonical names, verify FK rewriting, restore all canonical indexes and add the two live partial indexes. Create `ingest_replacements` last in that transaction, verify the full post graph and foreign_key_check, then commit. No foreign_keys OFF, writable_schema, legacy rename flag or driver override is selected.

The pinned SQLite adapter gives Kysely no outer DDL/history transaction: `up()` commits before the migration-history insert. Therefore016 must recognize **only exact pre or exact completed post schema**. Pre enters the atomic graph rebuild; completed post enters strict schema/FK/no-shadow validation and returns so Kysely can record the missing row. A mixed or unknown schema refuses without mutation. The operation table is the final schema witness, not a magic marker row or blind IF NOT EXISTS. Original tuple equality is verified at first transition and by the finite experiment across reopen; replay-time checks cannot reconstruct old tuples without a retained baseline, and no such claim is made.

Author static known012/014 table/index definitions and canonical pre/post signatures for production016. Do not copy the probe's catalog-DDL string rewriting or treat an unknown runtime schema snapshot as its own expected baseline. Completed-post recovery before migration history is written additionally requires the new operation table to be empty; services have not started against that unrecorded migration. Unexpected extra objects, mixed shadow objects or altered checks/indexes refuse.

Run migrations with admission stopped and a single designated migrator. A reserved SQLite connection is not an interprocess deployment lock. Down refuses any captured retired/replacement/history state for which old tenant/slot uniqueness would lose information; use a conservative empty-authority down, validate FKs and strict expected schema, and preserve schema/history on refusal. Test the down/history crash boundary separately rather than imply generic migrator atomicity.

The ignored finite experiment uses actual pinned `openControlDatabase(file:)`, `migrateControl` through015 and Kysely Migrator plus the experimental016 provider. Populate requests/tickets/admissions, both context composites/usage/calls and historical saga/terminal rows. Check actual foreign_keys=1; upgrade/reopen preserves exact values and FK targets; reject duplicate live tenant/slot including quarantine, missing/corrupt composite refs, altered old operation bindings and retired-as-live; allow several retired rows and one fresh live row. Inject precommit failures and verify complete rollback of schema/data/history. Force the post-up/pre-history cut, reopen and test strict completed-post retry; malformed witness/schema must refuse. No empty-DB-only or native SQLite substitute establishes this gate.

Initial probe: actual 001–015 pinned Kysely/libSQL file path, FK ON, one row in each of seven reservation-graph tables and four saga/terminal tables. Its shadow-graph rebuild preserves values and composite parent references, passes reopen/FK checks, rejects duplicate live tenant/slot with quarantine and permits two retired rows plus one live row. It exposes the real post-up/pre-history gap: schema commits with no016 history row, and a non-resumable retry fails. No production or remote store changes.

The first report used shell Bun1.3.9 rather than the selected Bun1.4.2. Root also found its purported end-of-transaction rollback assertion could reject on an earlier quoted-parent DDL collision. That assertion does not prove the intended failure cut. Its provenance remains visible in the ignored report; do not use it as rollback evidence.

### Corrected finite evidence — 2026-10-06

Root independently reruns:

```sh
/private/tmp/bun-v1.4.2/bun-darwin-aarch64/bun --no-env-file test \
  docs/scratch/plan059-retired-reservations-probe.test.ts
```

**1 test passes, zero failures,50 assertions**, using Bun1.4.2 `(744846f84)`, Kysely0.28.17, kysely-libsql0.7.1 and @libsql/client0.15.14. The actual file-backed001–015 migration baseline has FK enforcement ON, two slots, one row in each of seven reservation-graph tables and one in each of four saga/terminal tables.

- Exact populated rows, complete schema/index definitions and seven FK-list results survive the rebuild and close/reopen. `foreign_key_check` passes. Corrupt resource/request composite references reject. Quarantine blocks duplicate live tenant/slot; two retired rows plus one new live row succeed.
- A separate pristine populated015 file reaches the deliberately injected **`index context_one_active_call already exists`** fault after graph copy/rename/index/FK checks. Actual Migrator failure leaves full schema, rows, FKs and migration history unchanged, including after reopen.
- A real post-up/pre-history cut is followed by closing/reopening that same file. Strict exact-post recognition skips DDL, and Kysely records the missing016 history row. Extra pre objects, malformed post-table schema and unexpected post indexes refuse without inserting history.
- The atomic final witness is an **empty `ingest_replacements_probe` stand-in**, with phase CHECK and both unfinished-operation partial unique indexes. It contains no marker row. Duplicate unfinished operations reject; completed historical duplicates are allowed. This is not the full proposed operation table.
- Experimental down refuses retained retired history without changing history. A complete production down and its metadata crash cut remain consumed implementation gates.

Senior inspects the causal failure/reopen paths and confirms the corrected cuts, with the frozen production-signature limitation above. The final runtime test transpiles successfully; the report's prior typecheck predates its last naming/empty-table adjustment, so this evidence is not a final standalone probe typecheck claim. Both script/report remain ignored0600; temporary file databases are awaited closed and removed. No provider/remote/source/device access occurs. **At this historical checkpoint migration feasibility was established for the finite mechanism; production016, tenant015, manager and local lifecycle were still unimplemented and unapproved.** The principal subsequently approved the resolved scope; implementation is recorded below.

## Resolved implementation files and test ownership

| File                                                                                                        | Proposed responsibility                                                                                                   |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `packages/storage/migrations/control/016-ingest-reservation-history.ts`                                     | FK-ON graph rebuild, live uniqueness, replacement operation table, strict migration replay/down                           |
| `packages/storage/migrations/tenant/015-ingest-fence-terminals.ts`                                          | Immutable exact terminal authority, nullable pre-claim generation, conservative down                                      |
| `packages/storage/src/control.ts`, `tenant.ts`, `migrate.ts`                                                | Typed rows/registries; tenant terminal operation/TenantWriter; exact same-transaction terminal guards                     |
| `packages/storage/src/received-manifests.ts`, `source-change.ts`, `source-admission.ts`, `observed-work.ts` | Reject new retired-generation mutations while retaining exact historical reads                                            |
| `packages/suggest/src/replyable.ts`                                                                         | Add the seventh transaction-local terminal-fence predicate                                                                |
| `packages/control/src/tenants.ts`                                                                           | Tenant015 manifest/version and structural readiness checks                                                                |
| `packages/contracts/src/ingest-lifecycle.ts`, `packages/contracts/package.json`                             | Bounded internal lifecycle identity/evidence/result schemas and the explicit `./ingest-lifecycle` export                  |
| `packages/control/src/ingest-reservations.ts`                                                               | Historical request ownership, live selectors, exact quarantine intent/tenant fencing, startup discovery, authority audit  |
| `packages/control/src/recycle.ts`                                                                           | Durable exact replacement phases/claims/CAS, bounded reconciliation and owned close                                       |
| `tests/storage/ingest-reservation-history-migration.test.ts`                                                | Consumed file migration, constraints/FKs/reopen/crash cuts/down                                                           |
| `tests/storage/ingest-fence-terminals.test.ts`                                                              | Independent-handle fence races, pre-claim/known-claim replay, overflow, new-write rejection/read-only historical receipts |
| `tests/control/ingest-reservations.test.ts`                                                                 | Old operation replay with retired+new live reservation, prior-operation allocation race, all stale authority surfaces     |
| `tests/control/ingest-recycle.test.ts`                                                                      | Every phase cut, duplicate/stale managers, unknown outcomes, stale slot/evidence/credential and transactional publication |
| `tests/fixtures/ingest-local-lifecycle.ts`                                                                  | Actual captured child process capabilities, exact owned scratch paths and independent local inspection                    |
| `tests/fixtures/ingest-local-worker.ts`                                                                     | Actual worker server/close with loopback-only fake model transport, no model key                                          |
| `tests/integration/ingest-worker-lifecycle.test.ts`, `observed-work-path.test.ts`                            | Actual fixed-slot/process/directory lifecycle, retained DBs/terminal replay, genuine successor and neighboring sentinel  |
| `package.json`                                                                                              | Add consumed tests to the canonical test list; existing required scripts remain                                           |

## Real local adapter and acceptance

The test owner launches the actual worker in a child Bun process with a fresh owned scratch directory, loopback TLS and resource-specific credential. The adapter retains the exact Bun.Subprocess capability and awaits `exited`; it never kills a guessed/stale PID. Its stable operation map stays owned by the fixture while the manager is closed/reconstructed against the same control DB. A correlation intent is recorded before child creation, including the exact private directory; a lost create response can be reconciled through that operation's captured child rather than spawning another.

Graceful close has a finite deadline; an unresponsive owned child is forcibly terminated through that same captured handle. Only after confirmed exit and exact resource/path ownership does the adapter remove that child's scratch directory. Independently verify old directory absence, including SQLite main/WAL/SHM/journal and processor/media/temp descendants. A neighboring unowned sentinel must survive. A candidate uses a distinct fresh directory/resource/child capability; inspect empty scratch and the actual matching clean worker boot/listener before returning evidence. Fake model transports have zero external egress.

Restart tests distinguish manager restart with the stable lifecycle owner still present from loss of the lifecycle owner itself. If the latter loses an alive process capability, or cannot prove a create/delete result, fail closed and retain the correlation/owned-resource obligation. This slice does not claim a PID-discovery repair or full host-reboot supervisor. Fly's future provider must establish its own exact-resource/idempotent-create reconciliation.

Test success/fatal/expiry/crash requests; held provider/commit callbacks before/after tenant terminalization; destruction failure/unknown; creation response loss; every phase/commit restart cut; clean-check failure; duplicate managers; stale resources/claims; independent pool races; and sentinel survival. A real accepted batch's existing authoritative terminal lookup must survive retirement, replacement and service reopen, with zero additional inference/input replay. Also show missing acceptance remains pending without making it safe to reupload. Preserve unresolved native obligations; no simulator DB is involved in these tests.

A fake callback returning clean:true is insufficient. The local claim is actual process termination and exact owned filesystem deletion/fresh boot. It does not establish Fly Machine/volume destruction, physical-media zeroization, persistent backend restart, repeated app use past an unresolved frozen envelope or production readiness.

## Review and execution order

1. Completed: finite migration feasibility experiment, independent Root rerun, exact fault reachability/reopen proof and strict metadata crash-cut strategy. The later authored production DDL/phase/fence evidence below fulfills the consumed implementation gate.
2. Completed: senior and principal approve A after full plan/probe/source review, with the exact ordering/uncertain-commit/stable-child lifetime details above. No further generic permission round is required within this scope.
3. Completed: Root implements migrations/typed schemas/fences/selector ownership and the durable manager; explicitly assigned Lunas implement consumed tests and the narrow actual local adapter. Root reviews all changes and owns production.
4. Completed: required lint/root/mobile types/lint tests, meaningful migration/fence/concurrency/lifecycle/integration tests, canonical suite, affected builds and smoke. No simulator migration or paid model test is part of this gate.
5. Completed: senior actual-diff review clears the final changes; owned process/directory drainage passes. Ledger/handoff record actual local evidence and remaining replay/whole-reservation/Fly/hosting gates. Local commit is authorized by C79.

Primary-source context checked2026-10-06: [SQLite ALTER TABLE](https://www.sqlite.org/lang_altertable.html) explains inline-constraint rebuild and warns that renaming the old parent can retarget references; [foreign-key documentation](https://www.sqlite.org/foreignkeys.html) describes DROP TABLE's implicit-delete behavior. The FK-ON shadow-graph approach here is a project proposal whose feasibility must come from the pinned file-backed experiment; the general SQLite recipe is not runtime evidence for it. Pinned local Kysely/adapter source establishes the separate up/history boundary.

## Implementation evidence — 2026-10-07

Root implemented the approved production changes with five Luna test copilots and one Sol reviewer. Control016 authors the seven-table reservation graph rebuild, preserves the four saga tables, retains immutable old authority, uses live-only uniqueness and adds the full replacement operation/evidence table. Its strict pre/post fingerprints reject unknown schemas. Tenant015 adds immutable nullable-generation terminal history; terminalization serializes with claim establishment, derives an existing exact claim when necessary and does not increment the worker fence. New mutations take the transaction-local terminal exclusion; exact historical manifest replay and accepted-terminal lookup remain readable.

The reservation service pins old operations to their original reservation, quarantines the exact resource and records its replacement intent atomically, terminalizes/drains the owner and independently reopens the verified owner after an uncertain COMMIT. The manager owns bounded calls, monotone claims, durable phase transitions, provider correlation and an atomic retire/slot-publish/complete transaction. Bounded failure codes use claim/fence/phase CAS; unknown verification retains `create_unknown`, explicit invalid evidence uses `candidate_invalid`, and stale or closing managers cannot overwrite a successor's code. Service close drains the directly attached manager before disabling internal fencing authority.

Startup composition is explicit: attach the manager, await the existing service reconciliation, capture the highest unfinished operation ID, then await bounded `reconcilePendingReplacements(afterId, throughId)` pages through that captured bound. The constructor adds no background scan. The production entrypoint remains intentionally unbound.

### Consumed focused checks

- Authored control016:6tests/58assertions, actual populated file-backed migration/FK graph, reached last-DDL rollback, strict unknown-schema refusal, up/history and down/history reopen recovery, and destructive-down refusal.
- Tenant015 and lifecycle contracts:16tests/131assertions. Pre-claim NULL, exact derived claim, safe-integer exhaustion, failed transaction/reopen, seven guarded mutation families, held extraction settlement, immutable history and strict bounded/unknown evidence variants pass.
- Reservation service:52tests/1962assertions. Old-operation/successor isolation, identity mismatch without active-owner retirement, startup/close ordering, actual terminal COMMIT followed by a lost acknowledgment, independent exact-owner reopen, and missing/mismatched tombstone refusal pass.
- Recycle manager:22tests/79assertions. Unknown destroy/create/verification, stable-owner lost-response reconciliation, phase restart, duplicate/expired claims, late inspect/create/verify callbacks, stale registry/resource/credential/evidence, exhaustion, page/call drainage and publication rollback/retry pass.
- Existing migration consumers:26tests/257assertions and16tests/186assertions after explicit latest-manifest updates. Their prior-data, downgrade, physical-schema and strict contention assertions remain; no retry-to-green or driver change is introduced.

The actual-child composition accepts two genuine synthetic Go Store observations through authenticated TLS/WSS and deterministic fake models. It reads the accepted terminal, destroys the captured old Bun child and exact scratch directory, independently verifies a fresh child, retains the retired reservation, closes/reopens the service, reads the same accepted terminal and reserves/activates a distinct successor in the same slot at generation2. A content-free child counter records no extra model invocation during terminal replay/reopen/successor reserve. The separate child test verifies neighboring sentinel survival and shared concurrent-close completion. No source account or real provider is involved; fabricated usage is excluded from real usage journals.

### Final verification

Pinned Bun1.4.2 with the pinned binary also first on PATH passes the canonical suite: **834tests, zero failures, 9881assertions across101files in578.60seconds**. Its ignored log is `docs/scratch/plan059-canonical-20261007.log`. No production change follows that checkpoint. Subsequent changes are test formatting and moving the fixture certificate read before child spawn, so a synchronous read failure cannot strand an untracked child. After that correction, actual accepted-terminal/reopen/successor composition passes1test/35assertions and isolated child/scratch/sentinel lifecycle passes1test/18assertions.

Required root lint/typecheck, mobile typecheck, lint tests6/192, contracts/backend/ingest build, build smoke2/28, application formatting, explicit local-fixture formatting and `git diff --check` pass. Final root lint/types/format checks run after the ordering correction. The final process inventory finds no matching local worker child. Senior review finds no remaining local correctness blocker. Loopback tests use explicit trusted test CA material; no TLS validation bypass remains in the new fixtures. Plan059 makes zero real provider/source/cloud calls. The separately requested Simulator CA installation recheck is recorded in [Plan054](054-persistent-simulator-local-trust.md#installation-recheck--2026-10-07).

### Remaining boundaries

This is the approved partial local lifecycle. It does not prove Fly Machine/volume destruction, physical-media zeroization, loss of host process capabilities, a persistent backend deployment, retained/hosted-store upgrades, or repair of unresolved frozen native batches. Automatic whole-reservation completed/fatal reporting still needs its separate reviewed contract; batch ALL and chat lease release are not substituted for it. Physical/Android notifications, available-history import, Meta, private wand, general model attribution quality and release/licensing gates remain separate. No new owner decision blocks this local slice.
