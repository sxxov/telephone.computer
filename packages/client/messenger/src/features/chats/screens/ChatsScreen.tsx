import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useDraftWriteFailed } from "../../../db/stores";
import { useLinkedAccounts } from "../../connections/api";
import { GroupChats } from "../../groups/components/GroupChats";
import { GroupDrawer } from "../../groups/components/GroupDrawer";
import { useGroupView } from "../../groups/hooks/useGroupView";
import { useChatList, type ChatList } from "../api";
import { networkLabel } from "../format";
import type { ChatListRow } from "../merge";

function ListHeader(
  props: r<{ status: string; moreAccounts: boolean; chats: ChatList }>,
) {
  const draftsFailed = useDraftWriteFailed();
  return (
    <View>
      {draftsFailed && (
        <Text accessibilityRole="alert" style={styles.error}>
          Drafts could not be saved on this device.
        </Text>
      )}
      <Text style={styles.detail}>
        {props.status}
        {props.moreAccounts ? " · More accounts in Connections" : ""}
      </Text>
      {props.chats.failed.length > 0 && (
        <Pressable accessibilityRole="button" onPress={props.chats.retry}>
          <Text style={styles.error}>
            {props.chats.failed.map(networkLabel).join(", ")} chats could not be
            read. Try again
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** Every chat on this phone, shown through the chosen group. */
export function ChatsScreen() {
  const router = useRouter();
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const view = useGroupView();
  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.top}>
        <Text accessibilityRole="header" style={styles.title}>
          Chats
        </Text>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/search")}
            style={styles.action}
          >
            <Text style={styles.actionText}>Search</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/connections")}
            style={styles.action}
          >
            <Text style={styles.actionText}>Connections</Text>
          </Pressable>
        </View>
      </View>
      <GroupDrawer view={view} />
      <View style={styles.content}>
        <GroupChats
          view={view}
          chats={chats}
          header={
            <ListHeader
              status={linked.status}
              moreAccounts={linked.more.length > 0}
              chats={chats}
            />
          }
          onOpen={(row: r<ChatListRow>) =>
            router.push({
              pathname: "/chats/[chatKey]",
              params: { chatKey: row.chatKey, network: row.summary.network },
            })
          }
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 20, backgroundColor: "#ffffff" },
  top: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 20,
  },
  title: { fontSize: 24, fontWeight: "600", color: "#101820" },
  actions: { flexDirection: "row" },
  action: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12 },
  actionText: { color: "#204d75", fontSize: 15, fontWeight: "600" },
  content: { flex: 1, marginTop: 8 },
  detail: { marginTop: 8, color: "#35454f", fontSize: 15 },
  error: { marginTop: 8, color: "#9a2020", fontSize: 15 },
});
