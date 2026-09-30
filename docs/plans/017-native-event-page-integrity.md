# Native event page integrity

Reviewed 2026-10-01, Asia/Kuala_Lumpur. The senior research copilot and planning sibling agree on this narrow independent correction under C72/C77. This leaves the existing libSQL client, dependencies and strict contention test intact.

## Findings and scope

The local store retains a source revision, but `projectLocalEvent` drops it when emitting an edit. `SourceMessageRef` already permits optional `revisionId`. The forward TypeScript reader validates handles and ordinary-message account scope but does not check the native signed-int64 cursor bound, requested count, ascending order or exact continuation cursor. The recent reader already demonstrates the canonical decimal-string comparison convention.

Preserve existing source identity and reject malformed forward pages. This is not source chronology admission, a source-to-ingest producer, a durable device acknowledgment or executor implementation. Empty and `0` local revision sentinels remain omitted. Edit timestamps and qualified original-message timestamps retain their current behavior.

## Resolved files and implementation steps

1. In `messenger/modules/connector-runtime/go/mobile/runtime.go`, add the existing optional wire field to `sourceRef` and populate it only in the nonzero edit branch:

   ```go
   RevisionID string `json:"revisionId,omitempty"`
   // Existing projectLocalEvent edit branch:
   item.Source.RevisionID = row.RevisionID
   ```

   Keep the existing shared projection for forward/recent readers. Do not manufacture a revision for ordinary events or reply targets.

2. In `messenger/src/connectors/runtime.ts`, admit a forward request cursor as seed `0` or the existing positive signed-int64 `LocalRecentSequence`. Keep the current page limit validation. Require the returned count at most the requested limit and `next` to equal the final event sequence (or be absent on an empty page):

   ```ts
   if (after !== "0" && !LocalRecentSequence.allows(after)) {
     throw new Error("Invalid local connector cursor");
   }
   // Page envelope check, alongside connection/generation:
   page.events.length > limit || page.next !== page.events.at(-1)?.sequence;
   ```

   Iterate events once, validate every sequence with `LocalRecentSequence`, and require strict ascending decimal-string order from `after`, comparing length then lexicographic value. Gaps are valid. Preserve connection/generation checks for all events; validate network/account on message, edit and history-chat events, network on login/connection status, and handle on command status. Add no cursor conversion helper or compatibility flag.

3. In `messenger/modules/connector-runtime/go/mobile/runtime_test.go`, verify serialized edit revision and text, omission for both ordinary sentinels and reply references, and unchanged omission of qualified original time from edits. Exercise the shared recent-page encoding as well as direct projection.

4. Extend `tests/messenger/runtime-recent.test.ts` with the forward native mock in the same module mock. Cover seed/maximum int64 and scoped call arguments, gaps/large decimal cursors, malformed request rejection before delegation, overflow/decreasing/duplicate/before-cursor rows, over-request counts, incorrect/missing/empty-page continuation, every event scope variant and edit revision preservation. Keep existing recent-page tests intact. No second conflicting Bun module mock or new package is needed.

5. Run focused native/TypeScript checks, required lint/types and the canonical root suite. Keep the known libSQL strict race visible. Regenerate the existing combined Apple framework and build/install/launch the normal signed iOS Simulator app. Record local/source proof separately from linked-account and populated-page proof. Update plan006, the test handoff and ledger; commit reviewed local sprint work under C79.

## Decision and proof gates

- Senior/planning consensus preceded application edits; no new owner decision is required for this conventional existing-field correction.
- Stored nonzero source revisions are preserved, not newly qualified for chronology.
- Linked-account edits and populated native pages require the owner's future test accounts.
- Durable source cursors/ACK, edit/delete chronology, source-time normalization and live ingest/executor remain separate reviewed work.
- Plan014's strict local libSQL contention race remains open; plans015/016 stay withdrawn.
- No paid provider request, cloud provisioning, source message send, Android or physical-device validation is part of this slice.

## Implemented local checkpoint

The reviewed correction is implemented. Focused reader/contract checks pass24tests/193assertions; all13reader tests/101assertions and the offline Go localmatrix/mobile packages pass. The test review corrected misleading scope/order fixtures so they reach the intended checks with matching continuation cursors. Required lint, root/mobile types, six lint tests/192assertions, formatting/diff and contracts/backend builds pass. Canonical root verification reports300pass/1fail,2545assertions across50files; the unchanged strict libSQL no-memory contention test is the sole failure.

The combined Apple framework rebuilt without a dependency or generated-script patch. Its simulator binary SHA-256 is `7714c4a30540e5489d5da540d64006649414df60b31003e2c09549bc8ec6dbab`. The normal ad hoc signed Release app built, installed and launched on the existing iOS26.5Simulator. Accessibility and screenshot inspection show Chats and Connections ready with zero loaded accounts, and navigation back to Chats passes. The initial restricted Xcode call could not access Simulator services; the authorized normal Xcode environment succeeded. Build logs remain in `/private/tmp/telephone-plan017-bind.log` and `/private/tmp/telephone-plan017-ios.log`. No account rows, real source messages or native edit/page were inspected. Runtime proof remains an empty-source startup checkpoint; source chronology, live ingest and populated pagination are independent gates.
