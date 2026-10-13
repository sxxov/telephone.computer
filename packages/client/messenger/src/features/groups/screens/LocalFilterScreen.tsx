import { canonicalChatKey } from "@common/contracts/source";
import { Stack, useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { LocalChatFilter } from "../../../data/groups";
import { Action, Status } from "../../account/components/Form";
import { useChatList } from "../../chats/api";
import { ChatList } from "../../chats/components/ChatList";
import type { ChatListRow } from "../../chats/merge";
import { useLinkedAccounts } from "../../connections/api";
import { ChatToggle } from "../components/ChatToggle";
import {
  useDeleteFilter,
  useFilterMembers,
  useLocalFilters,
  useSetIncluded,
} from "../hooks/useLocalFilters";

function chatTitle(row: r<ChatListRow>): string {
  return row.summary.title ?? row.summary.conversationId;
}

/** Chooses the chats of one local filter; nothing here reaches the server. */
export function LocalFilterScreen({ filterId }: r<{ filterId: string }>) {
  const router = useRouter();
  const { filters } = useLocalFilters();
  const members = useFilterMembers(filterId);
  const setIncluded = useSetIncluded(filterId);
  const remove = useDeleteFilter();
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const name =
    filters?.find((filter: r<LocalChatFilter>) => filter.id === filterId)
      ?.name ?? "Local filter";
  const header = (
    <View>
      <Stack.Screen options={{ title: name }} />
      <Text style={styles.detail}>
        This filter is only on this phone. Add the chats it should show.
      </Text>
      <Action
        quiet
        label="Delete this filter"
        disabled={remove.isPending}
        onPress={() =>
          remove.mutate(filterId, { onSuccess: () => router.back() })
        }
      />
      <Status
        text={
          setIncluded.isError || remove.isError
            ? "Could not change this filter. Try again."
            : members.failed
              ? "Could not read this filter."
              : ""
        }
      />
      <Text style={styles.section}>Chats on this phone</Text>
    </View>
  );
  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <ChatList
        rows={chats.rows}
        now={Date.now()}
        hasMore={chats.hasMore}
        loadingMore={chats.loadingMore}
        empty={chats.pending ? "Reading chats…" : "No chats on this phone yet."}
        header={header}
        disabled
        onOpen={() => undefined}
        onLoadMore={chats.loadMore}
        accessory={(row: r<ChatListRow>) => {
          const included =
            members.keys?.has(canonicalChatKey(row.chat)) ?? null;
          return (
            <ChatToggle
              title={chatTitle(row)}
              included={included}
              disabled={setIncluded.isPending}
              onPress={() =>
                setIncluded.mutate({ chat: row.chat, included: !included })
              }
            />
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 20, backgroundColor: "#ffffff" },
  detail: { marginTop: 12, color: "#35454f", fontSize: 15 },
  section: { marginTop: 16, fontSize: 17, fontWeight: "600", color: "#101820" },
});
