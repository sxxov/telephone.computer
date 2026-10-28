import type { CanonicalChatRef } from "@common/contracts/source";
import type { QueryClient } from "@tanstack/react-query";
import { MEMORY_WINDOW_SEQUENCES } from "../../limits";
import {
  chatFeaturesQuery,
  profilesQuery,
  reactionsQuery,
  starsQuery,
  timelineQuery,
} from "../../native/queries";
import type { ReadConnection, ReadModel } from "../../native/read-model";
import { memoryWindowIds, openingRange, pagesOf } from "./memory-marks";
import { senderRefs } from "./senders";
import { timelineEvents } from "./timeline";

/** The chat a person is opening, as its list row names it. */
type OpeningChat = {
  connection: r<ReadConnection>;
  chatKey: string;
  chat: r<Pick<CanonicalChatRef, "accountId" | "conversationId">>;
};

/**
 * What a conversation's first paint reads from the phone, as one chain started at the tap (OWN-6, C146): the chat's first
 * page of messages, then at once the senders' profiles (names and photos in the first paint, never a raw id) and, where the
 * chat's source takes them, the reactions and stars of the newest block (the window the list opens on). Every read is the
 * query the screen's own hooks ask, so the screen finds them in the cache, or joins the read that is still out. A failed read
 * leaves its query to the screen, which asks again and handles it: nothing here throws.
 */
export async function readChatOpening(
  client: Pick<
    QueryClient,
    "prefetchInfiniteQuery" | "prefetchQuery" | "getQueryData"
  >,
  readModel: ReadModel,
  opening: r<OpeningChat>,
): Promise<void> {
  const { connection, chatKey, chat } = opening;
  const timeline = timelineQuery(readModel, connection, chatKey);
  await client.prefetchInfiniteQuery(timeline);
  const pages = client.getQueryData(timeline.queryKey)?.pages;
  if (pages === undefined) return;
  const refs = senderRefs(pages);
  const features = chatFeaturesQuery(readModel, connection, chatKey, chat);
  // The screen's own order (oldest first): the reads are keyed by their ids in this order.
  const events = timelineEvents(pages);
  const ids = memoryWindowIds(
    events,
    openingRange(events),
    MEMORY_WINDOW_SEQUENCES,
  );
  await Promise.all([
    refs.length === 0
      ? undefined
      : client.prefetchQuery(profilesQuery(readModel, connection, refs)),
    client.prefetchQuery(features).then(() => {
      const taken = client.getQueryData(features.queryKey);
      return Promise.all(
        pagesOf(ids).flatMap((page: readonly string[]) => [
          (taken?.reactions ?? null) === null
            ? undefined
            : client.prefetchQuery(
                reactionsQuery(readModel, connection, chatKey, page),
              ),
          taken?.star === true
            ? client.prefetchQuery(
                starsQuery(readModel, connection, chatKey, page),
              )
            : undefined,
        ]),
      );
    }),
  ]);
}
