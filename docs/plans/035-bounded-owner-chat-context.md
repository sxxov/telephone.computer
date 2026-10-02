# Bounded owner-chat local context prerequisite

Status: **implemented and senior-reviewed, 2026-10-03 Asia/Kuala_Lumpur, after principal approval of A and its seven implementation constraints**. This is a conventional, device-local prerequisite under C32/C72/C77. [Plan034](034-first-original-source-admission.md) admits a guarded historical original and leaves its work obligation unsealed. [Plan026](026-authenticated-observation-terminal-flow.md) governs later job, funding, classification, terminal and reset decisions; [Plan006](006-sprint-continuation-to-suggestions.md) retains the history and C88 proof gates.

## Issue and selected boundary for review

The current `localmatrix.Store.ReadEvents` and `ReadRecentEvents` read account-wide pages in local sequence order. `mobile.Runtime` exposes them through the native module and TypeScript runtime, but there is no exact per-chat context read. `local_event` stores source IDs, parts, revisions, text, reply links and source/observed instants; a WhatsApp ordinary original may additionally have `original_message_at`. A local sequence is an observation cursor, not source chronology. `SaveRemoval` appends a removal row and scrubs the earlier parent text/media. `SaveInbound` requires `receiver_id=account_id`, but the database schema does not enforce that equality for legacy/corrupt rows. No existing reader establishes whole source history, absence of unseen remote edits or `completeForJob` coverage.

The present paid uploader closes its WSS socket after `received` (`messenger/src/data/ingest.ts`), and the worker's source admission runs afterward from committed scratch. Neither endpoint has a context request/result frame. `recordReplyability` is a mutable projection without an immutable classification receipt; `processing_receipts.pending` is transaction-local, not a pre-inference claim. An admitted link cannot safely become a sealed memory or replyability job by treating one upload batch as a whole day or an empty prior-message list as complete.

**A, selected first slice:** add a bounded, owner-local Store query and actual native/TypeScript consumer for exact IDs and local neighboring rows only. Results explicitly carry local-partial, missing, deleted and changed states. `throughSequence` is an append watermark: `SaveInbound` can enrich `original_message_at` from NULL to a value without appending a sequence, so equal watermarks do not establish identical metadata. Results are not C32 WSS delivery, a source-history page, inference input admission, a sealed work set or terminal progress. The future executor must freeze the exact evidence it uses and revalidate it before any job decision. Native account/link checks are not fresh source authorization or group authority.

**B, alternative:** design and implement the full correlated WSS context transport, all seven operations, funded work sealing and classification/memory caller in one cross-cutting slice. This changes active upload socket lifetime and requires a distinct read-only suggestion authorization that never acquires the memory-upload lease. It also requires source-day/timezone coverage, durable pre-inference funding and immutable work/classification receipts. B is not a narrow follow-up to Plan034 and should receive its own principal architectural review before code.

## Exact A files and code fit

| File | Change in A |
| --- | --- |
| `packages/contracts/src/context.ts` | Strict ArkType `LocalOwnerContextQuery` and `LocalOwnerContextResult` for **only** `ids` and `local_neighbors`, plus bounded source identity, snapshot, status, count and byte rules. No placeholder types for deferred WSS operations. |
| `packages/contracts/package.json` and consumer build configuration | Export `./context` and include it in the existing build/typecheck surface so the real messenger consumer imports the strict contract rather than a parallel interface. |
| `messenger/modules/connector-runtime/go/localmatrix/context.go`, `go/localmatrix/store.go` | Put the typed context read in a focused Store file, using the existing Store DB and row types. One read-only transaction per query; exact owner chat/receiver checks, local high-water freeze/compare, indexed point probes and at most `limit+1` indexed local-sequence rows per event/removal arm. Return bounded rows/status, not an account-wide page filtered in memory. |
| `messenger/modules/connector-runtime/go/localmatrix/upgrades/012-context-chat-index.sql`, migration registration and version fixtures | Add `(network,account_id,portal_id,receiver_id,sequence)` indexes to both `local_event` and `local_message_removal`. Actual-schema `EXPLAIN QUERY PLAN` has shown the current account-sequence indexes scan unrelated chats or sort the after arm. Register native schema 012; test 011→012 and fresh 012, reopen, and the existing dbutil compatibility rule: version 013 with compat 012 can reopen, while version 013 with compat 013 is denied. Never rewrite 011 or history. |
| `messenger/modules/connector-runtime/go/mobile/context.go`, `go/mobile/runtime.go` | Expose `ReadLocalContext(connectionID,generation,accountID,queryJSON)` with a five-second context deadline that includes waiting for `runtime.mu`, exact handle/generation comparison and `requireLinkedAccount(accountID)` before Store access and again before return. The mutex wait itself cannot be interrupted: after acquiring it, check the deadline and abort before the query. Parse strict query, require its chat network/account to match the live runtime/account, call Store, and encode a bounded JSON result. Keep the two concrete JSON variants in the focused mobile file; add no compatibility path. |
| `messenger/modules/connector-runtime/index.ts`, `ios/ConnectorRuntimeModule.swift`, `android/src/main/java/com/telephone/connectors/ConnectorRuntimeModule.kt`, `messenger/src/connectors/runtime.ts` | Carry the same method through the existing Expo/native bridge as the actual messenger consumer. The TypeScript wrapper copies all outer arguments, chat and source-ref arrays before the native await; it checks the connection/account/chat and the strict result. The Go fixture invokes a real opened local Runtime with a locally linked-account fixture; the TypeScript fixture separately verifies wrapper and native-module echoes. A signed iOS app harness must prove Swift→Go→TypeScript; Kotlin source/build checks are available, with Android runtime proof deferred. Restore the normal app and update the test handoff after the harness. A Bun mock cannot establish native binding proof. No raw context goes to control or another group member in A. |
| `messenger/modules/connector-runtime/go/localmatrix/context_test.go`, `messenger/modules/connector-runtime/go/mobile/context_test.go`, `tests/contracts/context.test.ts`, `tests/messenger/connector-context.test.ts` | Real indexed Store, native handle and JS contract tests; no fake source-history completeness. |

The relevant current call chain is `messenger/src/connectors/runtime.ts::readConnectorEvents` → `messenger/modules/connector-runtime/index.ts` → Swift/Kotlin native module → `mobile.Runtime.ReadEvents` → `localmatrix.Store.ReadEvents`. The new wrapper follows that path, rather than a test-only Store method or a second connector client. ThisDeviceOnly credential custody and live source linkage remain in the existing runtime. The query cannot choose a DB path, URL, another account or another owner's messages. `readLocalContext(network, connectionId, generation, accountId, queryJSON)` echoes those outer arguments in its strict JSON query; the Runtime compares both copies before the Store read. The wrapper compares every result echo to the captured `LocalConnection` and requested account/chat. A present `realmId` is unsupported by the current Store and fails validation in both layers; it is never stripped or rewritten to absent.

```ts
// Strict ArkType in packages/contracts/src/context.ts; ids/neighbor variants only.
type LocalContextScope = {
  version: 1;
  connectionId: string;
  generation: string;
  accountId: string;
  chat: CanonicalChatRef; // realmId must be absent in A
  throughSequence: string | null; // ids may request first snapshot; continuation is exact
};
type LocalOwnerContextQuery = LocalContextScope & (
  | { kind: "ids"; sources: readonly SourceMessageRef[] } // 1..16; no cursor
  | { kind: "local_neighbors"; anchor: SourceMessageRef;
      direction: "before" | "after"; limit: number;
      cursorSequence: string | null } // 1..16; null on first page
);
type LocalContextFound = {
  status: "found"; rowKind: "event"; sequence: string;
  source: SourceMessageRef; eventSourceTime: string;
  observedAt: string | null; originalMessageAt: string | null;
  text: string; mediaPresent: boolean; replyTo: SourceMessageRef | null;
};
type LocalContextDeleted = {
  status: "deleted"; rowKind: "event" | "removal";
  sequence: string; source: SourceMessageRef; observedAt: string | null;
}; // retained event uses its original sequence/source; covering removal uses
   // its own sequence and partless parent source; no scrubbed text/media
// Every item echoes the requested ID; an absent part is unavailable, not "".
type LocalIdItem = { requested: SourceMessageRef } & (
  | { status: "found"; row: LocalContextFound }
  | { status: "deleted"; row: LocalContextDeleted }
  | { status: "missing" | "ambiguous" | "unavailable" }
);
type LocalResultEcho = {
  version: 1; connectionId: string; generation: string;
  accountId: string; chat: CanonicalChatRef;
  requestedThroughSequence: string | null;
};
type LocalOwnerContextResult = LocalResultEcho & (
  | { kind: "ids"; status: "ok"; throughSequence: string;
      coverage: "local_partial";
      items: readonly LocalIdItem[] } // exactly one item per input, same order
  | { kind: "local_neighbors"; status: "ok"; throughSequence: string;
      coverage: "local_partial"; anchor: SourceMessageRef;
      direction: "before" | "after";
      rows: readonly (LocalContextFound | LocalContextDeleted)[];
      nextCursorSequence: string | null }
  | { kind: "ids"; status: "changed" | "scope_mismatch" | "budget_exceeded";
      throughSequence: null }
  | { kind: "local_neighbors";
      status: "changed" | "scope_mismatch" | "anchor_missing" | "budget_exceeded";
      anchor: SourceMessageRef; direction: "before" | "after";
      throughSequence: null }
);
```

Native code fit uses the existing `mobile.sourceRef`/`mobile.chatRef` JSON field spelling, with two actual request structs and strict variant decoding in `go/mobile/context.go`. Both `throughSequence` and `cursorSequence` are required JSON keys whose values may be null; check key presence before decoding into pointers, reject extra fields and trailing JSON, then validate the variant fields and every source reference. In particular an explicitly present empty `revisionId` or null `partId` is invalid; neither can be accepted merely because Go optional fields later drop it. The embedded chat struct has no realm field, so an incoming `realmId` is rejected by strict decoding rather than dropped.

```go
type localContextScope struct {
    Version int `json:"version"`
    ConnectionID string `json:"connectionId"`
    Generation string `json:"generation"`
    AccountID string `json:"accountId"`
    Chat chatRef `json:"chat"`
    ThroughSequence *string `json:"throughSequence"`
}
type localContextIDsRequest struct {
    localContextScope
    Kind string `json:"kind"` // exactly "ids"
    Sources []sourceRef `json:"sources"` // 1..16
}
type localContextNeighborsRequest struct {
    localContextScope
    Kind string `json:"kind"` // exactly "local_neighbors"
    Anchor sourceRef `json:"anchor"`
    Direction string `json:"direction"` // before or after
    Limit int `json:"limit"` // 1..16
    CursorSequence *string `json:"cursorSequence"`
}
type localContextEcho struct {
    Version int `json:"version"`
    ConnectionID string `json:"connectionId"`
    Generation string `json:"generation"`
    AccountID string `json:"accountId"`
    Chat chatRef `json:"chat"`
    RequestedThroughSequence *string `json:"requestedThroughSequence"`
}
type localContextFoundRow struct {
    Status string `json:"status"` // exactly found
    RowKind string `json:"rowKind"` // exactly event
    Sequence string `json:"sequence"`
    Source sourceRef `json:"source"`
    EventSourceTime string `json:"eventSourceTime"`
    ObservedAt *string `json:"observedAt"`
    OriginalMessageAt *string `json:"originalMessageAt"`
    Text string `json:"text"`
    MediaPresent bool `json:"mediaPresent"`
    ReplyTo *sourceRef `json:"replyTo"`
}
type localContextDeletedRow struct {
    Status string `json:"status"` // exactly deleted
    RowKind string `json:"rowKind"` // event or removal
    Sequence string `json:"sequence"`
    Source sourceRef `json:"source"`
    ObservedAt *string `json:"observedAt"`
}
// mobile.Runtime.ReadLocalContext(connectionID, generation, accountID, queryJSON string) (string, error)
// localmatrix.Store.ReadLocalContext(ctx context.Context, query localmatrix.ContextQuery) (localmatrix.ContextResult, error)
```

`go/localmatrix/context.go` owns the concrete result structs mirroring the strict TypeScript variants: common scope/connection/requested-watermark echo; a `kind` and `status` discriminator on every result; exact neighbor anchor/direction echoes; one ordered ID item per request with found/missing/deleted/ambiguous/unavailable; and local-neighbor found/deleted rows with a nullable next cursor. A non-`ok` variant has no rows/items/cursor. `go/mobile/context.go` projects Store instants separately using `time.RFC3339Nano`, omits media handles and scrubbed content, checks the encoded 64 KiB bound, then returns the JSON string. Swift/Kotlin pass this one string method exactly as they do for `readEvents`; the TS wrapper asserts the corresponding ArkType result, rejects surplus variant fields, and compares all echoes, ordered requested IDs, rows, and nullable cursor against the copied request. A malformed/unsupported realm returns a native validation error and no result; `scope_mismatch` is for a well-formed request whose chat/account does not match the live linked account and echoes the request with no rows; a stale handle or any result-echo mismatch is an error in the native/TS wrapper. All sequence values are canonical decimal positive signed 64-bit strings, except the frozen empty-chat high-water `"0"`; limits are strict integers, never fractions or coerced strings. The TypeScript wrapper checks raw JSON byte length before `JSON.parse` and checks output bounds after encoding.

This is a code-fit sketch, not a separate unvalidated TypeScript interface. Implement the strict ArkType union and one native JSON shape. An `ids` result preserves request order, including repeated IDs, and returns **per-ID** `found`, `missing`, `deleted`, `ambiguous` or `unavailable`; `missing` means absent locally, never absent at the source. A `local_neighbors` result includes exact full source refs and source/observed/original instants with separate names, plus `deleted` rows/tombstones instead of silently skipping them. It uses local observation sequence only; it is **not** C32 source-chronological previous/next. If the anchor is absent, return `anchor_missing`, not an empty complete page or a scan beginning at a tombstone. Source IDs require explicit part/revision representation; absent and empty part remain distinct. The native Store's non-null part ID means an absent-part **ID** query returns that ID as `unavailable`, never rewritten to empty. An absent-part neighbor anchor returns `anchor_missing` without scanning. A null revision is invalid. Stored first revisions `""` and `"0"` project to absent revision; a request explicitly naming `"0"` is unavailable for IDs or `anchor_missing` for neighbors, while an absent revision probes both markers and reports ambiguity when both exist. An exact event source ref with explicit part and no event match may resolve to a covering removal only when the indexed same-parent removal exists; the ID item still echoes the requested original ref. Retained deleted events keep their original event sequence/full source, while a covering removal has its own sequence and partless parent source. Every result row keeps `eventSourceTime`, `observedAt` and `originalMessageAt` separate; `eventSourceTime` is not asserted to be original chronology.

## Finite Store algorithm and cost proof

1. In one SQLite read transaction, verify the exact `(network,account_id,portal_id,receiver_id=account_id)` chat. Reject if an indexed prefix probe finds any row for that account/portal with receiver `< account_id` or `> account_id`; do not merge a corrupt second receiver into the same projected chat. Verify live link/generation in `mobile.Runtime` before the transaction and after the read, before returning the result. The five-second operation context begins before waiting for `runtime.mu`; after the noninterruptible mutex wait, reject an expired/cancelled context, and also reject expiration or handle/account change after the Store read.
2. Read the maximum local observation sequence for this chat as the greater of the latest indexed `local_event` and `local_message_removal` rows. `throughSequence:null` captures that high-water (including empty `0`); a supplied value must equal the current high-water or return `changed`. Every paginated call repeats this comparison. A later removal always appends its own sequence before scrubbing old content, so it invalidates the old snapshot. `SaveInbound` may enrich `original_message_at` at the **same** sequence, however, so equality of high-water does not imply immutable row metadata. The transaction makes each individual result internally consistent. Future work must freeze exact evidence and revalidate it; this read does not prove that an unseen remote edit does not exist.
3. For `ids`, perform at most 16 source-reference lookups, each at most two exact indexed probes on the seven-column source identity UNIQUE key plus a finite indexed same-parent removal probe for a missing exact event with explicit part. An absent part produces the per-ID `unavailable` result without probing. A missing revision in a source reference corresponds to stored first-event markers `""` and `"0"`; probe both, return the single matched row if there is one, and return `ambiguous` if both exist. Project either stored marker to absent revision; explicitly requested `"0"` is unavailable. A null revision is invalid. Never silently pick one or substitute an edit revision. Do not fall back to a chat scan. A scrubbed retained event reports `deleted` with its original event sequence and full source; a missing exact event may report a covering removal's distinct sequence and partless parent source only when the indexed same-parent removal exists, while its ID item echoes the requested original ref. Reject ambiguous or invalid local rows, including a foreign receiver or duplicate projection. Repeated requested IDs retain repeated ordered results.
4. For `local_neighbors`, find the anchor by the same bounded exact identity probes and reject an absent part, an explicit `"0"` revision, or ambiguous `""`/`"0"` first-event marker. A missing neighbor anchor returns `anchor_missing` and is never repositioned to its tombstone. On the first page `cursorSequence=null` and `throughSequence=null`; the response freezes the high-water. On continuation require both values, re-resolve the same anchor, and verify the cursor sequence names an event/removal row in this exact chat at or below the unchanged high-water. For `before`, require `0 < cursorSequence < anchorSequence <= throughSequence`; for `after`, require `anchorSequence < cursorSequence <= throughSequence`. Query `sequence < (cursorSequence ?? anchorSequence)` or `sequence > (cursorSequence ?? anchorSequence)` and `sequence <= throughSequence` under all four chat equalities, with `ORDER BY sequence DESC` for before and `ASC` for after and `LIMIT limit+1` **separately** for event and removal tables. Require distinct positive signed-64-bit sequences across the merged arms; a tie is a content-free error. A bounded point probe checks first-marker ambiguity even if the alternative marker lies outside the page. For each candidate event, use only a finite indexed removal check to decide `deleted`; never fetch scrubbed text. Merge at most `2 × (limit+1)` rows in Go and return at most 16. Do not filter removed events in SQL with an unbounded skip-to-fill scan: return their `deleted` status. The composite chat-sequence indexes make each arm an indexed range seek plus at most 17 rows. For a nonempty page with more local rows, `nextCursorSequence` is the last returned sequence. A deleted/tombstone row also has a sequence, so continuation never depends on a part-bearing source anchor. An empty or exhausted page returns null. A cursor from another chat or changed high-water is denied; an anchor/direction change is denied when its directional bounds fail. A caller could intentionally choose another valid row in the same chat and skip local rows, so the cursor is never evidence of completeness or authorization. The eventual server executor must bind call authority, anchor, direction and cursor before making a complete-for-job claim.
5. Cap the **complete serialized request** at 8 KiB UTF-8 before JSON decoding, in both TS and native; 16 maximal IDs may exceed this cap and must be rejected rather than truncated. Cap the **complete serialized response including echoes** at 64 KiB UTF-8, with TS checking the raw JSON byte length before parsing. `ids` is all-or-nothing: return one ordered item per input, or `budget_exceeded` with no items; never truncate an ID list. `SaveInbound` already caps each text at `MaxTextBytes`, but legacy rows require SQL `typeof(...)` and `length(CAST(... AS BLOB))` CASE preflight for IDs, reply fields, timestamps and text **before Scan materializes them**. Project `mediaPresent` from presence without returning a media handle. Tombstones never fetch text or media. An invalid exact-ID candidate returns per-ID `unavailable`; an invalid neighbor candidate or lookahead produces a whole content-free error, never skip-to-fill. For neighbors, an oversized first row returns `budget_exceeded` rather than an empty successful page; after one or more fitting rows, stop before the cap and return their last sequence as `nextCursorSequence` with `local_partial`, including when the next bounded lookahead row is too large. Never return null cursor while a known next row was omitted for byte budget. Copy owned rows before returning; the caller owns the bounded result and must discard it when its local operation ends. Do not persist raw context or log it.

The two range arms use the same four equality columns and an index-friendly sequence inequality. They include scrubbed event rows and removals as bounded statuses instead of filtering past arbitrary deleted rows to fill a page. For `after`, reverse the inequality and sort direction; the exact-ID path uses the existing seven-column UNIQUE key and the removal-parent UNIQUE key. Use `INDEXED BY local_event_chat_sequence` or `INDEXED BY local_message_removal_chat_sequence` on the respective high-water and neighbor arms so an account-wide planner choice cannot break the finite chat-range cost bound when statistics change. The required 012 indexes make an absent/mismatched index fail closed; do not add a fallback scan.

```sql
SELECT sequence,
       CASE WHEN typeof(event_id)='text' AND length(CAST(event_id AS BLOB))<=?
            THEN event_id ELSE NULL END AS bounded_event_id,
       -- Apply the same typeof/UTF-8 byte-length CASE to message/part/revision,
       -- source/observed/original times, reply IDs and text before Scan.
       CASE WHEN media_handle IS NULL THEN 0 ELSE 1 END AS media_present
FROM local_event
WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=?
  AND sequence<? AND sequence<=?
ORDER BY sequence DESC LIMIT ?; -- at most limit+1, at most 17

SELECT sequence, event_id, message_id, observed_at
FROM local_message_removal
WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=?
  AND sequence<? AND sequence<=?
ORDER BY sequence DESC LIMIT ?; -- at most limit+1, at most 17
```

The snippet shows the before arm; the after arm uses `sequence>?`, `ORDER BY sequence ASC`, the same chat prefix and bound. The implementation selects all required projected columns with bounded `typeof`/BLOB-byte CASE expressions. It uses an indexed removal-existence check to suppress a deleted event's text, reply and media projection before Go scanning; a deleted event reports its original event sequence/source and no content. A separate removal projects only bounded metadata and a partless parent source. Any invalid neighbor or lookahead candidate aborts with a content-free error; an invalid exact-ID candidate becomes that ID's `unavailable` status. Use bounded indexed point probes for sequence collisions, marker ambiguity and removal checks, with no unbounded materialization.

Require `INDEXED BY local_event_chat_sequence` and `INDEXED BY local_message_removal_chat_sequence` on the high-water and neighbor range arms. Senior review confirmed this planner assertion fits the approved bounded-read promise: statistics may otherwise choose a global sequence scan; missing required indexes fail closed, without fallback. Point probes retain their existing unique/primary indexes. Find each chat high-water with these indexes using `ORDER BY sequence DESC LIMIT 1` on each table, then compare the greater value. Test the two foreign-receiver ranges `receiver_id < account_id` and `receiver_id > account_id` separately with the existing source-identity prefix and `LIMIT 1`; a query that scans all rows to establish absence fails the plan. Materialize at most 34 range rows plus at most 16 point probes and their removal checks per request. Do not use `OFFSET`, `LIKE`, a full-chat count or a post-filtered account-wide page.

`EXPLAIN QUERY PLAN` must show the forced full chat-prefix index for both high-water and neighbor range arms, and the source-identity UNIQUE/removal-parent indexes for point probes. Test with populated uneven chats and updated statistics; a `LIMIT` on an account-wide index that filters `portal_id` afterward is not bounded enough. A fixture whose registry says version 013 over physical 012 tests dbutil metadata compatibility, not a fabricated physical 013 migration: compat 012 permits reopen and compat 013 denies it. The actual source time may be a bridge event/display instant; `observed_at` is this device's wall clock, while qualified WhatsApp `original_message_at` is separate first-original evidence. None of these alone proves source revision order or whole-day coverage. Calendar date and timezone conversion do not enter A.

## Seven-tool boundary and later decision gates

| C32 operation | A treatment | Why it cannot yet be called a complete shared tool |
| --- | --- | --- |
| Specific IDs | Implement exact local point reads, with per-ID missing/deleted/ambiguous and `local_partial` coverage. | Local absence is not source absence; WSS owner authorization and context executor are still absent. |
| Previous | Implement only `local_neighbors:before` in local sequence order. | Local arrival order is not proven source chronology or a complete previous-source window. |
| Next | Implement only `local_neighbors:after` in local sequence order. | Same limit; a later edit/removal invalidates the snapshot. |
| Specific offset | Defer; no API variant or stub. | A signed offset can require an unbounded skip unless a proved rank/index and finite work cap exist. |
| Search term | Defer; no API variant or stub. | Current text has no bounded indexed search strategy; `LIKE ... LIMIT` may scan the whole chat and scrubbed text needs coherent index updates. |
| Date | Defer; no API variant or stub. | Caller timezone, source versus observed time and source-day completeness need a reviewed rule and appropriate chat-time index. |
| Date range | Defer; no API variant or stub. | Same temporal/coverage rule; `LIMIT` alone does not bound an unindexed timestamp scan. |

Before **any** job seal, Plan026 requires a current tenant source head/ref, no unresolved semantic conflict for its canonical claim, settled control barrier, authorized active paid assignment, exact source-day/timezone and prior memory/calendar coverage, shared read-only WSS context with owner/fence/call budgets, and an immutable zero/one/many required-work declaration. A bounded local result cannot set `MemoryExtractionMaterial.completeForJob=true` or pass `ReplyabilityTextWindow.precedingTexts=[]` as an assertion of full context. Before provider dispatch, control must durably select the first authorized funding group; owner attempts and receipts must bind that claim, frozen revision set, model/prompt/version and current fence. Replyability needs an immutable decision receipt atomically linked to its mutable projection; `recordReplyability` alone does not prove a terminal classification. Unknown provider usage, stale refs, late source changes and missing scratch remain nonterminal. One admitted observation need not equal one job or one memory.

The next separate review would add `packages/context` and `packages/contracts/src/context.ts` WSS call/result contracts to the existing authenticated owner socket, plus a client responder and temporary scratch-bound results. It must resolve the current `received`-then-close lifetime and provide a **separate read-only suggestion authorization** that does not acquire the chat upload lease. Only after those proofs should a forward tenant/control schema define immutable work-set cardinality, first funding claim, attempt and classification receipts, then connect existing `admitMemoryExtractionPacket`, `extractOpenAIMemory`, `prepareNoMemoryCommit`, `TenantWriter.commitMemory/commitNoMemory` and `recordReplyability`. No inferred history completion, fake provider result, extra raw retention, alternate group raw-chat access or production Fly lifecycle claim is part of A.

## Acceptance and evidence limits

On a disposable native Store, prove exact owner/account/chat, live runtime generation, a foreign receiver ambiguity, absent versus empty part, `""` versus `"0"` first-event ambiguity, explicit `"0"` refusal, null revision refusal, duplicate/revision IDs and repeated request order, tombstone scrubbing with no text/media/reply materialization, same-watermark original-time enrichment, changed high-water after local removal, empty/missing/deleted/unavailable outcomes, resume after a partless tombstone, cursor directional/anchor clamps, wrong-chat and changed-high-water denial, and deliberate same-chat skip remaining local-partial, sequence ties, full ordered IDs versus all-or-nothing 64 KiB rejection, a later-row budget continuation and maximal escaped 8 KiB request rejection. Test malformed legacy metadata through SQL preflight before Scan, invalid neighbor/lookahead whole-error behavior, and five-second expiry including runtime mutex wait. Actual-schema `EXPLAIN QUERY PLAN` already justified both 012 indexes; verify every implemented high-water, before/after, exact-ID, removal, ambiguity and collision path with 012 and assert no account-wide scan behind `LIMIT`. Prove 011→012 and fresh-012 upgrade and reopen, plus compat-012 acceptance and compat-013 denial for registry version 013. Exercise strict JSON through a real Go Runtime fixture and the TypeScript wrapper, then a signed iOS app harness for Swift→Go→TypeScript. Check Kotlin source/build and defer Android runtime proof; if the positive iOS harness cannot run, record native binding as unverified. Restore the normal app and update the handoff. Include stale connection and linked-account denial. Check source-time, observed-time and original-time fields remain distinct. Native simulator/physical-source, WSS tool execution, provider quality, full history, job sealing, terminal ACK, Fly reset and C88 independent-handle concurrency remain separate proof gates.


## Execution and evidence — 2026-10-03 00:56 +08

Root implemented the reviewed application slice; the Sol senior reviewed the final diff and five Luna contributors supplied tests/audits. The strict shared contract, indexed native Store reader, five-second handle/link-fenced Runtime method and real Expo/Swift/Kotlin/TypeScript bridge are present. Native migration012 adds only the two chat-sequence indexes; six latest-version fixtures were advanced without rewriting old migrations. Forced indexed query plans, compatibility012 acceptance/013 refusal, same-watermark metadata enrichment, first-marker ambiguity, scrubbed tombstones, bounded lookahead and int64/byte limits are tested. The final wrapper additionally refuses an unsupported neighbor anchor or a continuation cursor above the returned watermark, including an empty successful page.

Full offline Go passes both packages (`localmatrix` 4.383s; `mobile` 6.429s), including the real five-second mutex-wait deadline. New contract tests pass10/69 and final wrapper tests9/53. The combined six-file TypeScript run recorded59 passes, one lint-CLI timeout and611 assertions; all54 product tests passed. That unchanged CLI test overlapped full lint/Xcode work and exceeded its five-second test deadline. Its isolated required suite passes6/192 with the CLI completing in3.983s. This environmental timeout and its isolated verification are separate from C88: the unchanged independent-handle contention failure from Plan034 remains open. The whole canonical suite was not rerun for this slice. Required lint, root/mobile typechecks, formatting/diff and contracts/control/ingest builds pass; the final wrapper change also passed targeted lint/format and full TypeScript checking.

An actual signed iOS26.5 Release harness installed/launched as PID84433. Its Hermes contract checks accepted two valid queries and three valid results and refused six invalid queries/four invalid results. Swift→Go→JS refused nine malformed, oversized, unsupported-realm, stale/foreign-handle or unlinked-account calls; the real TypeScript wrapper also refused the unlinked read. The content-free report completed at2026-10-03 00:32:52 +08 and is retained in ignored `docs/scratch/plan035-ios-report.json`. The harness opened an empty native runtime, listed zero linked accounts and closed it; it did not log in or pair. Positive linked-account native output and `scope_mismatch` could not be exercised there; separate real Go Runtime fixtures prove the local linked fixture path, not authentic source authority.

The harness was uninstalled and the normal signed app restored. On the first restored build (PID86472), GUI inspection verified Chats→Connections→WhatsApp phone-number prompt→Cancel→Chats without entering/submitting a number. After the final wrapper guard, the standard app was rebuilt, installed and launched as PID89810; fresh accessibility/screenshot inspection verifies the normal Chats screen with zero loaded accounts. Read-only inspection shows native schema12/12, zero linked logins and zero upload batches in all three connector databases. The earlier Mac-lock visual gate is superseded by this evidence. Kotlin is source-only evidence; no Android build/runtime or physical-device validation was performed.

No provider/cloud/Fly action, source-account login, message send, paid call or allowance change occurred. Context WSS execution, authentic linked-account output, source history/chronology, complete inference coverage, immutable funded work, terminal ACK, production reset and C88 remain open. Plan036's separate context-read transport is under resolved specification review; the local reader cannot assert `completeForJob` or authorize peer raw-chat access.
