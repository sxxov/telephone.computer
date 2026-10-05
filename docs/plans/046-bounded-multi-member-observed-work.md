# Plan 046 — Bounded multi-member observed work

Status: **COMPLETE for the approved local application/schema/private-API implementation and verification**, 2026-10-05, Asia/Kuala_Lumpur. The principal approved tenant014, the focused encoder and two-phase worker split under the six clarifications below. Root implemented, Sol reviewed the actual production diff and historical-recovery evidence, and the existing Luna copilots supplied the assigned tests. Fresh retained-Simulator and separately deferred product proofs remain open.

## Evidence and selected boundaries

[Plan045](045-practical-engineering-group-picker.md#retained-session-execution-and-cleanup--2026-10-05) proved the ordinary retained native014 upload and owner-context path, first common suggestion, explicit draft fill and disabled Send using two genuine saved observations and a fake external Responses transport. Both sources were admitted; only the lowest member received extraction/classification/group work and an observation terminal. There was no batch terminal; the exact native obligation remains pending. Temporary trust, listeners and owned key material were removed, correct-host HTTPS rejection was verified, and the saved normal native014 application was restored in place.

At discovery, the source selected `[0]` in `packages/ingest/src/server.ts` and `packages/ingest/src/observed-work.ts`. Tenant `resolveOrSealRequiredWork` also required the lowest index. Each snapshot's v1 hash includes one transport context proof, so simply looping with new proofs creates different roots and cannot pass the existing all-sibling terminal check. Publishing a first suggestion before later extraction can also make its memory/calendar dependencies stale.

The principal selected one bounded, sequential, same-reservation extension for a **single UTC source day**, anchored by the first validated member. This is finite observed-job completion under I07/I08, with `local_partial` history coverage. All actual received members remain required. The 100-member envelope is retained; the unchanged eight-call context limit and original deadline may leave a completed extraction/classification prefix pending. This is not a promise to complete 100 members in one action.

Approved references: Plan038, tenant013/control015 and the ingest-processing, memory-history, api-contracts, acceptance-evidence and runtime-performance workflows. Source sessions remain native. Fly, live history activation, source Send, Android/physical proofs and XCTest remain deferred. No paid provider call is required for this implementation proof.

## File fit and implementation order

1. **Shared internal contracts:** `packages/contracts/src/observed-work.ts`. Export the existing six-field context shape for migration/runtime validation, add one strict `ObservedMemberCommitted` result and include it in `ObservedWorkStepResult`. The existing `seal` input remains singular and carries the complete sorted eligible-index list. Public terminal lookup, common-suggestion routes, `AcceptedPaidChatTerminal` and native ACK payload remain unchanged.
2. **Proof encoding and physical migration:** add `packages/storage/src/observed-context-proof.ts` and `packages/storage/migrations/tenant/014-observed-snapshot-context-proofs.ts`; register tenant014 in `packages/storage/src/migrate.ts`. The focused encoding module is shared by migration backfill, tenant candidate construction and control terminal verification; it contains only the specified canonical context-proof and proof-set encoding/digest operations. It is not a generic helper framework.
3. **Tenant service:** `packages/storage/src/observed-work.ts` and the existing `TenantWriter` methods in `packages/storage/src/tenant.ts`. Add the child table type. Resolve one batch root before new work/prior-head writes, attach later exact members transactionally, validate proof completeness and same-day work at ALL finalization, and return the internal durable-member result only at its verified cut.
4. **Physical readiness:** `packages/control/src/tenants.ts`. Require exactly migrations001–014 and the exact new table, immutable trigger and two unique-index definitions. Preserve full existing table/trigger/index checks. Update complete fixture migration registries in `tests/control/ingest-reservations.test.ts` and `tests/control/provisioning-runner.test.ts`, and the schema6-to-latest count/name expectation in `tests/storage/no-memory-receipts.test.ts`; do not weaken current-manifest denial or legacy-history assertions.
5. **Control saga:** `packages/control/src/ingest-reservations.ts`. Keep current authenticated context-call/ticket/resource/fence checks and first-funding claim semantics for each `seal`. Carry the internal member result, verify v2 multi-member candidate/proof-set bindings during terminal acceptance and saved-terminal lookup, and preserve all source barriers, publication slots, group authority and close pins.
6. **Worker and extraction bound:** `packages/ingest/src/server.ts`, `packages/ingest/src/observed-work.ts`, `packages/memory/src/openai-extraction.ts`. Select one context socket for the whole run, query each member's exact source, split derivation from publication into the two concrete phases below, and clamp extraction to the original monotonic deadline. Update every direct extraction caller explicitly, including `tests/memory/openai-extraction.test.ts`, `tests/integration/memory-extraction-kernel.test.ts` and `tests/integration/openai-memory-extraction-synthetic.ts`. The latter is source/typechecked only; it is not run against a provider.
7. **Meaningful local proofs:** extend the existing Go Store fixture, storage/migration/coordinator/contract/control tests and authenticated TLS integration described below. Then run required lint/types/lint tests, focused relevant tests and builds. Root/Sol review the actual diff before a fresh retained Simulator proof.
8. **Evidence:** update this plan, Plans007/038/045 and the ledger with actual boundaries. A later fresh retained fixture must use a newly prepared server scope and preserve the older pending obligation; the stopped old reservation is not transplanted into another actor/database. Follow the already approved temporary certificate scope, with exact removal/rejection/listener/key cleanup afterward.

## Tenant014: exact immutable child proof

New table `observed_snapshot_context_proofs` has these columns, in order:

| Column           | Constraint                                                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| tenant_id        | TEXT NOT NULL, 1–1024 UTF-8 bytes                                                                                            |
| database_name    | TEXT NOT NULL, 1–64 UTF-8 bytes                                                                                              |
| batch_id         | TEXT NOT NULL, 1–1024 UTF-8 bytes                                                                                            |
| member_index     | INTEGER NOT NULL, integer 0–99                                                                                               |
| snapshot_id      | TEXT NOT NULL, lowercase SHA-256 hex64                                                                                       |
| snapshot_ordinal | INTEGER NOT NULL, integer 0–99; equals member_index                                                                          |
| work_key         | TEXT NOT NULL, lowercase SHA-256 hex64                                                                                       |
| proof_payload    | TEXT NOT NULL, 1–4096 UTF-8 bytes; exact canonical six-item tuple validated before insert/backfill and terminal verification |
| proof_digest     | TEXT NOT NULL, lowercase SHA-256 hex64                                                                                       |
| created_at       | TEXT NOT NULL, canonical UTC millisecond instant, same existing physical timestamp constraint                                |

The primary key is `(tenant_id,database_name,batch_id,member_index)`. Matching parent and child identity is enforced with the **seven-column** composite key, including the work key:

```sql
CREATE UNIQUE INDEX observed_snapshots_batch
  ON observed_snapshots(tenant_id,database_name,batch_id);
CREATE UNIQUE INDEX snapshot_work_uses_context_parent
  ON snapshot_work_uses(snapshot_id,snapshot_ordinal,tenant_id,
    database_name,batch_id,member_index,work_key);
-- Child table additionally declares:
PRIMARY KEY(tenant_id,database_name,batch_id,member_index),
CHECK(snapshot_ordinal=member_index),
FOREIGN KEY(snapshot_id,snapshot_ordinal,tenant_id,database_name,
  batch_id,member_index,work_key)
  REFERENCES snapshot_work_uses(snapshot_id,snapshot_ordinal,tenant_id,
    database_name,batch_id,member_index,work_key)
```

Existing `snapshot_work_uses` FKs already bind the exact admitted source and work seal. Insert the use and its proof in the same owner-writer transaction, in that order. Add the same `BEFORE UPDATE` immutable-history trigger used by tenant013; account erasure remains permitted. Bound every proof read to101 rows to reject overlarge/corrupt membership.

**Migration up/backfill:** run the existing FK integrity check. Before creating the batch-unique index, reject duplicate roots for an exact tenant/database/batch. For each historical root require exactly one legacy use, its exact parent/admission links and the lowest admitted member, even if unsupported earlier physical members give that member a nonzero index. Validate and canonicalize the existing six-item parent proof, matching its exact bytes; backfill only that real member with its existing created time. Never invent proofs for siblings or replace parent snapshot/work/receipt IDs. Reject malformed, unbound, ambiguous/multiple-use history or an existing multi-member batch terminal that contradicts the formerly first-only implementation. A root without a genuine unambiguous use fails visibly. Populate the child rows and finish with FK integrity verification in one migration transaction.

**Down:** refuse if any root has multiple child proofs, any multi-member batch terminal exists, or a child no longer matches the exact single legacy use and parent proof. Only redundant, verified singleton child history is removable. Drop the child trigger/table before its supporting indexes. This prevents downgrade from silently erasing unique member evidence.

## Canonical identity and replay

The parent snapshot and its six-field anchor remain v1 byte-for-byte:

```ts
const proofTuple = [
  grantId,
  socketId,
  callId,
  ordinal,
  requestDigest,
  resultDigest,
];
// H is the existing observedDigest domain + NUL + canonical JSON encoding.
const proofDigest = H("telephone.observed-context-proof.v1", [
  tenantId,
  databaseName,
  batchId,
  snapshotId,
  memberIndex,
  workKey,
  proofTuple,
]);
const proofSetDigest = H("telephone.observed-context-proof-set.v1", [
  tenantId,
  databaseName,
  batchId,
  snapshotId,
  ascendingProofs.map((proof) => [proof.memberIndex, proof.proofDigest]),
]);
```

The shared focused module uses typed ArkType-validated proof/binding inputs and the existing SHA-256/domain/JSON convention. It verifies stored tuple canonicality, exact binding, recomputed child digests and duplicate/missing members; it does not accept a client-supplied proof-set digest as authority.

For the first use, preserve the existing root v1 digest and full member/source-head snapshot. A new root may be anchored only by the lowest validated admitted member. For a later member, find the sole immutable root by tenant/database/batch and verify full scope, owner connection/link epoch, canonical chat, window/subset/body, member count/order/digest, current admitted source heads and snapshot membership. Same-day attachment also verifies every persisted admitted `original_message_at_exact` has the root UTC day and each corresponding work's `[day start,next day)` bounds. Resolve and validate this root/membership **before** inserting a new work seal or frozen prior heads; conflict results must not commit orphan work.

Then resolve the selected member's existing semantic base/work seal before reading mutable prior heads. Preserve original work inputs/funding when reusing a completed extraction; transport proof is not added to `extraction_work_seals`, which deduplicate semantic work across batches/groups. Attach the selected use and proof atomically. For exact existing use replay, authenticate a fresh exact owner-context result under the current ticket/fence but retain its first immutable child proof, root proof, work key and derived receipts. Missing/mismatched saved child evidence is a conflict; no update/repair path manufactures it.

A singleton batch retains candidate domain `telephone.batch-terminal-candidate.v1` and its existing digest fields. For member_count>1, use `telephone.batch-terminal-candidate.v2` for **both** candidateDigest and candidateId. Append the recomputed proofSetDigest to the existing ordered candidate field tuple; candidateId is that same v2 domain over `[candidateDigest]`. Require one exact child proof/use/observation terminal for every actual contiguous received/snapshot member, plus exact admissions, completed work, classification and current group receipts. Recompute this v2 proof set at control acceptance and authenticated saved-terminal lookup. There is no formerly legitimate accepted multi-member v1 terminal to reinterpret; migration rejects contradictory legacy records.

Observation terminal digests remain v1. The existing acceptance v1 already binds exact candidateId/candidateDigest and group receipts, so its public version and native computation stay unchanged. Tests must prove singleton saved acceptance bytes/lookup remain compatible after migration and that splicing/reordering another member/snapshot/work/context proof is refused.

Extend the private `ObservedTerminalCandidate` passed from the queued tenant finalizer to control with the exact immutable `snapshot` and ordered `contextProofs` rows. Control recomputes the child/set and candidate digests from these typed records and crosschecks each child against the exact ordered member/terminal work key; it does not trust a supplied proofSetDigest. Saved-terminal lookup independently rereads the corresponding bounded tenant rows. This avoids a new unpinned owner-database read inside the acceptance callback. No raw context row or provider text is added to this private candidate metadata.

## Two-phase coordinator and internal member cut

Keep the existing all-source admission pass before derivation. It must finish for all required physical members; a missing or unsupported required member leaves the job pending without new provider work. Select the one authenticated context socket once for the run. Change its reader callback from `() => Promise<ContextOwnedResult>` to `(source: r<SourceMessageRef>) => Promise<ContextOwnedResult>`, keeping one exact source per `ids` query and the original grant/socket.

Within the existing worker module introduce two responsibility boundaries by splitting the current long operation, with bounded transient worker-owned results:

```ts
interface PreparedObservedMember {
  memberIndex: number;
  sealed: SealedObservedWork;
  classification: Extract<ObservedClassificationResult, { kind: "classified" }>;
  row: LocalContextFound; // Existing contracts/context export; worker lifetime.
}
async function prepareObservedMember(
  job: r<ObservedWorkerJob>,
  memberIndex: number,
  apiKey: string,
  request: r<OpenAIRequest>,
  providerTasks: wr<Set<Promise<void>>>,
  rpc: r<(step: r<ObservedWorkStep>) => Promise<unknown>>,
  readContext: r<(source: r<SourceMessageRef>) => Promise<ContextOwnedResult>>,
  current: r<() => boolean>,
): Promise<PreparedObservedMember | null>;
async function publishObservedMember(
  job: r<ObservedWorkerJob>,
  prepared: r<PreparedObservedMember>,
  apiKey: string,
  request: r<OpenAIRequest>,
  providerTasks: wr<Set<Promise<void>>>,
  rpc: r<(step: r<ObservedWorkStep>) => Promise<unknown>>,
  current: r<() => boolean>,
): Promise<ObservedMemberCommitted | AcceptedPaidChatTerminal | null>;

// The original processObservedWork remains the single coordinator boundary.
const prepared: PreparedObservedMember[] = [];
for (const index of job.eligibleMemberIndices) {
  const result = await prepareObservedMember(
    job,
    index,
    apiKey,
    request,
    providerTasks,
    rpc,
    readContext,
    current,
  );
  if (result === null || !current()) return;
  prepared.push(result);
}
for (const member of prepared) {
  const result = await publishObservedMember(
    job,
    member,
    apiKey,
    request,
    providerTasks,
    rpc,
    current,
  );
  if (result === null || !current()) return;
  // Validate exact batch/index/work/root identity before advancing.
  if (result.kind === "committed") return; // Accepted ALL only.
}
```

Resolve the exact types/imports against existing inferred contracts; do not cast unchecked RPC/row data into this structure. At most eight independently owned member records are retained within the worker task, bounded by the already admitted body/context sizes. They are not copied to control, logs or a persistent queue. Retain explicit `r`/`wr` parameter intent.

**Same UTC day, complete supported membership:** Phase1 processes ascending indices: exact context read/row crosscheck → member seal/funding → original frozen prior heads → reserve/settle/commit extraction → reserve/settle/commit classification. Save each ready transient result. A stale, unavailable, unknown, exhausted-budget or deadline outcome stops the run. Completed durable extraction/classification prefix receipts remain, but **no new group material, suggestion attempt or publication** is produced until every member is ready. Fresh receipts from earlier members are available as prior heads to later extraction.

Phase2 then processes ascending prepared members: read group material from the post-extraction memory/calendar state → exact suggestion assembly/input → reserve/settle suggestion → existing checked finalization. It advances only after `member_committed` or the accepted ALL terminal. Per-member publication across databases is not atomic: a later phase2 failure may leave earlier genuine publication/member receipts, while the batch stays pending. Existing group candidate coverage limits still apply; two independent active memories that exceed the current admitted window remain unavailable rather than silently truncated. A tested later supersession that leaves a supported current head must feed both suggestions from that final head state.

**Cross UTC day:** explicitly retain the existing Plan038 lowest-member derivation/suggestion path, without later-member attachment, v2 candidate or ALL ACK. Its first target and draft behavior are preserved. This is a visible limitation in this plan/handoff/tests, not a compatibility flag or re-envelope operation. Tenant/control ALL checks independently require every actual member's same-day bounds, so worker-body dates alone cannot permit a false terminal. Do not partition, discard, rewrite or acknowledge the old exact batch.

The internal result is strict and bounded:

```ts
const ObservedMemberCommitted = type({
  "+": "reject",
  kind: "'member_committed'",
  batchId: OpaqueId,
  memberIndex: type("number.integer >= 0").atMost(99),
  workKey: HexSha256,
  snapshotId: HexSha256,
  terminalId: HexSha256,
});
```

Return it only after exact source/classification/current-memory proof, checked publication and a matching immutable observation terminal are committed and verified, when only unfinished sibling obligations prevent a batch candidate. Plain pending/conflict remains the result of an incomplete/stale/publication/terminal operation and stops the sequencer. Worker crosschecks the result against its exact batch/index/work/root before advancing. It is private slot-authenticated control/worker output, never a native acknowledgement or a public suggestion-ready substitute.

**Storage owns the translation.** Replace the candidate transaction's nullable return with a discriminated candidate/member/pending result. After the exact selected terminal is inserted or matched, validate the batch/root/full ordered membership, same-day admitted heads, exact uses and child proofs. Check the selected terminal against its recomputed digest/identity and recheck its current final proof. Validate every already present sibling terminal using the existing final-proof/outcome/source checks; duplicate, foreign or stale sibling evidence remains pending/conflict. If this verified snapshot has fewer terminals than required, return the exact `member_committed` identity from the transaction, then recheck the selected final proof after commit before exposing the result. A changed proof, mixed day/root, missing/mismatched member use/proof or other integrity failure returns ordinary pending/conflict. If all terminals exist, construct the normal candidate and perform the existing final recheck/control acceptance instead. The control service carries this typed storage result only after its existing current slot/reservation/source/group/assignment/cache-barrier authority checks pass again; it does not infer success from a generic pending response or a prior publication alone. The cross-day first-only path can retain its real selected observation terminal but remains pending without the same-day all-use/proof condition.

## Shared budget, attempt ownership and continuation limits

| Work                     | Bound and deadline rule                                                                                                                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Envelope/membership      | Existing maximum100; all actual members required, no altered subset                                                                                                                                                                   |
| Entire run               | One original monotonic `min(reservationDeadline, uploadSocketDeadline)`; no reset between members/phases; nominal upload/socket bound<=30s                                                                                            |
| Source admission RPC     | Up to100 sequential calls, each `min(run deadline, now+5s)`; stop at the first incomplete call                                                                                                                                        |
| Context socket selection | Existing `min(run deadline,now+5s)` wait, one selected ticket/socket retained                                                                                                                                                         |
| Owner context            | Eight total calls per reservation, ordinal monotonic; exact `ids` one member each; each<=5s and response<=81,920 bytes; ninth denied with no refund/reset/new ticket                                                                  |
| Observed-work RPC        | Existing bounded contract/request and each `min(run deadline,now+5s)`; no wait inside tenant/control transactions for provider/native work                                                                                            |
| Provider dispatch        | Existing one durable attempt ordinal per exact work/input; new transport only after its reservation; no dispatch at/after original deadline                                                                                           |
| Memory extraction        | Required monotonic deadline argument; timer `min(20_000,deadlineAt-performance.now())`; expired input returns `deadline_exceeded`/`not_requested` without dispatch; abort/body cancellation on timeout, actual exchange stays tracked |
| Classifier/suggestion    | Existing20s provider maximum and outer race clamped to run remaining time; actual promises remain globally tracked; timeout/unknown stops the run, never dispatches the next member                                                   |
| Finalization/acceptance  | Within the same run/lease/group authority and existing per-RPC5s bound; current memory/calendar/source/control checks before and after cross-DB cuts                                                                                  |
| Shutdown                 | Mark closed/abort sockets first, drain source tasks/context requests, then actual provider tasks and context tasks before scratch/DB close; no post-close next-member dispatch                                                        |

The extraction signature becomes required-deadline-first, preserving the existing explicit transport/inFlight call shape after it:

```ts
extractOpenAIMemory(packet: r<MemoryExtractionPacket>, apiKey: string,
  deadlineAt: number, request: r<OpenAIRequest> = fetch,
  inFlight?: wr<Set<Promise<void>>>): Promise<OpenAIMemoryExtractionResult>;
```

Validate the finite monotonic deadline. The observed coordinator reserves attempt expiry from the same absolute monotonic budget, converted to UTC at the RPC boundary; there is no separate fresh20s clock. Other direct caller tests/probes explicitly supply `performance.now()+EXTRACTION_DEADLINE_MS`. Actual unsettled provider transport ownership is retained after a wrapper timeout. The worker stops on that member and never overlaps a subsequent member with its timed-out exchange. Preserve known usage separately from derived acceptance.

Ordinary exact reentry through `startOriginals` is possible only while its same upload/scratch/reservation/grant/lease/socket authority is alive. It must reread fresh authenticated context (spending the existing call budget) and reuses known durable extraction/classification receipts. There is **no new prefix-lookup API** and no promise of efficient prefix skipping. Saved reserved/unknown attempts do not redispatch. Known suggestion output without an immutable publication receipt remains operator-pending under Plan038; raw provider text is not newly persisted for recovery. An eight-call prefix cannot authorize a ninth member on that reservation. No new reservation/ticket/deadline churn, parallel fanout, slot reset or old-obligation transplant is introduced.

## Concrete verification

1. `tests/storage/observed-work-migration.test.ts`: exact exported tenant014 table/trigger/index definitions and composite FKs; populated tenant013 singleton backfill preserves every old identity and accepted-terminal byte; a first-use member index>0 backfills only itself; missing/duplicate/malformed/mismatched use/proof fails; unsupported siblings remain unproved; downgrade refuses unique multi-member history. Verify full physical readiness and current fixture registries.
2. `tests/storage/observed-work.test.ts`: two exact same-day members attach one root with separate immutable proofs; fresh replay preserves first proofs/work/funding; stale root/day/head/member/scope rejects before orphan seals/heads; verified member_committed differs from pending; all actual members/proofs/receipts yield one v2 candidate; missing/foreign/reordered proof or mixed day cannot yield ALL; singleton v1 unchanged. Preserve current source, memory, calendar, mixed-snapshot and held-acceptance-close denial cases.
3. `tests/ingest/observed-work.test.ts`: exact member-specific context queries, admission-before-work, phase1 barrier before group work, ordered prefix reuse with no repeated model call, known/unknown/output-loss cuts, preserved first target, cross-day first-only, eight-member fast fake path and ninth denial, changed authority between members, and no next member after deadline or untracked transport. `tests/memory/openai-extraction.test.ts`: expired deadline dispatches zero, remaining-time timeout aborts/cancels and stays inFlight until actual settlement; existing usage/bounds/body cancellation cases remain.
4. `tests/contracts/observed-work.test.ts`: strict internal member result fields/bounds/unknown-key denial and existing public singleton terminal unchanged. `tests/control/ingest-reservations.test.ts`/`tests/control/provisioning-runner.test.ts`: tenant014 manifest/table/index corruption denials, real group/lease/source checks, exact v2 saved lookup and stale/spliced proofs. Existing context ordinal1–8/ninth/deadline tests already own those controls; avoid redundant mirror tests.
5. `messenger/modules/connector-runtime/go/localmatrix/paid_chat_vertical_fixture_test.go`: extend only the approved offline Store fixture to create/read two or more ordered actual `SaveInbound` rows in one source day and serve each exact `Store.ReadLocalContext(ids)` request. Remove its test-only singleton assertion, report genuine Store upload/terminal state, retain other batches. No live native observer/accessor/dependency patch.
6. `tests/integration/observed-work-path.test.ts`: extend the actual GoStore-backed uploader context WSS responder for each member; the unused standalone synthetic responder is not part of the vertical. Drive real Store-produced envelope through actual uploader/control/worker/source admission/authenticated TLS+WSS/fake external Responses protocol. Prove two-member extraction/classification/group/member completion, same root/two proofs/v2 accepted ALL, exact native Store ACK and replay suppression; lose ACK then recover exact saved terminal while a second Store batch remains available. Add a later memory/calendar supersession before phase2 to prove earlier suggestions use final current heads. Required missing/stale/unknown/budget/cross-day cases remain pending with immutable prefix; actual server close while second context/provider waits must drain before scratch close and produce no late ALL.
7. Run repository-required Bun1.4.2 `lint`, root/mobile `typecheck`, `tests/lint`, focused tests, build/built smoke and the affected offline Go tests. Do not run the synthetic real-provider probe, XCTest, Android or a paid/cloud test. Broaden testing only for a concrete failing gate.
8. After approved implementation/local proof, review a fresh retained native014 Simulator run through ordinary preparation/upload/common suggestion/explicit draft, and require the **new exact** native terminal/ACK to clear only its new batch. Clear verified synthetic draft; restore normal application; remove exact temporary certificate profile and show same-certificate correct-host HTTPS rejection before stopping owned listeners and removing owned keys. Preserve the old pending batch and all real messages/account/session. If fresh retained authority cannot be obtained without relinking/reset/history activation, record that verification blocker and keep independent work moving.

## Decisions and remaining gates

No new owner policy question is required for this bounded direction. Sol supports the seven-column proof FK, immutable first anchor, two-phase ordering, explicit cross-day first-only behavior, required monotonic extraction deadline and internal durable-member result. **Principal implementation approval is recorded; Sol actual-diff/evidence review is sufficient unless a concrete contradiction appears.**

Deferred implementation boundaries remain: a later reviewed cross-day/chunk cohort design, processing beyond an exhausted reservation context budget, unknown or known-output-without-receipt operator recovery, wider group candidate coverage, full history/source-head evidence, real-provider quality/budget, production Fly replacement, Meta login/upstream feasibility and Android/physical/background notification proofs. They must not be marked complete by the local all-member proof.

## Principal implementation clarifications — approved 2026-10-05

1. Capture one `attemptDeadlineAt = min(originalRunDeadline,performance.now()+20_000)` **before each reserve RPC**. Derive its persisted UTC expiry from that same capture. After reservation, recheck remaining time and pass that exact monotonic deadline to extraction; classifier/suggestion races use their corresponding captured deadline too. Recheck immediately before dispatch. Extraction accounts for build/serialization, validates finite deadline and returns expired/not_requested without a live completion marker if no transport was invoked. Once invoked, retain actual request/read/cancel drainage and truthful known/unknown usage. A delayed reserve cannot restart a20s allowance.
2. Backfill pages deterministic roots at most100 at once, with bounded per-root reads, in the existing migration transaction. Parent proof bytes must already be canonical; never rewrite them. The genuine first anchor child's proof must equal the parent tuple at runtime, singleton-v1 validation and saved lookup. Any up failure rolls back every new object/row. Update schema version14/readiness and fixtures together; native015 remains separate.
3. Recompute v2 from exact ordered contiguous membership and immutable child/use/work bindings; do not sort invalid input into acceptance. Carry owned snapshot/proof metadata to the control callback and keep its real writer queue/pin through actual settlement. Historical terminal lookup validates immutable proof/candidate/acceptance and current owner/lineage identity, without requiring the old live ticket/socket/lease, cache publication or group entitlement. New processing/final acceptance still requires all current authority. Test lost ACK after reservation/ticket expiry and group/cache changes.
4. `member_committed` requires all exact member uses/proofs, a verified selected terminal/current proof and verified already-present sibling terminals; only unfinished siblings prevent ALL. All other integrity/stale/mixed/publication failures stop. Control rechecks current authority; worker checks exact batch/index/work/root. Ninth-call denial leaves phase1 receipts with **zero new phase2 publication**, not eight member terminals.
5. Prepared records are independently owned, bounded by eight calls/body limits, and remain within this worker task. No shared mutable row reuse, raw control/log/migration queue, generic helper/pool, blind cast or broad lint relaxation. First target/explicit draft semantics remain. The cross-day first-only branch is approved.
6. Add reserve-delay/captured-expiry, backfill rollback/anchor consistency and valid memory/calendar-supersession tests to the specified local proof. Required checks/build/affected Go and Sol actual-diff review precede completion. No paid probe, XCTest, Android, native015 activation or retained live run is required to implement this scope. A fresh retained native014 fixture/run remains separately reviewed and preserves the older pending obligation.

## Implementation and local evidence — 2026-10-05

The approved application/schema/private-API files are implemented. One immutable first-member snapshot anchors exact tenant014 member proofs; all same-day extraction/classification completes before new group publication. Singleton v1 bytes are preserved, multi-member candidates use the reviewed v2 proof-set binding, and public/native terminal payloads remain unchanged. The original context budget and captured attempt/run deadlines remain enforced. Sol's actual-diff review required one correction: re-read the selected immutable terminal and proof after commit before returning `member_committed`. That correction is implemented and verified. Sol's final historical-recovery review finds no remaining blocker.

Local evidence uses authored synthetic source text, real disposable GoStore envelopes, authenticated loopback TLS/WSS/control/worker/storage and fake external Responses transport:

- Both same-day observations produce one root, two immutable context proofs, all required durable member results, one accepted v2 ALL candidate and an exact native Store ACK. Replay suppresses duplicate processing.
- Later source evidence supersedes the earlier memory and calendar range before phase2. Both suggestion packets use the final active memory/calendar heads.
- Shutdown while second-member extraction is held drains the actual transport and leaves no late group publication or terminal.
- Lost inline ACK, authenticated assignment removal/cache purge and real reservation expiry preserve the saved v2 terminal. Exact historical recovery acknowledges only the old two-member batch; the distinct next Store envelope keeps its batch ID/body SHA and remains the sole pending obligation.
- Worker tests preserve eight-member prefixes and deny a ninth context call before group work, cross-day first-only behavior, delayed reservation deadlines, known-result reuse and unknown/held transport boundaries. Storage/migration tests enforce exact roots, immutable proofs, same-day scope, legacy preservation, refusal/rollback and control readiness.

Required lint, root/mobile typechecks, format/diff checks and contracts/backend/ingest builds pass. Latest built-service smoke passes **2 tests/28 assertions**. Affected offline Go `./localmatrix` passes. Focused contract tests pass **13/138**, storage **24/154**, tenant migration **10**, control reservations **46/1,833** and worker/memory/kernel **37**. The final serialized canonical suite passes **736 tests, zero failures, 8,966 assertions across93 files in393.39s**, using isolated Bun1.4.2 with `.env` loading disabled. Its exact historical two-member recovery case passes in132.87s.

The first canonical run reported **734 passes, two failures, one error, 8,960 assertions across93 files**. One existing schema6-to-latest test expected13 migrations; tenant014 correctly produced14. Its expectation now includes eight added migrations and the exact new migration name, retaining all old history/receipt assertions; the full no-memory suite passes **14/128**. An unchanged five-second preparation test timed out while static work ran concurrently; under idle load its first case passes in3.324s and its two-case suite passes **2/77**, including the real30s cancellation boundary. No timeout, production behavior or assertion was relaxed. The final serialized canonical run passes; both formerly failing cases pass in that run with the original preparation limit intact (first case3.275s).

No retained-account installation, native015 activation, source Send, credential extraction, real provider/cloud/Fly call, Android/XCTest execution or spending occurs in this implementation proof. The earlier retained Plan045 batch stays pending and is not transplanted or erased. Fresh paired-Simulator ALL, complete history, broader candidate coverage/operator recovery, real-provider quality, hosted replacement/push, Meta/device/release gates remain separately open/deferred; recommendations are in [the current handoff](007-current-test-handoff.md#carry-forward-decisions-and-verification--2026-10-05).
