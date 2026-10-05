# Native send route proof

Status: selected offline characterization complete; supported application send/lifetime proposal remains under senior review. Principal selected A under Plan006/C77; no application send API/configuration change approved. Prepared 2026-10-01, Asia/Kuala_Lumpur. Apply mobile-connectors and acceptance-evidence. The unusual reserved application prefix/text restriction requires explicit owner approval before adoption; a positive global buffer requires separate callback/lifetime review.

## Actual gap

2026-10-06 continuation: [Plan047](047-whatsapp-post-link-flow.md) records the historical public-handler proof and principal-selected A2 candidate: maintained converter/lifecycle/inbound plus direct SendMessage on the exact captured underlying client, outbox-only ACK status and trusted own-echo association. The ignored A2 race proof passes 22 tests/25 subcases; both affected Go packages pass. Complete native16/status/draft/UI adoption remains owner-gated after engineering review. This continuation preserves the route failures recorded here and does not authorize source sends or dependency patches.

RecentConversation is read-only. Composer and DraftStore have no application caller; the native module has no send export. The existing ClaimSend/BeginSendDispatch store and LocalSendCommand contract are prerequisites, not a usable sender. A draft-only editor with no real sender would leave the intended first flow incomplete. Investigate the maintained public BridgeV2 route before exposing Send.

## Resolved offline work

1. Inspect the pinned public source and actual adapter, without changing application/dependency code: `messenger/modules/connector-runtime/go/localmatrix/queue_test.go`, `connector.go`, `store.go`, `mobile/runtime.go`, and the exact cached Mautrix/WhatsApp/Meta modules selected by go.mod/go.sum. Trace QueueMatrixEvent, owner/login/portal selection, transaction ID generation, source result/mapping/status ordering and shutdown. Keep deprecated Portal.Internal outside any proposed application route.

2. Preserve a finite offline public-queue probe in ignored `docs/scratch/native-send-route-proof/`, with a Go overlay or temporary test file and synthetic local SQLite only. Reuse the current fixture's actual local MatrixConnector/public Bridge/finite NetworkAPI fake. No production mode, native injection/export, real source account or network request. Candidate existing configuration is CommandPrefix containing NUL, which the Go send validator already rejects in user text; this is a proposal, not an application change. Its use needs principal review for convention and the corresponding future TS boundary.

   ```go
   // Candidate configuration in the offline fixture only:
   config.CommandPrefix = "\x00"
   config.PortalEventBuffer = 0
   evt.ID = id.EventID(database.NetworkTxnMXIDPrefix + string(rawTxn))
   evt.Unsigned.TransactionID = string(rawTxn)
   result := bridge.QueueMatrixEvent(ctx, evt)
   // Assert exact literal body, raw txn, portal receiver and persisted mapping.
   ```

   Verify plain literal !bridge text and explicit reply text containing quote-shaped lines remain unchanged through the public route. Keep plain MsgText without manufactured HTML fallback or per-message profile metadata. Reject foreign rooms/receiver, missing/wrong owner/login and ambiguous/foreign reply mapping in the future boundary; don't infer these checks from a deprecated direct-handler success.

3. Isolate a fake same-portal synchronous source echo in a bounded subprocess. Record the observed buffer0 reentry stall and preserve the stack/log. Kill only that disposable probe process through its test timeout. Do not leave a blocked goroutine in a passing suite or add a production timeout/retry to hide it. A five-second timeout does not establish indefinite deadlock: pinned handleSingleEventWithDelayLogging normally backgrounds after configured thirty-second ticks, returns Success/Queued/ErrHandlerBackgrounded and releases the queue lock while a callback may remain active. Do not change timeout globals or PanicOnStuckEvent to produce a passing fixture. Trace WA ACK and own-message event routing and Meta/Instagram completion independently; do not claim the sole send-response path is blocked without evidence.

4. If positive portal buffering is considered, treat it as a separate behavior choice: queue return is not local durable persistence; every current inbound/delete/history callback assumption needs regression review. Do not change a bridge-wide buffer as incidental tuning. If the supported current route cannot preserve required semantics, record concrete alternatives for the principal rather than build a bypass around Internal or replicate the bridge.

5. Resolve exact outbox status before a send API proposal. ClaimSend replay uses the originally persisted transaction/event pair; BeginSendDispatch permits one never-started queued command. Restart after that marker is outcome_unknown with no automatic resend. Queue success alone cannot confirm a send: the pinned handler reports success even after mapping insert failure. A future callback must correlate exact room/event/raw transaction/outbox identity and independently verify the exact persisted source mapping before source_confirmed. Missing/uncertain mapping remains unknown, not retryable authorization.

6. Resolve runtime lifetime. Current Close stops Bridge with a deadline and closes SQLite. A future operation must release runtime.mu before source IO, cancel/wait for accepted work before database close, preserve unknown outcomes and reject stale handles. No source call may outlive DB custody or reacquire a new generation to make an old result current. This needs a concrete file/snippet implementation plan and principal consensus; this discovery does not add an unused executor or send bridge.

7. Save the dated primary-source findings and actual offline results, then send only the resolved issue and pickable options to the principal. Proceed with conventional implementation only after a full reviewed plan. An out-of-convention trust/compatibility/cleanup exception still needs the owner's explicit decision. Keep local/iOS-only validation and no real sends.

## Reviewed offline evidence matrix

Use the same preserved Go overlay and finite synthetic SQLite/fake NetworkAPI under `docs/scratch/native-send-route-proof/`. Compare baseline buffer0 with experimental capacity64; the existing capacity1 available-slot probe is historical evidence, not the selected experimental matrix or an application limit. A fixture manifest records exact config, subprocess command/deadline, scenario and expected observation boundary. Preserve identified logs for each child. No native rebuild, timeout-global/AsyncEvents change or dependency edit.

| Case | Exact evidence to collect |
| --- | --- |
| Literal/reply/scope | Public QueueMatrixEvent preserves plain !bridge and quote-shaped explicit reply, owner/room/receiver/raw-txn correlation and exact mapped source target. Foreign room and wrong/missing login remain failures. |
| Queued before persistence | Hold the fake handler at a channel barrier. Record submitted, entered-handler, queue returned, persisted mapping/tombstone and terminal callback independently. Queued while held must not certify persistence or source acceptance. |
| Mapping insertion failure | Fail the exact outbound mapping insert while the fake returns a source result. Record public result/status separately from absent mapping; neither success/status alone is source_confirmed. |
| One synchronous echo | With room in capacity64, record echo queue return and eventual mapping/tombstone identity/order. Compare the isolated five-second baseline stall, with upstream backgrounding boundary explicitly unobserved. |
| Same-portal saturation | Hold one executing handler, fill exactly64 queued entries and attempt another synchronous enqueue. Record outstanding running/backgrounded work separately from channel entries, ctx cancellation and deadline. Timeout/killed child is stall evidence, not successful backpressure recovery. |
| Independent portal | Hold/saturate one portal while another exact portal/login receives finite work. Record whether the second can enter/persist independently; don't infer global reservation or source-client concurrency safety. |
| Plan020 removals | Buffered fixture: queue return precedes tombstone persistence; first write failure leaves body/mapping outcomes honest; committed-first-part/later failure preserves parent tombstone; reread suppression and exact replay. Retain generic-queue versus trusted-pinned-producer account provenance distinction. |
| History | Trace callback/cursor/source-cleanup order from existing offline history fixture/source. Queued is neither accepted per-part history disposition nor cursor/source ACK; preserve disabled history-route gates. |
| Shutdown | Finite isolated subprocesses distinguish Bridge.StopWithTimeout, portal deletion, handler release and DB still open. Record still-running callbacks after stop deadline; full queue waits on channel/portal.deleted/timer and ignores ctx.Done. Never use DB close to manufacture cancellation or call a killed child a successful drain. |

The reusable probe fake protects counters/snapshots across handlers or records transitions through channels; do not race the existing unsynchronized fixture API slices. SQL inspection establishes persisted state after the corresponding explicit barrier. The senior coordinates nonoverlapping ignored probe artifacts with Luna agents, while root reviews evidence and writes the next full implementation proposal if justified.

## Evidence correction

The initial five-second echo probe was described as a deadlock. Principal inspection identified the upstream backgrounding boundary; [the research note](../research/2026-10-01T06-55-51.native-public-send-queue-proof.md) visibly corrects that stronger claim to a bounded reentry stall. No runtime timeout/configuration repair follows from the correction.

## Completed offline matrix

Root inspected the ignored probe sources, overlays, manifests and logs on 2026-10-01. The selected capacity64 cases pass; the baseline five-second buffer0 stall remains an expected timeout artifact, not a passing test. The tracked application and canonical suite are unchanged.

- Literal/reply/scope probes preserve plain text and transaction identity. Foreign room/sender and missing exact receiver login do not call the fake source. A same-receiver reply mapping from another portal does reach the fake source, so the future native boundary must reject that target before outbox admission.
- Admission/status: two tests pass normally and with `-race`. A held handler permits a Queued return before mapping/status persistence. An injected mapping INSERT failure leaves SUCCESS status with no mapping after one synthetic source result. Neither Queued nor SUCCESS alone can confirm the outbox.
- One available-slot capacity64 echo passes: both public enqueues return Queued, followed by exact outbound mapping and owner/account/portal-matched local echo persistence after barriers. This does not cover saturation or real source acceptance.
- Saturation/lifetime: three isolated child scenarios pass within twelve-second deadlines. One executing callback plus64 queued entries blocks the next enqueue; caller context cancellation does not release it during the observed200ms. Another portal enters independently. Releasing the held handler allows enqueue. StopWithTimeout250ms returns at252ms with the callback still running; portal cancellation makes overflow Ignored. No additional queued callback enters after release in this run, but the pinned event-loop select does not guarantee that across schedules. Portal.Delete likewise returns while the callback is held; it completes only after explicit release, with SQLite still open. These are not drain/cancellation proofs.
- Plan020: four buffered removal tests pass. Before barrier release Queued coexists with visible body/no tombstone; after commit a fresh read suppresses body and direct store replay preserves ID/cursor. First-write failure leaves body/no tombstone while Bridge removes mapping. Later-part failure preserves the first tombstone. Consistent foreign-login input retains the existing provenance limitation. No durable source retry/ACK is proved.
- History source/fixture review finds no enabled app route. Successful callback/cursor advancement can coexist with a missing expected part under cutoff, and buffered remote enqueue precedes storage. The pinned WhatsApp on-demand path ignores the backfill result before source cleanup; preserve this later history gate.

Evidence is under ignored `docs/scratch/native-send-route-proof/`, including `admission-status/capacity64-test.log`, `send-public-capacity64-echo.log`, `queue-lifetime/queue-lifetime-matrix.log` and `removals/2026-10-01-capacity64-removal.log`. No source account, native/UI mutation, provider, Turso or Fly call occurred. A finite queue and current Close are insufficient grounds to enable Send. Continue independent Plan006 work while the senior prepares a complete supported route or concrete decision gate.

## Existing gates

Senior/principal review retains the current configuration and Send gate. Unresolved alternatives are: A, reserved NUL with buffer0 plus reviewed reentry/source-ACK, outbox and drain semantics; B, reserved NUL with a positive buffer only alongside durable inbound disposition/ACK and shutdown protocols; C, an evidenced maintained public command-safe dispatch/completion API with a separately reviewed dependency decision. A prefix alone resolves none of the completion/reply/lifetime issues. No owner choice is useful before a complete adoptable application plan. Do not reject literal !bridge, enable buffer64 or use Internal/direct NetworkAPI as an intermediate product route.

- Original source ACK/correlation, successful native send/reply, echo/order/restart behavior, real account restoration and source-level acceptance remain unproved.
- No DraftStore owner binding or lifetime policy is changed here. No fake Send callback or placeholder suggestion generation is mounted.
- Ingest normalization/account terminal receipts/Fly reset and group suggestion/cache authorization remain the separate gates recorded in Plans006/007/023. This route proof does not waive them.
