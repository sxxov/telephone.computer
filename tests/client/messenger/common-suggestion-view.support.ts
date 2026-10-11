import {
  ReadCommonSuggestionResult,
  type ReadCommonSuggestion,
} from "@common/contracts/observed-work";
import type {
  CanonicalChatRef,
  SourceMessageRef,
} from "@common/contracts/source";
import type {
  CookieClient,
  readCommonSuggestion,
} from "../../../packages/client/messenger/src/data/control.js";
import {
  CommonSuggestionView,
  type CommonSuggestionScope,
  type CommonSuggestionSnapshot,
  type CommonSuggestionTarget,
  type CommonSuggestionViewInput,
} from "../../../packages/client/messenger/src/data/common-suggestion-view.js";
import { DraftStore } from "../../../packages/client/messenger/src/data/drafts.js";

export type { CommonSuggestionScope };
export type { CommonSuggestionSnapshot };
export type { CommonSuggestionTarget };
export type { CommonSuggestionViewInput };
export { DraftStore };

interface DeferredReadResult {
  promise: Promise<ReadCommonSuggestionResult>;
  resolve(value: r<ReadCommonSuggestionResult>): void;
  reject(reason: unknown): void;
}

export interface ReadCall {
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

export async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

export const chat: CanonicalChatRef = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
};

export const client: CookieClient = {
  getCookie: async () => "synthetic-cookie",
};

export function scope(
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

export function source(
  messageId: string,
  revisionId?: string,
): SourceMessageRef {
  return {
    chat,
    messageId,
    partId: "text",
    ...(revisionId === undefined ? {} : { revisionId }),
  };
}

export function target(
  messageId: string,
  sequence: string,
  text: string,
  revisionId?: string,
): CommonSuggestionTarget {
  return { source: source(messageId, revisionId), sequence, text };
}

export function input(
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

export function draftsFor(selectedScope: r<CommonSuggestionScope>): DraftStore {
  const drafts = new DraftStore();
  drafts.selectGroup(
    selectedScope.connectionId,
    selectedScope.chat,
    selectedScope.groupId,
  );
  return drafts;
}

export function makeView(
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

export function ready(
  call: r<ReadCall>,
  text: string,
): ReadCommonSuggestionResult {
  return {
    request: call.request,
    kind: "ready",
    suggestionId: `suggestion-${call.request.source.messageId}`,
    text,
  };
}
