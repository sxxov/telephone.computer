# Open conversation refresh

Status: implemented and verified in the iOS Simulator after senior/principal consensus on proposal A under C72/C77. Prepared 2026-10-01, Asia/Kuala_Lumpur. Apply messenger-ui and acceptance-evidence.

## Concrete issue and chosen shape

RecentConversation retains a selected recent page and an optional older page. New native reads suppress an observed removal under Plan020, but the open React snapshot has no refresh action. Returning from an older page can also display the original selected snapshot until the user returns to Chats and refreshes. This slice exposes that existing safe refresh transition directly from the conversation.

Recommend A: explicitly refresh the sample and return to Chats, clearing the old open conversation. Existing owner-local native reads and paid-view access checks then control reopening. Alternative B is replacing the open page in place; that requires another paid-access check and more async state. A uses the existing flow and adds no source coverage claim.

## Resolved files and ordered implementation

1. Update `messenger/src/features/chats/MessengerHome.tsx`. Extract the existing Refresh sample button's state transition into one shared refreshSample function with two actual consumers: the list and conversation. Keep its existing semantics: invalidate older requests/state, clear selected conversation, advance native refresh, and advance paidRefresh only for a paid view.

   ```ts
   function refreshSample(): void {
     invalidateOlder();
     setSelected(null);
     setRefresh((value: number) => value + 1);
     if (paidView) setPaidRefresh((value: number) => value + 1);
   }
   // Both actions use the same transition:
   // Refresh sample list button: onPress={refreshSample}
   // RecentConversation: onRefresh={refreshSample}
   ```

   Changing readScope hides the old native sample immediately and invalidates late native reads; changing paid scopes hides assignment/access snapshots and reruns the existing authenticated readers. An assigned conversation can reopen only through existing openConversation access verification. Keep the selected group/filter and bounded account window; do not silently select All Chats. The function is justified by the two existing UI consumers; no alternate refresh path or compatibility flag.

2. Update `messenger/src/features/conversation/RecentConversation.tsx`. Add required `onRefresh(): void` to its existing props and an ordinary native Pressable action labelled “Refresh sample and return to chats”. Keep it available while an older read is pending so unmount/generation cleanup can fence that late result. Do not copy a new page into this component, preserve a stale selected page after refresh, auto-refresh on foreground, poll or claim source-history/currentness coverage. The existing Back action stays a navigation action.

   ```tsx
   <Pressable accessibilityRole="button" onPress={props.onRefresh}
     style={styles.back}>
     <Text>Refresh sample and return to chats</Text>
   </Pressable>
   ```

3. Validate actual components with an ignored synthetic iOS Simulator entry, without a new renderer dependency. Controlled native reader responses give one account/chat with a body, then an observed removal on refresh. Verify old body/conversation disappear, fresh sample can reopen with only deletion, and a pending older result cannot restore the old snapshot after unmount. Controlled paid reads should reject refreshed access and leave no conversation. Label these as synthetic UI/wrapper evidence; do not fabricate a linked source account or source callback. If a test seam cannot represent a real state transition, retain the precise proof gap instead of weakening native account checks or adding an application hook.

4. Run lint, root/mobile types, six lint tests, affected reader/projection checks, builds, format/diff and canonical suite with the unchanged libSQL gate separated. Build/install/inspect the signed iOS26.5 harness; then rebuild/install/inspect the normal `messenger/index.ts` app and leave it on Chats. No native exports/framework/dependency change is required. Android/physical/source/provider/cloud tests remain deferred or separately authorized.

5. Update this plan, Plan006, current handoff and ledger with exact evidence and gates, then commit the reviewed conventional slice locally under C79. Continue the next real prerequisite; this UI refresh is not server ingest or AI delivery.

## Boundaries

- Explicit refresh replaces bounded local observations, not a source-current oracle, automatic source invalidation or guaranteed physical/local cache erasure.
- Paid refresh reuses existing actor/group/assignment authorization; read failure clears coverage and requires explicit recovery. Raw owner-local data remains local.
- Native-to-ingest forwarding remains unsafe: the current text-only synthetic scratch envelope drops edit/delete/original-time semantics and has no forward/terminal device ACK. This slice does not wire it or add an unused executor.

## Execution evidence — 2026-10-01 06:10 +08

- The two application files now share the existing refreshSample transition. The conversation action remains enabled while an older page is pending; it clears the selected conversation and advances native/paid scopes without changing the selected filter/group or account window. Senior review found no additional defect.
- Required lint, root/mobile types, six lint tests/192 assertions, contracts/backend builds, format and diff checks pass. Affected reader/projection/control tests pass33 tests/188 assertions. Canonical310 pass/1 unchanged strict libSQL failure,3102 assertions across50 files; `/private/tmp/telephone-plan022-root-tests.log`.
- Signed iOS26.5 Release harness PID41933 runs the actual MessengerHome, RecentConversation, native JS reader validator and control readers with a clearly labelled fake roster and finite synthetic JS transport. Every fixture envelope was checked against the actual ArkType contracts. A strict selection-key mismatch in the draft fixture was corrected before the final tested build; no application validation was weakened.
- Local case: opened the synthetic body, held an older native response, prepared deletion and tapped the enabled refresh action. The old conversation/body left the tree, the newest read count advanced and the fresh row showed deletion only. Reopening displayed Deletion observed at sequence8. Releasing the held older response incremented its counter but restored neither old body nor old conversation. A separate failed newest read returned to an empty sample with explicit retry status; another explicit refresh recovered normally.
- Paid case: selected the synthetic active group, opened the assigned body through actor/group/assignment revalidation, refreshed to deletion and reopened only after another access check. Subsequent synthetic409 access_changed during refresh cleared the old body/conversation, showed Assigned coverage unavailable and kept the selected paid group; there was no automatic All Chats fallback. At the end, metrics were8 newest reads,1 older read held/released,1 failed newest,11 me/7 group/7 selection reads and1 denied selection. These are controlled UI/wrapper outcomes, not real source sessions or a server authorization integration test.
- The normal `messenger/index.ts` app was rebuilt, installed and launched as PID42859. Accessibility checks confirm the harness is absent, Chats has zero loaded accounts, Connections is ready, and back navigation returns to Chats. It is left on Chats. Logs: `/private/tmp/telephone-plan022-ios-harness.log` and `/private/tmp/telephone-plan022-ios-normal.log`.
- No native framework/export/dependency change, automatic foreground refresh, source/provider/Turso/Fly/Android/physical-device operation occurred. The model allowance is unchanged. This is explicit dismissal and fresh bounded rereads, not immediate remote deletion notification, erasure of every JS copy, complete source freshness or account roster discovery.
