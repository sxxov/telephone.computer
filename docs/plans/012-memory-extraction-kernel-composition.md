# Local memory extraction kernel composition

Status: **implemented and locally verified under C72/C77; live orchestration remains gated**. Prepared and agreed by the planning sibling and implementation pilot following the senior composition recommendation on 2026-09-30, Asia/Kuala_Lumpur. The pilot explicitly accepted all three cases below; no additional owner choice is needed. This follows the private [extraction adapter](011-private-memory-extraction-adapter.md), [evidence packet](010-memory-extraction-evidence-packet.md) and [calendar kernel](008-ingest-calendar-history.md). Keep [decisions](../requirements/decisions.md), [provider policy](../requirements/ai-provider.md), [test handoff](007-current-test-handoff.md) and [ledger](ledger.md) current.

## Scope and evidence

Choose the zero-cost local composition check before a separately reviewed real-model datetime probe or durable zero-memory receipt change. Exercise the existing modules together against a disposable local libSQL database and an injected fake Responses transport. This closes a local integration gap: a model candidate must retain its admitted job, receive trusted IDs only after its calendar count is known, pass commit assembly and survive the tenant transaction/read projections.

This slice changes one test file, its test-command registration and progress documentation. No production code, API, producer, executor, provider request, source account, remote database, control-cache path or native build is added. Do not introduce an application composition helper just to make the test pass. A discovered application defect must be described and reviewed before expanding this test-only scope.

The tests prove composition of private kernels and current transaction checks. They do not prove authenticated source admission, real extraction or timezone quality, a live calendar route, funding authorization, source acknowledgments, checkpoint advancement, scratch reset or end-to-end job completion.

## Files and implementation sequence

1. Add `tests/integration/memory-extraction-kernel.test.ts`. Follow the temporary local-database lifecycle in `tests/integration/synthetic-path.test.ts` and `tests/integration/suggestion-kernel.test.ts`: exact `/private/tmp` directory created by this test, migrated tenant database, claimed synthetic owner identity, `TenantWriter`, and awaited close before deleting only that directory.
2. Use existing `TenantWriter.commitSourceChange` to establish the synthetic source refs/current heads/parent metadata, following `tests/storage/source-change.test.ts`. This is trusted fixture input, not a new source-admission implementation. Do not seed memories, calendar rows, citations, supersessions or extraction receipts with SQL; those must all arise from the path under test.
3. Exercise the root/update/cancellation flow, explicit-null outcome and stale-source commit refusal described below. Keep module calls visible in the tests; only small repeated setup/envelope/source-fixture helpers with concrete callers are warranted. Do not import another test file or create a general fixture framework.
4. Register `./tests/integration/memory-extraction-kernel.test.ts` in root `package.json` beside the existing integration tests. Preserve the implementation task's concurrent registration and edits.
5. Run focused and applicable canonical checks, then record exact results in this plan, [continuation plan](006-sprint-continuation-to-suggestions.md), handoff and ledger. The implementation pilot owns application changes and local Git actions.

Use existing typed imports from `packages/memory/src/{extraction-packet,openai-extraction,validate,project,calendar}.ts`, `packages/storage/src/{tenant,migrate,source-change}.ts` and source contracts. Follow canonical parameter/callback intent. A fake key is a literal test value; do not read credential files or environment variables, and do not replace global `fetch` or global clock state.

Code fit for each non-null fake response:

```ts
const admitted = admitMemoryExtractionPacket(job, material);
if (admitted.kind !== "ready") throw new Error("Invalid synthetic packet");

const extracted = await extractOpenAIMemory(
  admitted.packet,
  "synthetic-key",
  fakeRequest,
);
if (extracted.kind !== "candidate") {
  throw new Error("Expected synthetic candidate");
}

// Allocated here, after the response determines the number of entries.
const calendarEntryIds = extracted.candidate.calendar.map(
  (_entry: r<MemoryExtractionCandidate["calendar"][number]>, index: number) =>
    `calendar-root-${index}`,
);
const validation = validateMemoryCandidate(extracted.candidate, extracted.job, {
  jobKey: "job-root",
  receiptId: "receipt-root",
  fundingGroupId: "synthetic-group",
  workerFence: 0,
  memoryId: "memory-root",
  calendarEntryIds,
  recordedAt: "2026-09-30T01:05:00.000Z",
  extractionVersion: extracted.promptVersion,
});
if (validation.kind !== "valid") throw new Error("Invalid synthetic commit");
expect(await writer.commitMemory(validation.input)).toEqual({
  kind: "committed",
  receiptId: "receipt-root",
});
```

Import the existing `MemoryExtractionCandidate` type from the memory contract for the callback annotation. IDs are deterministic fixture IDs allocated by the test after extraction, not returned by the model. The later runtime ID allocator remains out of scope. Do not preallocate 32 placeholder IDs, infer a count from the prompt, validate against the original mutable `job` after extraction or call a provider again for commit replay.

## Case 1: persisted roots, supported update and cancellation

Use one claimed owner, connection and full WhatsApp chat scope. Source processing intervals and recorded timestamps below intentionally differ from the event dates. All values are fixed fixture data, independent of the test machine's time and timezone.

| Stage  | Trusted source interval / primary occurrence                                                  | Normalized evidence                                                                                                      | Fake candidate calendar                                                                                                                                        |
| ------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root   | `[2026-09-30T00:00:00.000Z, 2026-10-01T00:00:00.000Z)`; occurrence `2026-09-30T01:00:00.000Z` | “The workshop is on 2026-10-05 from 10:00 to 11:00 UTC+08:00. Registration is on 2026-10-04; no time is specified.”      | A range `[2026-10-05T02:00:00.000Z, 2026-10-05T03:00:00.000Z)` with `timeZone: "+08:00"`, plus a date `[2026-10-04, 2026-10-05)`; both have null predecessors. |
| Update | `[2026-10-01T00:00:00.000Z, 2026-10-02T00:00:00.000Z)`; occurrence `2026-10-01T01:00:00.000Z` | “The workshop has moved to 2026-10-06 from 14:00 to 15:00 UTC+08:00. The registration event on 2026-10-04 is cancelled.” | A range `[2026-10-06T06:00:00.000Z, 2026-10-06T07:00:00.000Z)` linked to the timed root, plus cancellation linked to the date root; supersede the root memory. |

The root material has one primary source and empty prior memory/calendar arrays. The candidate cites that source, and its timezone reference is the same cited source. Assert actual request count and the packet's relevant evidence values in the captured request; the adapter's exhaustive schema/byte/deadline tests remain in their existing suite.

After the root commit, read the committed memory/citations and `readOwnerCalendarHistory` to assemble the update packet's prior material. Use bounded, fixture-specific reads and the returned values/status; do not copy the original expected candidate into the update material and thereby hide persistence/projection errors. Check the two root rows are heads with current evidence and linked to the root memory. Reconstruct the existing calendar candidate value with the returned `previousEntryId`; use ordinary discriminant narrowing rather than casting the projection blindly. The test has no concurrent writer, so these sequential fixture reads do not claim a production snapshot protocol.

The update job admits the new source, root memory and both actual root calendar heads. Its prior memory includes the original citation as historical context, but the old citation is not added to the new admitted evidence allowlist. The update candidate cites only the new primary source and links its timezone proof to that source. Its new memory content explicitly supports the moved workshop and cancelled registration. This tests two predecessors from one superseded memory without an omitted survivor.

After both commits, require all of these observations:

- Exactly two memory events, four calendar rows, two memory citations, one supersession edge and two completed extraction receipts. Both original rows and their original values remain stored; generated IDs and trusted source bounds/recorded times match the supplied metadata. No mentioned date becomes a memory source interval.
- `readOwnerActiveMemories` returns only the update memory with its new citation and trusted source interval. Date and timed calendar queries use separate domain windows. The original timed window and date window return no active entries; the new timed window returns exactly the moved workshop, explicit `+08:00`, new citation and predecessor link.
- History returns all four rows, original successor links and successor predecessor links. Original rows are replaced and their memory superseded; the new timed row is the current active head, and the cancellation is a head with valid cancellation evidence. Cancellation is absent from the active calendar. Verify current citation/status fields, not only counts.
- Reassemble the same extracted update candidate against the same returned job, with new trusted memory/calendar/receipt IDs and a later recorded time but unchanged job key, extraction version and semantic body. `TenantWriter` returns `duplicate` with the original update receipt, and the durable state/projections remain exactly unchanged. This is a commit replay, with no additional fake or real provider invocation.

Compare explicit fields or rows in deterministic order. Do not rely only on broad snapshots, row counts or a helper that reconstructs expected values from the same input transformation under test.

## Case 2: explicit null remains noncommittable

Use a fresh disposable tenant fixture with an admitted primary source and no prior memories. Return one otherwise valid completed Responses envelope containing `{ "candidate": null }` and known synthetic usage through the injected transport.

Assert `kind: "no_candidate"`, the matching copied job and known usage, and the absence of any candidate or commit input. No commit IDs are allocated and no commit assembler/writer call is made for this branch. Query the database before and after: memory events, citations, active rows, calendar entries, supersessions and extraction receipts remain empty, while the admitted source/head/parent state is unchanged.

Do not create an ACK function, ACK counter, fake executor or empty receipt to make an unimplemented path appear exercised. There is no live ACK protocol in this slice. The evidence claim is that explicit null produces no committable result and no durable extraction completion; actual source ACK/checkpoint behavior remains an open orchestration gate.

## Case 3: source changes after extraction

Use a fresh fixture with one current source and a non-null candidate containing one calendar entry. Admit the packet, execute the fake adapter and assemble valid commit input with trusted IDs. Then call the existing `writer.commitSourceChange` with `kind: "delete_message"`, the same exact source identity/owner/connection, current parent generation and fence, and a new operation ID. Require that deletion to commit before attempting the memory commit.

Call `writer.commitMemory` with the already validated input. It must return `stale_source`. Assert that the source parent is deleted and its change receipt exists, while no memory event, citation, active-memory row, supersession, calendar row or extraction receipt was created. No active calendar/history entry is returned, and no partial receipt is mistaken for completed extraction.

Use the real conditional source-change method, not `invalidateSource` alone: that helper only invalidates already-linked memories and does not establish a changed current source head for a candidate that has not committed. No control-cache barrier is exercised because this isolated fixture has no control database or published cache. This case proves the final tenant transaction can refuse a locally valid but stale result; it is not a live concurrent-source protocol proof.

## Verification and handoff

Run the new integration suite first, then the existing packet/adapter/validator/calendar/receipt suites if the composition exposes a concern. Run `bun run lint`, `bun run typecheck`, `bun test tests/lint`, the explicit root test command, formatting and `git diff --check`. Reuse immediately preceding build/native evidence where this test-only change has not affected those artifacts; do not repeat paid probes or simulator builds.

Record the exact test count and assertions from execution, not expected numbers from this plan. The implementation pilot will reconcile the handoff and ledger after passing checks. Preserve unrelated dirty work and the released ownership of plan 011.

A later real-model evaluation must have its own bounded synthetic corpus, semantic rubrics, request/spend reservation and uncertainty handling under C81–C83. The broader no-memory terminal receipt needs a separate storage/protocol plan. Neither is dispatched or implemented by this composition slice.

## Execution evidence

The three composition tests pass with 61 assertions. They reconstruct update context from persisted roots, verify atomic updated/cancelled history and active projections, replay with new generated IDs without another provider invocation, preserve explicit null as noncommittable, and reject a candidate after the real conditional source deletion. Canonical verification passes 267 tests/2037 assertions across 47 files, strict lint, root typecheck, six lint tests/192 assertions, formatting and diff checks. No production source changed. Immediately preceding adapter build/mobile/native evidence is reused; no provider call, cloud operation, account access or native rebuild occurred. Shared model allowance remains unchanged.
