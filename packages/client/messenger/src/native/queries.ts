import {
  NATIVE_PAGE_MAX,
  NATIVE_PROFILE_REFS_MAX,
} from "@common/contracts/limits";
import type { ReadChatFeaturesResponse } from "@common/contracts/native/chat-features";
import type {
  GalleryTab,
  ReadGalleryResponse,
} from "@common/contracts/native/gallery";
import type { ReadMembersResponse } from "@common/contracts/native/members";
import type {
  ReadMessageInfoResponse,
  ReadReactionsResponse,
  ReadStarredResponse,
  ReadStarsResponse,
} from "@common/contracts/native/message-actions";
import type {
  GetProfilesResponse,
  ListChatsResponse,
  Profile,
  ReadTimelineResponse,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import type { ReadMediaResponse } from "@common/contracts/native/media";
import type { SearchMessagesResponse } from "@common/contracts/native/search";
import type { CanonicalChatRef } from "@common/contracts/source";
import {
  infiniteQueryOptions,
  queryOptions,
  type InfiniteData,
} from "@tanstack/react-query";
import { CHAT_KEEP_MS, CHAT_PAGE } from "../limits";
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
    // A chat left and opened again within this is drawn from its pages on the push (OWN-6); native changes keep them current.
    gcTime: CHAT_KEEP_MS,
  });
}

/**
 * One query's matches, newest first, in one chat or (null) every chat. A
 * page can be short while more remain; its cursor reads on.
 */
export function messageSearchQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string | null,
  query: string,
) {
  return infiniteQueryOptions({
    queryKey: readModelKeys.search(connection, chatKey, query),
    queryFn: ({ pageParam }: r<{ pageParam: string | null }>) =>
      readModel.bridge.searchMessages({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        query,
        ...(chatKey === null ? {} : { chatKey }),
        ...(pageParam === null ? {} : { cursor: pageParam }),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<SearchMessagesResponse>) => last.nextCursor,
    // Results stay as found; a change marks them stale for the next search.
    staleTime: Infinity,
  });
}

/**
 * The known profiles among a set of senders (at least one), a native page of
 * refs to a read; unknown senders are left out. A set is read again when it
 * changes, and on every change hint while a timeline shows it, so a rename
 * shows (applyChange).
 */
export function profilesQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  refs: readonly string[],
) {
  return queryOptions({
    queryKey: readModelKeys.profiles(connection, refs),
    queryFn: async (): Promise<readonly Profile[]> => {
      const reads: Promise<GetProfilesResponse>[] = [];
      for (let start = 0; start < refs.length; start += NATIVE_PROFILE_REFS_MAX)
        reads.push(
          readModel.bridge.getProfiles({
            network: connection.network,
            connectionId: connection.connectionId,
            generation: connection.generation,
            refs: refs.slice(start, start + NATIVE_PROFILE_REFS_MAX),
          }),
        );
      return (await Promise.all(reads)).flatMap(
        (read: r<GetProfilesResponse>) => read.profiles,
      );
    },
    staleTime: Infinity,
    // Kept as long as the chat's pages, so a chat opened again finds its first paint whole (OWN-6).
    gcTime: CHAT_KEEP_MS,
  });
}

/**
 * How one avatar or attachment read stands (native/media.ts). The first read
 * starts the source download and answers `loading`; the media hint that names
 * the handle reads it again (applyMediaChange).
 */
export function mediaQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  handle: string,
) {
  return queryOptions({
    queryKey: readModelKeys.media(connection, handle),
    queryFn: (): Promise<ReadMediaResponse> =>
      readModel.bridge.readMedia({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        handle,
      }),
    staleTime: Infinity,
  });
}

/**
 * What one chat takes from the app: the runtime's read of its room features
 * and its account's login (M15). A change naming the chat reads it again
 * (`applyChange`), so there is no polling.
 */
export function sendCapabilityQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  chat: r<Pick<CanonicalChatRef, "accountId" | "conversationId">>,
) {
  return queryOptions({
    queryKey: readModelKeys.sendCapability(connection, chatKey),
    queryFn: () =>
      readModel.bridge.readSendCapability({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        accountId: chat.accountId,
        conversationId: chat.conversationId,
      }),
    staleTime: Infinity,
  });
}

/**
 * What one chat's source lets the person do in it (M14): the group's
 * description, timer and permissions, invite and leave, the reactions it
 * takes, and what it takes of the account's own messages. A change naming the
 * chat reads it again (`applyChange`).
 */
export function chatFeaturesQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  chat: r<Pick<CanonicalChatRef, "accountId" | "conversationId">>,
) {
  return queryOptions({
    queryKey: readModelKeys.chatFeatures(connection, chatKey),
    queryFn: (): Promise<ReadChatFeaturesResponse> =>
      readModel.bridge.readChatFeatures({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        accountId: chat.accountId,
        conversationId: chat.conversationId,
      }),
    staleTime: Infinity,
    // Kept as long as the chat's pages, so a chat opened again finds its first paint whole (OWN-6).
    gcTime: CHAT_KEEP_MS,
  });
}

/**
 * One shelf of a chat's gallery, newest first, a page of `limit` messages at
 * a time; every page carries the size of all three shelves.
 */
export function galleryQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  tab: GalleryTab,
  limit: number,
) {
  return infiniteQueryOptions({
    queryKey: readModelKeys.gallery(connection, chatKey, tab, limit),
    queryFn: ({
      pageParam,
    }: r<{ pageParam: string | null }>): Promise<ReadGalleryResponse> =>
      readModel.bridge.readGallery({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        chatKey,
        tab,
        limit,
        ...(pageParam === null ? {} : { beforeSeq: pageParam }),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<ReadGalleryResponse>) => last.nextBeforeSeq,
    staleTime: Infinity,
  });
}

/** A group chat's members, admins first, a native page at a time. */
export function membersQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
) {
  return infiniteQueryOptions({
    queryKey: readModelKeys.members(connection, chatKey),
    queryFn: ({
      pageParam,
    }: r<{ pageParam: number }>): Promise<ReadMembersResponse> =>
      readModel.bridge.readMembers({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        chatKey,
        limit: NATIVE_PAGE_MAX,
        after: pageParam,
      }),
    initialPageParam: 0,
    getNextPageParam: (last: r<ReadMembersResponse>) => last.next,
    staleTime: Infinity,
  });
}

/**
 * The reactions of the named messages of one chat (M14), read for the message
 * a long press opened; a change naming the chat reads them again.
 */
export function reactionsQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  messageIds: readonly string[],
) {
  return queryOptions({
    queryKey: readModelKeys.reactions(connection, chatKey, messageIds),
    queryFn: (): Promise<ReadReactionsResponse> =>
      readModel.bridge.readReactions({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        chatKey,
        messageIds: [...messageIds],
      }),
    staleTime: Infinity,
    // Kept as long as the chat's pages, so a chat opened again finds its first paint whole (OWN-6).
    gcTime: CHAT_KEEP_MS,
  });
}

/** Who has read and who was delivered one message of the account's own (M14). */
export function messageInfoQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  messageId: string,
) {
  return queryOptions({
    queryKey: readModelKeys.messageInfo(connection, chatKey, messageId),
    queryFn: (): Promise<ReadMessageInfoResponse> =>
      readModel.bridge.readMessageInfo({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        chatKey,
        messageId,
      }),
    staleTime: Infinity,
  });
}

/** Which of the named messages of a chat are starred, for the menu's Star or Unstar. */
export function starsQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  messageIds: readonly string[],
) {
  return queryOptions({
    queryKey: readModelKeys.stars(connection, chatKey, messageIds),
    queryFn: (): Promise<ReadStarsResponse> =>
      readModel.bridge.readStars({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        chatKey,
        messageIds: [...messageIds],
      }),
    staleTime: Infinity,
    // Kept as long as the chat's pages, so a chat opened again finds its first paint whole (OWN-6).
    gcTime: CHAT_KEEP_MS,
  });
}

/** A chat's starred messages, newest first, a page of `limit` at a time, with how many there are. */
export function starredQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  limit: number,
) {
  return infiniteQueryOptions({
    queryKey: readModelKeys.starred(connection, chatKey, limit),
    queryFn: ({
      pageParam,
    }: r<{ pageParam: string | null }>): Promise<ReadStarredResponse> =>
      readModel.bridge.readStarred({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        chatKey,
        limit,
        ...(pageParam === null ? {} : { beforeSeq: pageParam }),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<ReadStarredResponse>) => last.nextBeforeSeq,
    staleTime: Infinity,
  });
}

/**
 * The messages a chat's replies quote, by their source ids, as a timeline shows them: the ones the phone has (a target it does
 * not have is absent). A conversation reads them with its first page so a quote is whole when it is drawn (V20).
 */
export function quotedQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  messageIds: readonly string[],
) {
  return queryOptions({
    queryKey: readModelKeys.quoted(connection, chatKey, messageIds),
    queryFn: async (): Promise<readonly TimelineEvent[]> => {
      const found = await readModel.bridge.readMessages({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        chatKey,
        messageIds,
      });
      return found.events;
    },
    staleTime: Infinity,
  });
}

/**
 * One message of a chat by its source id, as a timeline shows it; null when
 * the phone does not have it. A screen that opens on one message (Forward)
 * reads it once.
 */
export function messageQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  messageId: string,
) {
  return queryOptions({
    queryKey: readModelKeys.message(connection, chatKey, messageId),
    queryFn: async () => {
      const found = await readModel.bridge.readMessages({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        chatKey,
        messageIds: [messageId],
      });
      return found.events[0] ?? null;
    },
    staleTime: Infinity,
  });
}
