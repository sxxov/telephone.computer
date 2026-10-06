# Recover common-suggestion viewing after upload

Status: **Principal-selected A; implementation/local validation complete, paid iOS flow proof pending**. 2026-10-06, Asia/Kuala_Lumpur. Builds on [Plan 051](051-native-paid-upload-continuation.md). The consumed-owner suite passes9tests/84assertions and the full canonical suite passes779tests/9371assertions. Actual paid React remount/Show/Use/edit/Send remains pending the trusted endpoint resource; local tests do not close that proof.

## Confirmed gap and existing authority

The original gap was that `MessengerHome` supplied `RecentConversation.suggestion` only when the in-memory preparation had a non-null result and `suggestionBinding.target`. Upload created that binding from a received/committed batch, so remount, a completed upload, or a native empty result could leave an existing common cache invisible.

The existing `readCommonSuggestion` request is exactly `{ groupId, ownerConnectionId, source }`. Its response echoes that request, and the server independently authorizes the active group membership, chat assignment, and source. Batch ID, digest, upload subset, or upload-ready status is not read authority and must not be required to display the cache. `SourceMessageRef` plus the current native message event already provides the exact visible message/part/revision and observed text/sequence needed for client staleness checks.

The current working-tree implementation introduces a `CommonSuggestionView` owner and keeps the original guards: actor/session/origin, selected paid group and access/rule/assignment revisions, connection identity/generation, exact source part/revision, visible event sequence/text, abort/read generation, and the `DraftStore` suggestion ticket. Group/access/assignment/connection or source changes invalidate the visible result. A late read cannot cross targets or overwrite a newer composer draft. Suggestion Use fills the one owner/chat draft using the original group-bound ticket; sending remains explicit. Opening the conversation does not start generation, funding, or retry.

## Selected UI scope

The principal selected **one explicit visible-message target**. Current source renders “Show common suggestion” for eligible visible messages; only the selected target has a read/slot, and selecting another replaces it. A new upload may seed the initial target only before the user explicitly chooses one. This enables cache inspection after remount without per-row reads or implicit latest-message selection. Explicit observed replies remain before the suggestion slot.

## Steps, paths, and code fit

1. **`messenger/src/features/chats/MessengerHome.tsx` — retained owner identity.** Current source records `result.scope` from each valid `preparePaidChat` result, including a native empty result, in `suggestionRead`, bound to `preparationScope`; a scope reset clears it. `RecentConversation` receives that identity independently of `preparation.result`. Its optional `uploadSeed` comes from batch ID/body digest and target only as a one-time initial-selection trigger; those values are not read authority. The identifier is never guessed from a local alias.

   The existing native preparation boundary supplies the owner identity. If the current scope has not yielded one, the action is unavailable until that path does; it must not guess. Native operation/API remains unchanged.

2. **`messenger/src/data/common-suggestion-view.ts` and `messenger/src/features/conversation/RecentConversation.tsx` — selected target and read lifecycle.** Current source starts with no target after remount. A new upload target may seed the initial selection only until explicit user selection; an arrival alone never starts a read. The action is rendered for a currently visible, unchanged native message in the current connection generation, after explicit observed replies. It passes that exact source to `show`; there is no latest-message auto-selection. The owner key binds origin/actor/session/group/access/rule/assignment/epoch/connection/generation/owner connection/canonical chat. Its target binding adds exact source part/revision, event sequence, and visible text. A different target replaces the current target and queues at most the latest pending read; the next read waits for actual settlement of the aborted one.

   ```ts
   const request = {
     groupId: scope.groupId,
     ownerConnectionId: scope.ownerConnectionId,
     source: selectedEvent.source,
   } satisfies ReadCommonSuggestion;
   // The request remains the existing server contract. The local ticket
   // additionally binds the event sequence/text and current scope.
   ```

   The request stays the existing contract shown above. The owner captures `DraftStore.beginSuggestion` immediately before read dispatch and associates that same ticket with an accepted result for `applySuggestion` on Use. Its render/use fence rejects changed group, draft/view revision, active or changed send submission, connection/scope, or target. Explicit Refresh obtains a fresh result-associated ticket. It owns one five-second timeout; timeout cancels UI authority but keeps the read slot until the request actually settles. The current React adapter uses `useLayoutEffect` to publish committed inputs to the owner and another layout effect to create/close it. Cleanup closes synchronously, aborts, and waits for owned read settlement before creating a replacement. `SuggestionSlot.tsx` retains its geometry, marks stale ready output, and disables stale Use.

3. **Keep the public/API boundary unchanged.** `packages/contracts/src/observed-work.ts` already constrains `ReadCommonSuggestion` to `groupId`, `ownerConnectionId`, and exact `SourceMessageRef`; `messenger/src/data/control.ts` validates the echoed request. Reuse it as-is. Add no native method, raw observation proof, source-access approval, server parameter, or cache identity field. The group remains the common cache owner; owner connection ID is only the caller's authorized source locator.

4. **`tests/messenger/common-suggestion-view.test.ts` and `package.json` — focused validation complete.** The canonical-listed consumed-owner suite passes9tests/84assertions, covering explicit-only reads and the exact three-field request, initial upload seed versus sticky explicit selection, latest-selection coalescing and settlement, five-second timeout, scope/source/sequence/text invalidation, result-associated `DraftTicket`, stale Use after draft/reply/group/send changes, and no send. Existing server authorization/unchanged contract tests are not duplicated.

## Acceptance boundary

Acceptance requires the focused owner suite to pass and actual iOS Simulator proof of opening a paid-group conversation after upload/remount, explicitly selecting a visible message, reading the existing common cache, using it, editing the draft, and preserving explicit Send behavior. Until both validations are recorded, status remains pending; source implementation alone is not runtime proof. Expected behavior is at most one active target/read, the existing three-field `ReadCommonSuggestion` request, current scope/source/text/sequence/draft guards, and no inference, funding, automatic retry, or send caused by viewing.

## Not included

This plan does not alter generation, cache identity, source authorization, replyability, reply ordering, refinement, composer persistence, sending, native connector APIs, or Plan 051 upload continuation. It does not resolve unrelated implementation or production/device proof gates.

## Selected refinements and test-seam proposal

Principal selected A and the existing named references. Eligible means an exact currently visible native message usable as a locator; it does not assert model replyability or cache existence. Current input excludes provisional saved sends, removed/changed targets, foreign scope, and free/local filters. It rechecks the visible page and known head changes before display/Use. One sticky explicit target wins until scope/conversation reset. A new mounted upload may seed the initial selection only before explicit ownership; a new arrival never selects or reads. One owned in-flight read aborts and settles before its replacement; only the latest pending selection survives rapid changes. The five-second timer is owned by the view; timeout cancels UI authority but does not assume remote work stopped. The slot keeps bounded geometry and explicit replies before it.

The repository has no native React component renderer/test-library dependency. Principal-approved **`messenger/src/data/common-suggestion-view.ts`** is the narrowly scoped lifecycle owner consumed by RecentConversation and tested through its methods in **`tests/messenger/common-suggestion-view.test.ts`**. It owns one-read/latest-selection settlement and the result-associated `DraftTicket`, using the existing `DraftStore` boundary. It is not a generic registry/framework, renderer, or test accessor. No alternate path or flag is authorized.

```ts
interface CommonSuggestionScope {
  client: CookieClient;
  origin: string; actorId: string; sessionId: string; groupId: string;
  accessRevision: number; ruleRevision: number;
  assignmentId: string; assignmentEpoch: number;
  connectionId: string; generation: string; ownerConnectionId: string;
  chat: CanonicalChatRef;
}
interface CommonSuggestionTarget {
  source: SourceMessageRef;
  sequence: string;
  text: string;
}
interface CommonSuggestionViewInput {
  scope: CommonSuggestionScope | null;
  visible: readonly CommonSuggestionTarget[];
  uploadSeed: { id: string; source: SourceMessageRef } | null;
}
class CommonSuggestionView {
  constructor(
    drafts: wr<Pick<DraftStore,
      "beginSuggestion" | "applySuggestion" | "read" | "readSubmission">>,
    read: r<typeof readCommonSuggestion>,
    publish: wr<(snapshot: r<CommonSuggestionSnapshot> | null) => void>,
  );
  update(input: r<CommonSuggestionViewInput>): void;
  show(input: r<CommonSuggestionViewInput>, source: r<SourceMessageRef>): void;
  refresh(input: r<CommonSuggestionViewInput>): void;
  snapshot(input: r<CommonSuggestionViewInput>): r<CommonSuggestionSnapshot> | null;
  use(input: r<CommonSuggestionViewInput>, token: number): ComposerDraft | null;
  close(): Promise<void>;
}
```

The scope carries the current paid CookieClient; a changed client object cancels its prior read. The scope binds actor/session/origin/group/access/rule/assignment/epoch/native connection/generation/owner connection and canonical chat. Visible inputs are consumed synchronously, not retained as another text cache. Only the current source/sequence/text, one active read, latest pending target and one immutable published result are retained. `update` validates against visible messages and known changes and cancels invalidated selection synchronously; it issues no read except a genuinely new mounted upload seed before sticky explicit selection. `show` validates its source against the current visible input, marks the selection explicit even when selecting the same message, and queues one latest request. `snapshot` fences render without mutating ownership. Use supplies the exact published local token and retains the original pre-dispatch DraftTicket. `close` drops queued work/callback, aborts, forbids Use/dispatch synchronously, and returns actual read settlement, including when abort is temporarily ignored. Five-second timeout is a single owned timer, never polling.

React adapter in **RecentConversation.tsx** uses one retained owner ref and one immutable published snapshot. **MessengerHome.tsx** retains the one closing promise across keyed/Back conversation remounts and supplies stable read/record callbacks. Layout commit updates the current eligible inputs and the owner; rendering independently calls the pure snapshot fence with the current inputs. Creation happens during committed setup and waits for the parent-held previous closing promise before constructing a fresh owner. Ordinary target/page/rerender updates do not recreate it. Setup-cleanup-setup never revives a closed owner or dispatches before its predecessor drains:

```tsx
const suggestionRenderInput = useRef<r<CommonSuggestionViewInput>>(suggestionInput);
suggestionRenderInput.current = suggestionInput;
const suggestionCommittedInput = useRef<r<CommonSuggestionViewInput>>(suggestionInput);
useLayoutEffect(() => {
  suggestionCommittedInput.current = suggestionInput;
  suggestionOwner.current?.update(suggestionInput);
});
useLayoutEffect(() => {
  let attached = true;
  const start = (): void => {
    if (!attached) return;
    const next = new CommonSuggestionView(
      props.drafts,
      readCommonSuggestion,
      (snapshot: r<CommonSuggestionSnapshot> | null) => {
        if (!attached || suggestionOwner.current !== next) return;
        setPublishedSuggestion(
          snapshot === null
            ? null
            : next.snapshot(suggestionRenderInput.current),
        );
      },
    );
    suggestionOwner.current = next;
    next.update(suggestionCommittedInput.current);
    setPublishedSuggestion(next.snapshot(suggestionRenderInput.current));
  };
  const closing = props.suggestionClosing();
  if (closing === null) start();
  else void closing.then(start);
  return () => {
    attached = false;
    const previous = suggestionOwner.current;
    suggestionOwner.current = null;
    if (previous !== null) props.onSuggestionClosing(previous.close());
  };
}, [props.drafts, props.suggestionClosing, props.onSuggestionClosing]);
const suggestion = suggestionOwner.current?.snapshot(suggestionInput) ?? null;
```

The actual callback checks attachment and owner identity, then publishes only the current render-fenced snapshot. Snapshot state schedules rendering; selection/request truth stays only in the owner. The old `suggestionRun`, `bindingRef`, `suggestionRefresh`, and component cache-read effect have been replaced in the current source. Home retains scoped owner read identity from each validated preparation, including empty, separately from upload continuation, and passes upload seed only as an initial selection trigger. **SuggestionSlot.tsx** retains its geometry and displays stale acceptance status; no composer/send API changes. The test file is present in the explicit canonical list in **package.json** and its9/84 result is recorded below.

The owner test suite uses deferred fake reads and the real `DraftStore`; its9/84 pass and canonical inclusion are recorded below. Keep actual iOS mount/show/Use/edit/Send evidence separate and pending until observed. No source-text assertion or copied component implementation is selected.

Implementation detail: stale display compares the saved result DraftTicket against current draft/group/view revisions, plus the command ID observed immediately before dispatch and current submission activity. Thus Send invalidates Use even before source acknowledgement clears a draft; no new DraftStore API or replacement ticket is introduced.

### Keyed conversation remount barrier

Senior actual-wiring review identified that Home's existing `[scope,rowkey]` key and Back navigation can unmount RecentConversation. A child-owned closing ref cannot survive that replacement. Retain the existing navigation key and hoist exactly one closing-promise ref to **MessengerHome.tsx**, which mounts only one conversation. Two stable React callbacks read/store that ref; **RecentConversation.tsx** owns the current lifecycle owner but waits the parent-held predecessor promise before fresh setup. This is the approved one closing barrier, not a shared request registry/pool. Keep `attached` and exact instance checks; an unmounted waiting setup cannot start. The parent callbacks are created with `useCallback` so ordinary renders do not recreate the owner.

```tsx
const suggestionClosing = useRef<Promise<void> | null>(null);
const readSuggestionClosing = useCallback(() => suggestionClosing.current, []);
const recordSuggestionClosing = useCallback((task: r<Promise<void>>): void => {
  suggestionClosing.current = task;
}, []);
// RecentConversation props: suggestionClosing(): Promise<void> | null;
// onSuggestionClosing(task: r<Promise<void>>): void;
// setup reads props.suggestionClosing(); cleanup calls
// props.onSuggestionClosing(previous.close()). Existing key stays unchanged.
```

Owner tests cover close/ignored-abort drain before a fresh owner. Cross-key React ordering is reviewed source; actual paid remount/Show/Use remains an iOS runtime proof, not a renderer-test claim.

## Final local validation — 2026-10-06

Implementation and selected local scope pass the final canonical779/9371/96 and required lint/root-mobile types/lint6/192/format/diff/build/smoke gates. Affected normal Go and simulator framework gates pass; signed arm64 iOS26.5 normal-origin app is updated in place with exact old-obligation/outbox/lineage hashes preserved. See the [current handoff](007-current-test-handoff.md#current-event-and-ai-checkpoint--2026-10-06) for authoritative provenance, historical fixture corrections, the universal simulator framework slice and debug-symbol-only canonical test flag.

Real synthetic singleton ALL/native ACK/memory/calendar/replyability/common-cache structural proof passes, but the real reply's useful factual-confirmation quality remains under Plan053 review. Actual paid iOS remount/Show/Use/edit/Send remains dependent on the pending trusted endpoint resource. No complete live app AI or physical/production proof is claimed.
