# WhatsApp post-link flow

Status: **C91 A2 application implemented; live flow verification in progress**. Prepared 2026-10-06, Asia/Kuala_Lumpur. The owner selects WhatsApp as the next milestone and permits either of the two conversations on the WhatsApp test account for clearly labelled synthetic messages and generated replies. Root implements; the existing Sol reviews engineering decisions before the planning sibling receives a concrete proposal. Apply mobile-connectors, messenger-ui, api-contracts, runtime-performance, ingest-processing, memory-history, reply-suggestions and acceptance-evidence.

## Acceptance target

Preserve the linked native account and demonstrate this ordinary iOS26.5 Simulator flow: restore account → open an observed chat → explicitly send text → see the accepted message locally and in WhatsApp Web → prepare/upload qualified source observations → commit memories and any explicitly evidenced calendar dates → see a real common AI suggestion → tap Use → edit the draft → explicitly send it → relaunch without duplicate dispatch or lost accepted messages. Complete the current observed canonical LID chat first; use the second authorized chat when an ordinary native source observation establishes a supported canonical portal. The owner authorizes either chat; second-chat coverage is a verification target, not a reason to invent missing source history. Source acceptance is not recipient delivery. Full available-history import, private wand refinement, background notifications and other networks remain separately identified work; do not represent this foreground proof as full MVP acceptance.

Confirmed references are C74/C76/C77/C78/C79/C81–C89, Plans009/024/038/040/042/045/046 and current project skills. [Plan024](024-native-send-route-proof.md) rejects an unreviewed direct handler and records real queue/lifetime failures. This proposal revises that route choice expressly; it does not erase its findings. The installed native014 account, first-link lineage and older pending upload obligation must survive. No browser credential import, dependency patch, global portal-buffer change, reserved command prefix, test-mode production flag, source reset or automatic uncertain-send retry is proposed.

## A2 route and finite proof plan — historical principal selection

The proof and proposal sections below retain their original approval boundaries. C91 subsequently approves the complete application bundle recorded under Application execution.

The principal selects A2 for ignored engineering proof. C74 stops the standalone direct-library connector spike; a narrow adapter that retains maintained Mautrix login, native custody, lifecycle, inbound mapping and public converter while using its exact captured inner client is a defensible candidate to investigate. It is **not** owner approval to adopt that route. The eventual application decision must explicitly name the direct `whatsmeow.Client.SendMessage` call and change to Plans005/024 send ingress. The capture is an **identity snapshot**, not an immutable SDK client or Device.

Root implements only the following ignored finite proof before returning for actual-artifact Sol/principal review. Existing skills, actual local source and pinned Mautrix are approved references. No account activity, retained installation or paid calls are needed.

1. Preserve A artifacts/logs unchanged as historical protocol evidence. Create a distinct `docs/scratch/plan047-a2-proof/` containing `overlay.json`, copied `store.go`, `runtime.go`, `intent.go`, new `outbox.go`, `dispatch.go`, fixture/converter/echo/lifetime tests and private result manifest. Overlay changes affect synthetic Go builds only. Do not polish or adopt A’s second canonical-source-row writer.
2. Establish synthetic saved native Device/login using the real maintained load path and a group/direct portal. Never set SDK connected/logged-in flags. Test conversion and dispatcher protocol **below live capture admission** with the real identity snapshot; real connected admission remains a later native proof. Actual pinned `MsgConv.ToWhatsApp` converts plain MsgText with explicit empty `BeeperLinkPreviews`; preserve all converter extras and set only the original saved3EB0 request ID and a five-second SDK ACK wait timeout. Use an independently read public DB portal/reply metadata snapshot for conversion; reject bot/status/broadcast/newsletter/community-specific targets. Prove literal `!bridge`, Chinese/Malay/emoji/newlines, links, explicit reply stanza/participant and inherited disappearing timer. Conversion must make no preview/media/source call.

   ```go
   content := &event.MessageEventContent{
       MsgType: event.MsgText, Body: saved.Command.Text,
       BeeperLinkPreviews: []*event.BeeperLinkPreview{},
   }
   converted, extra, err := source.MsgConv.ToWhatsApp(
       ctx, capture.inner, evt, content, exactReply, nil, portalSnapshot)
   // Preserve extras; reject unreviewed nonordinary operations.
   extra.ID = types.MessageID(saved.SourceTransactionID)
   extra.Timeout = 5 * time.Second
   // Future application call, explicitly owner-gated:
   response, err := capture.inner.SendMessage(ctx, target, converted, *extra)
   ```

3. Admit at most **one source-send operation per captured client**, with immediate busy rejection before another claim, including another chat. This matches the pinned SDK’s serialization without an application queue. Conversion/source IO hold no runtime mutex. Owned accepted-operation lifetime survives cancellation and Close’s public pending result; a single finalizer waits for the call/persistence before DB close. Five seconds bounds the selected ACK wait/context, **not** every SDK operation: its messageSendLock ignores cancellation while waiting and its retryFrame is a library-internal retry, separate from forbidden application redispatch. Prove cancellation/stale identity/disconnect before marker and while held.
4. Keep existing exact durable outbox body, original request ID and one-time marker. The private proof extends only derived identity/binding columns in its synthetic outbox schema: claimed link epoch and optional canonical echo event ID. New claims bind current first-link lineage; legacy rows with absent lineage cannot acquire an inferred dispatch authorization. After invocation, uncertainty remains unknown unless exact durable ACK/echo evidence resolves it. ACK Sender is unused. Sol/root narrow the first proof to group and already-canonical LID portals. PN→LID may change the echo portal; a public LID mapping alone does not prove canonical portal equivalence. PN, empty/arbitrary/foreign destinations therefore fail before claim until a separately proven canonical alias/migration rule exists. The frozen chosen target must equal the admitted canonical portal; nil-error response ID/Chat must equal the full saved raw ID and frozen target. These response fields are locally assigned by the SDK; nil-error ACK completion is the acceptance evidence. ACK updates/re-reads only the exact started outbox command; it creates no local_event/index/Bridge message. No own echo is required to keep accepted state visible.

   ```go
   // Existing payload remains the only stored send text.
   // Within the existing outbox transaction, validate full payload/raw ID,
   // dispatch_started and claimed link epoch before accepted-state CAS.
   // After any COMMIT uncertainty, freshly read the exact durable row.
   // Never manufacture a canonical SourceMessageRef from ACK Sender.
   ```

5. At the trusted native `Intent.SendMessage` boundary, reuse existing ordinary raw+wrapped `WAMessageEvent` qualification, additionally requiring IsFromMe agreement, owner/account/link epoch, exact canonical portal and full original raw request ID. Bind one matching started outbox command to the canonical local event **inside that SaveInbound transaction**, including context-index work. No text/suffix match or duplicate transcript table. A real producer path with synthetic events exercises qualification; synthetic fixtures are not live source evidence. Public approved fixture dispatch accessor is confined to tests. Reject wrong raw/wrapped fields, owner, chat, lineage and conflicting IDs. Echo before/after ACK, ACK error after an already bound echo, duplicate echo and restart must be idempotent without source resend. Existing Bridge mapping occurs afterward; a missing mapping keeps replies unavailable until genuine replay completes it. Prove local-save/binding/mapping failure cuts independently. A successful offline ACK is a simulated transport below live admission; the real unconnected client cannot supply it.
6. Provisional display is a separate bounded outbox projection, never a LocalConnectorEvent. It remains visible forever if no own event arrives, with truthful queued/unknown/source-accepted status and local submission time distinct from source time. A bound row is not hidden merely because its canonical event lies outside the current recent page: the eventual status page must include its bounded current canonical display disposition. Removal suppresses the associated body and never resurrects the provisional text. A canonical body/SourceRef originates only in the authenticated event; current exact Bridge mapping is still necessary for reply admission. UI implementation is not part of this finite proof.
7. Run finite converter/ACK/echo/lifetime tests, exact reopen and injected SQL cuts, then race verification and affected Go packages on the final overlay. Preserve preliminary failures and artifact hashes. Sol reviews actual artifacts/results, then root returns the complete application schema/status/index/cursor/byte/draft/relaunch plan for principal review and explicit owner adoption.

### Concrete later application paths — still unapproved

- `messenger/modules/connector-runtime/go/localmatrix/store.go`, `intent.go`, focused `send.go` and `upgrades/016-send-status.sql`: reuse outbox text and trusted SaveInbound transaction; strict schema/compat16 proposal, derived claim-lineage/echo binding and a stable indexed per-chat ordinal. Preserve legacy payload encoding and old obligations.
- `messenger/modules/connector-runtime/go/mobile/send.go`, `runtime.go`, `whatsapp_source.go`: exact current capture admission, one captured-client operation, literal conversion, direct underlying send, destination validation and accepted-operation drain.
- `packages/contracts/src/connector.ts`, native module `index.ts`, Swift/Kotlin surfaces and `messenger/src/connectors/runtime.ts`: tagged wire DTO mapped to unchanged Go durable SendCommand, unknown status, bounded read-only outbox page/current-handle cursor.
- `messenger/src/features/conversation/RecentConversation.tsx`, `features/composer/Composer.tsx`, `data/drafts.ts`: explicit Send, separate provisional projection and canonical binding/removal display, revision-safe submitted draft clearing, no uncertain resubmit.
- Focused actual native/store/contract/wrapper/draft tests. Native replacement must explicitly approve observer015 activation and native016 migration; preserve retained014 account/lineage/old pending obligation. Final source/provider/Simulator flow and exact TLS cleanup follow the later reviewed application plan.

The proposed page/index/backfill/byte and UI display shape below is ready for engineering review before application approval. A lexical RFC3339Nano created_at cursor is rejected because optional fractional seconds do not sort chronologically. Preserve Go’s existing exported-field payload bytes on replay; a tagged lower-camel native DTO is separate. Prefer strict compat16 with no old-runtime repair mode. This finite proof does not approve compatibility flags, unbounded status scans or new source qualification.

## A2 application specification for review — not adoption approval

### Storage and bounded recovery

`localmatrix/upgrades/016-send-status.sql` proposes strict native **version16/compat16**. Preserve the existing outbox payload bytes, primary command key, raw transaction, event ID, timestamps, marker and interrupted-start reconciliation. Add only `send_link_epoch` (nullable for legacy), `echo_event_id` (nullable FK to existing local_event), and positive signed-int64 `send_sequence`, refusing counter overflow before mutation. Backfill legacy sequence once from SQLite rowid and then use the stored ordinal; pagination never depends on rowid or RFC3339Nano sorting. A small `local_send_cursor` metadata counter allocates each new ordinal in the same ClaimSend transaction; replay does not allocate or change it. Existing legacy NULL lineage cannot gain dispatch or echo-binding authorization from the current account. Native15/14 binaries are denied after strict16 migration; normal-origin restoration must be a freshly built native16 bundle, never the old14 binary. Preserve the old bundle as an artifact and all current source/lineage/pending state.

```sql
-- Proposed fragments inside the ordered migration, not executed on retained DB:
ALTER TABLE local_send_outbox ADD COLUMN send_sequence INTEGER NOT NULL DEFAULT 0
    CHECK (send_sequence >= 0);
UPDATE local_send_outbox SET send_sequence=CASE WHEN rowid>0 THEN rowid ELSE -1 END;
CREATE UNIQUE INDEX local_send_sequence_unique ON local_send_outbox(send_sequence);
CREATE INDEX local_send_chat_page ON local_send_outbox(
    network, account_id, json_extract(payload, '$.PortalID'), send_sequence DESC);
-- Add lineage/binding columns and initialize the monotonic metadata counter.
-- A BEFORE INSERT guard rejects zero ordinal; all current ClaimSend paths supply it.
```

The expression deliberately reads Go’s existing `PortalID` JSON field; no in-place JSON tag change or extra portal column. Malformed legacy JSON/index creation fails the migration transaction honestly; do not install a repair mode or advance metadata. All new claims, across the existing supported networks, retain their original durable body and allocate the ordinal. WhatsApp dispatch additionally requires exact claimed first-link lineage. No automatic old-command send occurs on migration/reopen.

The read is indexed exact owner/account/canonical chat with `send_sequence < before`, descending, at most **16 rows plus one lookahead**. A strict cursor contains current connection ID/generation/chat and the positive ordinal decimal string; old-generation or foreign cursors fail before SQL. First-page cursor is null. Native and JS enforce **1,000,000 encoded UTF-8 bytes** on the complete JSON page. If the next valid record would exceed bytes, stop before it and issue a cursor at the last included ordinal; never truncate text. A single oversized row is a content-free error. One record includes only its disposition-specific bounded display body and identity metadata; arbitrary history is not joined.

### Strict native API and display disposition

| Export | Request/result and concrete purpose |
| --- | --- |
| `sendLocalMessage(connectionId,generation,commandJson)` / Go `SendLocalMessage` | Existing strict LocalSendCommand mapped by tagged lower-camel mobile DTO into unchanged durable Go fields. Return exact saved command identity/status and the body-safe display disposition; native current capture, ordinary portal, exact same-chat reply and one client operation are authoritative. |
| `readLocalSendStatus(connectionId,generation,chatJson,commandId)` / Go `ReadLocalSendStatus` | Indexed exact-command recovery after ambiguous native response, without pagination or source invocation. Result is one strict saved record, or a truthful absent result. |
| `readLocalSendStatuses(connectionId,generation,chatJson,cursorJson,limit)` / Go `ReadLocalSendStatuses` | Bounded16/1MB keyset page for relaunch/history of provisional sends. This read cannot dispatch. |
| `readLocalReplyTarget(connectionId,generation,sourceJson)` / Go `ReadLocalReplyTarget` | One current source/ref lookup on explicit Reply selection. Available only for the exact local current revision, nonremoved source and exact same-chat Bridge mapping; never a permission/proof workflow. Send rechecks before claim. |

These are proposed new native contracts for principal review, not implemented exports. No new hosted API is required for send/status/reply selection. `packages/contracts/src/connector.ts` adds strict ArkType result/page/cursor/reply-target schemas and `outcome_unknown`; Swift/Kotlin/module/TS method names match. Every result repeats current connection/generation and exact owner chat. Wrapper inputs/callbacks follow canonical r/re/wr intent, snapshot before async calls and validate the returned identities and encoded bytes. Old durable payload bytes never receive JS wire fields or generation changes.

A saved record contains current connection/generation/chat, original commandId/raw request/event identity, ordinal, local submittedAt, dispatch_started and status plus one display union. The original payload remains internal for exact replay; the wire never always repeats command.text. Provisional includes the saved body/reply; canonical includes only its current authenticated body; removed contains neither:

```ts
// Proposed shape derived from the existing LocalConnectorEvent union.
type LocalConnectorMessage = Extract<LocalConnectorEvent, { kind: "message" | "message_changed" }>;
type SendDisplay =
  | { kind: "provisional"; text: string; replyTo: SourceMessageRef | null }
  | { kind: "canonical"; event: LocalConnectorMessage; canReply: boolean }
  | { kind: "removed"; source: SourceMessageRef };
// status is queued | source_confirmed | retryable_failure |
// permanent_failure | outcome_unknown. No SourceRef on provisional.
```

Canonical means an authenticated canonical local observation exists, **not** that mapping/reply or recipient delivery is proved. The native read uses one SQL snapshot to resolve the bound message’s current revision/body/removal and its exact mapping, independent of the current Recent page. It supplies that one bounded canonical display event even outside Recent’s visible window. UI deduplicates by full canonical source-part/event identity, never text/time/suffix. If bound source is removed, omit both original outbox text and canonical body from the render; persistent outbox history does not resurrect it. If the bound event is physically missing unexpectedly, return a content-free integrity error, without a provisional fallback. Ordinary canonical echo content is authoritative if the converter normalizes text/reply. An unrelated lineage/conflicting/legacy claim is not bound and does not erase authentic inbound observations. Unbound external removals without authenticated correlation remain unverified; do not guess a deletion identity.

### Composer, selection and relaunch

`RecentConversation.tsx` gets bounded status-page state fenced to owner/current handle/chat and explicit Reply selection. Submission/recovery ownership lives beside the owner/chat draft in the App-owned `DraftStore`, which already survives conversation remounts, rather than in component-only state. `Composer.tsx` keeps explicit Send and displays selected reply with Cancel. `DraftStore` stores optional reply target with its existing owner/chat text/revision; changing text or reply increments that revision, while switching group only changes view revision. Use a common suggestion only through the existing explicit Use path. Send captures text, optional reply, revision and one command ID; disable repeated taps until the operation/recovery completes. Busy rejection from another chat creates no outbox claim. UI labels source acceptance/unknown honestly; it does not claim delivery.

A failure after claim but before the one-time dispatch marker is finalized as `retryable_failure` only by an exact marker=0 transaction and durable re-read. Keep the editable draft; that terminal command's replay never dispatches. The user may explicitly submit that retained draft as a new command only after exact pre-marker terminal evidence proves no source invocation. Queued or uncertain status/marker keeps the draft and blocks a new submission until reconciliation; never infer no source call from a lost native response. This uses the existing status model and no retry API.

Clear a submitted draft only on `source_confirmed` or `outcome_unknown` with a proven started marker, and only if text, reply, revision, viewRevision and activeGroupId still match the captured Send ticket. Later edits, a late applied suggestion, group navigation or another view survive. A response error triggers an exact saved-command recovery read, never another Send. An absent or queued read while the original accepted operation can still finish does not release its ticket. The original promise must settle, or its exact runtime must complete Close, before a fresh read can establish that operation has ended. The persisted command/status remains visible across app relaunch; no automatic resubmission or draft restoration occurs. Existing unsent drafts remain the current in-memory per-owner/chat facility; this slice does not claim process-restart persistence for unsubmitted drafts. Reply selection is unavailable until the native read verifies mapping; immediately recheck at send admission to reject a changed/deleted revision.

### Native ownership and process-start recovery

Both current wrappers remove the runtime before `Close`; a pending result can therefore let another `Open` create a client against the same SQLite while the old accepted operation drains. Change the existing per-network registry in `messenger/modules/connector-runtime/ios/ConnectorRuntimeModule.swift` and `messenger/modules/connector-runtime/android/src/main/java/com/telephone/connectors/ConnectorRuntimeModule.kt` to explicit opening/active/closing ownership. Short registry locks reserve/transition the exact slot; filesystem work, `MobileOpen`, Send and Close run outside them. Concurrent Open/new work rejects an opening or closing slot instead of returning its identity or creating another client.

Reserve an opening slot before Go Open. Close during opening changes that exact slot to close-requested opening and returns bounded pending; after Go Open returns, install its handle as closing and call its bounded Close rather than exposing an active identity. Open failure releases only its own reservation and preserves the original error. A closing slot retains its exact handle. Repeated Close uses the same handle; no unbounded polling or lost runtime is allowed.

Add one narrow Go-to-native lifecycle observation, **not a fifth JS send API**:

```go
// Existing closeDone is closed exactly once after the owned finalizer finishes.
func (runtime *Runtime) CloseComplete() bool {
    select {
    case <-runtime.closeDone:
        return true
    default:
        return false
    }
}
```

Native defer/finally checks completion and removes only that same closing entry when true, preserving/surfacing the original Close error. False keeps ownership regardless of error text. Completed-with-error is distinct from pending; never parse the pending string as proof of drainage. Go admission remains authoritative for a Send snapshot obtained immediately before native closing. Tests cover held send → pending Close → rejected Open/Send → release → actual completion → exactly one replacement, repeated Close, opening/Close race and completed Close with error. Existing finalizer joins accepted A2 operations, then closes index, Bridge and SQLite; no broader upstream goroutine contract or SDK patch is introduced.

Only after exclusive ownership of this exact native DB is established—cold process start with no predecessor, or a matching predecessor's actual CloseComplete—and **before source-send admission**, mobile startup reconciles newly bound A2 orphan claims:

```sql
UPDATE local_send_outbox SET status='retryable_failure', updated_at=?
WHERE network='whatsapp' AND status='queued'
  AND dispatch_started=0 AND send_link_epoch IS NOT NULL;
```

Preserve original payload/raw/event/ordinal/lineage and legacy NULL-lineage rows. Marker=1 stays unknown under the existing startup rule and never automatically redispatches. A still-active marker=0 call is not an orphan; generic status/read methods cannot terminalize it. Add claim-commit/process-death/before-marker and ambiguous-COMMIT/recovery fixtures, preserving all old upload obligations. This recovery is an internal controlled startup operation, not a repair flag or dispatch API.

The shared draft ticket holds commandId, original connection/chat, captured text/reply/revision/viewRevision/activeGroupId and operation/recovery state. Remount/group changes preserve command identity while invalidating draft clearing as appropriate. Settle only the same commandId ticket; late results cannot consume a newer submission. While the accepted operation is active, editing remains available but native one-client admission prevents another invocation. Once it ends, a distinct explicitly edited draft may make a new command; never use text matching to infer source identity or make an old unknown command a permanent chat ban. The unchanged unresolved submitted draft remains guarded until exact recovery proves its disposition. Process relaunch shows durable statuses, without restoring/resending an in-memory draft. Tests include remount, group switch, absent status while held, new edited intent and late completion.

### Ordered application and proof steps after adoption

1. Implement strict16 migration/counter/legacy invariance and bounded snapshot/status reads; focused actual SQLite EXPLAIN, UTF-8 escape limits, page/reopen/removal/conflict tests. Extend existing ClaimSend without changing JSON payload bytes.
2. Implement native opening/closing ownership and typed completion, controlled A2 orphan reconciliation, maintained-converter/direct captured-client dispatcher and native exports, exact live capture/current handle/reply admission, accepted lifetime and ACK/echo binding. Port the reviewed finite tests without a production injectable transport, test flags or private SDK accessor.
3. Add wrapper/draft/reply/status UI and tests for actual native mock, late responses, group switch, partial native response loss and relaunch status recovery. Regular scrolling/explicit page controls keep the engineering UI automatable.
4. Run required lint/root+mobile types/lint fixtures, focused Go/TS builds and one serial canonical suite after integration; no `.env` in offline tests. Sol reviews actual diff before native replacement.
5. Build only iOS26.5; owner adoption must explicitly cover observer015 activation and native016 schema. Verify current saved account/lineage/old obligation metadata before in-place install; no uninstall/relink/reset. Use a native16 normal-origin bundle for cleanup restoration.
6. Perform authorized current-chat Web/native source send/read, reply, memory/calendar receipts, real common suggestion Use/edit/send and relaunch proof; cover the second chat only after its supported canonical portal is genuinely observed. Qualified observations only; root alone reserves/settles shared provider allowance. Prove correct-host HTTPS rejection while listener is still live before owned listener/key cleanup.
7. Keep live reconnect race/source acceptance, no-echo UI, full history, refinement, notifications, Android/physical and hosted proof limitations explicit. A finite Go pass is not native/source/model acceptance.

## Earlier A route — historical, superseded for active proof

`RecentConversation.tsx` mounts `Composer` with `onSend={null}`. The native modules have no send export. `localmatrix.Store` already persists exact send commands, their original raw source transaction and a one-time dispatch marker, but no application caller dispatches them. Its startup recovery marks started queued work `outcome_unknown`; the TypeScript status vocabulary is missing that state.

The pinned Mautrix public `Bridge.QueueMatrixEvent` checks command text before portal dispatch. Its synchronous queue can background work, the buffered queue returns before persistence, and neither exposes a public Matrix completion callback. A status callback can report success despite a failed mapping insert. Senior inspection rejects a NetworkAPI decorator because WhatsApp code makes concrete client assertions. No normal public queue configuration alone supplies command-safe literal text plus durable completion.

**Recommendation for review:** a WhatsApp-only native adapter calls the maintained public `WhatsAppClient.HandleMatrixMessage` interface. Use Mautrix's converter and source send implementation. The application owns strict admission, persisted outbox dispatch, atomic local display/mapping/status and its accepted-operation drain. This is a changed Bridge ingress convention, so application adoption needs explicit owner approval after principal review and a concrete proof plan. Do not enable Send as an intermediate experiment.

## Earlier A implementation proposal — historical, not application authority

1. **Offline route proof first.** Preserve a finite synthetic Go overlay under ignored `docs/scratch/plan047-send-proof/`, reusing the existing local MatrixConnector, public Bridge database and bounded fake NetworkAPI. No private accessor or source connection. Characterize same-connection `dbutil.DoTxn` participation, source-result/local-display/outbox atomicity, echo-before-response, two commands, removal, exact replay, restart and close barriers. Root reviews the evidence before application adoption. A fake interface proves the adapter protocol; it does not prove WhatsApp delivery or the real converter.

2. **Native storage:** `messenger/modules/connector-runtime/go/localmatrix/store.go` and a focused `send.go` alongside it. Reuse `ClaimSend` and `BeginSendDispatch`. Factor the existing validated `SaveInbound` write body into a narrowly typed internal SQL executor used by both inbound persistence and outbound commit. Its sequence and context-index writers use the same executor. Add one outbound commit operation that uses the existing Bridge database's context transaction and its public message queries. This avoids copying upstream `message` SQL or nesting a second transaction on the single connection. Validate an exact pre-existing echo mapping or insert the exact source result, bind one deterministic local event and mark the saved command confirmed in the same commit. All conflicts roll back. Exact local/Bridge/outbox re-read is the confirmation cut.

   ```go
   // Proposed composition; names are application methods to implement after review.
   err := bridge.DB.DoTxn(ctx, nil, func(txCtx context.Context) error {
       executor := bridge.DB.Execable(txCtx)
       eventID, err := store.saveLocalMessage(txCtx, executor, sent)
       if err != nil { return err }
       // Verify an exact existing echo row or insert through Bridge DB.Message.
       // Bind source ID, portal, owner, raw txn and deterministic local event.
       // Confirm the same started outbox command in this transaction.
       return nil
   })
   ```

   Initial app-created sent rows retain source ID/time but have `OriginalMessageAt=nil`: a send response is not Plan009's trusted ordinary-message callback. They are visible and available for an explicit same-chat reply, but remain `deferred_provenance` for extraction. Natural qualified source observations feed AI. Own-echo timestamp enrichment is a separate decision; never invent a qualification to make a test pass.

3. **Native dispatcher:** add `messenger/modules/connector-runtime/go/mobile/send.go`; update `runtime.go`. Before claiming, validate current connection/generation, exact cached owner/login/source capture, deterministic portal/room and an optional exact same-chat source reply mapping. Freeze these identities; release `runtime.mu` before source IO. Generate the initial raw transaction once through the WhatsApp connector's public generator; replay uses the saved value. Its `3EB0` shape preserves the pinned source client's idempotent message ID. Plain `MsgText` carries no manufactured HTML/reply fallback.

   ```go
   rawTxn := runtime.whatsAppSource.GenerateTransactionID(
       localmatrix.OwnerID, portal.MXID, event.EventMessage)
   // ClaimSend returns the original transaction on exact replay.
   input := &bridgev2.MatrixMessage{
       MatrixEventBase: bridgev2.MatrixEventBase[*event.MessageEventContent]{
           Event: evt, Content: content, Portal: portal,
           InputTransactionID: savedRawTxn,
       },
       ReplyTo: exactReply,
   }
   // Freeze the exact public NetworkAPI during validated capture admission.
   response, err := capturedAPI.HandleMatrixMessage(ctx, input)
   ```

   Admit accepted sends into an app-owned runtime operation lifetime under the same closed gate. Close prevents new admission, cancels accepted operations and awaits their source call plus atomic persistence before SQLite close. This is not a claim to join every upstream source goroutine. SQLite rejects subsequent closed-handle queries; fixture proof must distinguish accepted-send drainage from upstream callbacks. The adapter must resolve pending-ignore cleanup, echo/removal interleaving and same-chat serialization explicitly. After the dispatch marker, an ambiguous source/error/mapping/commit result is `outcome_unknown`, never an automatic resend. Do not serialize unrelated chats through `runtime.mu` during IO.

4. **Strict native contract and exports:** `packages/contracts/src/connector.ts`, `messenger/modules/connector-runtime/index.ts`, `ios/ConnectorRuntimeModule.swift`, `android/src/main/java/com/telephone/connectors/ConnectorRuntimeModule.kt` and `messenger/src/connectors/runtime.ts`. Reuse the existing `LocalSendCommand` owner-local body and add `outcome_unknown` to command status. Proposed matching exports are Go `SendLocalMessage(connectionID,generation,encodedCommand)` / Expo `sendLocalMessage(connectionId,generation,commandJson)` and Go `ReadLocalSendStatuses(connectionID,generation,encodedChat,encodedCursor,limit)` / Expo `readLocalSendStatuses(connectionId,generation,chatJson,cursorJson,limit)`. The wrapper takes canonical `r<T>` command/chat references, snapshots before async native work and verifies returned owner/chat/command identities. The strict result repeats the saved command and truthful status; the bounded per-chat status page recovers text/status after relaunch. Resolve its stable cursor/index and encoded byte bound before implementation; do not add an unbounded scan. No credentials are returned. Recent-event pages remain message/edit/removal pages; do not insert status events into that reader. The native status read cannot authorize dispatch. ArkType and Go reject unknown fields, stale handles, invalid references and foreign chats. Android surface is kept consistent but runtime validation remains deferred.

   ```ts
   // Proposed record reuses LocalSendCommand's exact fields and optional replyTo.
   export const LocalSendStatusRecord = type({
     "+": "reject",
     version: "1",
     connectionId: OpaqueId,
     generation: OpaqueId,
     commandId: OpaqueId,
     chat: CanonicalChatRef,
     text: LocalText,
     "replyTo?": SourceMessageRef,
     status: "'queued' | 'source_confirmed' | 'retryable_failure' | 'permanent_failure' | 'outcome_unknown'",
   });
   // Go/Expo exports return strict encoded records/pages; JS does not receive keys.
   const result = await sendLocalMessage(connection, command);
   ```

5. **Conversation/composer:** `messenger/src/features/conversation/RecentConversation.tsx`, `messenger/src/features/composer/Composer.tsx`, `messenger/src/data/drafts.ts`. Wire explicit Send only for the supported current WhatsApp owner/chat. Capture the draft revision and text with one command ID; prevent double taps while that operation is admitted. Show honest queued/accepted/unknown/failure states. Read the saved result after an ambiguous UI response. Clear only the unchanged submitted draft; later edits or another view must survive. Use the existing owner/chat key across paid groups. Refresh recent source rows after confirmation. The already mounted common suggestion continues to fill a draft only on Use; manual edits and Send remain separate actions. Optional reply selection must resolve an actual same-chat source reference, never inference from text.

6. **Focused tests:** extend `localmatrix/outbox_test.go`, `send_dispatch_test.go` and focused outbound commit tests; add `mobile/send_test.go`; extend `tests/contracts/connector.test.ts`, `tests/messenger/runtime-recent.test.ts` or a focused send-wrapper test following that real native mock, and `tests/messenger/drafts.test.ts`. Cover exact replay, command/body conflicts, wrong owner/room/reply, source ID reuse, mapping failure rollback, duplicate echo, response loss, stale generation, close while held, two sends and late edits/group navigation. Fake transports only. Run required lint, root/mobile typechecks and lint fixtures; relevant Go tests and native compile; review the actual diff with Sol. Run the canonical suite serially once after integration, without `.env` or paid calls.

7. **Retained account proof:** inspect the saved native014 metadata/baseline and disk before building. Install the reviewed native build in place; never uninstall/relink/reset. Use the two authorized Web conversations to create clearly labelled ordinary source observations with explicit date/timezone evidence where relevant. Prove natural callback display, literal text send and explicit reply, exact source/local identity, unknown/restart semantics and no duplicates. Source sends happen only after the fake protocol proof and reviewed application implementation.

8. **Real AI composition:** reuse the existing operator-authorized paid-group/control/tenant/worker/WSS/common-read path and Plan046 same-day all-member processing. Prepare a fresh stable server scope; preserve the old native pending obligation under its actual old scope. Start with fake provider transport before a single bounded real-provider run. Root reserves and settles every call under the existing shared US$5 allowance and holds uncertain usage. Verify actual memory/citation/calendar and terminal receipts, then ordinary Simulator suggestion display → Use → manual edit → explicit source Send. Only qualified observations enter extraction. No extra memory-browser API is needed merely to prove durable memories were made; private refinement is a subsequent separately reviewed API slice.

9. **Cleanup and handoff:** remove the exact temporary test trust profile and prove renewed correct-host HTTPS rejection while its listener is still up; then stop/drain only owned harnesses/listeners and remove only owned private keys. Restore the normal app origin in place with source/session/drafts/obligations preserved. Record local, real source, real provider and Simulator evidence separately in this plan, Plans006/007 and the ledger. Retain concrete future proofs for full history, refinement, notification/background, Instagram, Android/physical and hosted reset.

## Decision and verification gates

### Historical principal-selected A proof — 2026-10-06

The principal selects A and approves the current skills/requirements, Plans009/024 and actual localmatrix/outbox/runtime source as references, with pinned Mautrix source establishing API behavior. This authorizes only the ignored synthetic overlay and review. No application send export, Send enablement, retained-account native replacement or source send follows from it. Before writing the proof, its protocol is narrowed as follows:

- Use the **same Bridge DB instance** for `DoTxn`, `Execable` and public `Message` queries, preserving its transaction context key; two wrappers around one `sql.DB` do not suffice. Share only `ExecContext`/`QueryRowContext` between `*sql.Tx` and dbutil's executor, avoiding incompatible Rows interfaces. Source IO stays outside the transaction. With one open connection, inject each write cut and reopen to inspect local display/index, Bridge mapping and outbox together. A returned COMMIT error alone proves neither absence nor durability; exact re-read governs confirmation.
- The fake sender must implement the real **public two-ID pending-ignore sequence**: both PN/LID IDs inserted before IO, source error leaves both, success removes unchosen and returns chosen. Exercise source-error/late-echo, mapping/commit failure, removal and eventual cleanup for both IDs. Record success use of public `RemovePending` as a changed adapter convention, because its comment mentions failed sends only. Never inspect private pending maps. Reject unexpected `Pending`, `PostSave` or nil-DB responses explicitly. Plain text and explicit same-chat source replies only.
- Freeze the exact NetworkAPI after admission. Prove bounded same-chat ownership, two command IDs, cross-chat independence, stale capture/generation, saved transaction replay/restart and actual Close drainage. Source-generated `3EB0` proves the pinned requested-ID branch, not remote exactly-once delivery. After source invocation, all uncertain error/loss/persistence results remain unknown unless exact durable evidence resolves them. The existing single finalizer may report pending; it cannot abandon work or close SQLite under an admitted send.
- Initial sent rows have nil original time and are available only for explicit same-chat replies, without an AI replyability claim. Resolve status page cursor/index, encoded bytes and submitted draft recovery before application approval, outside this finite proof.
- Any later native replacement must identify its schema/artifact and explicitly cover whether it activates the already implemented Plan041 observer; native014 preservation does not approve that activation. Test targets remain the two owner-authorized conversations. Cleanup denial proof precedes listener stop as step9 specifies.

Root owns prototype implementation; Luna agents can supply nonoverlapping tests after the API is fixed; Sol reviews the actual artifact/results before the concrete adoption proposal returns to the principal. Fake protocol evidence is separate from the real WA converter, source acceptance, delivery, Simulator and model proofs.

| Gate | Recommendation / action | Blocks |
| --- | --- | --- |
| G47-1 changed native send ingress | C91 approves direct underlying SendMessage and the complete A2 application bundle after principal consensus. Keep Plan024 findings. | Resolved adoption decision |
| G47-2 ACK status, echo binding, reply and accepted-operation lifetime | Finite A2 race/SQL cuts and actual application Go/Swift registry checks pass. ACK affects exact outbox only; trusted echo binding shares local SaveInbound transaction, while Bridge mapping stays replay recoverable. Signed native16 build/install and one live ACK/relaunch pass; Web decryptability, genuine echo and actual Reply remain unverified. A failure does not authorize uncertain retry. | Live acceptance claims |
| G47-3 retained pending receipt | Read its exact native scope before preparing fresh work. Never transplant old actor/reservation identity. | Only conflicting same-scope work, if actually observed |
| G47-4 full available history | Continue Plan041B bounded source-specific design after foreground flow; do not relink to regenerate history. Label current views `local_partial`. | Full-history acceptance, not qualified live messages |
| G47-5 private refinement | Resolve a bounded group-authorized draft refinement API after send/common-suggestion proof. Manual edit is available in the first flow. | Wand acceptance |
| G47-6 real model proof | Existing key/policy/allowance are selected. Reserve before each call; synthetic observations and actual durable receipts required. | Claim that a real AI suggestion works in app |
| G47-7 source/Web health | First iOS ACK succeeds, but Web cannot decrypt it and Web sends to both authorized chats fail or remain pending. Compare primary-phone message/Linked devices state; no relink/reset/accepted-command resend. | Genuine new source observations and full send proof |
| G47-8 temporary simulator trust | Exact one-day Plan047 profile is prepared and pretrust correct-host HTTPS is rejected. Await action-time security confirmation, then remove the exact profile and verify fresh rejection after testing. | Local paired-app pipeline transport |

## Execution checkpoint — 2026-10-06

Root rechecks clean `main` at `688f4bc`. Senior and three Luna read-only audits identify the missing send export/caller, command interception, absent Matrix completion hook, raw transaction shape, local-display gap and atomic same-connection seam. No application code, dependency configuration or source send changes yet. The logged-in WhatsApp Web profile is accessible again and visibly has two conversations; no cookies, source credentials or private transcript are extracted. Current source account and provider evidence remain unchanged.

Disk preflight finds 956MiB available. After verifying no active xcodebuild/gomobile/Go build/test process, root removes only the exact sprint-owned `/private/tmp/telephone-plan038-native014/Build/Intermediates.noindex` (1.0GiB generated compiler intermediates). Build products, the native015 framework, normal restore bundle and all protected account/obligation state are preserved. No Simulator or source state is changed.

## Finite A proof and narrowed adoption issue — 2026-10-06

The ignored public-handler adapter protocol passes 20 top-level tests plus16 subcases, including four write cuts/reopen, a genuine deferred-FK COMMIT failure, successful COMMIT with a lost response, both public PN/LID pending IDs, source-error/late-echo and mapping-error/late-echo cleanup, exact reply parts, transaction replay/restart, two commands/cross-chat independence and accepted-operation Close barriers. Focused `-race` passes. Both affected Go packages pass after root removes an unnecessary prototype-only Intent active guard; preliminary failing logs and fixture corrections remain preserved in the ignored proof README. No application or dependency code changes, retained install, source sends or provider calls follow from these results. The final narrowed-overlay race rerun also passes 7.575s.

Sol/root pinned-source review identifies a limit beyond the fake protocol: real `HandleMatrixMessage` repeatedly reads wrapper Client/JID/GetLID, while logout resets these fields. The fake freezes keys and cannot prove the real wrapper's concurrent transition. This is a source-level adoption risk, not an observed crash diagnosis. The pinned ACK Sender is explicitly unreliable, and a local SendMessage call does not emit an ordinary own-message event; waiting for an echo could leave an accepted send invisible.

Root submits **A2** to the principal: retain maintained Mautrix lifecycle, inbound and public converter, use the already established native inner-client identity snapshot for sending, and atomically confirm only the exact outbox command after a successful source ACK and durable re-read. Remove the extra canonical source-row writer. Display a distinct durable provisional outbox bubble immediately; it has no SourceRef, original time, AI qualification or reply target. If an authenticated own echo is actually received, bind its linked owner/chat/raw ID/IsFromMe evidence at the trusted inbound transaction and replace the provisional display. Exact current Bridge mapping remains required for replies. Existing inbound local-row/mapping persistence is replay recoverable, not atomic. No dependence on ACK Sender, pending-ignore access, text/suffix deduplication, copied converter or uncertain retries.

At this historical checkpoint it was a pending finite-proof proposal with an explicit C74 interpretation question: a narrow Mautrix adapter using its existing underlying captured client, versus waiting for a maintained frozen-client/completion seam if that call is outside C74. Application adoption was not approved; this historical checkpoint preserves the original principal-selected A proof and does not silently revise application scope.

### Principal A2 selection

On 2026-10-06 the principal selects the narrowed ignored proof above. One send per captured client, correct destination-normalization interpretation, actual converter/empty previews, qualified echo binding/removal, no-echo provisional visibility and exact accepted-operation drain are mandatory. Real cross-chat concurrency/hard five-second completion are not claimed. The earlier A fake protocol results remain historical. Application adoption is explicitly owner-gated.

## Finite A2 evidence — 2026-10-06

The final distinct ignored A2 overlay passes **22 top-level tests and 25 subcases under `-race` (7.868s)**. Both affected Go packages pass: localmatrix 6.961s and mobile 19.780s. Tests exercise the actual pinned Mautrix converter, explicit empty previews, literal command-like/multilingual/link text, mapped replies and portal timers; outbox-only no-echo ACK; producer-path own echo before/after ACK, normalization and legacy/different-lineage observations; canonical LID direct chat; invalid ACKs; local-save/binding/mapping cuts, actual failed deferred COMMIT and successful COMMIT/lost response; exact persisted transaction replay; one client operation, cancellation, stale capture and owned Close drainage. Bound removal never restores provisional body. SDK flags are never fabricated.

The finite transport is simulated **below live connection admission**. Private proof schema uses only lineage/binding ALTERs; the proposed strict16 migration, sequence/cursor/page/byte DTO and UI are not implemented by this proof. ACK response fields are locally assigned; fake ACK proves adapter handling, not source acceptance. Synthetic producer events prove callback qualification logic, not source authentication. Native installation, real connected sends, PN canonical alias behavior, Web acceptance, provider results, relaunch UI and observer015 activation remain unverified.

Preliminary logs remain private and visible: compile/fixture API corrections, obsolete normalized-body expectation, unsupported test-driver ReadOnly transaction option removed in favor of ordinary query-only BeginTx, and a race during a preliminary full mobile reopen. That full reopen automatically attempted a source connection with a **synthetic saved Device**; its trace was in the pinned BridgeStateQueue read/write, outside the A2 send path. It did not use the retained account or Simulator. The finite test now reopens only SQLite so it cannot auto-connect; the final focused race run passes. This is not production crash-cause evidence or a dependency-patch justification. Actual live reconnect remains a verification gate. The ordinary affected Go suite retains its existing synthetic startup tests and is not represented as a zero-network-attempt suite.

Artifact hashes, exact commands, retained preliminary failures and final logs are in ignored `docs/scratch/plan047-a2-proof/README.md` and `manifest.json`. Sol completes actual-artifact review of the final proof and complete application proposal with the corrections below; root returns it once to the principal for adoption review. No application/dependency code is changed; no retained installation, real-account source send or provider call occurs in this slice.

### Senior corrections and retained target fit

Sol completes review of the actual final A2 overlay/logs and proposed native16/index/page/four-export/UI boundary, finding no remaining design blocker after the corrections and known-LID target fit below. Pre-marker failures must persist exact marker=0 retryable_failure and preserve the draft; ambiguous results cannot authorize another command. Terminal same-command replay never dispatches. Clear only confirmed or started-unknown behind the full draft/view ticket. Removed wire disposition omits both old command text and canonical body. These corrections resolve design gaps before adoption, rather than relying on a later UI fallback.

Read-only access to the retained native014 SQLite on 2026-10-06 finds one already-canonical LID direct portal, no parent, two local events, zero outbox rows and one lineage. No private IDs, message text or native keys enter tracked evidence. The second authorized Web conversation has no saved native portal yet. The first ordinary flow can use the current supported chat; second-chat coverage waits for genuine source observation. PN aliasing remains unproved and denied before claim. No source/account mutation follows from this classification.

### Principal engineering consensus and owner decision

The principal inspects final named passing logs and all 16 matching manifest hashes, endorses A2 as the recommended engineering proposal, and requires the native closing/orphan/shared-ticket corrections above before the owner question. Sol confirms those corrections fit actual closeDone, both wrapper registries, startup status and App-owned DraftStore. No further generic principal approval loop is required unless implementation reveals a material architectural/API divergence.

**C91 owner-approved adoption bundle:** retain Mautrix conversion/login/custody/lifecycle/inbound and call its captured underlying `whatsmeow.Client.SendMessage` directly for this reviewed ingress; implement the bounded first observed LID-chat foreground flow; upgrade the saved app in place to strict native16 and activate the implemented bounded history-notice observer015, preserving session, lineage and old pending upload obligation; build a new native16 normal-origin restoration artifact. Native14 cannot reopen the upgraded DB. Observer activation does not include source history download/parsing/import or relinking. Second-chat coverage remains conditional on a genuine supported portal observation. Existing test-message permission and shared model allowance are retained. AGENTS' explicit out-of-convention rule and the principal's adoption boundary require this human decision before application code or retained installation.

## Application execution — 2026-10-06

The owner approves the complete adoption bundle with lgtm. Root implements the reviewed paths and ordered steps above; senior review remains first for engineering issues. Preserve historical finite proof and retained account/lineage/old upload state. Native16/source/model evidence remains outstanding until actually exercised.

### Application checks — 2026-10-06

Strict native16 migration, indexed bounded send status/current reply reads, captured maintained-converter send ingress, typed CloseComplete and both native opening/active/closing registries are implemented. App-owned submission tickets and explicit Send/Reply/recovery UI preserve late edits and guard uncertain commands; canonical edit/removal rendering suppresses obsolete bodies. Required lint, root/mobile typechecks and six lint fixtures/192 assertions pass. Combined native-wrapper/draft/recent/context/observed-work tests pass43/261 across five files. The ignored Swift harness extracts actual registry procedures and passes five controlled SDK-boundary scenarios; this is lifecycle logic evidence, not a signed build or source proof. The focused native send DTO tests pass; the first broader storage selector exposed an invalid direct original-time fixture, now corrected through the approved synthetic source producer and awaiting its rerun.

After confirming no active compiler, root removes only generated ModuleCache.noindex and Build/Intermediates.noindex in the exact old sprint-owned `/private/tmp/telephone-native-time-ios` derived-data directory. Build products, framework/baseline artifacts and retained source/obligation data remain. Free space rises to3.2GiB. The first current iOS binding stops because sandboxed Clang cannot write its default user cache; no SDK/source patch follows. Native binding will use the authorized build permissions. The canonical suite is now running serially with .env loading disabled and fake model transports. Current Web profile is reopened and visibly retains the two authorized chats. No new source Send, provider call, retained installation or schema change has occurred at this checkpoint.

The actual application packages now pass separately: localmatrix10.166s and mobile19.965s. The initial combined gate exposed historical fixtures that recorded a pre16 version while retaining16 physical columns, stale latest-version assertions, disabled fixture foreign keys, and two mistaken recovery-test epochs. Those fixtures now reconstruct the historical schema and retain the migration/identity assertions. The deferred-FK case uses the actual pinned SQLite driver, whose COMMIT cleanup is verified in source; no dependency or production escape hatch is added. The malformed-time case corrupts its verified current displayed revision, rather than a superseded row.

The first canonical run reports746pass/1fail/1error,9014 assertions/95files,444.40s. An idle reproduction confirms ten isolated preparation workers exceed one default five-second outer deadline while their scenario assertions pass. Splitting success/mutation, six failure scenarios and two view switches into separate fixture-scoped tests preserves every scenario, worker isolation and original deadlines; focused4/93 passes44.83s. The corrected canonical run passes **749 tests/9033 assertions across95 files, zero failures,447.69s**.

The simulator-only native16 binding passes under authorized compiler permissions, with arm64/x86_64 framework SHA256 `d38a5f25c6fd387512985fdf4cc2cbb50827709ea2418dc6c05dbdb3dc916e35`. The existing generated framework output is replaced; no app has yet been installed. Old normal-native14 restore bundle hash/signature is verified and preserved for provenance. Only old generated Products and completed iOS-specific Go build cache objects are removed for space; Darwin test cache and all account/obligation data remain.

A fresh ignored Plan047 harness boots on verified OS loopback52549/52550 with Select All and fake provider mode, zero source/model calls. Its first setup stops and drains after the system's older OpenSSL rejects a SAN inspection; the restarted harness explicitly uses the same OpenSSL3 that generated the one-day roots. Real mode is operator-controlled only in ignored orchestration, bounded to eight requests with pre-dispatch US$0.10 holds, the existing US$5 aggregate allowance and content-free durable usage. The prior unknown US$0.10 hold is retained; initial available reserve isUS$4.896379615. Root will verify the old0→2 fresh-scope terminal/ACK, unchanged retained obligation and idle transport before selecting real mode. The public-only temporary profile is prepared, but no install/trust, source Send, paid call or retained schema change occurs at this checkpoint.


### Retained native16 and first source acceptance — 2026-10-06

The normal-origin signed Release build passes. A separate normal-native16 restore bundle is saved and signature-verified before local-origin overwrite; executable SHA256 is 9bda39f3029f3635e01383ec24a0ca8e104706fddbe0dadc16087fdb540119a8. Its in-place install/launch preserves one saved account and strict16/16. Metadata-only checks reproduce the original exact selected-column hashes: lineage, older pending obligation and frozen0→2/two-member window all match the pre-upgrade baseline. No account reset/relink/uninstall or source history request occurs. Observer015 is activated by this bundle, but no history notice delivery is claimed.

One ordinary composer Send of a labelled disposable synthetic message creates exactly one durable outbox row: source_confirmed, dispatch_started=1, ordinal1, unbound. The app labels it Accepted by WhatsApp with local submission time and clears the unchanged draft. It creates no canonical observation or AI-qualified SourceRef. Web displays a corresponding new outgoing delivered row, but its body remains Waiting for this message. Independent Web transmission to the contact reports not sent, and a distinct labelled self-chat fixture remains Pending even after tab reload. These are unresolved source/Web results; neither plaintext delivery nor an app/SDK bug is inferred. The contact and self fixtures are not counted as native observations.

The local-origin signed Release build also passes and updates the same app in place. Ordinary UI restores the saved account and accepted bubble; the full outbox hash exactly matches the pre-install row, with no new command/redispatch. All three old-state hashes still match, native events remain2 and the old pending batch remains1. Explicit Reply selection resolves the exact old mapped message and Cancel clears the reply; no reply is transmitted while source health is unresolved.

Sol verifies that the reviewed direct call matches the maintained converter/send path. The pinned library encrypts separate copies for linked devices and can skip an individual encryption failure while receiving a server ACK. Web's failures in both chats make Web-wide stale transport a leading hypothesis, not a diagnosis. Root requests a primary-phone read-only comparison of the already accepted message and Linked devices, without retry/reset. A fresh correct-host Safari request to the live local TLS service visibly rejects the untrusted certificate; the warning is not bypassed. Installation/full trust of the exact one-day profile awaits required action-time confirmation. Local harness remains fake, provider calls0 and spend0; real model phase and complete memory/calendar/suggestion flow are not yet exercised.
