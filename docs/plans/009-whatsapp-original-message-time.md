# WhatsApp original message time — C85 continuation

Status: **private native slice implemented; offline, Hermes and normal iOS Simulator schema 6 checks pass**. Prepared and verified 2026-09-30, Asia/Kuala_Lumpur under C72/C77. The implementation pilot consulted the senior research buddy, then the planning sibling agreed this exact scope and first-known enrichment semantics. No owner decision remains. Read [plan 006](006-sprint-continuation-to-suggestions.md), [current decisions](../requirements/decisions.md) and the [C85 routing fixture](../research/2026-09-30T08-39-47.whatsapp-offline-event-fixture-seam.md).

## Scope and provenance

The approved offline fixture now proves a real pinned Mautrix WhatsApp ordinary callback reaches the independently constructed account/portal/message and preserves its raw timestamp. Add nullable qualified original-time metadata to that route, the protected local event store and the existing forward/recent page contract. This does not turn the bridge timestamp, receipt time, history timestamp, another network or an edit into original-send evidence.

No dependency patch, production deprecated accessor, new native method, source connection, server admission caller, UI feature or notification mechanism is part of this increment. Keep exactly the existing single test-only `DangerousInternals().DispatchEvent` call site in the approved fixture. Source sessions and decryption keys remain native.

## Resolved sequence and file structure

1. `messenger/modules/connector-runtime/go/localmatrix/source_evidence.go`: add the source-specific `sourceOriginalMessageAt(remote, network, meta)` qualifier beside the existing edit qualifier. Return an owned UTC `*time.Time` or nil. This distinct evidence rule is directly tested and is not a generic adapter or fallback.
2. `localmatrix/intent.go`: call it after the existing room/account/content checks; assign only `InboundMessage.OriginalMessageAt` before `SaveInbound`. Preserve `SourceTime` and current edit handling.
3. `localmatrix/upgrades/006-original-message-at.sql`: `ALTER TABLE local_event ADD COLUMN original_message_at TEXT;` through the existing embedded child migration API. Existing rows stay NULL. Keep migrations 001–005 immutable.
4. `localmatrix/store.go`: add the pointer to `InboundMessage` (inherited by `LocalMessage`), validate its supported scope, include the column in insertion/duplicate comparison and both event reads/scans. Enrich an exact old NULL only in the existing transaction, after every existing payload equality check succeeds; copy/format the proposed instant before SQL work.
5. `mobile/runtime.go`: add `OriginalMessageAt string` with `json:"originalMessageAt,omitempty"` to `pageEvent`. The shared `projectLocalEvent` sets it only for a stored ordinary WhatsApp `message` with known qualified time. Format it and `sourceTimestamp` identically with UTC RFC3339Nano. Forward/recent byte bounds and last-included cursor behavior remain enforced.
6. `packages/contracts/src/connector.ts`: add optional nonempty ISO original time only to the strict `message` variant. Add a schema narrowing that, when present, requires WhatsApp, UTC RFC3339 fractional precision and exact string equality with `sourceTimestamp`. Do not use `Date.parse` equality: it erases sub-millisecond differences. The existing inferred event/page types remain authoritative; no handwritten duplicate wire type.
7. `localmatrix/whatsapp_source_time_test.go`: retain its real connector/device/login/callback and single approved accessor call. Add a test-only delegating MatrixConnector/MatrixAPI that captures the actual remote context and delegates persistence. Assert qualified native time; use independent copied wrapper/raw/meta values for exact account/portal/message/source mismatch checks while the real client is alive. Early-guard nil-client fixtures never call `GetPortalKey`.
8. `localmatrix/source_evidence_test.go`, `store_test.go`, existing migration tests and `mobile/runtime_test.go`: cover guards, NULL legacy migration, first bind/preserve/equal/conflict, restart, malformed stored metadata, forward/recent projection and complete page bytes. Use existing fixture helpers where applicable; no real account or source send.
9. `tests/contracts/connector.test.ts` and `tests/messenger/runtime-recent.test.ts`: accept absent/known ordinary WhatsApp values; reject empty/null, other networks, changed events, offsets and equal millisecond values with different fractional strings. The current JS wrappers consume the same inferred contract and need no behavior change.
10. Run focused offline Go/Bun checks and required root checks, regenerate the combined iOS framework with the existing iOS bind command, then build/install/launch the signed Release iOS 26.5 Simulator app. Inspect only local schema metadata for version 6. Update [handoff](007-current-test-handoff.md) and ledger with exact scope/results; local Git commit is authorized, external publication is not.

Paths abbreviated as `localmatrix/` or `mobile/` above are relative to `messenger/modules/connector-runtime/go/`. No Android Simulator or physical-device validation is performed.

## Qualifier rules and code fit

Reject nil/wrong concrete type, nil wrapper or nil `MsgEvent` before calling methods. Require ordinary `RemoteEventMessageUpsert`, raw `SourceWebMsg == nil`, empty `UnavailableRequestID`, empty raw and wrapped `Info.Edit`, `IsEdit == false`, and no unsupported newsletter metadata. Pinned newsletters carry `EditTS` and `OriginalTS` independently of parsed event type; they are unqualified in this first slice, including a nonzero newsletter edit timestamp.

Compare raw versus wrapped ID and timestamp, plus all pinned `MessageSource` scalar fields: Chat, Sender, IsFromMe, IsGroup, AddressingMode, SenderAlt, RecipientAlt, BroadcastListOwner and `slices.Equal(BroadcastRecipients)`. The source struct contains a slice, so it cannot be compared with `==`. Require nonzero time, wrapped ID equal to `meta.ID`, wrapped timestamp equal to `meta.Timestamp`, and the actual `remote.GetPortalKey()` equal to `meta.Room`. Do not compare raw Chat directly with portal ID: PN/LID and broadcast normalization are source-specific. Existing Intent checks bind room ID and receiver to the linked account.

```go
// Exact guards and comparisons precede these final checks.
if remote.GetID() != meta.ID || remote.GetPortalKey() != meta.Room ||
    !raw.Info.Timestamp.Equal(meta.Timestamp) {
    return nil
}
original := raw.Info.Timestamp.UTC()
return &original
```

Unsupported or mismatched evidence leaves the new metadata unknown; it does not reject otherwise supported message display or substitute another clock. This qualifier establishes local connector evidence for the tested shape; authentic network chronology still needs account tests.

## Store replay and migration

Store admission requires a nonzero original time equal to `SourceTime`, `Network == "whatsapp"`, and an ordinary revision (`""` or `"0"`) with no edit evidence. Unknown remains nil. First-party callers supply evidence; this private store is not a public arbitrary timestamp API.

Run ALL existing exact duplicate checks first: identity, sender, source time, body, reply target/part, media and edit evidence. Then apply:

| Stored | Proposed | Result |
| --- | --- | --- |
| NULL | nil | Preserve unknown |
| NULL | qualified known | Guarded NULL→known update in the same transaction |
| known | nil | Preserve known |
| known | same instant | Idempotent |
| known | different instant | Reject and roll back |

```sql
UPDATE local_event SET original_message_at = ?
WHERE event_id = ? AND original_message_at IS NULL;
```

Check the affected row count. Never change event ID, sequence, `source_time`, `observed_at`, body or revision merely to enrich this metadata. Malformed persisted temporal data fails explicitly during read rather than becoming a default time. Migration/reopen tests preserve existing identities, content and NULL values; no history backfill is inferred from a preexisting bridge timestamp.

## Verification and remaining gates

- Real offline callback qualifies; every edit/history/unavailable/newsletter marker and raw/wrapped/meta scope/time mismatch stays unknown. Test actual portal/account normalization with the captured real event; don't build a fake wrapper whose unexported client is absent and then call `GetPortalKey`.
- Migration 5→6 preserves old rows; exact replay enriches NULL once, preserves known on missing input, rejects known conflict and leaves sequence/observed time unchanged. A changed body must not enrich metadata before rejecting replay.
- Forward and recent projections expose the same optional field only on ordinary WhatsApp messages. Exact page bytes still include the field and cursors remain at the last included event. Contract checks preserve fractions and reject cross-network/edit fields.
- Regenerated iOS framework, signed Release launch, local schema 6 metadata and the selected optional-schema Hermes check pass on the Simulator only. Account linking, source chronology, sending/history and physical storage remain unverified.

**Enrichment delivery gate:** a NULL→known update does not advance event sequence or cause `ReadEvents` to re-emit a row to a consumer already past it. An explicit reread exposes the latest metadata. Live ingestion must separately define rediscovery/enrichment delivery before depending on this value; this slice adds no outbox, sequence bump or notification workaround.

**Server admission gate:** preserve native RFC3339Nano fractions. The server's millisecond normalized source contract is separate; no live upsert/canonicalization caller is added here. Source revision/replay normalization, whole-history acceptance, ordered cache barriers and cross-account suggestion identity remain the existing gates in plan 006. No calendar generation or AI freshness claim follows from the optional native field.

## Selected Hermes validation harness

Senior review confirmed the existing generated Xcode bundle phase honors `ENTRY_FILE`; a separate temporary test bundle is conventional local validation. Use ignored `docs/scratch/native-original-time-hermes.jsx` inside the repository watch root, importing the real `LocalConnectorEvent`, Expo registration, React Native text/view and the normal `messenger/App`. The harness checks `globalThis.HermesInternal`, one valid nine-digit UTC WhatsApp value, absence, and rejection of unequal fractions, offsets, null, another network and a changed event. Render a visible pass/fail marker alongside the normal App, with no provider or source call.

```js
const known = { ...ordinary, originalMessageAt: ordinary.sourceTimestamp };
if (!globalThis.HermesInternal || !LocalConnectorEvent.allows(known)) {
  throw new Error("Hermes original-time fixture failed");
}
```

Build the separate signed Release Simulator bundle using the standard `ENTRY_FILE` override, install and inspect its marker, then clear the override and rebuild/install/launch the normal `messenger/index.ts` bundle. Keep the scratch artifact ignored; do not change Metro, generated scripts, native methods, dependencies or production UI for this check. If the entry cannot resolve through existing watch roots, retain the optional-branch Hermes gate instead of patching configuration. This is synthetic contract evidence, not linked-account or authentic source-time proof.

## Executed local checkpoint

- Full offline `go test ./... -count=1 -timeout=60s` passes both native packages using Go 1.27.1 and the temporary pinned module cache. Canonical Bun suite passes 246 tests/1765 assertions across 44 files; strict lint, root/mobile typecheck, six lint tests/192 assertions, formatting, diff checks and contracts/backend builds pass. Existing built backend smoke passes 1 test/5 assertions with local socket access. Senior review found no concrete blocking defect.
- Rebuilt the combined Apple framework with the existing `gomobile bind -target=ios,iossimulator` command. It contains `ios-arm64_x86_64-simulator` and `ios-arm64`, matching unchanged CocoaPods outputs. Early offline attempts lacked full transitive module metadata; gomobile swallowed the `go list` failure and created an empty temporary module. Hydrating the public pinned graph and allowing the normal temporary-module metadata resolution fixed the build without a source or generated-script patch. `go.sum` gains only 24 checksums for already selected transitive modules; `go.mod` is unchanged.
- Signed Release harness build installed/launched on iOS 26.5 Simulator `E3B3901E-53F6-4523-BD8F-3720FE30AD52`. Accessibility and screenshot showed **Hermes original time PASS: 2 valid / 5 invalid**. The nine-digit valid/absent values and five rejection cases executed on Hermes; no linked source account was involved.
- Rebuilt with normal `messenger/index.ts`, reinstalled and launched process 36298. Accessibility shows normal Chats, Connections ready, zero loaded accounts and no harness marker. The refreshed app container differs after reinstall; read-only schema queries in that current container return local version 6 and `original_message_at` present for WhatsApp, Instagram and Messenger. No account/message rows were inspected. The normal app remains installed.
- Scratch harness and framework outputs remain ignored. No paid provider request, Turso resource, Fly operation, source connection/send, Android Simulator or physical-device proof was added. Enrichment rediscovery, server precision normalization, authentic chronology and live calendar generation/freshness remain the gates above.
