# Exact source time through tenant and cache barriers

Status: implemented and locally verified, 2026-10-02, Asia/Kuala_Lumpur. Principal selected strict A under C72/C77 after senior review on 2026-10-01. This is an independent [Plan026](026-authenticated-observation-terminal-flow.md) prerequisite; restricted [Plan027](027-first-whatsapp-link-lineage.md) is committed as `0db753f`.

## Finding and scope

The native Store, mobile page, upload contract and scratch staging retain UTC source instants with up to nine fractional digits. `normalizeConditionalSourceChange` currently projects `originalMessageAt` through JavaScript Date before writing the operation payload and source parent. Two different nanosecond instants within one millisecond therefore collapse to the same operation and source time. Control cache barriers also compare only that payload: an already settled barrier can return early without invoking the tenant writer.

Preserve an exact canonical instant alongside the existing millisecond projection in the actual tenant intent/head and control barrier. Compare it at every replay and settlement boundary. Keep Plan025's existing JSON payload bytes, observedAt parsing, memory/calendar date contracts, replyability sorting, source IDs, authorization, fence and transaction ordering unchanged. Exact time is not proof of source chronology or current-link authorization. No source/provider/cloud call is needed.

## Pickable policy

- **A — strict exact replay (recommended):** a receipt or barrier matches only when both payload and exact instant match, including NULL versus non-NULL. An old original-known receipt with NULL exact cannot be replayed by a new exact-bearing call; it returns the existing `operation_conflict`. Legacy unknown data stays unknown. No compatibility flag or guessed nanoseconds.
- **B — retain legacy millisecond-only replay:** infer duplicate compatibility for a subset of old NULL exact rows. This needs additional policy branches and still cannot establish the original nanoseconds. Senior recommends A for its honest and smaller boundary.

This intentionally narrows non-null `originalMessageAt` to the existing native UTC validator (Z, zero to nine fractional digits and real Gregorian dates). The former Date parser accepted offsets and loose strings. No production source-change producer currently depends on those spellings; any such input must be converted at a reviewed trusted producer, not silently declared exact. `observedAt` keeps its existing behavior. Principal selected A with the dependent provisioning manifest and head CHECK described below; no owner exception or repeat principal approval is required.

## Resolved files and implementation order

1. **Reuse the actual source validator.** Export the existing `NativeUtcInstant` constant from `packages/contracts/src/ingest.ts`. Do not change its accepted values or the fixed three-digit `CanonicalUtcInstant` in memory/calendar contracts. No new schema registry or parsing helper.

2. **Forward metadata migrations.** Add `packages/storage/migrations/tenant/008-source-time-precision.ts` and `packages/storage/migrations/control/009-source-time-precision.ts`. Register them in `packages/storage/src/migrate.ts`; preserve all previous migrations. Add nullable TEXT `original_message_at_exact` to tenant `source_parent_heads`, tenant `source_change_intents`, and control `source_cache_barriers`. The exact canonical format has 30 characters, including nine fractional digits and Z; a non-NULL shape CHECK must preserve that fixed format. Existing rows remain NULL, with no backfill from millisecond values. Down refuses any non-NULL exact data before dropping columns, so it cannot erase captured precision.

   The actual SQL CHECK uses this exact fixed pattern for all three columns, with NULL explicitly permitted:

   ```sql
   original_message_at_exact IS NULL OR (
     length(original_message_at_exact) = 30
     AND original_message_at_exact GLOB
       '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]Z'
   )
   ```

   For `source_parent_heads`, the same CHECK additionally requires `original_message_at IS NOT NULL` and `original_message_at = substr(original_message_at_exact, 1, 23) || 'Z'` whenever exact is non-NULL. Direct SQL fixtures cannot create an exact-only or contradictory head. Full calendar validity is enforced by the reused runtime schema.

   Extend the corresponding typed rows in `packages/storage/src/tenant.ts` and `packages/storage/src/control.ts` with explicit `string | null`. Production insert callers supply the field; synthetic fixtures that intentionally represent legacy unknown values use NULL. Do not cast away missing fields or manufacture exact values for older fixtures.

   Update `packages/control/src/tenants.ts::TENANT_SCHEMA_VERSION` to 8 and the exact eight-entry migration manifest in `confirmTenantReady`. A newly migrated tenant must pass the existing readiness check, while a seven-migration database stays rejected. Do not weaken this to an at-least check, update an old ready tenant's metadata as though it migrated, or initiate hosted provisioning. Extend the actual `tests/control/provisioning-runner.test.ts` cases to prove eight activates and seven is refused.

3. **Normalize once before awaits.** In `packages/storage/src/source-change.ts`, preserve Plan025's owned input and decision snapshot. For an upsert's non-null original time, assert the native UTC value and pad its fractional digits to nine. Derive the existing millisecond projection from that validated value. Other changes use NULL exact.

   ```ts
   const instant = NativeUtcInstant.assert(owned.originalMessageAt);
   const originalMessageAtExact =
     `${instant.slice(0, 19)}.${instant.slice(20, -1).padEnd(9, "0")}Z`;
   const originalMessageAt = new Date(instant).toISOString();
   ```

   Return `originalMessageAtExact` in the existing private normalization result. Keep the JSON payload's original-time entry as the existing `.sssZ` projection. `.1Z` and `.100000000Z` canonicalize to the same exact instant; `.123456789Z` and `.123456780Z` stay different.

4. **Tenant replay and parent CAS.** Extend `PriorChange` and `readPrior` to read exact time. Both the fast prior read and in-transaction prior read require payload equality **and** strict exact equality. New intents write the normalized exact value. The existing parent read adds exact time; existing millisecond disagreement still returns `source_time_conflict`, and two known differing exact instants also return that result. A NULL incoming original does not erase a previously known parent time.

   ```ts
   previous.operation_payload === payload &&
     previous.original_message_at_exact === originalMessageAtExact
   ```

   On a newly trusted CAS upsert, a legacy parent's exact NULL may bind to supplied exact evidence only when its existing millisecond projection agrees. This is a new accepted observation, not migration backfill or retroactive qualification of prior native rows. New parents receive projection and exact together; updates retain existing known values. Replyability and memory-day comparisons keep the millisecond projection. No chronology algorithm, source claim, live admission or new result variant is introduced.

5. **Control replay and settlement.** In `packages/suggest/src/source-invalidation.ts`, the actual preparation transaction selects, compares and inserts exact time alongside payload. A prior prepared or settled barrier with a different exact instant returns `operation_conflict`; `applyFencedSourceChange` can no longer silently treat different nanoseconds as an already settled operation. Settlement selects exact from both tenant intent and control barrier and requires strict equality before its pending-to-settled update. A mismatch leaves the barrier pending, preserving denial rather than publishing stale cache state.

   ```ts
   barrier.operation_payload !== receipt.operation_payload ||
     barrier.original_message_at_exact !== receipt.original_message_at_exact
   ```

   Keep the existing owner/database checks, pending-chat exclusivity, access revision/cache invalidation, bounded busy retries, absent-receipt denial and caller snapshots. The final projection remains metadata-only; no raw chats enter control storage.

6. **Causal tests before application changes.** Extend existing `tests/storage/source-change.test.ts` and `tests/suggest/source-invalidation.test.ts`, already present in the canonical script. Show that current code incorrectly accepts same-operation different nanoseconds and an already-settled barrier replay before fixing it. Use existing actual file-backed fixtures and writer/barrier callers; no test-only production accessor.

   Add tests for exact insert/read, both tenant duplicate branches, same/different operation within one millisecond, canonical equivalent fraction spellings, invalid UTC/date input, NULL/known legacy replay denial, and unchanged JSON payload/projection. Denials preserve generations, source refs/intents, invalidations and replyability. A later NULL upsert/delete preserves both known parent fields while its own exact intent remains NULL. Through `applyFencedSourceChange`, test prepared and settled replay conflicts plus cross-database settlement exact mismatch (including already settled), pending preservation, receipt-missing behavior and input ownership during awaits. Preserve `legacy_operation` for a tenant receipt without a control barrier; NULL/NULL settlement never proves a precise original time.

   Add `tests/storage/source-time-precision-migration.test.ts` for forward preservation/repeat and refused down using actual prior migration manifests and populated NULL-exact legacy rows. Down checks every affected table before the first drop and refusal preserves data, columns and Kysely bookkeeping. Add it to the explicit root test list in `package.json`. Update only necessary existing typed test fixtures, with explicit NULL where they describe legacy unknown source time.

7. **Verification and record.** Run required strict lint, root/mobile types, six lint tests, format/diff, contracts/backend builds, affected tests, canonical suite and built backend loopback smoke. Keep the strict libSQL failure intact. Native code and UI are unchanged; reuse the current iOS schema 8 startup/cancel evidence and prior Hermes validation because the existing validator's behavior is unchanged. No new native rebuild is necessary solely for its export. Update plans 006/007 and the ledger; preserve provider allowance and Fly/Android/physical-device gates.

## Causal baseline

Before application changes, the actual tenant writer regressions produce eight passes and two expected failures: same-operation different nanoseconds returns duplicate; different-operation same-parent nanoseconds returns committed. The actual barrier regressions produce eleven passes and two expected failures: prepared replay returns prepared; settled `applyFencedSourceChange` replay returns settled. Logs are `/private/tmp/telephone-plan028-tenant-baseline.log` and `/private/tmp/telephone-plan028-barrier-baseline.log`. These demonstrate application precision loss, not a new upstream-libSQL diagnosis.

## Boundaries retained

This does not implement immutable observation windows, current-link authorization, canonical source-revision claims, source chronology, cross-owner target identity, provider funding/work/terminal receipts, WSS admission or real destructive reset. Source-change CAS still requires a trusted caller to prove chronology before admission. Historic memory/calendar source-day projections remain millisecond values. Exact source instants are metadata for future identity and freshness proof, not a new memory fact-effective date.


## Execution and evidence

Implemented the reviewed strict policy in the actual tenant writer, control preparation and settlement paths. The existing validator is exported without behavior changes; lexical padding retains nine fractional digits while the old payload bytes and millisecond projection remain intact. Tenant migration 008 and control migration 009 leave legacy precision NULL. The head CHECK requires a matching known millisecond projection. Down checks all affected tables before dropping any column and refuses captured precision. New provisioning requires the exact eight-entry tenant manifest; the test actually downgrades the physical schema to seven, proves refusal, then upgrades normally and proves activation.

The four causal pre-fix precision failures now pass. Tenant tests isolate nanoseconds in both duplicate branches; barrier tests cover pending and already-settled mismatches, strict NULL replay, missing receipts and unchanged denial state. Real prior-manifest migration tests preserve populated legacy rows, repeat forward safely, enforce SQL shape constraints and preserve data/schema/bookkeeping on refused down. Older migration fixtures account explicitly for the new NULL column and forward versions. The stale prepared no-memory input test changes both timestamp columns consistently with the new CHECK; it still asserts rejection before a receipt is inserted. The strict independent-handle race test is unchanged.

- Affected precision/provisioning suites: 45 tests pass, 292 assertions across four files; `/private/tmp/telephone-plan028-focused.log`.
- Final canonical local suite: 375 tests pass, zero fail, 3502 assertions across 55 files; `/private/tmp/telephone-plan028-canonical-final.log`. This is one passing run of the unchanged race test. The separate existing migration/storage focused run reproduced that same strict libSQL race (23 passes, one failure); C88 and the contended exactly-once acceptance gate remain open. No dependency or transaction workaround was introduced.
- Strict lint, root/mobile typecheck, six lint tests with 192 assertions, formatting, diff checks and contracts/backend builds pass. The built backend loopback smoke passes one test with five assertions. Logs use `/private/tmp/telephone-plan028-*.log`.
- No native behavior or UI changed, so no new iOS build or runtime proof is claimed. Plan027's last restored normal signed iOS 26.5 app and schema 8 prompt/cancel/retry checks remain historical evidence. Exact-value behavior on Hermes was not rerun solely for exporting the unchanged validator.
- No provider, source-account, hosted Turso, Fly, Android or physical-device action occurred. Provider usage and the unknown vision hold are unchanged.

This closes the tenant/control exact-time storage prerequisite. Immutable native observation windows, active-link eligibility, source chronology, canonical cross-owner targets, funding/required-work/terminal receipts, WSS and production reset remain separate gates. Senior review found no remaining application/migration correction after the two causal-test fixes.
