import { OpaqueId } from "@common/contracts/source";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo } from "react";
import { StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FormScreen, Status } from "../../account/components/Form";
import {
  useMembers,
  usePaidAccount,
  type ReadyAccount,
} from "../../groups/api";
import type { Member } from "../../groups/members";
import { accountText } from "../../groups/text";
import { useAssignments, useGroupMemories } from "../api";
import { AssignmentList } from "../components/AssignmentList";
import { MemoryList } from "../components/MemoryList";
import type { SharedAssignment } from "../requests";

type RouteParams = {
  groupId?: string | string[];
  assignmentId?: string | string[];
};

/** A shared-memories screen that cannot show memories, and why. */
function MemoriesStatus(props: r<{ text: string }>) {
  return (
    <FormScreen title="Shared memories">
      <Stack.Screen options={{ title: "Shared memories" }} />
      <Status text={props.text} />
    </FormScreen>
  );
}

function SharedChats(props: r<{ account: ReadyAccount; groupId: string }>) {
  const router = useRouter();
  const assignments = useAssignments(props.account, props.groupId);
  const members = useMembers(props.account, props.groupId);
  const names = useMemo(
    () =>
      new Map(
        members.read.kind === "ready"
          ? members.read.members.map((member: r<Member>) => [
              member.memberTenantId,
              member.name,
            ])
          : [],
      ),
    [members.read],
  );
  return (
    <AssignmentList
      assignments={assignments}
      names={names}
      ownId={props.account.userId}
      header={
        <Text style={styles.detail}>
          Memories members share with this group, by the chat they come from.
          The chats themselves stay on their owners' phones.
        </Text>
      }
      onOpen={(assignment: r<SharedAssignment>) =>
        router.push({
          pathname: "/memories/group",
          params: {
            groupId: props.groupId,
            assignmentId: assignment.assignmentId,
          },
        })
      }
    />
  );
}

function SharedMemories(
  props: r<{ account: ReadyAccount; groupId: string; assignmentId: string }>,
) {
  const memories = useGroupMemories(props.account, {
    groupId: props.groupId,
    assignmentId: props.assignmentId,
  });
  return (
    <MemoryList
      memories={memories}
      empty="No memories from this chat yet."
      header={null}
    />
  );
}

/**
 * A paid group's shared memories (C17, C31): the chats members share, then
 * one chat's memories with their history, a page at a time.
 */
export function GroupMemoriesScreen() {
  const params = useLocalSearchParams<RouteParams>();
  const paid = usePaidAccount();
  if (!OpaqueId.allows(params.groupId))
    return <MemoriesStatus text="Open shared memories from a paid group." />;
  if (paid.kind !== "ready")
    return <MemoriesStatus text={accountText(paid.kind)} />;
  const assignmentId = OpaqueId.allows(params.assignmentId)
    ? params.assignmentId
    : null;
  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <Stack.Screen
        options={{
          title: assignmentId === null ? "Shared memories" : "Shared chat",
        }}
      />
      {assignmentId === null ? (
        <SharedChats account={paid.account} groupId={params.groupId} />
      ) : (
        <SharedMemories
          account={paid.account}
          groupId={params.groupId}
          assignmentId={assignmentId}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 20, backgroundColor: "#ffffff" },
  detail: { marginTop: 12, color: "#35454f", fontSize: 15 },
});
