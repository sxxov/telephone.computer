import type { CanonicalChatRef } from "@common/contracts/source";
import type { QueryClient } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import { MEMORY_WINDOW_SEQUENCES, REPLYABLE_AHEAD_PAGES } from "../../limits";
import { sendsQuery } from "../composer/sends-query";
import {
  chatFeaturesQuery,
  profilesQuery,
  quotedQuery,
  reactionsQuery,
  starsQuery,
  timelineQuery,
} from "../../native/queries";
import type { ReadConnection, ReadModel } from "../../native/read-model";
import { sourceChunks } from "../memories/actions";
import { memoriesForMessagesQuery } from "../memories/queries";
import { memoryWindowIds, openingRange, pagesOf } from "./memory-marks";
import { quotedIds } from "./replies";
import { replyableQuery, timelineRange } from "./replyable";
import { senderRefs } from "./senders";
import { timelineEvents } from "./timeline";

/** The chat a person is opening, as its list row names it. */
type OpeningChat = {
  connection: r<ReadConnection>;
  chatKey: string;
  chat: r<Pick<CanonicalChatRef, "accountId" | "conversationId">>;
  /** The Space the chat is in, when it is in one: its replyable targets are read ahead with the page (needs the account). */
  groupId?: string | null;
};

/** The signed-in account the newest block's memory marks are read through; null when nobody is signed in, and then none is read. */
export type MemoryAccess = { readonly api: ApiClient; readonly userId: string };

/**
 * The messages the page's replies quote that the page does not hold, then the profiles of everyone the page draws, the quotes'
 * senders among them: one chain, so a quote is whole and named when the page is drawn (V20). A failed read is left to the screen.
 */
async function readQuotesAndNames(
  client: Pick<QueryClient, "prefetchQuery" | "getQueryData">,
  readModel: ReadModel,
  where: r<{ connection: ReadConnection; chatKey: string }>,
  pages: Parameters<typeof senderRefs>[0],
  events: Parameters<typeof quotedIds>[0],
): Promise<void> {
  const { connection, chatKey } = where;
  const ids = quotedIds(events);
  const quoted = quotedQuery(readModel, connection, chatKey, ids);
  if (ids.length > 0) await client.prefetchQuery(quoted);
  const read =
    ids.length === 0 ? [] : (client.getQueryData(quoted.queryKey) ?? []);
  const refs = senderRefs(pages, read);
  if (refs.length > 0)
    await client.prefetchQuery(profilesQuery(readModel, connection, refs));
}

/**
 * What a conversation's first paint reads from the phone, as one chain started at the tap (OWN-6, C146): the chat's first
 * page of messages, then at once the messages its replies quote and the senders' profiles (names and photos in the first paint, never a raw id) and, where the
 * chat's source takes them, the reactions and stars of the newest block (the window the list opens on). Every read is the
 * query the screen's own hooks ask, so the screen finds them in the cache, or joins the read that is still out. A failed read
 * leaves its query to the screen, which asks again and handles it: nothing here throws. With a signed-in account the newest
 * block's memory marks are read too (the screen's `MemoryReader` asks the same queries), so a cold open draws its marks in the
 * first frame and no mark arrives after it.
 */
export async function readChatOpening(
  client: Pick<
    QueryClient,
    "prefetchInfiniteQuery" | "prefetchQuery" | "getQueryData"
  >,
  readModel: ReadModel,
  opening: r<OpeningChat>,
  memories: MemoryAccess | null = null,
): Promise<void> {
  const { connection, chatKey, chat } = opening;
  const timeline = timelineQuery(readModel, connection, chatKey);
  await client.prefetchInfiniteQuery(timeline);
  const pages = client.getQueryData(timeline.queryKey)?.pages;
  if (pages === undefined) return;
  const features = chatFeaturesQuery(readModel, connection, chatKey, chat);
  // The screen's own order (oldest first): the reads are keyed by their ids in this order.
  const events = timelineEvents(pages);
  const ids = memoryWindowIds(
    events,
    openingRange(events),
    MEMORY_WINDOW_SEQUENCES,
  );
  await Promise.all([
    readQuotesAndNames(
      client,
      readModel,
      { connection, chatKey },
      pages,
      events,
    ),
    // The user's saved sends are read with the page, so one still waiting from before is in the first render's rows (C146).
    client.prefetchInfiniteQuery(
      sendsQuery(readModel, connection, chatKey, chat),
    ),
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
  // The marks come last, after everything the first paint needs, and only where the caller passes the account (Chats' read-ahead):
  // the tap's own chain never reads from the server.
  if (memories === null) return;
  // The groups' places: the replyable targets of the page's range, read ahead so the first open already knows them.
  const range = timelineRange(chatKey, events);
  const groupId = opening.groupId ?? null;
  if (groupId !== null && range !== null)
    await client.prefetchInfiniteQuery({
      ...replyableQuery(
        memories.api,
        { userId: memories.userId, groupId },
        range,
      ),
      pages: REPLYABLE_AHEAD_PAGES,
    });
  await Promise.all(
    sourceChunks(ids).map((chunk: readonly string[]) =>
      client.prefetchQuery(
        memoriesForMessagesQuery(memories.api, memories.userId, chatKey, chunk),
      ),
    ),
  );
}
