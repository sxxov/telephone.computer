# Source-change owned input

Status: implemented and locally verified after senior/principal consensus under Plan006/C77 and causal baseline reproduction. Prepared 2026-10-01, Asia/Kuala_Lumpur. Apply memory-history and runtime-performance.

## Concrete issue and recommendation

`TenantWriter.commitSourceChange` queues a closure retaining the caller's object. Unlike commitMemory/commitNoMemory, it makes no owned snapshot before the queued microtask. `commitConditionalSourceChange` then normalizes its replay payload, awaits a prior receipt read and later rereads caller-owned discriminator, fence, generation and nested source fields. ArkType assertion validates the source but returns the same object. A synchronous mutation can change the queued operation; a mutation after normalization can make its receipt payload and actual write disagree.

Recommend A: capture the existing input before queueing, then use an entirely owned normalized snapshot throughout the direct transaction. Alternative B is deferral until an executor exists, leaving a known private integrity defect. This adds no schema, new authority, recovery status, endpoint or helper abstraction. It does not release receiptless cache barriers, fix the independent libSQL race or complete source-to-suggestion delivery.

## Resolved files and ordered implementation

1. In `packages/storage/src/tenant.ts`, follow the current commitMemory snapshot convention inside the existing commitSourceChange method. Copy the discriminator/scalar fields through the existing typed union and copy both source and source.chat before passing the captured object to the queue. Validation remains in the existing source-change normalizer before any database work.

   ```ts
   const owned: ConditionalSourceChange = {
     ...input,
     source: { ...input.source, chat: { ...input.source.chat } },
   };
   return this.#enqueue(() => commitConditionalSourceChange(this.#db, owned));
   ```

2. In `packages/storage/src/source-change.ts`, make normalizeConditionalSourceChange own the complete existing typed decision before any await. Preserve validation precedence by asserting SourceMessageRef first, then copy the input with that validated source and nested chat. Retain absent versus explicit-empty parts and optional revision/realm. Validate and generate keys/payload from those same owned fields. Return the owned kind/fence/generation along with the existing normalized values; the direct commit function destructures them before its first await and never reads proposed again. Keep current timestamp normalization, replay payload ordering, CAS outcomes, receipt fields, invalidation and time conflict rules.

   ```ts
   const validatedSource = SourceMessageRef.assert(proposed.source);
   const owned: ConditionalSourceChange = {
     ...proposed,
     source: { ...validatedSource, chat: { ...validatedSource.chat } },
   };
   // Existing validation, keys and payload use owned exclusively.
   // Return owned kind/fence/generation with the normalized scalars/source;
   // the transaction's qualified fence/CAS and discriminator use them too.
   ```

3. Extend `tests/storage/source-change.test.ts` with meaningful file-backed regressions at both actual entrypoints. Invoke the writer and immediately mutate scalar admission/discriminator/IDs plus nested source/chat before the queue microtask; the committed source/head/receipt must match the original input and exact original replay must be duplicate. Invoke the direct async function, hold its actual prior-receipt result at a test-only Kysely plugin barrier, mutate after normalization and assert its fence/CAS/source writes and receipt match the initial normalized input. Cover the reverse denial: an originally stale fence cannot become admitted by mutation to the current fence. Confirm the functions do not mutate caller objects. In `tests/suggest/source-invalidation.test.ts`, exercise the existing applyFencedSourceChange snapshot with caller mutation: settled control barrier and tenant receipt must agree on the original exact payload, with no foreign-scope write. Preserve receipt_missing and existing part/time/delete/strict concurrent-handle assertions. Lunas own these two test files; root owns application files.

4. Run the focused storage/source-change and source-cache integration tests, required lint/root-mobile typechecks/six lint tests, contracts/backend builds, format/diff and canonical suite. No native/UI code changes are planned; the installed normal iOS26.5 app remains the current native evidence. No provider/source/Turso/Fly call or dependency workaround is needed.

5. Review the changed functions/tests, update this plan, test handoff and ledger with exact results, then commit the reviewed local correction under C79. Continue the first-flow decision gates independently; don't describe this private-boundary fix as a runnable executor or live suggestion.

## Implementation and evidence

The existing writer now copies the complete union and nested source/chat before queueing. The normalizer preserves source validation precedence, owns the full decision, and derives its payload/keys from that snapshot. Direct transaction admission, CAS, source metadata, invalidation reason and receipt use only the normalized owned fields. No post-await caller reads remain. Senior reviewed the final functions/tests and found no blocker; exact payload array order, timestamp normalization, replay precedence and absent/empty part behavior are unchanged.

The test copilot first reproduced three failures against unchanged application code: queued/direct mutations changed the admitted fence and denied the original valid operation; changing an originally stale direct fence to current admitted a write. The corrected independent nested fixtures preserve all three causal failures in `/private/tmp/telephone-plan025-baseline.log`. After the fix, the source-change file passes8tests/51assertions. The barrier regression verifies the original settled control payload equals the tenant receipt despite caller mutation and exact replay remains settled; receipt_missing remains fenced. Combined affected storage/suggestion/kernel tests pass26/276.

Required lint, root/mobile typechecks, six lint tests/192assertions, format/diff and contracts/backend builds pass. A new test expectation initially used optional revisionId against a nullable SQL field; changing the expectation to `revisionId ?? null` matches existing storage without casting or application change. Canonical334pass/1unchanged strictlibSQLfailure,3243assertions/51files (`/private/tmp/telephone-plan025-root-tests.log`). The restricted built-backend smoke stopped during startup; the disposable local listener test passed under the established shell approval boundary:1test/5assertions (`/private/tmp/telephone-plan025-smoke.log`). No production listener, credentials or real mail were used.

No native/UI/API/dependency change or rebuild was needed; the normal signed iOS26.5 app from Plan023 remains the current native proof. No provider/source/Turso/Fly/Android/physical-device action occurred; model allowance is unchanged. Authenticated observation normalization, exact account obligations, stable source chronology, attempt/funding, terminal receipt/ACK and destructive reset remain separate gates. This fixes an existing private write boundary; it supplies no new executor or end-to-end suggestion claim.
