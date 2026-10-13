import { NATIVE_PAGE_MAX } from "@common/contracts/limits";
import type {
  ListChatsResponse,
  ReadTimelineResponse,
} from "@common/contracts/native/read-model";
import { infiniteQueryOptions, type InfiniteData } from "@tanstack/react-query";
import { CHAT_PAGE } from "../limits";
import {
  readModelKeys,
  type ReadConnection,
  type ReadModel,
} from "./read-model";

export type ChatPages = InfiniteData<ListChatsResponse, string | null>;

/**
 * A timeline page. `stale` marks a page a change may have edited in place;
 * it is read again when it is next on screen.
 */
export type TimelinePage = ReadTimelineResponse & { stale: boolean };
export type TimelinePages = InfiniteData<TimelinePage, string | null>;

/** One connection's chat pages, newest activity first, by native cursor. */
export function chatListQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
) {
  return infiniteQueryOptions({
    queryKey: readModelKeys.chats(connection),
    queryFn: ({ pageParam }: r<{ pageParam: string | null }>) =>
      readModel.bridge.listChats({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        limit: CHAT_PAGE,
        ...(pageParam === null ? {} : { cursor: pageParam }),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<ListChatsResponse>) => last.nextCursor,
    // Native change events update these in place; nothing refetches them.
    staleTime: Infinity,
  });
}

/** One chat's pages, newest first, each read before the last one's oldest. */
export function timelineQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
) {
  return infiniteQueryOptions({
    queryKey: readModelKeys.timeline(connection, chatKey),
    queryFn: async ({
      pageParam,
    }: r<{ pageParam: string | null }>): Promise<TimelinePage> => ({
      ...(await readModel.bridge.readTimeline({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        chatKey,
        limit: NATIVE_PAGE_MAX,
        ...(pageParam === null ? {} : { beforeSeq: pageParam }),
      })),
      stale: false,
    }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<TimelinePage>) => last.nextBeforeSeq,
    staleTime: Infinity,
  });
}
