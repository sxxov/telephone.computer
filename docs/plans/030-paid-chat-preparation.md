# Explicit paid-chat preparation

Status: principal approved this resolved conventional implementation under C72/C77 after senior review on 2026-10-02, Asia/Kuala_Lumpur. The principal's six concrete corrections below are incorporated before code. No further approval is required within this scope; senior reviews the actual diff. [Plan029](029-native-observation-windows.md) is committed as `f7f77ef`. Complete source-to-suggestion delivery remains unimplemented.

## Selected scope and observable outcome

One explicit **Prepare chat for AI** operation belongs to an open, active paid, owner-local WhatsApp conversation. Navigation, sign-in, provisioning groups and background activity never register devices or prepare observations. The operation immediately composes protected installation lookup, the existing device endpoint, a new source-link endpoint, the actual native census and durable per-member local bookkeeping. No provider, raw upload, reservation, worker or terminal receipt is created in this slice.

The ordinary result states what actually happened: **Saved preparation on this device. AI processing is unavailable.** Show bounded selected/deferred counts and a **Prepare next local window** action when another explicit attempt is appropriate. Unknown lineage, unavailable source, invalid coverage, denied access and storage failure have finite visible results. No automatic scan/poller, permanent spinner, AI-ready status, sendable batch or completion watermark.

Admission-time source checks plus subsequent app/server authorization and source-revision checks are the selected interpretation. Uninterrupted source transport is not required for already admitted work. A device/source-link/window/preparation row is not server admission; future tickets, leases, inference and publication must reauthorize independently. Source edits/deletes and authorization revocation still invalidate affected work.

## Resolved file structure

```text
packages/contracts/src/control.ts                 # single-chat source-link schemas
packages/contracts/src/connector.ts               # native link/preparation metadata
packages/contracts/src/source.ts                  # shared exact local-instance spelling
packages/storage/migrations/control/010-source-links.ts
packages/storage/src/control.ts                   # typed immutable mappings
packages/storage/src/migrate.ts                   # append control010
packages/control/src/ingest-source-links.ts        # actual transaction
packages/control/src/groups.ts                    # existing service queue ownership
packages/control/src/http.ts                      # real route + shared bounded reader
messenger/src/data/control.ts                     # actual cookie client builder
messenger/src/data/installation.ts                # one protected namespace
messenger/src/data/ingest.ts                       # actual preparation composition
messenger/src/connectors/runtime.ts               # validated native calls
messenger/src/features/chats/MessengerHome.tsx      # paid action/lifetime
messenger/src/features/conversation/RecentConversation.tsx
messenger/modules/connector-runtime/index.ts
messenger/modules/connector-runtime/ios/ConnectorRuntimeModule.swift
messenger/modules/connector-runtime/android/src/main/java/com/telephone/connectors/ConnectorRuntimeModule.kt
messenger/modules/connector-runtime/go/mobile/whatsapp_source.go
messenger/modules/connector-runtime/go/mobile/runtime.go
messenger/modules/connector-runtime/go/localmatrix/upgrades/010-paid-chat-preparation.sql
messenger/modules/connector-runtime/go/localmatrix/paid_chat_preparation.go
messenger/modules/connector-runtime/go/localmatrix/upload_window.go
tests/contracts/control.test.ts                   # strict new shapes
tests/contracts/connector.test.ts                 # native shapes/Hermes cases
tests/control/ingest-source-links.test.ts          # real auth/handler/service
tests/control/ingest-source-link-migration.test.ts # genuine control9 ->10
tests/messenger/installation.test.ts              # actual module concurrency/storage
tests/messenger/ingest-preparation.test.ts         # actual composition/transport fences
messenger/modules/connector-runtime/go/mobile/whatsapp_source_test.go
messenger/modules/connector-runtime/go/mobile/paid_chat_preparation_test.go
messenger/modules/connector-runtime/go/localmatrix/paid_chat_preparation_test.go
```

Append the new tests to the explicit canonical command. Existing older native/control migration fixtures need only the new latest-version expectations and physical newer-table cleanup used for their existing historical replay; preserve old assertions. No dependency, native generated script or compiler patch. Android source remains in parity; validation stays iOS Simulator only.

## 1. Supported native lifetime, before exposing the reader

Direct reads of the pinned `WhatsAppClient.Client` during observation are unsafe: public remote/local logout clears that plain pointer without our mutex. BridgeState's public previous-state getters are also unsynchronized and may lag/drop/debounce source states. Neither is the chosen guard.

Use the supported public `NetworkConnector.LoadUserLogin` lifecycle. A conventional Go wrapper embeds `*wa.WhatsAppConnector`, preserving its public/optional interfaces, and overrides only `LoadUserLogin`. Invalidate that account's owned capture before delegation; after successful delegated loading capture the exact concrete inner client before Bridge calls Connect. Startup and default new-pairing loading use this hook. Keep account/owner/login identity, captured inner pointer and monotonically fenced capture generation under an application-owned mutex. Nil/error/unsupported loads remain unavailable. Never reread the wrapper's mutable client pointer after this initialization boundary.

```go
type nativeWhatsAppConnector struct {
    *wa.WhatsAppConnector
    mu sync.RWMutex
    // Exact login/client captures, owned under mu; no source credentials copied.
}

func (source *nativeWhatsAppConnector) LoadUserLogin(
    ctx context.Context, login *bridgev2.UserLogin,
) error {
    // Invalidate old capture, delegate the public load, then publish once.
    // Both initial creation and reload fence a prior capture.
}
```

The captured inner client's public `IsLoggedIn` uses atomic state and `IsConnected` uses its socket lock. The pair is a weak local observation, not current authenticated-transport proof. Ordinary disconnect leaves the auth flag true, and a reconnect can publish a new socket before its new authentication completes; both flags can transiently be true then. Logout disconnects the captured client even when its auth flag remains true. Fresh checks after reconnect do not fix that limit or invent a new lineage. The selected action produces inert preparation metadata only. Existing prior-evidence admission still refuses relink; Meta/legacy/null lineage cannot become eligible.

Before opening a SQLite transaction, compare the exact captured login with public `Bridge.GetCachedUserLoginByID`, which holds the cache lock and performs no DB access. Do not call `GetExistingUserLoginByID` inside a held single-connection Store transaction. Before commit and after return, use only our owned capture/version plus the captured inner client's safe predicates; do not acquire the Bridge cache lock while holding SQLite because a concurrent loader can hold that lock while awaiting the same DB.

Runtime mutex/handle checks fence native Close and stale connection/generation. Each native operation uses a finite SQL context, and no lock covers an HTTP/provider call. A late local commit after JS cancellation is inert metadata scoped to the original actor/action, never upload authority or a late UI success. Close/signout do not erase source credentials or historical windows.

**Pre-code seam evidence:** a disposable offline fixture initialized the real local Bridge/WA device row and called `owner.NewLogin` with the default loader. It captured the same login and inner client before Connect, with both flags false as expected. Root reran the public LogoutRemote/1000-observation/sequential-reload fixture under `-race` with no report. A separately launched reader loop does not measure actual loader overlap; the earlier senior wording claiming that overlap is withdrawn. Controlled loader/transaction/Close interleavings remain implementation tests. This is supported lifecycle/capture evidence, not live authentication or all upstream reconnect ordering. The disposable source and logs remain in `/private/tmp`; no dependency/application patch was used.

## 2. Protected installation namespace and actor semantics

Use installed Expo SecureStore57.0.4 and Crypto57.0.3. The dedicated key `telephone-computer_installation-id_v1` uses `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, with the normal nonbiometric default. It is a namespace, not a source credential, physical attestation, hardware ban or reinstall-reset proof. No native sentinel or backup/transfer feature.

`getInstallationId()` has one module-owned initialization promise shared by concurrent operations. Read an existing canonical UUIDv4 or, only when missing, generate `Crypto.randomUUID`, persist and require exact readback. Malformed/unavailable/read/write/mismatching-readback state fails without overwriting a value or returning an unpersisted ID. Clear a rejected initialization promise so a later explicit foreground action can retry; retain a resolved ID for that JS lifetime. This is synchronization for a real shared initialization, not a compatibility flag or provider framework.

```ts
let installation: Promise<string> | undefined;

export function getInstallationId(): Promise<string> {
  // One public initialization operation; no test-only reset/export.
  // SecureStore get -> optional UUID/set -> exact persisted readback.
}
```

The installation namespace and native source sessions survive app signout. Fixed `localmatrix.OwnerID` is a native custody identity, separate from Better Auth. An explicit action under the currently authenticated app actor creates that actor's server mapping to the selected on-device account. It does not adopt another actor's server ID or pending records. A different actor/origin must perform its own current authorization and fresh zero-based local preparation; existing source credentials/windows may be read under the first-party native trust boundary, while previous actor-scoped preparation remains dormant. Returning to the same actor/origin can recover exact metadata only after fresh session/group/native checks. Session ID is a live operation fence, not a durable pending key.

## 3. Real single-chat source-link registrar

Add `POST /v1/ingest/source-links` through the existing handler and cookie client. Strict request fields:

```ts
export const RegisterIngestSourceLink = type({
  "+": "reject",
  registrationId: OpaqueId,
  localConnectionId: LocalSourceInstanceId, // exact 48 lowercase hex
  linkEpoch: LocalSourceInstanceId,         // exact historical 48 lowercase hex
  groupId: OpaqueId,
  chat: CanonicalChatRef,
  expectedAccessRevision: SafeNonnegativeRevision,
  expectedRuleRevision: SafeNonnegativeRevision,
});
```

`LocalSourceInstanceId` is one shared pure ArkType spelling in `source.ts`, `type('string').matching(/^[0-9a-f]{48}$/)`, consumed by the two new contracts. Existing OpaqueId-based connector contracts are unchanged. `SafeNonnegativeRevision` is the existing integer style with an explicit Number.MAX_SAFE_INTEGER upper bound; do not tighten unrelated public responses in this slice.

Only WhatsApp without an unsupported realm is admitted in this slice. IDs remain bounded; revisions are integers0..Number.MAX_SAFE_INTEGER. Reject extra fields/arrays/actor/session/tenant/DB URL. The body names exactly the selected assigned chat; account-window census and other chat identifiers never enter this request. Do not reuse bulk paid-selection binding registration for AI preparation.

Control010 adds immutable `owner_source_connections` with server ID, actor FK, network/account and UNIQUE(actor,network,account); `device_source_links` has server ID, actor, registration ID, canonical connection ID, exact local connection/historical epoch and UNIQUE(actor,registration,network,account). Composite FKs bind the exact actor/device and actor/canonical source; add the required matching unique parent keys. No backfill, active flag, ticket, source proof or reinterpretation. User/device erasure may cascade metadata; revocation never overwrites/reactivates a link. Down refuses populated source/link history before dropping anything.

The actual `GroupService` method owns validated nested input/scalars before its existing queue. Its registrar transaction rechecks persisted real session actor/canonical expiry using a post-read clock, exact nonrevoked actor/device, active paid group/entitlement, active actor membership, exact actor-owned binding/assignment, ready group-owner and chat-owner tenants and current access/rule revisions. Derive assignment ID/epoch from the exact row; never accept them from the body. Only after all gates insert/read the canonical owner connection and exact device link. Same natural key/exact local connection+epoch returns the original IDs; mismatch returns conflict without mutation. Another device for the same actor/account shares the canonical owner connection; another actor does not.

Return HTTP200 with strict `{kind:'registered', ownerId, groupId, chat, registrationId, sourceLinkId, ownerConnectionId, localConnectionId, linkEpoch, accessRevision, ruleRevision, selectionMode, assignmentId, assignmentEpoch}`. Denial is403 `not_authorized`, stale revisions409 `access_changed`, exact-link mismatch409 `source_link_conflict`; actual revoked/missing session401 and invalid body400 reuse the established write-error shape. No field says active/authorized/ready and no bearer upload capability is returned.

Move the existing real bounded streamed body read into one private helper in `http.ts` because the device and source-link routes both consume it. Preserve device4096-byte behavior; source link8192 bytes; both five-second deadline, request-abort cancellation, fatal UTF-8 and content-free400. This is a shared actual operation, not a generic parser framework. Preserve all existing device tests. Client serializes/owns the body before awaiting a cookie and verifies status/schema plus every expected echo, origin/actor/currentness after parsing. Cookie remains confined to the configured control origin with `credentials:'omit'`, `redirect:'error'` and the existing HTTPS/Simulator loopback rules.

## 4. Native protected preparation and transactional census

Keep metadata in the existing native connector SQLite DB. iOS already sets completeUntilFirstUserAuthentication,0600 and backup exclusion; Android uses unlocked credential storage/noBackupFilesDir. The current Expo `telephone-local.db` has no equivalent evidenced setup and is not selected. Store no body, attachment, send bytes, encoder digest, attempt, schedule or ACK.

Native010 uses three relations:

| Relation | Exact columns and keys |
| --- | --- |
| `local_paid_prep_scope` | `scope_id INTEGER PRIMARY KEY AUTOINCREMENT`; required `control_origin`, `actor_id`, `installation_id`, `registration_id`, `source_link_id`, `owner_connection_id`, `local_connection_id`, `network`, `account_id`, `link_epoch`, `group_id`, `portal_id`, `group_access_revision`, `selection_revision`, `selection_mode`, `assignment_id`, `assignment_epoch`; `cursor_sequence INTEGER NOT NULL DEFAULT 0`. UNIQUE(control_origin,actor_id,installation_id,source_link_id,group_id,portal_id,group_access_revision,selection_revision,assignment_id,assignment_epoch). |
| `local_paid_prep_window` | Required `scope_id`, `window_id`, `after_sequence`, `through_sequence`, `member_count`, `identity_digest`; PRIMARY KEY(scope_id,window_id), UNIQUE(scope_id,after_sequence), UNIQUE(scope_id,through_sequence). Exact closure snapshot, FK scope and `local_upload_window`, both ON DELETE RESTRICT. |
| `local_paid_prep_member` | Required `scope_id`, `window_id`, `sequence`, `kind`, `event_id`, `disposition`; PRIMARY KEY(scope_id,window_id,sequence), UNIQUE(scope_id,window_id,kind,event_id). Composite FK to prep window ON DELETE RESTRICT. No FK to mutable event/removal rows. |

All identity strings are UTF-8/NUL-free and byte bounded before decoding persisted values: origin512; opaque actor/installation/server IDs1024 (matching up to256 Unicode characters); source account/portal/event IDs256; local connection/epoch48 lowercase hex; digest64 lowercase hex. Scope network is WhatsApp for this operation; selected realm is absent. Revisions are SQLite integers0..Number.MAX_SAFE_INTEGER; cursor/sequence are lossless nonnegative/positive int64 respectively. Window constraints mirror Plan029's positive100-member range/count. `kind` is event/removal; disposition is exactly `selected_candidate`, `deferred_lineage` or `deferred_other_chat`.

Natural scope uniqueness excludes transient runtime/session/action generation. On collision verify every persisted non-key field against the exact owned snapshot; do not update/adopt a changed registration/canonical/native identity or mode. The selected raw portal plus account/network is the chat identity; no Go recreation of JavaScript's canonical JSON chat key is needed. There is no cancelled/recheck/terminal flag, generic state table, raw member archive or operation-ID table. Cancellation is a live action fence; committed preparation can remain inert. No automatic signout deletion.

Runtime exposes two actually consumed operations through existing Expo bridges/contracts:

```text
readWhatsAppPreparationLink(connectionId,generation,accountId)
  -> exact bounded connection/account/historical epoch candidate or unavailable
preparePaidChatWindow(connectionId,generation,encodedAuthoritySnapshot,expectedAfterSequence)
  -> exact scope/window/counts/cursor outcome or explicit failure
```

The pure native schemas have this exact field fit:

```ts
export const WhatsAppPreparationLink = type({
  "+": "reject", version: "1", network: "'whatsapp'",
  connectionId: LocalSourceInstanceId,
  generation: LocalSourceInstanceId,
  accountId: OpaqueId, linkEpoch: LocalSourceInstanceId,
});

export const LocalPaidPreparationScope = type({
  "+": "reject", version: "1",
  controlOrigin: type("string > 0").atMostLength(512),
  actorId: OpaqueId, installationId: OpaqueId,
  registrationId: OpaqueId, sourceLinkId: OpaqueId,
  ownerConnectionId: OpaqueId,
  connectionId: LocalSourceInstanceId, network: "'whatsapp'",
  accountId: OpaqueId, linkEpoch: LocalSourceInstanceId,
  groupId: OpaqueId, portalId: OpaqueId,
  accessRevision: SafeNonnegativeRevision,
  ruleRevision: SafeNonnegativeRevision,
  selectionMode: "'all' | 'explicit'",
  assignmentId: OpaqueId, assignmentEpoch: SafeNonnegativeRevision,
});
```

Go verifies canonical control origin using the same HTTPS or exact localhost/127.0.0.1 HTTP origin rules; no ::1 extension, path/query/fragment/userinfo or silent normalization. Scope stores values, not a hash-only authority claim. `LocalPaidPreparationResult` is a strict version1 union of `prepared|replayed` with a required window and `empty` without a window. Common fields: exact authority echo, connectionId/generation, positive decimal `scopeId`, and lossless `cursorSequence` including0. Window fields: positive decimal `windowId`, lossless `afterSequence` including0 and positive `throughSequence`, count1..100, lowercase64 `identityDigest`, selected/deferred integer counts0..100 whose sum equals count. Prepared requires window.after==expected and cursor==window.through; empty requires cursor==expected and no window; replayed returns the exact requested window and may have a later cursor>=through. The client verifies every scope echo, variant relation and counts before UI/Next updates; later recovery cursor is not proof of intervening complete history. No new public source/body DTO or free-chat member IDs are returned.

The first operation checks the captured native lifetime and reads the exact persisted native-owner `user_login` plus connection/account lineage in one SQLite snapshot. It returns no source secret or boolean upload authority. The second repeats those checks, consumes the validated registered authority snapshot and closes/replays one native interval through Plan029's actual census. It checks row epochs, raw identity coverage and digest; no display suppression reader. Required JSON numeric fields are validated for presence and safe range in Go, including null/missing denial; unknown fields and oversized/non-UTF-8 input fail before SQL.

Refactor Plan029's private transactional opening routine for two actual callers: existing standalone Store.Open and the new preparation operation. Avoid nesting an outer Store query inside a held single-connection transaction. Runtime owns the preparation transaction and invokes the typed Store operation with that exact transaction. Store validates persisted login/lineage in that same snapshot; Runtime never substitutes a cached login for it. Before commit acquire the capture read lock, verify exact capture/version/weak inner flags without Bridge cache access, and retain only that application-owned read lock through commit. Delegated loading never holds the capture lock during DB work, so the loader cannot form an opposing DB/capture lock cycle. Do not hold the client's socket lock across commit; its public predicates release their own locks.

For every window member, persist selected-chat candidate or a local deferred reason before advancing the scope cursor. Evaluate historical lineage first, then exact selected portal/account. Selection is not qualified source chronology/content or upload eligibility. NULL or mismatched epoch and other chats remain deferred. Malformed or unsupported identities fail the existing coverage check; do not invent a persisted invalid-identity disposition that skips them. Scrubbed originals remain metadata obligations; no body is recreated. Invalid bounded lookahead fails without partial scope/window/member progress. Empty opening advances nothing. At most one NEW account window/100 identities is closed per explicit action, including an earlier epoch prefix containing no selected chat; there is no scan-until-found loop.

The caller starts with `expectedAfterSequence='0'` and retains it across same-action retry. When expected equals the durable cursor, prepare at most one new window. When expected is below cursor, reverify the exact prepared window keyed(scope,after=expected) and return that SAME window plus actual cursor, never open another. Missing exact row or expected above cursor fails. After restart zero recovers the prior first-window summary/current cursor; only an explicit Next action uses that returned cursor. No second read API or operation-ID table is needed.

Require cursor0 to have no prep windows, and a positive cursor to equal the indexed latest through value. Before opening next verify the bounded latest window/member set; before exact old replay verify the requested set. Thus the worst new action verifies one prior ≤100-member window (101-row overflow bound) plus one new ≤100-member census and ≤100 persisted disposition rows. It does not verify all historical windows or claim that earlier history remains complete. Future consumers reverify each contacted window. Corrupt forward/backward cursor, count, identities, digest or missing rows fail rather than silently repairing/resealing.

A standalone native Open committed before preparation/cancellation is recovered by the shared transactional opener's exact after key; no List scan is needed. Transactional preparation couples closure, all member rows and a final cursor CAS in one commit. Changed access/rule/assignment/group/actor/origin creates a fresh scope from zero. Later source/link/session authorization must be checked again before any future upload.

## 5. Actual UI/caller, cancellation and restart

Add an optional preparation action/status region to the existing `RecentConversation`, passed by `MessengerHome` only for an exact active paid selected owner-local chat. Keep composer behavior unchanged. It is separate from conversation opening and refresh. Provisioning/local/free/Meta/unassigned/foreign account views have no enabled preparation operation.

`messenger/src/data/ingest.ts` composes the actual native/client calls with owned inputs: native preparation-link candidate -> protected installation -> device registration -> immediate source-link registration -> native preparation at the caller-held expected cursor. Before every dependent dispatch/local commit and after every await, check origin/actor/session, selected group/access/rule/assignment, exact selected chat and native handle/account/epoch, foreground, abort and action generation. Use one cookie snapshot for the operation and verify `/v1/me` actor. The source-link transaction independently checks current session and paid authorization.

Repeated taps while an operation is outstanding do not launch another operation. Add explicit Cancel, abort on background/unmount/group/actor/native refresh/Close and hide stale results. Native work that already committed may remain inert under its exact original scope; no compensating server delete. Initial whole-action deadline is30 seconds. Every native SQL operation has a5-second context starting before DB acquisition; encoded native scope input is at most32KiB. Existing HTTP body deadlines remain5 seconds and4096/8192 bytes. No timed-out call starts an automatic retry/scan. A late result cannot restore a dismissed conversation, modify a composer or become another actor's success. Retry after lost HTTP response uses natural keys; restart recovers scope/window/member metadata only after fresh checks.

## 6. Finite evidence before completion

1. Preserve actual public-loader/captured-inner proof, then exercise capture invalidation, reload, Close and concurrent public logout under the race detector. False flags deny. No simulated positive flag proves live authentication; authentic source proof stays unrun until accounts exist.
2. Real native SQLite tests cover schema9 preservation/upgrade, exact login+lineage, scope isolation across actor/origin/group/revisions, one-window100 bound, NULL/other-chat prefix, scrubbed originals, late successor, exact replay/recovery, cancelled/failed commit and cursor/member/digest corruption. Test actual SQL and both Store opening callers.
3. Real Better Auth/control tests drive device registration into the new handler, actual group/binding/assignment and session checks, two devices/actors/sessions, all denial gates, caller mutation during queue/await, lost response, natural replay/conflict, body overflow/UTF-8/abort/deadline, exact response echoes, migration FKs/down refusal. Retain C88; one service queue is not independent-handle concurrency proof.
4. Protected initialization tests cover one generation/write/readback across delayed concurrent calls, existing ID, malformed ID, unavailable/get/set/readback failure and a later explicit retry after failure. No test-only product reset/accessor.
5. Composition tests drive actual client/caller with finite native protocol/transport fixtures and real control service; do not merely seed independent stage success records. Assert no source-link dispatch before device success, no preparation before exact source-link/authorization echoes, and no other chat IDs in HTTP. Revocation/actor/group/native switch during awaits, refresh/background/cancel, repeat/restart and partial/deferred state have explicit outcomes.
6. Actual-component iOS26.5 harness mounts the real MessengerHome/RecentConversation and real disposable Better Auth/control service with finite synthetic source/runtime boundaries. Separate fake source/capture, native SQL, actual HTTP, Hermes and Simulator evidence; no live source claim. Restore/rebuild/install the normal signed app afterward. Required lint/root-mobile types/lint tests/builds/format/diff/canonical tests and built smoke remain required; no provider/cloud/source/Android/physical action.

## Principal corrections and remaining gates

Principal approved the wrapper, consumed native APIs, source-link service/migration010, protected namespace and explicit UI composition. In addition to the bounds/origin/result relations above, implementation must preserve these acceptance details:

- Capture copied immutable identity scalars, exact owned pointer and fenced version. Never observe mutable upstream client/metadata/BridgeState fields. Failed/superseded loading invalidates the old version; an older completion cannot republish after a newer invalidation. Overflow fails explicitly. Preserve optional interfaces and startup/default NewLogin paths. No dependency patch, callback replacement or widened C85 accessor.
- Source-link conflict leaves BOTH new mapping tables unchanged, even when detected after another insert/read in the transaction. Exact retry still rechecks all real session/device/paid/owner assignment/revision gates. Preserve device reader behavior and prove composite FK/down refusal before destruction.
- Replay/head verification checks every stored kind/event/sequence/DISPOSITION against actual verified census and selected scope, not only count or summary digest. Closure/member writes/cursor CAS stay atomic; corrupt selected/deferred values fail rather than repair.

- Senior reviews actual code/diff and controlled lifetime tests. The weak flags' reconnect false-positive limit remains visible and grants no processing authority. No owner question is needed solely for lack of continuous transport attestation.
- This slice does not implement reservations/WSS/context, qualified source claims/encoder bytes, paid funded attempts, required memory/classification receipts, terminal lookup, shared suggestion target equivalence, Send or Fly reset. Those continue under Plan026; preparation alone cannot satisfy the user's final source-to-suggestion flow.

## Execution checkpoint — 2026-10-02 17:08 +08

Application implementation is present and undergoing the final evidence pass. The actual explicit conversation action composes the protected installation namespace, one cookie snapshot/actor read, device registration, source-link registration and the two consumed native metadata APIs. Control010's composite source FK includes actor, canonical connection, network and account; conflicts throw out of the transaction before either mapping can remain changed. Native010 records exact scope/window/member dispositions with cursor CAS. The public loader wrapper preserves successful credentialless loads without an eligible capture and rejects foreign custody. Both ordinary display and dispatch use the same exact paid-chat eligibility predicate.

- Required lint, root/mobile type checks, builds, formatting/diff and six lint tests/192 assertions pass at this checkpoint. The built-backend local smoke passes1/5. Focused real control/device/migration/protected-initialization tests pass28/280; the later terminal-newline initializer case passes separately, bringing that isolated file to9 cases. Full offline Go and both packages under the race detector pass. Tests prove the actual supported default loader, controlled overlapping delegated loads, invalidation/overflow, public logout with owned reads, stale/closed/false-flag denial, genuine9→10 preservation, Store positive SQL, bounded closure/replay, every member disposition and corruption/rollback checks.
- A separate ignored iOS harness builds/installs/launches the real MessengerHome/RecentConversation against disposable real Better Auth/control and native SecureStore. Only source/native-census metadata is synthetic. The signed Release build succeeds; PID44647 launched. The Mac then reports locked, so interaction/Prepare/Cancel/Next proof is still pending. An owner unlock request is pending while independent local tests continue. Normal app restoration remains required after this harness.
- Automatic approval review rejected the initial whole canonical command because its provider/Turso safety had not been demonstrated. The finite local control/installation list and built local smoke were approved and passed. Inspection confirms the listed OpenAI `.test.ts` files use injected fake transports and imported paid runners execute only under `import.meta.main`; the live Turso integration file is not in the canonical list. The full canonical rerun and new composition tests are still pending.
- Review withdrew an initial relink concern after checking the existing supported Start guard: retained lineage blocks another pairing before connector Start, including a deleted-login case. No alternate loader/callback/accessor or app relink route was added. Direct native origin inputs now reject empty hosts/ports, Unicode and noncanonical numeric IP forms; the existing HTTPS/HTTP localhost or127.0.0.1 policy remains. New strict metadata IDs/digests/cursors and persisted UUIDs reject trailing newlines without tightening old unrelated contracts.
- Authentic positive WhatsApp Runtime admission remains unrun. Offline false flags deny; positive Store transactions and synthetic native DTO composition are separate evidence. Preparation remains inert and is not WSS/admission, source chronology, upload qualification, funded processing, derived/terminal receipt, common suggestion or Send proof. C88 and Fly/reset gates remain open. No new source/provider/Turso/Fly/Android/physical action or allowance change.

## Local evidence checkpoint — 2026-10-02 17:24 +08

The frozen canonical suite passes **398 tests with 3,823 assertions across 59 files**. The first full run overlapped active composition-test edits and failed that intermediate file; its stack line and scenario order differ from the frozen file. Final isolated composition tests pass 2 tests with 77 assertions, preserving the exact native-window request sequence and the real 30-second deadline. Each case owns its disposable fixture cleanup. The unchanged strict libSQL race also failed in the first run and passed in this rerun; C88 remains open, without a repaired contention claim.

The final Apple framework and signed actual-component iOS 26.5 Release harness rebuilt successfully and launched as PID50154. It uses the real chat components, SecureStore and disposable local Better Auth/control service; source/census metadata remains synthetic. UI automation still reports the Mac locked. Prepare/Cancel/Next interaction and normal app restoration remain pending; this checkpoint does not mark Plan030 complete. No provider, source account, Turso, Fly, Android or physical-device action occurred, and the allowance is unchanged.

Normal-app restoration checkpoint, 2026-10-02 17:55 +08: rebuilt the normal `messenger/index.ts` signed iOS 26.5 Release app, installed and launched PID54865, then stopped/removed the disposable control fixture. Read-only metadata reports native schema10 and zero logins, windows and preparation rows in all three databases. Mac lock still prevents visual confirmation and the preparation interaction proof. Shell/build/metadata evidence does not close those UI gates; ignored harness sources are retained for a later unlocked run.
