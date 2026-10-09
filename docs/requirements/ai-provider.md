# AI provider and validation policy

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: OpenAI, Luna preference and private-test retention are confirmed by C81–C83. C92 authorizes paid model testing for the WhatsApp flow and supersedes the initial US$5 approval gate. Preserve bounded calls and content-free usage accounting. Bounded synthetic suggestion, replyability, embedding, transcription and printed-image probes have returned valid results; general integration and representative multilingual quality remain unproven. See the [runnable handoff](../plans/007-current-test-handoff.md) for exact proof, unfinished checks and invocations, and [current research](../research/2026-09-30T06-18-12.openai-luna-provider-selection.md) for sources. Specialized-model access is proved for these probes; production model/dimension adoption remains a separate reviewed step.

## Provider boundary

| ID | Requirement |
| --- | --- |
| AI01 | Use OpenAI for the project's model services. Default reasoning model is exactly `gpt-6-luna`; do not silently substitute another model or provider. |
| AI02 | Evaluate Luna for memory extraction, replyability, common suggestions and draft refinement. Preserve each workflow's existing input authorization, output validation and persistence rules. |
| AI03 | Media preprocessing stays separate. Memory/reply calls receive normalized text; images/video frames may enter a preprocessing call. Transcription and vector embedding use suitable specialized OpenAI models, with exact selections recorded after capability/cost tests. |
| AI04 | Retain owner-held vectors/memories and group-owned caches. Selecting OpenAI does not move application knowledge into provider-hosted conversations or vector stores. |
| AI05 | C92 authorizes paid model validation needed for the WhatsApp flow, using the arranged credits; the earlier US$5 initial allowance is historical and must not become a new owner-input gate. Keep inputs, outputs, calls, retries and execution time bounded. One execution owner records usage across agents/workflows and retains unknown-call accounting. Start synthetic and use only authorized chat data. Infrastructure no-spend rules and Fly deferral remain. |
| AI06 | Standard OpenAI retention is accepted for authorized private-chat testing. This does not authorize access to arbitrary chats, change group/tenant scope, or establish production residency/disclosure. Never claim provider zero retention or immediate erasure. |
| AI07 | Keep keys server/operator-side in ignored environment or secret storage; never ship them to React Native, print them, or include raw prompts/results in operational logs. Store content-free usage evidence. |
| AI08 | Recheck authorization, source evidence and cache reservation when committing results. Model output and tool arguments remain untrusted. Model access and successful inference do not satisfy ingest/reset or source chronology gates. |

## First integration plan

1. Verify the actual account's exact model access and supported request shape with a bounded synthetic call coordinated by the execution owner. Record access failure as a gate; do not fall back silently.
2. Review a concrete OpenAI Responses adapter within the existing package layout before application code. Use foreground requests with explicit `store: false`, bounded input/output, deadlines, tool turns and retries. Reuse ArkType/domain validation; no provider registry or new broker. SDK versus direct HTTP is an implementation choice requiring current Bun/type evidence.
3. Exercise synthetic English/Chinese/Malay memory, replyability and suggestion fixtures. Reject invented citations, unauthorized tool scope, malformed/refused/incomplete output and stale source/access revisions. Start with the private suggestion context and cache kernels; no new public route follows automatically.
4. Record request/model/prompt/effort versions, usage, latency and conservative billed-cost estimates. One execution owner maintains the shared spend total; uncertain/failed requests keep a budget reservation until reconciled. Do not rely on prepaid balance alone as an application spending cap.
5. Continue embedding/transcription and image-preprocessing evaluation after the text proof, within the same allowance. Keep embedding model/dimension versions explicit and reindex separately from immutable memory history. Inspect cost/quality before choosing specialized model IDs.

Proposed evaluation baseline: compare bounded `low` and `medium` reasoning on the same synthetic tasks, then select measured per-workflow settings. [Specialized-model research](../research/2026-09-30T06-35-25.openai-specialized-model-candidates.md) identifies the embedding and current file-transcription candidates and the legacy audio retirement dates. No largest-context prompts, hosted execution tools, provider background jobs, automatic model escalation or bulk history inference are introduced by this selection.

## Retention and test acceptance

Use `store: false` to avoid retained response objects in the first integration. Standard abuse-monitoring retention and endpoint exceptions still apply; this is the C83 accepted testing policy. The app's temporary scratch/destructive reset requirement remains intact. Production disclosure and regional processing are not resolved merely by choosing the provider.

A useful first handoff includes a repeatable bounded synthetic runner, documented invocation and content-free usage results. Distinguish mocked/local contract tests, a successful real OpenAI call, authorized private-chat evidence and a full device-to-suggestion path. Keep the latter unverified until its independent source/ingest/publication gates pass.

## Evaluation cases and evidence boundaries

| Case | Required evidence |
| --- | --- |
| First provider call | One bounded synthetic shared fact and target question; exact model access, completed schema-valid response, token usage and durable spend record. This proves the transport/request shape, not conversational quality. |
| English, Chinese and Malay | Equivalent facts/questions plus code-switching; assess factual grounding, requested language and natural reply wording. Preserve script/dialect limitations in the report. |
| Common group reply | Named subjects and clearly shared facts; do not turn one member's first-person memory into another member's availability or identity claim. The minimal first-call text projection is not yet a general cross-member context design. |
| Time-dependent facts | Preserve the distinction between source-send time, local receipt time, memory recording time and separately cited mentioned-calendar values (C84/C86/C87). Memories have no fact-effective date column. A receipt timestamp cannot silently resolve “tomorrow” in an old message; timed calendar values require explicit timezone evidence. Review temporal grounding before accepting general history-dependent replies. |
| Untrusted context | Fixed instructions and separately encoded evidence; test instructions embedded in source/memory text. Construction tests establish data separation only; behavioral resistance needs model evaluation. |
| Partial retrieval | Keep unavailable/unvisited chats, further memory pages and budget omissions visible. An initial runner may reject partial input, but this is not permission to impose a permanent group-size/history limit. |
| Stale result | Model success cannot bypass source, memory, assignment or access revision checks before cache publication. Keep the common cache separate from private composer refinement. |
| Failure and retry | Reject incomplete/refused/malformed output without exposing raw provider error bodies. Unknown usage retains the pre-dispatch spend reservation; no automatic repeat of the funded request. |
