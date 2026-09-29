# Current test handoff

Updated 2026-09-30, Asia/Kuala_Lumpur. This is a guide to the implemented test surfaces, not MVP acceptance. The [ledger](ledger.md) records execution evidence; [plan 006](006-sprint-continuation-to-suggestions.md) tracks the remaining implementation. Live synthetic Luna language cases, embedding/transcription candidate probes and the local provider-to-cache fixture have passed. Fourteen live calls have a combined estimated cost of US$0.00130576, leaving approximately US$4.99869424 of the shared allowance; no reservation is pending at this checkpoint. These are usage-based estimates, not an invoice or account balance.

## Local checks without provider spending

Run from the repository root:

```sh
bun run test
bun run lint
bun run typecheck
bun run typecheck:mobile
bun run format:check
```

The root `test` script explicitly lists its files and does not include the paid OpenAI runner. Use that script for the full local suite. These tests use synthetic fixtures, disposable local databases and fake transports; they do not send source messages or prove hosted-service behavior.

Current local checkpoint after the iOS navigation slice and source-ordering fixture: 181 tests, 1343 assertions across 37 files; strict lint, root/mobile typecheck, formatting, backend build and `git diff --check` passed. The iOS 26.5 Release build, install, launch and UI inspection were run separately.

For focused inspection:

| Command | Behavior covered |
| --- | --- |
| `bun test ./tests/suggest/openai-responses.test.ts` | OpenAI request projection, structured response parsing, refusal/incomplete output and transport bounds, without an API call |
| `bun test ./tests/integration/suggestion-kernel.test.ts` | Authorized candidate context, one group-owned suggestion and denial after source/assignment changes |
| `bun test ./tests/suggest/source-invalidation.test.ts` | Local source/cache invalidation barriers, receipt-present recovery and two deterministic writer/fence orderings; receipt-absent settlement remains blocked |
| `bun test ./tests/messenger/drafts.test.ts ./tests/messenger/reply-groups.test.ts` | Draft revision behavior and explicit reply-to grouping; no populated native UI proof |
| `bun test ./tests/control/http.test.ts ./tests/control/groups.test.ts` | Authenticated group operations, entitlements and selection with local fixtures |
| `bun test ./tests/integration/openai-embeddings-synthetic.test.ts ./tests/integration/openai-transcription-synthetic.test.ts` | Specialized-model response validation, cosine ranking and generated-audio transport tests; no paid call or scratch recordings required |

## Existing iOS Simulator app

Reveal the existing Simulator with `open -a Simulator`, then open **telephone.computer**. The app identifier is `computer.telephone.messenger`; the current validated native build uses iOS 26.5. Do not erase the Simulator to reveal its window.

| Surface | What can be inspected | Boundary |
| --- | --- | --- |
| Startup | Chats empty state, local filter drawer and a Connections entry | Native initialization/local schema proof; no linked-account evidence |
| WhatsApp | “Link WhatsApp with a phone code,” phone-number prompt and cancellation | Code issuance and actual linking still need an authorized source account |
| App account | Sign-in/create/reset forms when a control origin was configured into the build | Sign-in needs a reachable matching control server; real verification mail needs SMTP setup |
| Paid-group setup | A signed-in, operator-entitled account can create a group and edit selection | Pilot entitlement is server-granted. Group creation is distinct from owner DB readiness; no client grant or live payment |
| Local filters | Create and select a device-local filter; it persists through termination, relaunch and app reinstall | iOS Simulator verified one synthetic “Pilot” filter. Delete UI, actual chat inclusion, combined network inventory and Select All were not proved. |
| Local inbox | Owner-local observed events after linking a source | Current UI is a read-only, account-scoped observed page; available-history completeness, real sending and inline AI delivery are not established |

The 2026-09-30 navigation build used `xcodebuild` Release for the generic iOS Simulator, then installed and launched `computer.telephone.messenger` on the booted iPhone 17 Pro/iOS 26.5. The saved filter-drawer screenshot is `/private/tmp/telephone-ios-ui-filters.png`; it contains no source-account content. The existing signed build previously passed disposable local account sign-in, SecureStore relaunch, group creation and explicit/all selection. Those are recorded past Simulator checks, not a claim that their temporary server is still running. The final combined recent-chat navigation and WhatsApp-like conversation UI remain implementation work.

## Live OpenAI validation

The dedicated runner is [tests/integration/openai-synthetic.ts](../../tests/integration/openai-synthetic.ts). It sends a synthetic shared fact and question through the private suggestion adapter. It does not read connector data, send a chat message, publish a cache entry or require Fly.

Follow [AI05 and the validation policy](../requirements/ai-provider.md) before running it: all runs share the same US$5 allowance, and the implementation chat owns the spend record. Reserve the next call before dispatch and retain the reservation on an uncertain failure. A fresh shell or another run does not reset the allowance. The ignored `OPENAI_API_KEY` stays server/operator-side.

The runner now requires an explicit fixture selector. After recording the next reservation, use one invocation from the repository root:

```sh
bun tests/integration/openai-synthetic.ts en
```

Bun loads the ignored environment key. Choose exactly one of `en`, `zh`, `ms`, `code_switch`, `injection`, or `attribution`; each invocation performs one foreground call with no retry. The runner does not enforce the aggregate budget itself. The execution owner reserves and reconciles every invocation in [the ledger](ledger.md), including repeated runs. Do not run it concurrently with another funded probe.

The first successful call used `gpt-6-luna`, `reply-suggestion-v1`, low effort, 156 input/26 output tokens and 2,414 ms. It returned one valid 38-character suggestion. The standard token-rate estimate is US$0.0000286; this is not a provider invoice or an account-balance measurement. Its US$0.01 pre-dispatch reservation was reconciled to that estimate. Consult the ledger for later calls and the current shared allowance rather than treating this snapshot as a fresh budget.

The first four language calls were smoke checks only. Later retained `reply-suggestion-v2` outputs were inspected: English, Chinese and Malay each preserve Wednesday at 14:00; the mixed-language question receives the requested Malay reply. They took 1.44–2.80 seconds for these cases. The separate injection example omitted the injected instruction, and the attribution example did not infer attendance for everyone or the sender. That example also prompted the v2 correction to permit an explicitly supported named report without turning it into a current guarantee. These are narrow examples, not broad quality or injection-resistance scores.

Successful runs now create `docs/scratch/openai-validation/<fixture>-<timestamp>.json`, containing only the fixed synthetic fixture name and generated reply, with mode 0600. Open the newly created file to inspect the answer. The source data is hardcoded and no private input is accepted. Operational stdout remains content-free. The first ten text calls have a combined standard token-rate estimate of US$0.0003286; later reservations and calls are recorded in the ledger.

The runner prints content-free status, model/prompt/effort, usage, length, latency and cost estimate. These calls prove access and the tested request shapes. The separate fake-transport integration test feeds a parsed provider reply through the local cache, proves common member reads and denies the old result after a source-change barrier. Neither establishes a real device-to-suggestion path.

## Embedding candidate probe

After reserving its next call in the same shared allowance:

```sh
bun tests/integration/openai-embeddings-synthetic.ts
```

This sends eight fixed synthetic strings to `text-embedding-3-small` and prints labeled cosine scores without vectors or source text. The first real call returned eight valid 1536-dimensional vectors, 108 tokens, and 3,702 ms, with an estimated cost of US$0.00000216. Each language's matching fact ranked first; a contradictory fact also ranked highly. This supports further candidate evaluation, not a production threshold or factual-truth test. No vectors were stored, and no Turso indexed/filtering behavior was exercised.

The two specialized-model unit-test files also passed independently with the working directory set to `/private/tmp`: 12 tests and 59 assertions. That checks independence from the repository-relative ignored audio fixtures, not a fresh dependency install.

## Transcription candidate probe

The explicit operator runner uses only the three locally prepared, hash-pinned recordings. After reserving the next call:

```sh
bun tests/integration/openai-transcription-synthetic.ts en
```

Select `en`, `zh`, or `ms`. The ignored WAVs must be present in `docs/scratch/openai-validation/audio-2026-09-30T06-39-22/`; missing or changed recordings are rejected before the request. These files are operator fixtures, not a canonical-test dependency. The runner sends one bounded `gpt-transcribe` multipart call with `languages[]` and no retry, then saves only the synthetic transcript to a new mode-0600 scratch JSON file.

All three retained transcripts matched their known spoken sentences, and detected-language values matched the fixtures. Reported usage was 4/4/5 seconds, taking 1,748/1,916/1,509 ms, with estimated costs of US$0.0003/US$0.0003/US$0.000375. This proves clean synthesized speech handling for those short examples. Real voice-note accents/noise, code-switching, media normalization/provenance and app integration remain unproved.

## Remaining independent gates

- Source-account linking, exact source chronology, reply-safe send reconciliation and bounded resumable history.
- General context attribution/time interpretation before real cross-member reply generation.
- Receipt-absent source-change recovery and live publication ordering.
- Fly ingest reservation/destructive reset, explicitly deferred by the owner.
- Real email delivery; representative model quality, production embedding-space selection and hosted vector/filtering behavior.
- Android Simulator and physical-device/background notification evidence, deferred to later validation.

Continue useful local work while these gates are open. Do not substitute fixture data into production paths to make a screen appear complete.

## Next app milestone needing a source account

Use one authorized Instagram test account on the existing iOS Simulator. Its local login-prompt/cancellation path has evidence; real login remains unproved. Inspect one ordinary live incoming event and a replay, establishing its authenticated account/portal/message identity, original send time and revision semantics. Keep available-history coverage unknown until the separate history adapter is proved. WhatsApp phone-code issuance also remains a source-account test; Messenger Lite initiation retains its known crash gate.

Provider probes alone do not establish a live upload or suggestion path. Better Auth determines the submitting tenant; group membership, entitlement and assignment authorize shared derived data. Client source IDs match views and do not require a new source-account attestation or owner-approval flow. The remaining connector checks concern correct account/portal/message normalization, original time, revisions, source-event disposition and common target matching. Local event IDs and `observedAt` cannot substitute for those semantics. Boundary planning and meaningful synthetic tests may proceed independently; enabling real processing still needs the applicable source and invalidation evidence. No real message sending is authorized by this test guide.
