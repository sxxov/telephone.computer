import { useQuery } from "@tanstack/react-query";
import { FlashList } from "@shopify/flash-list";
import * as Crypto from "expo-crypto";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { chatTitle } from "../../../lib/names";
import { useReadModel } from "../../../native/context";
import { mediaQuery, messageQuery } from "../../../native/queries";
import { Text } from "../../../ui/components/Text";
import { CORNER } from "../../../ui/theme/expressive";
import { ListLookProvider } from "../../../ui/theme/surface";
import { useTheme } from "../../../ui/theme/useTheme";
import { useChatList } from "../../chats/api";
import type { ChatListRow } from "../../chats/merge";
import { useLinkedAccounts } from "../../connections/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import { ForwardChoice } from "../components/android/ForwardChoice";
import { ChatChoice } from "../components/ChatChoice";
import { ForwardSearchBar } from "../components/ForwardSearchBar";
import { chatsMatching } from "../forward-search";
import {
  planForward,
  sendForward,
  type ForwardPlan,
  type ForwardSend,
} from "../forward";
import { CHAT_APP_UNREACHABLE, notOnThisPhone } from "../../../lib/copy";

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
 * dividers. Android (DR-16): Google Messages' look, as on Chats: one
 * container of the lighter tone with the extra large top corners on the
 * page's surfaceContainer, running to the bottom of the screen, its two-line
 * M3 list items scrolling inside it.
 */
function ChatChoices(props: r<ChatChoicesProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const android = theme.platform === "android";
  const { rows } = props;
  const list = (
    <FlashList
      data={rows}
      // iOS: the list starts under the transparent bar and its search field, and scrolls under them.
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyExtractor={(row) => row.chatKey}
      renderItem={({ item, index }) =>
        android ? (
          <ForwardChoice
            row={item}
            source={item.chatKey === props.sourceKey}
            disabled={!props.ready || item.chatKey === props.sourceKey}
            onPick={() => props.onPick(item)}
          />
        ) : (
          <ChatChoice
            row={item}
            segment={{ index, count: rows.length }}
            disabled={!props.ready || item.chatKey === props.sourceKey}
            onPick={() => props.onPick(item)}
          />
        )
      }
      contentContainerStyle={
        android
          ? {
              paddingTop: theme.space.sm,
              paddingBottom: theme.space.lg + insets.bottom,
            }
          : undefined
      }
      onEndReached={props.onEndReached}
      onEndReachedThreshold={1}
    />
  );
  if (!android) return list;
  return (
    <View
      style={{
        flex: 1,
        marginTop: theme.space.sm,
        backgroundColor: theme.tokens.cardGrouped,
        borderTopLeftRadius: CORNER.extraLarge,
        borderTopRightRadius: CORNER.extraLarge,
        overflow: "hidden",
      }}
    >
      {list}
    </View>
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
          ? CHAT_APP_UNREACHABLE
          : "This chat can't take that message.",
      );
  };
  const pick = (row: r<ChatListRow>) => {
    if (plan.kind !== "ready") return;
    const title = chatTitle(row.summary);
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
      {/* Android: the chats' container runs under the navigation bar; its list keeps the last row clear. */}
      <SafeAreaView
        edges={look === "page" ? ["bottom"] : []}
        style={{ flex: 1 }}
      >
        <Stack.Screen options={{ title: "Forward To" }} />
        <ForwardSearchBar onChange={setQuery} />
        {source === null || typeof params.messageId !== "string" ? (
          <Status text={notOnThisPhone("message")} />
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
