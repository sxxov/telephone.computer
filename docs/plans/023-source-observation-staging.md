# Source observation staging

Status: implemented and locally verified after senior/principal consensus on proposal A under C72/C77. Prepared 2026-10-01, Asia/Kuala_Lumpur. Apply api-contracts, ingest-processing, runtime-performance and acceptance-evidence.

## Concrete issue and chosen scope

The actual scratch decoder requires a text-only version1 body with supplied occurredAt and observedAt. Native edits/removals cannot be represented faithfully by that shape. Native account cursors also cover multiple chats, while the existing upload lease covers one chat. Correct the existing decoder/admission path before any native uploader uses it. This is a staging prerequisite, not an authenticated upload service or a source-current oracle.

Recommend A, selected by the principal: lossless shared version2 observations and honest provisional manifests in the existing scratch transaction. Alternative B deferred this correction until the larger authenticated ingress/normalizer/terminal milestone. No new owner preference or compatibility exception is required for A.

## Resolved files and ordered implementation

1. Update `packages/contracts/src/ingest.ts`. Add required opaque connectionGeneration to UploadBinding. Export strict ArkType UploadObservationBody and its inferred type. Use the existing canonical chat/source and signed-int64 LocalRecentSequence vocabulary. The envelope carries exactly one connection handle, canonical chat and account window; account identity comes from chat.accountId.

   ```ts
   export const UploadObservationBody = type({
     "+": "reject",
     version: "2",
     connectionId: OpaqueId,
     connectionGeneration: OpaqueId,
     chat: CanonicalChatRef,
     after: LocalRecentSequence.or("'0'"),
     through: LocalRecentSequence,
     observations: UploadObservation.array().atLeastLength(1).atMostLength(100),
   });
   // Each observation has sequence, eventId, source and observedAt: UTC instant | null.
   // message: senderId, text <= 32000, sourceTimestamp, originalMessageAt: instant | null,
   //          optional replyTo and mediaHandle.
   // edit: existing source/revision and optional text only.
   // delete_part: required present partId (including ""), no revision or body/time.
   // delete_message: no partId, revision or body/time.
   ```

   Build the discriminated source shapes from SourceMessageRef (including omission/required-field shape operations) without changing the native contract. Message source forbids revisionId; the actual native projection supplies revision only for edit, which requires it. Whole deletion forbids part/revision; part deletion requires present part and forbids revision. Preserve absent versus empty part. The optional edit text is what the native boundary actually exposes; no edit-media field is introduced. A mediaHandle remains an opaque device-local reference, not server attachment access. Defining delete_part does not establish a native producer for it.

   Missing legacy native observedAt or unqualified/absent originalMessageAt maps to explicit null at a future caller; no value is fabricated. UTC evidence strings permit 0–9 fractional digits and must describe a valid calendar/instant, rejecting impossible dates. Preserve the exact spelling; do not replace it with Date.toISOString milliseconds. Non-null originalMessageAt is WhatsApp-only and exactly equals sourceTimestamp. Keep IngestReceipt unchanged.

2. Update `packages/ingest/src/admission.ts`. Consume the shared envelope rather than the private v1 schema. Pass the full validated UploadBinding into decodeStagingBody. Continue copying supplied bytes before validation and returning independently owned bytes/manifests to the synchronous admission transaction. No module/global reusable raw buffer.

   ```ts
   export interface ProvisionalManifest {
     chunkIndex: number;
     partitionDay: string | null;
     dayBasis: "qualified_original" | "provisional_source_timestamp" | "unresolved";
     timezone: "UTC";
     firstIndex: number;
     observationCount: number;
     observedBytes: number;
   }
   export function decodeStagingBody(
     suppliedBytes: r<Uint8Array>, binding: r<UploadBinding>,
   ): DecodedStagingBody | null;
   ```

   Verify body connectionId/generation/chat exactly match binding; every source and reply target stays in the bound canonical chat. Compare canonical sequence strings losslessly by length/lexical comparison, never Number. Require after < each sequence <= through and strictly increasing sequences; duplicate event IDs and source-kind-part-revision identities fail. Kind participates in identity so one parent may have message, edit and deletion observations. Neither local sequence nor opaque revision spelling proves source chronology. through may exceed this chat's last observation; account gaps do not certify other chats, missing rows or complete coverage.

   Preserve 100 observations/1MiB exact UTF-8 body, 25 observations/256KiB per consecutive chunk and finite existing scratch capacity. Reject invalid/oversized values rather than truncate or drop them. Message qualified original time supplies qualified_original day; other message sourceTimestamp supplies only provisional_source_timestamp day. Edit/deletion day is null with unresolved basis. Split on day or basis as well as row/byte limits. observedAt is never a source-day substitute. Keep every manifest awaiting_normalization; neither time basis is trusted server provenance.

3. Add `packages/ingest/migrations/003-source-observations.sql` and update `packages/ingest/src/scratch.ts`. Keep historical001/002 unchanged. The forward script rebuilds only empty staged_batch_payloads and staged_batch_manifests: required connection_generation on payload; nullable partition_day and required day_basis with a consistency CHECK on manifest. Preserve admitted_batches, reservation and leases. Use one SQLite user_version: historical/unversioned is0; current schema is3. Unknown versions fail closed.

   ```ts
   db.exec("PRAGMA foreign_keys = ON"); // Effective connection scope before the transaction.
   db.transaction((): void => {
     // Read user_version. Permit only0 or3.
     // For0, run historical idempotent001/002 within this transaction.
     // Verify existing reservation tenant/fence/active state before any rebuild.
     // For0, count admitted_batches, payloads and manifests; reject any occupied table:
     // throw new Error("Legacy scratch staging requires worker replacement");
     // Empty0: apply003, preserving leases/reservation; set user_version=3.
     // Fresh reservation insert is inside this same transaction.
     // Current3: no legacy migration; preserve all staged rows/bytes.
   }).immediate();
   ```

   Rejected migrations roll back all schema/state changes and close the handle. Receipt-only and orphan partial states count as occupied. Wrong tenant/fence/terminal reservations fail before upgrade mutations. No in-place retained-raw migration, dummy generation/date basis, quarantine reader, SQL cleanup claim or alternate compatibility path. openScratchDatabase cannot terminalReset a handle it rejected. The future owner of the exact Machine/volume must destroy/replace that resource; no Fly manager exists here, so failed reopen never certifies capacity clean.

4. Update `packages/ingest/src/chat-leases.ts`. Pass binding to the decoder. Add connection generation to exact payload replay checks and writes; store/compare partitionDay/dayBasis in manifests. Retain existing reservation/lease checks, byte ownership, fixed conflict/reupload results, caps and the single immediate receipt/payload/manifest transaction. Exact raw bytes also bind after/through metadata. Missing payload/manifests still request replay. Existing terminalReset remains a local terminal/cascade test, not production resource destruction.

5. Update `tests/contracts/ingest.test.ts`, `tests/ingest/admission.test.ts` and `tests/ingest/chat-leases.test.ts`, and add `tests/ingest/scratch.test.ts` to the canonical package script. Root implements application code; Luna agents own nonoverlapping test files. Cover all observation kinds, missing-native-to-null representation, empty/absent parts, timestamps/nanoseconds/calendar validity, original-time qualification, identity/generation/chat/cursor scope, int64 boundaries/gaps, exact replay/conflict, basis/day/row/byte splits, rollback, lease/fence/capacity/reset. File-backed scratch fixtures independently inspect rejected databases and prove raw bytes, reservation, leases and version unchanged; empty legacy upgrade and occupied current reopen preserve intended state. Do not weaken the unrelated strict libSQL contention gate.

6. Validate shared contracts on Bun and actual Hermes in the existing iOS26.5 Simulator using an ignored synthetic entry with no source/cloud/provider call. Use finite valid/invalid cases and actual UploadBinding/UploadObservationBody schemas. Run required lint, root/mobile types, six lint tests, affected ingestion/contracts tests, builds, format/diff and canonical suite. Restore/build/install/inspect the normal messenger/index.ts app after harness proof and leave it on Chats. No native export/framework/dependency/Android change.

7. Have the senior review implementation against this plan. Update Plan006, the current handoff, this plan and ledger with actual counts/runtime evidence and precise gates; commit the reviewed local slice under C79 and continue the next useful prerequisite.

## Remaining gates

- There is no mobile uploader, authenticated WSS route, complete producer/source normalizer, funding claim, provider executor or derived batch receipt producer. Client event/source identity is matching evidence, not authority. Source-session/account normalization and server admission remain separate from shared group-memory grants.
- Scratch received or duplicate never acknowledges through or advances an account cursor. Durable account-wide disposition must aggregate every per-chat batch and cache barrier. Later deletion may suppress a previously staged raw body on reread; safe deleted/superseded retry disposition needs the separate durable obligation plan, not retained deleted raw by default.
- Fly worker/volume destruction/fresh replacement is deferred. This migration cannot repair an occupied legacy resource or make a dirty worker reusable.
- The strict local libSQL failed-BEGIN race, live Turso contention, real source accounts, Messenger Lite failure/native-cookie decision, production suggestions/delivery and physical/Android proofs remain open as recorded. No paid/provider/infra operation is needed for this slice.

## Execution evidence — 2026-10-01 06:43 +08

- The existing decoder/admission now consumes strict shared version2 observations and required connectionGeneration. Exact bytes retain native timestamps, nullable unknown times, source/event identity and account-window metadata. Native schema/producer/export code was unchanged. The schema forbids message revisions, requires edit revisions, and preserves absent versus empty part identity. ArkType merge's right-hand unknown-field policy initially allowed an extra deletion revision; explicit nested reject policies corrected it, with regression cases on Bun and Hermes.
- Scratch schema3 upgrades only fresh/empty historical version0 under one immediate transaction and effective foreign keys. File-backed tests reject occupied raw, receipt-only and orphan states without changing raw rows/version/reservation/leases; unknown versions and wrong owner/fence/terminal reservations fail closed. A forced DDL fault after one child drop proves migration rollback. Current occupied schema3 reopens with exact stored bytes/manifests and duplicate replay.
- Focused shared-contract/actual-decoder/admission/lease/migration suites pass38 tests/277 assertions. They include mixed kinds persisted with unresolved manifests, exact-byte conflict, generation conflict, int64/gapped windows, duplicate identities, exact32000/oversized text, multibyte/chunk bounds, rollback, terminal cascade and two-process lease contention. The isolated contender had an empty-stdout result during the copilot run; it passed both final root-focused and canonical runs without code/test changes to that existing case.
- Required lint, root/mobile typechecks, six lint tests/192 assertions, contracts/backend builds, format and diff checks pass. Final canonical330pass/1unchanged strict libSQL failure,3217 assertions across51 files. Local logs: `/private/tmp/telephone-plan023-focused.log`, `/private/tmp/telephone-plan023-root-tests.log`, `/private/tmp/telephone-plan023-format.log`.
- Signed iOS26.5 Release harness PID47640 used the actual shared ArkType schemas and actual Hermes runtime, visibly passing3 valid/20 invalid cases. The finite harness imports the normal App and remains ignored; it neither calls nor injects source events. Normal messenger/index.ts was rebuilt, installed and launched PID48213. Accessibility checks confirm harness absent, zero-account Chats, native Connections ready and back navigation. It is left on Chats. Logs: `/private/tmp/telephone-plan023-ios-harness.log` and `/private/tmp/telephone-plan023-ios-normal.log`.
- Senior implementation review found no concrete blocker. No provider, source account/send, Turso, Fly, Android or physical-device action occurred; the model allowance is unchanged. This is exact provisional staging, not trusted normalization, derived terminal receipt, cursor advancement, live upload or first-suggestion delivery.
