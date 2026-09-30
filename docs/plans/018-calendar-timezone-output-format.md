# Calendar timezone output format

Reviewed 2026-10-01, Asia/Kuala_Lumpur. Senior and planning sibling agree on the mismatch and narrow correction below, before application edits. Follow C72/C77, C86/C87 and the provider policy.

## Finding and decision

The provider schema accepts any nonempty timezone string up to100characters, while the shared runtime contract accepts `UTC`, bare known offsets such as `+08:00`, and recognized slash-form IANA names. The source notation `UTC+08:00` is legitimate evidence but is an invalid output spelling. Existing instructions do not state that representation difference. Synthetic checks prove the mismatch independently of any provider call.

The discarded `zh_range` and `ms_range` responses cannot establish which field failed. This correction makes the output format consistent; it does not diagnose those responses or weaken grounding, calendar validation or evidence authority.

Use one shared lexical pattern, preserve final `Intl` validation for IANA names and explicitly instruct the canonical output spelling. Keep UTC source buckets distinct from mentioned timezones, and never infer a missing timezone.

## Resolved files and steps

1. In `packages/contracts/src/memory.ts`, export `CALENDAR_TIME_ZONE_PATTERN` and compile it once in the existing module. Replace the existing offset checks in `isCalendarTimeZone` with this lexical guard, then return true only for values without a slash (`UTC` or bare signed offsets); every slash name must reach the existing `Intl.DateTimeFormat` check/RangeError handling, even when it begins with a sign. The reviewed pattern, expressed as a raw string, is:

   ```ts
   export const CALENDAR_TIME_ZONE_PATTERN = String.raw`^(?:UTC|\+(?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00)|-(?:(?:0[1-9]|1[0-3]):[0-5][0-9]|00:(?:0[1-9]|[1-5][0-9])|14:00)|[A-Za-z0-9._+-]+(?:/[A-Za-z0-9._+-]+)+)$`;
   const calendarTimeZonePattern = new RegExp(CALENDAR_TIME_ZONE_PATTERN);
   ```

   Preserve `+00:00`, `-00:01`, both exact14-hour offsets and all recognized IANA names/aliases. Reject `-00:00`, larger offsets, UTC-prefixed output offsets and nonexistent IANA names. The senior's local audit checked all445names supported by the current Bun runtime and representative aliases. The pattern is lexical; it cannot prove that a slash name exists or a source supports it.

2. In `packages/memory/src/openai-extraction.ts`, import that same pattern and add it to the existing timed-entry `timeZone` JSON Schema. Clarify the general output instruction: `timeZone` must be `UTC`, a bare signed `+HH:MM`/`-HH:MM` offset, or a supported slash-form IANA name; source `UTC+08:00` evidence uses output `+08:00`, without inventing zone support. Bump the prompt identifier to `memory-extraction-v2` and response format name to `memory_extraction_v2`. Preserve all transport limits, model, semantic validators, known/unknown usage, candidate-or-null shape and storage receipt digests. Add no normalization/coercion fallback.

3. Extend `tests/contracts/memory.test.ts` and `tests/memory/openai-extraction.test.ts` with accepted/rejected timezone spellings, boundary offsets, supported IANA names and aliases, nonexistent lexical matches, and exact shared provider-pattern/version assertions. Use synthetic values/fake transports only. Update the three current-provider persisted/projection version expectations in `tests/integration/memory-extraction-kernel.test.ts` to v2; retain explicit independent v1 legacy/manual receipt fixtures. Do not turn intentional final-validator duties (Gregorian validity, UTF-8/whole-candidate budgets, uniqueness, ordered endpoints or evidence membership) into permissive behavior.

4. In `tests/integration/openai-memory-extraction-synthetic.ts`, pin the new actual request hashes after reproducing the unchanged source/packet hashes and byte ceiling. Keep all nine selectors in safe tests; only the six untouched selectors remain eligible for future initial provider dispatch. The three historical v1 runs stay tied to their original manifests and remain closed to retries. Record a separate v2 manifest in plan013; do not overwrite historical pricing/outcomes or label a new request as v1.

5. Run focused tests, required lint/types, canonical local suite, format/diff and builds, reporting the existing strict libSQL race separately. Validate the shared timezone contract with an ignored synthetic Hermes entry on the iOS26.5Simulator, then restore the normal app. No native dependency/script change, source account, cloud operation or paid call is needed for this correction.

6. Obtain senior/planning review of the actual new v2 manifests and evidence before any provider continuation. Reserve/account for any later approved call individually within the same shared allowance. A new failure stops the sweep for review again.

## Gates

- Planning consensus precedes application edits; a model/schema change is not silently repinned.
- Lexical provider schema and runtime timezone acceptance are aligned; runtime IANA/grounding checks stay authoritative.
- General datetime/language quality, exact cause of prior discarded failures, durable attempt accounting and live source-to-suggestion delivery remain open.
- Shared known-use estimate isUS$0.002464385 across25usage-knowncalls, plus the separate unknown visionUS$0.10hold. This plan spends nothing by itself.

Pre-dispatch review caught and independently reproduced a prefix-branch bug: signed slash strings `+Bogus/Zone` and `-Bogus/Zone` matched the lexical IANA shape and bypassed Intl. The within-scope correction returns early only for non-slash matches. Signed bogus names now join contract, fake-adapter and Hermes negatives. This changes no prompt/schema/request hash or historical finding; provider continuation stays closed until corrected evidence is reviewed.

## Corrected implementation checkpoint

The senior and principal independently confirmed the slash-branch correction. The actual shared contract passes the same canonical-offset/IANA controls and rejects signed bogus slash names without coercion. Contract/operator checks pass15tests/792assertions; six selected contract/provider cases pass558assertions, including fake invalid-candidate known usage. All nine actual v2 hashes/byte counts reproduce unchanged after the predicate correction, with source/packet hashes preserved.

Final canonical verification reports304pass/1fail,3059assertions across50files. The sole failure is the unchanged Plan014 libSQL contention race. Strict lint, root/mobile types, format/diff and contracts/backend builds pass; six lint tests/192assertions passed in the same checkpoint. The composition test now expects v2 for only the three current-provider persisted/projection values; explicit legacy/manual v1 fixtures and all storage writers/digests remain intact.

The expanded ignored Hermes harness built, installed and displayed PASS10valid/12invalid on iOS26.5, including both signed bogus names. The normal ad hoc signed Release app was then rebuilt, installed, launched and verified as Chats/Connections ready with the harness marker absent. Logs remain at `/private/tmp/telephone-plan018-ios-harness.log` and `/private/tmp/telephone-plan018-ios-normal.log`; synthetic entry remains ignored. This proves the selected contract cases on Hermes, not a real source account, model quality or live source-to-suggestion flow.

Principal review cleared the corrected code and actual v2 manifest. With normal restoration verified, the next permitted initial provider case is `update_cancel`, followed by the other five untouched cases only after individual reservation, structural/manual pass and known-usage reconciliation. Three v1 selectors remain closed. Stop again on failure/unknown usage/accounting uncertainty. No v2 provider call has occurred at this checkpoint.
