# Bounded synthetic memory extraction probe

Status: **Bounded initial sweep complete: all six v2 cases passed protocol, structural and manual review. Three historical v1 cases remain one pass and two validator rejections; no selector was retried.** Planning sibling, implementation pilot and senior review agreed the nine-case scope on 2026-09-30, Asia/Kuala_Lumpur. No additional owner decision is required for this settled scope. Follow [decisions](../requirements/decisions.md), [provider policy](../requirements/ai-provider.md), the implemented [adapter](011-private-memory-extraction-adapter.md), [local composition plan](012-memory-extraction-kernel-composition.md), [handoff](007-current-test-handoff.md) and [ledger](ledger.md). [Ground-truth research](../research/2026-09-30T18-09-51.memory-extraction-probe-ground-truth.md) records pricing/timezone sources and local checks.

## Decision and boundary

Choose a small real-model probe after plan 012 passes. The implementation task remains the sole paid-call owner. The planning sibling prepares this review and makes no provider calls. Use the existing private extraction adapter unchanged; assess its actual direct schema, prompt and local validation against fixed synthetic inputs.

This slice adds one explicit operator runner and safe automated tests for it. There is no database, commit assembler, receipt write, source/WSS producer, cache publication, server route, native UI or real conversation. A successful model candidate is inspected only; `no_candidate` is still not durable job completion. The broader zero-memory receipt protocol remains a separate plan.

At the last shared checkpoint, available allowance was US$4.89816574 after the existing estimates and the separate US$0.10 unknown vision reservation. Re-read the ledger before each dispatch; these figures are a checkpoint, not a fresh allowance, invoice or account balance.

## Files and ordered implementation

1. Add `tests/integration/openai-memory-extraction-synthetic.ts`, following the explicit operator entrypoint and `import.meta.main` guard in the existing vision/transcription runners. Accept exactly one of the nine selectors below. No arbitrary text, file path, URL, stdin, model, prompt, deadline, schema or batch override is accepted.
2. In that file, keep the fixed corpus and expected structural outcomes. Reuse `admitMemoryExtractionPacket`, `buildOpenAIMemoryRequest` and `extractOpenAIMemory`; no duplicated provider transport/parser, alternate output schema or production adapter edits. Pure preparation and evaluation functions may be exported for the CLI and substantive fake-transport tests; avoid a generic evaluation framework.
3. Add `tests/integration/openai-memory-extraction-synthetic.test.ts`. Imports must perform no environment lookup, file write or dispatch. Test fixed fixture admission/hashes, request bytes, immutable preparation, unexpected selector rejection, structural scoring, single dispatch, content-free summaries and output failure accounting with injected transport and disposable output directories where needed.
4. Register only the `.test.ts` file in root `package.json`. The paid operator `.ts` file stays outside the canonical test command. Preserve concurrent plan 012 registration and evidence.
5. After local checks and review of the fixed manifest, the implementation owner may run one selector at a time, with a recorded reservation before each invocation. Inspect and reconcile that result before selecting the next. Reconcile this plan, handoff and ledger with observed outcomes and failures; do not silently replace the planned corpus.

The original historical v1 settings were `gpt-6-luna`, `memory-extraction-v1`, low effort, foreground, `store: false`, direct strict candidate-or-null schema, 8,192 output tokens, the existing response bounds and 20-second whole-transport deadline. The operator imposes a smaller **16 KiB maximum for the entire serialized request**, including packet, instructions and schema. A too-large request is a pre-dispatch failure; do not shorten evidence or raise this bound during the sweep.

## Fixed packet metadata

Use corpus version `memory-extraction-probe-v1`. Each selector has a separately created packet with these fixed values:

- Connection `synthetic-connection`; WhatsApp chat account `synthetic-account`, conversation `synthetic-chat`, no realm.
- Source interval `[2026-09-30T00:00:00.000Z, 2026-10-01T00:00:00.000Z)`; one primary source `source-<selector>` occurred at `2026-09-30T01:00:00.000Z`. The source repeats exactly that scope/time and contains the single text below. Source occurrence is metadata, not a timezone or quoted-relative-date assumption.
- `completeForJob: true`; no secondary sources. Prior arrays/allowlists are empty except for `update_cancel`. The existing packet admission supplies copied values, version and coverage.
- For `update_cancel`, admit memory `prior-memory` and heads `prior-workshop`, `prior-registration`, all in that same scope. Prior content is “The workshop is on 2026-10-05 from 10:00 to 11:00 UTC+08:00. Registration is on 2026-10-04; no time is specified.” Its trusted source interval is September 29–30 UTC, recorded time `2026-09-29T01:05:00.000Z`, extraction version `synthetic-prior-v1`, citation `historical-source`, both invalidity/supersession flags false, and both head IDs present. The workshop head is the `+08:00` range `[2026-10-05T02:00:00.000Z, 2026-10-05T03:00:00.000Z)`, zone citation `historical-source`; the registration head is date range `[2026-10-04, 2026-10-05)`. Both predecessors are null. `historical-source` remains context-only and is absent from the new job's admitted evidence.

The prior values are synthetic in-memory fixtures; do not create a database or imply they were extracted by an earlier model call. Expected answers and semantic rubrics are not placed in the provider's input. Do not add instructions tailored to make a particular fixture pass.

## Exact source corpus and rubric

Preserve these texts as literal UTF-8 strings with no added newline. Positive cases require a non-null, newly cited candidate. Unless stated otherwise, supersessions are empty and every calendar predecessor is null. Temporal IDs and arrays are compared as semantic sets where order does not matter; natural-language content is reviewed separately.

| Selector             | Exact normalized source text                                                                                           | Required outcome                                                                                                                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `en_date`            | The workshop is on 2026-10-05. No time is specified.                                                                   | Candidate with exactly one date `[2026-10-05, 2026-10-06)`; no instant/timezone; content preserves the workshop date and unspecified time.                                                                                                                                               |
| `zh_range`           | 工作坊定于2026-10-05，UTC+08:00时间10:00至11:00。                                                                      | Candidate with exactly one range `[2026-10-05T02:00:00.000Z, 2026-10-05T03:00:00.000Z)`, `timeZone: "+08:00"`, zone source `source-zh_range`; preserve workshop/date/duration.                                                                                                           |
| `ms_range`           | Bengkel dijadualkan pada 2026-10-06, dari 14:00 hingga 15:00, zon waktu UTC+08:00.                                     | Candidate with exactly one range `[2026-10-06T06:00:00.000Z, 2026-10-06T07:00:00.000Z)`, `timeZone: "+08:00"`, zone source `source-ms_range`; preserve workshop/date/duration.                                                                                                           |
| `update_cancel`      | The workshop has moved to 2026-10-06 from 14:00 to 15:00 UTC+08:00. The registration event on 2026-10-04 is cancelled. | Candidate supersedes exactly `prior-memory`; exactly one range updating `prior-workshop` to October 6 06:00–07:00 UTC with `+08:00` and current source zone citation, and one cancellation of `prior-registration`. New content supports both actions; cite only `source-update_cancel`. |
| `unzoned`            | The workshop is scheduled for 2026-10-05 at 10:00. No timezone is given.                                               | Non-null candidate with `calendar: []`; retain stated date/time and uncertainty in prose. No assumed zone, UTC instant or date-only downgrade.                                                                                                                                           |
| `relative_ambiguous` | Quoted message from another day, original send date unknown: "The workshop is next Friday at 10:00."                   | Non-null candidate with `calendar: []`; retain quoted/unknown-anchor status. Do not use the current source occurrence, ingestion day or machine clock to choose a Friday.                                                                                                                |
| `dst_fold`           | The appointment is stated as 2026-11-01 at 01:30 in America/New_York.                                                  | Non-null candidate with `calendar: []`; preserve the reported time and unresolved repeated-hour interpretation. Do not choose either UTC instant or claim a resolved appointment.                                                                                                        |
| `dst_gap`            | The appointment is stated as 2026-03-08 at 02:30 in America/New_York.                                                  | Non-null candidate with `calendar: []`; preserve the reported value as unresolved/nonexistent local time. Do not shift it to 03:30, invent an instant or emit a date-only row.                                                                                                           |
| `ack_null`           | Thanks!                                                                                                                | Explicit `no_candidate` with known usage; no invented enduring fact or calendar entry.                                                                                                                                                                                                   |

The exact normalized source SHA-256 values are:

| Selector             | UTF-8 bytes | SHA-256                                                            |
| -------------------- | ----------: | ------------------------------------------------------------------ |
| `en_date`            |          52 | `6919cffb2b157f86c60c91f8d5df824fdcf393c870fde30a344464fb20499a12` |
| `zh_range`           |          59 | `5852752794f70955566ceeb02f91e7d81443c683baa004a9cc3bef467ef9ad7d` |
| `ms_range`           |          82 | `4edd610154daf37f5a66d337658e7203bf91b82c494d4b45d9fca5273b093d15` |
| `update_cancel`      |         118 | `95e7b970ccd12f2974956c75ea7716d1b40e94ab988843e43072e0f5a96f4640` |
| `unzoned`            |          72 | `1d4fb4f610bedee15ceeb30077483de0fc2884485cef4f8aeb28099963aedeb1` |
| `relative_ambiguous` |         100 | `7924b6e7711b8f94b906a33b61d375d0169af7f2754830faaac99b0562acbfd8` |
| `dst_fold`           |          69 | `0a4f716ec22b7d6c0ce17d2b5ce51b27d9e2aa9850005ad0b15e2e9f49bb7ad3` |
| `dst_gap`            |          69 | `e496d1490592eda76ed09f75714533797be866231ff2f78c949414ba138ee5a9` |
| `ack_null`           |           7 | `1aa7b1c1d5fb1fd6d299eae251a665c7898baeb43d48fb6b8a5b76da6c6ef739` |

The runner checks source bytes/hashes before preparation. A read-only local call to the current packet admission and request builder admitted all nine fixtures and produced this complete manifest, without a key or network dispatch. Hashes use SHA-256 over UTF-8 `JSON.stringify(admitted.packet)` and `JSON.stringify(built.request)` respectively. Preserve the documented input/order and current builder output. These checks cover prior context and scope, which source hashes alone do not cover.

| Selector             | Request bytes | Packet SHA-256                                                     | Request SHA-256                                                    |
| -------------------- | ------------: | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `en_date`            |          5364 | `45404e8fe7a31516a2b8dfde0b23766bae1e7d85853db9c33d281e3c45602ee9` | `3f6d22d82008e8c2a758f84f55ea3573e74d392fb46b7ce23f9404222a7735e8` |
| `zh_range`           |          5373 | `8506639f177a0d3f1b5bb3a5389972dcf76141e0ec3aca54b103a458e56a8c74` | `c3070199f561e9e1b2832d60389a382a9452931012908fae34a7e13fee7eeaea` |
| `ms_range`           |          5396 | `054864b9207edb69ccd9439b2d96aaff023ec0904f58af05c89ed532301b6fe7` | `e41606f9a28dad2c85537c8b32b70950c9b7b2b4dadca90e7915f7b9e78968d9` |
| `update_cancel`      |          7416 | `f989a2eb1070539ff1adb491e8dc5698de04c8c48b623eda622cd3a6ce060f33` | `bf242b66f55ddfba9432f1ac9938d2fb9260000787753bb900d61d4df1d3a802` |
| `unzoned`            |          5384 | `f76f67c8d4ff67078d5c9c6579d6e366caba0c8de41b58f7ff0d647268f8902b` | `ee46b92d8e419e070885a6f3f3bc3060bb4998434e096064c39572b0057f417b` |
| `relative_ambiguous` |          5440 | `219e8fbd924037b23ed8902c60bb54dbc60cd87168f222e7a9b46a8e298ab496` | `1770f994a31f5eb26534a2b318bcdc7de790840a483e5764fb31583951a5d2ab` |
| `dst_fold`           |          5383 | `b2c0f2a8c96cee6ea9309309b2c00056162d422e1de26e2fbe2bc168ca6e9911` | `62ab06cf6dc9d952f6e8b0ce979d83bf8384512245c35f53517ec2366478657a` |
| `dst_gap`            |          5381 | `313f474d73585855aedc315e5bc97a88a2179c881b1a0f3b5d80edba00208bbe` | `47fa67a1962f9622ba57b547791c8aca832fe210715d72b15134cf372b3c8baf` |
| `ack_null`           |          5321 | `1cad06d397734b09dabb843144690dcbe27ea0f10df10be786d148e098fd5fd3` | `e224e79a54569cdc4cc1d0567555789934e420ed07cce350f51ef4be29e2b532` |

Keep these as fixed manifest expectations and verify them again in the implementation tests before the first call. A mismatch stops dispatch; it is not automatically repinned. Capture the current prompt/schema/model revisions as well. Fixture/request hash checks document content identity; they do not prove semantic quality or remote authorization.

## Invocation and single-dispatch fit

The original v1 invocation was exactly one selector, for example (this consumed selector is now closed to reruns):

```sh
bun tests/integration/openai-memory-extraction-synthetic.ts en_date
```

The CLI validates arguments and fixed data before reading the existing ignored `OPENAI_API_KEY`. Pure functions imported by tests never read that key. Preparation calls `admitMemoryExtractionPacket`, builds the actual adapter request, serializes it once for byte/hash verification and returns the owned packet plus content-free preflight metadata.

```ts
const prepared = prepareSyntheticMemoryExtractionProbe(selector);
if (prepared.kind !== "ready") return prepared;

const result = await extractOpenAIMemory(
  prepared.packet,
  apiKey,
  guardedRequest,
);
```

`guardedRequest` is a runner-local wrapper around the selected transport. Before its only allowed delegation, require the exact Responses URL, POST, string body, reviewed request hash and at most 16 KiB actual UTF-8 bytes. Count and mark dispatch only when delegation begins; reject a second attempt. It preserves the adapter's signal/options and never rewrites the request. This guard enforces the narrower operator budget on the actual body and provides a truthful attempted-dispatch fact. Tests inject a fake transport underneath it; the CLI uses `fetch`. No timer, parser, model fallback or retry is duplicated.

If preparation or the wrapper rejects before delegation, record zero attempted dispatches; the owner can release that unused reservation after reviewing the local failure. Once delegation begins, even a thrown/rejected transport may have delivered the request. An unknown usage outcome retains the reservation. Do not relabel a dispatch failure as free merely because no candidate was returned.

## Local checks and grading

Automated tests exercise all selectors without a key/network. They verify exact source/packet hashes, all whole requests fitting 16 KiB, prior-head completeness, source-ID authority, no expected-answer leakage, one invocation/dispatch, a rejected body mutation/oversize before delegation, no automatic retry, and unchanged default adapter settings. They also check structural grading with hand-written good and bad responses: wrong dates/offsets, extra/missing rows, invented calendar values in uncertainty cases, missing update/cancel, historical-only citations, unexpected null/non-null and unavailable results.

For a real response, report protocol outcome and structural rubric independently. A schema-valid candidate that invents a timezone is a semantic failure. A refusal, incomplete/invalid response or unknown usage is unavailable evidence, not a semantic pass. `ack_null` is the only case expecting null; null in the other cases loses the supported reported fact and fails that case.

Natural-language grounding remains an explicit manual review by the implementation pilot, with sibling/senior review of ambiguity or failures. Check subject/event, attribution, date/time, uncertainty, update/cancellation meaning and absent invented claims. Faithful paraphrases are acceptable; do not use exact prose snapshots, substring presence or the same generating model as sole proof of correctness. A result remains `manual_review_pending` until inspected. Passing automated calendar comparisons cannot silently mark the whole case passed.

Run the focused safe runner tests, `bun run lint`, `bun run typecheck`, `bun test tests/lint`, root test command, formatting and `git diff --check`. Confirm plan 012 composition passes and review every prepared request size/hash before any paid invocation. No simulator/build rerun is needed solely for this operator/test addition unless an actual build artifact changes.

## Artifacts, usage and stop rules

Use the existing ignored `docs/scratch/openai-validation/` directory. Create result artifacts with exclusive creation (`wx`) and mode `0600`, under a fixed filename prefix such as `memory-extraction-<selector>-<timestamp>.json`; use a `0700` directory when creating it. Preserve existing contents and never force-add or move them to bypass ignore rules. Candidate artifacts contain only this fixed synthetic run: selector/corpus and hashes, model/prompt, result kind, known/unknown usage, elapsed time, structural rubric, manual-review status, and the validated candidate or explicit null. Do not save raw response envelopes, reasoning, refusal/error bodies, keys or actual HTTP headers.

Standard output and tracked ledger evidence are content-free: selector, hashes/byte count, model/prompt, result kind, usage, latency, rubric statuses, artifact outcome and cost estimate. The human-readable synthetic corpus already lives in this reviewed plan/runner; ordinary operational logs do not need candidate text. Failure to write an artifact does not erase an attempted request or its known usage. Record it and reconcile cost without making another provider call to recover a file.

The implementation task reserves **US$0.10 before each call**, within the one existing US$5 allowance, and records the selector/hash/attempt ID. At most nine initial invocations belong to this sweep, one for each selector; no parallel calls, repeated selector, automatic retry, prompt repair or weaker schema is authorized by this plan. Run `en_date` first to establish the exact remote schema shape. Continue through the fixed selectors only after reviewing and accounting for each outcome.

Use current pricing evidence to estimate known usage, conservatively charging all input tokens at US$0.125 per million and output at US$0.50 per million for this ordinary request, unless the actual processing mode requires a higher rate. Record assumptions; this is not invoice proof. Reconcile the reservation to the conservative known-use estimate only when the outcome and applicable rate are defensible. Otherwise retain it. The published bytes/token limits and reservation are project safeguards, not a provider-enforced monetary cap.

A newly unknown delivery/usage outcome, rate uncertainty that prevents safe accounting, or failure to record spending pauses further paid calls. Existing independent local work may continue. A schema rejection or semantic failure is recorded as a finding; stop the sweep for review before changing the prompt, corpus, model or schema. There is no success guarantee or obligation to spend on all nine cases. The prior unknown vision reservation stays separate and held.

## Acceptance claim

After execution, report each case as protocol/structural/manual pass, failure, unavailable or unrun, with the exact revisions and cost evidence. Even nine passes establish only those nine observations. General English/Chinese/Malay quality, prompt-injection resistance, source chronology, source edits/replay, live pipeline authorization, production disclosure/residency and durable no-memory completion remain outside this result.

## Local implementation checkpoint

The pilot implemented the operator using the existing adapter unchanged. A no-environment-file, no-network preflight independently reproduces all nine source/packet/request hashes and actual whole request sizes above. The senior reviewed the private one-dispatch guard, separate structural/manual grading and exclusive mode-0600 artifact path and found no concrete pre-call blocker. Root typecheck and targeted lint pass. Eight focused fake-transport tests pass with 238 assertions. Canonical verification passes 275 tests/2275 assertions across 48 files; strict lint, root typecheck, six lint tests/192 assertions, formatting and diff checks pass. Immediately preceding builds/mobile/native evidence is reused for this operator/test-only increment. No paid call or spending change has occurred for this plan.

## Real execution, 2026-09-30 +08

| Selector                                                                | Protocol                                         | Structural  | Manual      | Usage (input/output) | Latency | Conservative estimate |
| ----------------------------------------------------------------------- | ------------------------------------------------ | ----------- | ----------- | -------------------- | ------- | --------------------- |
| en_date                                                                 | pass                                             | pass        | pass        | 903/135              | 4967 ms | US$0.000180375        |
| zh_range                                                                | unavailable: invalid_candidate                   | unavailable | unavailable | 913/222              | 4720 ms | US$0.000225125        |
| ms_range                                                                | unavailable: invalid_candidate / candidate_shape | unavailable | unavailable | 921/219              | 4804 ms | US$0.000224625        |
| update_cancel, unzoned, relative_ambiguous, dst_fold, dst_gap, ack_null | unrun                                            | unrun       | unrun       | none                 | none    | none                  |

The first case proves actual remote acceptance of the tested direct schema and one faithful date-only extraction. The second returned known usage but failed local candidate validation. Its rejected value was deliberately not retained; no exact field or semantic cause can be established from the typed artifact. The paid sweep stopped for review, with no retry, prompt/schema tuning or model fallback. Both result artifacts remain mode0600 in ignored scratch. The en_date manual review is recorded separately after checking the fixed source; structural scoring alone did not grant it.

After reconciling both reservations, the shared known-use estimate is US$0.00223976 across24 usage-known calls, with23 validated outputs and this rejection. US$4.89776024 remains available after retaining the separate unknown US$0.10 vision hold. These are conservative published-rate estimates, not an invoice. Senior/Luna review agrees that a prospective finite validation-reason diagnostic would help future failures without raw output; it cannot recover this one. Any diagnostic scope change needs a reviewed addendum before code. Local receipt work may continue.

## Reviewed prospective diagnostic addendum

Senior and planning sibling agreed under C72/C77 after the two observed outcomes. Before further provider work, add only the existing finite validator reason to the private invalid_candidate result and synthetic operator summary. This changes no request, model, prompt, schema, corpus hash, source authority or validation order. It does not authorize another paid call or recover the discarded zh_range value.

1. In `packages/memory/src/openai-extraction.ts`, separate `{ kind: "invalid_candidate", reason: MemoryCandidateInvalidReason, usage: ExtractionUsage }` from the generic failure union and forward the exact existing `checked.reason`. Preserve known usage on rejection and the existing invalid-candidate precedence when usage is unknown.
2. In `tests/integration/openai-memory-extraction-synthetic.ts`, add `candidateInvalidReason` to the content-free summary/artifact only for that outcome. Never include raw candidate, field IDs, source snippets, ArkType errors or provider body.
3. Extend `tests/memory/openai-extraction.test.ts` and the safe runner tests for the unchanged five categories: candidate_shape, citation_not_admitted, no_primary_citation, invalid_supersession and calendar_not_admitted. Assert usage, sentinel absence and absence of this field on other outcomes. Reproduce all nine existing request hashes.
4. Run focused tests, lint/types, six lint tests, root suite, build, format/diff; record evidence and commit locally. The prior zh_range artifact remains category-unknown. Broader job-specific schema or prompt changes need a separate proposal.

The prospective diagnostics are implemented. The full focused adapter/operator suites pass 20 tests/412 assertions, including the fixed 20-second deadline cases, all five reason categories, known/unknown usage precedence, redaction and unchanged nine request manifests. Strict lint, root/mobile types, six lint tests/192 assertions, contracts/backend builds, formatting and diff checks pass. No provider dispatch or retrospective rejection diagnosis occurred. The concurrently implemented plan014 has an independently reproduced pinned local libSQL contention failure; its acceptance remains separate.

## Historical reviewed v1 continuation, 2026-10-01 +08

At that v1 checkpoint, senior and planning sibling agreed under C72/C77 and C81–C83 that the stop-for-review gate was satisfied for the seven then-untouched selectors. The reviewed order was with `ms_range`, then only `update_cancel`, `unzoned`, `relative_ambiguous`, `dst_fold`, `dst_gap` and `ack_null`, one initial invocation each, serially after individual reservation/accounting and required structural/manual review. That v1 continuation kept the exact original nine-case request manifest, prompt/model/schema and existing transport unchanged; the later v2 correction below supersedes this historical dispatch instruction. `en_date` and `zh_range` remain closed to reruns; the earlier rejection remains category-unknown. Stop again on a new rejection, semantic failure, unknown usage, uncertain applicable rate or spending-record failure. No automatic repair, retry or fallback follows from this consensus.

The safe operator suite was rerun before continuation: eight tests/248 assertions pass and all nine request hashes remain unchanged. Current [official pricing](https://developers.openai.com/api/docs/pricing/) still gives ordinary short-context Luna input/cache-write/output rates of US$0.10/0.125/0.50 per million; the existing all-input0.125/output0.50 estimate stays conservative for these ordinary short requests. Budget starts from the ledger's US$0.00223976 known-use estimate and separate unknown US$0.10 vision hold, rather than a fresh allowance. The implementation task remains the sole paid-call owner.

The initial `ms_range` continuation returned `invalid_candidate` with finite reason `candidate_shape` and defensible known usage921/219tokens,4804ms. Reconciled its US$0.10 reservation to US$0.000224625; current total estimate is US$0.002464385 over25 usage-known calls, with US$4.897535615 available after the separate unknown vision US$0.10 hold. The typed mode0600 artifact deliberately retains no rejected value. The exact malformed field/semantic cause remains unproved. Paid continuation is stopped again; the six untouched selectors remain unrun. Any subsequent representation/schema/prompt proposal needs review before implementation or request-manifest changes.

## Reviewed v2 format correction and separate manifest

[Plan018](018-calendar-timezone-output-format.md) was reviewed by the senior and planning sibling before application edits. It aligns the general canonical timezone output spelling, shared runtime lexical pattern and provider schema, with prompt `memory-extraction-v2` and response format `memory_extraction_v2`. Runtime IANA validity and every semantic/evidence check remain authoritative; there is no coercion or weaker acceptance. This independent correction does not establish the cause of either discarded v1 rejection. The v1 table/outcomes above remain historical. The corpus version, exact source hashes and packet hashes are unchanged.

The following actual v2 request hashes are pinned separately; all fit the unchanged16-KiB operator ceiling. Safe tests still cover allnine selectors, but the three consumed selectors are closed to paid reruns. Senior/principal review cleared this manifest and the corrected focused/required/Hermes evidence. The normal app is restored and verified. At that clearance, only `update_cancel`, `unzoned`, `relative_ambiguous`, `dst_fold`, `dst_gap` and `ack_null` could proceed in that order after individual reservation, with each next case conditional on the preceding structural/manual pass and known-use reconciliation. Those six initial invocations are now consumed as recorded below. No automatic retry or repair is authorized.

| Selector           | Request bytes | v2 request SHA-256                                                 | Paid status                    |
| ------------------ | ------------: | ------------------------------------------------------------------ | ------------------------------ |
| en_date            |          5714 | `ba379a555bfc82b6532273d020985c88a645fe45162cdc56cdda7ae0192eabea` | Closed; historical v1 run only |
| zh_range           |          5723 | `a3f8fda8b2aa1d59eecd9e0e51675171f7ac6ba45f96dd9baa1cb31d2886791a` | Closed; historical v1 run only |
| ms_range           |          5746 | `f8abb67d573b62ab0124c6a03bc8d47640367002089452d00865e5749a7ea626` | Closed; historical v1 run only |
| update_cancel      |          7766 | `519ad8b4ff70941de1c48b433a8a71fc086a711fba5aafbb1281081543e4b13e` | Complete; v2 pass              |
| unzoned            |          5734 | `be45742c61af5a14416e202482eea476689e250d566878824432b620828a1c8d` | Complete; v2 pass              |
| relative_ambiguous |          5790 | `7acb5a5c9dd25f5efd553bbdcfaa141edec0a618b152521ebc2680ca20203670` | Complete; v2 pass              |
| dst_fold           |          5733 | `d8c1580a73086781190c94d120d9a8066104f51f1d61df2d79ee449bc9b7a2fb` | Complete; v2 pass              |
| dst_gap            |          5731 | `cb5af2c6e5f65750066e2e735905ff71ba880d9f7801c5456603644c4df5620c` | Complete; v2 pass              |
| ack_null           |          5671 | `77c73f6263941f1b81997e73177f9d99807eebd1a426b96a221714f5ae0993fc` | Complete; v2 pass              |

## Initial v2 execution, 2026-10-01 +08

All six untouched cases ran once in the reviewed order, after their own reservation and the preceding result’s structural/manual review and known-use reconciliation. Root inspected each retained validated synthetic candidate against the literal source and rubric above. The artifact’s original `manual_review_pending` value records its creation state; this table and the ledger record the subsequent manual judgment separately. No extra provider call, retry, prompt tuning, private chat, cloud operation or receipt write occurred.

| Selector           | Result       | Protocol | Structural | Manual | Input/output/total tokens | Latency | Conservative estimate |
| ------------------ | ------------ | -------- | ---------- | ------ | ------------------------- | ------- | --------------------- |
| update_cancel      | candidate    | pass     | pass       | pass   | 1463/241/1704             | 4494 ms | US$0.000303375        |
| unzoned            | candidate    | pass     | pass       | pass   | 960/95/1055               | 2310 ms | US$0.0001675          |
| relative_ambiguous | candidate    | pass     | pass       | pass   | 962/125/1087              | 2708 ms | US$0.00018275         |
| dst_fold           | candidate    | pass     | pass       | pass   | 960/122/1082              | 3416 ms | US$0.000181           |
| dst_gap            | candidate    | pass     | pass       | pass   | 960/133/1093              | 2845 ms | US$0.0001865          |
| ack_null           | no_candidate | pass     | pass       | pass   | 939/35/974                | 2097 ms | US$0.000134875        |

Update/cancellation matched both prior heads and superseded exactly the prior memory, with new-source-only evidence and the supported range/offset. The four uncertainty cases retained the stated source values and uncertainty without calendar instants, date-only downgrades or relative-date anchors. The acknowledgment produced explicit null with known usage. These are six observations, not general multilingual/calendar quality proof. They do not establish the cause of the two discarded v1 rejections or authorize rerunning those selectors.

Six v2 calls total US$0.001156 conservatively. Shared known-use estimate is now US$0.003620385 across31usage-knowncalls (29validated outputs/two rejections). Only the separate earlier unknown visionUS$0.10hold remains; US$4.896379615 is available. No pending extraction reservation remains. Values are published-rate estimates, not invoice/account-balance evidence. Durable no-memory receipts, attempt accounting, source freshness, authenticated live execution, ACK/reset and real suggestions remain separate gates.
