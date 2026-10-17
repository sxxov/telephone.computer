import { OpaqueId } from "@common/contracts/source";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo } from "react";
import { View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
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

/** A shared-memories screen that cannot show memories, and why, under the bar. */
function MemoriesStatus(props: r<{ text: string }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        padding: theme.space.xl,
        backgroundColor: theme.tokens.backgroundList,
      }}
    >
      <Text role="body" color="mutedForeground">
        {props.text}
      </Text>
    </View>
  );
}

function SharedChats(props: r<{ account: ReadyAccount; groupId: string }>) {
  const theme = useTheme();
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
      now={Date.now()}
      header={
        <View style={{ paddingBottom: theme.space.lg }}>
          <Text role="caption" color="mutedForeground">
            Memories members share with this group, by the chat they come from.
            The chats themselves stay on their owners' phones.
          </Text>
        </View>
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
      now={Date.now()}
    />
  );
}

/**
 * A paid group's shared memories (C17, C31): the chats members share, then
 * one chat's memories with their history, a page at a time. The lists use the
 * kit's rows and tokens under the native bar.
 */
export function GroupMemoriesScreen() {
  const theme = useTheme();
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
    <View style={{ flex: 1, backgroundColor: theme.tokens.backgroundList }}>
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
    </View>
  );
}
