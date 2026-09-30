# Ingest calendar history — C84 continuation

Status: **private contract, transaction and owner projections implemented and locally verified**. Prepared, reviewed and verified 2026-09-30, Asia/Kuala_Lumpur, under standing C72/C77 authorization. Live extraction, calendar UI and suggestion freshness remain gated. This refines [plan 006](006-sprint-continuation-to-suggestions.md), M01–M04 and I02. Read [current decisions](../requirements/decisions.md), [memory requirements](../requirements/memories-and-retention.md), and [ledger](ledger.md).

## Confirmed requirements and reviewed scope

C84 removes the fact-effective date from memories and creates an owner-DB calendar companion generated during ingest. Each calendar change belongs to a new cited memory and the same fenced transaction/receipt. Updates and cancellations append history; cancellation references a predecessor with null range values. The owner subsequently confirmed that date-only mentions appear as calendar dates marked **time unspecified**, while timed mentions require an explicit timezone in evidence. There is no owner/device-timezone fallback.

The first slice is a private, locally tested contract, validator, tenant transaction and projection. It retains the current one-memory-per-job commit, with zero to 32 calendar operations in that commit. It adds neither a multi-memory batch nor a zero-memory terminal receipt. No standalone calendar writer, live extraction caller, group calendar database, calendar UI, provider call, notification/reminder, recurrence engine or external calendar integration belongs to this slice. These bounds are operating limits, not new product limits.

Mentioned calendar time never orders memory history. Trusted source processing bounds and server recorded time remain separate provenance. Preserve date-only values without assigning midnight or an all-day busy duration. [Temporal research](../research/2026-09-30T14-58-27.calendar-value-semantics.md) supports the distinction; the exact storage contract below is a project-specific design, not an iCalendar implementation.

## Resolved file structure and sequence

1. `packages/contracts/src/memory.ts` and `packages/contracts/package.json`: add strict ArkType extraction/calendar candidates and export `./memory`; use runtime schemas as the inferred type source. `tests/contracts/memory.test.ts` covers shapes and bounds.
2. `packages/storage/migrations/tenant/006-memory-calendar.ts`: forward-only empty-derived-state migration; remove `effective_at`, add trusted source bounds, semantic receipt digest and append-only calendar table. Register it in `packages/storage/src/migrate.ts`; advance `TENANT_SCHEMA_VERSION` and the exact migration manifest in `packages/control/src/tenants.ts`. `tests/storage/calendar.test.ts` covers migration, SQL integrity and transaction behavior; extend provisioning tests for version 6.
3. `packages/memory/src/validate.ts`: separate provider-owned candidate from trusted job/commit metadata, validate admitted citations and predecessor scope, and construct a copied `CommitMemoryInput`. `tests/memory/validate.test.ts` covers the temporal and evidence boundaries.
4. `packages/storage/src/tenant.ts`: update `TenantSchema`/commit types, snapshot mutable input before queueing, implement semantic replay and commit calendar rows inside `TenantWriter.commitMemory`. Extend `tests/storage/receipts.test.ts`, `tests/storage/receipt-contender.ts`, `tests/storage/source-change.test.ts` and `tests/storage/isolation.test.ts` for restart, races, rollback and exact owner/connection/chat scope.
5. `packages/memory/src/project.ts`: replace the memory effective-time projection/cursor with trusted source bounds. Add `packages/memory/src/calendar.ts` for owner-scoped active-window and history reads; test in `tests/memory/calendar.test.ts`. Update `tests/memory/project.test.ts` and `tests/memory/retrieve-candidates.test.ts` for the changed memory shape/order.
6. Update existing typed synthetic callers in `tests/suggest/{cache,context,openai-responses,source-invalidation}.test.ts` and `tests/integration/{synthetic-path,suggestion-kernel}.test.ts`, plus the private runners `tests/integration/openai-synthetic.ts` and `tests/integration/turso.test.ts`. `packages/memory/src/retrieve.ts` and `packages/suggest/src/context.ts` inherit the new memory shape; change their implementation only if compilation or an exact projection requires it. Do not add calendar rows to suggestion context in this slice.
7. Add the new tests to the explicit root `package.json` test list. Reconcile the superseded effective-time paragraph in plan 006 and the memory-history skill's outdated recorded/effective wording as a separate documentation edit. Keep plans 007, this plan and the ledger current with exact results and open gates.

No new dependency, compatibility flag, provider adapter, generalized temporal framework or one-to-one provenance helper table is needed. Use current `r`/`wr` parameter and callback conventions. Each new file above owns a distinct contract, migration, projection or substantive test suite.

## 1. Candidate and trusted input

The provider controls derived content, admitted source-reference selections, supersession selections and proposed normalized calendar values. It never chooses tenant/connection/chat scope, source processing bounds, memory/calendar IDs, recorded time, extraction version, receipt/funding identity or worker fence. Bind those from the already admitted job and server call. A typed provider input is not proof of semantic grounding.

The inferred shape is equivalent to the following; implementation uses strict ArkType unions with `+ : reject` at every object boundary, not handwritten interfaces as a second wire schema:

```ts
// Shape illustration; types are inferred from runtime schemas.
type CalendarCandidate =
  | {
      kind: "date";
      previousEntryId: string | null;
      fromDate: string;
      toDate: string;
    }
  | {
      kind: "instant" | "range";
      previousEntryId: string | null;
      fromAt: string;
      toAt: string;
      timeZone: string;
      timeZoneSourceRefId: string;
    }
  | { kind: "cancel"; previousEntryId: string };

type MemoryExtractionCandidate = {
  content: string;
  sourceRefIds: string[];
  supersedesIds: string[];
  calendar: CalendarCandidate[];
};
```

Use existing `OpaqueId` for IDs; content is nonblank and at most 8 KiB UTF-8; citations are 1–100 unique IDs, supersessions 0–100 unique IDs and calendar 0–32 operations. Also bound the serialized candidate to 64 KiB before parsing at its future transport/provider boundary. Reject overflow; do not silently truncate a cancellation or a cited fact. Local validator tests enforce actual UTF-8 bytes, not only string length.

`MemoryCandidateJob` keeps its existing trusted `connectionId`, `chat`, canonical UTC `sourceStartAt < sourceEndAt`, admitted evidence and supersedable memories. Add a bounded list of admitted predecessor entries containing entry ID, linked memory ID and exact connection/chat identity. This list admits a model reference; the transaction rechecks the live head. Commit metadata supplies IDs, recorded time, extraction version, funding identity and fence; pair server-generated calendar IDs with validated operations only after parsing. The returned commit input owns copies of all arrays and nested objects, including calendar operations.

`validateMemoryCandidate(candidate, job, metadata)` still requires at least one primary citation whose trusted original source time falls in `[sourceStartAt, sourceEndAt)`. It verifies every citation against admitted current evidence; timezone evidence must be one of those citations. Missing or untrusted source time cannot be replaced with message receipt time. Source bounds in the commit input are copied from `job`, never the candidate.

## 2. Temporal values and unresolved evidence

| Kind      | Stored values                                          | Rule                                                                                                                                                                |
| --------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `date`    | `from_date`, `to_date`; timestamp and zone fields NULL | Valid Gregorian `YYYY-MM-DD`, start inclusive/end exclusive, start < end. A single date uses the following date as its exclusive end. Display **time unspecified**. |
| `instant` | `from_at = to_at`; explicit zone and its cited source  | Canonical UTC `YYYY-MM-DDTHH:mm:ss.sssZ`. A known point in time; no invented duration.                                                                              |
| `range`   | `from_at < to_at`; explicit zone and its cited source  | Canonical UTC endpoints, start inclusive/end exclusive.                                                                                                             |
| `cancel`  | All date/time/zone fields NULL; predecessor required   | Explicit cancellation/retraction in the new cited memory. Never create from mere source loss.                                                                       |

`timeZone` is `UTC`, a known numeric `±HH:MM` offset, or an accepted IANA identifier supported by the runtime; cap it at 100 characters. Reject unknown-offset `-00:00`, abbreviations with unresolved meaning, invalid zones and malformed/overflowing dates. Persist the explicit zone and `time_zone_source_ref_id`; source-reference existence alone does not establish that the text actually mentions that zone.

This first contract accepts **normalized** values; it does not implement a natural-language datetime parser. Extraction must leave ambiguous dates, unresolved relative dates, local times without an explicit zone, and unresolved daylight-saving folds/gaps in memory prose. It must not downgrade a stated but unresolved time to “time unspecified” as though the message omitted a time. Date-only phrases can become rows once their actual calendar date is resolved from evidence; “Monday” near a day boundary is not automatically resolved from a UTC ingestion bucket. Recurrence and one-sided/open-ended ranges remain prose until separately specified. No current-time, machine-locale or owner-timezone fallback is permitted.

For a future extraction prompt, require the cited text to support the normalized date/range, timezone and update/cancel meaning. Explicit timezone recognition, UTC conversion, ambiguity rejection and factual extraction quality need labeled examples before live use. The local structural validator cannot certify them, and this plan makes no such claim.

## 3. Tenant migration and constraints

Keep migrations 001–005 immutable. Migration 006 first requires an empty `PRAGMA foreign_key_check` result and checks both `memory_events` and `processing_receipts` for any row. Throw a content-free error before DDL on either integrity failure or populated derived state. Existing source metadata can remain. There is no backfill from `effective_at`, destructive reset, silent data deletion, unknown-provenance fallback or automatic replay of private content. A populated legacy database requires its own reviewed provenance-preserving migration. Verify actual state before any non-disposable migration; historical absence of a hosted tenant is not proof of current absence.

For verified empty derived state, drop `memory_events.effective_at`; add NOT NULL `source_start_at` and `source_end_at` directly to `memory_events`. A separate one-to-one source-interval table adds no ownership or lifecycle boundary. Enforce `source_start_at < source_end_at` and canonical UTC in the writer. Add NOT NULL `processing_receipts.semantic_digest`, a versioned SHA-256 digest encoded as 64 lowercase hex characters. Enforce the exact length/hex form. The operation digest is derived inside the storage writer; never trust a caller-supplied digest.

Code-fit schema sketch (the migration contains complete CASE/CHECK expressions):

```sql
CREATE TABLE calendar_entries (
  id TEXT PRIMARY KEY,
  memory_id TEXT NOT NULL REFERENCES memory_events(id),
  connection_id TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  previous_entry_id TEXT UNIQUE REFERENCES calendar_entries(id),
  kind TEXT NOT NULL CHECK (kind IN ('date', 'instant', 'range', 'cancel')),
  from_at TEXT,
  to_at TEXT,
  from_date TEXT,
  to_date TEXT,
  time_zone TEXT,
  time_zone_source_ref_id TEXT REFERENCES source_refs(id),
  CHECK (previous_entry_id IS NULL OR previous_entry_id <> id)
);
CREATE INDEX calendar_entries_memory ON calendar_entries(memory_id);
CREATE INDEX calendar_timed_window
  ON calendar_entries(connection_id, chat_key, from_at, id)
  WHERE kind IN ('instant', 'range');
CREATE INDEX calendar_date_window
  ON calendar_entries(connection_id, chat_key, from_date, id)
  WHERE kind = 'date';
CREATE INDEX calendar_history
  ON calendar_entries(connection_id, chat_key, recorded_at DESC, id DESC);
```

Derive `connection_id`, canonical `chat_key` and `recorded_at` solely from the newly committed memory. These query columns are justified by the concrete indexed candidate scans below; the model never supplies them. Reads recheck joined memory scope and recorded time and fail closed on a mismatch. The memory-ID FK is retained; no composite FK, duplicated ownership authority or `calendar_active` table is introduced. Keep `kind` out of the timed index's leading columns so instant/range entries interleave in start order.

The complete SQL CHECK must return false rather than NULL for an invalid variant: require all variant-specific fields `IS NOT NULL` and all other fields `IS NULL`; require equality for instant, strict increasing endpoints for range/date, and a non-null predecessor for cancel. SQLite's NULL CHECK behavior must not admit malformed hybrids. Calendar citations inherit the linked memory's exact provenance; the separate zone-source FK records which admitted citation supports the zone. Enforce its membership in the new memory's citations in the transaction.

The predecessor UNIQUE constraint permits independent roots with NULL predecessors and prevents two successors of one row. It does not establish ownership, current-head status or semantic identity by itself; those are transactional checks. Derive heads with `NOT EXISTS` successor and linked-memory validity inside a fixed candidate budget. Further indexes require concrete query-plan evidence.

An in-memory Bun SQLite probe confirmed DROP COLUMN and subsequent NOT NULL ADD COLUMN on an empty table. This is feasibility evidence only; implementation must exercise the actual Kysely/libSQL migration with FKs enabled, version-5 source rows retained, repeated migration and rollback on populated derived state. Hosted Turso is not required or authorized by this local verification step.

## 4. Atomic commit and semantic receipt replay

Use the existing `TenantWriter` serialization and transaction, with no separately callable calendar mutation. Before asynchronous queueing, own a stable copy of input so caller mutation cannot change the digest or rows while waiting. Validate bounds and canonical values on the storage boundary as well as the candidate boundary, because tests/internal callers can call `commitMemory` directly.

Compute SHA-256 over a versioned, fixed-position JSON tuple containing exact connection/full chat identity; content; trusted source start/end; extraction version; sorted unique citation IDs; sorted unique superseded memory IDs; and sorted calendar operation tuples. Each operation includes kind, predecessor ID, relevant endpoints, zone and zone-source ID. Sort strings using a specified code-unit comparison, not locale-dependent collation. Preserve content exactly; do not trim or normalize it for hashing. Reject repeated non-null predecessor IDs. Preserve root-operation multiplicity when sorting: two separate events may share a date/range, and reducing them to a set would lose that distinction. Adding/removing a repeated root changes the digest; reordering the same multiset does not. Generated row IDs do not define semantic identity.

Exclude regenerated memory/calendar/receipt IDs, server recorded time, worker fence and requesting funding group from the digest. They are attempt metadata; the first committed receipt/funder remains authoritative. A retry by a different authorized requesting group reuses the same tenant job without a second extraction charge. Authorization and admission still occur before access to this private storage API.

For any completed `job_key`, an equal digest returns the original receipt with zero writes; a different digest returns `receipt_conflict` with zero writes. Apply this at every current early-read/transaction/claim-conflict replay path. The committed receipt comparison takes precedence over stale fence, source and predecessor results; those checks govern new writes only. Exact replay remains available after a fence or source revision changes; it is only an acknowledgment of an already committed result, not permission for a new write. Any genuinely corrected extraction uses the separately admitted new revision/job identity.

For a new job, the transaction performs these steps:

1. Recheck the receipt/digest under the transaction lock, then enforce the current worker fence for an uncommitted job.
2. Check every source citation's current part and parent status and exact connection/network/account/realm/conversation. Check superseded memories against that same identity; add the missing `connection_id` comparison in the existing supersession check.
3. For each referenced predecessor, require an existing row that is the current head, belongs to the exact same owner/connection/chat, and whose linked memory is included in `supersedesIds`. Reject self-reference, same-commit new IDs and duplicate predecessor references. An invalidated head remains eligible for a cited correction; do **not** require the predecessor memory to remain in `memory_active`.
4. Claim the receipt; append new memory, trusted source bounds, citations, supersessions and all calendar operations; update the memory active projection; complete the receipt with its digest in the same transaction.
5. A stale source/fence, invalid supersession, missing/changed head or SQL conflict leaves no partial memory, calendar, projection or receipt write. Map expected predecessor-uniqueness/head races to `calendar_head_conflict` only after rollback; do not hide other integrity errors. Never catch an error inside the transaction and return success/failure after retaining partial writes.

If an independent local writer encounters `SQLITE_BUSY`, retry the entire rolled-back transaction with the same owned input and digest, using the existing bounded pattern (at most four retries, `25 * retryNumber` milliseconds delay). Recheck receipt/fence/head on every attempt. A busy lock is not a calendar conflict; propagate an exhausted operational failure without inventing a committed receipt or terminal source disposition. Do not add retries for arbitrary integrity, provider or network errors. Race tests exercise this bounded whole-transaction retry and verify both committed state and loser result.

One memory may cite several events. Superseding it hides all its linked calendar rows through the inactive memory, even if only one event changed. To preserve another event as active, the extraction must explicitly append its unchanged range linked to the new memory with current cited support and the correct predecessor. Do not silently copy facts whose evidence is no longer admitted. Cancelling an already-cancelled head is invalid; a newly cited reinstatement can append a date/instant/range after that cancelled head and supersede its cancellation memory.

## 5. Active/history projections and ordering

Replace `ActiveMemory.effectiveAt` with `sourceStartAt` and `sourceEndAt`. Order active memory pages descending by `(source_start_at, recorded_at, id)` and carry all three fields in the exclusive cursor. This source interval is a processing window, not a fact-effective date. Update group retrieval fixtures and synthetic suggestion packets to this shape without adding calendar context.

`packages/memory/src/calendar.ts` exposes only private owner-bound functions on an already identity-verified tenant DB:

```ts
readOwnerActiveCalendar(db, connectionId, chat, window, limit, cursor);
readOwnerCalendarHistory(db, connectionId, chat, limit, cursor);
```

Use strict typed windows: date `[fromDate,toDate)` or timed `[fromAt,toAt)`, each with the corresponding exclusive cursor. The two result domains remain separate; do not compare date strings with UTC instants. Bind cursors to the reader's exact connection, chat, domain/window and ordering. Active results follow ascending `(start, id)`; history follows descending `(recorded_at, id)`.

Select at most **256 indexed candidates before head, evidence and overlap filtering**, using the derived scope columns and the matching index. The active query has an upper start bound at the window end but no lower bound at the window start, because a long range may start earlier. Subsequent pages use the row-value predicate `(from_at, id) > (?, ?)` or `(from_date, id) > (?, ?)`. History uses `(recorded_at, id) < (?, ?)`. Use a separate first-page query instead of an optional-cursor OR clause that can prevent the indexed lower seek.

```sql
SELECT /* bounded candidate fields */ *
FROM calendar_entries
WHERE connection_id = ? AND chat_key = ?
  AND kind IN ('instant', 'range')
  AND from_at < ? AND (from_at, id) > (?, ?)
ORDER BY from_at, id
LIMIT 256;
```

Apply head/current-memory/citation checks only to that fixed candidate set. For timed ranges, overlap also requires `entry.to_at > window.fromAt`; for instants require `window.fromAt <= entry.from_at`. Date overlap uses the corresponding date values. Return at most the requested 1–100 entries, **512 serialized citation references** and **256 KiB for the whole encoded UTF-8 response**, including cursor and coverage. Count repeated citation occurrences if serialized repeatedly. Existing opaque-ID bounds count code units, and JSON escaping expands some strings, so measure actual bytes rather than inferring them from character counts.

Stop before an eligible entry that exceeds a remaining output budget; the cursor stays at the last candidate actually consumed so the next page retries that entry. If one valid entry cannot fit an empty page, return an explicit oversize result without advancing past it or claiming exhaustion. Ineligible candidates consume scan budget and advance progress. Return continuation and coverage even when a full candidate batch produces an empty result page. A batch of 256 may conservatively carry continuation even if the next call will prove exhaustion; do not read unboundedly to fill a page. Report candidates examined and whether more of the indexed range may remain. This is progress over observed order, not snapshot completeness: a concurrent insertion before the cursor requires a refresh from the start.

An active entry is a non-cancel row with **no successor of any kind**, a linked active memory and all citations still current/present with active parents. The successor test must not filter on successor-memory validity. If A is replaced by B and B later loses evidence, neither B nor A is active. No predecessor resurrection occurs.

History pages use the same candidate/entry/citation/byte budgets and scope checks. Return predecessor/successor IDs, linked memory ID, temporal variant, citation IDs, and independent status flags for head/replaced/cancelled and memory superseded/source-invalid. Show a cancellation only while its evidence is valid; if that evidence is later invalidated, history records both facts without claiming the event is definitely cancelled. A deleted source is not an event cancellation. The first slice returns data only; strike-through/history presentation remains the existing UI requirement for later integration.

The implemented candidate selector uses an indexed, ordered, 256-row CTE before memory joins and head/status expressions. A bounded in-memory sort restores the candidate order after joins, matching SQLite BINARY UTF-8 ID ordering rather than JavaScript code-unit or locale ordering. Candidate and citation statements share one transaction. The pinned `kysely-libsql` driver opens transactions in write mode, so this bounded read reserves the writer until both statements finish; a separate-handle mutation is rejected as busy during the tested page read. This establishes local consistency, not hosted lock-contention or latency behavior. Packing reserves maximum scan coverage and checks cursor growth even for filtered rows; a budget-blocked row is retried from the last consumed tuple.

Implementation must verify the exact Kysely/libSQL query plans: indexed scope, lower tuple seek on continuation, correct ascending/descending order without a temporary sort, and candidate LIMIT applied before filtering. The in-memory SQLite probes establish only the proposed index/tuple feasibility. Local scan-count, invalid-history-heavy and byte-boundary fixtures establish the implemented work/output claims; hosted latency or scale remains unproved.

## 6. Cache boundary before live adoption

The tenant transaction cannot atomically mutate the separate control DB. Existing suggestion dependencies can reject superseded memory A, but adding memory/calendar fact B does not invalidate an old suggestion that never referenced B. A memory-ID dependency alone is insufficient to detect additions.

Therefore this private slice leaves calendar data out of group candidate/suggestion context and adds no live ingestion/calendar route. No feature flag or no-op cache adapter is introduced. Calendar-aware serving later needs a reviewed producer revision/freshness dependency covering **all** relevant memory additions, corrections and cancellations; an ordered control barrier must deny reserve/read/publish during those changes, invalidate affected active/paused group caches and safely settle or recover against durable tenant receipts. Source edits/deletes, replies, standalone invalidation and account deletion must also use the approved ordering protocol. Existing receipt-absent source-barrier recovery and hosted ordering gates remain open.

When that path is designed, calendar data must carry its linked memory dependency and use the same membership, entitlement and chat assignment authorization as shared memories. Owner-local raw chat evidence is not exposed to other members. No group calendar database or source-access approval flow is added.

## 7. Verification and exit criteria

Focused tests must establish:

- Date-only single/multi-date values, leap dates, exclusive end, explicit zone/offset validation, instant inclusion, zero/negative range rejection, mixed-field/null CHECK rejection and timezone-source membership. Local time without zone and unresolved date/time remain uncommitted calendar values.
- Create → update → cancel → reinstate chains; invalidated latest head corrected by current evidence; no predecessor resurrection; multi-range supersession and explicit survivors; missing/cross-owner/cross-connection/chat predecessor denial; duplicate/new-entry predecessor rejection.
- Trigger-injected late calendar failure rolls back memory/citations/supersessions/active projection/receipt; UNIQUE-head races from independent file-backed handles/processes produce one winner without partial writes. Tests use exact result kinds and database state.
- Exact retry after reopen with regenerated attempt IDs/time returns original receipt. Changed content, source interval, citations, supersessions, extraction version, timezone proof, predecessor or range returns `receipt_conflict`; equivalent set ordering replays. Existing same-job receipt races remain covered.
- Mutable caller arrays/objects changed while the writer queue is busy cannot alter the accepted body. Fence/source changes deny new writes while already committed exact replay remains stable.
- Fresh/repeated migration succeeds, source metadata survives, populated memory or receipt state and preexisting FK violations block without schema/data changes, final FK checks pass, and provisioning accepts only the six-entry manifest. No application/runtime contract retains `effectiveAt`; immutable migration history remains readable as historical code.
- Stable memory and calendar cursor ties, instant-at-window-boundary, long overlapping ranges, date/timed separation, derived scope/time mismatch denial and active evidence filtering. Heavy replaced/invalid history must still stop at 256 examined candidates and continue even on empty output. Exact libSQL query plans must prove the intended seek/order and selection-before-filtering shape.
- Escaped/multibyte IDs, 512-citation and 256-KiB response boundaries, and 100-entry limits: stopping before an unreturned eligible entry must not skip it; an individually oversized entry reports oversize. Verify history uses the same bounds and record concurrent earlier-insert refresh behavior. No change exposes calendar rows in live cache/context serving.

Run `bun run build:contracts` before consumers, the focused new/changed tests through the canonical test command, `bun run lint`, `bun run typecheck`, `bun run typecheck:mobile`, `bun test tests/lint`, `bun run test`, `bun run format:check`, and `git diff --check`. Do not rerun paid probes merely to update static fixtures. New contracts are private/backend-only in this slice; adoption across the native boundary later requires the selected Hermes validation gate. Passing local tests proves the listed kernel behavior only, not model extraction quality, real-account chronology, source ingestion, hosted transactions, calendar UI or production cache freshness.

## Approval and remaining gates

The owner settled the two calendar product questions in C86/C87. The implementation pilot, planning sibling and senior review agree on this conventional private contract, including changed-body `receipt_conflict`, the populated-legacy refusal and indexed fixed-budget readers. C72/C77 already authorize agreed implementation within this scope; no repeated broad owner approval is needed. Publish these exact steps before code and preserve the implementation/evidence boundaries above. Any discovered populated tenant, unresolved semantic timezone input, new out-of-convention design or cache-serving integration pauses only that dependent work. Independent approved connector work can proceed.

## Local implementation checkpoint — 2026-09-30 16:13 +08

- Canonical `bun run test`: **244 tests, 1753 assertions, 44 files**, all passed. Calendar projection: 12 focused tests/69 assertions; calendar storage: 9 tests/60 assertions.
- Contracts/backend builds, strict lint, root/mobile typecheck, six explicit lint tests/192 assertions, formatting and diff checks passed. Existing built backend smoke passed one test/five assertions with local socket access; ordinary sandbox bind failure required no application change.
- Actual six production-compiled candidate statements were EXPLAINed through Kysely/libSQL. All use the expected indexes, continuation tuple seeks and no temporary B-tree sort. Unicode tie paging, coherent invalidation, copied inputs, whole-response UTF-8 packing and eligible-entry retry passed.
- Fresh/repeated migration from schema5 preserves exact source metadata; populated memories/receipts and preexisting FK violations fail before DDL. Atomic chains, explicit multi-range survivors, rollback preserving prior active history, process head races, changed-body replay conflicts, stale-source/fence exact replay and original funder retention passed.
- No provider call, cloud migration, source account or native/UI change was exercised. Mentioned-time extraction quality, live ingest generation, public calendar reads/UI and producer/cache freshness remain separate gates. The OpenAI allowance is unchanged.
