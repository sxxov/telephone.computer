# S1-05 Mautrix mobile adapter — implementation proposal

Status: **approved and in progress**. Prepared 2026-09-28 for C74/C75 and the [Sprint 1 S1-05 gate](003-sprint-1-foundation-and-feasibility.md#approved-implementation--mautrix-mobile-adapter). This is the selected `mautrix/whatsapp` and `mautrix/meta` route. The former direct-library binding spike stays stopped. The C76 phone-number/device-code local initiation slice is implemented and has iOS Simulator and Go cancellation evidence; code issuance and account linking remain unproven.

**Current correction (C76, 2026-09-29):** device-code pairing is the primary WhatsApp flow. Dedicated native QR isolation/rendering has been removed. The implemented local attempt reaches the international phone-number prompt and cancels without submitting a number. This does not establish source code issuance or account linking.

## Why this component exists

The three pinned network connectors require `bridgev2.Bridge` and its Matrix-side contracts. The standalone `mxmain` binaries assume a Matrix service. C21/C54 instead require source links and keys on the phone. Implement one **in-process, device-local Matrix-side adapter** that makes `bridgev2`'s room/event abstractions durable local conversation operations. It must not start a homeserver, helper process, listener, or source-session backend. This is substantial Go/Swift/Kotlin code outside the current plain-TypeScript convention; the user's approval for this plan is recorded below.

The [pinned source audit](../research/2026-09-28T15-32-31.mautrix-v2609-mobile-seam-audit.md) and [method/custody findings](../research/2026-09-28T15-53-10.mautrix-mobile-adapter-and-custody.md) support the design. The user approved this out-of-convention implementation on 2026-09-28 (“lgtm”); implementation is in progress. Current Go tests/bindings, iOS connector Pod target, Android debug app build, and iOS 26.5 Release app build/install/launch pass. The user separately approved the persistent ArkType patch; frozen reapplication and three-network zero-account simulator checks pass. Debug full-app linking remains blocked. This does not establish physical-device proof, source-network behavior, credential-custody verification, or release readiness. The sibling review of the *device-local, versioned event/command contract direction* against plan 001/C72 is design context, not runtime evidence.

## Ownership and persistence

| Concern | Proposed authority and behavior | Proof required |
| --- | --- | --- |
| Linked source credentials | One bridge SQLite file per network on the phone; WhatsApp and Messenger device stores and Meta cookies/push keys stay there. Place the file and its WAL/temp files under iOS Data Protection in an app group or Android credential-encrypted app storage. Native opens it only after protected storage is available. Persistent session credentials/private keys stay native. C76 permits transient device pairing codes in the typed JS UI contract and removes dedicated native QR presentation requirements. | Lock/reboot, backup exclusion, logout/erase, app/extension concurrent access, and protected-file inspection on physical devices. If OS file protection does not satisfy U08, stop and review stronger encryption rather than quietly storing plaintext. |
| Local conversation | The same network DB contains bridge mappings and a small first-party normalized `local_event` table keyed by source identity/part/revision. It is the owner's retained text conversation store, not a second event archive. The local event row and its media handle are queryable through bounded native pages. | Crash between local event save and upstream bridge mapping, duplicate live/history delivery, edit/delete ordering, no resurrection, bounded page/replay, and account deletion. |
| Outgoing send | A native-owned `send_command` row is durable before an explicit send is injected through `Bridge.QueueMatrixEvent`. A stable command ID and local Matrix event ID reconcile status and source echo in either order. | Restart, retry after unknown outcome, echo-before-result and result-before-echo; distinguish queued, source-confirmed, retryable and permanent failure. Do not promise exactly-once sends. |
| Identity | Native maps `network` + verified source `UserLoginID` + `PortalKey.ID`/receiver to `CanonicalChatRef`; `networkid.MessageID`, optional exact multipart `partId`, and source revision map to `SourceMessageRef`. Omitted and explicitly empty `partId` values remain distinct. Matrix MXID/room/event IDs remain internal indexes. Device-local connection/generation is a separate routing handle. | Same account/chat across two linked phones, DM receiver collisions, cross-account send rejection, source edits and explicit reply-to links. Never use group ID or upload lease as send authority. |
| Media | Local opaque `mxc`/media handles reference owner-scoped, protected on-demand files. `GenerateContentURI` and upload/download methods persist resolvable records and enforce byte/type limits; pending sends/uploads pin their files until resolved. | Text plus one file per network, malformed/foreign/expired handles, cache eviction, extension access, large-file memory bounds. Never send filesystem paths or source credentials through JS. |
| Background | Native connector lifetime is independent of React mounts. Foreground resume reads durable event pages/cursors; notification relay and iOS NSE/Android delivery use the same protected local state where permitted. | Physical iOS and Android lifecycle matrix per network. Instagram currently exposes Web Push only; prove relay-to-native delivery rather than claiming direct APNs/FCM support. |

The local event/command API is **device-local only**. Its ArkType schema does not make an HTTP or WSS endpoint. Native `readEvents` pages are bound to network, linked account, connection ID, and generation; native rejects mismatched account/handle values before returning persisted events. The backend `UploadBinding` and group authorization remain unchanged. A later service API change still goes to the plan copilot under C72.

The sibling C72 review resolved multipart identity semantics for this shared contract: optional `partId` permits the empty string; omission is not normalized to empty. Preserve nil versus explicitly empty reply part IDs through Go/JSON and TypeScript. The device-local `SourceMessageRef` now carries `partId`, while the backend multipart migration and source-stable revision provenance remain open implementation gates. Do not claim end-to-end multipart deduplication or stable edit provenance until those backend pieces and tests exist.

## Required Matrix-side semantics

Every required interface method must have a meaningful implementation or a source-backed, explicitly failed capability path. A compile-only no-op implementation is unacceptable.

| Interface surface | Local meaning and first proof |
| --- | --- |
| `Init`, `Start`, `PreStop`, `Stop`, capabilities | Open/migrate/recover the protected network DB once per process, serialize lifecycle, start/stop bridge network logins; advertise batch/member features only when implemented. Test restart and failed open. |
| Ghost/user/bot intents and IDs | Deterministic internal identities scoped by bridge/network and local owner; `NewUserIntent` binds only the current native owner. Configure `bridgev2` permissions for that owner alone, since the default blocks login and send. No Matrix access token is minted or sent. Persist room/event/reaction ID mappings; avoid collisions across accounts and linked devices. |
| `SendBridgeStatus`, `SendMessageStatus` | Persist connection and command status, then wake the native event reader. No raw content or secrets in logs. Status is not a source send confirmation until the network path confirms it. |
| `GenerateContentURI`, `ParseContentURI`, media upload/download | Opaque local media index with validated owner/network/connection and cache lifetime. Stream to bounded native temp files; protect active send/upload files. Test source avatar/media and outgoing file paths. |
| Power/member queries, room create/delete/join/invite, profile/state/tag/mute | Persist a minimal owner-local room/user/state projection consumed by the bridge. No external Matrix membership or shared raw chat access is introduced. A call that cannot be represented fails visibly and blocks its feature. |
| `MatrixAPI.SendMessage`, `SendState`, `GetEvent` | Translate incoming bridge-converted events into idempotent local rows with durable local sequence, source ID plus multipart part ID, source revision, source timestamp, explicit reply link, edits and deletes. Return a stable internal event ID only after local persistence succeeds. `GetEvent` resolves that ID from the same DB. Preserve nil versus explicit-empty multipart reply parts. Backend multipart migration and source-stable revision provenance remain open; local event identity alone does not establish cross-backend revision stability. |
| Read/unread/typing/receipts | Persist local read state and forward supported source operations through bridgev2; differentiate local display state from a confirmed source receipt. Unsupported source behavior is exposed as capability failure. |
| `BatchSend`, deterministic IDs | Either atomically persist a bounded batch with ordered IDs or report the capability as false and prove the bridge's per-event backfill path. The no-batch branch still needs complete resumable history coverage reporting. |

The bridge may first write a local normalized event and then write its own `message` mapping. Make the local event idempotent by source message/part/revision and return the same internal event ID on replay; verify crash recovery at this seam. Source revisions and remote chronology must remain distinct from local sequence and observation time. Do not infer a reply-to link from timing or nearby text.

## Resolved file tree and code fit

Create only these responsibilities for the first WhatsApp path; add Messenger and Instagram through their separate connector constructors after the common adapter passes. Do not copy upstream source into the repository or create an empty framework.

```text
packages/contracts/
  package.json                              export ./connector
  src/connector.ts                          versioned bounded device-local envelopes
messenger/
  modules/connector-runtime/
    expo-module.config.json                 Expo local module registration
    index.ts                                typed native calls + ArkType validation
    ios/ConnectorRuntimeModule.swift        protected path, lifecycle, Expo API
    ios/ConnectorRuntime.podspec             generated framework linkage
    android/src/main/java/com/telephone/connectors/ConnectorRuntimeModule.kt
    android/build.gradle                     generated AAR linkage
    go/go.mod, go/go.sum                     pinned WhatsApp/Meta/mautrix modules
    go/mobile/runtime.go                    small gomobile-safe exported facade
    go/localmatrix/connector.go             MatrixConnector, identities, lifecycle
    go/localmatrix/intent.go                MatrixAPI, event/state/media semantics
    go/localmatrix/store.go                 local event/outbox/media tables and recovery
    scripts/build-mobile.sh                 reproducible target builds into root .build/
  src/connectors/runtime.ts                 app-facing connection and page operations
tests/contracts/connector.test.ts           malformed/version/identity bounds
```

The existing `packages/contracts/src/source.ts` stays the canonical source identity vocabulary. New `connector.ts` composes its types; it does not add Matrix IDs to those public references. Illustrative contract shape, with the exact bounded event union to be completed in the first code review:

```ts
import { type } from "arktype";
import { OpaqueId, SourceMessageRef } from "./source.js";

export const LocalMessageV1 = type({
  "+": "reject",
  version: "1",
  kind: "'message'",
  connectionId: OpaqueId,
  generation: OpaqueId,
  localSequence: type("string > 0").atMostLength(20),
  source: SourceMessageRef,
  text: type("string").atMostLength(32_000),
});
```

The current union includes messages, message changes, command state, and history coverage. Page results have fixed maximum count and byte limits; unknown versions/fields fail. `connectionId` is a local handle, while native validates the requested network, linked account, connection ID, and generation for each event-page read. Login may precede knowledge of the source account ID, so its progress variant cannot invent one. Optional multipart `partId` permits empty; omission remains distinct, including for reply references.

The Go core must persist before acknowledging the Matrix send. This is the code fit to be implemented, not a claim that the method already works:

```go
func (intent *LocalIntent) SendMessage(
    ctx context.Context, roomID id.RoomID, eventType event.Type,
    content *event.Content, extra *bridgev2.MatrixSendExtra,
) (*mautrix.RespSendEvent, error) {
    eventID, err := intent.store.SaveConvertedEvent(ctx, roomID, eventType, content, extra)
    if err != nil { return nil, err }
    return &mautrix.RespSendEvent{EventID: eventID}, nil
}
```

`SaveConvertedEvent` must use the verified source identity in `extra.MessageMeta`, persist an idempotent row, and return the same event ID on replay; `BatchSend` uses the same persistence semantics if it is enabled. The exported Go mobile facade accepts only binder-supported strings/bytes/integers and never exposes `bridgev2` structs to Swift/Kotlin. Native code supplies protected DB paths and bounded event pages; Expo's API forwards those pages to the typed TypeScript reader. The same ownership checks apply on both OSes. Add a config plugin and extension target only when notification work needs them; the local Expo module is autolinked.

The paired Expo methods expose bounded, durable reads; `runtime` is initialized with a path derived natively from protected app storage, never from JS. The exact generated Go bindings are filled in after the first target build:

```swift
AsyncFunction("readEvents") { (connectionId: String, after: String, limit: Int) async throws -> String in
  try await runtime.readEvents(connectionId: connectionId, after: after, limit: limit)
}
```

```kotlin
AsyncFunction("readEvents") { connectionId: String, after: String, limit: Int ->
  runtime.readEvents(connectionId, after, limit)
}
```

### WhatsApp device-code pairing — C76

The user's 2026-09-29 correction supersedes the reviewer's QR-isolation and native-presentation proposals. WhatsApp onboarding primarily uses a phone number and the linked-device pairing code. Show that code with ordinary React Native components. This is linking an existing WhatsApp account, not registering an account by SMS.

Remove the dedicated QR presentation slice: no custom Swift/Kotlin QR view, native-only QR/PNG getter, QR-image cache, PNG encoder promotion, QR-view wrapper, or QR-specific display observer/revision protocol is required. QR is not required for this implementation slice. Do not replace the removed presentation code with a native-only device-code renderer. Retain the actual on-device Mautrix connector and its protected session store.

The pairing code may cross the bounded typed native-to-JS contract into transient UI state. Persistent session credentials/private keys stay under the existing native storage policy. Do not put pairing material in durable event pages, logs, analytics or backend requests. Ordinary attempt identity, cancellation and stale-result checks still apply; they do not require a separate presentation subsystem.

Pinned upstream source exposes a `phone` flow: `Start` requests the phone number; `SubmitUserInput` requests a pairing code and returns a display-code step; `Wait` observes completion or a further source-required step. See the [source inspection and limits](../research/2026-09-29T01-32-13.whatsapp-device-code-direction.md). Unsupported source steps remain explicit capability gaps, not an excuse to restore the QR isolation slice.

The implementation agent owns this reconciliation in order:

1. Remove first-party QR-only views, PNG methods/cache, wrappers and corresponding tests; preserve reusable connector lifecycle fixes and prior QR research as historical evidence.
2. Implement bounded phone input and the `starting`, `phone_number_required`, `pairing_code_ready`, `linked` and `failed` results in `packages/contracts/src/connector.ts` and `tests/contracts/connector.test.ts`. Keep native-issued attempt identity, connection/generation checks, completion account identity and finite error codes. The pairing code is an explicit presentation field, not a serialized upstream step.
3. In `messenger/modules/connector-runtime/go/mobile/runtime.go`, select the pinned connector's phone flow and map the upstream input/display/completion steps. Use one attempt lifecycle; keep blocking work outside lifecycle locks. Handle cancellation, timeout, rate limits and unsupported authentication without automatic retries or silently replacing a linked account.
4. Adapt Swift/Kotlin module methods, `messenger/modules/connector-runtime/index.ts` and `messenger/src/connectors/runtime.ts` to that contract. In `messenger/App.tsx`, collect the number and display the pairing code/status/cancel control using React Native.
5. Current tests prove contract bounds, local start to `phone_number_required`, phone-input prompt and cancellation without submitting a number. Code issuance/link requires an authorized test account and deliberate phone submission; it remains an open acceptance gate. iOS Simulator is the current validation target; Android Simulator and physical-device evidence are deferred.

C72 reconciliation consensus: `startWhatsAppPhoneLogin(connectionId, generation)` starts the native attempt; `nextWhatsAppPhoneLoginStep(..., attemptId)` observes the states above; `submitWhatsAppPhoneNumber(..., attemptId, internationalPhoneNumber)` supplies the requested input; `cancelWhatsAppPhoneLogin(..., attemptId)` cancels. Accept submission only for the matching attempt awaiting phone input. This follows the pinned source flow and permits an input-request/cancel simulator proof without sending a phone number. Use these focused operations without a generic authentication framework.

Contract fit:

```ts
// A variant of the existing versioned login result, displayed directly by RN.
const codeReady = type({
  "+": "reject", version: "1", attemptId: OpaqueId,
  status: "'pairing_code_ready'", pairingCode: "0 < string <= 64",
});
// Submit accepts bounded phone input; all operations retain attempt ownership.
```

The previous QR initiation/cancellation simulator result remains historical evidence only. The reviewer-native QR/PNG recommendations are withdrawn; they are not active acceptance gates. Current phone-flow evidence reaches the international-number prompt and cancels before submission, both on iOS Simulator and through a local Go runtime test. Pairing-code issuance, real linking, duplicate-account replacement, additional source authentication, physical storage and background delivery remain unproven where not explicitly tested.

## Ordered implementation and evidence

1. **Approved implementation:** preserve the user's approval for the bounded in-process Go Matrix-side adapter, Expo Swift/Kotlin module, and protected per-network DB. Preserve the pinned C74 revisions. No hosted Matrix, helper process or credential migration is implied.
2. **Dependency and notice evidence:** Go 1.27.1 and `gomobile` are available in `/private/tmp`; `go list -deps -json ./mobile ./localmatrix` resolves 49 imported external module versions (652 package records, zero incomplete packages), and `go list -m all` resolves 80 selected modules plus the main module. A dated [mechanical graph/notice and build-artifact inventory](../research/2026-09-28T17-17-00.mautrix-native-dependency-build-evidence.md) records exact versions, root legal-file locations, cgo contents, and stale artifact status. One Beeper module has no scanned root/near-root legal file; retain this and the exact source/notice package as C75 review gates. No legal conclusion follows from the inventory.
3. **Storage and identity:** implement protected path opening, upstream migrations and the local event/outbox/media tables. Prove persistent session credentials/private keys stay native and pairing codes remain transient UI state without logging or backend upload. Map source IDs and local bridge IDs with collision and restart fixtures. Fail closed on unavailable protected storage.
4. **WhatsApp first:** use C76 device-code pairing in ordinary React Native UI; implement the complete Matrix-side interface with honest capabilities; link one authorized internal test account, durable live/history text, explicit reply links, send/echo and one media round trip. Current validation is iOS Simulator-only. iOS 26.5 Release build/install/launch passes with the user-approved tracked `@ark/schema@0.56.4` patch, which frozen-install checks confirm Bun reapplies. On the dedicated simulator, all three local runtimes open and reject unlinked synthetic accounts, including after app relaunch. This is zero-account local startup, guard, and DB-reopen evidence only; it proves no network login, history, send, or media. Debug app linking separately fails on `expo-dev-launcher` RN symbols. Defer Android Simulator and all physical-device proofs to later sprints. Android remains in MVP scope. [Current simulator/patch evidence](../research/2026-09-28T18-53-22.ios-release-arktype-hermes-gate.md).
5. **Messenger then Instagram:** instantiate the separate pinned connectors against the same adapter contract; prove each login, history, send/receive, media and source identity independently. Do not treat a pass on one network as proof for another.
6. **Background and relay:** test push registration and source catch-up by network, then OS notification handling in foreground/background/terminated states. Instagram's Web Push path needs relay proof. Keep the app/NSE/Android credential-store and DB lifecycle explicit; no foreground-only reduction.
7. **Verification/review:** run `bun run lint`, `bun run typecheck`, `bun test tests/lint`, root tests, contract/mobile typecheck and both native builds; inspect exact Go module/native graph and per-network device matrix. Update the ledger with pass/fail/unrun. Android Simulator and physical-device proofs are later-sprint gates, not waived acceptance. Fly reset remains deferred by C73; external distribution remains closed by C75.

Current-source `go test ./...` and iOS/Android gomobile bindings pass. The iOS `TelephoneConnectorModule` CocoaPods target compiles with `readEvents`, and Android `:app:assembleDebug` succeeds. TypeScript lint, root/mobile typecheck, format, canonical root `bun run test` (40 tests/374 assertions across nine files), required `bun test tests/lint` (6 tests/192 assertions), build, and built backend smoke (1 test/4 assertions) pass per implementation-owner report. iOS 26.5 (23F77) Release full app build/install/launch passes on simulator `E3B3901E-53F6-4523-BD8F-3720FE30AD52`; `TelephoneConnectorModule.podspec` links `resolv`. The user-approved tracked patch `patches/@ark%2Fschema@0.56.4.patch` is declared via `package.json` and `bun.lock`; frozen script-disabled installation and a clean transitive-package reapplication check pass. All three local runtimes reject unlinked synthetic accounts after app relaunch. The C76 WhatsApp phone flow starts, reaches the international-number prompt and cancels without a number submission in Simulator UI; a local Go test reaches `phone_number_required` and cancels. These are zero-account local startup/input/cancellation results only. No pairing code was issued and no source account was linked. Earlier root counts 39/361 and 40/369 remain historical. Debug app linking remains blocked on `RCTPackagerConnection`/`RCTReconnectingWebSocket` from `expo-dev-launcher` with RN 0.86.3 prebuilt RN Core. No history/send/media, physical-device protected-file, background, or distribution proof is established. Android Simulator and physical-device proofs are deferred. [Current C76 evidence](../research/2026-09-29T01-54-50.whatsapp-phone-pairing-simulator-evidence.md); [historical QR cancellation evidence](../research/2026-09-29T01-16-30.whatsapp-qr-cancel-simulator-evidence.md); [latest prior simulator/patch evidence](../research/2026-09-28T18-53-22.ios-release-arktype-hermes-gate.md); earlier Debug failure is in [this note](../research/2026-09-28T18-00-02.ios-simulator-link-failure.md).

## Decision gates

- **Approval granted:** the user's 2026-09-28 “lgtm” approved the bounded Go bridge adapter and local Expo native module outside the plain-TypeScript convention, including the protected per-network DB and method semantics above. This approval does not close the build, device, custody or release gates.
- **Stop during build if needed:** if the pinned Go/cgo/native graph cannot link on both target OSes within the approved architecture, or protected DB/NSE access cannot preserve key custody, present the exact failure before choosing SQLCipher, a fork, a helper, or a hosted Matrix service. None is pre-approved.
- **Release/device gates:** physical account/device tests, source history limits, per-network background delivery, and actual source/notice obligations remain unproven. C75 permits internal testing, not external distribution. Fly provisioning is separately punted by C73.
- **Multipart/backend provenance gate:** local connector identity preserves optional exact `partId` and distinguishes nil from explicit-empty reply parts. Backend multipart migration and source-stable revision provenance remain unimplemented and require migration/query/round-trip tests before claiming end-to-end multipart identity or stable edit history.
- **Current build/device gate:** current Go tests/bindings, iOS connector Pod target and Android debug app build pass. The iOS 26.5 Release app builds, installs and launches with the approved tracked ArkType patch; frozen patch reapplication and three-network zero-account local open/rejection after relaunch pass. The ArkType patch approval gate is closed. Debug linking remains blocked on Expo dev-launcher/RN symbols. No source account/login/send/media/history, physical-device protected-file, per-network background, or C75 release/source-notice proof. Android Simulator and all physical-device proofs are deferred; Android remains MVP scope. See [latest evidence](../research/2026-09-28T18-53-22.ios-release-arktype-hermes-gate.md).
