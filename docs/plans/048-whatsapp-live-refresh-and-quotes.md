# WhatsApp foreground updates and quoted replies

Status: **Event-driven chat fixes implemented and live iOS flow verified; real app AI proof remains open**. 2026-10-06, Asia/Kuala_Lumpur. Continues Plan047; the full foreground AI flow remains the acceptance target. The owner declines the prior certificate/phone handoffs and prohibits network-layer inspection. Investigate source, ordinary UI and owned local state. C92 authorizes paid AI validation; preserve usage records without reopening the historical initial allowance gate.

## Confirmed defects and references

Use current mobile-connectors, messenger-ui, runtime-performance and acceptance-evidence skills; current MessengerHome/RecentConversation/localmatrix send paths and the pinned maintained converter remain the approved Plan047 references. No credential import, source reset, uncertain resend, dependency patch, traffic capture or new certificate trust is part of these fixes.

- Home reads bounded latest pages only on mount/scope/manual refresh. AppState currently refreshes paid-group state, not local chats.
- The selected conversation reads local events only on manual Refresh. Calling Home's refreshSample periodically would close the conversation and invalidate paid preparation.
- Incoming WhatsApp quoted-message metadata omits PartID. The UI matches only exact part keys, so an omitted part fails to resolve an otherwise uniquely observed target with empty part. Native send selection already applies a unique-part rule; retain its strict mapping/current-revision checks.
- Incoming replies can target source-accepted outbox-only messages. Their text is visible in saved sends but there is no canonical event to group under. This requires exact native source-ID correlation and a reviewed bounded display extension; never create a canonical event/time/AI qualification from ACK.

## Implementation order and code fit

1. **Event-driven native change seam**: the owner rejects polling. Mautrix already receives source events and persists through the owner-local Intent/Store. Expose content-free committed-change notifications to Expo/React Native, with exact connection/generation identity, bounded/coalesced delivery and owned listener shutdown. Find the maintained mapping-completion boundary before choosing the callback placement; do not emit a fake canonical event, create a second source client or modify dependencies. Sol reviews the concrete bridge/lifecycle proposal before the planning sibling receives it. Resolve native interface, Swift/Kotlin emitter and ArkType payload paths/snippets before application code.

2. **messenger/src/features/chats/MessengerHome.tsx** and **messenger/src/features/conversation/RecentConversation.tsx**: subscribe to that native change event; use existing bounded local SQL reads on changes, initial subscription and foreground resume. No periodic timer, heartbeat or page polling. Coalesce changes while a read is in flight, then drain one dirty reread; reject old scope/generation and background/unmounted publication. Keep the open chat/draft/paid preparation stable and retain explicit older-page navigation. The root's preliminary uncommitted Home polling hunk is removed in full; it was never built or installed.

3. **messenger/src/data/reply-groups.ts** and **tests/messenger/reply-groups.test.ts**: preserve exact part matching when the source quote supplies a part. If omitted, resolve only one uniquely observed target under sourceParentKey, keeping account/chat/realm isolation, duplicate/self/ambiguous denials. Map the resolved edge under the actual target's sourcePartKey; never mutate its SourceMessageRef or pick an arbitrary multipart target.

   ```ts
   const candidates =
     reply.replyTo.partId === undefined
       ? parents.get(sourceParentKey(reply.replyTo))
       : parts.get(sourcePartKey(reply.replyTo));
   // Exactly one candidate; attach under that actual observed target key.
   ```

4. **Exact outbox quote display**: Sol audits native IDs and the existing ReadLocalReplyTarget/status contract. Only a concrete bounded extension with exact current-lineage/owner/chat/sender/raw-ID correlation goes to the planning sibling. This may resolve quoted display for ACK-only sends without authorizing outbound replies to nonexistent mappings. Application adoption follows engineering consensus within the owner's API-implementation authorization. Record resolved files/DTO/snippets before implementing this extension.

5. Verify focused reply identity cases and actual foreground UI behavior: send distinct labelled fixtures through the authorized Web test chat, observe them in the app without Refresh, keep a draft across arrival, and verify actual quote text/resolution. Exercise background/resume, selected conversation and chat-list updates, with bounded reads and no overlapping or stale commits. Run required lint/types/lint fixtures; repeat broader gates only for concrete affected risks.

6. Continue Plan047 memory/calendar and real suggestion Use/edit/explicit Send through a secure transport consistent with the declined trust changes. No traffic capture or weakened certificate validation. The model credit arrangement is not treated as a blocker. Preserve old obligation, all source sessions and native16 restoration ability; keep proof boundaries current and commit local approved fixes.

## Resolved native and UI structure for engineering review

Sol reviewed these choices; the principal sibling endorsed both public boundary additions under C77 on 2026-10-06. Current implementation and pinned APIs are approved references. Implement within the owner's inline API authorization and request Sol's actual-diff review.

1. `packages/contracts/src/connector.ts` adds strict content-free `LocalConnectorChange` and changes the existing `LocalReplyTarget` result to a discriminated union. The envelope preserves the requested source; only an observed event supplies an actual source/revision for reply selection.

   ```ts
   type LocalConnectorChange = {
     version: 1;
     network: SourceNetwork;
     connectionId: string;
     generation: string;
   };
   type ReplyDisplay =
     | { kind: "observed"; event: LocalConnectorEvent; canReply: boolean }
     | { kind: "accepted_local_send"; commandId: string; text: string }
     | { kind: "unavailable" };
   ```

2. `messenger/modules/connector-runtime/go/mobile/local_changes.go` owns `LocalChangeSink.OnLocalChange(network, connectionID, generation string)`, `Runtime.SetLocalChangeSink`, capacity-one dirty/stop/done channels and callback delivery outside runtime/DB/source locks. `runtime.go` starts it before the maintained bridge, passes its nonblocking signal to the Store/source and cancels/drains it during Close before CloseComplete. `localmatrix/store.go` calls the registered nonblocking notifier only after successful SaveInbound/SaveRemoval commit; `localmatrix/send.go` also signals durably established send status. No content or authoritative sequence is emitted.

   ```go
   select { case runtime.changeDirty <- struct{}{}: default: }
   // Owned goroutine invokes sink with immutable Runtime identity; shutdown drains it.
   ```

3. `mobile/whatsapp_source.go` registers a second public source handler after maintained LoadUserLogin, independently of the optional history observer. It signals after successful ordinary message/removal processing; exact capture version fences reload. Handler removal happens outside dispatch/first-party locks on reload and Close. Capture snapshots include retained non-AD own PN/LID JIDs, without another client or source lookup. The pinned portal's exceptional five-minute stuck-handler path can persist mapping after the source-completion pulse; local commit still invalidates visible content, and attach/resume catches up mapping. Do not claim every mapping completion is synchronously observable.

4. `ios/ConnectorRuntimeModule.swift` and `android/.../ConnectorRuntimeModule.kt` declare `Events("onLocalChange")`. Each owned RuntimeSlot retains its sink. Sink schedules a coalesced main-thread emission, rechecks that exact slot is active, and clears its scheduled bit before emitting. Closing/retired slots cannot emit. `messenger/modules/connector-runtime/index.ts` types addListener; `messenger/src/connectors/runtime.ts` validates the ArkType event and exact connection before invoking a caller callback.

5. `localmatrix/send.go` adds `ReadReplyDisplay` in one Bridge read transaction. Current local observation (including off-page) wins; removed, ambiguous parts and mismatched requested revisions return unavailable. Mapping controls `canReply` only. With no local observation/removal, native-verified own-sender raw ID may identify a current-lineage, source-confirmed, started, unbound local outbox command. The saved text remains noncanonical. `mobile/send.go` uses maintained `waid.ParseMessageID` and exact retained own PN/LID + portal before passing that raw ID; projects the result into the contract. Existing ReadReplyTarget/send admission remains unchanged.

6. `MessengerHome.tsx` subscribes before its initial bounded reads; events and foreground resume mark one dirty read. It silently replaces only head samples while list is visible; selected conversation has its own subscription. Preserve explicit older page depths and paid preparation scope. `RecentConversation.tsx` separates latest head from older navigation, drains dirty changes without overlapping reads, refreshes saved sends, and does not reset drafts/group/suggestion state. Unresolved explicit quote refs are looked up at most sixteen per page; old generation/page results are discarded. Render observed quote text or saved local quote text with the correct provenance; only observed mapped targets can be selected for sending.

7. Focused tests cover commit-before-pulse, rollback/no pulse, coalescing during delivery, shutdown/reload identity, omitted part/ambiguity, exact own PN/LID ACK correlation, stale lineage, bound echo and removal suppression. iOS simulator proof then verifies external incoming message and quote appear without Refresh, retained draft, background/resume and explicit send. Required lint/types/lint-fixture checks and affected Go packages follow. No optional full suite until a concrete additional risk requires it.

### Principal review refinements

- Notify every durable outbox state affecting display: queue/dispatch marker, known pre-marker failure, started unknown, confirmed and echo binding. An uncertain commit only signals after exact durable read establishes its state. Reads never notify.
- A requested explicit revision must match. A quote with no revision may display the current observed revision; Reply stores the returned actual event.source, and Send revalidates through unchanged strict admission.
- ACK-only fallback rejects invented part/revision, requires canonical round-trip maintained ID validation and checks both retained own PN/LID full message-ID forms for existing observation/removal before displaying saved command text. Native local identity reads do not require an online connection.
- Native and JS reply result ceiling is 262,144 encoded UTF-8 bytes, covering existing 32,000-byte text with JSON escaping. UI deduplicates at most sixteen full unresolved request identities, discards stale results, invalidates on local changes and exposes remaining resolution limits.
- Background/in-flight changes stay dirty for resume. A valid read is not repeatedly cancelled on incoming pulses. Old-generation queued native deliveries recheck exact slot/runtime identity. Intentional older navigation remains visible with a new-arrival indication.
- Current Web UI now displays/decrypts the earlier agent send and owner test replies. The previous phone/source-health hypothesis is resolved by ordinary UI evidence; no phone handoff is needed. Full AI proof remains open and uses the owner's current paid testing authorization without a new allowance approval gate.

## Execution evidence — 2026-10-06

Root implemented the reviewed changes. Sol's actual-diff review found and then verified fixes for initial account-window merging, paid-chat opening during arrival, dirty state after failed reads and saved-send read ordering; no remaining source blocker was found. A test-only wrapper around the maintained Matrix API proves local commit precedes its pulse, successful mapping precedes the appended source pulse, and a handler failure after commit retains the local event/pulse without inventing mapping. No SDK code is changed.

- Required lint, root/mobile types and lint fixtures **6/192** pass. Focused contracts/runtime/reply grouping **38/396** and separate draft/recent/reply **28/112** pass. Affected Go mobile/localmatrix packages pass; notifier commit/rollback/coalescing/Close and exact PN/LID/lineage/quote cases pass. The producer fixture passes three repetitions. These are local/source proofs, not Android or physical-device proof.
- Simulator-only arm64 binding and signed iOS26.5 Release build pass. CocoaPods regeneration resolves the stale simulator slice reference without a dependency/copy-script patch. In-place install/launch preserves exact content-free lineage, old pending batch/members, frozen window and existing outbox hashes. Native schema remains16.
- Without tapping Refresh, labelled Web message048A becomes native sequence10 in the open app chat, retaining draft048D. Explicit Reply selects that observed mapped source; explicit Send accepts048D. Web shows the correct quote and delivered send. Web quote048B becomes sequence11 and automatically displays the exact saved app-send text.
- Chat-list preview automatically updates for048C/sequence12. Message048E sent while the app is backgrounded appears on ordinary foreground resume as sequence13. These are real linked-account Web sends through the authorized test conversation, not evidence of a second sender account or background push delivery. The existing peer quote also resolves to its saved target text.
- App relaunch PID58366 retains six outbox rows and thirteen source observations. Exact lineage, pending-batch/member, window and full outbox hashes match before/after relaunch; no redispatch or lost accepted send is observed. Ordinary UI shows the saved accepted reply, resolved quote and disabled empty Send. Private screenshots/state hashes stay in ignored scratch or owned temporary files.
- Final affected Go mobile/localmatrix checks and full existing application-format check pass after the producer-read assertions. The matching event-enabled normal-origin Release build/signature check passes; its private restoration artifact and executable hash are recorded in ignored scratch. The older normal native16 bundle remains preserved separately.
- Local commit `5c3110b` records these approved chat fixes. The matching normal-origin event build is restored in place and launched PID66771. Exact retained-state hashes still match. Ordinary UI shows one saved account, two chats, thirteen observations and the resolved synthetic quote, with an empty composer. The untrusted Plan047 fixture remains unchanged in fake mode, zero paid/fake calls; its state is not used as AI proof.

Full history, actual older-page arrival at more than forty observations, Android, physical notifications, private wand and other networks remain later proofs. No new trust, reset/relink, traffic capture, provider call or infrastructure spend occurred during these chat checks.

## Historical public-domain transport route (superseded for this Simulator)

**Superseded for this Simulator by C93/Plan054 on2026-10-06:** the owner selects persistent local self-signed trust, now installed and verified through restart with retained paired state. The following public-domain route remains the historical proposal; its missing-resource question no longer blocks this local app flow.

At this earlier checkpoint, the principal selected operator-owned publicly trusted TLS with private/local resolution. [Let's Encrypt DNS-01 documentation](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge), checked 2026-10-06, supports certificate validation when the application webserver is not publicly exposed. This historical route was not implemented. C93/Plan054 later verified ordinary Safari trust for the exact local Simulator endpoints; app/Bun end-to-end AI transport remains unverified.

A bounded project/owned-fixture inventory finds only the three supplied provider/Fly/Turso environment names and one-day self-issued loopback certificates. No public-trust certificate, confirmed owned domain, DNS credentials or authorized DNS zone is established. The repository/Fly app names do not prove domain ownership. Owner input is needed only for that missing resource, not another architecture approval.

### File-level fixture plan for Sol review before mutation

1. Owner confirms an already-owned domain. Recommended names, conditional on ownership of `telephone.computer`: `control.local.telephone.computer` and `ingest.local.telephone.computer`. Exact HTTPS origins use fresh ports52559/52560. No public listener or hosting service is added.
2. Prefer supplied existing valid chains/keys. Otherwise authorize only DNS-01 TXT writes at `_acme-challenge.control.local.telephone.computer` and `_acme-challenge.ingest.local.telephone.computer` for issuance. Preserve every unrelated record; remove only exact new challenge values afterward. DNS/issuance credentials stay operator-side and ignored. Certificate issuance may disclose these hostnames in public certificate-transparency logs.
3. Store fixture chains/keys below a new owned0700 `/private/tmp/telephone-plan048-public-tls/`, key mode0600. Review actual expiry/SAN/chain first. Add exact temporary private host resolution to127.0.0.1 for both names and verify the host and Simulator resolve them ordinarily. Record original resolution config for exact restoration; do not mutate DNS A/AAAA records or expose listeners unless separately selected.
4. Sol's file review confirms `docs/scratch/plan047-retained-local.ts` creates fresh control/auth/group identities on every start; it is not a resumable fixture. Keep that running fixture and its files unchanged. Adapt a separate ignored `docs/scratch/plan048-retained-local.ts` from that reviewed reference: exact new origins, fresh server identities, chain/key paths, startup SAN/listener assertions and ordinary provider/server trust configuration. Align the direct `createControlAuth(controlDb, controlOrigin, ...)` argument and existing `INGEST_CONTROL_ORIGIN`, `INGEST_ORIGIN`, `INGEST_TLS_CERT_PATH`/`INGEST_TLS_KEY_PATH`. No new production flag/API or TLS exception.

   ```ts
   const controlOrigin = "https://control.local.telephone.computer:52559";
   const workerOrigin = "https://ingest.local.telephone.computer:52560";
   // Existing distinct-host worker admission and credential/auth fences remain.
   ```

5. Preserve the old fixture's control identities/files and native older obligations. The new fixture is an explicitly separate fresh server scope, not recovery/completion of the older pending upload. Save a matching current native16 normal-origin bundle, then rebuild the same app with existing build-time `EXPO_PUBLIC_CONTROL_URL`. Prove ordinary correct-host trust and wrong-host denial without a profile or interstitial bypass.
6. Run the finite fresh-scope fake-provider flow first, then authorized real extraction/classification/common suggestion. Verify actual memories/calendar/ALL/native ACK and Use/edit/explicit Send/relaunch. Record bounded provider usage. Drain only owned fixtures, preserve required replay state, restore exact private-resolution additions and matching normal native16 app. Local cleanup does not prove Fly worker/volume destruction.

No arbitrary tunnel, third-party TLS termination, fresh device root, raw upload injection or weakened transport is selected. Independent backend/provider validation continues while this resource question is pending.

## Finite independent paid pipeline proof — reviewed scope

Sol approves one ignored `docs/scratch/plan048-live-provider.test.ts`, derived from the existing `tests/integration/observed-work-path.test.ts` fixture/GoStore/upload-builder helpers. Canonical tests and production code remain unchanged. The root owns paid dispatch; a Luna may prepare the mechanical test copy. Only one test runs, with two synthetic observations describing a date range, its correction and an explicit response request. Production extraction, classification, group suggestion, immutable receipts and native Store ACK are the exercised paths. No retained source account or app transport is used; this proof cannot close paired-app acceptance.

1. Copy only needed fixture/helpers and one bounded test into ignored scratch; keep same repository-relative imports. Remove provider-input capture from the copied transport. Protect exact owned temporary directories/files0700/0600 and reuse the owned offline Go cache. The existing test's CA is explicit Bun test-client trust, not a Simulator trust change or TLS bypass.
2. Replace only the copied fake Responses transport with an exact `https://api.openai.com/v1/responses` transport reading the operator key inside the worker process. Strip the key from Bun child/Go environment snapshots. Enforce six total calls, at most two of each existing format, Luna/store:false/no tools/stream/background, existing adapter token/byte ceilings and no retry. Keep ordinary provider TLS.
3. Before every paid request, persist a content-free started/unknown entry to ignored0600 `docs/scratch/plan048-live-provider-usage.json`. After bounded response consumption, record HTTP/completion state and validated token counts. Preserve the earlier31 known-call estimate and one unknown-call accounting; the old monetary cap is not an approval gate.
4. Record actual extraction outcomes, immutable memory/calendar heads and links, replyability, common-read state, terminal/Store ACK, call order and usage. Generated wording is neither logged nor compared with a fake fixed answer. A valid no-candidate/not-replyable result is reported accurately. No automatic rerun or invented derived state follows an unproductive/failing result.
5. Preserve the production upload socket's total30s deadline and provider20s bounds. Increasing a test wrapper does not extend that grant. If real model latency exhausts it, retain the observed failure/unknown usage and request Sol diagnosis before a concrete principal proposal. Finally drain owned services/DBs/sockets and remove only owned synthetic scratch; retain the content-free usage/result report outside it. Local teardown is not a Fly reset proof.

### Paid execution and diagnosis gate

One paid attempt ran from the reviewed ignored fixture. All **four** dispatched Luna responses returned HTTP200/completed with known usage: **3,169 input / 583 output tokens** total. Prior31 known calls and one unknown-call hold remain recorded separately. No automatic retry, fifth call or unknown new usage occurred.

Actual production storage commits **two memories / two source citations / two linked calendar entries**, one memory supersession, one calendar predecessor and one active head of each kind. One classification reaches durable replyability state. Neither common suggestion nor batch terminal is committed; the upload-result receipt is saved, which is distinct from final ALL/native terminal ACK. The one test fails truthfully, and owned synthetic services/DBs/scratch drain and clean up. Content-free usage/result evidence stays ignored. This is successful real extraction/calendar evidence and an incomplete pipeline, not full app acceptance.

The generic `Ingest source admission failed` log catches any observed-work exception and does not identify a source verdict. Sol/source review finds a concrete earlier client boundary: `messenger/src/data/ingest.ts` polls terminal reads at most ten times with1500ms pauses, then returns `received` and closes the context responder even while the worker's30s grant remains. Four measured model calls alone take14.721s. A delayed fake-provider replay is selected to test this causal path without spending or changing production deadlines. Keep the scrubbed paid result; do not diagnose an upstream/model error from this generic log.

Proposed next engineering choice, pending offline proof and Sol/principal review: use the already owned WSS connection for a bounded completion hint, then one authoritative saved-terminal read/native ACK, with existing durable recovery for a lost hint. No HTTP terminal polling, authority extension, receipt fabrication or automatic funded redispatch. Also audit native body/subset sizing against the measured total work window; larger prepared windows must remain resumable without inventing a group-size limit or changing an older frozen pending batch. No application change to this pipeline gate is made before review.

The corrected delayed fake replay reproduces this partial state: two memories/calendar entries, one durable classification, no suggestions/terminal and a `received` client result while the next classification is pending. The initial fake run was invalid because its test telemetry variable was missing; it is not product evidence. [Plan049](049-ingest-completion-events.md) records the concrete event proposal and unchanged-deadline before/after acceptance gate. No further paid call has been made.
