import type { LocalChange } from "@common/contracts/native/read-model";
import type { ReadModelCache } from "./cache";
import { refreshChatList } from "./chat-list-refresh";
import type { ReadModel } from "./read-model";
import { refreshTimeline } from "./timeline-refresh";

/**
 * Brings the queries a change names up to date, each with a bounded number
 * of native reads: the connection's chat list and every named chat whose
 * timeline is cached. Nothing is refetched page by page.
 */
export async function applyChange(
  cache: ReadModelCache,
  readModel: ReadModel,
  change: r<LocalChange>,
): Promise<void> {
  await Promise.all([
    refreshChatList(cache, readModel.bridge, change, change.chatKeys),
    ...change.chatKeys.map((chatKey: string) =>
      refreshTimeline(cache, readModel.bridge, change, chatKey),
    ),
  ]);
}
