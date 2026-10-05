# Plan 039 — Bounded owner-local literal search

Status: **implemented and senior-reviewed; local evidence recorded below**, 2026-10-05, Asia/Kuala_Lumpur. The principal selected bounded literal matching over indexed chat candidates, including one- and two-character Chinese terms, with cursor progress through examined candidates and explicit local scanned coverage. This does not authorize a product caller, provider/model API, source-completeness claim, FTS/tokenizer, new dependency, database migration, or history work. Plan041's selected observer slice remains separate.

## Contract decision

Add one `local_search` operation to the shared owner-local context toolset in [context requirements](../requirements/context-tools.md), using literal UTF-8 substring matching over `local_event.text`.

- Match exact UTF-8 bytes with case and diacritics preserved. Do not normalize Unicode, case-fold, strip marks, stem words, trim whitespace, or interpret syntax. `%`, `_`, and combining marks are ordinary literal bytes; `明` and `明天` are valid terms.
- Require a well-formed, nonempty term of **1–256 UTF-8 bytes**, reject NUL and unpaired UTF-16 surrogates at the TypeScript boundary, and reject invalid UTF-8 in native input. A single Unicode scalar is valid. The query stays transient: do not persist it, include it in logs, metrics labels, traces, or crash diagnostics.
- Fix the comparison contract at `matchVersion: "literal_utf8_v1"`. A continuation cannot change this value.
- Search only the already admitted owner's local message text. Do not search media handles, attachments, normalized media evidence, another tenant's memory, or remote source data. Return each hit as the existing bounded found-event row with its exact owner chat and source reference. Current removal/tombstone checks apply before returning a hit.
- Treat each retained event revision as its own candidate and preserve its full `(messageId, partId, revisionId)` source reference. Do not collapse edits by message ID or claim that search determined the current remote/source head; source-currentness remains a separate admission check.
- A successful result always has `coverage: "local_partial"`. `scanComplete: true` means only that the **readable local range** at the captured append watermark was exhausted; it does not freeze in-place source heads, certify every unselected time-index row, or mean connector history, the source service, or a source day is complete.

This preserves short Chinese search without a custom tokenizer or text-index build feature. It is candidate scanning over an indexed chat sequence, not an inverted text index; work is explicitly finite per call and can require many pages.

## Wire shapes and cursor binding

Add a strict query/result branch to `packages/contracts/src/context.ts`, retaining the existing version, connection/generation/account/chat scope and nullable `throughSequence` convention:

```ts
kind: "local_search";
term: string; // exact 1–256 valid UTF-8 bytes, no NUL
matchVersion: "literal_utf8_v1";
fromInclusive?: LocalContextUtcInstant;
toExclusive?: LocalContextUtcInstant;
limit: number; // 1–16 hits
cursor: LocalContextSearchCursor | null;
```

`fromInclusive` and `toExclusive` are both absent or both present. A present range is half-open, UTC, positive, and at most **31 days**, using the same timestamp rules as `local_date_range` in Plan037. The first request has `throughSequence: null` and `cursor: null`; every continuation carries the captured sequence watermark and a cursor. `changed` on a different current append watermark returns no hits or cursor.

`LocalContextSearchCursor` binds all semantics needed to resume without reinterpreting the position:

```ts
{
  chat: LocalContextChat;
  term: LocalContextSearchTerm;
  matchVersion: "literal_utf8_v1";
  fromInclusive: LocalContextTimeOrder | null;
  toExclusive: LocalContextTimeOrder | null;
  throughSequence: LocalContextSequence;
  order: "sequence" | "source_time_sequence";
  lastSequence: LocalContextSequence;
  lastSourceTimeOrder: LocalContextTimeOrder | null;
}
```

For an unbounded-in-time query, `order` is `sequence` and `lastSourceTimeOrder` is null. For a date-bounded query, `order` is `source_time_sequence` and the key is the exact normalized indexed timestamp. The contract requires the cursor chat, exact term bytes, version, optional interval, watermark and order to match the containing query; the cursor sequence cannot exceed the watermark; the source-time key must be within its half-open interval. The range's accepted input instants normalize to the Plan037 fixed-nine-digit cursor bounds.

The success result strictly echoes term, version, optional interval, requested cursor and other query fields, and contains at most `limit` hits, `scannedCandidateCount` from 0 through 256, `scanComplete`, and `nextCursor`. Unbounded-in-time hits are the existing `LocalContextFound` shape; time-bounded hits add the normalized `sourceTimeOrder` used to order and validate that page. Validate these semantics at the contract, native, responder and worker boundaries: the paired null watermark/cursor rule; exact chat, term bytes, version, range and order; positive cursor sequence no greater than the watermark; hits ordered strictly after the requested cursor and within the range; every hit's text literally matching the term; `hits <= examined <= 256`; strict incomplete-page cursor progress; and the next cursor at or after every returned hit. If complete, `nextCursor` is null. If incomplete, it is nonnull and names the **last fully examined candidate**, not a returned hit guessed from the page. A zero-hit partial page must advance. A limit stop must leave the next candidate unconsumed, and a page that examines exactly 256 candidates may conservatively report incomplete. No candidate only selected as an index key counts as examined.

Failures are content-free: `changed`, `scope_mismatch`, `index_incomplete`, `source_time_unavailable`, and `budget_exceeded` have no hits, term, requested-cursor echo, or continuation cursor. Do not inherit a success echo through a common result spread. An output that would exceed the existing 64 KiB native result limit returns `budget_exceeded` without advancing; the caller may retry at the same request cursor with a smaller hit limit. No search term or match text is included in failure details.

## Explicit work and wire budgets

These per-call bounds preserve Plan035/036/037 limits; they do not raise shared WSS or native caps.

| Work or payload                      |                                                                                                                                                                             Bound |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| UTF-8 term                           |                                                                                                                                                                       1–256 bytes |
| Time interval, when supplied         |                                                                                                                                                                   at most 31 days |
| Returned hits                        |                                                                                                                                                    1–16, existing `limit` ceiling |
| Fully examined candidates            |                                                                                                                                                       at most 256 per native call |
| Candidate row text                   |                                                                                                                    at most 32,000 UTF-8 bytes, using the existing found-row bound |
| Candidate text inspected in one call |                                                                             at most 256 KiB; do not examine the next candidate if its preflight text size would cross this budget |
| Source-row projections               |                                                                                                                          at most 256, **including an unconsumed final candidate** |
| Indexed integrity probes             | at most two per source projection, using the existing sequence-collision and empty-revision/`0` ambiguity checks; fixed scope, watermark, progress and cursor probes are separate |
| Date-index candidate entries         |                                                                                           at most 256 per call; fixed progress and exact-scope invalid-marker probes are separate |
| Search scan time                     |           an actual **2-second SQL child context** for key collection and projections within the existing **5-second** `ReadLocalContext` parent context and one read transaction |
| Native request/result JSON           |                                                                                                                                                      existing 8 KiB / 64 KiB caps |
| WSS call/result envelope             |                                                                                                                          existing 16 KiB / 80 KiB caps and shared call/byte debit |

The candidate SQL projection reports text type and byte length, then conditionally returns the text body **only when** it is valid, at most 32,000 bytes and fits the remaining aggregate budget. Go must not receive, decode as UTF-8 or search an over-budget body. A malformed, wrong-type or over-32,000-byte candidate fails content-free; a valid body that does not fit remains unconsumed, returning the prior examined cursor or `budget_exceeded` if no candidate was examined. Count a candidate only after full validation and matching or safe tombstone exclusion. Do not add an unbounded `COUNT` or repair scan. If the encoded success would exceed the existing result cap, return `budget_exceeded` without partial hits or a cursor.

## Native query and cursor execution

No migration is needed. Unfiltered searches use Plan037's `local_event_chat_sequence` index (schema 12). Time-bounded searches require Plan037's completed `local_context_time_index_progress` and reuse `local_context_time_chat_order` (schema 13). They must not scan chat text first and then apply a date filter.

For an unfiltered page, collect only the next bounded candidate sequence keys before loading/matching text:

```sql
SELECT sequence
FROM local_event INDEXED BY local_event_chat_sequence
WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=?
  AND sequence>? AND sequence<=?
ORDER BY sequence ASC
LIMIT 256;
```

The first cursor position is zero. For a date-bounded page, select keys in the exact source-time order already guaranteed by schema 13:

```sql
SELECT sequence, source_time_order
FROM local_context_time_index INDEXED BY local_context_time_chat_order
WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=?
  AND valid=1 AND source_time_order>=? AND source_time_order<?
  AND (source_time_order,sequence)>(?,?)
ORDER BY source_time_order,sequence
LIMIT 256;
```

Omit the tuple clause on the first page. First check index progress and an exact-scope `valid=0` marker as Plan037 specifies; return `index_incomplete` or `source_time_unavailable` before returning any page. The completed progress and maintained write path are the authority for the time index. A bounded seek cannot detect a missing **unselected** row elsewhere in that index; do not claim all-index integrity or add a full repair scan. For every selected key, use one exact-primary-key source projection with the existing bounded metadata guards, verify owner chat, source-time key for range queries, sequence watermark, removal state and source identity before literal matching. Preserve `verifyContextRow`'s indexed sequence-collision and empty-revision/`0` ambiguity checks, at most two probes per projected candidate. Sequence is primary-key unique; multiple matches for one source reference are separate exact event observations, while a deleted/tombstoned event cannot become a hit. A missing selected source row, selected key mismatch or invalid cursor index row fails content-free rather than being repaired or skipped.

The search-specific source projection must gate text **inside SQL**, before `Scan` can allocate it in Go. Reuse the existing `contextEventColumns` metadata constraints, adding a reported `typeof(text)` and `length(CAST(text AS BLOB))` and a conditional text column in this branch. The condition includes the caller's remaining aggregate byte allowance:

```sql
CASE WHEN context_removed=0 AND typeof(text)='text'
          AND length(CAST(text AS BLOB))<=32000
          AND length(CAST(text AS BLOB))<=? /* remaining bytes */
     THEN text END AS bounded_text
```

The separate type/length projection distinguishes malformed/oversized text from a valid row that does not fit. Neither path loads that body into Go. The existing checked metadata fields and exact source reference still determine whether a tombstone can be safely excluded. One selected candidate consumes one source projection even if its valid body cannot fit and remains unconsumed for continuation.

Use Go `strings.Contains(row.Message.Text, term)` only after UTF-8, NUL, row-type and row-byte validation. It implements the specified literal behavior without SQL pattern semantics. Search candidate order is sequence ascending without date bounds and `(source_time_order,sequence)` ascending with bounds. Output hits keep that order. A time-bounded hit's `sourceTimeOrder` must equal the key returned by the time index. Detect duplicate exact source references within the bounded candidate batch as an integrity failure; never choose an arbitrary candidate. Verify both query plans select the intended named index and use a bounded range on a fixture with many unrelated chats; reject an unbounded scan or temp sort before implementation is considered complete.

Candidate keys may be read into a fixed 256-entry slice, but cursor advancement happens only after that exact row is fully validated and matched (or safely excluded as a nonmatch/tombstone). The loop stops when it reaches 16 hits, 256 examined candidates, the aggregate-byte boundary, the two-second SQL deadline, or candidate exhaustion. At most 256 source projections run **including a projected but unconsumed final candidate**. Check remaining time before starting each SQL operation; stop cleanly between candidates while the transaction and parent remain live. On that resumable stop return `scanComplete:false` and a cursor at the last fully examined row. If no candidate was fully examined before an ordinary budget stop, return content-free `budget_exceeded` with no cursor. When exactly 256 candidates were examined, conservatively report incomplete; the next page may return an empty complete page. Thus neither a zero-hit page nor an exact-limit page can silently skip a candidate.

Create one child `context.WithTimeout` of **2 seconds** for search-specific SQL index progress/cursor checks, key collection and candidate/integrity probes, inside the existing 5-second parent and one read transaction. A partial page is valid only when the last SQL operation completed, the transaction and parent remain live, and the loop stopped cleanly between candidates before child cancellation. A SQL call interrupted by child cancellation or a failed transaction cannot return partial success; close/drain rows and roll back before returning a content-free failure. No search continues after cancellation. The two-second bound is an actual cancellation deadline, with tests for cancellation and no late work; it is not an unsupported hard wall-clock guarantee about a blocked driver call.

`throughSequence` detects appended observations only, as documented in Plan037. It does not freeze in-place metadata, find unselected missing index entries or prove remote completeness. A subsequent source-day job still needs its own authorized exact source-head and currentness evidence.

## TypeScript and shared WSS fit

Keep one shared operation rather than adding memory- and suggestion-specific search endpoints. The `LocalOwnerContextQuery` union and `assertLocalContextResult` in `packages/contracts/src/context.ts` validate strict fields, candidate count, result byte shape, exact cursor/query echoes, range bounds, timestamp order and completion/cursor consistency. `messenger/modules/connector-runtime/go/mobile/context.go` strictly decodes the same query, rejects malformed term/cursor/date shapes before Store access, projects only bounded local rows, and checks encoded native request/result sizes.

`messenger/modules/connector-runtime/go/localmatrix/context.go` adds `ContextSearchQuery`, `ContextSearchCursor`, `ContextSearchResult` and a single `readContextSearch` branch inside `Store.ReadLocalContext`; it reuses the existing sequence/time indexes and one read transaction. `messenger/modules/connector-runtime/go/mobile/context.go` validates the **raw JSON string tokens** for the query term and nested cursor term before Go JSON decoding can replace lone `\\uD800`–`\\uDFFF` escapes with U+FFFD. Accept valid surrogate pairs, literal U+FFFD, normal escapes and non-BMP terms; reject lone high/low surrogates. A narrow shared term-token validator is justified for those two fields; do not add a generic JSON framework or dependency. Continue to reject malformed raw UTF-8 before decoding. `messenger/src/connectors/runtime.ts` and `messenger/src/data/context.ts` retain their existing copied-query, owner-scope, deadline, cancellation and late-result checks, extending only their strict query/result branches. `packages/ingest/src/server.ts` retains the existing context tool call/byte budget and keeps raw query text out of diagnostics. No server-side text search, owner DB, queue, FTS, trigger, backfill, background task or search index is introduced.

Proposed TypeScript fit:

```ts
const LocalContextSearchTerm = type("string > 0")
  .atMostLength(256)
  .narrow(
    (value: r<string>) =>
      !value.includes("\0") &&
      new TextEncoder().encode(value).byteLength <= 256 &&
      new TextDecoder().decode(new TextEncoder().encode(value)) === value,
  );

const SearchQuery = type({
  "+": "reject",
  ...QueryScope,
  kind: "'local_search'",
  term: LocalContextSearchTerm,
  matchVersion: "'literal_utf8_v1'",
  "fromInclusive?": LocalContextUtcInstant,
  "toExclusive?": LocalContextUtcInstant,
  limit: type("number.integer >= 1").atMost(16),
  cursor: LocalContextSearchCursor.or("null"),
});
```

The actual assertion also requires both time bounds together, requires the cursor/null pair to agree with `throughSequence`, and binds all cursor fields above. Reuse the existing UTF-8/canonical instant conventions; do not export a competing date or chat policy.

## Resolved implementation files and proof order

1. `packages/contracts/src/context.ts`; `tests/contracts/context-search.test.ts` (or an adjacent context-contract fixture): extend the existing `LocalOwnerContextQuery`/`LocalOwnerContextResult` unions and `assertLocalContextResult` with the strict query, cursor, success and content-free failure branch. Reuse its current UTF-8 and canonical UTC definitions. Cover exact echo/binding, literal-match, order, count, progress, completion and failure shapes. Add a new test file to `package.json`'s canonical `test` command and `format:check` scope if created.
2. `messenger/modules/connector-runtime/go/localmatrix/context.go`; `messenger/modules/connector-runtime/go/localmatrix/context_search_test.go`: add `ContextSearchQuery`/cursor/result and one branch in `Store.ReadLocalContext`; use existing schema 012/013 indexes, conditional SQL text projection, at most 256 projected candidates and two existing indexed integrity probes each, one read transaction and actual 2-second child SQL context. Test zero-hit progress, unconsumed over-budget candidate, selected index/source mismatch, parent/child cancellation and no late work. Inspect `EXPLAIN QUERY PLAN` for both candidate seeks **and** integrity lookups; no migration or full repair scan.
3. `messenger/modules/connector-runtime/go/mobile/context.go`; `messenger/modules/connector-runtime/go/mobile/context_search_test.go` (or existing context tests): extend strict raw JSON decode, term/cursor surrogate-token check, query/result projection, native 8/64 KiB caps and cancellation. Direct native fixtures cover lone/pair/U+FFFD/escaped/non-BMP terms and nested cursor term independently.
4. `messenger/src/connectors/runtime.ts`, `messenger/src/data/context.ts`, and `packages/ingest/src/server.ts`; extend `tests/messenger/connector-context.test.ts`, `tests/messenger/context-responder.test.ts`, and the existing authenticated WSS context integration fixture. Keep exact owner/device/reservation/fence, call/byte budget and late-result checks, and exercise the same search fixtures through both shared consumers. No UI/product caller or provider/model API in this slice.
5. Run offline Go package tests, Bun 1.4.2 lint/typecheck/contracts/messenger/context/transport tests, `bun test tests/lint`, formatting and builds, then the scoped authenticated TLS fixture. Test time/byte/candidate cutoffs, strict cursor/result semantics, cancelled SQL, and absence of term/matched text in persistent storage, logs, metrics labels or traces. Senior reviews the actual diff. Keep static, native-host, signed-device, source-account and production evidence separate; no paid or source probe.

## Acceptance matrix

- **Literal semantics:** `明`, `明天`, `%`, `_`, whitespace, U+00E9 versus `e` followed by U+0301, and case differences match only exact substrings; no normalization, tokenization or pattern interpretation. Reject empty/NUL, malformed UTF-8, lone surrogates and terms over 256 UTF-8 bytes.
- **Indexed candidates:** prove exact-chat sequence range seeks without a filter; prove the date filter is sourced from the completed Plan037 time index before text access. Many unrelated-chat rows do not increase candidates or get scanned. A missing **selected** source/index row, mismatched selected key or cursor index row, invalid marker or incomplete index fails content-free. Do not claim detection of missing unselected date-index entries through a bounded seek.
- **Progress:** a zero-hit page advances to its last examined candidate; continuation returns later hits without duplicates or omissions. A page stopping at 16 hits resumes after its 16th fully examined candidate. An unexamined next candidate remains first on continuation. Range cursors bind date interval, order and nanosecond key; all cursors bind exact chat, term, version and captured watermark.
- **Budgets and cancellation:** fixtures at 256 projected candidates (including one unconsumed final) and 256 KiB prove bounded progress; SQL does not project an over-budget body to Go, while a malformed/over-32,000-byte body fails safely. A clean stop before the child SQL deadline returns only rows/cursor after the last fully examined candidate, or content-free `budget_exceeded` if none was examined. Interrupted SQL/transaction/parent context never returns partial success or leaves a late operation. A response above 64 KiB does not leak a partial hit set or advance the cursor.
- **Privacy/authority:** tombstoned, removed, malformed, foreign-chat and late/cancelled rows never appear; terms/hits are absent from persistent tables and diagnostic output. No group memory grant authorizes another member's raw chats. A complete local scan remains `local_partial` and cannot seal source-day work.

The principal approved this application scope and the refinements above under C72/C77. The implementation must stay within these files and limits, receive senior actual-diff review, and show the stated evidence. The candidate walk is not an inverted index or whole-history completeness proof.

## Execution evidence — 2026-10-05

The shared strict `local_search` contract, Store candidate walk and native decoder/encoder are implemented. Existing TypeScript wrapper, responder and authenticated worker transport carry the new branch without a second executor. The root test selector includes its contract fixtures. No schema, dependency, product caller, provider call or history operation was added.

Senior actual-diff review accepts the Store and mobile paths and the final empty-watermark semantic guard. SQL directly projects NULL instead of an otherwise valid text body that exceeds the remaining aggregate byte budget; a fixture checks that Scan receives no body. Store fixtures cover exact literals, short Chinese, case/combining marks, zero-hit progress, unconsumed candidates, aggregate bytes, date order, index-key corruption, tombstones, malformed and foreign rows, index plans, and channel-controlled cancellation. Mobile fixtures cover strict raw term decoding, scope/cursor semantics, numeric cursor order, failure privacy and the native response cap. Full offline application Go tests pass.

One completed canonical Bun1.4.2 run passes **716 tests, zero failures, 8,745 assertions across93 files**. This frozen run precedes the final two-line guard rejecting examined candidates at watermark zero. The final guard and its fixture separately pass with the required lint suite: **14 tests/238 assertions**, comprising eight search contract cases and six lint cases. Final lint, root/mobile types, formatting, diff, contracts/control/worker builds and built-service smoke **2/28** pass. No whole-suite retry was used after the final guard.

The authenticated TLS/WSS fixture proves the new search operation over real local transport. This is synthetic owner-authorized transport evidence, not a source-account or provider proof. The retained iOS app still uses reviewed native014 code for the independent Plan038 TLS test; these new Go methods have not been rebuilt into or exercised on that Simulator. Native Simulator search output, source-currentness, complete history and any product/model search caller remain open. No source send, cloud operation, provider call or spending occurred.
