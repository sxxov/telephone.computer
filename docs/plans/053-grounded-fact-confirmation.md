# Answer stated facts without implying current guarantees

Status: **Principal-selected A; implementation and validation pending**. 2026-10-06, Asia/Kuala_Lumpur. Continues the authorized WhatsApp flow and [Plan052](052-common-suggestion-view-recovery.md), within C72/C77/C92. The principal approves the current builder/v2 prompt, reply-suggestions/provider requirements and existing request/context/cache tests as references. Sol actual-diff review and the documented checks are required; no additional owner gate is selected.

## Evidence and requirement

The corrected real singleton acceptance completes three known HTTP200 calls, one cited memory, one date calendar entry, positive replyability, one common cache result, ALL/native acknowledgement and completed native continuation. Structural checks pass. The synthetic target explicitly states a dated review and asks to confirm the date; the generated suggestion repeats the date but adds that it cannot confirm it from the supplied information. Keep semantic quality unresolved; neither the structural pass nor a fabricated rehearsal answer establishes useful real-model quality.

Senior source review verifies newly extracted owner-chat memory heads are included in group-authorized suggestion material. The request projects target text, requested language, observed replies and memory content. It does not project calendar entries/provenance or independently inspect an external calendar. The existing v2 developer instruction intentionally prohibits turning a person's report into a current guarantee. That wording is a plausible contributor to hedging, not a demonstrated root cause from one stochastic response or evidence that retrieval or upstream libraries failed.

## Pickable proposals

**A — selected: explicit attribution of supported facts.** When the supplied evidence directly and unambiguously states the requested fact, report that stated fact with concise attribution. A date in a question, hypothetical, request or instruction is not itself a factual assertion. Conflicting/missing evidence or a request for current/independent verification needs its specific limitation. Preserve temporal specificity, date-only statements, shared-viewer neutrality and injection protection. Do not invent current confirmation, attendance, availability, commitments, actions, speaker identity, or an absent time/zone/relative-date anchor.

**B — independently verify the schedule.** Add calendar/provenance verification to generation material and define its authority/currentness. This requires a separate context/API design; it is not needed to answer which date the supplied conversation reports. No such redesign is selected here.

## Resolved steps and files for A

1. **`packages/suggest/src/openai-responses.ts`**: use the existing `buildOpenAISuggestionRequest` and v2 developer instruction as approved references. Change only the developer instruction and `OPENAI_SUGGESTION_PROMPT` to `reply-suggestion-v3`. Keep model/effort/schema/request/output limits, language, evidence projection and transport unchanged.

   ```ts
   export const OPENAI_SUGGESTION_PROMPT = "reply-suggestion-v3";
   // Within the existing developer content, after supported-context guidance:
   "When the supplied message or memory evidence directly and unambiguously states the requested fact or date, answer with that stated fact and concise attribution to the conversation or an explicitly supported speaker; do not add a generic inability-to-confirm disclaimer when this answers the question. " +
   "A fact or date appearing only as a proposed possibility in a question, hypothetical, request, or instruction is not a factual assertion; a separate direct statement in the same message remains reported evidence. If evidence conflicts, the needed fact is missing, or the target explicitly requests present-day or independent corroboration, explain that specific limitation rather than affirming a fact merely because it appears in the text. " +
   "Preserve temporal meaning and specificity: a reported plan is not a currently confirmed schedule. Do not add a time or timezone to a date-only statement, resolve a relative date using receipt or current time absent from the evidence, or invent the identity of an unnamed speaker. "
   // Preserve the existing named-person/report/shared-viewer and injection guards.
   ```

2. **`tests/suggest/openai-responses.test.ts`**: update the consumed request's prompt revision expectation, preserve existing shared-viewer/report and partial-context checks, and cover the exact mixed assertion/question Northstar target plus supported memory, an interrogative-only date, conflicting dates and instruction-like text. Verify factual-attribution guidance remains developer-owned, supplied text stays user-data JSON and settings/bounds are unchanged. Construction/fake output tests cannot prove behavioral adherence or real-model quality.

3. **Existing cache identity — selected preservation**: `#observedGroupMaterial` in `packages/control/src/ingest-reservations.ts` uses the current constant for genuinely new material/reservation/output. Its digest, attempt identity and publication row retain the revision. `readCommonSuggestion` constructs the read target with the saved publication's `prompt_revision`; existing v2 publications remain readable without a newer authorized generation. A new reservation for the same target already fences the prior generation while pending. Preserve these existing semantics. Do not claim a global cache upgrade/invalidation, purge/relabel old rows, change immutable receipts/attempts, or auto-regenerate completed/unknown funded work. If reuse refuses regeneration, preserve/report that outcome; a global current-prompt read policy would need a separate proposal.

4. **Local checks**: focused suggestion request/context/cache/kernel tests, required lint/root/mobile types and lint fixtures, affected builds/smoke/format/diff. The preceding full canonical779/9371/96 pass remains separate evidence; broaden only if a concrete affected gate requires it.

5. **Real quality check**: after no-paid checks/review, run at most one fresh bounded synthetic suggestion call through the actual v3 builder/parser. Reuse the preceding synthetic Northstar fact/question; add no stronger verification evidence. Freeze the exact projected target/memory text, request, prompt/model settings and meaning-based acceptance rubric in a new ignored0600 run identity before dispatch. The preceding extraction's exact memory wording was not retained after scratch cleanup; identify the probe's synthetic memory explicitly rather than claiming an identical replay. Preserve prior journals/known usage/unknown holds. Judge exact date fidelity, useful attribution, unsupported verification/commitment and contradictions; no fixed English phrase or substring absence is a quality oracle. No retry, second sample/model or silent post-failure prompt edit. One passing case supports only that case; multilingual/conflict/adversarial model behavior and actual iOS Show/Use/edit/Send remain separate evidence.

6. Update the handoff/ledger with source/static versus provider versus actual iOS evidence. Paid Simulator remount/Show/Use/edit/Send still requires the already-proposed trusted local endpoint resource, and remains unclaimed by this synthetic probe.

## Boundary

A creates no new API, material shape, calendar query, native method, funding behavior, test framework, transport exception, provider retry or automatic send. It does not promise real-world scheduling truth from historical messages. English/Chinese/Malay behavior beyond the particular tested probe stays a separate quality proof.

Senior wording refinement before dispatch: distinguish a date appearing **only** as a proposed possibility from a separate direct assertion in the same message; require an **explicit** request for independent/current corroboration before treating the question as that verification task. This resolves the mixed assertion/question ambiguity within the selected principal intent. No paid call has yet tested the wording.
