# Bound new observed upload batches

Status: **Principal selects exactly one; implementation follows the Plan049 causal replay**. 2026-10-06, Asia/Kuala_Lumpur. Continues [Plan049](049-ingest-completion-events.md). Principal approval under C72/C77 includes the current skill/production/GoStore references and a narrow test-only legacy seed derived from the real pre-change producer. Plan046 retained up to100 eligible observations until the byte ceiling; this changes new-batch sizing, with no new public API or change to frozen prior batches.

## Concrete choice

Prefer one eligible observation per newly constructed batch for the current sequential extraction/classification/suggestion pipeline. Keep the existing100-observation window/protocol upper bound,1MiB byte ceiling,30s socket/lease authority and bounded provider attempts. One member can still expire; do not promise a deadline success. This reduces maximum sequential work per new batch and makes progress/recovery observable. It is neither a membership cap nor an available-history cap.

Alternative: keep the present up-to100 new-batch selection; this avoids a sizing change but cannot support13 sequential real-model members reliably inside30s. Two new members would reduce overhead but still involve up to six sequential model calls. Principal selects the operational count before application/native changes.

## Steps and file fit

1. **`messenger/modules/connector-runtime/go/localmatrix/paid_chat_upload.go`**: add one internal new-batch count ceiling. Apply it only when `hasPrior` is false, after current eligibility and subset cursor checks. Count eligible selected rows, preserving deferred accounting and byte-bound behavior. Every later eligible row increments `Pending`; `SubsetThrough` remains the actual selected row. No preparation/window/cursor rewrite.

   ```go
   if saturated || (hasPrior && member.Sequence > priorThrough) ||
       (!hasPrior && len(selected) >= maxNewPaidUploadObservations) {
       result.Pending++
       continue
   }
   ```

2. Existing `hasPrior` replay remains governed by its exact saved through/count/body/digest/member identities, regardless of new operational count. Keep encoderVersion1, batch transport identity and source-change rejection. An old two-or-more-member pending batch must reproduce byte-for-byte, or fail for its existing legitimate source mismatch; the new count must not mark it unreplayable.

3. **`messenger/modules/connector-runtime/go/localmatrix/paid_chat_upload_test.go`** and **`paid_chat_vertical_fixture_test.go`**: verify new same-day subsets across multiple batches, interleaved deferred evidence, no skipped or silently cleared producer obligations, and exact prior multi-member replay. The latter fixture's existing read mode requires its requested member count. Senior reviewed a test-only legacy seed at the child native-read boundary, after the real exact transport exists: construct and insert a canonical frozen multi-member body/digest and ordered batch/member identities from the prepared window, then call the production reader and require exact replay. Confine that seed to explicit legacy multi-member server acceptance fixtures in **`tests/integration/observed-work-path.test.ts`**. Ordinary new-batch tests must exercise the operational count and pending continuation. Never weaken ALL terminal checks or add a production count parameter/flag to keep multi-member tests green.

4. **`messenger/src/features/chats/MessengerHome.tsx`** existing `subsetAfter/subsetThrough/pending/deferred` continuation remains the in-session consumer. It advances only after committed; recovery retains existing UI fields, while remount starts at0. Native preparation cursor means prepared coverage, not processed coverage, and prior batch identity includes session/reservation/lease. Test these facts across first ACK/next member, deferred rows, lost ACK, remount and authority expiry. Do not claim durable continuation after relaunch from the in-session branch alone, silently skip a prepared window, persist a JS cursor or transplant/re-envelope old batches. If the existing contracts cannot reconstruct the next required subset, record the narrow durable-continuation API gap for senior/principal review; it does not block these selected independent changes. Keep every old obligation and visible pending state.

5. Root implements after Plan049 causal evidence; focused Luna tests then source review, full affected Go tests and required lint/types/lint fixtures. Preserve the eight-context-call and64-native-batch-per-reservation bounds, with no new reservations/tickets to evade exhaustion and no claim of all13 observations in one reservation. Rebuild through standard gomobile/Pods/Release and install in place only when real app HTTPS endpoints are ready. Compare exact retained lineage/old-batch/member/window/outbox hashes and preserve a schema16 restoration artifact. No relink/uninstall/reset, Android run, model retry, publication or Fly work is included.

## Local implementation and continuation boundary

Root implements the unexported count1 only for new batches after eligibility/subset checks. Focused affected Go passes. Tests build13 eligible singleton envelopes across interleaved deferred rows with exact selected/pending/member accounting, and replay a34-member frozen legacy body under the original1MiB bound (35 rejected). This constructor test does not yet prove ACK-derived processed coverage.

Separately, a genuine pre-change producer SQLite snapshot from the successful Plan049 event run reopens under the new builder: exact saved two-member body, SHA and batch ID remain identical. Its actual retained authoritative terminal records, then repeats as duplicate. This uses the real prior batch, not the legacy seed or a fabricated terminal. Original failed baseline stays unchanged.

Senior audit confirms existing contracts cannot recover processed continuation after remount; preparation cursor is not completion and can also skip intermediate prepared windows. [Plan051](051-native-paid-upload-continuation.md) records the concrete native accepted-interval/read+guard proposal for principal selection. Keep this gap open; do not claim durable relaunch continuation from the current in-session UI.

## Receipt-derived continuation

[Plan051](051-native-paid-upload-continuation.md) is selected and implemented. Native preparation reads validated accepted member identities and contiguous intervals, protects newly eligible holes, and guards later-window traversal in one transaction. Required affected Go packages pass, including100 real singleton receipts across legitimate reservation scopes, preserved old replay, corrupted evidence, lost ACK/remount, exact prior-window replay and a real competing WAL writer. The64-batch reservation limit stays unchanged; the separate100-receipt validation budget supports the100-member window and fails unavailable beyond its lookahead. Full real app/AI proof remains open.

## Final local validation — 2026-10-06

Implementation and selected local scope pass the final canonical779/9371/96 and required lint/root-mobile types/lint6/192/format/diff/build/smoke gates. Affected normal Go and simulator framework gates pass; signed arm64 iOS26.5 normal-origin app is updated in place with exact old-obligation/outbox/lineage hashes preserved. See the [current handoff](007-current-test-handoff.md#current-event-and-ai-checkpoint--2026-10-06) for authoritative provenance, historical fixture corrections, the universal simulator framework slice and debug-symbol-only canonical test flag.

Real synthetic singleton ALL/native ACK/memory/calendar/replyability/common-cache structural proof passes, but the real reply's useful factual-confirmation quality remains under Plan053 review. Actual paid iOS remount/Show/Use/edit/Send remains dependent on the pending trusted endpoint resource. No complete live app AI or physical/production proof is claimed.
