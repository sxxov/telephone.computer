# Durable source-change rejection recovery

Status: principal-approved Option A is implemented under C72/C77, with local functional acceptance verified on 2026-10-02, Asia/Kuala_Lumpur. Contended libSQL acceptance remains open; execution evidence is below. This is one private, independently testable part of [Plan026](026-authenticated-observation-terminal-flow.md). The [current decisions](../requirements/decisions.md), [continuation plan](006-sprint-continuation-to-suggestions.md), [test handoff](007-current-test-handoff.md) and [ledger](ledger.md) remain authoritative. C88's separate-handle libSQL contention gate remains open.

## Issue and selected proposal

`prepareSourceCacheBarrier` bumps assigned groups' access revisions and purges their suggestions before `TenantWriter.commitSourceChange`. The control barrier then stays `pending` until `settleSourceCacheBarrier` finds a matching tenant `source_change_intents` receipt. Cache reserve, publication and reads deny a pending barrier. A tenant CAS denial has no durable receipt today, so even a permanently impossible change leaves the affected chat blocked after restart. The current test `failed tenant source CAS leaves the barrier pending and readers closed` verifies this behavior.

Choose a narrow, immutable tenant rejection receipt and a terminal `rejected` control barrier state. The writer creates the receipt in the same tenant transaction as the decisive CAS read, and only when the observed condition cannot become valid under the current append-only source-head contract. Settlement trusts that durable receipt, not a transient return value. If the outcome is ambiguous or can become valid later, keep the barrier pending. A subsequent valid source change uses a fresh operation ID and prepares its own barrier; it does not edit the rejected receipt.

Alternative B retains denied operations as pending until the broader authorized abort/handoff design; it was not selected for provably final CAS denials. A unified outcome ledger replacing `source_change_intents` was also considered and not selected because it enlarges the migration and replay surface. Option A retains committed intents and their current result shape.

This proposal does **not** close every no-receipt pending barrier. A stale worker fence needs an authorized writer-fenced abort or handoff rule, and a process crash before the tenant decision remains ambiguous. Neither is manufactured here. No ACK, upload authority, terminal observation status, job completion, or AI readiness follows from a rejected source change.

## Current code fit and exact files

```text
packages/storage/migrations/tenant/009-source-change-rejections.ts  # immutable rejection receipt
packages/storage/migrations/control/011-source-cache-rejection.ts   # barrier CHECK rebuild
packages/storage/src/tenant.ts                                      # typed receipt relation
packages/storage/src/control.ts                                     # rejected barrier state
packages/storage/src/migrate.ts                                     # append tenant009/control011
packages/control/src/tenants.ts                                      # exact tenant9 readiness manifest
packages/storage/src/source-change.ts                               # classify and persist final CAS denial
packages/suggest/src/source-invalidation.ts                         # prepare/reconcile/apply by receipt
tests/storage/source-change.test.ts                                  # real tenant CAS/replay cases
tests/suggest/source-invalidation.test.ts                            # two-DB barrier/restart cases
tests/storage/source-change-rejection-migration.test.ts              # forward/down physical schema
tests/control/provisioning-runner.test.ts                             # genuine tenant8 refusal ->9 activation
```

No HTTP, ArkType/native/Expo, worker, provider, Fly, or source connector file changes. Do not touch Plan030's application work. Keep existing `TenantWriter.commitSourceChange` and the three private barrier functions as the real call path; do not add a facade or a new public route. The file names above are resolved against the current migrations, where tenant008 and control010 are latest.

## 1. Exact tenant decision and replay

Tenant009 creates `source_change_rejections` with `id TEXT PRIMARY KEY`, nonempty `operation_payload`, nullable `original_message_at_exact` with the same nine-digit UTC shape CHECK as tenant008, `reason` restricted to `head_conflict`, `source_time_conflict`, `parent_deleted`, and `created_at`. It stores no raw message, source body or new chat metadata. `id` is the existing operation ID and `operation_payload` is exactly the existing normalized JSON payload, which already includes tenant, connection, fence, kind, keys, revision, reference, expected generation, observed time and the millisecond original time when supplied. The separate exact field preserves nanosecond distinctions, including strict `NULL` versus non-`NULL` replay. The owner tenant identity is established by the tenant DB and still checked at entry.

At **both** the existing early replay check outside the transaction and the replay check inside `commitConditionalSourceChange`'s transaction, read the committed intent **and** rejected receipt for this operation ID before returning either one. Never return an early committed replay before checking for a contradictory rejection row. If both outcomes are present, fail closed as `operation_conflict`; the writer must never create both. An exact match of payload **and** exact original time returns the saved outcome; any mismatch returns `operation_conflict`. Keep the rejection query next to existing `readPrior`; no generic outcome-reading framework is needed. Inside the transaction, preserve the current replay ordering: both receipt checks follow the fence-row touch but precede the stale-fence and tenant-identity denials, so an exact committed replay still works after a later fence advance. Exact rejected replay follows the same ordering and may outlive a later fence advance; replay does not authorize a new mutation.

After the existing fence and tenant-identity checks, use only these decisive branches to insert a rejection receipt before returning the existing `SourceChangeResult` denial kind:

| Observed condition inside the tenant transaction | Decision |
| --- | --- |
| Actual parent generation **greater** than expected | Terminal `head_conflict`: generations only advance. |
| Actual parent generation **less** than expected | `head_conflict` without a receipt: a later authorized change may reach the expected generation. |
| Equal parent generation, but expected part reference differs from the current part head | Terminal `head_conflict`: any later accepted part change also advances the parent generation, so this exact CAS cannot become valid. |
| Equal generation and parent already deleted | Terminal `parent_deleted`: current source contract has no resurrection. |
| Equal generation and existing non-`NULL` original time conflicts with supplied millisecond or exact time | Terminal `source_time_conflict`: the parent time is immutable; exact precision remains part of the decision. |
| Stale fence, wrong tenant, conflicting operation ID, unknown error or interrupted transaction | No rejection receipt; keep the barrier pending. |

The parent-generation comparison must precede parent-deleted/time/part checks as it does now. A rejected outcome is stored by the same transaction that observed the head and fence, so a competing accepted source write cannot move the head between proof and receipt. Rejection inserts no source ref, changes no source/part/parent head, and invalidates no memory or replyability row. Preserve `SourceChangeResult`'s existing denial kinds; the durable table records why a later replay receives that result. For example, the branch fits directly inside the existing transaction:

```ts
if ((parent?.generation ?? 0) !== expectedParentGeneration) {
  if ((parent?.generation ?? 0) > expectedParentGeneration) {
    await trx.insertInto("source_change_rejections").values({
      id: operationId,
      operation_payload: payload,
      original_message_at_exact: originalMessageAtExact,
      reason: "head_conflict",
      created_at: observedAt,
    }).execute();
  }
  return { kind: "head_conflict" };
}
```

The same direct insert applies at the existing part, deleted-parent and time-conflict branches. If a failure occurs after the insert but before the transaction commits, the receipt rolls back with the transaction and the control barrier remains pending. Do not write a rejection from `applyFencedSourceChange` after its `await`: that caller no longer owns the atomic source-head observation. Do not infer finality merely from a `head_conflict` enum, because the future-generation case has the same enum.

Tenant009 down refuses a nonempty rejection table before dropping it. This preserves operation-ID replay history; there is no backfill from old denials, because old denials have no durable proof. An existing committed intent remains authoritative and is never copied into the rejection table. Append the exact `009-source-change-rejections` migration name to the manifest in `packages/control/src/tenants.ts`, and change `TENANT_SCHEMA_VERSION` from 8 to 9. `confirmTenantReady` must refuse a physically downgraded eight-version tenant and activate it only after normal `migrateTenant` applies tenant009. Merely editing `kysely_migration` rows is not a readiness test.

## 2. Control migration and terminal state

Control011 rebuilds `source_cache_barriers` to admit `state IN ('pending', 'settled', 'rejected')`. Preserve every existing column, primary key, owner-tenant `ON DELETE CASCADE` foreign key, exact-time CHECK added by control009, and the partial unique index `source_cache_barriers_one_pending_chat` on `(owner_tenant_id, chat_key) WHERE state = 'pending'`. Copy all existing rows exactly. The state/timestamp CHECK becomes `pending` with `settled_at IS NULL`, or `settled`/`rejected` with `settled_at IS NOT NULL`. The existing `settled_at` is the time the control barrier reached a terminal state; reusing it avoids a second nullable timestamp column and preserves current settled rows. It does not assert successful source processing when state is `rejected`.

Use a transactional create/copy/drop/rename rebuild with explicit column lists. Verify actual `PRAGMA foreign_key_check`, table/index definitions, existing pending uniqueness and row values after upgrade. An injected migration failure during copy/rebuild must restore the prior table, rows, constraints and index atomically; a version-row-only assertion is insufficient. Down first refuses any rejected row, then rebuilds the original two-state table with the same FK, exact-time CHECK and partial unique pending index, preserving pending/settled rows. It must not silently turn a rejected barrier into `settled` or erase its record. Control schema typing adds `rejected` to the private state union only; all cache gates continue to deny `pending` and inspect the existing access revision, assignment and authorization state.

## 3. Two-database reconciliation

`prepareSourceCacheBarrier` retains its tenant identity and ready/database-name checks, pending-chat exclusion, group revision bump and cache purge. Its legacy-operation guard checks **both** tenant receipt tables when a control barrier is absent; an already decided tenant operation must not acquire a new barrier. Existing exact control barrier replay still compares the **proposed** chat key, payload and exact original time inside its control transaction. A matching row gives its current private `prepared`, `settled` or `rejected` result **to a local variable**. Before `prepareSourceCacheBarrier` returns a `settled` or `rejected` result, and only after that transaction has completed and released its control connection, it calls existing `settleSourceCacheBarrier(control, tenant, change.tenantId, change.operationId)` and returns the receipt-backed result. A changed proposed chat, payload or exact time returns `operation_conflict` before settlement. This ordering keeps the exported `prepareSourceCacheBarrier` result trustworthy without a marker type, nested control transaction, blocked queue, or a bypass through the current `applyFencedSourceChange` early return. Terminal rows are immutable; if control routing or the row changes between the two transactions, settlement's own identity, ready/database and exact receipt/barrier checks fail closed.

`settleSourceCacheBarrier(control, tenant, tenantId, operationId)` reads the exact committed intent and rejection receipt from the identified tenant DB. No receipt means `receipt_missing`; both receipts, mismatched payload/exact time, wrong tenant/ready database or absent barrier fail closed. Inside the control transaction it rechecks ready tenant/database mapping and compares the receipt's payload and exact time with the barrier. It CAS-updates only `pending` to `settled` for a committed intent or to `rejected` for a rejection receipt, stamping `settled_at`. Replaying the same terminal state is idempotent **only** when the exact corresponding tenant receipt is the sole outcome. A `settled` row backed by rejection, a `rejected` row backed by committed intent, both/no receipt, or malformed prior state is `operation_conflict` or `receipt_missing`, never success. Do not use the transient `SourceChangeResult` to select a control terminal state.

`applyFencedSourceChange` still prepares first. A terminal result returned by preparation has already passed the exact proposed-barrier comparison and tenant-receipt reconciliation, so the existing non-`prepared` early return remains safe. If preparation returns `prepared`, call the real `TenantWriter.commitSourceChange` with its stable owned input, then reconcile through settlement after any returned source result. Return `settled` or `rejected` only when reconciliation proves one. A missing receipt after a denied write returns the existing `{ kind: "pending", source }`, and exceptions/ambiguous outcomes leave the barrier pending. No client receives an upload capability or ACK from this private result.

```ts
if (prepared.kind !== "prepared") return prepared;
const source = await writer.commitSourceChange(stable);
const terminal = await settleSourceCacheBarrier(
  control, tenant, stable.tenantId, stable.operationId,
);
return terminal.kind === "receipt_missing"
  ? { kind: "pending", source }
  : terminal;
```

This sketch shows the existing call order; retain the current explicit error/`BarrierResult` branches where needed. Do not turn an unavailable tenant or operation conflict into `pending` success. After tenant commit or rejection but before control settlement, shared cache reads remain denied. A crash at that cut reopens the same tenant/control DBs and reconciles by exact durable receipt. If the tenant transaction did not commit, it has no receipt and the barrier remains pending. A terminal rejected barrier releases only that cache gate; new suggestions still require the ordinary current authorization and source-derived conditions. No independent read of a rejection is an ACK, no fabricated work receipt is inserted, and no source upload is accepted by this slice.

The terminal replay branch inside `prepareSourceCacheBarrier` fits the current transaction loop without a new marker or helper:

```ts
const result = await control.transaction().execute(async (trx) => {
  // Existing owner readiness/database check and barrier read run here.
  if (existing !== undefined) {
    if (existing.chat_key !== change.chatKey ||
        existing.operation_payload !== change.payload ||
        existing.original_message_at_exact !== change.originalMessageAtExact) {
      return { kind: "operation_conflict" };
    }
    return { kind: existing.state === "pending" ? "prepared" : existing.state };
  }
  // Existing new-barrier insertion, revision bump and purge run here.
});
if (result.kind === "settled" || result.kind === "rejected") {
  return settleSourceCacheBarrier(control, tenant, change.tenantId, change.operationId);
}
return result;
```

The transaction's terminal result is provisional, never returned by `prepareSourceCacheBarrier` as proof without settlement. Preserve the current bounded `SQLITE_BUSY` retry around the control transaction. Settlement runs only after that transaction resolves; it performs its own bounded retry. If the enclosing prepare retry catches a later `SQLITE_BUSY`, re-reading the same exact barrier is safe and grants no new authority.

## 4. Focused acceptance and gates

First write a causal baseline test through the **real** `applyFencedSourceChange` path: prepare an assigned-chat barrier, make a decisive CAS fail, and show the current implementation returns pending with a purged suggestion and denied reads because no tenant receipt exists. Run it before implementation and record the expected failure against the approved terminal-rejection result. Then use real disposable tenant/control databases and the actual `TenantWriter`, `prepareSourceCacheBarrier`, `applyFencedSourceChange`, `settleSourceCacheBarrier`, `reserveSuggestion` and `readSuggestion` paths. Avoid tests that merely mirror a helper or fabricate a terminal receipt without a real CAS, except deliberate contradictory-receipt integrity cases.

1. Prove **actual parent generation greater than expected**, equal-generation part mismatch, immutable-time conflict at millisecond and nanosecond precision, and deleted-parent denial each persist one exact rejection. Same operation/body replays the saved denial after reopen and after a later fence advance; changed payload or `NULL`/nine-digit exact time conflicts without mutation. Assert original source refs, part/parent heads, memory activity/invalidations and replyability state are unchanged by each rejection. Inject a failure after receipt insertion but before transaction commit and verify rollback leaves no rejection receipt or source mutation.
2. Prove future-generation conflict writes no receipt and stays pending. At the tenant storage boundary, a later generation advance can make that same exact CAS valid; the current one-pending-barrier-per-chat rule has no reviewed way to perform that intervening advance through the full barrier path, so do not claim integrated recovery here. Stale fence and interrupted/ambiguous writes create no rejection; any previously prepared barrier stays pending. Wrong-tenant calls also create no rejection and cannot turn an existing pending barrier terminal.
3. Prove PREPARE's access-revision bump and affected-suggestion purge remain committed, and read/reserve/publish deny while pending. With a real rejection receipt, settle closes the barrier as `rejected`, frees that chat for a fresh operation, and preserves unrelated chats/groups. Old suggestions cannot reappear after rejection because the initial access-revision bump and purge remain durable. A committed intent still settles as `settled` with its existing replay behavior. Exercise **both** direct `prepareSourceCacheBarrier` and `applyFencedSourceChange` terminal replay against no receipt, both receipts, wrong-kind receipt for barrier state, mismatched payload, and strict `NULL` versus nine-digit exact-time mismatch; none may return terminal success.
4. Close both DB handles after a tenant receipt but before control settlement; reopen and reconcile exact original payload/time once. Repeat with a crash before tenant receipt and verify fail-closed pending. Wrong tenant, wrong database name, mismatched payload/exact time and contradictory receipts cannot settle.
5. Migrate populated control010 and tenant008 fixtures forward without changing rows, FK behavior, exact-time constraints or the pending unique index. Inject a failed control table rebuild and prove atomic restoration of the old rows, CHECKs, FK, index and migration state. Refuse a destructive down with any rejection history. Verify physical schema and `PRAGMA foreign_key_check`, not just migration-version rows. In `tests/control/provisioning-runner.test.ts`, update latest manifest/version expectations to nine and genuinely migrate down from tenant009 to eight, prove `schema_not_ready` without activation, then run normal `migrateTenant` and prove activation at version9.

Run focused Bun suites, `bun run lint`, `bun run typecheck`, `bun test tests/lint`, and existing migration/invalidation regression tests. The separate strict libSQL concurrent-handle failure remains a C88 gate. These tests establish local storage and cache ordering only; they do not establish hosted Turso behavior, live source chronology, a worker reset, physical-device behavior or the first suggestion flow.

## Decision and remaining gate

The principal selected Option A and authorized this exact private implementation after the causal baseline. Future-generation, stale-fence and ambiguous/no-receipt outcomes stay pending without ACK or upload authority. A broader terminal abort/handoff rule for stale fences remains a later reviewed slice.


## Execution and evidence — 2026-10-02 17:55 +08

Before application changes, the barrier copilot ran:

```sh
bun test tests/suggest/source-invalidation.test.ts -t 'permanent stale parent CAS is durably rejected after cache invalidation'
```

The real writer/barrier case failed at expected `{kind: "rejected"}` versus actual `{kind: "pending", source: {kind: "head_conflict"}}`. Prior assertions proved source state unchanged, no committed intent, the actual pending barrier, the assigned groups' revision bump and purged suggestion. That causal failure now passes through the real writer and receipt settlement.

Root implemented the two forward migrations, private schema types, exact version-nine readiness manifest, dual-outcome replay checks, monotone rejection branches and existing barrier callers. A failed-copy migration test initially found a staging table left behind: the installed libSQL dialect uses Kysely's nontransactional migration path. Explicit transactions now encompass both control rebuild directions and the tenant rejection-history down check/drop. Failed copy and failed index creation after drop/rename restore the prior table, rows, CHECKs, FK, pending index and migration history; corrected retries pass. The migrator writes its journal after the inner DDL transaction returns, so combined DDL-and-journal atomicity is not claimed.

- Root's five-file focused run passes **66 tests with 518 assertions**, covering the actual source writer, barrier/restart integrity, both new and historical precision migrations, and physical tenant8 refusal/normal9 activation. Receipt insertion rollback leaves no decision; rejection changes no heads, refs, memory or replyability state. PREPARE's revision bump and cache purge stay durable; unrelated suggestions remain intact. Future-generation/stale-fence/no-receipt cases stay pending.
- The final canonical run has **418 passes and one unchanged strict libSQL contention failure**, with 4,046 assertions across 60 files. An earlier run found three old latest-schema expectations; the finite fixture updates preserve their original row/FK/down checks. The strict independent-handle test is unchanged. No repeat was used to claim repaired contention.
- Lint, root/mobile typecheck, formatting/diff, contracts/backend builds, six canonical lint tests/192 assertions and the built-backend smoke (one test/five assertions) pass. Senior reviewed the actual implementation and found no blocking mismatch.
- This backend slice changes no native behavior. Separately, the normal signed iOS 26.5 app was rebuilt, installed and launched as PID54865 after the Plan030 harness. Read-only aggregate metadata shows native schema10 and zero logins, observation windows or preparation rows in all three network databases. Mac lock still prevents visual restoration and Prepare/Cancel/Next proof; those Plan030 gates remain open. The disposable HTTP fixture was stopped and removed; ignored harness sources are retained.

No provider, source account, Turso, Fly, Android or physical-device action occurred. The shared allowance is unchanged. Source admission/currentness, canonical claims, WSS/context, funding/required work, model jobs, terminal receipts, common suggestion, Send and real clean-worker replacement remain separate gates; a rejected cache barrier conveys none of those authorities.
