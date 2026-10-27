import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { notOnThisPhone } from "../../../lib";
import { useReadModel } from "../../../native/context";
import { mediaQuery, messageQuery } from "../../../native/queries";
import { dialogs } from "../../../ui";
import { chatPhotos } from "../../chats/avatar";
import type { ChatListRow } from "../../chats/merge";
import { useLinkedAccounts } from "../../connections/api";
import { useEveryChat } from "../../groups/hooks/useEveryChat";
import { useConversationTarget, type ConversationTarget } from "../api";
import { ForwardPicker } from "../components/ForwardPicker";
import { ScreenStatus } from "../components/ScreenStatus";
import { forwardCommandId } from "../forward-id";
import {
  planForward,
  sendForward,
  type ForwardPlan,
  type ForwardSend,
} from "../forward";
import {
  forwardItems,
  forwardKey,
  forwardNote,
  forwardStatus,
} from "../forward-list";
import { forwardTo, type ForwardPick } from "../forward-pick";

/** The plan for the message being forwarded: waiting for the message and its file, or what it sends. */
function useForwardPlan(
  source: r<ConversationTarget>,
  messageId: string,
): ForwardPlan {
  const readModel = useReadModel();
  const message = useQuery(
    messageQuery(readModel, source.connection, source.chatKey, messageId),
  );
  const handle = message.data?.media ?? null;
  const media = useQuery({
    ...mediaQuery(readModel, source.connection, handle ?? ""),
    enabled: handle !== null,
  });
  return message.isPending
    ? { kind: "preparing" }
    : planForward(message.data ?? null, media.data);
}

/** What picking a chat does: the kit's dialogs, a send under a new command id, and opening the chat it went to. */
function usePick(): ForwardPick {
  const readModel = useReadModel();
  const router = useRouter();
  return {
    confirm: dialogs.confirm,
    tell: dialogs.tell,
    send: (row: r<ChatListRow>, send: r<ForwardSend>) => {
      const { connection } = row.account;
      return sendForward(
        readModel.bridge,
        {
          network: connection.network,
          connectionId: connection.connectionId,
          generation: connection.generation,
          accountId: row.chat.accountId,
          conversationId: row.chat.conversationId,
        },
        send,
        forwardCommandId(),
      );
    },
    open: (row: r<ChatListRow>) =>
      router.replace({
        pathname: "/chats/[chatKey]",
        params: { chatKey: row.chatKey, network: row.summary.network },
      }),
  };
}

function Forwarding(
  props: r<{ source: ConversationTarget; messageId: string }>,
) {
  // Every chat is read, so the letters and the index sit over the whole list as they do on Choose Chats (AD1-19).
  const { chats } = useEveryChat();
  const [query, setQuery] = useState("");
  // The chat picked stays marked while it is confirmed and sent, and the chats are off meanwhile.
  const [picked, setPicked] = useState<readonly string[]>([]);
  const plan = useForwardPlan(props.source, props.messageId);
  const pick = usePick();
  const items = forwardItems(chats.rows, query, props.source.chatKey);
  const choose = (key: string) => {
    const row = chats.rows.find(
      (one: r<ChatListRow>) => forwardKey(one) === key,
    );
    if (row === undefined) return;
    setPicked([key]);
    void forwardTo(pick, row, plan).finally(() => setPicked([]));
  };
  const note = forwardNote(plan);
  const status = forwardStatus({
    // The chat the message came from is listed but off: with only it, there is no chat to forward to.
    count: items.filter((item) => !item.disabled).length,
    query,
    reading: chats.reading,
    hasMore: chats.hasMore,
    loadingMore: chats.loadingMore,
    onMore: chats.loadMore,
    onRetry: chats.retry,
  });
  return (
    <ForwardPicker
      items={items}
      selected={picked}
      query={query}
      onQuery={setQuery}
      disabled={plan.kind !== "ready" || picked.length > 0}
      usePhoto={chatPhotos(chats.rows, forwardKey)}
      onPick={choose}
      {...(note === undefined ? {} : { note })}
      {...(status === undefined ? {} : { status })}
      {...(chats.hasMore && !chats.loadingMore
        ? { onEndReached: chats.loadMore }
        : {})}
    />
  );
}

/**
 * Forward (`/forward`, M14): the message's words or file to one chat the
 * person picks and confirms, as an ordinary send. The message stays in its own
 * chat; the one it came from is listed, off. The search field narrows the
 * chats; one chat at a time (C130), so there is no multi-select.
 */
export function ForwardScreen() {
  const params = useLocalSearchParams<{
    chatKey: string;
    network: string;
    messageId: string;
  }>();
  const linked = useLinkedAccounts();
  const source = useConversationTarget(params, linked.accounts);
  if (source === null || typeof params.messageId !== "string")
    return (
      <ScreenStatus
        title="Forward To"
        status={{ title: notOnThisPhone("message") }}
      />
    );
  return <Forwarding source={source} messageId={params.messageId} />;
}
