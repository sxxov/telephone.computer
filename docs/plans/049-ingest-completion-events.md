# Ingest completion events

Status: **Principal selected; implementation in progress**. 2026-10-06, Asia/Kuala_Lumpur. Continues [Plan048](048-whatsapp-live-refresh-and-quotes.md). The owner rejects polling and authorizes inline APIs consistent with the implementation plan, with engineering review for a changed API. Principal selects this plan and Plan050 under C72/C77; no further generic approval loop is required. Current named skills and genuine production/GoStore paths are approved references.

## Confirmed source facts and proof boundary

- `messenger/src/data/ingest.ts` performs at most ten saved-terminal reads separated by1500ms. A pending result then returns `received`; its finally block closes the upload socket and aborts the source context responder. This can happen before the existing30s upload/lease authority expires.
- The authorized real synthetic run completed four model calls in14.721s and committed two memories/calendar entries, but only one classification and no common suggestions or ALL terminal. A generic worker exception does not identify the failing operation or an upstream bug.
- The corrected offline replay uses the production path and fake responses delayed by4882/2218/5987/1634ms. It likewise returns `received`, commits two memories/calendar entries and one classification, and has no suggestions/terminal while the next classification is still pending. No real provider call occurs. An initial invalid fake fixture threw from missing telemetry; it is excluded from product evidence and its report is preserved privately.
- A before/after replay with identical fake timing and unchanged authority/deadlines must establish whether the event change resolves this interruption. Do not spend on another model run merely to diagnose it.

## Selected references and unresolved choices

Use current `api-contracts`, `ingest-processing`, `history-imports` and `acceptance-evidence` skills, the existing upload WSS, `processObservedWork`, authoritative `LookupIngestTerminal`/native terminal recording and the canonical `tests/integration/observed-work-path.test.ts` fixture. No library patch, timer extension, TLS exception, new server process, fabricated receipt or funded automatic redispatch is proposed.

Senior review precedes principal selection. Preferred API: a content-free `terminal_ready` hint on the already owned upload socket, emitted after the actual final durable accepted terminal. It triggers an authoritative saved-terminal read; it cannot clear a local replay obligation by itself. Increasing the polling count is outside the owner's direction.

## Implementation steps and resolved files

1. **`packages/contracts/src/ingest.ts`**: extend strict `IngestServerFrame` with exact batch/body correlation. Existing socket grant supplies connection/group/resource/fence identity; no private text or receipt is sent.

   ```ts
   .or({
     "+": "reject",
     kind: "'terminal_ready'",
     batchId: OpaqueId,
     bodySha256: HexSha256,
   })
   ```

2. **`packages/ingest/src/observed-work.ts`**: return `Promise<AcceptedPaidChatTerminal | null>` from `processObservedWork`. Return the actual `committed` result of the existing validated finalization RPC. Every unfinished/rejected/expired path returns null. No change to extraction/classification/suggestion fencing or funding semantics.

   ```ts
   if (result === null || !current()) return null;
   if (result.kind === "committed") return result;
   ```

3. **`packages/ingest/src/server.ts`**: pass the owning upload socket into `startOriginals`. Its `admission` is cleared before received publication, so add one socket-owned `received` identity containing claim ID, canonical declaration key and `hintSent`; record it only after scratch/control received acceptance. Existing immutable socket grant supplies the rest of the identity. Capture the record and clear it on accepted new declaration, close/release and shutdown. After the returned terminal, check the exact socket remains owned/open/live, its grant/received identity match the admitted manifest, the actual terminal matches available batch/body/window binding, and its original lease is current. Mark `hintSent` before sending, so replay cannot enqueue a second hint. Send only the hint with that manifest's batch/body digest. A lost or expired socket cannot receive it; durable saved-terminal recovery remains available. Preserve tracked task shutdown, source task deduplication, context authorization and existing deadlines.

4. **`messenger/src/data/ingest.ts`**: keep the listener installed before body send and use the current capacity-one frame queue for an early hint. Reject a hint before matching received and in every earlier phase. After scratch receipt and native upload-result recording, perform one exact saved-terminal lookup. If pending, await the matching hint under the remaining minimum of socket/lease/reservation deadlines; after the hint, perform one authoritative lookup/native ACK. Remove the ten-check loop and1500ms sleep. Wrong batch/digest, repeated protocol frames or obsolete scope never authorize an ACK. A closed socket/deadline after a saved scratch receipt returns `received`; cancellation/stale scope still rejects. Distinguish ordinary transport loss from protocol, lookup and native-persistence errors; never broadly swallow the latter. Hint-only/pending/error cannot ACK. A socket closing during a valid saved-terminal read/ACK does not invalidate historical receipt recovery. Clear the owned wait timer/listeners and settle its pending waiter once; drain context/worker tasks in finally. Do not close the responder solely because a fixed number of reads was exhausted.

   ```ts
   const deadline = Math.min(socketDeadline, recovery.leaseDeadline,
     recovery.reservationDeadline);
   const hint = await next(); // Single event wait, bounded by deadline.
   if (hint.kind !== "terminal_ready" || hint.batchId !== native.batchId ||
       hint.bodySha256 !== native.bodySha256) {
     throw new Error("Upload completion mismatch");
   }
   // Exact saved-terminal lookup and unchanged native terminal recording follow.
   ```

5. **`tests/contracts/ingest.test.ts`, `tests/ingest/observed-work.test.ts` and `tests/integration/observed-work-path.test.ts`**: add strict hint validation and actual return/publication tests. Exercise completion after the former wait cutoff, early hint, no hint/recovery, duplicate/foreign hints, lost terminal ACK, cancellation/revocation and shutdown. Assert bounded terminal reads and unchanged persisted replay/authority. Root implements production changes; Luna agents may own focused test edits after selection.

6. Freeze the genuine pre-Plan050 two-member producer body/batch and failed timing evidence. Re-run that same body with the event fix before the new count can affect membership, keeping fake delays and production authority unchanged. Then required lint/root+mobile types/lint fixtures and affected tests/builds. Renewed paid/app validation follows only after local correctness and the separately pending trusted local HTTPS resources. Keep real app AI and Fly reset proof separate from offline worker evidence.

## Remaining throughput gate

Native `ReadPaidChatUpload` currently selects eligible members until the byte ceiling within a window bounded at100. The real retained account has13 observations; sequential model work may exceed30s. Senior source review confirms there is no existing caller parameter for a smaller count. Existing subset cursors/pending state support a smaller new batch without changing public API; [Plan050](050-bounded-observed-upload-batches.md) asks principal to select that operational change while preserving exact prior batch replay. A smaller operational chunk is not a membership cap, proof of full history, or permission to discard deferred/pending observations.

## Causal event replay — 2026-10-06

Before changing native new-batch sizing, preserve the real failed synthetic producer DB/body with two observations (body1396bytes, SHA256 `e6d2f8112467dbdbc9ecf952282c4f324bb29e65b7af5639e7abc2a744ede125`). A SQLite backup is prepared under a fresh synthetic server scope without changing the old batch/transport or original DB. The production pre-Plan050 reader yields byte-identical body/digest/count; the ignored test asserts all three before accepting its outcome.

The event implementation then passes **1 test/13 assertions** with the same4882/2218/5987/1634ms fake delays and unchanged production30s socket/lease authority: six fake provider completions, two extraction/classification receipts, two common suggestions, one two-member ALL terminal and actual native terminal recording. Exactly two authoritative terminal reads occur. The final two fake suggestion calls have zero added delay; this is a causal regression for the earlier client cutoff, not a real-model latency guarantee. Overall upload elapsed25.089s includes Go fixture setup. A genuine producer SQLite snapshot immediately before native ACK and its actual accepted terminal are retained privately for Plan050 legacy replay. The failed baseline remains untouched. No paid call or retained app/account change occurs.

## Current static and native checks

Required lint/root-mobile types, contracts/backend/ingest builds and affected native Go tests pass with Plan051 continuation integrated. Focused phase/lost-event/duplicate/foreign/early-event cases pass; the socket-close ACK assertion initially exposed omitted harness call logging, while actual native persistence already passed. The test journal now records that actual native method invocation. The canonical synthetic suite is in progress; no paid rerun or paired-Simulator AI acceptance is claimed.

## Final local validation — 2026-10-06

Implementation and selected local scope pass the final canonical779/9371/96 and required lint/root-mobile types/lint6/192/format/diff/build/smoke gates. Affected normal Go and simulator framework gates pass; signed arm64 iOS26.5 normal-origin app is updated in place with exact old-obligation/outbox/lineage hashes preserved. See the [current handoff](007-current-test-handoff.md#current-event-and-ai-checkpoint--2026-10-06) for authoritative provenance, historical fixture corrections, the universal simulator framework slice and debug-symbol-only canonical test flag.

Real synthetic singleton ALL/native ACK/memory/calendar/replyability/common-cache structural proof passes, but the real reply's useful factual-confirmation quality remains under Plan053 review. Actual paid iOS remount/Show/Use/edit/Send remains dependent on the pending trusted endpoint resource. No complete live app AI or physical/production proof is claimed.
