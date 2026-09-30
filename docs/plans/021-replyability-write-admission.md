# Replyability write admission

Status: implemented and locally verified after senior/principal consensus on proposal A under C72/C77. Prepared 2026-10-01, Asia/Kuala_Lumpur. Apply reply-suggestions and the existing tenant write conventions.

## Concrete issue and recommendation

`packages/suggest/src/replyable.ts` currently locks the tenant writer by updating worker_fence to itself, but never compares the originating reservation generation or tenant identity. A late old-worker classifier can set the permanent positive latch while its source reference remains current. The only callers are local tests; no executor or public endpoint invokes this boundary yet.

Recommend A: require separate trusted `{ tenantId, workerFence }` admission metadata and compare it inside the existing transaction before source checks and UPSERT. Preserve the model-only ReplyabilityClassification contract. Alternative B is to defer this correction until executor wiring; that leaves the known unsafe private boundary. This correction is useful persistence work, not proof of a running source-to-suggestion flow.

## Resolved files and ordered implementation

1. Update `packages/suggest/src/replyable.ts` only at recordReplyability and its explicit ReplyabilityAdmission interface. Require a read-only admission argument separate from the model result. Validate tenantId with the established OpaqueId contract and reject fences that are not nonnegative safe integers with a content-free error. Capture both validated primitive values before the first await; never reread the caller object after transaction scheduling. Keep existing ArkType classification validation, and capture its three scalar fields at the same boundary so a later caller mutation cannot change the validated write. No optional/default admission or compatibility overload.

   ```ts
   export interface ReplyabilityAdmission {
     tenantId: string;
     workerFence: number;
   }

   export async function recordReplyability(
     db: wr<Kysely<TenantSchema>>,
     admission: r<ReplyabilityAdmission>,
     proposed: r<ReplyabilityClassification>,
   ): Promise<
     | "recorded"
     | "stale_fence"
     | "tenant_mismatch"
     | "stale_source"
     | "source_time_unknown"
   > {
     // Validate admission and the existing model classification first.
     // The write lock and admission decision use the same transaction:
     const fence = await trx.updateTable("worker_fence")
       .set({ generation: workerFence })
       .where("id", "=", 1)
       .where("generation", "=", workerFence)
       .executeTakeFirst();
     if (fence.numUpdatedRows !== 1n) return "stale_fence";
     const identity = await trx.selectFrom("tenant_identity")
       .select("tenant_id").where("id", "=", 1).executeTakeFirst();
     if (identity?.tenant_id !== tenantId) return "tenant_mismatch";
     // Existing current source/time checks and permanent-positive UPSERT follow.
   }
   ```

   The snippet shows the transaction body; trx remains the existing typed callback. No schema, classifier DTO, HTTP/native API, retry path, compatibility flag or alternate client is added. Trusted admission must come from a future authenticated reservation owner; neither a provider result nor raw client input may supply it as authority. This boundary checks current generation/tenant, not the full job/funding/source snapshot authorization needed by an executor.

2. Update `tests/suggest/replyable.test.ts`. Existing fixtures claim their tenant and pass the known worker fence while preserving source-time, migration, stale-source and permanent-positive assertions. Add a file-backed current-source test: fence 7 rejects expected 6 without a row; missing fence rejects; fence 7 with wrong or unclaimed tenant rejects without a row; correct admission records a negative latch; after advancing to fence 8, the late fence-7 positive classifier cannot change that latch or its classification metadata; correct fence 8 records positive and later current negative preserves it. Denied writes also leave an existing positive latch and classification metadata intact. Invalid admission throws before any mutation. Do not weaken the unrelated strict independent-handle libSQL race.

3. Run focused replyability/source-change tests, lint, root/mobile typechecks, six lint tests, contracts/backend builds, format/diff and the canonical suite. This backend correction does not add native exports or behavior; any needed app validation stays on iOS Simulator. No provider/source/cloud calls are required.

4. Update this plan, the Plan006 call example, current handoff and ledger with the private-boundary evidence and remaining executor/provenance gates. Commit the reviewed correction locally under C79. Continue a real first-suggestion prerequisite after review; do not count an unused executor/context wrapper as delivery.

## Gates preserved

- No production caller exists. A future trusted server executor captures tenant/fence from its authenticated admitted reservation before inference and carries that same generation through the callback; it must not refresh to the current generation to make an old result pass. Authenticated reservation ownership, bounded normalization/context, exact provider attempt identity/funding, source chronology/currentness, cache publication, durable receipts/ACK and scratch reset remain independent prerequisites.
- Local SQLite transaction evidence is distinct from the open strict libSQL failed-BEGIN race and live Turso proof.
- This does not clear permanent replyability on negative classifications, source deletion, replies, age or cache invalidation.

## Implementation and evidence

The private writer now requires explicit trusted admission, validates OpaqueId and safe nonnegative worker fence, snapshots admission and model scalar values before awaits, and rejects missing/stale worker or missing/wrong tenant inside the write transaction before touching classification state. Source/current-head/time checks and permanent-positive semantics are preserved. All existing callers are tests and now supply explicitly claimed tenant identities; the Plan006 example shows the required trusted reservation input.

Senior review found no additional defect. Focused file-backed replyability/source-change tests pass:8 tests/79 assertions. They preserve existing source-time, migration, pagination and latch cases, deny stale positive writes while the source head remains current, preserve absent/negative/positive rows and metadata on denial, reject missing/invalid admission, and prove mutations after invocation cannot change captured tenant/fence/model values.

Lint, root/mobile typechecks, six lint tests/192 assertions, contracts/backend builds, format and diff checks pass. Canonical suite:310 pass/1 unchanged strict libSQL failure,3102 assertions across50 files; local log `/private/tmp/telephone-plan021-root-tests.log`. No native exports/UI changed; the verified normal iOS26.5 app from Plan020 remains installed on Chats. No provider, source account, Turso or Fly call occurred, and the shared allowance is unchanged. This corrects a private write boundary; no production executor, endpoint or complete source-to-suggestion flow is claimed.
