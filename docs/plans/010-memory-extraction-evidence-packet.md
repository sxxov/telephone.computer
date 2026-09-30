# Memory extraction evidence packet — private preparation

Status: **implemented and locally verified private preparation under C72/C77; provider and live producer remain separate gates**. Prepared and agreed by the planning sibling, implementation pilot and senior review on 2026-09-30, Asia/Kuala_Lumpur. Read [decisions](../requirements/decisions.md), [memory requirements](../requirements/memories-and-retention.md), [context-tool scope](../requirements/context-tools.md), [provider policy](../requirements/ai-provider.md), and [ledger](ledger.md). This follows the implemented [calendar kernel](008-ingest-calendar-history.md) and [local WhatsApp time qualification](009-whatsapp-original-message-time.md).

## Decision and purpose

Choose **packet-first**. A pure, locally tested admission boundary can establish bounded and consistent extraction input while source-account and producer evidence remain open. `MemoryCandidateJob` currently carries source IDs, connection/chat identity, source times, primary flags and memory/calendar allowlists. It does not carry normalized source text, prior memory content or prior calendar values. Giving a model only those identifiers cannot support grounded extraction.

This slice pairs caller-admitted material with that exact job, takes ownership of a copy, and rejects inconsistent or incomplete input. It makes no database read, source request, provider call, commit, cache publication or durable write. It adds no route, executor, runtime flag or synthetic production producer. It is not a second WSS context-tool implementation: a later producer will use the shared authorized tools and normalization flow.

There is no new owner choice. Conventional sibling and senior consensus is complete under C72/C77, including the bounds, full-head coverage assertion, nonblank text and ownership behavior below. The resolved plan is available before application code as required by the working agreement.

## Exact trust and coverage boundary

A ready packet proves structural admission relative to the supplied job: the expected values are present once, have valid shapes/bounds and match the job's metadata. Since the job contains neither the source bodies nor prior values, this function cannot establish that those bodies/values match a live source or database. The caller asserts that they came from admitted evidence and a coherent prior snapshot. Do not describe metadata equality as authenticated source-text equality, semantic grounding, complete chat history, or current source/fence authorization.

`completeForJob: true` means complete material for this bounded job, including **all current structural calendar heads for every memory eligible for supersession**. It is not a declaration that the source day or entire chat is fully imported. The future producer must prove the calendar-head coverage before making that assertion. A bounded page with unconsumed relevant continuation cannot be relabelled complete. An unknown or partial status fails closed; an empty prior list is valid only as part of an explicitly complete snapshot for the selected job.

This head coverage is necessary because superseding one memory hides every calendar row linked to it. The extractor must see any unchanged event that would need explicit re-emission. If a selected memory's full head set will not fit, the producer must repack the job or exclude that memory from the supersession set; it cannot silently omit heads while leaving the memory supersedable.

## Resolved files and implementation sequence

1. `packages/contracts/src/memory.ts`: export the existing `MemoryContent` runtime schema, without changing its accepted values. Both a new candidate and an existing memory snapshot use the same nonblank 8-KiB content bound; reusing the existing schema avoids a second policy definition.
2. `packages/memory/src/extraction-packet.ts`: define focused private ArkType material schemas, inferred material types and one pure synchronous `admitMemoryExtractionPacket` boundary. Reuse `OpaqueId`, `CanonicalChatRef`, `CanonicalUtcInstant`, `CalendarCandidate`, `MemoryContent` and existing count constants. Reuse the existing `MemoryCandidateJob` type. Declare the package's direct ArkType dependency in `packages/memory/package.json` and reconcile `bun.lock` using the already selected 2.2.5 version; no dependency patch or new version is needed. No new package or shared wire export is needed.
3. `tests/memory/extraction-packet.test.ts`: add substantive ownership, exact-join, completeness, status and byte-boundary cases with fixed synthetic text. Include a small composition check that passes the packet's copied job into the existing `validateMemoryCandidate`; do not introduce a provider fake or commit path.
4. `package.json`: register the new test file in the explicit root test list.
5. Update this plan, [handoff 007](007-current-test-handoff.md), the relevant paragraph of [plan 006](006-sprint-continuation-to-suggestions.md), and the ledger with observed results and remaining gates. Keep existing validator/storage/native behavior unchanged.

Code-fit call (shape illustration, not an executed provider path):

```ts
const admission = admitMemoryExtractionPacket(job, material);
if (admission.kind === "ready") {
  // A later reviewed adapter will consume this owned, ephemeral packet.
  const checked = validateMemoryCandidate(
    syntheticCandidate,
    admission.packet.job,
    trustedCommitMetadata,
  );
}
```

## Input and output shape

Accept the existing `job: r<MemoryCandidateJob>` and `material: unknown`; return a typed result. Material is checked by strict ArkType schemas (`+ : reject` on each object), and types are inferred from those schemas. The following describes their fields, not a second handwritten wire contract:

```ts
material = {
  completeForJob: true,
  sources: [
    {
      sourceRefId,
      connectionId,
      chat,
      occurredAt,
      primary,
      normalizedText,
    },
  ],
  memories: [
    {
      id,
      connectionId,
      chat,
      content,
      recordedAt,
      sourceStartAt,
      sourceEndAt,
      extractionVersion,
      sourceRefIds,
      superseded,
      sourceInvalid,
      calendarHeadIds,
    },
  ],
  calendarEntries: [
    {
      id,
      memoryId,
      connectionId,
      chat,
      value, // Existing CalendarCandidate shape, including its historical predecessor.
    },
  ],
};
```

- Each source repeats the exact metadata of one `job.admittedEvidence` item and adds only `normalizedText`. It contains no attachment bytes, file handle, URL-fetch instruction or provider instruction field. Text contents are untrusted evidence and are preserved literally.
- Each prior memory repeats the exact scope/ID of one `job.supersedableMemories` item and supplies its immutable value, citation IDs, two independent status flags and the caller-asserted full list of structural calendar head IDs linked to it. `superseded` and `sourceInvalid` describe the supplied snapshot; neither flag makes its content current evidence.
- Each prior calendar entry repeats one `job.admittedCalendarEntries` item and supplies its stored value. `value.previousEntryId` describes historical lineage; the entry's own `id` is the available target for a future update. A cancellation value remains representable. No historical chain expansion or new mutation operation is introduced.
- Prior citation IDs are historical provenance. They are not added to `job.admittedEvidence` and do not become newly citable references. A prior timed entry's timezone-reference ID must belong to its linked prior memory's citations, even when that old citation is now invalid. It need not appear in the new job's admitted source set.

Return:

```ts
type MemoryExtractionPacketResult =
  | { kind: "ready"; packet: MemoryExtractionPacket }
  | {
      kind: "invalid";
      reason:
        | "job_shape"
        | "evidence_shape"
        | "scope_mismatch"
        | "evidence_mismatch"
        | "incomplete_evidence"
        | "budget_exceeded";
    };
```

The owned packet contains `version: 1`, a copied `job`, copied `sources`, `memories`, `calendarEntries`, and content-free coverage `{ kind: "complete_for_job", sourceCount, primaryCount, memoryCount, calendarCount }`. It does not include commit/funding metadata, secrets, fabricated authorization/fence tokens, provider settings, raw result JSON strings or a new candidate outcome. A future adapter must validate returned candidates against this same copied job, not a later-mutated caller object.

## Fixed bounds

| Item                                         | Limit                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------- |
| Admitted source IDs and material sources     | 1–100, reusing `MAX_MEMORY_SOURCE_REFS`                                   |
| Supersedable memories and material memories  | 0–100, reusing `MAX_MEMORY_SUPERSESSIONS`                                 |
| Admitted calendar heads and material entries | 0–100; a distinct input-context budget, not the 32-operation output bound |
| One normalized source text                   | Nonblank; at most 64 KiB actual UTF-8                                     |
| One prior memory content                     | Existing `MemoryContent`: nonblank; at most 8 KiB actual UTF-8            |
| Prior citations per memory                   | 1–100 unique `OpaqueId` values                                            |
| Prior head IDs                               | Unique within each memory and across the packet; total at most 100        |
| Whole owned packet                           | At most 256 KiB serialized JSON UTF-8, including copied job and coverage  |

These are fixed private operating budgets, not claims about model token counts or product history limits. Bound array counts and string lengths before expensive cloning/encoding. Count actual UTF-8 bytes and JSON escaping for the final packet; `OpaqueId` currently bounds code units, not bytes. Reject excessive aggregate content before constructing a large serialized intermediate where possible. Never truncate text, drop records, deduplicate conflicting values, silently shrink allowlists or emit a partial ready packet. A later producer must explicitly select another coherent bounded job.

The 1–100 source bound applies to the job and ready packet. Material shape admission permits an empty source array so that missing material consistently returns `incomplete_evidence`; the exact join prevents an empty array from producing ready output.

No blank-text placeholder is invented when normalization is missing, unsupported or partial. Such a source cannot enter a ready packet in this slice. This is not an instruction to turn an empty source message into a durable failure receipt; that terminal-job decision is outside this scope.

## Admission algorithm

1. Validate the job's source interval, connection/chat and count/ID bounds. Reject duplicate IDs within each allowlist and any allowlist item with a different connection or full canonical chat. This boundary is intentionally stricter than the current candidate validator, which only rejects a foreign item if selected; do not change that existing validator as a side effect.
2. Require at least one primary evidence item. Every primary has a canonical known UTC instant in `[sourceStartAt, sourceEndAt)`; a known secondary time is also canonical, while an unknown secondary time stays null. Do not round native nanoseconds, infer a timezone, substitute observed/receipt time or turn a processing interval into calendar time. Native/server time normalization remains a separate reviewed producer obligation.
3. Validate material shape and declared completeness, then enforce exact bijections between material lists and the corresponding job allowlists. Missing entries return incomplete evidence; duplicates, extras, scope differences and mismatched occurredAt/primary/memory links fail. Keep caller material ordering from changing semantics: output each list in its job allowlist order. That order is not certified source chronology.
4. Verify prior value shapes: canonical source/recorded times, sourceStartAt < sourceEndAt, existing content/ID bounds, unique citations, valid CalendarCandidate values and no self predecessor. No declared head may name another declared head as its predecessor: that other entry has a successor and cannot also be a head. Reject this impossible snapshot as `evidence_mismatch`, as identified in senior review. A prior interval need not equal the new job's interval. Require each prior calendar memory ID to be present among prior memories, with exact job linkage/scope. Each memory's head-ID set must exactly match the packet entries linked to it, and the complete union must match the job's admitted calendar IDs. These checks establish internal agreement, not live head freshness.
5. Allow prior memories marked source-invalid or superseded, including a cancelled or invalidated latest calendar head. They can be correction/reinstatement targets when explicitly admitted; do not discard them or relabel their old evidence current. No prior citation or timezone reference widens the new evidence allowlist.
6. Build owned copies synchronously, including every nested chat, array, source/prior value and calendar union. Strings are immutable values; preserve their exact contents. Copy the job and material independently enough that mutating either caller input after admission cannot change the ready packet. No await, frozen global cache or shared mutable scratch buffer belongs in this function.
7. Measure the complete owned packet against the actual encoded-byte budget and return ready coverage only on full success. Errors contain only stable reason codes, not raw text, IDs or arbitrary validation dumps. Leave all inputs unmodified on success and failure.

Later changes in authorization, source revision, memory status or calendar head can make a ready packet stale. The eventual producer/provider/commit protocol must recheck that state at its existing boundaries. This function neither issues a lease nor renews one.

## Verification and completion evidence

The focused suite must cover:

- A complete synthetic source-only job and a job with prior date, instant, range and cancellation values; UTF-8 English/Chinese/Malay text is preserved without normalization or trimming.
- Missing, duplicate, extra and foreign source/memory/calendar IDs; wrong connection, account, realm, chat, original time, primary flag or linked memory; invalid job intervals; zero primary evidence; unknown/out-of-window primary time; known/unknown secondary time.
- Explicit partial/unknown completeness, omitted heads, extra heads, duplicate cross-memory head IDs, wrong timezone-citation membership, self predecessor and two claimed heads linked as predecessor/successor. Empty prior lists remain valid for a complete source-only job.
- Invalidated/superseded prior snapshots remain present with their status; cancellation is distinct from invalidation. A prior citation not in new admitted evidence still fails if a synthetic candidate attempts to cite it through `validateMemoryCandidate`.
- Permuted material arrays produce the expected job-ordered packet; mutate both job and material after return, including nested chat/ID arrays/calendar values, and verify the packet and subsequent candidate validation use the unchanged copy.
- Source, prior-content, list-count and complete-packet byte boundaries, including multibyte text and JSON-escaped IDs; a too-large or incomplete input yields no partial packet. Inputs remain unchanged on failures. Text containing instruction-like content stays literal data.
- The production module imports no database, transport or provider client and executes no I/O. Tests use no real chat content or persisted raw packet artifact.

Run the new focused tests, then the canonical root suite once, `bun run lint`, `bun run typecheck`, `bun run typecheck:mobile`, `bun test tests/lint`, relevant formatting and `git diff --check`. Build contracts first because the existing content schema gains an export; verify the normal backend build. Reuse current native evidence: this slice changes no native signature, mobile DTO or source qualifier and needs no paid probe or iOS rebuild.

### Execution — 2026-09-30 +08

- Four focused tests pass with 57 assertions. They exercise all four prior calendar variants/status flags, exact joins/head consistency, source and complete-packet UTF-8 boundaries, historical citation denial, nested input mutation and validation against the unchanged copied job. Mutation fixtures are deep copies and verify their shared fixture remains unchanged.
- The final canonical suite passes **250 tests/1822 assertions across 45 files**. Strict lint, root/mobile typecheck, six canonical lint tests/192 assertions, formatting, diff checks and contracts/backend builds pass.
- Senior read-only review found no remaining concrete admission blocker. The private module performs no I/O and the tests use fixed synthetic content without persisting a raw packet. The direct ArkType declaration and lockfile addition retain the existing 2.2.5 selection; script-disabled installation required ordinary host filesystem access after the restricted Bun temp-directory failure.
- No provider, Turso, source account or native build was invoked. Prior iOS 26.5 evidence is reused because this private backend slice changes no native or mobile contract. Provider allowance is unchanged. Caller truth, live full-head coverage/freshness and source/fence authorization are still unproved by packet admission.

## Later decisions and gates

A provider adapter is explicitly deferred. Its next review must define a typed no-candidate result and the separate durable disposition of an extraction job with no memory output; plan 008 currently commits one memory and has no zero-memory terminal receipt. Returning no candidate, refusing output or failing parsing must not be disguised as a successful memory commit.

That adapter also needs a direct structured projection of `MemoryExtractionCandidate`, precise treatment of date-only/explicit-zone/relative/DST ambiguity and grounding fixtures. Do not wrap a JSON-encoded candidate inside another string field as a schema workaround. Fake transport tests can verify request/response plumbing but cannot establish datetime or semantic quality. Any real probe remains with the single allowance owner under C81–C83.

The source/fence producer, full-calendar-head snapshot proof, shared WSS access, normalized media provenance, native/server precision and enrichment rediscovery, source-revision admission, destructive reset and calendar producer/cache freshness remain independent gates. A ready private packet closes none of them.
