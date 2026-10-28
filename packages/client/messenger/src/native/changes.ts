import type { MediaChange } from "@common/contracts/native/media";
import type { LocalChange } from "@common/contracts/native/read-model";
import type { ReadModelCache } from "./cache";
import { refreshChatList } from "./chat-list-refresh";
import { readModelKeys, type ReadModel } from "./read-model";
import { refreshTimeline } from "./timeline-refresh";

/**
 * Brings the queries a change names up to date, each with a bounded number
 * of native reads: the connection's chat list and every named chat whose
 * timeline is cached. Nothing is refetched page by page. A named chat's saved
 * sends are read again, at most one page per loaded page of a few records,
 * and what it takes from the app (its room features) is read again, with its
 * features, gallery and members, which are marked stale and read when a
 * screen shows them.
 * The connection's search results are only marked stale: a search shows what
 * it found, and the next search of the same words reads again. The open
 * timelines read their senders' names again, a native read per page of refs
 * each: a rename hints only the person's direct chats, while their messages
 * may show in any chat (M2h).
 */
export async function applyChange(
  cache: ReadModelCache,
  readModel: ReadModel,
  change: r<LocalChange>,
): Promise<void> {
  await Promise.all([
    cache.invalidateQueries({
      queryKey: readModelKeys.searches(change),
      exact: false,
      refetchType: "none",
    }),
    cache.invalidateQueries({
      queryKey: readModelKeys.profileSets(change),
      exact: false,
    }),
    refreshChatList(cache, readModel.bridge, change, change.chatKeys),
    ...change.chatKeys.flatMap((chatKey: string) => [
      refreshTimeline(cache, readModel.bridge, change, chatKey),
      cache.invalidateQueries({
        queryKey: readModelKeys.sends(change, chatKey),
        exact: true,
      }),
      cache.invalidateQueries({
        queryKey: readModelKeys.sendCapability(change, chatKey),
        exact: true,
      }),
      cache.invalidateQueries({
        queryKey: readModelKeys.chatFeatures(change, chatKey),
        exact: true,
      }),
      cache.invalidateQueries({
        queryKey: readModelKeys.galleries(change, chatKey),
        exact: false,
        refetchType: "none",
      }),
      cache.invalidateQueries({
        queryKey: readModelKeys.reactionsOf(change, chatKey),
        exact: false,
      }),
      cache.invalidateQueries({
        queryKey: readModelKeys.messageInfosOf(change, chatKey),
        exact: false,
      }),
      cache.invalidateQueries({
        queryKey: readModelKeys.starsOf(change, chatKey),
        exact: false,
      }),
      // A quoted message that was edited or removed reads again, so its quote follows it.
      cache.invalidateQueries({
        queryKey: readModelKeys.quotedOf(change, chatKey),
        exact: false,
      }),
      cache.invalidateQueries({
        queryKey: readModelKeys.members(change, chatKey),
        exact: true,
        refetchType: "none",
      }),
    ]),
  ]);
}

/** Reads one media handle again once its source download ended. */
export async function applyMediaChange(
  cache: ReadModelCache,
  change: r<MediaChange>,
): Promise<void> {
  await cache.invalidateQueries({
    queryKey: readModelKeys.media(change, change.handle),
    exact: true,
  });
}
