import type { ChatSummary } from "@common/contracts/native/read-model";
import { ArkErrors } from "arktype";
import { timelineRange } from "../../../packages/client/messenger/src/features/conversation/replyable";
import { suggestionTarget } from "../../../packages/client/messenger/src/features/conversation/targets";
import {
  PendingGroupCreation,
  type CreationScope,
} from "../../../packages/client/messenger/src/features/groups/creation";
import {
  call,
  readGroupsPage,
} from "../../../packages/client/messenger/src/features/groups/requests";
import { groupRoutes } from "../../../packages/client/messenger/src/features/groups/routes";
import {
  liveCreationSteps,
  startSpaceCreation,
  type SpaceRequest,
} from "../../../packages/client/messenger/src/features/groups/space-creation";
import { deadline } from "../../../packages/client/messenger/src/api/deadline";
import { SPACE_CREATION_BUDGET_MS } from "../../../packages/client/messenger/src/limits";
import { selectionHints } from "../../../packages/client/messenger/src/features/sync/resume";
import { readSuggestion } from "../../../packages/client/messenger/src/features/suggestions/requests";
import { handleOf, type Shell } from "./first-run-shell.support";

// What a person's taps do once the app runs: reading the chat list, creating a Space, opening a chat with a
// question in it and reading its suggestion. Each is the app's own function (useEveryChat, useCreateSpace,
// the conversation's replyable read, useSuggestionSlot) over the shell's bridge and API client.

/** The chats a page of the chat list holds at most (the native contract). */
const CHAT_PAGE = 100;

/** Every chat on this phone, a page after another (useEveryChat). */
export async function everyChat(shell: r<Shell>): Promise<ChatSummary[]> {
  const chats: ChatSummary[] = [];
  let cursor: string | null = null;
  do {
    const page = await shell.bridge.listChats({
      ...handleOf(shell.device),
      limit: CHAT_PAGE,
      ...(cursor === null ? {} : { cursor }),
    });
    if (page instanceof ArkErrors || !("chats" in page))
      throw new Error("the chat list was unreadable");
    chats.push(...page.chats);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return chats;
}

/**
 * Creates the Space as the subscribe step does with a pilot grant (useCreateSpace): the chats registered
 * ahead, then the Space with its chats in one request, saved in the local database first and bounded by the
 * creation budget.
 */
export async function newSpace(
  shell: r<Shell>,
  request: r<SpaceRequest>,
  userId: string,
) {
  const scope: CreationScope = { origin: shell.app.origin, ownerId: userId };
  const budget = deadline(SPACE_CREATION_BUDGET_MS);
  try {
    return await startSpaceCreation(
      {
        store: new PendingGroupCreation(shell.app.db, () =>
          crypto.randomUUID(),
        ),
        scope,
        steps: liveCreationSteps({
          client: shell.app.client,
          settled: selectionHints.emit,
        }),
      },
      request,
      () => undefined,
      budget.signal,
    );
  } finally {
    budget.clear();
  }
}

/** The Spaces the account is in, as the chats screen reads them. */
export async function spaces(shell: r<Shell>) {
  return (await readGroupsPage(shell.app.client, null)).items;
}

/**
 * A replyable target of a chat, as the conversation reads it: the API's listing of replyable messages in the
 * range the loaded timeline covers, matched to the timeline's events. Null while none is flagged.
 */
export async function replyableTarget(
  shell: r<Shell>,
  groupId: string,
  chat: r<ChatSummary>,
) {
  const timeline = await shell.bridge.readTimeline({
    ...handleOf(shell.device),
    chatKey: chat.chatKey,
    limit: CHAT_PAGE,
  });
  if (timeline instanceof ArkErrors || !("events" in timeline))
    throw new Error("the timeline was unreadable");
  const range = timelineRange(chat.chatKey, timeline.events);
  if (range === null) return null;
  const listed = await call(
    shell.app.client,
    groupRoutes.replyable(groupId, range, null),
    undefined,
  );
  if (listed.kind !== "replyable") return null;
  for (const item of listed.items) {
    const event = timeline.events.find(
      (candidate) => candidate.messageId === item.sourceMessageId,
    );
    if (event !== undefined)
      return suggestionTarget(event, {
        sourceMessageId: item.sourceMessageId,
        targetKey: item.targetKey,
        sentAt: item.sentAt,
      });
  }
  return null;
}

/**
 * Reads one target's suggestion; when the API names a job for it, asks the sync service to stream the target to
 * that job and reads the job's stream (useSuggestionSlot's two reads).
 */
export async function suggestion(
  shell: r<Shell>,
  groupId: string,
  chat: r<ChatSummary>,
  target: Parameters<typeof readSuggestion>[3],
) {
  const read = await readSuggestion(
    shell.app.client,
    groupId,
    chat.chatKey,
    target,
  );
  if (read.kind !== "pending") return read;
  const stream = await shell.bridge.streamJob({
    ...handleOf(shell.device),
    jobId: read.jobId,
    kind: "suggest",
    accountId: chat.accountId,
    conversationId: chat.conversationId,
    targetMessageId: target.messageId,
    draft: null,
  });
  return { ...read, stream };
}

/** The service's status and the history import's coverage, as the import screen reads them. */
export async function syncState(shell: r<Shell>) {
  const handle = handleOf(shell.device);
  return {
    status: await shell.bridge.readSyncStatus(handle),
    coverage: await shell.bridge.readImportCoverage(handle),
  };
}
