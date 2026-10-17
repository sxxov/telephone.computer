import type { ChatSummary } from "@common/contracts/native/read-model";
import { useQuery } from "@tanstack/react-query";
import { FlashList } from "@shopify/flash-list";
import * as Crypto from "expo-crypto";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Alert, Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useReadModel } from "../../../native/context";
import { mediaQuery, messageQuery } from "../../../native/queries";
import { Avatar } from "../../../ui/components/Avatar";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { useChatList } from "../../chats/api";
import type { ChatListRow } from "../../chats/merge";
import { useLinkedAccounts } from "../../connections/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import {
  planForward,
  sendForward,
  type ForwardPlan,
  type ForwardSend,
} from "../forward";

function Status(props: r<{ text: string }>) {
  const theme = useTheme();
  return (
    <View style={{ padding: theme.space.xl }}>
      <Text role="body" color="labelSecondary" center>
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

function ChatChoice(
  props: r<{ row: ChatListRow; disabled: boolean; onPick: () => void }>,
) {
  const theme = useTheme();
  const { summary } = props.row;
  const title = summary.title ?? summary.conversationId;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Forward to ${title}`}
      disabled={props.disabled}
      onPress={props.onPick}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.md,
        paddingVertical: theme.space.sm,
        paddingHorizontal: theme.space.lg,
        opacity: props.disabled ? 0.4 : 1,
      }}
    >
      <Avatar
        name={title}
        seed={summary.chatKey}
        size={40}
        network={summary.network}
      />
      <View style={{ flex: 1 }}>
        <Text role="body" numberOfLines={1}>
          {title}
        </Text>
      </View>
    </Pressable>
  );
}

function Forwarding(
  props: r<{ source: ConversationTarget; messageId: string }>,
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
    const title =
      (row.summary as r<ChatSummary>).title ?? row.chat.conversationId;
    Alert.alert(`Forward to ${title}?`, undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "Forward", onPress: () => void forward(row, plan.send) },
    ]);
  };
  return (
    <>
      {note !== null && <Status text={note} />}
      <FlashList
        data={chats.rows}
        keyExtractor={(row) => row.chatKey}
        renderItem={({ item }) => (
          <ChatChoice
            row={item}
            disabled={plan.kind !== "ready" || item.chatKey === source.chatKey}
            onPick={() => pick(item)}
          />
        )}
        onEndReached={chats.loadMore}
        onEndReachedThreshold={1}
      />
    </>
  );
}

/**
 * Forward (`/forward`, M14): the message's words or file to one chat the
 * person picks and confirms, as an ordinary send. The message stays in its own
 * chat; the one it came from is not offered.
 */
export function ForwardScreen() {
  const params = useLocalSearchParams<{
    chatKey: string;
    network: string;
    messageId: string;
  }>();
  const linked = useLinkedAccounts();
  const source = useConversationTarget(params, linked.accounts);
  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1 }}>
      <Stack.Screen options={{ title: "Forward To" }} />
      {source === null || typeof params.messageId !== "string" ? (
        <Status text="This message isn't on this phone." />
      ) : (
        <Forwarding source={source} messageId={params.messageId} />
      )}
    </SafeAreaView>
  );
}
