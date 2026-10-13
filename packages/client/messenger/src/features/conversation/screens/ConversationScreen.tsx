import { Stack, useLocalSearchParams } from "expo-router";
import { StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalStores } from "../../../db/stores";
import { useLinkedAccounts } from "../../connections/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import { Conversation } from "../components/Conversation";

function status(
  target: r<ConversationTarget> | null,
  opening: boolean,
  draftsFailed: boolean,
): string {
  if (target === null)
    return opening ? "Opening connections…" : "This chat is not on this phone.";
  if (target.unlisted) return "Open this chat from Chats.";
  return draftsFailed
    ? "Drafts could not be opened on this device."
    : "Opening chat…";
}

/** One chat's timeline and composer, opened from the chat list. */
export function ConversationScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const linked = useLinkedAccounts();
  const stores = useLocalStores();
  const target = useConversationTarget(params, linked.accounts);
  const chat = target?.chat ?? null;
  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <Stack.Screen options={{ title: target?.title ?? "Chat" }} />
      {target === null || chat === null || stores.data === undefined ? (
        <Text style={styles.status}>
          {status(
            target,
            linked.status === "Opening connections",
            stores.isError,
          )}
        </Text>
      ) : (
        <Conversation
          account={chat.account}
          chat={chat.ref}
          chatKey={target.chatKey}
          drafts={stores.data.drafts}
          groupId={null}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#ffffff" },
  status: { margin: 20, color: "#35454f", fontSize: 16 },
});
