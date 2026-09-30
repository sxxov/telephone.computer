# Observed WhatsApp account-local message removal

Status: implemented with offline and normal iOS Simulator evidence; remaining source/acceptance gates below stay open. Senior/principal consensus confirmed under C72/C77. Prepared 2026-10-01, Asia/Kuala_Lumpur. Follow mobile-connectors, acceptance-evidence and the existing native adapter conventions.

## Evidence and scope

Pinned WhatsApp `handleWADeleteForMe` constructs a public `simplevent.MessageRemove` with `OnlyForMe: true` and queues it through `UserLogin.QueueRemoteEvent`. BridgeV2 resolves known mapped parts and calls MatrixAPI.SendMessage with EventRedaction, the target mapped MessageMeta and the original remote event in context. The current local Intent rejects that event type, and native readers cannot expose the observed removal. RecentConversation already consumes `message_changed/delete`; this correction has an existing application consumer.

Implement only this known-target, whole-message, linked-account-local observation. An offline fixture queues the exact public event shape through the public Bridge route with PortalEventBuffer zero; source review establishes the pinned callback shape, while the fixture proves framework-to-local-adapter behavior. It does not simulate a raw WhatsApp callback or a linked source account. No new DangerousInternals/Portal.Internal accessor, dependency patch, command-prefix sentinel or production network substitute is included. C85 remains confined to its prior fixture.

Senior/principal review confirmed a narrower provenance boundary: the public queue routes by the supplied portal key and does not bind that key to the calling login. The fixture deliberately reproduces a fully consistent foreign-login event being accepted. Intent checks field/mapping consistency, not independent login authentication. The pinned private WhatsApp producer derives the receiver from its own login with SplitPortals enabled; this runtime has one owner-local bridge, no JS/raw-event injection endpoint and no alternate producer. That reviewed trusted callback is the authorized scope under C72/C77. Generic event injection, a different producer, changed SplitPortals behavior, multi-owner sharing or server AI admission requires separate boundary review. The mismatch tests establish inconsistent field/mapping rejection only.

The current pinned bridge ignores an unknown target before Intent and deletes its mapping even when local redaction persistence fails. A failed first removal transaction must create no false tombstone; a valid first part's committed parent tombstone survives failure of a later part, while the whole bridge operation reports failure. The route cannot establish durable source ACK/retry or complete current-source coverage. These remain explicit gates. A durably observed account-local removal blocks old original/edit replay from resurrecting that local message. The same transaction scrubs all exact-parent local_event text and attachment references; their metadata/sequence remain internally, and public readers exclude those removed message rows. This is logical local-body cleanup, not indefinite raw-history retention. Cached attachment files/rows, pending outbox ownership, physical WAL/media erasure, previously loaded UI snapshots and server invalidation remain separate acceptance gates. No paired public restore callback is established in the pinned connector; any future explicit restoration needs separate review.

## Resolved files and ordered implementation

1. Add `messenger/modules/connector-runtime/go/localmatrix/upgrades/007-message-removal.sql`. Create one shared local observation cursor, seeded from the existing local_event SQLite AUTOINCREMENT high-water mark (including gaps). Create a removal table with one immutable observation per exact account/portal/receiver/message parent and an index for bounded account-sequence readers. Do not put a deletion sentinel in source revision_id.

   ```sql
   CREATE TABLE local_observation_cursor (
       id INTEGER PRIMARY KEY CHECK (id = 1),
       last_sequence INTEGER NOT NULL CHECK (last_sequence >= 0)
   );
   INSERT INTO local_observation_cursor
       VALUES (1, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'local_event'), 0));
   CREATE TABLE local_message_removal (
       sequence INTEGER PRIMARY KEY,
       event_id TEXT NOT NULL UNIQUE,
       network TEXT NOT NULL,
       account_id TEXT NOT NULL,
       portal_id TEXT NOT NULL,
       receiver_id TEXT NOT NULL,
       message_id TEXT NOT NULL,
       observed_at TEXT NOT NULL,
       UNIQUE (network, account_id, portal_id, receiver_id, message_id)
   );
   CREATE INDEX local_message_removal_account_sequence
       ON local_message_removal(network, account_id, sequence);
   ```

2. In `go/localmatrix/store.go`, add explicit internal removal input and `LocalMessage.Removed` discriminator, plus typed `ErrMessageRemoved`. SaveInbound checks the exact parent removal inside its existing transaction before insert/allocation, returning that error if removed. Allocate explicit local_event.sequence through the shared cursor only for a genuinely new observation, with signed-int64 exhaustion rejecting new observations. Exact replay/conflict validation and qualified original-time enrichment keep the original event identity without cursor allocation, even at MaxInt64. One small allocator is justified by its two transaction callers (SaveInbound and SaveRemoval); it introduces no alternate implementation flag.

   SaveRemoval independently verifies the mapped local event ID and part against every supplied network/account/portal/receiver/message field within its transaction, including before an existing tombstone replay is accepted. It requires a known local observation, then returns the prior parent removal on replay without allocation, or allocates/inserts one deterministic event ID domain-separated from message/edit IDs and observedAt. Each mapped-part redaction yields that same parent observation. On first insert, clear text/media_handle for every exact-parent local_event part/revision in the same transaction. No text, invented original timestamp or source revision is stored for removal. Rollback leaves neither cursor advancement nor tombstone/body scrub from that failed transaction; a previously committed valid part is preserved.

   ```go
   // Inside the write transaction, before saving an inbound observation:
   err = txn.QueryRowContext(ctx, `SELECT sequence FROM local_message_removal
       WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?`,
       message.Network, message.AccountID, message.PortalID, message.ReceiverID, message.MessageID).Scan(&removedSequence)
   if err == nil {
       return "", ErrMessageRemoved
   }
   // Allocate for either successful write, rejecting exhaustion:
   err = txn.QueryRowContext(ctx, `UPDATE local_observation_cursor
       SET last_sequence=last_sequence+1
       WHERE id=1 AND last_sequence<9223372036854775807
       RETURNING last_sequence`).Scan(&sequence)
   ```

3. Extend existing ReadEvents/ReadRecentEvents in `store.go` using one SQL statement per page. Each forward CTE and the final LIMIT use n; each recent CTE and the final LIMIT use n+1 for lookahead, including message-only/removal-only and mixed cases. Exclude exact removed parents from the message branch with indexed NOT EXISTS against local_message_removal. The two account/cursor-scoped CTEs then UNION ALL and order/cap the combined observations in the same read snapshot. At most twice that bound reaches the final sort. Two independent reads are unsuitable because a later removal could advance the cursor past an intervening message. Extend the existing scanLocalEvents to parse the explicit discriminator; removal has observedAt and no source time/part/revision/text. Preserve ordinary and edit evidence parsing and forward/recent exclusive cursor semantics.

4. In `go/localmatrix/intent.go`, add a narrow EventRedaction branch. Require WhatsApp network; remote context of the exact public `*simplevent.MessageRemove` type with OnlyForMe; matching remote portal/target and mapped metadata; redaction content whose Redacts equals the mapped MXID; nonempty receiver bound to account and the deterministic room. The exact public remote type has a whole-message target and no target-part interface. Do not reject nonempty MessageMeta.PartID: Bridge deliberately sends one redaction per mapped part, and each must match its exact local event ID/part before persisting the one parent tombstone. Reject unsupported/ambiguous redactions. Preserve the ordinary message/edit branch and fail closed for other event types. Do not ACK failed persistence.

5. In `go/mobile/runtime.go`, branch on the removal before ordinary/edit projection. Emit the existing whole-message `message_changed/delete` contract with source chat/message only and observedAt. Omit part/revision/text/sender/sourceTimestamp/originalMessageAt/reply/media. Change pageEvent.Text to an optional pointer so removal omits text while ordinary/edits retain nonnil text, including an empty string. Both reader envelopes, owner/connection/generation checks and byte caps remain authoritative.

   ```go
   if row.Removed {
       item.Kind, item.Change = "message_changed", "delete"
       item.Source.PartID = nil
       return item
   }
   item.Text = &row.Text // also preserves an ordinary empty body
   ```

   No ArkType schema or native-method/API addition is needed. Existing `packages/contracts/src/connector.ts` accepts this shape, and RecentConversation already displays the deletion observation. Do not tighten all deletion contracts to whole-message-only; other future proven part removals remain separately representable.

6. Add focused Go tests in `go/localmatrix/message_removal_store_test.go`, `go/localmatrix/message_removal_queue_test.go` and existing mobile runtime tests. Cover public queue known one/multipart target, inconsistent account/portal/MXID/target/part rejection, unsupported redaction, duplicate stable event/sequence/time, original/edit replay after removal, exact-parent body/reference scrub with other messages untouched, unrelated messages/accounts, restart and migration high-water gaps. At cursor exhaustion, exact original replay/enrichment and removal replay succeed; a new observation fails. Distinguish first-part persistence failure/no tombstone from later-part failure/one prior valid tombstone. Explicitly reproduce the pinned lost-mapping failure/unknown-target boundary and label it unavailable rather than source ACK. Test one-snapshot message-only/removal-only/mixed forward n and recent n+1 pages and mobile JSON omission/ordinary empty-text preservation. Existing v5 migration fixtures must remove newer tables before reopening and expect the latest v7 without weakening original-time preservation assertions. Add an actual wrapper/contract deletion fixture in existing `tests/contracts/connector.test.ts` and `tests/messenger/runtime-recent.test.ts` where meaningful; do not add a renderer dependency.

7. Run offline Go, required lint/root-mobile types/six lint tests, focused TS reader/contracts, canonical suite and builds/format/diff checks. Keep the unchanged strict libSQL race open. Regenerate only the Apple framework, build/install/inspect the normal signed iOS26.5 app, and leave it restored. No Android runtime, source account/send, paid provider, Turso/Fly or private-message test is included. Update this plan, Plan006, handoff and ledger with exact evidence and remaining gates; commit the conventional reviewed slice locally.

## Remaining gates

- Unknown upstream target and local persistence failure can lose the bridge mapping without a durable local removal. This slice neither certifies absence nor repairs that upstream behavior.
- Source edit/revoke chronology, multipart evolution, a current-source lookup, normalized evidence admission, authenticated WSS context, source-to-tenant invalidation, provider attempt/funding accounting, durable receipts/ACK and scratch reset remain separate work.
- Public queue fixtures plus pinned callback review do not prove a real WhatsApp account event, source-native restoration behavior or physical-device protection.
- Native Send's command-prefix collision and transaction/echo reconciliation remain independent. The proposed unusual prefix is unapproved; no Send affordance is enabled here.

## Execution evidence — 2026-10-01 05:47 +08

- Migration7, exact mapped-part removal writes, shared observation allocation and one-snapshot forward/recent readers are implemented. Removal writes scrub exact-parent text/attachment references atomically; readers emit one body-free parent deletion, and late original/edit replay cannot resurrect the stored parent. Existing original-time evidence remains intact.
- Public Bridge queue tests pass with the pinned callback's zero sender: known multipart removal, inconsistent metadata rejection, unsupported global removal, unknown target, first-write failure/lost mapping and later-part failure after a valid committed tombstone. The fully consistent foreign-login synthetic event is accepted, as documented above; this is not a generic login authorization proof.
- File-backed storage tests pass for migration high-water gaps, restart, replay/conflict checks, MaxInt64 replay/enrichment versus new-work failure, rollback of insertion/scrub/cursor, cross-account isolation and message-only/removal-only/mixed forward n/recent n+1 paging. Two prior history migration fixtures were updated to reconstruct older schemas correctly and expect v7 without removing their legacy assertions. Full offline `go test ./... -count=1` passes in localmatrix and mobile.
- Focused TypeScript reader/contracts: 27 tests/209 assertions pass. Canonical suite: 309 pass/1 unchanged strict libSQL failure, 3081 assertions across50 files. Lint, root/mobile typechecks, six lint tests/192 assertions, contracts/backend builds, format and diff checks pass at this checkpoint.
- The combined Apple/iOS Simulator framework was rebuilt offline. The normal signed iOS26.5 Release app built, installed and launched on the existing Simulator as PID38433. Accessibility and screenshot checks show Chats with zero loaded accounts, Connections ready and back navigation; the app is left on Chats. No harness or configured control fixture is installed. This proves normal-app startup/navigation after the native migration, not a populated deletion callback or physical-device erasure.
- No source account/send, private message, provider, Turso, Fly, Android or physical-device action occurred. The model allowance is unchanged. Temporary build logs are `/private/tmp/telephone-plan020-apple-framework.log`, `/private/tmp/telephone-plan020-ios-normal.log` and `/private/tmp/telephone-plan020-root-tests.log`.
