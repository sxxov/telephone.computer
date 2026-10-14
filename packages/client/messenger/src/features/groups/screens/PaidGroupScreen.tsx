import { Stack, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FormScreen, Status } from "../../account/components/Form";
import { useChatList } from "../../chats/api";
import { ChatList } from "../../chats/components/ChatList";
import type { ChatListRow } from "../../chats/merge";
import { useLinkedAccounts } from "../../connections/api";
import {
  useChangeSelection,
  usePaidAccount,
  usePaidGroup,
  useSelection,
  type ReadyAccount,
} from "../api";
import { ChatToggle } from "../components/ChatToggle";
import { DeleteGroup } from "../components/DeleteGroup";
import { Members } from "../components/Members";
import { SelectionHeader } from "../components/SelectionHeader";
import type { GroupItem } from "../requests";
import {
  chatsToRegister,
  isSelected,
  toggleChat,
  type SelectionChange,
} from "../selection";
import { accountText, changeText, errorText } from "../text";

const statusText: Record<GroupItem["status"], string> = {
  provisioning: "Getting ready: AI is not available yet.",
  active: "Active.",
  paused: "Paused: AI and sharing are off until the group is paid again.",
  expired: "Expired.",
};

function GroupStatus(props: r<{ group: GroupItem | null; settled: boolean }>) {
  if (props.group === null)
    return (
      <Status
        text={
          props.settled
            ? "This group is not in your paid groups."
            : "Loading group…"
        }
      />
    );
  return <Text style={styles.detail}>{statusText[props.group.status]}</Text>;
}

function chatTitle(row: r<ChatListRow>): string {
  return row.summary.title ?? row.summary.conversationId;
}

/** Opens the memories members share with the group. */
function SharedMemoriesLink(props: r<{ groupId: string }>) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        router.push({
          pathname: "/memories/group",
          params: { groupId: props.groupId },
        })
      }
      style={styles.link}
    >
      <Text style={styles.linkText}>Shared memories</Text>
    </Pressable>
  );
}

function PaidGroup(props: r<{ account: ReadyAccount; groupId: string }>) {
  const { group, settled } = usePaidGroup(props.account, props.groupId);
  const selection = useSelection(props.account, props.groupId);
  const change = useChangeSelection(props.account, props.groupId);
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const ready =
    selection.read.kind === "ready" ? selection.read.selection : null;
  // The server learns the chats a change names before the change; M3's sync
  // service registers synced chats as it finds them.
  const apply = (next: r<SelectionChange>) => {
    if (ready !== null)
      change.mutate({
        change: next,
        chats: chatsToRegister(ready, next, chats.rows),
      });
  };
  const header = (
    <View>
      <Stack.Screen options={{ title: group?.name ?? "Paid group" }} />
      <GroupStatus group={group} settled={settled} />
      {group !== null && <SharedMemoriesLink groupId={props.groupId} />}
      {group !== null && <Members account={props.account} group={group} />}
      {group?.role === "owner" && (
        <DeleteGroup account={props.account} group={group} />
      )}
      <SelectionHeader
        read={selection.read}
        failed={selection.failed}
        busy={change.isPending}
        status={
          change.isError
            ? errorText(change.error)
            : change.data === undefined
              ? ""
              : changeText(change.data)
        }
        onChange={apply}
        onRetry={selection.retry}
      />
      <Text style={styles.section}>Chats on this phone</Text>
    </View>
  );
  return (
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
      accessory={(row: r<ChatListRow>) => (
        <ChatToggle
          title={chatTitle(row)}
          included={ready === null ? null : isSelected(ready, row.chatKey)}
          disabled={change.isPending}
          onPress={() => {
            if (ready !== null) apply(toggleChat(ready, row.chatKey));
          }}
        />
      )}
    />
  );
}

/** One paid group: its status, members and the chats it shares. */
export function PaidGroupScreen({ groupId }: r<{ groupId: string }>) {
  const paid = usePaidAccount();
  if (paid.kind !== "ready")
    return (
      <FormScreen title="Paid group">
        <Stack.Screen options={{ title: "Paid group" }} />
        <Status text={accountText(paid.kind)} />
      </FormScreen>
    );
  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <PaidGroup account={paid.account} groupId={groupId} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 20, backgroundColor: "#ffffff" },
  detail: { marginTop: 12, color: "#35454f", fontSize: 15 },
  section: { marginTop: 20, fontSize: 17, fontWeight: "600", color: "#101820" },
  link: { alignSelf: "flex-start", marginTop: 12, paddingVertical: 6 },
  linkText: { color: "#204d75", fontSize: 16, fontWeight: "600" },
});
