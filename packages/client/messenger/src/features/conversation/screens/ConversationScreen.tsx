import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text } from "react-native";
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

/** Opens the search of one chat from its header. */
function SearchChat(props: r<{ target: ConversationTarget }>) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Search this chat"
      hitSlop={8}
      onPress={() =>
        router.push({
          pathname: "/search",
          params: {
            chatKey: props.target.chatKey,
            network: props.target.connection.network,
          },
        })
      }
    >
      <Text style={styles.headerAction}>Search</Text>
    </Pressable>
  );
}

/** One chat's timeline and composer, opened from the chat list or a search. */
export function ConversationScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const linked = useLinkedAccounts();
  const stores = useLocalStores();
  const target = useConversationTarget(params, linked.accounts);
  const chat = target?.chat ?? null;
  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <Stack.Screen
        options={{
          title: target?.title ?? "Chat",
          ...(target === null
            ? {}
            : { headerRight: () => <SearchChat target={target} /> }),
        }}
      />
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
  headerAction: { color: "#204d75", fontSize: 17 },
});
