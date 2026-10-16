import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import {
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalStores } from "../../../db/stores";
import { useLinkedAccounts } from "../../connections/api";
import { useGroupView } from "../../groups/hooks/useGroupView";
import { ChatAvatar } from "../../media/components/LoadedMedia";
import { useNotificationFocus } from "../../push/api";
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

/** Opens the search and the memories of one chat from its header. */
function ChatActions(props: r<{ target: ConversationTarget }>) {
  const router = useRouter();
  const params = {
    chatKey: props.target.chatKey,
    network: props.target.connection.network,
  };
  return (
    <View style={styles.headerActions}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Search this chat"
        hitSlop={8}
        onPress={() => router.push({ pathname: "/search", params })}
      >
        <Text style={styles.headerAction}>Search</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="This chat's memories"
        hitSlop={8}
        onPress={() =>
          router.push({
            pathname: "/search",
            params: { ...params, scope: "memories" },
          })
        }
      >
        <Text style={styles.headerAction}>Memories</Text>
      </Pressable>
    </View>
  );
}

// The header avatar fits the navigation bar's title line.
const HEADER_AVATAR_SIZE = 32;

/** The chat's avatar and title in the navigation bar. */
function ChatTitle(props: r<{ target: ConversationTarget }>) {
  return (
    <View style={styles.headerTitle}>
      <ChatAvatar
        connection={props.target.connection}
        handle={props.target.avatar}
        name={props.target.title}
        size={HEADER_AVATAR_SIZE}
      />
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        style={styles.headerText}
      >
        {props.target.title}
      </Text>
    </View>
  );
}

/** One chat's timeline and composer, opened from the chat list or a search. */
export function ConversationScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const linked = useLinkedAccounts();
  const stores = useLocalStores();
  const target = useConversationTarget(params, linked.accounts);
  const chat = target?.chat ?? null;
  // This chat gets no notification while it is on screen (M4b).
  useNotificationFocus(target?.chatKey ?? null);
  // A paid group's view binds suggestions and the wand to that group.
  const view = useGroupView();
  // The composer stays above the keyboard: the view pads its bottom by the
  // keyboard's overlap, measured from the window's top, where the header
  // starts. Android draws edge to edge, so there too the window keeps its size.
  const headerHeight = useHeaderHeight();
  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <Stack.Screen
        options={{
          title: target?.title ?? "Chat",
          ...(target === null
            ? {}
            : {
                headerTitle: () => <ChatTitle target={target} />,
                headerRight: () => <ChatActions target={target} />,
              }),
        }}
      />
      <KeyboardAvoidingView
        behavior="padding"
        keyboardVerticalOffset={headerHeight}
        style={styles.body}
      >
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
            groupId={view.kind === "paid" ? view.groupId : null}
          />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#ffffff" },
  body: { flex: 1 },
  status: { margin: 20, color: "#35454f", fontSize: 16 },
  headerTitle: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerText: { flexShrink: 1, fontSize: 17, fontWeight: "600" },
  headerActions: { flexDirection: "row", gap: 16 },
  headerAction: { color: "#204d75", fontSize: 17 },
});
