import { useQuery } from "@tanstack/react-query";
import { FlashList } from "@shopify/flash-list";
import * as Crypto from "expo-crypto";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useReadModel } from "../../../native/context";
import { mediaQuery, messageQuery } from "../../../native/queries";
import { RowGap } from "../../../ui/components/PlainRow";
import { Text } from "../../../ui/components/Text";
import { ListLookProvider } from "../../../ui/theme/surface";
import { useTheme } from "../../../ui/theme/useTheme";
import { useChatList } from "../../chats/api";
import type { ChatListRow } from "../../chats/merge";
import { useLinkedAccounts } from "../../connections/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import { ChatChoice } from "../components/ChatChoice";
import { ForwardSearchBar } from "../components/ForwardSearchBar";
import { chatsMatching, chatTitle } from "../forward-search";
import {
  planForward,
  sendForward,
  type ForwardPlan,
  type ForwardSend,
} from "../forward";

/** The 2 dp between the segments of the list group. */
function SegmentGap() {
  return <RowGap segmented />;
}

function Status(props: r<{ text: string }>) {
  const theme = useTheme();
  return (
    <View style={{ padding: theme.space.xl }}>
      <Text role="body" color="mutedForeground" center>
        {props.text}
      </Text>
    </View>
  );
}

/** What the screen says above the chats when the message cannot go yet. */
function planNote(plan: r<ForwardPlan>): string | null {
  switch (plan.kind) {
    case "ready":
      return null;
    case "preparing":
      return "Getting the file ready…";
    case "empty":
      return "There's nothing in this message to forward.";
    case "unavailable":
      return plan.text;
  }
}

type ChatChoicesProps = {
  rows: readonly ChatListRow[];
  /** The chat the message came from: offered, but not pressable. */
  sourceKey: string;
  /** The message can go: until then no chat is pressable. */
  ready: boolean;
  onPick: (row: r<ChatListRow>) => void;
  onEndReached: () => void;
};

/**
 * The chats to forward to, read page by page. iOS: full-width rows with their
 * dividers. Android: one M3 Expressive list group (366010c9), its segments 2
 * dp apart, 8 dp under the top app bar.
 */
function ChatChoices(props: r<ChatChoicesProps>) {
  const theme = useTheme();
  const android = theme.platform === "android";
  const { rows } = props;
  return (
    <FlashList
      data={rows}
      // iOS: the list starts under the transparent bar and its search field, and scrolls under them.
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyExtractor={(row) => row.chatKey}
      renderItem={({ item, index }) => (
        <ChatChoice
          row={item}
          segment={{ index, count: rows.length }}
          disabled={!props.ready || item.chatKey === props.sourceKey}
          onPick={() => props.onPick(item)}
        />
      )}
      ItemSeparatorComponent={android ? SegmentGap : undefined}
      contentContainerStyle={
        android
          ? { paddingTop: theme.space.sm, paddingBottom: theme.space.lg }
          : undefined
      }
      onEndReached={props.onEndReached}
      onEndReachedThreshold={1}
    />
  );
}

function Forwarding(
  props: r<{ source: ConversationTarget; messageId: string; query: string }>,
) {
  const readModel = useReadModel();
  const router = useRouter();
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const { source, messageId } = props;
  const message = useQuery(
    messageQuery(readModel, source.connection, source.chatKey, messageId),
  );
  const handle = message.data?.media ?? null;
  const media = useQuery({
    ...mediaQuery(readModel, source.connection, handle ?? ""),
    enabled: handle !== null,
  });
  const plan: ForwardPlan = message.isPending
    ? { kind: "preparing" }
    : planForward(message.data ?? null, media.data);
  const note = planNote(plan);
  const rows = chatsMatching(chats.rows, props.query);

  const forward = async (row: r<ChatListRow>, send: r<ForwardSend>) => {
    const { connection } = row.account;
    const outcome = await sendForward(
      readModel.bridge,
      {
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        accountId: row.chat.accountId,
        conversationId: row.chat.conversationId,
      },
      send,
      Crypto.randomUUID(),
    );
    if (outcome === "sent")
      router.replace({
        pathname: "/chats/[chatKey]",
        params: { chatKey: row.chatKey, network: connection.network },
      });
    else
      Alert.alert(
        "Couldn't forward",
        outcome === "unavailable"
          ? "The chat app isn't reachable right now. Try again in a moment."
          : "This chat can't take that message.",
      );
  };
  const pick = (row: r<ChatListRow>) => {
    if (plan.kind !== "ready") return;
    const title = chatTitle(row);
    Alert.alert(`Forward to ${title}?`, undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "Forward", onPress: () => void forward(row, plan.send) },
    ]);
  };
  return (
    <>
      {note !== null && <Status text={note} />}
      {props.query.trim() !== "" && rows.length === 0 && !chats.hasMore && (
        <Status text="No chats match." />
      )}
      <ChatChoices
        rows={rows}
        sourceKey={source.chatKey}
        ready={plan.kind === "ready"}
        onPick={pick}
        onEndReached={chats.loadMore}
      />
    </>
  );
}

/**
 * Forward (`/forward`, M14): the message's words or file to one chat the
 * person picks and confirms, as an ordinary send. The message stays in its own
 * chat; the one it came from is not offered. The native search bar narrows the
 * chats; one chat at a time (C130), so there is no multi-select.
 */
export function ForwardScreen() {
  const [query, setQuery] = useState("");
  const params = useLocalSearchParams<{
    chatKey: string;
    network: string;
    messageId: string;
  }>();
  const linked = useLinkedAccounts();
  const source = useConversationTarget(params, linked.accounts);
  // Android: Google's Settings look (the route's grouped bar and page), its segments lighter than the page.
  const look = useTheme().platform === "ios" ? "page" : "grouped";
  return (
    <ListLookProvider look={look}>
      <SafeAreaView edges={["bottom"]} style={{ flex: 1 }}>
        <Stack.Screen options={{ title: "Forward To" }} />
        <ForwardSearchBar onChange={setQuery} />
        {source === null || typeof params.messageId !== "string" ? (
          <Status text="This message isn't on this phone." />
        ) : (
          <Forwarding
            source={source}
            messageId={params.messageId}
            query={query}
          />
        )}
      </SafeAreaView>
    </ListLookProvider>
  );
}
