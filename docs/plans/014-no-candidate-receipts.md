# Private durable no-candidate receipts

Status: **implemented; strict local concurrency acceptance passes under the C89 test-only workaround (2026-10-05)**. Planning sibling, implementation pilot and senior review reached full consensus on 2026-09-30, Asia/Kuala_Lumpur, including legacy mapping, pending-claim behavior, outcome/digest replay and parent timestamp checks. The receipt scope remains reviewed under C72/C77. Both the initial [reconnect proposal](015-local-libsql-transaction-recovery.md) and [replacement request](016-local-native-libsql-dialect.md) are withdrawn. The owner required causal diagnosis first. [The 2026-10-01 audit](../research/2026-10-01T00-45-41.libsql-failed-begin-causal-audit.md) reproduces the failure without application/Kysely code on Node and Bun and isolates the failed native prepared-statement lifecycle with pinned source evidence. C89 subsequently selected [Plan043](043-file-libsql-failed-start-workaround.md)'s scoped pinned JS close/reconnect workaround; the native defect is not claimed repaired. Read [decisions](../requirements/decisions.md), [ingest invariants](../requirements/ingest.md), [memory requirements](../requirements/memories-and-retention.md), [provider policy](../requirements/ai-provider.md), [adapter plan](011-private-memory-extraction-adapter.md), [composition plan](012-memory-extraction-kernel-composition.md), [handoff](007-current-test-handoff.md) and [ledger](ledger.md).

## Choice and private boundary

Choose proposal A: a single receipt table with explicit `pending`, `memory` and `no_candidate` outcomes, plus a private no-candidate assembler and fenced tenant commit. Ingest already permits an empty processed result, but the current storage code detects completion through `memory_id !== null`. A terminal empty result must therefore be distinguishable from an unfinished claim.

Keep this slice private. Its replay identity binds admitted source revision IDs, their time/primary descriptors, scope, source bounds and processing versions. It does **not** bind normalized text, prior-memory/calendar snapshot bytes or their order. Packet re-admission and a matching returned job cannot prove that a supplied packet is byte-for-byte the one sent to a provider. Before live use, the producer must define and enforce a job identity/version that changes with relevant normalization/context input, or adopt a separately reviewed neutral exact-input identity contract. No implicit promise of exact packet replay is made here.

Proposal B, moving that neutral identity contract now, is deferred because it broadens the existing packet/storage boundary. A second no-memory receipt table is rejected: it would split one job's uniqueness and cross-kind replay behavior between tables. No arbitrary caller-supplied digest, phantom memory, optional outcome mode, callback bypass or storage-to-memory dependency is introduced.

A no-candidate receipt resolves this private extraction job only. It does not acknowledge source delivery, advance history/day checkpoints, authorize billing, release a reservation, destroy scratch or mark all required derived jobs complete. The real executor/ACK/checkpoint connection does not yet exist. Source revision changes after completion require new work identity; old exact replays remain historical completion evidence.

## Files and implementation sequence

1. Add `packages/storage/migrations/tenant/007-processing-outcomes.ts`. Rebuild only `processing_receipts` inside the existing transactional migration flow, preserve all rows/IDs/digests/funding metadata, and enforce the outcome/nullability rules below. Keep migrations 001–006 immutable.
2. Register migration 007 in `packages/storage/src/migrate.ts`. Advance `TENANT_SCHEMA_VERSION` and the exact expected migration manifest in `packages/control/src/tenants.ts` to seven. Update the corresponding exact manifest/version assertions in `tests/control/provisioning-runner.test.ts`; do not loosen readiness checks.
3. Extend `packages/storage/src/tenant.ts` with receipt `outcome`, bounded `CommitNoMemoryInput`/result types, a private transaction and `TenantWriter.commitNoMemory`. Update every existing memory replay/claim/finalization branch to inspect explicit outcome. Preserve the existing memory digest algorithm, call/result contract and semantic replay behavior.
4. Add `packages/memory/src/no-candidate.ts` for `NoMemoryCommitMetadata`, `prepareNoMemoryCommit` and its typed result. It imports storage types only, existing packet admission and adapter constants/types. Storage imports no memory module. No new package dependency or exported wire route is needed.
5. Add `tests/memory/no-candidate.test.ts` and `tests/storage/no-memory-receipts.test.ts`. Extend existing receipt tests for successful schema-6 memory replay after migration and cross-kind conflicts. Extend `tests/integration/memory-extraction-kernel.test.ts` with an explicit call to the new private assembler/commit after an injected null result; retain the existing proof that extraction alone writes nothing.
6. Register new test files in root `package.json`; update this plan, [continuation plan](006-sprint-continuation-to-suggestions.md), handoff and ledger after checks. Existing provider probes and plan 013 remain independently owned and unchanged.

Keep small functions justified by actual callers. A shared receipt read/classification helper is warranted only if it directly removes duplicated outcome decisions used by both commit paths; do not refactor unrelated storage, provider or ingest modules. Use existing `r`/`re`/`wr` conventions and own copies before asynchronous queueing.

## Input and assembler

The new private storage input is a bounded content-free descriptor:

```ts
export interface CommitNoMemoryInput {
  jobKey: string;
  receiptId: string;
  fundingGroupId: string;
  workerFence: number;
  connectionId: string;
  chat: CanonicalChatRef;
  sourceStartAt: string;
  sourceEndAt: string;
  sources: readonly {
    sourceRefId: string;
    occurredAt: string | null;
    primary: boolean;
  }[];
  model: string;
  promptVersion: string;
  extractionVersion: string;
  completedAt: string;
}

export type CommitNoMemoryResult =
  | { kind: "committed" | "duplicate"; receiptId: string }
  | {
      kind:
        "stale_fence" | "stale_source" | "chat_mismatch" | "receipt_conflict";
    };
```

`NoMemoryCommitMetadata` contains only trusted `jobKey`, `receiptId`, `fundingGroupId`, `workerFence`, `extractionVersion` and `completedAt`. Model/prompt values come from the accepted adapter result; scope, bounds and all source descriptors come from the admitted packet. No memory ID or calendar ID exists for this outcome. The trusted tenant database handle supplies the owner boundary; this input is not an authenticated public caller claim.

```ts
const prepared = prepareNoMemoryCommit(packet, extractionResult, {
  jobKey: "job-with-no-candidate",
  receiptId: "receipt-with-no-candidate",
  fundingGroupId: "synthetic-group",
  workerFence: 0,
  extractionVersion: "memory-extraction-v1",
  completedAt: "2026-09-30T01:05:00.000Z",
});
if (prepared.kind === "ready") {
  const receipt = await writer.commitNoMemory(prepared.input);
  // Receipt evidence only; no ACK/reset/checkpoint follows from this call.
}
```

`prepareNoMemoryCommit(packet, result, metadata)` accepts the existing typed packet/result and trusted metadata, and returns `{ kind: "ready", input }` or a content-free `{ kind: "invalid", reason: "packet" | "result" | "metadata" }`. Before any asynchronous work:

1. Validate version/coverage and re-admit the full supplied packet using `admitMemoryExtractionPacket`. Compare recomputed counts as the adapter does; do not treat an earlier TypeScript `ready` value as permanently valid.
2. Require precisely the adapter's `no_candidate` branch, current fixed model/prompt and known, non-negative safe integer usage with safe `input + output === total`. Reject candidate, refusal, incomplete, invalid, unknown-usage and pre-dispatch outcomes. Do not synthesize a null result from a failure.
3. Re-admit the returned `result.job` against the same supplied material to establish its bounded structural validity. Compare its owned job with the packet's owned job: exact connection/chat/bounds and ordered source, supersedable-memory and calendar allowlists, including every descriptor field. Compare canonical chat keys rather than object-property order; do not rely on a blind cast or raw object JSON equality. Reject a different job even if its cited primary source happens to match.
4. Check trusted IDs through `OpaqueId`, non-negative safe integer fence, canonical UTC completion time and extraction version. Copy all source descriptors, including secondary context, into owned input with the common scope represented once at the top level. Source IDs are immutable revision references, not bare message IDs.

Both assembler and storage enforce 1–100 unique source references, at least one primary, canonical non-null primary occurrence within `[sourceStartAt, sourceEndAt)`, canonical known secondary times and an ordered canonical source interval. Secondary time may be null. The entire serialized `CommitNoMemoryInput` must fit **64 KiB UTF-8**, including IDs/metadata and escaping. Reject over-budget input without truncation. Storage independently revalidates these rules and existing ID/chat schemas; it must not trust the assembler or import it. Use existing exported contract validators and explicit checks as in `commitMemory`, without adding an ArkType dependency to storage solely for this slice.

The assembler checks current provider policy; storage treats bounded model/prompt/extraction identifiers as processing identity and does not import provider constants. Usage is necessary to admit the adapter result but is not included in this terminal receipt input or semantic digest. A future durable attempt ledger must include paid successful, rejected, stale, timed-out and unknown attempts; terminal receipts cannot replace it and legacy receipts cannot be assigned invented usage.

## Schema 7 and legacy mapping

Preserve the existing columns and add required `outcome`, with no default that silently turns an omitted value into success:

```sql
CREATE TABLE processing_receipts_next (
  job_key TEXT PRIMARY KEY NOT NULL,
  receipt_id TEXT NOT NULL UNIQUE,
  funding_group_id TEXT NOT NULL,
  worker_fence INTEGER NOT NULL,
  memory_id TEXT REFERENCES memory_events(id),
  committed_at TEXT,
  semantic_digest TEXT NOT NULL
    CHECK (length(semantic_digest) = 64
      AND semantic_digest NOT GLOB '*[^0-9a-f]*'),
  outcome TEXT NOT NULL CHECK (
    (outcome = 'pending' AND memory_id IS NULL AND committed_at IS NULL)
    OR (outcome = 'memory' AND memory_id IS NOT NULL AND committed_at IS NOT NULL)
    OR (outcome = 'no_candidate' AND memory_id IS NULL AND committed_at IS NOT NULL)
  )
);
```

Before DDL, require `PRAGMA foreign_key_check` to pass and reject null job keys or mixed nullability of the old memory/completion fields. Use clear migration errors such as `Tenant receipt migration requires valid foreign keys` and `Tenant receipt migration requires unambiguous legacy state`. Schema 6 already constrains digest format. Do not erase a bad row, assign a fake memory/time, infer that a null memory ID means no candidate, or discard populated derived state.

Copy valid old rows with this complete mapping:

| Legacy `memory_id` | Legacy `committed_at` | New outcome                                  |
| ------------------ | --------------------- | -------------------------------------------- |
| non-null           | non-null              | `memory`                                     |
| null               | null                  | `pending`                                    |
| mixed              | mixed                 | migration fails; original schema/data remain |

Preserve every old semantic digest verbatim. Use SQL copy inside the migrator's transaction, then swap the receipt table and verify row preservation/FKs. The current managed schema has no inbound foreign key to this table; retain its job-key uniqueness, receipt-ID uniqueness and memory FK. Do not disable foreign keys, mutate migration history by hand or silently drop an unexpected staging table. Test the pinned libSQL/Kysely transactional behavior; an SQL sketch alone is not migration proof.

Unfinished legacy `pending` rows are not success and are not adopted by a later caller. Preserve the existing `Receipt claim conflict` error when a valid attempt reaches an already-held nonterminal claim. Do not clear it, steal its funder, convert it to no candidate or invent pending recovery in this slice. The private new no-memory path inserts its terminal row only after validation; it does not persist a new intermediate pending row.

For the memory path, its existing claim explicitly writes `outcome: "pending"`; finalization sets `outcome: "memory"`, `memory_id` and `committed_at` in the same update. This satisfies the check in both intermediate and final states and keeps the claim invisible outside its atomic transaction.

## Semantic identity and replay

Keep the existing v1 memory digest unchanged. Treat `(outcome, semantic_digest)` together as the receipt identity at every replay branch. This preserves old memory receipt replay without recomputing history. Different terminal outcomes always conflict even if a digest were accidentally equal.

For no candidate, storage derives SHA-256 from a fixed-position JSON tuple:

```ts
[
  1,
  "no_candidate",
  input.connectionId,
  canonicalChatKey(input.chat),
  input.sourceStartAt,
  input.sourceEndAt,
  input.model,
  input.promptVersion,
  input.extractionVersion,
  sortedSourceTuples, // [sourceRefId, occurredAt, primary]
];
```

Reject duplicate source IDs before sorting; sort copies deterministically by source ID using ordinary string order, not a machine locale. Keep null distinct from a known timestamp and primary distinct from secondary. Include all admitted descriptors, not only primary sources. Do not include caller-supplied hash, generated receipt ID, funder, fence, completion time or token usage. The first receipt, funder, fence and committed time are preserved on replay, as with memory commits.

After validating input shape, an exact same-outcome/digest terminal replay returns `duplicate` with the original receipt **before** checking current source/fence state. A changed body or memory/no-candidate cross-kind attempt returns `receipt_conflict`, also before stale state. This applies to the initial read, transaction read, post-fence read and claim-collision path of both methods. Do not leave even one `memory_id !== null`-only completion branch behind.

Array-order changes alone do not alter the no-candidate storage digest because the revision descriptors form a set there. That is part of the explicit private identity limit: any model-significant order/context/normalization change must acquire a new enforced producer identity before this can be a live processing protocol. A unit test must document this limitation instead of claiming exact-input replay.

## Atomic no-memory transaction

`TenantWriter.commitNoMemory` validates bounds and takes an owned copy of input, nested chat and descriptors before it is enqueued. The private transaction works only from that copy:

1. Perform terminal replay checks in the same order as the existing memory writer. Acquire/check the current `worker_fence` in the transaction and re-read terminal receipt state after acquiring the write boundary; exact replay wins over a subsequently stale fence. If no terminal receipt exists and the fence does not match, return `stale_fence`.
2. For every declared source, require the exact `source_refs.id`, a matching `source_heads.message_key` and `current_source_ref_id`, present source status and active parent at the stored parent key. Check stored connection/network/account/realm/conversation against the common input scope. Scope mismatch returns `chat_mismatch`; absent/deleted/non-current evidence returns `stale_source`.
3. Compare declared `occurredAt` **exactly** with `source_parent_heads.original_message_at`, including null for secondary evidence. Missing primary stored time, a changed/noncanonical time or a declared/stored mismatch returns `stale_source`. Do not substitute `observed_at`, provider time or completion time. Known primary times must already be in the supplied source interval.
4. Insert one `processing_receipts` row with `outcome: "no_candidate"`, null memory ID, trusted completion time and the derived digest. If job uniqueness loses a race, re-read and apply same-kind/digest replay or cross-kind/body conflict. A colliding receipt ID for a different job or persistent pending claim preserves `Receipt claim conflict` and rolls back.
5. Commit without inserting/updating memories, citations, active projections, calendar rows, supersessions, invalidations or billing. A failed transaction leaves no new extraction receipt or partial derived state.

Reuse the existing bounded whole-transaction `SQLITE_BUSY` retry policy: at most four retries with `25 * retryNumber` milliseconds, same owned input and fresh receipt/fence/source checks each time. No retry of provider inference or arbitrary failures is added. Failed/exhausted operational writes are not terminal receipts. These local checks do not replace tenant authentication, group entitlement/assignment admission, paid-attempt accounting or a live producer's prior-context freshness protocol.

The two-handle acceptance fixture exposed a configuration lifetime issue in pinned `@libsql/client` 0.15.14: a local transaction consumes the configured connection, and the client's next lazy connection resets `busy_timeout` to zero. Senior review verified that setting the existing `PRAGMA busy_timeout = 250` as the first statement on `trx` works during an active transaction and configures the exact connection that commits. Both receipt callbacks now do this, preserving the bounded retry for `BEGIN IMMEDIATE` contention. This valid configuration correction was **insufficient** to resolve the race. A raw client reproduction then showed that a failed local `BEGIN IMMEDIATE` leaves a reused connection whose later read-only transaction repeatedly fails at `COMMIT`; public `client.reconnect()` clears that state, while WAL and forced GC do not. No public configuration hook exists in the pinned client/dialect. Keep the strict acceptance test open pending a separately reviewed recovery boundary; do not add an unapproved wrapper or patch. The existing source-change path has no equivalent whole-transaction contention retry and needs separate review before live orchestration; this receipt slice does not resolve that operational gap.

Original time belongs to the source parent, not an individual message part. A secondary part declaring null time under a parent with known time must be rejected even when its primary sibling is admitted. A valid null-time secondary fixture uses a separate parent whose original time is actually unknown. Parent time enrichment can change admissible descriptors without changing a part's source-ref ID; the future processing identity must account for that change as well.

## Meaningful acceptance tests

1. Migration from schema 6 containing a valid committed memory/calendar history preserves every row, ID, digest and semantic replay; applying latest migration twice is harmless. A valid pending row stays pending and cannot become terminal through later adoption. Each mixed-nullability case, null job key and FK corruption fails before schema/data loss; verify rollback by reopening and checking migration history and rows. Database checks reject every illegal new outcome/null combination, and uniqueness/FKs still work.
2. The assembler accepts only genuine-shaped current `no_candidate` results with known usage and an exactly matching re-admitted job. Reject changed scope/bounds, allowlists/descriptors/order, provider/prompt, unknown/inconsistent/unsafe usage, invalid metadata and overflow. Mutating the original packet/result/metadata after preparation does not change the owned input. An unchanged job with modified but structurally valid normalized text/prior values remains the documented unbound case; do not call that exact packet validation.
3. A valid no-memory commit creates one terminal receipt and no phantom memory or calendar state. Reopen the database and verify completion survives. All source descriptors, primary presence/interval, scope, unique IDs, source timestamp equality and whole-input bounds are independently enforced for direct storage callers. Cover a primary and null-time secondary sharing a known-time parent (rejected), plus a secondary on a separate unknown-time parent (accepted).
4. Exact replay after source deletion and fence advancement returns the first receipt/funder/time. Changing any semantic tuple field conflicts; changing only receipt/funder/fence/completion metadata or source ordering returns the original duplicate. Test memory-first/no-candidate-second and the reverse with the same job key, including stale source/fence after the first commit.
5. Two independent local database handles race on identical no-memory bodies and on memory versus no candidate: one terminal winner, a duplicate or conflict loser, no second receipt and no cross-kind partial derived state. Exercise the actual SQLite transaction/lock behavior; do not substitute a mocked writer. Existing memory process-contention tests remain applicable to the unchanged memory digest path.
6. Delete/edit a source or change its stored time between packet/result preparation and commit; reject with no new extraction receipt. A stale fence likewise refuses new work. Force a receipt-insert failure with a temporary test trigger and verify rollback. Mutate caller input while queued behind another writer operation and verify commit/digest use the owned pre-queue values.
7. Extend the fake-provider integration fixture: explicit null alone still writes nothing; invoking the new assembler and private writer then creates exactly one terminal `no_candidate` receipt with no memory/calendar. This does not create or exercise a source ACK, checkpoint or reset path.
8. Verify schema-seven provisioning accepts the exact seven-migration manifest and rejects an incomplete/different manifest. Run focused storage/memory/integration suites, `bun run lint`, `bun run typecheck`, `bun test tests/lint`, the root suite, build, formatting and `git diff --check`. Record local proof separately from hosted migration, live authorization, paid-attempt and destructive-reset gates. No paid call or native rebuild belongs to this slice.

## Remaining work

Local implementation includes migration007, exact schema-seven provisioning, outcome/digest replay, bounded owned storage input, strict stored-parent timestamp admission and the private known-usage assembler. The focused assembler/composition suites pass eight tests/102 assertions; the new storage suite passes 13 of 14 cases, with its identical two-handle race failing at the losing client's `COMMIT`. The mixed-outcome race and all migration/refusal/reopen/rollback/source/fence/identity cases pass. The combined canonical suite passes 294 tests and fails that one case, with 2478 assertions across 50 files. Lint, root/mobile types, six lint tests/192 assertions, contracts/backend builds and format/diff checks pass. These results do not establish acceptance of plan014. No paid call, hosted migration, source account, native rebuild or source ACK occurred.

Before live orchestration, review exact processing input identity, prior-context freshness, funding claim and durable attempt accounting, all-required-job aggregation, source ACK/checkpoints and terminal worker reset. Migration 007 and a no-candidate receipt do not authorize those links automatically. No raw normalized text or prior snapshot is persisted in this receipt, and no existing provider usage is fabricated or lost by calling the receipt a spend ledger.

## Local concurrency acceptance — 2026-10-05

The owner selected the file-client failed-BEGIN JS workaround in C89/Plan043. The unchanged receipt suite now passes **14 tests/127 assertions**, including identical and mixed-outcome independent-handle races, with one durable outcome and no extra/partial derived rows. Dedicated recovery/lifetime tests pass **11/40** without a WAL switch, GC or increased retries. Required static/build gates, clean patch installation/frozen reproduction and Sol final review pass. The one canonical suite passes **707 tests/8,692 assertions across92 files, zero failures**. This closes the selected local receipt concurrency gate; ordinary failed DML/COMMIT native cleanup and hosted Turso acceptance remain separate. The historical failed runs above are preserved.
