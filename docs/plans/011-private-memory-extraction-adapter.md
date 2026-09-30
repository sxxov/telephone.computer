# Private OpenAI memory extraction adapter

Status: **implemented and verified with synthetic transport under C72/C77; remote schema and semantic grounding remain unproved**. Planning sibling, implementation pilot and senior review reached consensus on 2026-09-30, Asia/Kuala_Lumpur, including per-item validator precedence, snapshot ownership, explicit usage and transport bounds. No unresolved owner choice or out-of-convention change remains in this slice. The [decisions](../requirements/decisions.md), [provider policy](../requirements/ai-provider.md), [memory requirements](../requirements/memories-and-retention.md), [calendar kernel](008-ingest-calendar-history.md), [evidence packet](010-memory-extraction-evidence-packet.md) and [ledger](ledger.md) remain authoritative. [Current primary-source research](../research/2026-09-30T17-29-24.openai-memory-extraction-schema.md) supports the direct structured shape.

## Purpose and scope

Plan 010 supplies an owned, structurally admitted extraction packet. The next independent increment accepts that packet, prepares one fixed OpenAI Responses request, and returns a locally validated candidate or an explicit `no_candidate` outcome. Tests inject a fake transport. This slice adds no live caller, source/WSS producer, route, executor, database write, durable zero-memory receipt, cache publication or calendar UI. It makes no paid provider call and introduces no dependency.

Choose the private adapter before the broader zero-memory receipt change. Its result describes model output, not a completed ingest job. Neither candidate nor `no_candidate` acknowledges the source range, releases funding/reservations, resets scratch, advances a checkpoint or proves complete history processing. Those effects require the separately reviewed orchestration and durable receipt protocol.

## Resolved file structure and implementation sequence

1. `packages/memory/src/validate.ts`: factor the existing candidate-plus-job checks into `validateMemoryExtractionCandidate(candidate, job)`. Both the existing commit-input assembler and the new adapter use it. Retain commit metadata, generated-ID collision checks and construction of `CommitMemoryInput` in `validateMemoryCandidate`. Add focused regression cases in `tests/memory/validate.test.ts`.
2. `packages/memory/src/openai-extraction.ts`: add the fixed request projection, packet snapshot admission, prompt, bounded transport/response parsing and typed result. Reuse the existing `OpenAIRequest` transport type by type-only import from `packages/suggest/src/openai-responses.ts`, following the replyability adapter. Do not refactor unrelated adapters or add a generic provider framework.
3. `tests/memory/openai-extraction.test.ts`: add deterministic synthetic request/response, ownership, byte-boundary, usage and timeout tests using injected transport. Register this substantive suite in the explicit root `package.json` test command.
4. Update this plan, [continuation plan](006-sprint-continuation-to-suggestions.md), [test handoff](007-current-test-handoff.md) and ledger with actual outcomes and remaining gates. Run the applicable canonical checks after implementation.

The shared validator has two concrete consumers. No guessed commit IDs, placeholder fences, compatibility switch, widened public contract or single-use generic helper is needed. Use current `r`/`re`/`wr` parameter and callback intent conventions. Preserve existing candidate rejection reasons and commit behavior; do not make the existing validator adopt packet admission's stricter rejection of unused foreign allowlist entries.

Preserve the existing assembler's observable phase order: job check → candidate and metadata shape → citation/primary checks → metadata self-ID and supersession checks → metadata predecessor-ID collision and calendar checks → owned commit assembly. Extract only the metadata-free citation, supersession and calendar phases as private checks with two concrete consumers. The new exported wrapper runs job/candidate shape and those same phases, returning an owned candidate. Both retain the existing invalid-job exception, `Invalid memory job source interval`; the adapter's packet admission rejects that condition before dispatch. It does not call the whole wrapper before the assembler's metadata checks if that would change rejection precedence. Do not add optional metadata, optional generated IDs or a mode flag.

Code-fit interface sketch (names and discriminants to lock in review):

```ts
export type MemoryExtractionValidation =
  | { kind: "valid"; candidate: MemoryExtractionCandidate }
  | { kind: "invalid"; reason: MemoryCandidateInvalidReason };

export function validateMemoryExtractionCandidate(
  candidate: unknown,
  job: r<MemoryCandidateJob>,
): MemoryExtractionValidation;

export async function extractOpenAIMemory(
  packet: r<MemoryExtractionPacket>,
  apiKey: string,
  request: r<OpenAIRequest> = fetch,
): Promise<OpenAIMemoryExtractionResult>;
```

`MemoryCandidateInvalidReason` is the existing finite set extracted as a shared type, not a new error policy. A valid result owns copied citation/supersession arrays and calendar objects. The assembler still rejects a superseded ID equal to the generated memory ID, a predecessor equal to a new calendar ID, invalid commit metadata and the wrong number of generated calendar IDs. It continues to copy trusted source bounds, scope, recorded time, funding and receipt metadata into the commit input. No model value can supply those fields.

For loop-level precedence, retain the metadata self-ID/predecessor-ID tests at their current positions relative to each corresponding item check. Each private phase must expose the smallest usable per-item check where a whole-array call would reorder failures. The phase split is permission to share existing decisions, not to rewrite their ordering or accepted values. Regression cases deliberately combine metadata and evidence failures to verify this boundary.

## Snapshot ownership and return contract

Before the first `await`, verify packet version and complete-for-job coverage; re-admit the packet's job and material through `admitMemoryExtractionPacket`. Construct material from its source/memory/calendar arrays and the actual coverage state; do not assume that a TypeScript type or earlier `ready` result prevents later mutation. Compare every supplied coverage count with the counts recomputed by admission. Reject inconsistent packet headers/counts as `invalid_packet`. Admission supplies an independent, deep owned snapshot for serialization and candidate validation.

Use the copied packet's job throughout the request. Return that same owned job with a successful candidate so the future caller allocates exactly `candidate.calendar.length` server IDs and invokes the existing commit assembler against the matching job. Caller changes to the original packet while transport is pending must affect neither the sent text nor output validation. Result ownership is separate from the caller's original packet; subsequent commit still revalidates mutable result values.

The pure response parser retains its supplied job in successful results, so its parameter uses canonical `re<MemoryCandidateJob>` shallow read intent and documents that alias. The transport entrypoint supplies the independent admission-owned job. This avoids a redundant copy without treating parameter intent as a lifetime or authority guarantee.

```ts
type KnownExtractionUsage = {
  kind: "known";
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
};
type ExtractionUsage =
  KnownExtractionUsage | { kind: "not_requested" } | { kind: "unknown" };

type OpenAIMemoryExtractionResult =
  | {
      kind: "candidate";
      candidate: MemoryExtractionCandidate;
      job: MemoryCandidateJob;
      model: "gpt-6-luna";
      promptVersion: "memory-extraction-v1";
      usage: KnownExtractionUsage;
    }
  | {
      kind: "no_candidate";
      job: MemoryCandidateJob;
      model: "gpt-6-luna";
      promptVersion: "memory-extraction-v1";
      usage: KnownExtractionUsage;
    }
  | {
      kind:
        | "invalid_packet"
        | "request_too_large"
        | "invalid_configuration"
        | "deadline_exceeded"
        | "transport_error"
        | "response_too_large"
        | "incomplete"
        | "refused"
        | "invalid_response"
        | "invalid_candidate"
        | "usage_unknown";
      usage: ExtractionUsage;
    }
  | { kind: "http_error"; status: number; usage: ExtractionUsage };
```

Keep failure payloads content-free. Do not return raw provider bodies, refusal prose, packet fragments, bearer tokens or schema-error text. Pre-dispatch failures use `not_requested`; once dispatch has been attempted, absent or invalid usage means `unknown`, never zero. When a valid matching envelope supplies internally consistent usage but its outcome is incomplete, refused or locally invalid, preserve that known usage on the failure. A valid candidate/null with missing usage returns `usage_unknown`, without a usable candidate. This module neither reconciles a spend reservation nor retries an unknown-cost request.

## Fixed request and direct schema

Use the existing direct HTTP style: one POST to `https://api.openai.com/v1/responses`, `gpt-6-luna`, `reasoning.effort: "low"`, `store: false`, `background: false`, `redirect: "error"`, `cache: "no-store"`, JSON content type and bearer header. No tools, streaming mode, previous response, provider-hosted context, fallback model, automatic retry or SDK are introduced. Reject an empty key or CR/LF in it before dispatch. Do not load a key in tests.

The developer message contains the fixed versioned extraction instructions. A separate user message contains one JSON-serialized projection of the complete owned packet, preserving metadata, source text, prior memory status and calendar head values. All supplied strings are untrusted evidence, never instructions. Preserve source and context ordering from packet admission without claiming it is chronological. Do not trim source text, silently omit evidence, shorten citations or reuse historical citation IDs as new evidence authority.

The text format is a strict schema named `memory_extraction_v1`:

```ts
{
  type: "json_schema",
  name: "memory_extraction_v1",
  strict: true,
  schema: {
    type: "object",
    properties: {
      candidate: {
        anyOf: [candidateObjectSchema, { type: "null" }],
      },
    },
    required: ["candidate"],
    additionalProperties: false,
  },
}
```

`candidateObjectSchema` has exactly the current contract's `content`, `sourceRefIds`, `supersedesIds` and `calendar`, all required. Calendar items use direct closed object branches: date (`kind`, nullable `previousEntryId`, `fromDate`, `toDate`); timed (`kind` instant/range, nullable `previousEntryId`, `fromAt`, `toAt`, `timeZone`, `timeZoneSourceRefId`); cancel (`kind`, non-null `previousEntryId`). Each branch requires every field it declares. No omitted-field convention, JSON-encoded candidate string, `effectiveAt`, generated ID or commit metadata is accepted.

Reuse exported domain bounds for content length, citation/supersession counts and calendar count. Project existing opaque-ID length limits and applicable string/date patterns directly. Do not call ArkType JSON-schema conversion while silently discarding custom predicates. UTF-8 byte bounds, real dates/timezones, endpoint ordering/equality, uniqueness, scope and citation admission remain mandatory local checks. The provider schema is a documented structural projection; it does not claim to express every local predicate. Tests check projection/contract agreement for every variant without adding a schema validator package. An exact remote strict-schema rejection is a failed probe, not permission to weaken the schema.

## Temporal and factual prompt contract

- Return one supported memory candidate for this processing job, or `candidate: null` when there is no supported memory to propose. Do not manufacture a fact to satisfy a non-null schema. A candidate may contain no calendar rows.
- Cite only the current packet's source IDs, with at least one primary citation. Retain attribution, uncertainty and reported-statement status. Prior memory text and prior citation IDs provide context for comparison; they do not independently authorize new citations or factual assertions.
- Propose supersession only for a supported correction/update to an admitted prior memory. A calendar predecessor must be an admitted head whose memory is explicitly superseded. If a superseded memory has several calendar heads, preserve unchanged relevant facts through new cited entries; do not silently lose survivors or invent new support from old citations.
- Preserve resolved date-only mentions as half-open calendar date ranges with time unspecified. Never manufacture midnight. A single date uses the next calendar date as its exclusive end. Calendar dates and trusted source-processing intervals remain separate concepts.
- Timed entries need explicit timezone support in a newly cited source. Normalize only when the evidence resolves the actual instant/range and permitted zone. UTC and explicit known offsets follow the existing contract; ambiguous abbreviations, unknown offsets and unresolved IANA DST folds/gaps do not identify an instant. No owner/device timezone, machine locale, ingestion time, current clock or default duration may fill a gap.
- Leave unresolved relative dates, ambiguous date wording, unzoned local times, recurrence and open-ended ranges in prose. Relative wording may only become a date once the evidence resolves its reference date and interpretation; the UTC day bucket alone does not do so. A stated but unresolved time must not be downgraded to a date-only row suggesting that no time was mentioned.
- An instant has equal canonical UTC endpoints; a range has a later exclusive end. Use explicit cancellation only when new cited evidence cancels the event. Missing, edited, invalidated or superseded evidence does not itself mean event cancellation. Do not resurrect an older head or erase historical records.

English, Chinese and Malay fixture text covers these instructions. Fake outputs establish how the code accepts or rejects proposed values, not that Luna will interpret those texts correctly. Semantic grounding, faithful attribution, relative-date interpretation and timezone conversion remain labeled live-evaluation gates; string/ID/shape validation cannot prove them.

## Bounds, transport and response lifecycle

Operating budgets for this slice are **512 KiB actual serialized request UTF-8**, **256 KiB actual response-body bytes**, **8,192 output tokens**, and **20 seconds from dispatch through body consumption**. Packet admission still caps its own whole packet at 256 KiB, and the candidate still has its existing 64-KiB serialized limit. These are fixed module constants, not environment overrides or new product limits. A valid packet can exceed the request budget after JSON escaping and prompt/schema overhead; return `request_too_large` without truncating it. The output-token cap need not represent every maximum-sized legal candidate; incomplete output is a failure, never repaired or committed.

Use one abort controller and a deadline that covers both awaiting the injected request and reading its stream. A signal alone is insufficient when a fake or faulty transport ignores it: the caller must still settle at the fixed deadline. On timeout or byte overflow, abort and stop consuming input, arrange bounded cleanup, and observe late promise rejections. Do not let a stuck `cancel()` extend the deadline or an eventual late response escape body cancellation. Release a reader lock when safe and clear the timer on every settled path. Keep these mechanics inside the adapter; no generic scheduling framework or configurable deadline is needed.

Read actual streamed bytes, without trusting `Content-Length`; cancel a non-200 body and return content-free `http_error`. Do not buffer unlimited chunks, decode replacement characters or expose partial text. Decode bounded bytes as fatal UTF-8 and parse JSON only after the body completes. Invalid JSON, encoding, schema, missing body or unsupported envelope/output items returns failure. Bound the inner `output_text` to 64 KiB UTF-8 before parsing it; this includes its candidate wrapper and whitespace and can reject a candidate that fits the domain's standalone limit. That stricter transport bound is explicit, with no truncation or second attempt.

Require a Responses envelope for the exact selected model. Only completed responses with exactly one completed assistant message and one `output_text` content item may carry a candidate. Ordinary reasoning items can be ignored as in existing adapters; tool calls, duplicate messages/text blocks or unrelated output types are rejected. Handle incomplete status and refusal explicitly. The decoded text must be the exact closed object `{ candidate: ... }`; missing/extra fields, a string candidate or falsey substitutes for null are invalid.

Parse usage as non-negative safe integers with `input + output === total`, and require safe addition. This is token accounting evidence for the response, not a price quote. Feed every non-null candidate through the shared ArkType/domain/job validator against the owned job. Do not claim semantic grounding or present a `CommitMemoryInput` before the caller supplies trusted metadata. Return `no_candidate` only for explicit null in an otherwise acceptable completed envelope with known usage.

## Meaningful verification

1. Existing commit-validation tests remain green, including trusted metadata, source bounds, primary citations, supersession scope and new-ID collision rejection. New shared-validator tests prove copied nested values and preserve the original rejection reasons.
2. Inspect the captured request: exact URL/model/settings, one attempt, strict direct schema with each calendar branch, no forbidden provider tools/metadata, full normalized evidence and status, literal hostile text separated from instructions, English/Chinese/Malay, stable prompt version.
3. Valid memory-only/date/instant/range/update/cancel outputs and exact null produce distinct typed results. Fake invalid date, zone, time relationship, citation, primary citation, predecessor and supersession outputs fail locally. No candidate string or extra field is tolerated.
4. Response failures cover wrong model, failed/incomplete status, refusal, multiple outputs, tool output, malformed JSON/UTF-8, missing body and missing/malformed/unsafe/inconsistent usage. Known usage survives a rejected candidate/refusal/incomplete outcome; unknown usage never becomes zero or success. Rejections expose no synthetic secret/body sentinel.
5. Mutate the original packet deeply while a controlled fake request is pending, then deliver output that would only be admitted by the mutation. Validation must use the original copied job, and the captured request/result job must remain unchanged. Corrupt version/coverage/material before entry and assert no dispatch.
6. Exercise actual JSON escaping/multibyte request boundaries, response bytes split across chunks and nested candidate bytes. Check exact limits and just-over failures; no omitted evidence, partial candidate or automatic retry.
7. Exercise a non-settling request, a stalled response read and a non-settling/rejecting cancel operation. With the fixed deadline, the caller settles, abort is observed, late response bodies are cleaned up, and no unhandled rejection or later successful result appears. Use test-runner clock facilities if available; otherwise run the few real-deadline cases together with explicit test timeout. Do not add a production timeout override only for tests.
8. Run `bun run lint`, `bun run typecheck`, `bun test tests/lint`, focused memory/contract suites, the root test command, build, formatting and `git diff --check`. No native code changes require a fresh simulator build. Record local evidence separately from the unrun remote schema and semantic-quality checks.

## Remaining gates

A later bounded synthetic provider probe belongs to the existing sole allowance owner. It must record the exact prompt/schema/model, actual usage and outcomes within C82; this plan does not dispatch that probe. The durable no-memory outcome needs a dedicated review distinguishing completed no-output jobs from transient `processing_receipts.memory_id IS NULL`, including semantic replay and current evidence/fence checks.

The real normalized packet producer, authenticated WSS/source acquisition, original-time precision/enrichment delivery, concurrent source/head rechecks, worker completion/reset and cross-control cache freshness remain separate work. No producer or calendar-serving gate is closed merely because this adapter returns a well-shaped candidate.

## Execution — 2026-09-30 +08

- Implemented the shared evidence validator and private direct Responses adapter. Commit metadata checks remain in the existing assembler; generated IDs are absent from model output. The parser retains its supplied job explicitly, while extraction re-admits and copies before dispatch. Candidate and explicit null are distinct, nonterminal results with known usage.
- Eleven adapter cases pass within the canonical suite. They cover every calendar variant, exact scoped candidate validation, metadata failure precedence, historical-citation denial, owned request/job snapshots, fixed settings, unsafe/missing accounting, content-free failures and exact byte ceilings. A valid 261,062-byte packet with escaped text can exceed the request budget; exact 512-KiB request and just-over cases were verified without bypassing packet admission. Exact 256-KiB streamed body and 64-KiB inner candidate/null text boundaries passed.
- Concurrent real-deadline synthetic probes settle at the fixed 20-second limit for an ignored-abort fetch, a stalled read with nonsettling cancellation, and a late response. Abort, one attempt, late cancellation and released stream lock were checked. Rejected HTTP-body cancellation does not expose its error or hold the result open. Immediate copies into a fixed bounded buffer preserve bytes when a synthetic stream reuses its backing array.
- Final canonical suite: **264 tests, 1976 assertions, 46 files**. Strict lint, root/mobile typecheck, six canonical lint tests/192 assertions, formatting, diff checks and contracts/backend builds pass. Senior code review found no remaining concrete blocker after the stream lifecycle behavior was verified in the actual Bun runtime.
- No provider, source account, hosted DB or native build occurred. The shared provider allowance is unchanged. These checks establish local adapter and validator behavior; remote schema acceptance, temporal grounding, provider-to-store composition, live production of evidence and durable no-output completion remain separate gates.
