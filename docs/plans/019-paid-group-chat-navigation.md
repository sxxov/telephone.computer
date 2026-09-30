# Paid-group chat navigation

Status: implemented and verified within the source, local-test and synthetic iOS boundaries below; populated native and real-session acceptance remains open. Senior and principal consensus confirmed under C72/C77. Prepared 2026-10-01, Asia/Kuala_Lumpur. Follow U02/U12 and T02/T05/T06/T08/T09, the messenger-ui and tenant-groups skills, and the existing Plan006 control/selection scope.

## Finding and chosen shape

Connections already edits session-authorized paid groups and owner chat assignments. Chats currently exposes only device-local filters. The existing group and selection GET routes can supply a read-only paid view of the current owner's sampled local chats without a new public API, data model or source transport.

Use the same native sampling and RecentConversation path. Keep server paid IDs in a separate selection branch from local filter IDs; a missing/revoked paid group must not fall through to All Chats. Source sessions continue to come from App. The new Better Auth subscription observes the same configured client as AccountPanel.

## Resolved files and ordered implementation

1. In `messenger/App.tsx`, add a non-null-auth Chats boundary component. It calls `client.useSession()` unconditionally and renders the existing MessengerHome with a paid identity only when the session is present and not pending. Export the existing MessengerHome props type for this real boundary. Leave AccountPanel's existing session/refetch/deep-link flow intact. Compose this boundary only when both configured client and origin exist; otherwise render the local home with `paid: null`.

   ```ts
   const { data: session, isPending } = client.useSession();
   return (
     <MessengerHome
       {...home}
       paid={
         isPending || session === null
           ? null
           : { client, origin, userId: session.user.id, sessionId: session.session.id }
       }
     />
   );
   ```

2. In `messenger/src/features/chats/MessengerHome.tsx`, add the explicit nullable paid identity prop and a separate selected paid ID. Render paginated paid groups beside the existing local filters using the existing native controls. Fetch only after the paid picker is requested; check `readControlMe` against the session user before showing rows. Read groups in50-row pages, retain at most200 rows, save each row's request `after` cursor, and label earlier hidden/later unread pages. Show provisioning separately; paused/expired rows cannot select a paid feed. Local create/delete/membership actions remain tied to local filters, and selecting a local filter clears the paid branch.

3. In that same component, load the selected group's owner-only assignment pages through `readChatSelectionPage`. Retain a maximum200-row assignment window,50 rows per request. Compare mode and rule revision only across assignment pages/current paid snapshot; compare access revision across pages and against the selected group's list access revision. These are distinct counters. In `messenger/src/data/control.ts`, after ArkType and current checks, inline the semantic canonical echo validation in the existing reader so both paid navigation and the selection editor benefit: every item's `chat_key` must equal `canonicalChatKey` of its returned network/account/optional-realm/conversation ref. Preserve post-parse/post-loop cancellation and leave the wire schema unchanged. Senior reviewed this client placement. Intersect only active assignments with current `recentChatRows` by exact key. All-mode is a server selection rule, not permission to include every sampled local row. Add explicit first-page refresh and forward paging controls; label sampled coverage, earlier hidden assignments, later assignment pages, native account windows and deeper local event pages. No automatic chat registration or selection write occurs here.

   ```ts
   const assigned = new Set(
     selection.items
       .filter(
         (item: r<ChatSelectionPage["items"][number]>) => item.active === 1,
       )
       .map((item: r<ChatSelectionPage["items"][number]>) => item.chat_key),
   );
   const paidRows = rows.filter((row: r<RecentChatRow>) =>
     assigned.has(row.key),
   );
   ```

4. Extend render-time scope tags and async run/AbortController fences with origin/user/session, selected view/group, group/access/rule revisions and assignment window. Keep the existing native roster/connection/generation/read/sampling scope. Identity, group/local-view, refresh and foreground-resume changes immediately hide prior paid rows/conversations through scope mismatch, abort HTTP reads, and ignore late native completions. Denial, access_changed, key mismatch, cross-page revision mismatch or unavailable selected group clears the paid snapshot and selected conversation. A recoverable error exposes refresh; it does not infer no assignments. Unmount clears only transient paid state.

   Senior code review identified an actor gap between independent cookie reads. Each operation now snapshots one cookie in its existing CookieClient interface, fences after that await, and verifies `/v1/me` before consuming any group/assignment data. The same captured cookie serves that operation's remaining reads. The snapshot is ephemeral and never logged or persisted. Open-time checks have an independent scope/run/controller so native page changes cancel that check and clear its busy state without stranding assignment loading. Refresh remains available to cancel/restart a pending read. Group status joins the scope so provisioning/active transitions hide the old snapshot immediately.

5. Before opening a paid conversation, revalidate current membership/entitlement/status by rereading the saved50-row group-list page cursor. There is no GET-one-group route. Require the chosen ID still appears with provisioning/active status and unchanged access revision; if page movement hides it, fail closed and require picker refresh. Then reread the first selection page, validate canonical echoes and require the same mode/rule/access revisions as the displayed assignment window. Only then open the existing RecentConversation with the exact sampled native account/chat/page. Carry group identity/status/revisions in its surrounding selection scope and show the paid-group name; provisioning must not be described as AI-ready. This establishes a group navigation surface, without a suggestion placeholder or AI publication claim.

6. Update the noncanonical legacy test fixture in `tests/messenger/control-selection.test.ts` to the actual canonical ref/key. Test valid realm/no-realm and network/account/realm mismatch responses through the existing client reader. Validate substantive existing control route/client cases (actor scoping, revoked/changed access, keyset continuation) and required lint/root-mobile types/six lint tests/format/build checks. Do not add a renderer dependency or one-use test abstraction. Use an ignored synthetic Simulator entry only to exercise actual UI with controlled HTTP responses and no linked accounts; retain populated assignment/native join and real-session proof as unavailable. Build/install/inspect the normal app on iOS26.5 and restore it after any harness. Android/physical proof stays deferred. Report the unchanged strict libSQL race separately in the canonical suite.

7. Update Plan006, handoff and ledger with implemented behavior, proof boundaries and any decision gate, then commit the reviewed slice locally. No provider/Turso/Fly calls are needed for this UI implementation.

## Review points and gates

- A source account stays device-local; paid rows are actor-owner-only assignments joined to exact current native samples. The fixed native local profile never supplies the authenticated tenant.
- The group list is entitlement/member scoped; the selection route permits provisioning or active and rechecks revisions after query. Current status for opening comes from the revalidated list page.
- More than200 assignments/groups remain traversable in bounded windows; hidden/unread state is explicit. This does not impose a group membership or chat limit.
- Paid selection never silently becomes local All Chats on signout/denial. Local filters remain usable after the user selects a local view.
- No new API, migration, persistent cache, source registration/upload/send, suggestion generation, helper module, compatibility flag or library patch is proposed.
- Real source accounts, populated native intersection, access changes across a real session, one-owner/chat composer and live source-to-AI flow remain separate acceptance gates.

Senior review found no architectural contradiction. It identified the saved group-page cursor as necessary for meaningful open-time revalidation and cautioned that native promises can be fenced rather than physically cancelled. Principal chose the read-only provisioning view and confirmed consensus, with the distinct-counter clarification above. Open-time first-page validation checks unchanged global revisions; the target may be on a later assignment page and is not incorrectly required to appear in the first page.

## Implementation and evidence — 2026-10-01 04:56 +08

The reviewed files now implement the separate paid view, bounded group/assignment windows, exact native-sample intersection, actor verification, cancellation/freshness guards and open-time access checks. Pagination and refresh controls sit outside the group's scrolling rows and remain reachable as the roster grows. A final senior review found no new correctness blocker. Existing local filters and source handles retain their ownership; this slice adds no group/assignment writes or source operations.

- Required lint, root/mobile types, six lint tests, contract/backend builds, formatting and diff checks pass. Focused client/control/recent checks pass 15 tests with 122 assertions. The canonical suite passes 306 tests and fails the unchanged strict libSQL independent-handle no-memory race, with 3065 assertions across 50 files. The failure remains an acceptance gate; this is not full-suite acceptance. Local log: `/private/tmp/telephone-plan019-root-tests.log`.
- A signed Release build with an ignored synthetic entry ran the actual MessengerHome and control readers on the existing iOS 26.5 Simulator. Its controlled HTTP responses are synthetic, no linked native accounts are supplied, and unexpected URLs throw rather than reach a network. The fixture's initial unsupported static Response.json call was corrected to the installed runtime's Response constructor; no application transport or dependency patch was needed.
- Accessibility and screenshots verified no paid request before opening the picker, one cookie snapshot per operation, provisioning's AI-not-ready label, disabled paused/expired rows, assignment pages from 50 through a retained 200-row window with an earlier-hidden notice, and continued forward traversal. A rule change and malformed canonical key each cleared assignment coverage. A changed cookie actor reached only `/v1/me` and performed no group/assignment reads. Signout removed paid coverage without automatically selecting All Chats; explicit local selection restored All Chats.
- The final fixed-footer build traversed six group-list pages from a 260-group fixture. After the fifth request, the earlier-hidden notice appeared and earlier rows left the accessibility tree. The sixth request removed More paid groups; Refresh restored the first page, including the active/provisioning and disabled paused/expired rows. Source code enforces the retained 200-row bound; the tool's capped accessibility tree is not a count of every retained row.
- The normal entry `messenger/index.ts` was then rebuilt with ad hoc signing, installed and launched as PID 26521 on Simulator `E3B3901E-53F6-4523-BD8F-3720FE30AD52`. Accessibility/screenshots verified the harness was absent, Chats showed Connections ready with zero accounts, the group drawer retained Pilot/QA filters and showed the signed-out paid-group prompt, and Connections returned to Chats. The installed app is left on normal Chats. Logs: `/private/tmp/telephone-plan019-ios-harness.log` and `/private/tmp/telephone-plan019-ios-normal.log`.

At that synthetic checkpoint, no populated native assignment join, paid conversation open-time check, real Better Auth session transition, source-account read/send or AI delivery was proved. The local session follow-up below closes only its stated boundary. No provider, Turso or Fly call occurred; the shared provider allowance is unchanged. Android and physical-device proof remain deferred.

## Actual local-session follow-up — 2026-10-01 05:15 +08

An ignored fixture runs the actual migrated control DB, Better Auth, GroupService, pilot-grant service and HTTP handler on `127.0.0.1:8082`, with a disposable `/private/tmp` DB and locally captured synthetic verification email. It creates and verifies one synthetic account and one provisioning group; it supplies no native messages or fake app transport. The normal App entry was built with the existing public control-origin configuration, installed and launched as PID29638. No application change was required.

The iOS app signed in through its ordinary account form. Chats then read and selected the actual provisioning group, displayed AI-not-ready and the actual empty explicit assignment window. The fixture revoked every session belonging to that synthetic user through Better Auth's existing revokeSessions API while keeping the listener available. Refresh cleared the paid view to Paid group unavailable/Assigned coverage unavailable; reopening the picker showed Account session expired. All Chats appeared only after explicit local selection. This proves local sign-in, session-backed group/assignment reads and revocation denial through the actual control routes; it does not prove a live source join or background session subscription.

The fixture was stopped and its disposable DB removed. The no-fixture normal app was rebuilt, installed and launched as PID30404; Chats and Connections verified zero linked accounts and no local account-server configuration. The installed app is left on Chats. The synthetic password was not saved to the OS password store. Build logs: `/private/tmp/telephone-plan019-ios-local-session.log` and `/private/tmp/telephone-plan019-ios-normal-final.log`. No real email, source account, provider or cloud call occurred.
