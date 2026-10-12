import { NATIVE_PAGE_MAX } from "@common/contracts/limits";
import type {
  ListChatsResponse,
  ReadTimelineResponse,
} from "@common/contracts/native/read-model";
import { infiniteQueryOptions } from "@tanstack/react-query";
import {
  readModelKeys,
  type ReadConnection,
  type ReadModel,
} from "./read-model";

// Pages are read at the native maximum: fewer bridge calls per scroll.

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
        limit: NATIVE_PAGE_MAX,
        ...(pageParam === null ? {} : { cursor: pageParam }),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<ListChatsResponse>) => last.nextCursor,
    // Native change events invalidate these; nothing refetches on a timer.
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
    queryFn: ({ pageParam }: r<{ pageParam: string | null }>) =>
      readModel.bridge.readTimeline({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        chatKey,
        limit: NATIVE_PAGE_MAX,
        ...(pageParam === null ? {} : { beforeSeq: pageParam }),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<ReadTimelineResponse>) => last.nextBeforeSeq,
    staleTime: Infinity,
  });
}
