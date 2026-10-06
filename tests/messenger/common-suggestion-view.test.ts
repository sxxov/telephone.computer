import { expect, test } from "bun:test";

import {
  ReadCommonSuggestionResult,
  type ReadCommonSuggestion,
} from "../../packages/contracts/src/observed-work.js";
import type {
  CanonicalChatRef,
  SourceMessageRef,
} from "../../packages/contracts/src/source.js";
import type {
  CookieClient,
  readCommonSuggestion,
} from "../../messenger/src/data/control.js";
import {
  CommonSuggestionView,
  type CommonSuggestionScope,
  type CommonSuggestionSnapshot,
  type CommonSuggestionTarget,
  type CommonSuggestionViewInput,
} from "../../messenger/src/data/common-suggestion-view.js";
import { DraftStore } from "../../messenger/src/data/drafts.js";

interface DeferredReadResult {
  promise: Promise<ReadCommonSuggestionResult>;
  resolve(value: r<ReadCommonSuggestionResult>): void;
  reject(reason: unknown): void;
}

interface ReadCall {
  client: CookieClient;
  origin: string;
  request: ReadCommonSuggestion;
  signal: AbortSignal;
  isCurrent: () => boolean;
  result: DeferredReadResult;
}

function deferred(): DeferredReadResult {
  const {
    promise,
    resolve: resolveValue,
    reject: rejectValue,
  } = Promise.withResolvers<ReadCommonSuggestionResult>();
  return {
    promise,
    resolve(value: r<ReadCommonSuggestionResult>): void {
      resolveValue(ReadCommonSuggestionResult.assert(value));
    },
    reject(reason: unknown): void {
      rejectValue(reason);
    },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

const chat: CanonicalChatRef = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
};

const client: CookieClient = { getCookie: async () => "synthetic-cookie" };

function scope(
  overrides: r<Partial<CommonSuggestionScope>> = {},
): CommonSuggestionScope {
  return {
    client,
    origin: "https://control.example.test",
    actorId: "actor-a",
    sessionId: "session-a",
    groupId: "group-a",
    accessRevision: 1,
    ruleRevision: 1,
    assignmentId: "assignment-a",
    assignmentEpoch: 1,
    connectionId: "local-owner-a",
    generation: "generation-a",
    ownerConnectionId: "owner-connection-a",
    chat,
    ...overrides,
  };
}

function source(messageId: string, revisionId?: string): SourceMessageRef {
  return {
    chat,
    messageId,
    partId: "text",
    ...(revisionId === undefined ? {} : { revisionId }),
  };
}

function target(
  messageId: string,
  sequence: string,
  text: string,
  revisionId?: string,
): CommonSuggestionTarget {
  return { source: source(messageId, revisionId), sequence, text };
}

function input(
  selectedScope: r<CommonSuggestionScope | null>,
  visible: r<readonly CommonSuggestionTarget[]>,
  uploadSeed: r<
    NonNullable<CommonSuggestionViewInput["uploadSeed"]>
  > | null = null,
): CommonSuggestionViewInput {
  return { scope: selectedScope, visible, uploadSeed };
}

function reader(calls: wr<ReadCall[]>): typeof readCommonSuggestion {
  return (
    selectedClient: r<CookieClient>,
    origin: r<string>,
    request: r<ReadCommonSuggestion>,
    signal: r<AbortSignal>,
    isCurrent: r<() => boolean>,
  ): Promise<ReadCommonSuggestionResult> => {
    const result = deferred();
    calls.push({
      client: selectedClient,
      origin,
      request,
      signal,
      isCurrent,
      result,
    });
    return result.promise;
  };
}

function draftsFor(selectedScope: r<CommonSuggestionScope>): DraftStore {
  const drafts = new DraftStore();
  drafts.selectGroup(
    selectedScope.connectionId,
    selectedScope.chat,
    selectedScope.groupId,
  );
  return drafts;
}

function makeView(
  drafts: wr<DraftStore>,
  calls: wr<ReadCall[]>,
  published: wr<Array<CommonSuggestionSnapshot | null>> = [],
): CommonSuggestionView {
  return new CommonSuggestionView(
    drafts,
    reader(calls),
    (snapshot: r<CommonSuggestionSnapshot> | null) => {
      published.push(snapshot);
    },
  );
}

function ready(call: r<ReadCall>, text: string): ReadCommonSuggestionResult {
  return {
    request: call.request,
    kind: "ready",
    suggestionId: `suggestion-${call.request.source.messageId}`,
    text,
  };
}

test("mount and message arrival do not read; explicit show sends only the three read fields", async () => {
  const selectedScope = scope();
  const drafts = draftsFor(selectedScope);
  const calls: ReadCall[] = [];
  const view = makeView(drafts, calls);
  const first = target("message-a", "1", "hello");
  const arrived = target("message-b", "2", "new arrival");
  const current = input(selectedScope, [first]);

  expect(calls).toHaveLength(0);
  view.update(current);
  view.update(input(selectedScope, [first, arrived]));
  await flush();
  expect(calls).toHaveLength(0);

  view.show(input(selectedScope, [first, arrived]), first.source);
  await flush();
  const call = calls[0];
  if (call === undefined)
    throw new Error("Explicit suggestion read did not start");
  expect(call.client).toBe(client);
  expect(call.origin).toBe(selectedScope.origin);
  expect(Object.keys(call.request).sort()).toEqual([
    "groupId",
    "ownerConnectionId",
    "source",
  ]);
  expect(call.request).toEqual({
    groupId: selectedScope.groupId,
    ownerConnectionId: selectedScope.ownerConnectionId,
    source: first.source,
  });
  call.result.resolve(ready(call, "synthetic shared reply"));
  await flush();
  expect(
    view.snapshot(input(selectedScope, [first, arrived]))?.state,
  ).toMatchObject({
    kind: "ready",
    text: "synthetic shared reply",
  });
  await view.close();
});

test("aborts target A, coalesces B then C, and starts C only after A settles", async () => {
  const selectedScope = scope();
  const drafts = draftsFor(selectedScope);
  const calls: ReadCall[] = [];
  const view = makeView(drafts, calls);
  const a = target("message-a", "1", "A");
  const b = target("message-b", "2", "B");
  const c = target("message-c", "3", "C");
  const current = input(selectedScope, [a, b, c]);

  view.show(current, a.source);
  await flush();
  const first = calls[0];
  if (first === undefined) throw new Error("Target A read did not start");
  view.show(current, b.source);
  view.show(current, c.source);
  await flush();
  expect(first.signal.aborted).toBe(true);
  expect(calls).toHaveLength(1);

  first.result.resolve(ready(first, "stale A"));
  await flush();
  const latest = calls[1];
  if (latest === undefined)
    throw new Error("Latest target C read did not start");
  expect(latest.request.source).toEqual(c.source);
  expect(
    calls.some(
      (call: r<ReadCall>) => call.request.source.messageId === "message-b",
    ),
  ).toBe(false);
  latest.result.resolve(ready(latest, "current C"));
  await flush();
  expect(view.snapshot(current)?.target).toEqual(c);
  expect(view.snapshot(current)?.state).toMatchObject({
    kind: "ready",
    text: "current C",
  });
  await view.close();
});

test("times out at five seconds but holds the read slot until the actual request settles", async () => {
  const selectedScope = scope();
  const drafts = draftsFor(selectedScope);
  const calls: ReadCall[] = [];
  const view = makeView(drafts, calls);
  const a = target("message-a", "1", "A");
  const b = target("message-b", "2", "B");
  const current = input(selectedScope, [a, b]);

  view.show(current, a.source);
  await flush();
  const first = calls[0];
  if (first === undefined)
    throw new Error("Timed suggestion read did not start");
  await new Promise<void>((resolve: r<() => void>) =>
    setTimeout(resolve, 5_100),
  );
  expect(first.signal.aborted).toBe(true);
  expect(view.snapshot(current)?.state).toMatchObject({
    kind: "unavailable",
    retryable: true,
  });

  view.show(current, b.source);
  await flush();
  expect(calls).toHaveLength(1);
  first.result.resolve(ready(first, "timed out A"));
  await flush();
  const second = calls[1];
  if (second === undefined)
    throw new Error("Queued target B read did not start");
  expect(second.request.source).toEqual(b.source);
  second.result.resolve(ready(second, "current B"));
  await flush();
  await view.close();
}, 8_000);

test("A to B to A scope changes fence late ready and error replies", async () => {
  for (const settleAs of ["ready", "error"] as const) {
    const scopeA = scope();
    const scopeB = scope({ assignmentEpoch: 2 });
    const drafts = draftsFor(scopeA);
    const calls: ReadCall[] = [];
    const published: Array<CommonSuggestionSnapshot | null> = [];
    const view = makeView(drafts, calls, published);
    const a = target("message-a", "1", "A");
    const inputA = input(scopeA, [a]);
    view.show(inputA, a.source);
    await flush();
    const original = calls[0];
    if (original === undefined)
      throw new Error("Original scope read did not start");

    view.update(input(scopeB, [a]));
    view.update(inputA);
    view.show(inputA, a.source);
    expect(original.signal.aborted).toBe(true);
    expect(calls).toHaveLength(1);
    const publicationCount = published.length;
    if (settleAs === "ready")
      original.result.resolve(ready(original, "stale ready"));
    else original.result.reject(new Error("stale failure"));
    await flush();
    expect(published.slice(publicationCount)).not.toContainEqual(
      expect.objectContaining({
        state: expect.objectContaining({ kind: "ready" }),
      }),
    );
    const current = calls[1];
    if (current === undefined)
      throw new Error("Restored scope read did not start");
    expect(current.request.source).toEqual(a.source);
    current.result.resolve(ready(current, "restored scope"));
    await flush();
    expect(view.snapshot(inputA)?.state).toMatchObject({
      kind: "ready",
      text: "restored scope",
    });
    await view.close();
  }
});

test("scope, revision, sequence, text, and page removal invalidate the selected result", async () => {
  const changes: Array<{
    name: string;
    nextInput: (
      selectedScope: r<CommonSuggestionScope>,
      item: r<CommonSuggestionTarget>,
    ) => CommonSuggestionViewInput;
  }> = [
    {
      name: "access",
      nextInput: (
        selectedScope: r<CommonSuggestionScope>,
        item: r<CommonSuggestionTarget>,
      ) => input(scope({ ...selectedScope, accessRevision: 2 }), [item]),
    },
    {
      name: "revision",
      nextInput: (selectedScope: r<CommonSuggestionScope>) =>
        input(selectedScope, [target("message-a", "1", "A", "revision-b")]),
    },
    {
      name: "sequence",
      nextInput: (selectedScope: r<CommonSuggestionScope>) =>
        input(selectedScope, [target("message-a", "2", "A")]),
    },
    {
      name: "text",
      nextInput: (selectedScope: r<CommonSuggestionScope>) =>
        input(selectedScope, [target("message-a", "1", "edited A")]),
    },
    {
      name: "page removal",
      nextInput: (selectedScope: r<CommonSuggestionScope>) =>
        input(selectedScope, []),
    },
  ];

  for (const change of changes) {
    const selectedScope = scope();
    const drafts = draftsFor(selectedScope);
    const calls: ReadCall[] = [];
    const view = makeView(drafts, calls);
    const item = target("message-a", "1", "A");
    const current = input(selectedScope, [item]);
    view.show(current, item.source);
    await flush();
    const active = calls[0];
    if (active === undefined)
      throw new Error(`${change.name} read did not start`);
    const next = change.nextInput(selectedScope, item);
    view.update(next);
    expect(active.signal.aborted).toBe(true);
    expect(view.snapshot(next)).toBeNull();
    active.result.resolve(ready(active, "stale"));
    await flush();
    expect(calls).toHaveLength(1);
    await view.close();
  }
});

test("explicit upload seed reads once, explicit choice stays sticky, and off-page targets do not switch", async () => {
  const selectedScope = scope();
  const drafts = draftsFor(selectedScope);
  const calls: ReadCall[] = [];
  const view = makeView(drafts, calls);
  const a = target("message-a", "1", "A");
  const b = target("message-b", "2", "B");
  const c = target("message-c", "3", "C");
  const seeded = input(selectedScope, [a, b, c], {
    id: "upload-a",
    source: a.source,
  });

  view.update(seeded);
  await flush();
  const initial = calls[0];
  if (initial === undefined)
    throw new Error("Initial upload seed did not read");
  initial.result.resolve(ready(initial, "seeded cache"));
  await flush();

  view.show(seeded, a.source);
  await flush();
  const sameTarget = calls[1];
  if (sameTarget === undefined)
    throw new Error("Explicit seed target did not read");
  sameTarget.result.resolve(ready(sameTarget, "explicit seed cache"));
  await flush();
  view.update(
    input(selectedScope, [a, b, c], { id: "upload-b", source: b.source }),
  );
  await flush();
  expect(view.snapshot(input(selectedScope, [a, b, c]))?.target).toEqual(a);
  expect(calls).toHaveLength(2);

  view.show(seeded, b.source);
  await flush();
  const explicit = calls[2];
  if (explicit === undefined) throw new Error("Explicit target did not read");
  explicit.result.resolve(ready(explicit, "explicit cache"));
  await flush();
  view.update(
    input(selectedScope, [a, b, c], { id: "upload-c", source: c.source }),
  );
  await flush();
  expect(view.snapshot(input(selectedScope, [a, b, c]))?.target).toEqual(b);
  expect(calls).toHaveLength(3);

  const pageWithoutB = input(selectedScope, [a, c]);
  view.update(pageWithoutB);
  view.update(
    input(selectedScope, [a, c], { id: "upload-c", source: c.source }),
  );
  await flush();
  expect(view.snapshot(input(selectedScope, [a, c]))).toBeNull();
  expect(calls).toHaveLength(3);
  await view.close();
});

test("refresh queued behind an aborted read captures the draft ticket when dispatch begins", async () => {
  const selectedScope = scope();
  const drafts = draftsFor(selectedScope);
  const calls: ReadCall[] = [];
  const view = makeView(drafts, calls);
  const item = target("message-a", "1", "A");
  const current = input(selectedScope, [item]);

  drafts.setText(selectedScope.connectionId, chat, "original draft");
  view.show(current, item.source);
  await flush();
  const first = calls[0];
  if (first === undefined) throw new Error("Initial read did not start");
  view.refresh(current);
  drafts.setText(
    selectedScope.connectionId,
    chat,
    "edited before refresh dispatch",
  );
  expect(first.signal.aborted).toBe(true);
  expect(calls).toHaveLength(1);

  first.result.resolve(ready(first, "obsolete result"));
  await flush();
  const refreshed = calls[1];
  if (refreshed === undefined)
    throw new Error("Queued refresh did not dispatch");
  refreshed.result.resolve(ready(refreshed, "refreshed suggestion"));
  await flush();
  const snapshot = view.snapshot(current);
  if (snapshot === null) throw new Error("Refreshed result was not published");
  expect(view.use(current, snapshot.token)?.text).toBe("refreshed suggestion");
  expect(drafts.read(selectedScope.connectionId, chat).text).toBe(
    "refreshed suggestion",
  );
  await view.close();
});

test("draft edit, reply change, group switch, send, and a stale rendered token reject Use", async () => {
  const staleUse = async (
    editDraft: r<
      (drafts: wr<DraftStore>, selectedScope: r<CommonSuggestionScope>) => void
    >,
  ): Promise<void> => {
    const selectedScope = scope();
    const drafts = draftsFor(selectedScope);
    const calls: ReadCall[] = [];
    const published: Array<CommonSuggestionSnapshot | null> = [];
    const view = makeView(drafts, calls, published);
    const item = target("message-a", "1", "A");
    const current = input(selectedScope, [item]);
    drafts.setText(selectedScope.connectionId, chat, "current draft");
    view.show(current, item.source);
    await flush();
    const call = calls[0];
    if (call === undefined) throw new Error("Suggestion read did not start");
    editDraft(drafts, selectedScope);
    call.result.resolve(ready(call, "suggested text"));
    await flush();
    const snapshot = view.snapshot(current);
    if (snapshot === null)
      throw new Error("Stale draft should retain readable result");
    expect(snapshot.state).toMatchObject({
      kind: "ready",
      text: "suggested text",
    });
    expect(snapshot.stale).toBe(true);
    expect(view.use(current, snapshot.token)).toBeNull();
    expect(view.snapshot(current)?.stale).toBe(true);
    expect(drafts.read(selectedScope.connectionId, chat).text).not.toBe(
      "suggested text",
    );
    await view.close();
  };

  await staleUse(
    (drafts: wr<DraftStore>, selectedScope: r<CommonSuggestionScope>) => {
      drafts.setText(
        selectedScope.connectionId,
        chat,
        "typed after read began",
      );
    },
  );
  await staleUse(
    (drafts: wr<DraftStore>, selectedScope: r<CommonSuggestionScope>) => {
      drafts.setReply(selectedScope.connectionId, chat, source("reply-to"));
    },
  );
  await staleUse(
    (drafts: wr<DraftStore>, selectedScope: r<CommonSuggestionScope>) => {
      drafts.selectGroup(selectedScope.connectionId, chat, "group-b");
      drafts.selectGroup(
        selectedScope.connectionId,
        chat,
        selectedScope.groupId,
      );
    },
  );
  await staleUse(
    (drafts: wr<DraftStore>, selectedScope: r<CommonSuggestionScope>) => {
      const connection = {
        version: 1,
        network: "whatsapp",
        connectionId: selectedScope.connectionId,
        generation: selectedScope.generation,
      } as const;
      const ticket = drafts.beginSend(
        selectedScope.connectionId,
        connection,
        chat,
        "send-a",
      );
      if (ticket === null) throw new Error("Send ticket missing");
    },
  );

  const selectedScope = scope();
  const drafts = draftsFor(selectedScope);
  const calls: ReadCall[] = [];
  const view = makeView(drafts, calls);
  const item = target("message-a", "1", "A");
  const current = input(selectedScope, [item]);
  view.show(current, item.source);
  await flush();
  const readA = calls[0];
  if (readA === undefined) throw new Error("Initial token read did not start");
  readA.result.resolve(ready(readA, "first suggestion"));
  await flush();
  const renderedA = view.snapshot(current);
  if (renderedA === null) throw new Error("Initial rendered token missing");
  expect(renderedA.stale).toBe(false);

  view.refresh(current);
  await flush();
  const readB = calls[1];
  if (readB === undefined) throw new Error("Refresh read did not start");
  readB.result.resolve(ready(readB, "newer suggestion"));
  await flush();
  const renderedB = view.snapshot(current);
  if (renderedB === null) throw new Error("Refreshed rendered token missing");
  expect(renderedB.token).not.toBe(renderedA.token);
  expect(view.use(current, renderedA.token)).toBeNull();
  expect(drafts.read(selectedScope.connectionId, chat).text).toBe("");
  expect(view.use(current, renderedB.token)?.text).toBe("newer suggestion");
  expect(drafts.read(selectedScope.connectionId, chat).text).toBe(
    "newer suggestion",
  );
  await view.close();
});

test("close is idempotent, suppresses late publication, and drains before a fresh owner", async () => {
  const selectedScope = scope();
  const drafts = draftsFor(selectedScope);
  const calls: ReadCall[] = [];
  const published: Array<CommonSuggestionSnapshot | null> = [];
  const firstView = makeView(drafts, calls, published);
  const item = target("message-a", "1", "A");
  const current = input(selectedScope, [item]);
  firstView.show(current, item.source);
  await flush();
  const first = calls[0];
  if (first === undefined) throw new Error("Closing owner read did not start");
  const beforeClose = published.length;
  const closingA = firstView.close();
  const closingB = firstView.close();
  expect(first.signal.aborted).toBe(true);
  let drained = false;
  void closingA.then(() => {
    drained = true;
  });
  await flush();
  expect(drained).toBe(false);
  expect(firstView.use(current, 1)).toBeNull();
  firstView.show(current, item.source);
  firstView.update(current);
  expect(calls).toHaveLength(1);

  first.result.resolve(ready(first, "late old result"));
  await Promise.all([closingA, closingB]);
  await flush();
  expect(published).toHaveLength(beforeClose);

  const fresh = makeView(drafts, calls);
  fresh.show(current, item.source);
  await flush();
  const next = calls[1];
  if (next === undefined)
    throw new Error("Fresh owner did not dispatch after drain");
  next.result.resolve(ready(next, "fresh owner result"));
  await flush();
  const snapshot = fresh.snapshot(current);
  if (snapshot === null) throw new Error("Fresh owner result missing");
  expect(firstView.use(current, snapshot.token)).toBeNull();
  await fresh.close();
});
