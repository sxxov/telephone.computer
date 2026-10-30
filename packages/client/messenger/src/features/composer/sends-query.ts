import { NATIVE_SEND_PAGE_MAX } from "@common/contracts/limits";
import type { ListSendsResponse } from "@common/contracts/native/send";
import type { CanonicalChatRef } from "@common/contracts/source";
import { infiniteQueryOptions } from "@tanstack/react-query";
import { CHAT_KEEP_MS } from "../../limits";
import {
  readModelKeys,
  type ReadConnection,
  type ReadModel,
} from "../../native/read-model";

/** One chat's saved sends, newest first, older pages on request. */
export function sendsQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  chat: r<Pick<CanonicalChatRef, "accountId" | "conversationId">>,
) {
  return infiniteQueryOptions({
    queryKey: readModelKeys.sends(connection, chatKey),
    queryFn: ({ pageParam }: r<{ pageParam: string | null }>) =>
      readModel.bridge.listSends({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        accountId: chat.accountId,
        conversationId: chat.conversationId,
        limit: NATIVE_SEND_PAGE_MAX,
        ...(pageParam === null ? {} : { beforeSeq: pageParam }),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<ListSendsResponse>) => last.nextBeforeSeq,
    // Change events naming the chat read them again.
    staleTime: Infinity,
    // Kept as long as the chat's messages are, so a chat opened again has its sends with the page on the push (C146).
    gcTime: CHAT_KEEP_MS,
  });
}
