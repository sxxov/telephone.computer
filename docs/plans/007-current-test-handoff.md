# Current test handoff

Updated 2026-10-02, Asia/Kuala_Lumpur. This is a guide to the implemented test surfaces, not MVP acceptance. The [ledger](ledger.md) records execution evidence; [plan 006](006-sprint-continuation-to-suggestions.md) tracks the remaining implementation. Live synthetic Luna suggestion/replyability cases, embedding/transcription/vision candidate probes and the local provider-to-cache fixture have passed. After all nine initial calendar cases (three historical v1, six v2), 31 usage-known calls (29 validated outputs and two local rejections) have a combined usage-rate estimate of US$0.003620385. All six v2 cases passed protocol/structural/manual review; no selector was retried. One additional vision attempt returned a transport error with unknown delivery/usage, so its US$0.10 reservation remains held; US$4.896379615 remains available from the shared allowance at this checkpoint. The successful vision estimate uses returned token usage; exact billed image cost is unverified. These figures are not an invoice or account balance.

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

Current local checkpoint after [Plan028's exact source-time storage](028-source-time-precision.md#execution-and-evidence): **375 tests pass in the latest canonical run**, with 3502 assertions across 55 files. The unchanged strict two-handle receipt race passed in that run but failed again in a separate focused run; contended exactly-once acceptance remains open under C88, and plans 015/016 repair requests remain withdrawn. [The causal audit](../research/2026-10-01T00-45-41.libsql-failed-begin-causal-audit.md) isolates the native failed-statement boundary, with no approved repair. Strict lint, root/mobile typecheck, formatting/diff and contracts/backend builds pass; six lint tests with 192 assertions and the built backend smoke with one test/five assertions pass. [Plan029](029-native-observation-windows.md#execution-and-evidence) adds native schema9 and Store-only closed observation membership. Full offline Go, the Apple framework and normal signed iOS 26.5 Release build pass. The latest app launched as PID25311; Chats with zero accounts, Connections, phone prompt/cancel without number submission and return to Chats are verified. Read-only metadata confirms schema9 and zero windows/lineage markers in all three network databases. There is no Runtime/Expo window reader or production uploader yet; Go tests exercise membership, while Simulator proof covers migration/startup and normal navigation. Runtime tests prove cancellation/terminal cleanup ordering, simulated Complete marker creation and truthful linked status on marker failure. Authentic completed pairing and the complete source-to-suggestion flow remain unproved.

For native membership, run `go test ./localmatrix -run UploadWindow -count=1` from `messenger/modules/connector-runtime/go` using the configured Go toolchain, then `go test ./... -count=1 -timeout=60s`. Five native test files cover real writer closure/replay, suppression and scrub, historical epoch boundaries, bounded identity/summary decoding, genuine schema8 preservation, independent digest goldens and actual indexed opening/verification plans. Invalid bounded lookahead can block a valid prefix; no skip, source-authority or terminal-ACK policy is implied. List is recovery enumeration, not membership verification.

For precision, run `bun test tests/storage/source-change.test.ts tests/storage/source-time-precision-migration.test.ts tests/suggest/source-invalidation.test.ts tests/control/provisioning-runner.test.ts`. These actual writer/barrier/migration paths pass 45 tests with 292 assertions. New exact instants canonicalize to nine digits without changing old operation payloads or millisecond memory/calendar dates; NULL legacy precision stays unknown. Same-operation or known-parent exact disagreement is denied, including settled cache-barrier replay. Tenant readiness now requires the exact eight-version manifest, while native schema 8 is a separate database/version.

For the real-auth prerequisite, run `bun test tests/control/ingest-devices.test.ts tests/control/ingest-device-migration.test.ts tests/messenger/ingest-device.test.ts tests/contracts/control.test.ts`. Disposable loopback access is needed for the actual cookie client/handler cases. Registration uses one server ID per actual user/protected installation namespace and separately live sessions; it never creates a tenant/group or authorizes raw uploads. Protected installation provisioning and the actual paid UI/worker consumer remain unimplemented. First-pair observation lineage and Store-only closed windows now have local capture boundaries, but current-link admission, logout/relink, guarded window consumption, trusted canonical suggestion target, durable job/terminal and Fly reset gates remain explicit in Plan026. Retained epochs can label later callbacks after logout; they certify historical first-pair lineage only. No new owner decision is needed for independent approved work.

C85's approved offline WhatsApp fixture now passes through the real pinned connector with synthetic saved-device state. The `localmatrix` and `mobile` suites passed independently after adding it. Exact account/portal/message routing, raw versus persisted source timestamp and durable account-scoped storage are proved for that synthetic ordinary event; production original-time admission and authentic source chronology remain separate. [Execution and command](../research/2026-09-30T08-39-47.whatsapp-offline-event-fixture-seam.md).

C84 replaces the proposed memory fact-effective date with ingest-generated linked calendar history. C86/C87 preserve date-only entries labelled “time unspecified” and require explicit timezone evidence for timed entries. [Plan 008](008-ingest-calendar-history.md) specifies the reviewed private contract, range/cancellation history, semantic receipt replay, migration and projections, with cache freshness and live extraction remaining gated. The private contract, validator, schema 6 tenant transaction, semantic receipts and bounded owner projections pass local tests. Live extraction, ingest generation, calendar UI and calendar-aware cache publication remain gated. Source-day provenance and mentioned calendar time remain distinct. Exact production query plans, Unicode ties, invalidation consistency, UTF-8 budgets, process contention and history-preserving rollback are covered; the reader uses a short write-mode transaction under the pinned dialect, with hosted contention unproved.

[Plan 010](010-memory-extraction-evidence-packet.md) adds a pure bounded extraction packet: supplied normalized text and prior memory/calendar values must exactly join the job's allowlists, declare full head coverage and fit actual UTF-8 budgets. It owns nested copies, preserves invalidated/cancelled historical context and keeps old citations outside new evidence. Ready proves structural agreement with supplied metadata; the live producer must still prove source text, full head freshness and authorization. No provider call, terminal no-memory receipt, ingest executor or cache publication follows from packet admission.

[Plan 011](011-private-memory-extraction-adapter.md) adds a private direct Responses extraction adapter, with shared candidate/job validation and known/unknown/not-requested accounting. Synthetic tests cover its copied packet/job, direct candidate-or-null schema, byte limits and a whole-operation deadline even when cancellation stalls. A candidate requires later trusted commit metadata; explicit null creates no terminal receipt. The exact remote schema, semantic date/time interpretation and provider-to-store composition are unproved at this checkpoint. The adapter has no live caller.

For focused inspection:

| Command                                                                                                                                                                       | Behavior covered                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun test ./tests/contracts/memory.test.ts ./tests/memory/validate.test.ts ./tests/storage/calendar.test.ts ./tests/storage/receipts.test.ts ./tests/memory/calendar.test.ts` | Private calendar contracts, admitted evidence, migration/refusal, semantic replay, atomic history, bounded scoped projection and actual query-plan checks; no model extraction or live calendar route                      |
| `bun test ./tests/memory/extraction-packet.test.ts`                                                                                                                           | Complete bounded evidence joins, historical head/status context, actual source/packet byte boundaries, input ownership and prior-only citation denial; no live packet producer or provider request                         |
| `bun test ./tests/memory/openai-extraction.test.ts ./tests/memory/validate.test.ts`                                                                                           | Private structured extraction, exact byte limits, usage/failure handling, snapshot ownership, fixed 20-second synthetic deadlines and shared domain validation; no provider or database write                              |
| `bun test ./tests/suggest/openai-responses.test.ts`                                                                                                                           | OpenAI request projection, structured response parsing, refusal/incomplete output and transport bounds, without an API call                                                                                                |
| `bun test ./tests/suggest/openai-replyability.test.ts`                                                                                                                        | Bounded target/context projection and strict boolean classification parsing; no provider call or live source admission                                                                                                     |
| `bun test ./tests/integration/suggestion-kernel.test.ts`                                                                                                                      | Authorized candidate context, one group-owned suggestion and denial after source/assignment changes                                                                                                                        |
| `bun test ./tests/suggest/source-invalidation.test.ts`                                                                                                                        | Local source/cache invalidation barriers, receipt-present recovery and two deterministic writer/fence orderings; receipt-absent settlement remains blocked                                                                 |
| `bun test ./tests/messenger/drafts.test.ts ./tests/messenger/reply-groups.test.ts`                                                                                            | Draft revision behavior and explicit reply-to grouping; no populated native UI proof                                                                                                                                       |
| `bun test ./tests/control/http.test.ts ./tests/control/groups.test.ts`                                                                                                        | Authenticated group operations, entitlements and selection with local fixtures                                                                                                                                             |
| `bun test ./tests/integration/openai-embeddings-synthetic.test.ts ./tests/integration/openai-transcription-synthetic.test.ts`                                                 | Specialized-model response validation, cosine ranking and generated-audio transport tests; no paid call or scratch recordings required                                                                                     |
| `bun test ./tests/integration/openai-vision-synthetic.test.ts`                                                                                                                | Image request bounds, strict output parsing and typed stream/cancellation failures using in-memory bytes; no paid call or ignored PNG required                                                                             |
| `bun test ./tests/messenger/runtime-recent.test.ts ./tests/contracts/connector.test.ts`                                                                                       | Descending recent-page scope, requested count and int64 cursor validation through fake native transport; no linked source account                                                                                          |
| `bun test ./tests/messenger/recent-chats.test.ts`                                                                                                                             | Full deterministic account roster, bounded six-account/40-event projection, local-sequence preview, 60-row sample reachability, exact older-page cursors, partial failure and stale-result discard without native accounts |

## Existing iOS Simulator app

Reveal the existing Simulator with `open -a Simulator`, then open **telephone.computer**. The app identifier is `computer.telephone.messenger`; the current validated native build uses iOS 26.5. Do not erase the Simulator to reveal its window.

| Surface          | What can be inspected                                                                                                                                         | Boundary                                                                                                                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup          | Chats empty state, local filter drawer and a Connections entry                                                                                                | Native initialization/local schema proof; no linked-account evidence                                                                                                                                                                                       |
| WhatsApp         | “Link WhatsApp with a phone code,” phone-number prompt and cancellation                                                                                       | Code issuance and actual linking still need an authorized source account                                                                                                                                                                                   |
| App account      | Sign-in/create/reset forms when a control origin was configured into the build                                                                                | Sign-in needs a reachable matching control server; real verification mail needs SMTP setup                                                                                                                                                                 |
| Paid-group setup | A signed-in, operator-entitled account can create a group and edit selection                                                                                  | Pilot entitlement is server-granted. Group creation is distinct from owner DB readiness; no client grant or live payment                                                                                                                                   |
| Local filters    | Create/select device-local filters; Pilot persisted through termination, relaunch and app reinstall                                                           | A later ten-filter QA check kept Create/Close visible and selected the last row through accessibility. Delete, touch scrolling, large text, actual chat inclusion, combined inventory and Select All remain unproved.                                      |
| Recent chats     | Owner-local bounded recent-event sample across linked accounts, with local filters, exact chat/page handoff and an explicit one-page-per-account older action | Empty-source view, refresh and Connections navigation passed on iOS 26.5; fake-reader older-page tests pass, while populated chats, native older paging, source history, actual filter membership, real sending and inline AI delivery are not established |
| Paid chat views  | Signed-in group picker and assigned owner-local sampled chats, with bounded group/assignment pages and explicit provisioning status                           | Controlled iOS paging/denial/signout checks pass. Real-session transitions, populated native intersections and conversation open-time revalidation remain unproved. Provisioning is AI-not-ready.                                                          |

The 2026-09-30 navigation build used `xcodebuild` Release for the generic iOS Simulator, then installed and launched `computer.telephone.messenger` on the booted iPhone 17 Pro/iOS 26.5. The saved filter-drawer screenshot is `/private/tmp/telephone-ios-ui-filters.png`; it contains no source-account content. The existing signed build previously passed disposable local account sign-in, SecureStore relaunch, group creation and explicit/all selection. Those are recorded past Simulator checks, not a claim that their temporary server is still running. The bounded recent-chat navigation now exists; populated conversations and WhatsApp-like source-backed interaction remain unproved.

The subsequent recent-event API build regenerated the combined Apple framework and confirmed its exported method. The latest recent-chat UI built and launched again on that Simulator. The app has no linked accounts; All Chats and Pilot/QA filters survived reinstall. The native store/encoder tests prove bounded descending pages and continuation; the launch proves the new framework loads, not a populated native read. The Chats screen now shows six-account windows, a 40-event/account sample, 60-row sampled-chat pages and explicit coverage. The selected conversation receives its exact validated recent page and can request one older account page at a time. These populated paths have no native-account proof yet.

Connections now shows “Messenger linking temporarily unavailable” in place of the known aborting Messenger Lite start action. WhatsApp and Instagram link actions remain visible; already linked Messenger accounts would still appear in native inventory. The pinned Messenger start is still unsafe if called directly and needs a reviewed source fix plus Simulator start/cancel proof before re-enabling. The installed app was returned to Chats after the check.

The Filters control now carries one guarded Expo 57 native glass background with a solid fallback. Exact dependency pin, frozen install, CocoaPods autolinking, signed iOS 26.5 Release build and default-setting tap/expanded accessibility behavior passed. The white-background screenshot makes any glass difference subtle, so visual Liquid Glass acceptance is still open. No Reduce Transparency, large-text or VoiceOver preference was changed during this run; those setting tests require separate action-time UI approval. Android runtime remains deferred under the owner's iOS-only validation direction.

The later older-index Release build installed and launched on the same iOS 26.5 Simulator. With no linked accounts, accessibility shows “No account pages loaded,” zero older pages and no older-page action; Refresh returned to the same empty state. Filters opened and closed with the retained Pilot/QA rows. The fake-reader test proves one explicit older page per eligible account, exact cursors, partial failure and stale-result discard; native older-page behavior still needs a linked account. A separate drawer inspection on the prior build showed tool-assisted scrolling to the last QA row and selection, but did not establish a physical swipe gesture.

Ten empty QA filters remain in the Simulator pending permission to delete just those test records. Some names were shortened during rapid automation input; the run did not establish whether input delivery or app state caused that. [The UI acceptance note](../research/2026-09-30T07-44-20.local-filter-ui-acceptance.md) records the exact retained state and unfinished checks. All Chats and Pilot are preserved.

## Starting the control backend

The production entrypoint is `packages/control/src/index.ts`. Configure the control and SMTP fields listed in the ignored `.env`, using [.env.example](../../.env.example) as the field reference. For a local control database, `CONTROL_DATABASE_URL` must be an absolute `file:///...` URL and `CONTROL_DATABASE_AUTH_TOKEN` must be absent or empty. A remote database requires its database auth token, which is distinct from the Turso management token. `AUTH_BASE_URL` must match the backend origin; local HTTP is accepted only for `localhost` or `127.0.0.1`. Supply a random `AUTH_SECRET` of at least 32 characters and the selected `PORT`.

After the configuration is ready, run from the repository root:

```sh
bun packages/control/src/index.ts
```

Startup applies the existing control migrations and exposes `GET /health`; it does not send email merely by starting. Account registration/reset uses the configured authorized SMTP account. No ready-to-use SMTP account or continuously running test backend is supplied by this handoff. Do not replace verification with a client-side grant or an invented auth bypass.

The app's `EXPO_PUBLIC_CONTROL_URL` is embedded at build time. Starting a server on a different port does not retarget an already installed Release app; rebuild with the matching public origin when needed. Current operator CLIs for pilot grants and tenant provisioning require a remote `libsql:` control database, even though the server and automated tests support local control storage. Local group-service tests remain the repeatable no-cloud proof; creating a paid group is not proof that a hosted tenant is provisioned or AI processing is ready.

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

## Replyability classifier probe

The private adapter in `packages/suggest/src/openai-replyability.ts` accepts a caller-admitted target and bounded same-chat preceding text. It returns a validated boolean and usage; it does not invent source identity, admit raw source events or persist the replyable flag. Missing context and provider failure remain unavailable outcomes, not negative classifications. Existing recorder tests separately cover the permanent positive flag; there is no live classifier-to-recorder coordinator yet.

After reserving the next call in the same allowance:

```sh
bun tests/integration/openai-replyability-synthetic.ts en
```

The selectors are `en`, `zh`, `ms`, `injection`, `en_negative`, `zh_negative`, and `ms_negative`. Four calls returned `replyable: true` for the fixed questions, taking 2.02–2.76 seconds. The three short acknowledgment cases returned `false`, taking 1.84–3.54 seconds. The combined classifier token-rate estimate is US$0.0004304. The mode-0600 artifacts contain only fixture labels and booleans. Seven fixed cases are a sanity check; they do not establish labeled precision/recall or broad prompt-injection resistance.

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

## Vision preprocessing probe

The operator probe is limited to the hash-pinned synthetic cafe-notice PNG; it accepts no arbitrary path, URL or real attachment. The fixed image and ground truth are described in [the vision research note](../research/2026-09-30T07-33-11.openai-vision-preprocessing-probe.md). After recording a separate reservation:

```sh
bun tests/integration/openai-vision-synthetic.ts cafe_notice
```

The successful Luna call returned 641 input/68 output tokens in 2,298 ms. Its four nonblank output lines exactly matched the printed English/Chinese/Malay notice, with blank lines inserted. The usage-rate estimate is US$0.0000981; exact billed image cost remains unverified. The earlier network-restricted attempt returned a transport error without usage and retains its US$0.10 reservation. Neither attempt is silently discarded from the spend record.

An independent fake-stream check subsequently found a cancellation/read-error path that rejected instead of returning the typed transport failure. The corrected runner passed 8 tests/39 assertions, and the exact independent reproduction now returns `transport_error`. No further paid call was needed for that fix. The clean notice proves one OCR request shape, not scene descriptions, scans, video, real attachment provenance or a production preprocessor.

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

## Qualified original-time native checkpoint

[Plan 009](009-whatsapp-original-message-time.md) is implemented: nullable original time on ordinary qualified WhatsApp events, strict replay/enrichment, nanosecond fractions preserved, old rows unknown and unsupported events omitted. The real offline callback fixture, store migration/reopen/conflict tests, projection byte/cursor tests and strict contract pass locally. A separate ignored test entry exercised the actual contract on Hermes; the normal Release app was restored and its three native DBs verified as local schema 6 through metadata only. Enriching an old row does not re-emit its sequence; live enrichment delivery, native/server precision normalization and authentic source chronology remain explicit later gates. Tenant calendar schema 6 is a separate owner-DB schema and is not adopted by the mobile app in this increment.

## Private extraction transaction composition

[Plan 012](012-memory-extraction-kernel-composition.md) passes three disposable local DB cases with fake Responses transport: persisted date/range roots are updated/cancelled under the existing memory transaction, replay retains the original receipt with no second extraction, explicit null produces no commit input or receipt, and a real conditional source deletion before commit yields `stale_source` without partial derived writes. Run `bun test ./tests/integration/memory-extraction-kernel.test.ts` (3 tests/61 assertions). This is private kernel composition; no authenticated source admission, real model extraction, source ACK/checkpoint, scratch reset or live job completion is proved.

## Synthetic calendar extraction operator

[Plan 013](013-synthetic-memory-extraction-probe.md) has an implemented, locally verified operator at `tests/integration/openai-memory-extraction-synthetic.ts`. Safe tests: `bun test ./tests/integration/openai-memory-extraction-synthetic.test.ts` (8 tests/238 assertions). The paid entrypoint is outside the canonical test command; it permits exactly one fixed selector, verifies reviewed full request hashes/16-KiB limit and delegates once to the unchanged adapter. Execution requires an individual US$0.10 reservation by the sole paid-call owner and result/usage/manual review before another selector. The initial en_date call passed protocol/structural/manual review; zh_range returned invalid_candidate with known usage. After senior/planning continuation review, the initial ms_range call returned invalid_candidate/candidate_shape with known usage921/219tokens and estimated costUS$0.000224625. That v1 sweep stopped again for review with six selectors unrun; the later reviewed v2 results are recorded below. Neither discarded rejection has an exact field-level cause. The rejected value was not retained, so its exact cause is unproved. See plan013 for usage, evidence and stop conditions. Build/mobile/native evidence is reused from the preceding application checkpoints for this test/operator-only change.

The reviewed prospective diagnostics now expose only the existing finite validator reason on invalid_candidate results/summaries. The complete adapter/operator suites pass 20 tests/412 assertions; all nine request hashes remain unchanged. This does not diagnose the earlier discarded zh_range output or authorize another paid call. The in-progress plan014 branch currently has one strict local two-handle contention failure; consult its plan/ledger before claiming the combined root suite passes.

## Private no-candidate receipts

[Plan014](014-no-candidate-receipts.md) now supplies migration007, schema-seven readiness, the private prepareNoMemoryCommit assembler and TenantWriter.commitNoMemory. Focused assembler/composition: 8 tests/102 assertions. New storage suite: 13 pass/1 fail; the failing strict identical two-handle race is an independently reproduced pinned local libSQL failed-BEGIN/COMMIT issue. Combined root command: 294 pass/1 fail, 2478 assertions across 50 files. Lint, root/mobile types, six lint tests/192 assertions, format/diff and builds pass. Acceptance is open. The initially recommended [reconnect proposal](015-local-libsql-transaction-recovery.md) was withdrawn after a concurrent-operation control failed; a tested newer client release also fails the original sequence. The owner withheld replacement approval and required a causal audit first. [The audit](../research/2026-10-01T00-45-41.libsql-failed-begin-causal-audit.md) isolates failed prepared-BEGIN cleanup through public-client/native controls and pinned source. The [replacement request](016-local-native-libsql-dialect.md) is withdrawn; no supported repair is established or implemented. Existing memory digests are preserved; explicit null becomes terminal only through the new assembler/writer. No source ACK, checkpoint, attempt ledger, hosted migration or live executor is proved.

## Native event page integrity

[Plan017](017-native-event-page-integrity.md) preserves nonzero edit revision IDs through the existing Go projection and validates forward pages against canonical signed-int64 cursors, requested count, ascending order, exact continuation and variant-specific scope. Focused reader/contract checks pass24tests/193assertions; the reader file alone passes13/101. Full offline Go packages pass. The combined canonical command now passes300tests and retains the same one strict libSQL race failure,2545assertions/50files. Required lint/root-mobile types/six lint tests/format/diff/build checks pass. Combined Apple framework and signed normal Release app rebuilt; install/launch and Chats→Connections→Chats passed on the existing iOS26.5Simulator, with Connections ready and zero loaded accounts. No populated native edit/page, authentic source chronology, durable source ACK or live source-to-ingest behavior is proved.

## Canonical timezone output v2

[Plan018](018-calendar-timezone-output-format.md) aligns provider/runtime timezone spelling with one shared lexical pattern and explicit canonical-offset instructions, preserving final Intl and evidence checks. The pre-dispatch signed-slash bypass is fixed and covered. Contract/operator15tests/792assertions and selected provider/contract6/558 pass; canonical304pass/1knownlibSQLfailure,3059assertions/50files, with required static/build checks passing. The expanded iOS26.5Hermes check passed10valid/12invalid, then the normal signed app was rebuilt/restored and verified ready without the harness. Plan013 contains separate reviewed v2 request hashes; all source/packet hashes and v1 outcomes remain historical. At that code checkpoint, only the six untouched initial selectors were cleared with individual reservations/review. Their completed results are recorded below; all nine initial selectors are now consumed.

## Completed initial synthetic v2 sweep

Root ran the six untouched Plan013 selectors serially after individual reservations and inspection: update_cancel, unzoned, relative_ambiguous, dst_fold, dst_gap and ack_null. All pass protocol/structural/manual review; the last returns explicit no_candidate with known usage. Latencies were2097–4494ms. The six estimates totalUS$0.001156, reconciled into the shared estimate at the top. Validated synthetic artifacts remain ignored/mode0600; tracked evidence contains manifests, usage and review outcomes. Three historical v1 cases remain closed (one pass/two validator rejections), with their unknown exact failure causes preserved. This is model evidence for the fixed six cases, not durable receipts or a live source-to-suggestion flow. No additional paid case is queued.

## Paid-group chat navigation

[Plan019](019-paid-group-chat-navigation.md) adds a paid-group picker and read-only assigned view to Chats using the existing authenticated GET routes. It verifies the cookie actor before each operation, keeps distinct selection/access counters, checks canonical chat refs, and retains bounded 200-row windows with refresh/continuation. Session loss or stale/denied access removes paid coverage; only explicit local selection returns to All Chats. Provisioning is visibly AI-not-ready.

Focused existing client/control/recent checks pass 15 tests/122 assertions; required static checks/builds pass. Canonical 306 pass/1 unchanged strict libSQL failure, 3065 assertions across 50 files. The controlled iOS 26.5 harness verified assignment overflow, six-page group traversal/refresh, disabled status rows, malformed/refreshed revisions, actor change and signout. Its final signed build was replaced with the normal `messenger/index.ts` app; Chats, group drawer and Connections navigation passed with zero linked accounts and existing filters preserved. The installed app is left on Chats. Populated native joins, paid conversation open-time checks, real sessions, source send/upload and AI delivery remain unproved or later work. No paid/provider/cloud call occurred.

A subsequent normal-app build pointed only to a disposable local actual Better Auth/control fixture. The app signed in, loaded the real provisioning group and empty assignment window, then rejected it after all synthetic user sessions were revoked through Better Auth. Refresh/picker showed unavailable/expired state; All Chats required explicit local selection. This closes local session-backed read/revocation proof, not background subscription or populated conversation checks. The fixture was stopped, its DB removed, and the no-fixture normal app rebuilt/restored and verified on Chats (PID30404). Source, provider and cloud were unused.


## Observed WhatsApp account-local removal

[Plan020](020-observed-whatsapp-account-removal.md) adds a durable local parent removal and body-free forward/recent deletion observation for the trusted pinned delete-for-me producer. Offline queue/storage/mobile tests prove mapped-part consistency, atomic logical body/reference scrub, shared cursors, replay suppression, rollback and migration7. The public queue itself accepts a fully consistent foreign-login fixture: these checks do not authenticate the calling login, and no generic event injection is exposed. Unknown target and failed first persistence can lose Bridge mapping; a valid earlier part commit survives a later failure. Do not treat this as durable source ACK or a current-source oracle.

Full offline Go passes; focused TypeScript27/209 and required static/build checks pass. Canonical309pass/1unchanged libSQLrace,3081assertions/50files. The normal signed iOS26.5 app with the rebuilt Apple framework is installed and verified on Chats/Connections with zero accounts, PID38433, left on Chats. Linked-account deletion, physical/cache erasure, stale loaded snapshots and server invalidation remain unproved. No source/provider/cloud operation was used.


## Replyability admission

[Plan021](021-replyability-write-admission.md) requires trusted `{tenantId,workerFence}` separately from the model classification when calling the private recordReplyability writer. The database tenant and current worker fence are checked in the same transaction before source/latch writes. Missing/incorrect admission is denied without changing classification state; validated scalar snapshots survive caller mutation across awaits. Focused replyability/source-change8/79 and required static checks/builds pass. Canonical310pass/1unchanged strictlibSQLfailure,3102assertions/50files. No production executor or new public route exists; reservation authentication, live source admission, accounting, WSS, terminal ACK and reset remain gates. No paid/cloud/source test was used.


## Refresh an open local conversation

[Plan022](022-open-conversation-refresh.md) exposes Refresh sample and return to chats, including while an older page is pending. It closes the old snapshot and uses the existing native sample and paid-access reads before reopening. Controlled iOS26.5 UI/wrapper evidence passed for deletion replacing body, a late held older response, failed newest read/retry, and paid access_changed with no stale conversation or silent All Chats fallback. This is explicit bounded refresh; automatic source notifications, total JS erasure and source-complete freshness remain gates. Affected33/188 and required checks/builds pass; canonical310pass/1same strictlibSQLfailure,3102assertions/50files. Normal no-harness app restored asPID42859, verifiedChats/Connections and leftChats with0accounts. No source/provider/cloud operation was used.


## Lossless provisional source staging

[Plan023](023-source-observation-staging.md) corrects the existing scratch path to shared strict v2 observations and binding connection generation. Messages, edits and explicit deletion scopes retain event/sequence/source identity and nullable exact UTC native timestamps. Account windows permit gaps but do not acknowledge other chats. Message day basis is qualified_original or provisional_source_timestamp; edits/deletions remain unresolved, never partitioned by observedAt. All manifests await normalization. Historical scratch version0 with any admitted/payload/manifest content is rejected unchanged; the factory cannot reset it. Only fresh/empty version0 upgrades to3, preserving reservation/leases; occupied current3 reopens exactly.

Focused38tests/277assertions, six lint tests/192 and required static/build/format/diff checks pass. Canonical330pass/1unchanged strict libSQL failure,3217assertions/51files. Actual Hermes schema proof passed3valid/20invalid in the existing iOS26.5 Simulator. Normal app restoredPID48213, zero-account Chats/Connections/back verified, leftChats. No source/provider/cloud calls. Run `bun test ./tests/contracts/ingest.test.ts ./tests/ingest/admission.test.ts ./tests/ingest/chat-leases.test.ts ./tests/ingest/scratch.test.ts` for local evidence. Received/duplicate never advances account cursor; authenticated producer/normalization, durable per-batch dispositions, deleted/superseded retry handling, source send, suggestion API/executor and Fly resource replacement remain gates.


## Native send route characterization

The source sender remains unavailable. [Plan024](024-native-send-route-proof.md) completed its selected finite offline matrix. [The research](../research/2026-10-01T06-55-51.native-public-send-queue-proof.md) records literal/reply preservation in a candidate configuration and a5s buffer0 reentry stall, explicitly correcting the earlier indefinite-deadlock wording. Admission/status tests pass normally/race, one available-slot capacity64 echo passes, four buffered Plan020 cases pass, and three isolated saturation/stop/deletion scenarios pass. These show Queued before persistence, SUCCESS with missing mapping, cancellation-insensitive full enqueue and a still-running handler after stop. Finite buffer capacity does not bound all outstanding handlers; no native Send/lifetime implementation is approved. App prefix/buffer/TS policy adoption remains unapproved; the reserved application prefix requires an owner exception. No live send/source callback is proved, and queued never means persistent mapping/tombstone/ACK. Normal iOS app and canonical330pass/1strictlibSQLgate remain unchanged.

## Source-change input consistency

[Plan025](025-source-change-owned-input.md) owns queued and direct source-change decisions before async work. Three causal pre-fix regressions reproduced original-operation denial and a stale fence mutated into acceptance. Post-fix affected26tests/276assertions, six lint tests/192, lint/root-mobiletypes/format/diff/builds and built local listener smoke1/5 pass. Canonical334pass/1unchanged strictlibSQLfailure,3243assertions/51files. Run `bun test ./tests/storage/source-change.test.ts ./tests/suggest/source-invalidation.test.ts ./tests/suggest/replyable.test.ts ./tests/integration/memory-extraction-kernel.test.ts ./tests/integration/suggestion-kernel.test.ts`. Barrier/tenant receipt remain the same original operation; receiptless recovery stays pending. No native/API/dependency change or provider/source/cloud call; normal installed iOS app and allowance unchanged. The next observation-to-terminal milestone still needs an actual authenticated producer and complete account-window obligations; a per-chat provisional staging receipt cannot advance the account cursor.
